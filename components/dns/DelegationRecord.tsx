'use client';

import { useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import CopyField from '@/components/CopyField';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { InfoHint } from '@/ui/primitives/InfoHint';
import type { DelegationState, DelegationView } from '@/lib/dns/delegation-rules';
import type { Send } from '@/components/useSend';
import { useT } from '@/lib/i18n/react';

/** Ausgeschrieben, damit `tests/ui/css-classes.test.ts` jede Klasse findet. */
const TONE: Record<DelegationState, string> = {
  ok: 'alert alert-success',
  missing: 'alert alert-warning',
  wrong: 'alert alert-danger',
  blocked: 'alert alert-danger',
  target: 'alert alert-danger',
  unknown: 'alert alert-info',
};

/** Der fertige CNAME zum Kopieren, und ein Knopf, der nachsieht und sagt, was noch fehlt. */
export default function DelegationRecord({
  view,
  send,
  onChecked,
}: {
  view: DelegationView;
  send: Send;
  onChecked: (next: DelegationView) => void;
}) {
  const { t } = useT();
  const { notify } = useToast();
  const [checking, setChecking] = useState(false);

  async function check() {
    setChecking(true);
    try {
      onChecked(await send<DelegationView>(`/api/dns/delegations/${view.id}`, { method: 'GET' }));
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Fehlgeschlagen'), message: errorText(err, t('Der Eintrag ließ sich nicht prüfen.')) });
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="form-subsection">
      <p className="form-hint">{t('Legen Sie diesen Eintrag einmal an, dort, wo Sie {domain} verwalten.', { domain: view.domain })}</p>
      <div className="form-group">
        <span className="form-label">
          {t('Name')}
          <InfoHint text={t('Viele Anbieter hängen die Domain selbst an. Dann gehört in das Feld nur der Teil davor, meist _acme-challenge.')} />
        </span>
        <CopyField value={view.record.name} label={t('Name')} />
      </div>
      <div className="form-group">
        <span className="form-label">{t('Typ')}</span>
        <span className="form-hint mono">{view.record.type}</span>
      </div>
      <div className="form-group">
        <span className="form-label">{t('Ziel')}</span>
        <CopyField value={view.record.value} label={t('Ziel')} />
      </div>
      <div className={TONE[view.state]} role="status">{view.message}</div>
      <button type="button" className="btn btn-secondary strix-delegation-action" disabled={checking} onClick={() => void check()}>
        {checking ? <Loader2 size={16} className="spin" /> : <Search size={16} />}
        {t('Prüfen')}
      </button>
    </div>
  );
}
