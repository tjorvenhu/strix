'use client';

import { useRef } from 'react';
import { AppWindow, RotateCcw, Upload } from 'lucide-react';
import { base64ToBytes, LOGO_TYPES, type LogoFile } from '@/lib/haproxy/page-design';
import { formatNumber } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';

/** Das Symbol im Tab der Portalseite. `shown` ist das, was gerade gilt, auch ohne eigenes. */
export default function PortalIconSection({
  own,
  shown,
  read,
  onChange,
}: {
  own: LogoFile | null;
  shown: string;
  read: (file: File) => Promise<LogoFile | null>;
  onChange: (next: LogoFile | undefined) => void;
}) {
  const { t, locale } = useT();
  const input = useRef<HTMLInputElement>(null);

  async function pick(file: File) {
    const next = await read(file);
    if (next) onChange(next);
  }

  return (
    <section className="form-section">
      <div className="form-section-head">
        <span className="form-section-icon">
          <AppWindow size={17} />
        </span>
        <div>
          <div className="form-section-title">
            {t('Symbol im Tab')}
            <InfoHint text={t('Am besten quadratisch, ein SVG oder etwa 64 × 64 Pixel. Ohne eigenes steht der Anfangsbuchstabe des Namens da, sonst das Logo.')} />
          </div>
          <div className="form-section-sub">{t('Symbol neben dem Titel im Browser-Tab.')}</div>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept=".svg,.png,.webp,image/svg+xml,image/png,image/webp"
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void pick(file);
        }}
      />
      <div className="portal-icon">
        <span className="portal-icon__tile">
          {/* eslint-disable-next-line @next/next/no-img-element -- eine Data-URI, nichts zum Verkleinern */}
          <img src={shown} alt="" width={32} height={32} />
        </span>
        <span className="form-hint">
          {own ? t('{type}, {bytes} Bytes', { type: LOGO_TYPES[own.mime], bytes: formatNumber(locale, base64ToBytes(own.data)?.length ?? 0) }) : t('Automatisch gewählt')}
        </span>
        <span className="strix-form-actions">
          {own && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(undefined)}>
              <RotateCcw size={14} />
              {t('Zurücksetzen')}
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => input.current?.click()}>
            <Upload size={14} />
            {t(own ? 'Andere Datei' : 'Datei wählen')}
          </button>
        </span>
      </div>
    </section>
  );
}
