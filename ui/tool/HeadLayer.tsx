"use client"

import { useEffect } from "react"

const HEAD = ".app-shell__content > .page-header"

/**
 * Misst den Seitenkopf, der beim Scrollen zur schmalen Leiste wird (`.page-header` in
 * `tool-vocabulary.css`). Die Bewegung macht das Stylesheet, es braucht dafür nur zwei Maße, die
 * es selbst nicht kennt: wie hoch der Kopf ist (der Satz bricht um) und wo der Titel darin sitzt.
 */
export function HeadLayer() {
  useEffect(() => {
    const content = document.querySelector(".app-shell__content")
    if (!content) return
    const resizes = new ResizeObserver(() => {
      const head = document.querySelector<HTMLElement>(HEAD)
      const title = head?.querySelector<HTMLElement>(".page-title")
      if (!head || !title) return
      resizes.observe(head)
      // `offset*` kennt keine Transforms: gemessen wird die Ruhelage, auch mitten im Scrollen.
      head.style.setProperty("--head", `${head.offsetHeight}px`)
      head.style.setProperty("--title-end", `${head.offsetHeight - title.offsetTop - title.offsetHeight / 2}px`)
    })
    // Mit der Seite wechselt auch die Höhe des Inhalts.
    resizes.observe(content)
    return () => resizes.disconnect()
  }, [])
  return null
}
