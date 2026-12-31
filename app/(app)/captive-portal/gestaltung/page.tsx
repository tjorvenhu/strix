'use client';

import { useCallback, useMemo, useState } from 'react';
import { LayoutTemplate, Loader2, Palette, Save, Type, Undo2 } from 'lucide-react';
import AccessLock from '@/components/AccessLock';
import { useApp } from '@/components/AppShell';
import ErrorNote from '@/components/ErrorNote';
import { errorText } from '@/components/errorText';
import PageHeading from '@/components/PageHeading';
import ColorsSection from '@/components/reverse-proxy/design/ColorsSection';
import FooterField from '@/components/reverse-proxy/design/FooterField';
import LogoSection from '@/components/reverse-proxy/design/LogoSection';
import OverrideField from '@/components/reverse-proxy/design/OverrideField';
import PagePreview from '@/components/reverse-proxy/design/PagePreview';
import { previewable } from '@/components/reverse-proxy/design/previewable';
import Select from '@/components/Select';
import { SkeletonChart, SkeletonForm } from '@/components/Skeleton';
import { useToast } from '@/components/Toast';
import { useAllowed } from '@/components/useAllowed';
import { useMountedLoad } from '@/components/useMountedLoad';
import PortalIconSection from '@/components/portal/PortalIconSection';
import { accessDocument, accessIcon, SIGN_IN_TEXTS, signInPage, type AccessLook } from '@/lib/auth/access-page';
import { BRANDING_IMAGE_MAX_BYTES, checkImageBytes } from '@/lib/branding/branding';
import { DESIGN_TEXT_LIMITS, parsePageDesign, type LockTexts, type PageDesign, type PageMode } from '@/lib/haproxy/page-design';
import { formatNumber, LOCALE_NAMES, LOCALES, msgid, translate } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { grantedPage } from '@/lib/portal/granted-page';
import Link from '@/ui/tool/Link';

const MODES: { mode: PageMode; icon: typeof Palette; label: string; hint: string }[] = [
  { mode: 'standard', icon: LayoutTemplate, label: msgid('Wie die Fehlerseiten'), hint: msgid('Logo, Farben und Name wie auf den übrigen Seiten für Besucher.') },
  { mode: 'designed', icon: Palette, label: msgid('Selbst gestalten'), hint: msgid('Eigene Farben, eigenes Logo und eigene Texte nur für das Portal.') },
];

const PAGES = [
  { id: 'anmelden', label: msgid('Anmeldung') },
  { id: 'freigeschaltet', label: msgid('Nach der Anmeldung') },
] as const;
type PreviewId = (typeof PAGES)[number]['id'];

/** Beispiele für die Vorschau. Adressen aus der Dokumentation, wie überall in Strix. */
const SAMPLE = {
  addresses: [{ address: '203.0.113.7', minutes: 60 }],
  reachable: [
    { name: 'SSH', note: 'vpn.example.org:2222', href: null, icon: 'port' as const },
    { name: 'wiki.example.org', href: null, icon: 'website' as const },
  ],
};

/**
 * Das Aussehen der Portalseite: dieselben Felder und dieselbe Vorschau wie bei den Fehlerseiten. Die Seite
 * schickt Strix selbst, deshalb darf das Logo größer sein, und gespeichert gilt es sofort.
 */
export default function PortalDesignPage() {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t, locale } = useT();
  const editable = useAllowed()('PUT /api/haproxy/portal/design');
  const [look, setLook] = useState<AccessLook | null>(null);
  /** Erst beim Ändern belegt. */
  const [draft, setDraft] = useState<PageDesign | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [shown, setShown] = useState<PreviewId>('anmelden');

  const load = useCallback(async () => {
    try {
      const data = await (await apiFetch('/api/haproxy/portal/design')).json();
      if (!data.success) throw new Error(data.error);
      setLook(data.data);
      setError('');
    } catch (err) {
      setError(errorText(err, t('Das Design ließ sich nicht laden.')));
    }
  }, [apiFetch, t]);
  useMountedLoad(load);

  const current = draft ?? look?.portal ?? null;
  const parsed = useMemo(() => (current ? parsePageDesign(current, locale, BRANDING_IMAGE_MAX_BYTES) : null), [current, locale]);
  const problem = parsed && !parsed.ok ? parsed.error : null;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(look?.portal);

  const html = useMemo(() => {
    if (!look || !current) return '';
    const portal = previewable(current, BRANDING_IMAGE_MAX_BYTES);
    const page =
      shown === 'anmelden'
        ? signInPage({ portal: true, texts: portal.mode === 'designed' ? portal.lock : null, providers: [] })
        : grantedPage(SAMPLE.addresses, SAMPLE.reachable);
    return accessDocument(page, { ...look, portal });
  }, [look, current, shown]);

  const edit = (patch: Partial<PageDesign>) => current && setDraft({ ...current, ...patch });
  const setText = (field: keyof LockTexts, value: string | null) => current && edit({ lock: { ...current.lock, [field]: value } });

  async function readLogo(file: File) {
    const image = checkImageBytes(new Uint8Array(await file.arrayBuffer()), locale);
    if ('value' in image) return image.value;
    notify({ variant: 'error', title: t('Dieses Bild geht nicht'), message: image.error });
    return null;
  }

  async function save() {
    setSaving(true);
    try {
      const res = await apiFetch('/api/haproxy/portal/design', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ design: current }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setLook(data.data);
      setDraft(null);
      notify({ variant: 'success', message: t('Gespeichert. Die Portalseite zeigt es sofort.') });
    } catch (err) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Das Design ließ sich nicht speichern.')) });
    } finally {
      setSaving(false);
    }
  }

  // Nur, wo wirklich etwas von anderswo kommt: ohne eigene Darstellung ist es schlicht die Seite von Strix.
  const shared = look?.shared.mode === 'designed' && current?.mode !== 'designed';
  const source = shared
    ? { text: msgid('Logo, Farben und Name kommen von Ihren selbst gestalteten Fehlerseiten.'), href: '/reverse-proxy/fehlerseiten', link: msgid('Zu den Fehlerseiten') }
    : look?.brand
      ? {
          text: current?.mode === 'designed' ? msgid('Was hier leer bleibt, kommt aus der Darstellung: Logo, Name und Akzentfarbe.') : msgid('Logo, Name und Akzentfarbe kommen aus der Darstellung.'),
          href: '/system/darstellung',
          link: msgid('Zur Darstellung'),
        }
      : null;
  const fallback = (key: string) => translate(current?.locale ?? 'de', key);
  return (
    <>
      <div className="page-header">
        <PageHeading
          title={t('Portalseite gestalten')}
          note={t('Was Ihre Leute sehen, wenn sie sich am Captive Portal anmelden.')}
          back={{ href: '/captive-portal', label: t('Captive Portal') }}
        />
        <div className="page-actions">
          {dirty && (
            <button type="button" className="btn btn-secondary" onClick={() => setDraft(null)} disabled={saving}>
              <Undo2 size={16} />
              {t('Verwerfen')}
            </button>
          )}
          {editable && (
            <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!dirty || problem !== null || saving}>
              {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
              {t('Speichern')}
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}
      {problem && <div className="alert alert-danger sys-block"><ErrorNote text={problem} /></div>}

      {!current || !look ? (
        <div className="strix-design sys-block">
          <SkeletonForm fields={4} />
          <SkeletonChart />
        </div>
      ) : (
        <div className="strix-design sys-block">
          <AccessLock action="PUT /api/haproxy/portal/design">
            <div className="form-columns">
              <section className="form-section">
                <div className="form-section-head">
                  <span className="form-section-icon">
                    <LayoutTemplate size={17} />
                  </span>
                  <div>
                    <div className="form-section-title">{t('Aussehen')}</div>
                    <div className="form-section-sub">{t('Gilt für jede Seite des Portals.')}</div>
                  </div>
                </div>
                <div className="kind-grid strix-mode" role="radiogroup" aria-label={t('Aussehen')}>
                  {MODES.map(({ mode, icon: Icon, label, hint }) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={current.mode === mode}
                      className={`kind-card${current.mode === mode ? ' active' : ''}`}
                      onClick={() => edit({ mode })}
                    >
                      <span className="kind-card-icon"><Icon size={18} /></span>
                      <span className="kind-card-text">
                        <span className="kind-card-title">{t(label)}</span>
                        <span className="kind-card-sub">{t(hint)}</span>
                      </span>
                    </button>
                  ))}
                </div>
                {source && (
                  <div className="alert alert-info">
                    <span>
                      {t(source.text)} <Link href={source.href}>{t(source.link)}</Link>
                    </span>
                  </div>
                )}
                {current.mode === 'designed' && (
                  <div className="form-group">
                    <label className="form-label" htmlFor="portal-locale">{t('Sprache beim Öffnen')}</label>
                    <Select
                      id="portal-locale"
                      value={current.locale}
                      onChange={(value) => edit({ locale: value })}
                      options={LOCALES.map((entry) => ({ value: entry, label: LOCALE_NAMES[entry] }))}
                    />
                  </div>
                )}
              </section>

              {current.mode === 'designed' && (
                <>
                  <ColorsSection colors={current.colors} brandAccent={look.brand?.accent ?? null} onChange={(colors) => edit({ colors })} />
                  <LogoSection
                    logo={current.logo}
                    brand={current.brand}
                    branded={look.brand !== null}
                    info={t('Erlaubt sind SVG, PNG und WebP, geprüft am Inhalt der Datei. Strix verkleinert keine Bilder.')}
                    limit={t('Bis {max} KB.', { max: formatNumber(locale, BRANDING_IMAGE_MAX_BYTES / 1024) })}
                    read={readLogo}
                    onChange={edit}
                  />
                  <PortalIconSection own={current.icon ?? null} shown={accessIcon({ ...look, portal: previewable(current, BRANDING_IMAGE_MAX_BYTES) })} read={readLogo} onChange={(icon) => edit({ icon })} />
                  <section className="form-section">
                    <div className="form-section-head">
                      <span className="form-section-icon">
                        <Type size={17} />
                      </span>
                      <div>
                        <div className="form-section-title">{t('Texte')}</div>
                        <div className="form-section-sub">{t('Auf der Seite, auf der man sich anmeldet.')}</div>
                      </div>
                    </div>
                    <OverrideField label={t('Überschrift')} value={current.lock.title} fallback={fallback(SIGN_IN_TEXTS.title)} max={DESIGN_TEXT_LIMITS.title} onChange={(value) => setText('title', value)} />
                    <OverrideField label={t('Text')} value={current.lock.subtitle} fallback={fallback(SIGN_IN_TEXTS.portal)} max={DESIGN_TEXT_LIMITS.text} multiline onChange={(value) => setText('subtitle', value)} />
                    <OverrideField label={t('Knopf')} value={current.lock.submit} fallback={fallback(SIGN_IN_TEXTS.submit)} max={DESIGN_TEXT_LIMITS.submit} onChange={(value) => setText('submit', value)} />
                    <FooterField value={current.footer} onChange={(footer) => edit({ footer })} />
                  </section>
                </>
              )}
            </div>
          </AccessLock>

          <PagePreview
            html={html}
            title={t('Vorschau: {page}', { page: t(PAGES.find((entry) => entry.id === shown)!.label) })}
            pick={<Select<PreviewId> value={shown} onChange={setShown} options={PAGES.map(({ id, label }) => ({ value: id, label: t(label) }))} />}
          />
        </div>
      )}
    </>
  );
}
