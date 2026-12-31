/** Fenster mit Einzelheiten, von jeder Seite aus zu öffnen. Gezeigt werden sie von `DetailHost`, einmal im Rahmen. */

export interface Detail {
  kind: 'address' | 'account';
  value: string;
}

const listeners = new Set<(detail: Detail) => void>();

export function openDetail(detail: Detail): void {
  for (const listener of listeners) listener(detail);
}

export function subscribeDetails(listener: (detail: Detail) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
