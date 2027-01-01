/** Schickt eine Seite der Anmeldung (`access-page.ts`) mit dem Aussehen, das gerade gilt. */

import { BRANDING_IMAGE_MAX_BYTES } from '../branding/branding';
import { loadBrandingImage, loadBrandingSafe } from '../branding/store';
import { pageBrandFrom } from '../haproxy/page-brand';
import { logoDataUri } from '../haproxy/page-design';
import { loadPageDesign } from '../haproxy/page-design-store';
import { getRequestLocale } from '../i18n/server';
import { portalBrand, portalDocument } from '../portal/document';
import { accessDocument, type AccessPage } from './access-page';

const PAGE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } as const;

/** Logo und Symbol dürfen hier größer sein als auf einer Fehlerseite: diese Seiten schickt Strix und nicht HAProxy. */
async function loadBrand() {
  const branding = await loadBrandingSafe();
  const [logo, icon] = await Promise.all(
    (['logo', 'icon'] as const).map((slot) => (branding.images[slot] ? loadBrandingImage(slot) : null))
  );
  return { branding, logo, icon };
}

export async function renderAccessPage(page: AccessPage, status: number, portal = false): Promise<Response> {
  const { branding, logo, icon } = await loadBrand();
  const html = portal
    ? portalDocument(page, portalBrand(branding, logo, icon), await getRequestLocale())
    : accessDocument(page, {
        shared: await loadPageDesign(),
        brand: pageBrandFrom(branding, logo, BRANDING_IMAGE_MAX_BYTES),
        icon: icon && logoDataUri(icon),
      });
  return new Response(html, { status, headers: PAGE_HEADERS });
}
