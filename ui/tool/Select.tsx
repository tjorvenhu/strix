'use client';

import { useState, useRef, useEffect, useId, useLayoutEffect, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n/react';
import { ChevronDown } from 'lucide-react';
import { usePresence } from '../shell/usePresence';
import { moveInList, typeInList } from './listKeys';

/**
 * Dropdown primitive over the .custom-select classes.
 *
 * CSS alone is not enough: with the classes but no component, one page uses
 * them and every other one falls back to a raw <select>. A primitive that has
 * to be hand-assembled per page does not survive contact with the second page.
 *
 * The list floats in `document.body` (portal, `position: fixed`) and not
 * below the trigger in the DOM: inside a dialog the body scrolls
 * (`overflow-y: auto`), and an absolutely placed list was cut off at its
 * bottom edge, so one had to scroll inside the dialog to reach it. Where there
 * is not enough room below, it opens upwards.
 *
 * Keyboard: the focus moves into the list (or its filter field) and the current
 * option is announced through `aria-activedescendant`. Choosing and Escape put
 * it back on the trigger.
 */

/** Gap between trigger and list, and minimum distance to the window edge. */
const GAP = 6;
/** Height the list wants at most (the 240 px from the stylesheet), plus the search field. */
const LIST_MAX = 240;
const SEARCH_EXTRA = 52;
/** Typed letters belong to one word as long as they follow each other this quickly. */
const TYPING_MS = 700;
/** A single visible character without a modifier, i.e. somebody is typing. */
const isLetter = (event: KeyboardEvent) => event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;

/** Where the floating list goes: below or above the trigger, as wide as it. */
function placement(trigger: HTMLElement, searchable: boolean): CSSProperties {
  const rect = trigger.getBoundingClientRect();
  const wanted = LIST_MAX + (searchable ? SEARCH_EXTRA : 0);
  const below = window.innerHeight - rect.bottom - GAP * 2;
  const above = rect.top - GAP * 2;
  const up = below < Math.min(wanted, 180) && above > below;
  const room = Math.max(120, Math.min(wanted, up ? above : below));
  return {
    position: 'fixed',
    left: rect.left,
    width: rect.width,
    maxHeight: room,
    ...(up ? { bottom: window.innerHeight - rect.top + GAP, top: 'auto' } : { top: rect.bottom + GAP }),
    transformOrigin: up ? 'bottom center' : 'top center',
  };
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  /** Secondary line, e.g. a host or a fingerprint. */
  hint?: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** Reason shown when disabled, as a short sentence for the user. */
  disabledReason?: string;
}

interface SelectProps<T extends string> {
  value: T | null;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  placeholder?: string;
  /** Shown in the dropdown when there is nothing to pick. */
  emptyText?: string;
  disabled?: boolean;
  id?: string;
  /** A filter field at the top of the list, for long lists (countries).
   *  Matches label and value, case-insensitive. */
  searchable?: boolean;
  searchPlaceholder?: string;
}

export default function Select<T extends string>({
  value,
  onChange,
  options,
  placeholder,
  emptyText,
  disabled = false,
  id,
  searchable = false,
  searchPlaceholder,
}: SelectProps<T>) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Die Liste bleibt beim Schließen noch so lange im Baum, wie sie ausblendet.
  const { mounted, closing } = usePresence(open);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<CSSProperties | null>(null);
  const listId = useId();
  /** The option the keyboard is on, as an index into `visible`. */
  const [current, setCurrent] = useState(-1);
  const typed = useRef({ text: '', at: 0 });

  // Folgt dem Auslöser, wenn der Dialog oder die Seite scrollt oder das Fenster
  // seine Größe ändert. `capture`: auch das Scrollen eines inneren Kastens.
  useLayoutEffect(() => {
    if (!mounted) return;
    const place = () => {
      if (triggerRef.current) setPosition(placement(triggerRef.current, searchable));
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [mounted, searchable]);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, [open]);

  // Leer beim nächsten Öffnen: ein stehengebliebener Filter zeigte sonst eine
  // Liste, in der scheinbar Einträge fehlen.
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const selected = options.find((o) => o.value === value);
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? options.filter(
        (o) => o.label.toLowerCase().includes(needle) || o.value.toLowerCase().includes(needle)
      )
    : options;

  function show(at: number) {
    typed.current = { text: '', at: 0 };
    setCurrent(at);
    setOpen(true);
  }

  /** Where the list starts: at the chosen option, otherwise at the first one that can be picked. */
  const startAt = () => {
    const chosen = options.findIndex((o) => o.value === value);
    return chosen >= 0 ? chosen : options.findIndex((o) => !o.disabled);
  };

  function close() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  function choose(option: SelectOption<T> | undefined) {
    if (!option || option.disabled) return;
    // First the focus: a dialog opened by `onChange` remembers where it came from.
    close();
    onChange(option.value);
  }

  function jump({ key, timeStamp }: KeyboardEvent, from: number): number | null {
    const text = timeStamp - typed.current.at < TYPING_MS ? typed.current.text + key : key;
    typed.current = { text, at: timeStamp };
    return typeInList(options, from, text);
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (open) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      show(startAt());
    } else if (isLetter(event) && event.key !== ' ') {
      event.preventDefault();
      const start = startAt();
      show(start);
      if (searchable) {
        setQuery(event.key);
        setCurrent(0);
      } else setCurrent(jump(event, start) ?? start);
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const typing = searchable || (typed.current.text !== '' && event.timeStamp - typed.current.at < TYPING_MS);
    if (event.key === 'Escape') {
      // Marked as handled, otherwise the dialog around it closes as well.
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') {
      // From the trigger on, the browser moves the focus itself.
      close();
    } else if (event.key === 'Enter' || (event.key === ' ' && !typing)) {
      event.preventDefault();
      choose(visible[current]);
    } else if (searchable && (event.key === 'Home' || event.key === 'End')) {
      // They move the caret in the filter field.
    } else {
      const next = moveInList(visible, current, event.key) ?? (!searchable && isLetter(event) ? jump(event, current) : null);
      if (next !== null) setCurrent(next);
      if (next !== null || (!searchable && isLetter(event))) event.preventDefault();
    }
  }

  // The list exists only once it has a place, and focusing it before would scroll the page.
  const placed = position !== null;
  useEffect(() => {
    if (!open || !placed) return;
    // `autoFocus` alone misses a list that is reopened while it is still fading out.
    const target = searchable ? listRef.current?.querySelector('input') : listRef.current;
    target?.focus({ preventScroll: true });
  }, [open, placed, searchable]);

  const optionId = (index: number) => `${listId}-${index}`;
  const activeId = visible[current] ? optionId(current) : undefined;
  useEffect(() => {
    if (open && placed && activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [open, placed, activeId]);

  return (
    <div className="custom-select" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        className={`custom-select-trigger ${open ? 'open' : ''}`}
        onClick={() => (open ? setOpen(false) : show(startAt()))}
        onKeyDown={onTriggerKeyDown}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
      >
        {selected ? (
          <>
            {selected.icon}
            <span className="custom-select-value" data-tooltip={selected.label} data-tooltip-cut>
              {selected.label}
            </span>
          </>
        ) : (
          <span className="placeholder">{placeholder ?? t('Bitte auswählen…')}</span>
        )}
        <ChevronDown size={16} className="chevron" />
      </button>

      {mounted && position && createPortal(
        <div
          ref={listRef}
          className={closing ? 'custom-select-dropdown is-floating is-closing' : 'custom-select-dropdown is-floating'}
          style={position}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-activedescendant={searchable ? undefined : activeId}
          onKeyDown={onListKeyDown}
          inert={closing}
        >
          {searchable && (
            <input
              className="form-input custom-select-search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCurrent(0);
              }}
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={activeId}
              aria-label={searchPlaceholder ?? t('Suchen')}
              placeholder={searchPlaceholder ?? t('Suchen')}
              autoFocus
              autoComplete="off"
              spellCheck={false}
            />
          )}
          {visible.length === 0 ? (
            <div className="custom-select-empty">
              {needle ? t('Kein Treffer') : (emptyText ?? t('Keine Einträge vorhanden'))}
            </div>
          ) : (
            visible.map((option, index) => (
              <div
                key={option.value}
                id={optionId(index)}
                role="option"
                aria-selected={option.value === value}
                aria-disabled={option.disabled || undefined}
                className={`custom-select-option${option.value === value ? ' active' : ''}${index === current ? ' is-current' : ''}`}
                style={
                  option.disabled ? { opacity: 0.45, cursor: 'not-allowed' } : undefined
                }
                data-tooltip={option.disabled ? option.disabledReason : undefined}
                // Not on enter: scrolling by keyboard moves options under a resting pointer.
                onMouseMove={() => !option.disabled && index !== current && setCurrent(index)}
                onClick={() => choose(option)}
              >
                {option.icon}
                <span className="custom-select-text">
                  {/*
                    Gekürzt wie der Hinweis darunter, und nicht nur der.
                    Eine nackte Beschriftung reicht hier nicht: ein Wort ohne
                    Leerzeichen (`kunden_shop_staging_intern`) bricht nicht
                    um, also würde die Liste breiter als ihr Kasten. Und weil
                    `overflow-y: auto` den Browser auch `overflow-x` auf `auto`
                    setzen lässt, bekäme die Auswahl eine waagerechte Leiste —
                    in einem Aufklappmenü die Sorte Bedienelement, die man beim
                    Zielen auf einen Eintrag versehentlich zieht.
                  */}
                  <span className="custom-select-label" data-tooltip={option.label} data-tooltip-cut>
                    {option.label}
                  </span>
                  {(option.hint || option.disabledReason) && (
                    <span
                      style={{
                        fontSize: '0.75rem',
                        color: 'var(--text-tertiary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {option.disabled ? option.disabledReason : option.hint}
                    </span>
                  )}
                </span>
              </div>
            ))
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
