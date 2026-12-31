'use client';

import Link from '@/ui/tool/Link';
import { useRouter } from 'next/navigation';
import { ChevronRight, FileX, ShieldCheck, ShieldOff } from 'lucide-react';
import CountryFlag from '@/components/CountryFlag';
import ErrorNote from '@/components/ErrorNote';
import { SkeletonRows } from '@/components/Skeleton';
import { useAllowed } from '@/components/useAllowed';
import { useNow } from '@/components/useNow';
import { openDetail } from '@/components/details';
import RejectionSummary, { rejectionPeriod } from '@/components/reverse-proxy/RejectionSummary';
import { useRejections } from '@/components/reverse-proxy/useRejections';
import { countryName } from '@/lib/country-flags';
import { REJECTION_LABELS } from '@/lib/haproxy/rejections';
import { formatRelative } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

const PAGE = '/reverse-proxy/schutz?bereich=abgewiesen';
const LATEST = 5;

/** Wen HAProxy abgewiesen hat. Ist niemand dabei, bleibt eine Zeile: Ruhe braucht keine zwei Karten. */
export default function DefenseSection() {
  const { data, error } = useRejections();
  const { t, locale } = useT();
  const router = useRouter();
  // Die Zahlen gehören zu den Zielen, die Seite dahinter zu den Einstellungen von Strix.
  const linked = useAllowed()('GET /api/haproxy/shield');
  const now = useNow(30_000);

  if (!data) {
    return (
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t('Abgewiesen')}</h2>
        </div>
        {error ? (
          <div className="alert alert-danger">
            <ErrorNote text={error} />
          </div>
        ) : (
          <SkeletonRows count={2} />
        )}
      </div>
    );
  }

  if (data.active && data.scanned === 0) {
    return (
      <div className="card defense-calm">
        <FileX size={20} />
        <div>
          <strong>{t('Es gibt kein Log zum Auswerten')}</strong>
          <span>{t('Im Log von HAProxy steht noch keine Zeile. Ob jemand abgewiesen wurde, ist deshalb unbekannt.')}</span>
        </div>
        <Link className="btn btn-secondary btn-sm" href="/reverse-proxy/logs?ansicht=haproxy">
          {t('Zum Log')}
        </Link>
      </div>
    );
  }

  if (data.total === 0) {
    return (
      <div className="card defense-calm">
        {data.active ? <ShieldCheck size={20} /> : <ShieldOff size={20} />}
        <div>
          <strong>{data.active ? t('Niemand abgewiesen') : t('Strix weist zurzeit niemanden ab')}</strong>
          <span>
            {data.active
              ? rejectionPeriod(data, t, locale)
              : t('Schutzregeln halten Scanner und Angreifer von Ihren Websites fern.')}
          </span>
        </div>
        {linked && (
          <Link className="btn btn-secondary btn-sm" href="/reverse-proxy/schutz">
            {t('Schutzregeln ansehen')}
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="strix-cols">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">{t('Abgewiesen')}</h2>
            <p className="card-subtitle">{rejectionPeriod(data, t, locale)}</p>
          </div>
          {linked && (
            <Link className="btn btn-ghost btn-sm" href={PAGE}>
              {t('Alle ansehen')}
            </Link>
          )}
        </div>
        <RejectionSummary data={data} onReason={linked ? (kind) => router.push(`${PAGE}&grund=${kind}`) : undefined} />
      </div>
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t('Zuletzt abgewiesen')}</h2>
        </div>
        <div className="strix-list">
          {data.groups.slice(0, LATEST).map((group) => (
            <button
              key={`${group.kind} ${group.ip}`}
              type="button"
              className="activity-row defense-row"
             
              onClick={() => openDetail({ kind: 'address', value: group.ip })}
              aria-label={t('Einzelheiten zu {name}', { name: group.ip })}
            >
              <span className="activity-row-text">
                <span className="activity-row-name mono">
                  {group.country && <CountryFlag code={group.country} title={countryName(group.country, locale)} />} {group.ip}
                </span>
                <span className="activity-row-sub">{t(REJECTION_LABELS[group.kind])}</span>
              </span>
              {group.last && <span className="activity-row-sub">{formatRelative(locale, now, group.last)}</span>}
              <ChevronRight size={14} className="viz-bars__go" aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
