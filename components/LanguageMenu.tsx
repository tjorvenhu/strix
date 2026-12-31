'use client';

import { Check, Languages, Loader2 } from 'lucide-react';
import { useAccountLocale } from '@/components/useAccountLocale';
import { LOCALES, LOCALE_NAMES } from '@/lib/i18n/locale';
import { useT } from '@/lib/i18n/react';
import { ShellMenu } from '@/ui/shell/ShellMenu';

/** Die Sprache in der Kopfzeile, neben den Farben. Dieselbe Wahl steht unter „Konto“. */
export default function LanguageMenu() {
  const { t, locale } = useT();
  const { saving, choose } = useAccountLocale();
  const label = t('Sprache: {name}', { name: LOCALE_NAMES[locale] });
  return (
    <div className="shell-language">
      <ShellMenu
        triggerClassName="shell-icon-btn"
        ariaLabel={label}
        tooltip={label}
        trigger={saving ? <Loader2 size={18} className="spin" aria-hidden="true" /> : <Languages size={18} aria-hidden="true" />}
      >
        {(close) => (
          <>
            <p className="shell-menu__label">{t('Sprache')}</p>
            {LOCALES.map((option) => (
              <button
                key={option}
                type="button"
                role="menuitem"
                className="shell-menu__item"
                lang={option}
                aria-current={option === locale || undefined}
                disabled={saving}
                onClick={() => {
                  close();
                  void choose(option);
                }}
              >
                {LOCALE_NAMES[option]}
                {option === locale && <Check size={16} className="shell-menu__check" />}
              </button>
            ))}
          </>
        )}
      </ShellMenu>
    </div>
  );
}
