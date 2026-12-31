'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useConfirm } from '@/components/ConfirmDialog';
import { startRun } from '@/components/runs/runs';
import { KEEP_PASSWORD, toCreateInput, type HaproxyService, type ServiceKind } from '@/lib/haproxy/config';
import { NO_EXCEPTIONS } from '@/lib/haproxy/lock-exceptions';
import type { HaproxyStream } from '@/lib/haproxy/streams';
import { useT } from '@/lib/i18n/react';
import LockDialog, { type LockChoice } from './LockDialog';
import ServiceFormModal from './ServiceFormModal';
import StreamFormModal from './StreamFormModal';
import TargetKindDialog, { type TargetKind } from './TargetKindDialog';
import { addPendingRun, applyRunSnapshot, removePendingRuns, type PendingRun, type RunSnapshot } from './pendingRuns';
import { newGroupName, writableGroups, type ProxyRow } from './types';

/** So viele Abfragen eines Laufs dürfen in Folge scheitern, bevor die Seite ihn aufgibt. */
const MAX_UNREAD_POLLS = 5;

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
  const { t, plural } = useT();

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
  >(null);
  /** Die Gruppe, in der angelegt wird. */
  const [scope, setScope] = useState('');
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
          onOtherKind={() => {
            setDialog(null);
            setKindDialog(true);
          }}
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
    create: (name) =>
      void withGroup((created) => {
        setScope(name ?? created ?? '');
        setDialog({ kind: 'proxy', edit: null });
      }),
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
