"use client"

import { useEffect } from "react"
import { isFold } from "./FoldLayer"
import { ghostOf } from "./ghost"

/** Listen, deren Einträge gleiten. Eine Seite muss dafür nichts tun. */
const LISTS = ".entity-grid, .table > tbody, .reject-list, .dash-kv, .form-list, .feature-list"
const MOVE_MS = 320
const LEAVE_MS = 200
/** Darüber ist es ein neuer Inhalt und keine Änderung an einer Liste. */
const MANY = 80
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)"

interface Spot {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Kommt in einer Liste etwas dazu, fällt etwas weg oder ändert sich die Reihenfolge, gleiten
 * die übrigen Einträge an ihren neuen Platz, und was wegfällt, verblasst dort, wo es stand.
 *
 * Wie `ExitLayer` von außen: die Schicht merkt sich, wo die Einträge zuletzt lagen, gemessen an
 * ihrer Liste (Scrollen zählt also nicht), und vergleicht nach jeder Änderung am Baum. Ändert
 * sich nur die Breite, wird neu gemessen und nichts bewegt.
 */
export function FlowLayer() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const spots = new WeakMap<Element, Spot>()

    function measure(list: Element): void {
      // Zu viele messen hält die Seite an, und eine alte Stelle bewegte später das Falsche.
      if (list.children.length > MANY) {
        for (const child of list.children) spots.delete(child)
        return
      }
      const base = list.getBoundingClientRect()
      for (const child of list.children) {
        if (child.classList.contains("flow-ghost")) continue
        // Ohne laufende Bewegung: `offset*` kennt keine Transforms, `getBoundingClientRect` schon.
        const item = child as HTMLElement
        const parent = item.offsetParent?.getBoundingClientRect()
        if (!parent) continue
        spots.set(child, {
          left: parent.left + item.offsetLeft - base.left,
          top: parent.top + item.offsetTop - base.top,
          width: item.offsetWidth,
          height: item.offsetHeight,
        })
      }
    }

    const resizes = new ResizeObserver((entries) => {
      for (const entry of entries) measure(entry.target)
    })
    const track = (root: ParentNode) => {
      for (const list of root.querySelectorAll(LISTS)) resizes.observe(list)
    }

    function fade(list: HTMLElement, node: HTMLElement): void {
      const spot = spots.get(node)
      // Eine Zeile einer Tabelle hat außerhalb ihrer Spalten keine Form.
      if (!spot || spot.height === 0 || node.tagName === "TR" || getComputedStyle(list).position === "static") return
      const ghost = ghostOf(node, "flow-ghost")
      Object.assign(ghost.style, {
        left: `${spot.left}px`,
        top: `${spot.top}px`,
        width: `${spot.width}px`,
        height: `${spot.height}px`,
      })
      list.append(ghost)
      ghost
        .animate([{ opacity: 1 }, { opacity: 0, transform: "scale(0.96)" }], { duration: LEAVE_MS, easing: "ease-in", fill: "forwards" })
        .finished.catch(() => undefined)
        .then(() => ghost.remove())
    }

    function settle(list: HTMLElement, removed: HTMLElement[]): void {
      if (list.children.length > MANY) return measure(list)
      const known = [...list.children].filter((child) => spots.has(child))
      const before = new Map(known.map((child) => [child, spots.get(child)!]))
      measure(list)
      if (known.length === 0) return
      for (const [child, old] of before) {
        const now = spots.get(child)!
        const x = old.left - now.left
        const y = old.top - now.top
        if (Math.abs(x) + Math.abs(y) < 2) continue
        child.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: MOVE_MS, easing: EASE })
      }
      for (const node of removed) fade(list, node)
    }

    const mutations = new MutationObserver((records) => {
      const changed = new Map<HTMLElement, HTMLElement[]>()
      for (const { target, addedNodes, removedNodes } of records) {
        for (const node of addedNodes) if (node instanceof Element) {
          track(node)
          if (node.matches(LISTS)) resizes.observe(node)
        }
        if (!(target instanceof HTMLElement) || !target.matches(LISTS)) continue
        const own = [...addedNodes, ...removedNodes].filter(
          (node): node is HTMLElement => node instanceof HTMLElement && !node.classList.contains("flow-ghost") && !isFold(node)
        )
        if (own.length === 0) continue
        const gone = [...removedNodes].filter((node): node is HTMLElement => own.includes(node as HTMLElement))
        changed.set(target, [...(changed.get(target) ?? []), ...gone])
      }
      // Ein verschobener Eintrag steht unter „entfernt“ und ist noch da.
      for (const [list, gone] of changed) if (list.isConnected) settle(list, gone.filter((node) => !node.isConnected))
    })

    track(document)
    mutations.observe(document.body, { childList: true, subtree: true })
    return () => {
      mutations.disconnect()
      resizes.disconnect()
    }
  }, [])
  return null
}
