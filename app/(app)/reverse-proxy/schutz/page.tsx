'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Ban, Bot, Loader2, Plus, RefreshCw, Route, ScanSearch, Undo2, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { useConfirm } from '@/components/ConfirmDialog';
import { errorText } from '@/components/errorText';
import ErrorNote from '@/components/ErrorNote';
import PageHeading from '@/components/PageHeading';
import Select from '@/components/Select';
import { SkeletonRows } from '@/components/Skeleton';
import { usePolling } from '@/components/usePolling';
import { startRun, subscribeRunFinished } from '@/components/runs/runs';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { formatCount, msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import {
  BAN_DEFAULT,
  BAN_HITS,
  SURGE_RATE,
  type BanDuration,
  type BotDifficulty,
  type BotMode,
  type ProbeMode,
  type ShieldSettings,
} from '@/lib/haproxy/shield';
import type { ShieldOverview } from '@/lib/haproxy/shield-actions';

const POLL_MS = 15_000;

const PROBE_OPTIONS: { value: ProbeMode; label: string }[] = [
  { value: 'off', label: msgid('Aus') },
  { value: 'log', label: msgid('Nur melden') },
  { value: 'block', label: msgid('Ablehnen') },
];

const PROBE_TEXT: Record<ProbeMode, string> = {
  off: msgid('Anfragen werden nicht auf Angriffsmuster geprüft.'),
  log: msgid('Treffer stehen im Log mit dem Vermerk {muster}. Abgelehnt wird nichts.'),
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

/** Was das Formular hält: Zahlen als Text, damit man sie leeren und neu tippen kann. */
interface Draft extends Omit<ShieldSettings, 'ban' | 'surgeRate'> {
  ban: { hits: string; duration: BanDuration } | null;
  surgeRate: string;
}

function toDraft(settings: ShieldSettings): Draft {
  return {
    ...settings,
    ban: settings.ban ? { hits: String(settings.ban.hits), duration: settings.ban.duration } : null,
    surgeRate: String(settings.surgeRate),
    freePaths: settings.freePaths.length > 0 ? [...settings.freePaths] : [''],
  };
}

function toSettings(draft: Draft): ShieldSettings {
  return {
    ...draft,
    ban: draft.ban && draft.probes === 'block' ? { hits: Number(draft.ban.hits), duration: draft.ban.duration } : null,
    surgeRate: Number(draft.surgeRate),
    freePaths: draft.freePaths.map((path) => path.trim()).filter(Boolean),
  };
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

export default function ShieldPage() {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t, plural, locale } = useT();
  const [data, setData] = useState<ShieldOverview | null>(null);
  /** `null`: das Formular zeigt den Stand der Datei. */
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/haproxy/shield');
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      setData(body.data as ShieldOverview);
      setError('');
    } catch (err) {
      setError(errorText(err, t('Die Schutzregeln konnten nicht geladen werden.')));
    }
  }, [apiFetch, t]);

  useEffect(() => {
    void load();
  }, [load]);
  usePolling(load, POLL_MS);

  // Der Entwurf bleibt stehen: nach einem gescheiterten Lauf weicht er weiter vom Stand der
  // Datei ab, nach einem gelungenen ist er derselbe.
  useEffect(() => subscribeRunFinished((ref) => void (ref.kind === 'haproxy' && load())), [load]);

  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([load(), new Promise((resolve) => setTimeout(resolve, 400))]);
    } finally {
      setRefreshing(false);
    }
  }

  const saved = data?.settings ?? null;
  const form = draft ?? (saved ? toDraft(saved) : null);
  // Ein von Hand geänderter Block wird nur ersetzt, wenn jemand das hier ausdrücklich beginnt.
  const replacing = data !== null && !data.error && saved === null && draft !== null;
  const dirty = replacing || (form !== null && saved !== null && JSON.stringify(toSettings(form)) !== JSON.stringify(saved));
  const change = (patch: Partial<Draft>) => form && setDraft({ ...form, ...patch });

  async function save() {
    if (!form) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/haproxy/shield', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shield: { ...toSettings(form), ...(replacing ? { replace: true } : {}) } }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      startRun({ kind: 'haproxy', id: body.data.runId as string, label: t('Schutzregeln') });
    } catch (err) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Unbekannter Fehler.')) });
    } finally {
      setSaving(false);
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
  const hits = data?.hits ?? null;

  return (
    <>
      <div className="page-header">
        <PageHeading title={t('Schutzregeln')} note={t('Was HAProxy selbst abweist, ohne weiteren Dienst')} />
        <div className="page-actions">
          <button className="btn btn-secondary" onClick={refresh} disabled={refreshing}>
            {refreshing ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
            {t('Aktualisieren')}
          </button>
          {form && dirty && (
            <button className="btn btn-ghost" onClick={() => setDraft(null)} disabled={saving}>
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
        <div className="alert alert-warning sys-block hapm-flag">
          <AlertTriangle size={16} strokeWidth={1.5} />
          <div className="hapm-flag-body">
            <strong>{t('Die Schutzregeln in der Konfiguration sind von Hand geändert.')}</strong>
            <span>
              {draft
                ? t('Speichern ersetzt den Block „# Schutzregeln“. Eigene Zeilen darin gehen verloren.')
                : t('Sie wirken weiter. Bearbeiten lassen sie sich hier erst, wenn Tyto den Block neu schreiben darf.')}
            </span>
          </div>
          {!draft && data.guess && (
            <div className="hapm-flag-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDraft(toDraft(data.guess!))}>
                {t('Block ersetzen')}
              </button>
            </div>
          )}
        </div>
      )}
      {!data && !error && <SkeletonRows />}

      {form && (
        <div className="hapm-fit">
          <div className="hapm-main-side">
            <div className="hapm-stack">
              <section className="card">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">
                      <ScanSearch size={16} strokeWidth={1.5} />
                      {t('Angriffsmuster')}
                      <InfoHint
                        text={t(
                          'Gesucht wird nach Dateien, die nie öffentlich sein sollen (.env, .git, Sicherungen), nach Ausbrüchen aus dem Verzeichnis, bekannten Einbruchsversuchen in Adresse und Parametern und nach Scannern, die sich selbst nennen. Der Rumpf einer Anfrage wird nicht gelesen, das kann CrowdSec.'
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
                        <div className="form-section-sub">{t('Gilt für alle Ziele. Admin-IPs sind ausgenommen.')}</div>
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
                      value={form.difficulty}
                      onChange={(difficulty) => change({ difficulty: difficulty as BotDifficulty })}
                      options={DIFFICULTY_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))}
                    />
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
                  <div>
                    <h2 className="card-title">
                      <Route size={16} strokeWidth={1.5} />
                      {t('Pfade ohne Prüfung')}
                    </h2>
                    <p className="card-subtitle">{t('Anfang der Adresse, etwa /api/webhook. Gilt für alle Ziele.')}</p>
                  </div>
                </div>
                <div className="form-list">
                  {form.freePaths.map((path, index) => (
                    <div className="form-list-row" key={index}>
                      <input
                        className="form-input mono"
                        value={path}
                        placeholder="/api/"
                        aria-label={t('Pfad {index}', { index: index + 1 })}
                        onChange={(event) =>
                          change({ freePaths: form.freePaths.map((entry, i) => (i === index ? event.target.value : entry)) })
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        aria-label={t('Entfernen')}
                        onClick={() => {
                          const rest = form.freePaths.filter((_, i) => i !== index);
                          change({ freePaths: rest.length > 0 ? rest : [''] });
                        }}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ))}
                  <div>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => change({ freePaths: [...form.freePaths, ''] })}>
                      <Plus size={14} />
                      {t('Pfad hinzufügen')}
                    </button>
                  </div>
                </div>
              </section>
            </div>

            <div className="hapm-side">
              <section className="card">
                <div className="card-header">
                  <h2 className="card-title">
                    <Ban size={16} strokeWidth={1.5} />
                    {t('Auffällige Adressen')}
                    <InfoHint
                      text={t(
                        'Aus dem Speicher von HAProxy. Nach jeder Änderung an der Konfiguration beginnt die Zählung von vorn.'
                      )}
                    />
                  </h2>
                  {saved?.ban && (hits?.length ?? 0) > 1 && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => release(null)}>
                      {t('Alle freigeben')}
                    </button>
                  )}
                </div>
                {!saved?.ban ? (
                  <p className="form-hint">{t('Gezählt wird, sobald wiederholte Treffer gesperrt werden.')}</p>
                ) : hits === null ? (
                  <p className="form-hint">{t('HAProxy antwortet nicht.')}</p>
                ) : hits.length === 0 ? (
                  <p className="form-hint">{t('Zurzeit niemand.')}</p>
                ) : (
                  <div className="dash-kv">
                    {hits.slice(0, 50).map((hit) => (
                      <div className="dash-kv-row" key={hit.address}>
                        <span className="dash-kv-label mono">{hit.address}</span>
                        <span className="hapm-form-actions">
                          {saved.ban && hit.hits >= saved.ban.hits ? (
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

              <section className="card">
                <div className="card-header">
                  <h2 className="card-title">{t('Ziele mit Bot-Prüfung')}</h2>
                </div>
                {checked.length === 0 ? (
                  <p className="form-hint">{t('Keins. Einschalten lässt sie sich am Ziel unter „Schutz“.')}</p>
                ) : (
                  <div className="dash-kv">
                    {checked.map((target) => (
                      <div className="dash-kv-row" key={target.id}>
                        <Link href={target.scopeSlug ? `/reverse-proxy/${target.scopeSlug}` : '/reverse-proxy'}>
                          {target.domains[0] ?? target.id}
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
