'use client';

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { targetHref } from '@/lib/haproxy/target-links';
import { lastKept, useKeep } from '@/ui/tool/useKept';
import Link from '@/ui/tool/Link';
import { useSearchParams } from 'next/navigation';
import {
  Ellipsis, FileInput, FolderMinus, FolderPlus, Info, LayoutGrid, List, Loader2, Network, RefreshCw, Search, X, PackageOpen,
} from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { useConfirm } from '@/components/ConfirmDialog';
import { EntityGrid } from '@/components/EntityCard';
import ErrorNote from '@/components/ErrorNote';
import { errorText } from '@/components/errorText';
import Select from '@/components/Select';
import Skeleton, { SkeletonButton, SkeletonCards, SkeletonKpis, SkeletonTable } from '@/components/Skeleton';
import { useToast } from '@/components/Toast';
import { usePolling } from '@/components/usePolling';
import NewTargetButton from '@/components/reverse-proxy/NewTargetButton';
import { isQueued, placeholderRuns } from '@/components/reverse-proxy/pendingRuns';
import { PendingCard } from '@/components/reverse-proxy/TargetCard';
import TargetCards from '@/components/reverse-proxy/TargetCards';
import { TARGET_KIND_LABELS, TARGET_KINDS, type TargetKind } from '@/components/reverse-proxy/TargetKindDialog';
import {
  countTargets, matchesQuery, matchesState, TARGET_GROUPINGS, TARGET_SORTS, targetRows, targetSections,
  type StateFilter, type TargetGrouping, type TargetOrder, type TargetSort,
} from '@/components/reverse-proxy/targetList';
import TargetSummary from '@/components/reverse-proxy/TargetSummary';
import TargetTable from '@/components/reverse-proxy/TargetTable';
import TrialNotice from '@/components/reverse-proxy/TrialNotice';
import {
  scopePageFor, servicesInScope, streamsInScope, unmanagedCount, visibleGroups, writableGroups, type ProxyRow, type ScopePage,
} from '@/components/reverse-proxy/types';
import { useTargetActions } from '@/components/reverse-proxy/useTargetActions';
import { startRun, subscribeRunFinished } from '@/components/runs/runs';
import { scopeLabel, scopeSlug, validateScopeName } from '@/lib/haproxy/config';
import type { TargetTrafficView } from '@/lib/haproxy/target-traffic';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { ShellMenu } from '@/ui/shell/ShellMenu';
import { Overlay } from '@/ui/tool/Overlay';
import SearchField from '@/ui/tool/SearchField';
import Segmented from '@/ui/tool/Segmented';

/**
 * Die Seite „Ziele“: alle Ziele aller Gruppen, als Karten oder als Liste.
 *
 * Oben stehen vier Kennzahlen, jede ist der Filter für das, was sie zählt. Die Liste sagt, wohin
 * eine Domain zeigt, wie es ihrem Ziel geht und was darüber läuft. Anlegen und Ändern geht gleich
 * hier (`useTargetActions`).
 *
 * Eine Gruppe ist ein Filter und keine eigene Seite: sie steht in der Adresse (`?gruppe=`), damit
 * Neuladen, Zurück und Lesezeichen sie behalten. Von Gruppen ist erst die Rede, wenn jemand eine
 * angelegt hat (`visibleGroups`). Die erste legt „Ziel anlegen“ mit an (`useTargetActions`).
 *
 * Gelesen wird bei jedem Aufruf direkt aus `/etc/haproxy/haproxy.cfg`; es gibt
 * keine Collection dahinter, siehe docs/reverse-proxy.md.
 */

/** Zwanzig Sekunden: ob ein Ziel antwortet, ändert sich im Sekundentakt, und danach sieht man hier. */
const POLL_MS = 20_000;
/** Der Sammler schreibt jede Minute. */
const TRAFFIC_POLL_MS = 60_000;

const VIEW_KEY = 'strix.targets.view';
const ORDER_KEY = 'strix.targets.order';
const GROUPING_KEY = 'strix.targets.grouping';
const NEW_GROUP = '+';

const SORT_LABELS: Record<TargetSort, string> = {
  name: msgid('Nach Domain'),
  requests: msgid('Meiste Anfragen'),
  response: msgid('Langsamste zuerst'),
  errors: msgid('Meiste Fehler'),
};

/** Andersherum sortiert, über den Kopf der Spalte: die Auswahl nennt dann, was wirklich gilt. */
const REVERSED_LABELS: Record<TargetSort, string> = {
  name: msgid('Nach Domain, Z bis A'),
  requests: msgid('Wenigste Anfragen'),
  response: msgid('Schnellste zuerst'),
  errors: msgid('Wenigste Fehler'),
};

const GROUPING_LABELS: Record<TargetGrouping, string> = {
  access: msgid('Gesperrte getrennt'),
  group: msgid('Nach Gruppe getrennt'),
  none: msgid('Nicht getrennt'),
};

function remember(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Dann gilt die Wahl bis zum Neuladen.
  }
}

interface ScopeRun {
  name: string;
  runId: string;
  action: 'add' | 'remove';
}

/** Die Gruppe in der Adresse. `useSearchParams` folgt `history`, ohne den Server zu fragen. */
function showGroup(slug: string | null, how: 'push' | 'replace' = 'push') {
  const path = slug ? `/reverse-proxy?gruppe=${encodeURIComponent(slug)}` : '/reverse-proxy';
  if (how === 'push') window.history.pushState(null, '', path);
  else window.history.replaceState(null, '', path);
}

export default function ReverseProxyPage() {
  return (
    <Suspense fallback={null}>
      <TargetsView />
    </Suspense>
  );
}

function TargetsView() {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t, plural, rich } = useT();
  const allowed = useAllowed();
  const manageGroups = allowed('POST /api/haproxy/scopes');
  const searchParams = useSearchParams();
  const wantedGroup = searchParams.get('gruppe');
  const wantedTarget = searchParams.get('dienst');

  const [proxies, setProxies] = useState<ProxyRow[]>(() => lastKept('targets') ?? []);
  useKeep('targets', proxies);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [traffic, setTraffic] = useState<TargetTrafficView | null>(() => lastKept('target-traffic') ?? null);
  useKeep('target-traffic', traffic);

  const [query, setQuery] = useState('');
  // `?zustand=gestoert`: die Kennzahl der Übersicht führt gleich zu dem, was sie zählt.
  const [state, setState] = useState<StateFilter>(searchParams.get('zustand') === 'gestoert' ? 'trouble' : 'all');
  const [kind, setKind] = useState<TargetKind | ''>('');
  const [order, setOrder] = useState<TargetOrder>({ by: 'name', reversed: false });
  const [grouping, setGrouping] = useState<TargetGrouping>('access');
  const [view, setView] = useState<'list' | 'cards'>('cards');

  /** Der Dialog für eine neue Gruppe. `null` heißt: zu. */
  const [newScope, setNewScope] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');

  /** Die Gruppe, die gerade entsteht oder verschwindet. */
  const [pendingScope, setPendingScope] = useState<ScopeRun | null>(null);

  // Vor dem ersten Bild: sonst stünden kurz Karten da, wo jemand die Liste gewählt hat.
  useLayoutEffect(() => {
    try {
      if (window.localStorage.getItem(VIEW_KEY) === 'list') setView('list');
      const parted = window.localStorage.getItem(GROUPING_KEY) as TargetGrouping;
      if (TARGET_GROUPINGS.includes(parted)) setGrouping(parted);
      const [by, direction] = (window.localStorage.getItem(ORDER_KEY) ?? '').split(' ');
      if (TARGET_SORTS.includes(by as TargetSort)) setOrder({ by: by as TargetSort, reversed: direction === 'reversed' });
    } catch {
      // Ohne Speicher gilt die Vorgabe.
    }
  }, []);

  function pickView(next: 'list' | 'cards') {
    setView(next);
    remember(VIEW_KEY, next);
  }

  function pickOrder(next: TargetOrder) {
    setOrder(next);
    remember(ORDER_KEY, `${next.by} ${next.reversed ? 'reversed' : ''}`.trim());
  }

  function pickGrouping(next: TargetGrouping) {
    setGrouping(next);
    remember(GROUPING_KEY, next);
  }

  // Stille Variante, sonst blitzt bei jedem Poll-Takt der Ladebildschirm auf.
  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const res = await apiFetch('/api/haproxy/services');
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error);
        setProxies(data.data);
        setError('');
      } catch {
        setError(t('Die Reverse-Proxy-Ziele konnten nicht geladen werden.'));
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, t]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Fehlen die Zahlen, bleibt die Liste ohne sie: wohin eine Domain zeigt, steht trotzdem da.
  const loadTraffic = useCallback(async () => {
    try {
      const res = await apiFetch('/api/haproxy/stats/targets');
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error);
      setTraffic(data.data as TargetTrafficView);
    } catch {
      // Die letzten Zahlen bleiben stehen.
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadTraffic();
  }, [loadTraffic]);

  const opened = useTargetActions(proxies, load);
  // Solange der Stand vom letzten Mal dasteht, öffnet sich ein Ziel erst mit der neuen Antwort (`?dienst=`):
  // Speichern schriebe sonst alte Werte zurück.
  const onceFresh = (id: string) => window.history.replaceState(null, '', targetHref(id));
  const actions: typeof opened = loading
    ? { ...opened, edit: (_proxy, service) => onceFresh(service.id), editStream: (_proxy, stream) => onceFresh(stream.id) }
    : opened;

  // `?neu=1`: der Knopf „Ziel anlegen“ auf der Übersicht. Aus der Adresse genommen, sonst öffnet ein
  // Neuladen das Fenster noch einmal. Ohne Gruppe legt der Knopf im Kopf die erste an.
  const wanted = useRef(false);
  useEffect(() => {
    if (loading) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('neu')) {
      // Die Suche schickt auch jemanden her, der schon hier ist.
      wanted.current = false;
      return;
    }
    if (wanted.current) return;
    wanted.current = true;
    window.history.replaceState(window.history.state, '', url.pathname);
    const open = writableGroups(proxies);
    if (open.length > 0 && allowed('POST /api/haproxy/services')) opened.create(open[0].scope);
  }, [loading, proxies, opened, allowed]);

  usePolling(() => load(true), POLL_MS);
  usePolling(loadTraffic, TRAFFIC_POLL_MS);

  const groups = visibleGroups(proxies);
  /** Zwischen Gruppen wählen lässt sich erst, wenn es mehrere gibt. */
  const selectable = groups.length > 1;
  const group = selectable ? (groups.find((page) => page.slug === wantedGroup) ?? null) : null;

  /**
   * `?dienst=<id>` öffnet das Ziel, `?gruppe=` wählt die Gruppe. Beides erst, wenn die Konfiguration
   * gelesen ist: vorher ist „gibt es nicht“ nicht dasselbe wie „noch nicht gelesen“.
   *
   * Die Adresse ist aufgeräumt, bevor das Fenster aufgeht, sonst öffnet ein Neuladen es noch einmal.
   * Das Ziel der Oberfläche steht nicht in der Liste, öffnen lässt es sich so trotzdem („Allgemein“).
   */
  useEffect(() => {
    if (loading || error || (!wantedTarget && !wantedGroup)) return;
    const known = wantedGroup ? scopePageFor(proxies, wantedGroup) : undefined;
    if (wantedTarget) {
      showGroup(group?.slug ?? null, 'replace');
      for (const proxy of proxies) {
        const service = proxy.services.find((entry) => entry.id === wantedTarget);
        if (service) return actions.edit(proxy, service);
        const stream = proxy.streams.find((entry) => entry.id === wantedTarget);
        if (stream) return actions.editStream(proxy, stream);
      }
      notify({
        variant: 'error',
        title: t('Eintrag nicht gefunden'),
        message: t('„{id}“ gibt es nicht mehr.', { id: wantedTarget }),
      });
    } else if (!group) {
      // Bei einer einzigen Gruppe zeigt die Liste sie ohnehin.
      showGroup(null, 'replace');
      if (!known) notify({ variant: 'error', title: t('Gruppe nicht gefunden'), message: t('„{id}“ gibt es nicht mehr.', { id: wantedGroup ?? '' }) });
    }
    // Die Handlungen entstehen bei jedem Rendern neu, gefragt ist nur die Adresse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, wantedTarget, wantedGroup, group?.slug]);

  /** Der Vorgang läuft ab jetzt abgekoppelt: die Karte unten rechts zeigt ihn. */
  function follow(run: ScopeRun) {
    setPendingScope(run);
    startRun({ kind: 'haproxy', id: run.runId, label: scopeLabel(run.name) });
  }

  /**
   * Ist der eigene Vorgang durch, einmal nachladen und die Auswahl mitziehen: eine neue Gruppe ist
   * gleich gewählt, eine entfernte nicht mehr. Bis dahin bleibt der Knopf gesperrt.
   */
  useEffect(() => {
    if (!pendingScope) return;
    return subscribeRunFinished((run, status) => {
      if (run.id !== pendingScope.runId) return;
      void (async () => {
        const done = status === 'success';
        if (done && pendingScope.action === 'remove') showGroup(null, 'replace');
        await load(true);
        if (done && pendingScope.action === 'add') showGroup(scopeSlug(pendingScope.name));
        setPendingScope(null);
      })();
    });
  }, [pendingScope, load]);

  /** Eigener Zustand statt `loading`: die Liste soll stehen bleiben, der Knopf
   *  trotzdem antworten. Die Mindestdauer verhindert ein Spinner-Flackern. */
  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([load(true), loadTraffic(), new Promise((resolve) => setTimeout(resolve, 400))]);
    } finally {
      setRefreshing(false);
    }
  }

  /** Ein neu geöffneter Dialog beginnt ohne die Meldung des vorigen Versuchs. */
  function openNewScope() {
    setFormError('');
    setNewScope('');
  }

  /**
   * Eine Gruppe anlegen.
   *
   * Die Route startet den Lauf und antwortet mit dessen ID (als Liste `runs`,
   * es gibt genau einen HAProxy).
   */
  async function createScope() {
    const name = (newScope ?? '').trim();
    const invalid = validateScopeName(name);
    if (invalid) {
      setFormError(t(invalid));
      return;
    }
    setCreating(true);
    setFormError('');
    try {
      const res = await apiFetch('/api/haproxy/scopes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('Die Gruppe konnte nicht angelegt werden.'));

      setNewScope(null);
      follow({ name, runId: data.data.runs[0].runId, action: 'add' });
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Anlegen fehlgeschlagen'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setCreating(false);
    }
  }

  /**
   * Eine Gruppe entfernen: ihre Marker-Paare. Nur, solange nichts darin steht. Geprüft wird das
   * auch im Lauf (`removeScope` in config.ts), bis dahin kann jemand etwas angelegt haben.
   */
  async function removeGroup(page: ScopePage) {
    await confirm({
      title: t('Gruppe „{name}“ entfernen?', { name: page.title }),
      message: t('Die Gruppe ist leer, es geht also nichts offline.'),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch('/api/haproxy/scopes', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: page.scope }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t('Die Gruppe konnte nicht entfernt werden.'));
        follow({ name: page.scope, runId: data.data.runs[0].runId, action: 'remove' });
      },
    });
  }

  /** Warum sich eine Gruppe nicht entfernen lässt. `null`: sie lässt sich. */
  function keepsGroup(page: ScopePage): string | null {
    if (page.surface) return t('Nicht entfernbar: hier liegt das Ziel der Oberfläche von Strix');
    if (servicesInScope(proxies, page.scope).length + streamsInScope(proxies, page.scope).length > 0) {
      return t('Erst die Ziele darin entfernen');
    }
    return page.removable ? null : t('Von Hand angelegt, deshalb hier nicht zu entfernen');
  }

  const removeItem = (page: ScopePage, close: () => void) => {
    const reason = keepsGroup(page);
    return (
      <span data-tooltip={reason ?? undefined}>
        <button
          type="button"
          role="menuitem"
          className="shell-menu__item is-danger"
          disabled={reason !== null || pendingScope !== null}
          onClick={() => {
            close();
            void removeGroup(page);
          }}
        >
          <FolderMinus size={16} />
          {t('Gruppe entfernen')}
        </button>
      </span>
    );
  };

  const all = useMemo(() => proxies.flatMap((proxy) => targetRows(proxy, traffic)), [proxies, traffic]);
  const kinds = TARGET_KINDS.filter((entry) => all.some((row) => row.kind === entry));
  const kindFilter = kinds.length > 1 && kind && kinds.includes(kind) ? kind : '';
  // Die Kennzahlen zählen, was Gruppe und Typ übrig lassen. Die Suche zählt nicht mit: wer tippt,
  // soll einen Ausfall daneben nicht aus den Augen verlieren.
  const inView = all.filter(
    (row) => (!group || row.scope.toUpperCase() === group.scope.toUpperCase()) && (!kindFilter || row.kind === kindFilter)
  );
  const rows = inView.filter((row) => matchesState(row, state) && matchesQuery(row, query));
  const groupings = TARGET_GROUPINGS.filter((entry) => entry !== 'group' || (selectable && !group));
  const parted = groupings.includes(grouping) ? grouping : 'access';
  const sections = targetSections(rows, order, parted, groups);

  const createIn = group && !group.surface ? group : (writableGroups(proxies)[0] ?? null);
  const unmanaged = unmanagedCount(proxies);
  const placeholders = placeholderRuns(
    actions.pendingRuns,
    new Set(proxies.flatMap((proxy) => [...proxy.services, ...proxy.streams].map((entry) => entry.id)))
  );
  /** Noch nie gelesen. Ein Stand vom letzten Mal steht sofort da. */
  const blank = loading && proxies.length === 0;
  const ready = !blank && proxies.length > 0;
  const newTarget = allowed('POST /api/haproxy/services') && (
    <NewTargetButton busy={actions.preparing} onClick={() => actions.create(createIn?.scope ?? null)} />
  );

  function pickState(next: StateFilter) {
    setState(next);
    // Sonst stellte ein Neuladen den Filter aus der Adresse wieder ein.
    if (searchParams.has('zustand')) showGroup(group?.slug ?? null, 'replace');
  }

  function showAll() {
    setQuery('');
    pickState('all');
    setKind('');
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {t('Ziele')}
            <InfoHint text={t('Gelesen wird direkt aus der HAProxy-Konfiguration, nicht aus einer Kopie.')} />
          </h1>
          <p className="page-subtitle">{t('Welche Domain auf welches Ziel zeigt.')}</p>
        </div>
        <div className="page-actions">
          {proxies.length > 0 && (
            <ShellMenu
              triggerClassName="btn btn-secondary btn-icon"
              ariaLabel={t('Weitere Aktionen')}
              trigger={refreshing ? <Loader2 size={16} className="spin" /> : <Ellipsis size={16} />}
            >
              {(close) => (
                <>
                  {manageGroups && (
                    <button type="button" role="menuitem" className="shell-menu__item" onClick={() => { close(); openNewScope(); }}>
                      <FolderPlus size={16} />
                      {t('Gruppe anlegen')}
                    </button>
                  )}
                  {/* Bei mehreren steht es neben der Auswahl. */}
                  {manageGroups && groups.length === 1 && removeItem(groups[0], close)}
                  {allowed('POST /api/haproxy/import') && (
                    <Link role="menuitem" className="shell-menu__item" href="/reverse-proxy/import" onClick={close}>
                      <FileInput size={16} />
                      {t('Konfiguration importieren')}
                    </Link>
                  )}
                  {allowed('POST /api/haproxy/takeover') && (
                    <Link role="menuitem" className="shell-menu__item" href="/reverse-proxy/uebernahme" onClick={close}>
                      <PackageOpen size={16} />
                      {t('HAProxy vom Host übernehmen')}
                    </Link>
                  )}
                  <button type="button" role="menuitem" className="shell-menu__item" onClick={() => { close(); void refresh(); }}>
                    <RefreshCw size={16} />
                    {t('Aktualisieren')}
                  </button>
                </>
              )}
            </ShellMenu>
          )}
          {blank && <SkeletonButton />}
          {ready && newTarget}
        </div>
      </div>

      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}
      {proxies.map((proxy) => proxy.error && <div key={proxy.$id} className="alert alert-danger sys-block"><ErrorNote text={proxy.error} /></div>)}
      {proxies.map((proxy) => <TrialNotice key={proxy.$id} ports={proxy.trialPorts ?? []} />)}

      {blank ? (
        <>
          <SkeletonKpis count={4} />
          {view === 'cards' ? (
            <>
              <div className="target-tools">
                <Skeleton width={288} height="var(--control-height)" radius="var(--radius-input)" />
              </div>
              <SkeletonCards count={6} size="compact" />
            </>
          ) : (
            <SkeletonTable columns={3} search />
          )}
        </>
      ) : proxies.length === 0 ? (
        // Nach einem Ladefehler ist die Liste leer, weil sie unbekannt ist: dann steht nur die Meldung oben.
        !error && (
          <div className="empty-state">
            <Network size={40} />
            <h3>{t('HAProxy nicht gefunden')}</h3>
            <p>
              {rich('Diese Seite liest die Konfiguration unter {path}. Ob HAProxy läuft, steht in der {overview}.', {
                path: <code>/etc/haproxy/haproxy.cfg</code>,
                overview: <Link href="/dashboard">{t('Übersicht')}</Link>,
              })}
            </p>
          </div>
        )
      ) : (
        <>
          {(all.length > 0 || selectable) && (
            <>
              {all.length > 0 && <TargetSummary counts={countTargets(inView)} value={state} onChange={pickState} />}
              <div className="target-tools">
                <SearchField value={query} onChange={setQuery} placeholder={t('Domain oder Ziel suchen')} />
                {selectable && (
                  <div className="target-tools__group">
                    <Select
                      value={group?.slug ?? ''}
                      onChange={(next) => (next === NEW_GROUP ? openNewScope() : showGroup(next || null))}
                      options={[
                        { value: '', label: t('Alle Gruppen') },
                        ...groups.map((page) => ({ value: page.slug, label: page.title })),
                        ...(manageGroups ? [{ value: NEW_GROUP, label: t('Gruppe anlegen'), icon: <FolderPlus size={15} /> }] : []),
                      ]}
                    />
                    {group && manageGroups && (
                      <ShellMenu
                        triggerClassName="btn btn-ghost btn-icon"
                        ariaLabel={t('Aktionen für {name}', { name: group.title })}
                        trigger={pendingScope ? <Loader2 size={16} className="spin" /> : <Ellipsis size={16} />}
                      >
                        {(close) => removeItem(group, close)}
                      </ShellMenu>
                    )}
                  </div>
                )}
                {kinds.length > 1 && (
                  <div className="target-tools__pick">
                    <Select
                      value={kindFilter}
                      onChange={(next) => setKind(next as TargetKind | '')}
                      options={[
                        { value: '', label: t('Alle Typen') },
                        ...kinds.map((entry) => ({ value: entry, label: t(TARGET_KIND_LABELS[entry]) })),
                      ]}
                    />
                  </div>
                )}
                <div className="target-tools__end">
                  <div className="target-tools__pick">
                    <Select
                      value={parted}
                      onChange={(next) => pickGrouping(next as TargetGrouping)}
                      options={groupings.map((entry) => ({ value: entry, label: t(GROUPING_LABELS[entry]) }))}
                    />
                  </div>
                  <div className="target-tools__pick">
                    <Select
                      value={order.by}
                      onChange={(next) => pickOrder({ by: next as TargetSort, reversed: false })}
                      options={TARGET_SORTS.map((entry) => ({
                        value: entry,
                        label: t((order.reversed && entry === order.by ? REVERSED_LABELS : SORT_LABELS)[entry]),
                      }))}
                    />
                  </div>
                  <Segmented
                    label={t('Ansicht')}
                    value={view}
                    options={[
                      { value: 'list', label: t('Liste'), icon: <List size={16} />, iconOnly: true },
                      { value: 'cards', label: t('Karten'), icon: <LayoutGrid size={16} />, iconOnly: true },
                    ]}
                    onChange={pickView}
                  />
                </div>
              </div>
            </>
          )}

          {/* Ein neues Ziel steht schon da, während es entsteht. */}
          {placeholders.length > 0 && (
            <div className="sys-block">
              <EntityGrid size="compact">
                {placeholders.map((run) => (
                  <PendingCard key={run.id} title={run.title} phase={run.phase} queued={isQueued(run)} />
                ))}
              </EntityGrid>
            </div>
          )}

          {rows.length > 0 ? (
            view === 'cards' ? (
              <TargetCards sections={sections} actions={actions} />
            ) : (
              <TargetTable
                sections={sections}
                since={traffic?.since ?? null}
                groups={groups}
                actions={actions}
                order={order}
                onOrder={pickOrder}
                onGroup={selectable && !group && parted !== 'group' ? (page) => showGroup(page.slug) : undefined}
              />
            )
          ) : inView.length > 0 || (all.length > 0 && !group) ? (
            <div className="empty-state sys-block">
              <Search size={40} />
              <h3>{state === 'trouble' && !query ? t('Kein Ziel ist gestört') : t('Nichts gefunden')}</h3>
              <p>{state === 'trouble' && !query ? t('Alles, was HAProxy prüft, antwortet.') : t('Kein Ziel passt zu dieser Auswahl.')}</p>
              <button type="button" className="btn btn-secondary" onClick={showAll}>
                {t('Alle Ziele zeigen')}
              </button>
            </div>
          ) : (
            !proxies.some((proxy) => proxy.error) &&
            placeholders.length === 0 && (
              <div className="empty-state sys-block">
                <Network size={40} />
                <h3>{group ? t('In dieser Gruppe ist noch kein Ziel') : t('Noch kein Ziel angelegt')}</h3>
                <p>{t('Ein Ziel verbindet eine Domain mit einem Dienst dahinter. Das Zertifikat stellt Strix dabei selbst aus.')}</p>
                {newTarget}
              </div>
            )
          )}

          {unmanaged > 0 && (
            <div className="form-note" style={{ marginTop: 12 }}>
              <Info size={14} />
              <span>
                {plural(unmanaged, {
                  one: 'Ein Eintrag steht außerhalb der verwalteten Blöcke und gehört damit zu keiner Gruppe. Er wird hier nicht angezeigt und nicht angefasst. Wichtig ist nur, dass es ihn gibt: seine Domains sind vergeben.',
                  other: '{count} Einträge stehen außerhalb der verwalteten Blöcke und gehören damit zu keiner Gruppe. Sie werden hier nicht angezeigt und nicht angefasst. Wichtig ist nur, dass es sie gibt: ihre Domains sind vergeben.',
                })}
              </span>
            </div>
          )}
        </>
      )}

      {newScope !== null && (
        <Overlay onDismiss={() => !creating && setNewScope(null)}>
          <div className="modal">
            <div className="modal-header">
              <h2 className="modal-title">{t('Gruppe anlegen')}</h2>
              <button
                type="button"
                className="modal-close"
                onClick={() => setNewScope(null)}
                disabled={creating}
                aria-label={t('Dialog schließen')}
              >
                <X size={18} />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createScope();
              }}
            >
              <div className="modal-body">
                {formError && <div className="alert alert-danger"><ErrorNote text={formError} /></div>}

                <div className="form-group">
                  <div className="form-label-row">
                    <label className="form-label" htmlFor="newScopeName">
                      {t('Name')}
                    </label>
                  </div>
                  <input
                    id="newScopeName"
                    className="form-input"
                    value={newScope}
                    onChange={(e) => setNewScope(e.target.value)}
                    placeholder="websites"
                    autoComplete="off"
                    autoFocus
                    required
                  />
                  <span className="form-hint">
                    {t('Nur a-z, 0-9, _ und -. Lässt sich danach nicht umbenennen.')}
                  </span>
                </div>

              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setNewScope(null)}
                  disabled={creating}
                >
                  {t('Abbrechen')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? <Loader2 size={16} className="spin" /> : <FolderPlus size={16} />}
                  {t('Anlegen')}
                </button>
              </div>
            </form>
          </div>
        </Overlay>
      )}

      {actions.dialogs}
    </>
  );
}
