/**
 * Client-Zertifikate, TLS durchreichen und das PROXY-Protokoll gegen ein echtes HAProxy: genau die Zeilen und
 * Listen, die Strix schreibt (`client-cert.ts`, `passthrough.ts`, `listeners.ts`), in einer Datei.
 *
 *   pnpm haproxy:verify-edge           # 2.8, 3.0 und die mitgelieferte Fassung
 *   pnpm haproxy:verify-edge 3.4.11    # eine bestimmte
 *
 * Braucht Docker und baut einmal ein Abbild mit curl (HTTP/3), openssl und Python. Geprüft wird von einem eigenen
 * Netz aus: dort haben Besucher, Load Balancer und Fremde verschiedene Adressen.
 *
 * Die offiziellen Abbilder vor 3.3 sind ohne QUIC gebaut, HTTP/3 läuft deshalb nur mit der neuen Fassung mit.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectCaCrl } from '../lib/haproxy/backend-ca';
import { renderBaseConfig } from '../lib/haproxy/base-config';
import { describePem } from '../lib/haproxy/cert-upload';
import { certCovers } from '../lib/haproxy/certs';
import { renderClientCertList } from '../lib/haproxy/client-cert';
import { addScope, addService, backendCaFile, parseHaproxyConfig, type CreateServiceInput } from '../lib/haproxy/config';
import { syncEdge } from '../lib/haproxy/edge';
import { parseStatRows } from '../lib/haproxy/stats-parse';
import { portalEntries, renderPortalMap } from '../lib/haproxy/portal';
import { addStream, type CreateStreamInput } from '../lib/haproxy/streams';
import { fromTrialPorts, toTrialPorts } from '../lib/haproxy/trial-ports';
import { bundledVersion } from '../lib/updates/bundle';

const VERSIONS = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['2.8', '3.0', bundledVersion('haproxy')];
const NET = 'strix-verify-edge';
const PROXY = 'strix-verify-edge-haproxy';
const IMAGE = 'strix-verify-edge-client';
const SUBNET = '10.197.31';
const [HAPROXY_IP, VISITOR, BALANCER, STRANGER] = [2, 10, 20, 30].map((host) => `${SUBNET}.${host}`);

/** Ein Besucher hinter dem Load Balancer. */
const REAL = '203.0.113.77';
const PORTAL = { users: ['ada'], groups: [] };

const docker = (args: string[], input?: string) =>
  execFileSync('docker', args, { encoding: 'utf8', input, env: { ...process.env, MSYS_NO_PATHCONV: '1' }, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 });
const quiet = (...args: string[]) => spawnSync('docker', args, { stdio: 'ignore' });

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${name}${ok || !detail ? '' : `: ${detail.trim().slice(0, 400)}`}`);
}

/* ── Zertifikate ── */

const MAKE_CERTS = `set -e
cd /work && mkdir -p certs ca client db && cd ca
ca() { openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=$2" -keyout $1.key -out $1.pem 2>/dev/null; }
ca eins "CA Eins"; ca zwei "CA Zwei"; ca server "Server CA"
leaf() { openssl req -new $5 -nodes -utf8 -subj "$2" -keyout /tmp/k -out /tmp/csr 2>/dev/null; printf "$3" > /tmp/ext
  openssl x509 -req -in /tmp/csr -CA $4.pem -CAkey $4.key -CAcreateserial -days 20 -extfile /tmp/ext -out /tmp/crt 2>/dev/null; cat /tmp/crt /tmp/k > $1; cp /tmp/crt /tmp/last.crt; }
EC="-newkey ec -pkeyopt ec_paramgen_curve:prime256v1"
leaf ../certs/_.example.test.pem "/CN=wild" "subjectAltName=DNS:*.example.test,DNS:example.test" server "$EC"
leaf ../certs/pflicht.example.test.pem "/CN=pflicht.example.test" "subjectAltName=DNS:pflicht.example.test" server "-newkey rsa:2048"
leaf ../certs/_.team.example.test.pem "/CN=team" "subjectAltName=DNS:*.team.example.test" server "$EC"
leaf ../certs/alt.team.example.test.pem "/CN=alt" "subjectAltName=DNS:alt.team.example.test" server "$EC"
leaf ../ziel.pem "/CN=ziel" "subjectAltName=DNS:direkt.example.test,DNS:*.weit.example.test" server "$EC"
AUTH="extendedKeyUsage=clientAuth"
leaf ../client/ada.pem "/CN=Ada Müller/O=Eins" "$AUTH" eins "$EC"
leaf ../client/weg.pem "/CN=Weg" "$AUTH" eins "$EC"; cp /tmp/last.crt ../db/weg.crt
leaf ../client/fremd.pem "/CN=Fremd" "$AUTH" zwei "$EC"
leaf ../client/boese.pem "/CN=$(printf 'Boese\\r\\nX-Evil: 1')" "$AUTH" eins "$EC"
cd ../db && : > index && echo 01 > crlnumber
printf '[ca]\\ndefault_ca=d\\n[d]\\ndatabase=/work/db/index\\ncrlnumber=/work/db/crlnumber\\ndefault_md=sha256\\npolicy=p\\n[p]\\ncommonName=supplied\\n' > ca.cnf
crl() { openssl ca -config ca.cnf -cert ../ca/eins.pem -keyfile ../ca/eins.key -gencrl "$@" 2>/dev/null; }
crl -crldays 7 -out leer.crl
openssl ca -config ca.cnf -cert ../ca/eins.pem -keyfile ../ca/eins.key -revoke weg.crt 2>/dev/null
crl -crldays 7 -out gesperrt.crl
crl -crlsec 1 -out alt.crl
chmod -R a+rX /work
`;

/** Läuft im Client: ein Aufruf je Zeile, Antwort oder Fehler. */
const CLIENT = `import json,subprocess,sys
out=[]
for job in json.load(sys.stdin):
    if job['kind']=='curl':
        run=subprocess.run(['curl','-sk','--max-time','8',*job['args']],capture_output=True)
        out.append({'code':run.returncode,'body':run.stdout.decode('utf8','replace')})
    else:
        # Eine TLS-Verbindung, der etwas vorausgeht: das PROXY-Protokoll eines Load Balancers.
        import socket,ssl
        try:
            s=socket.create_connection((job['host'],job['port']),5); s.settimeout(7)
            if job.get('prefix'): s.sendall(bytes.fromhex(job['prefix']))
            if job.get('tls',True):
                ctx=ssl._create_unverified_context(); s=ctx.wrap_socket(s,server_hostname=job['sni'])
            s.sendall(job['request'].encode()); data=b''
            while True:
                part=s.recv(65536)
                if not part: break
                data+=part
            text=data.decode('utf8','replace')
            out.append({'code':0 if text else 1,'body':text})
        except Exception as e: out.append({'code':1,'body':repr(e)})
print(json.dumps(out))
`;

const LOAD = `import socket,ssl,threading,time,sys
stop=time.time()+float(sys.argv[1]); ok=[0]; bad=[]
ctx=ssl._create_unverified_context()
def work():
    while time.time()<stop:
        try:
            t=ctx.wrap_socket(socket.create_connection(('${HAPROXY_IP}',443),5),server_hostname='offen.example.test'); t.settimeout(8)
            t.sendall(b'GET / HTTP/1.1\\r\\nHost: offen.example.test\\r\\nConnection: close\\r\\n\\r\\n'); data=b''
            while True:
                part=t.recv(4096)
                if not part: break
                data+=part
            t.close()
            if b' 200 ' in data[:20]: ok[0]+=1
            else: bad.append(repr(data[:80]))
        except Exception as e: bad.append(repr(e))
threads=[threading.Thread(target=work) for _ in range(12)]
[t.start() for t in threads]; [t.join() for t in threads]
print(ok[0],len(bad),bad[:3])
`;

interface Answer {
  code: number;
  body: string;
}

const clientRun = (dir: string, ip: string, command: string[], input = '') =>
  docker(['run', '--rm', '-i', '--network', NET, '--ip', ip, '-v', `${dir}:/work:ro`, IMAGE, ...command], input);

/** Mehrere Aufrufe von einer Adresse aus, in einem Container. */
function calls(dir: string, ip: string, jobs: object[]): Answer[] {
  return JSON.parse(clientRun(dir, ip, ['python3', '/work/client.py'], JSON.stringify(jobs))) as Answer[];
}

const curl = (proto: string, url: string, ...more: string[]) => ({ kind: 'curl', args: [proto, '--connect-to', `::${HAPROXY_IP}:`, ...more, url] });
const cert = (name: string) => ['-E', `/work/client/${name}.pem`];

/* ── PROXY-Protokoll, wie ein Load Balancer es schickt ── */

const proxyV1 = (source: string) => Buffer.from(`PROXY TCP4 ${source} ${HAPROXY_IP} 40000 443\r\n`).toString('hex');
function proxyV2(source: string): string {
  const octets = (ip: string) => Buffer.from(ip.split('.').map(Number));
  return Buffer.concat([
    Buffer.from('0d0a0d0a000d0a515549540a', 'hex'), Buffer.from([0x21, 0x11, 0, 12]), octets(source), octets(HAPROXY_IP),
    Buffer.from([40000 >> 8, 40000 & 255, 443 >> 8, 443 & 255]),
  ]).toString('hex');
}

/* ── Die Konfiguration ── */

const APP = `
# Stehen für die Ziele: jedes antwortet mit dem, was es sieht.
frontend anwendung
    bind 127.0.0.1:9001
    http-request return status 200 content-type text/plain lf-string "ver=%[req.hdr(x-ver)] xff=%[req.hdr(x-forwarded-for)] cn=%[req.hdr(x-ssl-client-cn)] alle=%[req.hdrs,hex]"
frontend mit_proxy
    bind 127.0.0.1:9002 accept-proxy
    http-request return status 200 content-type text/plain lf-string "proxy src=%[src]"
frontend eigenes_tls
    bind 127.0.0.1:9443 ssl crt /etc/haproxy/ziel.pem alpn h2,http/1.1
    http-request return status 200 content-type text/plain lf-string "ziel src=%[src] ver=%[req.ver] sni=%[ssl_fc_sni]"
frontend eigenes_tls_mit_proxy
    bind 127.0.0.1:9444 accept-proxy ssl crt /etc/haproxy/ziel.pem alpn h2,http/1.1
    http-request return status 200 content-type text/plain lf-string "ziel src=%[src] ver=%[req.ver] sni=%[ssl_fc_sni]"
`;

const service = (id: string, patch: Partial<CreateServiceInput> = {}): CreateServiceInput => ({
  scope: 'TEST', id, domains: [`${id}.example.test`], servers: [{ name: '', target: '127.0.0.1:9001', weight: null }], redirect: null, routes: [],
  balance: null, sticky: false, lockedDomains: [], passwordLock: null, responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: false, backendTls: 'off', ...patch,
});
const passed = (id: string, domains: string[], patch: Partial<CreateStreamInput> = {}): CreateStreamInput => ({
  scope: 'TEST', id, name: '', port: 443, domains, servers: [{ name: '', target: '127.0.0.1:9443', weight: null }], balance: null, check: true, allowedSources: [], ...patch,
});

/** Die Ziele, dazu wahlweise die durchgereichten und der Load Balancer. */
function config(options: { mtls: boolean; passthrough: boolean; proxyFrom: string[]; quic: boolean }): string {
  let text = addScope(renderBaseConfig({ ipv6: false, errorStatuses: [] }), 'TEST');
  // Der Client sieht an der Antwort, über welche Fassung er kam.
  text = text.replace('    http-request del-header Proxy', '    http-request del-header Proxy\n    http-request set-header X-Ver %[req.ver]');
  if (!options.quic) text = text.replace(/^ *bind quic.*\n/gm, '');
  text = addService(text, service('offen'));
  if (options.mtls) {
    text = addService(text, service('pflicht', { clientCert: { ca: 'eins', required: true, header: 'X-SSL-Client-CN' } }));
    text = addService(text, service('frage', { clientCert: { ca: 'zwei', required: false, header: 'X-SSL-Client-CN' } }));
    text = addService(text, service('team', { domains: ['*.team.example.test'], clientCert: { ca: 'eins', required: true, header: null } }));
    text = addService(text, service('teamoffen', { domains: ['offen.team.example.test'] }));
  }
  text = addService(text, service('v1', { servers: [{ name: '', target: '127.0.0.1:9002', weight: null }], sendProxy: 'v1', healthcheck: true }));
  // Eigener Pfad und Host, HTTPS und eine Reserve: der Healthcheck schickt es überall mit.
  text = addService(text, service('reserve', {
    servers: [{ name: '', target: '127.0.0.1:9', weight: null }, { name: '', target: '127.0.0.1:9444', weight: null, backup: true }],
    sendProxy: 'v2', backendTls: 'insecure', healthcheck: true, healthcheckPath: '/health', healthcheckHost: 'innen.example.test', healthcheckStatus: '200', rewrite: { from: '/a', to: '/b' }, compression: true,
  }));
  text = addService(text, service('v2', { servers: [{ name: '', target: '127.0.0.1:9002', weight: null }], sendProxy: 'v2' }));
  if (options.passthrough) {
    text = addStream(text, passed('tls_direkt', ['direkt.example.test']));
    text = addStream(text, passed('tls_weit', ['*.weit.example.test'], { servers: [{ name: '', target: '127.0.0.1:9444', weight: null }], sendProxy: 'v2' }));
    text = addStream(text, passed('tls_zu', ['zu.example.test'], { allowedSources: ['192.0.2.0/24'] }));
    // Angemeldete Adressen und Länder: beides hängt an der echten Adresse des Besuchers.
    text = addStream(text, passed('tls_portal', ['portal.example.test'], { portal: PORTAL }));
    text = addStream(text, passed('tls_land', ['land.example.test'], { allowedCountries: ['DE'] }));
    text = addService(text, service('angemeldet', { lockedDomains: ['angemeldet.example.test'], allowedIps: [], portal: PORTAL }));
    text = addService(text, service('laender', { blockedCountries: ['CN'] }));
    text = addService(text, service('mitten', { domains: ['mitten.weit.example.test'] }));
  }
  return syncEdge(text, options.proxyFrom);
}

function start(version: string, dir: string, text: string, crl: string | null) {
  const files = readdirSync(join(dir, 'certs')).sort().map((file) => ({ path: `/etc/haproxy/certs/${file}`, domains: describePem(file, readFileSync(join(dir, 'certs', file), 'utf8')).domains }));
  mkdirSync(join(dir, 'strix-mtls'), { recursive: true });
  mkdirSync(join(dir, 'strix-ca'), { recursive: true });
  for (const name of ['eins', 'zwei']) writeFileSync(join(dir, 'strix-ca', `${name}.pem`), readFileSync(join(dir, 'ca', `${name}.pem`)));
  if (crl) writeFileSync(join(dir, 'strix-ca', 'eins.crl'), readFileSync(join(dir, 'db', `${crl}.crl`)));
  const list = renderClientCertList(
    parseHaproxyConfig(text), files,
    (name) => ({ file: backendCaFile(name), crl: name === 'eins' && crl ? '/etc/haproxy/strix-ca/eins.crl' : null }), certCovers
  );
  writeFileSync(join(dir, 'strix-mtls', 'domains.list'), list);
  for (const folder of ['strix-portal', 'strix-geo']) mkdirSync(join(dir, folder), { recursive: true });
  for (const { id } of portalEntries(text)) writeFileSync(join(dir, 'strix-portal', `${id}.map`), renderPortalMap(new Map([[VISITOR, 4e9 / 2], [REAL, 4e9 / 2], [STRANGER, 1]])));
  writeFileSync(join(dir, 'strix-geo', 'DE.lst'), '203.0.113.0/24\n');
  writeFileSync(join(dir, 'strix-geo', 'CN.lst'), '198.51.100.0/24\n');
  writeFileSync(join(dir, 'haproxy.cfg'), `${text}${APP}`);
  quiet('rm', '-f', PROXY);
  docker(['run', '-d', '--name', PROXY, '--network', NET, '--ip', HAPROXY_IP, '--user', 'root', '--tmpfs', '/run/haproxy', '-v', `${dir}:/etc/haproxy`,
    `haproxy:${version}`, 'haproxy', '-f', '/etc/haproxy/haproxy.cfg', '-S', '/run/haproxy/master.sock']);
  for (let i = 0; i < 40; i++) {
    if (/public_https|Server|Loading success|started/.test(ask('show info'))) return;
    spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},250)']);
  }
  throw new Error(`HAProxy startet nicht: ${logs()}`);
}
const logs = () => spawnSync('docker', ['logs', PROXY], { encoding: 'utf8' }).stderr + spawnSync('docker', ['logs', PROXY], { encoding: 'utf8' }).stdout;
const ask = (command: string) => {
  const answer = spawnSync('docker', ['exec', '-i', PROXY, 'socat', '-t', '5', 'STDIO', 'UNIX-CONNECT:/run/haproxy/admin.sock'], { input: `${command}\n`, encoding: 'utf8' }).stdout ?? '';
  return command === 'show info' ? answer.replace('Name: HAProxy', 'started') : answer;
};
const warnings = () => logs().split('\n').filter((line) => /^\[(WARNING|ALERT)\]/.test(line) && !/'http-request' rule placed after a 'use_backend'|Server reserve\/server1 is DOWN/.test(line)).join('\n');

const has = (answer: Answer, ...parts: string[]) => answer.code === 0 && parts.every((part) => answer.body.includes(part));
const cn = (answer: Answer) => / cn=(.*?) alle=/.exec(answer.body)?.[1] ?? null;

async function verify(version: string) {
  console.log(`HAProxy ${version}`);
  const quic = !/^(2\.|3\.[0-2](\.|$))/.test(version);
  const protocols = ['--http1.1', '--http2', ...(quic ? ['--http3-only'] : [])];
  const dir = mkdtempSync(join(tmpdir(), 'strix-edge-')).replaceAll('\\', '/');
  try {
    writeFileSync(join(dir, 'client.py'), CLIENT);
    writeFileSync(join(dir, 'load.py'), LOAD);
    writeFileSync(join(dir, 'make.sh'), MAKE_CERTS);
    docker(['run', '--rm', '-v', `${dir}:/work`, IMAGE, 'bash', '/work/make.sh']);

    /* ── Client-Zertifikate ── */
    start(version, dir, config({ mtls: true, passthrough: false, proxyFrom: [], quic }), 'gesperrt');
    check('Client-Zertifikate: HAProxy nimmt die Datei ohne Warnung an', warnings() === '', warnings());
    const forged = ['-H', 'X-SSL-Client-CN: chef', '-H', 'x_ssl_client_cn: chef', '-H', 'X-SSL_Client-CN: chef'];
    for (const proto of protocols) {
      const url = (name: string) => `https://${name}.example.test/`;
      const [open, none, ada, gone, foreign, evil, asked, askedYes, askedWrong, forgedHeader, sneaky, sneakyAsked, wild, wildAda, wildOpen, wildOld, wildOldAda] = calls(dir, VISITOR, [
        curl(proto, url('offen')), curl(proto, url('pflicht')), curl(proto, url('pflicht'), ...cert('ada'), ...forged), curl(proto, url('pflicht'), ...cert('weg')),
        curl(proto, url('pflicht'), ...cert('fremd')), curl(proto, url('pflicht'), ...cert('boese')), curl(proto, url('frage'), ...forged, '-w', '%{http_code}'),
        curl(proto, url('frage'), ...cert('fremd'), ...forged), curl(proto, url('frage'), ...cert('ada')), curl(proto, url('offen'), ...forged),
        curl(proto, url('offen'), '-H', 'Host: pflicht.example.test', '-w', '%{http_code}'), curl(proto, url('frage'), ...cert('fremd'), '-H', 'Host: pflicht.example.test', '-w', '%{http_code}'),
        curl(proto, url('x.team')), curl(proto, url('x.team'), ...cert('ada')), curl(proto, url('offen.team')), curl(proto, url('alt.team')), curl(proto, url('alt.team'), ...cert('ada')),
      ]);
      const name = proto.slice(2);
      const seen = proto === '--http1.1' ? 'ver=1.1' : proto === '--http2' ? 'ver=2.0' : 'ver=3.0';
      check(`${name}: eine Domain ohne Client-Zertifikate bleibt, wie sie ist`, has(open, seen), open.body);
      check(`${name}: ohne Zertifikat kommt keine Verbindung zustande`, none.code !== 0, none.body);
      check(`${name}: mit einem gültigen hinein, der Name kommt an, mitgeschickte nicht`, has(ada, seen) && cn(ada) === 'Ada Müller', ada.body);
      check(`${name}: ein gesperrtes gilt nicht (Sperrliste)`, gone.code !== 0, gone.body);
      check(`${name}: eines einer anderen Stelle gilt nicht`, foreign.code !== 0, foreign.body);
      check(`${name}: ein Zeilenumbruch im Namen beginnt keine Kopfzeile`, cn(evil) === 'BoeseX-Evil: 1' && !Buffer.from(/alle=(\S*)/.exec(evil.body)?.[1] ?? '', 'hex').toString().includes('\nx-evil'), evil.body);
      if (proto === '--http3-only') check(`${name}: freiwillig und ohne Zertifikat schickt HAProxy den Browser zurück zu HTTP/2`, asked.body.endsWith('421'), asked.body);
      else check(`${name}: freiwillig geht es ohne, und die mitgeschickte Kopfzeile fällt weg`, has(asked, seen) && cn(asked) === '', asked.body);
      check(`${name}: freiwillig mit Zertifikat kommt der Name an`, cn(askedYes) === 'Fremd', askedYes.body);
      check(`${name}: auch freiwillig gilt kein fremdes`, askedWrong.code !== 0, askedWrong.body);
      check(`${name}: an anderen Zielen bleibt die Kopfzeile unberührt`, cn(forgedHeader) !== '', forgedHeader.body);
      check(`${name}: Verbindung zu einer offenen Domain, Host der geschützten: 421`, sneaky.body.endsWith('421') && !sneaky.body.includes('ver='), sneaky.body);
      check(`${name}: Verbindung mit dem Zertifikat einer anderen Stelle, Host der geschützten: 421`, sneakyAsked.body.endsWith('421') && !sneakyAsked.body.includes('ver='), sneakyAsked.body);
      check(`${name}: unter einer Wildcard gilt die Pflicht für jeden Namen`, wild.code !== 0 && has(wildAda, seen), `${wild.body} ${wildAda.body}`);
      check(`${name}: auch für einen mit eigenem Zertifikat, den kein Ziel nennt`, wildOld.code !== 0 && has(wildOldAda, seen), `${wildOld.body} ${wildOldAda.body}`);
      check(`${name}: eine genaue Domain eines anderen Ziels darunter nicht`, has(wildOpen, seen), wildOpen.body);
    }
    const rsa = ['--tls-max', '1.2', '--ciphers', 'ECDHE-RSA-AES128-GCM-SHA256'];
    const ec = ['--tls-max', '1.2', '--ciphers', 'ECDHE-ECDSA-AES128-GCM-SHA256'];
    const byKey = calls(dir, VISITOR, [rsa, ec].flatMap((suite) => [curl('--http1.1', 'https://pflicht.example.test/', ...suite), curl('--http1.1', 'https://pflicht.example.test/', ...suite, ...cert('ada'))]));
    check('gefragt wird bei jeder Art von Schlüssel', byKey[0].code !== 0 && byKey[2].code !== 0 && has(byKey[1], 'ver=') && has(byKey[3], 'ver='), JSON.stringify(byKey));
    const resume = clientRun(dir, VISITOR, ['bash', '-c', `for v in 1_2 1_3; do rm -f /tmp/s; ask() { ( printf "GET / HTTP/1.1\\r\\nHost: $1\\r\\nConnection: close\\r\\n\\r\\n"; sleep 1 ) | openssl s_client -connect ${HAPROXY_IP}:443 -servername $1 -tls$v "\${@:2}" 2>/dev/null; }
      ask frage.example.test -cert /work/client/fremd.pem -key /work/client/fremd.pem -sess_out /tmp/s >/dev/null; ask pflicht.example.test -sess_in /tmp/s | grep -c "ver=" ; done; true`]);
    check('eine fortgesetzte Sitzung öffnet keine andere Domain', resume.trim().split(/\s+/).every((count) => count === '0'), resume);

    /* ── Sperrlisten ── */
    const authority = readFileSync(join(dir, 'ca', 'eins.pem'), 'utf8');
    const read = (name: string) => readFileSync(join(dir, 'db', `${name}.crl`), 'utf8');
    const now = Date.now();
    const good = inspectCaCrl(read('gesperrt'), authority, now);
    check('Strix liest die Sperrliste: ein gesperrtes, eine Woche gültig', good.ok && good.info.revoked === 1 && Math.round((Date.parse(good.info.nextUpdate!) - Date.parse(good.info.thisUpdate)) / 86_400_000) === 7, JSON.stringify(good));
    check('und erkennt eine fremde', !inspectCaCrl(read('leer'), readFileSync(join(dir, 'ca', 'zwei.pem'), 'utf8'), now).ok);
    check('und eine abgelaufene', !inspectCaCrl(read('alt'), authority, now + 5000).ok);
    start(version, dir, config({ mtls: true, passthrough: false, proxyFrom: [], quic }), 'alt');
    const [stale] = calls(dir, VISITOR, [curl('--http1.1', 'https://pflicht.example.test/', ...cert('ada'))]);
    check('mit einer abgelaufenen lehnt HAProxy wirklich jedes Zertifikat ab', stale.code !== 0, stale.body);
    rmSync(join(dir, 'strix-ca', 'eins.crl'));

    /* ── Alles zusammen: durchreichen, Load Balancer, Client-Zertifikate ── */
    const full = config({ mtls: true, passthrough: true, proxyFrom: [`${BALANCER}/32`], quic });
    start(version, dir, full, null);
    check('Durchreichen und PROXY-Protokoll: HAProxy nimmt die Datei ohne Warnung an', warnings() === '', warnings());
    for (const proto of protocols) {
      const [open, ada, none, direct, wide, inside, closed, misdirected, misdirectedWide, http] = calls(dir, VISITOR, [
        curl(proto, 'https://offen.example.test/'), curl(proto, 'https://pflicht.example.test/', ...cert('ada')), curl(proto, 'https://pflicht.example.test/'),
        curl(proto, 'https://direkt.example.test/'), curl(proto, 'https://a.b.weit.example.test/'), curl(proto, 'https://mitten.weit.example.test/', '-w', '%{http_code}'),
        curl(proto, 'https://zu.example.test/'), curl(proto, 'https://offen.example.test/', '-H', 'Host: direkt.example.test', '-w', '%{http_code}'),
        curl(proto, 'https://offen.example.test/', '-H', 'Host: x.weit.example.test', '-w', '%{http_code}'),
        curl('--http1.1', 'http://offen.example.test/.well-known/acme-challenge/x', '-w', '%{http_code}'),
      ]);
      const name = proto.slice(2);
      check(`${name}: jedes andere Ziel sieht die echte Adresse`, has(open, `xff=${VISITOR} `), open.body);
      check(`${name}: Client-Zertifikate gelten auch dahinter`, cn(ada) === 'Ada Müller' && none.code !== 0, `${ada.body} ${none.body}`);
      if (proto !== '--http3-only') {
        check(`${name}: durchgereicht antwortet das Ziel mit seinem eigenen Zertifikat`, has(direct, 'ziel ', 'sni=direkt.example.test'), direct.body);
        check(`${name}: eine Wildcard in jeder Tiefe, das Ziel sieht die Adresse über das PROXY-Protokoll`, has(wide, `src=${VISITOR} `, 'sni=a.b.weit.example.test'), wide.body);
        check(`${name}: von einer nicht erlaubten Adresse gibt es keine Verbindung`, closed.code !== 0, closed.body);
      }
      // Ohne Zertifikat für diese Tiefe endet die Verbindung bei HAProxy, und nicht beim Ziel der Wildcard.
      check(`${name}: die genaue Domain eines anderen Ziels unter der Wildcard gehört diesem`, !inside.body.includes('ziel '), inside.body);
      check(`${name}: Verbindung zu einer anderen Domain, Host einer durchgereichten: 421`, misdirected.body.endsWith('421') && misdirectedWide.body.endsWith('421'), `${misdirected.body} ${misdirectedWide.body}`);
      check('die Prüfung für Zertifikate über Port 80 geht weiter an Strix', http.body.endsWith('503'), http.body);
    }

    const request = (host: string) => `GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`;
    const raw = (sni: string, prefix = '') => ({ kind: 'raw', host: HAPROXY_IP, port: 443, sni, prefix, request: request(sni) });
    const plain80 = (prefix = '') => ({ kind: 'raw', host: HAPROXY_IP, port: 80, tls: false, prefix, sni: '', request: request('offen.example.test') });
    const real = REAL;
    const [lb1, lb2, lbPassed, lbBare, lb80] = calls(dir, BALANCER, [raw('offen.example.test', proxyV1(real)), raw('offen.example.test', proxyV2(real)), raw('a.weit.example.test', proxyV2(real)), raw('offen.example.test'), plain80(proxyV1(real))]);
    check('vom Load Balancer: Version 1, das Ziel sieht den Besucher', has(lb1, `xff=${real} `), lb1.body);
    check('vom Load Balancer: Version 2', has(lb2, `xff=${real} `), lb2.body);
    check('und durchgereicht bis ans Ziel', has(lbPassed, `src=${real} `), lbPassed.body);
    check('vom Load Balancer ohne PROXY-Protokoll: keine Verbindung', lbBare.code !== 0, lbBare.body);
    check('auch auf Port 80', has(lb80, ' 301 '), lb80.body);
    const [spoof1, spoof2, spoof80, honest] = calls(dir, STRANGER, [raw('offen.example.test', proxyV1(real)), raw('offen.example.test', proxyV2(real)), plain80(proxyV1(real)), raw('offen.example.test')]);
    check('von jeder anderen Adresse gilt es nicht', [spoof1, spoof2].every((answer) => answer.code !== 0) && !spoof80.body.includes(' 301 '), `${spoof1.body} ${spoof2.body} ${spoof80.body}`);
    check('und ohne kommt sie weiter durch', has(honest, `xff=${STRANGER} `), honest.body);
    const gone = '198.51.100.9';
    const [openPortal, openSite, home] = calls(dir, VISITOR, [raw('portal.example.test'), raw('angemeldet.example.test'), raw('land.example.test')]);
    const [shutPortal, shutSite] = calls(dir, STRANGER, [raw('portal.example.test'), raw('angemeldet.example.test')]);
    check('angemeldete Adressen kommen durch, durchgereicht und an einer Website', has(openPortal, 'ziel ') && has(openSite, ' 200 '), `${openPortal.body} ${openSite.body}`);
    check('eine abgelaufene nicht', shutPortal.code !== 0 && has(shutSite, ' 403 '), `${shutPortal.body} ${shutSite.body}`);
    const [lbPortal, lbSite, lbGone, lbGoneSite, lbLand, lbLandGone, lbCn, lbDe] = calls(dir, BALANCER, [
      raw('portal.example.test', proxyV2(real)), raw('angemeldet.example.test', proxyV2(real)), raw('portal.example.test', proxyV2(gone)), raw('angemeldet.example.test', proxyV2(gone)),
      raw('land.example.test', proxyV2(real)), raw('land.example.test', proxyV2(gone)), raw('laender.example.test', proxyV2(gone)), raw('laender.example.test', proxyV2(real)),
    ]);
    check('über den Load Balancer zählt die Adresse des Besuchers, nicht seine', has(lbPortal, 'ziel ') && has(lbSite, ' 200 ') && lbGone.code !== 0 && has(lbGoneSite, ' 403 '), [lbPortal, lbSite, lbGone, lbGoneSite].map((a) => a.body.slice(0, 60)).join(' | '));
    check('auch für Länder, durchgereicht und an einer Website', has(home, 'ziel ') && has(lbLand, 'ziel ') && lbLandGone.code !== 0 && has(lbCn, ' 403 ') && has(lbDe, ' 200 '), [home, lbLand, lbLandGone, lbCn, lbDe].map((a) => a.body.slice(0, 60)).join(' | '));
    const [reserve] = calls(dir, VISITOR, [curl('--http2', 'https://reserve.example.test/a')]);
    check('mit HTTPS, eigenem Healthcheck und Reserve', has(reserve, `ziel src=${VISITOR} `) && /^reserve,server2,.*,UP,/m.test(ask('show stat')), reserve.body);
    const [v1, v2] = calls(dir, VISITOR, [curl('--http2', 'https://v1.example.test/'), curl('--http2', 'https://v2.example.test/')]);
    check('PROXY-Protokoll zum Ziel, Version 1 und 2', has(v1, `proxy src=${VISITOR}`) && has(v2, `proxy src=${VISITOR}`), `${v1.body} ${v2.body}`);
    check('der Healthcheck kommt damit zurecht', /^v1,server1,.*,UP,/m.test(ask('show stat')), ask('show stat').split('\n').find((line) => line.startsWith('v1,server1')) ?? '');

    const log = logs().split('\n');
    check('im Log steht jede Verbindung einmal, mit der echten Adresse', !log.some((line) => line.includes(' strix_https/')) && log.some((line) => line.startsWith(`${VISITOR}:`) && line.includes('strix_sni tls_direkt/server1')), log.slice(-3).join('\n'));
    const rows = parseStatRows(ask('show stat'));
    const of = (scope: string, kind: string) => rows.find((row) => row.scope === scope && row.kind === kind);
    check('in der Statistik zählt keine doppelt', !of('strix_sni', 'frontend') && !of('strix_https', 'backend') && of('tls_direkt', 'frontend')?.requests === of('tls_direkt', 'backend')?.requests && (of('tls_direkt', 'backend')?.requests ?? 0) > 0, JSON.stringify(rows.map((row) => [row.scope, row.kind, row.requests])));

    /* ── Neu laden unter Last ── */
    const load = spawnLoad(dir);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const reloads: string[] = [];
    const reload = (next: string) => {
      writeFileSync(join(dir, 'haproxy.cfg'), `${next}${APP}`);
      reloads.push(docker(['exec', PROXY, 'sh', '-c', 'echo reload | socat -t 60 - UNIX-CONNECT:/run/haproxy/master.sock']));
    };
    const plain = config({ mtls: true, passthrough: false, proxyFrom: [], quic });
    for (let i = 0; i < 3; i++) reload(full);
    const [okCount, badCount, ...first] = (await load).trim().split(' ');
    check(`Neuladen unter Last: ${okCount} Verbindungen, keine verloren`, reloads.every((answer) => answer.includes('Success=1')) && Number(okCount) > 100 && badCount === '0', `${badCount} verloren: ${first.join(' ')} ${reloads.join(' ')}`);
    // Das erste Ziel dieser Art und das letzte: der Port wechselt von einem Frontend ins andere.
    reload(plain);
    const switching = spawnLoad(dir);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    reload(full);
    const [onCount, onLost] = (await switching).trim().split(' ');
    check(`Einschalten unter Last: ${onCount} Verbindungen, keine verloren`, Number(onCount) > 100 && onLost === '0', `${onLost} verloren`);
    const back = spawnLoad(dir);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    reload(plain);
    const [offCount, offLost] = (await back).trim().split(' ');
    // Wer genau in diesem Augenblick eine Verbindung aufbaut, steht im alten Frontend, und der Weg dahinter ist schon zu.
    check(`Ausschalten unter Last: ${offCount} Verbindungen, davon ${offLost} abgerissen`, Number(offCount) > 100 && Number(offLost) <= 12, `${offLost} verloren`);

    /* ── Zusammen mit der Probe auf anderen Ports ── */
    const trial = toTrialPorts(full, 8000).text;
    check('die Probe auf anderen Ports verschiebt das Frontend davor', trial.includes('bind :8443\n') && fromTrialPorts(trial) === full && syncEdge(trial) === trial);
    start(version, dir, trial, null);
    const [trialOpen, trialDirect] = calls(dir, VISITOR, ['offen', 'direkt'].map((name) => ({ kind: 'curl', args: ['--http2', '--connect-to', `::${HAPROXY_IP}:8443`, `https://${name}.example.test/`] })));
    check('und dort läuft alles wie sonst', has(trialOpen, `xff=${VISITOR} `) && has(trialDirect, 'ziel '), `${trialOpen.body} ${trialDirect.body}`);
  } finally {
    quiet('rm', '-f', PROXY);
    rmSync(dir, { recursive: true, force: true });
  }
}

function spawnLoad(dir: string): Promise<string> {
  // Abgekoppelt gestartet: die Aufrufe daneben halten diesen Prozess an.
  const name = `${PROXY}-load`;
  quiet('rm', '-f', name);
  docker(['run', '-d', '--name', name, '--network', NET, '--ip', STRANGER, '-v', `${dir}:/work:ro`, IMAGE, 'python3', '/work/load.py', '9']);
  return new Promise((resolve) => {
    const poll = setInterval(() => {
      if (docker(['inspect', '-f', '{{.State.Running}}', name]).trim() === 'true') return;
      clearInterval(poll);
      resolve(spawnSync('docker', ['logs', name], { encoding: 'utf8' }).stdout);
      quiet('rm', '-f', name);
    }, 500);
  });
}

async function main() {
  // Nur zum Einlesen da: ein leeres Zertifikat fiele sonst erst in HAProxy auf.
  void X509Certificate;
  docker(['build', '-q', '-t', IMAGE, '-'], 'FROM debian:trixie-slim\nRUN apt-get update && apt-get install -y --no-install-recommends curl openssl ca-certificates python3 && rm -rf /var/lib/apt/lists/*\n');
  quiet('network', 'rm', NET);
  docker(['network', 'create', '--subnet', `${SUBNET}.0/24`, NET]);
  try {
    for (const version of VERSIONS) await verify(version);
  } finally {
    quiet('rm', '-f', PROXY, `${PROXY}-load`);
    quiet('network', 'rm', NET);
  }
  console.log(failed === 0 ? '\nAlles in Ordnung.' : `\n${failed} Prüfungen gescheitert.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

void main();
