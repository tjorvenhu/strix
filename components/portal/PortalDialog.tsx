'use client';

import { useCallback, useState, type FormEvent } from 'react';
import { DoorOpen, Globe, Save, Waypoints, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { errorText } from '@/components/errorText';
import FormDialog from '@/components/FormDialog';
import FormHint from '@/components/FormHint';
import DomainInput, { useZoneNames } from '@/components/reverse-proxy/DomainInput';
import { FormSteps, FormWizardFooter, type FormStep } from '@/components/reverse-proxy/FormWizard';
import type { ProxyRow } from '@/components/reverse-proxy/types';
import { useDomainSetup } from '@/components/reverse-proxy/useDomainSetup';
import { startRun } from '@/components/runs/runs';
import Select from '@/components/Select';
import { useToast } from '@/components/Toast';
import { useMountedLoad } from '@/components/useMountedLoad';
import { useT } from '@/lib/i18n/react';
import type { PortalOverview } from '@/lib/portal/actions';
import { normalizeDomain } from '@/lib/dns/zones';
import { validateSetupDomain } from '@/lib/setup/rules';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { msgid } from '@/lib/i18n';
import { Overlay } from '@/ui/tool/Overlay';
import { usePortalDurations } from './durations';
import PortalAccessFields, { choiceComplete, type PortalChoice } from './PortalAccessFields';

type Step = 'adresse' | 'ziele';

const STEPS: FormStep<Step>[] = [
  { key: 'adresse', label: msgid('Adresse'), next: msgid('Weiter zur Adresse'), icon: Globe },
  { key: 'ziele', label: msgid('Ziele'), next: msgid('Weiter zu den Zielen'), icon: Waypoints },
];

/**
 * Das Captive Portal einrichten oder seine Domain ändern. Beim Einrichten kommt nach der Domain gleich, was
 * darüber erreichbar sein soll: ohne das meldete sich jemand an und fände nichts.
 */
export default function PortalDialog({ portal, onStarted, onClose }: { portal: PortalOverview; onStarted: (runId: string) => void; onClose: () => void }) {
  const { apiFetch, session } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const durations = usePortalDurations();
  const zones = useZoneNames();
  const { page } = portal;
  const [domain, setDomain] = useState(page?.domain ?? '');
  const [minutes, setMinutes] = useState(String(portal.minutes));
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState<Step>('adresse');
  const [choice, setChoice] = useState<PortalChoice>({ entries: [], users: [session.userId], groups: [] });
  const [proxy, setProxy] = useState<ProxyRow | null>(null);

  const load = useCallback(async () => {
    const data = await apiFetch('/api/haproxy/services').then((res) => res.json()).catch(() => null);
    if (data?.success) setProxy((data.data as ProxyRow[])[0] ?? null);
  }, [apiFetch]);
  useMountedLoad(load);

  const name = normalizeDomain(domain);
  const changed = name !== page?.domain;
  const setup = useDomainSetup({ domains: name ? [name] : [], proxy, changed, compact: true });
  const taken = proxy?.services.find((service) => !service.portalPage && service.domains.includes(name));
  const invalid = name === '' ? null : validateSetupDomain(name);
  const problem = invalid
    ? t(invalid)
    : taken
      ? t('Unter {domain} läuft schon ein Ziel. Das Portal braucht eine eigene Domain.', { domain: name })
      : changed && name !== ''
        ? setup.problem
        : null;

  async function submit() {
    setSaving(true);
    try {
      const res = await apiFetch('/api/haproxy/portal', {
        method: page ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: name, minutes: Number(minutes), ...setup.sent, ...(page ? {} : choice) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (data.data.runId) {
        startRun({ kind: 'haproxy', id: data.data.runId, label: t('Captive Portal') });
        onStarted(data.data.runId);
      } else {
        notify({ variant: 'success', message: t('Gespeichert') });
        onStarted('');
      }
      onClose();
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Das Captive Portal ließ sich nicht speichern.')) });
    } finally {
      setSaving(false);
    }
  }

  const ready = name !== '' && !problem && (!changed || !setup.waiting);
  const address = (
    <div className="form-simple">
      <div className="form-group">
        <label className="form-label">
          {t('Domain')}
          <InfoHint text={t('Unter dieser Adresse melden sich Ihre Leute an. Sie muss von überall erreichbar sein und direkt auf diesen Server zeigen, ohne einen Proxy wie Cloudflare davor.')} />
        </label>
        <DomainInput value={domain} onChange={setDomain} zones={zones} placeholder={'vpn.example.org'} ariaLabel={t('Domain')} />
      </div>
      {changed && setup.notes}
      <div className="form-group">
        <label className="form-label" htmlFor="portalMinutes">{t('Dauer der Freischaltung')}</label>
        <Select id="portalMinutes" value={minutes} onChange={setMinutes} options={durations} />
        <span className="form-hint">{t('Solange die Seite offen ist, verlängert sie sich von selbst.')}</span>
      </div>
      <div className="alert alert-info">
        {t('Läuft sie ab, bleiben offene Verbindungen bestehen. Neue gehen erst nach einer neuen Anmeldung.')}
      </div>
    </div>
  );

  if (page) {
    return (
      <FormDialog title={t('Captive Portal bearbeiten')} icon={Save} submitLabel={t('Speichern')} busy={saving} ready={ready} onSubmit={submit} onClose={onClose}>
        {address}
        {problem && <FormHint>{problem}</FormHint>}
      </FormDialog>
    );
  }

  const nobody = !choiceComplete(choice);
  return (
    <Overlay onDismiss={() => !saving && onClose()}>
      <div className="modal modal-form">
        <div className="modal-header form-wizard-head">
          <span className="form-wizard-icon">
            <DoorOpen size={22} />
          </span>
          <div className="form-wizard-titles">
            <h2 className="modal-title">{t('Captive Portal einrichten')}</h2>
            <p className="form-wizard-sub">{t('Anmelden, dann ist der eigene Anschluss für eine Zeit freigeschaltet.')}</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} disabled={saving} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </div>
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="modal-body">
            <FormSteps steps={STEPS.map((entry) => (entry.key === 'ziele' ? { ...entry, count: choice.entries.length } : entry))} value={step} onChange={setStep} />
            {step === 'adresse' ? address : <PortalAccessFields candidates={portal.candidates} value={choice} onChange={setChoice} />}
          </div>
          {(problem || nobody) && (
            <div className="form-wizard-hint">
              <FormHint>{problem ?? t('Wählen Sie aus, wer über das Captive Portal durchkommt.')}</FormHint>
            </div>
          )}
          <FormWizardFooter
            steps={STEPS}
            value={step}
            onChange={setStep}
            onClose={onClose}
            saving={saving}
            submitReady={ready && !nobody}
            submitLabel={t('Einrichten')}
            submitIcon={<DoorOpen size={16} />}
          />
        </form>
      </div>
    </Overlay>
  );
}
