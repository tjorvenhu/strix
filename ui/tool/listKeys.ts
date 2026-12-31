/** Die Tasten einer Auswahlliste, ohne React: welcher Eintrag als nächster dran ist. */

interface ListEntry {
  label: string;
  disabled?: boolean;
}

const PAGE = 8;

/** Der Eintrag nach einer Taste. `null`: die Taste bewegt nichts. Gesperrte werden übersprungen, am Rand ist Schluss. */
export function moveInList(entries: readonly ListEntry[], current: number, key: string): number | null {
  const open = entries.flatMap((entry, index) => (entry.disabled ? [] : [index]));
  if (open.length === 0) return null;
  const last = open[open.length - 1];
  // Ohne einen gewählten beginnt es am Rand, von dem man kommt.
  const below = open.filter((index) => index > current);
  const above = open.filter((index) => index < current);
  switch (key) {
    case 'ArrowDown':
      return below[0] ?? (current < 0 ? open[0] : last);
    case 'ArrowUp':
      return above.at(-1) ?? (current < 0 ? last : open[0]);
    case 'PageDown':
      return below[Math.min(PAGE, below.length) - 1] ?? last;
    case 'PageUp':
      return above.at(-PAGE) ?? open[0];
    case 'Home':
      return open[0];
    case 'End':
      return last;
    default:
      return null;
  }
}

/**
 * Der Eintrag zu getippten Anfangsbuchstaben, `null` ohne Treffer. Derselbe Buchstabe mehrmals geht die
 * Einträge damit der Reihe nach durch, ein ganzes Wort bleibt beim ersten, der so beginnt.
 */
export function typeInList(entries: readonly ListEntry[], current: number, typed: string): number | null {
  const text = typed.toLowerCase();
  const repeated = [...text].every((letter) => letter === text[0]);
  const wanted = repeated ? text[0] : text;
  // Ein neuer Buchstabe sucht hinter dem jetzigen weiter, ein längeres Wort fängt bei ihm an.
  const start = Math.max(0, repeated ? current + 1 : current);
  for (let step = 0; step < entries.length; step += 1) {
    const index = (start + step) % entries.length;
    if (!entries[index].disabled && entries[index].label.toLowerCase().startsWith(wanted)) return index;
  }
  return null;
}
