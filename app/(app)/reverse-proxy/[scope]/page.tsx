'use client';

import { useEffect, useState, useCallback, use, Suspense } from 'react';
import RefreshButton from '@/components/RefreshButton';
import ErrorNote from '@/components/ErrorNote';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Globe, Plus, Loader2, X, Search, FolderMinus, ShieldCheck,
} from 'lucide-react';
import PageHeading from '@/components/PageHeading';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { usePolling } from '@/components/usePolling';
import { useConfirm } from '@/components/ConfirmDialog';
import { startRun } from '@/components/runs/runs';
import Select from '@/components/Select';
import { SkeletonButton, SkeletonTargets, SkeletonTitle } from '@/components/Skeleton';
import { EntityGrid } from '@/components/EntityCard';
import ServiceCard from '@/components/reverse-proxy/ServiceCard';
import { PendingCard } from '@/components/reverse-proxy/TargetCard';
import StreamCard from '@/components/reverse-proxy/StreamCard';
import {
  TARGET_KINDS,
  TARGET_KIND_LABELS,
  type TargetKind,
} from '@/components/reverse-proxy/TargetKindDialog';
import {
  isSurface,
  scopePageFor,
  servicesInScope,
  streamsInScope,
  type ProxyRow,
} from '@/components/reverse-proxy/types';
import { handOverScopeRun } from '@/components/reverse-proxy/scopeHandover';
import { useTargetActions } from '@/components/reverse-proxy/useTargetActions';
import {
  isQueued,
  placeholderRuns,
  runForEntry,
} from '@/components/reverse-proxy/pendingRuns';
import {
  matchesSearch,
  serviceKind,
} from '@/lib/haproxy/config';
import { matchesStreamSearch } from '@/lib/haproxy/streams';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

/**
 * Eine Gruppe der Reverse-Proxy-Ziele.
 *
 * Eine Seite je Gruppe statt aller Abschnitte auf einer. Der Grund ist die
 * Länge: die Liste wächst mit jedem Eintrag, und wer einen Dienst sucht,
 * scrollte sonst an allen anderen Gruppen vorbei. Die Aufteilung ist dabei
 * keine Erfindung der Oberfläche — es sind die Marker-Blöcke der
 * Konfiguration.
 *
 * WELCHE Gruppen es gibt, steht deshalb auch nicht im Code: die Seite kennt
 * ihren Adressteil und findet die Gruppe erst, wenn die Konfiguration gelesen
 * ist. Vor dem Laden ist „gibt es nicht" nicht dasselbe wie „noch nicht
 * gelesen" — ein 404 aus dem ersten Render wäre eine Behauptung über eine
 * Datei, die noch niemand aufgemacht hat.
 *
 * Gelesen wird weiterhin bei jedem Aufruf direkt aus `/etc/haproxy/haproxy.cfg`;
 * es gibt keine Collection dahinter, siehe docs/reverse-proxy.md.
 */

export default function ReverseProxyScopePage({
  params,
}: {
  params: Promise<{ scope: string }>;
}) {
  const { scope: slug } = use(params);
  // `ScopeView` liest `useSearchParams` (siehe `?dienst=`), und Next verlangt
  // dafür eine Suspense-Grenze — ohne sie scheitert der Build an dieser Seite.
  return (
    <Suspense fallback={null}>
      <ScopeView slug={slug} />
    </Suspense>
  );
}

function ScopeView({ slug }: { slug: string }) {
  const { apiFetch } = useApp();
  // Einmal für alle Karten der Seite, nicht je Karte.
  const { notify } = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t, plural, rich } = useT();
  /** Von woanders verlinkt: `?dienst=<id>` öffnet den Bearbeiten-Dialog dieses
   *  Eintrags, sobald die Konfiguration gelesen ist. Kommt von der
   *  Zertifikatsseite, wo „Benutzt von" auf den Dienst zeigt. */
  const requestedService = searchParams.get('dienst');

  const [proxies, setProxies] = useState<ProxyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  /**
   * Nach welcher der vier Sorten gefiltert wird. Leer heißt: alle.
   *
   * Dieselben vier wie in der Auswahl beim Anlegen und dieselben Wörter — eine
   * Liste, in der man einen Eintrag anlegt, und eine, in der man ihn wiederfindet,
   * dürfen nicht verschieden heißen. `stream` ist dabei die einzige, die nicht
   * aus `serviceKind` kommt: eine TCP-Weiterleitung ist kein Dienst.
   */
  const [kindFilter, setKindFilter] = useState<TargetKind | ''>('');

  const [removing, setRemoving] = useState(false);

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

  const actions = useTargetActions(proxies, load);
  const { pendingRuns, fresh } = actions;

  /*
   * 20 Sekunden und nicht 60 wie auf der Seite „Ziele“.
   *
   * Für die Konfiguration wären 60 richtig — eine `haproxy.cfg` ändert sich
   * nicht im Minutentakt. Auf DIESER Seite steht aber die Healthcheck-Marke je
   * Karte, und die kommt aus `show stat`: ob ein Ziel antwortet, ändert sich
   * genau im Sekundentakt. Eine Farbe, die eine Minute alt sein darf, sagt über
   * ein totes Backend nichts mehr aus, und der Ausweg war bisher F5.
   *
   * Der Preis ist derselbe Aufruf dreimal so oft, also drei Runden Kommandos je
   * Minute, solange jemand die Seite offen hat — `usePolling` hält auf einem
   * versteckten Tab ohnehin an.
   */
  usePolling(() => load(true), 20_000);

  /**
   * Der Deep-Link von der Zertifikatsseite: `?dienst=<id>` öffnet den
   * Bearbeiten-Dialog.
   *
   * Erst, wenn die Konfiguration gelesen ist — vor dem Laden ist „gibt es
   * nicht" nicht dasselbe wie „noch nicht gelesen", und eine Meldung aus dem
   * ersten Render wäre eine Behauptung über eine Datei, die niemand aufgemacht
   * hat. Genau einmal, deshalb das Flag: sonst ginge der Dialog nach jedem
   * Poll-Takt wieder auf.
   */
  const [deepLinkHandled, setDeepLinkHandled] = useState(false);
  useEffect(() => {
    if (deepLinkHandled || !requestedService || loading) return;
    setDeepLinkHandled(true);

    const target = scopePageFor(proxies, slug);
    const hit = target
      ? servicesInScope(proxies, target.scope).find(
          (entry) => entry.service.id === requestedService
        )
      : undefined;

    // Die Adresse wieder aufräumen, bevor der Dialog aufgeht: sonst öffnet ein
    // Reload nach dem Schließen denselben Dialog erneut.
    router.replace(`/reverse-proxy/${slug}`);

    if (hit) {
      actions.edit(hit.proxy, hit.service);
      return;
    }
    const stream = target ? streamsInScope(proxies, target.scope).find((entry) => entry.stream.id === requestedService) : undefined;
    if (stream) {
      actions.editStream(stream.proxy, stream.stream);
      return;
    }
    notify({
      variant: 'error',
      title: t('Eintrag nicht gefunden'),
      message: t('„{id}“ steht nicht (mehr) in dieser Gruppe.', { id: requestedService }),
    });
    // Die Handlungen entstehen bei jedem Rendern neu, und das hier läuft genau einmal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkHandled, requestedService, loading, proxies, slug, router, notify, t]);

  /** Eigener Zustand statt `loading`: die Liste soll stehen bleiben, der Knopf
   *  trotzdem antworten. Die Mindestdauer verhindert ein Spinner-Flackern. */
  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([load(true), new Promise((resolve) => setTimeout(resolve, 400))]);
    } finally {
      setRefreshing(false);
    }
  }

  const page = scopePageFor(proxies, slug);
  const all = page ? servicesInScope(proxies, page.scope) : [];
  const others = all.filter((entry) => !isSurface(entry.proxy, entry.service));
  // Hierher führt für das Ziel der Oberfläche nur der Knopf unter „Allgemein“: dann ist es das einzige und steht da.
  const entries = others.length > 0 ? others : all;
  const streamEntries = page ? streamsInScope(proxies, page.scope) : [];
  const placeholders = placeholderRuns(
    pendingRuns,
    new Set([
      ...entries.map(({ service }) => service.id),
      ...streamEntries.map(({ stream }) => stream.id),
    ])
  );

  /**
   * Die Gruppe entfernen: ihre Marker-Paare.
   *
   * Nur, solange nichts drinsteht — sonst nähme das Entfernen Einträge mit, die
   * niemand gemeint hat. Geprüft wird das trotzdem auch im Lauf
   * (`removeScope` in config.ts): zwischen Anzeige und Vorgang kann jemand
   * einen Dienst angelegt haben.
   */
  async function removeScope() {
    if (!page) return;
    const okToGo = await confirm({
      title: t('Gruppe „{name}“ entfernen?', { name: page.title }),
      message: t(
        'Die Gruppe ist leer, es geht also nichts offline.'
      ),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
    });
    if (!okToGo) return;

    setRemoving(true);
    try {
      const res = await apiFetch('/api/haproxy/scopes', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: page.scope }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('Die Gruppe konnte nicht entfernt werden.'));
      // Diese Seite gibt es gleich nicht mehr. Der Vorgang wird deshalb an die
      // Seite „Ziele“ übergeben, die ihn zu Ende verfolgt und die Karte so lange
      // rot stehen lässt — sonst stünde die Gruppe dort unverändert in der
      // Liste, bis der nächste Takt sie abholt.
      const runIds: string[] = data.data.runs.map((r: { runId: string }) => r.runId);
      handOverScopeRun({ name: page.scope, runIds, action: 'remove' });
      // Die Karte hängt am Rahmen und bleibt über den Seitenwechsel stehen.
      if (runIds[0]) startRun({ kind: 'haproxy', id: runIds[0], label: page.title });
      router.push('/reverse-proxy');
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Entfernen fehlgeschlagen'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setRemoving(false);
    }
  }
  const matches = entries.filter(
    ({ service }) =>
      // `matchesSearch` ist rein und getestet, damit Suchfeld und spätere
      // Aufrufer dieselbe Vorstellung von „passt" haben.
      matchesSearch(service, search) &&
      // Die Sorte wird abgeleitet und nicht gespeichert — dieselbe Funktion,
      // die auch entscheidet, welches Formular beim Bearbeiten aufgeht.
      (!kindFilter || serviceKind(service) === kindFilter)
  );
  /* `serviceKind` gilt für Dienste. Ist nach einer ihrer Sorten gefiltert,
   * fallen die TCP-Weiterleitungen deshalb ganz WEG statt ungefiltert stehen zu
   * bleiben — eine gefilterte Liste, in der ein Abschnitt ungefiltert bleibt,
   * behauptet, es gebe dort nichts weiter zu sehen. */
  const streamMatches =
    kindFilter && kindFilter !== 'stream'
      ? []
      : streamEntries.filter(({ stream }) => matchesStreamSearch(stream, search));
  const reachable = proxies.filter((p) => !p.error);
  // In der Gruppe der Oberfläche legt niemand von Hand an (`refuseSurfaceScopeEntry`).
  const canCreate = !!page && reachable.length > 0 && !page.surface;
  /** Entfernen geht nur, solange nichts drinsteht — und nur bei einer Gruppe,
   *  die dieses Werkzeug angelegt hat (BEGIN- und END-Marker, siehe config.ts).
   *  Eine TCP-Weiterleitung zählt dabei mit: sie liegt im selben Marker-Block. */
  const canRemove =
    !!page && page.removable && entries.length === 0 && streamEntries.length === 0;

  // Erst wenn die Konfiguration gelesen ist, ist „gibt es nicht" eine Aussage.
  if (!loading && !page) {
    return (
      <>
        <div className="page-header">
          <PageHeading
            title={error ? t('Gruppe') : t('Gruppe nicht gefunden')}
            back={{ label: t('Ziele'), href: '/reverse-proxy' }}
          />
        </div>
        {error ? (
          <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>
        ) : (
          <div className="empty-state">
            <Globe size={40} />
            <h3>{t('Diese Gruppe gibt es nicht')}</h3>
            <p>
              {rich(
                'Die Gruppe {slug} gibt es nicht mehr, oder die Konfiguration ließ sich nicht lesen. Der Zustand von HAProxy steht in der {overview}.',
                { slug: <code>{slug}</code>, overview: <Link href="/dashboard">{t('Übersicht')}</Link> }
              )}
            </p>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <div className="page-header">
        <PageHeading
          /* Solange die Konfiguration nicht gelesen ist, steht hier ein Balken
             und nicht der Adressteil. Der wäre zwar da, aber falsch:
             `scopeSlug` schreibt klein, `scopeLabel` schreibt groß — die
             Überschrift sprang sichtbar von „kunden" auf „Kunden", sobald die
             Antwort da war. Ein Platzhalter behauptet nichts. */
          title={
            page ? (
              <>
                {page.title}
                <span className="section-count">
                  {plural(entries.length, { one: '{count} Ziel', other: '{count} Ziele' })}
                </span>
              </>
            ) : (
              <SkeletonTitle />
            )
          }
          back={{ label: t('Ziele'), href: '/reverse-proxy' }}
          /* `PageHeading` setzt `note` in EIN `span`. Als bloßes Kind stünde
             die Plakette darin ohne Abstand am Wort, deshalb die Zeile darum. */
          note={
            page?.surface ? (
              <span className="strix-inline-actions">
                {t('Gruppe')}
                <span
                  className="badge-status badge-neutral"
                  data-tooltip={t('Strix ist über ein Ziel dieser Gruppe erreichbar ({url})', { url: page.surface.url })}
                >
                  <ShieldCheck size={13} />
                  {t('Oberfläche von Strix')}
                </span>
              </span>
            ) : (
              t('Gruppe')
            )
          }
        />

        <div className="page-actions">
          <div className="page-search">
            <Search size={15} />
            <input
              className="form-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Ziele suchen…')}
              aria-label={t('Ziele suchen')}
              autoComplete="off"
            />
            {search && (
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                data-tooltip={t('Suche leeren')}
                aria-label={t('Suche leeren')}
                onClick={() => setSearch('')}
              >
                <X size={15} />
              </button>
            )}
          </div>
          {/* Die Wörter kommen aus derselben Karte wie die Auswahl beim
              Anlegen — eine Liste, in der man einen Eintrag anlegt, und eine,
              in der man ihn wiederfindet, dürfen nicht verschieden heißen. */}
          <Select
            value={kindFilter}
            onChange={(v) => setKindFilter(v as TargetKind | '')}
            options={[
              { value: '', label: t('Alle Typen') },
              ...TARGET_KINDS.map((k) => ({ value: k, label: t(TARGET_KIND_LABELS[k]) })),
            ]}
          />
          <RefreshButton busy={refreshing} onClick={refresh} />
          {canRemove && (
            <button
              className="btn btn-danger btn-icon"
              onClick={() => removeScope()}
              disabled={removing}
              data-tooltip={t('Gruppe entfernen')}
              aria-label={t('Gruppe entfernen')}
            >
              {removing ? <Loader2 size={16} className="spin" /> : <FolderMinus size={16} />}
            </button>
          )}
          {/* Sonst fehlt der Knopf einfach, solange etwas in der Gruppe steht.
              Hier steht er gesperrt da: diese Gruppe wird auch durch Aufräumen
              nicht entfernbar, und das soll man sehen, bevor man es versucht. */}
          {page?.surface && (
            <button
              className="btn btn-danger btn-icon"
              disabled
              aria-label={t('Gruppe entfernen')}
              data-tooltip={t('Nicht entfernbar: hier liegt das Ziel der Oberfläche von Strix')}
            >
              <FolderMinus size={16} />
            </button>
          )}
          {loading && !page && <SkeletonButton />}
          {canCreate && (
            <button className="btn btn-primary" onClick={() => page && actions.create(page.scope)}>
              <Plus size={16} />
              {t('Ziel anlegen')}
            </button>
          )}
        </div>
      </div>

      {/* Bleibt als Fläche: „konnte nicht geladen werden" ist kein Ereignis,
          sondern ein Zustand — er hört nicht von selbst auf, also darf die
          Meldung auch nicht von selbst verschwinden. Alles, was ein Ereignis
          ist (gespeichert, gesperrt, fehlgeschlagen), geht als Toast raus. */}
      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}

      {/* Ein neuer Eintrag steht schon in der Liste, während er entsteht: das
          Anlegen dauert Minuten (Zertifikat), und eine Liste, die sich nach dem
          Klick auf „Anlegen" nicht rührt, sieht aus, als wäre der Klick
          verlorengegangen. Der Fortschritt selbst steht im Fenster des Laufs
          und in der Pille unten rechts. Je Anlegen eine Karte, auch wenn mehrere hintereinander am
          Lock warten. */}
      {placeholders.length > 0 && (
        <div className="sys-block">
          <EntityGrid size="compact">
            {placeholders.map((run) => (
              <PendingCard
                key={run.id}
                title={run.title}
                phase={run.phase}
                queued={isQueued(run)}
              />
            ))}
          </EntityGrid>
        </div>
      )}

      {loading ? (
        <SkeletonTargets />
      ) : entries.length + streamEntries.length === 0 ? (
        <div className="empty-state">
          <Globe size={40} />
          <h3>{t('Noch kein Eintrag')}</h3>
          <p>{t('Hier stehen die Dienste dieser Gruppe, sobald der erste angelegt ist.')}</p>
        </div>
      ) : matches.length + streamMatches.length === 0 ? (
        <div className="empty-state">
          <Search size={40} />
          <h3>{t('Nichts gefunden')}</h3>
          {/* Die gesetzten Filter stehen im Satz: „nichts gefunden" ohne den
              Grund schickt einen suchen, wo nichts zu suchen ist. */}
          <p>
            {kindFilter
              ? t('Kein Eintrag dieser Gruppe passt zur Suche und zum Typ „{kind}“.', {
                  kind: t(TARGET_KIND_LABELS[kindFilter]),
                })
              : t('Kein Eintrag dieser Gruppe passt zur Suche.')}
          </p>
        </div>
      ) : (
        // Eine Liste. Wer gesperrt ist, sagt die Marke auf der Karte.
        matches.length > 0 && (
          <div className="sys-block">
            <EntityGrid size="compact">
              {matches.map(({ proxy, service }) => {
                const run = runForEntry(pendingRuns, service.id);
                return (
                  <ServiceCard
                    key={`${proxy.$id}:${service.id}`}
                    proxy={proxy}
                    service={service}
                    busy={actions.lockingId === `${proxy.$id}:${service.id}`}
                    health={proxy.health[service.id] ?? 'unknown'}
                    pendingPhase={run ? (run.phase ?? msgid('Wird geschrieben')) : null}
                    pendingKind={run?.kind ?? 'write'}
                    fresh={fresh.has(service.id)}
                    onToggleLock={() => actions.toggleLock(proxy, service)}
                    onEdit={() => actions.edit(proxy, service)}
                    onDuplicate={() => actions.duplicate(service)}
                    onTogglePause={() => actions.togglePause(proxy, service)}
                    onDelete={() => actions.remove(proxy, service)}
                  />
                );
              })}
            </EntityGrid>
          </div>
        )
      )}

      {/* ── TCP-Weiterleitungen ──
          Unter eigener Überschrift und nicht zwischen den Diensten: sie
          beantworten eine andere Frage („welche Ports sind auf diesem Server
          offen"), und sie tragen statt einer Domain einen Port. Zwischen dreißig
          Dienstkarten verteilt ginge genau die Frage unter. */}
      {!loading && streamMatches.length > 0 && (
        <div className="sys-block">
          <div className="section-header">
            <h2 className="section-title">
              {t('TCP-Weiterleitungen')}
              <span className="section-count">{streamMatches.length}</span>
            </h2>
            <span className="section-hint">
              {t('Ports dieses Servers, durchgereicht ohne HTTP und ohne Zertifikat')}
            </span>
          </div>
          <EntityGrid size="compact">
            {streamMatches.map(({ proxy, stream }) => {
              const run = runForEntry(pendingRuns, stream.id);
              return (
                <StreamCard
                  key={`${proxy.$id}:${stream.id}`}
                  stream={stream}
                  health={proxy.health[stream.id] ?? 'unknown'}
                  pendingPhase={run ? (run.phase ?? msgid('Wird geschrieben')) : null}
                  pendingKind={run?.kind ?? 'write'}
                  fresh={fresh.has(stream.id)}
                  onEdit={() => actions.editStream(proxy, stream)}
                  onDuplicate={() => actions.duplicateStream(stream)}
                  onDelete={() => actions.removeStream(proxy, stream)}
                />
              );
            })}
          </EntityGrid>
        </div>
      )}

      {actions.dialogs}
    </>
  );
}
