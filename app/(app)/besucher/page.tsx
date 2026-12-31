'use client';

import { Suspense } from 'react';
import { ListTree, Users } from 'lucide-react';
import AccessLock from '@/components/AccessLock';
import AreaTabs, { useArea, type Area } from '@/components/AreaTabs';
import PageHeading from '@/components/PageHeading';
import GeoipPanel from '@/components/reverse-proxy/GeoipPanel';
import OriginsPanel from '@/components/reverse-proxy/OriginsPanel';
import { SkeletonRows } from '@/components/Skeleton';
import { useAllowed } from '@/components/useAllowed';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

type VisitorArea = 'herkunft' | 'listen';

const AREAS: Area<VisitorArea>[] = [
  { key: 'herkunft', label: msgid('Woher sie kommen'), icon: Users },
  { key: 'listen', label: msgid('Listen und Tabellen'), icon: ListTree },
];

export default function VisitorsPage() {
  // `useSearchParams` verlangt eine Suspense-Grenze, sonst scheitert der Build.
  return (
    <Suspense fallback={<SkeletonRows />}>
      <Visitors />
    </Suspense>
  );
}

function Visitors() {
  const { t } = useT();
  const allowed = useAllowed();
  // Die Listen gehören zu den Einstellungen von Strix, wer kam, zu den Zielen.
  const areas = allowed('GET /api/geoip') ? AREAS : AREAS.slice(0, 1);
  const [area, select] = useArea(areas, '/besucher');
  return (
    <>
      <div className="page-header">
        <PageHeading title={t('Besucher')} note={t('Woher sie kommen und was hinter ihren Adressen steht.')} />
      </div>
      {areas.length > 1 && <AreaTabs areas={areas} value={area} onChange={select} />}
      {area === 'herkunft' ? <OriginsPanel /> : <AccessLock action="PATCH /api/geoip"><GeoipPanel /></AccessLock>}
    </>
  );
}
