/** Eine Seite des Captive Portals als Dokument, mit dem, was die „Darstellung“ an Strix ändert. Rein. */

import { pageBody, type AccessPage } from '../auth/access-page';
import { faviconSvg, type Branding, type BrandingImage } from '../branding/branding';
import { deriveAccent } from '../branding/color';
import { logoDataUri } from '../haproxy/page-design';
import type { Locale } from '../i18n/locale';
import { STATIC_LOGO_SVG } from '@/ui/static/logo';
import { staticSymbol } from '@/ui/static/page';
import { renderPortalPage, type PortalBrand } from '@/ui/static/portal';

const [SHIELD, FACE] = [...STATIC_LOGO_SVG.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);

/** `public/favicon.svg` als Text: unter der Domain des Portals ist keine Datei erreichbar. */
export const STRIX_FAVICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#15181e"/><g transform="translate(3.2 3.2) scale(.9)">' +
  `<path fill="#5ea4ff" fill-rule="evenodd" d="${SHIELD}"/><path fill="#ffbf4d" fill-rule="evenodd" d="${FACE}"/></g></svg>`;

const svgUri = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** Dieselben Regeln wie in der Oberfläche: `Logo` und `faviconHref`. */
export function portalBrand(branding: Branding, logo: BrandingImage | null, icon: BrandingImage | null): PortalBrand {
  const { name, accent, pill } = branding;
  return {
    name,
    pill: pill.enabled && pill.text ? pill.text : null,
    accent: accent ? deriveAccent(accent) : null,
    logo: logo && logoDataUri(logo),
    icon: icon ? logoDataUri(icon) : svgUri(name || accent ? faviconSvg({ name, accent }) : STRIX_FAVICON),
  };
}

export function portalDocument(page: AccessPage, brand: PortalBrand, locale: Locale): string {
  return renderPortalPage(
    {
      locale,
      title: page.title,
      subtitle: page.subtitle,
      symbol: page.symbol && staticSymbol(page.symbol),
      body: pageBody(page),
      action: page.action,
      address: page.address,
    },
    brand
  );
}
