/**
 * Das Aussehen im Datenteil: Gestaltung der Fehlerseiten und der Portalseite und die Darstellung samt Bildern.
 * Die fertigen Seiten liegen in den Dateien, aber Anmeldung und Portalseite schickt Strix selbst, und nach einer
 * Beförderung schreibt der Knoten auch die übrigen aus seiner Datenbank neu.
 *
 * ── Ein Teil, der fehlen darf ──
 *
 * Es kam nach der Fassung 5 des Abgleichs dazu, und ein Knoten ohne diesen Teil soll weiter abgleichen. Deshalb hat
 * es einen eigenen Fingerabdruck neben dem der Daten: den kennt ein älterer Knoten nicht und übergeht ihn. Fehlt der
 * Teil im Paket, behält der Folgeknoten, was er hat.
 *
 * Rein. Die Datenbank fragen `look-store.ts` und `data-apply.ts`.
 */

import { BRANDING_IMAGE_MAX_BYTES, parseBrandingInput, type Branding, type BrandingImage, type BrandingImageSlot } from '../branding/branding';
import { parsePageDesign, type PageDesign } from '../haproxy/page-design';

export interface SyncLook {
  pages: PageDesign;
  portal: PageDesign;
  branding: Pick<Branding, 'name' | 'pill' | 'accent'>;
  /** Nur die Bilder, die es gibt. */
  images: Partial<Record<BrandingImageSlot, BrandingImage>>;
}

/** Dieselben Prüfungen wie für eine Eingabe in der Oberfläche: dem Paket wird nicht getraut. */
export function parseLook(raw: unknown): { look: SyncLook } | { problem: string } {
  const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pages = parsePageDesign(given.pages);
  if (!pages.ok) return { problem: `Fehlerseiten: ${pages.error}` };
  const portal = parsePageDesign(given.portal, undefined, BRANDING_IMAGE_MAX_BYTES);
  if (!portal.ok) return { problem: `Portalseite: ${portal.error}` };
  const own = parseBrandingInput({ ...((given.branding ?? {}) as object), images: given.images });
  if ('error' in own) return { problem: `Darstellung: ${own.error}` };
  const { images, ...branding } = own.value;
  const present = Object.fromEntries(Object.entries(images).filter(([, image]) => image)) as SyncLook['images'];
  return { look: { pages: pages.design, portal: portal.design, branding, images: present } };
}
