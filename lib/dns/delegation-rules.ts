/**
 * Die Prüfung einer Domain woandershin umleiten: die Regeln ohne Netz und ohne Datenbank, für
 * Formular, Route und `planChallenge` dieselben.
 *
 * Bei DNS-01 fragt die Zertifizierungsstelle nach einem TXT-Eintrag unter
 * `_acme-challenge.<domain>` und folgt dabei einem CNAME. Steht dort einmal einer, der dauerhaft
 * auf einen Namen zeigt, den Strix ändern kann, braucht Strix beim eigentlichen Anbieter keinen
 * Zugang. Die Domain und die Wildcard darunter werden am selben Namen geprüft: ein CNAME gilt für
 * beide. Eine Domain eine Ebene tiefer braucht ihren eigenen.
 */

import { msg, type Message } from '../i18n/translate';
import { normalizeDomain, validateZoneName } from './zones';

/**
 * Steht in der API und bei jedem Zertifikat (`Le_Webroot`), wo sonst die Kennung des Anbieters
 * steht. Bestehende Zertifikate hängen daran.
 */
export const DELEGATION_HOOK = 'dns_delegation';

/** Der öffentliche Server des Projekts acme-dns. */
export const PUBLIC_ACME_DNS = 'https://auth.acme-dns.io';

export type DelegationKind = 'zone' | 'acme-dns';

/** Der Name, an dem eine Domain geprüft wird. */
export const challengeName = (domain: string) => `_acme-challenge.${delegatedDomain(domain)}`;

/** Die Domain, unter der eine Delegation steht: `*.example.org` wird an `example.org` geprüft. */
export function delegatedDomain(domain: string): string {
  return normalizeDomain(domain).replace(/^\*\./, '');
}

/** Welche dieser Domains keine Delegation haben. */
export function undelegated(domains: readonly string[], delegated: readonly string[]): string[] {
  return domains.filter((domain) => !delegated.includes(delegatedDomain(domain)));
}

/** Aus dem Formular: `https://example.org/`, `*.example.org` und `_acme-challenge.example.org` meinen alle dieselbe. */
export function readDelegatedDomain(input: string): string {
  return delegatedDomain(input.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')).replace(/^_acme-challenge\./, '');
}

export function validateDelegatedDomain(domain: string): Message | null {
  const invalid = validateZoneName(domain);
  return invalid ? { text: invalid } : null;
}

/** Der Name in der eigenen Zone. Er sagt, wozu er da ist, und ist je Domain ein anderer. */
export function zoneTarget(domain: string, zone: string): string {
  return `${challengeName(domain)}.${normalizeDomain(zone)}`;
}

const SERVER = /^https?:\/\/[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:\d{1,5})?(\/[A-Za-z0-9._~/-]*)?$/;

/** Ohne Schrägstrich am Ende. Ohne `http://` oder `https://` davor ist HTTPS gemeint. */
export function normalizeAcmeDnsServer(input: string): string {
  const value = input.trim().replace(/\/+$/, '');
  return value === '' || /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

/** Erwartet die normalisierte Form. */
export function validateAcmeDnsServer(server: string): Message | null {
  if (!server) return msg('Bitte geben Sie die Adresse des acme-dns-Servers ein.');
  if (server.length > 300 || !SERVER.test(server) || !URL.canParse(server)) {
    return msg('Das ist keine gültige Adresse. Erwartet wird etwas wie https://auth.example.org.');
  }
  return null;
}

/* ── Was die Abfrage ergibt ── */

/**
 * `ok`: der CNAME steht und führt ans Ziel. `missing`: unter dem Namen steht nichts. `wrong`: er
 * zeigt woandershin. `blocked`: ein TXT-Eintrag steht im Weg. `target`: der CNAME stimmt, aber am
 * Ziel kann Strix nichts eintragen. `unknown`: es ließ sich nicht herausfinden.
 */
export type DelegationState = 'ok' | 'missing' | 'wrong' | 'blocked' | 'target' | 'unknown';

/** Was das DNS über den Namen sagt. */
export interface DelegationFacts {
  /** Die Kette der CNAMEs, der erste zuerst. Leer: keiner. `null`: nicht zu fragen. */
  chain: readonly string[] | null;
  /** Unter dem Namen steht ein TXT-Eintrag. */
  txt: boolean;
  /** Der Eintrag steht unter diesem Namen, weil der Anbieter die Domain noch einmal angehängt hat. */
  doubled: string | null;
  /** Kein öffentlicher Nameserver war zu fragen: was hier fehlt, kann im Internet trotzdem stehen. */
  localOnly: boolean;
}

export interface DelegationVerdict {
  state: DelegationState;
  /** Genau ein Satz dazu, was ist oder was fehlt. */
  message: Message;
}

export function judgeDelegation(domain: string, target: string, facts: DelegationFacts): DelegationVerdict {
  const name = challengeName(domain);
  const { chain } = facts;
  if (chain === null) {
    return {
      state: 'unknown',
      message: msg('Die Nameserver ließen sich nicht fragen. Ob der Eintrag für {name} steht, ist unbekannt.', { name }),
    };
  }
  if (chain.includes(target)) {
    return { state: 'ok', message: msg('Der Eintrag steht und zeigt an die richtige Stelle.') };
  }
  const [seen] = chain;
  if (seen !== undefined) {
    return {
      state: 'wrong',
      message: seen.startsWith(`${target}.`)
        ? msg('Der Anbieter hat an das Ziel die Domain angehängt: {seen}. Setzen Sie beim Wert einen Punkt ans Ende.', { seen })
        : msg('{name} zeigt auf {seen}. Richtig ist {target}.', { name, seen, target }),
    };
  }
  if (facts.txt) {
    return {
      state: 'blocked',
      message: msg('Unter {name} steht ein TXT-Eintrag, daneben geht kein CNAME. Entfernen Sie ihn und legen Sie den CNAME an.', { name }),
    };
  }
  if (facts.doubled) {
    return {
      state: 'missing',
      message: msg('Der Eintrag steht unter {doubled}: der Anbieter hängt die Domain selbst an. Tragen Sie als Namen nur {short} ein.', {
        doubled: facts.doubled,
        // Was vom Namen bleibt, wenn die angehängte Domain schon dasteht.
        short: name.slice(0, name.length - (facts.doubled.length - name.length)).replace(/\.$/, ''),
      }),
    };
  }
  if (facts.localOnly) {
    return {
      state: 'unknown',
      message: msg('Von diesem Server aus ist unter {name} nichts zu sehen, und Nameserver im Internet ließen sich nicht fragen.', { name }),
    };
  }
  return {
    state: 'missing',
    message: msg('Unter {name} steht noch kein Eintrag. Nach dem Anlegen dauert es oft ein paar Minuten.', { name }),
  };
}

/** Was mit einer Delegation nach außen geht, an Oberfläche, API und MCP. Der Zugang bleibt hier. */
export interface DelegationView {
  id: string;
  domain: string;
  kind: DelegationKind;
  server: string | null;
  /** Der Eintrag, den ein Mensch beim Anbieter anlegt. */
  record: { type: 'CNAME'; name: string; value: string };
  state: DelegationState;
  /** In der Sprache der Anfrage. */
  message: string;
}
