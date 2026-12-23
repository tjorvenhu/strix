'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Hourglass, Plug, Users, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import CountryFlag from '@/components/CountryFlag';
import ErrorNote from '@/components/ErrorNote';
import { errorText } from '@/components/errorText';
import { SkeletonKpis, SkeletonRows } from '@/components/Skeleton';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import { countryName } from '@/lib/country-flags';
import type { ConnectionGroup, ConnectionsView } from '@/lib/haproxy/connections';
import { formatCount, formatDuration, formatTime } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { BarList } from '@/ui/charts/BarList';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { Roll } from '@/ui/primitives/Roll';
import { Overlay } from '@/ui/tool/Overlay';

const POLL_MS = 3_000;
/** Eine Anfrage, die so lange läuft, ist ein Download oder eine offene Leitung: dann steht die Dauer dabei. */
const LONG_SECONDS = 60;

/**
 * Wer gerade verbunden ist, je Adresse: wie viele Verbindungen, und wohin gerade etwas läuft.
 * Es aktualisiert sich selbst. Ein Klick auf eine Adresse zeigt alles, was sie aufgerufen hat.
 */
export default function ConnectionsSheet({
  scope,
  nameOf,
  onAddress,
  onClose,
}: {
  /** Der Dienst, für den die Seite gerade steht. Leer: alle. */
  scope: string;
  nameOf: (backend: string) => string;
  onAddress: (address: string) => void;
  onClose: () => void;
}) {
  const { apiFetch } = useApp();
  const { t, plural, locale } = useT();
  const [data, setData] = useState<ConnectionsView | null>(null);
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/haproxy/stats/connections${scope ? `?scope=${encodeURIComponent(scope)}` : ''}`);
      const answer = await res.json();
      if (!res.ok || !answer.success) throw new Error(answer.error);
      setData(answer.data as ConnectionsView);
      setError('');
    } catch (err: unknown) {
      setError(errorText(err, t('Die offenen Verbindungen konnten nicht geladen werden.')));
    }
  }, [apiFetch, scope, t]);

  useMountedLoad(load);
  usePolling(load, POLL_MS);

  useEffect(() => {
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function doing(group: ConnectionGroup): string {
    if (group.targets.length === 0) return t('Offen, gerade ohne Anfrage');
    return group.targets
      .map(({ backend, seconds }) =>
        seconds < LONG_SECONDS
          ? nameOf(backend)
          : t('{name} seit {duration}', {
              name: nameOf(backend),
              duration: formatDuration(locale, seconds * 1000, new Date(0).toISOString()),
            })
      )
      .join(', ');
  }

  return (
    <Overlay className="sheet-overlay" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <section ref={panel} className="sheet" role="dialog" aria-modal="true" aria-label={t('Offene Verbindungen')} tabIndex={-1}>
        <header className="sheet__head">
          <div className="sheet__heading">
            <h2 className="sheet__title">
              {t('Offene Verbindungen')}
              <InfoHint
                text={t(
                  'Ein Browser lässt seine Verbindung nach dem Laden einer Seite noch offen, um beim nächsten Klick schneller zu sein. Solche Verbindungen zählen mit, auch wenn gerade nichts darüber läuft.'
                )}
              />
            </h2>
            <p className="sheet__sub">
              {[scope && nameOf(scope), data && t('Stand {time}', { time: formatTime(locale, data.at, true) })].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </header>

        <div className="sheet__body">
          {error && (
            <div className="alert alert-danger">
              <ErrorNote text={error} />
            </div>
          )}
          {!data ? (
            !error && (
              <div className="sheet__level">
                <SkeletonKpis count={3} />
                <SkeletonRows count={5} />
              </div>
            )
          ) : data.total === 0 ? (
            <div className="empty-state">
              <Plug size={40} strokeWidth={1.5} />
              <h3>{t('Gerade ist niemand verbunden')}</h3>
              <p>{t('Neue Verbindungen erscheinen hier von selbst.')}</p>
            </div>
          ) : (
            <div className="sheet__level">
              <div className="kpi-grid connection-kpis">
                {[
                  { label: t('Verbindungen'), icon: <Plug size={16} />, value: data.total },
                  { label: t('Davon aktiv'), icon: <Activity size={16} />, value: data.active },
                  { label: t('Adressen'), icon: <Users size={16} />, value: data.addresses },
                ].map((tile) => (
                  <div className="kpi" key={tile.label}>
                    <span className="kpi-icon">{tile.icon}</span>
                    <span className="kpi-body">
                      <span className="kpi-value"><Roll value={formatCount(locale, tile.value)} /></span>
                      <span className="kpi-label">{tile.label}</span>
                    </span>
                  </div>
                ))}
              </div>
              {!data.complete && (
                <div className="alert alert-info">
                  <Hourglass size={16} />
                  <span>{t('Nur Verbindungen mit laufender Anfrage. Die übrigen ließen sich nicht lesen.')}</span>
                </div>
              )}
              <BarList
                items={data.groups.map((group) => ({
                  key: group.address,
                  label: <span className="mono">{group.address}</span>,
                  icon: group.country ? <CountryFlag code={group.country} title={countryName(group.country, locale)} /> : undefined,
                  value: group.connections,
                  detail: doing(group),
                }))}
                onSelect={onAddress}
              />
              {data.addresses > data.groups.length && (
                <p className="sheet__note">
                  {plural(data.addresses - data.groups.length, {
                    one: 'Dazu eine weitere Adresse.',
                    other: 'Dazu {count} weitere Adressen.',
                  })}
                </p>
              )}
            </div>
          )}
        </div>
      </section>
    </Overlay>
  );
}
