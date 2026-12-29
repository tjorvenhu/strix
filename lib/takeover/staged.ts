/**
 * Das hochgeladene Archiv einer Übernahme: höchstens eins, im Daten-Ordner, nur für root lesbar.
 * Es trägt private Schlüssel und verschwindet, sobald es übernommen oder verworfen ist, spätestens
 * nach zwei Tagen.
 */

import fs from 'node:fs';
import { ApiError } from '../api';
import { msg } from '../i18n/translate';
import { dataPath } from '../paths';
import { readTakeoverArchive, TakeoverArchiveError, type ArchiveFiles } from './archive';

const DIR = '.takeover';
const KEEP_MS = 2 * 24 * 60 * 60 * 1000;

export const takeoverPath = (...parts: string[]) => dataPath(DIR, ...parts);
export const ARCHIVE = 'archive.tar.gz';
const META = 'archive.json';

export interface StagedTakeover {
  id: string;
  name: string;
  sizeBytes: number;
  stagedAt: string;
  stagedBy: string;
}

export function writeStagedTakeover(meta: StagedTakeover): void {
  fs.writeFileSync(takeoverPath(META), JSON.stringify(meta), { mode: 0o600 });
}

export function discardStagedTakeover(): void {
  fs.rmSync(takeoverPath(), { recursive: true, force: true });
}

export function readStagedTakeover(): StagedTakeover | null {
  try {
    const meta = JSON.parse(fs.readFileSync(takeoverPath(META), 'utf8')) as StagedTakeover;
    if (Date.now() - Date.parse(meta.stagedAt) < KEEP_MS && fs.existsSync(takeoverPath(ARCHIVE))) return meta;
  } catch {
    return null;
  }
  discardStagedTakeover();
  return null;
}

export function readStagedFiles(id: string): ArchiveFiles {
  if (readStagedTakeover()?.id !== id) {
    throw new ApiError(msg('Das Archiv liegt nicht mehr bereit. Bitte laden Sie es erneut hoch.'), 409);
  }
  try {
    return readTakeoverArchive(fs.readFileSync(takeoverPath(ARCHIVE)));
  } catch (err) {
    if (err instanceof TakeoverArchiveError) throw new ApiError(err.reason);
    throw err;
  }
}
