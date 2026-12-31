'use client';

import { useEffect, useState, useCallback } from 'react';
import { lastKept, useKeep } from '@/ui/tool/useKept';
import ErrorNote from '@/components/ErrorNote';
import { Globe, Info, KeyRound, Plus, Save, Trash2 } from 'lucide-react';
import PageHeading from '@/components/PageHeading';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import FormDialog from '@/components/FormDialog';
import { usePolling } from '@/components/usePolling';
import { useNow } from '@/components/useNow';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import EntityCard, { EntityGrid, EntityField } from '@/components/EntityCard';
import ProviderName from '@/components/dns/ProviderName';
import ProviderPicker from '@/components/dns/ProviderPicker';
import ProviderAccessFields, { accessFilled } from '@/components/dns/ProviderAccessFields';
import { validateZoneName, normalizeDomain, type DnsProviderId } from '@/lib/dns/zones';
import { accessFromInput, dnsProviderInfo } from '@/lib/dns/provider-info';
import { SkeletonCards } from '@/components/Skeleton';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { formatRelative } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

/**
 * Die angebundenen Domains: der Zugang zum DNS-Anbieter, nicht ihre Einträge.
 *
 * Strix schreibt nur, was es selbst braucht (den CNAME eines Ziels, den
 * Adress-Eintrag aus dem Assistenten). Alles andere verwaltet man beim
 * Anbieter, deshalb gibt es hier keine Liste der Einträge.
 *
 * Eine Karte je Zone: ein Dutzend Domains mit wenigen Angaben, genau dafür
 * gibt es `EntityCard`. Ob der Zugang funktioniert, prüft die Route bei jedem
 * Aufruf beim Anbieter.
 *
 * Beide Dialoge zeigen die Felder des Anbieters (`ProviderAccessFields`), wie der
 * Assistent und die Zugangsdaten für Zertifikate.
 */

interface ZoneRow {
  $id: string;
  provider: DnsProviderId;
  name: string;
  zoneId: string;
  status: 'ok' | 'error';
  lastCheckedAt: string | null;
  lastError: string | null;
  /** Ob die Nameserver auf den Anbieter zeigen. `null` heißt unbekannt. */
  delegated: boolean | null;
}

export default function DnsZonesPage() {
  const { apiFetch, session } = useApp();
  /** Eigene Nameserver stehen nur als Enterprise-Funktion zur Wahl, oder wenn einer angebunden ist. */
  const ownServers = session.features?.dnsServers === true;
  const confirm = useConfirm();
  const { notify } = useToast();
  const now = useNow(30_000);
  const { t, rich, locale } = useT();
  const allowed = useAllowed();

  const [zones, setZones] = useState<ZoneRow[]>(() => lastKept('dns-zones') ?? []);
  const [loading, setLoading] = useState(true);
  // Auch „keine Zone“ ist ein Stand: gemerkt wird er, sobald gelesen ist.
  const [known] = useState(() => lastKept('dns-read') !== undefined);
  useKeep('dns-zones', zones);
  useKeep('dns-read', loading ? null : true);
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  /** `null`, bis jemand wählt: eine Vorgabe hier wäre ein Token beim falschen Anbieter. */
  const [provider, setProvider] = useState<DnsProviderId | null>(null);
  const [name, setName] = useState('');
  /** Die Felder des Anbieters, nach Namen. */
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  /** Die Zone, deren Zugang gerade ausgetauscht wird. */
  const [rotating, setRotating] = useState<ZoneRow | null>(null);
  const [newValues, setNewValues] = useState<Record<string, string>>({});

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const res = await apiFetch('/api/dns/zones');
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error);
        setZones(data.data as ZoneRow[]);
        setError('');
      } catch {
        setError(t('Die Domains konnten nicht geladen werden.'));
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, t]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Eine Abfrage beim Anbieter je Zone und Takt. Deshalb 60 Sekunden und nicht
  // 30, dieselbe Rechnung wie bei der Reverse-Proxy-Übersicht.
  usePolling(() => load(true), 5 * 60_000);

  const nameError = name.trim() === '' ? null : validateZoneName(name);
  const chosen = provider ? dnsProviderInfo(provider) : null;
  const rotatingInfo = rotating ? dnsProviderInfo(rotating.provider) : null;

  function openModal() {
    setProvider(null);
    setName('');
    setValues({});
    setFormError('');
    setModalOpen(true);
  }

  async function handleSubmit() {
    if (!chosen) return;
    const invalid = validateZoneName(name);
    if (invalid) {
      setFormError(t(invalid));
      return;
    }
    // Dieselbe Prüfung wie in der Route.
    const access = accessFromInput(chosen.id, { values });
    if ('error' in access) {
      setFormError(t(access.error));
      return;
    }
    setFormError('');
    setSaving(true);
    try {
      const res = await apiFetch('/api/dns/zones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: chosen.id,
          name: normalizeDomain(name),
          values,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('Die Domain ließ sich nicht anbinden.'));
      const added = data.data as { name: string; created: boolean; delegated: boolean | null };
      setModalOpen(false);
        setValues({});
      notify({
        variant: 'success',
        message: added.created
          ? t('{name} ist angebunden.', { name: added.name })
          : t('{name} war schon angebunden. Der Zugang wurde ersetzt.', { name: added.name }),
      });
      // Nur bei einem klaren Nein: `null` heißt, der Anbieter hat es noch nicht geprüft.
      if (added.delegated === false) {
        notify({
          variant: 'warning',
          title: t('Noch nicht delegiert'),
          message: t(
            'Die Nameserver von {name} zeigen nicht auf {provider}. Einträge wirken erst, wenn die Domain dorthin delegiert ist.',
            { name: added.name, provider: chosen.label }
          ),
        });
      }
      await load(true);
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t('Anbinden fehlgeschlagen'),
        message: errorText(err, t('Die Domain ließ sich nicht anbinden.')),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleRotate() {
    if (!rotating || !rotatingInfo) return;
    const access = accessFromInput(rotating.provider, { values: newValues });
    if ('error' in access) {
      notify({ variant: 'error', title: rotatingInfo.label, message: t(access.error) });
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch(`/api/dns/zones/${rotating.$id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: newValues }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('Der Zugang ließ sich nicht austauschen.'));
      notify({ variant: 'success', message: t('Der Zugang für {name} ist ausgetauscht.', { name: rotating.name }) });
      setRotating(null);
      setNewValues({});
      await load(true);
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t('Speichern fehlgeschlagen'),
        message: errorText(err, t('Der Zugang ließ sich nicht austauschen.')),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(zone: ZoneRow) {
    await confirm({
      title: t('Anbindung entfernen?'),
      message: t(
        'Bei {provider} ändert sich nichts: die Zone {zone} und ihre Einträge bleiben. Strix legt danach für Ziele unter dieser Domain keinen DNS-Eintrag mehr an. Der gespeicherte Zugang wird entfernt.',
        { provider: dnsProviderInfo(zone.provider).label, zone: zone.name }
      ),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch(`/api/dns/zones/${zone.$id}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || t('Die Anbindung ließ sich nicht entfernen.'));
        notify({ variant: 'success', message: t('{name} ist nicht mehr angebunden.', { name: zone.name }) });
        await load(true);
      },
    });
  }

  return (
    <>
      <div className="page-header">
        <div>
          <PageHeading
            title={
              <>
                {t('DNS')}
                <InfoHint
                  text={t(
                    'Mit dem Zugang legt Strix den DNS-Eintrag eines Ziels an, und der Einrichtungsassistent den Eintrag der Oberfläche. Die übrigen Einträge verwalten Sie beim Anbieter.'
                  )}
                />
              </>
            }
          />
          <p className="page-subtitle">{t('Angebundene Domains und ihr Zugang zum DNS-Anbieter.')}</p>
        </div>
        <div className="page-actions">
          {allowed('POST /api/dns/zones') && (
            <button className="btn btn-primary" onClick={openModal}>
              <Plus size={16} />
              {t('Domain anbinden')}
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}

      {/* Nach einem gescheiterten Abruf ist nicht bekannt, ob es Domains gibt:
          dann steht nur die Meldung da, nicht „Noch keine Domain angebunden“. */}
      {loading && !known ? (
        <SkeletonCards />
      ) : zones.length === 0 && error ? null : zones.length === 0 ? (
        <div className="empty-state">
          <Globe size={40} />
          <h3>{t('Noch keine Domain angebunden')}</h3>
          <p>
            {t(
              'Dafür braucht es die Domain und den Zugang zu Ihrem DNS-Anbieter, meist einen API-Token.'
            )}
          </p>
        </div>
      ) : (
        <EntityGrid>
          {zones.map((zone) => (
            <EntityCard
              key={zone.$id}
              icon={<Globe size={17} />}
              name={zone.name}
              badge={
                <span
                  className={`badge-status ${zone.status === 'ok' ? 'badge-success' : 'badge-danger'}`}
                >
                  {zone.status === 'ok' ? t('Verbunden') : t('Fehler')}
                </span>
              }
              actions={
                <>
                  {allowed('PATCH /api/dns/zones/x') && (
                    <button
                      className="btn btn-ghost btn-icon btn-sm"
                      data-tooltip={t('Zugang austauschen')}
                      aria-label={t('Zugang austauschen')}
                      onClick={() => {
                        setRotating(zone);
                                          setNewValues({});
                      }}
                    >
                      <KeyRound size={16} />
                    </button>
                  )}
                  {allowed('DELETE /api/dns/zones/x') && (
                    <button
                      className="btn btn-ghost btn-icon btn-sm"
                      data-tooltip={t('Anbindung entfernen')}
                      aria-label={t('Anbindung entfernen')}
                      onClick={() => handleDelete(zone)}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </>
              }
            >
              <EntityField label={t('Anbieter')}>
                <ProviderName provider={zone.provider} />
              </EntityField>
              {/* Ein eigener Nameserver und eine Appliance sind selbst die Stelle,
                  die antwortet: wohin die Domain delegiert ist, sagen sie nicht.
                  Ihre Kennung nennt dafür, wen Strix anspricht. */}
              {!dnsProviderInfo(zone.provider).own ? (
                // Zeigen sie auf den Anbieter, ist nichts zu tun, und die Zeile entfällt.
                zone.delegated !== true && (
                  <EntityField label={t('Nameserver')}>
                    {zone.delegated === null
                      ? t('Unbekannt')
                      : t('Zeigen nicht auf {provider}', { provider: dnsProviderInfo(zone.provider).label })}
                  </EntityField>
                )
              ) : (
                <EntityField label={zone.provider === 'infoblox' ? t('Appliance und View') : t('Primärer Nameserver')} mono>
                  {zone.zoneId}
                </EntityField>
              )}
              <EntityField label={t('Zuletzt geprüft')}>
                {zone.lastCheckedAt ? formatRelative(locale, now, zone.lastCheckedAt) : t('noch nie')}
              </EntityField>
              {zone.lastError && <EntityField label={t('Fehler')}>{zone.lastError}</EntityField>}
            </EntityCard>
          ))}
        </EntityGrid>
      )}

      {modalOpen && (
        <FormDialog
          title={t('Domain anbinden')}
          icon={Plus}
          submitLabel={t('Anbinden')}
          busy={saving}
          ready={
            !!chosen && !nameError && name.trim() !== '' && accessFilled(chosen, values)
          }
          onSubmit={handleSubmit}
          onClose={() => setModalOpen(false)}
        >
          {formError && <div className="alert alert-danger sys-block"><ErrorNote text={formError} /></div>}

          <div className="form-group">
            <label className="form-label" htmlFor="dnsProvider">{t('Anbieter')}</label>
            <ProviderPicker
              id="dnsProvider"
              value={provider}
              own={ownServers}
              disabled={saving}
              onChange={(next) => {
                setProvider(next);
                setValues({});
                setFormError('');
              }}
            />
          </div>

          {chosen && (
            <>
              <div className="form-group">
                <label className="form-label">{t('Domain')}</label>
                <input
                  className="form-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="example.org"
                  autoComplete="off"
                  required
                />
                <span className="form-hint">
                  {rich('Ohne {scheme}. Angebunden wird die Zone, in der sie liegt.', {
                    scheme: <code>https://</code>,
                  })}
                </span>
                {nameError && <div className="alert alert-warning">{t(nameError)}</div>}
              </div>

              <ProviderAccessFields
                info={chosen}
                values={values}
                onChange={(field, value) => setValues((before) => ({ ...before, [field]: value }))}
                skin="form"
                idPrefix="dnsNew"
                disabled={saving}
              />
              <div className="form-note">
                <Info size={14} />
                <span>
                  {t('Der Zugang wird sofort bei {provider} geprüft und verschlüsselt gespeichert.', { provider: chosen.label })}
                </span>
              </div>
            </>
          )}
        </FormDialog>
      )}

      {rotating && rotatingInfo && (
        <FormDialog
          title={t('Zugang für „{name}“', { name: rotating.name })}
          icon={Save}
          submitLabel={t('Speichern')}
          busy={saving}
          ready={accessFilled(rotatingInfo, newValues)}
          onSubmit={handleRotate}
          onClose={() => setRotating(null)}
        >
          <ProviderAccessFields
            info={rotatingInfo}
            values={newValues}
            onChange={(field, value) => setNewValues((before) => ({ ...before, [field]: value }))}
            skin="form"
            idPrefix="dnsRotate"
            disabled={saving}
          />
          <div className="form-note">
            <Info size={14} />
            <span>{t('Der bisherige Zugang wird ersetzt, sobald der neue diese Zone erreicht.')}</span>
          </div>
        </FormDialog>
      )}
    </>
  );
}
