'use client';

import { useState } from 'react';
import { Ban, Bot, FlaskConical, Loader2, ScanSearch, UserX, type LucideIcon } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { useConfirm } from '@/components/ConfirmDialog';
import { errorText } from '@/components/errorText';
import { startRun } from '@/components/runs/runs';
import { InfoHint } from '@/ui/primitives/InfoHint';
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
  const { reload } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t } = useT();
  const [wanted, setWanted] = useState<boolean | null>(null);
  const shown = wanted ?? enabled;

  async function apply(next: boolean) {
    setWanted(next);
    try {
      const runId = await onChange(next);
      if (runId) startRun({ kind: 'haproxy', id: runId, label: t('Experimentelle Funktionen') });
      await reload();
    } catch (err) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Die Einstellung ließ sich nicht speichern.')) });
    } finally {
      setWanted(null);
    }
  }

  async function toggle(next: boolean) {
    if (!next) {
      const confirmed = await confirm({
        title: t('Experimentelle Funktionen ausschalten?'),
        message: t('Die Schutzregeln verschwinden aus HAProxy und aus der Leiste, alle Sperren daraus sind aufgehoben. Die Einstellungen bleiben für später erhalten.'),
        confirmLabel: t('Ausschalten'),
        variant: 'warning',
      });
      if (!confirmed) return;
    }
    await apply(next);
  }

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <FlaskConical size={17} strokeWidth={1.5} />
            {t('Experimentelle Funktionen')}
            <InfoHint
              text={t('Sie können auch gewollte Besucher aussperren. Jede ist für sich aus, bis Sie sie unter „Schutzregeln“ einschalten. Dieser Schalter nimmt alle auf einmal weg.')}
            />
          </h2>
          <p className="card-subtitle">{t('Schutz, der sich noch bewähren muss.')}</p>
        </div>
        <span className="switch-busy">
          {wanted !== null && <Loader2 size={16} className="spin" />}
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={shown}
              disabled={wanted !== null}
              onChange={(event) => void toggle(event.target.checked)}
              aria-label={t('Experimentelle Funktionen')}
            />
            <span className="toggle-slider" />
          </label>
        </span>
      </div>
      <div className="feature-list is-four">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <div key={title} className={`feature-row${shown ? ' is-on' : ''}`}>
            <Icon size={16} strokeWidth={1.5} />
            <span>
              <strong>{t(title)}</strong>
              <small>{t(text)}</small>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
