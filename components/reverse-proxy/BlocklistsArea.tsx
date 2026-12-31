'use client';

import { AlertTriangle, ListX, Loader2, RefreshCw, Waypoints } from 'lucide-react';
import type { ShieldDraft } from '@/components/reverse-proxy/shieldDraft';
import { useOrigins } from '@/components/reverse-proxy/useOrigins';
import SwitchRow from '@/components/SwitchRow';
import { useNow } from '@/components/useNow';
import type { BlocklistState } from '@/lib/haproxy/blocklist-fetch';
import { BLOCKLIST_SOURCES } from '@/lib/haproxy/blocklist-sources';
import { BLOCKLIST_IDS, ORIGIN_LISTS, type BlocklistId, type OriginList } from '@/lib/haproxy/shield';
import { formatCount, formatRelative, msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import Link from '@/ui/tool/Link';
import Segmented from '@/ui/tool/Segmented';

type Mode = 'off' | 'check' | 'block';

const MODES: { value: Mode; label: string }[] = [
  { value: 'off', label: msgid('Aus') },
  { value: 'check', label: msgid('Prüfen') },
  { value: 'block', label: msgid('Sperren') },
];

const isOrigin = (id: BlocklistId): id is OriginList => (ORIGIN_LISTS as readonly BlocklistId[]).includes(id);
const ATTACKERS = BLOCKLIST_SOURCES.filter((source) => !isOrigin(source.id));
const ORIGINS = BLOCKLIST_SOURCES.filter((source) => isOrigin(source.id));

/** In der Reihenfolge der Quellen, damit Ein- und wieder Ausschalten nichts als geändert zeigt. */
function withList<T extends string>(ids: readonly T[], current: readonly T[], id: T, on: boolean): T[] {
  return ids.filter((entry) => (entry === id ? on : current.includes(entry)));
}

/** Der Reiter „Sperrlisten“: bekannte Angreifer sperren, und wer seine Herkunft verbirgt prüfen oder sperren. */
export default function BlocklistsArea({
  form,
  checkable,
  change,
  states,
  fetching,
  onFetch,
}: {
  form: ShieldDraft;
  /** Ob es die Bot-Prüfung gibt: ohne sie geht nur sperren. */
  checkable: boolean;
  change: (patch: Partial<ShieldDraft>) => void;
  states: readonly BlocklistState[];
  fetching: boolean;
  /** `null`: noch keine Liste gespeichert, also nichts zu holen. */
  onFetch: (() => void) | null;
}) {
  const { t, plural, locale } = useT();
  const now = useNow(60_000);
  const { data: origins } = useOrigins();

  const modeOf = (id: OriginList): Mode => (form.lists.includes(id) ? 'block' : form.checks.includes(id) ? 'check' : 'off');
  const setMode = (id: OriginList, mode: Mode) =>
    change({
      lists: withList(BLOCKLIST_IDS, form.lists, id, mode === 'block'),
      checks: withList(ORIGIN_LISTS, form.checks, id, mode === 'check'),
    });

  /** Stand der Datei und der Grund eines Fehlers. Ohne beides nichts. */
  function fileState(id: BlocklistId) {
    const state = states.find((entry) => entry.id === id);
    return (
      <>
        {state?.at && (
          <span className="form-hint">
            {t('{count} Einträge, geholt {when}', { count: formatCount(locale, state.entries ?? 0), when: formatRelative(locale, now, state.at) })}
          </span>
        )}
        {state?.error && <span className="form-hint is-error">{state.error}</span>}
      </>
    );
  }

  const own = origins?.you && isOrigin(origins.you.group as BlocklistId) ? (origins.you.group as OriginList) : null;
  const locksOut = own !== null && modeOf(own) === 'block';

  return (
    <div className="strix-stack">
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <ListX size={17} />
              {t('Bekannte Angreifer')}
              <InfoHint
                text={t(
                  'Strix holt die eingeschalteten Listen einmal am Tag. Dabei geht nur die Anfrage nach der Datei hinaus, nichts über Ihre Besucher. Private Netze und Adressen ohne Prüfung trifft keine Liste.'
                )}
              />
            </h2>
            <p className="card-subtitle">{t('Wer darauf steht, bekommt 403 an jedem Ziel.')}</p>
          </div>
          {onFetch && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onFetch} disabled={fetching}>
              {fetching ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
              {t('Jetzt holen')}
            </button>
          )}
        </div>
        <div className="strix-switch-list">
          {ATTACKERS.map((source) => (
            <SwitchRow
              key={source.id}
              label={t(source.label)}
              hint={t(source.text)}
              note={fileState(source.id)}
              checked={form.lists.includes(source.id)}
              onChange={(on) => change({ lists: withList(BLOCKLIST_IDS, form.lists, source.id, on) })}
            />
          ))}
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Waypoints size={17} />
              {t('VPN, Tor und Rechenzentren')}
              <InfoHint
                text={t(
                  '„Prüfen“ lässt den Browser eine kleine Rechenaufgabe lösen: Menschen kommen von selbst durch, Programme nicht. „Sperren“ antwortet mit 403. Bei VPN und Rechenzentren kommen Suchmaschinen, iCloud Privat-Relay, dieser Server und die Oberfläche von Strix immer durch.'
                )}
              />
            </h2>
            <p className="card-subtitle">{t('Woher jemand kommt, sagt noch nicht, was er will.')}</p>
          </div>
        </div>
        {locksOut && (
          <div className="alert alert-warning">
            <AlertTriangle size={16} />
            <span>
              {t('Ihre eigene Adresse {ip} steht auf dieser Liste ({list}). Ihre Websites erreichen Sie von hier dann nicht mehr, Strix schon.', {
                ip: origins!.you!.ip,
                list: t(ORIGINS.find((source) => source.id === own)!.label),
              })}
            </span>
          </div>
        )}
        {modeOf('hosting') !== 'off' && (
          <div className="alert alert-warning">
            <AlertTriangle size={16} />
            <span>
              {t('Webhooks, Überwachung und andere eigene Server kommen dann nicht mehr durch. Deren Adressen oder Pfade unter „Ausnahmen“ eintragen.')}
            </span>
          </div>
        )}
        <div className="strix-switch-list">
          {ORIGINS.map((source) => {
            const id = source.id as OriginList;
            const seen = origins && origins.scanned > 0 && !origins.missing.includes(id) ? origins.groups.find((row) => row.group === id) : null;
            return (
              <div className="strix-switch-row is-choice" key={id}>
                <span className="strix-switch-text">
                  <span className="form-label">{t(source.label)}</span>
                  <span className="form-hint">{t(source.text)}</span>
                  {seen && (
                    <Link className="form-hint origin-seen" href={`/besucher?netz=${id}`}>
                      {seen.addresses === 0
                        ? t('In den letzten 24 Stunden kam niemand von dort.')
                        : plural(
                            seen.addresses,
                            { one: 'Letzte 24 Stunden: 1 Adresse, Anfragen: {requests}', other: 'Letzte 24 Stunden: {count} Adressen, Anfragen: {requests}' },
                            { count: formatCount(locale, seen.addresses), requests: formatCount(locale, seen.requests) }
                          )}
                    </Link>
                  )}
                  {fileState(id)}
                </span>
                <Segmented
                  label={t(source.label)}
                  value={modeOf(id)}
                  options={MODES.filter((mode) => checkable || mode.value !== 'check').map((mode) => ({ ...mode, label: t(mode.label) }))}
                  onChange={(mode) => setMode(id, mode)}
                />
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
