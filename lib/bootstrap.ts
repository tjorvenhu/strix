/**
 * Die Ersteinrichtung der Maschine.
 *
 * Läuft bei jedem Start von Strix und tut nur, was fehlt: Verzeichnisse,
 * Fehlerseiten, ein Platzhalter-Zertifikat, die Grundkonfiguration und den Ordner für Zertifikate.
 * Danach kann HAProxy starten, und in der Oberfläche lässt sich das erste Ziel
 * anlegen. Vorhandenes wird hier nie überschrieben. Danach zieht
 * `followPagesAfterStart` die Fehlerseiten nach, die Strix selbst geschrieben
 * hat und die nach einem Update anders aussähen.
 *
 * Geschrieben wird hier direkt über `fs` und nicht über Kommandos: `/etc/haproxy`
 * ist ein Volume dieses Containers.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  HAPROXY_CFG,
  HAPROXY_CERT_DIR,
  LOCK_PAGE_DIR,
} from './haproxy/config';
import { ERROR_DIR, renderBaseConfig } from './haproxy/base-config';
import { toTrialPorts, trialOffset, trialPorts } from './haproxy/trial-ports';
import { parseListeningPorts } from './haproxy/streams';
import { removeLeftoverCheck } from './takeover/run';
import { errorFiles } from './haproxy/error-pages';
import { defaultPageDesign, type PageDesign } from './haproxy/page-design';
import { loadPageDesign } from './haproxy/page-design-store';
import { rememberWrittenPages } from './haproxy/page-files';
import { loadMailBranding } from './mail/branding';
import { ensureAcme } from './acme';
import { removeOldAcmeFiles, renameAcmeFiles, renameLogPosition, renameProxyFiles } from './legacy/files';
import { localExec } from './ssh';
import { buildCommand } from './shell';
import { engine, haproxyContainerName } from './docker';
import { recoverReplacement } from './docker/replace.mjs';
import { msgid } from './i18n/translate';

/** Feste Beschriftungen und Details sind deutsche Schlüssel (`msgid`), die
 *  Übersicht übersetzt sie beim Zeigen. Details mit Werten bleiben deutsch. */
interface BootstrapStep {
  label: string;
  ok: boolean;
  detail?: string;
}

export interface BootstrapState {
  status: 'pending' | 'running' | 'ok' | 'error' | 'skipped';
  steps: BootstrapStep[];
  finishedAt: string | null;
}

const globalState = globalThis as unknown as { __strixBootstrap?: BootstrapState };

export function bootstrapState(): BootstrapState {
  return (globalState.__strixBootstrap ??= { status: 'pending', steps: [], finishedAt: null });
}

/** Das Zertifikat, das HAProxy zeigt, solange es für eine Domain kein eigenes gibt. */
const FALLBACK_PEM = `${HAPROXY_CERT_DIR}/000-strix-default.pem`;

/**
 * HAProxy lädt `crt /etc/haproxy/certs/` als Ganzes und startet nicht, wenn das
 * Verzeichnis leer ist. Vor dem ersten echten Zertifikat liegt deshalb ein
 * selbst signiertes darin. Sein Name sortiert es nach vorn: HAProxy nimmt das
 * zuerst geladene für Anfragen, zu deren Namen kein Zertifikat passt.
 */
async function ensureFallbackCertificate(): Promise<BootstrapStep> {
  const present = fs.readdirSync(HAPROXY_CERT_DIR).some((name) => name.endsWith('.pem'));
  if (present) return { label: msgid('Platzhalter-Zertifikat'), ok: true, detail: msgid('Es liegen schon Zertifikate vor.') };

  const dir = fs.mkdtempSync('/tmp/strix-cert-');
  try {
    const res = await localExec(
      buildCommand([
        'openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650',
        '-subj', '/CN=strix.invalid',
        '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`,
      ]) + ' 2>&1',
      60_000
    );
    if (res.code !== 0) {
      return { label: msgid('Platzhalter-Zertifikat'), ok: false, detail: res.stdout.trim().slice(-300) };
    }
    const pem = fs.readFileSync(`${dir}/cert.pem`, 'utf8') + fs.readFileSync(`${dir}/key.pem`, 'utf8');
    fs.writeFileSync(FALLBACK_PEM, pem, { mode: 0o600 });
    return { label: msgid('Platzhalter-Zertifikat'), ok: true, detail: msgid('Selbst signiertes Zertifikat angelegt.') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Das gespeicherte Design der Fehlerseiten. Gelesen wird es bei jedem Start,
 * auch wenn darunter nichts einzurichten ist: danach gilt es im Prozess, und
 * die Seiten der Passwortsperre entstehen bei jedem Schreibvorgang daraus
 * (`lib/haproxy/page-design.ts`).
 *
 * Lässt es sich nicht lesen, entstehen fehlende Dateien im Design von Strix:
 * ohne sie startete HAProxy nicht.
 */
async function storedDesign(): Promise<{ design: PageDesign; note: string }> {
  try {
    return { design: await loadPageDesign(), note: '' };
  } catch (err) {
    console.error('[bootstrap] Design der Fehlerseiten nicht lesbar:', err);
    return {
      design: defaultPageDesign(),
      note: ' Das gespeicherte Design ließ sich nicht lesen, es gilt das von Strix.',
    };
  }
}

function ensureErrorFiles(stored: { design: PageDesign; note: string }): {
  step: BootstrapStep;
  statuses: number[];
  written: { path: string; content: string }[];
} {
  const files = errorFiles(stored.design);
  const written: { path: string; content: string }[] = [];
  for (const file of files) {
    const target = path.posix.join(ERROR_DIR, `${file.status}.http`);
    if (fs.existsSync(target)) continue;
    fs.writeFileSync(target, file.content);
    written.push({ path: target, content: file.content });
  }
  return {
    step: {
      label: msgid('Fehlerseiten'),
      ok: true,
      detail:
        (written.length ? `${written.length} Fehlerseiten angelegt.` : msgid('Alle Fehlerseiten liegen vor.')) +
        stored.note,
    },
    statuses: files.map((file) => file.status),
    written,
  };
}

/** Wie lange das Nachziehen nach dem Start wartet: HAProxy soll stehen, bevor es neu lädt. */
const FOLLOW_DELAY_MS = 20_000;
const RENAME_ATTEMPTS = 6;
/** Für `haproxy -c` und das Neuladen, wie in `lib/haproxy/provision.ts`: HAProxy schlägt dabei jeden Zielnamen nach. */
const CHECK_MS = 180_000;
const ACME_DIR = '/root/.acme.sh';

/**
 * Dateien und `haproxy.cfg` einer älteren Fassung umstellen (`lib/legacy/`). Auch das erst
 * mit Abstand zum Start: scheitert ein Update und kommt das alte Abbild zurück, soll es
 * seine Datei noch so vorfinden, wie es sie kennt. Läuft HAProxy noch nicht, wird gewartet.
 */
async function renameAfterStart(): Promise<void> {
  const [{ withProxyLockLocal }, { LOCAL_SERVER_ID }] = await Promise.all([
    import('./haproxy/provision'),
    import('./helpers'),
  ]);
  for (let attempt = 1; ; attempt++) {
    const result = await withProxyLockLocal(LOCAL_SERVER_ID, () =>
      renameProxyFiles(path.posix.dirname(HAPROXY_CFG), async (argv) => {
        const done = await localExec(`${buildCommand(argv)} 2>&1`, CHECK_MS);
        return { code: done.code ?? 1, output: done.stdout };
      })
    );
    if (result === 'done') {
      console.log('[bootstrap] Dateien einer älteren Fassung umgestellt.');
      const text = await fs.promises.readFile(HAPROXY_CFG, 'utf8');
      if (/^\s*# AUTO: strix\s*$/m.test(text)) {
        await (await import('./db/legacy')).renameSurfaceMetrics().catch((err: unknown) => {
          console.error('[bootstrap] Die Statistik der Oberfläche behält ihren alten Namen:', err);
        });
      }
    }
    if (typeof result === 'string') {
      removeOldAcmeFiles(ACME_DIR);
      return;
    }
    if (attempt === RENAME_ATTEMPTS) {
      console.error(`[bootstrap] Die Konfiguration einer älteren Fassung ließ sich nicht umstellen: ${result.problem}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, FOLLOW_DELAY_MS));
  }
}

/**
 * Die Fehlerseiten nachziehen, die Strix selbst geschrieben hat und die nach
 * einem Update anders aussähen (`followPageChanges`). Mit Abstand zum Start
 * und ohne ihn aufzuhalten: beim allerersten `compose up` startet HAProxy erst,
 * wenn Strix bereit ist, und ein Reload davor scheiterte. Scheitert es trotzdem,
 * stehen die Dateien wie vorher, und der nächste Start versucht es wieder.
 */
function followPagesAfterStart(): void {
  setTimeout(() => {
    void (async () => {
      try {
        const [{ followPageChanges }, { systemActor }, { getServer, LOCAL_SERVER_ID }] = await Promise.all([
          import('./haproxy/page-design-apply'),
          import('./audit'),
          import('./helpers'),
        ]);
        await renameAfterStart();
        // Auf einem Folgeknoten kommen die Fehlerseiten mit dem Abgleich.
        if (await (await import('./sync/role')).isReplica()) return;
        await loadPageDesign();
        await followPageChanges(await getServer(LOCAL_SERVER_ID), systemActor(), 'Start');
      } catch (err) {
        console.error('[fehlerseiten] Nachziehen nach dem Start gescheitert:', err instanceof Error ? err.message : err);
      }
    })();
  }, FOLLOW_DELAY_MS);
}

/**
 * Lauscht auf 80 oder 443 schon etwas, beginnt HAProxy auf anderen Ports. Ist es ein anderes
 * HAProxy, scheiterte der Start sonst nicht: beide teilten sich die Verbindungen, und dieses hier
 * kennt noch kein Ziel (`trial-ports.ts`).
 */
async function besideOthers(text: string): Promise<{ text: string; note: string }> {
  const listening = await localExec(`${buildCommand(['ss', '-Hltn'])} 2>/dev/null || true`, 30_000).catch(() => null);
  const busy = (listening && parseListeningPorts(listening.stdout)) ?? [];
  const taken = busy.filter((port) => port === 80 || port === 443);
  const offset = taken.length > 0 ? trialOffset(text, busy) : null;
  if (offset === null) return { text, note: '' };
  const shifted = toTrialPorts(text, offset).text;
  const ports = trialPorts(shifted).map(({ port, trial }) => `${trial} statt ${port}`).join(', ');
  return { text: shifted, note: ` Auf Port ${taken.join(' und ')} lauscht schon etwas. HAProxy nimmt zunächst ${ports}.` };
}

async function ensureBaseConfig(errorStatuses: number[]): Promise<BootstrapStep> {
  if (fs.existsSync(HAPROXY_CFG)) {
    return { label: msgid('Konfiguration'), ok: true, detail: `${HAPROXY_CFG} liegt vor und bleibt unverändert.` };
  }
  const ipv6 = fs.existsSync('/proc/net/if_inet6') && fs.readFileSync('/proc/net/if_inet6', 'utf8').trim() !== '';
  const { text, note } = await besideOthers(renderBaseConfig({ ipv6, errorStatuses }));
  fs.writeFileSync(HAPROXY_CFG, text, { mode: 0o644 });
  return {
    label: msgid('Konfiguration'),
    ok: true,
    detail: note
      ? `Grundkonfiguration angelegt.${note}`
      : msgid(ipv6 ? 'Grundkonfiguration angelegt.' : 'Grundkonfiguration angelegt (ohne IPv6, die Maschine hat keins).'),
  };
}

/**
 * HAProxy starten, falls sein Container steht. Beim allerersten Start wartet
 * Compose mit ihm ohnehin, bis Strix bereit ist. Hier geht es um den Fall, dass
 * er ohne Konfiguration schon einmal gescheitert ist, und darum, dass ein Update
 * mitten im Tausch des Containers abgebrochen ist: dann liegt er unter seinem
 * zweiten Namen da, und unter dem eigentlichen gibt es keinen.
 */
async function ensureHaproxyRunning(): Promise<BootstrapStep> {
  const name = haproxyContainerName();
  try {
    const recovered = await recoverReplacement(name, { log: (line: string) => console.log(`[bootstrap] ${line}`) });
    if (recovered === 'restored') {
      return { label: 'HAProxy', ok: true, detail: msgid('Ein Update ist mitten im Tausch abgebrochen. Der bisherige Container läuft wieder.') };
    }
    const container = (await engine.findContainer(name)) as { State?: { Running?: boolean; Restarting?: boolean } } | null;
    if (!container) {
      if (recovered === 'failed') {
        return { label: 'HAProxy', ok: false, detail: msgid('Ein Update ist mitten im Tausch abgebrochen, und der bisherige Container ließ sich nicht starten.') };
      }
      return { label: 'HAProxy', ok: true, detail: `Der Container "${name}" existiert noch nicht.` };
    }
    // In der Pause einer Neustartschleife ist `Running` trotzdem `true`. Neu gestartet statt gewartet: die
    // Konfiguration kann eben erst entstanden sein, und Docker lässt sich bis zum nächsten Versuch Zeit.
    if (container.State?.Restarting) {
      await engine.restart(name);
      return { label: 'HAProxy', ok: true, detail: msgid('hing in einer Neustartschleife und wurde neu gestartet.') };
    }
    if (container.State?.Running) return { label: 'HAProxy', ok: true, detail: msgid('läuft') };
    await engine.start(name);
    return { label: 'HAProxy', ok: true, detail: msgid('war gestoppt und wurde gestartet.') };
  } catch (err) {
    return { label: 'HAProxy', ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

export async function runBootstrap(acmeEmail: string | null, acmeServer?: string): Promise<BootstrapState> {
  const state = bootstrapState();
  if (state.status === 'running') return state;

  const design = await storedDesign();
  // Die Mails lesen die Darstellung nicht selbst: ihr Rahmen ist synchron.
  await loadMailBranding().catch((err) => console.error('[bootstrap] Darstellung für die Mails nicht lesbar:', err));

  // Auf einem Entwicklungsrechner ohne Container gibt es nichts einzurichten.
  if (process.platform !== 'linux' || process.env.STRIX_BOOTSTRAP === '0') {
    state.status = 'skipped';
    state.finishedAt = new Date().toISOString();
    return state;
  }

  state.status = 'running';
  state.steps = [];
  const add = (step: BootstrapStep) => {
    state.steps.push(step);
    console.log(`[bootstrap] ${step.label}: ${step.ok ? 'ok' : 'FEHLER'}${step.detail ? ` (${step.detail})` : ''}`);
  };

  try {
    for (const dir of [HAPROXY_CERT_DIR, ERROR_DIR, LOCK_PAGE_DIR, '/run/haproxy', '/var/log/haproxy']) {
      fs.mkdirSync(dir, { recursive: true });
    }
    renameLogPosition('/var/log/haproxy');
    removeLeftoverCheck();
    renameAcmeFiles(ACME_DIR);
    add({ label: msgid('Verzeichnisse'), ok: true });

    const errors = ensureErrorFiles(design);
    add(errors.step);
    await rememberWrittenPages(errors.written);
    add(await ensureFallbackCertificate());
    add(await ensureBaseConfig(errors.statuses));

    const acme = await ensureAcme(acmeEmail, acmeServer);
    add({ label: msgid('Zertifikate'), ok: acme.ok, detail: acme.detail });

    add(await ensureHaproxyRunning());
    followPagesAfterStart();
  } catch (err) {
    add({ label: msgid('Einrichtung'), ok: false, detail: err instanceof Error ? err.message : String(err) });
  }

  state.status = state.steps.every((step) => step.ok) ? 'ok' : 'error';
  state.finishedAt = new Date().toISOString();
  return state;
}
