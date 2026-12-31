'use client';

import { Ban, Bot, FlaskConical, ScanSearch, UserX, type LucideIcon } from 'lucide-react';
import { useConfirm } from '@/components/ConfirmDialog';
import { startRun } from '@/components/runs/runs';
import FeatureSwitchCard from '@/components/system/FeatureSwitchCard';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

const FEATURES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: ScanSearch, title: msgid('Angriffsmuster'), text: msgid('Lehnt Anfragen ab, die nach einem Einbruch aussehen.') },
  { icon: UserX, title: msgid('Auffälliges Verhalten'), text: msgid('Sperrt bei Passwortraten und beim Absuchen.') },
  { icon: Ban, title: msgid('Sperrlisten'), text: msgid('Weist bekannte Angreifer ab, täglich aktualisiert.') },
  { icon: Bot, title: msgid('Bot-Prüfung'), text: msgid('Neue Besucher lösen erst eine kleine Aufgabe.') },
];

/** Der Schalter unter „Allgemein“. Was er tut, steht in `lib/haproxy/experimental.ts`. */
export default function ExperimentalCard({
  enabled,
  onChange,
}: {
  enabled: boolean;
  /** Speichert und liefert den Lauf, der HAProxy nachzieht. `null`: keiner nötig. */
  onChange: (next: boolean) => Promise<string | null>;
}) {
  const confirm = useConfirm();
  const { t } = useT();

  return (
    <FeatureSwitchCard
      icon={FlaskConical}
      title={t('Experimentelle Funktionen')}
      hint={t('Sie können auch gewollte Besucher aussperren. Jede ist für sich aus, bis Sie sie unter „Schutzregeln“ einschalten. Dieser Schalter nimmt alle auf einmal weg.')}
      subtitle={t('Schutz, der sich noch bewähren muss.')}
      enabled={enabled}
      confirmFirst={async (next) =>
        next ||
        (await confirm({
          title: t('Experimentelle Funktionen ausschalten?'),
          message: t('Die Schutzregeln verschwinden aus HAProxy und aus der Leiste, alle Sperren daraus sind aufgehoben. Die Einstellungen bleiben für später erhalten.'),
          confirmLabel: t('Ausschalten'),
          variant: 'warning',
        }))
      }
      onChange={async (next) => {
        const runId = await onChange(next);
        if (runId) startRun({ kind: 'haproxy', id: runId, label: t('Experimentelle Funktionen') });
      }}
      className=" is-four"
    >
      {(shown) =>
        FEATURES.map(({ icon: Icon, title, text }) => (
          <div key={title} className={`feature-row${shown ? ' is-on' : ''}`}>
            <Icon size={16} />
            <span>
              <strong>{t(title)}</strong>
              <small>{t(text)}</small>
            </span>
          </div>
        ))
      }
    </FeatureSwitchCard>
  );
}
