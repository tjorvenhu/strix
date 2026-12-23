'use client';

import { Check, ChevronDown, Folder } from 'lucide-react';
import { scopeLabel } from '@/lib/haproxy/config';
import { useT } from '@/lib/i18n/react';
import { ShellMenu } from '@/ui/shell/ShellMenu';

/**
 * In welcher Gruppe ein Ziel liegt: klein im Kopf des Dialogs, aus jedem Schritt erreichbar.
 *
 * Kein Feld im Formular: die Gruppe ordnet nur, am Ziel ändert sie nichts, und neben der
 * Hauptdomain war sie so groß wie die eine Angabe, auf die es ankommt. Gibt es keine Wahl,
 * steht hier nichts.
 */
export default function GroupPick({
  value,
  options,
  onChange,
}: {
  value: string;
  options: readonly { name: string; label: string }[];
  onChange: (scope: string) => void;
}) {
  const { t } = useT();
  if (options.length < 2) return null;
  const label = options.find((option) => option.name === value)?.label ?? scopeLabel(value);
  return (
    <ShellMenu
      triggerClassName="group-pick"
      ariaLabel={t('Gruppe: {name}', { name: label })}
      trigger={
        <>
          <Folder size={14} aria-hidden="true" />
          <span className="group-pick__name">{label}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </>
      }
    >
      {(close) => (
        <>
          <p className="shell-menu__label">{t('Gruppe')}</p>
          {options.map((option) => (
            <button
              key={option.name}
              type="button"
              role="menuitem"
              className="shell-menu__item"
              aria-current={option.name === value || undefined}
              onClick={() => {
                close();
                onChange(option.name);
              }}
            >
              <Folder size={16} />
              {option.label}
              {option.name === value && <Check size={16} className="group-pick__check" />}
            </button>
          ))}
        </>
      )}
    </ShellMenu>
  );
}
