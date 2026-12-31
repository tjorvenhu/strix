/**
 * Was der Import (`import.ts`) an TLS vor den Zielen erkennt: Client-Zertifikate an der `bind`-Zeile, das
 * PROXY-Protokoll eines Load Balancers davor, und ein TCP-Frontend, das nach dem Namen verteilt.
 *
 * Verlangt ein Port ein Client-Zertifikat und Strix kann das nicht übernehmen, ist das ein Grund gegen jede Domain
 * dahinter und kein Hinweis: importiert wäre sie für jeden offen.
 *
 * Rein. Die Meldungen übersetzt der Aufrufer, sie stehen in einer Zeile mit seinen eigenen.
 */

import { msg, type Message } from '../i18n/translate';
import type { ClientCert } from './client-cert';
import { BACKEND_CA_DIR, caNameFromFile } from './config';

interface BindParams {
  ssl: boolean;
  params: string[];
}

export interface FrontendClientCert {
  /** `null`: niemand wird gefragt, oder Strix kann es nicht übernehmen. */
  cert: ClientCert | null;
  problem: Message | null;
  note: Message | null;
}

const valueOf = (params: readonly string[], word: string) => (params.includes(word) ? (params[params.indexOf(word) + 1] ?? '') : null);

/** Was die Ports eines Frontends an Client-Zertifikaten verlangen. */
export function clientCertOf(binds: readonly BindParams[]): FrontendClientCert {
  const list = binds.filter((bind) => bind.ssl).map(({ params }) => valueOf(params, 'crt-list')).find((file) => file !== null);
  if (list !== undefined) {
    return {
      cert: null,
      problem: msg('Der Port nimmt seine Zertifikate aus der Liste {file} (crt-list). Darin kann stehen, dass Besucher ein Client-Zertifikat brauchen, und Strix liest sie nicht. Importiert wäre die Domain vielleicht für jeden erreichbar. Nennen Sie die Zertifikate in der Zeile „bind“ mit crt, oder legen Sie das Ziel von Hand an.', { file: list }),
      note: null,
    };
  }
  const asks = binds
    .filter((bind) => bind.ssl)
    .map(({ params }) => {
      const verify = valueOf(params, 'verify');
      return verify === 'required' || verify === 'optional' ? { verify, ca: valueOf(params, 'ca-file'), crl: valueOf(params, 'crl-file') } : null;
    });
  const asked = asks.find((ask) => ask !== null);
  if (!asked) return { cert: null, problem: null, note: null };
  const required = asks.some((ask) => ask?.verify === 'required');
  const failed = (reason: Message, dropped: Message): FrontendClientCert =>
    required ? { cert: null, problem: reason, note: null } : { cert: null, problem: null, note: dropped };

  if (new Set(asks.map((ask) => JSON.stringify(ask))).size > 1) {
    return failed(
      msg('Die Ports dieses Frontends verlangen Client-Zertifikate auf verschiedene Weise. Strix kennt eine je Ziel.'),
      msg('Die Frage nach einem Client-Zertifikat entfällt: die Ports dieses Frontends stellen sie verschieden.')
    );
  }
  const ca = caNameFromFile(asked.ca ?? '');
  if (ca === null) {
    return failed(
      msg('Der Port verlangt ein Client-Zertifikat, und die Zertifizierungsstelle {file} ist in Strix nicht hinterlegt. Importiert wäre die Domain für jeden erreichbar. Hinterlegen Sie die Stelle unter Zertifikate und legen Sie das Ziel damit an.', { file: asked.ca ?? '' }),
      msg('Die Frage nach einem Client-Zertifikat entfällt: die Zertifizierungsstelle {file} ist in Strix nicht hinterlegt.', { file: asked.ca ?? '' })
    );
  }
  if (asked.crl !== null && asked.crl !== `${BACKEND_CA_DIR}/${ca}.crl`) {
    return failed(
      msg('Die Sperrliste {file} ist in Strix nicht hinterlegt. Importiert gälten zurückgezogene Client-Zertifikate wieder.', { file: asked.crl }),
      msg('Die Frage nach einem Client-Zertifikat entfällt: die Sperrliste {file} ist in Strix nicht hinterlegt.', { file: asked.crl })
    );
  }
  return { cert: { ca, required, header: null }, problem: null, note: null };
}

const NAME_VALUE = /^%(?:\{\+Q\})?\[ssl_c_s_dn\(cn\)\]$/i;

/**
 * Eine Regel, die zu den Client-Zertifikaten gehört: der Name als Kopfzeile, oder die Abweisung ohne gültiges. `null`:
 * etwas anderes. `cert` ist danach auf dem Stand der Regel.
 */
export function clientCertRule(words: readonly string[], cert: ClientCert | null): ClientCert | null {
  if (!cert || words[0]?.toLowerCase() !== 'http-request') return null;
  const text = words.join(' ');
  if (/^http-request deny( deny_status \d+)? (if !\s?\{ ssl_c_used( 1)? \}|unless \{ ssl_c_used( 1)? \})$/i.test(text)) return { ...cert, required: true };
  if (/^http-request deny( deny_status \d+)? (if !\s?\{ ssl_c_verify 0 \}|unless \{ ssl_c_verify 0 \})$/i.test(text)) return cert;
  if (words[1] === 'set-header' && NAME_VALUE.test(words[3] ?? '') && cert.header === null && (words.length === 4 || /^if \{ ssl_c_used( 1)? \}$/.test(words.slice(4).join(' ')))) {
    return { ...cert, header: words[2] };
  }
  return null;
}

/** Ob ein Port das PROXY-Protokoll annimmt: jede Verbindung oder nur die einiger Adressen. */
export const acceptsProxy = (binds: readonly BindParams[], rules: readonly (readonly string[])[]): boolean =>
  binds.some((bind) => bind.params.includes('accept-proxy')) || rules.some(isExpectProxy);

export const isExpectProxy = (words: readonly string[]): boolean => /^tcp-request connection expect-proxy layer4( |$)/i.test(words.join(' '));

/* ── Ein TCP-Frontend, das nach dem Namen verteilt ── */

/** Zeilen, die nur auf den Namen warten. Strix schreibt seine eigenen. */
export function isHelloLine(words: readonly string[], acls: ReadonlySet<string>): boolean {
  const text = words.join(' ');
  if (/^tcp-request inspect-delay \S+$/i.test(text)) return true;
  const condition = /^tcp-request content accept if (.+)$/i.exec(text)?.[1];
  return condition !== undefined && (acls.has(condition) || HELLO.test(condition.replace(/^\{ | \}$/g, '')));
}

const HELLO = /^req[._]ssl_hello_type 1$/i;

/** Die ACLs, die nur sagen, dass TLS beginnt. */
export const helloAcls = (acls: readonly (readonly string[])[]): Set<string> => new Set(acls.filter((words) => HELLO.test(words.slice(2).join(' '))).map((words) => words[1]));

/** Ein lokales Ziel, an dem ein anderes Frontend derselben Datei lauscht. */
export function pointsAt(server: string, bind: string): boolean {
  const bare = (address: string) => address.replace(/^unix@/i, '');
  if (/^(unix@|\/|abns@)/i.test(server)) return bare(bind) === bare(server) || (bare(server).startsWith('/') && bare(bind).endsWith(bare(server)));
  const local = /^(?:ipv[46]@|tcp[46]?@)?(?:127\.\d+\.\d+\.\d+|localhost|\[?::1\]?):(\d+)$/i.exec(server)?.[1];
  return local !== undefined && bind.split(',').some((part) => !/^(unix|abns|quic[46]?|udp[46]?)@|^\//i.test(part) && /:(\d+)$/.exec(part)?.[1] === local);
}
