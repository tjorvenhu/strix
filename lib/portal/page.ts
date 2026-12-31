/**
 * Die Seite des Captive Portals nach der Anmeldung und was sie im Hintergrund fragt. Sie steht unter
 * einer eigenen Domain, erreichbar sind nur `PORTAL_PATHS` (`lib/haproxy/portal.ts`).
 *
 * Solange die Seite offen ist, meldet sie sich jede Minute und verlängert so. Ohne JavaScript tut das
 * ein Neuladen. Jede Adresse kommt aus der Verbindung, die HAProxy sieht: die Seite schickt nie eine mit.
 */

import { both, staticButton, staticNote, staticRows, type Said } from '@/ui/static/page';
import { getClientIP, logAudit } from '../audit';
import { renderAccessPage } from '../auth/site-page';
import { sameOrigin } from '../auth/same-origin';
import type { HaproxyService } from '../haproxy/config';
import { familyHosts, PORTAL_PATHS } from '../haproxy/portal';
import { msgid } from '../i18n/translate';
import { rateKey, rateLimit } from '../rate-limit';
import { getSettings } from '../settings';
import type { PortalGrant } from '../types';
import { CLEAR_PORTAL_COOKIE, endGrant, familyOf, grantOf, issueProof, readProof, seenFrom } from './grants';
import { syncPortal } from './sync';
import { auditOpened, reachableBy, visitorAddress } from './visitor';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const toLogin = () =>
  new Response(null, { status: 303, headers: { ...NO_STORE, Location: PORTAL_PATHS.login, 'Set-Cookie': CLEAR_PORTAL_COOKIE } });

const LEFT = both(msgid('noch {minutes} Min.'), { minutes: '#' });
const shown = (grant: PortalGrant) => grant.addresses.map(({ address, until }) => ({ address, until: Date.parse(until) }));
const minutesLeft = (until: number) => String(Math.max(0, Math.ceil((until - Date.now()) / 60_000)));
const fill = (text: Said, minutes: string): Said =>
  typeof text === 'string' ? text.replace('#', minutes) : { de: text.de.replace('#', minutes), en: text.en.replace('#', minutes) };

/** Die Freischaltung dieses Browsers verlängern, oder um die Adresse erweitern, von der er gerade kommt. */
async function renew(id: string, request: Request): Promise<PortalGrant | null> {
  const address = visitorAddress(request);
  if (!address) return null;
  const seen = await seenFrom(id, address, (await getSettings()).portalMinutes);
  if (!seen) return null;
  if (seen.change) await syncPortal();
  if (seen.change === 'added') await auditOpened(seen.grant, address, getClientIP(request));
  return seen.grant;
}

/**
 * Meldet sich jede Minute und nach dem Aufwachen, fragt über die Namen für IPv4 und IPv6 nach der
 * zweiten Adresse und hält die Restzeit aktuell. Mehr tut die Seite nicht selbst.
 */
const SCRIPT = `(function(d,c){var u=d.getElementById('own'),list=c.addresses;
function draw(){u.textContent='';list.forEach(function(a){var r=d.createElement('li'),n=d.createElement('span'),t=d.createElement('span');
n.textContent=a.address;n.className='mono';t.className='dim';
['de','en'].forEach(function(l){var s=d.createElement('span');s.lang=l;s.textContent=c.left[l].replace('#',Math.max(0,Math.ceil((a.until-Date.now())/6e4)));t.appendChild(s)});
r.appendChild(n);r.appendChild(t);u.appendChild(r)})}
function post(url,body){return fetch(url,{method:'POST',body:body,cache:'no-store'}).then(function(r){return r.json()})}
function take(x){if(x.ended){location.replace('/');return}list=x.addresses;draw();return x}
function tick(){post(c.state,'renew').then(take).then(function(x){if(x)c.hosts.forEach(function(h){post('https://'+h+c.address,x.proof).then(function(y){if(y.addresses)take(y)}).catch(function(){})})}).catch(draw)}
tick();setInterval(tick,6e4);d.addEventListener('visibilitychange',function(){if(!d.hidden)tick()})})(document,`;

export async function showPortal(request: Request, service: HaproxyService, host: string): Promise<Response> {
  const [main] = service.domains;
  if (host !== main) return new Response(null, { status: 303, headers: { ...NO_STORE, Location: `https://${main}/` } });
  const id = grantOf(request);
  const grant = id && (await renew(id, request));
  if (!grant) return toLogin();

  const reachable = await reachableBy(grant.userId, main);
  const config = {
    addresses: shown(grant),
    left: LEFT,
    state: PORTAL_PATHS.state,
    address: PORTAL_PATHS.address,
    hosts: Object.values(familyHosts(service.domains)),
  };
  return renderAccessPage(
    {
      title: msgid('Sie sind freigeschaltet'),
      subtitle: msgid('Solange diese Seite offen ist, bleibt es dabei.'),
      body:
        staticRows(both(msgid('Ihre Adressen')), shown(grant).map(({ address, until }) => ({ name: address, note: fill(LEFT, minutesLeft(until)) })), 'own') +
        staticRows(both(msgid('Damit erreichbar')), reachable) +
        staticNote(both(msgid('Freigeschaltet ist Ihr ganzer Anschluss. Wer im selben Netz ist, kommt auch durch.'))) +
        `<form method="post" action="${PORTAL_PATHS.state}">${staticButton(both(msgid('Jetzt beenden')), null)}</form>` +
        // In einem Skript darf `</` nicht vorkommen, der Rest ist JSON.
        `<script>${SCRIPT}${JSON.stringify(config).replace(/</g, '\\u003c')})</script>`,
    },
    200
  );
}

/** `PORTAL_PATHS.state`: verlängern (`renew`, vom Skript der Seite) oder beenden (das Formular darin). */
export async function portalState(request: Request, host: string): Promise<Response> {
  if (!sameOrigin(request, host)) return new Response(null, { status: 403 });
  const id = grantOf(request);
  // Das Formular schickt keinen Inhalt.
  if (Number(request.headers.get('content-length') ?? 0) > 0) {
    const grant = id && (await renew(id, request));
    // 200 und nicht 401: ein abgelaufener Tab soll nicht als geratenes Passwort zählen (docs/schutzregeln.md).
    if (!grant) return Response.json({ ended: true }, { headers: NO_STORE });
    return Response.json({ addresses: shown(grant), proof: issueProof(grant.$id) }, { headers: NO_STORE });
  }
  const grant = id ? await endGrant(id) : null;
  if (grant) {
    await syncPortal();
    await logAudit({
      userId: grant.userId,
      userEmail: grant.email,
      action: 'portal_ended',
      resource: 'portal',
      resourceId: grant.$id,
      ip: getClientIP(request),
      details: `Beendet: ${grant.addresses.map((entry) => entry.address).join(', ')}`,
    });
  }
  const response = await renderAccessPage(
    {
      title: msgid('Beendet'),
      subtitle: msgid('Ihre Adresse ist nicht mehr freigeschaltet.'),
      body: staticButton(both(msgid('Neu anmelden')), PORTAL_PATHS.login),
    },
    200
  );
  response.headers.append('Set-Cookie', CLEAR_PORTAL_COOKIE);
  return response;
}

const PER_ADDRESS = 60;
const MAX_PROOF_BYTES = 500;

/**
 * `PORTAL_PATHS.address`: dieselbe Person über die andere Adressfamilie. Aufgerufen unter einem Namen, der
 * nur A oder nur AAAA hat, also ohne den Cookie der Seite. Den Beleg der Anmeldung trägt der Nachweis.
 */
export async function portalAddressSeen(request: Request, service: HaproxyService, host: string): Promise<Response> {
  const origin = `https://${service.domains[0]}`;
  const headers = { ...NO_STORE, 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
  const no = (status: number) => Response.json({ error: status }, { status, headers });
  const family = Object.entries(familyHosts(service.domains)).find(([, name]) => name === host)?.[0];
  if (!family || request.headers.get('origin') !== origin) return no(404);
  const ip = getClientIP(request);
  if (!rateLimit(`portal-address:${rateKey(ip)}`, PER_ADDRESS, 60_000).success) return no(429);
  if (Number(request.headers.get('content-length') ?? Infinity) > MAX_PROOF_BYTES) return no(400);
  const id = readProof(await request.text());
  const address = visitorAddress(request);
  if (!id || !address || familyOf(address) !== Number(family)) return no(400);
  const grant = await renew(id, request);
  return Response.json(grant ? { addresses: shown(grant) } : { ended: true }, { headers });
}
