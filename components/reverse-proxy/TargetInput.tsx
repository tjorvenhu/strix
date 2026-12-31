'use client';

import { useCallback, useEffect, useId, useState, type KeyboardEvent } from 'react';
import { Box, CircleAlert, CircleCheck, Loader2 } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useMountedLoad } from '@/components/useMountedLoad';
import { isValidBackendTarget } from '@/lib/haproxy/config';
import type { TargetCheck, TargetSuggestion } from '@/lib/haproxy/target-help';
import { useT } from '@/lib/i18n/react';

const SHOWN = 6;
const TYPING_MS = 500;

/** Was sich auf diesem Server als Ziel anbietet. Einmal je Dialog geladen, ohne Antwort leer. */
export function useTargetSuggestions(): TargetSuggestion[] {
  const { apiFetch } = useApp();
  const [suggestions, setSuggestions] = useState<TargetSuggestion[]>([]);
  useMountedLoad(
    useCallback(async () => {
      try {
        const res = await apiFetch('/api/haproxy/target-help');
        const body = await res.json();
        if (body.success) setSuggestions(body.data.suggestions as TargetSuggestion[]);
      } catch {
        // Die Vorschläge sind eine Hilfe, kein Teil der Eingabe.
      }
    }, [apiFetch])
  );
  return suggestions;
}

/**
 * Ein Feld für die Adresse eines Ziels. Es schlägt die Container dieses Servers vor und sagt,
 * ob unter der Adresse etwas antwortet. Beides ist Auskunft: speichern geht auch, wenn der Dienst
 * noch nicht läuft.
 *
 * Die Liste sieht aus wie die der Domains (`DomainInput`) und bedient sich genauso.
 */
export default function TargetInput({
  id,
  value,
  onChange,
  suggestions,
  onAnswer,
  ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  suggestions: readonly TargetSuggestion[];
  /** Unter der Adresse antwortet etwas, mit HTTPS oder ohne. */
  onAnswer?: (target: string, https: boolean) => void;
  ariaLabel?: string;
}) {
  const { apiFetch } = useApp();
  const { t } = useT();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [checked, setChecked] = useState<{ target: string; result: TargetCheck | null } | null>(null);

  const needle = value.trim().toLowerCase();
  const matches = open
    ? suggestions
        .filter(({ target, name }) => target !== needle && (target.includes(needle) || name.toLowerCase().includes(needle)))
        .slice(0, SHOWN)
    : [];
  const current = Math.min(active, Math.max(0, matches.length - 1));

  const target = isValidBackendTarget(value.trim()) ? value.trim() : null;
  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch('/api/haproxy/target-help', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target }),
        });
        const body = await res.json();
        if (cancelled) return;
        const result = body.success ? (body.data as TargetCheck) : null;
        setChecked({ target, result });
        if (result && result.https !== null) onAnswer?.(target, result.https);
      } catch {
        // Ohne Auskunft steht nichts da.
        if (!cancelled) setChecked({ target, result: null });
      }
    }, TYPING_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `onAnswer` entsteht bei jedem Rendern neu und soll keine neue Prüfung auslösen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiFetch, target]);

  function pick(entry: TargetSuggestion) {
    onChange(entry.target);
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (matches.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + matches.length) % matches.length);
    } else if (event.key === 'Enter' && !target) {
      event.preventDefault();
      pick(matches[current]);
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      setOpen(false);
    }
  }

  const answered = target !== null && checked?.target === target;
  const result = answered ? checked.result : null;

  return (
    <div className="target-input">
      <div className="custom-select strix-domain-input">
        <input
          id={id}
          className="form-input"
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          placeholder="10.0.0.20:8080"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={ariaLabel}
        />
        {matches.length > 0 && (
          <div className="custom-select-dropdown" id={listId} role="listbox" aria-label={t('Container auf diesem Server')}>
            {matches.map((entry, index) => (
              <div
                key={entry.target}
                role="option"
                aria-selected={index === current}
                className={`custom-select-option${index === current ? ' active' : ''}`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(entry);
                }}
                onMouseEnter={() => setActive(index)}
              >
                <Box size={14} className="icon" />
                <span>{entry.name}</span>
                <span className="mono target-input__address">{entry.target}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {target && (!answered || result) && (
        <span className={`strix-dns-state ${result ? (result.reachable ? 'is-matches' : 'is-elsewhere') : 'is-checking'} target-input__state`} role="status">
          {!result ? <Loader2 size={14} className="spin" /> : result.reachable ? <CircleCheck size={14} /> : <CircleAlert size={14} />}
          {!result
            ? t('Wird geprüft…')
            : result.reachable
              ? result.https
                ? t('Antwortet, spricht HTTPS')
                : t('Antwortet')
              : t('Antwortet nicht. Läuft der Dienst, und stimmt der Port?')}
        </span>
      )}
    </div>
  );
}
