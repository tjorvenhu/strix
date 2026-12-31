/**
 * Ob ein Klick auf den Hintergrund eines Fensters gemeint war.
 *
 * Der Browser meldet den `click` am gemeinsamen Vorfahren von Drücken und Loslassen. Wer in einem Feld
 * Text markiert und die Maus erst neben dem Fenster loslässt, hätte sonst den Hintergrund angeklickt,
 * und das Fenster ginge samt Eingabe zu.
 */
export class BackdropClick {
  private pressed = false
  private released = false

  press(onBackdrop: boolean): void {
    this.pressed = onBackdrop
    this.released = false
  }

  release(onBackdrop: boolean): void {
    this.released = onBackdrop
  }

  /** Am `click`: gilt einmal. */
  take(onBackdrop: boolean): boolean {
    const meant = onBackdrop && this.pressed && this.released
    this.pressed = this.released = false
    return meant
  }
}

/**
 * Wohin der Tabulator springt, damit der Fokus im Fenster bleibt. `null`: der Browser macht es
 * richtig. `index` ist die Stelle des Fokus unter den `count` erreichbaren Elementen, `-1` außerhalb.
 */
export function wrapFocus(count: number, index: number, back: boolean): number | null {
  if (count === 0) return null
  if (index === -1) return back ? count - 1 : 0
  if (back) return index === 0 ? count - 1 : null
  return index === count - 1 ? 0 : null
}
