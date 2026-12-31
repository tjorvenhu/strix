'use client';

import { DESIGN_TEXT_LIMITS } from '@/lib/haproxy/page-design';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';

/** Die Zeile am Fuß einer Seite, für die Fehlerseiten und das Captive Portal. */
export default function FooterField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { t } = useT();
  return (
    <div className="form-group">
      <div className="form-label-row">
        <label className="form-label" htmlFor="design-footer">
          {t('Fußzeile')}
        </label>
        <InfoHint text={t('Optional, auf jeder Seite unten, etwa ein Kontakt. Ein Link wird daraus nicht: die Seite zeigt den Text, wie er hier steht.')} />
      </div>
      <input
        id="design-footer"
        className="form-input"
        value={value}
        maxLength={DESIGN_TEXT_LIMITS.footer}
        placeholder={t('Keine Fußzeile')}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
