import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Was `install.sh` mit einem Webserver macht, der mit dem Server startet. Steht dort ein HAProxy, das
 * Strix ablösen soll, bedient es gerade alle Websites.
 */

const source = fs.readFileSync('install.sh', 'utf8').replaceAll('\r\n', '\n');
const script = source.slice(source.indexOf('boot_web_servers() {'), source.indexOf('# ── Ports 80 und 443 ─'));

/** `answer` leer: die Eingabetaste, also die Vorgabe. */
function run({ force = 0, units = 'haproxy', active = true, answer = '' }) {
  const { stdout, status } = spawnSync(
    'sh',
    [
      '-c',
      `set -eu
step() { :; }; note() { echo "$1"; }; warn() { echo "$1"; }
can_ask() { true; }
ask() { echo "FRAGE [$2]"; ANSWER="\${TYPED:-$2}"; }
systemctl() {
  case "$1" in
    is-enabled) case " $UNITS " in *" $3 "*) return 0 ;; esac; return 1 ;;
    is-active) [ "$ACTIVE" = 1 ] ;;
    disable) return 0 ;;
  esac
}
${script}`,
    ],
    { encoding: 'utf8', env: { ...process.env, FORCE: String(force), UNITS: units, ACTIVE: active ? '1' : '0', TYPED: answer } }
  );
  return { status, stdout, off: / abgeschaltet\./.test(stdout) };
}

describe('install.sh: Webserver, die mit dem Server starten', { timeout: 20_000 }, () => {
  it('bietet mit --force nie an, sie anzuhalten', () => {
    const result = run({ force: 1, answer: 'ja' });
    expect(result).toMatchObject({ status: 0, off: false });
    expect(result.stdout).not.toContain('FRAGE');
    expect(result.stdout).toContain('Erst abschalten, wenn Strix übernommen hat.');
  });

  it('lässt ein laufendes HAProxy bei der Eingabetaste in Ruhe', () => {
    expect(run({ units: 'nginx haproxy' })).toMatchObject({ status: 0, off: false, stdout: expect.stringContaining('FRAGE [nein]') });
    expect(run({ answer: 'ja' })).toMatchObject({ status: 0, off: true });
  });

  it('schlägt bei den übrigen weiter vor, sie abzuschalten', () => {
    expect(run({ units: 'nginx' })).toMatchObject({ status: 0, off: true });
    expect(run({ active: false })).toMatchObject({ status: 0, off: true });
  });
});
