'use client';

import { useCallback, useState, type FormEvent } from 'react';
import { AtSign, Globe, Home, Loader2, Network, Save } from 'lucide-react';
import ErrorNote from '@/components/ErrorNote';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useConfirm } from '@/components/ConfirmDialog';
import { SkeletonDetail } from '@/components/Skeleton';
import CertificateSourceCard from '@/components/system/CertificateSourceCard';
import AcmeCredentialsCard from '@/components/reverse-proxy/AcmeCredentialsCard';
import { msgid } from '@/lib/i18n';
import { useMountedLoad } from '@/components/useMountedLoad';
import { useT } from '@/lib/i18n/react';
// Nur der Typ: die Datei dahinter erreicht `lib/db`.
import type { SettingsView } from '@/lib/settings';
import type { Exposure } from '@/lib/types';

/** Dieselben zwei Möglichkeiten wie im Assistenten, mit der Folge für künftige Zertifikate. */
const EXPOSURE_CHOICES: { value: Exposure; title: string; text: string }[] = [
  {
    value: 'internal',
    title: msgid('Nur im eigenen Netz'),
    text: msgid("Let's Encrypt erreicht den Server nicht. Neue Zertifikate gehen über den DNS-Anbieter, über einen eigenen ACME-Server, der Tyto über Port 80 erreicht, oder werden hochgeladen."),
  },
  {
    value: 'public',
    title: msgid('Aus dem Internet erreichbar'),
    text: msgid("Neue Zertifikate prüft Let's Encrypt über Port 80. Der DNS-Anbieter wird nur für Wildcards gebraucht."),
  },
];

interface SaveResult {
  settings: SettingsView;
  acme: { ok: boolean; detail: string } | null;
}

/**
 * „Zertifikate“, Reiter „Ausstellung“: alles, was bestimmt, wie ein neues Zertifikat
 * entsteht. Art der Installation, Herkunft, DNS-Zugangsdaten und der Kontakt beim
 * ACME-Server standen einmal auf drei Seiten.
 */
export default function IssuancePanel() {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t } = useT();

  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [error, setError] = useState('');
  const [emailDraft, setEmailDraft] = useState<string | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [savingExposure, setSavingExposure] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/settings', { cache: 'no-store' });
      const body = await res.json();
      if (!body.success) throw new Error(body.error);
      setSettings(body.data as SettingsView);
      setError('');
    } catch {
      setError(t('Die Einstellungen konnten nicht geladen werden.'));
    }
  }, [apiFetch, t]);

  useMountedLoad(load);

  async function patch(payload: Record<string, unknown>): Promise<SaveResult> {
    const res = await apiFetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!body.success) throw new Error(body.error || t('Die Einstellung ließ sich nicht speichern.'));
    return body.data as SaveResult;
  }

  async function saveEmail(event: FormEvent) {
    event.preventDefault();
    if (!settings || emailDraft === null) return;
    setSavingEmail(true);
    try {
      const result = await patch({ acmeEmail: emailDraft.trim() || null });
      setSettings(result.settings);
      setEmailDraft(null);
      if (result.acme && !result.acme.ok) {
        notify({
          variant: 'warning',
          title: t('Gespeichert, aber nicht bei acme.sh angekommen'),
          message: result.acme.detail,
        });
      } else {
        notify({ variant: 'success', message: t("Die Adresse für Let's Encrypt ist gespeichert.") });
      }
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t('Speichern fehlgeschlagen'),
        message: errorText(err, t('Die Adresse ließ sich nicht speichern.')),
      });
    } finally {
      setSavingEmail(false);
    }
  }

  async function saveExposure(next: Exposure) {
    if (!settings || next === settings.exposure) return;
    const confirmed = await confirm({
      title:
        next === 'internal'
          ? t('Auf „Nur im eigenen Netz“ umstellen?')
          : t('Auf „Aus dem Internet erreichbar“ umstellen?'),
      message:
        next === 'internal'
          ? t(
              'Jedes neue Zertifikat wird danach über den DNS-Anbieter ausgestellt, außer ein eigener ACME-Server erreicht Tyto über Port 80 oder Zertifikate werden hochgeladen. Ohne einen dieser Wege lässt sich kein Ziel mehr anlegen. Bestehende Zertifikate behalten ihre Methode, auch bei der Erneuerung.'
            )
          : t(
              "Neue Zertifikate werden danach über Port 80 geprüft. Erreicht Let's Encrypt den Server nicht, scheitert jeder neue Antrag. Bestehende Zertifikate behalten ihre Methode, auch bei der Erneuerung."
            ),
      confirmLabel: t('Umstellen'),
      variant: 'warning',
    });
    if (!confirmed) return;

    setSavingExposure(true);
    try {
      const result = await patch({ exposure: next });
      setSettings(result.settings);
      notify({ variant: 'success', message: t('Die Art der Installation ist umgestellt. Sie gilt für neue Zertifikate.') });
    } catch (err: unknown) {
      notify({ variant: 'error', message: errorText(err, t('Die Einstellung ließ sich nicht speichern.')) });
    } finally {
      setSavingExposure(false);
    }
  }

  if (!settings) {
    return error ? <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div> : <SkeletonDetail />;
  }

  const emailValue = emailDraft ?? settings.acmeEmail ?? '';
  const emailChanged = emailDraft !== null && emailDraft.trim() !== (settings.acmeEmail ?? '');

  return (
    <>
      <div className="card sys-block">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Network size={17} strokeWidth={1.5} />
              {t('Art der Installation')}
            </h2>
            <p className="card-subtitle">{t('Sie bestimmt, wie neue Zertifikate ausgestellt werden.')}</p>
          </div>
        </div>

        <div className="card-body">
          <div className="hapm-choices hapm-choices-pair">
            {EXPOSURE_CHOICES.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`hapm-choice${settings.exposure === option.value ? ' is-selected' : ''}`}
                aria-pressed={settings.exposure === option.value}
                disabled={savingExposure}
                onClick={() => void saveExposure(option.value)}
              >
                {option.value === 'internal' ? <Home size={18} strokeWidth={1.5} /> : <Globe size={18} strokeWidth={1.5} />}
                <span className="hapm-choice-text">
                  <strong>{t(option.title)}</strong>
                  <span>{t(option.text)}</span>
                </span>
              </button>
            ))}
          </div>

          <p className="form-hint">{t('Bestehende Zertifikate behalten ihre Methode, auch bei der Erneuerung.')}</p>
        </div>
      </div>

      <CertificateSourceCard settings={settings} onSaved={setSettings} />

      {settings.certificateSource === 'acme' && <AcmeCredentialsCard />}

      <div className="card sys-block">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <AtSign size={17} strokeWidth={1.5} />
              {t("E-Mail für Let's Encrypt")}
            </h2>
            <p className="card-subtitle">{t("Mit dieser Adresse meldet acme.sh das Konto bei Let's Encrypt an.")}</p>
          </div>
        </div>

        <form className="card-body" onSubmit={saveEmail}>
          <div className="form-group">
            <label className="form-label" htmlFor="acme-email">
              {t('E-Mail-Adresse')}
              <InfoHint
                text={t(
                  "Let's Encrypt verschickt keine Warnungen vor dem Ablauf eines Zertifikats mehr. Wer gewarnt werden will, richtet die Benachrichtigungen von Tyto ein."
                )}
              />
            </label>
            <input
              id="acme-email"
              className="form-input"
              type="email"
              placeholder="admin@example.org"
              value={emailValue}
              disabled={savingEmail}
              onChange={(event) => setEmailDraft(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="hapm-form-actions">
            <button className="btn btn-primary" type="submit" disabled={savingEmail || !emailChanged}>
              {savingEmail ? <Loader2 size={16} strokeWidth={1.5} className="spin" /> : <Save size={16} strokeWidth={1.5} />}
              {t('Speichern')}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
