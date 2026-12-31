/**
 * Der Schalter für alles Experimentelle, unter „Allgemein“.
 *
 * Experimentell ist, was auch jemanden aussperren kann, der nichts Böses will: die
 * Schutzregeln samt Bot-Prüfung (`shield.ts`). Jede davon ist für sich aus, bis sie jemand
 * einschaltet. Dieser Schalter nimmt alle auf einmal aus `haproxy.cfg`, ohne dass etwas
 * verlorengeht: die Einstellungen liegen bis zum Einschalten in der Datenbank
 * (`shieldParked`), die Ziele behalten ihre Bot-Prüfung in der Datei, sie wirkt nur nicht
 * (`paused` in `syncShield`).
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
import { DEFAULT_SHIELD, guessShield, parseShield, readShieldInput, usesBotLine, type ShieldSettings } from './shield';

function unpark(stored: string | null): ShieldSettings {
  if (!stored) return DEFAULT_SHIELD;
  try {
    return readShieldInput(JSON.parse(stored)) ?? DEFAULT_SHIELD;
  } catch {
    return DEFAULT_SHIELD;
  }
}

const isDefault = (shield: ShieldSettings) => JSON.stringify(shield) === JSON.stringify(DEFAULT_SHIELD);

/**
 * Umschalten. Zurück kommt der Lauf, der `haproxy.cfg` nachzieht, oder `null`, wenn dort
 * nichts zu ändern ist. Scheitert er, gilt der Schalter wieder wie vorher: sonst sagte die
 * Oberfläche „aus“, während HAProxy weiter sperrt.
 */
export async function switchExperimental(enabled: boolean, actor: HaproxyActor): Promise<string | null> {
  const before = await getSettings();
  const probe = await probeProxy(await getServer(LOCAL_SERVER_ID));
  // Ungelesen wüsste niemand, was aufzuheben ist: die Einstellungen wären weg.
  if (!probe.configReadable) {
    throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }), 502);
  }
  const targets = usesBotLine(probe.raw);
  const current = publicShield(parseShield(probe.raw, FORMER_ADMIN_ACL) ?? guessShield(probe.raw));

  const shield = enabled ? unpark(before.shieldParked) : DEFAULT_SHIELD;
  await updateSettings({
    experimental: enabled,
    shieldParked: enabled || isDefault(current) ? null : JSON.stringify(current),
  });
  if (!targets && isDefault(enabled ? shield : current)) return null;

  const undo = () => updateSettings({ experimental: before.experimental, shieldParked: before.shieldParked });
  try {
    const { runId } = await patchProxySettings({ shield: { ...shield, replace: true } }, actor, { internal: true });
    void waitForRun(runId, CERTIFICATE_RUN_MS)
      .then((run) => (run.status === 'error' || run.status === 'cancelled' ? undo() : undefined))
      .catch((err: unknown) => console.error('[experimentell] Ausgang des Laufs unbekannt:', err));
    return runId;
  } catch (err) {
    await undo();
    throw err;
  }
}
