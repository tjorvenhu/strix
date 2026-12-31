'use client';

import { useState } from 'react';
import { FlaskConical, Loader2 } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { startRun } from '@/components/runs/runs';
import type { TrialState } from '@/lib/haproxy/provision';
import type { TrialPort } from '@/lib/haproxy/trial-ports';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';

/** Solange HAProxy zur Probe auf anderen Ports lauscht: was das heißt, und der Knopf, der es beendet. */
export default function TrialNotice({ ports }: { ports: TrialPort[] }) {
  const { apiFetch } = useApp();
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t } = useT();
  const allowed = useAllowed();
  const [busy, setBusy] = useState(false);
  if (ports.length === 0) return null;
  const https = ports.find((entry) => entry.port === 443);

  async function end() {
    setBusy(true);
    try {
      const state = await apiFetch('/api/haproxy/trial').then((res) => res.json());
      const taken = state.success ? (state.data as TrialState).busy : null;
      const ok = await confirm({
        title: t('Auf die eigentlichen Ports umstellen?'),
        message:
          taken && taken.length > 0
            ? t(
                'Auf Port {ports} lauscht gerade noch etwas anderes. Ist es ein HAProxy, das als root gestartet wurde, nehmen danach beide neue Verbindungen an, bis Sie das alte beenden. Teilt es den Port nicht, scheitert das Umstellen, und die Probe läuft weiter.',
                { ports: taken.join(', ') }
              )
            : t('HAProxy lädt neu und lauscht danach auf {ports}.', { ports: ports.map((entry) => entry.port).join(', ') }),
        confirmLabel: t('Umstellen'),
        variant: 'warning',
      });
      if (!ok) return;
      const body = await apiFetch('/api/haproxy/trial', { method: 'POST' }).then((res) => res.json());
      if (!body.success) throw new Error(body.error);
      startRun({ kind: 'haproxy', id: body.data.runId as string, label: 'HAProxy' });
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t('Umstellen nicht gestartet'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="alert alert-warning sys-block strix-flag">
      <FlaskConical size={16} />
      <div className="strix-flag-body">
        <strong>
          {t('HAProxy läuft zur Probe auf anderen Ports')}
          {https && (
            <InfoHint
              text={t('So prüfen Sie ein Ziel auf dem Server: {command}', {
                command: `curl --connect-to ::127.0.0.1:${https.trial} https://app.example.org/`,
              })}
            />
          )}
        </strong>
        <span>
          {t('Es lauscht auf {ports}. Besucher kommen so noch nicht an, und Zertifikate werden nicht erneuert.', {
            ports: ports.map(({ port, trial }) => t('{trial} statt {port}', { trial, port })).join(', '),
          })}
        </span>
      </div>
      <div className="strix-flag-actions">
        {allowed('POST /api/haproxy/trial') && (
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void end()}>
            {busy && <Loader2 size={14} className="spin" />}
            {t('Auf die eigentlichen Ports umstellen')}
          </button>
        )}
      </div>
    </div>
  );
}
