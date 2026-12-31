/**
 * Was an einer `haproxy.cfg` vom Host im Container anders sein muss.
 *
 * Bekanntes wird angepasst, und jede Anpassung steht mit Zeile und Grund in der Vorschau.
 * Unbekanntes bleibt Zeichen für Zeichen stehen. Woran Strix erkennt, dass es im Container
 * nicht aufgeht (eine Datei, die im Archiv fehlt, eine Umgebungsvariable), wird genannt. Ob
 * HAProxy die Datei am Ende lädt, sagt nur `haproxy -c`, und das läuft vor dem Einsetzen.
 *
 * Rein. `tests/takeover/host-config.test.ts`.
 */

import { SECTION_KEYWORDS } from '../haproxy/blocks';
import { HAPROXY_CERT_DIR } from '../haproxy/config';
import { CHALLENGE_PORT } from '../acme/http-challenge';
import { STATS_SOCKET } from '../haproxy/base-config';
import { msg, type Message } from '../i18n/translate';

export interface ConfigNote {
  /** Zeile in der Datei vom alten Server, ab 1. `null`: es geht um die ganze Datei. */
  line: number | null;
  text: string | null;
  reason: Message;
}

export interface HostContext {
  /** Ob es unter diesem absoluten Pfad im Archiv eine Datei oder einen Ordner gibt. */
  has: (path: string) => 'file' | 'dir' | null;
  /** Ein Zertifikat, das außerhalb von `/etc/haproxy/certs` liegt oder dort anders heißt: der Name, unter dem es ankommt. */
  certificate: (path: string) => string | null;
}

export interface HostResult {
  text: string;
  changed: ConfigNote[];
  notes: ConfigNote[];
  /** Pfade, die HAProxy lesen will und die im Archiv fehlen. */
  missing: { path: string; line: number }[];
  /** Dateien und Ordner außerhalb von `/etc/haproxy`, die mitkommen: absoluter Pfad → Pfad unter `/etc/haproxy`. */
  moved: Map<string, string>;
  /** Ordner mit Zertifikaten, deren Inhalt nach `/etc/haproxy/certs` kommt. */
  certDirs: Set<string>;
  /** Ob die Prüfung über HTTP-01 bei Strix ankommt. */
  httpChallenge: 'ready' | 'missing' | 'elsewhere';
}


const LOG_LINE = 'log stdout format raw local0 info';
const SOCKET_LINE = `stats socket ${STATS_SOCKET} mode 660 level admin`;
const ROOT = '/etc/haproxy';
/** Wohin Dateien von außerhalb kommen, mit ihrem alten Pfad darunter. */
const MOVED_DIR = 'host-files';

/** Gibt es im Abbild von HAProxy, ohne dass jemand etwas hineinlegt. */
const IN_IMAGE = /^(?:\/etc\/ssl\/(?:certs|private)|\/etc\/ssl\/certs\/ca-certificates\.crt|\/var\/lib\/haproxy|\/dev\/(?:null|stdout|stderr))\/?$/;

/** Schlüsselwörter, hinter denen ein Pfad steht, den HAProxy liest. */
const PATH_WORDS = [
  'crt-list', 'client-crt', 'ca-file', 'ca-verify-file', 'crl-file', 'ca-base', 'crt-base', 'ssl-dh-param-file', 'issuers-chain-path',
  'errorfiles', 'errorfile\\s+\\d+', 'lua-load', 'lua-load-per-thread', 'file', 'lf-file', 'config', '-f',
];
const PATH_ARGUMENT = new RegExp(`(^|\\s)(${PATH_WORDS.join('|')})(\\s+)(/[^\\s"',()]+)`, 'g');
const MAP_ARGUMENT = /(\bmap(?:_[a-z_]+)?\()(\/[^\s"',()]+)/g;

const LOOPBACK = /^(?:127\.\d+\.\d+\.\d+|localhost|\[::1\]|::1)$/;
const CHALLENGE_PATH = '/.well-known/acme-challenge';

/** Zeilen in `global`, die nur für einen Dienst auf dem Host einen Sinn haben. */
const HOST_ONLY: [RegExp, Message][] = [
  [/^daemon$/, msg('Im Container läuft HAProxy im Vordergrund.')],
  [/^master-worker\b/, msg('Das Abbild startet HAProxy selbst mit einem Hauptprozess.')],
  [/^pidfile\s/, msg('Eine PID-Datei liest im Container niemand.')],
];

/** Eine Umgebungsvariable: HAProxy setzt sie nur in doppelten Anführungszeichen ein. */
const ENV = /"(?:[^"\\]|\\.)*?\$\{?([A-Za-z_]\w*)/;

interface Entry {
  /** `null`: von Strix eingefügt. */
  no: number | null;
  raw: string;
}

const strip = (raw: string) => raw.trim().replace(/\s+/g, ' ');

export function adaptHostConfig(original: string, context: HostContext): HostResult {
  const changed: ConfigNote[] = [];
  const notes: ConfigNote[] = [];
  const missing = new Map<string, number>();
  const moved = new Map<string, string>();
  const certDirs = new Set<string>();

  const source = original.replace(/\r\n/g, '\n').split('\n');
  const out: Entry[] = [];
  const known = new Set(source.flatMap((raw) => /^\s*(?:pre)?setenv\s+(\w+)/.exec(raw)?.[1] ?? []));
  const note = (index: number, reason: Message) => notes.push({ line: index + 1, text: strip(source[index]), reason });
  const change = (index: number, reason: Message) => changed.push({ line: index + 1, text: strip(source[index]), reason });

  let section = '';
  let globalStart: number | null = null;
  let logSeen = false;
  let socketSeen = false;

  /** Wohin ein Pfad im Container zeigt. */
  const place = (path: string, index: number): string => {
    const clean = path.replace(/\/+$/, '');
    if (IN_IMAGE.test(path) || clean === HAPROXY_CERT_DIR) return path;
    const kind = context.has(clean);
    if (!kind) {
      if (!missing.has(clean)) missing.set(clean, index + 1);
      return path;
    }
    if (clean === ROOT || clean.startsWith(`${ROOT}/`)) return path;
    const target = `${MOVED_DIR}${clean}`;
    moved.set(clean, target);
    return `${ROOT}/${target}${path.slice(clean.length)}`;
  };

  source.forEach((raw, index) => {
    const line = strip(raw);
    const indent = /^\s*/.exec(raw)![0];
    const keep = (next = raw) => out.push({ no: index, raw: next });
    if (line === '' || line.startsWith('#')) return keep();

    if (SECTION_KEYWORDS.test(line) || /^(?:crt-store|log-forward|fcgi-app|traces|acme)\b/.test(line)) {
      section = line;
      if (line === 'global') globalStart ??= out.length;
      if (/^acme\b/.test(line)) note(index, msg('HAProxy stellt hier selbst Zertifikate aus. Strix erneuert sie nicht und zeigt sie nicht an.'));
      return keep();
    }

    if (section === 'global') {
      const only = HOST_ONLY.find(([pattern]) => pattern.test(line));
      if (only) return change(index, only[1]);
      if (/^(?:user|uid|group|gid)\s/.test(line)) {
        const next = /^(?:user|uid)/.test(line) ? 'user haproxy' : 'group haproxy';
        if (line === next) return keep();
        change(index, msg('Im Abbild von HAProxy heißen Benutzer und Gruppe haproxy.'));
        return keep(`${indent}${next}`);
      }
      if (/^chroot\s/.test(line) && line !== 'chroot /var/lib/haproxy') {
        change(index, msg('Diesen Ordner gibt es im Abbild von HAProxy nicht, /var/lib/haproxy schon.'));
        return keep(`${indent}chroot /var/lib/haproxy`);
      }
      if (/^stats\s+socket\s+(?:unix@)?\//.test(line)) {
        // Strix liest den ersten Socket mit einem Pfad. Er muss im geteilten Ordner liegen.
        if (socketSeen) {
          note(index, msg('Ein weiterer Socket. Im Container liegt er an dieser Stelle, auf dem Server nicht.'));
          return keep();
        }
        socketSeen = true;
        if (line === SOCKET_LINE) return keep();
        change(index, msg('Über diesen Socket liest Strix den Zustand der Ziele. Er liegt in dem Ordner, den beide Container teilen.'));
        return keep(`${indent}${SOCKET_LINE}`);
      }
      if (/^(?:setenv|presetenv|resetenv|unsetenv)\b/.test(line)) return keep();
    }

    if (/^log\s/.test(line) && !/^log\s+(?:global|stdout|stderr)\b/.test(line)) {
      if (/^log\s+(?:unix@)?\/dev\/log\b/.test(line)) {
        const reason = msg('Den Syslog des Servers gibt es im Container nicht. Strix liest das Log von der Ausgabe von HAProxy.');
        change(index, reason);
        if (section === 'global' && !logSeen) {
          logSeen = true;
          return keep(`${indent}${LOG_LINE}`);
        }
        if (section === 'global') return;
        // Außerhalb von `global` stünde die Anfrage sonst zweimal im Log, wenn dort schon `log global` steht.
        return keep(`${indent}log global`);
      }
    } else if (section === 'global' && /^log\s+stdout\b/.test(line)) {
      logSeen = true;
      if (line === LOG_LINE) return keep();
      change(index, msg('Strix liest das Log in dieser Form.'));
      return keep(`${indent}${LOG_LINE}`);
    }

    let next = raw;
    if (/^bind\s/.test(line)) next = adaptBind(raw, index);
    if (/^(?:default-)?server\s/.test(line)) {
      next = next.replace(/(\scrt\s+)(\/\S+)/g, (_whole, before: string, path: string) => `${before}${place(path, index)}`);
    }
    if (/\scrt-list\s/.test(line)) note(index, msg('Ob alle Zertifikate dieser Liste mitgekommen sind, zeigt die Prüfung durch HAProxy.'));
    next = next.replace(PATH_ARGUMENT, (_whole, before: string, word: string, gap: string, path: string) => `${before}${word}${gap}${place(path, index)}`);
    next = next.replace(MAP_ARGUMENT, (_whole, before: string, path: string) => `${before}${place(path, index)}`);
    if (next !== raw && !changed.some((entry) => entry.line === index + 1)) {
      change(index, msg('Die Datei liegt außerhalb von /etc/haproxy. Sie kommt mit und liegt dann darin.'));
    }

    if (/^server-state-(?:file|base)\s+\//.test(line)) {
      note(index, msg('Diese Datei schreibt im Container niemand. HAProxy übergeht sie, wenn sie fehlt.'));
    }
    if (/^server\s+\S+\s+(?:unix@|abns@|\/)/.test(line)) {
      note(index, msg('Das Ziel ist ein Socket auf dem Server. Der Container von HAProxy sieht ihn nicht.'));
    }
    const variable = ENV.exec(line)?.[1];
    if (variable && !variable.startsWith('HAPROXY_') && !known.has(variable)) {
      note(index, msg('Hier steht eine Umgebungsvariable. Im Container ist sie nicht gesetzt.'));
    }
    keep(next);
  });

  function adaptBind(raw: string, index: number): string {
    const line = strip(raw);
    const paths = [...line.matchAll(/\scrt\s+(\S+)/g)].map((match) => match[1]);
    const address = line.split(' ')[1];
    if (/^(?:unix@|abns@|\/)/.test(address)) {
      note(index, msg('HAProxy lauscht hier auf einem Socket. Auf dem Server ist er danach nicht mehr da.'));
    }
    if (/\saccept-proxy(?:\s|$)/.test(line)) {
      note(index, msg('Dieser Port verlangt von jeder Verbindung das PROXY-Protokoll. Wer nicht über den Load Balancer kommt, erreicht ihn nicht.'));
    }
    if (paths.length === 0) return raw;
    const dirs = paths.filter((path) => path.startsWith('/') && context.has(path.replace(/\/+$/, '')) === 'dir');
    if (paths.length === 1 && dirs.length === 1 && dirs[0].replace(/\/+$/, '') !== HAPROXY_CERT_DIR) {
      certDirs.add(dirs[0].replace(/\/+$/, ''));
      change(index, msg('Strix legt Zertifikate in /etc/haproxy/certs ab. Die vorhandenen liegen jetzt dort.'));
      return raw.replace(/(\scrt\s+)\S+/, `$1${HAPROXY_CERT_DIR}/`);
    }
    let single = false;
    const next = raw.replace(/(\scrt\s+)(\/\S+)/g, (whole, before: string, path: string) => {
      const clean = path.replace(/\/+$/, '');
      if (clean === HAPROXY_CERT_DIR) return whole;
      const name = context.certificate(clean);
      if (name !== null) {
        single = true;
        return `${before}${HAPROXY_CERT_DIR}/${name}`;
      }
      return `${before}${place(path, index)}`;
    });
    if (next !== raw) change(index, msg('Das Zertifikat liegt jetzt in /etc/haproxy/certs, unter dem Namen, unter dem Strix es erneuert.'));
    if (single) {
      note(
        index,
        msg('HAProxy lädt hier einzelne Zertifikate und nicht den Ordner. Das Zertifikat eines neuen Ziels lädt es erst, wenn hier crt /etc/haproxy/certs/ steht.')
      );
    }
    return next;
  }

  // Ohne Socket und Log auf der Ausgabe wüsste Strix nichts über den Zustand und den Verkehr.
  if (globalStart !== null) {
    const added: Entry[] = [];
    if (!logSeen) added.push({ no: null, raw: `    ${LOG_LINE}` });
    if (!socketSeen) added.push({ no: null, raw: `    ${SOCKET_LINE}` });
    out.splice(globalStart + 1, 0, ...added);
    if (added.length > 0) {
      changed.push({ line: null, text: null, reason: msg('In global kommen die Zeilen dazu, über die Strix Log und Zustand liest.') });
    }
  }

  for (const { at, name } of withoutClientAddress(out, (index, reason) => note(index, reason)).reverse()) {
    out.splice(at, 0, { no: null, raw: '    option forwardfor' });
    changed.push({
      line: null,
      text: null,
      reason: msg('In {section} kommt „option forwardfor“ dazu. Ohne die Zeile könnte jeder Besucher Strix eine falsche Adresse nennen.', { section: name }),
    });
  }

  const challenge = adaptChallenge(out);
  if (challenge.index !== null) change(challenge.index, msg('Die Prüfung für Zertifikate nimmt Strix auf Port 8888 an.'));
  if (challenge.note) note(challenge.note.index, challenge.note.reason);

  changed.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  notes.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return {
    text: out.map((entry) => entry.raw).join('\n'),
    changed,
    notes,
    missing: [...missing].map(([path, line]) => ({ path, line })),
    moved,
    certDirs,
    httpChallenge: challenge.state,
  };
}

/**
 * Die Frontends, über die Strix erreichbar wäre (HTTP über TLS) und die `X-Forwarded-For` dem
 * Besucher überlassen, mit der Stelle hinter ihrem letzten `bind`. Strix glaubt dem letzten Eintrag
 * der Kopfzeile (`getClientIP`): daran hängen die Grenzen der Anmeldung und die Adressen, von
 * denen ein API-Key gilt.
 *
 * Ergänzt wird `option forwardfor` und nicht `set-header`: es hängt an, und was eine Anwendung
 * dahinter bisher aus der Kopfzeile las, steht weiter vorn.
 */
function withoutClientAddress(entries: Entry[], note: (index: number, reason: Message) => void): { at: number; name: string }[] {
  interface Section { head: string; name: string; mode: string | null; forwarded: boolean; ifNone: number | null; lastTlsBind: number }
  const start = (head: string): Section => ({ head, name: head, mode: null, forwarded: false, ifNone: null, lastTlsBind: -1 });
  const found: { at: number; name: string }[] = [];
  const named = new Map<string, Section>();
  let defaults = start('');
  let current = start('');

  const close = () => {
    if (!/^(?:frontend|listen)\s/.test(current.head) || current.lastTlsBind === -1) return;
    const from = /\sfrom\s+(\S+)/.exec(current.head)?.[1];
    const base = (from && named.get(from)) || defaults;
    if ((current.mode ?? base.mode) !== 'http') return;
    if (current.forwarded || base.forwarded) return;
    const ifNone = current.ifNone ?? base.ifNone;
    if (ifNone === null) found.push({ at: current.lastTlsBind + 1, name: current.name });
    else note(ifNone, msg('Mit „if-none“ glaubt HAProxy die Adresse, die ein Besucher selbst mitschickt, und Strix mit ihm. Ohne dieses Wort stimmt sie.'));
  };

  entries.forEach((entry, index) => {
    const line = strip(entry.raw);
    if (line === '' || line.startsWith('#')) return;
    if (SECTION_KEYWORDS.test(line)) {
      close();
      current = start(line);
      current.name = line.split(' ').slice(0, 2).join(' ');
      if (/^defaults\b/.test(line)) {
        defaults = current;
        const name = /^defaults\s+(\S+)/.exec(line)?.[1];
        if (name) named.set(name, current);
      }
      return;
    }
    if (/^bind\s.*\sssl\b/.test(line)) current.lastTlsBind = index;
    else if (/^mode\s/.test(line)) current.mode = line.split(' ')[1];
    else if (/^option forwardfor\b/.test(line)) {
      if (/\sif-none\b/.test(line)) current.ifNone = entry.no;
      else current.forwarded = true;
    } else if (/^http-request (?:set|add)-header x-forwarded-for\s/i.test(line)) current.forwarded = true;
  });
  close();
  return found;
}

/**
 * Die Weiterleitung der Prüfung über HTTP-01. Der Port wird angepasst, wenn feststeht, dass hier
 * bisher das Programm auf demselben Server geantwortet hat. Alles andere wird nur genannt.
 */
function adaptChallenge(entries: Entry[]): {
  state: HostResult['httpChallenge'];
  index: number | null;
  note: { index: number; reason: Message } | null;
} {
  const lines = entries.map((entry) => strip(entry.raw));
  const acls = new Set(lines.flatMap((line) => (line.startsWith('acl ') && line.includes(CHALLENGE_PATH) ? [line.split(' ')[1]] : [])));
  // Nur bejahte Bedingungen: `… if !{ path_beg /.well-known/acme-challenge/ }` nimmt die Prüfung gerade aus.
  const mentions = (line: string) => {
    const condition = line.slice(line.lastIndexOf(' if ') + 4).replace(/!\s?(?:\{[^}]*\}|\S+)/g, '');
    return condition.includes(CHALLENGE_PATH) || condition.split(' ').some((word) => acls.has(word));
  };

  // Eine Umleitung auf HTTPS beantwortet die Prüfung nicht.
  const direct = lines.findIndex((line) => /^http-request (?:return|deny|redirect(?! scheme\b))\b/.test(line) && / if /.test(line) && mentions(line));
  if (direct !== -1) {
    return {
      state: 'elsewhere',
      index: null,
      note: { index: entries[direct].no ?? 0, reason: msg('HAProxy beantwortet die Prüfung für Zertifikate hier selbst. Bei Strix kommt sie nicht an.') },
    };
  }
  const use = lines.find((line) => /^use_backend \S+ if /.test(line) && mentions(line));
  if (!use) return { state: 'missing', index: null, note: null };

  const start = lines.indexOf(`backend ${use.split(' ')[1]}`);
  let end = start + 1;
  while (start !== -1 && end < lines.length && !SECTION_KEYWORDS.test(lines[end])) end++;
  const servers = start === -1 ? [] : entries.slice(start + 1, end).filter((entry) => /^server /.test(strip(entry.raw)));
  const target = servers.length === 1 ? /^server \S+ (.+):(\d+)(?: |$)/.exec(strip(servers[0].raw)) : null;
  if (!target || !LOOPBACK.test(target[1])) {
    const at = servers[0]?.no ?? entries[lines.indexOf(use)].no ?? 0;
    return {
      state: 'elsewhere',
      index: null,
      note: { index: at, reason: msg('Die Prüfung für Zertifikate geht hier an ein anderes Ziel als Strix (127.0.0.1:8888).') },
    };
  }
  if (Number(target[2]) === CHALLENGE_PORT) return { state: 'ready', index: null, note: null };
  servers[0].raw = servers[0].raw.replace(/:(\d+)(?=\s|$)/, `:${CHALLENGE_PORT}`);
  return { state: 'ready', index: servers[0].no, note: null };
}
