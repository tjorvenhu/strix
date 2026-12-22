/**
 * Was die Seite „Ziele“ der Seite der Gruppe aufträgt: dort stehen die Dialoge, die Rückfragen und
 * die Karten der laufenden Vorgänge. Wie `scopeHandover.ts` eine Modulvariable, einmal zu lesen.
 *
 * Bewusst nicht in der Adresse: sonst pausierte ein untergeschobener Link ein Ziel.
 */
export type TargetAction = 'duplicate' | 'lock' | 'pause' | 'delete';

let pending: { id: string; action: TargetAction } | null = null;

export function handOverTargetAction(id: string, action: TargetAction): void {
  pending = { id, action };
}

export function takeTargetAction(id: string): TargetAction | null {
  const action = pending?.id === id ? pending.action : null;
  pending = null;
  return action;
}
