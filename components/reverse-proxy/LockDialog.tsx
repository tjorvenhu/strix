'use client';

import { useState, type FormEvent } from 'react';
import { ArrowLeft, Copy, KeyRound, Lock, RefreshCw, ShieldCheck, Users, X } from 'lucide-react';
import { suggestPassword } from '@/components/suggestPassword';
import { useToast } from '@/components/Toast';
import {
  LOCK_PASSWORD_MIN,
  shortVersion,
  supportsPasswordLock,
  validateAllowedIps,
  validateLockPassword,
  type HaproxyService,
} from '@/lib/haproxy/config';
import { useT } from '@/lib/i18n/react';
import IpAllowList from '@/components/IpAllowList';
import UserPicker from './UserPicker';
import type { ProxyRow } from './types';
import { Overlay } from '@/ui/tool/Overlay';

/**
 * Wie ein offenes Ziel gesperrt werden soll: auf bestimmte Benutzer, auf
 * bestimmte Adressen oder mit einem Passwort für alle.
 *
 * Die Stufe hinter dem Schloss auf der Karte. Die Frage steht vor der Handlung,
 * wie bei „Was soll angelegt werden?".
 *
 * Gelöst wird weiterhin mit einem Klick und ohne diesen Dialog: beim Öffnen
 * gibt es nichts zu wählen.
 *
 * ── Das Passwort steht nur hier ──
 *
 * Auf der Maschine liegt danach ein Hash, in der Datenbank und im Audit nichts.
 * Der Dialog ist deshalb die einzige Gelegenheit, es zu kopieren, und sagt das.
 * Vorbelegt ist ein Vorschlag: zufällig und lang genug, dass die Zählung der
 * Versuche auf der Maschine nicht das Einzige ist, was vor Raten schützt.
 */

export type LockChoice =
  | { mode: 'ip'; addresses: string[] }
  | { mode: 'password'; password: string } | { mode: 'users'; users: string[] };

interface Props {
  proxy: ProxyRow;
  service: HaproxyService;
  onPick: (choice: LockChoice) => void;
  onClose: () => void;
}

export default function LockDialog({ proxy, service, onPick, onClose }: Props) {
  const { t } = useT();
  const { notify } = useToast();
  const [step, setStep] = useState<'kind' | 'password' | 'users' | 'ip'>('kind');
  const [users, setUsers] = useState<string[]>([]);
  const [password, setPassword] = useState(suggestPassword);
  const [addresses, setAddresses] = useState<string[]>(proxy.clientIp ? [proxy.clientIp] : []);
  const sentAddresses = addresses.map((entry) => entry.trim()).filter(Boolean);
  const addressError = validateAllowedIps(sentAddresses);
  // `null` heißt unbekannt, und dann wird nichts ausgegraut: ob die Maschine
  // es kann, sagt in dem Fall die Prüfung im Vorgang.
  // Dieselbe Grenze gilt für die Anmeldung der Benutzer.
  const passwordPossible = supportsPasswordLock(proxy.version) !== false;
  const passwordError = validateLockPassword(password);

  // Ohne HTTPS gibt es `navigator.clipboard` nicht, und das ist bei einer
  // internen Installation der Normalfall. Dann sagt die Meldung, was bleibt.
  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(password);
      notify({ message: t('Kopiert'), variant: 'success' });
    } catch {
      notify({ message: t('Kopieren nicht möglich. Bitte von Hand markieren.'), variant: 'error' });
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (passwordError) return;
    onPick({ mode: 'password', password });
  }

  return (
    <Overlay onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <h2 className="modal-title">
            {t(step === 'kind' ? 'Wie soll gesperrt werden?' : step === 'users' || step === 'ip' ? 'Wer darf hinein?' : 'Mit Passwort sperren')}
            <span className="modal-subject">{service.domains[0] ?? service.id}</span>
          </h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </div>

        {step === 'kind' ? (
          <div className="modal-body">
            <div className="kind-grid">
              <button type="button" className="kind-card" disabled={!passwordPossible} onClick={() => setStep('users')}>
                <span className="kind-card-icon">
                  <Users size={18} />
                </span>
                <span className="kind-card-text">
                  <span className="kind-card-title">{t('Bestimmte Benutzer')}</span>
                  <span className="kind-card-sub">
                    {passwordPossible
                      ? t('Besucher melden sich mit ihrem Konto an. Sie wählen, wer darf.')
                      : t('Braucht HAProxy 2.4 oder neuer. Hier läuft {version}.', {
                          version: shortVersion(proxy.version ?? ''),
                        })}
                  </span>
                </span>
              </button>
              {/* Eine Karte, die nicht geht, bleibt stehen und nennt den Grund.
                  Fehlte sie, sähe es aus, als gäbe es die Art nicht. */}
              <button
                type="button"
                className="kind-card"
                onClick={() => setStep('ip')}
              >
                <span className="kind-card-icon">
                  <ShieldCheck size={18} />
                </span>
                <span className="kind-card-text">
                  <span className="kind-card-title">{t('Bestimmte Adressen')}</span>
                  <span className="kind-card-sub">
                    {t('Nur erreichbar von IPs und Netzen, die Sie eintragen.')}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="kind-card"
                disabled={!passwordPossible}
                onClick={() => setStep('password')}
              >
                <span className="kind-card-icon">
                  <KeyRound size={18} />
                </span>
                <span className="kind-card-text">
                  <span className="kind-card-title">{t('Mit Passwort')}</span>
                  <span className="kind-card-sub">
                    {passwordPossible
                      ? t('Besucher geben ein Passwort ein und kommen danach 30 Tage lang durch.')
                      : t('Braucht HAProxy 2.4 oder neuer. Hier läuft {version}.', {
                          version: shortVersion(proxy.version ?? ''),
                        })}
                  </span>
                </span>
              </button>
            </div>
            {service.domains.length > 1 && (
              <p className="form-hint">
                {t('Das sperrt alle {count} Domains. Einzelne sperrt man beim Bearbeiten.', {
                  count: service.domains.length,
                })}
              </p>
            )}
          </div>
        ) : step === 'users' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (users.length > 0) onPick({ mode: 'users', users });
            }}
          >
            <div className="modal-body">
              <UserPicker selected={users} onChange={setUsers} />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setStep('kind')}>
                <ArrowLeft size={16} />
                {t('Zurück')}
              </button>
              <button type="submit" className="btn btn-primary" disabled={users.length === 0}>
                <Lock size={16} />
                {t('Sperren')}
              </button>
            </div>
          </form>
        ) : step === 'ip' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!addressError) onPick({ mode: 'ip', addresses: sentAddresses });
            }}
          >
            <div className="modal-body">
              <IpAllowList
                value={addresses}
                onChange={setAddresses}
                heading={false}
                emptyHint={t('Einzelne Adressen oder Netze wie 10.0.0.0/8, je Feld eine Angabe.')}
                ownIp={proxy.clientIp}
              />
              <p className="form-hint">
                {sentAddresses.length > 0 && addressError
                  ? t(addressError)
                  : t('Gilt nur für dieses Ziel. Alle anderen bekommen 403.')}
              </p>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setStep('kind')}>
                <ArrowLeft size={16} />
                {t('Zurück')}
              </button>
              <button type="submit" className="btn btn-primary" disabled={!!addressError}>
                <Lock size={16} />
                {t('Sperren')}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label" htmlFor="lock-password">
                  {t('Passwort')}
                </label>
                <div className="form-list-row">
                  <input
                    id="lock-password"
                    className="form-input mono"
                    required
                    autoFocus
                    autoComplete="off"
                    spellCheck={false}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    data-tooltip={t('Vorschlag erzeugen')}
                    data-tooltip-pos="left"
                    onClick={() => setPassword(suggestPassword())}
                    aria-label={t('Vorschlag erzeugen')}
                  >
                    <RefreshCw size={16} />
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={copyPassword}>
                    <Copy size={16} />
                    {t('Kopieren')}
                  </button>
                </div>
                <p className="form-hint">
                  {password !== '' && passwordError
                    ? t(passwordError)
                    : t('Mindestens {min} Zeichen. Jetzt kopieren: gespeichert wird nur ein Hash.', { min: LOCK_PASSWORD_MIN })}
                </p>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setStep('kind')}>
                <ArrowLeft size={16} />
                {t('Zurück')}
              </button>
              <button type="submit" className="btn btn-primary" disabled={!!passwordError}>
                <Lock size={16} />
                {t('Sperren')}
              </button>
            </div>
          </form>
        )}
      </div>
    </Overlay>
  );
}
