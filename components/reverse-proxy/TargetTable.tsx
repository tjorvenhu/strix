'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, Bot, KeyRound, Lock, Search } from 'lucide-react';
import BrandLogo from '@/components/BrandLogo';
import Select from '@/components/Select';
import { scopeLabel, scopeSlug, type HaproxyService, type ServiceHealth } from '@/lib/haproxy/config';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import type { ProxyRow } from './types';

const HEALTH: Record<ServiceHealth, { cls: string; label: string }> = {
  up: { cls: 'badge-success', label: msgid('Erreichbar') },
  partial: { cls: 'badge-warning', label: msgid('Teilweise erreichbar') },
  down: { cls: 'badge-danger', label: msgid('Nicht erreichbar') },
  unknown: { cls: 'badge-neutral', label: msgid('Nicht geprüft') },
};

/** Wohin ein Ziel zeigt, in einer Zeile. Weitere Server stehen als Zahl dahinter. */
function destination(service: HaproxyService): { text: string; more: number } {
  if (service.redirect) return { text: service.redirect.to, more: 0 };
  const scheme = service.backendTls === 'off' ? 'http' : 'https';
  const first = service.servers[0];
  return { text: first ? `${scheme}://${first.target}` : '', more: Math.max(0, service.servers.length - 1) };
}

/**
 * Alle Ziele aller Gruppen in einer Liste: die Antwort auf „wohin zeigt diese
 * Domain", ohne vorher die Gruppe zu kennen. Bearbeitet wird auf der Seite der
 * Gruppe, dorthin führt jede Zeile (`?dienst=`).
 */
export default function TargetTable({ proxy }: { proxy: ProxyRow }) {
  const { t, plural } = useT();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('');

  const managed = useMemo(() => proxy.services.filter((service) => service.scope !== null), [proxy.services]);
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return managed
      .filter((service) => !scope || service.scope === scope)
      .filter(
        (service) =>
          !needle ||
          service.domains.some((domain) => domain.includes(needle)) ||
          destination(service).text.toLowerCase().includes(needle)
      )
      .sort((a, b) => (a.domains[0] ?? a.id).localeCompare(b.domains[0] ?? b.id, 'de'));
  }, [managed, query, scope]);

  if (managed.length === 0) return null;
  const scopes = [...new Set(managed.map((service) => service.scope as string))];

  return (
    <section className="table-wrap sys-block">
      <div className="target-tools">
        <label className="page-search">
          <Search size={16} aria-hidden="true" />
          <input
            className="form-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('Domain oder Ziel suchen')}
            aria-label={t('Domain oder Ziel suchen')}
          />
        </label>
        {scopes.length > 1 && (
          <div className="target-tools__scope">
            <Select
              value={scope}
              onChange={setScope}
              options={[
                { value: '', label: t('Alle Gruppen') },
                ...scopes.map((name) => ({ value: name, label: scopeLabel(name) })),
              ]}
            />
          </div>
        )}
        <span className="target-tools__count">
          {plural(rows.length, { one: '{count} Ziel', other: '{count} Ziele' })}
        </span>
      </div>
      <table className="table table-cards">
        <thead>
          <tr>
            <th>{t('Domains')}</th>
            <th>{t('Leitet an')}</th>
            <th>{t('Schutz')}</th>
            <th>{t('Zustand')}</th>
            <th>{t('Gruppe')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((service) => {
            const slug = scopeSlug(service.scope as string);
            const { text, more } = destination(service);
            const health = HEALTH[proxy.health[service.id] ?? 'unknown'];
            const locks: ReactNode[] = [];
            if (service.lockedDomains.length > 0) {
              locks.push(
                <span key="lock" className="badge-status badge-warning">
                  {service.passwordLock ? <KeyRound size={12} /> : <Lock size={12} />}
                  {t(service.passwordLock ? 'Passwort' : 'Nur Admin-IPs')}
                </span>
              );
            }
            if (service.botCheck) {
              locks.push(
                <span key="bot" className="badge-status badge-neutral">
                  <Bot size={12} />
                  {t('Bot-Prüfung')}
                </span>
              );
            }
            if (proxy.crowdsecInStack && (service.crowdsec || proxy.crowdsecGlobal)) {
              locks.push(
                <span key="crowdsec" className="badge-status badge-neutral">
                  <BrandLogo brand="crowdsec" size={12} />
                  CrowdSec
                </span>
              );
            }
            return (
              <tr key={service.id}>
                <td data-label="primary">
                  <Link href={`/reverse-proxy/${slug}?dienst=${encodeURIComponent(service.id)}`} className="target-name">
                    {service.domains[0] ?? service.id}
                  </Link>
                  {service.domains.length > 1 && (
                    <span className="badge-status badge-neutral" data-tooltip={service.domains.slice(1).join(', ')}>
                      +{service.domains.length - 1}
                    </span>
                  )}
                </td>
                <td data-label={t('Leitet an')}>
                  <span className="target-destination">
                    <ArrowRight size={14} aria-hidden="true" />
                    <span className="mono">{text}</span>
                    {more > 0 && <span className="badge-status badge-neutral">+{more}</span>}
                  </span>
                </td>
                <td data-label={t('Schutz')}>
                  {locks.length > 0 ? <span className="target-badges">{locks}</span> : <span className="hapm-muted">–</span>}
                </td>
                <td data-label={t('Zustand')}>
                  {service.redirect ? (
                    <span className="badge-status badge-neutral">{t('Weiterleitung')}</span>
                  ) : (
                    <span className={`badge-status ${health.cls}`}>
                      <span className="dot" />
                      {t(health.label)}
                    </span>
                  )}
                </td>
                <td data-label={t('Gruppe')}>
                  <Link href={`/reverse-proxy/${slug}`}>{scopeLabel(service.scope as string)}</Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="target-none">{t('Kein Ziel passt zur Suche.')}</p>}
    </section>
  );
}
