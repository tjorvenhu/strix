'use client';

import { Cable, Globe } from 'lucide-react';
import UserPicker from '@/components/reverse-proxy/UserPicker';
import type { PortalCandidate } from '@/lib/portal/access';
import { useT } from '@/lib/i18n/react';

export interface PortalChoice {
  entries: string[];
  users: string[];
  groups: string[];
}

/** Ob die Auswahl vollständig ist: ohne Ziele auch, mit Zielen braucht es jemanden, der durchkommt. */
export const choiceComplete = ({ entries, users, groups }: PortalChoice): boolean => entries.length === 0 || users.length + groups.length > 0;

/** Was über das Captive Portal erreichbar wird, und für wen. Beim Einrichten und später dieselbe Auswahl. */
export default function PortalAccessFields({
  candidates,
  value,
  onChange,
}: {
  candidates: readonly PortalCandidate[];
  value: PortalChoice;
  onChange: (next: PortalChoice) => void;
}) {
  const { t } = useT();
  const websites = candidates.some((entry) => entry.kind === 'service' && value.entries.includes(entry.id));
  const opened = candidates.filter((entry) => entry.open && value.entries.includes(entry.id));
  return (
    <>
      <div className="form-group">
        <span className="form-label">{t('Was soll darüber erreichbar sein?')}</span>
        {candidates.length === 0 ? (
          <div className="alert alert-info">
            {t('Zur Auswahl stehen TCP-Weiterleitungen und gesperrte Websites. Gerade gibt es keine, die es nicht schon ist.')}
          </div>
        ) : (
          <div className="user-picker">
            {candidates.map(({ id, kind, name }) => {
              const checked = value.entries.includes(id);
              return (
                <label className="user-picker-row" key={id}>
                  <span className="user-picker-mark" aria-hidden="true">
                    {kind === 'stream' ? <Cable size={16} /> : <Globe size={16} />}
                  </span>
                  <span className="user-picker-text">
                    <span>{name}</span>
                    <span className="user-picker-mail">{t(kind === 'stream' ? 'TCP-Weiterleitung' : 'Gesperrte Website')}</span>
                  </span>
                  <span className="toggle-switch">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onChange({ ...value, entries: checked ? value.entries.filter((entry) => entry !== id) : [...value.entries, id] })}
                    />
                    <span className="toggle-slider" />
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>
      {opened.length > 0 && (
        <div className="alert alert-warning">
          {t('Bisher kommt dort jeder hinein: {names}. Danach nur noch, wer sich am Portal angemeldet hat.', { names: opened.map((entry) => entry.name).join(', ') })}
        </div>
      )}
      {websites && (
        <div className="alert alert-info">
          {t('Freigeschaltet ist der ganze Anschluss, auch andere im selben Netz. Bei Websites geht es strenger: mit der Sperre „Benutzer“ am Ziel meldet sich jeder Browser selbst an.')}
        </div>
      )}
      {value.entries.length > 0 && (
        <div className="form-group">
          <span className="form-label">{t('Für wen?')}</span>
          <UserPicker
            selected={value.users}
            onChange={(users) => onChange({ ...value, users })}
            groups={value.groups}
            onGroups={(groups) => onChange({ ...value, groups })}
            note={null}
          />
        </div>
      )}
    </>
  );
}
