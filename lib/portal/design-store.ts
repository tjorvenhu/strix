/**
 * Die eigene Gestaltung der Portalseite: eine zweite Zeile neben der der Fehlerseiten, in derselben Form
 * (`PageDesign`). Gebraucht werden daraus Farben, Logo, Name, Fußzeile, Sprache und mit `lock` die Texte der
 * Anmeldung. `mode: 'standard'` heißt: wie die übrigen Seiten.
 */

import { BRANDING_IMAGE_MAX_BYTES } from '../branding/branding';
import { COLLECTIONS, getSingleton, updateDocument } from '../db';
import { defaultPageDesign, parsePageDesign, type PageDesign } from '../haproxy/page-design';
import { assertDataWritable } from '../sync/role';

const PORTAL_DESIGN_ID = 'portal';
type StoredDesign = Omit<PageDesign, 'icon'> & { icon: PageDesign['icon'] | null };

export async function loadPortalDesign(): Promise<PageDesign> {
  const row = await getSingleton<PageDesign>(COLLECTIONS.PAGE_DESIGN, PORTAL_DESIGN_ID, defaultPageDesign());
  const parsed = parsePageDesign(row, undefined, BRANDING_IMAGE_MAX_BYTES);
  if (!parsed.ok) console.error(`[portal] Die gespeicherte Gestaltung ist ungültig, es gilt die der übrigen Seiten: ${parsed.error}`);
  return parsed.ok ? parsed.design : defaultPageDesign();
}

export async function savePortalDesign(design: PageDesign): Promise<void> {
  await assertDataWritable('look');
  await writePortalDesign(design);
}

/** Ohne die Sperre für Folgeknoten, für den Abgleich selbst (`lib/sync/look-store.ts`). */
export async function writePortalDesign(design: PageDesign): Promise<void> {
  await getSingleton<PageDesign>(COLLECTIONS.PAGE_DESIGN, PORTAL_DESIGN_ID, defaultPageDesign());
  // Ein fehlendes Feld ließe das gespeicherte stehen: ein zurückgesetztes Symbol bliebe.
  await updateDocument<StoredDesign>(COLLECTIONS.PAGE_DESIGN, PORTAL_DESIGN_ID, { ...design, icon: design.icon ?? null });
}
