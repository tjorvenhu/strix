/**
 * Die Seiten des Captive Portals: ein Dokument ohne Stylesheet daneben, wie `page.ts`, aber im Design der
 * Oberfläche. Unter der Domain des Portals ist keine Datei erreichbar, deshalb steckt alles darin, auch die Schrift.
 * Das geht, weil Strix die Seite schickt und nicht HAProxy: die Grenze von 16 KB gilt hier nicht.
 *
 * Anzupassen ist hier nichts. Logo, Pille, Name, Farbe und Symbol kommen aus der „Darstellung“, wie in Strix selbst.
 *
 * Hell, auch wenn das Gerät dunkel eingestellt ist (Entscheidung: gilt für jede Seite für Besucher). Die Farben sind
 * die hellen Werte aus `css/08-shell-tokens.css`, `tests/ui/static-portal.test.ts` vergleicht sie.
 */

import type { AccentPalette } from "@/lib/branding/color"
import { msgid, type Locale } from "@/lib/i18n"
import { INTER_LATIN_WOFF2 } from "./inter"
import { STATIC_LOGO_SVG } from "./logo"
import { both, escapeHtml, icon, ICON_LANGUAGES, LANGUAGES, PAGE_SCRIPT, plain, say, type Said } from "./page"

/** Was die „Darstellung“ hergibt. Ohne Angabe sieht es aus wie Strix. */
export interface PortalBrand {
  name: string | null
  pill: string | null
  accent: AccentPalette | null
  /** Als Data-URI. `null`: das Logo von Strix. */
  logo: string | null
  /** Das Symbol im Tab, als Data-URI. */
  icon: string
}

export interface PortalPage {
  locale: Locale
  title: Said
  subtitle?: Said
  /** Ein Zeichen über der Überschrift, fertig als HTML (`staticSymbol`). */
  symbol?: string
  /** Fertig maskiert, aus den Bausteinen hier und in `page.ts`. */
  body: string
  /** Neben der Überschrift, fertig maskiert. Mit ihm nimmt die Seite die ganze Breite, sonst steht links, worum es geht. */
  action?: string
  /** Die Adresse, um die es geht. Nur, wenn sie sicher die des Besuchers ist. */
  address?: string | null
}

export const PORTAL_TOKENS = {
  "--bg": "#f1f2f4",
  "--surface": "#ffffff",
  "--surface-muted": "#f6f7f8",
  "--field": "#ffffff",
  "--text": "#15171b",
  "--text-secondary": "#4b5059",
  "--text-tertiary": "#646a74",
  "--border": "#dfe2e7",
  "--line": "#eceef1",
  "--border-hover": "#b5bac2",
  "--border-strong": "#868c96",
  "--accent": "#1d5fd1",
  "--accent-hover": "#174ca8",
  "--accent-light": "#e8effb",
  "--secondary": "#eceef1",
  "--danger": "#b3261e",
  "--danger-light": "#fcebea",
  "--danger-fg": "#94201a",
  "--success": "#1f7a37",
  "--success-light": "#e7f5ea",
  "--success-fg": "#17602b",
  "--warning-light": "#fdf3dd",
  "--warning-fg": "#714a00",
  "--info-light": "#e8effb",
  "--info-fg": "#174ca8",
} as const

const CSS = `
*{box-sizing:border-box}
html{color-scheme:light}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;background:var(--bg);color:var(--text);font:400 .875rem/1.5 Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;-webkit-font-smoothing:antialiased}
h1,h2,p,ul,ol{margin:0;padding:0}ul,ol{list-style:none}
svg{flex:none;stroke-width:1.5}
.mono{font-family:ui-monospace,'SF Mono','Cascadia Code',Consolas,monospace;font-size:.8125rem;overflow-wrap:anywhere}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.l{position:absolute;opacity:0;pointer-events:none}
#de:checked~* [lang=en],#en:checked~* [lang=de]{display:none}

.top{display:flex;align-items:center;justify-content:space-between;gap:1rem;height:3.5rem;padding:0 1.5rem;border-bottom:1px solid var(--border);background:var(--surface)}
.logo{display:flex;align-items:center;gap:.5rem;min-width:0}
.logo svg{display:block;width:7rem;height:auto}
.logo img{display:block;height:2rem;max-width:11rem;object-fit:contain;object-position:left}
.pill{padding:.3125rem .5rem;border-radius:8px;background:var(--accent);color:#fff;font-size:.6875rem;font-weight:600;line-height:1;white-space:nowrap}
.lang{display:flex;align-items:center;gap:.125rem;color:var(--text-tertiary);font-size:.8125rem}
.lang svg{width:1rem;height:1rem;margin-right:.375rem}
.lang label{padding:.3125rem .5rem;border-radius:6px;cursor:pointer}
.lang label:hover{background:var(--secondary);color:var(--text)}
#de:checked~.top [for=de],#en:checked~.top [for=en]{color:var(--text);font-weight:600}
#de:focus-visible~.top [for=de],#en:focus-visible~.top [for=en]{outline:2px solid var(--accent)}

main{width:100%;margin:auto;padding:2rem 1.5rem}
h1{font-size:1.5rem;font-weight:600;line-height:1.2;letter-spacing:-.025em;text-wrap:balance}
h2{font-size:.875rem;font-weight:600;line-height:1.25;letter-spacing:-.015em}
.sub{margin-top:.375rem;color:var(--text-secondary);text-wrap:pretty}
.card{border:1px solid var(--border);border-radius:12px;background:var(--surface);box-shadow:0 1px 2px rgb(15 18 24/.04)}
main .sym{width:2.75rem;height:2.75rem;margin:0}

.split{max-width:60rem}
.split>.card{display:grid;grid-template-columns:1fr 1fr;overflow:hidden}
.about{display:flex;flex-direction:column;gap:1.75rem;padding:2.5rem;border-right:1px solid var(--line);background:var(--surface-muted)}
.about h1{font-size:1.375rem}
.steps{display:grid;gap:1.25rem}
.steps li{display:flex;align-items:flex-start;gap:.75rem}
.steps p{color:var(--text-secondary);font-size:.8125rem}
.tile{display:grid;flex:none;place-items:center;width:2.25rem;height:2.25rem;border-radius:10px;background:var(--accent-light);color:var(--accent)}
.tile svg{width:1.125rem;height:1.125rem}
.steps .tile+div{align-self:center}
.from{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.25rem 1rem;margin-top:auto;padding:.75rem .875rem;border:1px solid var(--border);border-radius:10px;background:var(--surface);color:var(--text-secondary);font-size:.8125rem}
.from .mono{color:var(--text)}
.act{display:flex;flex-direction:column;justify-content:center;min-height:25rem;padding:2.5rem}
.act .big{font-size:1.375rem;line-height:1.2;letter-spacing:-.025em}
.act .sym{margin-bottom:1rem}
.act>:is(.note,form,.btn){margin-top:1.5rem}

form{display:flex;flex-direction:column;gap:1.25rem}
form label{display:block;margin-bottom:.5rem;font-weight:500;line-height:1.25}
form input{width:100%;min-height:2.75rem;padding:.25rem .875rem;border:1px solid var(--border-strong);border-radius:8px;background:var(--field);color:var(--text);font:400 .9375rem/1.25rem inherit;font-family:inherit;outline:none}
form input:hover{border-color:var(--text-secondary)}
form input:focus{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-height:2.75rem;padding:0 1.25rem;border:1px solid transparent;border-radius:8px;background:var(--accent);box-shadow:0 1px 2px rgb(15 18 24/.14);color:#fff;--on-accent:#fff;font:500 .9375rem/1.2 inherit;font-family:inherit;letter-spacing:-.005em;text-decoration:none;cursor:pointer}
.btn:hover{background:var(--accent-hover);box-shadow:0 6px 16px -8px var(--accent)}
.btn svg{width:1rem;height:1rem}
main .btn.alt{width:100%;background:var(--surface);border-color:var(--border-hover)}
main .btn.alt:hover{background:var(--secondary);border-color:var(--border-strong);box-shadow:none}
.btn:focus-visible,a:focus-visible,.copy:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.busy.btn,.busy .btn{position:relative;color:transparent!important;pointer-events:none}
.busy.btn:after,.busy .btn:after{content:"";position:absolute;width:1rem;height:1rem;border:2px solid var(--on-accent);border-right-color:transparent;border-radius:50%}
.note{padding:.75rem 1rem;border-radius:10px;line-height:1.5}
.note.error{background:var(--danger-light);color:var(--danger-fg)}
.note.warning{background:var(--warning-light);color:var(--warning-fg)}
.note.info{background:var(--info-light);color:var(--info-fg);font-size:.8125rem}

.wide{max-width:72rem;margin-block:0}
.head{display:flex;align-items:center;gap:1rem;margin-bottom:1.5rem}
.head>div{flex:1;min-width:0}
.head .btn{min-height:2.25rem;padding:0 .875rem;background:var(--surface);border-color:var(--border-hover);color:var(--text);--on-accent:var(--text);font-size:.8125rem;white-space:nowrap}
.head .btn:hover{background:var(--secondary);border-color:var(--border-strong);box-shadow:none}
.cols{display:grid;grid-template-columns:minmax(0,1fr) 22rem;gap:1rem}
.cols>.card{display:flex;flex-direction:column;gap:.875rem;padding:1rem 1.125rem}
.cols .note{margin-top:auto}
.goals{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(17rem,100%),1fr));gap:.625rem}
.goal{display:flex;align-items:center;gap:.75rem;min-height:3.75rem;padding:.625rem .75rem;border:1px solid var(--border);border-radius:10px;color:inherit;text-decoration:none}
.goal>div{flex:1;min-width:0}
.goal strong{display:block;font-weight:500;overflow-wrap:anywhere}
.goal .mono{display:block;color:var(--text-secondary);font-size:.75rem}
.goal>svg{width:1rem;height:1rem;color:var(--text-tertiary)}
a.goal:hover{border-color:var(--accent);background:var(--surface-muted);box-shadow:0 10px 28px -12px rgb(15 18 24/.22)}
a.goal:hover>svg{color:var(--accent)}
.copy{display:grid;place-items:center;width:1.875rem;height:1.875rem;padding:0;border:0;border-radius:8px;background:none;color:var(--text-tertiary);cursor:pointer}
.copy:hover{background:var(--secondary);color:var(--text)}
.copy svg{grid-area:1/1;width:1rem;height:1rem}
.copy svg+svg{opacity:0;transform:scale(.4) rotate(-25deg);color:var(--success)}
.copy.done svg{opacity:0;transform:scale(.4)}.copy.done svg+svg{opacity:1;transform:none}
.own li{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.625rem 0}
.own li+li{border-top:1px solid var(--line)}
.own li:first-child{padding-top:0}
.left{display:inline-flex;align-items:center;gap:.375rem;padding:.125rem .5rem;border:1px solid color-mix(in srgb,var(--success) 35%,transparent);border-radius:6px;background:var(--success-light);color:var(--success-fg);font-size:.75rem;font-weight:500;line-height:1.3;white-space:nowrap}
.left:before{content:"";width:.375rem;height:.375rem;border-radius:50%;background:currentColor}

@media(max-width:56rem){.cols{grid-template-columns:1fr}.cols>.card:last-child{order:-1}}
@media(max-width:46rem){.split{max-width:30rem}.split>.card{grid-template-columns:1fr}.about{order:1;border:0;border-top:1px solid var(--line)}.about,.act{padding:1.5rem}.act{min-height:0}}
@media(max-width:36rem){.top{padding:0 1rem}main{padding:1rem}.head{flex-wrap:wrap}.head form{flex:1 1 100%}}
@media(pointer:coarse){form input{font-size:1rem}}

@media(prefers-reduced-motion:no-preference){
.btn,.btn svg,.goal,.goal svg,.copy,.copy svg,form input,.lang label{transition:background-color .12s ease-out,border-color .12s ease-out,box-shadow .2s ease-out,color .12s ease-out,opacity .2s,transform .25s cubic-bezier(.22,1,.36,1)}
.btn:active{transform:scale(.97)}
a.goal:hover{transform:translateY(-2px)}a.goal:hover>svg{transform:translate(2px,-2px)}
.split>.card,.head,.cols>.card{animation:rise .5s cubic-bezier(.22,1,.36,1) backwards}
.cols>.card{animation-delay:.06s}.cols>.card+.card{animation-delay:.12s}
.steps li,.goal{animation:rise .45s cubic-bezier(.22,1,.36,1) backwards;animation-delay:calc(.12s + var(--i,0)*.05s)}
main [lang]{animation:on .25s}
.note.error{animation:no .4s}
.left:before{animation:pulse 2s ease-out infinite}
.busy.btn:after,.busy .btn:after{animation:spin .7s linear infinite}}
@keyframes rise{from{opacity:0;transform:translateY(.625rem)}}
@keyframes on{from{opacity:0}}
@keyframes spin{to{transform:rotate(1turn)}}
@keyframes no{20%,60%{transform:translateX(-4px)}40%,80%{transform:translateX(4px)}}
@keyframes pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,currentColor 45%,transparent)}70%,100%{box-shadow:0 0 0 6px transparent}}
`.replace(/\n/g, "")

/* Aus lucide: log-in, shield-check, app-window, arrow-up-right, copy, check. */
const ICON_SIGN_IN = icon("m10 17 5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4")
const ICON_SHIELD = icon("M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1zM9 12l2 2 4-4")
const ICON_WINDOW = icon("M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M10 4v4M2 8h20M6 4v4")
const ICON_OPEN = icon("M7 7h10v10M7 17 17 7")
const ICON_COPY = icon("M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2")
const ICON_CHECK = icon("M20 6 9 17l-5-5")

/** Woran man eine Website und einen Port auseinanderhält, aus lucide wie in Strix: globe, cable. */
const GOAL_ICONS = {
  website: icon("M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"),
  port: icon(
    "M17 21v-2a1 1 0 0 1-1-1v-1a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1M19 15V6.5a1 1 0 0 0-7 0v11a1 1 0 0 1-7 0V9M21 21v-2h-4M3 5h4V3M7 5a1 1 0 0 1 1 1v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a1 1 0 0 1 1-1V3"
  ),
}
export type PortalGoalIcon = keyof typeof GOAL_ICONS

/** Kopiert die Adresse eines Ports. Ohne Zwischenablage bleibt sie markierbar. */
const COPY_SCRIPT =
  '(function(d){d.addEventListener("click",function(e){var b=e.target.closest(".copy");if(!b||!navigator.clipboard)return;' +
  'navigator.clipboard.writeText(b.dataset.copy).then(function(){b.classList.add("done");setTimeout(function(){b.classList.remove("done")},1600)},function(){})})})(document)'

const STEPS: readonly { icon: string; title: string; text: string }[] = [
  { icon: ICON_SIGN_IN, title: msgid("Mit Ihrem Konto anmelden"), text: msgid("Mit dem, das Sie vom Betreiber bekommen haben.") },
  { icon: ICON_SHIELD, title: msgid("Ihr Anschluss wird freigeschaltet"), text: msgid("Nur für eine begrenzte Zeit.") },
  { icon: ICON_WINDOW, title: msgid("Diese Seite offen lassen"), text: msgid("Solange sie offen ist, endet der Zugang nicht.") },
]

function about(address: string | null | undefined): string {
  return (
    `<section class="about"><div><h1>${say(both(msgid("Zugang für Ihren Anschluss")))}</h1>` +
    `<p class="sub">${say(both(msgid("Danach erreichen Sie von hier aus, was für Sie freigegeben ist.")))}</p></div><ol class="steps">` +
    STEPS.map(
      (step, index) =>
        `<li style="--i:${index}"><span class="tile">${step.icon}</span><div><h2>${say(both(step.title))}</h2><p>${say(both(step.text))}</p></div></li>`
    ).join("") +
    "</ol>" +
    (address ? `<p class="from"><span>${say(both(msgid("Ihre Adresse")))}</span><span class="mono">${escapeHtml(address)}</span></p>` : "") +
    "</section>"
  )
}

export interface PortalGoal {
  name: string
  /** Womit man sich verbindet, wenn der Name es nicht schon sagt. */
  note?: string
  href: string | null
  icon: PortalGoalIcon
}

/** Was erreichbar ist (wächst, breite Spalte) und daneben die eigenen Adressen. */
export function portalOverview(
  goals: readonly PortalGoal[],
  addresses: readonly { address: string; left: Said }[],
  listId: string,
  note: string
): string {
  const goal = ({ name, note: address, href, icon: kind }: PortalGoal, index: number) => {
    const text = `<span class="tile">${GOAL_ICONS[kind]}</span><div><strong>${escapeHtml(name)}</strong>${address ? `<span class="mono">${escapeHtml(address)}</span>` : ""}</div>`
    const style = ` style="--i:${Math.min(index, 8)}"`
    if (href) return `<li><a class="goal"${style} href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${text}${ICON_OPEN}</a></li>`
    return (
      `<li><div class="goal"${style}>${text}` +
      `<button type="button" class="copy" data-copy="${escapeHtml(address ?? name)}">${ICON_COPY}${ICON_CHECK}<span class="sr">${say(both(msgid("Adresse kopieren")))}</span></button></div></li>`
    )
  }
  return (
    `<div class="cols"><section class="card"><h2>${say(both(msgid("Damit erreichbar")))}</h2><ul class="goals">${goals.map(goal).join("")}</ul></section>` +
    `<section class="card"><h2>${say(both(msgid("Ihre Adressen")))}</h2><ul class="own" id="${listId}">` +
    addresses.map(({ address, left }) => `<li><span class="mono">${escapeHtml(address)}</span><span class="left">${say(left)}</span></li>`).join("") +
    `</ul>${note}</section></div>`
  )
}

function rootStyle(accent: AccentPalette | null): string {
  const values: Record<string, string> = { ...PORTAL_TOKENS }
  if (accent) Object.assign(values, { "--accent": accent.accent, "--accent-hover": accent.hover, "--accent-light": accent.light })
  return (
    `@font-face{font-family:Inter;font-weight:100 900;src:url(data:font/woff2;base64,${INTER_LATIN_WOFF2}) format("woff2")}` +
    `:root{${Object.entries(values).map(([name, value]) => `${name}:${value}`).join(";")}}`
  )
}

export function renderPortalPage(page: PortalPage, brand: PortalBrand): string {
  const name = brand.name ?? "Strix"
  const logo = brand.logo ? `<img src="${escapeHtml(brand.logo)}" alt="${escapeHtml(name)}">` : STATIC_LOGO_SVG.replace('aria-label="Strix"', `aria-label="${escapeHtml(name)}"`)
  // Links steht schon die Überschrift der Seite: die des Formulars ist eine darunter.
  const wide = page.action !== undefined
  const heading = `${wide ? `<h1>${say(page.title)}</h1>` : `<h2 class="big">${say(page.title)}</h2>`}${page.subtitle ? `<p class="sub">${say(page.subtitle)}</p>` : ""}`
  const main = wide
    ? `<main class="wide"><header class="head">${page.symbol ?? ""}<div>${heading}</div>${page.action}</header>${page.body}</main>`
    : `<main class="split"><div class="card">${about(page.address)}<section class="act">${page.symbol ?? ""}${heading}${page.body}</section></div></main>`
  return (
    `<!doctype html><html lang="${page.locale}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">' +
    `<title>${escapeHtml(`${plain(page.title, page.locale)} · ${name}`)}</title>` +
    `<link rel="icon" href="${escapeHtml(brand.icon)}">` +
    `<style>${rootStyle(brand.accent)}${CSS}</style></head><body>` +
    LANGUAGES.map(
      ([lang, label]) => `<input class="l" type="radio" name="l" id="${lang}" aria-label="${label}"${lang === page.locale ? " checked" : ""}>`
    ).join("") +
    `<header class="top"><div class="logo">${logo}${brand.pill ? `<span class="pill">${escapeHtml(brand.pill)}</span>` : ""}</div>` +
    `<div class="lang">${ICON_LANGUAGES}${LANGUAGES.map(([lang, label]) => `<label for="${lang}">${label}</label>`).join("")}</div></header>` +
    `${main}<script>${PAGE_SCRIPT};${COPY_SCRIPT}</script></body></html>\n`
  )
}
