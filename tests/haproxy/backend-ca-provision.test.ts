import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { ApiError } from '@/lib/api';
import { SECTION_SEP, HEREDOC_DELIMITER } from '@/lib/shell';
import { addService, backendCaFile, replaceService, syncShield, type CreateServiceInput } from '@/lib/haproxy/config';
import { inspectCaUpload, type InspectedCa } from '@/lib/haproxy/backend-ca';
import { WITHOUT_SURFACE_PROTECTION } from '@/lib/haproxy/protected';
import { germanText } from '@/lib/i18n/translate';
import { ISSUING_CERT, ROOT_CERT } from './fixtures/ca-certs';
import { LEAF_CERT } from './fixtures/upload-certs';
import { CLIENT_ROOT, ISSUING_CRL, ROOT_CRL } from './fixtures/client-ca';
import { CLIENT_CERT_LIST } from '@/lib/haproxy/client-cert';
import { DEFAULT_SHIELD, SHIELD_FILES } from '@/lib/haproxy/shield';
import { DEFAULT_USER_HEADERS, USER_MAP_FILE } from '@/lib/haproxy/user-headers';
import { syncEdge } from '@/lib/haproxy/edge';

/**
 * Hinterlegen, Ersetzen und Entfernen einer Zertifizierungsstelle gegen eine
 * nachgebaute Maschine: welche Datei wann wo liegt, wann HAProxy neu geladen
 * wird und was nach einem abgelehnten `haproxy -c` zurückbleibt.
 *
 * Die Maschine ist ein Verzeichnis im Speicher, das genau die Kommandos
 * versteht, die `provision.ts` für diese Vorgänge schickt. Ein Kommando, das
 * sie nicht kennt, lässt den Test scheitern, statt still „gelungen" zu melden.
 */

const machine = vi.hoisted(() => ({
  files: new Map<string, string>(),
  /** Was `haproxy -c` antwortet. */
  checkCode: 0,
  reloadCode: 0,
  version: '3.4.11',
  /** Was gilt, während HAProxy neu lädt. */
  loaded: null as string | null,
  /** Wie oft die Zertifikate gelesen wurden. */
  listings: 0,
  log: [] as string[],
}));

const CFG = '/etc/haproxy/haproxy.cfg';
const DIR = '/etc/haproxy/strix-ca';

/** `'a' 'b'` in seine Wörter zerlegen: `buildCommand` setzt jedes Argument in einfache Anführungszeichen. */
function words(command: string): string[] {
  return [...command.matchAll(/'((?:[^']|'\\'')*)'/g)].map((match) => match[1].replace(/'\\''/g, "'"));
}

// Die Sperre fragt die Rolle des Knotens aus der Datenbank (`tests/sync/guard.test.ts`).
// Hier geht es um die Dateien der Zertifizierungsstellen.
vi.mock('@/lib/dns/delegation', () => ({ delegatedDomains: async () => [] }));
vi.mock('@/lib/settings', async (original) => ({
  ...(await original<typeof import('@/lib/settings')>()),
  getSettings: async () => ({ experimental: ['patterns', 'behaviour', 'lists', 'bot'], publicUrl: null }),
}));
vi.mock('@/lib/auth/site-access', () => ({
  accessContext: async () => ({
    port: 7080, generations: new Map([['ada', 'aaaaaaaaaa'], ['ben', 'bbbbbbbbbb']]), groups: new Map(), returnTo: null,
    people: new Map(['ada', 'ben'].map((id) => [id, { name: id, email: `${id}@example.org`, groups: [] }])),
  }),
}));
vi.mock('@/lib/haproxy/config-version-store', () => ({ captureConfig: async () => true }));
vi.mock('@/lib/sync/role', () => ({ assertProxyWritable: async () => undefined, isReplica: async () => false }));

vi.mock('@/lib/ssh', () => ({
  sshExec: vi.fn(async (_ssh: unknown, command: string) => {
    const out = (stdout: string, code = 0) => ({ code, stdout, stderr: code === 0 ? '' : stdout });
    const { files } = machine;

    // Die Runde von `probeProxy`: Version, Zertifikatsordner, Prüfsumme, die Datei.
    if (command.startsWith(`sha256sum '${CFG}'`)) return out(machine.log.includes('fremd') ? '0'.repeat(64) : 'f'.repeat(64));
    if (command.includes('sha256sum')) {
      const config = files.get(CFG) ?? '';
      return out([`HAProxy version ${machine.version} 2026/01/01`, 'ja', 'f'.repeat(64), config].join(`\n${SECTION_SEP}\n`));
    }
    if (command.startsWith(`for f in '${DIR}'/*.pem`)) {
      return out(
        [...files.entries()]
          .filter(([path]) => path.startsWith(`${DIR}/`))
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([path, content]) => `==> ${path.slice(DIR.length + 1)}\n${content}\n`)
          .join('')
      );
    }
    if (command.startsWith("'awk'")) {
      machine.listings++;
      return out(`==> app.example.org.pem\n${LEAF_CERT}\n`);
    }
    if (command.startsWith('grep -qs')) return (files.get(CFG) ?? '').includes(CLIENT_CERT_LIST) ? out(files.get(CFG)!) : out('', 1);
    if (/^'cat' '[^']+'$/.test(command)) return files.has(words(command)[1]) ? out(files.get(words(command)[1])!) : out('cat: no such file', 1);
    const tee = /'tee' '([^']+)'/.exec(command.split('\n')[0]);
    if (tee) {
      files.set(tee[1], command.slice(command.indexOf('\n') + 1, command.lastIndexOf(`\n${HEREDOC_DELIMITER}`) + 1));
      return out('');
    }
    if (/^'cp' (?:'-a' )?'\/etc\/haproxy\/haproxy\.cfg/.test(command)) {
      const [from, to] = words(command).slice(-2);
      files.set(to, files.get(from)!);
      return out('');
    }
    if (command === `'rm' '-f' '${CFG}.strix-new'`) return files.delete(`${CFG}.strix-new`), out('');
    if (command.startsWith('ls -1 ')) return out('1\n');
    if (command === `'haproxy' '-c' '-f' '${CFG}.strix-new'`) return out('unknown keyword', machine.checkCode);
    if (command.includes('cat > "$1"')) {
      const body = command.slice(command.indexOf('\n') + 1, command.lastIndexOf(`\n${HEREDOC_DELIMITER}`) + 1);
      // `sh -c <skript> sh <ziel> <ordner>`: das Ziel ist `$1`.
      const target = words(command.slice(0, command.indexOf(' <<')))[4];
      files.set(target, body);
      machine.log.push(`write ${target}`);
      return out('');
    }
    if (command.startsWith("'cp' '-a' '--'")) {
      const [, , , from, to] = words(command);
      if (!files.has(from)) return out('cp: no such file', 1);
      files.set(to, files.get(from)!);
      return out('');
    }
    if (command.startsWith("'rm' '-f' '--'")) {
      for (const path of words(command).slice(3)) files.delete(path);
      return out('');
    }
    const copy = /^cat '([^']+)' > '([^']+)'(?: && chmod 644 '[^']+')?$/.exec(command);
    if (copy) {
      if (!files.has(copy[1])) return out('cat: no such file', 1);
      files.set(copy[2], files.get(copy[1])!);
      machine.log.push(`install ${copy[2]}`);
      return out('');
    }
    if (command === `'haproxy' '-c' '-f' '${CFG}'`) {
      machine.log.push('check');
      return out(machine.checkCode === 0 ? 'Configuration file is valid' : 'unable to load CA file', machine.checkCode);
    }
    if (command === "'strix-reload'") {
      machine.log.push('reload');
      machine.loaded = files.get(CLIENT_CERT_LIST) ?? null;
      return out('', machine.reloadCode);
    }
    if (command.startsWith("test -f '")) {
      return out(
        [...command.matchAll(/test -f '([^']+)'/g)].map((match) => (files.has(match[1]) ? 'ja' : 'nein')).join('\n')
      );
    }
    throw new Error(`Die nachgebaute Maschine kennt dieses Kommando nicht: ${command.slice(0, 120)}`);
  }),
}));

const { checkCandidate, precheckCreate, precheckUpdate, readBackendCas, removeBackendCa, saveCaCrl, updateGlobalSettings, uploadBackendCa } = await import('@/lib/haproxy/provision');

const server = { $id: 'local', name: 'test', host: '127.0.0.1', roleReverseProxy: true };

const BASE = `frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/

# END AUTO INTERN SERVICES

# END AUTO INTERN BACKENDS
`;

const INPUT: CreateServiceInput = {
  scope: 'INTERN',
  id: 'app',
  domains: ['app.example.org'],
  servers: [{ name: 'server1', target: '10.0.0.5:8443', weight: null }],
  redirect: null,
  routes: [],
  balance: null,
  sticky: false,
  lockedDomains: [],
  passwordLock: null,
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  healthcheck: true,
  backendTls: 'off',
};

function inspected(name: string, certificate: string): InspectedCa {
  const checked = inspectCaUpload({ name, certificate }, Date.parse('2027-01-01T00:00:00Z'));
  if (!checked.ok) throw new Error(germanText(checked.message));
  return checked.value;
}

async function refused(run: Promise<unknown>): Promise<{ status: number; text: string }> {
  try {
    await run;
  } catch (err) {
    if (err instanceof ApiError) return { status: err.status, text: err.message };
    throw err;
  }
  throw new Error('nicht abgelehnt');
}

const ROOT = inspected('intern', ROOT_CERT);
const BUNDLE = inspected('intern', `${ISSUING_CERT}\n${ROOT_CERT}`);
const FILE = backendCaFile('intern');

beforeEach(() => {
  machine.files = new Map([[CFG, BASE]]);
  machine.checkCode = 0;
  machine.reloadCode = 0;
  machine.version = '3.4.11';
  machine.loaded = null;
  machine.listings = 0;
  machine.log = [];
});

describe('hinterlegen', () => {
  it('legt die Datei ab und lädt nicht neu: noch benutzt sie kein Ziel', async () => {
    const result = await uploadBackendCa(server, ROOT, false);
    expect(result).toEqual({ reloaded: false, usedBy: [] });
    expect(machine.files.get(FILE)).toBe(ROOT.pem);
    expect(machine.log).not.toContain('check');
    expect(machine.log).not.toContain('reload');
    // Die Zwischendatei liegt neben dem Ordner und ist danach weg.
    expect([...machine.files.keys()].sort()).toEqual([CFG, FILE].sort());
    expect((await readBackendCas(server))?.map((ca) => [ca.name, ca.certificates.length])).toEqual([['intern', 1]]);
  });

  it('überschreibt einen vergebenen Namen nicht, solange niemand „ersetzen" sagt', async () => {
    await uploadBackendCa(server, ROOT, false);
    const answer = await refused(uploadBackendCa(server, BUNDLE, false));
    expect(answer.status).toBe(409);
    expect(answer.text).toContain('schon eine Zertifizierungsstelle');
    expect(machine.files.get(FILE)).toBe(ROOT.pem);
  });

  it('ersetzt nichts, was nicht da ist', async () => {
    const answer = await refused(uploadBackendCa(server, ROOT, true));
    expect(answer.status).toBe(404);
    expect(machine.files.has(FILE)).toBe(false);
  });
});

describe('ersetzen', () => {
  it('tauscht eine unbenutzte Datei ohne Neuladen', async () => {
    await uploadBackendCa(server, ROOT, false);
    const result = await uploadBackendCa(server, BUNDLE, true);
    expect(result.reloaded).toBe(false);
    expect(machine.files.get(FILE)).toBe(BUNDLE.pem);
    expect(machine.log).not.toContain('reload');
  });

  it('prüft und lädt neu, wenn ein Ziel die Datei benutzt, und nennt das Ziel', async () => {
    await uploadBackendCa(server, ROOT, false);
    machine.files.set(CFG, addService(BASE, { ...INPUT, backendTls: 'ca:intern' }));
    machine.log = [];
    const result = await uploadBackendCa(server, BUNDLE, true);
    expect(result).toEqual({ reloaded: true, usedBy: ['app'] });
    expect(machine.files.get(FILE)).toBe(BUNDLE.pem);
    // Erst die Datei, dann prüfen, dann laden.
    expect(machine.log.filter((entry) => !entry.startsWith('write'))).toEqual([`install ${FILE}`, 'check', 'reload']);
    expect([...machine.files.keys()].sort()).toEqual([CFG, FILE].sort());
  });

  it('legt die bisherige Datei zurück, wenn HAProxy die neue ablehnt', async () => {
    await uploadBackendCa(server, ROOT, false);
    machine.files.set(CFG, addService(BASE, { ...INPUT, backendTls: 'ca:intern' }));
    machine.checkCode = 1;
    machine.log = [];
    const answer = await refused(uploadBackendCa(server, BUNDLE, true));
    expect(answer.text).toContain('Es wurde nichts geändert');
    expect(machine.files.get(FILE)).toBe(ROOT.pem);
    expect(machine.log).not.toContain('reload');
  });

  it('legt sie auch zurück, wenn das Neuladen scheitert, und lädt mit dem alten Stand', async () => {
    await uploadBackendCa(server, ROOT, false);
    machine.files.set(CFG, addService(BASE, { ...INPUT, backendTls: 'ca:intern' }));
    machine.reloadCode = 1;
    machine.log = [];
    const answer = await refused(uploadBackendCa(server, BUNDLE, true));
    expect(answer.text).toContain('Der vorherige Stand ist zurückgespielt');
    expect(machine.files.get(FILE)).toBe(ROOT.pem);
    expect(machine.log.filter((entry) => entry === 'reload')).toHaveLength(2);
  });
});

describe('entfernen', () => {
  it('nimmt eine unbenutzte Datei weg, ohne Neuladen', async () => {
    await uploadBackendCa(server, ROOT, false);
    const removed = await removeBackendCa(server, 'intern');
    expect(removed.name).toBe('intern');
    expect(machine.files.has(FILE)).toBe(false);
    expect(machine.log).not.toContain('reload');
  });

  it('lehnt ab, solange ein Ziel sie benutzt, und nennt es', async () => {
    await uploadBackendCa(server, ROOT, false);
    machine.files.set(CFG, addService(BASE, { ...INPUT, backendTls: 'ca:intern' }));
    const answer = await refused(removeBackendCa(server, 'intern'));
    expect(answer.status).toBe(409);
    expect(answer.text).toContain('wird noch benutzt: app');
    expect(machine.files.get(FILE)).toBe(ROOT.pem);
  });

  it('lehnt ab, wenn nur eine Pfad-Regel sie benutzt', async () => {
    await uploadBackendCa(server, ROOT, false);
    machine.files.set(
      CFG,
      addService(BASE, {
        ...INPUT,
        routes: [{ name: 'api', paths: ['/api'], servers: [{ name: 'api', target: '10.0.0.6:8443' }], check: false, backendTls: 'ca:intern' }],
      })
    );
    expect((await refused(removeBackendCa(server, 'intern'))).text).toContain('wird noch benutzt: app');
  });

  it('lehnt ab, wenn eine Zeile von Hand die Datei nennt: sonst lüde HAProxy nicht mehr', async () => {
    await uploadBackendCa(server, ROOT, false);
    machine.files.set(CFG, `${BASE}\nbackend von_hand\n    server s 10.0.0.9:443 ssl verify required ca-file ${FILE} verifyhost x.lan\n`);
    const answer = await refused(removeBackendCa(server, 'intern'));
    expect(answer.status).toBe(409);
    expect(answer.text).toContain('in einer Zeile, die Strix nicht geschrieben hat');
    expect(machine.files.has(FILE)).toBe(true);
  });

  it('kennt nur, was hinterlegt ist', async () => {
    expect((await refused(removeBackendCa(server, 'intern'))).status).toBe(404);
  });
});

describe('ein Ziel auf eine Zertifizierungsstelle umstellen', () => {
  const challenge = {} as Parameters<typeof precheckUpdate>[3];

  beforeEach(() => {
    machine.files.set(CFG, addService(BASE, INPUT));
  });

  it('geht, wenn sie hinterlegt ist', async () => {
    await uploadBackendCa(server, ROOT, false);
    const current = await precheckUpdate(server, 'app', { ...INPUT, backendTls: 'ca:intern' }, challenge, WITHOUT_SURFACE_PROTECTION);
    expect(current.id).toBe('app');
  });

  it('wird vor dem Lauf abgelehnt, wenn sie fehlt, mit dem Weg zum Hinterlegen', async () => {
    const answer = await refused(
      precheckUpdate(server, 'app', { ...INPUT, backendTls: 'ca:intern' }, challenge, WITHOUT_SURFACE_PROTECTION)
    );
    expect(answer.status).toBe(409);
    expect(answer.text).toContain('Die Zertifizierungsstelle intern ist nicht hinterlegt');
    expect(answer.text).toContain('Reiter Zertifizierungsstellen');
  });

  it('nennt jede fehlende, auch die einer Pfad-Regel', async () => {
    await uploadBackendCa(server, ROOT, false);
    const answer = await refused(
      precheckUpdate(
        server,
        'app',
        {
          ...INPUT,
          backendTls: 'ca:intern',
          routes: [{ name: 'api', paths: ['/api'], servers: [{ name: 'api', target: '10.0.0.6:8443' }], check: false, backendTls: 'ca:zweite' }],
        },
        challenge,
        WITHOUT_SURFACE_PROTECTION
      )
    );
    expect(answer.text).toContain('Die Zertifizierungsstelle zweite ist nicht hinterlegt');
    expect(answer.text).not.toContain('intern ist');
  });
});

describe('Sperrlisten für Client-Zertifikate', () => {
  const CLIENT = () => inspected('firma', CLIENT_ROOT);
  const CRL_FILE = `${DIR}/firma.crl`;
  const protect = () => machine.files.set(CFG, syncEdge(addService(BASE.replace('certs/\n', 'certs/\n\n    # Globale HTTPS-Settings\n    option forwardfor\n'), { ...INPUT, clientCert: { ca: 'firma', required: true, header: null } })));

  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-05T12:00:00Z') }));
  afterEach(() => void vi.useRealTimers());

  it('eine neue Liste lädt HAProxy, wenn ein Ziel seine Besucher danach prüft', async () => {
    await uploadBackendCa(server, CLIENT(), false);
    expect(await saveCaCrl(server, 'firma', ROOT_CRL)).toMatchObject({ reloaded: false, usedBy: [] });
    expect(machine.files.get(CRL_FILE)?.trim()).toBe(ROOT_CRL);
    protect();
    machine.log = [];
    expect(await saveCaCrl(server, 'firma', ROOT_CRL)).toMatchObject({ reloaded: true, usedBy: ['app'], ca: { crl: { info: { revoked: 1 } } } });
    expect(machine.log).toContain('reload');
    expect(machine.files.get(CLIENT_CERT_LIST)).toContain(
      `/etc/haproxy/certs/app.example.org.pem [ca-file ${DIR}/firma.pem verify required crl-file ${CRL_FILE}] app.example.org\n`
    );
    expect([...machine.files.keys()].filter((path) => path.includes('strix-previous') || path.includes('strix-new'))).toEqual([]);
  });

  it('lehnt HAProxy ab, gilt die alte weiter', async () => {
    await uploadBackendCa(server, { ...CLIENT(), crl: `${ROOT_CRL}\n` }, false);
    protect();
    machine.checkCode = 1;
    await refused(saveCaCrl(server, 'firma', null));
    expect(machine.files.get(CRL_FILE)?.trim()).toBe(ROOT_CRL);
    // Die Liste der Domains ebenso: ohne sie gälten gesperrte Zertifikate nach dem nächsten Start wieder.
    expect(machine.files.get(CLIENT_CERT_LIST)).toContain(`crl-file ${CRL_FILE}`);
  });

  it('eine fremde kommt nicht auf die Platte, und eine neue Stelle nicht neben die alte Liste', async () => {
    await uploadBackendCa(server, { ...CLIENT(), crl: ROOT_CRL }, false);
    expect((await refused(saveCaCrl(server, 'firma', ISSUING_CRL))).text).toContain('stammt nicht');
    const answer = await refused(uploadBackendCa(server, inspected('firma', ROOT_CERT), true));
    expect(answer.status).toBe(409);
    expect(answer.text).toContain('gehört nicht zur neuen');
    expect((await refused(saveCaCrl(server, 'andere', ROOT_CRL))).status).toBe(404);
  });

  it('geht mit der Stelle, und die nicht, solange ein Ziel seine Besucher danach prüft', async () => {
    await uploadBackendCa(server, { ...CLIENT(), crl: ROOT_CRL }, false);
    protect();
    expect((await refused(removeBackendCa(server, 'firma'))).status).toBe(409);
    machine.files.set(CFG, BASE);
    await removeBackendCa(server, 'firma');
    expect([...machine.files.keys()].filter((path) => path.startsWith(DIR))).toEqual([]);
  });
});

describe('Dateien, die zu einer Fassung von haproxy.cfg gehören', () => {
  const MARKED = BASE.replace('certs/\n', 'certs/\n\n    # Globale HTTPS-Settings\n    option forwardfor\n');
  const LOCK = { users: ['ada'], groups: [], key: Buffer.alloc(32, 7).toString('base64') };
  const OWN = [CLIENT_CERT_LIST, USER_MAP_FILE, SHIELD_FILES.challenge];
  const current = (): Record<string, string | undefined> => Object.fromEntries(OWN.map((file) => [file, machine.files.get(file)]));
  const shielded = (text: string, difficulty: 'normal' | 'hard') => syncShield(text, { settings: { ...DEFAULT_SHIELD, bot: 'always', difficulty }, newKey: Buffer.alloc(32, 9).toString('base64') });
  const service: CreateServiceInput = {
    ...INPUT, clientCert: { ca: 'firma', required: true, header: null }, lockedDomains: ['app.example.org'], userLock: LOCK, userHeaders: { ...DEFAULT_USER_HEADERS },
  };
  /** Ein Vorgang, der jede dieser Dateien ändert. */
  const other = (raw: string) => shielded(replaceService(raw, 'app', { ...service, clientCert: { ca: 'firma', required: false, header: null }, userLock: { ...LOCK, users: ['ben'] } }), 'hard');

  beforeEach(async () => {
    await uploadBackendCa(server, inspected('firma', CLIENT_ROOT), false);
    machine.files.set(CFG, syncEdge(shielded(addService(MARKED, service), 'normal')));
    // Einmal einsetzen, was gilt: danach liegen die Dateien dazu da.
    await updateGlobalSettings(server, { httpsLines: ['option forwardfor', 'option httplog'] });
    machine.log = [];
    machine.listings = 0;
  });

  it('eine gelungene Vorschau hinterlässt keine davon', async () => {
    const before = current();
    expect(before[CLIENT_CERT_LIST]).toContain('verify required');
    expect(before[USER_MAP_FILE]).toMatch(/^ada /);
    const candidate = await checkCandidate(server, (probe) => other(probe.raw));
    expect(candidate).toMatchObject({ ok: true, after: expect.stringContaining('optional firma') });
    expect(current()).toEqual(before);
  });

  it('eine abgelehnte auch nicht', async () => {
    const before = current();
    machine.checkCode = 1;
    expect((await checkCandidate(server, (probe) => other(probe.raw))).ok).toBe(false);
    expect(current()).toEqual(before);
  });

  it('hat jemand die Datei inzwischen geändert, bleibt es bei der, die gilt', async () => {
    const before = current();
    const config = machine.files.get(CFG);
    machine.log.push('fremd');
    await updateGlobalSettings(server, { httpsLines: ['option forwardfor'], shield: { ...DEFAULT_SHIELD, bot: 'always', difficulty: 'hard' } });
    expect(machine.files.get(CFG)).toBe(config);
    expect(current()).toEqual(before);
  });

  it('scheitert das Neuladen, lädt der Rückweg die alten', async () => {
    const before = current();
    machine.reloadCode = 1;
    await updateGlobalSettings(server, { httpsLines: ['option forwardfor'], shield: { ...DEFAULT_SHIELD, bot: 'always', difficulty: 'hard' } });
    expect(current()).toEqual(before);
    expect(machine.loaded).toBe(before[CLIENT_CERT_LIST]);
  });

  it('prüfen und neu laden lesen die Zertifikate einmal', async () => {
    await uploadBackendCa(server, inspected('firma', CLIENT_ROOT), true);
    expect(machine.log.filter((entry) => ['check', 'reload'].includes(entry))).toEqual(['check', 'reload']);
    expect(machine.listings).toBe(1);
    machine.listings = 0;
    await updateGlobalSettings(server, { httpsLines: ['option forwardfor'] });
    expect(machine.listings).toBe(1);
  });

  it('zwei Stellen gehen nur, wo HAProxy die Sitzungen dazwischen trennt', async () => {
    await uploadBackendCa(server, ROOT, false);
    const second: CreateServiceInput = { ...INPUT, id: 'zwei', domains: ['zwei.example.org'], clientCert: { ca: 'intern', required: true, header: null } };
    const challenge = {} as Parameters<typeof precheckCreate>[2];
    machine.version = '3.0.26';
    const answer = await refused(precheckCreate(server, second, challenge));
    expect(answer.status).toBe(409);
    expect(answer.text).toContain('Aktualisieren Sie HAProxy');
    await precheckCreate(server, { ...second, clientCert: { ca: 'firma', required: true, header: null } }, challenge);
    machine.version = '3.0.27';
    await precheckCreate(server, second, challenge);
  });
});
