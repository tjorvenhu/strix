#!/usr/bin/env node
// @ts-check
/**
 * Das Kommando, mit dem der Strix-Container sein HAProxy erreicht.
 *
 *   strix-ctl haproxy <argumente>   führt `haproxy <argumente>` im HAProxy-Container aus,
 *                                   `-c` auch, wenn er nicht läuft
 *   strix-ctl reload                lädt HAProxy neu (oder startet es) und meldet, ob es geklappt hat
 *   strix-ctl replace <container> <abbild>   ersetzt einen Container durch einen mit neuem Abbild
 *
 * Für den Helfer beim Zurückspielen einer Sicherung (`lib/backup/restore.ts`):
 *
 *   strix-ctl check <datei>         prüft die Konfiguration, auch wenn HAProxy steht
 *   strix-ctl stop|start <container>
 *   strix-ctl restore-db <datei>    spielt eine Datenbank aus `pg_dump` in einer Transaktion ein
 *
 * Im Abbild liegen dafür zwei Verweise: `/usr/local/bin/haproxy` und
 * `/usr/local/bin/strix-reload`. So bleiben die Kommandos aus `lib/haproxy/`
 * dieselben wie auf einer Maschine mit installiertem HAProxy, und der
 * Hook älterer Fassungen konnte sie bei jeder Erneuerung aufrufen, auch wenn die
 * Oberfläche gerade nicht läuft.
 *
 * Geprüft wird im HAProxy-Container und nicht mit einem eigenen HAProxy hier:
 * nur so prüft genau die Version, die die Datei danach laden muss.
 */

import './legacy-name.mjs';
import net from 'node:net';
import fs from 'node:fs';
import * as docker from '../lib/docker/engine.mjs';
import { replaceContainer } from '../lib/docker/replace.mjs';

const HAPROXY = process.env.STRIX_HAPROXY_CONTAINER || 'strix-haproxy';
const HAPROXY_CFG = process.env.STRIX_HAPROXY_CFG || '/etc/haproxy/haproxy.cfg';
const MASTER_SOCKET = process.env.STRIX_MASTER_SOCKET || '/run/haproxy/master.sock';

/** Beim Prüfen und Neuladen schlägt HAProxy jeden Zielnamen nach. Sind viele nicht zu finden, dauert das. */
const LOOKUP_MS = 170_000;
/** So lange muss HAProxy nach einem Start durchhalten, bevor es als oben gilt. */
const STABLE_MS = 3000;

/**
 * Ein Kommando an den Master-Socket von HAProxy schicken.
 * @param {string} command
 * @param {number} timeoutMs
 * @returns {Promise<string>}
 */
function master(command, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(MASTER_SOCKET);
    let output = '';
    const timer = setTimeout(() => socket.destroy(new Error('Zeitüberschreitung am Master-Socket')), timeoutMs);
    socket.on('connect', () => socket.write(`${command}\n`));
    socket.on('data', (chunk) => (output += chunk.toString('utf8')));
    socket.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    socket.on('close', () => {
      clearTimeout(timer);
      resolve(output);
    });
  });
}

/**
 * In der Pause einer Neustartschleife meldet Docker `Running` und `Restarting`
 * zugleich. Dann läuft HAProxy nicht, und `exec` antwortet mit 409.
 * @param {any} container
 */
function isUp(container) {
  return Boolean(container?.State?.Running) && !container.State.Restarting;
}

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * HAProxy starten, das steht oder in einer Neustartschleife hängt, und warten,
 * ob es oben bleibt: der Aufrufer nimmt sonst eine Konfiguration als geladen an,
 * mit der HAProxy gleich wieder abbricht (etwa ein belegter Port, den
 * `haproxy -c` nicht sieht).
 *
 * @param {any} container
 */
async function bringUp(container) {
  const deadline = Date.now() + LOOKUP_MS;
  const looping = Boolean(container.State?.Restarting);
  // Nicht auf den nächsten Versuch warten: Docker lässt sich dafür bis zu einer Minute Zeit.
  if (looping) await docker.restart(HAPROXY);
  else await docker.start(HAPROXY);

  const first = await docker.inspectContainer(HAPROXY);
  const startedAt = first.State?.StartedAt;
  const since = Date.now();
  let state = first.State;
  while (Date.now() < deadline) {
    // Ein anderer Startzeitpunkt heißt: es ist abgebrochen und wurde neu gestartet.
    if (!isUp({ State: state }) || state.StartedAt !== startedAt) {
      const tail = await docker.logs(HAPROXY, { tail: 20 }).catch(() => '');
      console.error(`HAProxy bricht nach dem Start wieder ab.\n${tail.trim()}`.trim());
      return 1;
    }
    if (Date.now() - since >= STABLE_MS && (await ready())) {
      console.log(looping ? 'HAProxy hing in einer Neustartschleife und läuft wieder.' : 'HAProxy lief nicht und wurde gestartet.');
      return 0;
    }
    await sleep(500);
    state = (await docker.inspectContainer(HAPROXY)).State;
  }
  console.error(`HAProxy ist ${Math.round(LOOKUP_MS / 1000)} s nach dem Start noch nicht bereit.`);
  return 1;
}

/**
 * Ob HAProxy fertig gestartet ist. Es schlägt erst alle Zielnamen nach und
 * öffnet dann seine Sockets: der Container läuft da schon, und der alte
 * Stats-Socket liegt noch da, nimmt aber keine Verbindung an.
 *
 * Nicht über den Master-Socket gefragt: `show proc` nennt den Arbeitsprozess
 * vom ersten Moment an, und ein Befehl an ihn blockiert den Master auf Dauer.
 * Ohne Stats-Socket in der Konfiguration ist es unbekannt, dann gilt „bereit“.
 */
async function ready() {
  const file = statsSocket();
  if (file === null) return true;
  return new Promise((resolve) => {
    const socket = net.createConnection(file);
    const done = (/** @type {boolean} */ answer) => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(3000, () => done(false));
    socket.on('connect', () => done(true));
    socket.on('error', () => done(false));
  });
}

function statsSocket() {
  try {
    return /^\s*stats\s+socket\s+(\/\S+)/m.exec(fs.readFileSync(HAPROXY_CFG, 'utf8'))?.[1] ?? null;
  } catch {
    return null;
  }
}

async function reload() {
  const container = await docker.findContainer(HAPROXY);
  if (!container) {
    console.error(`Der Container "${HAPROXY}" existiert nicht.`);
    return 1;
  }
  // Was nicht läuft, lädt nichts neu. Starten hat dieselbe Wirkung: die
  // Konfiguration wird gelesen.
  if (!isUp(container)) return bringUp(container);

  if (fs.existsSync(MASTER_SOCKET)) {
    // Solange HAProxy noch startet (es schlägt jeden Zielnamen nach), nimmt der Master `reload`
    // entgegen und beantwortet es nie. Die Zeit dafür zählt mit, der Aufrufer wartet nicht länger.
    const begun = Date.now();
    const settled = (Date.parse(container.State?.StartedAt) || 0) + LOOKUP_MS;
    while (Date.now() < Math.min(settled, begun + LOOKUP_MS - 10_000) && !(await ready())) {
      const now = await docker.inspectContainer(HAPROXY);
      if (!isUp(now)) return bringUp(now);
      await sleep(500);
    }
    const left = LOOKUP_MS - (Date.now() - begun);
    try {
      // Der Master antwortet erst, wenn der neue Prozess steht oder gescheitert
      // ist, und sagt welches von beidem.
      const answer = await master('reload', left);
      if (/Success=1/.test(answer)) return 0;
      if (/Success=0/.test(answer)) {
        console.error(answer.trim());
        return 1;
      }
      // Eine ältere Fassung ohne Rückmeldung: der Befehl ist angekommen.
      if (answer.trim() === '') return 0;
      console.error(answer.trim());
      return 1;
    } catch (err) {
      const now = await docker.inspectContainer(HAPROXY);
      if (!isUp(now)) return bringUp(now);
      console.error(`Master-Socket: ${err instanceof Error ? err.message : String(err)}. Weiter über das Signal.`);
    }
  }

  await docker.kill(HAPROXY, 'SIGHUP');
  await sleep(1500);
  const after = await docker.inspectContainer(HAPROXY);
  return isUp(after) ? 0 : bringUp(after);
}

/** @param {string[]} argv */
async function haproxy(argv) {
  const container = await docker.findContainer(HAPROXY);
  if (!container) {
    console.error(`Der Container "${HAPROXY}" existiert nicht.`);
    return 127;
  }
  if (!isUp(container)) {
    // Prüfen geht auch ohne ihn. Sonst ließe sich eine kaputte Konfiguration, an
    // der er scheitert, über Strix nicht mehr ersetzen.
    if (argv[0] === '-c') return checkBeside(container, argv);
    console.error(`Der Container "${HAPROXY}" läuft nicht (Zustand: ${container.State?.Status ?? 'unbekannt'}).`);
    return 126;
  }
  let result;
  try {
    result = await docker.exec(HAPROXY, ['haproxy', ...argv], { timeoutMs: LOOKUP_MS });
  } catch (err) {
    // Zwischen Nachsehen und `exec` abgebrochen (409): in einer Neustartschleife der Normalfall.
    if (argv[0] === '-c' && err instanceof docker.DockerError && err.status === 409) return checkBeside(container, argv);
    throw err;
  }
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.code;
}

/**
 * Die Konfiguration prüfen, wenn HAProxy gerade nicht läuft: in einem
 * einmaligen Container aus demselben Abbild mit denselben Einbindungen, ohne
 * Netz. Weder das Zurückspielen noch eine Änderung in der Oberfläche darf ein
 * stehendes HAProxy übergehen.
 *
 * @param {any} container
 * @param {string[]} argv
 */
async function checkBeside(container, argv) {
  const name = `strix-check-${Date.now()}`;
  await docker.createContainer(name, {
    Image: container.Image,
    Cmd: ['haproxy', ...argv],
    User: 'root',
    HostConfig: {
      Binds: container.HostConfig?.Binds ?? [],
      Mounts: container.HostConfig?.Mounts ?? [],
      NetworkMode: 'none',
    },
  });
  try {
    await docker.start(name);
    const code = await docker.wait(name, 60_000);
    const output = await docker.logs(name, { tail: 60 }).catch(() => '');
    if (output.trim()) console.log(output.trim());
    return code;
  } finally {
    await docker.removeContainer(name, { force: true }).catch(() => undefined);
  }
}

/**
 * Löscht die Sitzungen, die mit der Datenbank zurückgekommen sind: wer
 * zurückspielt, meldet sich danach mit den Konten der Sicherung neu an, und
 * kein Cookie aus der Zeit der Sicherung gilt wieder. Eine Sicherung aus einer
 * Fassung ohne die Tabelle kennt keine. Nicht beim Zurückrollen nach einem
 * Fehler (`--keep-sessions`): dann gilt wieder der Stand von eben, samt der
 * Sitzung dessen, der das Zurückspielen begonnen hat.
 */
const DELETE_SESSIONS =
  "DO $$ BEGIN IF to_regclass('public.auth_sessions') IS NOT NULL THEN DELETE FROM public.auth_sessions; END IF; END $$";

/**
 * Eine Datenbank aus `pg_dump` einspielen, in EINER Transaktion: das Schema
 * leeren, die Datei einspielen, die Sitzungen löschen. Scheitert eine Zeile,
 * rollt Postgres alles zurück, und die Datenbank ist, wie sie war.
 *
 * Das Schema wird geleert und nicht nur überschrieben: eine Sicherung aus einer
 * älteren Fassung kennt nicht jede Tabelle, und eine Tabelle von heute bliebe
 * sonst mit ihrem heutigen Inhalt neben dem alten Stand stehen. Was fehlt,
 * legt Strix beim Start an.
 *
 * Die Datei geht über die Engine in den Postgres-Container (`/tmp`), dort liest
 * sie `psql`. Das Abbild von Strix hat kein `psql`, und die Engine reicht kein
 * stdin durch.
 *
 * @param {string} file
 * @param {boolean} keepSessions
 */
async function restoreDb(file, keepSessions) {
  const container = process.env.STRIX_POSTGRES_CONTAINER || 'strix-postgres';
  const database = process.env.STRIX_DATABASE_NAME || 'strix';
  const user = process.env.STRIX_DATABASE_USER || 'strix';
  const name = `strix-restore-${process.pid}-${Date.now()}.sql`;
  await docker.putFile(container, '/tmp', name, file);
  try {
    const result = await docker.exec(
      container,
      [
        'psql', '-X', '-q', '-U', user, '-d', database,
        '--single-transaction', '-v', 'ON_ERROR_STOP=1',
        '-c', 'DROP SCHEMA IF EXISTS public CASCADE',
        '-c', 'CREATE SCHEMA public',
        '-c', 'ALTER SCHEMA public OWNER TO pg_database_owner',
        '-c', 'GRANT USAGE ON SCHEMA public TO PUBLIC',
        '-c', "COMMENT ON SCHEMA public IS 'standard public schema'",
        '-f', `/tmp/${name}`,
        ...(keepSessions ? [] : ['-c', DELETE_SESSIONS]),
      ],
      { timeoutMs: 30 * 60_000 }
    );
    if (result.stdout.trim()) console.log(result.stdout.trim().slice(-2000));
    if (result.stderr.trim()) console.error(result.stderr.trim().slice(-2000));
    return result.code;
  } finally {
    await docker.exec(container, ['rm', '-f', `/tmp/${name}`]).catch(() => undefined);
  }
}

/**
 * Das bisherige Abbild, wie Strix es vor dem Holen des neuen gelesen hat. Der
 * Helfer bekommt es mit, weil das alte Abbild danach verschwunden sein kann.
 */
function oldImageFromEnv() {
  const raw = process.env.STRIX_OLD_IMAGE;
  if (!raw) return undefined;
  try {
    return JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
  } catch {
    return undefined;
  }
}

function usage() {
  console.error(
    'Aufruf: strix-ctl haproxy <argumente> | reload | replace <container> <abbild> | check <datei> | stop <container> | start <container> | restore-db <datei> [--keep-sessions]'
  );
  return 2;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case 'haproxy':
      return haproxy(rest);
    case 'reload':
      return reload();
    case 'replace': {
      const [container, image] = rest;
      if (!container || !image) {
        console.error('Aufruf: strix-ctl replace <container> <abbild>');
        return 2;
      }
      const result = await replaceContainer(container, image, {
        log: (line) => console.log(line),
        oldImage: oldImageFromEnv(),
      });
      if (!result.ok) console.error(result.error);
      return result.ok ? 0 : 1;
    }
    // Die folgenden ruft der Helfer beim Zurückspielen (`lib/backup/restore.ts`).
    case 'check':
      return rest[0] ? haproxy(['-c', '-f', rest[0]]) : usage();
    case 'stop':
      if (!rest[0]) return usage();
      // 30 Sekunden, wie `docker stop`: Zeit genug, laufende Anfragen zu beenden.
      await docker.stop(rest[0], 30);
      return 0;
    case 'start':
      if (!rest[0]) return usage();
      await docker.start(rest[0]);
      return 0;
    case 'restore-db':
      return rest[0] ? restoreDb(rest[0], rest[1] === '--keep-sessions') : usage();
    default:
      return usage();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
);
