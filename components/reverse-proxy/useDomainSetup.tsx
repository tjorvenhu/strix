'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, CircleDashed, Database, Info, Loader2 } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import Select from '@/components/Select';
import { certCovers } from '@/lib/haproxy/certs';
import { needsDnsChallenge } from '@/lib/haproxy/challenge';
import { isWildcardDomain } from '@/lib/haproxy/config';
import { hookLabel } from '@/lib/haproxy/dns-credentials';
import { normalizeDomain, type DomainMatch } from '@/lib/dns/zones';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import Link from '@/ui/tool/Link';
import type { ProxyRow } from './types';

/**
 * Was zu einer Domain gehört, bevor ein Ziel darunter läuft: das Zertifikat und der DNS-Eintrag. Für
 * den Dialog eines Ziels und für die Einrichtung des Captive Portals, damit beide dasselbe prüfen,
 * zeigen und schicken.
 */

/** So lange wartet der Knopf zum Absenden auf den DNS-Anbieter. */
const DNS_PATIENCE_MS = 3_000;

/** Ausgeschrieben, damit `tests/ui/css-classes.test.ts` jede Klasse findet. */
const DNS_STATE_CLASS = {
  matches: 'strix-dns-state is-matches',
  elsewhere: 'strix-dns-state is-elsewhere',
  unresolved: 'strix-dns-state is-unresolved',
  unknown: 'strix-dns-state is-unknown',
} as const;

export interface DomainSetup {
  /** Was zu den Domains zu sagen oder zu entscheiden ist. */
  notes: ReactNode;
  /** Was der Aufruf mitschickt. */
  sent: { dnsHook: string; dnsDomains: string[] };
  /** Warum so kein Zertifikat zu bekommen ist, oder `null`. */
  problem: string | null;
  /** Die Antwort des DNS-Anbieters steht noch aus. */
  waiting: boolean;
  /** Ändert sich mit der Wahl des DNS-Anbieters. */
  key: string;
}

export function useDomainSetup({
  domains,
  proxy: selectedProxy,
  changed = true,
  compact = false,
}: {
  domains: string[];
  proxy: ProxyRow | null;
  /** Ob für diese Domains ein Zertifikat fällig wäre. Beim Bearbeiten nur, wenn sie sich geändert haben. */
  changed?: boolean;
  /** Ohne eigene Überschrift über den DNS-Einträgen, für eine kurze Maske. */
  compact?: boolean;
}): DomainSetup {
  const { t, rich } = useT();
  const { apiFetch } = useApp();
  /**
   * Welcher DNS-Anbieter die Challenge setzt. Nur nötig, wo es über DNS geht
   * (`dnsHookNeeded`): bei einer Wildcard und in einer internen Installation.
   *
   * Er ist NICHT Teil von `CreateServiceInput` und wird deshalb auch beim
   * Bearbeiten nicht vorbelegt — er steht in keiner Zeile von `haproxy.cfg`,
   * und dorthin zurückgelesen werden kann nur, was dort steht. Für die
   * Erneuerung braucht ihn ohnehin niemand mehr: Strix merkt ihn sich beim
   * ersten Antrag.
   */
  const [dnsHook, setDnsHook] = useState('');

  /* ── Wildcards und interne Installationen ──
   *
   * Der Hook wird verlangt, sobald das Zertifikat über DNS-01 ausgestellt wird
   * und eines fällig wäre — beim Anlegen immer, beim Bearbeiten nur bei
   * geänderten Domains. DNS-01 ist es bei einer Wildcard und bei jeder Domain
   * einer internen Installation (`needsDnsChallenge`, dieselbe Regel wie in der
   * Route). Die Liste kommt vom Server: es sind die Anbieter mit hinterlegtem Zugang. */
  const hasWildcard = domains.some(isWildcardDomain);
  const dnsHooks = selectedProxy?.dnsHooks ?? [];
  const certificateDue = domains.length > 0 && changed;
  /**
   * Liegt schon ein gültiges Zertifikat für alle Domains da (eine Wildcard von
   * früher, ein hochgeladenes), wird nichts beantragt: dann braucht es weder
   * einen Hook noch ein Hochladen. Dieselbe Regel wie `findCertificateFor`.
   */
  const certificatePresent =
    domains.length > 0 &&
    (selectedProxy?.presentCertificates ?? []).some((names) =>
      domains.every((domain) => names.some((pattern) => certCovers(pattern, domain)))
    );
  const uploadOnly = selectedProxy?.certificateSource === 'upload';
  /** „Nur hochladen" und nichts da: erst hochladen, dann anlegen. */
  const uploadMissing = uploadOnly && certificateDue && !certificatePresent;
  const dnsHookNeeded =
    !uploadOnly &&
    !certificatePresent &&
    needsDnsChallenge(domains, selectedProxy?.exposure ?? 'public', selectedProxy?.httpChallenge ?? false) &&
    changed;
  const dnsHookMissing = dnsHookNeeded && dnsHooks.length === 0;
  /**
   * Ohne Wildcard steht die Auswahl nur da, wenn es etwas zu wählen gibt: in
   * einer internen Installation ginge sie sonst bei jedem Ziel auf und zeigte
   * immer denselben einen Eintrag. Bei einer Wildcard bleibt sie wie bisher.
   */
  const dnsHookSelectShown = dnsHookNeeded && !dnsHookMissing && (hasWildcard || dnsHooks.length > 1);

  /**
   * Gibt es genau einen eingerichteten Hook, ist er gewählt.
   *
   * Abgeleitet und nicht in den Zustand geschrieben: die Liste kommt mit der
   * Antwort der Route, und ein Wert, den ein Effekt nachziehen müsste, wäre
   * genau einen Render lang veraltet. Wer aus mehreren wählt, überschreibt das
   * mit `dnsHook`.
   */
  const effectiveDnsHook = dnsHook || (dnsHooks.length === 1 ? dnsHooks[0] : '');

  /** „Bitte wählen" gibt es nur, wenn es etwas zu wählen gibt. Bei genau einem
   *  Hook wäre es ein zweiter Eintrag, dessen einzige Wirkung ein Fehler beim
   *  Speichern ist. */
  const hookOptions =
    dnsHooks.length === 1
      ? [{ value: dnsHooks[0], label: t(hookLabel(dnsHooks[0])) }]
      : [
          { value: '', label: t('Bitte wählen') },
          ...dnsHooks.map((hook) => ({ value: hook, label: t(hookLabel(hook)) })),
        ];


  /* ── DNS ──
   *
   * Ob eine Domain in einer Zone liegt, die hier verwaltet wird, und ob der
   * Eintrag schon steht, weiß nur der Server: der API-Token verlässt ihn nicht,
   * und der Bestand soll der ECHTE bei Cloudflare sein und nicht der, den wir
   * uns gemerkt haben.
   *
   * Gefragt wird entprellt, weil die Antwort an einem Feld hängt, in das gerade
   * jemand tippt: ohne die halbe Sekunde wäre jeder Buchstabe von `app.kunde.example`
   * eine Abfrage über zwölf Zonen. */
  const domainsKey = domains.join(',');
  const [dnsMatches, setDnsMatches] = useState<DomainMatch[]>([]);
  /** Zu welchen Domains die Antwort in `dnsMatches` gehört. Weicht er von
   *  `domainsKey` ab, läuft die Abfrage noch oder wartet auf das Entprellen. */
  const [dnsMatchesKey, setDnsMatchesKey] = useState('');
  /**
   * Für welche Domains ein Eintrag gesetzt werden soll.
   *
   * Je Domain und nicht ein Schalter für alle: ein Dienst bedient oft
   * `kunde.example` und `app.example.org`, und gemeint ist manchmal nur die zweite.
   *
   * **Ein fehlender Eintrag heißt: die Vorgabe** (`dnsChosen`). Sie ist AN:
   * der Schalter erscheint nur für Domains in einer Zone, die hier
   * eingerichtet ist, und die richtet man ein, damit genau das passiert. AUS
   * ist sie nur, wenn die Domain schon woanders auflöst (`resolvesElsewhere`,
   * meist intern). Hier steht deshalb nur, was jemand selbst gewählt hat: eine
   * Vorgabe in den Zustand zu schreiben, wenn die Antwort eintrifft, wäre einen
   * Render lang eine Zeile, deren Haken beim Speichern nicht mitzählt.
   */
  const [dnsWanted, setDnsWanted] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let live = true;
    const list = domainsKey.split(',').filter(Boolean);
    // Auch der leere Fall läuft über den Timer und nicht im Rumpf des Effekts:
    // ein `setState` dort löst eine zweite Renderrunde aus, noch bevor die
    // erste gezeichnet ist (react-hooks/set-state-in-effect).
    const timer = setTimeout(() => {
      if (list.length === 0) {
        setDnsMatches([]);
        setDnsMatchesKey('');
        return;
      }
      apiFetch(`/api/dns/match?domains=${encodeURIComponent(list.join(','))}`)
        .then((res) => res.json())
        .then((data) => {
          if (live) {
            setDnsMatches(data.success ? (data.data as DomainMatch[]) : []);
            setDnsMatchesKey(list.join(','));
          }
        })
        // Ohne Antwort bleibt der Abschnitt weg, auch der Spinner. Das Formular
        // muss auch dann bedienbar sein, wenn Cloudflare gerade nicht
        // erreichbar ist — der Reverse-Proxy hat damit nichts zu tun.
        .catch(() => {
          if (live) {
            setDnsMatches([]);
            setDnsMatchesKey(list.join(','));
          }
        });
    }, 500);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [domainsKey, apiFetch]);

  /** Die Domains, für die es hier überhaupt etwas zu entscheiden gibt. */
  const dnsRows = dnsMatches.filter((match) => match.zone !== null);
  /** Was der Abschnitt zeigt: dazu jede Domain, deren Auflösung etwas sagt. */
  const dnsShown = dnsMatches.filter((match) => match.zone !== null || match.resolution !== null);
  /**
   * Solange die Antwort nicht zu den eingetippten Domains passt, steht für jede
   * eine Zeile mit Spinner: sonst wäre der Abschnitt leer oder zeigte den Stand
   * der vorigen Eingabe, und es sähe aus, als gäbe es nichts zu prüfen.
   * Auch für eine Wildcard ohne Zone, die in der Antwort fehlt: bis dahin ist der Knopf gesperrt.
   */
  const dnsQueryKey = domainsKey.split(',').filter(Boolean).join(',');
  const dnsChecking = dnsQueryKey !== '' && dnsMatchesKey !== dnsQueryKey;
  const dnsPending = dnsChecking ? domains.map(normalizeDomain).filter(Boolean) : [];
  /** Für welche Eingabe der DNS-Anbieter zu lange braucht: dann geht es ohne ihn weiter. */
  const [dnsSlowKey, setDnsSlowKey] = useState('');
  useEffect(() => {
    if (!dnsChecking) return;
    const timer = setTimeout(() => setDnsSlowKey(dnsQueryKey), DNS_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [dnsChecking, dnsQueryKey]);
  const dnsSlow = dnsChecking && dnsSlowKey === dnsQueryKey;
  /**
   * Wer an einem Ziel etwas anderes als die Domains ändert, wartet nicht auf den DNS-Anbieter. Speichert
   * er vor dessen Antwort, setzt Strix auch keinen Eintrag, von dem nichts zu sehen war (`dnsDomains`).
   */
  const dnsBlocks = dnsChecking && !dnsSlow && changed;

  /**
   * Löst die Domain schon auf, ohne in der angebundenen Zone zu stehen, kommt
   * die Antwort von woanders, meist vom DNS-Server im eigenen Netz. Ein Eintrag
   * in der Zone machte sie dann im ganzen Internet auflösbar, und das will, wer
   * sie bewusst nur intern führt, gerade nicht. Deshalb steht der Schalter dann
   * aus und muss ausdrücklich eingeschaltet werden.
   */
  function resolvesElsewhere(match: DomainMatch): boolean {
    const verdict = match.resolution?.verdict;
    return !!match.zone && !!match.plan && !match.existing && !match.error && (verdict === 'matches' || verdict === 'elsewhere');
  }

  /** Ob der Eintrag gesetzt werden soll: was jemand gewählt hat, sonst die Vorgabe. */
  function dnsChosen(match: DomainMatch): boolean {
    return dnsWanted[match.domain] ?? !resolvesElsewhere(match);
  }

  /** Worauf die Domain gerade zeigt, in einem Satz. */
  function resolutionText(match: DomainMatch): string | null {
    const resolution = match.resolution;
    if (!resolution) return null;
    const addresses = (resolution.addresses ?? []).join(', ');
    if (resolvesElsewhere(match) && match.zone) {
      return dnsChosen(match)
        ? t('Löst schon auf ({addresses}), aber nicht über {zone}. Mit dem Eintrag ist die Domain im ganzen Internet auflösbar.', {
            addresses,
            zone: match.zone.name,
          })
        : t('Löst schon auf ({addresses}), aber nicht über {zone}, etwa über den DNS-Server Ihres Netzes. Eingeschaltet wird sie im ganzen Internet auflösbar.', {
            addresses,
            zone: match.zone.name,
          });
    }
    switch (resolution.verdict) {
      case 'matches':
        return t('Zeigt auf {addresses}, diesen Server.', { addresses });
      case 'elsewhere':
        return t('Zeigt auf {addresses}. Diese Adresse trägt der Server nicht selbst. Hinter einem Router kann das stimmen.', { addresses });
      case 'unresolved':
        return match.zone && match.plan && !match.existing && !match.error
          ? t('Löst noch nicht auf.')
          : t('Löst noch nicht auf. Der DNS-Eintrag fehlt.');
      default:
        return t('Die DNS-Abfrage ist gescheitert.');
    }
  }
  /** Was mitgeschickt wird: möglich, noch nicht vorhanden und gewählt (siehe `dnsChosen`). */
  const dnsDomains = dnsChecking
    ? [] // Die Antwort gehört noch zur vorigen Eingabe.
    : dnsRows.filter((m) => m.plan && !m.existing && !m.error && dnsChosen(m)).map((m) => m.domain);

  // Dieselbe Bedingung, die `assertIssuable` auf dem Server prüft. Hier vorweg, damit die Eingabe
  // nicht für eine Meldung weggeworfen wird, die ein Feld daneben beantwortet.
  const problem = uploadMissing
    ? t('Diese Installation stellt keine Zertifikate selbst aus. Laden Sie zuerst unter Zertifikate eins hoch, das die Domains abdeckt.')
    : !dnsHookNeeded || effectiveDnsHook
      ? null
      : dnsHooks.length > 0
        ? t('Bitte wählen Sie den DNS-Anbieter, bei dem die Domain liegt.')
        : t(
            hasWildcard
              ? 'Für eine Wildcard-Domain braucht Strix Zugang zu Ihrem DNS-Anbieter. Hinterlegen Sie ihn unter Zertifikate, Ausstellung.'
              : 'In dieser internen Installation braucht jedes Zertifikat Zugang zu Ihrem DNS-Anbieter. Hinterlegen Sie ihn unter Zertifikate, Ausstellung.'
          );

  const notes = (
    <>
        {uploadMissing && (
          <div className="alert alert-warning">
            <span>
              {rich(
                'Diese Installation stellt keine Zertifikate selbst aus, und für diese Domains liegt keins vor. Laden Sie es zuerst unter {page} hoch.',
                { page: <Link href="/reverse-proxy/zertifikate">{t('Zertifikate')}</Link> }
              )}
            </span>
          </div>
        )}
        {certificateDue && certificatePresent && (uploadOnly || needsDnsChallenge(domains, selectedProxy?.exposure ?? 'public', selectedProxy?.httpChallenge ?? false)) && (
          <p className="form-hint">{t('Ein Zertifikat für diese Domains liegt vor. Es wird keins beantragt.')}</p>
        )}

        {/* ── DNS-Anbieter ──
            Nur da, wenn das Zertifikat über DNS ausgestellt wird: bei einer
            Wildcard und in einer internen Installation. */}
        {dnsHookNeeded && (
          <div className="form-group">
            <label className="form-label">
              {t(hasWildcard ? 'DNS-Anbieter für die Wildcard' : 'Zertifikat über DNS')}
            </label>
            {dnsHookMissing ? (
              <div className="alert alert-warning">
                {t(
                  hasWildcard
                    ? 'Eine Wildcard geht nur mit Zugang zu Ihrem DNS-Anbieter. Es ist noch keiner hinterlegt.'
                    : 'Intern geht es nur mit Zugang zu Ihrem DNS-Anbieter. Es ist noch keiner hinterlegt.'
                )}{' '}
                {t('Den Zugang hinterlegen Sie einmal unter Zertifikate, Ausstellung. Er gilt auch für jede Erneuerung.')}
              </div>
            ) : (
              <>
                {dnsHookSelectShown && (
                  <Select
                    value={effectiveDnsHook}
                    onChange={setDnsHook}
                    options={hookOptions}
                  />
                )}
                {!hasWildcard && (
                  <span className="form-hint">
                    {dnsHookSelectShown
                      ? t('Interne Installation: das Zertifikat wird über DNS ausgestellt.')
                      : t('Interne Installation: ausgestellt wird über {hook}.', { hook: t(hookLabel(effectiveDnsHook)) })}
                  </span>
                )}
              </>
            )}
          </div>
        )}

        {/* ── DNS ──
            Je Domain eine Zeile: worauf sie gerade auflöst, und liegt
            sie in einer Zone, die hier eingerichtet ist, der Schalter
            für den Eintrag. Eine Wildcard ohne Zone fehlt: sie hat
            keine eigene Adresse, und es gäbe nichts zu entscheiden. */}
        {(dnsShown.length > 0 || dnsPending.length > 0) && (
          <div className="form-group form-section-part">
            {/* Ein eigener Kopf wie der des Abschnitts: die Einträge
                sind die zweite Frage dieses Schritts, nicht ein Feld
                der ersten. */}
            {!compact && <div className="form-section-head">
              <span className="form-section-icon">
                <Database size={17} />
              </span>
              <div>
                <div className="form-section-title">
                  {t('DNS-Einträge')}
                  {dnsRows.length > 0 && (
                    <InfoHint
                      text={t(
                        'Der Eintrag zeigt auf die Domain der Zone selbst, deren A-Eintrag auf diesen Server zeigt. Beim Entfernen des Ziels wird angeboten, ihn mitzunehmen.'
                      )}
                    />
                  )}
                </div>
                <div className="form-section-sub">{t('Worauf jede Domain zeigt, und ob Strix den Eintrag setzt.')}</div>
              </div>
            </div>}
            <div className="form-list strix-dns-rows">
              {dnsPending.map((domain) => (
                <div className="form-list-row" key={domain}>
                  <span className="strix-dns-state is-checking">
                    <Loader2 size={16} className="spin" />
                  </span>
                  <span className="strix-dns-text">
                    <strong>{domain}</strong>
                    <span className="form-hint">{t('DNS wird abgefragt…')}</span>
                  </span>
                </div>
              ))}
              {dnsSlow && changed && (
                <div className="alert alert-warning">
                  {t('Der DNS-Anbieter antwortet nicht. Speichern geht trotzdem, einen DNS-Eintrag setzt Strix dann nicht.')}
                </div>
              )}
              {dnsPending.length === 0 && dnsShown.map((match) => {
                const resolution = resolutionText(match);
                if (!match.zone) {
                  const verdict = match.resolution?.verdict ?? 'unknown';
                  return (
                    <div className="form-list-row" key={match.domain}>
                      <span className={DNS_STATE_CLASS[verdict]}>
                        {verdict === 'matches' ? (
                          <CircleCheck size={16} />
                        ) : verdict === 'unresolved' ? (
                          <CircleDashed size={16} />
                        ) : (
                          <CircleAlert size={16} />
                        )}
                      </span>
                      <span className="strix-dns-text">
                        <strong>{match.domain}</strong>
                        {resolution && <span className="form-hint">{resolution}</span>}
                      </span>
                    </div>
                  );
                }

                const zoneName = match.zone.name;
                // Vier Zustände, und jeder sagt etwas anderes darüber,
                // ob hier noch eine Entscheidung offen ist.
                const settled = !!match.existing?.managed;
                const foreign = !!match.existing && !match.existing.managed;
                const unreadable = !!match.error;
                const impossible = !match.plan;
                const locked = settled || foreign || unreadable || impossible;

                const fqdn = match.plan?.fqdn ?? '';
                const tooltip = settled
                  ? t('DNS-Zone {zone}: {fqdn} ist bereits als CNAME auf {zone} eingerichtet.', { zone: zoneName, fqdn })
                  : foreign
                    ? t('Dort steht ein {type}-Eintrag auf {content}. Er wird nicht angefasst.', {
                        type: match.existing?.type ?? '',
                        content: match.existing?.content ?? '',
                      })
                    : unreadable
                      ? t('Die Zone {zone} ist gerade nicht lesbar: {error}', {
                          zone: zoneName,
                          error: match.error ? t(match.error) : '',
                        })
                      : impossible
                        ? (match.blocked ? t(match.blocked) : '')
                        : match.zone.provider === 'cloudflare'
                          ? t('Legt {fqdn} als CNAME auf {zone} an, ohne Cloudflare-Proxy.', { fqdn, zone: zoneName })
                          : t('Legt {fqdn} als CNAME auf {zone} an.', { fqdn, zone: zoneName });

                // Links der Zustand als Symbol, in der Mitte die Domain und
                // ein Satz, rechts der Schalter: so liest sich jede Zeile
                // gleich, ob es etwas zu entscheiden gibt oder nicht.
                const chosen = settled || (!locked && dnsChosen(match));
                const state = settled
                  ? t('Der Eintrag steht schon in {zone}.', { zone: zoneName })
                  : foreign
                    ? t('Dort steht ein {type}-Eintrag, er bleibt.', { type: match.existing?.type ?? '' })
                    : unreadable
                      ? t('Die Zone {zone} ist nicht lesbar.', { zone: zoneName })
                      : impossible
                        ? t('Hier ist kein Eintrag möglich.')
                        : chosen
                          ? t('Wird als CNAME in {zone} angelegt.', { zone: zoneName })
                          : t('Es wird kein Eintrag angelegt.');

                return (
                  <label className="form-list-row" key={match.domain} data-tooltip={tooltip}>
                    <span className={settled ? DNS_STATE_CLASS.matches : locked ? DNS_STATE_CLASS.elsewhere : DNS_STATE_CLASS.unresolved}>
                      {settled ? <CircleCheck size={16} /> : locked ? <CircleAlert size={16} /> : <CircleDashed size={16} />}
                    </span>
                    <span className="strix-dns-text">
                      <strong>{match.domain}</strong>
                      <span className="form-hint">{[resolution, state].filter(Boolean).join(' ')}</span>
                    </span>
                    <span className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={chosen}
                        disabled={locked}
                        onChange={(e) => {
                          // Den Wert JETZT lesen, nicht in der Update-Funktion: React setzt das
                          // kontrollierte Feld nach dem Ereignis auf den alten Stand zurück, und
                          // läuft die Funktion erst danach, läse sie wieder „an“. Dann blieb der
                          // Eintrag gewählt, obwohl der Haken herausgenommen war.
                          const checked = e.target.checked;
                          setDnsWanted((current) => ({ ...current, [match.domain]: checked }));
                        }}
                        aria-label={t('DNS-Eintrag für {domain}', { domain: match.domain })}
                      />
                      <span className="toggle-slider" />
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {hasWildcard && (
          <div className="form-note">
            <Info size={14} />
            <span>
              {rich(
                'Eine Wildcard deckt genau eine Ebene ab: {one} ja, {two} nein. {apex} selbst gehört zusätzlich in die Liste.',
                {
                  one: <code>{'app.kunde.example'}</code>,
                  two: <code>{'a.b.kunde.example'}</code>,
                  apex: <code>{'kunde.example'}</code>,
                }
              )}
            </span>
          </div>
        )}
    </>
  );

  return {
    notes,
    // Was der Dialog nicht zeigt, schickt er nicht: ohne Auswahl nimmt die Route den einen eingerichteten Hook selbst.
    sent: { dnsHook: dnsHookSelectShown ? effectiveDnsHook : '', dnsDomains },
    problem,
    waiting: dnsBlocks,
    key: dnsHook,
  };
}
