'use client';

import type { ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';

/** Eine Reserve im Formular. Ohne Gewicht: sie bekommt alles oder nichts. */
export interface ReserveRow {
  name: string;
  target: string;
}

/** Aus gelesenen Zielen die gewöhnlichen und die Reserven, jede in ihrer Reihenfolge. */
export function splitReserves<T extends { backup?: boolean }>(servers: readonly T[]): { regular: T[]; reserves: T[] } {
  return { regular: servers.filter((server) => !server.backup), reserves: servers.filter((server) => server.backup) };
}

/** Neben „Ziel hinzufügen“: mehr steht ohne eine Reserve nicht da. */
export function AddReserve({ value, onChange }: { value: ReserveRow[]; onChange: (next: ReserveRow[]) => void }) {
  const { t } = useT();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      data-tooltip={t('Springt ein, wenn kein anderes Ziel antwortet.')}
      onClick={() => onChange([...value, { name: '', target: '' }])}
    >
      <Plus size={14} />
      {t('Reserve')}
    </button>
  );
}

/**
 * Die Reserve unter den Zielen, für Websites und TCP-Weiterleitungen. Eine eigene Liste und kein
 * Haken je Zeile: so bleibt die der Ziele, wie sie ist, und eine Reserve hat kein Gewicht.
 */
export default function ReserveFields({
  value,
  onChange,
  field,
  checked,
  onCheck,
}: {
  value: ReserveRow[];
  onChange: (next: ReserveRow[]) => void;
  /** Das Eingabefeld für eine Adresse, dasselbe wie bei den Zielen darüber. */
  field: (target: string, onTarget: (next: string) => void, label: string) => ReactNode;
  /** Ob HAProxy die Ziele prüft. Ohne Prüfung springt eine Reserve nie ein. */
  checked: boolean;
  /** Schaltet die Prüfung ein. `null`: hier geht es nicht. */
  onCheck: (() => void) | null;
}) {
  const { t } = useT();
  if (value.length === 0) return null;
  return (
    <>
      <div className="form-list">
        <div className="form-list-head">
          <span>{t('Reserve')}</span>
          <InfoHint
            text={t(
              'Bekommt erst dann etwas, wenn keins der Ziele darüber die Prüfung besteht. Bei mehreren nimmt HAProxy die erste, die antwortet. Sobald ein gewöhnliches Ziel wieder antwortet, geht alles dorthin zurück, auch mit Sitzungsbindung.'
            )}
          />
        </div>
        {value.map((row, index) => (
          <div className="form-list-row" key={index}>
            {field(
              row.target,
              (target) => onChange(value.map((entry, i) => (i === index ? { ...entry, target } : entry))),
              t('Adresse der Reserve')
            )}
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              data-tooltip={t('Zeile entfernen')}
              aria-label={t('Zeile entfernen')}
              onClick={() => onChange(value.filter((_, i) => i !== index))}
            >
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
      {!checked && (
        <div className="alert alert-warning strix-flag">
          <span className="strix-flag-body">{t('Ohne Prüfung der Ziele merkt HAProxy keinen Ausfall. Die Reserve springt so nie ein.')}</span>
          {onCheck && (
            <div className="strix-flag-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={onCheck}>
                {t('Prüfung einschalten')}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
