'use client';

import { useCallback, useState } from 'react';
import { Info, KeyRound, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useConfirm } from '@/components/ConfirmDialog';
import Select from '@/components/Select';
import CredentialFields from '@/components/dns/CredentialFields';
import DnsWaitSetting from '@/components/reverse-proxy/DnsWaitSetting';
import {
  DNS_PROVIDERS,
  findDnsProvider,
  hasCredentialForm,
  validateDnsCredentials,
  type DnsProvider,
} from '@/lib/haproxy/dns-credentials';
import { useMountedLoad } from '@/components/useMountedLoad';
import { useT } from '@/lib/i18n/react';

/** Was die Karte aus `/api/haproxy/settings` braucht. */
interface SettingsRow {
  $id: string;
  /** Die acme.sh-DNS-Hooks, die eingerichtet sind. Der Token selbst kommt nie zurück. */
  dnsHooks: string[];
  error: string | null;
}

/** Anbieter, die man selbst betreibt. Zur Wahl stehen sie nur im Enterprise-Modus (`lib/enterprise.ts`). */
const OWN_SERVERS = ['dns_nsupdate', 'dns_infoblox'];

/**
 * Die Zugangsdaten, mit denen acme.sh die TXT-Einträge für DNS-01 setzt. Steht
 * unter „Zertifikate, Ausstellung“: dort entscheidet sich, ob sie gebraucht werden.
 */
export default function AcmeCredentialsCard() {
  const { apiFetch, session } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t, rich } = useT();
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
          : t('Die Datei wurde geschrieben, acme.sh erkennt daraus aber keinen Hook. Stehen die Zugangsdaten unter dem erwarteten Namen?'),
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
        'Die Zugangsdaten werden aus der acme.sh-Konfiguration gestrichen. Bestehende Zertifikate bleiben, aber ihre automatische Erneuerung über DNS scheitert ab dann, und eine neue Wildcard lässt sich nicht mehr ausstellen.'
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

  return (
  <div className="card sys-block">
    <div className="card-body">
      <section className="form-section">
        <div className="form-section-head">
          <span className="form-section-icon">
            <KeyRound size={17} />
          </span>
          <div>
            <div className="form-section-title">{t('DNS-Zugangsdaten für Wildcards')}</div>
            <div className="form-section-sub">
              {rich(
                'Eine Wildcard gibt es nur über DNS-01, und eine interne Installation stellt jedes Zertifikat so aus. Die Zugangsdaten liegen in der Konfiguration von {acme} und werden dort für jede Erneuerung wiederverwendet. Anzeigen lassen sie sich danach nicht mehr.',
                { acme: <code>acme.sh</code> }
              )}
            </div>
          </div>
        </div>

        {/* Eine Zeile je hinterlegtem Token, sonst nichts. Vorher
            stand hier je Anbieter ein aufgeklappter Block mit
            Eingabefeldern — auch für den, den niemand benutzt. Ein
            Formular, das immer offen steht, ist keine Auskunft
            darüber, was eingerichtet ist. */}
        <div className="form-list">
          {configuredProviders(row).length === 0 ? (
            <div className="form-list-empty">{t('Keine Zugangsdaten hinterlegt.')}</div>
          ) : (
            configuredProviders(row).map((provider) => (
              <div className="form-list-row" key={provider.hook}>
                <span style={{ flex: 1, minWidth: 0 }}>{provider.label}</span>
                <span className="badge-status badge-success">
                  <span className="dot" />
                  {hasCredentialForm(provider) ? t('Zugangsdaten gesetzt') : t('Token gesetzt')}
                </span>
                {/* Kein Bearbeiten: der Token lässt sich nicht
                    anzeigen, ein Feld daneben hieße also „leer =
                    unverändert" und wäre die Stelle, an der man
                    versehentlich nichts ändert. Wechseln heißt
                    entfernen und neu hinterlegen. */}
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  data-tooltip={t('Zugangsdaten entfernen')}
                  aria-label={t('Zugangsdaten entfernen')}
                  disabled={savingCred === `${row.$id}|${provider.hook}`}
                  onClick={() => removeCredentials(row, provider)}
                >
                  {savingCred === `${row.$id}|${provider.hook}` ? (
                    <Loader2 size={16} className="spin" />
                  ) : (
                    <Trash2 size={16} />
                  )}
                </button>
              </div>
            ))
          )}
        </div>

        {addingFor === row.$id ? (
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
        ) : (
          /* Der Knopf verschwindet, wenn jeder Anbieter der Liste
             schon einen Token hat: einer, der dasteht und nur noch
             eine leere Auswahl öffnet, ist keine Auskunft. */
          missingProviders(row).length > 0 && (
            <div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => startAdd(row)}
              >
                <Plus size={14} />
                {t('Hinzufügen')}
              </button>
            </div>
          )
        )}

        {configuredProviders(row).some((provider) => provider.fixedWait) && <DnsWaitSetting />}
      </section>
    </div>
  </div>
  );
}
