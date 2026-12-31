'use client';

import { useState } from 'react';
import { Code2 } from 'lucide-react';
import { useAllowed } from '@/components/useAllowed';
import { customProblems, customWarnings, hasCustomLines, type CustomArea, type CustomLines } from '@/lib/haproxy/custom-lines';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';

export interface CustomProblemRow {
  area: CustomArea;
  /** Von 0. */
  line: number;
  text: string;
}

const AREAS: { area: CustomArea; label: string; info: string; example: string }[] = [
  {
    area: 'backend',
    label: msgid('Am Ziel'),
    info: msgid('Jede Zeile, die HAProxy in einem Backend kennt: Zeitgrenzen, Regeln für Anfragen und Antworten, Komprimierung. Pfad-Regeln haben ihr eigenes Ziel und bekommen sie nicht.'),
    example: 'timeout server 5m\nhttp-response set-header X-Robots-Tag noindex',
  },
  {
    area: 'frontend',
    label: msgid('Vor dem Ziel'),
    info: msgid('Regeln mit http-request, die gelten, bevor eine Anfrage zum Ziel oder zu einer Pfad-Regel geht, aber erst nach der Sperre. Auf die Domains dieses Ziels begrenzt Strix sie selbst.'),
    example: 'http-request deny if { path_beg /alt }',
  },
];

/**
 * Eigene HAProxy-Zeilen. Wer sie nicht ändern darf, sieht sie sich an. Ohne Zeilen und ohne Recht steht
 * hier nichts.
 */
export default function CustomLinesSection({
  value,
  onChange,
  refused,
  target,
}: {
  /** Der Text der beiden Felder, wie er getippt ist. */
  value: Record<CustomArea, string>;
  onChange: (next: Record<CustomArea, string>) => void;
  /** Was HAProxy bei der letzten Prüfung beanstandet hat, solange sich seitdem nichts geändert hat. */
  refused: CustomProblemRow[];
  target: { locked: boolean; deniedPaths: readonly string[] };
}) {
  const { t } = useT();
  const editable = useAllowed()('POST /api/haproxy/services/preview');
  // Zeile für Zeile wie im Feld: die Nummer in der Meldung ist die, die man abzählt.
  const typed: CustomLines = { backend: rows(value.backend), frontend: rows(value.frontend) };
  const [open, setOpen] = useState(() => hasText(value));
  if (!editable && !hasText(value)) return null;
  const problems: CustomProblemRow[] = [...customProblems(typed).map(({ message, ...place }) => ({ ...place, text: t(message) })), ...refused];
  const warnings = hasCustomLines(typed) ? customWarnings(typed, target) : [];

  return (
    <section className="form-section">
      <div className="extra-head">
        <span className="form-section-icon"><Code2 size={17} /></span>
        <div>
          <div className="form-label-row">
            <div className="form-section-title">{t('Eigene HAProxy-Zeilen')}</div>
            <InfoHint text={t('Für alles, wofür es hier kein Feld gibt. Strix lässt jede Zeile vor dem Speichern von HAProxy prüfen und zeigt, was sich an der Konfiguration ändert.')} />
          </div>
          <div className="form-section-sub">{t(editable ? 'Für alles, wofür es hier kein Feld gibt.' : 'Ändern darf sie nur, wer „Alles“ darf.')}</div>
        </div>
        {!open && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
            {t('Hinzufügen')}
          </button>
        )}
      </div>

      {open &&
        AREAS.map(({ area, label, info, example }) => {
          const wrong = problems.filter((problem) => problem.area === area);
          return (
            <div className="form-group" key={area}>
              <label className="form-label" htmlFor={`custom-${area}`}>
                {t(label)}
                <InfoHint text={t(info)} />
              </label>
              <textarea
                id={`custom-${area}`}
                className="form-textarea mono custom-lines"
                rows={Math.min(12, Math.max(3, value[area].split('\n').length + 1))}
                value={value[area]}
                onChange={(event) => onChange({ ...value, [area]: event.target.value })}
                placeholder={example}
                readOnly={!editable}
                aria-invalid={wrong.length > 0 || undefined}
                spellCheck={false}
                autoComplete="off"
                wrap="off"
              />
              {wrong.length > 0 && (
                <ul className="custom-problems">
                  {wrong.map((problem) => (
                    <li key={`${problem.line}-${problem.text}`}>
                      <strong>{t('Zeile {line}', { line: problem.line + 1 })}</strong> {problem.text}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      {warnings.map((warning) => (
        <div className="alert alert-warning" key={t(warning)}>{t(warning)}</div>
      ))}
    </section>
  );
}

const rows = (text: string) => text.split('\n').map((line) => line.trim());
const hasText = (value: Record<CustomArea, string>) => value.backend.trim() !== '' || value.frontend.trim() !== '';
