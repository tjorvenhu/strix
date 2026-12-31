"use client"

import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react"
import { usePathname, useRouter } from "next/navigation"
import { ShellFrame, ShellPageSkeleton, ShellSidebarSkeleton } from "../shell/ShellFrame"
import { ToastProvider } from "./Toast"
import { ConfirmProvider } from "./ConfirmDialog"
import { ExitLayer } from "./ExitLayer"
import { FlowLayer } from "./FlowLayer"
import { FoldLayer } from "./FoldLayer"
import { HeadLayer } from "./HeadLayer"
import { fetchOnce } from "./lostAnswer"
import { loginUrl } from "./returnPath"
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
  /** Zur Anmeldung, weil die Sitzung weg ist. Danach geht es hier weiter. */
  toLogin: () => void
}

const ToolContext = createContext<ToolContextValue<ToolSession> | null>(null)

/** Sitzung und `apiFetch` innerhalb von `ToolShell`. `S` ist die Form der Sitzung beim Aufrufer. */
export function useTool<S extends ToolSession>(): ToolContextValue<S> {
  const context = useContext(ToolContext)
  if (!context) throw new Error("useTool gehört innerhalb von ToolShell")
  return context as unknown as ToolContextValue<S>
}

/** Liefert `{ data: S }` oder einen Fehlerstatus. */
const SESSION_URL = "/api/auth/me"
const LOGIN_PATH = "/login"
/** Wohin nach der Anmeldung, wenn niemand woanders war. */
const HOME_PATH = "/dashboard"

/** Die Seiten der Leiste kommen vorab: ab wann nach dem Öffnen, und mit welchem Abstand. */
const AHEAD_AFTER_MS = 1_500
const AHEAD_STEP_MS = 300

const subscribeNever = () => () => {}

/** Ob schon im Browser gerendert wird. Das HTML vom Server und der erste Durchgang müssen gleich sein. */
function useMounted(): boolean {
  return useSyncExternalStore(subscribeNever, () => true, () => false)
}

function currentLoginUrl(): string {
  return loginUrl(LOGIN_PATH, window.location.pathname + window.location.search, HOME_PATH)
}

interface ToolShellProps<S extends ToolSession> {
  /**
   * Die Sitzung, vom Server schon mit der Seite geliefert. `null`: nicht angemeldet. `undefined`:
   * unbekannt, dann fragt der Rahmen selbst.
   */
  initialSession?: S | null
  /** Die Seitenleiste, mit Sitzung und Token. */
  sidebar: (context: ToolContextValue<S>) => ReactNode
  /** Was über dem Rahmen liegt (Suche, Fortschrittsanzeige). */
  after?: ReactNode
  children: ReactNode
}

/**
 * Das Gerüst der Oberfläche: schickt ohne Sitzung zur Anmeldung, stellt `apiFetch` mit CSRF-Token
 * bereit und legt Meldungen (`useToast`) und Bestätigungen (`useConfirm`) um den Rahmen.
 *
 * Bis zum ersten Durchgang im Browser steht der Rahmen als Platzhalter da: er und die Seiten lesen
 * beim Rendern aus `window`. Die Sitzung kam da schon mit, die Seite fragt also gleich ihre Daten.
 */
export function ToolShell<S extends ToolSession>({
  initialSession,
  sidebar,
  after,
  children,
}: ToolShellProps<S>): ReactElement | null {
  const router = useRouter()
  const { t } = useT()
  const mounted = useMounted()
  const [session, setSession] = useState<S | null>(initialSession?.twoFactorPending ? null : (initialSession ?? null))
  // Der Token als eigener Zustand: `apiFetch` hängt nur an ihm und nicht an der ganzen
  // Sitzung, sonst entstünde die Funktion bei jeder Aktualisierung neu, und jede Seite,
  // die sie als Abhängigkeit führt, lüde neu.
  const [csrfToken, setCsrfToken] = useState(initialSession?.csrfToken ?? "")

  const load = useCallback(async () => {
    const response = await fetch(SESSION_URL)
    if (!response.ok) throw new Error("keine Sitzung")
    const data = (await response.json()).data as S
    if (data.twoFactorPending) throw new Error("der Code fehlt noch")
    setSession(data)
    setCsrfToken(data.csrfToken ?? "")
  }, [])

  // Ganz neu laden: was der Browser an Seiten und Antworten der alten Sitzung hält, ist damit weg.
  const toLogin = useCallback(() => window.location.replace(currentLoginUrl()), [])

  // Nur beim Einhängen: was der Server später mitschickt, ändert an der laufenden Sitzung nichts.
  const [known] = useState(initialSession)
  useEffect(() => {
    if (known && !known.twoFactorPending) return
    if (known === undefined) load().catch(toLogin)
    else toLogin()
  }, [known, load, toLogin])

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
      // Jede Route antwortet mit JSON. Eine HTML-Seite mit 403 kommt von HAProxy davor, meist von
      // einer Schutzregel, und ohne diesen Satz läse man nur „Unbekannter Fehler.“
      if (res.status === 403 && (res.headers.get("content-type") ?? "").includes("text/html")) {
        const error = t("HAProxy hat die Anfrage abgewiesen, meist eine Schutzregel. Den Grund nennt das HAProxy-Log unter Logs.")
        return new Response(JSON.stringify({ success: false, error }), {
          status: 403,
          headers: { "content-type": "application/json" },
        })
      }
      // Darf das Konto es nicht mehr, wurde seine Rolle eben geändert: dann stimmen auch die Knöpfe nicht.
      if (res.status === 403) load().catch(() => {})
      return res
    },
    [csrfToken, load, t]
  )

  useEffect(() => {
    if (!csrfToken) return
    let timer = 0
    const linkOf = (event: Event) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href^='/']") : null
      return link && !link.target && !link.pathname.startsWith("/api/") ? new URL(link.href) : null
    }
    // Zwei Dinge fehlen für den Wechsel: die Seite selbst und ihre Daten. `full`, weil Next von einer
    // dynamischen Seite sonst nichts vorab holt: hier ist jede dynamisch (das Layout liest Cookies).
    const warm = (link: URL) => {
      router.prefetch(link.pathname + link.search, { kind: "full" })
      warmPage(link.pathname, (url) => fetch(url))
    }
    // Kurz warten: wer nur über das Menü fährt, soll nicht zehn Seiten laden.
    const point = (event: Event) => {
      window.clearTimeout(timer)
      const link = linkOf(event)
      if (link) timer = window.setTimeout(() => warm(link), 60)
    }
    const press = (event: Event) => {
      const link = linkOf(event)
      if (link) warm(link)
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
  }, [csrfToken, router])

  // Steht die offene Seite, kommen die übrigen der Leiste nacheinander nach: Programm und Gerüst, ohne
  // Daten. Next behält sie fünf Minuten, danach holt sie das Zeigen auf den Link wieder.
  const ready = mounted && session !== null
  useEffect(() => {
    if (!ready || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
    let queue: string[] | null = null
    let timer = window.setTimeout(function next() {
      queue ??= [...document.querySelectorAll<HTMLAnchorElement>(".shell-nav a[href^='/']")].map((link) => link.pathname)
      const path = queue.shift()
      if (!path) return
      if (path !== window.location.pathname) router.prefetch(path, { kind: "full" })
      timer = window.setTimeout(next, AHEAD_STEP_MS)
    }, AHEAD_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [ready, router])

  const reload = useCallback(async () => {
    await load().catch(() => {})
  }, [load])

  if (!mounted || !session) {
    return (
      <ShellFrame sidebar={<ShellSidebarSkeleton />}>
        <ShellPageSkeleton />
      </ShellFrame>
    )
  }

  const context: ToolContextValue<S> = { session, apiFetch, reload, toLogin }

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
