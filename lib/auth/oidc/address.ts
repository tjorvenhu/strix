/**
 * Unter welchen Adressen die Anmeldung über einen Anbieter läuft. Ohne den Ablauf selbst (`flow.ts`):
 * das hier braucht auch, wer `haproxy.cfg` schreibt, und der soll den Anmeldedienst nicht mitladen.
 */

import { publicOrigin } from '../../settings';
import type { Settings } from '../../types';
import { RETURN_PATH } from './rules';

/** Was beim Anbieter eingetragen wird. `null`: Strix hat noch keine Adresse. */
export function returnUrl(settings: Pick<Settings, 'publicUrl'>, returnHost: string | null = null): string | null {
  const origin = returnHost ? `https://${returnHost}` : publicOrigin(settings);
  return origin && origin + RETURN_PATH;
}

/** Die Domain von Strix, mit Port, falls dort einer steht. */
export function surfaceHost(settings: Pick<Settings, 'publicUrl'>): string | null {
  const origin = publicOrigin(settings);
  return origin && new URL(origin).host;
}
