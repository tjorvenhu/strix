'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Pencil, Save, ShieldCheck } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import ErrorNote from '@/components/ErrorNote';
import IpAllowList from '@/components/IpAllowList';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { startRun, subscribeRunFinished } from '@/components/runs/runs';
import { useMountedLoad } from '@/components/useMountedLoad';
import { ownsDomain, toCreateInput, validateAllowedIps, type HaproxyService } from '@/lib/haproxy/config';
import { NO_EXCEPTIONS } from '@/lib/haproxy/lock-exceptions';
import { refuseSurfaceLockout, surfaceLocked, type SurfaceTarget } from '@/lib/haproxy/protected';
import { targetHref } from '@/lib/haproxy/target-links';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import type { ProxyRow } from './types';

interface Current {
  proxy: ProxyRow;
  service: HaproxyService;
  surface: SurfaceTarget;
}

/**
 * Wer die Oberfläche von Strix aufrufen darf.
 *
 * Ihr Ziel steht unter „Ziele“ nicht (`isSurface`), und wer es sperren will, sucht
 * hier. Es ist keine zweite Einstellung: gelesen und geschrieben wird dieselbe
 * Sperre wie im Dialog des Ziels, über dieselbe Route. Eine Sperre auf Benutzer
 * oder mit Passwort zeigt die Karte nur und führt zum Dialog.
 *
 * Ohne Adresse von Strix gibt es kein Ziel und damit nichts zu sperren.
 */
export default function SurfaceAccessCard() {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();

  const [current, setCurrent] = useState<Current | null>(null);
  const [error, setError] = useState('');
  /** Die Eingabe. `null`, solange niemand etwas geändert hat. */
  const [draft, setDraft] = useState<{ restricted: boolean; addresses: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch('/api/haproxy/services').then((res) => res.json());
      if (!data.success) throw new Error(data.error);
      const proxy = (data.data as ProxyRow[])[0];
      const surface = proxy?.surface ?? null;
      const service = proxy?.services.find((entry) => entry.id === surface?.serviceId);
      setCurrent(proxy && surface && service ? { proxy, surface, service } : null);
      setError('');
    } catch {
      setError(t('Wer Strix aufrufen darf, ließ sich nicht laden.'));
    }
  }, [apiFetch, t]);
  useMountedLoad(load);

  // Erst nachladen, dann die Eingabe verwerfen: sonst stünde kurz der alte Stand da.
  // Ist der Vorgang gescheitert, bleibt sie, damit man sie berichtigen kann.
  useEffect(
    () =>
      subscribeRunFinished((run) => {
        if (run.kind !== 'haproxy') return;
        void (async () => {
          const own = run.id === runId;
          const result = own
            ? await apiFetch(`/api/haproxy/runs/${run.id}`).then((res) => res.json()).catch(() => null)
            : null;
          await load();
          if (!own) return;
          setRunId(null);
          if (result?.data?.status === 'success') setDraft(null);
        })();
      }),
    [apiFetch, load, runId]
  );

  if (error) return <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>;
  if (!current) return null;

  const { proxy, service, surface } = current;
  const locked = surfaceLocked(surface, service.lockedDomains);
  const otherLock = locked && (service.userLock || service.passwordLock);
  const base = {
    restricted: locked,
    addresses: service.allowedIps.length > 0 ? service.allowedIps : proxy.clientIp ? [proxy.clientIp] : [],
  };
  const value = draft ?? base;
  const addresses = value.addresses.map((entry) => entry.trim()).filter(Boolean);
  const busy = saving || runId !== null;
  /** Eine Sperre von vor 0.13.1: sie trifft API und MCP noch mit, bis das Ziel neu geschrieben ist. */
  const outdated = locked && !otherLock && !service.apiOpen;

  // Nur die Domain von Strix: trägt das Ziel weitere, bleibt deren Sperre, wie sie ist.
  const own = service.domains.filter((domain) => ownsDomain([domain], surface.host));
  const others = service.lockedDomains.filter((domain) => !ownsDomain([domain], surface.host));
  const lockedDomains = value.restricted ? [...others, ...own] : others;

  const problem = value.restricted
    ? (validateAllowedIps(addresses) ??
      refuseSurfaceLockout(surface, service.id, { lockedDomains, passwordLock: null, allowedIps: addresses }, proxy.clientIp))
    : null;

  async function save() {
    setSaving(true);
    try {
      const res = await apiFetch(`/api/haproxy/services/${encodeURIComponent(service.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverId: proxy.$id,
          ...toCreateInput(service),
          lockedDomains,
          ...(value.restricted ? { allowedIps: addresses } : {}),
          // Ohne Anmeldung an diesem Ziel gibt es davon keine Ausnahmen.
          ...(value.restricted || lockedDomains.length === 0 ? NO_EXCEPTIONS : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('Der Vorgang ist fehlgeschlagen.'));
      setRunId(data.data.runId);
      startRun({ kind: 'haproxy', id: data.data.runId, label: t('Zugriff auf Strix') });
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Speichern fehlgeschlagen'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <ShieldCheck size={17} />
            {t('Zugriff auf Strix')}
            <InfoHint
              text={t(
                'Gilt für {host}. Alle anderen Adressen bekommen 403. Ausgenommen sind API und MCP: von wo ein Key gilt, stellen Sie am Key ein. Der direkte Port von Strix ist nicht betroffen.',
                { host: surface.host }
              )}
            />
          </h2>
          <p className="card-subtitle">{t('Wer diese Oberfläche aufrufen darf.')}</p>
        </div>
        <span className={`badge-status ${locked ? 'badge-success' : 'badge-warning'}`}>
          <span className="dot" />
          {!locked
            ? t('Für alle offen')
            : service.userLock
              ? t('Nur ausgewählte Benutzer')
              : service.passwordLock
                ? t('Mit Passwort')
                : t('Nur bestimmte Adressen')}
        </span>
      </div>

      <div className="card-body">
        {otherLock || !service.editable || !service.scope ? (
          <div>
            <Link className="btn btn-secondary" href={targetHref(service.id)}>
              <Pencil size={16} />
              {t('Ziel bearbeiten')}
            </Link>
          </div>
        ) : (
          <>
            <label className="strix-switch-row">
              <span className="strix-switch-text">
                <span className="form-label">{t('Nur von bestimmten Adressen aufrufbar')}</span>
              </span>
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  checked={value.restricted}
                  disabled={busy}
                  onChange={(event) => setDraft({ ...value, restricted: event.target.checked })}
                />
                <span className="toggle-slider" />
              </span>
            </label>

            {value.restricted && (
              <IpAllowList
                value={value.addresses}
                onChange={(next) => setDraft({ ...value, addresses: next })}
                disabled={busy}
                heading={false}
                emptyHint={t('Noch keine Adresse eingetragen.')}
                ownIp={proxy.clientIp}
              />
            )}

            {draft && problem && addresses.length > 0 && <div className="alert alert-warning">{t(problem)}</div>}

            {outdated && value.restricted && (
              <div className="alert alert-warning">
                {t('API und MCP sind hier noch mitgesperrt. Nach dem Speichern gilt für sie nur noch die Liste am Key.')}
              </div>
            )}

            {(draft || outdated) && (
              <div>
                <button className="btn btn-primary" type="button" onClick={() => void save()} disabled={busy || problem !== null}>
                  {busy ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
                  {busy ? t('Wird übernommen') : t('Speichern')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
