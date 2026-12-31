/**
 * Das englische Wörterbuch: Schlüssel ist der deutsche Text, Wert der
 * englische. Je Bereich eine Datei, damit zwei Leute an zwei Bereichen nicht
 * dieselbe Datei bearbeiten. Ein Schlüssel steht in genau einer davon, was
 * mehrere Bereiche brauchen, steht in `common.ts`.
 *
 * Regeln für das Englische und das Glossar: docs/i18n.md.
 */

import { account } from './account';
import { auth } from './auth';
import { common } from './common';
import { format } from './format';
import { setup } from './setup';
import { shell } from './shell';
import { proxyForms } from './proxyForms';
import { proxyPages } from './proxyPages';
import { proxyServer } from './proxyServer';
import { system } from './system';
import { takeover } from './takeover';
import { mail } from './mail';
import { logs } from './logs';
import { audit } from './audit';
import { mcp } from './mcp';
import { branding } from './branding';
import { sync } from './sync';
import { channels } from './channels';
import { shield } from './shield';
import { runs } from './runs';
import { access } from './access';
import { identity } from './identity';
import { portal } from './portal';
import { custom } from './custom';
import { targetOptions } from './targetOptions';
import { dns } from './dns';
import { userHeaders } from './userHeaders';
import { tls } from './tls';

export type Dictionary = Readonly<Record<string, string>>;

/** Die Teile einzeln, für den Test, der doppelte Schlüssel sucht. */
export const PARTS: Readonly<Record<string, Dictionary>> = {
  common,
  format,
  shell,
  auth,
  account,
  setup,
  proxyForms,
  proxyPages,
  proxyServer,
  system,
  takeover,
  mail,
  logs,
  audit,
  mcp,
  branding,
  sync,
  channels,
  shield,
  runs,
  access,
  identity,
  portal,
  custom,
  targetOptions,
  dns,
  userHeaders,
  tls,
};

export const en: Dictionary = Object.freeze(Object.assign({}, ...Object.values(PARTS)));
