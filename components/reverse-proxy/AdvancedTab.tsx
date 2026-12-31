'use client';

import { useState, type ReactNode } from 'react';
import { ArrowRight, Cable, ChevronDown, ExternalLink, ListPlus, Network, Plus, Route, Shrink, Trash2, Waypoints, X } from 'lucide-react';
import Select from '@/components/Select';
import { InfoHint } from '@/ui/primitives/InfoHint';
import {
  HEADER_REFERENCES,
  HEADERS_MAX,
  suggestRouteName,
  type BackendTls,
  type HeaderDirection,
  type HeaderRule,
} from '@/lib/haproxy/config';
import type { ClientCert } from '@/lib/haproxy/client-cert';
import type { SendProxy } from '@/lib/haproxy/send-proxy';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import BackendTlsPick from './BackendTlsPick';
import ClientCertSection from './ClientCertSection';
import RewriteFields, { rewriteDraft, rewriteOf, type RewriteDraft } from './RewriteFields';
import SendProxyPick from './SendProxyPick';

/**
 * Der Schritt „Erweitert" eines Ziels: Pfad-Regeln, Header, lange Verbindungen.
 *
 * Gebraucht wird davon meist nichts. Leer ist deshalb jeder Abschnitt nur eine Zeile mit
 * seinem Knopf, und eine Regel zeigt zuerst die zwei Angaben, um die es geht: welcher Pfad,
 * wohin. Was selten vorkommt, liegt je Regel hinter „Weitere Angaben".
 */

/** Ein Ziel einer Pfad-Regel. Ohne Gewicht: geschrieben würde es nicht. */
interface RouteServerRow {
  name: string;
  target: string;
}

/** Eine Pfad-Regel im Formular. `paths` und `servers` sind Listen, weil beide
 *  es in der Konfiguration auch sind. */
export interface RouteRow {
  /** Leer: der Name entsteht aus dem Pfad (`routeNames`). */
  name: string;
  paths: string[];
  servers: RouteServerRow[];
  check: boolean;
  backendTls: BackendTls;
  /** Der Name, gegen den geprüft wird, wie er im Feld steht. Leer: die Domain der Anfrage. */
  backendVerifyHost: string;
  sendProxy: SendProxy | null;
  rewrite: RewriteDraft;
}

/** Ein Header im Formular. Eine Liste für beide Richtungen: so bleibt die Zeile stehen, wenn jemand die Richtung wechselt. */
export interface HeaderRow extends HeaderRule {
  direction: HeaderDirection;
}

const EMPTY_ROUTE: RouteRow = {
  name: '',
  paths: [''],
  servers: [{ name: '', target: '' }],
  check: true,
  backendTls: 'off',
  backendVerifyHost: '',
  sendProxy: null,
  rewrite: rewriteDraft(null),
};

const REWRITE_HINT = msgid(
  'Das Ziel weiß nichts davon: Weiterleitungen, Cookies und Links, die es selbst erzeugt, nennen seinen eigenen Pfad. Viele Anwendungen haben dafür eine Einstellung wie „Base URL“.'
);

/** Die Namen, unter denen die Regeln geschrieben werden: der eingetragene, sonst einer aus dem Pfad. */
export function routeNames(routes: readonly RouteRow[]): string[] {
  const taken = new Set(routes.map((route) => route.name.trim().toLowerCase()).filter(Boolean));
  return routes.map((route) => {
    const own = route.name.trim().toLowerCase();
    if (own) return own;
    const name = suggestRouteName(route.paths[0] ?? '', taken);
    taken.add(name);
    return name;
  });
}

const DIRECTIONS: { value: HeaderDirection; label: string }[] = [
  { value: 'response', label: msgid('An den Besucher') },
  { value: 'request', label: msgid('An das Ziel') },
];

/** Der Kopf eines Abschnitts: worum es geht, rechts die eine Handlung. */
function SectionHead({ icon, title, info, text, action }: { icon: ReactNode; title: string; info?: string; text: string; action: ReactNode }) {
  return (
    <div className="extra-head">
      <span className="form-section-icon">{icon}</span>
      <div>
        <div className="form-label-row">
          <div className="form-section-title">{title}</div>
          {info && <InfoHint text={info} />}
        </div>
        <div className="form-section-sub">{text}</div>
      </div>
      {action}
    </div>
  );
}

/** Mehrere Zeilen in einer Spalte einer Regel, mit dem Weg zu einer weiteren. */
function Column({
  label,
  info,
  values,
  placeholder,
  addLabel,
  onChange,
}: {
  label: string;
  info?: string;
  values: string[];
  placeholder: string;
  addLabel: string;
  onChange: (values: string[]) => void;
}) {
  const { t } = useT();
  return (
    <div className="route-column">
      <span className="form-label">
        {label}
        {info && <InfoHint text={info} />}
      </span>
      {values.map((value, index) => (
        <div className="form-list-row" key={index}>
          <input
            className="form-input"
            value={value}
            onChange={(event) => onChange(values.map((entry, i) => (i === index ? event.target.value : entry)))}
            placeholder={placeholder}
            aria-label={label}
            autoComplete="off"
            spellCheck={false}
          />
          {values.length > 1 && (
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              data-tooltip={t('Zeile entfernen')}
              aria-label={t('Zeile entfernen')}
              onClick={() => onChange(values.filter((_, i) => i !== index))}
            >
              <X size={16} />
            </button>
          )}
        </div>
      ))}
      <button type="button" className="text-action" onClick={() => onChange([...values, ''])}>
        <Plus size={13} />
        {addLabel}
      </button>
    </div>
  );
}

function RouteCard({
  route,
  name,
  onChange,
  onRemove,
  host,
  verifyUnsupported,
  authorities,
}: {
  route: RouteRow;
  host: string;
  /** Der Name, unter dem die Regel gespeichert wird, wenn niemand einen einträgt. */
  name: string;
  onChange: (patch: Partial<RouteRow>) => void;
  onRemove: () => void;
  verifyUnsupported: string | null;
  authorities: string[];
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  // Was vom Üblichen abweicht, steht auch zugeklappt da.
  const notes = [
    route.backendTls === 'off' ? null : route.backendTls === 'insecure' ? t('HTTPS') : t('HTTPS, geprüft'),
    route.check ? null : t('Ohne Verbindungsprüfung'),
    route.sendProxy ? t('PROXY-Protokoll') : null,
    rewriteOf(route.rewrite) ? t('Pfad umgeschrieben') : null,
  ].filter((note): note is string => note !== null);

  return (
    <div className="route-card">
      <div className="route-card__main">
        <Column
          label={t('Pfad')}
          info={t('Verglichen wird der Anfang des Pfads: /app trifft auch /app/socket.')}
          values={route.paths}
          placeholder="/terminal"
          addLabel={t('Weiterer Pfad')}
          onChange={(paths) => onChange({ paths })}
        />
        <ArrowRight size={16} className="route-card__arrow" aria-hidden="true" />
        <Column
          label={t('Leitet an')}
          values={route.servers.map((server) => server.target)}
          placeholder="10.10.0.5:6002"
          addLabel={t('Weiteres Ziel')}
          onChange={(targets) =>
            onChange({
              // Entfernt wird genau eine Zeile: die Namen der übrigen bleiben an ihrem Ziel.
              servers:
                targets.length < route.servers.length
                  ? route.servers.filter((_, i) => i !== removedIndex(route.servers.map((s) => s.target), targets))
                  : targets.map((target, i) => ({ name: route.servers[i]?.name ?? '', target })),
            })
          }
        />
        <button
          type="button"
          className="btn btn-ghost btn-icon route-card__remove"
          data-tooltip={t('Regel entfernen')}
          data-tooltip-pos="left"
          aria-label={t('Regel entfernen')}
          onClick={onRemove}
        >
          <Trash2 size={16} />
        </button>
      </div>

      <div className="route-card__foot">
        <button type="button" className="text-action" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronDown size={14} className={open ? 'is-open' : undefined} />
          {t('Weitere Angaben')}
        </button>
        {!open &&
          notes.map((note) => (
            <span key={note} className="badge-status badge-neutral">
              {note}
            </span>
          ))}
      </div>

      {open && (
        <div className="route-card__more">
          <div className="form-group">
            <div className="form-label-row">
              <span className="form-label">{t('Pfad umschreiben')}</span>
              <InfoHint text={t(REWRITE_HINT)} />
            </div>
            <RewriteFields
              value={route.rewrite}
              onChange={(rewrite) => onChange({ rewrite })}
              host={host}
              target={route.servers[0]?.target.trim() ?? ''}
              suggestion={route.paths[0]?.trim() ?? ''}
            />
          </div>
          <BackendTlsPick
            value={route.backendTls}
            onChange={(value) => onChange({ backendTls: value })}
            verifyHost={route.backendVerifyHost}
            onVerifyHostChange={(value) => onChange({ backendVerifyHost: value })}
            label={msgid('Ziele dieser Regel sprechen')}
            targets={route.servers.map((s) => s.target)}
            verifyUnsupported={verifyUnsupported}
            authorities={authorities}
          />
          <div className="extra-head">
            <div>
              <div className="form-label-row">
                <span className="form-label">{t('Verbindungsprüfung')}</span>
                <InfoHint
                  text={t('Geprüft wird nur der Port, nicht die Antwort: WebSocket-Dienste antworten auf einen normalen Aufruf nicht.')}
                />
              </div>
              <div className="form-section-sub">{t('Geprüft wird nur, ob der Port antwortet.')}</div>
            </div>
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={route.check}
                onChange={(event) => onChange({ check: event.target.checked })}
                aria-label={t('Verbindungsprüfung')}
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <div className="form-group">
            <span className="form-label">{t('PROXY-Protokoll zum Ziel')}</span>
            <SendProxyPick value={route.sendProxy} onChange={(sendProxy) => onChange({ sendProxy })} />
          </div>
          <label className="form-group">
            <span className="form-label">
              {t('Name in Statistik und Log')}
              <InfoHint text={t('Ohne Angabe vergibt Strix ihn nach dem Pfad. Erlaubt sind a-z, 0-9 und _.')} />
            </span>
            <input
              className="form-input"
              value={route.name}
              onChange={(event) => onChange({ name: event.target.value })}
              placeholder={name}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        </div>
      )}
    </div>
  );
}

/** Welche Zeile fehlt, wenn genau eine entfernt wurde. */
function removedIndex(before: string[], after: string[]): number {
  const index = before.findIndex((value, i) => value !== after[i]);
  return index === -1 ? before.length - 1 : index;
}

export default function AdvancedTab({
  routes,
  onRoutes,
  headers,
  onHeaders,
  headerNote,
  tunnel,
  onTunnel,
  tunnelShown,
  compression,
  onCompression,
  rewrite,
  onRewrite,
  host,
  target,
  pathLocks,
  verifyUnsupported,
  authorities,
  sendProxy,
  onSendProxy,
  clientCert,
  onClientCert,
  surface,
}: {
  routes: RouteRow[];
  onRoutes: (routes: RouteRow[]) => void;
  headers: HeaderRow[];
  onHeaders: (headers: HeaderRow[]) => void;
  /** Was es heißt, wenn die globalen Einstellungen denselben Header schon setzen. */
  headerNote: (direction: HeaderDirection, name: string) => string;
  tunnel: boolean;
  onTunnel: (tunnel: boolean) => void;
  tunnelShown: boolean;
  compression: boolean;
  onCompression: (compression: boolean) => void;
  rewrite: RewriteDraft;
  /** `null` am Ziel der Oberfläche: dort bleibt der Pfad, wie er ist. */
  onRewrite: ((rewrite: RewriteDraft) => void) | null;
  /** Domain und Ziel für das Beispiel. */
  host: string;
  target: string;
  /** Ob einzelne Pfade offen oder gesperrt sind: dann muss man wissen, welcher Pfad gemeint ist. */
  pathLocks: boolean;
  verifyUnsupported: string | null;
  authorities: string[];
  sendProxy: SendProxy | null;
  onSendProxy: (value: SendProxy | null) => void;
  clientCert: ClientCert | null;
  onClientCert: (value: ClientCert | null) => void;
  surface: boolean;
}) {
  const { t } = useT();
  const names = routeNames(routes);
  const full = (direction: HeaderDirection) => headers.filter((row) => row.direction === direction).length >= HEADERS_MAX;
  const free = DIRECTIONS.find(({ value }) => !full(value))?.value;
  const setHeader = (index: number, patch: Partial<HeaderRow>) =>
    onHeaders(headers.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <>
      <section className="form-section">
        <SectionHead
          icon={<Waypoints size={17} />}
          title={t('Pfad-Regeln')}
          text={t('Einzelne Pfade gehen an einen anderen Dienst.')}
          action={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onRoutes([...routes, { ...EMPTY_ROUTE, paths: [''], servers: [{ name: '', target: '' }] }])}
            >
              <Plus size={14} />
              {t('Regel')}
            </button>
          }
        />
        {routes.map((route, index) => (
          <RouteCard
            key={index}
            route={route}
            name={names[index]}
            host={host}
            onChange={(patch) => onRoutes(routes.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)))}
            onRemove={() => onRoutes(routes.filter((_, i) => i !== index))}
            verifyUnsupported={verifyUnsupported}
            authorities={authorities}
          />
        ))}
      </section>

      {onRewrite && (
        <section className="form-section">
          <SectionHead
            icon={<Route size={17} />}
            title={t('Pfad umschreiben')}
            info={t(REWRITE_HINT)}
            text={t('Das Ziel bekommt einen anderen Pfad, als der Besucher aufruft.')}
            action={null}
          />
          <RewriteFields value={rewrite} onChange={onRewrite} host={host} target={target} suggestion="" />
          {routes.length > 0 && rewrite.mode !== 'keep' && (
            <span className="form-hint">{t('Gilt nicht für die Pfad-Regeln, die haben ihre eigene Angabe.')}</span>
          )}
        </section>
      )}
      {pathLocks && (rewrite.mode !== 'keep' || routes.some((route) => route.rewrite.mode !== 'keep')) && (
        <div className="alert alert-warning">
          <span>{t('Offene und gesperrte Pfade meinen den Pfad, den der Besucher aufruft, nicht den umgeschriebenen.')}</span>
        </div>
      )}

      <section className="form-section">
        <SectionHead
          icon={<ListPlus size={17} />}
          title={t('Header')}
          info={t('Der Wert kommt genau so an, wie er hier steht.')}
          text={t('Feste Angaben, die mit jeder Antwort oder Anfrage mitgehen.')}
          action={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!free}
              onClick={() => free && onHeaders([...headers, { direction: free, name: '', value: '' }])}
            >
              <Plus size={14} />
              {t('Header')}
            </button>
          }
        />
        {headers.length > 0 && (
          <div className="header-rows">
            {headers.map((row, index) => {
              const note = headerNote(row.direction, row.name);
              return (
                <div className="header-row" key={index}>
                  <Select
                    value={row.direction}
                    onChange={(direction) => setHeader(index, { direction })}
                    options={DIRECTIONS.map(({ value, label }) => ({
                      value,
                      label: t(label),
                      disabled: value !== row.direction && full(value),
                    }))}
                  />
                  <input
                    className="form-input"
                    value={row.name}
                    onChange={(event) => setHeader(index, { name: event.target.value })}
                    placeholder={row.direction === 'response' ? 'X-Frame-Options' : 'X-Api-Version'}
                    aria-label={t('Name von Header {number}', { number: index + 1 })}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <input
                    className="form-input"
                    value={row.value}
                    onChange={(event) => setHeader(index, { value: event.target.value })}
                    placeholder={row.direction === 'response' ? 'SAMEORIGIN' : '2'}
                    aria-label={t('Wert von Header {number}', { number: index + 1 })}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    data-tooltip-pos="left"
                    data-tooltip={t('Zeile entfernen')}
                    aria-label={t('Zeile entfernen')}
                    onClick={() => onHeaders(headers.filter((_, i) => i !== index))}
                  >
                    <X size={16} />
                  </button>
                  {note && <span className="form-hint">{note}</span>}
                </div>
              );
            })}
            <div className="header-links">
              {DIRECTIONS.map(({ value }) => (
                <a key={value} href={HEADER_REFERENCES[value].url} target="_blank" rel="noopener noreferrer">
                  {t(HEADER_REFERENCES[value].label)}
                  <ExternalLink size={12} />
                </a>
              ))}
            </div>
          </div>
        )}
      </section>

      <ClientCertSection value={clientCert} onChange={onClientCert} authorities={authorities} surface={surface} />

      {!surface && (
        <section className="form-section">
          <SectionHead
            icon={<Network size={17} />}
            title={t('PROXY-Protokoll zum Ziel')}
            info={t('Websites brauchen es selten: die Adresse des Besuchers steht schon in X-Forwarded-For. Manche Programme lesen sie nur aus dem PROXY-Protokoll. Eine Pfad-Regel hat ihre eigene Einstellung.')}
            text={t('Wie das Ziel die Adresse des Besuchers erfährt.')}
            action={null}
          />
          <SendProxyPick value={sendProxy} onChange={onSendProxy} />
        </section>
      )}

      <section className="form-section">
        <SectionHead
          icon={<Shrink size={17} />}
          title={t('Komprimierung')}
          info={t(
            'HAProxy packt HTML, CSS, JavaScript, JSON und SVG. Was schon gepackt ankommt, Bilder, Live-Meldungen (Server-Sent Events) und WebSocket bleiben, wie sie sind. Aus lassen, wenn das Ziel selbst packt, der Server kaum Rechenzeit frei hat oder eine Seite Geheimnisse neben Eingaben des Besuchers zeigt: aus der gepackten Größe ließen sie sich erraten (BREACH).'
          )}
          text={t(compression ? 'Textantworten kommen gepackt beim Besucher an.' : 'Antworten gehen so hinaus, wie das Ziel sie schickt.')}
          action={
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={compression}
                onChange={(event) => onCompression(event.target.checked)}
                aria-label={t('Komprimierung')}
              />
              <span className="toggle-slider" />
            </label>
          }
        />
      </section>

      {/* Hält schon die Grundkonfiguration offene Verbindungen, gibt es hier nichts einzustellen. */}
      {tunnelShown && (
        <section className="form-section">
          <SectionHead
            icon={<Cable size={17} />}
            title={t('Lange Verbindungen')}
            info={t(
              'Für WebSocket, Terminal und Live-Ansicht. Ohne sie bricht eine offene Verbindung nach etwa einer Minute ohne Daten ab.'
            )}
            text={t(
              tunnel ? 'Eine offene Verbindung bleibt bis zu einer Stunde bestehen.' : 'Es gilt die Zeit aus der Grundkonfiguration.'
            )}
            action={
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={tunnel}
                  onChange={(event) => onTunnel(event.target.checked)}
                  aria-label={t('Lange Verbindungen')}
                />
                <span className="toggle-slider" />
              </label>
            }
          />
        </section>
      )}
    </>
  );
}
