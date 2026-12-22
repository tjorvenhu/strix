/**
 * Der ACME-Server, bei dem Strix Zertifikate beantragt: die Regeln ohne Netz.
 *
 * Rein, damit Route, Seite „Allgemein" und Assistent dieselbe Prüfung benutzen und
 * `tests/acme-server.test.ts` sie nachrechnen kann. Beantragt wird in `lib/acme/`.
 *
 * ── External Account Binding ──
 *
 * Manche CAs (ZeroSSL, Sectigo, Google, eigene step-ca mit Provisioner) nehmen ein Konto nur
 * mit Key-ID und HMAC-Schlüssel an. Gebraucht wird beides genau einmal, bei der Anmeldung des
 * Kontos (`registerAcmeAccount`). Danach reicht der Schlüssel des Kontos, und der
 * HMAC-Schlüssel steht nirgends, weder in der Datenbank noch im Protokoll noch auf der Platte.
 */

import { msg, type Message } from './i18n/translate';

/** Ohne eigene Angabe. Die Namen stehen in `SERVERS` (`lib/acme/store.ts`). */
export const DEFAULT_ACME_SERVER = 'letsencrypt';

/**
 * Der Server, bei dem beantragt wird: die Einstellung, sonst die Umgebung
 * (`STRIX_ACME_SERVER`, etwa `letsencrypt_test` zum Ausprobieren), sonst
 * Let's Encrypt.
 */
export function effectiveAcmeServer(directory: string | null, env: string | undefined): string {
  return directory?.trim() || env?.trim() || DEFAULT_ACME_SERVER;
}

const MAX_URL = 300;
const URL_CHARS = /^https:\/\/[A-Za-z0-9._~:/-]+$/;

/** `https://CA.example:9000/acme/acme/directory/` bleibt bis auf Leerraum, wie es ist. */
export function normalizeAcmeDirectory(input: string): string {
  return input.trim();
}

/** Die Meldung für den Benutzer oder `null`. Erwartet die normalisierte Form. */
export function validateAcmeDirectory(url: string): Message | null {
  if (!url) return msg('Bitte geben Sie die Directory-URL des ACME-Servers ein.');
  if (!/^https:\/\//.test(url)) {
    return msg('Die Directory-URL beginnt mit https://, zum Beispiel https://ca.example.org/acme/acme/directory.');
  }
  if (url.length > MAX_URL || !URL_CHARS.test(url)) {
    return msg('Die Directory-URL enthält Zeichen, die dort nicht vorkommen. Erlaubt sind Buchstaben, Ziffern und . _ ~ : / -');
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return msg('Die Directory-URL ist keine gültige Adresse.');
  }
  const host = parsed.hostname;
  const ipv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const name = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i.test(host);
  if (!ipv4 && !name) return msg('Die Directory-URL enthält keinen gültigen Servernamen.');
  return null;
}

export interface EabInput {
  keyId: string;
  hmacKey: string;
}

const EAB_KEY_ID = /^[A-Za-z0-9_.:+/=-]{1,200}$/;
const EAB_HMAC = /^[A-Za-z0-9_+/=-]{8,500}$/;

/** Beides oder keins. */
export function validateEab(input: EabInput): Message | null {
  const keyId = input.keyId.trim();
  const hmacKey = input.hmacKey.trim();
  if (!keyId && !hmacKey) return null;
  if (!keyId || !hmacKey) {
    return msg('External Account Binding braucht beides: die Key-ID und den HMAC-Schlüssel.');
  }
  if (!EAB_KEY_ID.test(keyId)) return msg('Die Key-ID enthält Zeichen, die keine CA vergibt.');
  if (!EAB_HMAC.test(hmacKey)) {
    return msg('Der HMAC-Schlüssel ist kein Base64-Text. Kopieren Sie ihn so, wie ihn die CA anzeigt.');
  }
  return null;
}
