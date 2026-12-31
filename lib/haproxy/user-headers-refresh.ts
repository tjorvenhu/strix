/**
 * Die Liste der weitergegebenen Benutzer (`user-headers.ts`) im laufenden HAProxy auf dem Stand der Konten
 * halten: ein neuer Name, eine neue E-Mail-Adresse oder eine andere Benutzergruppe gilt ohne Neuladen.
 *
 * Verglichen wird mit dem, was HAProxy gerade geladen hat, nicht mit der Datei: die schreibt auch ein
 * Vorgang neu, der danach scheitert. Getauscht wird in einem Schritt (`commit map`), nie steht eine
 * halbe Liste da. Danach kommt derselbe Inhalt in die Datei, für das nächste Neuladen.
 *
 * Auf einem Folgeknoten geschieht das nicht: dort kommt die Datei mit dem Abgleich.
 */

import fs from 'node:fs/promises';
import { ApiError } from '../api';
import { accessContext } from '../auth/site-access';
import { getSSHConfig, localServer } from '../helpers';
import { msg } from '../i18n/translate';
import { askHaproxy } from './bans';
import { HAPROXY_CFG } from './config';
import { ensureFiles, loadLists, withProxyLock } from './provision';
import { renderUserMap, USER_HEADERS_DIR, USER_MAP_FILE, userMapUpdate, usesUserHeaders } from './user-headers';
import { forwardedPeople } from './user-lock';

const readText = (file: string) => fs.readFile(file, 'utf8').catch(() => null);

/** `null`: es gibt kein Ziel, das den Benutzer bekommt. */
async function wantedMap(): Promise<string | null> {
  const text = (await readText(HAPROXY_CFG)) ?? '';
  return usesUserHeaders(text) ? renderUserMap(forwardedPeople(text, (await accessContext()).people)) : null;
}

/** Was HAProxy geladen hat, in der Form der Datei. `null`: es antwortet nicht oder kennt die Liste nicht. */
async function loadedMap(): Promise<string | null> {
  const answer = await askHaproxy(`show map ${USER_MAP_FILE}`);
  if (answer === null || /^Unknown map/i.test(answer.trim())) return null;
  return answer.split('\n').filter((line) => line.startsWith('0x')).map((line) => `${line.slice(line.indexOf(' ') + 1).trimEnd()}\n`).sort().join('');
}

async function replaceLoaded(content: string): Promise<boolean> {
  const version = /version created: (\d+)/.exec((await askHaproxy(`prepare map ${USER_MAP_FILE}`)) ?? '')?.[1];
  if (!version) return false;
  for (const command of userMapUpdate(Number(version), content)) await askHaproxy(command);
  return (await loadedMap()) === content;
}

export async function refreshUserMap(): Promise<'none' | 'unchanged' | 'updated' | 'reloaded'> {
  const wanted = await wantedMap();
  if (wanted === null) return 'none';
  // Ohne Antwort läuft HAProxy nicht. Beim Start liest es die Datei.
  const current = await loadedMap();
  if ((current === null || current === wanted) && (await readText(USER_MAP_FILE)) === wanted) return 'unchanged';

  const server = localServer();
  return withProxyLock(server.$id, async () => {
    const content = await wantedMap();
    if (content === null) return 'none';
    const ssh = await getSSHConfig(server);
    const written = await ensureFiles(ssh, USER_HEADERS_DIR, [{ path: USER_MAP_FILE, content }]);
    if (!written.ok) throw new ApiError(msg('{file} ließ sich nicht schreiben: {detail}', { file: USER_MAP_FILE, detail: written.detail }), 502);
    const loaded = await loadedMap();
    if (loaded === null || loaded === content || (await replaceLoaded(content))) return 'updated';
    // Der Socket einer übernommenen Konfiguration darf vielleicht nur lesen.
    await loadLists(ssh);
    return 'reloaded';
  });
}
