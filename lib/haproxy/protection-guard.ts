/**
 * Wer den Zugriffsschutz speichert, soll sich damit nicht selbst aussperren.
 *
 * Die Oberfläche von Strix läuft über dasselbe HAProxy. Eine Sperre auf die
 * eigene Adresse oder das eigene Land wirkte also nach dem Neuladen auch auf
 * die Seite, auf der man sie zurücknehmen könnte. Abgelehnt wird deshalb vor
 * dem Vorgang, mit dem Grund und dem Ausweg.
 *
 * Rein: die Adresse und ihr Land kommen als Werte herein. Ist die Adresse
 * unbekannt oder privat (Entwicklung, das eigene Netz), wird wegen der Länder
 * nichts abgelehnt. Eine öffentliche ohne bekanntes Land träfe „nur diese
 * zulassen“ dagegen, und das wird gesagt (`refusesAddress`).
 */

import { addressInNetwork } from '../geoip/networks';
import { parseAddress } from '../geoip/format';
import { msg, type Message } from '../i18n/translate';
import type { AccessProtection } from './config';
import { refusesAddress, type CountryRule } from './countries';

/** Wer gerade etwas ändert. `country: null`: die Tabelle kennt keins. */
export interface Caller {
  ip: string;
  country: string | null;
}

/** Ob sich der Aufrufer mit dieser Länderregel selbst aussperrt. Für alle Ziele und für das der Oberfläche. */
export function countryLockout(rule: CountryRule, client: Caller): Message | null {
  if (!refusesAddress(rule, client.ip, client.country)) return null;
  const { ip, country } = client;
  if (country === null) {
    return msg(
      'Zu Ihrer Adresse {ip} ist kein Land bekannt. Sind nur bestimmte Länder zugelassen, wäre auch diese Oberfläche für Sie nicht mehr erreichbar.',
      { ip }
    );
  }
  return rule.allowedCountries.length > 0
    ? msg(
        'Ihre Adresse {ip} liegt in {country}, und dieses Land ist nicht zugelassen. Damit wäre auch diese Oberfläche für Sie nicht mehr erreichbar.',
        { ip, country }
      )
    : msg(
        'Ihre Adresse {ip} liegt im gesperrten Land {country}. Damit wäre auch diese Oberfläche für Sie nicht mehr erreichbar.',
        { ip, country }
      );
}

export function lockoutReason(
  protection: AccessProtection,
  client: Caller,
  /** Wen eine Fassung von früher von der Ländersperre ausnimmt (`GlobalSettings.formerExempt`). */
  exempt: string[] = []
): Message | null {
  if (!parseAddress(client.ip)) return null;

  const blocked = protection.blockedIps.find((network) => addressInNetwork(client.ip, network));
  if (blocked) {
    return msg(
      'Ihre Adresse {ip} fällt unter die Sperre {network}. Damit wäre auch diese Oberfläche für Sie nicht mehr erreichbar.',
      { ip: client.ip, network: blocked }
    );
  }

  const spared = exempt.some((network) => addressInNetwork(client.ip, network));
  return spared ? null : countryLockout(protection, client);
}
