'use client';

import { Suspense } from 'react';
import { ListTree, Users } from 'lucide-react';
import AreaTabs, { useArea, type Area } from '@/components/AreaTabs';
import PageHeading from '@/components/PageHeading';
import GeoipPanel from '@/components/reverse-proxy/GeoipPanel';
import OriginsPanel from '@/components/reverse-proxy/OriginsPanel';
import { SkeletonRows } from '@/components/Skeleton';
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
  const [area, select] = useArea(AREAS, '/besucher');
  return (
    <>
      <div className="page-header">
        <PageHeading title={t('Besucher')} note={t('Woher sie kommen und was hinter ihren Adressen steht.')} />
      </div>
      <AreaTabs areas={AREAS} value={area} onChange={select} />
      {area === 'herkunft' ? <OriginsPanel /> : <GeoipPanel />}
    </>
  );
}
