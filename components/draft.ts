/**
 * Der Entwurf eines Formulars, oder `null`, wenn wieder dasteht, was gespeichert ist. Sonst bliebe ein
 * Reiter mit einer zurückgenommenen Eingabe als ungespeichert markiert.
 */
export function draftOf<T>(next: T, saved: T): T | null {
  return JSON.stringify(next) === JSON.stringify(saved) ? null : next;
}
