/**
 * Die Seiten, die Strix unter der Domain einer Website oder des Captive Portals zeigt, als Dokument.
 * Rein: die Gestaltung des Portals zeigt sie im Browser als Vorschau, mit denselben Funktionen.
 */

import { brandedTheme, type PageBrand } from '../haproxy/page-brand';
import { faviconSvg, imageDimensions } from '../branding/branding';
import { base64ToBytes, builtInDesign, logoDataUri, type LockTexts, type LogoFile, type PageDesign } from '../haproxy/page-design';
import { ACCESS_PATHS } from '../haproxy/user-lock';
import { msgid } from '../i18n/translate';
import { both, renderStaticPage, staticAlternatives, staticForm, staticNote, staticSymbol, type Said, type StaticSymbol } from '@/ui/static/page';

export interface AccessPage {
  /** Ein Text von Strix (`msgid`), der in beiden Sprachen dasteht, oder ein eigener (`Said`). */
  title: Said;
  subtitle: Said;
  note?: { text: string; tone: 'error' | 'warning' | 'info' };
  body: string;
  /** Ein Zeichen über der Überschrift: was gerade passiert ist. */
  symbol?: StaticSymbol;
}

/** Womit eine Seite entsteht. */
export interface AccessLook {
  /** Die Gestaltung des Portals. `null`: die Seite steht vor einer Website. */
  portal: PageDesign | null;
  /** Die der Fehlerseiten. Sie gilt vor Websites, und am Portal ohne eigene. */
  shared: PageDesign;
  /** Aus der Darstellung. */
  brand: PageBrand | null;
  /** Das Symbol im Tab aus der Darstellung, als Data-URI. */
  icon: string | null;
}

/** Die eigene Gestaltung des Portals, `null`: es sieht aus wie die übrigen Seiten. */
export const ownLook = (design: PageDesign | null): PageDesign | null => (design?.mode === 'designed' ? design : null);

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
  const own = ownLook(look.portal);
  if (own?.icon) return logoDataUri(own.icon);
  if (look.icon) return look.icon;
  const design = own ?? builtInDesign(look.shared);
  const theme = brandedTheme(design, look.brand);
  const name = design.brand || look.brand?.name || null;
  const logo = design.logo.kind === 'custom' ? design.logo : look.brand?.logo;
  if (!name && theme.logo) return (logo && leftSquare(logo)) ?? theme.logo.src;
  return `data:image/svg+xml,${encodeURIComponent(faviconSvg({ name, accent: theme.accent ?? null }))}`;
}

export function accessDocument(page: AccessPage, look: AccessLook): string {
  const design = ownLook(look.portal) ?? builtInDesign(look.shared);
  return renderStaticPage(
    {
      locale: design.locale,
      title: page.title,
      subtitle: page.subtitle,
      icon: accessIcon(look),
      kicker: page.symbol && staticSymbol(page.symbol),
      body: (page.note ? staticNote(both(page.note.text), page.note.tone) : '') + page.body,
    },
    brandedTheme(design, look.brand)
  );
}

export const SIGN_IN_TEXTS = {
  title: msgid('Anmelden'),
  portal: msgid('Danach ist die Adresse Ihres Anschlusses für eine begrenzte Zeit freigeschaltet.'),
  website: msgid('Diese Seite ist nur für bestimmte Benutzer.'),
  submit: msgid('Anmelden'),
} as const;

export function signInPage({
  portal,
  texts = null,
  providers,
  back = '',
  note,
  email,
}: {
  portal: boolean;
  /** Eigene Texte des Portals. */
  texts?: LockTexts | null;
  providers: readonly { id: string; name: string }[];
  /** Der Rest der Adresse zum Anbieter: wohin es danach geht. */
  back?: string;
  note?: AccessPage['note'];
  email?: string;
}): AccessPage {
  return {
    title: texts?.title ?? both(SIGN_IN_TEXTS.title),
    subtitle: texts?.subtitle ?? both(portal ? SIGN_IN_TEXTS.portal : SIGN_IN_TEXTS.website),
    note,
    body:
      staticForm({
        fields: [
          { name: 'email', label: both(msgid('E-Mail')), type: 'email', autocomplete: 'username', value: email },
          { name: 'password', label: both(msgid('Passwort')), type: 'password', autocomplete: 'current-password' },
        ],
        submit: texts?.submit ?? both(SIGN_IN_TEXTS.submit),
      }) +
      staticAlternatives(
        both(msgid('oder')),
        providers.map(({ id, name }) => ({ label: both(msgid('Mit {name} anmelden'), { name }), href: `${ACCESS_PATHS.login}?anbieter=${id}${back}` }))
      ),
  };
}
