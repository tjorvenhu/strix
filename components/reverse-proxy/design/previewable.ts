import { defaultPageDesign, parsePageDesign, type PageDesign } from '@/lib/haproxy/page-design';
import { isHexColor } from '@/lib/branding/color';

/**
 * Was die Vorschau zeigt, solange ein Feld gerade nicht gültig ist: dort die
 * Vorgabe. Ein halb getippter Farbwert soll die Vorschau nicht leeren.
 */
export function previewable(draft: PageDesign, logoMax?: number): PageDesign {
  const color = (value: string | null) => (value !== null && isHexColor(value) ? value : null);
  const text = (value: string | null | undefined) => (value && value.trim() ? value : null);
  const parsed = parsePageDesign({
    ...draft,
    colors: {
      accent: color(draft.colors.accent),
      background: color(draft.colors.background),
      text: color(draft.colors.text),
    },
    errors: Object.fromEntries(
      Object.entries(draft.errors).map(([status, entry]) => [
        status,
        { title: text(entry?.title), text: text(entry?.text) },
      ])
    ),
    lock: { title: text(draft.lock.title), subtitle: text(draft.lock.subtitle), submit: text(draft.lock.submit) },
  }, undefined, logoMax);
  return parsed.ok ? parsed.design : defaultPageDesign();
}

