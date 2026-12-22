/**
 * Die Seite der Bot-Prüfung: der Browser löst die Aufgabe, legt das Cookie ab und
 * lädt neu. Was er löst und wie HAProxy es nachrechnet, steht in `shield.ts`.
 *
 * Das Aussehen kommt aus `ui/static/page.ts` wie bei der Passwortsperre, samt
 * Design und Darstellung. HAProxy liefert die Datei über `lf-file` aus und setzt
 * dabei Aufgabe und Fenster ein. Darin ist `%` ein Sonderzeichen, jedes andere steht
 * deshalb doppelt (`escapeLogFormat`).
 *
 * SHA-256 steht als Rechnung im Skript und nicht über `crypto.subtle`: das gibt je
 * Versuch ein Promise zurück und wäre bei 65 000 Versuchen um ein Vielfaches
 * langsamer. Außerdem fehlt es ohne HTTPS.
 */

import { renderStaticPage, escapeHtml } from '@/ui/static/page';
import { DEFAULT_LOCALE, translate, type Locale } from '@/lib/i18n';
import { activeDesign, builtInDesign, type PageDesign } from './page-design';
import { activeBrand, type PageBrand } from './page-brand';
import { pageTheme } from './page-theme';
import { BOT_COOKIE, BOT_DIFFICULTY, BOT_SLOT_SECONDS, type BotDifficulty } from './shield';

const TASK = '@@TASK@@';
const SLOT = '@@SLOT@@';

/** `%` verdoppeln, danach die beiden Werte einsetzen, die HAProxy füllt. */
export function escapeLogFormat(html: string): string {
  return html
    .replace(/%/g, '%%')
    .replace(TASK, '%[var(txn.tyto_bot_key)]')
    .replace(SLOT, '%[var(txn.tyto_bot_slot)]');
}

/**
 * Das Skript im Browser. `sha` rechnet SHA-256 über einen kurzen ASCII-Text (unter
 * 120 Zeichen, zwei Blöcke) und gibt die ersten acht Hexziffern zurück, mehr braucht
 * der Vergleich nicht. Gesucht wird in Scheiben von 40 ms, damit die Seite bedienbar
 * bleibt. Drei Runden ohne Erfolg heißen: das Cookie kommt nicht an. Gezählt wird je Tab,
 * und die Meldung setzt den Zähler zurück: ein Neuladen versucht es wieder.
 */
export function botScript(zeros: string, texts: { cookies: string }): string {
  return `(function(){
var K=[],P=2,n,i;function pr(x){for(i=2;i*i<=x;i++)if(x%i===0)return 0;return 1}
while(K.length<64){if(pr(P))K.push(Math.pow(P,1/3)*4294967296|0);P++}
var H0=[],q=2;while(H0.length<8){if(pr(q))H0.push(Math.pow(q,.5)*4294967296|0);q++}
var W=new Int32Array(64);
function r(x,c){return x>>>c|x<<32-c}
function sha(s){var l=s.length,b=(l+8>>6)+1,M=new Int32Array(b*16),h=H0.slice(),j,t;
for(j=0;j<l;j++)M[j>>2]|=s.charCodeAt(j)<<24-j%4*8;M[l>>2]|=128<<24-l%4*8;M[b*16-1]=l*8;
for(var o=0;o<b*16;o+=16){var v=h.slice();for(j=0;j<64;j++){if(j<16)W[j]=M[o+j];else{var x=W[j-15],y=W[j-2];
W[j]=W[j-16]+(r(x,7)^r(x,18)^x>>>3)+W[j-7]+(r(y,17)^r(y,19)^y>>>10)|0}
var e=v[4],a=v[0];t=v[7]+(r(e,6)^r(e,11)^r(e,25))+(e&v[5]^~e&v[6])+K[j]+W[j]|0;
v=[t+(r(a,2)^r(a,13)^r(a,22))+(a&v[1]^a&v[2]^v[1]&v[2])|0,a,v[1],v[2],v[3]+t|0,e,v[5],v[6]]}
for(j=0;j<8;j++)h[j]=h[j]+v[j]|0}
return("0000000"+(h[0]>>>0).toString(16)).slice(-8)}
var task="${TASK}",slot="${SLOT}",z="${zeros}",m=document.getElementById("m"),S="tyto_bot_tries",c=0;
try{c=+sessionStorage.getItem(S)||0}catch(e){}
if(!navigator.cookieEnabled||c>=3){try{sessionStorage.removeItem(S)}catch(e){}m.textContent=${JSON.stringify(texts.cookies)};m.className="note warning";return}
n=0;(function go(){var end=Date.now()+40;while(Date.now()<end)for(var k=0;k<200;k++,n++)if(sha(task+"."+n).slice(0,z.length)===z){
document.cookie="${BOT_COOKIE}="+slot+"."+n+";path=/;max-age=${BOT_SLOT_SECONDS * 2};samesite=lax"+(location.protocol==="https:"?";secure":"");
try{sessionStorage.setItem(S,c+1)}catch(e){}
location.replace(location.href);return}setTimeout(go)})()})()`;
}

export function renderBotPage(
  difficulty: BotDifficulty,
  stored: PageDesign = activeDesign(),
  brand: PageBrand | null = activeBrand()
): string {
  const locale: Locale = builtInDesign(stored).locale ?? DEFAULT_LOCALE;
  const t = (text: string) => translate(locale, text);
  const script = botScript(BOT_DIFFICULTY[difficulty], {
    cookies: t('Ihr Browser nimmt keine Cookies an. Ohne sie geht es hier nicht weiter.'),
  });
  return escapeLogFormat(
    renderStaticPage(
      {
        locale,
        title: t('Kurze Prüfung'),
        subtitle: t('Ihr Browser wird geprüft. Das dauert einen Moment.'),
        body:
          `<p id="m" class="text" role="status" style="text-align:center">${escapeHtml(t('Bitte warten. Die Seite öffnet sich von selbst.'))}</p>` +
          `<noscript><p class="note warning" role="alert">${escapeHtml(t('Diese Prüfung braucht JavaScript. Bitte einschalten und neu laden.'))}</p></noscript>` +
          `<script>${script}</script>`,
      },
      pageTheme(stored, brand)
    )
  );
}
