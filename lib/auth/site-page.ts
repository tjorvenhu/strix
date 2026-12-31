/** Schickt eine Seite der Anmeldung (`access-page.ts`) mit dem Aussehen, das gerade gilt. */

import { faviconSvg, BRANDING_IMAGE_MAX_BYTES } from '../branding/branding';
import { loadBrandingImage, loadBrandingSafe } from '../branding/store';
import { pageBrandFrom } from '../haproxy/page-brand';
import { logoDataUri } from '../haproxy/page-design';
import { loadPageDesign } from '../haproxy/page-design-store';
import { loadPortalDesign } from '../portal/design-store';
import { accessDocument, type AccessLook, type AccessPage } from './access-page';

const PAGE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } as const;

/** Logo und Symbol dürfen hier größer sein als auf einer Fehlerseite: diese Seiten schickt Strix und nicht HAProxy. */
export async function loadAccessLook(portal: boolean): Promise<AccessLook> {
  const [shared, own, branding] = await Promise.all([loadPageDesign(), portal ? loadPortalDesign() : null, loadBrandingSafe()]);
  const [logo, logoDark, icon] = await Promise.all(
    (['logo', 'logoDark', 'icon'] as const).map((slot) => (branding.images[slot] ? loadBrandingImage(slot) : null))
  );
  return {
    portal: own,
    shared,
    brand: pageBrandFrom(branding, { logo, logoDark }, BRANDING_IMAGE_MAX_BYTES),
    icon: icon ? logoDataUri(icon) : `data:image/svg+xml,${encodeURIComponent(faviconSvg(branding))}`,
  };
}

export async function renderAccessPage(page: AccessPage, status: number, portal = false): Promise<Response> {
  return new Response(accessDocument(page, await loadAccessLook(portal)), { status, headers: PAGE_HEADERS });
}
