/**
 * Was unter einem früheren Namen auf der Platte liegt, auf den neuen umstellen.
 *
 * Läuft bei jedem Start und tut nur etwas, wenn es noch etwas gibt: nach dem Update von
 * einer älteren Fassung, und nach dem Zurückspielen einer Sicherung aus einer solchen.
 *
 * Kopiert und nicht verschoben, und erst danach geprüft: bis die neue Fassung der Datei
 * steht, liest HAProxy die alten Pfade. Lehnt HAProxy sie ab, bleibt alles, wie es war.
 */

import fs from 'node:fs';
import path from 'node:path';
import { OLD_NAMES } from '@/bin/legacy-name.mjs';
import { RENAMED_DIRS, renameConfig } from './config';

type Run = (argv: string[]) => Promise<{ code: number; output: string }>;

const NAMES = OLD_NAMES.map((old) => old.name);
const ANY = NAMES.join('|');
const OLD_SUFFIX = new RegExp(`\\.(?:${ANY})-(original|previous)$`);
const OLD_FALLBACK = new RegExp(`^000-(?:${ANY})-default\\.pem$`);

function copyIfMissing(from: string, to: string): void {
  if (fs.existsSync(from) && !fs.existsSync(to)) fs.cpSync(from, to, { recursive: true, preserveTimestamps: true });
}

/** Der Merker, bis wohin das Log gelesen ist. Vor dem Scheduler, sonst zählte es von vorn. */
export function renameLogPosition(logDir: string): void {
  for (const name of NAMES) copyIfMissing(path.join(logDir, `.${name}-position`), path.join(logDir, '.strix-position'));
}

/**
 * Das Formular der Sperrseiten schickt das Passwort unter einem Namen, den auch `haproxy.cfg`
 * nennt, und die Seite der Bot-Prüfung liest Variablen und Cookie, die dort stehen. Beide
 * müssen zusammen mit der Datei wechseln, sonst käme niemand mehr durch die Abfrage.
 */
function renameInPages(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.html')) continue;
    const file = path.join(dir, name);
    const text = fs.readFileSync(file, 'utf8');
    const next = text.replace(new RegExp(`(?<![\\w-])(?:${ANY})_(?=lock_|bot)`, 'g'), 'strix_');
    if (next !== text) fs.writeFileSync(file, next);
  }
}

/**
 * Was acme.sh sich gemerkt hat: der TSIG-Schlüssel, dessen Pfad in `account.conf` steht, und
 * die Zertifizierungsstellen, denen der Container vertraut. Läuft vor allem, was sie liest.
 * Die alten Dateien räumt `removeOldAcmeFiles` weg, wenn die neue Fassung steht.
 */
export function renameAcmeFiles(dir: string): void {
  for (const old of NAMES) {
    for (const name of ['nsupdate.key', 'trust']) copyIfMissing(path.join(dir, `${old}-${name}`), path.join(dir, `strix-${name}`));
  }
  const account = path.join(dir, 'account.conf');
  if (!fs.existsSync(account)) return;
  const text = fs.readFileSync(account, 'utf8');
  const next = text.replace(new RegExp(`/(?:${ANY})-nsupdate\\.key`, 'g'), '/strix-nsupdate.key');
  // Derselbe Inode: Besitzer und Rechte der Datei mit den Zugangsdaten bleiben.
  if (next !== text) fs.writeFileSync(account, next);
}

export function removeOldAcmeFiles(dir: string): void {
  for (const old of NAMES) {
    for (const name of ['nsupdate.key', 'trust']) fs.rmSync(path.join(dir, `${old}-${name}`), { recursive: true, force: true });
  }
}

export type RenameResult = 'nothing' | 'done' | { problem: string };

export async function renameProxyFiles(dir: string, run: Run): Promise<RenameResult> {
  const config = path.join(dir, 'haproxy.cfg');
  if (!fs.existsSync(config)) return 'nothing';
  const text = fs.readFileSync(config, 'utf8');
  const next = renameConfig(text);

  if (next !== text) {
    for (const name of RENAMED_DIRS) {
      // Der jüngste Name zuerst, und nichts wird überschrieben: liegen beide da, gilt er.
      for (const old of NAMES) {
        const from = path.join(dir, `${old}-${name}`);
        // Zusammenführen: den Ordner der Sperrseiten legt der Start schon leer an.
        if (fs.existsSync(from)) {
          fs.cpSync(from, path.join(dir, `strix-${name}`), { recursive: true, force: false, preserveTimestamps: true });
        }
      }
    }
    renameInPages(path.join(dir, 'strix-lock'));
    renameInPages(path.join(dir, 'strix-shield'));
    const candidate = path.join(dir, 'haproxy.cfg.strix-new');
    fs.writeFileSync(candidate, next, { mode: fs.statSync(config).mode & 0o777 });
    const checked = await run(['haproxy', '-c', '-f', candidate]);
    if (checked.code !== 0) {
      fs.rmSync(candidate, { force: true });
      return { problem: checked.output.trim().slice(-600) || `Exit-Code ${checked.code}` };
    }
    fs.renameSync(candidate, config);
    const reloaded = await run(['strix-reload']);
    if (reloaded.code !== 0) {
      fs.writeFileSync(config, text);
      await run(['strix-reload']);
      return { problem: reloaded.output.trim().slice(-600) || `Exit-Code ${reloaded.code}` };
    }
  }

  // Ab hier zeigt nichts mehr auf die alten Namen.
  let changed = next !== text;
  for (const name of NAMES.flatMap((old) => [...RENAMED_DIRS, 'crowdsec'].map((part) => `${old}-${part}`))) {
    const from = path.join(dir, name);
    if (!fs.existsSync(from)) continue;
    fs.rmSync(from, { recursive: true, force: true });
    changed = true;
  }
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const from = path.join(entry.parentPath, entry.name);
    const to = path.join(
      entry.parentPath,
      OLD_FALLBACK.test(entry.name) ? '000-strix-default.pem' : entry.name.replace(OLD_SUFFIX, '.strix-$1')
    );
    if (to === from) continue;
    if (fs.existsSync(to)) fs.rmSync(from, { force: true });
    else fs.renameSync(from, to);
    changed = true;
  }
  return changed ? 'done' : 'nothing';
}
