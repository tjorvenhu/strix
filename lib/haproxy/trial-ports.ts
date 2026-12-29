/**
 * Probe auf anderen Ports: HAProxy läuft vollständig, lauscht aber neben den Ports, die in der
 * Konfiguration gemeint sind (8080 statt 80, 8443 statt 443).
 *
 * ── Warum es das gibt ──
 *
 * Auf dem Server kann schon ein HAProxy laufen, das abgelöst werden soll. HAProxy bindet mit
 * SO_REUSEPORT: startet ein zweites als root auf denselben Ports, scheitert das nicht, sondern
 * der Kernel verteilt die Verbindungen auf beide. Das neue bekäme sofort die Hälfte des Verkehrs,
 * auch wenn es noch kein einziges Ziel kennt. Dieselbe Eigenschaft macht die Übergabe ohne Lücke
 * möglich, sobald beide dasselbe ausliefern (docs/installation.md, „Umzug von einem HAProxy auf dem Host“).
 *
 * ── Wie es in der Datei steht ──
 *
 * Über jeder verschobenen Zeile steht die eigentliche als Kommentar:
 *
 *     # STRIX PROBE: bind :443 ssl crt /etc/haproxy/certs/
 *     bind :8443 ssl crt /etc/haproxy/certs/
 *
 * So bleibt die Datei die einzige Wahrheit: es gibt keinen zweiten Merker, und wer sie von Hand
 * liest, sieht beides. Wer Bindungen liest oder schreibt, rechnet mit den gemeinten Ports
 * (`inRealPorts`), sonst schriebe eine geänderte Weiterleitung den Probeport fest.
 *
 * Rein. `tests/haproxy/trial-ports.test.ts`.
 */

const MARKER = '# STRIX PROBE: ';

/** Der erste ergibt 8080 und 8443. Die weiteren, falls dort schon etwas lauscht. */
const OFFSETS = [8000, 18000, 28000, 38000, 48000] as const;

const BIND = /^(\s*)bind\s+(\S+)(.*)$/;
/** Am Ende einer Adresse, auch bei `[::]:443`, `:::443` und `quic4@:443`. */
const PORT = /:(\d{1,5})(?:-(\d{1,5}))?$/;
/** Adressen ohne Port im Netz. */
const NO_PORT = /^(?:\/|(?:unix|abns|abnsx|fd|sockpair|rhttp|rev)@)/;

function shift(port: number, offset: number): number {
  return port + offset <= 65535 ? port + offset : port - offset;
}

function shiftAddress(address: string, offset: number): string | null {
  if (NO_PORT.test(address)) return address;
  const match = PORT.exec(address);
  if (!match) return null;
  const from = shift(Number(match[1]), offset);
  const to = match[2] === undefined ? '' : `-${shift(Number(match[2]), offset)}`;
  return `${address.slice(0, match.index)}:${from}${to}`;
}

/** Ob diese Zeile die gemeinte zu der darunter ist. */
function markedBind(line: string | undefined): string | null {
  const text = line?.trim() ?? '';
  return text.startsWith(MARKER) ? text.slice(MARKER.length) : null;
}

export interface TrialPort {
  /** Der gemeinte Port. */
  port: number;
  /** Auf dem HAProxy gerade lauscht. */
  trial: number;
}

function portsOf(bind: string): number[] {
  const address = BIND.exec(bind)?.[2] ?? '';
  return address.split(',').flatMap((part) => (NO_PORT.test(part) ? [] : [Number(PORT.exec(part)?.[1])])).filter(Number.isInteger);
}

/** Welche Ports verschoben sind. Leer heißt: es ist keine Probe. */
export function trialPorts(text: string): TrialPort[] {
  const lines = text.split('\n');
  const found = new Map<number, number>();
  lines.forEach((line, index) => {
    const meant = markedBind(line);
    if (meant === null) return;
    const now = portsOf(lines[index + 1] ?? '');
    portsOf(meant).forEach((port, position) => {
      if (now[position] !== undefined) found.set(port, now[position]);
    });
  });
  return [...found].map(([port, trial]) => ({ port, trial })).sort((a, b) => a.port - b.port);
}

/**
 * Jede Bindung verschieben. `fixed` sind Zeilen, deren Port sich nicht lesen lässt (eine
 * Umgebungsvariable): mit ihnen gibt es keine Probe, sie lauschten weiter auf dem gemeinten.
 */
export function toTrialPorts(text: string, offset: number): { text: string; fixed: string[] } {
  const fixed: string[] = [];
  const lines = fromTrialPorts(text).split('\n').flatMap((line) => {
    const match = BIND.exec(line);
    if (!match) return [line];
    const [, indent, addresses, rest] = match;
    const shifted = addresses.split(',').map((address) => shiftAddress(address, offset));
    if (shifted.includes(null)) {
      fixed.push(line.trim());
      return [line];
    }
    const next = shifted.join(',');
    return next === addresses ? [line] : [`${indent}${MARKER}${line.trim()}`, `${indent}bind ${next}${rest}`];
  });
  return { text: lines.join('\n'), fixed };
}

/** Zurück auf die gemeinten Ports. Ohne Probe unverändert. */
export function fromTrialPorts(text: string): string {
  if (!text.includes(MARKER)) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const meant = markedBind(lines[i]);
    if (meant !== null && BIND.test(lines[i + 1] ?? '')) {
      out.push(`${/^\s*/.exec(lines[i])![0]}${meant}`);
      i++;
    } else out.push(lines[i]);
  }
  return out.join('\n');
}

/** Etwas an der Datei ändern, als lauschte HAProxy auf den gemeinten Ports. */
export function inRealPorts(text: string, change: (text: string) => string): string {
  const [first] = trialPorts(text);
  if (!first) return change(text);
  return toTrialPorts(change(fromTrialPorts(text)), Math.abs(first.trial - first.port)).text;
}

/** Wo dieser Port während der Probe liegt, sonst er selbst. */
export function livePort(text: string, port: number): number {
  const [first] = trialPorts(text);
  return first ? shift(port, Math.abs(first.trial - first.port)) : port;
}

/**
 * Der erste Abstand, bei dem kein Probeport auf einem anderen liegt oder schon belegt ist.
 * `null`: es gibt keinen.
 */
export function trialOffset(text: string, busy: readonly number[]): number | null {
  const real = [...new Set(fromTrialPorts(text).split('\n').flatMap((line) => (BIND.test(line) ? portsOf(line) : [])))];
  const taken = new Set([...busy, ...real]);
  return (
    OFFSETS.find((offset) => {
      const shifted = real.map((port) => shift(port, offset));
      return new Set(shifted).size === shifted.length && shifted.every((port) => port > 0 && !taken.has(port));
    }) ?? null
  );
}
