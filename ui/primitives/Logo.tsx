"use client"

import { STATIC_LOGO_SVG } from "../static/logo"
import { useBrand, type Brand } from "./brand"

/**
 * Das Logo, samt Pille daneben, wenn eine eingeschaltet ist.
 *
 * Ohne eigenes Logo das von Strix, als Zeichnung im Dokument und nicht als Bild:
 * seine Farben sind CSS-Variablen (`--logo-*`) und folgen damit hell und dunkel.
 * Die Zeichnung kommt aus `ui/static/logo.ts`, gebaut von `assets/brand/build.mjs`.
 *
 * Ein eigenes Logo (`brand.tsx`) hat ein Seitenverhältnis, das hier niemand
 * kennt. Es steht deshalb als `<img>` mit fester Höhe und größter Breite
 * (`.brand-logo__img` in `app/branding.css`, `object-fit: contain`). Gibt es dazu
 * eine helle Fassung, stehen beide im Dokument, und CSS zeigt eine.
 */

const VIEW_BOX = /viewBox="([^"]+)"/.exec(STATIC_LOGO_SVG)?.[1] ?? "0 0 1 1"
const [, , BOX_WIDTH = 1, BOX_HEIGHT = 1] = VIEW_BOX.split(" ").map(Number)
const PATHS = [...STATIC_LOGO_SVG.matchAll(/ d="([^"]+)"/g)].map((match) => match[1])

/**
 * Höhe eines eigenen Logos im Verhältnis zur Breite, die der Platz vorgibt. Ein
 * Logo im Querformat 4:1 füllt die Breite fast, ein quadratisches steht als
 * Zeichen in Höhe einer Zeile.
 */
const CUSTOM_HEIGHT_SHARE = 0.28

interface LogoProps {
  /** Worauf das Logo steht. Vorgabe: folgt hell und dunkel. */
  background?: "auto" | "light" | "dark"
  width?: number
  height?: number
  className?: string
  /** Die Pille daneben zeigen, wenn eine eingeschaltet ist. Vorgabe: ja. */
  pill?: boolean
  /** Statt des eingestellten Aussehens, etwa für eine Vorschau. */
  brand?: Brand
}

export function Logo({ background = "auto", width = 160, height, className, pill = true, brand }: LogoProps) {
  const context = useBrand()
  const current = brand ?? context
  const name = current.name ?? "Strix"

  function customImage(src: string, variant?: string) {
    return (
      <img
        key={src}
        src={src}
        alt={name}
        className={["brand-logo__img", variant, className].filter(Boolean).join(" ")}
        // Feste Höhe, Breite aus dem Seitenverhältnis: ein SVG ohne eigene Maße hätte sonst keine Breite.
        style={{ height: height ?? Math.round(width * CUSTOM_HEIGHT_SHARE), maxWidth: width }}
      />
    )
  }

  let image
  if (current.logo) {
    const dark = current.logoDark ?? current.logo
    if (background === "light" || dark === current.logo) image = customImage(current.logo)
    else if (background === "dark") image = customImage(dark)
    else {
      image = (
        <>
          {customImage(current.logo, "logo-on-light")}
          {customImage(dark, "logo-on-dark")}
        </>
      )
    }
  } else {
    image = (
      <svg
        viewBox={VIEW_BOX}
        width={width}
        height={height ?? Math.round((width * BOX_HEIGHT) / BOX_WIDTH)}
        role="img"
        aria-label={name}
        className={["strix-logo", background === "auto" ? "" : `strix-logo--${background}`, className].filter(Boolean).join(" ")}
      >
        {PATHS.map((d, index) => (
          <path key={index} fillRule="evenodd" d={d} />
        ))}
      </svg>
    )
  }

  if (!pill || !current.pill) return image
  return (
    <span className="brand-logo">
      {image}
      <span className="brand-pill">{current.pill}</span>
    </span>
  )
}

export default Logo
