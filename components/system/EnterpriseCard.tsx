'use client';

import { Building2 } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { ENTERPRISE_TILES } from '@/components/system/features';
import FeatureTiles from '@/components/system/FeatureTiles';
import type { EnterpriseFeature } from '@/lib/enterprise-features';
import { useT } from '@/lib/i18n/react';

/** Was größere Umgebungen brauchen, einzeln an und aus. Was Ausschalten ausblendet und was nicht, steht in `lib/enterprise.ts`. */
export default function EnterpriseCard({ enabled, onChange }: { enabled: readonly EnterpriseFeature[]; onChange: (next: EnterpriseFeature[]) => Promise<void> }) {
  const { session } = useApp();
  const { t } = useT();

  return (
    <FeatureTiles
      icon={Building2}
      title={t('Enterprise-Funktionen')}
      hint={t('Ausschalten blendet eine Funktion nur aus. Was schon eingerichtet ist, läuft weiter und bleibt sichtbar.')}
      subtitle={t('Für größere Umgebungen. Anklicken schaltet an und aus.')}
      tiles={ENTERPRISE_TILES.map((tile) => ({
        ...tile,
        note: !enabled.includes(tile.key) && session.features?.[tile.key] === true ? t('Eingerichtet, bleibt sichtbar.') : undefined,
      }))}
      enabled={enabled}
      onChange={onChange}
      className=" is-seven"
    />
  );
}
