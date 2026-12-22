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
      onClick={() => {
        applyTheme(next)
        listeners.forEach((listener) => listener())
      }}
    >
      <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
    </button>
  )
}
