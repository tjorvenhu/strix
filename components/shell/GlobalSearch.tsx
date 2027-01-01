'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Cable, Folder, Globe, Languages, LogOut, MapPin, Monitor, Moon, Network, Plus, Sun, UserRound, type LucideIcon } from 'lucide-react';
import SharedGlobalSearch, { type GlobalSearchGroup, type GlobalSearchItem } from '@/ui/shell/GlobalSearch';
import { changeTheme } from '@/ui/shell/ThemeToggle';
import { useApp } from '@/components/AppShell';
import { openDetail } from '@/components/details';
import { NAV_PAGES } from '@/components/Sidebar';
import { signOut } from '@/components/signOut';
import { useAccountLocale } from '@/components/useAccountLocale';
import { useAllowed, type Action } from '@/components/useAllowed';
import { LOCALE_NAMES, LOCALES } from '@/lib/i18n/locale';
import { useT } from '@/lib/i18n/react';
import { rankSearch, SEARCH_MIN_LENGTH, type SearchGroup, type SearchItem } from '@/lib/search';
import { PAGE_WORDS, SEARCH_ENTRIES } from './searchIndex';

export { openGlobalSearch } from '@/ui/shell/GlobalSearch';

const KIND_ICONS: Record<NonNullable<SearchItem['kind']>, LucideIcon> = { target: Network, stream: Cable, group: Folder, zone: Globe, account: UserRound };

/** Darunter steht das Gesuchte nur in den Suchwörtern, nicht im Titel (`rankSearch`). */
const TITLE_MATCH = 3;
const MAX_ACTIONS = 4;
const MAX_PAGES = 5;
const MAX_SETTINGS = 8;

type Findable = GlobalSearchItem & { words: string };

const IP = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7})$/i;
const EMAIL = /^\S+@\S+\.\S+$/;

/**
 * Die globale Suche: Strg K (oder Cmd K) öffnet eine Palette über Handlungen, Seiten, einzelne Einstellungen
 * und das, was `/api/search` findet: Ziele, Gruppen, Zonen, Konten.
 *
 * Form und Bedienung stehen in `ui/shell/GlobalSearch.tsx`, wonach gesucht wird, in `searchIndex.ts`. Gesucht wird
 * in den Namen der gewählten Sprache und in Suchwörtern beider Sprachen.
 */
export default function GlobalSearch() {
  const { apiFetch, session } = useApp();
  const { t, locale } = useT();
  const router = useRouter();
  const { choose } = useAccountLocale();
  const allowed = useAllowed();
  const { features } = session;

  const visible = useCallback(
    (entry: { feature?: string; needs?: Action }) =>
      (!entry.feature || (features as Record<string, boolean | undefined> | undefined)?.[entry.feature] === true) && (!entry.needs || allowed(entry.needs)),
    [features, allowed]
  );

  const actions = useCallback((): Findable[] => {
    const list: Findable[] = [];
    if (allowed('POST /api/haproxy/services')) {
      list.push({ href: '#ziel', title: t('Ziel anlegen'), icon: Plus, words: 'neu new add create website domain service weiterleitung tcp', run: () => router.push('/reverse-proxy?neu=1') });
    }
    for (const option of LOCALES) {
      if (option !== locale) list.push({ href: `#${option}`, title: t('Sprache: {name}', { name: LOCALE_NAMES[option] }), icon: Languages, words: 'language umstellen switch deutsch englisch german english', run: () => void choose(option) });
    }
    list.push(
      { href: '#dunkel', title: t('Farben: dunkel'), icon: Moon, words: 'dark mode dunkelmodus nachtmodus theme design', run: () => changeTheme('dark') },
      { href: '#hell', title: t('Farben: hell'), icon: Sun, words: 'light mode hellmodus theme design tag', run: () => changeTheme('light') },
      { href: '#system', title: t('Farben: wie das System'), icon: Monitor, words: 'theme automatisch auto dark light', run: () => changeTheme('system') },
      { href: '#abmelden', title: t('Abmelden'), icon: LogOut, words: 'logout sign out ausloggen beenden', run: () => void signOut(apiFetch) }
    );
    return list;
  }, [allowed, apiFetch, choose, locale, router, t]);

  const pages = useCallback(
    (): Findable[] => NAV_PAGES.filter(visible).map(({ title, subtitle, href, icon }) => ({ title: t(title), subtitle: subtitle && t(subtitle), href, icon, words: PAGE_WORDS[href] ?? '' })),
    [visible, t]
  );

  const localGroups = useCallback(
    (query: string): GlobalSearchGroup[] => {
      const best = (rows: Findable[], max: number) =>
        rankSearch(rows, query, ({ title, subtitle, words }) => ({ title, rest: `${subtitle ?? ''} ${words}` })).slice(0, max);
      const group = (label: string, found: ReturnType<typeof best>) => ({ label, items: found.map(({ row }) => row), score: found[0]?.score ?? 0, guessed: found[0]?.guessed === true, weak: (found[0]?.score ?? 0) < TITLE_MATCH });
      const typed = query.trim();
      const direct: GlobalSearchItem[] = [];
      if (IP.test(typed) && allowed('GET /api/haproxy/traffic/detail')) {
        direct.push({ href: '#ip', title: typed, subtitle: t('Zugriffe dieser Adresse'), icon: MapPin, run: () => openDetail({ kind: 'address', value: typed }) });
      } else if (EMAIL.test(typed) && allowed('GET /api/users')) {
        direct.push({ href: '#konto', title: typed, subtitle: t('Konto'), icon: UserRound, run: () => openDetail({ kind: 'account', value: typed }) });
      }
      const settings = SEARCH_ENTRIES.filter(visible).map(({ title, page, href, icon, words }) => ({ title: t(title), subtitle: t(page), href, icon, words }));
      const groups = [
        group(t('Seiten'), best(pages(), MAX_PAGES)),
        group(t('Einstellungen'), best(settings, MAX_SETTINGS)),
        group(t('Aktionen'), best(actions(), MAX_ACTIONS)),
      ];
      // Passt irgendwo etwas wirklich, braucht es die Vermutungen der anderen Bereiche nicht.
      const sure = groups.some(({ items, guessed }) => items.length > 0 && !guessed);
      return [
        { label: t('Einzelheiten'), items: direct },
        // Was am besten passt, steht oben: „Sprache“ meint die Einstellung und nicht die Seite, auf der sie steht.
        ...groups.filter(({ guessed }) => !sure || !guessed).sort((a, b) => b.score - a.score),
      ].filter(({ items }) => items.length > 0);
    },
    [t, visible, allowed, pages, actions]
  );

  const suggestions = useCallback(
    (): GlobalSearchGroup[] => [
      { label: t('Seiten'), items: pages().slice(0, 6) },
      { label: t('Aktionen'), items: actions().slice(0, 4) },
    ],
    [t, pages, actions]
  );

  const search = useCallback(
    async (query: string): Promise<GlobalSearchGroup[]> => {
      const res = await apiFetch(`/api/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      return res.ok && data.success ? (data.data.groups as SearchGroup[]).map(({ label, items }) => ({
        label,
        items: items.map(({ account, kind, ...item }) => ({
          ...item,
          icon: kind && KIND_ICONS[kind],
          ...(account ? { run: () => openDetail({ kind: 'account', value: account }) } : {}),
        })),
      })) : [];
    },
    [apiFetch]
  );

  return (
    <SharedGlobalSearch
      placeholder={t('Seiten, Einstellungen, Domains, Adressen')}
      minLength={SEARCH_MIN_LENGTH}
      localGroups={localGroups}
      suggestions={suggestions}
      search={search}
    />
  );
}
