'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, Loader2, type LucideIcon } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import type { FeatureTile } from '@/components/system/features';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useT } from '@/lib/i18n/react';

/** Eine Karte unter „Allgemein“: jede Kachel ist ein Schalter für eine Funktion. */
export default function FeatureTiles<T extends string>({
  icon: Icon,
  title,
  hint,
  subtitle,
  tiles,
  enabled,
  confirmFirst,
  onChange,
  className = '',
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  subtitle: string;
  tiles: readonly FeatureTile<T>[];
  enabled: readonly T[];
  /** Fragt vor dem Umschalten nach. `false`: es bleibt, wie es ist. */
  confirmFirst?: (feature: T, on: boolean) => Promise<boolean>;
  /** Bekommt alles, was danach an ist. */
  onChange: (next: T[]) => Promise<void>;
  className?: string;
}) {
  const { reload } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [pending, setPending] = useState<T | null>(null);
  // Aus der Suche: die gemeinte Kachel in die Mitte holen, sie leuchtet kurz auf.
  const pointed = useSearchParams().get('funktion');
  const target = useRef<HTMLButtonElement>(null);
  useEffect(() => target.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), [pointed]);

  async function toggle(feature: T) {
    if (pending !== null) return;
    const on = !enabled.includes(feature);
    if (confirmFirst && !(await confirmFirst(feature, on))) return;
    setPending(feature);
    try {
      await onChange(tiles.map((tile) => tile.key).filter((key) => (key === feature ? on : enabled.includes(key))));
      // Die Leiste liest aus der Sitzung, was zu zeigen ist.
      await reload();
    } catch (err) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Die Einstellung ließ sich nicht speichern.')) });
    } finally {
      setPending(null);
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
      </div>
      <div className={`feature-list${className}`}>
        {tiles.map(({ key, icon: TileIcon, title: name, text, note }) => {
          // Die gewählte Kachel zeigt schon, wohin es geht.
          const on = enabled.includes(key) !== (pending === key);
          return (
            <button
              key={key}
              ref={pointed === key ? target : undefined}
              type="button"
              role="switch"
              aria-checked={on}
              className={`feature-row${on ? ' is-on' : ''}${pointed === key ? ' is-pointed' : ''}`}
              disabled={pending !== null}
              onClick={() => void toggle(key)}
            >
              <TileIcon size={16} />
              <span>
                <strong>{t(name)}</strong>
                <small>{t(text)}</small>
                {note && !on && <small>{note}</small>}
              </span>
              <span className="feature-row__state" aria-hidden="true">
                {pending === key ? <Loader2 size={14} className="spin" /> : on ? <Check size={14} strokeWidth={3} /> : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
