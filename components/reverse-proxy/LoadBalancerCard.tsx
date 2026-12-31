'use client';

import { Network } from 'lucide-react';
import IpAllowList from '@/components/IpAllowList';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useT } from '@/lib/i18n/react';

/** Von welchen Load Balancern davor HAProxy das PROXY-Protokoll annimmt (`lib/haproxy/listeners.ts`). */
export default function LoadBalancerCard({
  value,
  onChange,
}: {
  /** `null`: von Hand eingerichtet. */
  value: string[] | null;
  onChange: (addresses: string[]) => void;
}) {
  const { t } = useT();
  return (
    <div className="card sys-block">
      <div className="card-body">
        <section className="form-section">
          <div className="form-section-head">
            <span className="form-section-icon">
              <Network size={17} />
            </span>
            <div>
              <div className="form-section-title">
                {t('Load Balancer davor')}
                <InfoHint
                  text={t(
                    'Reicht ein Load Balancer die Verbindungen nur weiter, sieht Strix von jedem Besucher dessen Adresse. Mit dem PROXY-Protokoll nennt er die echte: für Statistik, Sperren und Länder. Von allen anderen Adressen gilt es nicht, sie kommen weiter normal durch. Es gilt für Port 80 und 443, nicht für HTTP/3 und nicht für Ports von TCP-Weiterleitungen.'
                  )}
                />
              </div>
              <div className="form-section-sub">{t('Von diesen Adressen erwartet HAProxy das PROXY-Protokoll.')}</div>
            </div>
          </div>
          {value === null ? (
            <div className="alert alert-warning">
              {t('Das PROXY-Protokoll wurde von Hand eingerichtet. Es wirkt weiter, lässt sich hier aber nicht ändern.')}
            </div>
          ) : (
            <>
              <IpAllowList
                value={value}
                onChange={onChange}
                heading={false}
                emptyHint={t('Leer heißt: es steht keiner davor. Jeder Besucher kommt direkt an.')}
              />
              {value.some((entry) => entry.trim() !== '') && (
                <div className="alert alert-warning">
                  {t('Der Load Balancer muss es auf Port 80 und 443 schicken, Version 1 oder 2. Kommt von dort eine Verbindung ohne, weist HAProxy sie ab.')}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
