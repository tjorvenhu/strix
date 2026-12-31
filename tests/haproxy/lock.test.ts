import { describe, it, expect } from 'vitest';
import {
  parseHaproxyConfig,
  addService,
  removeService,
  replaceService,
  toCreateInput,
  validateCreateInput,
  isValidSourceAddress,
  lockRuleFor,
  API_EXEMPT,
  settleAdminIps,
  readServiceInput,
  HaproxyConfigError,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { germanText, type Message } from '@/lib/i18n/translate';

/** Die Meldung einer Prüfung auf Deutsch, wie sie ohne Sprache herauskommt. */
const de = (message: Message | null) => (message ? germanText(message) : message);

/**
 * Die Sperre auf Adressen.
 *
 * Eine ACL `allow_<id>` je gesperrtem Ziel und eine `http-request deny`-Regel.
 * Zwei Dinge daran können eine Maschine lahmlegen, und beide fallen erst beim
 * nächsten Start von HAProxy auf: eine Regel, deren ACL es nicht (mehr) gibt,
 * und eine ACL, die NACH ihrer ersten Verwendung steht.
 *
 * Bis 0.11 gab es eine Liste für alle Ziele (`acl admin_ips`). Bestehende Dateien
 * tragen sie noch: unten steht, dass der Umstieg niemanden aus- und niemanden
 * einsperrt.
 */

const CONFIG = `frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/

    # Globale HTTPS-Settings
    option forwardfor

# END AUTO INTERN SERVICES

# END AUTO KUNDEN SERVICES

# ============================================================

# END AUTO INTERN BACKENDS

# END AUTO KUNDEN BACKENDS
`;

const SERVICE: CreateServiceInput = {
  scope: 'INTERN',
  id: 'panel',
  domains: ['panel.example.org'],
  servers: [{ name: 'panel', target: '10.10.0.4:3000', weight: null }],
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

const IPS = ['203.0.113.7', '10.0.0.0/8'];
const LOCKED: CreateServiceInput = { ...SERVICE, lockedDomains: SERVICE.domains, allowedIps: IPS };
const RULE = lockRuleFor('host_panel', 'allow_panel');

function find(text: string, id: string) {
  return parseHaproxyConfig(text).find((s) => s.id === id)!;
}

describe('Sperren eines Dienstes', () => {
  const locked = addService(CONFIG, LOCKED);

  it('schreibt genau eine Deny-Regel und liest sie zurück', () => {
    expect(locked).toContain('    acl allow_panel src 203.0.113.7 10.0.0.0/8\n');
    expect(locked).toContain(`    ${RULE}`);
    const service = find(locked, 'panel');
    expect(service.lockedDomains).toEqual(SERVICE.domains);
    expect(service.allowedIps).toEqual(IPS);
    expect(service.extras).toEqual([]);
    expect(service.editable).toBe(true);
    expect(toCreateInput(service)).toEqual(LOCKED);
  });

  it('steht vor der Weiche, und die Adressen stehen vor der Regel', () => {
    const lines = locked.split('\n').map((l) => l.trim());
    expect(lines.findIndex((line) => line.startsWith('acl allow_panel'))).toBeLessThan(lines.indexOf(RULE));
    expect(lines.indexOf(RULE)).toBeLessThan(lines.indexOf('use_backend panel if host_panel'));
  });

  it('lässt sich ohne Adressen nicht setzen', () => {
    // Sonst zeigte die Regel auf eine ACL, die es nicht gibt — HAProxy lehnt
    // dann die ganze Datei ab, und zwar erst beim `haproxy -c` des Vorgangs.
    expect(() => addService(CONFIG, { ...SERVICE, lockedDomains: SERVICE.domains })).toThrow(/mindestens eine Adresse/);
    expect(de(validateCreateInput({ ...LOCKED, allowedIps: [] }))).toMatch(/mindestens eine Adresse/);
  });

  it('geht beim Umschalten wieder weg', () => {
    const offen = replaceService(locked, 'panel', { ...SERVICE, lockedDomains: [] });
    expect(offen).toBe(addService(CONFIG, SERVICE));
    expect(find(offen, 'panel').allowedIps).toEqual([]);
  });

  it('geht beim Löschen mit', () => {
    // Bliebe die Regel stehen, zeigte sie auf `host_panel` — und das gibt es
    // nach dem Löschen nicht mehr.
    const zurueck = removeService(locked, 'panel');
    expect(zurueck).toBe(CONFIG);
  });

  it('macht eine fremde Regel auf derselben ACL zum extras-Eintrag', () => {
    const fremd = locked.replace(
      `    ${RULE}`,
      '    http-request set-header X-Kunde ja if host_panel'
    );
    const service = find(fremd, 'panel');
    expect(service.lockedDomains).toEqual([]);
    expect(service.extras).toContain('http-request set-header X-Kunde ja if host_panel');
    expect(service.editable).toBe(false);
    // Löschen bleibt erlaubt und nimmt die Regel mit: die ACL geht ohnehin weg.
    expect(service.removable).toBe(true);
    expect(removeService(fremd, 'panel')).not.toContain('X-Kunde');
  });
});

describe('Sperren einzelner Domains', () => {
  /** Ein Eintrag mit zwei Domains, von denen nur die zweite gesperrt ist. */
  const ZWEI: CreateServiceInput = {
    ...SERVICE,
    domains: ['kunde.example', 'intern.kunde.example'],
    lockedDomains: ['intern.kunde.example'],
    allowedIps: IPS,
  };
  const teilweise = addService(CONFIG, ZWEI);

  it('schreibt eine eigene ACL statt der Host-ACL', () => {
    // Über `host_panel` ginge es nicht: die trägt beide Domains, und gesperrt
    // wäre damit auch die offene.
    expect(teilweise).toContain('    acl lock_panel hdr(host),lower -i intern.kunde.example');
    expect(teilweise).toContain(`    ${lockRuleFor('lock_panel', 'allow_panel')}`);
    expect(teilweise).not.toContain(RULE);
  });

  it('liest genau diese Domain zurück und bleibt bearbeitbar', () => {
    const service = find(teilweise, 'panel');
    expect(service.lockedDomains).toEqual(['intern.kunde.example']);
    expect(service.extras).toEqual([]);
    expect(service.editable).toBe(true);
    expect(toCreateInput(service)).toEqual(ZWEI);
  });

  it('nimmt die eigene ACL beim Umstellen auf „alle" wieder weg', () => {
    const alle = replaceService(teilweise, 'panel', { ...ZWEI, lockedDomains: ZWEI.domains });
    expect(alle).not.toContain('lock_panel');
    expect(alle).toContain(RULE);
    expect(find(alle, 'panel').lockedDomains).toEqual(ZWEI.domains);
  });

  it('räumt ACL und Regel beim Öffnen und beim Löschen ab', () => {
    const offen = replaceService(teilweise, 'panel', { ...ZWEI, lockedDomains: [] });
    expect(offen).not.toContain('lock_panel');
    expect(offen).not.toContain('http-request deny');

    // Bliebe die ACL beim Löschen stehen, wäre sie eine Karteileiche; bliebe
    // die Regel stehen, lehnte HAProxy die ganze Datei ab.
    const zurueck = removeService(teilweise, 'panel');
    expect(zurueck).not.toContain('lock_panel');
    expect(zurueck).toBe(CONFIG);
  });

  it('lehnt eine Domain ab, die dem Eintrag nicht gehört', () => {
    // Sie wäre eine ACL auf eine fremde Domain: der Verkehr dorthin geht
    // woanders hin, und die Sperre stünde wirkungslos in der Datei.
    expect(de(validateCreateInput({ ...ZWEI, lockedDomains: ['fremd.example'] }))).toMatch(
      /gehört nicht zu diesem Eintrag/
    );
  });

  it('ist nur lesbar, wenn die ACL Domains trägt, die der Eintrag nicht hat', () => {
    const fremd = teilweise.replace(
      'acl lock_panel hdr(host),lower -i intern.kunde.example',
      'acl lock_panel hdr(host),lower -i intern.kunde.example fremd.example'
    );
    const service = find(fremd, 'panel');
    expect(service.editable).toBe(false);
    expect(service.extras.join(' ')).toContain('fremd.example');
  });
});

describe('Adressen je Ziel', () => {
  it('gelten nur für ihr Ziel', () => {
    const other = { ...LOCKED, id: 'wiki', domains: ['wiki.example.org'], lockedDomains: ['wiki.example.org'], allowedIps: ['198.51.100.1'] };
    const both = addService(addService(CONFIG, LOCKED), other);
    const changed = replaceService(both, 'wiki', { ...other, allowedIps: ['198.51.100.2'] });
    expect(find(changed, 'panel').allowedIps).toEqual(IPS);
    expect(find(changed, 'wiki').allowedIps).toEqual(['198.51.100.2']);
  });

  it('gehen in Zeilen, die HAProxy ganz liest, und kommen als eine Liste zurück', () => {
    const many = Array.from({ length: 100 }, (_, i) => `10.0.${i}.1`);
    const text = addService(CONFIG, { ...LOCKED, allowedIps: many });
    const lines = text.split('\n').filter((line) => line.includes('acl allow_panel'));
    expect(lines).toHaveLength(3);
    for (const line of lines) expect(line.trim().split(/\s+/).length).toBeLessThanOrEqual(64);
    expect(find(text, 'panel')).toMatchObject({ allowedIps: many, editable: true });
  });

  it('bleiben, wenn ein Aufrufer das Feld nicht kennt', () => {
    const { allowedIps: _ips, passwordLock: _lock, ...old } = LOCKED;
    const next = replaceService(addService(CONFIG, LOCKED), 'panel', readServiceInput(old));
    expect(find(next, 'panel').allowedIps).toEqual(IPS);
  });

  it('sagen einem Aufrufer, dass er auf Adressen sperren will', () => {
    const { passwordLock: _lock, ...body } = LOCKED;
    expect(readServiceInput(body)).toMatchObject({ allowedIps: IPS, passwordLock: null, userLock: null });
    // Eine gelesene Definition mit neuem Passwort: gemeint ist das Passwort.
    expect(readServiceInput({ ...body, lockPassword: 'geheim-genug' }).allowedIps).toBeUndefined();
    expect(readServiceInput({ ...body, lockedDomains: [] }).allowedIps).toBeUndefined();
  });

  it('kennt nur Adressen: eine Liste aus einer Datei macht den Eintrag nur lesbar', () => {
    const text = addService(CONFIG, LOCKED).replace('src 203.0.113.7 10.0.0.0/8', 'src -f /etc/haproxy/netz.lst');
    expect(find(text, 'panel')).toMatchObject({ lockedDomains: SERVICE.domains, editable: false });
  });
});

describe('Die Ausnahme für API und MCP am Ziel der Oberfläche', () => {
  const OPEN: CreateServiceInput = { ...LOCKED, apiOpen: true };
  const PART: CreateServiceInput = {
    ...OPEN,
    domains: ['panel.example.org', 'www.example.org'],
    lockedDomains: ['panel.example.org'],
  };

  it('kommt aus der Datei zurück und geht beim Löschen mit, ganz und teilweise gesperrt', () => {
    for (const input of [OPEN, PART]) {
      const text = addService(CONFIG, input);
      expect(text).toContain(`!allow_panel ${API_EXEMPT}\n`);
      expect(find(text, 'panel')).toMatchObject({ apiOpen: true, allowedIps: IPS, editable: true, extras: [] });
      expect(toCreateInput(find(text, 'panel'))).toEqual(input);
      expect(removeService(text, 'panel')).toBe(CONFIG);
    }
  });

  it('gibt es nur, wenn sie gesetzt ist, und nie aus einer Anfrage', () => {
    expect(addService(CONFIG, LOCKED)).not.toContain('path_reg');
    expect(addService(CONFIG, { ...SERVICE, apiOpen: true })).toBe(addService(CONFIG, SERVICE));
    const { passwordLock: _lock, ...body } = OPEN;
    expect(readServiceInput(body)).not.toHaveProperty('apiOpen');
  });

  it('trifft genau die Pfade von API und MCP', () => {
    const path = new RegExp(API_EXEMPT.replace('!{ path_reg ', '').replace(' }', ''));
    for (const open of ['/api/mcp', '/api/internal/health', '/api/internal/haproxy/services/shop_1', '/api/internal/updates/runs/a-B_9/x']) {
      expect(path.test(open), open).toBe(true);
    }
    for (const shut of [
      '/', '/login', '/api/haproxy/services', '/api/mcp/', '/api/mcp/../../login', '/api/mcpx', '/api/internal', '/api/internal/',
      '/api/internal/../haproxy/services', '/api/internal/%2e%2e/haproxy', '/api/internal//x', '/x/api/mcp', '/api/internal/..;/x',
      '/api/internal/x\\..\\y',
    ]) {
      expect(path.test(shut), shut).toBe(false);
    }
  });
});

describe('Eine Datei mit der gemeinsamen Liste von früher', () => {
  const OLD_ACL = `    # Admin-IPs\n    acl admin_ips src ${IPS.join(' ')}\n`;
  const PART: CreateServiceInput = {
    ...LOCKED,
    id: 'shop',
    domains: ['shop.example.org', 'intern.shop.example.org'],
    lockedDomains: ['intern.shop.example.org'],
  };
  const TODAY = addService(addService(CONFIG, LOCKED), PART);
  /** Wie 0.11 dieselben beiden Ziele schrieb. */
  const OLD = TODAY.replace(/ {4}acl allow_\w+ src .*\n/g, '')
    .replace(/!allow_\w+/g, '!admin_ips')
    .replace('certs/\n', `certs/\n\n${OLD_ACL}`);

  it('liest die Adressen an jedem Ziel, das darauf gesperrt war', () => {
    expect(OLD).not.toContain('allow_');
    for (const [id, input] of [['panel', LOCKED], ['shop', PART]] as const) {
      const service = find(OLD, id);
      expect(service).toMatchObject({ allowedIps: IPS, editable: true, extras: [] });
      expect(toCreateInput(service)).toEqual(input);
    }
  });

  it('stellt sie mit dem nächsten Vorgang um, ohne den Kreis zu ändern', () => {
    expect(settleAdminIps(OLD)).toBe(TODAY);
    expect(settleAdminIps(TODAY)).toBe(TODAY);
  });

  it('fasst mehrere Zeilen der Liste zusammen, wie HAProxy sie liest', () => {
    const split = OLD.replace(OLD_ACL, OLD_ACL.replace(' 10.0.0.0/8', '\n    acl admin_ips src 10.0.0.0/8'));
    expect(settleAdminIps(split)).toBe(TODAY);
  });

  it('lässt die Liste stehen, solange eine eigene Regel sie benutzt', () => {
    const own = OLD.replace(OLD_ACL, `${OLD_ACL}    http-request deny if { path_beg /admin } !admin_ips\n`);
    const next = settleAdminIps(own);
    expect(next).toContain(OLD_ACL);
    expect(next).toContain('if { path_beg /admin } !admin_ips');
    expect(find(next, 'panel').allowedIps).toEqual(IPS);
    expect(next).toContain(RULE);
  });

  it('nimmt eine Liste ohne Ziele weg', () => {
    expect(settleAdminIps(CONFIG.replace('certs/\n', `certs/\n\n${OLD_ACL}`))).toBe(CONFIG);
  });

  it('ändert ein Ziel auch vor der Umstellung für sich allein', () => {
    const next = settleAdminIps(replaceService(OLD, 'panel', { ...LOCKED, allowedIps: ['198.51.100.1'] }));
    expect(find(next, 'panel').allowedIps).toEqual(['198.51.100.1']);
    expect(find(next, 'shop').allowedIps).toEqual(IPS);
    expect(next).not.toContain('admin_ips');
  });
});

describe('isValidSourceAddress', () => {
  it('nimmt Adressen und Netze', () => {
    expect(isValidSourceAddress('203.0.113.7')).toBe(true);
    expect(isValidSourceAddress('10.0.0.0/8')).toBe(true);
    expect(isValidSourceAddress('2001:db8::1')).toBe(true);
    expect(isValidSourceAddress('2001:db8::/32')).toBe(true);
  });

  it('lehnt ab, was HAProxy ablehnen würde', () => {
    expect(isValidSourceAddress('10.0.0.256')).toBe(false);
    expect(isValidSourceAddress('10.0.0.0/33')).toBe(false);
    expect(isValidSourceAddress('example.org')).toBe(false);
    expect(isValidSourceAddress('')).toBe(false);
    // Ein Leerzeichen wäre in der ACL eine zweite Adresse.
    expect(isValidSourceAddress('10.0.0.1 10.0.0.2')).toBe(false);
  });

  it('wird von der Prüfung eines Ziels benutzt', () => {
    expect(de(validateCreateInput({ ...LOCKED, allowedIps: ['10.0.0.256'] }))).toMatch(/Keine gültige Adresse/);
    expect(de(validateCreateInput({ ...LOCKED, allowedIps: ['10.0.0.1', '10.0.0.1'] }))).toMatch(/steht doppelt/);
    expect(de(validateCreateInput(LOCKED))).toBeNull();
  });
});

describe('HaproxyConfigError', () => {
  it('ist die Klasse, an der die Route den Benutzerfehler erkennt', () => {
    expect(() => addService(CONFIG, { ...SERVICE, lockedDomains: SERVICE.domains })).toThrow(HaproxyConfigError);
  });
});

describe('Was unter einer Wildcard gesperrt werden kann', () => {
  const wild = (lockedDomains: string[]) =>
    validateCreateInput({ ...SERVICE, domains: ['*.kunde.example'], healthcheck: false, lockedDomains, allowedIps: IPS });

  it('nimmt eine Adresse darunter', () => {
    expect(wild(['intern.kunde.example', '*.intern.kunde.example'])).toBeNull();
  });

  it('lehnt ab, was nur richtig endet: die ACL träfe nie, und die Adresse stünde offen', () => {
    expect(de(wild(['https://intern.kunde.example']))).toContain('Ungültiger Domainname');
  });

  it('lässt keine zweite Zeile in die Konfiguration', () => {
    expect(wild(['a\n    acl y hdr(host) -i b.kunde.example'])).not.toBeNull();
  });
});

describe('Eine fremde Regel, die das Ziel nur ausnimmt', () => {
  const FOREIGN = '    http-request deny deny_status 403 if { path_beg /admin } !';
  const withRule = (acl: string) => {
    const text = addService(CONFIG, LOCKED);
    const use = '    use_backend panel if host_panel';
    expect(text).toContain(use);
    return text.replace(use, `${use}\n${FOREIGN}${acl}`);
  };

  it.each(['host_panel', 'allow_panel'])('macht es nur lesbar und nicht entfernbar (%s)', (acl) => {
    const service = find(withRule(acl), 'panel');
    expect(service.extras).toEqual([`${FOREIGN.trim()}${acl}`]);
    expect(service.editable).toBe(false);
    expect(service.removable).toBe(false);
  });

  it('lässt es entfernbar, wenn die Regel das Ziel selbst meint', () => {
    const service = find(withRule('x host_panel'), 'panel');
    expect(service.editable).toBe(false);
    expect(service.removable).toBe(true);
  });
});

describe('Ausnahmen von der Sperre auf Adressen', () => {
  const EXCEPTIONS = { openPaths: ['/health', '/api/*'], bypassIps: ['198.51.100.9'], deniedPaths: ['/admin/*'] };
  const exempt = '!{ var(txn.strix_ip_ok) -m bool }';
  const text = addService(CONFIG, { ...LOCKED, ...EXCEPTIONS });

  it('liest zurück, was geschrieben wurde, auch an einzelnen Domains, und geht spurlos weg', () => {
    expect(find(text, 'panel')).toMatchObject({ ...EXCEPTIONS, allowedIps: IPS, extras: [], editable: true });
    expect(text).toContain(`${RULE} ${exempt}`);
    expect(removeService(text, 'panel')).toBe(CONFIG);
    const domains = [...LOCKED.domains, 'offen.example.org'];
    expect(find(addService(CONFIG, { ...LOCKED, ...EXCEPTIONS, domains }), 'panel')).toMatchObject({ ...EXCEPTIONS, lockedDomains: LOCKED.lockedDomains, editable: true });
  });

  it('verträgt sich mit der Ausnahme für API und MCP', () => {
    const { deniedPaths: _denied, ...open } = EXCEPTIONS;
    expect(find(addService(CONFIG, { ...LOCKED, ...open, apiOpen: true }), 'panel')).toMatchObject({ ...open, apiOpen: true, allowedIps: IPS, editable: true });
  });

  it('sperrt Pfade auch für die erlaubten Adressen und lässt die Regel der Sperre dabei, wie sie ist', () => {
    const denied = addService(CONFIG, { ...LOCKED, deniedPaths: ['/admin/*'] });
    expect(denied.split('\n').map((line) => line.trim())).toContain(RULE);
    expect(denied.split('\n').filter((line) => line.includes('deny_status 403') && !line.includes('!allow_panel'))).toHaveLength(3);
    expect(find(denied, 'panel')).toMatchObject({ deniedPaths: ['/admin/*'], allowedIps: IPS, editable: true });
  });

  it('ist nur noch lesbar, wenn eine Zeile fehlt', () => {
    for (const line of text.split('\n').filter((entry) => /deny_status 403|txn\.strix_ip_ok/.test(entry))) {
      const without = find(text.replace(`${line}\n`, ''), 'panel');
      // Eine ganze Ausnahme zu entfernen ist erlaubt, eine halbe Sperre nicht.
      expect(without.editable && line.includes('deny_status 403'), line).toBe(false);
    }
    expect(find(text.replace(` ${exempt}\n`, '\n'), 'panel').editable).toBe(false);
  });

  it('behält, was ein Aufrufer nicht nennt', () => {
    expect(find(replaceService(text, 'panel', LOCKED), 'panel')).toMatchObject(EXCEPTIONS);
    expect(find(replaceService(text, 'panel', { ...LOCKED, bypassIps: [] }), 'panel')).toMatchObject({ ...EXCEPTIONS, bypassIps: [] });
  });
});
