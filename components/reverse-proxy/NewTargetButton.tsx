'use client';

import { useState } from 'react';
import { Globe, Loader2, Plus } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { ShellMenu } from '@/ui/shell/ShellMenu';
import { useT } from '@/lib/i18n/react';
import { DEFAULT_SCOPE } from './types';

/**
 * „Ziel anlegen“. Jedes Ziel gehört in eine Gruppe, aber danach fragt der Knopf nur, wenn
 * es mehrere gibt. Fehlt jede, entsteht `DEFAULT_SCOPE` im selben Klick. Das Fenster öffnet die
 * Seite selbst (`onCreate`), niemand landet dafür woanders.
 */
export default function NewTargetButton({
  groups,
  onCreate,
  onGroupCreated,
}: {
  groups: { scope: string; title: string }[];
  onCreate: (scope: string) => void;
  /** Nach der ersten Gruppe: die Liste neu lesen, damit das Fenster sie kennt. */
  onGroupCreated: () => Promise<void>;
}) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [busy, setBusy] = useState(false);

  async function createFirst() {
    setBusy(true);
    try {
      const res = await apiFetch('/api/haproxy/scopes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: DEFAULT_SCOPE }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error);
      const runId = data.data.runs[0]?.runId as string;
      // Eine Gruppe sind vier Kommentarzeilen: der Lauf dauert meist unter zwei Sekunden.
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        const run = await apiFetch(`/api/haproxy/runs/${runId}`).then((r) => r.json());
        if (!run.success || run.data.status === 'running') continue;
        if (run.data.status !== 'success') throw new Error(run.data.error ?? undefined);
        break;
      }
      await onGroupCreated();
      onCreate(DEFAULT_SCOPE);
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Anlegen fehlgeschlagen'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setBusy(false);
    }
  }

  const label = (
    <>
      {busy ? <Loader2 size={16} className="spin" /> : <Plus size={16} />}
      {t('Ziel anlegen')}
    </>
  );

  if (groups.length === 0) {
    return (
      <button type="button" className="btn btn-primary" disabled={busy} onClick={createFirst}>
        {label}
      </button>
    );
  }
  if (groups.length === 1) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => onCreate(groups[0].scope)}>
        {label}
      </button>
    );
  }
  return (
    <ShellMenu triggerClassName="btn btn-primary" trigger={label}>
      {(close) => (
        <>
          <p className="shell-menu__label">{t('In welcher Gruppe?')}</p>
          {groups.map((group) => (
            <button
              key={group.scope}
              type="button"
              role="menuitem"
              className="shell-menu__item"
              onClick={() => {
                close();
                onCreate(group.scope);
              }}
            >
              <Globe size={16} />
              {group.title}
            </button>
          ))}
        </>
      )}
    </ShellMenu>
  );
}
