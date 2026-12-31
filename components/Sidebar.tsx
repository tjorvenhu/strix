'use client';

import Link from '@/ui/tool/Link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, Network, Activity, ShieldCheck, ScrollText, ClipboardList, Globe, SlidersHorizontal,
  Plug, Shield, PackageCheck, DatabaseBackup, Bell, Settings, Users, UserCog, FileWarning, Palette, ArrowLeftRight, Lock, DoorOpen, MapPinned, type LucideIcon,
} from 'lucide-react';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import LanguageMenu from '@/components/LanguageMenu';
import { useAllowed, type Action } from '@/components/useAllowed';
import { subscribeRunFinished } from '@/components/runs/runs';
import { signOut } from '@/components/signOut';
import { usePolling } from '@/components/usePolling';
import { ShellSidebar, ShellStatus, type ShellNavArea, type ShellNavGroup } from '@/ui/shell/ShellSidebar';
import { ShellProfileMenu } from '@/ui/shell/ShellProfileMenu';
import { msgid } from '@/lib/i18n/translate';
import { useT } from '@/lib/i18n/react';

/** Die Zähler aus `/api/nav-counts`. */
type NavCount = 'updates';

/** Was eine Seite voraussetzt: eine der Enterprise-Funktionen (`lib/enterprise.ts`)
 *  oder dass Experimentelles eingeschaltet ist (`lib/haproxy/experimental.ts`). */
export type NavFeature = 'sync' | 'branding' | 'experimental';

/** Was `/api/nav-counts` liefert. `null` heißt unbekannt, nicht „steht". */
interface NavState {
  updates?: number;
  proxy?: { running: boolean | null };
  version?: string | null;
}

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Was ihre Seite zuerst liest. Wer das nicht darf, sieht den Eintrag nicht. */
  needs?: Action;
  /** Nur zu sehen, wenn die Installation das mitbringt (`SessionData.features`). */
  feature?: NavFeature;
  badge?: NavCount;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

/**
 * Die Gliederung der Leiste. Aus ihr kommen auch der Titel im Browser
 * (`activeArea`) und die Seiten der globalen Suche (`NAV_PAGES`): ein neuer
 * Eintrag bringt beides mit.
 *
 * Die Namen bleiben deutsch (`msgid`) und werden erst beim Zeigen übersetzt,
 * damit Titel, Suche und Leiste denselben Schlüssel benutzen.
 */
const NAV_SECTIONS: NavSection[] = [
  {
    title: msgid('Übersicht'),
    items: [{ label: msgid('Übersicht'), href: '/dashboard', needs: 'GET /api/system', icon: LayoutDashboard }],
  },
  {
    // Was durch den Proxy geht: einrichten und zusehen.
    title: msgid('Verkehr'),
    items: [
      { label: msgid('Ziele'), href: '/reverse-proxy', needs: 'GET /api/haproxy/services', icon: Network },
      { label: msgid('Zertifikate'), href: '/reverse-proxy/zertifikate', needs: 'GET /api/haproxy/certificates', icon: ShieldCheck },
      { label: msgid('DNS'), href: '/dns', needs: 'GET /api/dns/zones', icon: Globe },
      { label: msgid('Fehlerseiten'), href: '/reverse-proxy/fehlerseiten', needs: 'GET /api/haproxy/error-pages', icon: FileWarning },
      { label: msgid('Statistik'), href: '/reverse-proxy/statistiken', needs: 'GET /api/haproxy/stats', icon: Activity },
      { label: msgid('Logs'), href: '/reverse-proxy/logs', needs: 'GET /api/haproxy/log', icon: ScrollText },
    ],
  },
  {
    // Wer und was abgewiesen wird.
    title: msgid('Sicherheit'),
    items: [
      { label: msgid('Zugriff'), href: '/zugriff', needs: 'GET /api/haproxy/settings', icon: Lock },
      { label: msgid('Captive Portal'), href: '/captive-portal', needs: 'GET /api/haproxy/portal', icon: DoorOpen },
      { label: msgid('Besucher'), href: '/besucher', needs: 'GET /api/haproxy/origins', icon: MapPinned },
      { label: msgid('Schutzregeln'), href: '/reverse-proxy/schutz', needs: 'GET /api/haproxy/shield', icon: Shield, feature: 'experimental' },
    ],
  },
  {
    // Was im Alltag anfällt: aktuell halten, sichern, nachsehen.
    title: msgid('Betrieb'),
    items: [
      { label: msgid('Updates'), href: '/updates', needs: 'GET /api/updates', icon: PackageCheck, badge: 'updates' },
      { label: msgid('Sicherung'), href: '/backup', needs: 'GET /api/backup', icon: DatabaseBackup },
      { label: msgid('Abgleich'), href: '/abgleich', needs: 'GET /api/sync', icon: ArrowLeftRight, feature: 'sync' },
      { label: msgid('Audit-Log'), href: '/protokoll', needs: 'GET /api/audit', icon: ClipboardList },
      { label: msgid('Benachrichtigungen'), href: '/notifications', needs: 'GET /api/notifications/channels', icon: Bell },
    ],
  },
  {
    // Was man einmal einstellt.
    title: msgid('Einstellungen'),
    items: [
      { label: msgid('Allgemein'), href: '/system', needs: 'GET /api/settings', icon: Settings },
      { label: msgid('HAProxy'), href: '/reverse-proxy/einstellungen', needs: 'GET /api/haproxy/settings', icon: SlidersHorizontal },
      { label: msgid('Benutzer'), href: '/users', needs: 'GET /api/users', icon: Users },
      { label: msgid('API und MCP'), href: '/reverse-proxy/api', needs: 'GET /api/settings/service-tokens', icon: Plug },
      { label: msgid('Darstellung'), href: '/system/darstellung', needs: 'GET /api/branding', icon: Palette, feature: 'branding' },
    ],
  },
];

/**
 * Das eigene Konto steht nicht in der Seitenleiste, sondern im Menü unter dem
 * Benutzer: es gehört zur Person, nicht zum System. Suche und Browsertitel
 * kennen es trotzdem.
 */
const ACCOUNT_PAGE: NavItem = { label: msgid('Konto'), href: '/konto', icon: UserCog };

/**
 * Jede Seite der Navigation als Suchtreffer, mit ihrem Bereich als Nebenzeile.
 * Speist die Gruppe „Seiten" der globalen Suche.
 */
export const NAV_PAGES: { title: string; subtitle?: string; href: string; icon: LucideIcon; feature?: NavFeature; needs?: Action }[] = [
  ...NAV_SECTIONS.flatMap((section) =>
    section.items.map((item) => ({
      title: item.label,
      // „Übersicht" unter „Übersicht" sagt nichts.
      subtitle: section.title === item.label ? undefined : section.title,
      href: item.href,
      icon: item.icon,
      ...(item.feature ? { feature: item.feature } : {}),
      needs: item.needs,
    }))
  ),
  { title: ACCOUNT_PAGE.label, href: ACCOUNT_PAGE.href, icon: ACCOUNT_PAGE.icon },
];

/**
 * Die Seite, die im Browsertitel steht.
 *
 * Der längste passende Eintrag gewinnt, über alle Bereiche hinweg:
 * `/reverse-proxy/api` gehört zu „API und MCP" und nicht zu „Ziele", obwohl
 * `/reverse-proxy` ein Präfix davon ist. Was keinen eigenen Eintrag hat (der Import),
 * fällt auf „Ziele".
 */
export function activeArea(pathname: string): string | null {
  return activeItem(pathname)?.label ?? null;
}

/** Seiten ohne eigenen Eintrag, die mehr verlangen als der, zu dem sie gehören. */
const EXTRA_NEEDS: Record<string, Action> = {
  '/reverse-proxy/import': 'POST /api/haproxy/import',
  '/reverse-proxy/uebernahme': 'GET /api/haproxy/takeover',
};

export function pageNeeds(pathname: string): Action | undefined {
  return EXTRA_NEEDS[pathname] ?? activeItem(pathname)?.needs;
}

function activeItem(pathname: string): NavItem | null {
  let best: NavItem | null = null;
  for (const item of [...NAV_SECTIONS.flatMap((section) => section.items), ACCOUNT_PAGE]) {
    const matches = pathname === item.href || pathname.startsWith(`${item.href}/`);
    if (matches && (!best || item.href.length > best.href.length)) best = item;
  }
  return best;
}

/** Schlüssel, der auch als Teil einer HTML-Kennung taugt. */
function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/** Aus den Bereichen wird die Gliederung für `ShellSidebar`: je Bereich eine Gruppe mit Überschrift. */
function buildNavigation(
  t: (text: string) => string,
  features: Partial<Record<NavFeature, boolean>>,
  allowed: (action: Action) => boolean
): { groups: ShellNavGroup[]; areas: ShellNavArea[] } {
  const groups: ShellNavGroup[] = [];
  const areas: ShellNavArea[] = [];

  for (const section of NAV_SECTIONS) {
    const items = section.items.filter((item) => (!item.feature || features[item.feature]) && (!item.needs || allowed(item.needs)));
    if (items.length === 0) continue;
    const group = `gruppe${slug(section.title)}`;
    groups.push({
      key: group,
      // Über der einzelnen „Übersicht" ordnet eine Überschrift nichts.
      heading: groups.length === 0 ? undefined : t(section.title),
      label: t(section.title),
    });
    for (const item of items) {
      areas.push({
        key: `seite${slug(item.href)}`,
        href: item.href,
        label: t(item.label),
        icon: item.icon,
        group,
        ...(item.badge ? { counts: [item.badge] } : {}),
      });
    }
  }
  return { groups, areas };
}

/** Der Zustand von HAProxy steht auf jeder Seite, auch auf einer, die den ganzen Tag offen ist. */
const STATE_POLL_MS = 20_000;

interface SidebarProps {
  userName: string;
  userEmail: string;
  /** `apiFetch` aus der Hülle: setzt den CSRF-Token, den das Abmelden braucht. */
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** Öffnet die globale Suche. Zeigt den Knopf „Suchen". */
  onSearch?: () => void;
  /** Was die Installation mitbringt. Fehlt etwas, fehlt sein Eintrag. */
  features?: Partial<Record<NavFeature, boolean>>;
}

/**
 * Die Seitenleiste. Aufbau, Verhalten und Aussehen stehen in
 * `ui/shell/ShellSidebar.tsx`. Hier steht nur, was Strix hereingibt: Gliederung,
 * Zähler, Logo und Abmelden.
 */
export default function Sidebar({ userName, userEmail, apiFetch, onSearch, features = {} }: SidebarProps) {
  const pathname = usePathname();
  const { t } = useT();
  const { sync, branding, experimental } = features;
  const allowed = useAllowed();
  const navigation = useMemo(
    () => buildNavigation(t, { sync, branding, experimental }, allowed),
    [t, sync, branding, experimental, allowed]
  );
  const [state, setState] = useState<NavState>({});

  // Seitenwechsel, Takt und Läufe können sich überholen: es zählt die Antwort auf die letzte Anfrage.
  const requestId = useRef(0);
  const loadState = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const res = await apiFetch('/api/nav-counts');
      const body = await res.json();
      if (id === requestId.current && res.ok && body.success && body.data) setState(body.data);
    } catch {
      // Der letzte Stand bleibt stehen.
    }
  }, [apiFetch]);
  useEffect(() => {
    // `loadState` setzt den Zustand erst nach dem Laden.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadState();
  }, [loadState, pathname]);
  usePolling(loadState, STATE_POLL_MS);
  useEffect(() => subscribeRunFinished(() => void loadState()), [loadState]);

  const running = (value: boolean | null | undefined) =>
    value == null
      ? { tone: 'unknown' as const, value: t('unbekannt') }
      : value
        ? { tone: 'ok' as const, value: t('läuft') }
        : { tone: 'danger' as const, value: t('steht') };

  return (
    <ShellSidebar
      root="/dashboard"
      areas={navigation.areas}
      groups={navigation.groups}
      counts={[{ key: 'updates', count: state.updates ?? 0 }]}
      onSearch={onSearch}
      version={state.version ? `Strix ${state.version}` : undefined}
      status={
        state.proxy && <ShellStatus label="HAProxy" {...running(state.proxy.running)} />
      }
      profile={
        <>
          <LanguageMenu />
          <ShellProfileMenu name={userName} email={userEmail} onLogout={() => signOut(apiFetch)}>
          {(close) => (
            <Link
              href={ACCOUNT_PAGE.href}
              role="menuitem"
              className="shell-menu__item"
              aria-current={pathname === ACCOUNT_PAGE.href ? 'page' : undefined}
              onClick={close}
            >
              <UserCog size={16} aria-hidden="true" />
              {t(ACCOUNT_PAGE.label)}
            </Link>
          )}
          </ShellProfileMenu>
        </>
      }
    />
  );
}
