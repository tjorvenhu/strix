/**
 * Die Seiten, die Strix unter der Domain einer Website oder des Captive Portals zeigt. Vor einer Website sehen sie aus
 * wie die übrigen Seiten für Besucher (`accessDocument`), am Portal wie Strix selbst (`ui/static/portal.ts`).
 */

import { brandedTheme, type PageBrand } from '../haproxy/page-brand';
import { faviconSvg, imageDimensions } from '../branding/branding';
import { base64ToBytes, builtInDesign, type LogoFile, type PageDesign } from '../haproxy/page-design';
import { ACCESS_PATHS } from '../haproxy/user-lock';
import { msgid } from '../i18n/translate';
import { both, renderStaticPage, staticAlternatives, staticForm, staticNote, staticSymbol, type Said, type StaticSymbol } from '@/ui/static/page';

export interface AccessPage {
  /** Ein Text von Strix (`msgid`), der in beiden Sprachen dasteht, oder ein eigener (`Said`). */
  title: Said;
  subtitle?: Said;
  note?: { text: string; tone: 'error' | 'warning' | 'info' };
  body: string;
  /** Ein Zeichen über der Überschrift: was gerade passiert ist. */
  symbol?: StaticSymbol;
  /** Nur am Portal: was neben der Überschrift steht, fertig maskiert. Die Seite nimmt dann die ganze Breite. */
  action?: string;
  /** Nur am Portal: die Adresse des Besuchers, um die es geht. */
  address?: string | null;
}

/** Womit eine Seite entsteht. */
export interface AccessLook {
  /** Die Gestaltung der Fehlerseiten. */
  shared: PageDesign;
  /** Aus der Darstellung. */
  brand: PageBrand | null;
  /** Das Symbol im Tab aus der Darstellung, als Data-URI. */
  icon: string | null;
}

/** Der Hinweis und darunter der Inhalt. */
export const pageBody = (page: AccessPage): string => (page.note ? staticNote(both(page.note.text), page.note.tone) : '') + page.body;

/** Ab diesem Verhältnis von Breite zu Höhe ist ein Logo im Tab nur noch ein Strich. */
const WIDE_LOGO = 1.5;

/** Das linke Quadrat eines breiten Logos: dort steht meistens das Zeichen. `null`: es passt so, wie es ist. */
function leftSquare(logo: LogoFile): string | null {
  const bytes = base64ToBytes(logo.data);
  const size = bytes && imageDimensions(bytes, logo.mime);
  if (!size || size.width / size.height < WIDE_LOGO) return null;
  return `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
      `<image width="${Math.round((64 * size.width) / size.height)}" height="64" href="data:${logo.mime};base64,${logo.data}"/></svg>`
  )}`;
}

/**
 * Das Symbol im Tab, als Data-URI: unter dieser Domain gibt es keine Datei dafür. Es gehört zum Aussehen der Seite.
 * Ein Name wird zum Anfangsbuchstaben, ein Logo ohne Namen steht selbst da, und nur ohne beides das Zeichen von Strix.
 */
export function accessIcon(look: AccessLook): string {
  if (look.icon) return look.icon;
  const design = builtInDesign(look.shared);
  const theme = brandedTheme(design, look.brand);
  const name = design.brand || look.brand?.name || null;
  const logo = design.logo.kind === 'custom' ? design.logo : look.brand?.logo;
  if (!name && theme.logo) return (logo && leftSquare(logo)) ?? theme.logo.src;
  return `data:image/svg+xml,${encodeURIComponent(faviconSvg({ name, accent: theme.accent ?? null }))}`;
}

export function accessDocument(page: AccessPage, look: AccessLook): string {
  const design = builtInDesign(look.shared);
  return renderStaticPage(
    {
      locale: design.locale,
      title: page.title,
      subtitle: page.subtitle,
      icon: accessIcon(look),
      kicker: page.symbol && staticSymbol(page.symbol),
      body: pageBody(page),
    },
    brandedTheme(design, look.brand)
  );
}

export function signInPage({
  portal,
  providers,
  back = '',
  note,
  email,
  address,
}: {
  portal: boolean;
  providers: readonly { id: string; name: string }[];
  /** Der Rest der Adresse zum Anbieter: wohin es danach geht. */
  back?: string;
  note?: AccessPage['note'];
  email?: string;
  address?: string | null;
}): AccessPage {
  return {
    title: both(msgid('Anmelden')),
    // Am Portal steht daneben, worum es geht.
    subtitle: portal ? undefined : both(msgid('Diese Seite ist nur für bestimmte Benutzer.')),
    note,
    address,
    body:
      staticForm({
        fields: [
          { name: 'email', label: both(msgid('E-Mail')), type: 'email', autocomplete: 'username', value: email },
          { name: 'password', label: both(msgid('Passwort')), type: 'password', autocomplete: 'current-password' },
        ],
        submit: both(msgid('Anmelden')),
      }) +
      staticAlternatives(
        both(msgid('oder')),
        providers.map(({ id, name }) => ({ label: both(msgid('Mit {name} anmelden'), { name }), href: `${ACCESS_PATHS.login}?anbieter=${id}${back}` }))
      ),
  };
}
