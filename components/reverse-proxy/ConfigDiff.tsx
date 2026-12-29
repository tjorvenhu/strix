'use client';

import { useState } from 'react';
import type { DiffKind, DiffLine, LineDiff } from '@/lib/haproxy/line-diff';
import { useT } from '@/lib/i18n/react';

/** Der Unterschied zweier Stände von `haproxy.cfg`, Zeile für Zeile. Braucht `app/logs.css`. */

/** Darüber erst auf Klick: ein Import ändert Tausende Zeilen, und jede ist ein Element. */
const FIRST_LINES = 400;

const SIGNS: Record<DiffKind, string> = { same: ' ', added: '+', removed: '−' };

/** Die ersten `limit` Zeilen, Abschnitte bleiben Abschnitte. */
function firstLines(hunks: DiffLine[][], limit: number): DiffLine[][] {
  const shown: DiffLine[][] = [];
  let left = limit;
  for (const hunk of hunks) {
    if (left <= 0) break;
    shown.push(hunk.slice(0, left));
    left -= hunk.length;
  }
  return shown;
}

export default function ConfigDiff({ diff }: { diff: LineDiff }) {
  const { t, plural } = useT();
  const [all, setAll] = useState(false);
  const total = diff.hunks.reduce((sum, hunk) => sum + hunk.length, 0);
  const hunks = all ? diff.hunks : firstLines(diff.hunks, FIRST_LINES);

  return (
    <>
      <div className="cfg-diff-legend">
        <span className="cfg-diff-count" data-kind="added">
          {plural(diff.added, { one: '{count} Zeile kommt dazu', other: '{count} Zeilen kommen dazu' })}
        </span>
        <span className="cfg-diff-count" data-kind="removed">
          {plural(diff.removed, { one: '{count} Zeile fällt weg', other: '{count} Zeilen fallen weg' })}
        </span>
        <span>{t('Hashes und Schlüssel sind als *** ausgeblendet.')}</span>
      </div>
      <div className="cfg-diff">
        {hunks.map((hunk, index) => (
          <div className="cfg-diff-hunk" key={index}>
            {hunk.map((line) => (
              <div className="cfg-diff-line" data-kind={line.kind} key={`${line.before}-${line.after}`}>
                <span className="cfg-diff-number" aria-hidden="true">{line.before ?? line.after}</span>
                <span className="cfg-diff-sign" aria-hidden="true">{SIGNS[line.kind]}</span>
                {line.kind !== 'same' && (
                  <span className="sr-only">{line.kind === 'added' ? t('Kommt dazu:') : t('Fällt weg:')}</span>
                )}
                <span className="cfg-diff-text">{line.text}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      {!all && total > FIRST_LINES && (
        <div className="logs-more">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAll(true)}>
            {t('Alle {count} Zeilen anzeigen', { count: total })}
          </button>
        </div>
      )}
    </>
  );
}
