'use client';

import SwitchRow from '@/components/SwitchRow';
import type { Subjects } from '@/lib/haproxy/subjects';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import Link from '@/ui/tool/Link';
import type { ProxyRow } from './types';
import UserPicker from './UserPicker';

/**
 * „Captive-Portal-IPs“: wer sich am Captive Portal anmeldet, kommt von seinem Anschluss aus durch. An
 * den erlaubten Adressen eines Ziels, bei seinen Ausnahmen und an einer TCP-Weiterleitung dieselbe
 * Auswahl. Ohne Portal steht sie nur da, wo sie schon eingeschaltet ist.
 */
export default function PortalAddresses({
  value,
  onChange,
  proxy,
}: {
  value: Subjects | null;
  onChange: (next: Subjects | null) => void;
  proxy: ProxyRow | null;
}) {
  const { t, rich } = useT();
  const page = proxy?.services.find((service) => service.portalPage) ?? null;
  if (!page && !value) return null;
  const off = !page || page.paused;
  return (
    <div className="form-group">
      <SwitchRow
        label={
          <>
            {t('Captive-Portal-IPs')}
            <InfoHint
              text={t(
                'Wer sich am Captive Portal anmeldet, dessen Internetanschluss kommt hier für eine begrenzte Zeit durch. Gedacht für alles, was sich nicht im Browser anmelden kann: SSH, Datenbanken, Apps.'
              )}
            />
          </>
        }
        hint={t('Wer sich am Captive Portal anmeldet, kommt von seiner IP-Adresse aus durch.')}
        checked={value !== null}
        onChange={(on) => onChange(on ? { users: [], groups: [] } : null)}
      />
      {value && (
        <>
          {off && (
            <div className="alert alert-warning">
              <span>{rich('Das {page} ist aus. Darüber kommt gerade niemand durch.', { page: <Link href="/captive-portal">{t('Captive Portal')}</Link> })}</span>
            </div>
          )}
          <UserPicker
            selected={value.users}
            onChange={(users) => onChange({ ...value, users })}
            groups={value.groups}
            onGroups={(groups) => onChange({ ...value, groups })}
            note={null}
          />
          <div className="alert alert-warning">
            {t('Freigeschaltet wird der ganze Anschluss. Im Hotel, im Büro und im Mobilfunk teilen sich mehrere eine Adresse. Die Anmeldung des Dienstes selbst muss bleiben.')}
          </div>
        </>
      )}
    </div>
  );
}
