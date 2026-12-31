/**
 * Ein `PATCH` über die API: was der Aufrufer nicht nennt, bleibt, wie es in der Datei steht.
 *
 * Ein Aufrufer kennt nie alle Felder. Ersetzte ein `PATCH` die ganze Definition, nähme, wer nur eine
 * Adresse ändert, dem Ziel nebenbei Kopfzeilen, Pfad-Regeln, die Bot-Prüfung oder das HTTPS zum
 * Ziel. Deshalb gilt für jedes Feld: weggelassen heißt unverändert, ausdrücklich
 * gesendet heißt gesetzt, auch `null` und die leere Liste.
 *
 * Heraus kommt ein vollständiger Rumpf, und der geht durch dieselben Leser wie der des Formulars
 * (`readServiceRequest`, `readStreamInput`). Die Oberfläche braucht das nicht: sie zeigt alles und
 * schickt alles.
 *
 * Rein. `tests/haproxy/patch.test.ts`.
 */

import { locksEveryDomain, ownsDomain, type HaproxyService } from './config';
import { mergeCountries } from './countries';
import type { HaproxyStream } from './streams';
import type { Subjects } from './subjects';

type Body = Readonly<Record<string, unknown>>;

const text = (value: unknown) => String(value ?? '').trim();
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Nur, was wirklich dasteht: ein Feld mit `undefined` hat niemand geschickt. */
function sent(body: Body): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
}

interface Server {
  name: string;
  target: string;
  weight?: number | null;
  backup?: boolean;
}

/**
 * Eine Liste von Zielen wird als Ganzes ersetzt, aber in einem Eintrag, den es schon gibt, bleibt,
 * was nicht genannt ist. Wiedererkannt wird er am Namen, ohne Namen an der Adresse. Hat das Ziel
 * nur eines und kommt nur eines, ist es dasselbe: am Namen hängt die Sitzungsbindung.
 */
function mergeServers(current: readonly Server[], list: unknown): unknown {
  if (!Array.isArray(list)) return list;
  return list.map((entry) => {
    if (!isObject(entry)) return entry;
    const given = sent(entry);
    const name = text(given.name);
    const known =
      current.find((server) => (name ? server.name === name : server.target === text(given.target))) ??
      (!name && current.length === 1 && list.length === 1 ? current[0] : undefined);
    // Wer aus einem Ziel eine Reserve macht, meint, dass sein Gewicht wegfällt.
    const weight = given.backup === true ? null : (known?.weight ?? null);
    return {
      ...(known ? { name: known.name, target: known.target, weight, backup: known.backup === true } : {}),
      ...given,
      name: name || known?.name || '',
    };
  });
}

/** Konten und Benutzergruppen sind eine Auswahl in zwei Feldern: wer eines nennt, behält das andere. */
function mergeSubjects(current: Subjects | null, given: Body, users: string, groups: string): Record<string, unknown> {
  if (!current || (given[users] === undefined && given[groups] === undefined)) return {};
  const pick = (name: string, before: string[]) => (given[name] === null ? [] : (given[name] ?? before));
  return { [users]: pick(users, current.users), [groups]: pick(groups, current.groups) };
}

/** Dasselbe für die beiden Stellen mit eigenen Zeilen. */
function mergeCustom(current: HaproxyService['custom'], given: Body): Record<string, unknown> {
  if (given.customBackend === undefined && given.customFrontend === undefined) return {};
  return { customBackend: given.customBackend ?? (given.customBackend === null ? [] : current?.backend), customFrontend: given.customFrontend ?? (given.customFrontend === null ? [] : current?.frontend) };
}

/** Was eine Weiterleitung nicht haben kann. Wer ein Ziel zu einer macht, meint, dass es wegfällt. */
const WITHOUT_TARGET = {
  servers: [],
  routes: [],
  balance: null,
  sticky: false,
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  botCheck: false,
  guardExempt: false,
  paused: false,
  userHeaders: null,
  healthcheck: false,
  compression: false,
  rewrite: null,
  backendTls: 'off',
  backendVerifyHost: null,
  sendProxy: null,
  clientCert: null,
};

/**
 * Die Sperre steht nur dann im Ergebnis, wenn der Aufrufer sie nennt: das Passwort kennt nur die
 * Datei, `readServiceInput` macht daraus „bleibt, wie es ist“.
 */
export function mergeServicePatch(current: HaproxyService, body: Body): Record<string, unknown> {
  const given = sent(body);
  if (text(given.id) === '') delete given.id;

  const redirectTo = isObject(given.redirect) ? text(given.redirect.to) : '';
  const becomesRedirect = current.redirect === null && redirectTo !== '';
  const becomesTarget =
    current.redirect !== null && given.redirect === undefined && Array.isArray(given.servers) && given.servers.length > 0;

  const domains = Array.isArray(given.domains) ? given.domains.map((domain) => text(domain).toLowerCase()).filter(Boolean) : current.domains;
  // Ist das ganze Ziel gesperrt, gehört eine neue Domain dazu. Offen stünde sie sonst, ohne dass es jemand gesagt hat.
  const lockedDomains = locksEveryDomain(current.domains, current.lockedDomains)
    ? domains
    : current.lockedDomains.filter((domain) => ownsDomain(domains, domain));

  const routes = current.routes.map((route) => ({
    name: route.name,
    paths: route.paths,
    servers: route.servers.map(({ name, target }) => ({ name, target })),
    check: route.check,
    backendTls: route.backendTls,
    backendVerifyHost: route.backendVerifyHost,
    sendProxy: route.sendProxy,
    rewrite: route.rewrite,
  }));

  return {
    scope: current.scope ?? '',
    id: current.id,
    domains: current.domains,
    servers: current.servers.map(({ name, target, weight, backup }) => ({ name, target, weight, backup })),
    redirect: becomesTarget ? null : current.redirect,
    routes,
    balance: current.balance,
    sticky: current.sticky,
    lockedDomains,
    responseHeaders: current.responseHeaders,
    requestHeaders: current.requestHeaders,
    tunnel: current.tunnel,
    botCheck: current.botCheck,
    guardExempt: current.guardExempt,
    paused: current.paused,
    portalPage: current.portalPage,
    userHeaders: current.userHeaders,
    healthcheck: current.healthcheck,
    healthcheckPath: current.healthcheckPath,
    healthcheckHost: current.healthcheckHost,
    healthcheckStatus: current.healthcheckStatus,
    compression: current.compression,
    rewrite: current.rewrite,
    backendTls: current.backendTls,
    backendVerifyHost: current.backendVerifyHost,
    sendProxy: current.sendProxy,
    clientCert: current.clientCert,
    ...(becomesRedirect ? WITHOUT_TARGET : {}),
    ...given,
    ...mergeCountries(current, given),
    ...mergeSubjects(current.userLock, given, 'lockUsers', 'lockGroups'),
    ...mergeSubjects(current.portal, given, 'portalUsers', 'portalGroups'),
    ...mergeCustom(current.custom, given),
    ...(given.servers !== undefined ? { servers: mergeServers(current.servers, given.servers) } : {}),
    // `true` heißt „weitergeben“, auch wenn es schon so ist. Dann bleiben die eigenen Namen.
    ...(current.userHeaders && given.userHeaders === true ? { userHeaders: current.userHeaders } : {}),
    ...(current.userHeaders && isObject(given.userHeaders) ? { userHeaders: { ...current.userHeaders, ...sent(given.userHeaders) } } : {}),
    ...(isObject(given.clientCert) && current.clientCert ? { clientCert: { ...current.clientCert, ...sent(given.clientCert) } } : {}),
    ...(isObject(given.redirect) && current.redirect ? { redirect: { ...current.redirect, ...sent(given.redirect) } } : {}),
    ...(Array.isArray(given.routes)
      ? {
          routes: given.routes.map((entry) => {
            if (!isObject(entry)) return entry;
            const rule = sent(entry);
            const known = routes.find((route) => route.name === text(rule.name).toLowerCase());
            if (!known) return entry;
            return { ...known, ...rule, ...(rule.servers !== undefined ? { servers: mergeServers(known.servers, rule.servers) } : {}) };
          }),
        }
      : {}),
  };
}

export function mergeStreamPatch(current: HaproxyStream, body: Body): Record<string, unknown> {
  const given = sent(body);
  if (text(given.id) === '') delete given.id;
  return {
    scope: current.scope ?? '',
    id: current.id,
    name: current.name,
    port: current.port,
    // Leer statt weggelassen: aus einem eigenen Port wird keine durchgereichte Domain, das sagt `replaceStream`.
    domains: current.domains,
    sendProxy: current.sendProxy,
    servers: current.servers.map(({ name, target, weight, backup }) => ({ name, target, weight, backup })),
    balance: current.balance,
    check: current.check,
    allowedSources: current.allowedSources,
    ...given,
    ...mergeCountries(current, given),
    ...mergeSubjects(current.portal, given, 'portalUsers', 'portalGroups'),
    ...(given.servers !== undefined ? { servers: mergeServers(current.servers, given.servers) } : {}),
  };
}
