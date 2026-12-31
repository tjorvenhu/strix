'use client';

import { Ban, Bot, FlaskConical, ScanSearch, UserX } from 'lucide-react';
import { useConfirm } from '@/components/ConfirmDialog';
import { startRun } from '@/components/runs/runs';
import FeatureTiles, { type FeatureTile } from '@/components/system/FeatureTiles';
import type { ExperimentalFeature } from '@/lib/haproxy/experimental-features';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

const TILES: FeatureTile<ExperimentalFeature>[] = [
  { key: 'patterns', icon: ScanSearch, title: msgid('Angriffsmuster'), text: msgid('Lehnt Anfragen ab, die nach einem Einbruch aussehen.') },
  { key: 'behaviour', icon: UserX, title: msgid('Auffälliges Verhalten'), text: msgid('Sperrt bei Passwortraten und beim Absuchen.') },
  { key: 'lists', icon: Ban, title: msgid('Sperrlisten'), text: msgid('Weist bekannte Angreifer ab, täglich aktualisiert.') },
  { key: 'bot', icon: Bot, title: msgid('Bot-Prüfung'), text: msgid('Neue Besucher lösen erst eine kleine Aufgabe.') },
];

/** Was experimentell ist, einzeln an und aus. Was das tut, steht in `lib/haproxy/experimental.ts`. */
export default function ExperimentalCard({
  enabled,
  onChange,
}: {
  enabled: readonly ExperimentalFeature[];
  /** Speichert und liefert den Lauf, der HAProxy nachzieht. `null`: keiner nötig. */
  onChange: (next: ExperimentalFeature[]) => Promise<string | null>;
}) {
  const confirm = useConfirm();
  const { t } = useT();

  return (
    <FeatureTiles
      icon={FlaskConical}
      title={t('Experimentelle Funktionen')}
      hint={t('Sie können auch gewollte Besucher aussperren. Eine Funktion wirkt erst, wenn Sie sie unter „Schutzregeln“ einstellen. Hier legen Sie fest, welche es dort gibt.')}
      subtitle={t('Schutz, der sich noch bewähren muss. Anklicken schaltet an und aus.')}
      tiles={TILES}
      enabled={enabled}
      confirmFirst={async (feature, on) =>
        on ||
        (await confirm({
          title: t('{name} ausschalten?', { name: t(TILES.find((tile) => tile.key === feature)!.title) }),
          message: t('Die Regeln dazu verschwinden aus HAProxy, Sperren daraus sind aufgehoben. Die Einstellungen bleiben für später erhalten.'),
          confirmLabel: t('Ausschalten'),
          variant: 'warning',
        }))
      }
      onChange={async (next) => {
        const runId = await onChange(next);
        if (runId) startRun({ kind: 'haproxy', id: runId, label: t('Experimentelle Funktionen') });
      }}
      className=" is-four"
    />
  );
}
