'use client';

import { useRef, useState } from 'react';
import { ImageIcon, Moon, Trash2, Upload } from 'lucide-react';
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
  /** Prüft eine Datei und sagt selbst, was an ihr nicht geht. `null`: sie geht nicht. `light` steht daneben, wenn es um die Fassung für dunkle Flächen geht. */
  read: (file: File, light?: CustomLogo) => Promise<LogoFile | null>;
  onChange: (patch: { logo?: DesignLogo; brand?: string }) => void;
}) {
  const { t, locale } = useT();
  const fileInput = useRef<HTMLInputElement>(null);
  const darkInput = useRef<HTMLInputElement>(null);
  /** Das zuletzt gewählte eigene, damit „Eigenes“ nach „Keines“ es wiederfindet. */
  const [last, setLast] = useState<CustomLogo | null>(logo.kind === 'custom' ? logo : null);

  function choose(kind: DesignLogo['kind']) {
    if (kind !== 'custom') onChange({ logo: { kind } });
    else if (last) onChange({ logo: last });
    else fileInput.current?.click();
  }

  function change(next: CustomLogo) {
    setLast(next);
    onChange({ logo: next });
  }

  async function pick(file: File) {
    const next = await read(file);
    if (next) change({ kind: 'custom', ...next });
  }

  async function pickDark(file: File) {
    if (logo.kind !== 'custom') return;
    const next = await read(file, logo);
    if (next) change({ ...logo, dark: next });
  }

  const size = (file: LogoFile) =>
    t('{type}, {bytes} Bytes', { type: LOGO_TYPES[file.mime], bytes: formatNumber(locale, base64ToBytes(file.data)?.length ?? 0) });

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

      {(
        [
          [fileInput, pick],
          [darkInput, pickDark],
        ] as const
      ).map(([ref, take], index) => (
        <input
          key={index}
          ref={ref}
          type="file"
          accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void take(file);
          }}
        />
      ))}

      {logo.kind === 'custom' && (
        <>
          <div className="strix-design-field">
            <span className="form-hint">{size(logo)}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileInput.current?.click()}>
              <Upload size={14} />
              {t('Andere Datei')}
            </button>
          </div>
          <div className="strix-design-field">
            <span className="form-hint">
              {logo.dark ? t('Im dunklen Modus: {file}', { file: size(logo.dark) }) : t('Im dunklen Modus steht das Logo auf einer weißen Fläche.')}
            </span>
            <span className="strix-form-actions">
              {logo.dark && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => change({ kind: 'custom', mime: logo.mime, data: logo.data })}>
                  <Trash2 size={14} />
                  {t('Entfernen')}
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => darkInput.current?.click()}>
                <Moon size={14} />
                {t(logo.dark ? 'Andere Datei' : 'Helle Fassung')}
              </button>
            </span>
          </div>
        </>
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
