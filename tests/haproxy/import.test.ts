import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import {
  parseImport,
  assessImport,
  importHooks,
  certificateLoad,
  importTextError,
  newScopeError,
  suggestScopeName,
  IMPORT_MAX_BYTES,
  LE_CERTS_PER_DOMAIN_WEEK,
  type ImportEntry,
  type ImportEnvironment,
} from '@/lib/haproxy/import';
import {
  addScope,
  addService,
  assignServiceId,
  parseHaproxyConfig,
  parseScopes,
  toCreateInput,
  validateCreateInput,
} from '@/lib/haproxy/config';
import { addStream, assignStreamId, parseStreams, validateStreamInput } from '@/lib/haproxy/streams';
import { toStreamInput } from '../helpers/stream-input';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { createTranslator, germanText, translate, type Message } from '@/lib/i18n/translate';

const de = (message: Message | null) => (message ? germanText(message) : message);

/**
 * Der Import einer fremden Konfiguration (`lib/haproxy/import.ts`).
 *
 * Das Fixture ist eine gewachsene Datei, wie man sie von einem Server
 * mitnimmt: zwei HTTP-Frontends, ACLs in allen üblichen Schreibweisen, eine
 * Weiterleitung, Pfad-Regeln, Lastverteilung mit Gewichten, TCP, Header,
 * `timeout tunnel`, Kommentare, eine Fortsetzungszeile, und daneben alles,
 * was bewusst nicht übernommen wird. Jeder Eintrag hat hier seine Erwartung.
 */

const SAMPLE = readFileSync('tests/haproxy/fixtures/import-sample.cfg', 'utf8');
const RESULT = parseImport(SAMPLE);

function entry(key: string): ImportEntry {
  const found = RESULT.entries.find((e) => e.key === key);
  if (!found) throw new Error(`Kein Eintrag ${key}. Da sind: ${RESULT.entries.map((e) => e.key).join(', ')}`);
  return found;
}

function skippedAt(line: number): string[] {
  return RESULT.skipped.filter((s) => s.line === line).map((s) => s.reason);
}

const FRESH = addScope(renderBaseConfig({ ipv6: false, errorStatuses: [503] }), 'IMPORTIERT');

function env(overrides: Partial<ImportEnvironment> = {}): ImportEnvironment {
  return {
    config: FRESH,
    exposure: 'public',
    dnsHooks: ['dns_cf'],
    dnsHook: null,
    acmeReady: true,
    busyPorts: {},
    ...overrides,
  };
}

describe('parseImport: was übernommen wird', () => {
  it('findet genau diese Einträge', () => {
    expect(RESULT.entries.map((e) => e.key).sort()).toEqual(
      [
        'http:a.example.org,b.example.org',
        'http:admin.example.org',
        'http:alt.example.org',
        'http:*.apps.example.org',
        'http:blog.example.org,sni.example.org',
        'http:coolify.example.org',
        'http:dead.example.org',
        'http:inline.example.org',
        'http:kunde.example,*.kunde.example',
        'http:lb.example.org',
        'http:shop.example.org,www.shop.example.org',
        'tcp:2525',
        'tcp:5432',
        'tls:a.example.org',
      ].sort()
    );
  });

  it('Lastverteilung mit Healthcheck, Headern und timeout tunnel; der Port in der Domain fällt weg', () => {
    const shop = entry('http:shop.example.org,www.shop.example.org');
    expect(shop.problems).toEqual([]);
    expect(shop.kind).toBe('balance');
    expect(shop.service).toMatchObject({
      domains: ['shop.example.org', 'www.shop.example.org'],
      servers: [
        { name: 'web1', target: '10.0.0.11:8080', weight: null },
        { name: 'web2', target: '10.0.0.12:8080', weight: null },
      ],
      balance: 'roundrobin',
      healthcheck: true,
      tunnel: true,
      // Anführungszeichen und das Leerzeichen darin kommen als Wert an.
      requestHeaders: [{ name: 'X-Shop', value: 'eins zwei' }],
      responseHeaders: [{ name: 'X-Frame-Options', value: 'SAMEORIGIN' }],
      redirect: null,
      routes: [],
    });
    // Die bisherige Prüfung war eine andere als die von Strix. Das steht da.
    expect(shop.notes.join(' ')).toContain('GET /health');
  });

  it('req.hdr(Host) mit -m str und ssl_fc_sni gehen in einen Eintrag, wenn sie dasselbe Ziel haben', () => {
    const blog = entry('http:blog.example.org,sni.example.org');
    expect(blog.kind).toBe('proxy');
    expect(blog.service?.servers).toEqual([{ name: 'blog', target: '10.0.0.20:80', weight: null }]);
  });

  it('hdr_end mit führendem Punkt wird eine Wildcard', () => {
    expect(entry('http:*.apps.example.org').service?.domains).toEqual(['*.apps.example.org']);
  });

  it('hdr_dom wird Domain und Wildcard, und der Unterschied steht als Hinweis da', () => {
    const kunde = entry('http:kunde.example,*.kunde.example');
    expect(kunde.service?.domains).toEqual(['kunde.example', '*.kunde.example']);
    expect(kunde.notes.join(' ')).toContain('hdr_dom');
  });

  it('Pfad-Regeln vor der Hauptweiche werden Pfad-Regeln, timeout tunnel in jeder Schreibweise', () => {
    const coolify = entry('http:coolify.example.org');
    expect(coolify.problems).toEqual([]);
    expect(coolify.service).toMatchObject({
      servers: [{ name: 'coolify', target: '10.0.0.30:8000', weight: null }],
      tunnel: true,
      routes: [
        { name: 'terminal', paths: ['/terminal/ws'], servers: [{ name: 'coolify', target: '10.0.0.30:6002' }], check: false },
        { name: 'realtime', paths: ['/app'], servers: [{ name: 'coolify', target: '10.0.0.30:6001' }], check: false },
      ],
    });
  });

  it('Gewichte und Sitzungsbindung; ein anderer Cookie-Name ist ein Hinweis', () => {
    const lb = entry('http:lb.example.org');
    expect(lb.service).toMatchObject({
      balance: 'leastconn',
      sticky: true,
      servers: [
        { name: 'lb1', target: '10.0.0.41:80', weight: 3 },
        { name: 'lb2', target: '10.0.0.42:80', weight: 1 },
      ],
    });
    expect(lb.notes.join(' ')).toContain('STRIXSRV');
  });

  it('eine Weiche mit „or", ein Kommentar hinter der server-Zeile', () => {
    const multi = entry('http:a.example.org,b.example.org');
    expect(multi.problems).toEqual([]);
    // Bei einem Ziel entfällt die Verbindungsprüfung ohne Folgen für den
    // Verkehr, und das wird gesagt.
    expect(multi.service?.healthcheck).toBe(false);
    expect(multi.notes.join(' ')).toContain('Verbindungsprüfung entfällt');
  });

  it('eine Weiterleitung im Frontend wird eine HTTP-Weiterleitung', () => {
    const old = entry('http:alt.example.org');
    expect(old.kind).toBe('redirect');
    expect(old.service).toMatchObject({
      redirect: { to: 'https://www.example.org', keepPath: false, permanent: true },
      servers: [],
    });
  });

  it('TCP: listen mit Absenderliste und frontend mit default_backend', () => {
    expect(entry('tcp:5432').stream).toEqual({
      scope: '',
      id: '',
      name: 'Datenbank Büro',
      port: 5432,
      servers: [
        { name: 'db1', target: '10.0.0.70:5432', weight: null },
        { name: 'db2', target: '10.0.0.71:5432', weight: null },
      ],
      balance: 'leastconn',
      check: true,
      allowedSources: ['10.0.0.0/8', '192.0.2.10'],
    });
    expect(entry('tcp:2525').stream).toMatchObject({
      port: 2525,
      servers: [{ name: 'mail', target: '10.0.0.80:25', weight: null }],
      allowedSources: [],
    });
  });

  it('jede erzeugte Eingabe besteht die Prüfung von config.ts bzw. streams.ts', () => {
    const ready = RESULT.entries.filter((e) => e.problems.length === 0);
    expect(ready.length).toBe(10);
    for (const e of ready) {
      if (e.service) expect(validateCreateInput({ ...e.service, scope: 'IMPORTIERT', id: 'x' }), e.key).toBeNull();
      if (e.stream) expect(validateStreamInput({ ...e.stream, scope: 'IMPORTIERT', id: 'x' }), e.key).toBeNull();
    }
  });
});

describe('parseImport: was nicht übernommen wird, mit Grund', () => {
  it('eine Regel für die Domain, die Strix nicht abbildet, macht den Eintrag unvollständig', () => {
    const admin = entry('http:admin.example.org');
    expect(admin.service).toBeNull();
    expect(admin.problems.join(' ')).toContain('Zeile 48');
    expect(skippedAt(48)[0]).toContain('http-request deny');
  });

  it('eine Weiche mit Bedingung, die jede Domain treffen kann, sperrt alles darunter', () => {
    expect(skippedAt(60)[0]).toContain('beg');
    expect(entry('http:dead.example.org').problems.join(' ')).toContain('Zeile 60');
    expect(entry('http:inline.example.org').problems.join(' ')).toContain('Zeile 60');
  });

  it('eine Weiche, die nie zum Zug kam, wird genannt', () => {
    expect(skippedAt(62)[0]).toContain('kam nie zum Zug');
  });

  it('IPv6-Ziele kennt Strix nicht', () => {
    expect(entry('http:inline.example.org').problems.join(' ')).toContain('IPv6');
  });

  it('SNI-Weichen auf einem anderen Port als 443 nicht', () => {
    const tls = entry('tls:a.example.org');
    expect(tls.stream).toBeNull();
    expect(tls.problems.join(' ')).toContain('SNI');
  });

  it('global, defaults, userlist, Lua, Statistik, die Umleitung auf HTTPS, default_backend und ein unbenutztes Backend', () => {
    const reasons = RESULT.skipped.map((s) => `${s.line} ${s.reason}`).join('\n');
    expect(skippedAt(2)[0]).toContain('Globale Einstellungen');
    expect(skippedAt(5)[0]).toContain('Lua');
    expect(skippedAt(8)[0]).toContain('Vorgaben');
    expect(skippedAt(16)[0]).toContain('Benutzerlisten');
    expect(skippedAt(22)[0]).toContain('HTTPS');
    expect(skippedAt(65)[0]).toContain('unbekannte Domains');
    expect(reasons).toMatch(/Auf dieses Backend zeigt keine Weiche/);
    expect(reasons).toMatch(/Statistikseite/);
    // Die TLS-Zeile des Frontends: einmal und mit dem Satz zu den Zertifikaten.
    expect(skippedAt(25).join(' ')).toContain('Zertifikate');
  });
});

describe('parseImport: Einzelheiten', () => {
  // Mit `defaults`: ohne `mode http` dort liefen die Backends in HAProxys
  // eigener Vorgabe, und die ist tcp.
  const frontend = (rules: string, backends = 'backend web\n    server web 10.0.0.1:80\n') =>
    parseImport(`defaults\n    mode http\nfrontend f\n    bind :443 ssl crt /x/\n${rules}\n${backends}`);

  it('übernimmt kein Ziel, dessen Frontend den Zugriff für alle beschränkt', () => {
    // Nur aus dem Büro erreichbar: importiert fiele die Regel weg, und die Seite wäre offen.
    for (const rule of ['http-request deny if !{ src 10.0.0.0/8 }', 'http-request auth realm intern', 'tcp-request connection reject if !{ src 10.0.0.0/8 }']) {
      const r = frontend(`    ${rule}\n    acl a hdr(host) -i a.example.org\n    use_backend web if a`);
      expect(r.entries[0].problems.join(' '), rule).toContain('beschränkt den Zugriff');
    }
    // Ein Header für alle bleibt ein Hinweis, kein Grund.
    const harmless = frontend('    http-response set-header X-Frame-Options DENY\n    acl a hdr(host) -i a.example.org\n    use_backend web if a');
    expect(harmless.entries[0].problems).toEqual([]);
  });

  it('übernimmt kein Ziel aus einem abgeschalteten Frontend', () => {
    const r = frontend('    disabled\n    acl a hdr(host) -i a.example.org\n    use_backend web if a');
    expect(r.entries[0].problems.join(' ')).toContain('abgeschaltet');
  });

  it('nimmt einen benannten defaults-Block als den, der für alles danach gilt', () => {
    const r = parseImport('defaults web\n    mode http\nlisten app\n    bind :8080\n    server a 10.0.0.1:80 check\n');
    // Kein TCP-Eintrag: der Abschnitt ist HTTP, weil der letzte defaults davor es sagt.
    expect(r.entries.filter((entry) => entry.kind === 'tcp')).toEqual([]);
  });

  it('ein Backend mit mode tcp passt nicht hinter ein HTTP-Frontend', () => {
    const r = parseImport(
      'frontend f\n    mode http\n    bind :443 ssl crt /x/\n    acl a hdr(host) -i a.example.org\n    use_backend web if a\nbackend web\n    mode tcp\n    server web 10.0.0.1:80\n'
    );
    expect(r.entries[0].problems.join(' ')).toContain('mode tcp');
  });

  it('ein Backend ohne mode und ohne defaults folgt dem HTTP-Frontend, das es benutzt', () => {
    // HAProxy nähme ein tcp-Backend hinter einem HTTP-Frontend gar nicht an:
    // so etwas ist ein Ausschnitt ohne seinen Block defaults.
    const r = parseImport(
      'frontend f\n    mode http\n    bind :443 ssl crt /x/\n    acl a hdr(host) -i a.example.org\n    use_backend web if a\nbackend web\n    server web 10.0.0.1:80\n    timeout tunnel 1h\n'
    );
    expect(r.entries[0].problems).toEqual([]);
    expect(r.entries[0].service?.tunnel).toBe(true);
  });

  it('ein Ausschnitt ohne mode und ohne defaults, der HTTP benutzt, gilt als HTTP, mit Hinweis', () => {
    const r = parseImport(
      'frontend f\n    bind :443 ssl crt /x/\n    acl a hdr(host) -i a.example.org\n    use_backend web if a\nbackend web\n    server web 10.0.0.1:80\n'
    );
    expect(r.entries[0].kind).toBe('proxy');
    expect(r.entries[0].problems).toEqual([]);
    expect(r.entries[0].notes.join(' ')).toContain('gilt er als mode http');
  });

  it('ein Abschnitt ohne mode, der nichts von HTTP benutzt, bleibt tcp', () => {
    const r = parseImport('listen db\n    bind :5432\n    server db1 10.0.0.31:5432\n');
    expect(r.entries[0].kind).toBe('tcp');
  });

  it('Groß- und Kleinschreibung in Schlüsselwörtern und Domains', () => {
    const r = frontend('    acl h HDR(Host) -i Shop.Example.ORG\n    use_backend web if h');
    expect(r.entries[0].service?.domains).toEqual(['shop.example.org']);
  });

  it('eine Pfad-Regel unter der Hauptweiche kam nie zum Zug und fällt weg, der Eintrag bleibt', () => {
    const r = frontend(
      '    acl h hdr(host) -i a.example.org\n    acl p path_beg /api\n    use_backend web if h\n    use_backend api if h p',
      'backend web\n    server web 10.0.0.1:80\nbackend api\n    server api 10.0.0.2:80\n'
    );
    expect(r.entries[0].problems).toEqual([]);
    expect(r.entries[0].service?.routes).toEqual([]);
    expect(r.skipped.some((s) => s.reason.includes('kam nie zum Zug'))).toBe(true);
  });

  it('eine Domain, die eine Wildcard davor schon bedient: in Strix käme sie zuerst, also nicht übernommen', () => {
    const r = frontend(
      '    acl w hdr_end(host) -i .example.org\n    acl a hdr(host) -i app.example.org\n    use_backend web if w\n    use_backend web2 if a',
      'backend web\n    server web 10.0.0.1:80\nbackend web2\n    server web 10.0.0.2:80\n'
    );
    const app = r.entries.find((e) => e.domains.includes('app.example.org'))!;
    expect(app.problems.join(' ')).toContain('greift vorher');
    expect(r.entries.find((e) => e.domains.includes('*.example.org'))!.problems).toEqual([]);
  });

  it('„unless", Negation und zwei Domain-Bedingungen zugleich werden nicht gedeutet', () => {
    const r = frontend(
      '    acl a hdr(host) -i a.example.org\n    acl b hdr(host) -i b.example.org\n    acl o src 192.0.2.1\n' +
        '    use_backend web if a !o\n    use_backend web if a b\n    use_backend web unless b'
    );
    expect(r.entries.find((e) => e.domains.includes('a.example.org'))!.problems.length).toBeGreaterThan(0);
    expect(r.entries.find((e) => e.domains.includes('b.example.org'))!.problems.length).toBeGreaterThan(0);
  });

  it('ein \\ am Zeilenende ist keine Fortsetzung: HAProxy lädt das nicht, also wird nichts verbunden', () => {
    const r = frontend(
      '    acl a hdr(host) -i a.example.org\n    use_backend web if a',
      'backend web\n    server web 10.0.0.1:80 \\\n        check\n'
    );
    expect(r.entries[0].service).toBeNull();
    expect(r.entries[0].problems.join(' ')).toContain('setzt in HAProxy keine Zeile fort');
  });

  it('Code 308 und eine Weiterleitung mit drop-query kennt Strix nicht', () => {
    const r = frontend(
      '    acl a hdr(host) -i a.example.org\n    acl b hdr(host) -i b.example.org\n' +
        '    http-request redirect prefix https://x.example.org code 308 if a\n' +
        '    redirect location https://y.example.org drop-query if b'
    );
    expect(r.entries.every((e) => e.service === null)).toBe(true);
  });

  it('eine Weiterleitung mit prefix und ohne Code wird 302 mit Pfad', () => {
    const r = frontend('    acl a hdr(host) -i a.example.org\n    redirect prefix https://x.example.org if a');
    expect(r.entries[0].service?.redirect).toEqual({ to: 'https://x.example.org', keepPath: true, permanent: false });
  });

  it('Kommentare, auch hinter einer Zeile, und ein # in Anführungszeichen', () => {
    const r = frontend(
      '    # acl alt hdr(host) -i alt.example.org\n    acl a hdr(host) -i a.example.org # Hauptseite\n    use_backend web if a',
      'backend web\n    http-response set-header X-Note "a#b"\n    server web 10.0.0.1:80\n'
    );
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].service?.responseHeaders).toEqual([{ name: 'X-Note', value: 'a#b' }]);
  });

  it('ein Header mit Ausdruck oder Umgebungsvariable ist kein fester Text', () => {
    for (const line of ['http-request set-header X-Real-IP %[src]', 'http-request set-header X-Env "$HOME"']) {
      const r = frontend(
        '    acl a hdr(host) -i a.example.org\n    use_backend web if a',
        `backend web\n    ${line}\n    server web 10.0.0.1:80\n`
      );
      expect(r.entries[0].service, line).toBeNull();
    }
    // `%%` ist ein Prozentzeichen, kein Ausdruck.
    const ok = frontend(
      '    acl a hdr(host) -i a.example.org\n    use_backend web if a',
      'backend web\n    http-response set-header X-Rate "100%%"\n    server web 10.0.0.1:80\n'
    );
    expect(ok.entries[0].service?.responseHeaders).toEqual([{ name: 'X-Rate', value: '100%' }]);
  });

  it('Parameter auf der server-Zeile, die Strix nicht schreibt, machen den Eintrag nicht übernehmbar', () => {
    const r = frontend(
      '    acl a hdr(host) -i a.example.org\n    use_backend web if a',
      'backend web\n    server web 10.0.0.1:443 check inter 2s ssl verify none\n'
    );
    expect(r.entries[0].problems.join(' ')).toContain('inter 2s');
    expect(r.entries[0].service).toBeNull();
  });

  describe('HTTPS zum Ziel (ssl auf der server-Zeile)', () => {
    const rules = '    acl a hdr(host) -i a.example.org\n    use_backend web if a';
    const one = (line: string, global = '') =>
      parseImport(
        `${global}defaults\n    mode http\nfrontend f\n    bind :443 ssl crt /x/\n${rules}\nbackend web\n    ${line}\n`
      ).entries[0];

    it('verify none mit der Domain der Anfrage als SNI: HTTPS ohne Prüfung, ohne Hinweis', () => {
      const e = one('server web 10.0.0.1:8006 check ssl verify none sni req.hdr(host) check-sni a.example.org');
      expect(e.problems).toEqual([]);
      expect(e.service?.backendTls).toBe('insecure');
      expect(e.service?.healthcheck).toBe(false);
      expect(e.notes.join(' ')).not.toContain('SNI');
      expect(e.extras).toContain('HTTPS zum Ziel');
    });

    it('verify none ohne oder mit festem SNI: übernommen, mit Hinweis', () => {
      for (const line of ['server web 10.0.0.1:443 ssl verify none', 'server web 10.0.0.1:443 ssl verify none sni str(pve.lan) check-ssl']) {
        const e = one(line);
        expect(e.problems, line).toEqual([]);
        expect(e.service?.backendTls, line).toBe('insecure');
        expect(e.notes.join(' '), line).toContain('Domain der Anfrage als SNI');
      }
    });

    it('verify required gegen die CAs des Systems mit SNI aus dem Host: HTTPS mit Prüfung', () => {
      for (const sni of ['req.hdr(host)', 'req.hdr(host),field(1,:)', 'hdr(Host),lower']) {
        const e = one(`server web 10.0.0.1:443 ssl verify required ca-file @system-ca sni ${sni}`);
        expect(e.problems, sni).toEqual([]);
        expect(e.service?.backendTls, sni).toBe('verify');
        expect(e.extras, sni).toContain('HTTPS zum Ziel, Zertifikat geprüft');
      }
    });

    it('verify required gegen eine hinterlegte Zertifizierungsstelle: übernommen, mit ihrem Namen', () => {
      for (const sni of ['req.hdr(host)', 'req.hdr(host),field(1,:)']) {
        const e = one(`server web 10.0.0.1:443 ssl verify required ca-file /etc/haproxy/strix-ca/intern-root.pem sni ${sni}`);
        expect(e.problems, sni).toEqual([]);
        expect(e.service?.backendTls, sni).toBe('ca:intern-root');
        expect(e.extras, sni).toContain('HTTPS zum Ziel, Zertifikat geprüft gegen intern-root');
      }
    });

    it('ein fester SNI mit Prüfung wird der Name im Zertifikat, mit oder ohne verifyhost', () => {
      const cases: [string, string, string][] = [
        ['ca-file @system-ca sni str(intern.lan)', 'verify', 'intern.lan'],
        ['ca-file @system-ca sni str(Intern.LAN) verifyhost intern.lan', 'verify', 'intern.lan'],
        ['ca-file /etc/haproxy/strix-ca/intern-root.pem sni str(app01.intern.example)', 'ca:intern-root', 'app01.intern.example'],
        ['verifyhost app01.intern.example ca-file /etc/haproxy/strix-ca/intern-root.pem sni str(app01.intern.example) check-sni app01.intern.example', 'ca:intern-root', 'app01.intern.example'],
      ];
      for (const [words, tls, host] of cases) {
        const e = one(`server web 10.0.0.1:443 ssl verify required ${words}`);
        expect(e.problems, words).toEqual([]);
        expect(e.service?.backendTls, words).toBe(tls);
        expect(e.service?.backendVerifyHost, words).toBe(host);
        expect(e.extras, words).toContain(`Name im Zertifikat: ${host}`);
        expect(e.notes.join(' '), words).not.toContain('SNI');
      }
    });

    it('nur verifyhost: übernommen, mit dem Hinweis, dass der Name jetzt als SNI hinausgeht', () => {
      const e = one('server web 10.0.0.1:443 ssl verify required ca-file @system-ca verifyhost app01.intern.example');
      expect(e.problems).toEqual([]);
      expect(e.service?.backendTls).toBe('verify');
      expect(e.service?.backendVerifyHost).toBe('app01.intern.example');
      expect(e.notes.join(' ')).toContain('app01.intern.example als SNI');
    });

    it('ohne festen Namen fehlt das Feld in der Eingabe', () => {
      const e = one('server web 10.0.0.1:443 ssl verify required ca-file @system-ca sni req.hdr(host)');
      expect(e.service && 'backendVerifyHost' in e.service).toBe(false);
    });

    it('verschiedene feste Namen in einem Backend werden nicht übernommen', () => {
      const e = one(
        'server a 10.0.0.1:443 ssl verify required ca-file @system-ca sni str(app01.intern.example)\n    server b 10.0.0.2:443 ssl verify required ca-file @system-ca sni str(app02.intern.example)'
      );
      expect(e.service).toBeNull();
      expect(e.problems.join(' ')).toContain('verschiedene Namen');
    });

    it('eine Prüfung, die Strix anders hielte, wird nicht übernommen', () => {
      const cases: [string, string][] = [
        ['server web 10.0.0.1:443 ssl verify required ca-file /etc/ssl/intern.pem sni req.hdr(host)', 'liegt nicht bei den hinterlegten Zertifizierungsstellen'],
        ['server web 10.0.0.1:443 ssl verify required ca-file /etc/haproxy/strix-ca/Intern.pem sni req.hdr(host)', 'liegt nicht bei den hinterlegten Zertifizierungsstellen'],
        ['server web 10.0.0.1:443 ssl verify required ca-file /etc/haproxy/strix-ca/intern-root.pem', 'anders geprüft'],
        ['server web 10.0.0.1:443 ssl verify required ca-file @system-ca', 'anders geprüft'],
        ['server web 10.0.0.1:443 ssl verify required ca-file @system-ca sni ssl_fc_sni', 'anders geprüft'],
        ['server web 10.0.0.1:443 ssl verify required ca-file @system-ca sni str(intern.lan) verifyhost anders.lan', 'verschiedene Namen'],
        ['server web 10.0.0.1:443 ssl verify required ca-file @system-ca sni req.hdr(host) verifyhost intern.lan', 'nicht gegen zwei'],
        ['server web 10.0.0.1:443 ssl verify required ca-file @system-ca sni str(*.intern.lan)', 'kein Name, gegen den'],
        ['server web 10.0.0.1:443 ssl verify required ca-file @system-ca verifyhost 10.0.0.1', 'kein Name, gegen den'],
        ['server web 10.0.0.1:443 ssl', 'ohne ca-file'],
        ['server web 10.0.0.1:443 ssl verify none verifyhost x.lan', 'verifyhost'],
        ['server web 10.0.0.1:443 ssl verify none alpn h2', 'alpn h2'],
        ['server web 10.0.0.1:443 verify none', 'ohne ssl'],
      ];
      for (const [line, reason] of cases) {
        const e = one(line);
        expect(e.service, line).toBeNull();
        expect(e.problems.join(' '), line).toContain(reason);
      }
    });

    it('ssl ohne verify gilt nach ssl-server-verify none in global als HTTPS ohne Prüfung', () => {
      const e = one('server web 10.0.0.1:443 ssl', 'global\n    ssl-server-verify none\n');
      expect(e.problems).toEqual([]);
      expect(e.service?.backendTls).toBe('insecure');
    });

    it('HTTP und HTTPS gemischt in einem Backend: nicht übernehmbar', () => {
      const e = one('server a 10.0.0.1:443 ssl verify none\n    server b 10.0.0.2:80');
      expect(e.problems.join(' ')).toContain('teils HTTP, teils HTTPS');
    });

    it('eine Pfad-Regel behält ihre eigene Art', () => {
      const r = parseImport(
        'defaults\n    mode http\nfrontend f\n    bind :443 ssl crt /x/\n' +
          '    acl a hdr(host) -i a.example.org\n    acl p path_beg /api\n' +
          '    use_backend web_api if a p\n    use_backend web if a\n' +
          'backend web\n    server web 10.0.0.1:80\n' +
          'backend web_api\n    server api 10.0.0.1:8443 check ssl verify none sni req.hdr(host)\n'
      );
      const e = r.entries[0];
      expect(e.problems).toEqual([]);
      expect(e.service?.backendTls).toBe('off');
      expect(e.service?.routes[0]).toMatchObject({ name: 'api', check: true, backendTls: 'insecure' });
    });

    it('wird so geschrieben, dass Strix es wieder liest und bearbeiten kann', () => {
      const e = one('server web 10.0.0.1:8006 check ssl verify none sni req.hdr(host)');
      const input = { ...e.service!, scope: 'IMPORTIERT', id: 'web' };
      const service = parseHaproxyConfig(addService(FRESH, input)).find((s) => s.id === 'web')!;
      expect(service.editable, service.extras.join(', ')).toBe(true);
      expect(toCreateInput(service)).toEqual(input);
    });

    it('in mode tcp nicht: dort reicht HAProxy durch', () => {
      const r = parseImport('listen db\n    mode tcp\n    bind :5432\n    server db 10.0.0.70:5432 ssl verify none\n');
      expect(r.entries[0].stream).toBeNull();
      expect(r.entries[0].problems.join(' ')).toContain('TCP-Weiterleitung');
    });
  });

  it('timeout tunnel mit einem anderen Wert als einer Stunde', () => {
    const r = frontend(
      '    acl a hdr(host) -i a.example.org\n    use_backend web if a',
      'backend web\n    timeout tunnel 24h\n    server web 10.0.0.1:80\n'
    );
    expect(r.entries[0].problems.join(' ')).toContain('eine Stunde');
  });

  it('TCP an eine feste Adresse gebunden: Strix bände breiter', () => {
    const r = parseImport('listen db\n    mode tcp\n    bind 10.0.0.5:5432\n    server db 10.0.0.70:5432\n');
    expect(r.entries[0].problems.join(' ')).toContain('bestimmte Adresse');
  });

  it('ein Frontend nur über HTTP: übernehmbar, mit Hinweis auf HTTPS', () => {
    const r = parseImport(
      'defaults\n    mode http\nfrontend f\n    bind :80\n    acl a hdr(host) -i a.example.org\n    use_backend web if a\nbackend web\n    server web 10.0.0.1:80\n'
    );
    expect(r.entries[0].problems).toEqual([]);
    expect(r.entries[0].notes.join(' ')).toContain('ohne TLS');
  });

  it('dieselbe Domain in HTTP und HTTPS mit demselben Ziel ist ein Eintrag ohne den Hinweis', () => {
    const r = parseImport(
      'defaults\n    mode http\n' +
        'frontend a\n    bind :80\n    acl h hdr(host) -i a.example.org\n    use_backend web if h\n' +
        'frontend b\n    bind :443 ssl crt /x/\n    acl h hdr(host) -i a.example.org\n    use_backend web if h\n' +
        'backend web\n    server web 10.0.0.1:80\n'
    );
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].problems).toEqual([]);
    expect(r.entries[0].notes.join(' ')).not.toContain('ohne TLS');
  });

  it('dieselbe Domain in zwei Frontends auf verschiedene Ziele ist nicht übernehmbar', () => {
    const r = parseImport(
      'defaults\n    mode http\n' +
        'frontend a\n    bind :80\n    acl h hdr(host) -i a.example.org\n    use_backend web if h\n' +
        'frontend b\n    bind :443 ssl crt /x/\n    acl h hdr(host) -i a.example.org\n    use_backend web2 if h\n' +
        'backend web\n    server web 10.0.0.1:80\nbackend web2\n    server web 10.0.0.2:80\n'
    );
    expect(r.entries[0].problems.join(' ')).toContain('woanders hin');
  });
});

describe('assessImport: gegen den Stand von Strix', () => {
  it('in einer frischen Installation ist alles Übernehmbare übernehmbar, mit Kennungen ohne Doppel', () => {
    const assessed = assessImport(RESULT.entries, env());
    const ready = assessed.filter((e) => e.state === 'ready');
    expect(ready).toHaveLength(10);
    const ids = ready.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('shop_example_org');
    expect(ids).toContain('tcp_5432');
  });

  it('eine belegte Domain und ein belegter Port sind Konflikte', () => {
    let config = addService(FRESH, {
      ...RESULT.entries.find((e) => e.key === 'http:lb.example.org')!.service!,
      scope: 'IMPORTIERT',
      id: 'schon_da',
    });
    config = addStream(config, { ...entry('tcp:5432').stream!, scope: 'IMPORTIERT', id: 'pg' });
    const assessed = assessImport(RESULT.entries, env({ config, busyPorts: { 2525: 'Auf diesem Server lauscht bereits ein anderer Dienst darauf.' } }));
    const state = (key: string) => assessed.find((e) => e.key === key)!;
    expect(state('http:lb.example.org')).toMatchObject({ state: 'conflict' });
    expect(state('http:lb.example.org').reason).toContain('schon_da');
    expect(state('tcp:5432')).toMatchObject({ state: 'conflict' });
    expect(state('tcp:2525').state).toBe('conflict');
    expect(state('http:shop.example.org,www.shop.example.org').state).toBe('ready');
  });

  it('ohne DNS-Zugangsdaten ist eine Wildcard hier nicht möglich, intern jeder Eintrag mit Domain', () => {
    const publicNoHooks = assessImport(RESULT.entries, env({ dnsHooks: [] }));
    expect(publicNoHooks.find((e) => e.key === 'http:*.apps.example.org')!.state).toBe('blocked');
    expect(publicNoHooks.find((e) => e.key === 'http:lb.example.org')!.state).toBe('ready');

    const internal = assessImport(RESULT.entries, env({ dnsHooks: [], exposure: 'internal' }));
    expect(internal.find((e) => e.key === 'http:lb.example.org')!.state).toBe('blocked');
    expect(internal.find((e) => e.key === 'tcp:5432')!.state).toBe('ready');
  });

  it('fragt nach dem DNS-Anbieter nur, wo der Import einen braucht', () => {
    const several = { dnsHooks: ['dns_cf', 'dns_ovh', 'dns_delegation'] };
    expect(importHooks(RESULT.entries, env(several))).toEqual(['dns_cf', 'dns_ovh']);
    // Der CNAME-Weg allein ist keine Wahl, und wo er alle Domains deckt, braucht es keine.
    expect(importHooks(RESULT.entries, env({ dnsHooks: ['dns_cf', 'dns_delegation'] }))).toEqual([]);
    const wildcard = RESULT.entries.filter((e) => e.key === 'http:*.apps.example.org');
    expect(importHooks(wildcard, env({ ...several, delegated: ['apps.example.org'] }))).toEqual([]);
    expect(importHooks([entry('http:lb.example.org')], env(several))).toEqual([]);
  });

  it('ohne acme.sh ist kein Eintrag mit Domain möglich', () => {
    const assessed = assessImport(RESULT.entries, env({ acmeReady: false }));
    expect(assessed.filter((e) => e.state === 'ready').every((e) => e.kind === 'tcp')).toBe(true);
  });
});

describe('Rundweg: angelegt in einer frischen Grundkonfiguration, zurückgelesen genauso', () => {
  it('jede übernehmbare Eingabe lässt sich schreiben, ist danach bearbeitbar und liest sich identisch zurück', () => {
    let config = FRESH;
    const taken: string[] = [];
    const expected = new Map<string, unknown>();
    for (const e of RESULT.entries.filter((x) => x.problems.length === 0)) {
      if (e.service) {
        const id = assignServiceId(config, e.service, taken);
        const input = { ...e.service, scope: 'IMPORTIERT', id };
        config = addService(config, input);
        expected.set(id, input);
      } else if (e.stream) {
        const id = assignStreamId(config, e.stream.port, taken);
        const input = { ...e.stream, scope: 'IMPORTIERT', id };
        config = addStream(config, input);
        expected.set(id, input);
      }
    }
    expect(expected.size).toBe(10);

    const services = parseHaproxyConfig(config);
    const streams = parseStreams(config);
    for (const [id, input] of expected) {
      const service = services.find((s) => s.id === id);
      if (service) {
        expect(service.editable, `${id}: ${service.extras.join(', ')}`).toBe(true);
        expect(toCreateInput(service), id).toEqual(input);
        continue;
      }
      const stream = streams.find((s) => s.id === id)!;
      expect(stream.editable, `${id}: ${stream.extras.join(', ')}`).toBe(true);
      expect(toStreamInput(stream), id).toEqual(input);
    }
  });
});

describe('Gruppe, Kontingent, Text', () => {
  it('schlägt IMPORTIERT vor und nicht IMPORT, dessen Seite unter dieser hier läge', () => {
    expect(suggestScopeName(parseScopes(FRESH))).toBe('IMPORTIERT_2');
    expect(suggestScopeName([])).toBe('IMPORTIERT');
    expect(de(newScopeError('import', []))).toContain('Seite unter Reverse-Proxy');
    expect(newScopeError('logs', [])).not.toBeNull();
    expect(de(newScopeError('importiert', parseScopes(FRESH)))).toContain('gibt es schon');
    expect(newScopeError('kunden', parseScopes(FRESH))).toBeNull();
  });

  it('zählt die Zertifikate je registrierter Domain und warnt an den Grenzen von Let\'s Encrypt', () => {
    const few = certificateLoad([{ domains: ['a.example.org'] }, { domains: ['*.b.example.org'] }, { domains: [] }]);
    expect(few).toMatchObject({ certificates: 2, busiest: { domain: 'example.org', count: 2 }, near: false, exceeds: false });

    const many = (n: number) =>
      certificateLoad(Array.from({ length: n }, (_, i) => ({ domains: [`s${i}.example.org`] })));
    expect(many(LE_CERTS_PER_DOMAIN_WEEK / 2).near).toBe(true);
    expect(many(LE_CERTS_PER_DOMAIN_WEEK).exceeds).toBe(false);
    expect(many(LE_CERTS_PER_DOMAIN_WEEK + 1).exceeds).toBe(true);
  });

  it('nimmt nur Text bis 1 MB', () => {
    expect(importTextError('')).not.toBeNull();
    expect(de(importTextError('a'.repeat(IMPORT_MAX_BYTES + 1)))).toContain('MB');
    expect(de(importTextError('global\u0000'))).toContain('Textdatei');
    expect(importTextError(SAMPLE)).toBeNull();
  });
});

describe('Sprache', () => {
  const { t: en } = createTranslator('en');
  const HTTP_AND_HTTPS =
    'defaults\n    mode http\n' +
    'frontend a\n    bind :80\n    acl h hdr(host) -i a.example.org\n    use_backend web if h\n' +
    'frontend b\n    bind :443 ssl crt /x/\n    acl h hdr(host) -i a.example.org\n    use_backend web if h\n' +
    'backend web\n    server web 10.0.0.1:80\n';

  it('rechnet Gründe und Hinweise in der Sprache des Aufrufers, ohne ihn auf Deutsch', () => {
    const english = parseImport('listen db\n    mode tcp\n    bind 10.0.0.5:5432\n    server db 10.0.0.70:5432\n', en);
    expect(english.entries[0].problems.join(' ')).toContain('bound to a specific address');

    const german = parseImport('listen db\n    mode tcp\n    bind 10.0.0.5:5432\n    server db 10.0.0.70:5432\n');
    expect(german.entries[0].problems.join(' ')).toContain('bestimmte Adresse');
  });

  it('erkennt den Hinweis ohne TLS auch auf Englisch', () => {
    const only80 = parseImport(
      'defaults\n    mode http\nfrontend f\n    bind :80\n    acl a hdr(host) -i a.example.org\n    use_backend web if a\nbackend web\n    server web 10.0.0.1:80\n',
      en
    );
    expect(only80.entries[0].notes.join(' ')).toContain('without TLS');
    expect(parseImport(HTTP_AND_HTTPS, en).entries[0].notes.join(' ')).not.toContain('without TLS');
  });

  it('lässt den Sprachwechsel nicht über den Aufruf hinaus stehen', () => {
    parseImport(SAMPLE, en);
    expect(parseImport(SAMPLE).skipped.map((s) => s.reason).join(' ')).toMatch(/Statistikseite/);
  });

  it('die Prüfungen für den Browser sind Meldungen', () => {
    expect(translate('en', importTextError('global\u0000')!)).toBe('This is not a text file.');
    expect(translate('en', newScopeError('importiert', parseScopes(FRESH))!)).toBe(
      'The group importiert already exists. Select it above.'
    );
  });
});

describe('Eine Einschränkung an einer Wildcard', () => {
  const config = (rules: string[]) =>
    [
      'defaults', ' mode http', 'frontend f', ' bind :443 ssl crt /x',
      ' acl wild hdr_end(host) -i .example.org', ' acl buero src 10.0.0.0/8', ' acl app hdr(host) -i app.example.org',
      ...rules, 'backend app', ' server a 10.0.0.1:80', 'backend admin', ' server b 10.0.0.2:80',
    ].join('\n');
  const app = (...rules: string[]) => parseImport(config(rules)).entries.find((e) => e.domains.includes('app.example.org'))!;
  const USE = ' use_backend app if app';

  it('gilt auch für die genaue Domain darunter, egal wo die Regel steht', () => {
    const deny = ' http-request deny if wild !buero';
    expect(app(deny, USE).problems.join()).toContain('http-request deny');
    expect(app(USE, deny).service).toBeNull();
  });

  it('nimmt ihr als Weiche nur etwas weg, wenn sie davor steht', () => {
    const admin = ' use_backend admin if wild buero';
    expect(app(admin, USE).service).toBeNull();
    expect(app(USE, admin).problems).toEqual([]);
  });
});

describe('Eine Einschränkung an einer Domain, die nur die Wildcard bedient', () => {
  const wild = (...rules: string[]) =>
    parseImport(
      [
        'defaults', ' mode http', 'frontend f', ' bind :443 ssl crt /x',
        ' acl wild hdr_end(host) -i .example.org', ' acl buero src 10.0.0.0/8', ' acl app hdr(host) -i app.example.org',
        ...rules, 'backend alle', ' server a 10.0.0.1:80', 'backend app', ' server b 10.0.0.2:80',
      ].join('\n')
    ).entries.find((e) => e.domains.includes('*.example.org'))!;
  const USE = ' use_backend alle if wild';

  it('hält auch die Wildcard zurück, sonst stünde die Domain danach offen', () => {
    const entry = wild(' http-request deny if app !buero', USE);
    expect(entry.service).toBeNull();
    expect(entry.problems.join()).toContain('app.example.org');
  });

  it('aber nicht, wenn die Domain ein eigenes Ziel hatte oder die Regel niemanden abweist', () => {
    expect(wild(' http-request deny if app !buero', ' use_backend app if app', USE).problems).toEqual([]);
    expect(wild(' http-request set-header X-A b if app', USE).problems).toEqual([]);
  });
});

describe('Prozentzeichen in einer Weiterleitung', () => {
  const target = (line: string) =>
    parseImport(`defaults\n mode http\nfrontend f\n bind :80\n acl a hdr(host) -i a.example\n ${line} if a\n`).entries[0].service?.redirect?.to;

  it('ist hinter http-request ein Log-Format, bei redirect Text', () => {
    expect(target('http-request redirect location https://x.example/a%%20b')).toBe('https://x.example/a%20b');
    expect(target('redirect location https://x.example/a%20b')).toBe('https://x.example/a%20b');
    expect(target('http-request redirect location https://x.example/%[path]')).toBeUndefined();
  });
});

describe('Healthcheck, Reserve, Umschreibung und Komprimierung', () => {
  const read = (...backend: string[]) =>
    parseImport(
      ['defaults', ' mode http', 'frontend f', ' bind :443 ssl crt /x', ' acl a hdr(host) -i app.example.org', ' use_backend app if a', 'backend app', ...backend.map((line) => ` ${line}`)].join('\n')
    ).entries[0];
  const SERVER = 'server web1 10.0.0.1:80 check';
  /** Was übernommen wird, schreibt Strix und liest es unverändert zurück. */
  const service = (...backend: string[]) => {
    const found = read(...backend);
    expect(found.problems).toEqual([]);
    const input = { ...found.service!, scope: 'IMPORTIERT', id: 'app' };
    const text = addService(FRESH, input);
    expect(toCreateInput(parseHaproxyConfig(text)[0])).toEqual(input);
    return found.service!;
  };

  it('liest Pfad, Host und Codes in beiden Schreibweisen', () => {
    const modern = service('option httpchk', 'http-check send meth GET uri /health ver HTTP/1.1 hdr Host innen.example.org', 'http-check expect status 200-204', SERVER);
    expect(modern).toMatchObject({ healthcheck: true, healthcheckPath: '/health', healthcheckHost: 'innen.example.org', healthcheckStatus: '200-204' });
    const old = read('option httpchk GET /ping HTTP/1.1\\r\\nHost:\\ app.example.org', SERVER);
    // Ohne `expect` erwartet HAProxy 2xx und 3xx. Der Host der Hauptdomain ist keine eigene Angabe.
    expect(old.service).toMatchObject({ healthcheck: true, healthcheckPath: '/ping', healthcheckStatus: '200-399' });
    expect(old.service).not.toHaveProperty('healthcheckHost');
    expect(old.notes.join()).toContain('GET /ping mit dem Host app.example.org, erwartet wird 200-399');
  });

  it('sagt, was es anders prüft als bisher', () => {
    const found = read('option httpchk HEAD /', 'http-check expect rstatus ^[23]', SERVER);
    expect(found.service).toMatchObject({ healthcheck: true });
    expect(found.service).not.toHaveProperty('healthcheckStatus');
    expect(found.notes.join()).toContain('Bisher: „option httpchk HEAD /"');
  });

  it('nennt eine Folge von Prüfungen nicht dieselbe', () => {
    const send = (uri: string) => `http-check send meth GET uri ${uri}`;
    const notes = (...lines: string[]) => read('option httpchk', ...lines, SERVER).notes.join();
    expect(notes(send('/a'), 'http-check expect status 200')).not.toContain('Bisher:');
    expect(notes(send('/a'), 'http-check expect status 200', send('/b'), 'http-check expect status 204')).toContain('Bisher:');
    expect(notes(send('/a'), 'http-check expect status 200', 'http-check expect status 204')).toContain('Bisher:');
  });

  it('übernimmt eine Reserve, ohne ihr Gewicht und ihre Marke', () => {
    const found = service('option httpchk', SERVER, 'server web2 10.0.0.2:80 check backup weight 5');
    expect(found.servers).toEqual([{ name: 'web1', target: '10.0.0.1:80', weight: null }, { name: 'web2', target: '10.0.0.2:80', weight: null, backup: true }]);
    const bound = read('cookie STRIXSRV insert indirect nocache httponly secure', 'option httpchk', `${SERVER} cookie web1`, 'server web2 10.0.0.2:80 check cookie web2 backup');
    expect(bound.service).toMatchObject({ sticky: true });
    expect(bound.targets).toEqual(['10.0.0.1:80', '10.0.0.2:80 (Reserve)']);
    // Ohne Prüfung sprang sie nie ein. Das still zu ändern wäre geraten.
    expect(read('server web1 10.0.0.1:80', 'server web2 10.0.0.2:80 backup').problems.join()).toContain('springt nie ein');
  });

  it('erkennt die üblichen Schreibweisen einer Umschreibung', () => {
    const cases: [line: string, from: string, to: string][] = [
      ['http-request replace-path /app(/)?(.*) /\\2', '/app', '/'],
      ['http-request replace-path ^/app/(.*) /\\1', '/app', '/'],
      ['http-request replace-path ^/app/?(.*)$ /\\1', '/app', '/'],
      ['http-request replace-path "^/app(/|$)(.*)" "/\\2"', '/app', '/'],
      ['http-request replace-uri ^/v1\\.2/(.*) /api/\\1', '/v1.2', '/api'],
      ['http-request replace-path ^/app(.*) /neu\\1', '/app', '/neu'],
      ['http-request replace-path (.*) /neu\\1', '/', '/neu'],
      ['http-request set-path /neu%[path]', '/', '/neu'],
      ['http-request set-path %[path,regsub(^/app/,/)]', '/app', '/'],
      ['http-request set-path %[path,regsub(^/app,)] if { path_beg /app }', '/app', '/'],
      ['http-request replace-path ^/app(/+|$)(.*)$ /\\2', '/app', '/'],
    ];
    for (const [line, from, to] of cases) expect(service(line, SERVER.replace(' check', '')).rewrite, line).toEqual({ from, to });
  });

  it('und lehnt ab, was mehr tut', () => {
    for (const line of [
      'http-request replace-path ^/(app|web)/(.*) /\\2',
      'http-request replace-path ^/app/(.*) /neu\\1',
      'http-request replace-path ^/app/(.*) /\\2',
      'http-request replace-path ^/a.b/(.*) /\\1',
      'http-request set-path /fest',
      'http-request set-path %[path,regsub(^/app,,g)]',
      'http-request replace-path ^/app/(.*) /\\1 if METH_GET',
      'http-request replace-path ^/app/(.*) /\\1 if { path_beg /web }',
    ]) {
      expect(read(line, SERVER).problems.join(), line).toContain('den Anfang des Pfads');
    }
  });

  it('übernimmt die Komprimierung, auch neben Pfad-Regeln nur überall gleich', () => {
    expect(service('compression algo gzip deflate', 'compression type text/html', 'compression offload', SERVER.replace(' check', '')).compression).toBe(true);
    expect(read('compression algo identity', SERVER).problems).toHaveLength(1);
  });

  it('kennt die Reserve auch in mode tcp', () => {
    const [found] = parseImport('listen db\n mode tcp\n bind :5432\n server a 10.0.0.1:5432 check\n server b 10.0.0.2:5432 check backup\n').entries;
    expect(found.stream?.servers[1]).toMatchObject({ name: 'b', backup: true });
  });
});

describe('Was Strix nicht kennt', () => {
  const CONFIG = (lines: string[]) => `frontend web
    bind :80
    use_backend app if { hdr(host) -i app.example.org }

backend app
${lines.map((line) => `    ${line}`).join('\n')}
    server a 10.0.0.5:80
`;
  const read = (lines: string[], keepForeign: boolean) => parseImport(CONFIG(lines), undefined, { keepForeign }).entries[0];
  const FOREIGN = ['timeout server 5m', 'http-response set-header X-A "%[src]  b" if { path /x }   # Notiz', 'timeout tunnel 4h', 'http-reuse always'];

  it('wird zu eigenen Zeilen, wenn der Aufrufer sie anlegen darf, und ist sonst ein Hindernis', () => {
    const kept = read(FOREIGN, true);
    expect(kept.problems).toEqual([]);
    expect(kept.service?.custom).toEqual({ backend: ['timeout server 5m', 'http-response set-header X-A "%[src]  b" if { path /x }', 'timeout tunnel 4h', 'http-reuse always'], frontend: [] });
    expect(kept.notes.filter((note) => note.startsWith('Als eigene Zeile übernommen'))).toHaveLength(4);
    expect(read(FOREIGN, false).problems).toHaveLength(4);
  });

  it('bleibt ein Hindernis, wo eine eigene Zeile nicht ginge', () => {
    for (const line of ['http-request lua.foo', 'use-server a if TRUE', 'http-request set-var(txn.strix_x) int(1)']) expect(read([line], true).problems, line).toHaveLength(1);
    expect(read(['acl intern src 10.0.0.0/8', 'http-request deny if !intern'], true).problems).toHaveLength(1);
  });
});

describe('Ein Frontend an einer internen Adresse', () => {
  const read = (...binds: string[]) =>
    parseImport(`frontend f\n    mode http\n${binds.map((bind) => `    bind ${bind}\n`).join('')}    use_backend app if { hdr(host) -i app.example.org }\n\nbackend app\n    mode http\n    server a 10.0.0.9:80\n`).entries[0];

  it('wird nicht übernommen: danach käme jeder hinein', () => {
    for (const bind of ['10.0.0.5:443 ssl crt /x', '127.0.0.1:80', '[fd00::1]:443 ssl crt /x', '/run/web.sock', ':443 ssl crt /x interface wg0']) {
      expect(read(bind).problems.join(), bind).toContain('nur an einer internen Adresse');
      expect(read(bind).service, bind).toBeNull();
    }
  });

  it('ist kein Grund, wo der Port von überall erreichbar war', () => {
    for (const binds of [[':443 ssl crt /x'], ['203.0.113.5:443 ssl crt /x'], ['[2001:db8::5]:443 ssl crt /x'], ['10.0.0.5:443 ssl crt /x', '*:80']]) {
      expect(read(...binds).problems, binds.join()).toEqual([]);
    }
  });
});

describe('Was in defaults steht und ein Ziel ändert', () => {
  const read = (vorgaben: string[], servers = 1) =>
    parseImport(
      `defaults std\n    mode http\n${vorgaben.map((line) => `    ${line}\n`).join('')}\nfrontend f from std\n    bind :443 ssl crt /x\n    use_backend app if { hdr(host) -i app.example.org }\n\nbackend app from std\n${Array.from({ length: servers }, (_, i) => `    server s${i} 10.0.0.${i + 1}:80\n`).join('')}`
    ).entries[0];

  it('ist ein Grund, mit Zeile', () => {
    expect(read(['http-request deny if !{ src 10.0.0.0/8 }']).problems).toEqual([expect.stringMatching(/^Zeile 3: Die Regel „http-request deny“/)]);
    expect(read(['default-server ssl verify none']).problems).toEqual([expect.stringMatching(/^Zeile 3: „default-server ssl verify none“/)]);
    expect(read(['balance leastconn'], 2).problems).toEqual([expect.stringMatching(/^Zeile 3: „balance leastconn“/)]);
    expect(read(['default-server check'], 2).service).toBeNull();
  });

  it('ist keiner, wenn es am Ziel nichts ändert', () => {
    for (const line of ['default-server inter 3s fall 3', 'default-server check', 'balance leastconn', 'timeout server 60s', 'option httplog']) {
      expect(read([line]).problems, line).toEqual([]);
    }
    expect(read(['balance roundrobin', 'default-server inter 3s'], 2).problems).toEqual([]);
  });

  it('gilt nur für Abschnitte, die davon erben', () => {
    const text = 'defaults a\n    mode http\n    default-server ssl verify none\n\ndefaults b\n    mode http\n\nfrontend f\n    bind :443 ssl crt /x\n    use_backend app if { hdr(host) -i app.example.org }\n\nbackend app\n    server s 10.0.0.1:80\n';
    expect(parseImport(text).entries[0].problems).toEqual([]);
    expect(parseImport(text.replace('backend app\n', 'backend app from a\n')).entries[0].problems).toHaveLength(1);
  });
});

describe('Ein längerer Pfad unter einem kürzeren davor', () => {
  it('kam nie zum Zug und fällt weg', () => {
    const { entries, skipped } = parseImport('frontend f\n    mode http\n    bind :443 ssl crt /x\n    acl h hdr(host) -i app.example.org\n    use_backend a if h { path_beg /api }\n    use_backend b if h { path_beg /api/v2 }\n    use_backend a if h\n\nbackend a\n    mode http\n    server s 10.0.0.1:80\n\nbackend b\n    mode http\n    server s 10.0.0.2:80\n');
    expect(entries[0].service?.routes.map((route) => route.paths)).toEqual([['/api']]);
    expect(skipped.some(({ line, reason }) => line === 6 && reason.includes('kam nie zum Zug'))).toBe(true);
  });
});
