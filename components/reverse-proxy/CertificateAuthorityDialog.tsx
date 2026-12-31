'use client';

import { useState } from 'react';
import { Upload } from 'lucide-react';
import FormDialog from '@/components/FormDialog';
import PemField from './PemField';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { errorText } from '@/components/errorText';
import { useT } from '@/lib/i18n/react';

/**
 * Eine Zertifizierungsstelle hinterlegen oder die Datei einer hinterlegten
 * austauschen.
 *
 * Geprüft wird auf dem Server (`inspectCaUpload`): lesbares PEM, kein privater
 * Schlüssel, nicht abgelaufen, ein Zertifikat, das als Vertrauensanker taugt.
 * Hier nur, ob überhaupt etwas dasteht. Der Dialog schickt nicht selbst: wirft
 * `onSave`, bleibt er mit der Eingabe offen, und die Meldung geht als Toast an
 * `onError`.
 */

export interface AuthorityBody {
  name: string;
  /** Fehlt beim Ersetzen: es geht nur um die Sperrliste. */
  certificate?: string;
  /** Leer: die Sperrliste entfernen. Fehlt es, bleibt sie, wie sie ist. */
  crl?: string;
  replace: boolean;
}

interface Props {
  /** Die Stelle, deren Datei ausgetauscht wird. `null`: eine neue. */
  replace: { name: string; usedBy: string[]; crl: boolean } | null;
  onSave: (body: AuthorityBody) => Promise<void>;
  onError: (message: string) => void;
  onClose: () => void;
}

/** Größer ist kein Bündel mehr, das prüft auch der Server (`MAX_CA_INPUT`). */
const MAX_FILE = 300_000;
const MAX_CRL_FILE = 1_000_000;

/** Zertifizierungsstellen liefern Sperrlisten oft binär aus (DER). Der Server nimmt sie dann als Base64. */
async function readCrl(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  if (text.includes('-----BEGIN')) return text;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export default function CertificateAuthorityDialog({ replace, onSave, onError, onClose }: Props) {
  const { t } = useT();
  const [name, setName] = useState(replace?.name ?? '');
  const [certificate, setCertificate] = useState('');
  const [crl, setCrl] = useState('');
  const [dropCrl, setDropCrl] = useState(false);
  const [crlOpen, setCrlOpen] = useState(replace?.crl ?? false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function readFile(picked: File) {
    if (picked.size > MAX_FILE) {
      setError(t('Die Datei ist größer als 300 KB. Eine Zertifizierungsstelle mit Zwischenstellen ist kleiner.'));
      return;
    }
    setError('');
    setCertificate(await picked.text());
    // Der Dateiname ist meist schon ein brauchbarer Name: `Intern Root CA.crt` wird `intern-root-ca`.
    if (!replace && !name.trim()) {
      const suggestion = picked.name
        .replace(/\.[A-Za-z0-9]+$/, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/, '');
      if (suggestion) setName(suggestion);
    }
  }

  async function submit() {
    if (!name.trim()) {
      setError(t('Bitte geben Sie der Zertifizierungsstelle einen Namen.'));
      return;
    }
    const listed = dropCrl ? { crl: '' } : crl.trim() ? { crl: crl.trim() } : {};
    if (!certificate.trim() && (!replace || Object.keys(listed).length === 0)) {
      setError(t('Bitte fügen Sie das Zertifikat der Zertifizierungsstelle ein.'));
      return;
    }
    setError('');
    setSaving(true);
    try {
      await onSave({ name: name.trim().toLowerCase(), ...(certificate.trim() ? { certificate } : {}), ...listed, replace: replace !== null });
    } catch (err: unknown) {
      onError(errorText(err, t('Die Zertifizierungsstelle ließ sich nicht hinterlegen.')));
      setSaving(false);
    }
  }

  return (
    <FormDialog
      title={replace ? t('Zertifizierungsstelle ersetzen') : t('Zertifizierungsstelle hinterlegen')}
      subject={replace?.name}
      icon={Upload}
      submitLabel={replace ? t('Ersetzen') : t('Hinterlegen')}
      busy={saving}
      onSubmit={submit}
      onClose={onClose}
    >
      {/* Die Folge steht sichtbar da: sie tritt mit dem Klick ein, nicht später. */}
      {replace && replace.usedBy.length > 0 && (
        <div className="alert alert-warning">
          {t(
            'HAProxy lädt danach neu. Ziele, deren Zertifikat die neue Datei nicht bestätigt, sind dann nicht mehr erreichbar (503): {list}.',
            { list: replace.usedBy.join(', ') }
          )}
        </div>
      )}

      {!replace && (
        <div className="form-group">
          <div className="form-label-row">
            <label className="form-label" htmlFor="authority-name">
              {t('Name')}
            </label>
            <InfoHint
              text={t(
                'Unter diesem Namen wählen Sie die Stelle am Ziel aus. Kleinbuchstaben, Ziffern und Bindestriche, höchstens 40 Zeichen. Danach lässt er sich nicht ändern.'
              )}
            />
          </div>
          <input
            id="authority-name"
            className="form-input mono"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="intern-root"
            maxLength={40}
            disabled={saving}
            spellCheck={false}
            autoComplete="off"
          />
        </div>
      )}

      <PemField
        id="authority-certificate"
        label={t('Zertifikat der Zertifizierungsstelle (PEM)')}
        hint={t(
          'Das Zertifikat der Stelle, die die Zertifikate Ihrer Ziele ausstellt. Stellt eine Zwischenstelle aus, fügen Sie Root und Zwischenstelle hintereinander ein. Kein privater Schlüssel: der gehört nicht auf diesen Server. Ein selbst signiertes Zertifikat eines Ziels geht auch, dann nimmt HAProxy genau dieses an.'
        )}
        rows={8}
        value={certificate}
        onChange={setCertificate}
        onFile={readFile}
        disabled={saving}
      />

      {replace && <span className="form-hint">{t('Leer lassen, wenn nur die Sperrliste neu ist.')}</span>}

      <div className="form-subsection">
        <div className="form-subsection-head">
          <div>
            <div className="form-label-row">
              <div className="form-section-title">{t('Sperrliste')}</div>
              <InfoHint
                text={t(
                  'Welche Client-Zertifikate dieser Stelle nicht mehr gelten, obwohl sie noch nicht abgelaufen sind. Nur für Ziele, die Zertifikate von Besuchern verlangen. Eine Sperrliste gilt oft nur Tage: danach lehnt HAProxy jedes Zertifikat ab, bis die neue da ist. Strix erinnert vorher. Zwischenstellen brauchen ihre eigene, alle Listen kommen hintereinander in das Feld.'
                )}
              />
            </div>
            <div className="form-section-sub">{t(crlOpen ? 'Muss vor ihrem Ablauf ersetzt werden.' : 'Freiwillig, für zurückgezogene Client-Zertifikate.')}</div>
          </div>
          {!replace?.crl && (
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={crlOpen}
                onChange={(event) => {
                  setCrlOpen(event.target.checked);
                  if (!event.target.checked) setCrl('');
                }}
                disabled={saving}
                aria-label={t('Sperrliste')}
              />
              <span className="toggle-slider" />
            </label>
          )}
        </div>
        {crlOpen && !dropCrl && (
          <PemField
            id="authority-crl"
            label={t(replace?.crl ? 'Neue Sperrliste (PEM)' : 'Sperrliste (PEM)')}
            hint={t('Als Text einfügen oder die Datei der Zertifizierungsstelle laden, .crl oder .pem.')}
            rows={5}
            kind="X509 CRL"
            accept=".crl,.pem,.txt"
            value={crl}
            onChange={setCrl}
            onFile={async (file) => {
              if (file.size > MAX_CRL_FILE) return setError(t('Die Sperrliste ist größer als 1 MB.'));
              setError('');
              setCrl(await readCrl(file));
            }}
            disabled={saving}
          />
        )}
        {replace?.crl && (
          <label className="form-list-row">
            <span className="toggle-switch">
              <input type="checkbox" checked={dropCrl} onChange={(event) => setDropCrl(event.target.checked)} disabled={saving} />
              <span className="toggle-slider" />
            </span>
            <span>{t('Sperrliste entfernen')}</span>
          </label>
        )}
        {dropCrl && <div className="alert alert-warning">{t('Zurückgezogene Zertifikate gelten danach wieder, bis sie ablaufen.')}</div>}
      </div>

      {error && <div className="alert alert-danger">{error}</div>}
    </FormDialog>
  );
}
