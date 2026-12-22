/**
 * Ein Wert, dessen geänderte Zeichen hereinrollen, etwa eine Kennzahl, die alle
 * paar Sekunden neu kommt. Gleiche Zeichen an gleicher Stelle bewegen sich nicht.
 * Vorgelesen wird der ganze Wert, nicht jedes Zeichen.
 */
export function Roll({ value }: { value: string }) {
  // Von rechts gezählt: aus 999 wird 1.000, und die Einer bleiben die Einer.
  const chars = [...value]
  return (
    <span className="roll">
      <span className="sr-only">{value}</span>
      <span aria-hidden="true">
        {chars.map((char, index) => (
          <span key={`${chars.length - index}${char}`} className="roll__char">
            {char}
          </span>
        ))}
      </span>
    </span>
  )
}
