'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Globe, Loader2, Plus } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { ShellMenu } from '@/ui/shell/ShellMenu';
import { useT } from '@/lib/i18n/react';
import { scopeSlug } from '@/lib/haproxy/config';

/** Die Gruppe für den, der noch keine angelegt hat: in der Oberfläche „Standard“. */
const DEFAULT_SCOPE = 'STANDARD';

/**
 * „Ziel anlegen“. Jedes Ziel gehört in eine Gruppe, aber danach fragt der Knopf nur, wenn
 * es mehrere gibt. Fehlt jede, entsteht `DEFAULT_SCOPE` im selben Klick.
 */
export default function NewTargetButton({ groups }: { groups: { slug: string; title: string }[] }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const target = (slug: string) => `/reverse-proxy/${slug}?neu=1`;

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
      router.push(target(scopeSlug(DEFAULT_SCOPE)));
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Anlegen fehlgeschlagen'),
        message: errorText(err, t('Tyto hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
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
      <Link className="btn btn-primary" href={target(groups[0].slug)}>
        {label}
      </Link>
    );
  }
  return (
    <ShellMenu triggerClassName="btn btn-primary" trigger={label}>
      {(close) => (
        <>
          <p className="shell-menu__label">{t('In welcher Gruppe?')}</p>
          {groups.map((group) => (
            <Link key={group.slug} role="menuitem" className="shell-menu__item" href={target(group.slug)} onClick={close}>
              <Globe size={16} />
              {group.title}
            </Link>
          ))}
        </>
      )}
    </ShellMenu>
  );
}
