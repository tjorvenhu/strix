'use client';

import { useRef, useState } from 'react';
import { ImageIcon, Upload } from 'lucide-react';
import { base64ToBytes, DESIGN_TEXT_LIMITS, LOGO_TYPES, type DesignLogo, type LogoFile } from '@/lib/haproxy/page-design';
import { formatNumber, msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';

type CustomLogo = Extract<DesignLogo, { kind: 'custom' }>;

/** Logo und Name einer Seite, für die Fehlerseiten und das Captive Portal. */
export default function LogoSection({
  logo,
  brand,
  branded,
  info,
  limit,
  read,
  onChange,
}: {
  logo: DesignLogo;
  /** Der Name neben dem Logo. */
  brand: string;
  /** Ob es in der Darstellung ein eigenes Aussehen gibt. */
  branded: boolean;
  info: string;
  /** Wie groß die Datei sein darf, als Satz. */
  limit: string;
  /** Prüft eine Datei und sagt selbst, was an ihr nicht geht. `null`: sie geht nicht. */
  read: (file: File) => Promise<LogoFile | null>;
  onChange: (patch: { logo?: DesignLogo; brand?: string }) => void;
}) {
  const { t, locale } = useT();
  const fileInput = useRef<HTMLInputElement>(null);
  /** Das zuletzt gewählte eigene, damit „Eigenes“ nach „Keines“ es wiederfindet. */
  const [last, setLast] = useState<CustomLogo | null>(logo.kind === 'custom' ? logo : null);

  function choose(kind: DesignLogo['kind']) {
    if (kind !== 'custom') onChange({ logo: { kind } });
    else if (last) onChange({ logo: last });
    else fileInput.current?.click();
  }

  async function pick(file: File) {
    const found = await read(file);
    if (!found) return;
    const next: CustomLogo = { kind: 'custom', ...found };
    setLast(next);
    onChange({ logo: next });
  }

  return (
    <section className="form-section">
      <div className="form-section-head">
        <span className="form-section-icon">
          <ImageIcon size={17} />
        </span>
        <div>
          <div className="form-section-title">
            {t('Logo und Name')}
            <InfoHint text={info} />
          </div>
          <div className="form-section-sub">{t('Oben auf jeder Seite.')}</div>
        </div>
      </div>

      <div className="choice-group" role="group" aria-label={t('Logo')}>
        {(
          [
            ['strix', branded ? msgid('Aus der Darstellung') : msgid('Logo von Strix')],
            ['custom', msgid('Eigenes')],
            ['none', msgid('Keines')],
          ] as const
        ).map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            className={`choice-btn${logo.kind === kind ? ' active' : ''}`}
            aria-pressed={logo.kind === kind}
            onClick={() => choose(kind)}
          >
            {t(label)}
          </button>
        ))}
      </div>

      <input
        ref={fileInput}
        type="file"
        accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void pick(file);
        }}
      />

      {logo.kind === 'custom' && (
        <div className="strix-design-field">
          <span className="form-hint">
            {t('{type}, {bytes} Bytes', { type: LOGO_TYPES[logo.mime], bytes: formatNumber(locale, base64ToBytes(logo.data)?.length ?? 0) })}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileInput.current?.click()}>
            <Upload size={14} />
            {t('Andere Datei')}
          </button>
        </div>
      )}
      <span className="form-hint">{limit}</span>

      <div className="form-group">
        <div className="form-label-row">
          <label className="form-label" htmlFor="design-brand">
            {t('Name neben dem Logo')}
          </label>
          <InfoHint text={t('Optional, etwa der Name der Firma. Steht neben dem Logo oder allein, wenn kein Logo gewählt ist.')} />
        </div>
        <input
          id="design-brand"
          className="form-input"
          value={brand}
          maxLength={DESIGN_TEXT_LIMITS.brand}
          placeholder={t('Kein Name')}
          onChange={(event) => onChange({ brand: event.target.value })}
        />
      </div>
    </section>
  );
}
