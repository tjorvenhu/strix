'use client';

import { useState } from 'react';
import { Upload } from 'lucide-react';
import FormDialog from '@/components/FormDialog';
import PemField from './PemField';
import { errorText } from '@/components/errorText';
import { useT } from '@/lib/i18n/react';

/**
 * Ein Zertifikat samt Schlüssel hochladen oder ein hochgeladenes ersetzen.
 *
 * Ein Baustein für zwei Stellen: die Zertifikatsseite (mit `apiFetch`) und den
 * Schritt „Einrichten" des Assistenten (mit seinem `call()`, er steht außerhalb
 * der App-Hülle). Deshalb schickt der Dialog nicht selbst, sondern ruft
 * `onUpload`; wirft das, bleibt er mit der Eingabe offen. Die Meldung geht an
 * `onError` (die Zertifikatsseite zeigt sie als Toast). Der Assistent hat keine
 * Toasts und gibt kein `onError` mit: dort steht sie im Dialog.
 *
 * Geprüft wird auf dem Server (`inspectUpload`): ob der Schlüssel passt, was
 * das Zertifikat abdeckt, ob es gilt. Hier nur, ob überhaupt etwas dasteht.
 * Der Schlüssel bleibt im Zustand dieses Dialogs und geht mit dem Schließen.
 */

export interface UploadBody {
  certificate: string;
  privateKey: string;
  replace: string | null;
}

interface Props {
  /** Die Datei, die ersetzt wird. `null`: ein neues Zertifikat. */
  replace: { file: string; domains: string[] } | null;
  /** Was das Zertifikat abdecken soll, falls das feststeht (Assistent). */
  expected?: string[];
  onUpload: (body: UploadBody) => Promise<void>;
  onError?: (message: string) => void;
  onClose: () => void;
}

/** Größer ist keine Kette mehr, das prüft auch der Server. */
const MAX_FILE = 100_000;

export default function CertificateUploadDialog({ replace, expected, onUpload, onError, onClose }: Props) {
  const { t } = useT();
  const [certificate, setCertificate] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function readFile(file: File, set: (text: string) => void) {
    if (file.size > MAX_FILE) {
      setError(t('Die Datei ist größer als 100 KB. Ein Zertifikat mit Kette ist kleiner.'));
      return;
    }
    setError('');
    set(await file.text());
  }

  async function submit() {
    if (!certificate.trim()) {
      setError(t('Bitte fügen Sie das Zertifikat ein.'));
      return;
    }
    setError('');
    setSaving(true);
    try {
      await onUpload({ certificate, privateKey, replace: replace?.file ?? null });
    } catch (err: unknown) {
      // `t()` um das Ganze: der Assistent wirft seinen Rückfall als Schlüssel, nicht übersetzt.
      const text = t(errorText(err, t('Das Zertifikat ließ sich nicht hochladen.')));
      if (onError) onError(text);
      else setError(text);
      setSaving(false);
    }
  }

  return (
    <FormDialog
      title={replace ? t('Zertifikat ersetzen') : t('Zertifikat hochladen')}
      subject={replace?.file}
      icon={Upload}
      submitLabel={replace ? t('Ersetzen') : t('Hochladen')}
      busy={saving}
      onSubmit={submit}
      onClose={onClose}
    >
      {expected && expected.length > 0 && (
        <p className="form-hint">{t('Es muss {domains} abdecken.', { domains: expected.join(', ') })}</p>
      )}
      {replace && replace.domains.length > 0 && (
        <p className="form-hint">
          {t('Bisher abgedeckt: {domains}. Das neue muss abdecken, was Ziele brauchen.', {
            domains: replace.domains.join(', '),
          })}
        </p>
      )}

      <PemField
        id="upload-certificate"
        label={t('Zertifikat mit Kette (PEM)')}
        hint={t(
          'Zuerst das Zertifikat der Domain, danach die Zwischenzertifikate. Eine fertige PEM-Datei für HAProxy mit dem Schlüssel darin geht auch, dann bleibt das Feld darunter leer.'
        )}
        rows={6}
        value={certificate}
        onChange={setCertificate}
        onFile={(file) => readFile(file, setCertificate)}
        disabled={saving}
      />
      <PemField
        id="upload-key"
        label={t('Privater Schlüssel (PEM)')}
        hint={t(
          'Unverschlüsselt, HAProxy fragt beim Laden nach keinem Passwort. Er geht direkt in die Datei auf dem Server und wird in Strix nicht gespeichert.'
        )}
        rows={4}
        kind="PRIVATE KEY"
        accept=".pem,.key,.txt"
        value={privateKey}
        onChange={setPrivateKey}
        onFile={(file) => readFile(file, setPrivateKey)}
        disabled={saving}
      />

      {error && <div className="alert alert-danger">{error}</div>}
    </FormDialog>
  );
}
