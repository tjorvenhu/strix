'use client';

import { Palette } from 'lucide-react';
import type { DesignColors } from '@/lib/haproxy/page-design';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { followsSystem, STATIC_THEME_DEFAULTS } from '@/ui/static/page';
import ColorField from '../ColorField';

const COLOR_FIELDS: { key: keyof DesignColors; label: string; hint: string }[] = [
  {
    key: 'accent',
    label: msgid('Akzent'),
    hint: msgid('Knöpfe und Fokusrahmen. Die Schrift auf dem Knopf wird hell oder dunkel, je nachdem, was mehr Kontrast hat.'),
  },
  {
    key: 'background',
    label: msgid('Hintergrund'),
    hint: msgid('Die Fläche der Seite. Karte und Kopfleiste werden daraus abgeleitet: auf hellem Grund weiß, auf dunklem etwas heller als der Grund.'),
  },
  {
    key: 'text',
    label: msgid('Text'),
    hint: msgid('Überschrift und Fließtext. Gedämpfter Text und Rahmen entstehen als Mischung aus Text und Hintergrund.'),
  },
];

/** Die drei Farben einer Seite, für die Fehlerseiten und das Captive Portal. */
export default function ColorsSection({
  colors,
  brandAccent,
  onChange,
}: {
  colors: DesignColors;
  /** Die Akzentfarbe aus der Darstellung, sie gilt ohne eigene. */
  brandAccent: string | null;
  onChange: (next: DesignColors) => void;
}) {
  const { t } = useT();
  return (
    <section className="form-section">
      <div className="form-section-head">
        <span className="form-section-icon">
          <Palette size={17} />
        </span>
        <div>
          <div className="form-section-title">{t('Farben')}</div>
          <div className="form-section-sub">
            {brandAccent
              ? t('Leer heißt: Akzent aus der Darstellung, sonst die Farbe von Strix.')
              : t('Leer heißt: die Farbe von Strix.')}
          </div>
        </div>
      </div>
      {COLOR_FIELDS.map((field) => (
        <ColorField
          key={field.key}
          label={t(field.label)}
          hint={t(field.hint)}
          value={colors[field.key]}
          fallback={(field.key === 'accent' ? brandAccent : null) ?? STATIC_THEME_DEFAULTS[field.key]}
          onChange={(value) => onChange({ ...colors, [field.key]: value })}
        />
      ))}
      {!followsSystem(colors) ? (
        <span className="form-hint">{t('Mit diesem dunklen Hintergrund ist die Seite immer dunkel.')}</span>
      ) : Object.values(colors).some(Boolean) || brandAccent ? (
        <span className="form-hint">{t('Im dunklen Modus rechnet Strix passende dunkle Töne daraus.')}</span>
      ) : null}
    </section>
  );
}
