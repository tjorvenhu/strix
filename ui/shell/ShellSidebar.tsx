"use client"

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react"
import Link from "../tool/Link"
import { ChevronsLeft, Menu, Search, X } from "lucide-react"
import { Logo } from "../primitives/Logo"
import { useT } from "@/lib/i18n/react"
import { ShellSidebarPanel, type ShellSidebarPanelProps } from "./ShellSidebarPanel"
import { ThemeToggle } from "./ThemeToggle"

export type { ShellNavArea, ShellNavGroup } from "./ShellSidebarPanel"

type Props = Omit<ShellSidebarPanelProps, "footer" | "narrow"> & {
  /** Das Logo in der Kopfzeile. Vorgabe: das eingestellte. */
  logo?: ReactNode
  /** Öffnet die Suche in einem Dialog. Zeigt das Feld „Suchen". */
  onSearch?: () => void
  /** Zustände in der Kopfzeile (`ShellStatus`). */
  status?: ReactNode
  /** Rechts in der Kopfzeile, nach dem Umschalter der Farben: das Profil. */
  profile?: ReactNode
  /** Klein am Fuß der Leiste, etwa die Fassung. */
  version?: string
}

const NARROW_KEY = "strix-nav-narrow"

function readNarrow(): boolean {
  try {
    return window.localStorage.getItem(NARROW_KEY) === "1"
  } catch {
    return false
  }
}

/**
 * Kopfzeile und Seitenleiste des App-Rahmens.
 *
 * Die Kopfzeile geht über die ganze Breite: Menü-Knopf, Logo, Suche, Zustände,
 * Farben, Profil. Ab 1024 px macht der Knopf die Leiste schmal (nur Symbole, der
 * Name als Tooltip), darunter öffnet er sie als Schublade. Gemerkt wird das je
 * Browser. Die Hülle entsteht erst im Browser, nach der Sitzung (`ToolShell`):
 * deshalb darf der erste Stand aus dem Speicher kommen.
 *
 * Der Inhalt der Leiste kommt aus `ShellSidebarPanel`.
 */
export function ShellSidebar({ onSearch, logo, status, profile, version, ...panel }: Props) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [narrow, setNarrow] = useState(readNarrow)

  useEffect(() => {
    if (!open) return
    document.body.style.overflow = "hidden"
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.body.style.overflow = ""
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  // Der Inhalt steht nach dem Wechsel schon in seiner neuen Breite. Zu sehen ist er zuerst noch an
  // der alten Stelle, auch mitten in der vorigen Bewegung, und gleitet von dort an die neue.
  const contentLeft = useRef<number | null>(null)
  useLayoutEffect(() => {
    const content = document.querySelector<HTMLElement>(".app-shell__panel")
    if (!content) return
    const before = contentLeft.current
    contentLeft.current = content.offsetLeft
    if (before === null || before === content.offsetLeft) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const moving = new DOMMatrixReadOnly(getComputedStyle(content).transform).m41
    content.getAnimations().forEach((animation) => animation.cancel())
    content.animate(
      [{ transform: `translateX(${before - content.offsetLeft + moving}px)` }, { transform: "none" }],
      { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    )
  }, [narrow])

  function toggleNarrow() {
    const next = !narrow
    setNarrow(next)
    try {
      window.localStorage.setItem(NARROW_KEY, next ? "1" : "0")
    } catch {
      // Ohne Speicher gilt es bis zum Neuladen.
    }
  }

  // Ein Klick auf einen Link schließt die Schublade. Kein Effekt auf `pathname`:
  // der liefe erst nach dem Seitenwechsel und setzte Zustand im Effekt.
  function closeOnLink(event: MouseEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest("a")) setOpen(false)
  }

  const narrowLabel = narrow ? t("Leiste ausklappen") : t("Leiste einklappen")

  return (
    <>
      <header className="shell-topbar">
        <button
          type="button"
          className="shell-icon-btn shell-topbar__drawer"
          aria-label={open ? t("Navigation schließen") : t("Navigation öffnen")}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
        <button
          type="button"
          className="shell-icon-btn shell-topbar__narrow"
          aria-label={narrowLabel}
          aria-expanded={!narrow}
          onClick={toggleNarrow}
        >
          <Menu size={20} />
        </button>
        <Link href={panel.root} className="shell-topbar__logo">
          {logo ?? <Logo width={104} />}
        </Link>
        {onSearch && (
          <button type="button" className="shell-search" aria-label={t("Suche öffnen")} onClick={onSearch}>
            <Search size={16} aria-hidden="true" />
            <span className="shell-search__label">{t("Suchen")}</span>
            <kbd className="shell-search__kbd">{t("Strg K")}</kbd>
          </button>
        )}
        <div className="shell-topbar__end">
          {status && <div className="shell-topbar__status">{status}</div>}
          <ThemeToggle />
          {profile}
        </div>
      </header>

      <div
        className={open ? "shell-overlay shell-overlay--open" : "shell-overlay"}
        aria-hidden="true"
        onClick={() => setOpen(false)}
      />

      <aside
        className={["app-shell__sidebar", open ? "app-shell__sidebar--open" : "", narrow ? "app-shell__sidebar--narrow" : ""].join(" ")}
        aria-label={t("Seitenleiste")}
        onClick={closeOnLink}
      >
        <ShellSidebarPanel
          {...panel}
          narrow={narrow}
          footer={
            <>
              {version && <span className="shell-sidebar__version">{version}</span>}
              <button
                type="button"
                className="shell-icon-btn shell-sidebar__collapse"
                aria-label={narrowLabel}
                aria-expanded={!narrow}
                onClick={toggleNarrow}
              >
                <ChevronsLeft size={16} />
              </button>
            </>
          }
        />
      </aside>
    </>
  )
}

/** Ein Zustand in der Kopfzeile: Punkt, Name, Wert. `unknown` ist grau, nicht grün. */
export function ShellStatus({ tone, label, value }: { tone: "ok" | "warning" | "danger" | "unknown"; label: string; value: string }) {
  return (
    <span className="shell-status">
      <span className={`shell-status__dot shell-status__dot--${tone}`} aria-hidden="true" />
      {label}
      <span className="shell-status__value">{value}</span>
    </span>
  )
}
