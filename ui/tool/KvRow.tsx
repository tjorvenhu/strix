import type { ReactNode } from 'react';
import { InfoHint } from '../primitives/InfoHint';

/** Eine Zeile aus Bezeichnung und Wert, in einem `.dash-kv`. */
export default function KvRow({
  label,
  hint,
  value,
  tone,
  tooltip,
}: {
  label: string;
  /** Erklärung hinter dem „i“. */
  hint?: string;
  value: ReactNode;
  /** `muted` für einen Wert, den es nicht gibt. */
  tone?: 'danger' | 'warning' | 'muted';
  tooltip?: string;
}) {
  return (
    <div className="dash-kv-row">
      <span className="dash-kv-label">
        <span>
          {label}
          {hint && <InfoHint text={hint} />}
        </span>
      </span>
      <span
        className={`dash-kv-value${tone ? (tone === 'muted' ? ' muted' : ` is-${tone}`) : ''}`}
        data-tooltip={tooltip}
        data-tooltip-pos={tooltip ? 'left' : undefined}
      >
        {value}
      </span>
    </div>
  );
}
