/**
 * Die Werte der Grundkonfiguration, die sich in der Oberfläche anpassen lassen: die Fristen und die
 * älteste erlaubte TLS-Version. Mehr absichtlich nicht. Alles andere in `global` und `defaults`
 * hält Strix am Laufen (Socket, Log, Fehlerseiten) oder ist eine Frage der Sicherheit, auf die es
 * eine richtige Antwort gibt.
 *
 * Die Empfehlung ist immer der Wert aus `renderBaseConfig`, sie steht hier kein zweites Mal.
 * Rein: Text rein, Text raus. Auch die Oberfläche benutzt das Modul.
 */

import { msg, msgid, type Message } from '../i18n/translate';
import { HaproxyConfigError } from './config';
import { syncEdge } from './edge';
import { plainListeners, readProxyFrom } from './listeners';
import { applyBaseConfigDrifts, baseDirective, diffBaseConfig, type BaseConfigDrift } from './base-config-diff';
import type { BaseConfigOptions } from './base-config';

export type BaseSettingKey =
  | 'connect'
  | 'server'
  | 'client'
  | 'request'
  | 'keepAlive'
  | 'queue'
  | 'tunnel'
  | 'clientFin'
  | 'hardStop'
  | 'tlsMin';

interface BaseSettingSpec {
  key: BaseSettingKey;
  section: 'global' | 'defaults';
  /** Der Schlüssel der Zeile, wie `directiveKey` ihn bildet. */
  directive: string;
  label: string;
  hint: string;
  /** Grenzen in Sekunden. Bei `tlsMin` gibt es keine. */
  min: number;
  max: number;
}

const HOUR = 3600;

export const BASE_SETTINGS: readonly BaseSettingSpec[] = [
  { key: 'connect', section: 'defaults', directive: 'timeout connect', label: msgid('Verbindung zum Ziel'), hint: msgid('So lange darf der Aufbau der Verbindung dauern.'), min: 1, max: 60 },
  { key: 'server', section: 'defaults', directive: 'timeout server', label: msgid('Antwort des Ziels'), hint: msgid('So lange wartet HAProxy auf die Antwort einer Website.'), min: 5, max: HOUR },
  { key: 'client', section: 'defaults', directive: 'timeout client', label: msgid('Stille beim Besucher'), hint: msgid('So lange darf ein Besucher nichts schicken.'), min: 5, max: HOUR },
  { key: 'request', section: 'defaults', directive: 'timeout http-request', label: msgid('Anfrage vollständig'), hint: msgid('Bremst Angreifer, die Anfragen absichtlich langsam schicken.'), min: 1, max: 300 },
  { key: 'keepAlive', section: 'defaults', directive: 'timeout http-keep-alive', label: msgid('Pause zwischen zwei Anfragen'), hint: msgid('So lange bleibt die Verbindung für die nächste Anfrage offen.'), min: 1, max: 600 },
  { key: 'queue', section: 'defaults', directive: 'timeout queue', label: msgid('Warteschlange'), hint: msgid('So lange wartet eine Anfrage, wenn alle Ziele ausgelastet sind.'), min: 1, max: 600 },
  { key: 'tunnel', section: 'defaults', directive: 'timeout tunnel', label: msgid('Offene Verbindungen'), hint: msgid('WebSocket, Terminal und Live-Ansicht ohne Daten.'), min: 60, max: 7 * 24 * HOUR },
  { key: 'clientFin', section: 'defaults', directive: 'timeout client-fin', label: msgid('Abgebrochene Verbindungen'), hint: msgid('Danach räumt HAProxy auf, was ohne Abschied verschwunden ist.'), min: 1, max: 600 },
  { key: 'hardStop', section: 'global', directive: 'hard-stop-after', label: msgid('Alte Verbindungen nach einer Änderung'), hint: msgid('Danach trennt HAProxy, was noch mit den alten Einstellungen läuft.'), min: 60, max: 7 * 24 * HOUR },
  { key: 'tlsMin', section: 'global', directive: 'ssl-default-bind-options', label: msgid('Älteste TLS-Version'), hint: msgid('Mit TLS 1.3 kommen ältere Geräte nicht mehr auf Ihre Websites.'), min: 0, max: 0 },
];

export const TLS_VERSIONS = ['TLSv1.2', 'TLSv1.3'] as const;

export interface BaseSetting {
  key: BaseSettingKey;
  /** Der Wert in der Datei, eine Frist in Sekunden, bei `tlsMin` die Version. `null`: die Zeile fehlt oder ist unlesbar. */
  value: number | string | null;
  recommended: number | string;
}

export type BaseSettingsInput = Partial<Record<BaseSettingKey, number | string>>;

const UNITS: Record<string, number> = { us: 1e-6, ms: 1e-3, s: 1, m: 60, h: HOUR, d: 24 * HOUR };

/** Eine Zeitangabe von HAProxy in Sekunden. Ohne Einheit sind es Millisekunden. */
export function readDuration(text: string): number | null {
  const match = /^(\d+)(us|ms|s|m|h|d)?$/.exec(text.trim());
  return match ? Number(match[1]) * UNITS[match[2] ?? 'ms'] : null;
}

/** Die größte Einheit, die glatt aufgeht: 3600 wird `1h`, 90 bleibt `90s`. */
export function writeDuration(seconds: number): string {
  for (const unit of ['d', 'h', 'm'] as const) {
    if (seconds % UNITS[unit] === 0) return `${seconds / UNITS[unit]}${unit}`;
  }
  return `${seconds}s`;
}

function readValue(spec: BaseSettingSpec, line: string | null): number | string | null {
  if (!line) return null;
  if (spec.key === 'tlsMin') return /\bssl-min-ver\s+(\S+)/.exec(line)?.[1] ?? null;
  return readDuration(line.split(/\s+/).pop() ?? '');
}

export function readBaseSettings(text: string, options: BaseConfigOptions): BaseSetting[] {
  return BASE_SETTINGS.map((spec) => {
    const { current, proposed } = baseDirective(text, options, spec.section, spec.directive);
    return { key: spec.key, value: readValue(spec, current?.text ?? null), recommended: readValue(spec, proposed)! };
  });
}

export function validateBaseSettings(input: unknown): Message | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return msg('Es wurde nichts geändert.');
  const entries = Object.entries(input);
  if (entries.length === 0) return msg('Es wurde nichts geändert.');
  for (const [key, value] of entries) {
    const spec = BASE_SETTINGS.find((entry) => entry.key === key);
    if (!spec) return msg('Diese Einstellung gibt es nicht: {key}', { key });
    if (spec.key === 'tlsMin') {
      if (!(TLS_VERSIONS as readonly unknown[]).includes(value)) return msg('Als älteste TLS-Version geht TLS 1.2 oder TLS 1.3.');
    } else if (typeof value !== 'number' || !Number.isInteger(value) || value < spec.min || value > spec.max) {
      return msg('Für {name} sind {min} bis {max} erlaubt.', {
        name: spec.key,
        min: writeDuration(spec.min),
        max: writeDuration(spec.max),
      });
    }
  }
  return null;
}

/** Die Werte in den Text schreiben. Nur die genannten Zeilen ändern sich, eine fehlende entsteht an ihrem Platz. */
export function writeBaseSettings(text: string, options: BaseConfigOptions, input: BaseSettingsInput): string {
  // Die Stellen gelten in der Datei ohne die Zusätze an den `bind`-Zeilen, so liest sie der Vergleich.
  const from = readProxyFrom(text);
  let next = plainListeners(text);
  for (const spec of BASE_SETTINGS) {
    const value = input[spec.key];
    if (value === undefined) continue;
    if (!baseDirective(next, options, spec.section, spec.directive).current) {
      const missing = diffBaseConfig(next, options).drifts.find(
        (drift) => drift.kind === 'missing' && drift.section === spec.section && coveredBy(drift) === spec
      );
      if (missing) next = plainListeners(applyBaseConfigDrifts(next, options, [missing.id]));
    }
    const { current } = baseDirective(next, options, spec.section, spec.directive);
    if (!current) throw new HaproxyConfigError(msg('In der Konfiguration fehlt der Abschnitt {section}.', { section: spec.section }));
    const lines = next.split('\n');
    const raw = lines[current.index];
    lines[current.index] =
      spec.key !== 'tlsMin'
        ? raw.replace(/^(\s*\S+(?:\s+\S+)*?\s+)\S+(\s*(?:#.*)?)$/, `$1${writeDuration(value as number)}$2`)
        : /\bssl-min-ver\s+\S+/.test(raw)
          ? raw.replace(/(\bssl-min-ver\s+)\S+/, `$1${value}`)
          : raw.replace(/^(\s*\S+)/, `$1 ssl-min-ver ${value}`);
    next = lines.join('\n');
  }
  return syncEdge(next, from?.length ? from : undefined);
}

/** Die Einstellung, zu der eine Abweichung gehört. */
function coveredBy(drift: BaseConfigDrift): BaseSettingSpec | undefined {
  const line = drift.proposed ?? '';
  return BASE_SETTINGS.find((spec) => spec.section === drift.section && (line === spec.directive || line.startsWith(`${spec.directive} `)));
}

/**
 * Die Einstellung, an der eine Abweichung schon ganz zu sehen ist: ihre Zeile fehlt oder trägt einen
 * anderen Wert. `null`: sie braucht eine eigene Zeile. Bei TLS zählt nur die Version, die übrigen
 * Angaben derselben Zeile sind eine Abweichung für sich.
 */
export function settingOf(drift: BaseConfigDrift): BaseSettingKey | null {
  if (drift.kind === 'extra') return null;
  const spec = coveredBy(drift);
  if (!spec) return null;
  if (drift.kind === 'missing' || spec.key !== 'tlsMin') return spec.key;
  const rest = (line: string | null) => (line ?? '').replace(/\s*\bssl-min-ver\s+\S+/, '').replace(/\s+/g, ' ').trim();
  return rest(drift.current) === rest(drift.proposed) ? spec.key : null;
}
