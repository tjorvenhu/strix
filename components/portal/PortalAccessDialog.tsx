'use client';

import { useState } from 'react';
import { Waypoints } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { errorText } from '@/components/errorText';
import FormDialog from '@/components/FormDialog';
import { startRun } from '@/components/runs/runs';
import { useToast } from '@/components/Toast';
import type { PortalCandidate } from '@/lib/portal/access';
import { useT } from '@/lib/i18n/react';
import PortalAccessFields, { choiceComplete, type PortalChoice } from './PortalAccessFields';

/** Weitere Ziele über das Captive Portal erreichbar machen, mehrere auf einmal. */
export default function PortalAccessDialog({ candidates, onClose }: { candidates: PortalCandidate[]; onClose: () => void }) {
  const { apiFetch, session } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [choice, setChoice] = useState<PortalChoice>({ entries: [], users: [session.userId], groups: [] });
  const [saving, setSaving] = useState(false);

  async function submit() {
    setSaving(true);
    try {
      const res = await apiFetch('/api/haproxy/portal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(choice),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      for (const id of (data.data.accessRunIds ?? []) as string[]) startRun({ kind: 'haproxy', id, label: t('Captive Portal') });
      onClose();
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Das Captive Portal ließ sich nicht speichern.')) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog
      title={t('Ziele auswählen')}
      icon={Waypoints}
      submitLabel={t('Speichern')}
      busy={saving}
      ready={choice.entries.length > 0 && choiceComplete(choice)}
      onSubmit={submit}
      onClose={onClose}
    >
      <PortalAccessFields candidates={candidates} value={choice} onChange={setChoice} />
    </FormDialog>
  );
}
