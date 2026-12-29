/**
 * Bezeichner eines verwandten Werkzeugs auf die von Strix bringen.
 *
 * Erkannt werden sie an der Form, nicht an einer Liste von Namen: `<name>_lock_password`,
 * `/etc/haproxy/<name>-lock/`, `<name>_blocked_ips`. Umbenannt wird nur, wenn Strix den Eintrag
 * danach vollständig erkennt. Sonst bleibt jede Zeile, wie sie ist, und die Dateien, auf die sie
 * zeigt, kommen unter ihrem alten Namen mit: die Sperre wirkt dann weiter, Strix kann sie nur
 * nicht bearbeiten.
 *
 * Cookies bleiben in jedem Fall: Strix schreibt fremde Namen zurück, wie es sie gefunden hat
 * (`HaproxyService.stickyCookie`, `PasswordLock.cookie`). Umbenannt wären laufende Sitzungen
 * gelöst und jeder müsste sein Passwort noch einmal eingeben.
 *
 * Rein. `tests/takeover/names.test.ts`.
 */

import {
  BACKEND_CA_DIR,
  caNameFromFile,
  FORMER_ADMIN_ACL,
  LOCK_FIELD,
  LOCK_PAGE_DIR,
  parseHaproxyConfig,
  parseProtection,
  protectionActive,
  readServerParams,
} from '../haproxy/config';
import { parseShield, shieldBlockRange } from '../haproxy/shield';
import { renameTokens } from '../legacy/config';
import { msg, type Message } from '../i18n/translate';

export interface NameChange {
  /** Zeile in der ursprünglichen Datei, ab 1. */
  line: number;
  reason: Message;
}

export interface NameResult {
  text: string;
  changed: NameChange[];
  /** Was die Form hat, aber nicht umbenannt wurde. */
  kept: NameChange[];
  /** Ordner unter `/etc/haproxy`, deren Dateien unter dem Namen von Strix gebraucht werden: alt → neu. */
  dirs: Map<string, string>;
}

const NAME = '[a-z][a-z0-9]*(?:-[a-z0-9]+)*';
const PASS_ACL = /^\s*acl\s+pass_(\S+)\s+req\.cook\(/;
const LOCK_DIR = new RegExp(`/etc/haproxy/${NAME}-lock/`, 'g');
const FIELD = /req\.body_param\([a-z][a-z0-9_-]*_lock_password\)/g;
const CA_FILE = new RegExp(`\\bca-file /etc/haproxy/(${NAME}-ca)/([^\\s/]+)`);

const own = (name: string) => name === 'strix';

export function adoptNames(original: string): NameResult {
  const lines = original.split('\n');
  const changed: NameChange[] = [];
  const kept: NameChange[] = [];
  const dirs = new Map<string, string>();

  /* ── Passwortsperren, je Eintrag ── */
  for (const [index, line] of lines.entries()) {
    const id = PASS_ACL.exec(line)?.[1];
    if (!id) continue;
    const rule = new RegExp(`\\s!pass_${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`);
    const at = lines.flatMap((text, i) => (rule.test(text) ? [i] : []));
    const renamed = new Map(
      at.map((i) => [i, lines[i].replace(LOCK_DIR, `${LOCK_PAGE_DIR}/`).replace(FIELD, `req.body_param(${LOCK_FIELD})`)])
    );
    if ([...renamed].every(([i, text]) => text === lines[i])) continue;

    const candidate = lines.map((text, i) => renamed.get(i) ?? text);
    const recognized = parseHaproxyConfig(candidate.join('\n')).some((service) => service.id === id && service.passwordLock !== null);
    if (recognized) {
      for (const [i, text] of renamed) lines[i] = text;
      changed.push({
        line: index + 1,
        reason: msg('Passwortsperre von {id}: Sperrseiten und Formularfeld tragen jetzt die Namen von Strix. Passwort und Cookie bleiben.', { id }),
      });
    } else {
      kept.push({
        line: index + 1,
        reason: msg('Die Passwortsperre von {id} weicht von der Form ab, die Strix schreibt. Sie wirkt weiter, lässt sich hier aber nicht ändern.', { id }),
      });
    }
  }

  /* ── Hinterlegte Zertifizierungsstellen, je Zeile ── */
  for (const [index, line] of lines.entries()) {
    const match = CA_FILE.exec(line);
    if (!match || `/etc/haproxy/${match[1]}` === BACKEND_CA_DIR) continue;
    const next = line.replace(`/etc/haproxy/${match[1]}/`, `${BACKEND_CA_DIR}/`);
    const params = /^\s*server\s+\S+\s+\S+(\s.*)?$/.exec(next)?.[1];
    if (caNameFromFile(`${BACKEND_CA_DIR}/${match[2]}`) && params && readServerParams(params).tls.startsWith('ca:')) {
      lines[index] = next;
      dirs.set(match[1], 'strix-ca');
      changed.push({ line: index + 1, reason: msg('Die Zertifizierungsstelle {file} liegt jetzt bei denen von Strix.', { file: match[2] }) });
    } else {
      kept.push({ line: index + 1, reason: msg('Diese Zertifizierungsstelle kann Strix nicht verwalten. Sie bleibt, wo sie liegt.') });
    }
  }

  /* ── Zugriffsschutz und Schutzregeln, je Name ganz oder gar nicht ── */
  let text = lines.join('\n');
  const names = new Set<string>();
  const forms = [
    /^\s*acl\s+([a-z][a-z0-9]*)_blocked_(?:ips|countries)\s+src\s/gm,
    new RegExp(`/etc/haproxy/(${NAME})-(?:geo|shield)/`, 'g'),
  ];
  for (const form of forms) for (const match of text.matchAll(form)) if (!own(match[1])) names.add(match[1]);
  for (const name of names) {
    const candidate = renameTokens(text, name, { locks: false });
    const line = 1 + text.split('\n').findIndex((entry, i) => entry !== candidate.split('\n')[i]);
    const blocks = !text.includes(`${name}_blocked_`) || protectionActive(parseProtection(candidate));
    const shield =
      !text.includes(`/etc/haproxy/${name}-shield/`) ||
      (shieldBlockRange(candidate.split('\n')) !== null && parseShield(candidate, FORMER_ADMIN_ACL) !== null);
    // Ein Ziel, dessen Kennung zufällig so beginnt, darf dabei nicht umbenannt werden.
    const before = parseHaproxyConfig(text);
    const after = parseHaproxyConfig(candidate);
    const same = before.length === after.length && before.every((service, i) => service.id === after[i].id && (after[i].editable || !service.editable));
    if (blocks && shield && same) {
      text = candidate;
      for (const part of ['geo', 'shield']) dirs.set(`${name}-${part}`, `strix-${part}`);
      changed.push({ line, reason: msg('Der Zugriffsschutz trägt jetzt die Namen von Strix und lässt sich hier ändern.') });
    } else {
      kept.push({
        line,
        reason: msg('Der Zugriffsschutz mit dem Namen {name} weicht von der Form ab, die Strix schreibt. Er wirkt weiter, lässt sich hier aber nicht ändern.', { name }),
      });
    }
  }

  return { text, changed, kept, dirs };
}
