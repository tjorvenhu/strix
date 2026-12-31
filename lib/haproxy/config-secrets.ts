/**
 * Geheimnisse in Zeilen von `haproxy.cfg` unkenntlich machen.
 *
 * In der Datei stehen Salz, Hash und Cookie-Wert jeder Passwortsperre und der
 * Schlüssel der Bot-Prüfung (`shield.ts`), dazu was jemand von Hand einträgt: `userlist`, `stats auth`, ein API-Key in einem
 * Header. Wer eine Fassung ansieht (Oberfläche, API, MCP), braucht davon nichts,
 * und der Verlauf eines Sprachmodells ist kein Ort dafür.
 *
 * Im Zweifel wird zu viel ausgeblendet. Eine Prüfsumme, die als `***` dasteht,
 * stört niemanden. Ein Passwort, das stehen bleibt, schon.
 *
 * Rein: Zeile rein, Zeile raus. `tests/haproxy/config-secrets.test.ts`.
 */

import { withoutLockSecret, type HaproxyService } from './config';

const SECRET_MASK = '***';

/** Ein Argument, wie HAProxy es liest: Anführungszeichen und `\ ` gehören dazu. */
const WORD = String.raw`(?:"(?:\\.|[^"\\])*"?|'[^']*'?|\\.|[^\s"'\\])+`;
/** Alle Argumente bis zur Bedingung (`if`, `unless`), zum `}` oder zum Ende der Zeile. */
const REST = String.raw`(?:\s+(?!(?:if|unless|\})(?:\s|$))${WORD})+`;
/** Namen von Headern, Parametern und Cookies, hinter denen ein Zugang steht. */
const SECRET_NAME = String.raw`[\w.-]*(?:auth|token|secret|passw|pwd|key|cookie|session|signature|credential)[\w.-]*`;

const RULES: [RegExp, string][] = [
  // `user max password $5$…`, `user max insecure-password geheim`
  [new RegExp(String.raw`\b((?:insecure-)?password\s+)${WORD}`, 'gi'), `$1${SECRET_MASK}`],
  // `stats auth name:passwort`
  [/\b(stats\s+auth\s+[^\s:]+:)(?:\\.|\S)+/gi, `$1${SECRET_MASK}`],
  // `setenv NAME wert`
  [new RegExp(String.raw`\b((?:setenv|presetenv)\s+\S+)${REST}`, 'gi'), `$1 ${SECRET_MASK}`],
  [new RegExp(String.raw`\b((?:dynamic-cookie-key|acme-vars)\s+)${WORD}`, 'gi'), `$1${SECRET_MASK}`],
  // `http-request set-header X-Api-Key wert`, `hdr Authorization wert`
  [
    new RegExp(String.raw`\b((?:hdr|(?:set|add|replace)-header|replace-value)\s+"?${SECRET_NAME}"?)${REST}`, 'gi'),
    `$1 ${SECRET_MASK}`,
  ],
  // `req.hdr(X-Api-Key) -m str wert`, `url_param(token) wert`
  [
    new RegExp(
      String.raw`\b((?:[\w.]*(?:hdr|cook|cookie)|url_param|urlp|[\w.]*body_param)\(\s*${SECRET_NAME}[^)]*\)\S*(?:\s+-(?:m\s+\w+|[a-z]+))*)${REST}`,
      'gi'
    ),
    `$1 ${SECRET_MASK}`,
  ],
  // `hmac(sha256,schlüssel)`, `jwt_verify(alg,schlüssel)`, `aes_gcm_dec(…)`
  [/\b((?:hmac|jwt_\w+|aes_\w+)\([^,()]*,)[^()]*\)/gi, `$1${SECRET_MASK})`],
  // `Bearer …`, `Basic …`, auch mit `\ ` dazwischen
  [/\b((?:Bearer|Basic)(?:\\?\s|%20)+)[^\s"']+/gi, `$1${SECRET_MASK}`],
  // `tcp-check send AUTH\ geheim\r\n` (Redis)
  [/\b(AUTH(?:\\?\s)+)[^\s"']+/g, `$1${SECRET_MASK}`],
  // `https://name:passwort@host`
  [/(:\/\/[^\s/:@"']+:)[^\s/@"']+@/g, `$1${SECRET_MASK}@`],
  // `token=…`, `api_key=…`
  [/\b([\w-]*(?:token|secret|passwd|password|api[-_]?key)[\w-]*=)[^\s;&"']+/gi, `$1${SECRET_MASK}`],
  // Hashes von crypt(3)
  [/\$(?:1|2[abxy]?|5|6|7|y|gy|apr1)\$[^\s"']+/g, SECRET_MASK],
  // Salz, Hash und Cookie-Wert der Passwortsperre, jeder andere lange Hex-Wert
  [/\b[0-9a-f]{32,}\b/gi, SECRET_MASK],
  // Lange zufällige Zeichenketten: Groß, Klein und Ziffer gemischt
  [/(?<![\w+-])(?=[\w+-]*[a-z])(?=[\w+-]*[A-Z])(?=[\w+-]*\d)[\w+-]{40,}={0,2}/g, SECRET_MASK],
];

/** Ein Header mit Name und Wert: verdeckt, wenn der Name nach einem Zugang klingt oder der Wert nach einem aussieht. */
export function maskHeader<T extends { name: string; value: string }>(rule: T): T {
  const value = new RegExp(`^${SECRET_NAME}$`, 'i').test(rule.name) ? SECRET_MASK : maskSecrets(rule.value);
  return value === rule.value ? rule : { ...rule, value };
}

export function maskSecrets(line: string): string {
  return RULES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), line);
}

/** Ein Ziel ohne Schlüssel der Sperren (`withoutLockSecret`) und ohne die Werte von Headern und fremden Zeilen, die nach einem Zugang aussehen: für „Nur lesen“. */
export function withoutSecrets(service: HaproxyService): HaproxyService {
  return {
    ...withoutLockSecret(service),
    requestHeaders: service.requestHeaders.map(maskHeader),
    responseHeaders: service.responseHeaders.map(maskHeader),
    extras: service.extras.map(maskSecrets),
    custom: service.custom && { backend: service.custom.backend.map(maskSecrets), frontend: service.custom.frontend.map(maskSecrets) },
  };
}
