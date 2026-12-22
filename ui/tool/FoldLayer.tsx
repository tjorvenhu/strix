"use client"

import { useEffect } from "react"
import { ghostOf } from "./ghost"

/**
 * Was auf- und zuklappt. Eine Seite muss für die Klassen nichts tun, alles andere trägt `data-fold`.
 * Ein Element, das zugleich mit seiner Umgebung erscheint (Dialog, Seite, Reiter), klappt nicht.
 */
const FOLDS =
  "[data-fold], .alert, .form-note, .form-hint, .form-row, .form-group, .form-list, .user-picker, .route-card__more, .strix-flag-detail, tr.strix-run-detail"
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)"
/** Darüber ist es ein neuer Inhalt und nichts, was aufklappt. */
const MANY = 4

export const isFold = (node: Element): boolean => node.classList.contains("fold-ghost") || node.matches(FOLDS)

/** Bis `auto` und nicht bis zur gemessenen Höhe, wo der Browser das kann: was beim Klappen nachlädt, wächst mit. */
const full = (height: number) => (CSS.supports("interpolate-size", "allow-keywords") ? "auto" : `${height}px`)

const duration = (height: number) => 200 + Math.min(height / 3, 160)

type Track = [element: HTMLElement, frames: { closed: Keyframe; open: Keyframe }, composite?: CompositeOperation]

/** Was sich bewegt, damit aus der Höhe null die volle wird, ohne Sprung am Abstand zum Nachbarn. */
function tracks(node: HTMLElement): { height: number; parts: Track[] } | null {
  if (node instanceof HTMLTableRowElement) {
    const cell = node.cells[0]
    const inner = cell?.firstElementChild
    if (!(inner instanceof HTMLElement)) return null
    const { paddingTop, paddingBottom } = getComputedStyle(cell)
    const height = inner.offsetHeight
    return {
      height,
      parts: [
        [cell, { closed: { paddingTop: "0px", paddingBottom: "0px" }, open: { paddingTop, paddingBottom } }],
        [inner, { closed: { height: "0px", opacity: 0, overflow: "clip" }, open: { height: full(height), opacity: 1, overflow: "clip" } }],
      ],
    }
  }

  const parent = node.parentElement
  const height = node.offsetHeight
  if (!parent || height === 0) return null
  const own = getComputedStyle(node)
  // Neben anderem in einer Zeile gibt es nichts zu klappen.
  if (own.position === "absolute" || own.position === "fixed" || own.display.startsWith("inline")) return null
  const box = getComputedStyle(parent)
  const gap = parseFloat(box.rowGap) || 0
  const grid = box.display.endsWith("grid")
  if (grid && box.gridTemplateColumns.trim().split(/\s+/).length > 1) return null
  const flex = box.display.endsWith("flex")
  if (flex && box.flexDirection.startsWith("row") && own.flexBasis !== "100%") return null

  const parts: Track[] = [
    [
      node,
      {
        closed: {
          height: "0px",
          minHeight: "0px",
          paddingTop: "0px",
          paddingBottom: "0px",
          marginTop: flex ? `${-gap}px` : "0px",
          marginBottom: "0px",
          borderTopWidth: "0px",
          borderBottomWidth: "0px",
          opacity: 0,
          overflow: "clip",
        },
        open: {
          height: full(height),
          minHeight: "0px",
          paddingTop: own.paddingTop,
          paddingBottom: own.paddingBottom,
          marginTop: own.marginTop,
          marginBottom: own.marginBottom,
          borderTopWidth: own.borderTopWidth,
          borderBottomWidth: own.borderBottomWidth,
          opacity: 1,
          overflow: "clip",
        },
      },
    ],
  ]
  // Im Raster zählt ein negativer Rand am leeren Element nicht, am Nachbarn schon.
  if (grid && gap > 0) {
    const next = node.nextElementSibling
    const side = next ? "marginTop" : "marginBottom"
    const beside = next ?? node.previousElementSibling
    if (beside instanceof HTMLElement) parts.push([beside, { closed: { [side]: `${-gap}px` }, open: { [side]: "0px" } }, "add"])
  }
  return { height, parts }
}

/**
 * Klappt etwas auf oder zu, wächst oder schrumpft es, und der Rest der Seite rückt mit, statt
 * zu springen. Wie `ExitLayer` und `FlowLayer` von außen: die Komponenten hängen ihr Element
 * ein und aus, wie immer. Beim Zuklappen steht an seiner Stelle für einen Augenblick eine Kopie.
 */
export function FoldLayer() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const opening = new WeakMap<Element, Animation>()

    function unfold(node: HTMLElement): void {
      const found = tracks(node)
      if (!found) return
      for (const [element, { closed, open }, composite] of found.parts) {
        const animation = element.animate([closed, open], { duration: duration(found.height), easing: EASE, composite })
        if (!opening.has(node)) opening.set(node, animation)
      }
    }

    function fold(parent: Element, node: HTMLElement, record: MutationRecord): void {
      const ghost = ghostOf(node, "fold-ghost")
      const { nextSibling: next, previousSibling: previous } = record
      if (next?.parentNode === parent) parent.insertBefore(ghost, next)
      else if (previous?.parentNode === parent) parent.insertBefore(ghost, previous.nextSibling)
      else parent.append(ghost)

      const found = tracks(ghost)
      if (!found) return ghost.remove()
      // Wer mitten im Aufklappen schließt, klappt von dort aus zu und nicht von ganz oben.
      const shown = opening.get(node)?.effect?.getComputedTiming().progress ?? 1
      const time = duration(found.height)
      const running = found.parts.map(([element, { closed, open }, composite]) => {
        const animation = element.animate([open, closed], { duration: time, easing: EASE, composite, fill: "forwards" })
        if (shown < 1) animation.currentTime = time * (1 - shown) * 0.5
        return animation
      })
      void Promise.allSettled(running.map((animation) => animation.finished)).then(() => {
        ghost.remove()
        for (const animation of running) animation.cancel()
      })
    }

    const observer = new MutationObserver((records) => {
      const byParent = new Map<Element, { added: Set<HTMLElement>; gone: Map<HTMLElement, MutationRecord>; other: boolean }>()
      for (const record of records) {
        if (!(record.target instanceof Element)) continue
        const entry = byParent.get(record.target) ?? { added: new Set(), gone: new Map(), other: false }
        byParent.set(record.target, entry)
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (node instanceof Element && !/\b(fold-ghost|flow-ghost|exit-layer)\b/.test(node.className?.toString() ?? "")) {
            if (!(node instanceof HTMLElement) || !node.matches(FOLDS)) entry.other = true
            else if (node.parentElement === record.target) entry.added.add(node)
            else if (!node.isConnected) entry.gone.set(node, record)
          }
        }
      }
      for (const [parent, { added, gone, other }] of byParent) {
        if (other || !parent.isConnected || added.size + gone.size > MANY) continue
        // Neu eingehängt mit demselben Inhalt: es hat sich nichts geöffnet.
        const texts = new Set([...gone.keys()].map((node) => node.textContent))
        if ([...added].some((node) => texts.has(node.textContent))) continue
        for (const node of added) if (!gone.has(node)) unfold(node)
        for (const [node, record] of gone) fold(parent, node, record)
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return null
}
