'use client';

import { useEffect, useRef, useState, useCallback, use, Suspense } from 'react';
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
import ServiceFormModal from '@/components/reverse-proxy/ServiceFormModal';
import StreamCard from '@/components/reverse-proxy/StreamCard';
import StreamFormModal from '@/components/reverse-proxy/StreamFormModal';
import LockDialog, { type LockChoice } from '@/components/reverse-proxy/LockDialog';
import TargetKindDialog, {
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
import { takeTargetAction } from '@/components/reverse-proxy/targetHandover';
import {
  addPendingRun,
  applyRunSnapshot,
  isQueued,
  placeholderRuns,
  removePendingRuns,
  runForEntry,
  type PendingRun,
  type RunSnapshot,
} from '@/components/reverse-proxy/pendingRuns';
import {
  KEEP_PASSWORD,
  matchesSearch,
  serviceKind,
  toCreateInput,
  type HaproxyService,
  type ServiceKind,
} from '@/lib/haproxy/config';
import { matchesStreamSearch, type HaproxyStream } from '@/lib/haproxy/streams';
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

/** So viele Abfragen eines Laufs dürfen in Folge scheitern, bevor die Seite ihn aufgibt. */
const MAX_UNREAD_POLLS = 5;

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

  /**
   * Welcher Dialog offen ist.
   *
   * „Ziel anlegen“ öffnet gleich die kurze Maske für den Normalfall, eine Domain
   * auf einen Dienst. Was für ein Ziel es sonst werden soll, fragt erst `kindDialog`,
   * und dorthin führt ein Verweis in der Maske.
   *
   * `service` und `stream` sind getrennt und nicht ein Feld mit einem
   * Unterscheider: es sind zwei Formulare, und ein gemeinsamer Typ hieße, in
   * jedem Zweig zu prüfen, welche Hälfte gerade gefüllt ist.
   */
  const [kindDialog, setKindDialog] = useState(false);
  const [dialog, setDialog] = useState<
    | {
        /** Nur beim Anlegen: welches der drei Formulare aufgeht. Beim
         *  Bearbeiten `null`, denn dann sagt der Eintrag, was er ist. */
        kind: ServiceKind | null;
        edit: { proxy: ProxyRow; service: HaproxyService } | null;
        /** Anlegen als Kopie dieses Eintrags. */
        template?: HaproxyService;
      }
    | null
    // `?neu=1`: der Knopf „Ziel anlegen“ auf der Seite „Ziele“.
  >(() => (searchParams.get('neu') === '1' ? { kind: 'proxy', edit: null } : null));
  const [streamDialog, setStreamDialog] = useState<
    { edit: { proxy: ProxyRow; stream: HaproxyStream } | null; template?: HaproxyStream } | null
  >(null);

  /**
   * Die eigenen Vorgänge, solange sie laufen. Eine Liste, kein einzelner Lauf:
   * wer mehrere Ziele kurz nacheinander anlegt, hat mehrere unterwegs, und jeder
   * braucht seine Karte und seine Meldung (siehe `pendingRuns.ts`).
   *
   * Anlegen, Ändern und Löschen laufen abgekoppelt (lib/haproxy/runner.ts): der
   * Dialog schließt sich sofort, und was passiert, steht im Fenster des Laufs
   * und danach in der Pille unten rechts. Diese Seite behält trotzdem einen Faden zu jedem eigenen Vorgang,
   * um die Liste in dem Moment nachzuladen, in dem er fertig ist. Ohne das
   * stünde die neue Domain bis zum nächsten Takt nicht da, und das sähe aus,
   * als wäre nichts passiert.
   */
  const [pendingRuns, setPendingRuns] = useState<PendingRun[]>([]);

  /** Der Vorgang läuft ab jetzt abgekoppelt: die Karte unten rechts zeigt ihn. Keine Memoisierung, die
   *  Funktion wird nur aus Klick-Handlern gerufen, nie aus einem Effekt. */
  function follow(run: PendingRun) {
    setPendingRuns((current) => addPendingRun(current, run));
    startRun({ kind: 'haproxy', id: run.id, label: run.title });
  }
  /** Welches Schloss gerade umgelegt wird — `<proxyId>:<serviceId>`. */
  const [lockingId, setLockingId] = useState<string | null>(null);
  /** Der Eintrag, für den gerade gefragt wird, WIE er gesperrt werden soll. */
  const [lockDialog, setLockDialog] = useState<{ proxy: ProxyRow; service: HaproxyService } | null>(
    null
  );
  const [removing, setRemoving] = useState(false);
  /** Was der letzte eigene Vorgang geschrieben hat. Seine Karte leuchtet einmal auf. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());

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
  // Aus der Adresse genommen, sonst öffnet ein Neuladen den Dialog noch einmal.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('neu')) router.replace(`/reverse-proxy/${slug}`, { scroll: false });
  }, [router, slug]);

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

    const action = takeTargetAction(requestedService);
    if (hit) {
      if (action === 'duplicate') setDialog({ kind: null, edit: null, template: hit.service });
      else if (action === 'lock') toggleLock(hit.proxy, hit.service);
      else if (action === 'pause') void togglePause(hit.proxy, hit.service);
      else if (action === 'delete') void handleDelete(hit.proxy, hit.service);
      else setDialog({ kind: null, edit: hit });
      return;
    }
    const stream = target ? streamsInScope(proxies, target.scope).find((entry) => entry.stream.id === requestedService) : undefined;
    if (stream) {
      if (action === 'duplicate') setStreamDialog({ edit: null, template: stream.stream });
      else if (action === 'delete') void handleDeleteStream(stream.proxy, stream.stream);
      else setStreamDialog({ edit: stream });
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

  /*
   * Die eigenen Vorgänge verfolgen, bis sie fertig sind, und dann nachladen.
   *
   * EIN Intervall für alle, solange überhaupt einer läuft, und nicht eines je
   * Lauf: es fragt jeden ab, zieht Phase und Schritte nach und behandelt die
   * fertigen gemeinsam. Die Liste liest es aus einer Ref, sonst begänne das
   * Intervall bei jeder neuen Phase von vorn.
   */
  const pendingRunsRef = useRef(pendingRuns);
  useEffect(() => {
    pendingRunsRef.current = pendingRuns;
  }, [pendingRuns]);
  const tracking = pendingRuns.length > 0;

  useEffect(() => {
    if (!tracking) return;
    let cancelled = false;
    // Ein Takt mit Nachladen dauert länger als zwei Sekunden. Der nächste
    // wartet, sonst meldete er denselben fertigen Lauf ein zweites Mal.
    let busy = false;
    // Je Lauf, wie oft er sich in Folge nicht abfragen ließ. Nach
    // `MAX_UNREAD_POLLS` gibt die Seite ihn auf, sonst drehte seine Karte für
    // immer, weil eine Antwort ausbleibt.
    const unread = new Map<string, number>();

    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const runs = pendingRunsRef.current;
        const snapshots = await Promise.all(
          runs.map((run) =>
            apiFetch(`/api/haproxy/runs/${run.id}`)
              .then((r) => r.json())
              .then((data) => (data?.success ? (data.data as RunSnapshot) : null))
              .catch(() => null)
          )
        );
        if (cancelled) return;

        const running: [string, RunSnapshot][] = [];
        const finished: { run: PendingRun; ok: boolean }[] = [];
        const lost: PendingRun[] = [];
        runs.forEach((run, index) => {
          const snapshot = snapshots[index];
          if (!snapshot) {
            const misses = (unread.get(run.id) ?? 0) + 1;
            unread.set(run.id, misses);
            if (misses >= MAX_UNREAD_POLLS) lost.push(run);
            return;
          }
          unread.delete(run.id);
          if (snapshot.status === 'running') running.push([run.id, snapshot]);
          else finished.push({ run, ok: snapshot.status === 'success' });
        });
        // Die Phase auf der Karte mitziehen: „Zertifikat" dauert am längsten,
        // und ein Spinner ohne Wort sagt nicht, worauf man wartet. Als
        // Funktion von `current`: ein Lauf, der während der Abfrage gestartet
        // wurde, steht noch nicht in `runs` und darf nicht verloren gehen.
        setPendingRuns((current) =>
          running.reduce((acc, [id, snapshot]) => applyRunSnapshot(acc, id, snapshot), current)
        );
        if (finished.length === 0 && lost.length === 0) return;

        /* ERST nachladen, dann Platzhalter abräumen und melden.
         *
         * Andersherum stand die Erfolgsmeldung da, während die Karte noch den
         * alten Zustand zeigte, und ein neuer Eintrag war ein bis drei Sekunden
         * lang weder Platzhalter noch Karte: zwischen „Lauf fertig" und „Liste
         * aktuell" liegt eine Runde Kommandos. Die Meldung meint jetzt beides:
         * der Vorgang ist durch UND die Liste zeigt es. */
        await load(true);
        if (cancelled) return;
        const done = new Set([...finished.map(({ run }) => run.id), ...lost.map((run) => run.id)]);
        for (const id of done) unread.delete(id);
        setPendingRuns((current) => removePendingRuns(current, done));
        const written = finished.filter(({ run, ok }) => ok && run.kind === 'write').map(({ run }) => run.serviceId);
        if (written.length > 0) setFresh(new Set(written));
        for (const run of lost) {
          notify({
            variant: 'error',
            title: run.label,
            message: t('Der Stand des Vorgangs ließ sich nicht abfragen. Die Schritte stehen in den Logs.'),
          });
        }
      } finally {
        busy = false;
      }
    };

    const interval = setInterval(poll, 700);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [tracking, apiFetch, load, notify, t]);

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

  /**
   * Die Sperre umlegen, ohne den Dialog zu öffnen.
   *
   * Geschickt wird der VOLLSTÄNDIGE Eintrag, wie ihn das Formular auch schicken
   * würde (`toCreateInput`) — die Route ersetzt ihn in einem Zug. Ein Sonderweg,
   * der nur die eine Zeile ändert, wäre ein zweiter Schreibpfad in dieselbe
   * Datei, und der müsste alles noch einmal können: Lock, Prüfsumme, Rollback.
   */
  function toggleLock(proxy: ProxyRow, service: HaproxyService) {
    if (!service.editable) return;
    // Der Knopf kennt zwei Handlungen: alles sperren oder alles öffnen. Wer
    // einzelne Domains meint, macht das im Dialog — dort stehen sie.
    //
    // Öffnen geht sofort. Sperren fragt vorher, auf welche Art: es gibt zwei,
    // und was der einen fehlt (Admin-IPs, eine neue genug HAProxy-Version),
    // steht dort auf ihrer Karte statt hier in einer Meldung.
    if (service.lockedDomains.length > 0) {
      void writeLock(proxy, service, null);
      return;
    }
    setLockDialog({ proxy, service });
  }

  /** `choice: null` löst die Sperre. */
  async function writeLock(proxy: ProxyRow, service: HaproxyService, choice: LockChoice | null) {
    const nextLocked = choice ? service.domains : [];
    const key = `${proxy.$id}:${service.id}`;
    setLockingId(key);
    try {
      const res = await apiFetch(`/api/haproxy/services/${encodeURIComponent(service.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverId: proxy.$id,
          ...toCreateInput(service),
          lockedDomains: nextLocked,
          // Der Verweis plus das neue Passwort: die Route macht daraus Hash und
          // Cookie-Wert. Hier entsteht keins von beiden.
          passwordLock: choice?.mode === 'password' ? KEEP_PASSWORD : null,
          lockPassword: choice?.mode === 'password' ? choice.password : '',
          lockUsers: choice?.mode === 'users' ? choice.users : [],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('Der Vorgang ist fehlgeschlagen.'));
      follow({
        id: data.data.runId,
        label:
          choice === null
            ? t('Sperre von „{id}“ lösen', { id: service.id })
            : choice.mode === 'password'
              ? t('„{id}“ mit Passwort sperren', { id: service.id })
              : choice.mode === 'users'
                ? t('„{id}“ auf Benutzer beschränken', { id: service.id })
              : t('„{id}“ auf Admin-IPs sperren', { id: service.id }),
        serviceId: service.id,
        title: service.domains[0] ?? service.id,
        isNew: false,
        kind: 'write',
        phase: null,
        steps: [],
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Ändern fehlgeschlagen'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setLockingId(null);
    }
  }

  /**
   * Das Ziel pausieren oder fortsetzen. Gefragt wird nur vor dem Pausieren: danach sehen
   * Besucher die Wartungsseite. Geschickt wird der ganze Eintrag wie bei `writeLock`, samt der
   * Sperre, die gerade gilt.
   */
  async function togglePause(proxy: ProxyRow, service: HaproxyService) {
    if (!service.editable) return;
    const title = service.domains[0] ?? service.id;
    const write = async () => {
      const res = await apiFetch(`/api/haproxy/services/${encodeURIComponent(service.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverId: proxy.$id,
          ...toCreateInput(service),
          paused: !service.paused,
          ...(service.userLock ? { lockUsers: service.userLock.users } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('Der Vorgang ist fehlgeschlagen.'));
      follow({
        id: data.data.runId,
        label: service.paused ? t('{name} fortsetzen', { name: title }) : t('{name} pausieren', { name: title }),
        serviceId: service.id,
        title,
        isNew: false,
        kind: 'write',
        phase: null,
        steps: [],
      });
    };
    if (!service.paused) {
      await confirm({
        title: t('{name} pausieren?', { name: title }),
        message: t('Besucher sehen eine Wartungsseite, bis Sie das Ziel fortsetzen. Alle Einstellungen bleiben.'),
        confirmLabel: t('Pausieren'),
        variant: 'warning',
        onConfirm: write,
      });
      return;
    }
    setLockingId(`${proxy.$id}:${service.id}`);
    try {
      await write();
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Ändern fehlgeschlagen'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setLockingId(null);
    }
  }

  /** Solange die Frage nach dem DNS-Eintrag läuft, ist der Dialog noch nicht
   *  offen. Ein zweiter Klick öffnete sonst einen zweiten, und das Versprechen
   *  des ersten löste sich nie auf. */
  const [preparingDelete, setPreparingDelete] = useState(false);

  async function handleDelete(proxy: ProxyRow, service: HaproxyService) {
    if (preparingDelete) return;
    setPreparingDelete(true);
    /* ── Gibt es überhaupt einen eigenen DNS-Eintrag? ──
     *
     * Gefragt wird vor dem Dialog und nicht darin: der Schalter soll nur da
     * sein, wenn es etwas zu entscheiden gibt. Ein Häkchen „DNS-Eintrag
     * mitlöschen" an einer Domain, für die keine Zone eingerichtet ist, wäre
     * eine Frage ohne Wirkung — und beim nächsten Mal glaubt man ihr nicht mehr.
     *
     * Ein Fehlschlag hier lässt den Löschvorgang unangetastet: dann steht der
     * Schalter eben nicht da, und der Lauf fasst DNS nicht an.
     */
    const managed = await apiFetch(
      `/api/dns/match?domains=${encodeURIComponent(service.domains.join(','))}`
    )
      .then((res) => res.json())
      .then((data) =>
        data.success
          ? (data.data as { domain: string; existing: { managed: boolean } | null }[])
              .filter((m) => m.existing?.managed)
              .map((m) => m.domain)
          : []
      )
      .catch(() => [] as string[])
      .finally(() => setPreparingDelete(false));

    await confirm({
      title: t('Reverse-Proxy-Ziel entfernen?'),
      message: [
        t(
          'Danach ist {domains} nicht mehr erreichbar. Zertifikat und Erneuerung gehen mit weg.',
          { domains: service.domains.join(', ') }
        ),
        service.routes.length > 0
          ? plural(
              service.routes.length,
              { one: 'Die Pfad-Regel ({paths}) geht mit.', other: 'Die {count} Pfad-Regeln ({paths}) gehen mit.' },
              { paths: service.routes.map((r) => r.paths.join(' ')).join(', ') }
            )
          : null,
        t('Die Domains sind danach nicht mehr erreichbar.'),
      ]
        .filter(Boolean)
        .join(' '),
      // Nur, wenn es einen gibt — und dann standardmäßig an: ein CNAME, der auf
      // einen gelöschten Dienst zeigt, ist eine Karteileiche. Angeboten wird
      // ausschließlich, was dieses Werkzeug selbst gesetzt hat; ein A-Eintrag
      // von Hand bleibt ohnehin stehen (lib/dns/sync.ts).
      checkboxLabel: managed.length > 0 ? t('DNS-Einträge ebenfalls entfernen') : undefined,
      checkboxHint: managed.join(', '),
      checkboxDefault: true,
      requireText: service.id,
      requireTextLabel: t('Zum Bestätigen die Dienst-ID abtippen:'),
      confirmLabel: t('Endgültig entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async (removeDns) => {
        const res = await apiFetch(`/api/haproxy/services/${encodeURIComponent(service.id)}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          // Ohne Eintrag gibt es keinen Schalter und nichts zu entfernen — dann
          // steht hier `false` und nicht der Zustand eines Häkchens, das der
          // Dialog gar nicht gezeigt hat.
          body: JSON.stringify({
            serverId: proxy.$id,
            removeDns: managed.length > 0 && removeDns,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          // Geworfen statt gemeldet: `useConfirm` zeigt den Text als Meldung
          // (Titel `failedTitle`) und lässt den Dialog offen.
          throw new Error(data.error || t('Das Ziel konnte nicht entfernt werden.'));
        }
        follow({
          id: data.data.runId,
          label: t('Ziel „{id}“ entfernen', { id: service.id }),
          serviceId: service.id,
          title: service.domains[0] ?? service.id,
          isNew: false,
          kind: 'delete',
          phase: null,
          steps: [],
        });
      },
    });
  }

  /**
   * Eine TCP-Weiterleitung entfernen.
   *
   * Kein DNS-Schalter und keine Frage nach dem Zertifikat: es gibt weder das
   * eine noch das andere. Was der Dialog dafür sagt, ist die Folge, die es hier
   * gibt und beim Dienst nicht — der Port nimmt danach keine Verbindungen mehr
   * an, und was gerade darüber läuft, bricht ab.
   */
  async function handleDeleteStream(proxy: ProxyRow, stream: HaproxyStream) {
    await confirm({
      title: t('TCP-Weiterleitung entfernen?'),
      message: t(
        'Port {port} nimmt danach keine Verbindungen mehr an, und was gerade darüber läuft, bricht ab.',
        { id: stream.id, port: stream.port ?? '?' }
      ),
      requireText: stream.id,
      requireTextLabel: t('Zum Bestätigen die Kennung abtippen:'),
      confirmLabel: t('Endgültig entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch(`/api/haproxy/streams/${encodeURIComponent(stream.id)}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serverId: proxy.$id }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t('Die TCP-Weiterleitung konnte nicht entfernt werden.'));
        follow({
          id: data.data.runId,
          label: t('TCP-Weiterleitung „{id}“ entfernen', { id: stream.id }),
          serviceId: stream.id,
          title: t('Port {port}', { port: stream.port ?? '?' }),
          isNew: false,
          kind: 'delete',
          phase: null,
          steps: [],
        });
      },
    });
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
  /* Für einen Dienst braucht es ein Zertifikat (ohne Zertifikat scheitert `haproxy -c`),
   * für eine TCP-Weiterleitung nicht. Deshalb zwei Zahlen und nicht eine: ohne
   * Strix lässt sich ein Port trotzdem durchreichen, und die Auswahl soll das
   * sagen, statt den ganzen Knopf wegzunehmen. */
  const usable = proxies.filter((p) => !p.error && p.acmeReady);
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
            <button className="btn btn-primary" onClick={() => setDialog({ kind: 'proxy', edit: null })}>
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
                    busy={lockingId === `${proxy.$id}:${service.id}`}
                    health={proxy.health[service.id] ?? 'unknown'}
                    pendingPhase={run ? (run.phase ?? msgid('Wird geschrieben')) : null}
                    pendingKind={run?.kind ?? 'write'}
                    fresh={fresh.has(service.id)}
                    onToggleLock={() => toggleLock(proxy, service)}
                    onEdit={() => setDialog({ kind: null, edit: { proxy, service } })}
                    onDuplicate={() => setDialog({ kind: null, edit: null, template: service })}
                    onTogglePause={() => togglePause(proxy, service)}
                    onDelete={() => handleDelete(proxy, service)}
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
                  onEdit={() => setStreamDialog({ edit: { proxy, stream } })}
                  onDuplicate={() => setStreamDialog({ edit: null, template: stream })}
                  onDelete={() => handleDeleteStream(proxy, stream)}
                />
              );
            })}
          </EntityGrid>
        </div>
      )}

      {lockDialog && (
        <LockDialog
          proxy={lockDialog.proxy}
          service={lockDialog.service}
          onClose={() => setLockDialog(null)}
          onPick={(choice) => {
            const { proxy, service } = lockDialog;
            setLockDialog(null);
            void writeLock(proxy, service, choice);
          }}
        />
      )}

      {/* Lassen sich keine Zertifikate ausstellen, bleibt nur die Auswahl: sie sagt, was trotzdem geht. */}
      {(kindDialog || (dialog && !dialog.edit && page && usable.length === 0)) && (
        <TargetKindDialog
          onClose={() => {
            setKindDialog(false);
            setDialog(null);
          }}
          onPick={(pick: TargetKind) => {
            setKindDialog(false);
            setDialog(null);
            /* Ein Dienst braucht ein Zertifikat, eine TCP-Weiterleitung nicht. Die
               Auswahl bleibt deshalb vollständig, und die Meldung kommt erst
               hier: eine ausgegraute Karte sagte nicht, woran es liegt. */
            if (pick !== 'stream' && usable.length === 0) {
              notify({
                variant: 'warning',
                title: t('Zertifikate sind nicht eingerichtet'),
                message: t(
                  'Für einen Eintrag mit Domain braucht es ein Zertifikat, und die lassen sich gerade nicht ausstellen. Der Grund steht in der Übersicht. Eine TCP-Weiterleitung geht trotzdem.'
                ),
                action: { label: t('Übersicht'), onClick: () => router.push('/dashboard') },
              });
              return;
            }
            if (pick === 'stream') setStreamDialog({ edit: null });
            else setDialog({ kind: pick, edit: null });
          }}
        />
      )}

      {dialog && page && (dialog.edit || usable.length > 0) && (
        <ServiceFormModal
          /* Der `key` erzwingt beim Umstellen einen Neuaufbau: der Zustand des
             Formulars entsteht beim Einhängen aus `edit`, und ohne ihn stünden
             im Lastverteilungs-Formular die Felder des vorigen. */
          key={`${dialog.kind ?? 'auto'} ${dialog.template?.id ?? ''}`}
          proxies={proxies}
          edit={dialog.edit}
          template={dialog.template}
          kind={dialog.kind ?? undefined}
          onOtherKind={() => {
            setDialog(null);
            setKindDialog(true);
          }}
          onSwitchKind={(next) => setDialog((current) => current && { ...current, kind: next })}
          defaultScope={page.scope}
          onClose={() => setDialog(null)}
          onStarted={(run) => {
            setDialog(null);
            follow({ ...run, kind: 'write', phase: null, steps: [] });
          }}
        />
      )}

      {streamDialog && page && (
        <StreamFormModal
          proxies={proxies}
          edit={streamDialog.edit}
          template={streamDialog.template}
          defaultScope={page.scope}
          onClose={() => setStreamDialog(null)}
          onStarted={(run) => {
            setStreamDialog(null);
            follow({ ...run, kind: 'write', phase: null, steps: [] });
          }}
        />
      )}
    </>
  );
}
