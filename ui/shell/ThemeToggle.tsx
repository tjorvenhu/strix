"use client"

import { useSyncExternalStore } from "react"
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react"
import { applyTheme, currentTheme, type Theme } from "@/lib/theme"
import { msgid } from "@/lib/i18n/translate"
import { useT } from "@/lib/i18n/react"

const ORDER: Record<Theme, { next: Theme; icon: LucideIcon; label: string }> = {
  system: { next: "light", icon: Monitor, label: msgid("Farben: wie das System") },
  light: { next: "dark", icon: Sun, label: msgid("Farben: hell") },
  dark: { next: "system", icon: Moon, label: msgid("Farben: dunkel") },
}

const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Auch für die Suche, die ohne diesen Knopf umschaltet. */
export function changeTheme(next: Theme) {
  applyTheme(next)
  listeners.forEach((listener) => listener())
}

/** Die neue Fassung wächst als Kreis aus dem Knopf. Ohne View Transitions wechselt sie sofort. */
function reveal(button: HTMLElement, next: Theme) {
  if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    changeTheme(next)
    return
  }
  const box = button.getBoundingClientRect()
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  void document
    .startViewTransition(() => changeTheme(next))
    .ready.then(() =>
      document.documentElement.animate(
        { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)", pseudoElement: "::view-transition-new(root)" },
      ),
    )
    .catch(() => undefined)
}

/** Schaltet reihum: System, hell, dunkel. Der Stand ist `data-theme` am `<html>`. */
export function ThemeToggle() {
  const { t } = useT()
  const theme = useSyncExternalStore<Theme>(subscribe, currentTheme, () => "system")
  const { next, icon: Icon, label } = ORDER[theme]
  return (
    <button
      type="button"
      className="shell-icon-btn"
      aria-label={t(label)}
      data-tooltip={t(label)}
      onClick={(event) => reveal(event.currentTarget, next)}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  )
}
