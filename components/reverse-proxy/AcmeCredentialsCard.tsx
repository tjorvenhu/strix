'use client';

import { useCallback, useState } from 'react';
import { Info, KeyRound, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useConfirm } from '@/components/ConfirmDialog';
import Select from '@/components/Select';
import CredentialFields from '@/components/dns/CredentialFields';
import { ProviderLogo } from '@/components/dns/ProviderName';
import DnsWaitSetting from '@/components/reverse-proxy/DnsWaitSetting';
import {
  DNS_PROVIDERS,
  findDnsProvider,
  hasCredentialForm,
  validateDnsCredentials,
  type DnsProvider,
} from '@/lib/haproxy/dns-credentials';
import { dnsProviderForHook } from '@/lib/dns/zones';
import { useMountedLoad } from '@/components/useMountedLoad';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useT } from '@/lib/i18n/react';

/** Was die Karte aus `/api/haproxy/settings` braucht. */
interface SettingsRow {
  $id: string;
  /** Die DNS-Anbieter, die eingerichtet sind. Der Token selbst kommt nie zurück. */
  dnsHooks: string[];
  error: string | null;
}

/** Anbieter, die man selbst betreibt. Zur Wahl stehen sie nur im Enterprise-Modus (`lib/enterprise.ts`). */
const OWN_SERVERS = ['dns_nsupdate', 'dns_infoblox'];

/**
 * Die Zugangsdaten, mit denen Strix die TXT-Einträge für DNS-01 setzt. Steht
 * unter „Zertifikate, Ausstellung“: dort entscheidet sich, ob sie gebraucht werden.
 */
export default function AcmeCredentialsCard() {
  const { apiFetch, session } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t } = useT();
  const ownServers = session.features?.dnsServers === true;

  const [rows, setRows] = useState<SettingsRow[]>([]);

  /**
   * Die getippten Zugangsdaten, bis sie auf der Maschine sind.
   *
   * Ein flacher Schlüssel `server|hook|feld` statt verschachtelter Objekte:
   * jedes Feld wird einzeln gesetzt und einzeln gelesen, und die Verschachtelung
   * wäre nur ein Umweg mit drei Stellen, an denen man einen fehlenden Zweig
   * vergisst.
   */
  const [credDraft, setCredDraft] = useState<Record<string, string>>({});
  const [savingCred, setSavingCred] = useState<string | null>(null);
  /** Für welche Maschine das Hinzufügen-Formular offen ist, und für welchen
   *  Anbieter. Genau eines auf einmal — zwei offene Formulare für dieselbe
   *  Sorte Geheimnis wären zwei Stellen, an denen man das falsche Feld füllt. */
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const [addHook, setAddHook] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/haproxy/settings');
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error);
      setRows(data.data.rows);
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t('DNS-Zugangsdaten'),
        message: errorText(err, t('Die Einstellungen konnten nicht geladen werden.')),
      });
    }
  }, [apiFetch, notify, t]);

  useMountedLoad(load);

  /* ── DNS-Zugangsdaten ──
   *
   * Ein eigener Weg neben `save()`, und zwar bewusst: der schreibt `haproxy.cfg`
   * und läuft deshalb abgekoppelt (prüfen, Backup, einsetzen, reloaden — Minuten).
   * Der hier schreibt eine Zeile in `account.conf`, fasst HAProxy nicht an und
   * ist in einer Sekunde durch. Ihn durch denselben Apparat zu schicken hieße
   * eine Pille unten rechts für einen Vorgang, der fertig ist, bevor sie
   * erscheint. */

  /** Die Anbieter, für die auf dieser Maschine schon ein Token liegt. Abgeleitet
   *  aus den Hooks, die die Maschine meldet — es gibt keine zweite Quelle. */
  function configuredProviders(row: SettingsRow): DnsProvider[] {
    return DNS_PROVIDERS.filter((provider) => row.dnsHooks.includes(provider.hook));
  }

  function missingProviders(row: SettingsRow): DnsProvider[] {
    return DNS_PROVIDERS.filter(
      (provider) => !row.dnsHooks.includes(provider.hook) && (ownServers || !OWN_SERVERS.includes(provider.hook))
    );
  }

  function startAdd(row: SettingsRow) {
    // Der erste noch freie Anbieter steht vorausgewählt: eine Auswahl, die man
    // erst aufklappen muss, um überhaupt etwas tippen zu können, ist ein Klick
    // ohne Entscheidung.
    setAddHook(missingProviders(row)[0]?.hook ?? '');
    setAddingFor(row.$id);
  }

  function cancelAdd() {
    setAddingFor(null);
    setCredDraft({});
  }

  /** Ob für diesen Anbieter überhaupt etwas getippt wurde. Ein Knopf, der immer
   *  aktiv ist und beim Klick nichts tut, ist keine Auskunft. */
  function hasCredentialInput(key: string, provider: DnsProvider | null): boolean {
    if (!provider) return false;
    return provider.fields.some((field) => (credDraft[`${key}|${field.name}`] ?? '').trim());
  }

  /** Die getippten Werte für einen Anbieter wieder aus dem Formular nehmen. */
  function clearCredentialDraft(key: string, provider: DnsProvider) {
    const rest = { ...credDraft };
    for (const field of provider.fields) delete rest[`${key}|${field.name}`];
    setCredDraft(rest);
  }

  async function saveCredentials(row: SettingsRow, provider: DnsProvider) {
    const key = `${row.$id}|${provider.hook}`;
    const values = Object.fromEntries(
      provider.fields.map((field) => [field.name, (credDraft[`${key}|${field.name}`] ?? '').trim()])
    );

    // Dieselbe Funktion, die die Route aufruft — sonst wäre der Dialog eine
    // zweite Meinung darüber, was durchgeht.
    const invalid = validateDnsCredentials({ hook: provider.hook, values, remove: false });
    if (invalid) {
      notify({ variant: 'error', title: provider.label, message: t(invalid) });
      return;
    }

    setSavingCred(key);
    try {
      const res = await apiFetch('/api/haproxy/dns-credentials', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: row.$id, hook: provider.hook, values }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('Speichern fehlgeschlagen'));

      // Erst nachladen, dann melden: die Meldung sagt „eingerichtet", und die
      // Zeile darüber soll das dann auch schon zeigen.
      clearCredentialDraft(key, provider);
      setAddingFor(null);
      await load();

      /* Der Rückabgleich, nicht die eigene Zusage: die Route gibt zurück, welche
       * Hooks die Maschine DANACH kennt. Ein Token, der ankommt, aber unter
       * einem Namen steht, den kein Hook liest, wäre sonst ein grüner Haken ohne
       * Deckung — und aufgefallen wäre er erst beim ersten Wildcard-Antrag. */
      const active = (data.data.dnsHooks as string[]).includes(provider.hook);
      notify({
        variant: active ? 'success' : 'error',
        title: provider.label,
        message: active
          ? t('Zugangsdaten abgelegt. Wildcard-Zertifikate lassen sich ab jetzt ausstellen, auch für neue Domains derselben Zone.')
          : t('Gespeichert, aber die Angaben sind unvollständig. Bitte prüfen Sie sie noch einmal.'),
      });
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: provider.label,
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setSavingCred(null);
    }
  }

  async function removeCredentials(row: SettingsRow, provider: DnsProvider) {
    const ok = await confirm({
      title: t('{provider}-Zugangsdaten entfernen?', { provider: provider.label }),
      message: t(
        'Die Zugangsdaten werden entfernt. Bestehende Zertifikate bleiben, lassen sich aber über diesen Anbieter nicht mehr erneuern.'
      ),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
    });
    if (!ok) return;

    const key = `${row.$id}|${provider.hook}`;
    setSavingCred(key);
    try {
      const res = await apiFetch('/api/haproxy/dns-credentials', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: row.$id, hook: provider.hook }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('Entfernen fehlgeschlagen'));

      clearCredentialDraft(key, provider);
      await load();
      notify({
        variant: 'success',
        title: provider.label,
        message: t('Die Zugangsdaten sind entfernt.'),
      });
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: provider.label,
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setSavingCred(null);
    }
  }

  const row = rows[0];
  if (!row || row.error) return null;

  const configured = configuredProviders(row);
  const canAdd = addingFor === null && missingProviders(row).length > 0;

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <KeyRound size={17} strokeWidth={1.5} />
            {t('DNS-Zugangsdaten für Wildcards')}
            <InfoHint text={t('Für Wildcards und in internen Installationen beweist Strix über einen DNS-Eintrag, dass die Domain Ihnen gehört. Dafür braucht es diesen Zugang, auch bei jeder Erneuerung. Anzeigen lässt er sich danach nicht mehr.')} />
          </h2>
          <p className="card-subtitle">{t('Damit beweist Strix, dass eine Domain Ihnen gehört.')}</p>
        </div>
        {canAdd && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => startAdd(row)}>
            <Plus size={14} />
            {t('Hinzufügen')}
          </button>
        )}
      </div>

      <div className="card-body strix-access">
        {configured.length === 0 && addingFor === null && (
          <p className="form-hint">{t('Keine Zugangsdaten hinterlegt.')}</p>
        )}
        {configured.length > 0 && (
          <div className="strix-download-list">
            {configured.map((provider) => {
              const id = dnsProviderForHook(provider.hook);
              const busy = savingCred === `${row.$id}|${provider.hook}`;
              return (
                <div className="strix-download" key={provider.hook}>
                  {id && <ProviderLogo provider={id} size={20} />}
                  <div>
                    <strong>{provider.label}</strong>
                    <span>{hasCredentialForm(provider) ? t('Zugangsdaten hinterlegt') : t('Token hinterlegt')}</span>
                  </div>
                  {/* Kein Bearbeiten: der Token lässt sich nicht anzeigen. Wechseln heißt
                      entfernen und neu hinterlegen. */}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => removeCredentials(row, provider)}
                  >
                    {busy ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                    {t('Entfernen')}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {addingFor === row.$id && (
          <div className="form-subsection">
            <div className="form-group">
              <label className="form-label">{t('Anbieter')}</label>
              <Select
                value={addHook}
                onChange={setAddHook}
                options={missingProviders(row).map((provider) => ({
                  value: provider.hook,
                  label: provider.label,
                }))}
              />
            </div>

            {findDnsProvider(addHook) && (
              <CredentialFields
                fields={findDnsProvider(addHook)!.fields}
                values={Object.fromEntries(
                  findDnsProvider(addHook)!.fields.map((field) => [
                    field.name,
                    credDraft[`${row.$id}|${addHook}|${field.name}`] ?? '',
                  ])
                )}
                onChange={(field, value) =>
                  setCredDraft((before) => ({ ...before, [`${row.$id}|${addHook}|${field}`]: value }))
                }
                skin="form"
                idPrefix={`cred-${row.$id}`}
                disabled={savingCred !== null}
              />
            )}

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={cancelAdd}
                disabled={savingCred !== null}
              >
                {t('Abbrechen')}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={
                  savingCred !== null ||
                  !hasCredentialInput(`${row.$id}|${addHook}`, findDnsProvider(addHook))
                }
                onClick={() => {
                  const provider = findDnsProvider(addHook);
                  if (provider) void saveCredentials(row, provider);
                }}
              >
                {savingCred ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Save size={14} />
                )}
                {t('Speichern')}
              </button>
            </div>

            {findDnsProvider(addHook) && (
              <div className="form-note">
                <Info size={14} />
                <span>
                  {findDnsProvider(addHook)!.note ? (
                    <>{t(findDnsProvider(addHook)!.note!)} </>
                  ) : null}
                  {/* Ein Anbieter, den man selbst betreibt, hat keine Konsole. */}
                  {findDnsProvider(addHook)!.consoleUrl && (
                    <a
                      href={findDnsProvider(addHook)!.consoleUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t('Token beim Anbieter anlegen')}
                    </a>
                  )}
                </span>
              </div>
            )}
          </div>
        )}

        {configured.some((provider) => provider.fixedWait) && <DnsWaitSetting />}
      </div>
    </div>
  );
}
