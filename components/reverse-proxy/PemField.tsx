'use client';

import { useRef } from 'react';
import { FileUp } from 'lucide-react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useT } from '@/lib/i18n/react';

/** Ein Feld für PEM: einfügen oder aus einer Datei laden. Die Datei liest der Dialog, er kennt ihre Grenze. */
export default function PemField({
  id,
  label,
  hint,
  rows,
  kind = 'CERTIFICATE',
  accept = '.pem,.crt,.cer,.txt',
  value,
  onChange,
  onFile,
  disabled,
}: {
  id: string;
  label: string;
  hint: string;
  rows: number;
  /** Was in der ersten Zeile steht, für den Platzhalter. */
  kind?: 'CERTIFICATE' | 'PRIVATE KEY' | 'X509 CRL';
  accept?: string;
  value: string;
  onChange: (value: string) => void;
  onFile: (file: File) => Promise<void>;
  disabled: boolean;
}) {
  const { t } = useT();
  const picker = useRef<HTMLInputElement>(null);

  return (
    <div className="form-group">
      <div className="form-label-row">
        <label className="form-label" htmlFor={id}>
          {label}
        </label>
        <InfoHint text={hint} />
      </div>
      <textarea
        id={id}
        className="form-textarea mono"
        rows={rows}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={`-----BEGIN ${kind}-----`}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
      />
      <div className="strix-form-actions">
        <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => picker.current?.click()}>
          <FileUp size={14} />
          {t('Aus Datei laden')}
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        accept={accept}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Sonst meldet der Browser keine Änderung, wenn dieselbe Datei noch einmal gewählt wird.
          event.target.value = '';
          if (file) void onFile(file);
        }}
      />
    </div>
  );
}
