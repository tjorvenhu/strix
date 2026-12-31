/** Das Aussehen (`look.ts`) aus der Datenbank lesen und auf einem Folgeknoten einsetzen. */

import { BRANDING_IMAGE_SLOTS } from '../branding/branding';
import { loadBranding, loadBrandingImage, writeBranding } from '../branding/store';
import { loadPageDesign, writePageDesign } from '../haproxy/page-design-store';
import { loadMailBranding } from '../mail/branding';
import { loadPortalDesign, writePortalDesign } from '../portal/design-store';
import { canonical, lookFingerprint } from './data';
import type { SyncLook } from './look';

export async function collectLook(): Promise<SyncLook> {
  const [pages, portal, { images: metas, ...branding }] = await Promise.all([loadPageDesign(), loadPortalDesign(), loadBranding()]);
  const images = await Promise.all(BRANDING_IMAGE_SLOTS.map(async (slot) => [slot, metas[slot] ? await loadBrandingImage(slot) : null] as const));
  return { pages, portal, branding, images: Object.fromEntries(images.filter(([, image]) => image)) };
}

export const localLookFingerprint = async (): Promise<string> => lookFingerprint(await collectLook());

/** Ersetzt nur, was abweicht. Wie viele der drei Teile das waren. */
export async function applyLook(want: SyncLook): Promise<number> {
  const have = await collectLook();
  const differs = (...parts: (keyof SyncLook)[]) => parts.some((part) => canonical(have[part]) !== canonical(want[part]));
  let changes = 0;
  if (differs('pages')) {
    await writePageDesign(want.pages);
    changes++;
  }
  if (differs('portal')) {
    await writePortalDesign(want.portal);
    changes++;
  }
  if (differs('branding', 'images')) {
    await writeBranding(want.branding, Object.fromEntries(BRANDING_IMAGE_SLOTS.map((slot) => [slot, want.images[slot] ?? null])));
    changes++;
  }
  // Seiten und Mails entstehen aus dem, was im Prozess gilt, nicht aus der Datenbank.
  if (changes > 0) {
    await loadPageDesign();
    await loadMailBranding();
  }
  return changes;
}
