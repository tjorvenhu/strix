/**
 * Der Healthcheck eines Ziels: welchen Pfad HAProxy aufruft, mit welchem Host und welche Antwort zählt.
 *
 *     option httpchk
 *     http-check send meth GET uri /health ver HTTP/1.1 hdr Host app.example.org
 *     http-check expect status 200-499
 *
 * Ohne Angabe `/`, die Hauptdomain und jede Antwort unter 500. Der Pfad ist der des Ziels: eine
 * Umschreibung (`path-rewrite.ts`) gilt für Anfragen der Besucher, nicht für den Check.
 *
 * Der Host trägt die Hauptdomain, weil ein virtueller Host ohne passenden Namen mit 404 antwortet.
 * Unter einer Wildcard gibt es keinen, den man schicken könnte: dort geht der Check nur mit eigenem Host.
 *
 * Rein.
 */

import { msg, type Message } from '../i18n/translate';

export interface HealthcheckOptions {
  healthcheckPath: string;
  /** `null`: die Hauptdomain. */
  healthcheckHost: string | null;
  /** Codes und Bereiche mit Komma, wie HAProxy sie liest: `200-399,401`. */
  healthcheckStatus: string;
}

/**
 * Auch 4xx heißt: das Ziel lebt. Viele Anwendungen antworten auf `/` ohne Anmeldung mit 401, 403
 * oder 404, und mit `200-399` nahm HAProxy sie aus dem Betrieb: jeder Besucher bekam 503 von einer
 * Anwendung, die lief. Weg ist ein Ziel, das 5xx schickt oder gar nicht antwortet.
 */
export const HEALTHCHECK_DEFAULTS: HealthcheckOptions = {
  healthcheckPath: '/',
  healthcheckHost: null,
  healthcheckStatus: '200-499',
};

/** Druckbares ASCII ohne das, was die Zeile teilt oder einen Kommentar beginnt. Parameter gehen mit. */
const PATH = /^\/[!$%&()*+,\-./0-9:;=?@A-Z[\]^_`a-z{|}~]*$/;
export const HEALTHCHECK_PATH_MAX = 200;
/** Ein Hostname oder eine IPv4-Adresse, mit Port, wenn die Anwendung ihn erwartet. */
const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::[0-9]{1,5})?$/;
const STATUS = /^[1-5][0-9]{2}(?:-[1-5][0-9]{2})?(?:,[1-5][0-9]{2}(?:-[1-5][0-9]{2})?)*$/;
export const HEALTHCHECK_STATUS_MAX = 100;

const withDefaults = (options: Partial<HealthcheckOptions>): HealthcheckOptions => ({
  healthcheckPath: options.healthcheckPath ?? HEALTHCHECK_DEFAULTS.healthcheckPath,
  healthcheckHost: options.healthcheckHost ?? null,
  healthcheckStatus: options.healthcheckStatus ?? HEALTHCHECK_DEFAULTS.healthcheckStatus,
});

export const isDefaultHealthcheck = (options: Partial<HealthcheckOptions>): boolean =>
  JSON.stringify(withDefaults(options)) === JSON.stringify(HEALTHCHECK_DEFAULTS);

export function healthcheckLines(mainDomain: string, options: Partial<HealthcheckOptions>): string[] {
  const { healthcheckPath, healthcheckHost, healthcheckStatus } = withDefaults(options);
  return [
    'option httpchk',
    `http-check send meth GET uri ${healthcheckPath} ver HTTP/1.1 hdr Host ${healthcheckHost ?? mainDomain}`,
    `http-check expect status ${healthcheckStatus}`,
  ];
}

/** Ob eine Zeile zum Healthcheck gehört, unabhängig davon, ob die Gruppe vollständig ist. */
export const HEALTHCHECK_LINE = /^(option httpchk$|http-check )/;
const SEND = /^http-check send meth GET uri (\S+) ver HTTP\/1\.1 hdr Host (\S+)$/;
const EXPECT = /^http-check expect status (\S+)$/;

/** Die Angaben aus den Zeilen. `null`: unvollständig, oder nicht so, wie Strix sie schreibt. */
export function readHealthcheckLines(lines: readonly string[], mainDomain: string): HealthcheckOptions | null {
  const send = lines.map((line) => SEND.exec(line)).find(Boolean);
  const expect = lines.map((line) => EXPECT.exec(line)).find(Boolean);
  if (!send || !expect) return null;
  const options: HealthcheckOptions = {
    healthcheckPath: send[1],
    healthcheckHost: send[2] === mainDomain ? null : send[2],
    healthcheckStatus: expect[1],
  };
  const expected = healthcheckLines(mainDomain, options);
  const complete = lines.length === expected.length && expected.every((line) => lines.includes(line));
  return complete && validateHealthcheck(options) === null ? options : null;
}

export function validateHealthcheck(options: Partial<HealthcheckOptions>): Message | null {
  const { healthcheckPath: path, healthcheckHost: host, healthcheckStatus: status } = withDefaults(options);
  if (path.length > HEALTHCHECK_PATH_MAX || !PATH.test(path)) {
    return msg('Ungültiger Pfad für den Healthcheck: „{path}“. Er beginnt mit / und enthält weder Leerzeichen noch #, Anführungszeichen oder \\.', { path });
  }
  if (host !== null && !HOST.test(host)) {
    return msg('Ungültiger Host für den Healthcheck: „{host}“. Erwartet wird ein Name wie app.example.org, ohne https:// und ohne Pfad.', { host });
  }
  const ranges = status.split(',').map((part) => part.split('-').map(Number));
  if (status.length > HEALTHCHECK_STATUS_MAX || !STATUS.test(status) || ranges.some(([from, to = from]) => from > to)) {
    return msg('Ungültige Statuscodes für den Healthcheck: „{status}“. Erwartet werden Codes und Bereiche mit Komma, etwa 200-399,401.', { status });
  }
  return null;
}

/**
 * Aus einem Request-Rumpf. Nur, was vom Üblichen abweicht, steht danach in der Eingabe: so ist sie
 * dieselbe wie vor diesen Feldern. Der Name der Hauptdomain ist keine eigene Angabe.
 */
export function readHealthcheckInput(raw: Readonly<Record<string, unknown>>, mainDomain: string | undefined): Partial<HealthcheckOptions> {
  const text = (value: unknown) => String(value ?? '').trim();
  const path = text(raw.healthcheckPath);
  const host = text(raw.healthcheckHost).toLowerCase();
  const status = text(raw.healthcheckStatus).replace(/\s*([,-])\s*/g, '$1');
  return {
    ...(path && path !== HEALTHCHECK_DEFAULTS.healthcheckPath ? { healthcheckPath: path } : {}),
    ...(host && host !== mainDomain ? { healthcheckHost: host } : {}),
    ...(status && status !== HEALTHCHECK_DEFAULTS.healthcheckStatus ? { healthcheckStatus: status } : {}),
  };
}

/** Der SNI zu einem eigenen Host: der Name ohne Port. Eine IP-Adresse ist keiner. */
export function healthcheckSni(host: string | null | undefined): string | null {
  const name = host?.replace(/:[0-9]+$/, '') ?? '';
  return name === '' || /^[0-9.]+$/.test(name) ? null : name;
}
