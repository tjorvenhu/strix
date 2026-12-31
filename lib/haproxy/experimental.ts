/**
 * Die Funktionen, die noch experimentell sind, einzeln an und aus, unter „Allgemein“.
 *
 * Experimentell ist, was auch jemanden aussperren kann, der nichts Böses will: die
 * Schutzregeln samt Bot-Prüfung (`shield.ts`). Angeschaltet heißt hier verfügbar: jede wirkt erst, wenn
 * jemand sie unter „Schutzregeln“ einstellt. Ausschalten nimmt sie aus `haproxy.cfg`, ohne dass etwas
 * verlorengeht: ihre Einstellungen liegen bis zum Einschalten in der Datenbank (`shieldParked`), die Ziele
 * behalten ihre Bot-Prüfung in der Datei, sie wirkt nur nicht (`botOff` in `shieldLines`).
 */

import { getSettings, updateSettings } from '../settings';
import { LOCAL_SERVER_ID, getServer } from '../helpers';
import { ApiError } from '../api';
import { CERTIFICATE_RUN_MS } from '../dns/records';
import { msg } from '../i18n/translate';
import { FORMER_ADMIN_ACL, HAPROXY_CFG, publicShield } from './config';
import { patchProxySettings } from './api-actions';
import { probeProxy } from './provision';
import { waitForRun, type HaproxyActor } from './runner';
import { fieldAllowed, maskShield, type ExperimentalFeature } from './experimental-features';
import { DEFAULT_SHIELD, guessShield, needsBot, parseShield, readShieldInput, usesBotLine, type ShieldSettings } from './shield';

type Field = keyof ShieldSettings;
const FIELDS = Object.keys(DEFAULT_SHIELD) as Field[];
/** Sie gelten für alle Regeln. Ohne eine einzige hält die Datei sie nicht. */
const SHARED: readonly Field[] = ['freePaths', 'freeIps'];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const pick = (from: Partial<ShieldSettings>, fields: readonly Field[]) => Object.fromEntries(fields.map((field) => [field, from[field]])) as Partial<ShieldSettings>;

function readParked(stored: string | null): Partial<ShieldSettings> {
  if (!stored) return {};
  try {
    const raw = JSON.parse(stored) as object;
    const read = readShieldInput(raw);
    return read ? pick(read, FIELDS.filter((field) => field in raw)) : {};
  } catch {
    return {};
  }
}

/** Was in die Datei gehört und was liegen bleibt, wenn `features` an sind. */
export function splitShield(
  current: ShieldSettings,
  parked: Partial<ShieldSettings>,
  features: readonly ExperimentalFeature[],
  targets: boolean
): { shield: ShieldSettings; parked: Partial<ShieldSettings> } {
  // Was in der Datei steht, ist neuer als das Aufgehobene.
  const whole = { ...current, ...pick(parked, FIELDS.filter((field) => field in parked && same(current[field], DEFAULT_SHIELD[field]))) };
  const shield = maskShield(whole, features, DEFAULT_SHIELD);
  const active = shield.probes !== 'off' || shield.guard !== null || shield.lists.length > 0 || (features.includes('bot') && needsBot(shield, targets));
  if (!active) for (const field of SHARED) Object.assign(shield, { [field]: DEFAULT_SHIELD[field] });
  const left = FIELDS.filter((field) => (SHARED.includes(field) ? !active : !fieldAllowed(field, features)) && !same(whole[field], DEFAULT_SHIELD[field]));
  return { shield, parked: pick(whole, left) };
}

/**
 * Umschalten. Zurück kommt der Lauf, der `haproxy.cfg` nachzieht, oder `null`, wenn dort
 * nichts zu ändern ist. Scheitert er, gilt wieder, was vorher galt: sonst sagte die
 * Oberfläche „aus“, während HAProxy weiter sperrt.
 */
export async function switchExperimental(features: ExperimentalFeature[], actor: HaproxyActor): Promise<string | null> {
  const before = await getSettings();
  const probe = await probeProxy(await getServer(LOCAL_SERVER_ID));
  // Ungelesen wüsste niemand, was aufzuheben ist: die Einstellungen wären weg.
  if (!probe.configReadable) {
    throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }), 502);
  }
  const targets = usesBotLine(probe.raw);
  const parsed = parseShield(probe.raw, FORMER_ADMIN_ACL);
  const current = publicShield(parsed ?? guessShield(probe.raw));
  const parked = readParked(before.shieldParked);
  const next = splitShield(current, parked, features, targets);
  const stored = (left: Partial<ShieldSettings>) => (Object.keys(left).length > 0 ? JSON.stringify(left) : null);

  const botSwitched = before.experimental.includes('bot') !== features.includes('bot');
  if (parsed && same(current, next.shield) && !(targets && botSwitched)) {
    await updateSettings({ experimental: features, shieldParked: stored(next.parked) });
    return null;
  }

  // Was zurückkommt, bleibt auch aufgehoben, bis es in der Datei steht: wer vorher wieder ausschaltet, verlöre es sonst.
  await updateSettings({ experimental: features, shieldParked: stored({ ...parked, ...next.parked }) });

  const undo = () => updateSettings({ experimental: before.experimental, shieldParked: before.shieldParked });
  try {
    const { runId } = await patchProxySettings({ shield: { ...next.shield, replace: true } }, actor, { internal: true });
    void waitForRun(runId, CERTIFICATE_RUN_MS)
      .then(async (run) => {
        // Inzwischen noch einmal umgeschaltet: dann gilt, was der spätere Aufruf abgelegt hat.
        if ((await getSettings()).experimental.join() !== features.join()) return;
        if (run.status === 'success') await updateSettings({ shieldParked: stored(next.parked) });
        else if (run.status === 'error' || run.status === 'cancelled') await undo();
      })
      .catch((err: unknown) => console.error('[experimentell] Ausgang des Laufs unbekannt:', err));
    return runId;
  } catch (err) {
    await undo();
    throw err;
  }
}
