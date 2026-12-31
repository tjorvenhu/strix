'use client';

import { formatDate } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Bis wann ein Zertifikat gilt: das Datum, ab `warnDays` davor als Warnung und danach als Fehler. */
export default function ExpiryBadge({ notAfter, warnDays, now }: { notAfter: string | null; warnDays: number; now: number }) {
  const { t, locale } = useT();
  if (!notAfter) return <span style={{ color: 'var(--text-secondary)' }}>{t('Nicht lesbar')}</span>;
  const days = Math.floor((Date.parse(notAfter) - now) / DAY_MS);
  const date = formatDate(locale, notAfter);
  if (days >= warnDays && days >= 0) return date;
  return (
    <span className={`badge-status ${days < 0 ? 'badge-danger' : 'badge-warning'}`}>
      <span className="dot" />
      {days < 0 ? t('Abgelaufen am {date}', { date }) : t('Läuft am {date} ab', { date })}
    </span>
  );
}
