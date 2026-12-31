/**
 * Eine Seite, die für sich allein steht: ein Dokument, kein Stylesheet daneben, kein Skript,
 * das sie bräuchte, nichts zum Nachladen.
 *
 * Gedacht für alles, was nicht Strix ausliefert, sondern HAProxy selbst: die Fehlerseiten
 * (502, 503, 504, unbekannte Domain) und die Passwortabfrage vor einer gesperrten Seite.
 * Dort gibt es weder Next noch ein Stylesheet, und jede weitere Anfrage ginge an
 * denselben Proxy, der gerade die Fehlerseite schickt.
 *
 * Alle Seiten sind dieselbe Karte wie die der Anmeldung (`auth/AuthCard`): Logo,
 * Überschrift, Satz, Knopf, darunter der Umschalter der Sprache. `renderStaticPage` nimmt
 * jeden Inhalt (Passwortabfrage, Bot-Prüfung), `renderErrorPage` baut daraus die
 * Fehlerseite mit ihrem Code.
 *
 * Die Farben und Maße stehen hier als feste Werte, je mit dem Namen der Variable daneben,
 * weil die Seite das Stylesheet nicht einbinden kann. Wie bei den Mails (`mail/layout`):
 * wer eine Farbe in `ui/css/` ändert, zieht sie hier nach. Die Schrift ist die des
 * Systems: laden kann die Seite keine, und für eine eingebettete fehlt der Platz (16 KB
 * für die ganze Antwort, das Logo allein braucht 4,5).
 *
 * Ein `StaticTheme` ändert Farben, Logo, Schriftzug und Fußzeile. Ohne es entsteht die
 * Seite im Aussehen von Strix.
 *
 * Hell und dunkel folgt dem System (`prefers-color-scheme`), auch mit eigenen Farben:
 * die dunkle Fassung wird aus ihnen gerechnet (`darkTokens`), und die Vorschau zeigt
 * beide. Nur ein dunkler eigener Hintergrund ist schon die eine Fassung, die gilt.
 *
 * Reines TypeScript ohne React und ohne Umgebung. Es baut Zeichenketten, damit die Seite
 * sich ohne Server testen und an jede Stelle schreiben lässt.
 *
 * ── Zwei Sprachen in einer Seite ──
 *
 * Jeder Text, den Strix mitbringt, steht deutsch und englisch darin (`Said`, `both`), und
 * zwei Auswahlknöpfe am Fuß blenden einen davon aus. Das macht CSS allein: der Umschalter
 * geht auch ohne JavaScript. Das kleine Skript merkt sich nur die Wahl. Ein eigener Text steht in der Sprache da, in der ihn jemand geschrieben hat.
 */

import { accentTone, contrastRatio, darkAccent, isHexColor, luminance, mix } from "@/lib/branding/color"
import { msgid, translate, type Locale, type Params } from "@/lib/i18n"
import { STATIC_LOGO_SVG } from "./logo"

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/* ── Ein eigenes Aussehen ──
 *
 * Drei Farben, ein Logo, ein Schriftzug und eine Fußzeile lassen sich von außen setzen
 * (`StaticTheme`). Alles Weitere ergibt sich daraus: die Fläche von Karte und Kopfleiste
 * aus dem Hintergrund, Rahmen und gedämpfter Text aus Hintergrund und Textfarbe, die
 * Farbe beim Überfahren und die Schrift auf dem Knopf aus der Akzentfarbe.
 *
 * Ohne Angabe entsteht Zeichen für Zeichen die Seite von vorher: jede Vorgabe steht
 * unten als fester Wert, und gerechnet wird nur, wo eine Farbe gesetzt ist. Daran
 * hängt, dass eine bestehende Installation ihre Dateien nach einem Update noch als die
 * eigenen erkennt (`tests/haproxy/page-design.test.ts` hält die Prüfsummen fest).
 */

export interface StaticTheme {
  /** Knopf, Fokusrahmen. `#rrggbb`. */
  accent?: string | null
  /** Die Fläche der Seite. `#rrggbb`. */
  background?: string | null
  /** Überschrift und Fließtext. `#rrggbb`. */
  text?: string | null
  /**
   * `undefined`: das Logo von Strix. `null`: keines. Sonst ein Bild als Data-URI. Es
   * steht in einem `<img>`: ein SVG führt dort kein Skript aus und lädt nichts nach.
   * `darkSrc` ist die Fassung für dunkle Flächen. Ohne sie steht das Bild dort auf
   * einer hellen Fläche: ein Logo mit schwarzer Schrift wäre sonst weg. `alt` gilt ohne Schriftzug daneben, Vorgabe „Logo“.
   */
  logo?: { src: string; darkSrc?: string; alt?: string } | null
  /** Schriftzug neben dem Logo. */
  brand?: string
  /** Kleine Zeile am Fuß, etwa ein Kontakt. */
  footer?: string
}

interface AccentColors {
  accent: string
  accentHover: string
  onAccent: string
}

function accentColors(theme: StaticTheme, defaults: AccentColors): AccentColors {
  if (!isHexColor(theme.accent)) return defaults
  const accent = theme.accent.toLowerCase()
  const onAccent = contrastRatio(accent, "#ffffff") >= contrastRatio(accent, "#0f0f0f") ? "#fff" : "#0f0f0f"
  return {
    accent,
    // Beim Überfahren weg von der Schrift auf dem Knopf, sonst sänke der Kontrast.
    accentHover: onAccent === "#fff" ? mix(accent, "#ffffff", 0.14) : mix(accent, "#000000", 0.12),
    onAccent,
  }
}

/**
 * Die Fläche von Karte und Kopfleiste zu einem Hintergrund: auf hellem Grund weiß, auf
 * dunklem ein wenig heller als der Grund.
 */
function surfaceOn(background: string): string {
  return luminance(background) > 0.4 ? "#ffffff" : mix(background, "#ffffff", 0.08)
}

/** Die hellen Farben ohne eigenes Aussehen. Für die Vorbelegung eines Formulars. */
export const STATIC_THEME_DEFAULTS = {
  accent: "#1d5fd1",
  background: "#f1f2f4",
  text: "#15171b",
} as const

/** Ob die Seite hell und dunkel dem System folgt. Mit einem dunklen Hintergrund ist sie schon dunkel. */
export function followsSystem(theme: Pick<StaticTheme, "background">): boolean {
  return !isHexColor(theme.background) || luminance(theme.background) > 0.4
}

/** Die dunkle Fassung. Kontrast von Text und Knopf je mindestens 4,5:1. */
const DARK = [
  "--bg:#131417",
  "--surface:#1b1d21",
  "--field:#131417",
  "--border:#34383e",
  "--border-strong:#737a85",
  "--text:#eff1f4",
  "--text-secondary:#b7bcc4",
  "--text-tertiary:#9299a3",
  "--accent:#5ea4ff",
  "--accent-hover:#85baff",
  "--on-accent:#0d1117",
  "--danger-light:#3a1a19",
  "--danger-fg:#ffb4ae",
  "--warning-light:#36290f",
  "--warning-fg:#ffcf7a",
  "--info-light:#172742",
  "--info-fg:#a9cdff",
].join(";")

/** Die dunkle Fassung zu eigenen Farben: derselbe Farbton, dunkler Grund, helle Schrift. */
function darkTokens(theme: StaticTheme): string {
  const own = { background: isHexColor(theme.background), text: isHexColor(theme.text), accent: isHexColor(theme.accent) }
  if (!own.background && !own.text && !own.accent) return DARK
  const tokens = [DARK]
  if (own.background || own.text) {
    const bg = own.background ? accentTone(theme.background!, 0.19, 0.02) : "#131417"
    const surface = own.background ? mix(bg, "#ffffff", 0.04) : "#1b1d21"
    const text = !own.text ? "#eff1f4" : contrastRatio(theme.text!, surface) >= 7 ? theme.text! : accentTone(theme.text!, 0.95, 0.02)
    tokens.push(
      `--bg:${bg}`,
      `--surface:${surface}`,
      `--field:${bg}`,
      `--border:${mix(surface, text, 0.14)}`,
      `--border-strong:${mix(surface, text, 0.45)}`,
      `--text:${text}`,
      `--text-secondary:${mix(surface, text, 0.75)}`,
      `--text-tertiary:${mix(surface, text, 0.6)}`
    )
  }
  if (own.accent) {
    const { accent, hover } = darkAccent(theme.accent!)
    tokens.push(`--accent:${accent}`, `--accent-hover:${hover}`)
  }
  tokens.push("--link:var(--accent)")
  return tokens.join(";")
}

/** Das Logo von Strix ist für hellen Grund gezeichnet. Eine Regel in CSS schlägt die Farbe im Attribut. */
const LOGO_ON_DARK =
  '.logo path[fill="#14181f"]{fill:#f2f4f7}.logo path[fill="#1d5fd1"]{fill:#5ea4ff}.logo path[fill="#c97a08"]{fill:#ffbf4d}'

/**
 * Die Werte der Oberfläche (`css/08-shell-tokens.css`) als sRGB. Die Namen sind die der
 * Variablen im Stylesheet.
 */
function staticStyle(theme: StaticTheme): string {
  const accent = accentColors(theme, { accent: "#1d5fd1", accentHover: "#174ca8", onAccent: "#fff" })
  const custom = isHexColor(theme.background) || isHexColor(theme.text)
  const bg = isHexColor(theme.background) ? theme.background.toLowerCase() : STATIC_THEME_DEFAULTS.background
  const text = isHexColor(theme.text) ? theme.text.toLowerCase() : STATIC_THEME_DEFAULTS.text
  const surface = isHexColor(theme.background) ? surfaceOn(bg) : "#ffffff"
  const adaptive = followsSystem(theme)

  const tokens = [
    `--bg:${bg}`,
    `--surface:${surface}`,
    `--field:${custom ? mix(surface, text, 0.05) : "#ffffff"}`,
    `--border:${custom ? mix(surface, text, 0.11) : "#d6d9de"}`,
    `--border-strong:${custom ? mix(surface, text, 0.58) : "#868c96"}`,
    `--text:${text}`,
    `--text-secondary:${custom ? mix(surface, text, 0.72) : "#4b5059"}`,
    `--text-tertiary:${custom ? mix(surface, text, 0.58) : "#646a74"}`,
    `--accent:${accent.accent}`,
    `--accent-hover:${accent.accentHover}`,
    `--on-accent:${accent.onAccent}`,
    // Ein Link ist Schrift in der Akzentfarbe. Trägt die Karte sie nicht lesbar, steht er in der Textfarbe.
    contrastRatio(accent.accent, surface) >= 3 ? "--link:var(--accent)" : "--link:var(--text)",
    "--danger-light:#fcebea",
    "--danger-fg:#94201a",
    "--warning-light:#fdf3dd",
    "--warning-fg:#714a00",
    "--info-light:#e8effb",
    "--info-fg:#174ca8",
  ].join(";")

  return [
    `:root{${tokens}${adaptive ? ";color-scheme:light dark" : ""}}`,
    "*{box-sizing:border-box}",
    "body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;",
    "padding:1.5rem;background:var(--bg);color:var(--text);-webkit-font-smoothing:antialiased;",
    "font:400 .9375rem/1.6 system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif}",
    /* .auth-card */
    ".card{width:100%;max-width:27.5rem;padding:2.5rem;border:1px solid var(--border);border-radius:12px;",
    "background:var(--surface);text-align:center}",
    /* .auth-logo */
    ".logo{margin-bottom:1.5rem}",
    ".logo svg{display:block;width:200px;max-width:100%;height:auto;margin:0 auto}",
    /* .auth-title, .auth-subtitle */
    "h1{margin:0 0 .5rem;font-size:1.625rem;font-weight:600;line-height:1.2;letter-spacing:-.02em;text-wrap:balance}",
    ".sub{margin:0 0 1.75rem;color:var(--text-secondary);text-wrap:pretty}",
    /* .auth-form, .auth-field */
    "form{display:flex;flex-direction:column;gap:1.25rem;text-align:left}",
    "form label{display:block;margin-bottom:.5rem;font-size:.875rem;font-weight:500;line-height:1.25}",
    "form input{width:100%;min-height:3rem;padding:.25rem 1rem;border:1px solid var(--border-strong);",
    "border-radius:8px;background:var(--field);color:var(--text);font:inherit;line-height:1.25rem;outline:none}",
    "form input:focus{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}",
    /* .auth-submit, auch als Link */
    ".btn{display:flex;align-items:center;justify-content:center;gap:.5rem;width:100%;min-height:3rem;",
    "padding:0 1.25rem;border:0;border-radius:8px;background:var(--accent);color:var(--on-accent);",
    "font:500 .9375rem/1.2 inherit;font-family:inherit;text-decoration:none;cursor:pointer}",
    ".btn:hover{background:var(--accent-hover)}",
    ".btn svg{width:15px;height:15px}",
    ".link{display:inline-block;margin-top:1.25rem;color:var(--link);font-size:.8125rem;text-underline-offset:2px}",
    ".btn:focus-visible,.link:focus-visible{outline:2px solid var(--accent);outline-offset:2px}",
    /* .auth-error und seine Geschwister */
    ".note{margin:0 0 1.25rem;padding:.75rem 1rem;border-radius:8px;font-size:.875rem;line-height:1.5}",
    ".note.error{background:var(--danger-light);color:var(--danger-fg)}",
    ".note.warning{background:var(--warning-light);color:var(--warning-fg)}",
    ".note.info{background:var(--info-light);color:var(--info-fg)}",
    ".text{margin:0 0 1.25rem;color:var(--text-secondary)}",
    /* Der Code über der Überschrift einer Fehlerseite */
    ".code{margin:0 0 .375rem;color:var(--text-tertiary);font-size:.8125rem;font-weight:500;line-height:1.4}",
    /* .auth-language: die Knöpfe selbst sind unsichtbar, ihre Beschriftung ist der Umschalter. */
    ".l{position:absolute;opacity:0;pointer-events:none}",
    ".lang{display:flex;align-items:center;justify-content:center;gap:.875rem;margin-top:1.5rem;color:var(--text-tertiary);font-size:.8125rem}",
    ".lang svg{width:14px;height:14px}.lang label{cursor:pointer}.lang label:hover{color:var(--text)}",
    "#de:checked~.card [lang=en],#en:checked~.card [lang=de]{display:none}",
    "#de:checked~.card [for=de],#en:checked~.card [for=en]{color:var(--text);font-weight:600}",
    "#de:focus-visible~.card [for=de],#en:focus-visible~.card [for=en]{outline:2px solid var(--accent);outline-offset:3px;border-radius:2px}",
    ".foot{margin:1.5rem 0 0;color:var(--text-tertiary);font-size:.8125rem;line-height:1.4}",
    // Beim Öffnen kommt eines nach dem anderen. Ein Formular, das mit einer Meldung zurückkommt, schüttelt sie kurz.
    // Beim Umschalten der Sprache blendet der neue Text ein: was eben noch `display:none` war, beginnt seine Bewegung neu.
    "@media(prefers-reduced-motion:no-preference){.card,.card>*{animation:in .5s cubic-bezier(.22,1,.36,1) backwards}",
    ".card>:nth-child(n+2){animation-delay:.05s}.card>:nth-child(n+3){animation-delay:.1s}.card>:nth-child(n+4){animation-delay:.15s}.card>:nth-child(n+5){animation-delay:.2s}",
    ".card [lang]{animation:on .3s}.card>.note.error{animation:no .4s}.busy.btn:after,.busy .btn:after{animation:spin .7s linear infinite}",
    ".btn:hover{transform:translateY(-1px)}.btn:active{transform:scale(.97)}.btn:hover svg{transform:scale(1.15)}}",
    "@keyframes in{from{opacity:0;transform:translateY(.75rem)}}@keyframes on{from{opacity:0}}@keyframes spin{to{transform:rotate(1turn)}}",
    "@keyframes no{20%,60%{transform:translateX(-4px)}40%,80%{transform:translateX(4px)}}",
    ".btn,.btn svg,form input,.lang label{transition:background-color .2s,border-color .2s,box-shadow .2s,color .2s,transform .2s}",
    ".btn:hover{box-shadow:0 6px 16px -8px rgba(0,0,0,.5)}form input:hover{border-color:var(--text-secondary)}form input:focus{border-color:var(--accent)}",
    // Abgeschickt: der Knopf zeigt, dass etwas läuft, und nimmt keinen zweiten Klick an.
    ".busy.btn,.busy .btn{position:relative;color:transparent;pointer-events:none}",
    '.busy.btn:after,.busy .btn:after{content:"";position:absolute;width:1.125rem;height:1.125rem;border:2px solid var(--on-accent);border-right-color:transparent;border-radius:50%}',
    "@media(max-width:480px){.card{padding:1.75rem}}",
    "@media(pointer:coarse){form input{font-size:1rem}}",
    adaptive ? `@media(prefers-color-scheme:dark){:root{${darkTokens(theme)}}${theme.logo === undefined ? LOGO_ON_DARK : ""}}` : "",
    theme.logo === undefined && luminance(surface) <= 0.4 ? LOGO_ON_DARK : "",
    themeLogoSrc(theme) ? ".logo img{display:block;max-width:200px;max-height:72px;margin:0 auto}" : "",
    themeLogoDarkSrc(theme, adaptive)
      ? ".logo .ld{display:none}@media(prefers-color-scheme:dark){.logo .ll{display:none}.logo .ld{display:block}}"
      : adaptive && themeLogoSrc(theme)
        ? "@media(prefers-color-scheme:dark){.logo img{box-sizing:content-box;padding:.625rem .875rem;border-radius:8px;background:#fff}}"
        : "",
    theme.brand ? ".brand{margin:0;font-size:1rem;font-weight:600;line-height:1.3}.logo img+.brand,.logo svg+.brand{margin-top:.75rem}" : "",
  ].join("")
}

/** Nur ein eingebettetes Bild: alles andere wäre eine zweite Anfrage an eine fremde Stelle. */
function embeddedImage(src: unknown): string | null {
  return typeof src === "string" && /^data:image\/(?:svg\+xml|png|jpeg|webp)[;,]/.test(src) ? src : null
}

function themeLogoSrc(theme: StaticTheme): string | null {
  return embeddedImage(theme.logo?.src)
}

/** Die Fassung für dunkle Flächen, nur wo die Seite hell und dunkel kennt. */
function themeLogoDarkSrc(theme: StaticTheme, adaptive: boolean): string | null {
  return adaptive && themeLogoSrc(theme) ? embeddedImage(theme.logo?.darkSrc) : null
}

/** Das Logo einer Seite: das von Strix, ein eigenes Bild oder nichts. */
function themeLogo(theme: StaticTheme): string {
  if (theme.logo === null) return ""
  if (theme.logo === undefined) return STATIC_LOGO_SVG
  const src = themeLogoSrc(theme)
  if (!src) return ""
  // Steht der Schriftzug daneben, ist das Bild Schmuck und wird nicht vorgelesen.
  const alt = escapeHtml(theme.brand ? "" : (theme.logo.alt ?? "Logo"))
  const dark = themeLogoDarkSrc(theme, followsSystem(theme))
  if (!dark) return `<img src="${escapeHtml(src)}" alt="${alt}">`
  // Beide Bilder stehen in der Seite, CSS zeigt eines: nachladen kann die Seite nichts.
  return `<img class="ll" src="${escapeHtml(src)}" alt="${alt}"><img class="ld" src="${escapeHtml(dark)}" alt="${alt}">`
}

/* ── Texte in zwei Sprachen ── */

/** Ein Text: in beiden Sprachen, oder ein eigener, der in jeder gilt. */
export type Said = string | Record<Locale, string>

const LANGUAGES: readonly [Locale, string][] = [["de", "Deutsch"], ["en", "English"]]

/** Ein Text von Strix (deutscher Schlüssel, `msgid`) in beiden Sprachen. */
export function both(key: string, params?: Params): Said {
  return { de: translate("de", key, params), en: translate("en", key, params) }
}

/**
 * Ein eigener Text, oder der von Strix. Wer den Vorgabetext unverändert gespeichert hat,
 * bekommt ihn weiter in beiden Sprachen.
 */
export function ownOr(own: string | null | undefined, key: string): Said {
  const standard = both(key) as Record<Locale, string>
  return own && own !== standard.de && own !== standard.en ? own : standard
}

/** Der Text als HTML, maskiert. */
export function say(text: Said): string {
  if (typeof text === "string") return escapeHtml(text)
  if (text.de === text.en) return escapeHtml(text.de)
  return LANGUAGES.map(([lang]) => `<span lang="${lang}">${escapeHtml(text[lang])}</span>`).join("")
}

const plain = (text: Said, locale: Locale) => (typeof text === "string" ? text : text[locale])

const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`
/* Aus lucide: languages, refresh-cw, house. */
const ICON_LANGUAGES = icon("m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6")
const ICON_RETRY = icon("M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5")
const ICON_HOME = icon("M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 21v-8h6v8")

/**
 * Merkt sich die gewählte Sprache und zeigt nach dem Abschicken, dass etwas läuft. Entbehrlich: ohne JavaScript oder mit gesperrtem
 * Speicher gilt auf jeder Seite wieder die Vorgabe, umschalten lässt sich trotzdem.
 */
const SCRIPT =
  '(function(d){var k="strix-lang";d.querySelectorAll(".l").forEach(function(r){' +
  "try{if(localStorage.getItem(k)===r.id)r.checked=true}catch(e){}" +
  "function u(){if(r.checked)d.documentElement.lang=r.id}u();" +
  "r.onchange=function(){u();try{localStorage.setItem(k,r.id)}catch(e){}}});" +
  // Der Knopf dreht sich, bis die nächste Seite da ist. Zurück über den Browser holt die Seite, wie sie war: dann wieder ohne.
  'd.addEventListener("submit",function(e){e.target.classList.add("busy")});' +
  'd.addEventListener("click",function(e){var b=e.target.closest("a.btn");if(b&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey)b.classList.add("busy")});' +
  'addEventListener("pageshow",function(){d.querySelectorAll(".busy").forEach(function(x){x.classList.remove("busy")})})})(document)'

export interface StaticPage {
  /** Welche Sprache beim Öffnen gilt. Vorgabe `de`. */
  locale?: Locale
  /** Was im Tab steht. Vorgabe ist `title`. */
  documentTitle?: string
  /** Das Symbol im Tab, als Data-URI. Nur, wo die Seite nicht unter der Größe von HAProxy bleiben muss. */
  icon?: string
  /** Eine Zeile über der Überschrift, fertig maskiert wie `body`. */
  kicker?: string
  /** Überschrift der Karte. */
  title: Said
  /** Zeile unter der Überschrift. */
  subtitle?: Said
  /** Der Inhalt der Karte, aus den Bausteinen unten (`staticNote`, `staticPasswordForm` …). */
  body?: string
}

/**
 * Das vollständige Dokument. Texte werden maskiert, `body` nicht: er kommt aus den
 * Bausteinen unten, und die maskieren selbst.
 *
 * Immer `noindex`: eine Fehlerseite oder eine Passwortabfrage gehört in keinen Suchindex,
 * und sie steht unter der Adresse der Seite, die eigentlich gemeint war.
 */
export function renderStaticPage(page: StaticPage, theme: StaticTheme = {}): string {
  const locale = page.locale ?? "de"
  const mark = themeLogo(theme) + (theme.brand ? `<p class="brand">${escapeHtml(theme.brand)}</p>` : "")
  return (
    "<!doctype html>" +
    `<html lang="${locale}">` +
    "<head>" +
    '<meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow">' +
    `<title>${escapeHtml(page.documentTitle ?? plain(page.title, locale))}</title>` +
    (page.icon ? `<link rel="icon" href="${escapeHtml(page.icon)}">` : "") +
    `<style>${staticStyle(theme)}</style>` +
    "</head>" +
    "<body>" +
    LANGUAGES.map(
      ([lang, name]) =>
        `<input class="l" type="radio" name="l" id="${lang}" aria-label="${name}"${lang === locale ? " checked" : ""}>`
    ).join("") +
    '<main class="card">' +
    (mark ? `<div class="logo">${mark}</div>` : "") +
    (page.kicker ?? "") +
    `<h1>${say(page.title)}</h1>` +
    (page.subtitle ? `<p class="sub">${say(page.subtitle)}</p>` : "") +
    (page.body ?? "") +
    `<div class="lang">${ICON_LANGUAGES}${LANGUAGES.map(([lang, name]) => `<label for="${lang}">${name}</label>`).join("")}</div>` +
    (theme.footer ? `<p class="foot">${escapeHtml(theme.footer)}</p>` : "") +
    "</main>" +
    `<script>${SCRIPT}</script>` +
    "</body>" +
    "</html>\n"
  )
}

const SYMBOLS = {
  ok: ["--ok", "M7.5 12.5l3 3 6-6.5"],
  ended: ["--text-tertiary", "M8 12h8"],
  denied: ["--danger-fg", "M9 9l6 6m0-6l-6 6"],
} as const

export type StaticSymbol = keyof typeof SYMBOLS

/** Ein Zeichen über der Überschrift, das sich beim Öffnen selbst zeichnet. Bringt sein Aussehen mit, wie `staticAlternatives`. */
export function staticSymbol(symbol: StaticSymbol): string {
  const [color, path] = SYMBOLS[symbol]
  return (
    "<style>.sym{--ok:#12805c;display:block;width:3.5rem;height:3.5rem;margin:0 auto 1rem;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}" +
    "@media(prefers-color-scheme:dark){.sym{--ok:#4cc38a}}.sym circle{fill:currentColor;fill-opacity:.1}.sym *{stroke:currentColor;stroke-dasharray:1}" +
    "@media(prefers-reduced-motion:no-preference){.sym *{animation:draw .6s .15s cubic-bezier(.65,0,.35,1) backwards}.sym path{animation-delay:.55s;animation-duration:.35s}}" +
    "@keyframes draw{from{stroke-dashoffset:1;fill-opacity:0}}</style>" +
    `<svg class="sym" viewBox="0 0 24 24" style="color:var(${color})" aria-hidden="true"><circle cx="12" cy="12" r="10.5" pathLength="1"/><path d="${path}" pathLength="1"/></svg>`
  )
}

/** Ein Hinweis in einer farbigen Fläche. `error` und `warning` werden vorgelesen. */
export function staticNote(text: Said, tone: "error" | "warning" | "info" = "info"): string {
  const role = tone === "info" ? "" : ' role="alert"'
  return `<p class="note ${tone}"${role}>${say(text)}</p>`
}

/**
 * Ein Knopf, der ein Link ist. `href: ""` lädt die Adresse neu, unter der die Seite gerade
 * steht: das Richtige für „Erneut versuchen" auf einer Fehlerseite. `null`: er schickt das Formular ab, in dem er steht.
 */
export function staticButton(label: Said, href: string | null, symbol = ""): string {
  if (href === null) return `<button class="btn" type="submit">${symbol}${say(label)}</button>`
  return `<a class="btn" href="${escapeHtml(href)}">${symbol}${say(label)}</a>`
}

/**
 * Ein Formular mit einem Passwortfeld, das an die eigene Adresse schickt.
 *
 * Ohne `action`: wo der Besucher hinwollte, steht damit in der Adresse und nicht in einem
 * Feld, und wer das Formular auswertet, kann ihn dorthin zurückschicken.
 */
export function staticPasswordForm(form: {
  /** Name des Feldes, wie ihn die auswertende Stelle liest. */
  field: string
  label: Said
  submit: Said
  maxLength?: number
}): string {
  const max = form.maxLength ? ` maxlength="${Math.trunc(form.maxLength)}"` : ""
  return (
    '<form method="post">' +
    "<div>" +
    `<label for="pw">${say(form.label)}</label>` +
    `<input id="pw" name="${escapeHtml(form.field)}" type="password" required autofocus${max} autocomplete="current-password">` +
    "</div>" +
    `<button class="btn" type="submit">${say(form.submit)}</button>` +
    "</form>"
  )
}

/**
 * Ein Formular mit beliebigen Feldern, das an die eigene Adresse schickt. Für Seiten, die
 * Strix selbst auswertet: dort gibt es mehr als ein Passwort.
 */
export function staticForm(form: {
  fields: { name: string; label: Said; type: "text" | "email" | "password"; autocomplete: string; value?: string; numeric?: boolean }[]
  hidden?: Record<string, string>
  submit: Said
}): string {
  const focus = form.fields.findIndex((field) => !field.value)
  return (
    '<form method="post">' +
    Object.entries(form.hidden ?? {})
      .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
      .join("") +
    form.fields
      .map(
        (field, index) =>
          "<div>" +
          `<label for="f-${escapeHtml(field.name)}">${say(field.label)}</label>` +
          `<input id="f-${escapeHtml(field.name)}" name="${escapeHtml(field.name)}" type="${field.type}" required maxlength="254"` +
          ` autocomplete="${escapeHtml(field.autocomplete)}"${field.numeric ? ' inputmode="numeric"' : ""}` +
          `${field.value ? ` value="${escapeHtml(field.value)}"` : ""}${index === focus ? " autofocus" : ""}>` +
          "</div>"
      )
      .join("") +
    `<button class="btn" type="submit">${say(form.submit)}</button>` +
    "</form>"
  )
}

/**
 * Weitere Wege hinein, unter dem Formular. Bringt sein Aussehen selbst mit: die gemeinsamen Regeln
 * stehen in jeder Fehlerseite, und die sollen sich für diese eine Seite nicht ändern.
 */
export function staticAlternatives(divider: Said, links: readonly { label: Said; href: string }[]): string {
  if (links.length === 0) return ""
  return (
    "<style>.or{display:flex;align-items:center;gap:.75rem;margin:1.25rem 0;color:var(--text-tertiary);font-size:.8125rem}" +
    '.or::before,.or::after{content:"";flex:1;height:1px;background:var(--border-strong);opacity:.6}' +
    ".btn.alt{--on-accent:var(--text);margin-top:.625rem;border:1px solid var(--border-strong);background:transparent;color:var(--text)}.btn.alt.busy{color:transparent}" +
    ".btn.alt:hover{border-color:var(--accent);background:transparent}</style>" +
    `<div class="or">${say(divider)}</div>` +
    links.map((link) => `<a class="btn alt" href="${escapeHtml(link.href)}">${say(link.label)}</a>`).join("")
  )
}

/** Eine beschriftete Liste. Bringt ihr Aussehen selbst mit, aus demselben Grund wie `staticAlternatives`. */
export function staticRows(
  heading: Said,
  rows: readonly { name: string; note?: Said; href?: string | null }[],
  id?: string
): string {
  if (rows.length === 0) return ""
  return (
    "<style>.rows{margin:0 0 1.25rem;text-align:left}.rows h2{margin:0 0 .5rem;font-size:.875rem;font-weight:500}" +
    ".rows ul{margin:0;padding:0;list-style:none;border:1px solid var(--border);border-radius:8px}" +
    ".rows li{display:flex;justify-content:space-between;gap:1rem;padding:.625rem .875rem;font-size:.875rem}" +
    ".rows li+li{border-top:1px solid var(--border)}.rows li>:first-child{min-width:0;overflow-wrap:anywhere}" +
    ".rows a{color:var(--link);text-underline-offset:2px}.rows .mono{font-variant-numeric:tabular-nums}" +
    ".rows .dim{min-width:0;color:var(--text-tertiary);text-align:right;overflow-wrap:anywhere}</style>" +
    `<section class="rows"><h2>${say(heading)}</h2><ul${id ? ` id="${id}"` : ""}>` +
    rows
      .map(({ name, note, href }) => {
        const label = href ? `<a href="${escapeHtml(href)}">${escapeHtml(name)}</a>` : `<span class="mono">${escapeHtml(name)}</span>`
        return `<li>${label}${note ? `<span class="dim">${say(note)}</span>` : ""}</li>`
      })
      .join("") +
    "</ul></section>"
  )
}

/* ── Fehlerseiten ──
 *
 * Verweise auf andere Seiten fehlen mit Absicht, bis auf „Zurück" und die Startseite:
 * die Seite steht unter fremden Domains, und was es dort gibt, weiß sie nicht.
 */

/**
 * „Zurück", sichtbar nur, wenn der Besucher von einer anderen Seite derselben Domain kam.
 * Wer die Adresse eingetippt hat oder an der ganzen Domain keinen Zugriff hat, landete
 * damit wieder auf derselben Fehlerseite. Ohne JavaScript bleibt er weg.
 */
const BACK_LINK =
  `<a class="link" href="/" style="display:none" onclick="history.back();return false">${say(both(msgid("Zurück")))}</a>` +
  '<script>(function(d,l,r){if(r.indexOf(l.origin+"/")===0&&r!==l.href.split("#")[0])' +
  'd.querySelector(".link").style.display=""})(document,location,document.referrer)</script>'

export interface ErrorPageText {
  title: string
  text: string
  /** Was der Knopf anbietet. `retry` lädt neu, `home` führt auf `/`, `none` lässt ihn weg. */
  action: "retry" | "home" | "none"
}

/**
 * Was auf der Seite zu einem Statuscode steht.
 *
 * Kurz, ohne Fachwort und ohne Schuldzuweisung: wer hier landet, hat nichts falsch
 * gemacht und kann auch nichts reparieren. Der Code steht groß daneben für den, der ihn
 * am Telefon durchgeben soll.
 *
 * Neu laden bietet nur an, was sich durch Warten ändern kann.
 */
export const ERROR_PAGE_TEXTS: Record<number, ErrorPageText> = {
  400: {
    title: msgid("Ungültige Anfrage"),
    text: msgid("Der Server konnte diese Anfrage nicht verarbeiten."),
    action: "home",
  },
  401: {
    title: msgid("Anmeldung erforderlich"),
    text: msgid("Für diese Seite ist eine Anmeldung nötig."),
    action: "none",
  },
  403: {
    title: msgid("Kein Zugriff"),
    text: msgid("Diese Seite ist von Ihrem Anschluss aus nicht erreichbar."),
    action: "none",
  },
  404: {
    title: msgid("Seite nicht gefunden"),
    text: msgid("Diese Seite gibt es nicht oder sie wurde verschoben."),
    action: "home",
  },
  405: {
    title: msgid("Nicht erlaubt"),
    text: msgid("Diese Art von Anfrage nimmt die Seite nicht an."),
    action: "home",
  },
  408: {
    title: msgid("Zeitüberschreitung"),
    text: msgid("Die Anfrage hat zu lange gedauert. Bitte laden Sie die Seite neu."),
    action: "retry",
  },
  410: {
    title: msgid("Nicht mehr vorhanden"),
    text: msgid("Diese Seite gibt es nicht mehr."),
    action: "home",
  },
  413: {
    title: msgid("Zu groß"),
    text: msgid("Die gesendeten Daten sind größer, als die Seite annimmt."),
    action: "none",
  },
  429: {
    title: msgid("Zu viele Anfragen"),
    text: msgid("Bitte warten Sie einen Moment und versuchen Sie es dann erneut."),
    action: "retry",
  },
  500: {
    title: msgid("Interner Fehler"),
    text: msgid("Auf dem Server ist ein Fehler aufgetreten. Bitte versuchen Sie es später erneut."),
    action: "retry",
  },
  501: {
    title: msgid("Nicht unterstützt"),
    text: msgid("Diese Art von Anfrage unterstützt der Server nicht."),
    action: "home",
  },
  502: {
    title: msgid("Fehlerhafte Antwort"),
    text: msgid("Die Seite hat nicht richtig geantwortet. Bitte versuchen Sie es in Kürze erneut."),
    action: "retry",
  },
  503: {
    title: msgid("Gerade nicht erreichbar"),
    text: msgid("Die Seite ist im Moment nicht erreichbar. Bitte versuchen Sie es in Kürze erneut."),
    action: "retry",
  },
  504: {
    title: msgid("Zeitüberschreitung"),
    text: msgid("Die Seite hat nicht rechtzeitig geantwortet. Bitte versuchen Sie es in Kürze erneut."),
    action: "retry",
  },
}

/** Die Codes, für die es einen eigenen Text gibt, aufsteigend. */
export const ERROR_PAGE_STATUSES: number[] = Object.keys(ERROR_PAGE_TEXTS)
  .map(Number)
  .sort((a, b) => a - b)

/**
 * Die Fehlerseite zu einem Statuscode.
 *
 * Ein Code ohne eigenen Text bekommt einen allgemeinen: besser eine ehrliche Seite
 * „Fehler 507" als gar keine. `override` ersetzt einzelne Angaben: ein `Said` von Strix
 * gibt es in beiden Sprachen, ein eigener Text steht so da, wie ihn jemand geschrieben hat.
 */
export function renderErrorPage(
  status: number,
  override: { title?: Said; text?: Said; action?: ErrorPageText["action"]; locale?: Locale } = {},
  theme: StaticTheme = {},
): string {
  const locale = override.locale ?? "de"
  const base: ErrorPageText = ERROR_PAGE_TEXTS[status] ?? {
    title: msgid("Fehler"),
    text:
      status >= 500
        ? msgid("Auf dem Server ist ein Fehler aufgetreten. Bitte versuchen Sie es später erneut.")
        : msgid("Diese Anfrage ließ sich nicht verarbeiten."),
    action: status >= 500 ? "retry" : "home",
  }
  const title = override.title ?? both(base.title)
  const action = override.action ?? base.action
  return renderStaticPage(
    {
      locale,
      documentTitle: `${plain(title, locale)} (${status})`,
      title,
      subtitle: override.text ?? both(base.text),
      kicker: `<p class="code">${say(both(msgid("Fehler")))} ${status}</p>`,
      body:
        (action === "retry"
          ? staticButton(both(msgid("Erneut versuchen")), "", ICON_RETRY)
          : action === "home"
            ? staticButton(both(msgid("Zur Startseite")), "/", ICON_HOME)
            : "") +
        BACK_LINK,
    },
    theme,
  )
}
