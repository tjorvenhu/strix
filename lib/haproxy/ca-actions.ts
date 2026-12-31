/**
 * Zertifizierungsstellen hinterlegen, ersetzen, entfernen und auflisten: die
 * Seite „Zertifikate", die interne API
 * (`/api/internal/haproxy/certificate-authorities`) und der MCP-Server rufen
 * dieselben Funktionen. Sie schreiben auch das Protokoll.
 *
 * Anders als bei den Zertifikaten der Domains darf die API hier hochladen: in
 * der Datei steht kein Geheimnis (`inspectCaUpload` lehnt einen privaten
 * Schlüssel ab), und ein Key kann ein Ziel ohnehin auf „nicht prüfen" stellen.
 * Eine Zertifizierungsstelle zu hinterlegen gibt ihm also nichts, was er nicht
 * hatte. Wer eine interne Root auf mehrere Installationen verteilt, tut das
 * mit einem Skript.
 */

import { ApiError } from '../api';
import { logAudit } from '../audit';
import { localServer } from '../helpers';
import { germanText, type Params, type Translatable } from '../i18n/translate';
import { getSettings } from '../settings';
import { scopeSlug, usedBackendCas } from './config';
import { surfaceTarget } from './protected';
import {
  CA_WARN_DAYS,
  caDaysLeft,
  caUsers,
  inspectCaCrl,
  inspectCaUpload,
  normalizeCaName,
  validateCaName,
  type BackendCa,
  type CaCertificate,
} from './backend-ca';
import { crlDaysLeft, crlEnding } from './crl';
import { probeProxy, readBackendCas, removeBackendCa, saveCaCrl, uploadBackendCa } from './provision';

/** Übersetzen in der Sprache des Aufrufers. */
type Translate = (text: Translatable, params?: Params) => string;

export interface CaActor {
  userId: string;
  userEmail: string;
  ip?: string;
}

/** Ein Ziel, das gegen die Zertifizierungsstelle prüft, mit dem, was ein Link zu ihm braucht. */
interface CaUser {
  id: string;
  /** `null`: der Eintrag liegt außerhalb aller Gruppen und hat keine Seite, oder über ihn ist Strix selbst erreichbar. */
  slug: string | null;
  /** Wofür: das Zertifikat des Ziels, das seiner Besucher oder beides. */
  checks: ('target' | 'visitors')[];
}

export interface CaRow extends BackendCa {
  usedBy: CaUser[];
  /** Ganze Tage bis zum frühesten Ablauf. Negativ heißt abgelaufen, `null` unbekannt. */
  daysLeft: number | null;
  /** Dasselbe für die Sperrliste. `null`: keine, unlesbar oder ohne Ablauf. */
  crlDaysLeft: number | null;
  /** Die Sperrliste läuft bald ab oder ist abgelaufen. */
  crlEnding: boolean;
}

export interface CaList {
  /** Ab so vielen Tagen vor dem Ablauf warnt die Seite. */
  warnDays: number;
  authorities: CaRow[];
  /** Gesetzt, wenn HAProxy oder der Ordner nicht lesbar war. Die Liste ist dann leer und heißt „unbekannt". */
  error: string | null;
}

/** Die hinterlegten Zertifizierungsstellen mit den Zielen, die sie benutzen. Nur lesend. */
export async function listCertificateAuthorities(t: Translate): Promise<CaList> {
  const server = localServer();
  try {
    const probe = await probeProxy(server);
    const authorities = await readBackendCas(server);
    if (authorities === null) {
      return { warnDays: CA_WARN_DAYS, authorities: [], error: t('Der Ordner der Zertifizierungsstellen ist nicht lesbar.') };
    }
    const now = Date.now();
    const surface = surfaceTarget(probe.services, { publicUrl: (await getSettings()).publicUrl });
    return {
      warnDays: CA_WARN_DAYS,
      authorities: authorities.map((ca) => ({
        ...ca,
        daysLeft: caDaysLeft(ca, now),
        crlDaysLeft: ca.crl?.info ? crlDaysLeft(ca.crl.info, now) : null,
        crlEnding: ca.crl?.info ? crlEnding(ca.crl.info, now) : false,
        usedBy: caUsers(ca.name, probe.services).map((service) => ({
          id: service.id,
          slug: service.scope && service.id !== surface?.serviceId ? scopeSlug(service.scope) : null,
          checks: [
            ...(usedBackendCas({ ...service, clientCert: null }).includes(ca.name) ? (['target'] as const) : []),
            ...(service.clientCert?.ca === ca.name ? (['visitors'] as const) : []),
          ],
        })),
      })),
      error: null,
    };
  } catch (err) {
    return {
      warnDays: CA_WARN_DAYS,
      authorities: [],
      error: err instanceof Error ? err.message : t('HAProxy ist nicht erreichbar.'),
    };
  }
}

export interface CaSaved {
  name: string;
  file: string;
  certificates: CaCertificate[];
  notAfter: string | null;
  /** Bis wann die Sperrliste gilt. `null`: keine oder ohne Ablauf. */
  crlNextUpdate: string | null;
  /** Ob HAProxy neu geladen hat: nur, wenn ein Ziel die Datei schon benutzt. */
  reloaded: boolean;
  usedBy: string[];
  /** Was der Aufrufer wissen muss, etwa ein abgelaufenes Zertifikat im Bündel. In seiner Sprache. */
  warnings: string[];
}

/**
 * Eine Zertifizierungsstelle hinterlegen (`replace: false`) oder die Datei
 * einer hinterlegten austauschen (`replace: true`).
 *
 * `crl` ist die Sperrliste dazu, `null` oder leer entfernt sie. Mit `replace` und ohne `certificate` geht es nur um
 * sie: der übliche Aufruf eines Skripts, das jede Woche die neue Liste bringt.
 */
export async function saveCertificateAuthority(
  body: { name?: unknown; certificate?: unknown; crl?: unknown; replace?: unknown },
  actor: CaActor,
  t: Translate
): Promise<CaSaved> {
  const crl = body.crl === undefined ? undefined : typeof body.crl === 'string' && body.crl.trim() ? body.crl : null;
  if (body.replace === true && crl !== undefined && !String(body.certificate ?? '').trim()) return saveCrl(body.name, crl, actor);

  const checked = inspectCaUpload(
    {
      name: typeof body.name === 'string' ? body.name : '',
      certificate: typeof body.certificate === 'string' ? body.certificate : '',
    },
    Date.now()
  );
  if (!checked.ok) throw new ApiError(checked.message);
  const upload = { ...checked.value };
  let crlNextUpdate: string | null = null;
  if (crl) {
    const list = inspectCaCrl(crl, upload.pem, Date.now());
    if (!list.ok) throw new ApiError(list.message);
    upload.crl = list.pem;
    crlNextUpdate = list.info.nextUpdate;
  } else if (crl === null && body.replace === true) {
    upload.crl = null;
  }
  const replace = body.replace === true;

  const server = localServer();
  const result = await uploadBackendCa(server, upload, replace);

  await logAudit({
    ...actor,
    action: 'haproxy_ca_uploaded',
    resource: 'server',
    resourceId: server.$id,
    // Wer ihr vertraut und bis wann, nie der Inhalt. Der Fingerabdruck sagt, welche Datei es war.
    details:
      `${upload.name}${replace ? ' ersetzt' : ''}: ` +
      upload.certificates
        .map((cert) => `${cert.subject} (gültig bis ${cert.notAfter.slice(0, 10)}, SHA-256 ${cert.fingerprint})`)
        .join('; ') +
      (upload.crl ? `, Sperrliste ${crlNextUpdate ? `bis ${crlNextUpdate.slice(0, 10)}` : 'ohne Ablauf'}` : '') +
      (result.reloaded ? `, HAProxy neu geladen, benutzt von ${result.usedBy.join(', ') || 'einer Zeile von Hand'}` : '') +
      (upload.warnings.length > 0 ? `, Hinweise: ${upload.warnings.map(germanText).join(' ')}` : ''),
  });

  return {
    name: upload.name,
    file: upload.file,
    certificates: upload.certificates,
    notAfter: upload.notAfter,
    crlNextUpdate,
    reloaded: result.reloaded,
    usedBy: result.usedBy,
    warnings: upload.warnings.map((warning) => t(warning)),
  };
}

async function saveCrl(given: unknown, crl: string | null, actor: CaActor): Promise<CaSaved> {
  const name = normalizeCaName(typeof given === 'string' ? given : '');
  const invalid = validateCaName(name);
  if (invalid) throw new ApiError(invalid);
  const server = localServer();
  const { ca, reloaded, usedBy } = await saveCaCrl(server, name, crl);
  const info = ca.crl?.info ?? null;
  await logAudit({
    ...actor,
    action: 'haproxy_ca_uploaded',
    resource: 'server',
    resourceId: server.$id,
    details: info
      ? `${name}: Sperrliste ersetzt, ${info.revoked} gesperrt, ${info.nextUpdate ? `gültig bis ${info.nextUpdate.slice(0, 10)}` : 'ohne Ablauf'}`
      : `${name}: Sperrliste entfernt`,
  });
  return {
    name,
    file: ca.file,
    certificates: ca.certificates,
    notAfter: ca.notAfter,
    crlNextUpdate: info?.nextUpdate ?? null,
    reloaded,
    usedBy,
    warnings: [],
  };
}

/** Eine hinterlegte Zertifizierungsstelle entfernen. Ob sie noch benutzt wird, prüft `removeBackendCa` im Lock. */
export async function removeCertificateAuthority(name: string | null | undefined, actor: CaActor): Promise<{ name: string }> {
  const wanted = normalizeCaName(name ?? '');
  const invalid = validateCaName(wanted);
  if (invalid) throw new ApiError(invalid);

  const server = localServer();
  const removed = await removeBackendCa(server, wanted);

  await logAudit({
    ...actor,
    action: 'haproxy_ca_removed',
    resource: 'server',
    resourceId: server.$id,
    details: `${removed.name}: ${removed.certificates.map((cert) => cert.subject).join('; ') || 'unlesbar'}`,
  });

  return { name: removed.name };
}
