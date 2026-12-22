/**
 * Eine Sicherung oder nur `haproxy.cfg` als Datei an den Browser.
 *
 * Für die Sicherung braucht es keinen Ordner auf dem Server: sie entsteht frisch im
 * Daten-Ordner, geht hinaus und ist danach dort wieder weg. Mit einem Namen kommt stattdessen
 * ein Archiv aus dem eingestellten Ordner, geholt über einen Helfer wie beim Zurückspielen.
 *
 * Nur für die Oberfläche, nicht für API und MCP: das Archiv trägt private Schlüssel und den
 * Schlüssel zur Datenbank. Die Route verlangt deshalb das Passwort des Kontos.
 */

import fs from 'node:fs';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { ApiError } from '../api';
import { logAudit } from '../audit';
import { engine, ownContainer } from '../docker';
import { LOCAL_SERVER_ID, getServer } from '../helpers';
import { probeProxy } from '../haproxy/provision';
import { HAPROXY_CFG } from '../haproxy/config';
import { msg } from '../i18n';
import { dataPath } from '../paths';
import { restoreActive } from './restore';
import { archiveNameFor, claimBackupLock, isBackupArchiveName, releaseBackupLock, writeArchive, type BackupActor } from './run';
import { getBackupSettings } from './settings';

/** Hier liegt ein Archiv, solange es hinausgeht. Räumt der Start auf (`reconcileBackupRuns`). */
export const DOWNLOAD_PREFIX = '.download-';

export interface Download {
  fileName: string;
  size: number;
  stream: WebReadableStream<Uint8Array>;
}

/** Die Datei als Strom. Weg ist sie, sobald er endet, auch wenn der Browser abbricht. */
function streamOnce(file: string, fileName: string): Download {
  const size = fs.statSync(file).size;
  const source = fs.createReadStream(file);
  source.on('close', () => fs.rmSync(file, { force: true }));
  return { fileName, size, stream: Readable.toWeb(source) as WebReadableStream<Uint8Array> };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Antworten der Engine */
async function copyFromFolder(own: string, hostPath: string, name: string, target: string): Promise<void> {
  const self: any = await engine.inspectContainer(own);
  const helper = `strix-backup-${Date.now()}`;
  await engine.createContainer(helper, {
    Image: self.Image,
    Entrypoint: ['sh', '-c'],
    // Beide Namen über die Umgebung, nie im Text.
    Cmd: ['umask 077; cp -- "/backup/$NAME" "/data/$TARGET"'],
    Env: [`NAME=${name}`, `TARGET=${target}`],
    User: 'root',
    Healthcheck: { Test: ['NONE'] },
    HostConfig: { VolumesFrom: [self.Id], Binds: [`${hostPath}:/backup:ro`], NetworkMode: 'none' },
  });
  try {
    await engine.start(helper);
    if ((await engine.wait(helper, 10 * 60 * 1000)) !== 0) {
      throw new ApiError(msg('{name} liegt nicht mehr in {path}.', { name, path: hostPath }), 404);
    }
  } finally {
    await engine.removeContainer(helper, { force: true }).catch(() => undefined);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export async function downloadBackup(name: string | null, actor: BackupActor): Promise<Download> {
  const own = ownContainer();
  if (!own) throw new ApiError(msg('Strix läuft nicht in einem Container. Die Sicherung braucht Docker.'));
  if (restoreActive()) throw new ApiError(msg('Es läuft gerade ein Zurückspielen.'), 409);

  const target = `${DOWNLOAD_PREFIX}${Date.now()}`;
  let fileName: string;
  if (name !== null) {
    if (!isBackupArchiveName(name)) throw new ApiError(msg('Das ist kein Name eines Archivs von Strix.'));
    const { hostPath } = await getBackupSettings();
    if (!hostPath) throw new ApiError(msg('Es ist kein Ordner für die Sicherung eingestellt.'));
    await copyFromFolder(own, hostPath, name, target);
    fileName = name;
  } else {
    if (!claimBackupLock()) throw new ApiError(msg('Es läuft schon eine Sicherung.'), 409);
    try {
      const archive = await archiveNameFor(new Date());
      const written = await writeArchive({ target: { kind: 'data' }, fileName: archive.fileName, kind: 'manual', passphrase: archive.passphrase });
      fs.renameSync(written.location, dataPath(target));
      fileName = archive.fileName;
    } finally {
      releaseBackupLock();
    }
  }
  await logAudit({ ...actor, action: 'backup_downloaded', resource: 'backup', details: fileName });
  return streamOnce(dataPath(target), fileName);
}

/** `haproxy.cfg`, wie sie gerade auf der Platte steht. */
export async function downloadConfig(actor: BackupActor): Promise<string> {
  const probe = await probeProxy(await getServer(LOCAL_SERVER_ID));
  if (!probe.configReadable) throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }), 502);
  await logAudit({ ...actor, action: 'haproxy_config_downloaded', resource: 'haproxy', details: HAPROXY_CFG });
  return probe.raw.endsWith('\n') ? probe.raw : `${probe.raw}\n`;
}
