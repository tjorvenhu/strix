/**
 * Alles, was die Übersicht zeigt, in einer Antwort.
 *
 * Jeder Teil wird einzeln gefragt und einzeln abgesichert: ist der Docker-Socket
 * weg, stehen Ziele und Zertifikate trotzdem da, und umgekehrt. Was nicht zu
 * erfahren war, ist `null` und wird als „unbekannt" gezeigt. Eine Null steht
 * nur dort, wo wirklich gezählt wurde.
 */

import fs from 'node:fs';
import { STRIX_VERSION } from '../version';
import { listDocuments, Query } from '../db';
import { COLLECTIONS, type HaproxyAction, type HaproxyRun, type RunStatus, type UpdateState } from '../types';
import { localServer } from '../helpers';
import { containerInfo, dockerAvailable, haproxyContainerName, ownContainer } from '../docker';
import { acmeStatus } from '../acme';
import { bootstrapState, type BootstrapState } from '../bootstrap';
import { schedulerStatus } from '../scheduler';
import { logFollowerStatus } from '../haproxy-log';
import { probeProxy, readCertificateInventory, type ProxyProbe } from '../haproxy/provision';
import type { UploadedCertificate } from '../haproxy/cert-upload';
import { HAPROXY_CERT_DIR, onReserve, parseScopes, scopeSlug, serviceHealth, type ServiceHealth } from '../haproxy/config';
import { surfaceTarget } from '../haproxy/protected';
import { getSettings } from '../settings';
import { pemFileName, type AcmeCertificate } from '../haproxy/certs';
import { CERT_WARN_DAYS, certificateDue, pemExpiry, uploadedDue, warnDaysFor, type CertificateDue } from './certificates';
import { readUpdateStates } from '../updates/check';
import { msgid } from '../i18n';

export type { CertificateDue } from './certificates';

interface SystemDocker {
  available: boolean;
  version: string | null;
  error: string | null;
}

export interface SystemContainer {
  name: string;
  /** `null` heißt: die Engine war nicht zu fragen. */
  exists: boolean | null;
  running: boolean | null;
  status: string | null;
  health: string | null;
  version: string | null;
  image: string | null;
  startedAt: string | null;
  restartCount: number | null;
  error: string | null;
}

interface SystemStrix {
  version: string;
  /** `false` auf einem Entwicklungsrechner: dann gibt es kein Abbild und kein Update. */
  containerized: boolean;
  image: string | null;
  startedAt: string | null;
  nodeName: string;
}

interface SystemAcme {
  /** Ob sich Zertifikate ausstellen lassen: Ordner und Rechte stimmen. */
  ready: boolean;
  /** Unter dieser Adresse ist das Konto bei der Zertifizierungsstelle angemeldet. */
  accountEmail: string | null;
}

interface SystemScheduler {
  started: boolean;
  lastStatsRun: string | null;
  lastStatsError: string | null;
  lastDailyRun: string | null;
  /** Die Ausgabe steht nur bei einem Fehlschlag dabei. */
  lastRenewal: { at: string; ok: boolean; output: string | null } | null;
}

interface SystemLogFollower {
  connected: boolean;
  lines: number;
  last: string | null;
}

interface UnhealthyTarget {
  id: string;
  kind: 'service' | 'stream';
  health: Extract<ServiceHealth, 'down' | 'partial'>;
  /** Die Reserve ist eingesprungen: es läuft, aber kein gewöhnliches Ziel antwortet. */
  onReserve: boolean;
  /** Adressteil der Gruppe. `null` bei einem von Hand gepflegten Eintrag. */
  slug: string | null;
}

export interface SystemProxy {
  /** `null` heißt: die Konfiguration war nicht zu lesen. */
  services: number | null;
  scopes: number | null;
  /** Wie viele davon Strix selbst gehören: das Ziel der Oberfläche und seine Gruppe, wenn sonst nichts darin liegt. */
  surface: { services: 0 | 1; scopes: 0 | 1 };
  streams: number | null;
  /** Ziele und Weiterleitungen, über deren Backends HAProxy etwas weiß. */
  checked: number | null;
  /** Davon ohne ein einziges erreichbares Backend. `null`, wenn nichts geprüft wird. */
  down: number | null;
  /** Davon mit einem Teil der Backends. */
  partial: number | null;
  unhealthy: UnhealthyTarget[];
  error: string | null;
}

export interface SystemCertificates {
  /** `null` heißt: die Zertifikate ließen sich nicht lesen. */
  total: number | null;
  /** Unter `CERT_WARN_DAYS` Tagen. `null`, wenn kein Ablaufdatum lesbar war. */
  expiring: number | null;
  /** Zertifikate, deren Ablaufdatum nicht lesbar war. */
  unreadable: number;
  /** Was Aufmerksamkeit braucht: läuft bald ab oder die Erneuerung ist überfällig. */
  due: CertificateDue[];
  /** Die nächsten Abläufe, auch ohne dass etwas zu tun wäre. Höchstens `NEXT_CERTIFICATES`. */
  next: CertificateDue[];
  warnDays: number;
  error: string | null;
}

interface SystemRun {
  $id: string;
  serviceId: string;
  action: HaproxyAction;
  status: RunStatus;
  startedAt: string;
  duration: number | null;
  triggeredBy: string | null;
  error: string | null;
}

interface SystemRuns {
  /** `null` heißt: die Historie war nicht zu lesen. */
  recent: SystemRun[] | null;
  running: number | null;
  /** Fehlgeschlagen, nicht abgehakt, und seither kein neuer Lauf für denselben Eintrag. */
  failed: number | null;
}

export interface SystemOverview {
  generatedAt: string;
  docker: SystemDocker;
  haproxy: SystemContainer;
  strix: SystemStrix;
  acme: SystemAcme;
  bootstrap: BootstrapState;
  scheduler: SystemScheduler;
  logFollower: SystemLogFollower;
  proxy: SystemProxy;
  certificates: SystemCertificates;
  runs: SystemRuns;
  /** `null` heißt: der Stand der Updates war nicht zu lesen. */
  updates: UpdateState[] | null;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function readDocker(): Promise<SystemDocker> {
  const result = await dockerAvailable();
  return result.ok
    ? { available: true, version: result.version, error: null }
    : { available: false, version: null, error: result.error };
}

async function readHaproxy(): Promise<SystemContainer> {
  return readContainer(haproxyContainerName());
}

async function readContainer(name: string): Promise<SystemContainer> {
  const unknown: SystemContainer = {
    name,
    exists: null,
    running: null,
    status: null,
    health: null,
    version: null,
    image: null,
    startedAt: null,
    restartCount: null,
    error: null,
  };
  try {
    const info = await containerInfo(name);
    if (!info) return { ...unknown, exists: false, running: false };
    return {
      name: info.name,
      exists: true,
      running: info.running,
      status: info.status,
      health: info.health,
      version: info.version,
      image: info.reference || null,
      startedAt: info.startedAt,
      restartCount: info.restartCount,
      error: null,
    };
  } catch (err) {
    return { ...unknown, error: message(err) };
  }
}

async function readStrix(): Promise<SystemStrix> {
  const base: SystemStrix = {
    version: STRIX_VERSION,
    containerized: false,
    image: null,
    startedAt: null,
    nodeName: localServer().name,
  };
  try {
    const own = ownContainer();
    if (!own) return base;
    const info = await containerInfo(own);
    if (!info) return { ...base, containerized: true };
    return {
      ...base,
      version: info.version ?? STRIX_VERSION,
      containerized: true,
      image: info.reference || null,
      startedAt: info.startedAt,
    };
  } catch {
    return base;
  }
}

function readScheduler(): SystemScheduler {
  const status = schedulerStatus();
  return {
    started: status.started,
    lastStatsRun: status.lastStatsRun,
    lastStatsError: status.lastStatsError,
    lastDailyRun: status.lastDailyRun,
    lastRenewal: status.lastRenewal
      ? {
          at: status.lastRenewal.at,
          ok: status.lastRenewal.ok,
          output: status.lastRenewal.ok ? null : status.lastRenewal.output.trim().slice(-1500),
        }
      : null,
  };
}

const PROXY_UNKNOWN: Omit<SystemProxy, 'error'> = {
  services: null,
  scopes: null,
  surface: { services: 0, scopes: 0 },
  streams: null,
  checked: null,
  down: null,
  partial: null,
  unhealthy: [],
};

function summarizeProxy(probe: ProxyProbe, publicUrl: string | null): SystemProxy {
  if (!probe.configReadable) {
    return { ...PROXY_UNKNOWN, error: msgid('Die HAProxy-Konfiguration ist nicht lesbar.') };
  }

  const targets = [
    ...probe.services.map((service) => ({
      id: service.id,
      kind: 'service' as const,
      scope: service.scope,
      // Pausiert ist Absicht: dahinter darf der Dienst stehen, ohne dass jemand davon hört.
      health: service.paused ? ('unknown' as const) : serviceHealth(service, probe.serverStates),
      onReserve: onReserve(service, probe.serverStates),
    })),
    ...probe.streams.map((stream) => ({
      id: stream.id,
      kind: 'stream' as const,
      scope: stream.scope,
      health: serviceHealth({ id: stream.id, routes: [] }, probe.serverStates),
      onReserve: onReserve(stream, probe.serverStates),
    })),
  ];
  const checked = targets.filter((target) => target.health !== 'unknown');
  const unhealthy: UnhealthyTarget[] = [];
  for (const target of checked) {
    if (target.health === 'down' || target.health === 'partial') {
      unhealthy.push({
        id: target.id,
        kind: target.kind,
        health: target.health,
        onReserve: target.onReserve,
        slug: target.scope ? scopeSlug(target.scope) : null,
      });
    }
  }

  const surface = surfaceTarget(probe.services, { publicUrl });
  const besides = targets.filter((target) => target.id !== surface?.serviceId && target.scope === surface?.scope);
  // Ohne ein geprüftes Backend ist über den Zustand nichts bekannt. Das ist nicht „keins tot".
  const known = checked.length > 0 || targets.length === 0;
  return {
    services: probe.services.length,
    scopes: parseScopes(probe.raw).length,
    surface: { services: surface ? 1 : 0, scopes: surface?.scope && besides.length === 0 ? 1 : 0 },
    streams: probe.streams.length,
    checked: checked.length,
    down: known ? unhealthy.filter((target) => target.health === 'down').length : null,
    partial: known ? unhealthy.filter((target) => target.health === 'partial').length : null,
    unhealthy,
    error: null,
  };
}

function readExpiry(mainDomain: string): Date | null {
  try {
    return pemExpiry(fs.readFileSync(`${HAPROXY_CERT_DIR}/${pemFileName(mainDomain)}`, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Die Liste geht durch jeden Ordner, und die Übersicht fragt
 * alle paar Sekunden. Die Liste gilt deshalb zwei Minuten.
 */
const CERT_CACHE_MS = 2 * 60 * 1000;
interface CertificateInventory {
  acme: AcmeCertificate[];
  uploaded: UploadedCertificate[];
}

const certCache = globalThis as unknown as { __strixCertList?: { at: number; list: CertificateInventory } };

async function cachedCertificates(): Promise<CertificateInventory> {
  const cached = certCache.__strixCertList;
  if (cached && Date.now() - cached.at < CERT_CACHE_MS) return cached.list;
  const list = await readCertificateInventory(localServer());
  // Eine leere Liste kann auch ein gescheiterter Aufruf sein. Sie wird nicht aufgehoben.
  if (list.acme.length + list.uploaded.length > 0) certCache.__strixCertList = { at: Date.now(), list };
  return list;
}

/** Jedes Zertifikat mit seinem Ablauf, aus derselben (zwei Minuten alten) Liste wie die Übersicht. */
async function allCertificates(now = Date.now()): Promise<CertificateDue[]> {
  const inventory = await cachedCertificates();
  return [
    ...inventory.acme.map((cert) => certificateDue(cert, readExpiry(cert.mainDomain), now)),
    // Hochgeladene haben ihr Ablaufdatum schon aus der Datei.
    ...inventory.uploaded.map((cert) => uploadedDue(cert, now)),
  ];
}

/**
 * Alle Zertifikate, nicht nur die fälligen: für die Metriken, die den Ablauf
 * je Zertifikat führen. `null` heißt: nicht zu lesen.
 */
export async function listCertificateExpiries(): Promise<CertificateDue[] | null> {
  try {
    return await allCertificates();
  } catch {
    return null;
  }
}

/** So viele stehen auf der Übersicht neben dem Verkehr. */
const NEXT_CERTIFICATES = 5;

async function readCertificateSummary(probe: Promise<ProxyProbe>): Promise<SystemCertificates> {
  const unknown: SystemCertificates = {
    total: null,
    expiring: null,
    unreadable: 0,
    due: [],
    next: [],
    warnDays: CERT_WARN_DAYS,
    error: null,
  };
  try {
    // Ohne die Ordner ist die Liste leer, weil nicht gefragt werden konnte.
    if (!(await probe).acmeReady) {
      return { ...unknown, error: msgid('Der Ordner für Zertifikate ist nicht eingerichtet.') };
    }
    const all = await allCertificates();
    const readable = all.filter((cert) => cert.daysLeft !== null);
    return {
      total: all.length,
      expiring:
        all.length > 0 && readable.length === 0
          ? null
          : readable.filter((cert) => (cert.daysLeft as number) < warnDaysFor(cert)).length,
      unreadable: all.length - readable.length,
      due: all
        .filter((cert) => cert.renewalOverdue || (cert.daysLeft !== null && cert.daysLeft < warnDaysFor(cert)))
        .sort((a, b) => (a.daysLeft ?? Number.MAX_SAFE_INTEGER) - (b.daysLeft ?? Number.MAX_SAFE_INTEGER)),
      next: [...readable].sort((a, b) => (a.daysLeft as number) - (b.daysLeft as number)).slice(0, NEXT_CERTIFICATES),
      warnDays: CERT_WARN_DAYS,
      error: null,
    };
  } catch (err) {
    return { ...unknown, error: message(err) };
  }
}

/** So viele Läufe zurück wird nach offenen Fehlschlägen gesehen. */
const RUN_WINDOW = 25;

async function readRuns(): Promise<SystemRuns> {
  try {
    const runs = await listDocuments<HaproxyRun>(COLLECTIONS.HAPROXY_RUNS, [
      Query.orderDesc('startedAt'),
      Query.limit(RUN_WINDOW),
    ]);

    // Ein Fehlschlag zählt nur, solange er der letzte Lauf für seinen Eintrag ist.
    const latest = new Map<string, HaproxyRun>();
    for (const run of runs) {
      if (!latest.has(run.serviceId)) latest.set(run.serviceId, run);
    }

    return {
      recent: runs.slice(0, 5).map((run) => ({
        $id: run.$id,
        serviceId: run.serviceId,
        action: run.action,
        status: run.status,
        startedAt: run.startedAt,
        duration: run.duration,
        triggeredBy: run.triggeredBy,
        error: run.error?.split('\n')[0] ?? null,
      })),
      running: runs.filter((run) => run.status === 'running').length,
      failed: [...latest.values()].filter((run) => run.status === 'error' && !run.acknowledged).length,
    };
  } catch {
    return { recent: null, running: null, failed: null };
  }
}

export async function systemOverview(): Promise<SystemOverview> {
  const probe = probeProxy(localServer());
  // Zwei Teile hängen an derselben Probe. Ihr Fehler wird je Teil gemeldet, nicht hier.
  probe.catch(() => undefined);

  const [docker, haproxy, strix, acme, proxy, certificates, runs, updates] = await Promise.all([
    readDocker(),
    readHaproxy(),
    readStrix(),
    acmeStatus(),
    Promise.all([probe, getSettings()])
      .then(([read, settings]) => summarizeProxy(read, settings.publicUrl))
      .catch((err): SystemProxy => ({ ...PROXY_UNKNOWN, error: message(err) })),
    readCertificateSummary(probe),
    readRuns(),
    readUpdateStates().catch(() => null),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    docker,
    haproxy,
    strix,
    acme,
    bootstrap: bootstrapState(),
    scheduler: readScheduler(),
    logFollower: logFollowerStatus(),
    proxy,
    certificates,
    runs,
    updates,
  };
}
