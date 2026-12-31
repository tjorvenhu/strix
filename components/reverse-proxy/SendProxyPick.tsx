'use client';

import Select from '@/components/Select';
import type { SendProxy } from '@/lib/haproxy/send-proxy';
import { useT } from '@/lib/i18n/react';

/** Ob ein Ziel das PROXY-Protokoll bekommt (`lib/haproxy/send-proxy.ts`). Die Überschrift bringt der Aufrufer mit. */
export default function SendProxyPick({ value, onChange }: { value: SendProxy | null; onChange: (value: SendProxy | null) => void }) {
  const { t } = useT();
  return (
    <>
      <Select<string>
        value={value ?? ''}
        onChange={(next) => onChange(next === '' ? null : (next as SendProxy))}
        options={[
          { value: '', label: t('Aus') },
          { value: 'v2', label: t('Version 2'), hint: t('Üblich, etwa bei nginx, Traefik und Postfix') },
          { value: 'v1', label: t('Version 1'), hint: t('Als Text, für ältere Programme') },
        ]}
      />
      {value && <div className="alert alert-warning">{t('Das Ziel muss das PROXY-Protokoll erwarten. Sonst beantwortet es keine Anfrage mehr.')}</div>}
    </>
  );
}
