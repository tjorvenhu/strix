'use client';

import { useCallback, useState } from 'react';
import { DoorOpen, Save } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { errorText } from '@/components/errorText';
import FormDialog from '@/components/FormDialog';
import FormHint from '@/components/FormHint';
import DomainInput, { useZoneNames } from '@/components/reverse-proxy/DomainInput';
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
import { usePortalDurations } from './durations';

/** Das Captive Portal einrichten oder seine Domain ändern: eine Domain, wie beim Anlegen eines Ziels. */
export default function PortalDialog({ portal, onStarted, onClose }: { portal: PortalOverview; onStarted: (runId: string) => void; onClose: () => void }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const durations = usePortalDurations();
  const zones = useZoneNames();
  const { page } = portal;
  const [domain, setDomain] = useState(page?.domain ?? '');
  const [minutes, setMinutes] = useState(String(portal.minutes));
  const [saving, setSaving] = useState(false);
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
        body: JSON.stringify({ domain: name, minutes: Number(minutes), ...setup.sent }),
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

  return (
    <FormDialog
      title={t(page ? 'Captive Portal bearbeiten' : 'Captive Portal einrichten')}
      icon={page ? Save : DoorOpen}
      submitLabel={t(page ? 'Speichern' : 'Einrichten')}
      busy={saving}
      ready={name !== '' && !problem && (!changed || !setup.waiting)}
      onSubmit={submit}
      onClose={onClose}
    >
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
      {problem && <FormHint>{problem}</FormHint>}
    </FormDialog>
  );
}
