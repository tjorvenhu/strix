"use client"

import { createContext, useCallback, useContext, useEffect, useState, type ReactElement, type ReactNode } from "react"
import { usePathname, useRouter } from "next/navigation"
import { ShellFrame, ShellPageSkeleton, ShellSidebarSkeleton } from "../shell/ShellFrame"
import { ToastProvider } from "./Toast"
import { ConfirmProvider } from "./ConfirmDialog"
import { ExitLayer } from "./ExitLayer"
import { FlowLayer } from "./FlowLayer"
import { FoldLayer } from "./FoldLayer"
import { HeadLayer } from "./HeadLayer"
import { fetchOnce } from "./lostAnswer"
import { dropWarm, pageOpened, rememberRequest, takeWarm, warmPage } from "./warmRequests"
import { useT } from "@/lib/i18n/react"

/** Was der Rahmen von einer Sitzung braucht. Weitere Felder legt `SessionData` in `lib/types.ts` fest. */
export interface ToolSession {
  csrfToken?: string
  /** Passwort stimmt, der Code fehlt noch: zurück zur Anmeldung. */
  twoFactorPending?: boolean
}

export interface ToolContextValue<S extends ToolSession> {
  session: S
  /** `fetch` mit CSRF-Token. Für jeden Aufruf an `/api`. */
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>
  /** Die Sitzung neu holen, etwa nach dem Einrichten des zweiten Faktors. */
  reload: () => Promise<void>
}

const ToolContext = createContext<ToolContextValue<ToolSession> | null>(null)

/** Sitzung und `apiFetch` innerhalb von `ToolShell`. `S` ist die Form der Sitzung beim Aufrufer. */
export function useTool<S extends ToolSession>(): ToolContextValue<S> {
  const context = useContext(ToolContext)
  if (!context) throw new Error("useTool gehört innerhalb von ToolShell")
  return context as unknown as ToolContextValue<S>
}

interface ToolShellProps<S extends ToolSession> {
  /** Liefert `{ data: S }` oder einen Fehlerstatus. Vorgabe `/api/auth/me`. */
  sessionUrl?: string
  /** Wohin ohne Sitzung. Vorgabe `/login`. */
  loginPath?: string
  /** Die Seitenleiste, mit Sitzung und Token. */
  sidebar: (context: ToolContextValue<S>) => ReactNode
  /**
   * Statt des Rahmens etwas anderes zeigen, solange es nötig ist (Einrichtung des
   * zweiten Faktors). `null` heißt: der Rahmen.
   */
  gate?: (context: ToolContextValue<S>) => ReactNode | null
  /** Was über dem Rahmen liegt (Suche, Fortschrittsanzeige). */
  after?: ReactNode
  children: ReactNode
}

/**
 * Das Gerüst der Oberfläche: holt die Sitzung, schickt ohne Sitzung
 * zur Anmeldung, stellt `apiFetch` mit CSRF-Token bereit und legt Meldungen
 * (`useToast`) und Bestätigungen (`useConfirm`) um den Rahmen.
 *
 * Solange die Sitzung lädt, steht der Rahmen als Platzhalter da, kein Text.
 */
export function ToolShell<S extends ToolSession>({
  sessionUrl = "/api/auth/me",
  loginPath = "/login",
  sidebar,
  gate,
  after,
  children,
}: ToolShellProps<S>): ReactElement | null {
  const router = useRouter()
  const { t } = useT()
  const [session, setSession] = useState<S | null>(null)
  // Der Token als eigener Zustand: `apiFetch` hängt nur an ihm und nicht an der ganzen
  // Sitzung, sonst entstünde die Funktion bei jeder Aktualisierung neu, und jede Seite,
  // die sie als Abhängigkeit führt, lüde neu.
  const [csrfToken, setCsrfToken] = useState("")
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    const response = await fetch(sessionUrl)
    if (!response.ok) throw new Error("keine Sitzung")
    const body = await response.json()
    const data = body.data as S
    if (data.twoFactorPending) {
      router.push(loginPath)
      return
    }
    setSession(data)
    setCsrfToken(data.csrfToken ?? "")
  }, [sessionUrl, loginPath, router])

  useEffect(() => {
    load()
      .catch(() => router.push(loginPath))
      .finally(() => setLoading(false))
  }, [load, loginPath, router])

  // Beim Rendern und nicht in einem Effekt: die Effekte der Seite laufen vor denen des Rahmens,
  // und genau ihre ersten Anfragen sollen zu dieser Seite zählen.
  const pathname = usePathname()
  pageOpened(pathname)

  const apiFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const reading = !init?.method || init.method.toUpperCase() === "GET"
      if (!reading) dropWarm()
      else if (!init?.signal && !init?.headers) {
        rememberRequest(url)
        const ready = await takeWarm(url)
        if (ready) return ready
      }
      const headers = new Headers(init?.headers)
      if (csrfToken) headers.set("X-CSRF-Token", csrfToken)
      const res = reading ? await fetch(url, { ...init, headers }) : await fetchOnce(url, { ...init, headers })
      // Jede Route antwortet mit JSON. Eine HTML-Seite mit 403 kommt von
      // HAProxy davor, meist von einer Schutzregel. Ohne das
      // hier stand auf jeder Seite nur „Unbekannter Fehler.“
      if (res.status === 403 && (res.headers.get("content-type") ?? "").includes("text/html")) {
        const error = t("HAProxy hat die Anfrage abgewiesen, meist eine Schutzregel. Den Grund nennt das HAProxy-Log unter Logs.")
        return new Response(JSON.stringify({ success: false, error }), {
          status: 403,
          headers: { "content-type": "application/json" },
        })
      }
      return res
    },
    [csrfToken, t]
  )

  useEffect(() => {
    if (!csrfToken) return
    let timer = 0
    const linkOf = (event: Event) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href^='/']") : null
      return link && !link.target ? new URL(link.href).pathname : null
    }
    // Kurz warten: wer nur über das Menü fährt, soll nicht zehn Seiten laden.
    const point = (event: Event) => {
      window.clearTimeout(timer)
      const path = linkOf(event)
      if (path) timer = window.setTimeout(() => warmPage(path, (url) => fetch(url)), 60)
    }
    const press = (event: Event) => {
      const path = linkOf(event)
      if (path) warmPage(path, (url) => fetch(url))
    }
    document.addEventListener("pointerover", point, { passive: true })
    document.addEventListener("focusin", point)
    document.addEventListener("pointerdown", press, { passive: true })
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener("pointerover", point)
      document.removeEventListener("focusin", point)
      document.removeEventListener("pointerdown", press)
    }
  }, [csrfToken])

  const reload = useCallback(async () => {
    await load().catch(() => {})
  }, [load])

  if (loading) {
    return (
      <ShellFrame sidebar={<ShellSidebarSkeleton />}>
        <ShellPageSkeleton />
      </ShellFrame>
    )
  }
  if (!session) return null

  const context: ToolContextValue<S> = { session, apiFetch, reload }
  const gated = gate?.(context) ?? null
  if (gated) return <>{gated}</>

  return (
    <ToolContext.Provider value={context as unknown as ToolContextValue<ToolSession>}>
      {/* Ganz außen, damit auch ein Dialog eine Meldung absetzen kann. */}
      <ToastProvider>
        <ConfirmProvider>
          <ShellFrame sidebar={sidebar(context)} after={after}>
            {children}
          </ShellFrame>
          <ExitLayer />
          <FlowLayer />
          <FoldLayer />
          <HeadLayer />
        </ConfirmProvider>
      </ToastProvider>
    </ToolContext.Provider>
  )
}
