'use client';

import { useMemo } from 'react';
import Select from '@/components/Select';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useT } from '@/lib/i18n/react';
import { formatNumber } from '@/lib/i18n';
import { DESIGN_PAGES, designPageHtml, designPageLabel, designPageSizes } from '@/lib/haproxy/design-pages';
import { PAGE_MAX_BYTES, type PageDesign } from '@/lib/haproxy/page-design';
import type { PageBrand } from '@/lib/haproxy/page-brand';
import PagePreview from './design/PagePreview';

/**
 * Die Vorschau einer Fehlerseite oder der Passwortabfrage.
 *
 * ── Was hier zu sehen ist ──
 *
 * Das Dokument, das HAProxy ausliefern würde, Zeichen für Zeichen: dieselbe
 * Funktion, mit der die Route die Datei schreibt (`designPageHtml`), gerechnet
 * im Browser mit dem Entwurf aus dem Formular. Eine eigene Fassung für die
 * Vorschau gibt es nicht, also auch keine, die anders aussehen könnte als das
 * Ergebnis.
 */

interface DesignPreviewProps {
  design: PageDesign;
  /** Die Darstellung, aus der die Seiten Logo, Name und Farbe nehmen. */
  brand: PageBrand | null;
  pageId: string;
  onPageChange: (id: string) => void;
}

export default function DesignPreview({ design, brand, pageId, onPageChange }: DesignPreviewProps) {
  const { t, locale } = useT();
  const page = DESIGN_PAGES.find((entry) => entry.id === pageId) ?? DESIGN_PAGES[0];
  const html = useMemo(() => designPageHtml(page, design, brand), [page, design, brand]);
  const largest = useMemo(() => designPageSizes(design, brand)[0], [design, brand]);

  const over = largest.bytes > PAGE_MAX_BYTES;

  return (
    <PagePreview
      html={html}
      title={t('Vorschau: {page}', { page: designPageLabel(page, t) })}
      pick={
        <Select
          value={page.id}
          onChange={onPageChange}
          options={DESIGN_PAGES.map((entry) => ({
            value: entry.id,
            label: designPageLabel(entry, t),
            hint: t(entry.hint),
          }))}
        />
      }
    >
      <div className="form-group">
        <div className="form-label-row">
          <span className="form-label">
            {t('Größte Seite: {bytes} von {max} Bytes', {
              bytes: formatNumber(locale, largest.bytes),
              max: formatNumber(locale, PAGE_MAX_BYTES),
            })}
          </span>
          <InfoHint
            position="left"
            text={t(
              'HAProxy hält jede dieser Seiten samt Logo in einem Puffer von {buffer} Bytes. Eine größere Fehlerdatei lehnt es beim Laden ab, eine größere Passwortabfrage beantwortet es mit dem Fehler 500. Strix speichert deshalb kein Design, bei dem eine Seite über {max} Bytes kommt.',
              { buffer: formatNumber(locale, 16_384), max: formatNumber(locale, PAGE_MAX_BYTES) }
            )}
          />
        </div>
        <div className={`strix-meter${over ? ' is-over' : ''}`}>
          <i style={{ width: `${Math.min(100, (largest.bytes / PAGE_MAX_BYTES) * 100)}%` }} />
        </div>
        <span className="form-hint">{t('Am größten ist „{page}“.', { page: designPageLabel(largest.page, t) })}</span>
      </div>
    </PagePreview>
  );
}
