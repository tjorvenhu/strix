'use client';

import { DoorOpen } from 'lucide-react';
import EntryList from '@/components/EntryList';
import { useT } from '@/lib/i18n/react';
import type { LockExceptions } from '@/lib/haproxy/lock-exceptions';
import { InfoHint } from '@/ui/primitives/InfoHint';
import PortalAddresses from './PortalAddresses';
import type { ProxyRow } from './types';

/** Wer und was an der Sperre eines Ziels vorbeikommt, und was auch dahinter zu bleibt. */
export default function LockExceptionsSection({
  signIn,
  value,
  onChange,
  deniable,
  proxy,
}: {
  /** Ob sich Besucher anmelden (Benutzer, Passwort). Sonst entscheidet ihre Adresse. */
  signIn: boolean;
  value: LockExceptions;
  onChange: (next: LockExceptions) => void;
  /** Am Ziel der Oberfläche lassen sich keine einzelnen Pfade sperren (`refuseSurfaceLockout`). */
  deniable: boolean;
  proxy: ProxyRow | null;
}) {
  const { t } = useT();
  return (
    <section className="form-section">
      <div className="form-section-head">
        <span className="form-section-icon">
          <DoorOpen size={17} />
        </span>
        <div>
          <div className="form-section-title">
            {t('Ausnahmen von der Sperre')}
            <InfoHint
              text={t(
                signIn
                  ? 'Zuerst zählt die Adresse, dann die gesperrten Pfade, dann die offenen. Wer danach übrig bleibt, meldet sich an.'
                  : 'Zuerst zählen die Adressen mit vollem Zugriff, dann die gesperrten Pfade, dann die offenen. Für alles andere gilt die Liste unter Zugriff.'
              )}
            />
          </div>
          <div className="form-section-sub">{t('Für Apps, Webhooks und Ihr eigenes Netz.')}</div>
        </div>
      </div>

      <div className="form-group">
        <div className="form-label-row">
          <span className="form-label">{t('Offene Pfade')}</span>
          <InfoHint
            text={t(
              '/health meint genau diesen Pfad, /api/* alles unter /api/. Offen sind sie für jede Methode und für WebSocket. Ein Pfad mit .., // oder %2F bleibt gesperrt.'
            )}
          />
        </div>
        <EntryList
          values={value.openPaths}
          onChange={(openPaths) => onChange({ ...value, openPaths })}
          placeholder="/api/*"
          label={(index) => t('Offener Pfad {index}', { index })}
          add={t('Pfad hinzufügen')}
          keepOne={false}
        />
      </div>

      <div className="form-group">
        <div className="form-label-row">
          <span className="form-label">{t(signIn ? 'Adressen ohne Anmeldung' : 'Adressen mit vollem Zugriff')}</span>
          <InfoHint
            text={t(
              signIn
                ? 'Von diesen IPs und Netzen kommt jeder ohne Anmeldung durch, auch auf gesperrte Pfade. Alle anderen melden sich an.'
                : 'Diese IPs und Netze kommen überall durch, auch auf gesperrte Pfade. Für den normalen Zugriff genügt die Liste unter Zugriff.'
            )}
          />
        </div>
        <EntryList
          values={value.bypassIps}
          onChange={(bypassIps) => onChange({ ...value, bypassIps })}
          placeholder="10.0.0.0/8"
          label={(index) => t(signIn ? 'Adresse ohne Anmeldung {index}' : 'Adresse mit vollem Zugriff {index}', { index })}
          add={t('Adresse hinzufügen')}
          keepOne={false}
        />
      </div>

      {/* Ohne Anmeldung gehören sie zu den erlaubten Adressen, unter „Zugriff“. */}
      {signIn && <PortalAddresses value={value.portal} onChange={(portal) => onChange({ ...value, portal })} proxy={proxy} />}

      {deniable && (
        <div className="form-group">
          <div className="form-label-row">
            <span className="form-label">{t('Gesperrte Pfade')}</span>
            <InfoHint
              text={t(
                signIn
                  ? 'Diese Pfade bekommen immer 403, auch nach der Anmeldung. Nur die Adressen ohne Anmeldung kommen durch. /admin/* meint auch /admin selbst, Groß- und Kleinschreibung zählt nicht.'
                  : 'Diese Pfade bekommen immer 403, auch von einer erlaubten Adresse. Nur die Adressen mit vollem Zugriff kommen durch. /admin/* meint auch /admin selbst, Groß- und Kleinschreibung zählt nicht.'
              )}
            />
          </div>
          <EntryList
            values={value.deniedPaths}
            onChange={(deniedPaths) => onChange({ ...value, deniedPaths })}
            placeholder="/admin/*"
            label={(index) => t('Gesperrter Pfad {index}', { index })}
            add={t('Pfad hinzufügen')}
            keepOne={false}
          />
        </div>
      )}
    </section>
  );
}
