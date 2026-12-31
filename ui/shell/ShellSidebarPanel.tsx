"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode, type TransitionEvent } from "react"
import Link from "../tool/Link"
import { usePathname } from "next/navigation"
import { ChevronDown, type LucideIcon } from "lucide-react"
import { useT } from "@/lib/i18n/react"
import { navGroupClosed, openNavGroupOf, setNavGroupClosed, useNavGroups } from "./useNavGroups"

export interface ShellNavArea {
  key: string
  href: string
  label: string
  icon: LucideIcon
  /** Schlüssel einer Gruppe aus `groups`. */
  group: string
  /** Schlüsselanfänge der Benachrichtigungen, deren Zähler hier stehen. */
  counts?: string[]
}

export interface ShellNavGroup {
  key: string
  /** Sichtbare Überschrift, zugleich der Knopf zum Auf- und Zuklappen. Die erste Gruppe hat keine und klappt nicht. */
  heading?: string
  /** Name der Navigation für Screenreader. */
  label: string
}

interface ShellCount {
  key: string
  count: number
}

export interface ShellSidebarPanelProps {
  /** Wurzel des Bereichs, z. B. `/`. Nur genau diese Adresse macht den Eintrag dorthin aktiv. */
  root: string
  areas: ShellNavArea[]
  groups: ShellNavGroup[]
  /** Offene Fälle je Benachrichtigungsschlüssel, für die Zähler an den Einträgen. */
  counts?: ShellCount[]
  /** Nur Symbole: jede Gruppe steht offen, der Name ist ein Tooltip. Gilt ab 1024 px. */
  narrow?: boolean
  /** Fassung und der Knopf zum Einklappen. */
  footer?: ReactNode
}

/** Eine Feder (Steifigkeit 400, Dämpfung 34) als `linear()`, passend zu 300 ms. Dieselbe wie `--shell-spring`. */
const SPRING =
  "linear(0, 0.0271, 0.0941, 0.1838, 0.2838, 0.3854, 0.483, 0.573, 0.6535, 0.7236, 0.7835, 0.8336, 0.8748, 0.908, 0.9344, 0.955, 0.9708, 0.9825, 0.9911, 0.9972, 1.0013, 1.0039, 1.0054, 1.0061, 1)"

function matches(pathname: string, href: string, root: string): boolean {
  if (href === root) return pathname === root
  return pathname === href || pathname.startsWith(`${href}/`)
}

/**
 * Die aktive Seite ist der längste passende Pfad über alle Einträge.
 *
 * `/reverse-proxy/api` passt auf „Ziele" (`/reverse-proxy`) und auf „API".
 * Der erste Treffer wäre der falsche.
 */
function activeOf(pathname: string, areas: ShellNavArea[], root: string): ShellNavArea | null {
  let best: ShellNavArea | null = null
  for (const area of areas) {
    if (matches(pathname, area.href, root) && (best === null || area.href.length > best.href.length)) best = area
  }
  return best
}

/** Wo die Markierung des aktiven Eintrags in der scrollenden Liste liegt. */
function pillPlace(box: HTMLElement, pill: HTMLElement): { top: number; left: number } {
  const frame = box.getBoundingClientRect()
  const rect = pill.getBoundingClientRect()
  return { top: rect.top - frame.top + box.scrollTop, left: rect.left - frame.left }
}

/**
 * Inhalt der Seitenleiste: Gruppen zum Zuklappen, Einträge mit Zählern, Fuß. **Die eine Quelle für das Menü**:
 * `ShellSidebar` zeigt sie ab 1024 px als Leiste und darunter in der Schublade.
 * Was hier steht, gilt für beide.
 */
export function ShellSidebarPanel({
  root,
  areas,
  groups,
  counts = [],
  narrow = false,
  footer,
}: ShellSidebarPanelProps) {
  const pathname = usePathname()
  const { t } = useT()

  // Bei geringer Höhe liegt der aktive Eintrag sonst unter dem Fuß der Leiste.
  const contentRef = useRef<HTMLDivElement>(null)
  const showActive = useCallback(() => {
    const box = contentRef.current
    const active = box?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!box || !active) return
    // Zugeklappte Gruppe: der Eintrag ist nicht zu sehen und taugt nicht als Ziel.
    if (active.closest(".shell-nav__fold[inert]")) return
    const frame = box.getBoundingClientRect()
    const item = active.getBoundingClientRect()
    // Unten liegt ein Verlauf über der Liste, dort gilt ein Eintrag nicht als sichtbar.
    if (item.top >= frame.top && item.bottom <= frame.bottom - 24) return
    box.scrollTop += item.top - frame.top - (frame.height - item.height) / 2
  }, [])
  useEffect(() => {
    showActive()
  }, [pathname, showActive])

  const activeArea = activeOf(pathname, areas, root)
  const current = activeArea?.href ?? null
  const activeKey = activeArea?.key ?? null
  const activeGroup = activeArea?.group ?? null

  // Wer zu einer Seite wechselt (Link, Suche, direkter Aufruf), findet ihre Gruppe
  // offen. Zu sehen ist das schon beim Rendern (`groupClosed`), hier wird es nur
  // gemerkt: die Gruppe bleibt offen, wenn man sie wieder verlässt.
  const navGroups = useNavGroups()
  useEffect(() => {
    openNavGroupOf(activeGroup, current)
  }, [activeGroup, current])

  function groupClosed(group: ShellNavGroup): boolean {
    return group.heading !== undefined && navGroupClosed(navGroups, group.key, activeGroup, current)
  }
  const closedGroups = groups.filter(groupClosed).map((group) => group.key).join(" ")

  // Die Markierung gleitet vom alten zum neuen Bereich. Sie ist ein Kind der aktiven
  // Zeile und wandert deshalb bei jedem Umbruch der Liste von selbst mit. Animiert wird
  // nur der Wechsel: von der zuletzt gemessenen Stelle zurück auf null.
  const pillSeen = useRef<{ key: string; top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    const box = contentRef.current
    const pill = box?.querySelector<HTMLElement>(".shell-nav__pill")
    if (!box || !pill || activeKey === null) {
      pillSeen.current = null
      return
    }
    const now = { key: activeKey, ...pillPlace(box, pill) }
    const before = pillSeen.current
    pillSeen.current = now
    if (!before || before.key === now.key) return
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
    const from = { transform: `translate(${before.left - now.left}px, ${before.top - now.top}px)` }
    try {
      pill.animate([from, { transform: "none" }], { duration: 300, easing: SPRING })
    } catch {
      // Ältere Browser kennen `linear()` nicht.
      pill.animate([from, { transform: "none" }], { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" })
    }
  }, [activeKey, closedGroups])

  // Während eine Gruppe auf- oder zuklappt, rutscht alles darunter: gemessen wurde
  // am Anfang der Bewegung. Am Ende stimmt die Stelle der Markierung wieder, und der
  // aktive Eintrag einer gerade aufgeklappten Gruppe kann noch unter dem Fuß liegen.
  function onFoldSettled(event: TransitionEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.propertyName !== "grid-template-rows") return
    const box = contentRef.current
    const pill = box?.querySelector<HTMLElement>(".shell-nav__pill")
    if (box && pill && pillSeen.current) pillSeen.current = { key: pillSeen.current.key, ...pillPlace(box, pill) }
    showActive()
  }

  function countFor(prefixes: string[] | undefined): number {
    if (!prefixes) return 0
    return counts
      .filter((item) => prefixes.some((prefix) => item.key.startsWith(prefix)))
      .reduce((sum, item) => sum + item.count, 0)
  }

  function countBadge(count: number, onActive: boolean) {
    if (count <= 0) return null
    return (
      <span className={onActive ? "shell-count shell-count--on-active" : "shell-count"}>
        <span aria-hidden="true">{count > 99 ? "99+" : count}</span>
        <span className="sr-only">{t("{count} offen", { count })}</span>
      </span>
    )
  }

  function renderArea(area: ShellNavArea) {
    const active = area.key === activeKey
    const Icon = area.icon
    return (
      <li key={area.key}>
        <div className="shell-nav__row">
          {active && <span className="shell-nav__pill" aria-hidden="true" />}
          <Link
            href={area.href}
            className={active ? "shell-nav__item shell-nav__item--active" : "shell-nav__item"}
            title={narrow ? area.label : undefined}
            aria-current={active ? "page" : undefined}
          >
            <Icon size={18} aria-hidden="true" />
            <span className="shell-nav__label">{area.label}</span>
            {countBadge(countFor(area.counts), active)}
          </Link>
        </div>
      </li>
    )
  }

  function renderGroup(group: ShellNavGroup) {
    const members = areas.filter((area) => area.group === group.key)
    if (!group.heading) {
      return (
        <nav key={group.key} className="shell-nav" aria-label={group.label}>
          <ul className="shell-nav__list">{members.map(renderArea)}</ul>
        </nav>
      )
    }

    const closed = groupClosed(group)
    const holdsActive = group.key === activeGroup
    const listId = `shell-group-${group.key}`
    return (
      <nav key={group.key} className="shell-nav" aria-label={group.label}>
        <button
          type="button"
          className={closed && holdsActive ? "shell-nav__heading shell-nav__heading--current" : "shell-nav__heading"}
          aria-expanded={!closed}
          aria-controls={listId}
          onClick={() => setNavGroupClosed(group.key, !closed, holdsActive ? current : null)}
        >
          <span className="shell-nav__heading-text">{group.heading}</span>
          {closed && holdsActive && <span className="sr-only">{t("Enthält die aktuelle Seite")}</span>}
          {closed && countBadge(members.reduce((sum, area) => sum + countFor(area.counts), 0), false)}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        <div
          className={closed ? "shell-nav__fold" : "shell-nav__fold shell-nav__fold--open"}
          // Schmal stehen alle Gruppen offen. In der Schublade verbirgt die zugeklappte schon `visibility`.
          inert={closed && !narrow}
          onTransitionEnd={onFoldSettled}
        >
          <div className="shell-nav__clip">
            <ul className="shell-nav__list" id={listId}>
              {members.map(renderArea)}
            </ul>
          </div>
        </div>
      </nav>
    )
  }

  return (
    <div className="shell-sidebar">
      <div className="shell-sidebar__content" ref={contentRef}>
        {groups.map(renderGroup)}
      </div>

      {footer && <div className="shell-sidebar__footer">{footer}</div>}
    </div>
  )
}
