'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useConfirm } from '@/components/ConfirmDialog';
import { startRun, subscribeRunFinished, subscribeRunUpdates } from '@/components/runs/runs';
import { KEEP_PASSWORD, toCreateInput, type HaproxyService, type ServiceKind } from '@/lib/haproxy/config';
import { NO_EXCEPTIONS } from '@/lib/haproxy/lock-exceptions';
import type { HaproxyStream } from '@/lib/haproxy/streams';
import { useT } from '@/lib/i18n/react';
import LockDialog, { type LockChoice } from './LockDialog';
import TargetKindDialog, { type TargetKind } from './TargetKindDialog';
import { addPendingRun, applyRunSnapshot, removePendingRuns, type PendingRun } from './pendingRuns';
import { newGroupName, writableGroups, type ProxyRow } from './types';

/* Die beiden größten Bausteine der Oberfläche. Die Liste wartet nicht auf sie, geholt werden sie gleich danach. */
const loadServiceForm = () => import('./ServiceFormModal');
const loadStreamForm = () => import('./StreamFormModal');
const ServiceFormModal = dynamic(loadServiceForm, { ssr: false });
const StreamFormModal = dynamic(loadStreamForm, { ssr: false });

/** So viele Abfragen eines Laufs dürfen in Folge scheitern, bevor die Seite ihn aufgibt. */
const MAX_UNREAD_POLLS = 5;
/** So lange wartet „Entfernen“ auf den DNS-Anbieter: etwas länger als das eigene Zeitlimit der Anbieter (`lib/dns/`). */
const DNS_WAIT_MS = 20_000;

export interface TargetActions {
  /** Die eigenen Vorgänge, solange sie laufen, für die Karten und Zeilen. */
  pendingRuns: PendingRun[];
  /** Was der letzte eigene Vorgang geschrieben hat. */
  fresh: ReadonlySet<string>;
  /** Welche Sperre gerade umgelegt wird, `<proxyId>:<serviceId>`. */
  lockingId: string | null;
  /** Ein neues Ziel in dieser Gruppe. `null`: keine lässt sich benutzen, dann entsteht erst eine. */
  create: (scope: string | null) => void;
  /** Die Gruppe für das neue Ziel entsteht gerade. */
  preparing: boolean;
  edit: (proxy: ProxyRow, service: HaproxyService) => void;
  duplicate: (service: HaproxyService) => void;
  toggleLock: (proxy: ProxyRow, service: HaproxyService) => void;
  togglePause: (proxy: ProxyRow, service: HaproxyService) => void;
  remove: (proxy: ProxyRow, service: HaproxyService) => void;
  editStream: (proxy: ProxyRow, stream: HaproxyStream) => void;
  duplicateStream: (stream: HaproxyStream) => void;
  removeStream: (proxy: ProxyRow, stream: HaproxyStream) => void;
  /** Die Fenster dazu. Einmal in die Seite stellen. */
  dialogs: ReactNode;
}

/**
 * Alles, was man mit einem Ziel tun kann, samt der Fenster dafür: anlegen, bearbeiten, duplizieren,
 * sperren, pausieren, entfernen. Liste und Karten benutzen dasselbe.
 *
 * `load` lädt die Liste der Seite still nach, sobald ein Vorgang fertig ist.
 */
export function useTargetActions(proxies: ProxyRow[], load: (quiet?: boolean) => Promise<void>): TargetActions {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  useEffect(() => {
    const timer = setTimeout(() => void Promise.all([loadServiceForm(), loadStreamForm()]).catch(() => undefined), 600);
    return () => clearTimeout(timer);
  }, []);
  const { t, plural } = useT();

  /**
   * Welcher Dialog offen ist.
   *
   * „Ziel anlegen“ fragt zuerst, was für ein Ziel es werden soll (`kindDialog`), und
   * öffnet danach das Formular dieser Art.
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
  >(null);
  /** Die Gruppe, in der angelegt wird. */
  const [scope, setScope] = useState('');
  const [streamDialog, setStreamDialog] = useState<
    { edit: { proxy: ProxyRow; stream: HaproxyStream } | null; template?: HaproxyStream; passthrough?: boolean } | null
  >(null);

  /**
   * Die eigenen Vorgänge, solange sie laufen. Eine Liste, kein einzelner Lauf:
   * wer mehrere Ziele kurz nacheinander anlegt, hat mehrere unterwegs, und jeder
   * braucht seine Karte und seine Meldung (siehe `pendingRuns.ts`).
   *
   * Anlegen, Ändern und Entfernen laufen abgekoppelt (lib/haproxy/runner.ts): der
   * Dialog schließt sich sofort, und was passiert, steht auf der Karte unten
   * rechts. Diese Seite merkt sich ihre Vorgänge trotzdem, um die Liste in dem
   * Moment nachzuladen, in dem einer fertig ist. Sonst stünde die neue Domain bis
   * zum nächsten Takt nicht da.
   */
  const [pendingRuns, setPendingRuns] = useState<PendingRun[]>([]);

  const [preparing, setPreparing] = useState(false);

  /** Öffnet ein Formular zum Anlegen. Gehört jede Gruppe der Oberfläche, entsteht im selben Klick eine eigene. */
  async function withGroup(open: (created: string | null) => void) {
    if (writableGroups(proxies).length > 0) {
      open(null);
      return;
    }
    if (preparing) return;
    setPreparing(true);
    try {
      const name = newGroupName(proxies);
      const res = await apiFetch('/api/haproxy/scopes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error);
      const runId = data.data.runs[0]?.runId as string;
      // Eine Gruppe sind vier Kommentarzeilen: der Lauf dauert meist unter zwei Sekunden.
      for (let misses = 0; ; ) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        const run = await apiFetch(`/api/haproxy/runs/${runId}`).then((r) => r.json()).catch(() => null);
        if (!run?.success) {
          misses += 1;
          if (misses >= MAX_UNREAD_POLLS) throw new Error();
          continue;
        }
        misses = 0;
        if (run.data.status === 'running') continue;
        if (run.data.status !== 'success') throw new Error(run.data.error ?? undefined);
        break;
      }
      // Erst neu lesen, damit das Fenster die Gruppe kennt.
      await load(true);
      open(name);
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Anlegen fehlgeschlagen'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setPreparing(false);
    }
  }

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
  /** Was der letzte eigene Vorgang geschrieben hat. Seine Karte leuchtet einmal auf. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());

  // Was die Karte unten rechts liest, zieht auch hier die Phase nach: „Zertifikat“ dauert am
  // längsten, und ein Spinner ohne Wort sagt nicht, worauf man wartet.
  useEffect(
    () =>
      subscribeRunUpdates((ref, view) => {
        if (ref.kind !== 'haproxy' || view.status !== 'running') return;
        setPendingRuns((current) => applyRunSnapshot(current, ref.id, view));
      }),
    []
  );

  const pendingRunsRef = useRef(pendingRuns);
  useEffect(() => {
    pendingRunsRef.current = pendingRuns;
  }, [pendingRuns]);
  useEffect(
    () =>
      subscribeRunFinished((ref, status) => {
        const run = pendingRunsRef.current.find((entry) => entry.id === ref.id);
        if (!run) return;
        void (async () => {
          // Erst nachladen, dann den Platzhalter abräumen: andersherum wäre ein neuer Eintrag eine
          // Runde Kommandos lang weder Platzhalter noch Karte.
          await load(true);
          setPendingRuns((current) => removePendingRuns(current, new Set([run.id])));
          if (status === 'success' && run.kind === 'write') setFresh(new Set([run.serviceId]));
          if (status === null) {
            notify({
              variant: 'error',
              title: run.label,
              message: t('Der Stand des Vorgangs ließ sich nicht abfragen. Die Schritte stehen in den Logs.'),
            });
          }
        })();
      }),
    [load, notify, t]
  );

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
    // Öffnen geht sofort. Sperren fragt vorher, auf welche Art, und was einer
    // fehlt (eine neue genug HAProxy-Version), steht dort auf ihrer Karte
    // statt hier in einer Meldung.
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
          ...(choice?.mode === 'ip' ? { allowedIps: choice.addresses } : {}),
          // Ausnahmen gehören zur Sperre: mit ihr gehen sie, und eine neue beginnt ohne.
          ...NO_EXCEPTIONS,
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
              : t('„{id}“ auf Adressen beschränken', { id: service.id }),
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

  /**
   * Die Domains mit einem DNS-Eintrag, den Strix gesetzt hat. Leer auch, wenn der Anbieter nicht
   * rechtzeitig antwortet: dann fasst der Lauf DNS nicht an.
   */
  async function managedRecords(domains: string[]): Promise<string[]> {
    const answer = apiFetch(`/api/dns/match?domains=${encodeURIComponent(domains.join(','))}`)
      .then((res) => res.json())
      .then((data) =>
        data.success
          ? (data.data as { domain: string; existing: { managed: boolean } | null }[])
              .filter((match) => match.existing?.managed)
              .map((match) => match.domain)
          : []
      )
      .catch(() => []);
    return Promise.race([answer, new Promise<string[]>((resolve) => setTimeout(() => resolve([]), DNS_WAIT_MS))]);
  }

  async function handleDelete(proxy: ProxyRow, service: HaproxyService) {
    let managed: string[] = [];
    await confirm({
      // Der Schalter kommt nur, wenn es etwas zu entscheiden gibt, und dann eingeschaltet: ein CNAME auf
      // ein entferntes Ziel ist eine Karteileiche. Einen Eintrag von Hand lässt Strix stehen (`lib/dns/sync.ts`).
      pending: {
        text: t('Nach DNS-Einträgen wird gesucht…'),
        result: managedRecords(service.domains).then((domains) => {
          managed = domains;
          return domains.length > 0
            ? { checkboxLabel: t('DNS-Einträge ebenfalls entfernen'), checkboxHint: domains.join(', ') }
            : {};
        }),
      },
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
      ]
        .filter(Boolean)
        .join(' '),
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
          // Ohne Eintrag stand kein Schalter da: dann `false` und nicht seine Vorgabe.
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
      title: t(stream.domains.length > 0 ? 'Durchgereichte Domain entfernen?' : 'TCP-Weiterleitung entfernen?'),
      message:
        stream.domains.length > 0
          ? t('{domains} ist danach nicht mehr erreichbar, und was gerade darüber läuft, bricht ab. Ein DNS-Eintrag dazu bleibt stehen.', { domains: stream.domains.join(', ') })
          : t('Port {port} nimmt danach keine Verbindungen mehr an, und was gerade darüber läuft, bricht ab.', { id: stream.id, port: stream.port ?? '?' }),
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
          title: stream.name || (stream.domains[0] ?? t('Port {port}', { port: stream.port ?? '?' })),
          isNew: false,
          kind: 'delete',
          phase: null,
          steps: [],
        });
      },
    });
  }

  /* Für einen Dienst braucht es ein Zertifikat (ohne Zertifikat scheitert `haproxy -c`),
   * für eine TCP-Weiterleitung nicht: ohne lässt sich ein Port trotzdem durchreichen. */
  const usable = proxies.filter((p) => !p.error && p.acmeReady);

  const dialogs = (
    <>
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
      {(kindDialog || (dialog && !dialog.edit && usable.length === 0)) && (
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
            if (pick !== 'stream' && pick !== 'passthrough' && usable.length === 0) {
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
            void withGroup((created) => {
              if (created) setScope(created);
              if (pick === 'stream' || pick === 'passthrough') setStreamDialog({ edit: null, passthrough: pick === 'passthrough' });
              else setDialog({ kind: pick, edit: null });
            });
          }}
        />
      )}

      {dialog && (dialog.edit || usable.length > 0) && (
        <ServiceFormModal
          /* Der `key` erzwingt beim Umstellen einen Neuaufbau: der Zustand des
             Formulars entsteht beim Einhängen aus `edit`, und ohne ihn stünden
             im Lastverteilungs-Formular die Felder des vorigen. */
          key={`${dialog.kind ?? 'auto'} ${dialog.template?.id ?? ''}`}
          proxies={proxies}
          edit={dialog.edit}
          template={dialog.template}
          kind={dialog.kind ?? undefined}
          onSwitchKind={(next) => setDialog((current) => current && { ...current, kind: next })}
          defaultScope={scope}
          onClose={() => setDialog(null)}
          onStarted={(run) => {
            setDialog(null);
            follow({ ...run, kind: 'write', phase: null, steps: [] });
          }}
        />
      )}

      {streamDialog && (
        <StreamFormModal
          proxies={proxies}
          edit={streamDialog.edit}
          template={streamDialog.template}
          passthrough={streamDialog.passthrough}
          defaultScope={scope}
          onClose={() => setStreamDialog(null)}
          onStarted={(run) => {
            setStreamDialog(null);
            follow({ ...run, kind: 'write', phase: null, steps: [] });
          }}
        />
      )}
    </>
  );

  return {
    pendingRuns,
    fresh,
    lockingId,
    preparing,
    create: (name) => {
      setScope(name ?? '');
      setKindDialog(true);
    },
    edit: (proxy, service) => setDialog({ kind: null, edit: { proxy, service } }),
    duplicate: (service) =>
      void withGroup((created) => {
        setScope(created ?? '');
        setDialog({ kind: null, edit: null, template: service });
      }),
    toggleLock,
    togglePause: (proxy, service) => void togglePause(proxy, service),
    remove: (proxy, service) => void handleDelete(proxy, service),
    editStream: (proxy, stream) => setStreamDialog({ edit: { proxy, stream } }),
    duplicateStream: (stream) =>
      void withGroup((created) => {
        setScope(created ?? '');
        setStreamDialog({ edit: null, template: stream });
      }),
    removeStream: (proxy, stream) => void handleDeleteStream(proxy, stream),
    dialogs,
  };
}
