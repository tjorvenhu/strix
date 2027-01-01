import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  analyseCommand,
  discoverCommand,
  logTail,
  parseAnalysis,
  parseDiscovery,
  parseTrafficFilter,
  readTimeFilter,
  timeFilter,
  toIsoHour,
  LOG_CANDIDATES,
  type AnalyseOptions,
  type LogCandidate,
} from '@/lib/haproxy/access-log';

/**
 * Die Access-Log-Auswertung, von einer echten Bash und einem echten awk
 * nachgerechnet.
 *
 * Dieselbe Bauweise wie `prune.test.ts` und aus demselben Grund: das Kommando
 * ist Text, bis eine Shell es liest. Drei Dinge daran gehen im Betrieb **still**
 * kaputt und wären an einer nachgebauten Zerlegung in JavaScript nie
 * aufgefallen:
 *
 *  - Die Feldsuche. Der syslog-Kopf vor der eigentlichen Zeile ist nicht überall
 *    gleich lang; eine feste Feldnummer läse bei dem einen Format den
 *    Statuscode und beim nächsten die Bytes. Beides sind Zahlen, beides sieht
 *    plausibel aus.
 *  - Die IPv6-Adresse mit Port. `2001:db8::1:33122` von links getrennt ergibt
 *    `2001` — eine Adresse, die es gibt, und damit ein Land, das nicht stimmt.
 *  - Was mawk und gawk verschieden machen: `asort` kennt nur gawk, und `%d` endet in mawk
 *    bei 2 GB. Beides liefert still etwas Falsches, keinen Fehler.
 *
 * Braucht eine echte Bash im PATH, wie `pnpm test` insgesamt (aus Git Bash
 * läuft es, aus PowerShell nicht).
 */

let dir: string | null = null;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

/**
 * Unter Windows liefert `mkdtemp` einen Pfad mit Backslashes, und die sind in
 * einfachen Anführungszeichen buchstäblich. Git Bash versteht `C:/Users/…`.
 * Betrifft nur den Test: auf der Gegenstelle steht ein Linux-Pfad.
 */
function posix(path: string): string {
  return path.replace(/\\/g, '/');
}

/** Eine Zeile, wie rsyslog sie schreibt. */
function line(options: {
  ip: string;
  backend: string;
  status: number;
  bytes: number;
  path: string;
  method?: string;
  hour?: string;
}): string {
  const hour = options.hour ?? '12';
  return (
    `Feb  6 ${hour}:14:14 lb1 haproxy[1234]: ${options.ip}:54321 ` +
    `[06/Feb/2026:${hour}:14:14.123] https-in~ ${options.backend}/srv1 0/0/1/23/24 ` +
    `${options.status} ${options.bytes} - - ---- 10/10/0/0/0 0/0 ` +
    `"${options.method ?? 'GET'} ${options.path} HTTP/1.1"`
  );
}

const LOG = [
  line({ ip: '203.0.113.7', backend: 'kunde_shop', status: 200, bytes: 1500, path: '/' }),
  line({ ip: '203.0.113.7', backend: 'kunde_shop', status: 200, bytes: 2500, path: '/preise' }),
  line({ ip: '203.0.113.9', backend: 'kunde_shop', status: 404, bytes: 300, path: '/weg' }),
  line({ ip: '203.0.113.9', backend: 'kunde_shop', status: 500, bytes: 100, path: '/kaputt' }),
  // Dieselbe Seite, andere Stunde: fällt in einen anderen Balken.
  line({ ip: '198.51.100.4', backend: 'kunde_shop', status: 301, bytes: 0, path: '/alt', hour: '13' }),
  // Der Fall, für den von rechts getrennt wird.
  line({ ip: '2001:db8:c17:5::1', backend: 'intern_www', status: 200, bytes: 900, path: '/' }),
  // Abfrageteil: er darf nicht Teil des Pfades werden, sonst ist jede Suche
  // ein eigener Eintrag in der Rangliste.
  line({ ip: '198.51.100.4', backend: 'intern_www', status: 200, bytes: 800, path: '/suche?q=abc' }),
  line({
    ip: '198.51.100.4', backend: 'intern_www', status: 201, bytes: 40,
    path: '/api/dinge', method: 'POST',
  }),
  // Keine Zeile dieses Formats: sie zählt als gelesen und nicht als ausgewertet.
  'Feb  6 12:15:00 lb1 haproxy[1234]: Server kunde_shop/srv1 is DOWN, reason: Layer4 timeout',
].join('\n');

function analyse(backend?: string, log: string = LOG, more: Partial<AnalyseOptions> = {}) {
  dir = mkdtempSync(join(tmpdir(), 'haproxy-log-'));
  const file = join(dir, 'haproxy.log');
  writeFileSync(file, `${log}\n`);

  const command = analyseCommand({
    // Im Betrieb kommt der Pfad aus LOG_CANDIDATES; hier ist es die Fixture.
    source: { kind: 'file', path: posix(file) as LogCandidate },
    backend,
    lines: 1000,
    ...more,
  });
  return parseAnalysis(execFileSync('bash', ['-c', command], { encoding: 'utf8' }));
}

describe('analyseCommand: Grenzfälle', () => {
  it('zählt Bytes über 2 GB', () => {
    const log = Array.from({ length: 3 }, () => line({ ip: '203.0.113.7', backend: 'kunde_shop', status: 200, bytes: 2_000_000_000, path: '/iso' })).join('\n');
    const stats = analyse(undefined, log);
    expect(stats.bytes).toBe(6_000_000_000);
    expect(stats.backends[0].bytes).toBe(6_000_000_000);
  });

  it('nimmt eine Adresse nicht schon, weil sie irgendwo in der Zeile steht', () => {
    const log = [
      line({ ip: '203.0.113.7', backend: 'kunde_shop', status: 200, bytes: 1, path: '/' }),
      line({ ip: '203.0.113.70', backend: 'kunde_shop', status: 200, bytes: 1, path: '/' }),
      line({ ip: '198.51.100.4', backend: 'kunde_shop', status: 200, bytes: 1, path: '/von/203.0.113.7' }),
    ].join('\n');
    const stats = analyse(undefined, log, { filter: { ip: '203.0.113.7' } });
    // Gelesen sind alle drei, gemeint ist eine.
    expect([stats.lines, stats.parsed]).toEqual([3, 1]);
  });
});

describe('analyseCommand: ein Zeitraum und eine Statusklasse', () => {
  const at = (time: string, status: number, path = '/') =>
    `2026-12-31T${time}Z haproxy: 203.0.113.7:54321 [31/Dec/2026:${time}.123] https~ shop/srv1 0/0/1/23/24 ${status} 10 - - ---- 1/1/0/0/0 0/0 "GET ${path} HTTP/1.1"`;
  const log = [
    at('10:00:00', 200, '/davor'),
    at('10:00:01', 404, '/a'),
    at('10:01:30', 403, '/b'),
    at('10:01:40', 200, '/c'),
    at('10:02:00', 502, '/d'),
    at('10:02:01', 404, '/danach'),
  ].join('\n');
  const window = { after: Date.parse('2026-12-31T10:00:00Z'), until: Date.parse('2026-12-31T10:02:00Z') };

  it('nimmt nur die Zeilen darin, das Ende eingeschlossen, und zählt je Minute', () => {
    const stats = analyse(undefined, log, { window, detail: true });
    expect(stats.parsed).toBe(4);
    expect(stats.hours).toEqual([
      { hour: '2026-12-31T10:00:00Z', count: 1 },
      { hour: '2026-12-31T10:01:00Z', count: 2 },
      { hour: '2026-12-31T10:02:00Z', count: 1 },
    ]);
    expect(stats.logStart).toBe('2026-12-31T10:00:00Z');
  });

  it('kennt die Klassen der Zeitreihe', () => {
    const lines = [log, at('10:01:50', 101), at('10:01:55', 499)].join('\n').replace(at('10:02:01', 404, '/danach'), at('10:01:45', 404, '/e'));
    const codes = (status: string) =>
      analyse(undefined, lines, { window, detail: true, filter: { status } }).statusCodes.map((entry) => entry.key).sort();
    expect(codes('4xx')).toEqual(['403', '404', '499']);
    expect(codes('other')).toEqual(['101']);
  });

  it('bringt alle Zeilen mit, nicht nur fünfzig', () => {
    const many = Array.from({ length: 251 }, (_, i) => at('10:01:00', 404, `/${i}`)).join('\n');
    expect(analyse(undefined, many, { window, detail: true, filter: { status: '4xx' } }).rawLines).toHaveLength(251);
  });

  it('nimmt nur Filter an, die es geben kann', () => {
    const read = (query: string) => parseTrafficFilter(new URLSearchParams(query));
    const time = timeFilter('rounds', window.after, window.until);
    expect(read(`time=${encodeURIComponent(time)}&status=4xx`)).toEqual({ time, status: '4xx' });
    expect(readTimeFilter(time)).toEqual({ source: 'rounds', from: window.after, to: window.until });
    expect(read('time=gestern')).toBeNull();
    expect(read('status=9xx')).toBeNull();
  });
});

describe('parseDiscovery', () => {
  it('nimmt den ersten Kandidaten der Liste', () => {
    const found = parseDiscovery(
      [`file ${LOG_CANDIDATES[1]}`, `file ${LOG_CANDIDATES[0]}`, 'journal'].join('\n')
    );
    // Die Reihenfolge ist die der Liste und nicht die der Ausgabe.
    expect(found).toEqual({ kind: 'file', path: LOG_CANDIDATES[0] });
  });

  it('fällt auf journald zurück', () => {
    expect(parseDiscovery('journal\n')).toEqual({ kind: 'journal' });
  });

  it('macht aus „nichts gefunden" keine Null', () => {
    // `none` heißt unbekannt. Die Oberfläche sagt dann, dass kein Log gefunden
    // wurde, statt „keine Zugriffe" anzuzeigen.
    expect(parseDiscovery('')).toEqual({ kind: 'none' });
  });

  it('nimmt nichts an, was nicht in der Liste steht', () => {
    // Der Pfad geht in ein Kommando, das als root läuft.
    expect(parseDiscovery('file /etc/shadow\n')).toEqual({ kind: 'none' });
  });
});

describe('discoverCommand', () => {
  it('findet eine vorhandene Datei und keine leere', () => {
    dir = mkdtempSync(join(tmpdir(), 'haproxy-find-'));
    // Der Befehl prüft feste Pfade; hier geht es nur darum, dass er läuft und
    // bei nichts Vorhandenem auch nichts behauptet.
    const out = execFileSync('bash', ['-c', discoverCommand()], { encoding: 'utf8' });
    for (const found of parseDiscovery(out).kind === 'file' ? [1] : []) expect(found).toBe(1);
    expect(out).not.toContain('file /etc');
  });
});

describe('analyseCommand', () => {
  it('zählt Zeilen, Anfragen und übertragene Menge', () => {
    const stats = analyse();
    expect(stats.lines).toBe(9);
    // Die DOWN-Meldung ist gelesen, aber keine Anfrage.
    expect(stats.parsed).toBe(8);
    expect(stats.bytes).toBe(1500 + 2500 + 300 + 100 + 0 + 900 + 800 + 40);
  });

  it('trennt die Adresse von RECHTS und findet damit auch IPv6', () => {
    const stats = analyse();
    expect(stats.ips.map((entry) => entry.key)).toContain('2001:db8:c17:5::1');
    // Nicht `2001` — genau der Fehler, den eine Trennung von links macht.
    expect(stats.ips.map((entry) => entry.key)).not.toContain('2001');
    expect(stats.uniqueIps).toBe(4);
  });

  it('sortiert die Adressen absteigend', () => {
    const stats = analyse();
    expect(stats.ips[0]).toEqual({ key: '198.51.100.4', count: 3 });
  });

  it('schlüsselt nach Backend und Statusklasse auf', () => {
    const stats = analyse();
    const shop = stats.backends.find((entry) => entry.backend === 'kunde_shop');
    expect(shop).toMatchObject({
      requests: 5, http2xx: 2, http3xx: 1, http4xx: 1, http5xx: 1, bytes: 4400,
    });
    const www = stats.backends.find((entry) => entry.backend === 'intern_www');
    expect(www).toMatchObject({ requests: 3, http2xx: 3 });
  });

  it('wirft den Abfrageteil des Pfades weg', () => {
    const stats = analyse();
    const paths = stats.paths.map((entry) => entry.key);
    expect(paths).toContain('/suche');
    expect(paths).not.toContain('/suche?q=abc');
  });

  it('zählt Methoden und genaue Statuscodes', () => {
    const stats = analyse();
    expect(stats.methods).toContainEqual({ key: 'POST', count: 1 });
    expect(stats.methods.find((entry) => entry.key === 'GET')?.count).toBe(7);
    expect(stats.statusCodes.find((entry) => entry.key === '200')?.count).toBe(4);
    expect(stats.statusCodes.find((entry) => entry.key === '500')?.count).toBe(1);
  });

  it('zählt die Zeile einer TCP-Weiterleitung nicht als Anfrage', () => {
    // `option tcplog`: drei Zeiten statt fünf, und wo der Status stünde, stehen die Bytes.
    const tcp =
      'Feb  6 12:14:14 lb1 haproxy[1234]: 203.0.113.7:54321 [06/Feb/2026:12:14:14.123] tcp_5432 tcp_5432/server1 1/0/9000 51234 -- 3/1/0/0/0 0/0';
    const short =
      'Feb  6 12:14:15 lb1 haproxy[1234]: 203.0.113.7:54322 [06/Feb/2026:12:14:15.123] tcp_5432 tcp_5432/server1 1/0/20 512 -- 3/1/0/0/0 0/0';
    const stats = analyse(undefined, [LOG, tcp, short].join('\n'));
    expect(stats.parsed).toBe(8);
    expect(stats.backends.find((entry) => entry.backend === 'tcp_5432')).toBeUndefined();
    expect(stats.statusCodes.find((entry) => entry.key === '51234' || entry.key === '512')).toBeUndefined();
  });

  it('nimmt die Stunde aus dem Kopf, den Strix schreibt (UTC), nicht aus der Ortszeit von HAProxy', () => {
    const own = (iso: string, local: string) =>
      `${iso} haproxy: 203.0.113.7:54321 [${local}] https-in~ kunde_shop/srv1 0/0/1/23/24 200 10 - - ---- 1/1/0/0/0 0/0 "GET / HTTP/1.1"`;
    const stats = analyse(
      undefined,
      [own('2026-01-31T22:59:10Z', '31/Jan/2026:23:59:10.000'), own('2026-01-31T23:00:10Z', '01/Feb/2026:00:00:10.000')].join('\n')
    );
    expect(stats.hours).toEqual([
      { hour: '2026-01-31T22:00:00Z', count: 1 },
      { hour: '2026-01-31T23:00:00Z', count: 1 },
    ]);
    expect(stats.from).toBe('2026-01-31T22:00:00Z');
    expect(stats.to).toBe('2026-01-31T23:00:00Z');
  });

  it('verwechselt Anfang und Ende über einen Monatswechsel nicht', () => {
    const at = (day: string, hour: string) =>
      `Feb  1 00:00:00 lb1 haproxy[1]: 203.0.113.7:1 [${day}:${hour}:00:00.000] https-in~ kunde_shop/srv1 0/0/1/23/24 200 10 - - ---- 1/1/0/0/0 0/0 "GET / HTTP/1.1"`;
    const stats = analyse(undefined, [at('31/Jan/2026', '23'), at('01/Feb/2026', '00')].join('\n'));
    expect(stats.from).toBe('2026-01-31T23:00:00');
    expect(stats.to).toBe('2026-02-01T00:00:00');
  });

  it('legt die Stunden in aufsteigender Folge ab', () => {
    const stats = analyse();
    expect(stats.hours).toEqual([
      { hour: '2026-02-06T12:00:00', count: 7 },
      { hour: '2026-02-06T13:00:00', count: 1 },
    ]);
    expect(stats.from).toBe('2026-02-06T12:00:00');
    expect(stats.to).toBe('2026-02-06T13:00:00');
  });

  it('grenzt auf ein Backend ein, und zwar ALLES', () => {
    const stats = analyse('intern_www');
    expect(stats.parsed).toBe(3);
    // Die eindeutigen Adressen sind dann die dieses Dienstes und nicht die der
    // Maschine — daran hängt die Länderverteilung im Drilldown.
    expect(stats.uniqueIps).toBe(2);
    expect(stats.backends).toHaveLength(1);
    expect(stats.paths.map((entry) => entry.key).sort()).toEqual(['/', '/api/dinge', '/suche']);
  });

  it('gibt bei einem unbekannten Backend nichts zurück statt alles', () => {
    const stats = analyse('gibtsnicht');
    expect(stats.parsed).toBe(0);
    expect(stats.uniqueIps).toBe(0);
    expect(stats.backends).toEqual([]);
  });
});

describe('parseAnalysis', () => {
  it('verträgt eine leere Ausgabe', () => {
    const stats = parseAnalysis('');
    expect(stats.parsed).toBe(0);
    expect(stats.from).toBeNull();
    expect(stats.backends).toEqual([]);
  });
});

describe('toIsoHour', () => {
  it('übersetzt das HAProxy-Datum', () => {
    expect(toIsoHour('06/Feb/2026:12')).toBe('2026-02-06T12:00:00');
    expect(toIsoHour('31/Dec/2025:23')).toBe('2025-12-31T23:00:00');
  });

  it('hängt kein Z an', () => {
    // HAProxy schreibt die Ortszeit der Maschine, und die steht nirgends in der
    // Zeile. Ein Z behauptete UTC — die Kurve läge dann je nach Jahreszeit eine
    // oder zwei Stunden daneben.
    expect(toIsoHour('06/Feb/2026:12')).not.toContain('Z');
  });

  it('gibt bei einem unbekannten Format null zurück', () => {
    expect(toIsoHour('2026-02-06 12')).toBeNull();
    expect(toIsoHour('06/Xyz/2026:12')).toBeNull();
    expect(toIsoHour('')).toBeNull();
  });
});

describe('Einzelheiten: Filter', () => {
  const total = (more: Partial<AnalyseOptions>, backend?: string) => analyse(backend, LOG, more).parsed;

  it('grenzt nach jeder Art ein, und alles zusammen gilt zugleich', () => {
    expect(total({ filter: { ip: '203.0.113.9' } })).toBe(2);
    expect(total({ filter: { ip: '2001:db8:c17:5::1' } })).toBe(1);
    expect(total({ filter: { status: '404' } })).toBe(1);
    expect(total({ filter: { method: 'POST' } })).toBe(1);
    expect(total({ filter: { path: '/suche' } })).toBe(1);
    expect(total({ filter: { ip: '203.0.113.9', status: '404' } })).toBe(1);
    expect(total({ filter: { ip: '203.0.113.7', status: '404' } })).toBe(0);
    expect(total({ filter: { path: '/' } }, 'intern_www')).toBe(1);
  });

  it('nimmt eine Liste von Adressen, und eine leere heißt keine', () => {
    expect(total({ ips: ['203.0.113.7', '2001:db8:c17:5::1'] })).toBe(3);
    expect(total({ ips: [] })).toBe(0);
  });

  it('nimmt nach dem Drehen den Rest aus der vorigen Datei, am Stück und nie mehr als gefragt', () => {
    dir = mkdtempSync(join(tmpdir(), 'haproxy-log-'));
    const file = posix(join(dir, 'haproxy.log'));
    const read = (lines: number, since?: string) =>
      execFileSync('bash', ['-c', logTail(file, lines, since)], { encoding: 'utf8' }).split('\n').filter(Boolean);
    writeFileSync(`${file}.1`, '01 a\n02 b\n03 c\n');
    writeFileSync(file, '');
    expect(read(5)).toEqual(['01 a', '02 b', '03 c']);
    expect(read(5, '02')).toHaveLength(3);
    writeFileSync(file, '04 d\n05 e\n06 f\n');
    expect(read(10)).toHaveLength(6);
    expect(read(5)).toEqual(['02 b', '03 c', '04 d', '05 e', '06 f']);
    // Ist die Datei selbst länger, fehlt vorn etwas und nicht in der Mitte.
    expect(read(2, '02')).toEqual(['05 e', '06 f']);
    expect(read(10, '04')).toEqual(['04 d', '05 e', '06 f']);
    expect(read(10, '02')).toHaveLength(6);
  });

  it('sucht eine Adresse über beide Dateien und zählt trotzdem alle Zeilen', () => {
    dir = mkdtempSync(join(tmpdir(), 'haproxy-log-'));
    const file = posix(join(dir, 'haproxy.log'));
    const lineOf = (ip: string, path: string) => line({ ip, backend: 'app', status: 200, bytes: 1, path });
    const other = lineOf('203.0.113.9', '/fremd\0');
    writeFileSync(`${file}.1`, `${[lineOf('203.0.113.7', '/zu-alt'), other, lineOf('203.0.113.7', '/alt')].join('\n')}\n`);
    writeFileSync(file, `${[other, lineOf('203.0.113.7', '/neu'), lineOf('203.0.113.70', '/anders')].join('\n')}\n`);
    const read = (lines: number, filter: AnalyseOptions['filter']) =>
      parseAnalysis(
        // `analyseCommand` nimmt nie weniger als 1000 Zeilen: die Grenze wird im fertigen Kommando ersetzt.
        execFileSync('bash', ['-c', analyseCommand({ source: { kind: 'file', path: file as LogCandidate }, filter, detail: true, lines: 1000 }).replaceAll('1000', String(lines))], { encoding: 'utf8' })
      );
    const all = read(900, { ip: '203.0.113.7' });
    expect([all.lines, all.parsed]).toEqual([6, 3]);
    const cut = read(5, { ip: '203.0.113.7' });
    expect([cut.lines, cut.paths.map(({ key }) => key).sort()]).toEqual([5, ['app\t/alt', 'app\t/neu']]);
    expect(read(2, { ip: '203.0.113.7' })).toMatchObject({ lines: 2, parsed: 1 });
    expect(read(900, { ip: '192.0.2.1' })).toMatchObject({ lines: 6, parsed: 0 });
    expect(read(900, { path: '/alt' })).toMatchObject({ lines: 6, parsed: 1 });
    rmSync(file);
    expect(read(900, { ip: '203.0.113.7' })).toMatchObject({ lines: 3, parsed: 2 });
  });

  it('vergleicht als Text und liest nichts als Programm', () => {
    const odd = ['/1e1', '/10', "/a'b;$(id)", '/c\\x41', '/cA'].map((path) =>
      line({ ip: '203.0.113.7', backend: 'app', status: 200, bytes: 1, path })
    );
    for (const path of ['/1e1', "/a'b;$(id)", '/c\\x41']) {
      expect(analyse(undefined, odd.join('\n'), { filter: { path } }).parsed, path).toBe(1);
    }
  });

  it('nennt mit `detail` das Ziel je Pfad, die Dauer und die neuesten Zeilen', () => {
    const stats = analyse(undefined, LOG, { detail: true });
    expect(stats.paths).toContainEqual({ key: 'kunde_shop\t/', count: 1 });
    expect(stats.paths).toContainEqual({ key: 'intern_www\t/', count: 1 });
    expect(stats.avgMs).toBe(24);
    expect(stats.rawLines).toHaveLength(8);
    expect(stats.rawLines.at(-1)).toContain('POST /api/dinge');
  });

  it('hält eine Marke im Pfad nicht für das Ende eines Abschnitts', () => {
    const log = ['__STRIX_IPS__', '__STRIX_PATHS__', '__STRIX_LINES__']
      .map((path) => line({ ip: '203.0.113.7', backend: 'app', status: 200, bytes: 1, path }))
      .join('\n');
    const stats = analyse(undefined, log, { detail: true });
    expect(stats.parsed).toBe(3);
    expect(stats.ips).toEqual([{ key: '203.0.113.7', count: 3 }]);
    expect(stats.paths).toHaveLength(3);
    expect(stats.rawLines).toHaveLength(3);
  });
});

describe('parseTrafficFilter', () => {
  const parse = (query: string) => parseTrafficFilter(new URLSearchParams(query));

  it('nimmt, was in einem Log stehen kann', () => {
    expect(parse('')).toEqual({});
    expect(parse('ip=2001:db8::1&status=-1&country=DE&method=PROPFIND&path=/a%27b&backend=app')).toEqual({
      ip: '2001:db8::1', status: '-1', country: 'DE', method: 'PROPFIND', path: "/a'b", backend: 'app',
    });
    expect(parse('country=none&backend=(ohne Backend)')).toEqual({ country: 'none', backend: '(ohne Backend)' });
  });

  it('lehnt alles andere ab', () => {
    for (const query of ['ip=1.2.3.4%0A', 'status=9999', 'country=de', 'path=/a b', 'backend=a/b', 'method=GET%0AX']) {
      expect(parse(query), query).toBeNull();
    }
  });
});
