'use client';

import { useState, type FormEvent } from 'react';
import ErrorNote from '@/components/ErrorNote';
import {
  Plus, Loader2, X, Server, Info, Globe, Lock,
  CornerUpRight, Scale, RefreshCw, ShieldCheck, SlidersHorizontal, Shield,
} from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { suggestPassword } from '@/components/suggestPassword';
import Select from '@/components/Select';
import { InfoHint } from '@/ui/primitives/InfoHint';
import IpAllowList from '@/components/IpAllowList';
import {
  HAPROXY_BALANCE,
  BALANCE_LABELS,
  BALANCE_HINTS,
  STICKY_BACKEND_LINE,
  WEIGHT_MAX,
  WEIGHT_MIN,
  KEEP_PASSWORD,
  LOCK_PASSWORD_MIN,
  locksEveryDomain,
  ownsDomain,
  readWeight,
  shortVersion,
  supportsPasswordLock,
  supportsSystemCa,
  validateLockPassword,
  validateCreateInput,
  validateNewService,
  readVerifyHostInput,
  certificateChanged,
  healthcheckPossible,
  serviceKind,
  type HaproxyScope,
  type HaproxyBalance,
  type BackendTls,
  type HeaderDirection,
  type ServiceKind,
  type HaproxyService,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { readDuration } from '@/lib/haproxy/base-settings';
import { readHealthcheckInput } from '@/lib/haproxy/healthcheck';
import { refuseSurfaceLockout, refuseSurfaceOptions, refuseSurfaceUpdate } from '@/lib/haproxy/protected';
import { customTarget, hasCustomLines, sameCustomLines, toLines, type CustomArea } from '@/lib/haproxy/custom-lines';
import type { LineDiff } from '@/lib/haproxy/line-diff';
import { hasSubjects } from '@/lib/haproxy/subjects';
import { NO_EXCEPTIONS, readExceptionsInput, type LockExceptions } from '@/lib/haproxy/lock-exceptions';
import type { UserHeaders } from '@/lib/haproxy/user-headers';
import type { ClientCert } from '@/lib/haproxy/client-cert';
import type { SendProxy } from '@/lib/haproxy/send-proxy';
import { msgid } from '@/lib/i18n';
import ExperimentalBadge from '@/components/ExperimentalBadge';
import { useT } from '@/lib/i18n/react';
import { firstSelectable, selectableScopes, type ProxyRow } from './types';
import DomainInput, { useZoneNames } from './DomainInput';
import { FormSteps, FormWizardFooter, type FormStep } from './FormWizard';
import GroupPick from './GroupPick';
import LockExceptionsSection from './LockExceptionsSection';
import PortalAddresses from './PortalAddresses';
import CountryRulePick, { useCountryContext } from './CountryRulePick';
import { countryDraft, countryRule } from './countryDraft';
import HealthcheckFields, { healthcheckOptions, type HealthcheckDraft } from './HealthcheckFields';
import ReserveFields, { AddReserve, splitReserves, type ReserveRow } from './ReserveFields';
import { rewriteDraft, rewriteOf } from './RewriteFields';
import FormHint from '@/components/FormHint';
import CustomLinesSection, { type CustomProblemRow } from './CustomLinesSection';
import AdvancedTab, { routeNames, type HeaderRow, type RouteRow } from './AdvancedTab';
import BackendTlsPick from './BackendTlsPick';
import { TARGET_KIND_LABELS } from './TargetKindDialog';
import TargetInput, { useTargetSuggestions } from './TargetInput';
import { foundTls } from './targetTls';
import { useDomainSetup } from './useDomainSetup';
import UserPicker from './UserPicker';
import UserHeadersSection from './UserHeadersSection';
import { Overlay } from '@/ui/tool/Overlay';
import dynamic from 'next/dynamic';
import Segmented from '@/ui/tool/Segmented';

/**
 * Anlegen und Bearbeiten eines Reverse-Proxy-Ziels.
 *
 * Eine eigene Komponente, seit die Liste in drei Seiten zerfällt: der Dialog
 * gehört zu keiner davon, sondern zu allen. Je Seite nachgebaut, liefe ein
 * Formular mit dreißig Feldern und einer Vorschau auseinander.
 *
 * Der Zustand entsteht beim Einhängen aus `edit` und lebt nur, solange der
 * Dialog offen ist. Deshalb rendert die Seite ihn gar nicht erst, wenn er zu
 * ist: kein Zurücksetzen von Hand, kein halb gefülltes Formular beim nächsten
 * Öffnen.
 */

interface ServerRow {
  name: string;
  target: string;
  /** Als Text, weil ein Zahlenfeld beim Leeren `''` liefert und nicht `0`.
   *  Leer heißt „keine `weight`-Angabe" und nicht 1 — siehe `readWeight`. */
  weight: string;
}

const EMPTY_SERVER: ServerRow = { name: '', target: '', weight: '' };

/** Eine Zeile des Standard-Backends als Eingabe. */
function toServerInput(row: ServerRow) {
  return {
    name: row.name.trim(),
    target: row.target.trim(),
    weight: readWeight(row.weight),
  };
}

/** Selten gebraucht: erst laden, wenn jemand eigene Zeilen speichert. */
const CustomPreviewDialog = dynamic(() => import('./CustomPreviewDialog'));

/** Symbol und ein Satz unter dem Titel: dieselben wie in der Auswahl davor (`TargetKindDialog`). */
const KIND_HEAD: Record<ServiceKind, { icon: typeof Globe; sub: string }> = {
  proxy: { icon: Globe, sub: msgid('Eine Domain auf ein Ziel, mit Zertifikat.') },
  balance: { icon: Scale, sub: msgid('Eine Domain auf mehrere Ziele verteilt.') },
  redirect: { icon: CornerUpRight, sub: msgid('Eine Domain antwortet mit einer Weiterleitung.') },
};

const KIND_TITLES: Record<ServiceKind, { create: string; edit: string }> = {
  proxy: { create: msgid('Reverse-Proxy anlegen'), edit: msgid('Reverse-Proxy bearbeiten') },
  balance: { create: msgid('Lastverteilung anlegen'), edit: msgid('Lastverteilung bearbeiten') },
  redirect: { create: msgid('HTTP-Weiterleitung anlegen'), edit: msgid('HTTP-Weiterleitung bearbeiten') },
};

/** Wer die Domains aufrufen darf. */
type Access = 'open' | 'users' | 'ip' | 'password';

/** Eine Adresse mit Schema davor. */
const SCHEME = /^(https?):\/\/([^/]*)/i;

/** Der Healthcheck eines Eintrags für das Formular. Was üblich ist, bleibt ein Platzhalter. */
function healthcheckDraft(service: HaproxyService): Partial<HealthcheckDraft> {
  const { healthcheckPath = '', healthcheckHost, healthcheckStatus = '' } = readHealthcheckInput({ ...service }, service.domains[0]);
  return { path: healthcheckPath, host: healthcheckHost ?? '', status: healthcheckStatus };
}

type FormTab = 'domains' | 'ziel' | 'schutz' | 'erweitert';

/** Die Schritte des Dialogs. `next` ist der Knopf, der zu dem Schritt führt. */
const FORM_TABS: FormStep<FormTab>[] = [
  { key: 'domains', label: msgid('Domains'), next: msgid('Weiter zu den Domains'), icon: Globe },
  { key: 'ziel', label: msgid('Ziel'), next: msgid('Weiter zum Ziel'), icon: Server },
  { key: 'schutz', label: msgid('Zugriff und Schutz'), next: msgid('Weiter zu Zugriff und Schutz'), icon: Shield },
  { key: 'erweitert', label: msgid('Erweitert'), next: msgid('Weiter zu Erweitert'), icon: SlidersHorizontal },
];

const ACCESS_LABELS: Record<Access, string> = {
  open: msgid('Offen'),
  users: msgid('Benutzer'),
  ip: msgid('Adressen'),
  password: msgid('Passwort'),
};




interface Props {
  /** Die Antwort von `/api/haproxy/services`: in Strix genau ein Eintrag. */
  proxies: ProxyRow[];
  /** Gesetzt heißt bearbeiten. */
  edit: { proxy: ProxyRow; service: HaproxyService } | null;
  /** Anlegen mit den Einstellungen dieses Eintrags. Die Domains bleiben leer, ein Passwort geht nicht mit. */
  template?: HaproxyService | null;
  /**
   * Welches der drei Formulare gezeigt wird — die Wahl aus `TargetKindDialog`.
   *
   * Sie steht für die ganze Lebensdauer des Dialogs fest. Jede Sorte zeigt nur
   * ihre eigenen Felder: im Reverse-Proxy-Formular gibt es kein
   * Verteilverfahren, im Weiterleitungs-Formular keine Backend-Zeilen. Ein
   * Umschalter mittendrin hieße, dass jeder erst an den Feldern vorbeiscrollt,
   * die er gar nicht braucht.
   *
   * **Beim Bearbeiten sagt der Eintrag, was er ist** (`serviceKind`) und nicht
   * ein Klick von vorhin. Ein Eintrag mit Sitzungsbindung geht deshalb immer im
   * Lastverteilungs-Formular auf — im Reverse-Proxy-Formular verlöre er sie
   * beim Speichern. Die einzige Ausnahme steht bei `onSwitchKind`.
   */
  kind?: ServiceKind;
  /**
   * Aus einem Reverse-Proxy eine Lastverteilung machen, ohne den Eintrag zu
   * löschen.
   *
   * Ohne das wäre ein zweiter Webserver hinter einer laufenden Domain nur über
   * Löschen und Neuanlegen zu haben: die Domain wäre dazwischen offline, das
   * Zertifikat ginge weg und käme als neuer Antrag gegen das Kontingent zurück.
   * Genau die Lücke, wegen der `replaceService` überhaupt EIN Schreibvorgang
   * ist.
   *
   * Ein Knopf und kein Feld: im Reverse-Proxy-Formular gibt es weiterhin nichts
   * über Verteilung zu entscheiden. Er steht nur beim Bearbeiten da — beim
   * Anlegen ist die Auswahl davor der Weg.
   */
  onSwitchKind?: (kind: ServiceKind) => void;
  /** Der Bereich, mit dem ein neuer Eintrag startet — die Seite, von der aus
   *  der Dialog geöffnet wurde. */
  defaultScope: HaproxyScope;
  onClose: () => void;
  /**
   * Der Vorgang läuft ab hier abgekoppelt weiter (lib/haproxy/runner.ts).
   *
   * Mitgegeben wird, was die Liste braucht, um ihn zu zeigen: bei einem neuen
   * Eintrag als Platzhalter-Karte, bei einem bestehenden als gelb hinterlegte.
   * Aus der Antwort der Route ginge das nicht — sie trägt nur die Lauf-ID.
   */
  onStarted: (run: {
    id: string;
    label: string;
    serviceId: string;
    title: string;
    isNew: boolean;
  }) => void;
}

export default function ServiceFormModal({
  proxies,
  edit,
  template = null,
  kind: wantedKind = 'proxy',
  onSwitchKind,
  defaultScope,
  onClose,
  onStarted,
}: Props) {
  const { apiFetch, session } = useApp();
  /** Ausgeschaltet zeigt der Dialog die Schutzregeln nur, wenn das Ziel sie noch trägt. */
  const { bot, behaviour } = session.features ?? {};
  const { notify } = useToast();
  const { t, rich } = useT();
  /** Zum Ansehen: dasselbe Fenster, nichts darin lässt sich ändern. */
  const readOnly = !useAllowed()('PATCH /api/haproxy/services/x');

  /**
   * Welches Formular gilt.
   *
   * Beim Anlegen die Auswahl davor. Beim Bearbeiten der Eintrag selbst — mit
   * genau einer erlaubten Übersteuerung: **nach oben**. Das
   * Lastverteilungs-Formular zeigt alles, was das Reverse-Proxy-Formular zeigt,
   * plus die Verteilung; umgekehrt verlöre der Eintrag beim Speichern, was das
   * kleinere Formular nicht kennt. Deshalb steht die Regel hier und nicht beim
   * Aufrufer: eine falsch übergebene Art wäre sonst stiller Datenverlust.
   */
  /** Womit das Formular beginnt: der Eintrag selbst, oder der, von dem kopiert wird. */
  const source = edit?.service ?? template ?? null;
  const derived = source ? serviceKind(source) : null;
  const kind: ServiceKind =
    derived === null
      ? wantedKind
      : derived === 'proxy' && wantedKind === 'balance'
        ? 'balance'
        : derived;
  const redirecting = kind === 'redirect';
  const balancing = kind === 'balance';

  const usable = proxies.filter((p) => !p.error && p.acmeReady);
  /**
   * Die Dienst-ID, beim Bearbeiten. Ein neuer Eintrag hat noch keine: sie
   * ergibt sich aus der Hauptdomain und wird beim Anlegen auf dem Server
   * vergeben, wo die Konfiguration vorliegt. Danach bleibt sie, auch wenn sich
   * die Domain ändert: sie benennt ACL und Backend in der Datei.
   */
  const editingId = edit?.service.id ?? null;

  const [saving, setSaving] = useState(false);
  /** Nur die Prüfung vor dem Absenden. Was die Route antwortet, ist eine Meldung. */
  const [formError, setFormError] = useState('');
  /** Zu welcher Eingabe `formError` gehört. Ändert sie sich, gilt die Meldung nicht mehr. */
  const [formErrorFor, setFormErrorFor] = useState('');
  /** Es gibt genau einen HAProxy. Die Kennung geht weiter im Rumpf mit, weil
   *  die Routen und die Historie sie tragen. */
  const serverId = edit?.proxy.$id ?? usable[0]?.$id ?? '';

  const scopeOptions = selectableScopes(proxies, serverId, edit?.service.scope);
  const [scope, setScope] = useState<HaproxyScope>(
    edit?.service.scope ?? firstSelectable(scopeOptions, [source?.scope, defaultScope])
  );
  const [domains, setDomains] = useState<string[]>(
    edit && edit.service.domains.length > 0 ? [...edit.service.domains] : ['']
  );
  /** Die angebundenen DNS-Zonen, als Vorschläge in den Domainfeldern. */
  const zoneNames = useZoneNames();
  const targetSuggestions = useTargetSuggestions();
  const { regular, reserves: knownReserves } = splitReserves(source?.servers ?? []);
  const [backends, setBackends] = useState<ServerRow[]>(
    regular.length > 0
      ? regular.map((s) => ({ name: s.name, target: s.target, weight: s.weight === null ? '' : String(s.weight) }))
      : // Eine Lastverteilung startet mit zwei Zeilen. Sie ist die einzige der
        // Arten, bei der eine einzelne keinen Sinn ergibt, und eine Zeile plus
        // ein Knopf ist eine Aufforderung, die das Formular selbst erfüllen kann.
        kind === 'balance'
        ? [{ ...EMPTY_SERVER }, { ...EMPTY_SERVER }]
        : [{ ...EMPTY_SERVER }]
  );
  /** Springen ein, wenn keins der Ziele darüber antwortet. */
  const [reserves, setReserves] = useState<ReserveRow[]>(knownReserves.map(({ name, target }) => ({ name, target })));
  /**
   * Verfahren, Gewichtung und Bindung bedeuten erst ab dem zweiten Ziel etwas. Stehen sie an einem einzigen
   * schon da (API, Import), zeigt das Formular sie trotzdem: sonst bekäme ein mit 0 stillgelegter Server
   * beim nächsten Speichern wieder Verkehr.
   */
  const spreading = balancing && (backends.length > 1 || (regular.length === 1 && derived === 'balance'));
  const [redirectTo, setRedirectTo] = useState(source?.redirect?.to ?? '');
  const [redirectKeepPath, setRedirectKeepPath] = useState(
    source?.redirect?.keepPath ?? false
  );
  const [redirectPermanent, setRedirectPermanent] = useState(
    source?.redirect?.permanent ?? false
  );
  /** Die Pfad-Regeln: dieselbe Domain, ein anderer Port. Leer ist der Normalfall. */
  const [routes, setRoutes] = useState<RouteRow[]>(
    source?.routes.map((route) => ({
      name: route.name,
      paths: route.paths.length > 0 ? [...route.paths] : [''],
      servers:
        route.servers.length > 0
          ? route.servers.map((s) => ({ name: s.name, target: s.target }))
          : [{ name: '', target: '' }],
      check: route.check,
      backendTls: route.backendTls,
      backendVerifyHost: route.backendVerifyHost ?? '',
      sendProxy: route.sendProxy,
      rewrite: rewriteDraft(route.rewrite),
    })) ?? []
  );
  /**
   * Das Verteilverfahren und die Sitzungsbindung.
   *
   * `null` heißt „keine `balance`-Zeile schreiben" und nicht „roundrobin": was
   * im `defaults`-Block der Maschine steht, gilt weiter, und eine hingesetzte
   * Vorgabe wäre eine Behauptung über eine Datei, in die dieses Formular nicht
   * sieht.
   */
  const [balance, setBalance] = useState<HaproxyBalance | null>(
    source ? source.balance : kind === 'balance' ? 'roundrobin' : null
  );
  /** Nur die Lastverteilung kennt sie. Die anderen beiden Formulare schicken
   *  hart `null` bzw. `false`, egal was hier steht. */
  const [sticky, setSticky] = useState(source?.sticky ?? false);
  /**
   * Die Zusätze: feste Header und das lange Timeout. Sie stehen in jedem
   * Backend des Eintrags, auch in denen der Pfad-Regeln. Im Normalfall leer.
   */
  const [headers, setHeaders] = useState<HeaderRow[]>([
    ...(source?.responseHeaders.map((rule) => ({ ...rule, direction: 'response' as const })) ?? []),
    ...(source?.requestHeaders.map((rule) => ({ ...rule, direction: 'request' as const })) ?? []),
  ]);
  /** Der Reiter des Dialogs. Beginnt bei den Domains, beim Bearbeiten auch. */
  const [tab, setTab] = useState<FormTab>('domains');
  /** Die kurze Maske: Domain und Ziel. Alles Weitere öffnet „Weitere Einstellungen“. */
  const [simple, setSimple] = useState(!source && wantedKind === 'proxy');
  const [tunnel, setTunnel] = useState(source?.tunnel ?? false);
  const [botCheck, setBotCheck] = useState(source?.botCheck ?? false);
  const [guardExempt, setGuardExempt] = useState(source?.guardExempt ?? false);
  const [healthcheck, setHealthcheck] = useState<HealthcheckDraft>({
    on: source?.healthcheck ?? true,
    // Was üblich ist, steht als Platzhalter da und nicht als Eingabe.
    path: '',
    host: '',
    status: '',
    ...(source?.healthcheck ? healthcheckDraft(source) : {}),
  });
  const [compression, setCompression] = useState(source?.compression ?? false);
  const [rewrite, setRewrite] = useState(rewriteDraft(source?.rewrite));
  const [countries, setCountries] = useState(countryDraft(source));
  const countryChoice = useCountryContext(countries.mode !== 'all');
  /** Wie HAProxy mit den Zielen spricht. Beim Bearbeiten aus der Datei gelesen
   *  (`readServerParams`), sonst HTTP. */
  const [chosenTls, setBackendTls] = useState<BackendTls | null>(
    // Eine Kopie mit HTTP hat das nie jemand gefragt: antwortet ihr Ziel mit HTTPS, gilt das.
    edit ? edit.service.backendTls : template && template.backendTls !== 'off' ? template.backendTls : null
  );
  /** Was die Ziele geantwortet haben, je Adresse, und das zuletzt mitgetippte Schema. */
  const [tlsAnswers, setTlsAnswers] = useState<Record<string, boolean>>({});
  const [typedTls, setTypedTls] = useState<BackendTls | null>(null);
  const backendTls = chosenTls ?? foundTls(backends.map((row) => row.target), tlsAnswers, typedTls);
  /** Der Name, gegen den das Zertifikat der Ziele geprüft wird. Leer: die Domain der Anfrage. */
  const [backendVerifyHost, setBackendVerifyHost] = useState(source?.backendVerifyHost ?? '');
  /**
   * Der Zugriff: offen, für Benutzer, für bestimmte Adressen oder mit Passwort.
   *
   * Eine Art je Eintrag und nicht je Domain: es gibt in der Datei eine ACL der
   * gesperrten Domains, und an ihr hängt entweder die eine Regel oder die
   * Abfrage. Das Modell dahinter ist dasselbe geblieben (`lockedDomains`,
   * `passwordLock`), nur die Frage steht jetzt an einer Stelle.
   */
  const [access, setAccess] = useState<Access>(
    !source || source.lockedDomains.length === 0
      ? 'open'
      : source.userLock
        ? 'users'
        : source.passwordLock
          ? 'password'
          : 'ip'
  );
  /**
   * Für welche Domains. Vorgabe: alle. Wer nur einzelne meint (`kunde.example`
   * offen, `intern.kunde.example` gesperrt), wählt sie aus der Liste.
   */
  const [lockAll, setLockAll] = useState(
    !source ||
      source.lockedDomains.length === 0 ||
      locksEveryDomain(source.domains, source.lockedDomains)
  );
  const [lockedDomains, setLockedDomains] = useState<string[]>(
    edit?.service.lockedDomains ?? []
  );
  /**
   * Ein NEUES Passwort. Leer heißt beim Bearbeiten „das bisherige bleibt": es
   * lässt sich nicht vorbelegen, denn auf der Maschine liegt nur sein Hash,
   * und auch der kommt nicht bis hierher.
   */
  const [lockPassword, setLockPassword] = useState('');
  /** Wer hineindarf, bei der Sperre auf Benutzer. */
  const [lockUsers, setLockUsers] = useState<string[]>(source?.userLock?.users ?? []);
  const [lockGroups, setLockGroups] = useState<string[]>(source?.userLock?.groups ?? []);
  const [clientCert, setClientCert] = useState<ClientCert | null>(source?.clientCert ?? null);
  const [sendProxy, setSendProxy] = useState<SendProxy | null>(source?.sendProxy ?? null);
  const [userHeaders, setUserHeaders] = useState<UserHeaders | null>(source?.userHeaders ?? null);
  /** Von wo man hineindarf, bei der Sperre auf Adressen. Vorschlag: die eigene. */
  const clientIp = proxies.find((p) => p.$id === serverId)?.clientIp ?? null;
  const [allowedIps, setAllowedIps] = useState<string[]>(
    source?.allowedIps.length ? source.allowedIps : clientIp ? [clientIp] : []
  );
  /** Wer und was an der Sperre vorbeikommt. Bleibt beim Wechsel ihrer Art stehen. */
  const [exceptions, setExceptions] = useState<LockExceptions>({
    openPaths: source?.openPaths ?? [],
    bypassIps: source?.bypassIps ?? [],
    deniedPaths: source?.deniedPaths ?? [],
    portal: source?.portal ?? null,
  });
  const mayCustomize = useAllowed()('POST /api/haproxy/services/preview');
  /** Die eigenen Zeilen, wie sie im Feld stehen. Eine Kopie bekommt sie nur, wer sie ändern darf. */
  const [custom, setCustom] = useState<Record<CustomArea, string>>(() => {
    const given = edit || mayCustomize ? source?.custom : null;
    return { backend: given?.backend.join('\n') ?? '', frontend: given?.frontend.join('\n') ?? '' };
  });
  /** Was HAProxy an ihnen beanstandet hat. Mit der nächsten Änderung ist es überholt. */
  const [refused, setRefused] = useState<CustomProblemRow[]>([]);
  const [preview, setPreview] = useState<{ diff: LineDiff; warnings: string[] } | null>(null);
  /** Ob der Eintrag schon ein Passwort hat, das stehen bleiben kann. */
  const hasStoredPassword = !!edit?.service.passwordLock;


  /** `null` (Version unbekannt) sperrt nichts: dann entscheidet der Vorgang. */
  const proxyVersion = proxies.find((p) => p.$id === serverId)?.version ?? null;
  const passwordPossible = supportsPasswordLock(proxyVersion) !== false;
  /** Die Version, wenn sie `@system-ca` nicht kennt. Unbekannt sperrt nichts. */
  const verifyUnsupported =
    supportsSystemCa(proxyVersion) === false ? shortVersion(proxyVersion ?? '') : null;
  /** Die hinterlegten Zertifizierungsstellen, gegen die ein Ziel prüfen kann. */
  const backendCas = proxies.find((p) => p.$id === serverId)?.backendCas ?? [];
  /* Eine Art, der gerade etwas fehlt, lässt sich nicht wählen. Wer sie schon
   * hat, behält sie: der Eintrag soll sich öffnen lassen, auch wenn inzwischen
   * die Voraussetzung fehlt. */
  const accessBlocked: Record<Access, boolean> = {
    open: false,
    users: !passwordPossible && access !== 'users',
    ip: false,
    password: !passwordPossible && access !== 'password',
  };

  /** Die Domains des Formulars, so wie sie geschickt werden. */
  const domainList = domains.map((d) => d.trim().toLowerCase()).filter(Boolean);
  /**
   * Woraus sich einzelne Domains wählen lassen: die des Eintrags, und dazu,
   * was schon gesperrt ist und unter einer seiner Wildcards liegt
   * (`intern.kunde.example` unter `*.kunde.example`). Ohne die zweite Hälfte
   * verlöre ein solcher Eintrag seine Sperre beim Speichern.
   */
  const lockChoices = [
    ...new Set([...domainList, ...lockedDomains.filter((d) => ownsDomain(domainList, d))]),
  ];

  function toggleDomainLock(domain: string) {
    setLockedDomains((current) =>
      current.includes(domain) ? current.filter((d) => d !== domain) : [...current, domain]
    );
  }

  /** Das Kennzeichen an einer gesperrten Domain. Nur lesend: gewählt wird in
   *  der Karte „Zugriff", nicht an der Zeile. */
  function renderLockMark(domain: string) {
    const value = domain.trim().toLowerCase();
    if (value === '' || !effectiveLocked.includes(value)) return null;
    return (
      <span
        className="strix-row-mark"
        data-tooltip-pos="left"
        data-tooltip={
          t(access === 'password' ? 'Mit Passwort gesperrt, siehe Zugriff' : access === 'users' ? 'Nur für ausgewählte Benutzer, siehe Zugriff' : 'Nur für bestimmte Adressen, siehe Zugriff')
        }
      >
        <Lock size={15} />
      </span>
    );
  }

  /** Name und Wert, wie sie geschickt werden. Eine leere Zeile ist keine. */
  const sentHeaders = (direction: HeaderDirection) =>
    headers
      .filter((row) => row.direction === direction)
      .map((rule) => ({ name: rule.name.trim(), value: rule.value.trim() }))
      .filter((rule) => rule.name !== '' || rule.value !== '');

  /** Die Header, die das Frontend schon für alle Ziele setzt. */
  const globalHeaders = proxies.find((p) => p.$id === serverId)?.globalHeaders ?? {
    request: [],
    response: [],
  };

  /**
   * Was es heißt, wenn ein Header hier denselben Namen trägt wie einer der
   * globalen Einstellungen. Die beiden Richtungen verhalten sich gegenteilig
   * (`parseGlobalHeaders`), deshalb steht es an der Zeile und nicht hinter
   * einem „i": bei der Antwort hat der Eintrag keine Wirkung.
   */
  function globalHeaderNote(direction: HeaderDirection, name: string): string {
    const wanted = name.trim().toLowerCase();
    const known = globalHeaders[direction].find((entry) => entry.toLowerCase() === wanted);
    if (!wanted || !known) return '';
    return direction === 'request'
      ? t('Die globalen Einstellungen setzen {header} schon. Für dieses Ziel gilt der Wert hier.', { header: known })
      : t(
          'Die globalen Einstellungen setzen {header} für alle Ziele und überschreiben den Wert hier. Er kommt beim Besucher nicht an.',
          { header: known }
        );
  }

  /* ── Was geschickt wird, folgt der Kategorie und nicht dem Zustand ──
   *
   * Jedes Feld, das dieses Formular nicht ZEIGT, wird hier hart auf seinen
   * neutralen Wert gesetzt. Das ist mehr als Kosmetik: `balance` und `sticky`
   * behalten beim Bearbeiten ihren gelesenen Wert im Zustand, und ein
   * Reverse-Proxy-Formular, das ihn mitschickte, schriebe eine Einstellung
   * zurück, die niemand sehen konnte.
   *
   * Zusammen mit `serviceKind` schließt sich der Kreis: ein Eintrag, der eines
   * dieser Felder trägt, geht gar nicht erst in diesem Formular auf. */
  // Nur, was dem Eintrag gehört: wer eine gesperrte Domain aus der Liste
  // entfernt, hat sie entfernt, nicht heimlich weiter gesperrt. „Offen" schickt
  // keine, was auch immer in der Auswahl noch steht.
  const effectiveLocked =
    access === 'open'
      ? []
      : lockAll
        ? domainList
        : lockedDomains.filter((locked) => lockChoices.includes(locked));
  const lockingByUsers = access === 'users' && effectiveLocked.length > 0;
  const lockingByPassword = access === 'password' && effectiveLocked.length > 0;
  const lockingByIp = access === 'ip' && effectiveLocked.length > 0;

  const userHeadersShown = lockingByUsers || Boolean(edit?.service.userHeaders);

  const names = routeNames(routes);
  const checkOptions = healthcheckOptions(healthcheck, domainList[0]);
  const input: CreateServiceInput = {
    scope,
    // Leer heißt beim Anlegen: der Server vergibt sie.
    id: editingId ?? '',
    domains: domainList,
    servers: redirecting
      ? []
      : backends
          // Die Gewichtung gibt es nur in der Lastverteilung; ohne sie steht in
          // der Zeile keine `weight`-Angabe.
          .map((row) => (spreading ? toServerInput(row) : { ...toServerInput(row), weight: null }))
          .concat(reserves.map((row) => ({ name: row.name, target: row.target.trim(), weight: null, backup: true })))
          .filter((b) => b.target),
    redirect: redirecting
      ? { to: redirectTo.trim(), keepPath: redirectKeepPath, permanent: redirectPermanent }
      : null,
    routes: redirecting
      ? []
      : routes.map((route, index) => ({
          name: names[index],
          paths: route.paths.map((p) => p.trim()).filter(Boolean),
          servers: route.servers
            .map((s) => ({ name: s.name.trim(), target: s.target.trim() }))
            .filter((s) => s.target),
          check: route.check,
          backendTls: route.backendTls,
          // Nur, wo geprüft wird, und nur, wenn einer dasteht: sonst fehlt das Feld.
          ...readVerifyHostInput(route.backendVerifyHost, route.backendTls),
          sendProxy: route.sendProxy,
          rewrite: rewriteOf(route.rewrite),
        })),
    balance: spreading ? balance : null,
    sticky: spreading && sticky,
    lockedDomains: effectiveLocked,
    // Nie ein Hash: hier steht nur der Verweis, und ein neues Passwort geht als
    // `lockPassword` daneben mit. Hash und Cookie-Wert entstehen in der Route.
    passwordLock: lockingByPassword ? KEEP_PASSWORD : null,
    userLock: lockingByUsers ? { users: lockUsers, groups: lockGroups, key: '' } : null,
    ...(lockingByIp ? { allowedIps: allowedIps.map((ip) => ip.trim()).filter(Boolean) } : {}),
    ...(effectiveLocked.length > 0 ? readExceptionsInput({ ...exceptions }) : NO_EXCEPTIONS),
    // Eine Weiterleitung hat kein Backend, in dem die Zeilen stünden, und ihr
    // Formular zeigt sie nicht.
    responseHeaders: redirecting ? [] : sentHeaders('response'),
    requestHeaders: redirecting ? [] : sentHeaders('request'),
    tunnel: !redirecting && tunnel,
    botCheck: !redirecting && botCheck,
    guardExempt: !redirecting && guardExempt,
    custom: redirecting ? null : { backend: toLines(custom.backend), frontend: toLines(custom.frontend) },
    // Umgelegt wird das im Menü der Karte. Eine Änderung hier lässt es, wie es ist.
    paused: !redirecting && (edit?.service.paused ?? false),
    // Ein Ziel, das sie schon entfernt, tut es weiter, auch wenn es anders gesperrt oder offen wird.
    userHeaders: !redirecting && userHeadersShown ? userHeaders : null,
    // Eine Wildcard als Hauptdomain schließt ihn aus. Der Schalter behält
    // dabei seinen Wert im Zustand — wer die Domain wieder ändert, findet ihn
    // so vor, wie er ihn gesetzt hat, statt ihn erneut umlegen zu müssen.
    healthcheck:
      !redirecting &&
      healthcheck.on &&
      healthcheckPossible(domainList, checkOptions.healthcheckHost),
    ...(redirecting ? {} : checkOptions),
    compression: !redirecting && compression,
    rewrite: redirecting ? null : rewriteOf(rewrite),
    ...countryRule(countries),
    // Das Weiterleitungs-Formular zeigt die Frage nicht, also schickt es HTTP.
    backendTls: redirecting ? 'off' : backendTls,
    ...readVerifyHostInput(backendVerifyHost, redirecting ? 'off' : backendTls),
    sendProxy: redirecting ? null : sendProxy,
    clientCert: redirecting ? null : clientCert,
  };
  // Dieselbe Funktion, die die Route aufruft. Zwei Regelwerke wären ein Dialog,
  // der etwas durchlässt, was der Server danach ablehnt.
  const inputError = editingId ? validateCreateInput(input) : validateNewService(input);
  /** „Lange Verbindungen“ steht nur da, wenn die Grundkonfiguration sie nicht schon eine Stunde hält. */
  const defaultsTunnel = proxies.find((p) => p.$id === serverId)?.defaultsTunnel ?? null;
  const tunnelShown = defaultsTunnel === null || (readDuration(defaultsTunnel) ?? 0) < 3600;
  const addonCount = input.responseHeaders.length + input.requestHeaders.length + (input.tunnel && tunnelShown ? 1 : 0);
  /** Was in einem Reiter eingestellt ist, als Zahl an seinem Namen: so sieht
   *  man von außen, dass dort etwas steht. */
  const tabCounts: Record<FormTab, number> = {
    domains: 0,
    ziel: 0,
    schutz: (input.lockedDomains.length > 0 ? 1 : 0) + (input.botCheck ? 1 : 0) + (input.guardExempt ? 1 : 0) + (countries.codes.length > 0 ? 1 : 0) + (input.userHeaders ? 1 : 0),
    erweitert:
      input.routes.length + addonCount + (input.rewrite ? 1 : 0) + (input.compression ? 1 : 0) + (hasCustomLines(input.custom) ? 1 : 0) + (input.sendProxy ? 1 : 0) + (input.clientCert ? 1 : 0),
  };

  /* Das Ziel, über das die Adresse von Strix läuft, behält deren Domain
   * (`lib/haproxy/protected.ts`). Dieselbe Funktion wie in der Route, hier
   * vorweg: sonst ginge der Dialog erst nach dem Speichern mit der Absage
   * wieder auf. */
  const surface =
    edit && edit.proxy.surface?.serviceId === edit.service.id ? edit.proxy.surface : null;
  const surfaceError = surface
    ? (refuseSurfaceUpdate(surface, surface.serviceId, input.domains, input.paused) ??
      refuseSurfaceOptions(surface, surface.serviceId, input) ??
      refuseSurfaceLockout(surface, surface.serviceId, input, clientIp))
    : null;

  /** Beim Bearbeiten: ob diese Änderung ein neues Zertifikat auslöst. Dieselbe
   *  Funktion, nach der die Route sich richtet — damit der Hinweis im Dialog
   *  nicht etwas anderes ankündigt, als danach passiert. */
  const certNeeded = edit ? certificateChanged(edit.service.domains, input.domains) : false;
  const selectedProxy = proxies.find((p) => p.$id === serverId) ?? null;
  const setup = useDomainSetup({
    domains: input.domains,
    proxy: selectedProxy,
    changed: !editingId || certNeeded,
    compact: simple,
  });
  /** Die Eingabe als ein Wert: woran eine Meldung der Prüfung hängt (`formErrorFor`). */
  const inputKey = JSON.stringify([input, lockPassword, setup.key]);

  /** „Nur einzelne" ohne eine einzige Auswahl wäre ein Eintrag, der gesperrt
   *  aussieht und offen ist. Leer heißt: nichts zu beanstanden. */
  const accessError =
    access !== 'open' && domainList.length > 0 && effectiveLocked.length === 0
      ? t('Für die Sperre ist keine Domain ausgewählt.')
      : access !== 'open' && exceptions.portal && !hasSubjects(exceptions.portal)
        ? t('Wählen Sie aus, wer über das Captive Portal durchkommt.')
        : '';

  /** Was am Passwort der Sperre noch fehlt. Leer heißt: nichts. */
  const lockPasswordError = !lockingByPassword
    ? ''
    : lockPassword !== ''
      ? t(validateLockPassword(lockPassword) ?? '')
      : hasStoredPassword
        ? ''
        : t('Für die Passwortsperre fehlt das Passwort.');


  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormErrorFor(inputKey);
    if (inputError) {
      setFormError(t(inputError));
      return;
    }
    if (accessError || lockPasswordError) {
      setFormError(accessError || lockPasswordError);
      return;
    }
    if (surfaceError) {
      setFormError(t(surfaceError));
      return;
    }
    if (setup.problem) {
      setFormError(setup.problem);
      return;
    }
    setFormError('');
    setSaving(true);
    // Eigene Zeilen prüft erst HAProxy, und wer sie ändert, sieht vorher, was daraus wird.
    if (hasCustomLines(input.custom) && !sameCustomLines(input.custom, edit?.service.custom)) await previewCustom();
    else await send();
  }

  /** Was beide Aufrufe schicken, die Prüfung und das Speichern. */
  const requestBody = () => ({
    serverId,
    ...input,
    lockPassword: lockingByPassword ? lockPassword : '',
    lockUsers: lockingByUsers ? lockUsers : [],
    lockGroups: lockingByUsers ? lockGroups : [],
    ...setup.sent,
  });

  async function previewCustom() {
    try {
      const res = await apiFetch('/api/haproxy/services/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...requestBody(), ...(editingId ? { target: editingId } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const { problems, other, warnings, diff } = data.data as { problems: CustomProblemRow[]; other: string | null; warnings: string[]; diff: LineDiff | null };
      if (diff) {
        setPreview({ diff, warnings });
        return;
      }
      // Gezählt wird, was geschickt wurde: ohne Leerzeilen am Rand. So steht es danach auch im Feld.
      setCustom({ backend: input.custom?.backend.join('\n') ?? '', frontend: input.custom?.frontend.join('\n') ?? '' });
      setRefused(problems);
      setTab('erweitert');
      setFormError(other ? t('HAProxy lehnt die Konfiguration ab: {detail}', { detail: other }) : t('HAProxy lehnt eine der eigenen Zeilen ab.'));
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Prüfen fehlgeschlagen'), message: errorText(err, t('Die eigenen Zeilen ließen sich nicht prüfen.')) });
    } finally {
      setSaving(false);
    }
  }

  async function send() {
    setSaving(true);
    try {
      const res = await apiFetch(
        editingId ? `/api/haproxy/services/${encodeURIComponent(editingId)}` : '/api/haproxy/services',
        {
          method: editingId ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody()),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      // Ab hier ist der Vorgang gestartet, nicht fertig. Der Dialog geht zu,
      // damit niemand fünf Minuten vor einem Spinner sitzt; was die Route noch
      // synchron geprüft hat (belegte ID, fremde Domain), kam als Meldung
      // zurück und gar nicht bis hierher.
      // Die ID eines neuen Eintrags steht in der Antwort: vergeben hat sie
      // der Server.
      const startedId: string = editingId ?? data.data.serviceId;
      onStarted({
        id: data.data.runId,
        label: editingId
          ? t('Ziel „{id}“ ändern', { id: startedId })
          : t('Ziel „{id}“ anlegen', { id: startedId }),
        serviceId: startedId,
        title: input.domains[0] ?? startedId,
        isNew: !editingId,
      });
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t(editingId ? 'Speichern fehlgeschlagen' : 'Anlegen fehlgeschlagen'),
        message: errorText(
          err,
          t(editingId ? 'Das Ziel ließ sich nicht speichern.' : 'Das Ziel ließ sich nicht anlegen.')
        ),
      });
    } finally {
      // Auch nach `onStarted`: schließt die Seite den Dialog nicht, bliebe der
      // Knopf sonst für immer gesperrt.
      setSaving(false);
    }
  }

  /* ── Die Schritte des Dialogs ──
   * Dieselben Reiter wie bisher, in ihrer Reihenfolge als Schritte gelesen:
   * oben die Leiste über die ganze Breite, unten „Schritt 2 von 4" und der
   * Knopf zum nächsten. Springen darf man weiterhin, die Reiter sind Knöpfe. */
  const steps = FORM_TABS.filter((entry) => !(redirecting && entry.key === 'erweitert')).map((entry) => ({
    ...entry,
    count: tabCounts[entry.key],
  }));
  const KindIcon = KIND_HEAD[kind].icon;

  /**
   * Was noch fehlt, das Erste davon. Die Reihenfolge ist die von `handleSubmit`.
   * Nach einem Absenden, das die Prüfung beanstandet hat, steht deren Meldung
   * da (`formError`), bis sich an der Eingabe etwas ändert.
   */
  const missing: string | null = inputError
    ? t(inputError)
    : accessError || lockPasswordError
      ? accessError || lockPasswordError
      : surfaceError
        ? t(surfaceError)
        : null;
  const hint: { tone: 'warning' | 'danger'; text: string } | null = formError && formErrorFor === inputKey
    ? { tone: 'danger', text: formError }
    : missing && (editingId || (domains[0]?.trim() && (!simple || backends[0]?.target.trim())))
      ? { tone: 'warning', text: missing }
      : null;
  /** Ob der Knopf zum Anlegen oder Speichern frei ist: dieselbe Bedingung wie bisher. */
  const submitReady = !inputError && !surfaceError && !accessError && !setup.waiting;

  /**
   * Was zu den Domains zu sagen oder zu entscheiden ist: Zertifikat und DNS. Steht in der
   * kurzen Maske und im Schritt „Domains“.
   */
  const domainNotes = (
    <>
        {surface && (
          <div className="form-note">
            <ShieldCheck size={14} />
            <span>
              {rich(
                'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Die Domain {host} bleibt deshalb in der Liste. Die Adresse lässt sich unter Allgemein ändern.',
                { url: surface.url, host: <code>{surface.host}</code> }
              )}
            </span>
          </div>
        )}

        {setup.notes}
    </>
  );

  /** Danach richtet sich nur ein Eintrag, an dem es niemand gewählt hat (`foundTls`). Einen bestehenden
   *  ändert niemand nebenbei: dort steht die Auskunft am Feld. */
  const noteAnswer = (target: string, https: boolean) => setTlsAnswers((current) => ({ ...current, [target]: https }));

  /** Eine eingefügte Adresse mit Schema sagt gleich, was das Ziel spricht. */
  function setTarget(index: number, value: string) {
    const url = SCHEME.exec(value.trim());
    if (url) {
      const https = url[1].toLowerCase() === 'https';
      setTypedTls(https ? 'insecure' : 'off');
      if (chosenTls !== null) setBackendTls(https ? (chosenTls === 'off' ? 'insecure' : chosenTls) : 'off');
    }
    setBackends(backends.map((b, i) => (i === index ? { ...b, target: url ? url[2] : value } : b)));
  }

  return (
  <Overlay onDismiss={() => !saving && onClose()}>
    <div className={simple ? 'modal' : 'modal modal-form'}>
      <div className="modal-header form-wizard-head">
        <span className="form-wizard-icon">
          <KindIcon size={22} />
        </span>
        {/* Die Überschrift nennt die gewählte Art. Sie ist die Antwort auf die
            Frage, die eine Stufe vorher gestellt wurde — stünde hier für alle
            drei dasselbe, wäre die Auswahl davor folgenlos. Beim Bearbeiten
            steht die Art des Eintrags da und nicht die eines Klicks. */}
        <div className="form-wizard-titles">
          <h2 className="modal-title">
            {t(readOnly ? TARGET_KIND_LABELS[kind] : edit ? KIND_TITLES[kind].edit : KIND_TITLES[kind].create)}
            {edit && <span className="modal-subject">{edit.service.domains[0] ?? editingId}</span>}
            {template && <span className="modal-subject">{t('Kopie von {name}', { name: template.domains[0] ?? template.id })}</span>}
          </h2>
          <p className="form-wizard-sub">{t(KIND_HEAD[kind].sub)}</p>
        </div>
        {!readOnly && <GroupPick value={scope} options={scopeOptions} onChange={setScope} />}
        <button
          type="button"
          className="modal-close"
          onClick={() => onClose()}
          disabled={saving}
          aria-label={t('Dialog schließen')}
        >
          <X size={18} />
        </button>
      </div>
      <form onSubmit={handleSubmit}>
        <div className="modal-body">
          {editingId && certNeeded && (
            <div className="alert alert-info">
              {t('Die Domains ändern sich. Dafür wird ein neues Zertifikat beantragt.')}
            </div>
          )}

          {/* Alles bleibt im Zustand des Formulars: ein Wechsel verliert
              nichts, und gespeichert wird immer der ganze Eintrag. */}
          {!simple && <FormSteps steps={steps} value={tab} onChange={setTab} />}
          <fieldset className="form-lock" disabled={readOnly}>

          {simple && (
            <div className="form-simple">
              <div className="form-group">
                <label className="form-label">{t('Domain')}</label>
                <DomainInput
                  value={domains[0] ?? ''}
                  onChange={(next) => setDomains([next])}
                  zones={zoneNames}
                  placeholder={'app.example.org'}
                  ariaLabel={t('Domain')}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="simple-target">{t('Leitet an')}</label>
                <TargetInput
                  id="simple-target"
                  value={backends[0]?.target ?? ''}
                  onChange={(next) => setTarget(0, next)}
                  suggestions={targetSuggestions}
                  onAnswer={noteAnswer}
                />
                {/* Steht eine Adresse da, sagt das Feld selbst, was mit ihr ist. */}
                {(backendTls !== 'off' || !backends[0]?.target.includes(':')) && (
                  <span className="form-hint">
                    {backendTls === 'off'
                      ? t('IP-Adresse oder Name des Dienstes, mit Port.')
                      : t('Das Ziel spricht HTTPS. Sein eigenes Zertifikat wird nicht geprüft.')}
                  </span>
                )}
              </div>
              {domainNotes}
            </div>
          )}

          {!simple && (
          <div className="form-columns">
            <div className="form-col">
              {tab === 'domains' && (<>
              {/* ── Domains ──
                  Die Gruppe steht im Kopf des Dialogs (`GroupPick`): sie ordnet
                  nur und ändert am Ziel nichts. */}
              <section className="form-section">
                <div className="form-section-head">
                  <span className="form-section-icon">
                    <Globe size={17} />
                  </span>
                  <div>
                    <div className="form-section-title">{t('Domains')}</div>
                    <div className="form-section-sub">{t('Unter welchen Adressen das Ziel erreichbar ist.')}</div>
                  </div>
                </div>

                {scopeOptions.length === 0 && (
                  <span className="form-hint">{t('Noch keine Gruppe. Gruppen legt man unter „Ziele“ an.')}</span>
                )}

                {/* Ein eigenes Feld ohne X und nicht die erste Zeile der Liste:
                    die Hauptdomain kann nicht wegfallen. */}
                <div className="form-group">
                  <label className="form-label">
                    {t('Hauptdomain')}
                    <InfoHint
                      text={t(
                        editingId
                          ? 'Nach ihr heißen Zertifikat und Ziel, und über sie prüft Strix, ob das Ziel antwortet.'
                          : 'Nach ihr heißen Zertifikat und Ziel, und über sie prüft Strix, ob das Ziel antwortet.'
                      )}
                    />
                  </label>
                  <div className="form-list-row">
                    <DomainInput
                      value={domains[0] ?? ''}
                      onChange={(next) => setDomains(domains.map((d, i) => (i === 0 ? next : d)))}
                      zones={zoneNames}
                      placeholder={'kunde.example'}
                      ariaLabel={t('Hauptdomain')}
                    />
                    {renderLockMark(domains[0] ?? '')}
                  </div>
                  {/* Nur lesend: sie benennt ACL und Backend in der Datei und
                      ändert sich nicht mehr. Gebraucht wird sie für die API und
                      beim Nachsehen in haproxy.cfg. */}
                  {editingId && (
                    <span className="form-hint">
                      {rich('Dienst-ID: {id}', { id: <code>{editingId}</code> })}
                    </span>
                  )}
                </div>

                {(!readOnly || domains.length > 1) && <div className="form-group">
                  <label className="form-label">{t('Weitere Domains')}</label>
                  {domains.length > 1 && (
                    <div className="form-list">
                      {domains.slice(1).map((domain, i) => {
                        const index = i + 1;
                        return (
                          <div className="form-list-row" key={index}>
                            <DomainInput
                              value={domain}
                              onChange={(next) => setDomains(domains.map((d, j) => (j === index ? next : d)))}
                              zones={zoneNames}
                              placeholder={'www.kunde.example'}
                              ariaLabel={t('Weitere Domain')}
                            />
                            {renderLockMark(domain)}
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              data-tooltip={t('Zeile entfernen')}
                              aria-label={t('Zeile entfernen')}
                              onClick={() => setDomains(domains.filter((_, j) => j !== index))}
                            >
                              <X size={16} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setDomains([...domains, ''])}
                    >
                      <Plus size={14} />
                      {t('Domain hinzufügen')}
                    </button>
                  </div>
                </div>}

                {domainNotes}
              </section>
              </>)}

              {tab === 'ziel' && (<>
              {/* ── Wohin ──
                  Der Abschnitt, in dem sich die drei Formulare unterscheiden. */}
              <section className="form-section">
                <div className="form-section-head">
                  <span className="form-section-icon">
                    {redirecting ? (
                      <CornerUpRight size={17} />
                    ) : balancing ? (
                      <Scale size={17} />
                    ) : (
                      <Server size={17} />
                    )}
                  </span>
                  <div>
                    <div className="form-label-row">
                      <div className="form-section-title">
                        {t(redirecting ? 'Weiterleitung' : balancing ? 'Ziele' : 'Ziel')}
                      </div>
                      {redirecting && (
                        <InfoHint
                          text={t(
                            'Pfad-Regeln, Header, Healthcheck und Verteilverfahren gehören zu einem Eintrag mit Zielen. Wer sie braucht, legt einen Reverse-Proxy oder eine Lastverteilung an.'
                          )}
                        />
                      )}
                    </div>
                    <div className="form-section-sub">
                      {t(
                        redirecting
                          ? 'Die Domains werden nicht bedient, sondern woanders hingeschickt.'
                          : balancing
                            ? 'Die Anfragen werden auf mehrere Ziele verteilt.'
                            : 'Wohin alles geht, was auf keine Pfad-Regel passt.'
                      )}
                    </div>
                  </div>
                </div>

                {redirecting ? (
                  <>
                    <div className="form-group">
                      <label className="form-label">
                        {t('Zieladresse')}
                        <InfoHint
                          text={t(
                            'Ein Zertifikat wird trotzdem ausgestellt: die Weiterleitung antwortet über HTTPS, und der Browser prüft das Zertifikat, bevor er die Antwort liest.'
                          )}
                        />
                      </label>
                      <input
                        className="form-input"
                        value={redirectTo}
                        onChange={(e) => setRedirectTo(e.target.value)}
                        placeholder={'https://example.org'}
                        autoComplete="off"
                        spellCheck={false}
                        required
                      />
                      <span className="form-hint">{t('Mit Schema.')}</span>
                    </div>

                    <div className="form-subsection">
                      <div className="form-subsection-head">
                        <div>
                          <div className="form-section-title">{t('Pfad übernehmen')}</div>
                          <div className="form-section-sub">
                            {t('Aus, und der Aufruf landet immer auf der Zieladresse selbst.')}
                          </div>
                        </div>
                        <label className="toggle-switch">
                          <input
                            type="checkbox"
                            checked={redirectKeepPath}
                            onChange={(e) => setRedirectKeepPath(e.target.checked)}
                            aria-label={t('Pfad übernehmen')}
                          />
                          <span className="toggle-slider" />
                        </label>
                      </div>
                      <div className="form-note">
                        <Info size={14} />
                        <span>
                          {redirectKeepPath
                            ? rich('{from} geht auf {to}. Für eine Domain, die umgezogen ist.', {
                                from: <code>{domains[0]?.trim() || 'domain.example'}{'/info'}</code>,
                                to: <code>{redirectTo.trim() || 'https://ziel.example'}{'/info'}</code>,
                              })
                            : rich('{from} geht auf {to}. Für eine Domain, die nur auf eine andere zeigen soll.', {
                                from: <code>{domains[0]?.trim() || 'domain.example'}{'/info'}</code>,
                                to: <code>{redirectTo.trim() || 'https://ziel.example'}</code>,
                              })}
                        </span>
                      </div>
                    </div>

                    <div className="form-subsection">
                      <div className="form-subsection-head">
                        <div>
                          <div className="form-section-title">{t('Dauerhaft (301)')}</div>
                          <div className="form-section-sub">
                            {t('Aus heißt 302: vorübergehend, und jederzeit zurücknehmbar.')}
                          </div>
                        </div>
                        <label className="toggle-switch">
                          <input
                            type="checkbox"
                            checked={redirectPermanent}
                            onChange={(e) => setRedirectPermanent(e.target.checked)}
                            aria-label={t('Dauerhaft (301)')}
                          />
                          <span className="toggle-slider" />
                        </label>
                      </div>
                      {/* Eine Folge und kein Hinweis: sie steht als Warnung da. */}
                      {redirectPermanent && (
                        <div className="alert alert-warning">
                          {t('Ein Browser merkt sich eine 301 und ruft die alte Adresse nicht mehr auf. Wer sie später ändert, erreicht damit niemanden mehr, der schon einmal hier war, bis dessen Cache abläuft.')}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                <>
                <div className="form-list">
                  <div className="form-list-head">
                    <span style={{ flex: 1 }}>{t('Adresse')}</span>
                    {/* Die Spalte gibt es nur bei der Lastverteilung: ein
                        einzelnes Ziel bekommt ohnehin alles, und ein Feld ohne
                        Frage füllt irgendwann jemand aus. */}
                    {spreading && <span style={{ width: 76 }}>{t('Gewicht')}</span>}
                    <span style={{ width: 34 }} />
                  </div>
                  {backends.map((backend, index) => (
                    <div className="form-list-row" key={index}>
                      <TargetInput
                        value={backend.target}
                        onChange={(next) => setTarget(index, next)}
                        suggestions={targetSuggestions}
                        onAnswer={noteAnswer}
                        ariaLabel={t('Adresse')}
                      />
                      {/* Leer und nicht 1 als Vorgabe: eine hingeschriebene 1
                          stünde danach in dreißig Zeilen, in denen sie vorher
                          nicht stand. Der Platzhalter sagt, was ohne Eintrag
                          gilt. */}
                      {spreading && (
                        <input
                          className="form-input"
                          style={{ width: 76, flex: '0 0 76px' }}
                          type="number"
                          min={WEIGHT_MIN}
                          max={WEIGHT_MAX}
                          value={backend.weight}
                          onChange={(e) =>
                            setBackends(
                              backends.map((b, i) =>
                                i === index ? { ...b, weight: e.target.value } : b
                              )
                            )
                          }
                          placeholder="1"
                          aria-label={t('Gewicht von Ziel {number}', { number: index + 1 })}
                        />
                      )}
                      {/* Beim Reverse-Proxy gibt es genau eine Zeile, also
                          nichts zu entfernen. Der Knopf fehlt dort ganz, statt
                          dauerhaft gesperrt dazustehen. */}
                      {balancing && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          data-tooltip={t('Zeile entfernen')}
                          aria-label={t('Zeile entfernen')}
                          disabled={backends.length === 1}
                          onClick={() => setBackends(backends.filter((_, i) => i !== index))}
                        >
                          <X size={16} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <ReserveFields
                  value={reserves}
                  onChange={setReserves}
                  field={(target, onTarget, label) => (
                    <TargetInput
                      value={target}
                      onChange={(next) => onTarget(SCHEME.exec(next.trim())?.[2] ?? next)}
                      suggestions={targetSuggestions}
                      ariaLabel={label}
                    />
                  )}
                  checked={input.healthcheck}
                  onCheck={healthcheckPossible(domainList, checkOptions.healthcheckHost) ? () => setHealthcheck({ ...healthcheck, on: true }) : null}
                />

                {balancing && (
                  <div className="strix-form-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setBackends([...backends, { ...EMPTY_SERVER }])}
                    >
                      <Plus size={14} />
                      {t('Ziel hinzufügen')}
                    </button>
                    <AddReserve value={reserves} onChange={setReserves} />
                  </div>
                )}
                <span className="form-hint">
                  {t('Adresse und Port, wie HAProxy sie erreicht, meist im privaten Netz.')}
                </span>
                {/* Der eine Weg von hier ins größere Formular. Ohne ihn wäre
                    ein zweites Ziel hinter einer laufenden Domain nur über
                    Löschen und Neuanlegen zu haben. */}
                {!balancing && !(editingId && onSwitchKind) && (
                  <div>
                    <AddReserve value={reserves} onChange={setReserves} />
                  </div>
                )}
                {!balancing && editingId && onSwitchKind && (
                  <div>
                    <div className="strix-form-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onSwitchKind('balance')}
                      >
                        <Scale size={14} />
                        {t('Auf mehrere Ziele verteilen')}
                      </button>
                      <InfoHint
                        text={t('Öffnet dasselbe Ziel im Lastverteilungs-Formular, mit Verfahren, Gewichtung und Sitzungsbindung.')}
                      />
                      <AddReserve value={reserves} onChange={setReserves} />
                    </div>
                    {/* Die Folge bleibt sichtbar: sie gilt vor dem Klick. */}
                    <span className="form-hint">{t('Nicht gespeicherte Eingaben gehen dabei verloren.')}</span>
                  </div>
                )}
                {spreading && (
                  <span className="form-hint">
                    {rich(
                      'Das Gewicht ist der Anteil eines Ziels im Verhältnis zu den anderen: 2 gegen 1 heißt doppelt so viele Anfragen. Leer heißt, dass keine {weight}-Angabe geschrieben wird und HAProxys Vorgabe gilt (alle gleich). {zero} nimmt ein Ziel aus der Verteilung, ohne seine gebundenen Sitzungen abzuwerfen: der Weg, einen Server in Ruhe herauszunehmen.',
                      { weight: <code>{'weight'}</code>, zero: <strong>0</strong> }
                    )}
                  </span>
                )}

                <div className="form-subsection">
                  <BackendTlsPick
                    value={backendTls}
                    onChange={setBackendTls}
                    verifyHost={backendVerifyHost}
                    onVerifyHostChange={setBackendVerifyHost}
                    label={balancing ? msgid('Ziele sprechen') : msgid('Ziel spricht')}
                    targets={backends.map((b) => b.target)}
                    verifyUnsupported={verifyUnsupported}
                    authorities={backendCas}
                  />
                </div>

                {/* ── Verfahren und Bindung ──
                    Erst ab dem zweiten Ziel. Bei einem gibt es
                    nichts zu verteilen und nichts zu binden; die Frage stünde
                    dort als Feld, das immer dieselbe Antwort hat. */}
                {spreading && (
                <div className="form-subsection">
                  <div className="form-group">
                    <div className="form-label-row">
                      <label className="form-label">{t('Verteilverfahren')}</label>
                      <InfoHint
                        text={
                          balance
                            ? t(BALANCE_HINTS[balance])
                            : t('Es gilt die Vorgabe dieses Reverse-Proxys, üblicherweise reihum.')
                        }
                      />
                    </div>
                    <Select
                      value={balance ?? ''}
                      onChange={(v) => setBalance(v === '' ? null : (v as HaproxyBalance))}
                      options={[
                        { value: '', label: t('Vorgabe der Konfiguration') },
                        ...HAPROXY_BALANCE.map((b) => ({ value: b, label: t(BALANCE_LABELS[b]) })),
                      ]}
                    />
                  </div>

                  <div className="form-subsection-head">
                    <div>
                      <div className="form-label-row">
                        <div className="form-section-title">{t('Sitzungsbindung')}</div>
                        {/* Die Zeile aus der Konstante und nicht abgetippt: zwei Quellen
                            für dieselbe Zeile laufen auseinander. */}
                        <InfoHint
                          text={t(
                            'Ein Besucher bleibt immer beim selben Ziel. Nötig für Anwendungen, die Anmeldungen im Arbeitsspeicher halten. Teilen sich die Ziele eine Datenbank, braucht es das nicht.',
                            { line: STICKY_BACKEND_LINE }
                          )}
                        />
                      </div>
                      <div className="form-section-sub">
                        {t(
                          sticky
                            ? 'Ein Besucher bleibt bei dem Ziel, auf dem er gelandet ist.'
                            : 'Jede Anfrage kann bei einem anderen Ziel landen.'
                        )}
                      </div>
                    </div>
                    <label className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={sticky}
                        onChange={(e) => setSticky(e.target.checked)}
                        aria-label={t('Sitzungsbindung')}
                      />
                      <span className="toggle-slider" />
                    </label>
                  </div>
                </div>
                )}

                <HealthcheckFields
                  value={healthcheck}
                  onChange={setHealthcheck}
                  mainDomain={domainList[0] ?? ''}
                  active={input.healthcheck}
                  wildcard={!healthcheckPossible(domainList)}
                  fixed={surface !== null}
                />
                </>
                )}
              </section>
              </>)}

              {tab === 'schutz' && (<>
              {/* ── Zugriff ──
                  Eine Karte mit einer Frage zuerst. Was die gewählte Antwort
                  braucht (Adressen, ein Passwort, die Auswahl der Domains),
                  steht darunter und nur dann. */}
              <section className="form-section">
                <div className="form-section-head">
                  <span className="form-section-icon">
                    <Lock size={17} />
                  </span>
                  <div>
                    <div className="form-section-title">{t('Zugriff')}</div>
                    <div className="form-section-sub">
                      {t(
                        access === 'open'
                          ? 'Jede Adresse kommt durch.'
                          : access === 'ip'
                            ? 'Nur diese Adressen kommen durch, alle anderen bekommen 403.'
                            : access === 'users'
                              ? 'Nur ausgewählte Benutzer kommen hinein, nach der Anmeldung.'
                              : 'Besucher sehen eine Passwortabfrage.'
                      )}
                    </div>
                  </div>
                </div>

                <div className="form-group">
                  <div>
                    <Segmented
                      label={t('Zugriff')}
                      value={access}
                      options={(['open', 'users', 'ip', 'password'] as const).map((mode) => ({
                        value: mode,
                        label: t(ACCESS_LABELS[mode]),
                        disabled: accessBlocked[mode],
                      }))}
                      onChange={setAccess}
                    />
                  </div>
                  {/* Warum eine Art nicht zur Wahl steht, steht sichtbar da:
                      ein Tooltip auf einem gesperrten Knopf erscheint nicht. */}

                  {!passwordPossible && (
                    <span className="form-hint">
                      {t('Die Passwortsperre braucht HAProxy 2.4 oder neuer. Hier läuft {version}.', {
                        version: shortVersion(proxyVersion ?? ''),
                      })}
                    </span>
                  )}
                </div>

                {access === 'users' && <UserPicker selected={lockUsers} onChange={setLockUsers} groups={lockGroups} onGroups={setLockGroups} />}

                {access === 'ip' && (
                  <IpAllowList
                    value={allowedIps}
                    onChange={setAllowedIps}
                    heading={false}
                    emptyHint={t('Einzelne Adressen oder Netze wie 10.0.0.0/8, je Feld eine Angabe.')}
                    ownIp={clientIp}
                  />
                )}
                {access === 'ip' && (
                  <PortalAddresses value={exceptions.portal} onChange={(portal) => setExceptions({ ...exceptions, portal })} proxy={selectedProxy} />
                )}

                {access === 'password' && (
                  <div className="form-group">
                    <label className="form-label" htmlFor="service-lock-password">
                      {t(hasStoredPassword ? 'Neues Passwort' : 'Passwort')}
                    </label>
                    <div className="form-list-row">
                      <input
                        id="service-lock-password"
                        className="form-input mono"
                        value={lockPassword}
                        onChange={(e) => setLockPassword(e.target.value)}
                        placeholder={hasStoredPassword ? t('Leer lassen: das bisherige bleibt') : ''}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        data-tooltip-pos="left"
                        data-tooltip={t('Vorschlag erzeugen')}
                        onClick={() => setLockPassword(suggestPassword())}
                        aria-label={t('Vorschlag erzeugen')}
                      >
                        <RefreshCw size={16} />
                      </button>
                    </div>
                    <span className="form-hint">
                      {hasStoredPassword
                        ? t('Ein neues Passwort meldet alle ab, die schon durchgelassen sind.')
                        : t('Mindestens {min} Zeichen. Jetzt notieren: gespeichert wird nur ein Hash.', {
                            min: LOCK_PASSWORD_MIN,
                          })}
                    </span>
                  </div>
                )}

                {/* Bei einer Domain gibt es nichts zu wählen. */}
                {access !== 'open' && lockChoices.length > 1 && (
                  <div className="form-group">
                    <label className="form-label">{t('Für welche Domains')}</label>
                    <div>
                      <Segmented
                        label={t('Für welche Domains')}
                        value={lockAll ? 'all' : 'some'}
                        options={[
                          { value: 'all', label: t('Alle Domains') },
                          { value: 'some', label: t('Nur einzelne') },
                        ]}
                        onChange={(next) => setLockAll(next === 'all')}
                      />
                    </div>
                    {!lockAll && (
                      <div className="form-list">
                        {lockChoices.map((domain) => (
                          <label className="form-list-row" key={domain}>
                            <span className="toggle-switch">
                              <input
                                type="checkbox"
                                checked={lockedDomains.includes(domain)}
                                onChange={() => toggleDomainLock(domain)}
                                aria-label={t('{domain} sperren', { domain })}
                              />
                              <span className="toggle-slider" />
                            </span>
                            <span style={{ flex: 1, minWidth: 0 }}>{domain}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>
              </>)}
            </div>

            <div className="form-col">
              {tab === 'ziel' && (<>
              {/* Bei einer Weiterleitung gibt es kein Backend, auf das eine
                  Pfad-Regel zeigen könnte. Der Abschnitt fällt deshalb weg,
                  statt gesperrt dazustehen: gesperrt läse er sich wie ein
                  fehlendes Recht und nicht wie eine Frage, die sich hier gar
                  nicht stellt. */}
              {redirecting && (
                <div className="form-note">
                  <Info size={14} />
                  <span>
                    {t('Eine Weiterleitung hat keine Pfad-Regeln und keine Header.')}
                  </span>
                </div>
              )}
              </>)}
              {tab === 'schutz' && (<>
              {access !== 'open' && (
                <LockExceptionsSection
                  signIn={access !== 'ip'}
                  value={exceptions}
                  onChange={setExceptions}
                  deniable={surface === null || exceptions.deniedPaths.length > 0}
                  proxy={selectedProxy}
                />
              )}
              {!redirecting && (access === 'users' || edit?.service.userHeaders) && (
                <UserHeadersSection value={userHeaders} onChange={setUserHeaders} signIn={access === 'users'} />
              )}
              <CountryRulePick
                value={countries}
                onChange={setCountries}
                context={countryChoice.context}
                failed={countryChoice.failed}
                onRetry={countryChoice.retry}
                text={t(countries.mode === 'allow' ? 'Besucher aus anderen Ländern bekommen 403.' : 'Besucher aus diesen Ländern bekommen 403.')}
                note={access === 'open' ? undefined : t('Gilt zusätzlich zur Sperre. Keine Ausnahme davon hebt es auf.')}
              />
              {!redirecting && (bot || botCheck) && (
                <section className="form-section">
                  <div className="form-subsection-head">
                    <div>
                      <div className="form-label-row">
                        <div className="form-section-title">
                          {t('Bot-Prüfung')} <ExperimentalBadge />
                        </div>
                        <InfoHint
                          text={t(
                            'Jeder neue Besucher löst im Browser eine kleine Rechenaufgabe, bevor er das Ziel sieht. Das hält Programme ohne JavaScript ab, auch gewollte: Apps, Schnittstellen und Suchmaschinen. Pfade ohne Prüfung und die Schwierigkeit stehen unter Schutzregeln.'
                          )}
                        />
                      </div>
                      <div className="form-section-sub">
                        {t(botCheck ? 'Neue Besucher lösen zuerst eine Aufgabe.' : 'Besucher kommen ohne Aufgabe durch.')}
                      </div>
                    </div>
                    <label className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={botCheck}
                        onChange={(e) => setBotCheck(e.target.checked)}
                        aria-label={t('Bot-Prüfung')}
                      />
                      <span className="toggle-slider" />
                    </label>
                  </div>
                </section>
              )}
              {!redirecting && (behaviour || guardExempt) && (
                <section className="form-section">
                  <div className="form-subsection-head">
                    <div>
                      <div className="form-label-row">
                        <div className="form-section-title">{t('Von der Verhaltensprüfung ausnehmen')}</div>
                        <InfoHint
                          text={t(
                            'Manche Anwendungen antworten im normalen Betrieb oft mit 404 oder 401, etwa Fotos ohne Vorschaubild. Damit niemand deshalb gesperrt wird, zählen die Fehler dieses Ziels dann nicht mit. Eine bestehende Sperre gilt auch hier.'
                          )}
                        />
                      </div>
                      <div className="form-section-sub">
                        {t(guardExempt ? 'Fehler dieses Ziels zählen nicht.' : 'Fehler dieses Ziels zählen mit, wenn die Prüfung an ist.')}
                      </div>
                    </div>
                    <label className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={guardExempt}
                        onChange={(e) => setGuardExempt(e.target.checked)}
                        aria-label={t('Von der Verhaltensprüfung ausnehmen')}
                      />
                      <span className="toggle-slider" />
                    </label>
                  </div>
                </section>
              )}
              </>)}

              {tab === 'erweitert' && !redirecting && (
                <AdvancedTab
                  routes={routes}
                  onRoutes={setRoutes}
                  headers={headers}
                  onHeaders={setHeaders}
                  headerNote={globalHeaderNote}
                  tunnel={tunnel}
                  onTunnel={setTunnel}
                  tunnelShown={tunnelShown}
                  compression={compression}
                  onCompression={setCompression}
                  rewrite={rewrite}
                  onRewrite={surface === null || rewrite.mode !== 'keep' ? setRewrite : null}
                  host={domainList[0] ?? ''}
                  target={backends[0]?.target.trim() ?? ''}
                  pathLocks={effectiveLocked.length > 0 && exceptions.openPaths.length + exceptions.deniedPaths.length > 0}
                  verifyUnsupported={verifyUnsupported}
                  authorities={backendCas}
                  sendProxy={sendProxy}
                  onSendProxy={setSendProxy}
                  clientCert={clientCert}
                  onClientCert={setClientCert}
                  surface={surface !== null}
                />
              )}
              {tab === 'erweitert' && !redirecting && (
                <CustomLinesSection
                  value={custom}
                  onChange={(next) => {
                    setCustom(next);
                    setRefused([]);
                  }}
                  refused={refused}
                  target={customTarget({ lockedDomains: effectiveLocked, deniedPaths: exceptions.deniedPaths, clientCert: input.clientCert, userHeaders: input.userHeaders })}
                />
              )}

            </div>
          </div>
          )}
          </fieldset>
        </div>
        {/* Was noch fehlt, in einer Zeile über dem Fuß: dort endet der Blick
            beim Ausfüllen, und dort sitzt der Knopf zum Weitergehen. Sie steht
            außerhalb des scrollenden Teils und ist deshalb in jedem Schritt zu
            sehen, auch wenn das Fehlende in einem anderen steht. */}
        {hint && !readOnly && (
          <div className="form-wizard-hint">
            <FormHint tone={hint.tone}>{hint.tone === 'danger' ? <ErrorNote text={hint.text} /> : hint.text}</FormHint>
          </div>
        )}
        {/* Anlegen und Speichern gehen aus jedem Schritt, sobald nichts mehr
            fehlt: Zugriff und Erweitert sind Zusätze, durch die niemand klicken
            muss. Auf die DNS-Abfrage wartet der Knopf kurz (`setup.waiting`): der
            Eintrag einer eben getippten Domain fiele beim Speichern sonst weg. */}
        {simple ? (
          <div className="modal-footer form-wizard-foot">
            <button type="button" className="btn btn-ghost" onClick={() => setSimple(false)} disabled={saving}>
              <SlidersHorizontal size={16} />
              {t('Weitere Einstellungen')}
            </button>
            <div className="form-wizard-actions">
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
                {t('Abbrechen')}
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving || setup.waiting}>
                {saving && <Loader2 size={16} className="spin" />}
                {t('Anlegen')}
              </button>
            </div>
          </div>
        ) : (
        <FormWizardFooter
          steps={steps}
          value={tab}
          onChange={setTab}
          onClose={onClose}
          saving={saving}
          submitReady={submitReady}
          submitLabel={t(editingId ? 'Speichern' : 'Anlegen')}
          readOnly={readOnly}
        />
        )}
      </form>
    </div>
  {preview && (
    <CustomPreviewDialog
      diff={preview.diff}
      warnings={preview.warnings}
      saving={saving}
      onApply={() => void send().then(() => setPreview(null))}
      onClose={() => setPreview(null)}
    />
  )}
  </Overlay>
  );
}
