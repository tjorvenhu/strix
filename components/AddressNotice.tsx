'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from './AppShell';
import { useToast } from './Toast';
import { useT } from '@/lib/i18n/react';

/**
 * Der Hinweis „Sie sind unter einer anderen Domain hier als eingetragen“.
 *
 * Passkeys hängen an der Domain und Links in Mails nennen die eingetragene Adresse: nach
 * einem Umzug von Hand merkt das sonst erst, wer sich nicht mehr anmelden kann. Nur für
 * Domains: über IP und Port kommt man mit Absicht herein, etwa wenn der Proxy steht.
 * Weggeklickt gilt für diese eine Domain in diesem Browser. Auf einem Folgeknoten stammt
 * die Adresse vom Hauptknoten und passt hier nie.
 */
const SEEN = 'strix-address-notice';

/** Ob der Browser über einen Namen hier ist und nicht über IP oder `localhost`. */
export function isDomain(hostname: string): boolean {
  return hostname.includes('.') && !hostname.endsWith('.localhost') && !/^[\d.]+$/.test(hostname);
}

export default function AddressNotice() {
  const { session } = useApp();
  const { notify, dismiss } = useToast();
  const { t } = useT();
  const router = useRouter();
  const saved = session.publicOrigin ?? null;
  const replica = session.features?.replica === true;

  useEffect(() => {
    const { origin, hostname, host } = window.location;
    if (!saved || replica || origin === saved || !isDomain(hostname)) return;
    // Hinter einem anderen Port oder ohne HTTPS bleibt die Domain dieselbe, und um die geht es.
    if (new URL(saved).hostname === hostname) return;
    const pair = `${hostname} ${saved}`;
    try {
      if (localStorage.getItem(SEEN) === pair) return;
    } catch {
      // Ohne Speicher kommt der Hinweis bei jedem Aufruf. Besser als nie.
    }
    const id = notify({
      variant: 'warning',
      title: t('Andere Adresse als eingetragen'),
      message: t(
        'Sie nutzen Strix unter {here}, eingetragen ist {saved}. Passkeys und Links in Mails gelten nur für die eingetragene Adresse.',
        { here: host, saved: new URL(saved).host }
      ),
      duration: 0,
      action: { label: t('Adresse anpassen'), onClick: () => router.push('/system') },
      onClose: () => {
        try {
          localStorage.setItem(SEEN, pair);
        } catch {
          // siehe oben
        }
      },
    });
    return () => dismiss(id);
  }, [saved, replica, notify, dismiss, router, t]);

  return null;
}
