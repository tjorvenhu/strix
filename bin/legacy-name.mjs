// @ts-check
/**
 * Der frühere Name von Tyto.
 *
 * Bis 0.6 hieß das Projekt anders, und auf bestehenden Servern steht dieser Name noch: in
 * der Compose-Datei, als Name von Containern und Datenbank, in `haproxy.cfg` und in alten
 * Sicherungen. Wer ihn erkennen muss, nimmt ihn von hier. Sonst steht er nur in
 * `install.sh`, im `Dockerfile` und in der CI, die kein JavaScript lesen.
 *
 * Reines JavaScript ohne Abhängigkeiten, weil auch `bin/tyto-ctl.mjs` und
 * `bin/tyto-admin.mjs` ihn brauchen, bevor irgendetwas anderes läuft.
 */

export const OLD_NAME = 'hapm';
export const OLD_LABEL = 'HAPM';

/**
 * Eine Installation, die nur das neue Abbild bekommen hat (Update über die Oberfläche oder
 * `docker compose pull`), läuft weiter mit ihrer alten Compose-Datei: alte Variablen, alte
 * Container, alte Datenbank. Daran wird nichts umbenannt: kommt der neue Container nicht
 * hoch, startet der Updater wieder den alten, und der findet alles vor. Umgestellt wird
 * erst, wenn der neue steht, und nur in den Dateien (`lib/legacy/files.ts`). Container,
 * Variablen und Datenbank stellt `install.sh` zusammen um.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {boolean} ob es eine solche Installation ist
 */
export function adoptOldEnvironment(env) {
  const prefix = `${OLD_LABEL}_`;
  const old = Object.keys(env).filter((key) => key.startsWith(prefix));
  if (old.length === 0) return false;
  for (const key of old) env[`TYTO_${key.slice(prefix.length)}`] ??= env[key];
  env.TYTO_HAPROXY_CONTAINER ??= `${OLD_NAME}-haproxy`;
  env.TYTO_POSTGRES_CONTAINER ??= `${OLD_NAME}-postgres`;
  env.TYTO_DATABASE_NAME ??= OLD_NAME;
  env.TYTO_DATABASE_USER ??= OLD_NAME;
  return true;
}

adoptOldEnvironment(process.env);
