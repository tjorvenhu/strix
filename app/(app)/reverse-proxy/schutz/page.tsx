'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Ban, Bot, ListX, Loader2, MapPin, Plus, RefreshCw, Route, ScanSearch, ShieldAlert, ShieldCheck, Undo2, UserX, X } from 'lucide-react';
import RefreshButton from '@/components/RefreshButton';
import AddressSheet, { AddressButton } from '@/components/reverse-proxy/AddressSheet';
import RejectionsPanel from '@/components/reverse-proxy/RejectionsPanel';
import {
  anyRuleActive, botCheckActive, draftAfterSave, rebaseDraft, toDraft, toSettings, type ShieldDraft,
} from '@/components/reverse-proxy/shieldDraft';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { useConfirm } from '@/components/ConfirmDialog';
import { errorText } from '@/components/errorText';
import ErrorNote from '@/components/ErrorNote';
import PageHeading from '@/components/PageHeading';
import Select from '@/components/Select';
import { SkeletonDetail, SkeletonRows } from '@/components/Skeleton';
import AreaTabs, { useArea, type Area } from '@/components/AreaTabs';
import ExperimentalBadge from '@/components/ExperimentalBadge';
import { usePolling } from '@/components/usePolling';
import { startRun, subscribeRunFinished } from '@/components/runs/runs';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { formatCount, formatRelative, msgid } from '@/lib/i18n';
import { useNow } from '@/components/useNow';
import { targetHref } from '@/lib/haproxy/target-links';
import { useT } from '@/lib/i18n/react';
import {
  BAN_DEFAULT,
  BAN_HITS,
  DEFAULT_SHIELD,
  GUARD_DEFAULT,
  GUARD_LOGINS,
  GUARD_SCANS,
  SURGE_RATE,
  type BanDuration,
  type BlocklistId,
  type BotDifficulty,
  type BotMode,
  type ProbeMode,
  type ShieldSettings,
} from '@/lib/haproxy/shield';
import { BLOCKLIST_SOURCES } from '@/lib/haproxy/blocklist-sources';
import type { ShieldOverview } from '@/lib/haproxy/shield-actions';

const POLL_MS = 15_000;

/**
 * Drei Reiter nach der Frage, die jemand hat: was wird abgewehrt, wer darf nie herein, wer
 * muss sich erst ausweisen. Dazu, was davon ausgenommen ist und wen es zuletzt traf. Gespeichert wird alles in einem
 * Vorgang, der Punkt am Reiter zeigt, wo sich etwas geändert hat.
 */
type ShieldArea = 'angriffe' | 'sperrlisten' | 'bots' | 'ausnahmen' | 'abgewiesen';

const AREAS: Area<ShieldArea>[] = [
  { key: 'angriffe', label: msgid('Angriffe'), icon: ScanSearch },
  { key: 'sperrlisten', label: msgid('Sperrlisten'), icon: ListX },
  { key: 'bots', label: msgid('Bot-Prüfung'), icon: Bot },
  { key: 'ausnahmen', label: msgid('Ausnahmen'), icon: ShieldCheck },
  { key: 'abgewiesen', label: msgid('Abgewiesen'), icon: ShieldAlert },
];

const AREA_FIELDS: Record<ShieldArea, (keyof ShieldSettings)[]> = {
  angriffe: ['probes', 'ban', 'guard'],
  sperrlisten: ['lists'],
  bots: ['bot', 'surgeRate', 'difficulty'],
  ausnahmen: ['freePaths', 'freeIps'],
  abgewiesen: [],
};

const PROBE_OPTIONS: { value: ProbeMode; label: string }[] = [
  { value: 'off', label: msgid('Aus') },
  { value: 'log', label: msgid('Nur melden') },
  { value: 'block', label: msgid('Ablehnen') },
];

const PROBE_TEXT: Record<ProbeMode, string> = {
  off: msgid('Anfragen werden nicht auf Angriffsmuster geprüft.'),
  log: msgid('Treffer werden nur im Log vermerkt. Abgelehnt wird nichts.'),
  block: msgid('Treffer bekommen 403 und stehen im Log.'),
};

const BOT_OPTIONS: { value: BotMode; label: string }[] = [
  { value: 'targets', label: msgid('Einzelne Ziele') },
  { value: 'surge', label: msgid('Bei Andrang') },
  { value: 'always', label: msgid('Alle Besucher') },
];

const BOT_TEXT: Record<BotMode, string> = {
  targets: msgid('Geprüft wird nur, wo es am Ziel eingeschaltet ist.'),
  surge: msgid('Ab dem Schwellwert löst jeder neue Besucher eine Aufgabe.'),
  always: msgid('Jeder neue Besucher aller Ziele löst eine Aufgabe.'),
};

const DIFFICULTY_OPTIONS: { value: BotDifficulty; label: string }[] = [
  { value: 'easy', label: msgid('Leicht') },
  { value: 'normal', label: msgid('Mittel') },
  { value: 'hard', label: msgid('Schwer, mehrere Sekunden') },
];

const DURATION_OPTIONS: { value: BanDuration; label: string }[] = [
  { value: '10m', label: msgid('10 Minuten') },
  { value: '1h', label: msgid('1 Stunde') },
  { value: '24h', label: msgid('24 Stunden') },
];

function toggleList(lists: BlocklistId[], id: BlocklistId, on: boolean): BlocklistId[] {
  // In der Reihenfolge der Quellen, damit Ein- und wieder Ausschalten nichts als geändert zeigt.
  return BLOCKLIST_SOURCES.map((source) => source.id).filter((entry) => (entry === id ? on : lists.includes(entry)));
}

function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (next: T) => void;
}) {
  const { t } = useT();
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'active' : ''}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {t(option.label)}
        </button>
      ))}
    </div>
  );
}

/** Eine Liste aus Textfeldern. Es bleibt immer eines stehen, in das man tippen kann. */
function EntryList({
  values,
  onChange,
  placeholder,
  label,
  add,
  disabled,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  label: (index: number) => string;
  add: string;
  disabled: boolean;
}) {
  const { t } = useT();
  return (
    <div className="form-list">
      {values.map((value, index) => (
        <div className="form-list-row" key={index}>
          <input
            className="form-input mono"
            value={value}
            placeholder={placeholder}
            aria-label={label(index + 1)}
            disabled={disabled}
            onChange={(event) => onChange(values.map((entry, i) => (i === index ? event.target.value : entry)))}
          />
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            aria-label={t('Entfernen')}
            disabled={disabled}
            onClick={() => {
              const rest = values.filter((_, i) => i !== index);
              onChange(rest.length > 0 ? rest : ['']);
            }}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => onChange([...values, ''])}>
          <Plus size={14} />
          {add}
        </button>
      </div>
    </div>
  );
}

export default function ShieldPage() {
  return (
    <Suspense fallback={<SkeletonRows />}>
      <Shield />
    </Suspense>
  );
}

function Shield() {
  const [area, selectArea] = useArea(AREAS, '/reverse-proxy/schutz');
  const [address, setAddress] = useState<string | null>(null);
  const now = useNow(60_000);
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t, plural, locale } = useT();
  const [data, setData] = useState<ShieldOverview | null>(null);
  /** Der Entwurf und der Stand der Datei, von dem er ausgeht. `null`: das Formular zeigt die Datei. */
  const [edited, setEdited] = useState<{ draft: ShieldDraft; base: ShieldSettings } | null>(null);
  /** Der eigene Lauf samt dem Entwurf, den er schreibt. */
  const [ownRun, setOwnRun] = useState<{ id: string; sent: ShieldDraft } | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);

  // Takt, Läufe und Speichern können sich überholen: es zählt die Antwort auf die letzte Anfrage.
  const requestId = useRef(0);
  /** Liefert den gelesenen Stand der Regeln, `null` ohne einen. */
  const load = useCallback(async (): Promise<ShieldSettings | null> => {
    const id = ++requestId.current;
    try {
      const res = await apiFetch('/api/haproxy/shield');
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      const next = body.data as ShieldOverview;
      const settings = next.settings ?? next.guess;
      if (id === requestId.current) {
        setData(next);
        if (settings) setEdited((current) => current && { draft: rebaseDraft(current.draft, current.base, settings), base: settings });
        setError('');
      }
      return settings;
    } catch (err) {
      if (id === requestId.current) setError(errorText(err, t('Die Schutzregeln konnten nicht geladen werden.')));
      return null;
    }
  }, [apiFetch, t]);

  useEffect(() => {
    void load();
  }, [load]);
  usePolling(() => void load(), POLL_MS);

  // Erst nachladen, dann den Entwurf verwerfen: sonst stünde kurz der alte Stand da. Nach einem
  // gescheiterten Lauf bleibt er, damit man ihn berichtigen kann.
  useEffect(
    () =>
      subscribeRunFinished((ref) => {
        if (ref.kind !== 'haproxy') return;
        void (async () => {
          const own = ownRun?.id === ref.id ? ownRun : null;
          const result = own
            ? await apiFetch(`/api/haproxy/runs/${own.id}`).then((res) => res.json()).catch(() => null)
            : null;
          await load();
          if (!own) return;
          setOwnRun((current) => (current === own ? null : current));
          if (result?.data?.status === 'success') setEdited((current) => (current && draftAfterSave(current.draft, own.sent) ? current : null));
        })();
      }),
    [apiFetch, load, ownRun]
  );

  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([load(), new Promise((resolve) => setTimeout(resolve, 400))]);
    } finally {
      setRefreshing(false);
    }
  }

  const saved = data?.settings ?? null;
  const draft = edited?.draft ?? null;
  const form = draft ?? (saved ? toDraft(saved) : null);
  // Ein von Hand geänderter Block wird nur ersetzt, wenn jemand das hier ausdrücklich beginnt.
  const replacing = data !== null && !data.error && saved === null && draft !== null;
  const botTargets = (data?.targets ?? []).some((target) => target.botCheck);
  const wanted = form && toSettings(form, botTargets);
  const dirty = replacing || (wanted !== null && saved !== null && JSON.stringify(wanted) !== JSON.stringify(saved));
  const areaDirty = (key: ShieldArea) => {
    if (!wanted || !saved || replacing) return false;
    return AREA_FIELDS[key].some((field) => JSON.stringify(wanted[field]) !== JSON.stringify(saved[field]));
  };
  const change = (patch: Partial<ShieldDraft>) => {
    const base = edited?.base ?? saved;
    if (form && base) setEdited({ draft: { ...form, ...patch }, base });
  };

  const ruleActive = form !== null && anyRuleActive(form, botTargets);
  const botActive = form !== null && botCheckActive(form, botTargets);
  const hasExceptions = form !== null && [...form.freePaths, ...form.freeIps].some((entry) => entry.trim() !== '');

  async function save() {
    if (!edited) return;
    setSaving(true);
    try {
      // Gespeichert wird der ganze Block: was seit dem letzten Takt dazukam, muss vorher hinein.
      const current = await load();
      const sent = current ? rebaseDraft(edited.draft, edited.base, current) : edited.draft;
      const res = await apiFetch('/api/haproxy/shield', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shield: { ...toSettings(sent, botTargets), ...(replacing ? { replace: true } : {}) } }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      setOwnRun({ id: body.data.runId as string, sent });
      startRun({ kind: 'haproxy', id: body.data.runId as string, label: t('Schutzregeln') });
    } catch (err) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Unbekannter Fehler.')) });
    } finally {
      setSaving(false);
    }
  }

  async function fetchLists() {
    setFetching(true);
    try {
      const res = await apiFetch('/api/haproxy/shield/lists', { method: 'POST' });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      notify({
        variant: 'success',
        message: body.data.result === 'reloaded' ? t('Neue Einträge geholt und geladen.') : t('Die Listen sind auf dem neuesten Stand.'),
      });
      await load();
    } catch (err) {
      notify({ variant: 'error', title: t('Holen fehlgeschlagen'), message: errorText(err, t('Unbekannter Fehler.')) });
    } finally {
      setFetching(false);
    }
  }

  function release(address: string | null) {
    void confirm({
      title: address ? t('{address} freigeben?', { address }) : t('Alle Adressen freigeben?'),
      message: t('Die Treffer werden auf null gesetzt. Bei neuen Treffern greift die Sperre wieder.'),
      confirmLabel: t('Freigeben'),
      variant: 'warning',
      onConfirm: async () => {
        const res = await apiFetch('/api/haproxy/shield/hits', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(address ? { address } : {}),
        });
        const body = await res.json();
        if (!res.ok || !body.success) throw new Error(body.error);
        notify({ variant: 'success', message: t('Freigegeben') });
        await load();
      },
    });
  }

  const checked = (data?.targets ?? []).filter((target) => target.botCheck);
  const exempt = (data?.targets ?? []).filter((target) => target.guardExempt);
  const counting = Boolean(saved?.ban || saved?.guard);
  const hits = data?.hits ?? null;

  return (
    <>
      <div className="page-header">
        <PageHeading
          title={
            <>
              {t('Schutzregeln')} <ExperimentalBadge />
            </>
          }
          note={t('Was HAProxy selbst abweist, ohne weiteren Dienst')}
        />
        <div className="page-actions">
          <RefreshButton busy={refreshing} onClick={refresh} />
          {form && dirty && (
            <button className="btn btn-ghost" onClick={() => setEdited(null)} disabled={saving}>
              <Undo2 size={16} />
              {t('Verwerfen')}
            </button>
          )}
          <button className="btn btn-primary" onClick={() => void save()} disabled={!dirty || saving}>
            {saving && <Loader2 size={16} className="spin" />}
            {t('Speichern')}
          </button>
        </div>
      </div>

      {(error || data?.error) && (
        <div className="alert alert-danger sys-block">
          <ErrorNote text={error || t(data?.error ?? '')} />
        </div>
      )}
      {data && !data.error && !saved && (
        <div className="alert alert-warning sys-block strix-flag">
          <AlertTriangle size={16} strokeWidth={1.5} />
          <div className="strix-flag-body">
            <strong>{t('Die Schutzregeln in der Konfiguration sind von Hand geändert.')}</strong>
            <span>
              {draft
                ? t('Speichern ersetzt die Regeln durch die von Strix. Eigene Ergänzungen gehen verloren.')
                : t('Sie wirken weiter. Bearbeiten lassen sie sich hier erst, wenn Strix sie neu schreiben darf.')}
            </span>
          </div>
          {!draft && data.guess && (
            <div className="strix-flag-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEdited({ draft: toDraft(data.guess!), base: data.guess! })}>
                {t('Neu schreiben')}
              </button>
            </div>
          )}
        </div>
      )}
      {!data && !error && (
        <>
          <AreaTabs areas={AREAS} value={area} onChange={selectArea} />
          <SkeletonDetail />
        </>
      )}

      {form && (
        <>
          <AreaTabs areas={AREAS} value={area} onChange={selectArea} dirty={areaDirty} />
          {/* Auch in den anderen Reitern, sobald mit der letzten Regel Ausnahmen wegfielen. */}
          {!ruleActive && (area === 'ausnahmen' || (dirty && hasExceptions)) && (
            <div className="alert alert-warning sys-block">
              <span>{t('Ausnahmen gibt es nur, solange eine Schutzregel eingeschaltet ist. Ohne Regel speichert Strix sie nicht.')}</span>
            </div>
          )}
          <div className="strix-fit">
            {area === 'angriffe' && (
              <div className="strix-main-side">
                <div className="strix-stack">
                  <section className="card">
                    <div className="card-header">
                      <div>
                        <h2 className="card-title">
                          <ScanSearch size={16} strokeWidth={1.5} />
                          {t('Angriffsmuster')}
                          <InfoHint
                            text={t(
                              'Gesucht wird nach Dateien, die nie öffentlich sein sollen (.env, .git, Sicherungen), nach Ausbrüchen aus dem Verzeichnis, bekannten Einbruchsversuchen in Adresse und Parametern und nach Scannern, die sich selbst nennen. Der Rumpf einer Anfrage wird nicht gelesen.'
                            )}
                          />
                        </h2>
                        <p className="card-subtitle">{t(PROBE_TEXT[form.probes], { muster: '{muster}' })}</p>
                      </div>
                      <Segments
                        label={t('Angriffsmuster')}
                        value={form.probes}
                        options={PROBE_OPTIONS}
                        onChange={(probes) => change({ probes })}
                      />
                    </div>
                    {form.probes === 'block' && (
                      <div className="form-subsection">
                        <div className="form-subsection-head">
                          <div>
                            <div className="form-section-title">{t('Wiederholte Treffer sperren')}</div>
                            <div className="form-section-sub">{t('Gilt für alle Ziele.')}</div>
                          </div>
                          <label className="toggle-switch">
                            <input
                              type="checkbox"
                              checked={form.ban !== null}
                              onChange={(event) =>
                                change({
                                  ban: event.target.checked ? { hits: String(BAN_DEFAULT.hits), duration: BAN_DEFAULT.duration } : null,
                                })
                              }
                              aria-label={t('Wiederholte Treffer sperren')}
                            />
                            <span className="toggle-slider" />
                          </label>
                        </div>
                        {form.ban && (
                          <div className="form-row">
                            <div className="form-group">
                              <label className="form-label" htmlFor="shield-hits">
                                {t('Nach so vielen Treffern')}
                              </label>
                              <input
                                id="shield-hits"
                                className="form-input"
                                type="number"
                                min={BAN_HITS.min}
                                max={BAN_HITS.max}
                                value={form.ban.hits}
                                onChange={(event) => form.ban && change({ ban: { ...form.ban, hits: event.target.value } })}
                              />
                            </div>
                            <div className="form-group">
                              <span className="form-label">{t('Dauer nach dem letzten Treffer')}</span>
                              <Select
                                value={form.ban.duration}
                                onChange={(duration) =>
                                  form.ban && change({ ban: { ...form.ban, duration: duration as BanDuration } })
                                }
                                options={DURATION_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                  <section className="card">
                    <div className="card-header">
                      <div>
                        <h2 className="card-title">
                          <UserX size={16} strokeWidth={1.5} />
                          {t('Auffälliges Verhalten')}
                          <InfoHint
                            text={t(
                              'Eine gescheiterte Anmeldung ist eine Antwort 401 oder 403 auf ein abgeschicktes Formular oder ein mitgesendetes Passwort. Anwendungen, die ein falsches Passwort anders beantworten, bleiben unbemerkt. Mehrere Menschen hinter einem Anschluss zählen zusammen. Adressen ohne Prüfung und die Oberfläche von Strix sind ausgenommen.'
                            )}
                          />
                        </h2>
                        <p className="card-subtitle">{t('Sperrt Adressen, die Passwörter raten oder nach Lücken suchen.')}</p>
                      </div>
                      <label className="toggle-switch">
                        <input
                          type="checkbox"
                          checked={form.guard !== null}
                          onChange={(event) =>
                            change({
                              guard: event.target.checked
                                ? { logins: String(GUARD_DEFAULT.logins), scans: String(GUARD_DEFAULT.scans), duration: GUARD_DEFAULT.duration }
                                : null,
                            })
                          }
                          aria-label={t('Auffälliges Verhalten')}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>
                    {form.guard && (
                      <>
                        <div className="form-row">
                          <div className="form-group">
                            <label className="form-label" htmlFor="guard-logins">
                              {t('Gescheiterte Anmeldungen')}
                            </label>
                            <input
                              id="guard-logins"
                              className="form-input"
                              type="number"
                              min={GUARD_LOGINS.min}
                              max={GUARD_LOGINS.max}
                              value={form.guard.logins}
                              placeholder={t('Nicht zählen')}
                              onChange={(event) => form.guard && change({ guard: { ...form.guard, logins: event.target.value } })}
                            />
                            <span className="form-hint">{t('In zehn Minuten. Leer: nicht zählen.')}</span>
                          </div>
                          <div className="form-group">
                            <label className="form-label" htmlFor="guard-scans">
                              {t('Seiten, die es nicht gibt')}
                            </label>
                            <input
                              id="guard-scans"
                              className="form-input"
                              type="number"
                              min={GUARD_SCANS.min}
                              max={GUARD_SCANS.max}
                              value={form.guard.scans}
                              placeholder={t('Nicht zählen')}
                              onChange={(event) => form.guard && change({ guard: { ...form.guard, scans: event.target.value } })}
                            />
                            <span className="form-hint">{t('In einer Minute. Leer: nicht zählen.')}</span>
                          </div>
                        </div>
                        <div className="form-group">
                          <span className="form-label">{t('Dauer der Sperre')}</span>
                          <Select
                            value={form.guard.duration}
                            onChange={(duration) => form.guard && change({ guard: { ...form.guard, duration: duration as BanDuration } })}
                            options={DURATION_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))}
                          />
                        </div>
                      </>
                    )}
                  </section>
                </div>
                <div className="strix-side">
                  <section className="card">
                    <div className="card-header">
                      <h2 className="card-title">
                        <Ban size={16} strokeWidth={1.5} />
                        {t('Gesperrte Adressen')}
                        <InfoHint
                          text={t(
                            'Aus dem Speicher von HAProxy. Nach jeder Änderung an der Konfiguration beginnt die Zählung von vorn.'
                          )}
                        />
                      </h2>
                      {counting && (hits?.length ?? 0) > 1 && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => release(null)}>
                          {t('Alle freigeben')}
                        </button>
                      )}
                    </div>
                    {!counting ? (
                      <p className="form-hint">{t('Hier stehen Adressen, sobald eine Sperre eingeschaltet ist.')}</p>
                    ) : hits === null ? (
                      <p className="form-hint">{t('HAProxy antwortet nicht.')}</p>
                    ) : hits.length === 0 ? (
                      <p className="form-hint">{t('Zurzeit niemand.')}</p>
                    ) : (
                      <div className="dash-kv">
                        {hits.slice(0, 50).map((hit) => (
                          <div className="dash-kv-row" key={`${hit.reason}-${hit.address}`}>
                            <span className="dash-kv-label">
                              <AddressButton ip={hit.address} onOpen={setAddress} />
                            </span>
                            <span className="strix-form-actions">
                              {hit.reason === 'behaviour' ? (
                                <span className="badge-status badge-danger">{t('Verhalten')}</span>
                              ) : saved?.ban && hit.hits >= saved.ban.hits ? (
                                <span className="badge-status badge-danger">{t('Gesperrt')}</span>
                              ) : (
                                <span className="badge-status badge-neutral">
                                  {plural(hit.hits, { one: '{count} Treffer', other: '{count} Treffer' })}
                                </span>
                              )}
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon btn-sm"
                                aria-label={t('{address} freigeben', { address: hit.address })}
                                data-tooltip={t('Freigeben')}
                                data-tooltip-pos="left"
                                onClick={() => release(hit.address)}
                              >
                                <X size={14} />
                              </button>
                            </span>
                          </div>
                        ))}
                        {hits.length > 50 && (
                          <p className="form-hint">{t('Und {count} weitere.', { count: formatCount(locale, hits.length - 50) })}</p>
                        )}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}
            {area === 'sperrlisten' && (
              <div className="strix-stack">
                <section className="card">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">
                        <ListX size={16} strokeWidth={1.5} />
                        {t('Öffentliche Sperrlisten')}
                        <InfoHint
                          text={t(
                            'Strix holt die eingeschalteten Listen einmal am Tag. Dabei geht nur die Anfrage nach der Datei hinaus, nichts über Ihre Besucher. Private Netze und Adressen ohne Prüfung trifft keine Liste.'
                          )}
                        />
                      </h2>
                      <p className="card-subtitle">{t('Wer darauf steht, bekommt 403 an jedem Ziel.')}</p>
                    </div>
                    {(saved?.lists.length ?? 0) > 0 && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void fetchLists()} disabled={fetching}>
                        {fetching ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                        {t('Jetzt holen')}
                      </button>
                    )}
                  </div>
                  <div className="strix-switch-list">
                    {BLOCKLIST_SOURCES.map((source) => {
                      const state = data?.lists.find((entry) => entry.id === source.id);
                      const on = form.lists.includes(source.id);
                      return (
                        <label className="strix-switch-row" key={source.id}>
                          <span className="strix-switch-text">
                            <span className="form-label">{t(source.label)}</span>
                            <span className="form-hint">{t(source.text)}</span>
                            {state?.at && (
                              <span className="form-hint">
                                {t('{count} Einträge, geholt {when}', {
                                  count: formatCount(locale, state.entries ?? 0),
                                  when: formatRelative(locale, now, state.at),
                                })}
                              </span>
                            )}
                            {state?.error && <span className="form-hint is-error">{state.error}</span>}
                          </span>
                          <span className="toggle-switch">
                            <input
                              type="checkbox"
                              checked={on}
                              onChange={(event) => change({ lists: toggleList(form.lists, source.id, event.target.checked) })}
                            />
                            <span className="toggle-slider" />
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}
            {area === 'bots' && (
              <div className="strix-cols">
                <section className="card">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">
                        <Bot size={16} strokeWidth={1.5} />
                        {t('Bot-Prüfung')}
                        <InfoHint
                          text={t(
                            'Der Browser löst eine kleine Rechenaufgabe und merkt sich das Ergebnis in einem Cookie, das vier bis acht Stunden und nur für sein Netz gilt. Es geht nichts an einen fremden Dienst. Programme ohne JavaScript kommen nicht durch.'
                          )}
                        />
                      </h2>
                      <p className="card-subtitle">{t(BOT_TEXT[form.bot])}</p>
                    </div>
                    <Segments label={t('Bot-Prüfung')} value={form.bot} options={BOT_OPTIONS} onChange={(bot) => change({ bot })} />
                  </div>
                  {form.bot === 'always' && (
                    <div className="alert alert-warning">
                      <span>
                        {t(
                          'Auch Apps, Suchmaschinen und Schnittstellen kommen dann nicht mehr durch. Deren Pfade unten eintragen, sonst fallen sie aus.'
                        )}
                      </span>
                    </div>
                  )}
                  <div className="form-row">
                    <div className="form-group">
                      <span className="form-label">{t('Schwierigkeit')}</span>
                      <Select
                        value={botActive ? form.difficulty : DEFAULT_SHIELD.difficulty}
                        onChange={(difficulty) => change({ difficulty: difficulty as BotDifficulty })}
                        options={DIFFICULTY_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))}
                        disabled={!botActive}
                      />
                      {!botActive && <span className="form-hint">{t('Wählbar, sobald die Bot-Prüfung irgendwo eingeschaltet ist.')}</span>}
                    </div>
                    {form.bot === 'surge' && (
                      <div className="form-group">
                        <label className="form-label" htmlFor="shield-surge">
                          {t('Ab Anfragen pro Sekunde')}
                        </label>
                        <input
                          id="shield-surge"
                          className="form-input"
                          type="number"
                          min={SURGE_RATE.min}
                          max={SURGE_RATE.max}
                          value={form.surgeRate}
                          onChange={(event) => change({ surgeRate: event.target.value })}
                        />
                      </div>
                    )}
                  </div>
                </section>
                <section className="card">
                  <div className="card-header">
                    <h2 className="card-title">{t('Ziele mit Bot-Prüfung')}</h2>
                  </div>
                  {checked.length === 0 ? (
                    <p className="form-hint">{t('Keins. Einschalten lässt sie sich am Ziel unter „Zugriff und Schutz“.')}</p>
                  ) : (
                    <div className="dash-kv">
                      {checked.map((target) => (
                        <div className="dash-kv-row" key={target.id}>
                          <Link href={target.scopeSlug ? targetHref(target.id) : '/reverse-proxy'}>
                            {target.domains[0] ?? target.id}
                          </Link>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
            {area === 'abgewiesen' && <RejectionsPanel />}
            {address && <AddressSheet ip={address} onClose={() => setAddress(null)} />}
            {area === 'ausnahmen' && (
              <div className="strix-stack">
                <section className="card">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">
                        <Route size={16} strokeWidth={1.5} />
                        {t('Pfade ohne Prüfung')}
                      </h2>
                      <p className="card-subtitle">{t('Anfang der Adresse, etwa /api/webhook. Gilt für alle Ziele.')}</p>
                    </div>
                  </div>
                  <EntryList
                    values={form.freePaths}
                    onChange={(freePaths) => change({ freePaths })}
                    placeholder="/api/"
                    label={(index) => t('Pfad {index}', { index })}
                    add={t('Pfad hinzufügen')}
                    disabled={!ruleActive}
                  />
                </section>
                <section className="card">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">
                        <MapPin size={16} strokeWidth={1.5} />
                        {t('Adressen ohne Prüfung')}
                      </h2>
                      <p className="card-subtitle">{t('Einzelne IPs oder Netze wie 10.0.0.0/8.')}</p>
                    </div>
                  </div>
                  <EntryList
                    values={form.freeIps}
                    onChange={(freeIps) => change({ freeIps })}
                    placeholder="203.0.113.7"
                    label={(index) => t('Adresse {index}', { index })}
                    add={t('Adresse hinzufügen')}
                    disabled={!ruleActive}
                  />
                </section>
                <section className="card">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">
                        <UserX size={16} strokeWidth={1.5} />
                        {t('Ziele ohne Verhaltensprüfung')}
                      </h2>
                      <p className="card-subtitle">{t('Ihre Fehler zählen nicht. Einstellen am Ziel unter „Zugriff und Schutz“.')}</p>
                    </div>
                  </div>
                  {exempt.length === 0 ? (
                    <p className="form-hint">{t('Keins.')}</p>
                  ) : (
                    <div className="dash-kv">
                      {exempt.map((target) => (
                        <div className="dash-kv-row" key={target.id}>
                          <Link href={target.scopeSlug ? targetHref(target.id) : '/reverse-proxy'}>{target.domains[0] ?? target.id}</Link>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
