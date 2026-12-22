// @ts-check
/**
 * Die früheren Namen von Strix.
 *
 * Das Projekt hieß zweimal anders: bis 0.6 und in 0.7. Auf bestehenden Servern stehen beide
 * Namen noch: in der Compose-Datei, als Name von Containern und Datenbank, in `haproxy.cfg`
 * und in alten Sicherungen. Auch gemischt: wer von 0.6 auf 0.7 nur das Abbild getauscht
 * hat, trägt außen den ersten und in `haproxy.cfg` den zweiten. Wer sie erkennen muss,
 * nimmt sie von hier. Sonst stehen sie nur in `install.sh`, `docker-compose.yml`, im
 * `Dockerfile` und in der CI, die kein JavaScript lesen.
 *
 * Reines JavaScript ohne Abhängigkeiten, weil auch `bin/strix-ctl.mjs` und
 * `bin/strix-admin.mjs` sie brauchen, bevor irgendetwas anderes läuft.
 */

/** Der jüngste zuerst. `label` steht groß in Variablen und Gruppen, `word` in Sätzen. */
export const OLD_NAMES = /** @type {const} */ ([
  { name: 'tyto', label: 'TYTO', word: 'Tyto' },
  { name: 'hapm', label: 'HAPM', word: 'HAPM' },
]);

/** Setzt das Abbild selbst, sagt also nichts darüber, wie die Compose-Datei ihre Container nennt. */
const FROM_IMAGE = ['VERSION', 'DATA_DIR', 'ACME_SOURCE'];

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
  for (const { name, label } of OLD_NAMES) {
    const prefix = `${label}_`;
    const old = Object.keys(env).filter((key) => key.startsWith(prefix) && !FROM_IMAGE.includes(key.slice(prefix.length)));
    if (old.length === 0) continue;
    for (const key of old) env[`STRIX_${key.slice(prefix.length)}`] ??= env[key];
    env.STRIX_HAPROXY_CONTAINER ??= `${name}-haproxy`;
    env.STRIX_POSTGRES_CONTAINER ??= `${name}-postgres`;
    env.STRIX_DATABASE_NAME ??= name;
    env.STRIX_DATABASE_USER ??= name;
    return true;
  }
  return false;
}

adoptOldEnvironment(process.env);
