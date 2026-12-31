'use client';

import { useState, type ReactNode } from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useT } from '@/lib/i18n/react';

/** Eine Karte unter „Allgemein“ mit einem Schalter im Kopf, der mehrere Funktionen auf einmal zeigt oder nimmt. */
export default function FeatureSwitchCard({
  icon: Icon,
  title,
  hint,
  subtitle,
  enabled,
  confirmFirst,
  onChange,
  className = '',
  children,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  subtitle: string;
  enabled: boolean;
  /** Fragt vor dem Umschalten nach. `false`: es bleibt, wie es ist. */
  confirmFirst?: (next: boolean) => Promise<boolean>;
  onChange: (next: boolean) => Promise<void>;
  className?: string;
  /** Die Funktionen, mit dem Stand, den der Schalter gerade zeigt. */
  children: (shown: boolean) => ReactNode;
}) {
  const { reload } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [wanted, setWanted] = useState<boolean | null>(null);
  const shown = wanted ?? enabled;

  async function toggle(next: boolean) {
    if (confirmFirst && !(await confirmFirst(next))) return;
    setWanted(next);
    try {
      await onChange(next);
      // Die Leiste liest aus der Sitzung, was zu zeigen ist.
      await reload();
    } catch (err) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Die Einstellung ließ sich nicht speichern.')) });
    } finally {
      setWanted(null);
    }
  }

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <Icon size={17} />
            {title}
            <InfoHint text={hint} />
          </h2>
          <p className="card-subtitle">{subtitle}</p>
        </div>
        <span className="switch-busy">
          {wanted !== null && <Loader2 size={16} className="spin" />}
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={shown}
              disabled={wanted !== null}
              onChange={(event) => void toggle(event.target.checked)}
              aria-label={title}
            />
            <span className="toggle-slider" />
          </label>
        </span>
      </div>
      <div className={`feature-list${className}`}>{children(shown)}</div>
    </div>
  );
}
