'use client';

import { useState } from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { HEALTHCHECK_DEFAULTS, readHealthcheckInput } from '@/lib/haproxy/healthcheck';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';

/** Der Healthcheck im Formular. Leere Felder heißen: das Übliche. */
export interface HealthcheckDraft {
  on: boolean;
  path: string;
  host: string;
  status: string;
}

/** Die Angaben, wie sie geschickt werden. */
export function healthcheckOptions({ path, host, status }: HealthcheckDraft, mainDomain: string | undefined) {
  return readHealthcheckInput({ healthcheckPath: path, healthcheckHost: host, healthcheckStatus: status }, mainDomain);
}

/** Der Schalter, was HAProxy dabei tut, und aufgeklappt Pfad, Host und Statuscodes. */
export default function HealthcheckFields({
  value,
  onChange,
  mainDomain,
  active,
  wildcard,
  fixed,
}: {
  value: HealthcheckDraft;
  onChange: (next: HealthcheckDraft) => void;
  mainDomain: string;
  /** Ob damit wirklich geprüft wird: unter einer Wildcard erst mit eigenem Host. */
  active: boolean;
  wildcard: boolean;
  /** Am Ziel der Oberfläche bleibt es beim Üblichen (`refuseSurfaceOptions`). */
  fixed: boolean;
}) {
  const { t, rich } = useT();
  const options = { ...HEALTHCHECK_DEFAULTS, ...healthcheckOptions(value, mainDomain) };
  // Immer zu, auch mit eigenen Angaben: welche gelten, sagt der Satz darüber.
  const [open, setOpen] = useState(false);
  const possible = !wildcard || value.host.trim() !== '';
  // Unter einer Wildcard stehen die Felder immer da: erst mit einem Host gibt es etwas einzuschalten.
  const shown = !fixed && (wildcard || (active && open));
  const field = (key: 'path' | 'host' | 'status', label: string, placeholder: string, info?: string) => (
    <label className="form-group">
      <span className="form-label">
        {label}
        {info && <InfoHint text={info} />}
      </span>
      <input
        className="form-input"
        value={value[key]}
        onChange={(event) => onChange({ ...value, [key]: event.target.value })}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
      />
    </label>
  );

  return (
    <div className="form-subsection">
      <div className="form-subsection-head">
        <div>
          <div className="form-section-title">{t('Healthcheck')}</div>
          <div className="form-section-sub">{t('HAProxy prüft die Ziele und nimmt ein totes aus dem Betrieb.')}</div>
        </div>
        {/* `label` und nicht `span`: das eigentliche Kästchen ist unsichtbar, und nur ein Label
            reicht den Klick auf den Slider weiter. */}
        <label className="toggle-switch">
          <input
            type="checkbox"
            checked={active}
            onChange={(event) => onChange({ ...value, on: event.target.checked })}
            disabled={!possible}
            aria-label={t('Healthcheck')}
          />
          <span className="toggle-slider" />
        </label>
      </div>
      {!possible && (
        <div className="form-note">
          <Info size={14} />
          <span>
            {rich('Aus, weil die Hauptdomain eine Wildcard ist: {domain} lässt sich nicht aufrufen. Mit einem Host geht es.', {
              domain: <code>{mainDomain}</code>,
            })}
          </span>
        </div>
      )}
      {active && (
        <div className="form-note">
          <Info size={14} />
          <span>
            {rich('Gefragt wird {path} mit dem Host {host}. Antwortet ein Ziel nicht mit {status}, nimmt HAProxy es aus dem Betrieb.', {
              path: <code>{options.healthcheckPath}</code>,
              host: <code>{options.healthcheckHost ?? (mainDomain || t('Hauptdomain'))}</code>,
              status: <code>{options.healthcheckStatus}</code>,
            })}
          </span>
        </div>
      )}
      {active && !fixed && !wildcard && (
        <button type="button" className="text-action" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronDown size={14} className={open ? 'is-open' : undefined} />
          {t('Pfad, Host und Statuscodes')}
        </button>
      )}
      {shown && (
        <>
          <div className="form-row">
            {field(
              'path',
              t('Pfad'),
              HEALTHCHECK_DEFAULTS.healthcheckPath,
              t('So, wie ihn das Ziel kennt. Eine Umschreibung gilt für den Healthcheck nicht.')
            )}
            {field(
              'host',
              t('Host'),
              wildcard ? 'app.example.org' : mainDomain || 'app.example.org',
              t('Der Name, mit dem HAProxy anfragt. Leer heißt: die Hauptdomain. Manche Anwendungen antworten nur unter einem bestimmten.')
            )}
          </div>
          {field(
            'status',
            t('Erwartete Statuscodes'),
            HEALTHCHECK_DEFAULTS.healthcheckStatus,
            t('Codes und Bereiche mit Komma, etwa 200-399,401. Üblich ist alles unter 500: viele Anwendungen antworten ohne Anmeldung mit 401, 403 oder 404 und laufen trotzdem.')
          )}
        </>
      )}
    </div>
  );
}
