'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useConfirm } from '@/components/ConfirmDialog';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import { SkeletonTable } from '@/components/Skeleton';
import { useT } from '@/lib/i18n/react';
import type { BaseConfigDiff } from '@/lib/haproxy/base-config-diff';
import type { BaseSetting } from '@/lib/haproxy/base-settings';
import BaseSettingsCard from './BaseSettingsCard';

/**
 * Die Grundkonfiguration: lädt, was in der Datei steht und was Strix heute schriebe, und übernimmt
 * Empfehlungen. Gezeigt wird alles in einer Tabelle (`BaseSettingsCard`).
 *
 * Die Grundkonfiguration entsteht nur, wenn die Datei fehlt. Neue Vorgaben
 * (etwa `limited-quic`) kommen bei einer älteren Installation deshalb nie von selbst an.
 * Was verglichen wird und was nie, steht in `lib/haproxy/base-config-diff.ts`.
 */

export interface BaseConfigRow {
  $id: string;
  name: string;
  diff: BaseConfigDiff | null;
  settings: BaseSetting[];
  error: string | null;
}

export default function BaseConfigPanel() {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t, plural, rich } = useT();

  const [row, setRow] = useState<BaseConfigRow | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  /** Was gerade übernommen wird, als IDs der Abweichungen. */
  const [applying, setApplying] = useState<readonly string[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/haproxy/base-config');
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setRow((data.data as BaseConfigRow[])[0] ?? null);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [apiFetch]);

  useMountedLoad(load);

  /* Der Link auf der Übersicht zielt auf `#grundkonfiguration`. Die Karten
     darüber laden später und schieben diese nach unten, der Sprung des Browsers
     landete dann daneben. Deshalb einmal nachgezogen, sobald der Abgleich da ist. */
  const card = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    if (!row || scrolled.current || window.location.hash !== '#grundkonfiguration') return;
    const timer = setTimeout(() => {
      scrolled.current = true;
      card.current?.scrollIntoView({ block: 'start' });
    }, 300);
    return () => clearTimeout(timer);
  }, [row]);
  usePolling(() => {
    if (applying.length === 0) void load();
  }, 60_000);

  async function apply(target: BaseConfigRow, ids: readonly string[]) {
    const ok = await confirm({
      title: t('Empfehlungen übernehmen?'),
      message: plural(ids.length, {
        one: '{count} Einstellung wird angepasst. Klappt etwas nicht, bleibt der bisherige Stand.',
        other: '{count} Einstellungen werden angepasst. Klappt etwas nicht, bleibt der bisherige Stand.',
      }),
      confirmLabel: t('Übernehmen'),
    });
    if (!ok) return;

    setApplying(ids);
    try {
      const res = await apiFetch('/api/haproxy/base-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: target.$id, ids }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || t('Der Vorgang ist fehlgeschlagen.'));

      const steps = data.data.steps as { label: string; ok: boolean; detail?: string }[];
      const failed = steps.find((step) => !step.ok);
      setRow({ ...target, diff: data.data.diff as BaseConfigDiff, settings: data.data.settings as BaseSetting[], error: null });
      notify(
        failed
          ? {
              variant: 'error',
              title: t('Grundkonfiguration'),
              message: `${t(failed.label)}: ${failed.detail ? t(failed.detail) : t('fehlgeschlagen')}`,
            }
          : {
              variant: 'success',
              title: t('Grundkonfiguration'),
              message: t('Übernommen, geprüft und HAProxy neu geladen.'),
            }
      );
    } catch (err) {
      // Die Liste könnte von vorhin sein, dann stimmt sie danach wieder.
      void load();
      notify({
        variant: 'error',
        title: t('Übernehmen fehlgeschlagen'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setApplying([]);
    }
  }

  const diff = row?.diff ?? null;

  if (!row) {
    return loadFailed ? (
      <div className="alert alert-danger">{t('Die Grundkonfiguration konnte nicht geladen werden.')}</div>
    ) : (
      <SkeletonTable columns={4} rows={10} />
    );
  }
  if (row.error || !diff) return <div className="alert alert-danger">{row.error ?? t('HAProxy ist nicht erreichbar.')}</div>;

  return (
    <div id="grundkonfiguration" ref={card}>
      <BaseSettingsCard row={row} applying={applying} onApply={(ids) => void apply(row, ids)} onSaved={setRow} />

      {diff.missingSections.length > 0 && (
        <div className="alert alert-warning sys-block">
          <span>
            {rich('Diese Teile fehlen in Ihrer Konfiguration und werden nicht verglichen: {sections}.', {
              sections: <code>{diff.missingSections.join(', ')}</code>,
            })}
          </span>
        </div>
      )}
    </div>
  );
}
