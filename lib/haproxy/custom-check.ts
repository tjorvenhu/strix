/**
 * Eigene Zeilen vor dem Speichern prüfen: HAProxy liest die ganze Datei, die daraus würde, und jede
 * Beanstandung kommt an die Zeile im Formular zurück, die sie auslöst. Dazu der Unterschied, den der
 * Vorgang danach schreibt.
 */

import { ApiError } from '../api';
import { localServer } from '../helpers';
import { msg, type Translatable } from '../i18n/translate';
import { syncPortal } from '../portal/sync';
import { clean } from './blocks';
import { addService, assignServiceId, replaceService, type CreateServiceInput } from './config';
import { maskSecrets } from './config-secrets';
import { customBegin, customProblems, customWarnings, hasCustomLines, isCustomEnd, type CustomArea } from './custom-lines';
import { diffLines, type LineDiff } from './line-diff';
import { checkCandidate } from './provision';

export interface CustomPreview {
  problems: { area: CustomArea; line: number; text: Translatable }[];
  /** Was HAProxy außerhalb der eigenen Zeilen beanstandet. */
  other: string | null;
  warnings: Translatable[];
  /** `null`, solange etwas zu beanstanden ist. */
  diff: LineDiff | null;
}

/** Eine Beanstandung von `haproxy -c`: `[ALERT] (1) : config : parsing [/etc/…:123] : …`. */
const COMPLAINT = /^\[(?:ALERT|WARNING)\]\s*(?:\(\d+\)\s*)?:\s*(?:config\s*:\s*)?(?:parsing\s*)?\[[^\]\n]*?:(\d+)\]\s*:?\s*(.*)$/;

/** Zu welcher eigenen Zeile eine Zeile der Datei gehört. */
function placeOf(lines: readonly string[], id: string, at: number): { area: CustomArea; line: number } | null {
  let start = -1;
  let backend: string | null = null;
  let area: CustomArea = 'frontend';
  for (let i = 0; i <= at && i < lines.length; i++) {
    const line = clean(lines[i]);
    backend = /^backend\s+(\S+)$/.exec(line)?.[1] ?? (/^(frontend|listen)\s/.test(line) ? null : backend);
    if (customBegin(line) === id) {
      start = i;
      area = backend === id ? 'backend' : 'frontend';
    } else if (isCustomEnd(line, id)) start = -1;
  }
  return start === -1 || at === start ? null : { area, line: at - start - 1 };
}

/** Ein unbekanntes Wort beantwortet HAProxy mit allen, die es kennt, und das sind Dutzende. */
function shortened(message: string): Translatable {
  const [, word, guess] = /but got '([^']+)'(?:.*?[Dd]id you mean '([^']+)')?/.exec(message) ?? [];
  if (!word) return message;
  return guess ? msg('HAProxy kennt „{word}“ hier nicht. Gemeint ist vielleicht „{guess}“.', { word, guess }) : msg('HAProxy kennt „{word}“ hier nicht.', { word });
}

/** Die Beanstandungen einer Ausgabe, getrennt nach eigenen Zeilen und dem Rest. Warnungen nur an eigenen Zeilen. */
export function sortComplaints(output: string, text: string, id: string): Pick<CustomPreview, 'problems' | 'other'> {
  const lines = text.split('\n');
  const problems: CustomPreview['problems'] = [];
  const rest: string[] = [];
  for (const raw of output.split('\n')) {
    const [, number, message] = COMPLAINT.exec(raw.trim()) ?? [];
    const place = number ? placeOf(lines, id, Number(number) - 1) : null;
    if (place) {
      // Die Reihenfolge der Regeln schreibt Strix so, daran ist an den eigenen Zeilen nichts zu ändern.
      if (!/will still be processed before/.test(message)) problems.push({ ...place, text: shortened(message) });
    } else if (raw.startsWith('[ALERT]') && !/Fatal errors found|Error\(s\) found/.test(raw)) rest.push(number ? message : raw.replace(/^\[ALERT\]\s*(\(\d+\)\s*)?:\s*/, ''));
  }
  return { problems, other: rest.length > 0 ? rest.join('\n') : null };
}

/** `id`: das Ziel, das geändert wird, `null` beim Anlegen. */
export async function previewService(id: string | null, input: CreateServiceInput): Promise<CustomPreview> {
  const custom = input.custom;
  if (!hasCustomLines(custom)) return { problems: [], other: null, warnings: [], diff: null };
  const refused = customProblems(custom!).map(({ area, line, message }) => ({ area, line, text: message }));
  if (refused.length > 0) return { problems: refused, other: null, warnings: [], diff: null };

  let ownId = id ?? input.id;
  const candidate = await checkCandidate(localServer(), (probe) => {
    if (id !== null) {
      if (!probe.services.some((service) => service.id === id)) throw new ApiError(msg('Das Ziel gibt es nicht mehr.'), 404);
      return replaceService(probe.raw, id, input);
    }
    ownId = input.id || assignServiceId(probe.raw, input);
    return addService(probe.raw, { ...input, id: ownId });
  });
  // Die Prüfung legt die Listen der angemeldeten Adressen für die Datei von morgen an.
  await syncPortal();

  const { problems, other } = sortComplaints(candidate.output, candidate.after, ownId);
  const fatal = !candidate.ok;
  const diff = diffLines(candidate.before, candidate.after);
  return {
    problems,
    other: fatal ? (other ?? (problems.length === 0 ? candidate.output.trim().slice(-600) : null)) : null,
    warnings: customWarnings(custom!, { locked: input.lockedDomains.length > 0, deniedPaths: input.deniedPaths ?? [] }),
    diff: fatal ? null : { ...diff, hunks: diff.hunks.map((hunk) => hunk.map((line) => ({ ...line, text: maskSecrets(line.text) }))) },
  };
}
