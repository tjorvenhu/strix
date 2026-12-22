/**
 * Die Fassungen, die Strix mitbringt (`lib/updates/bundle.json`), ansehen und
 * anheben.
 *
 *   pnpm bundle                         # mitgeliefert gegen das Neueste
 *   pnpm bundle set haproxy 3.4.10      # eintragen, samt Compose-Dateien
 *
 * Danach, bevor es auf main geht (die CI prüft dasselbe noch einmal, und ohne
 * Erfolg entsteht kein Abbild):
 *   pnpm haproxy:verify-pages && pnpm haproxy:verify-tls && pnpm haproxy:verify-shield
 *
 * Mit dem nächsten Abbild von Strix gleicht jede Installation ihre Container
 * daran an (`lib/updates/align.ts`).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { remoteDetails, remoteDigest } from '../lib/docker/registry';
import {
  BUNDLED_COMPONENTS,
  bundledImage,
  bundledVersion,
  isNewerVersion,
  type BundledComponent,
} from '../lib/updates/bundle';

const ROOT = join(__dirname, '..');
const BUNDLE_FILE = join(ROOT, 'lib/updates/bundle.json');
/** Wo die Abbilder außerdem stehen: was Compose bei der Installation holt. */
const COMPOSE_FILES = ['docker-compose.yml', 'docker-compose.dev.yml', 'scripts/verify/compose.yml'];

/** Die neueste Fassung, so wie sie getaggt wird (`3.4.9`, `v1.8.3`). */
async function newest(component: BundledComponent): Promise<string | null> {
  // Der Langzeit-Zweig: was `lts` gerade ist, nennt das Abbild selbst.
  return (await remoteDetails(`${bundledImage(component).split(':')[0]}:lts`, 'amd64')).version;
}

async function show(): Promise<void> {
  for (const component of BUNDLED_COMPONENTS) {
    const current = bundledVersion(component);
    const latest = await newest(component).catch((err: Error) => `? (${err.message})`);
    const plain = latest?.replace(/^v/, '') ?? null;
    const mark = plain && /^\d/.test(plain) && isNewerVersion(plain, current) ? '  ← neuer' : '';
    console.log(`${component.padEnd(17)} mitgeliefert ${current.padEnd(8)} neueste ${latest ?? '?'}${mark}`);
  }
}

async function set(component: string, version: string): Promise<void> {
  if (!BUNDLED_COMPONENTS.includes(component as BundledComponent)) {
    throw new Error(`Unbekannt: ${component}. Möglich: ${BUNDLED_COMPONENTS.join(', ')}.`);
  }
  const bundle = JSON.parse(readFileSync(BUNDLE_FILE, 'utf8')) as Record<BundledComponent, string>;
  const key = component as BundledComponent;
  const before = bundledImage(key);
  const after = `${before.split(':')[0]}:${version}`;
  await remoteDigest(after);
  bundle[key] = after;
  for (const file of COMPOSE_FILES) {
    const path = join(ROOT, file);
    const text = readFileSync(path, 'utf8');
    if (text.includes(before)) writeFileSync(path, text.split(before).join(after));
  }
  writeFileSync(BUNDLE_FILE, `${JSON.stringify(bundle, null, 2)}\n`);
  console.log(`${component}: ${version} eingetragen.`);
  console.log('Jetzt prüfen: pnpm haproxy:verify-pages && pnpm haproxy:verify-tls && pnpm haproxy:verify-shield');
}

const [command, ...rest] = process.argv.slice(2);
const job = command === 'set' ? set(rest[0] ?? '', rest[1] ?? '') : show();
job.catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
