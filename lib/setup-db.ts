/**
 * Die Datenbank beim Start: warten, bis Postgres antwortet, dann die Tabellen
 * sicherstellen.
 *
 * Compose startet Strix erst, wenn Postgres gesund ist. Verlassen kann sich der
 * Start darauf nicht: nach einem Neustart des Servers oder einem Update von
 * Postgres kommt Strix manchmal zuerst hoch. Deshalb wird gewartet und nicht
 * beim ersten Fehlversuch aufgegeben.
 */

import { renameInDocuments, renameOldDatabase } from './db/legacy';
import { ensureAuthTables } from './db/auth-tables';
import { databaseTarget, ensureCollections, sql } from './db/postgres-driver';

export interface DatabaseState {
  status: 'pending' | 'ok' | 'error';
  error: string | null;
}

// Die Health-Route und der Start laufen in getrennt gebauten Modulen.
const globalState = globalThis as unknown as { __strixDatabase?: DatabaseState };

export function databaseState(): DatabaseState {
  globalState.__strixDatabase ??= { status: 'pending', error: null };
  return globalState.__strixDatabase;
}

const WAIT_MS = 60_000;
const RETRY_MS = 1_000;
/** Postgres: den Benutzer oder die Datenbank gibt es nicht. */
const UNKNOWN_NAME = new Set(['28000', '28P01', '3D000']);

function describeTarget(): string {
  const target = databaseTarget();
  if ('url' in target) return 'die Adresse aus DATABASE_URL';
  return `den Socket unter ${target.host} (Datenbank ${target.database}, Benutzer ${target.username})`;
}

export async function waitForDatabase(timeoutMs = WAIT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  let announced = false;

  for (;;) {
    try {
      await sql()`select 1`;
      return;
    } catch (err) {
      lastError = err;
      if (UNKNOWN_NAME.has((err as { code?: string }).code ?? '') && (await renameOldDatabase().catch(() => false))) {
        console.log('[db] Datenbank einer älteren Fassung übernommen.');
        continue;
      }
    }
    if (Date.now() >= deadline) break;
    if (!announced) {
      console.log(`[db] Warte auf Postgres über ${describeTarget()} …`);
      announced = true;
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }

  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(
    `Postgres ist nach ${Math.round(timeoutMs / 1000)} Sekunden nicht erreichbar über ${describeTarget()}: ${reason}. ` +
      `Läuft der Container ${process.env.STRIX_POSTGRES_CONTAINER || 'strix-postgres'}, und bindet Strix ` +
      'dessen Ordner mit dem Socket unter /var/run/postgresql ein?'
  );
}

/** Wirft nicht: das Ergebnis steht im Zustand, den auch `/api/health` liest. */
export async function ensureDatabase(): Promise<DatabaseState> {
  const state = databaseState();
  try {
    await waitForDatabase();
    await ensureCollections();
    await ensureAuthTables();
    await renameInDocuments();
    state.status = 'ok';
    state.error = null;
  } catch (err) {
    state.status = 'error';
    state.error = err instanceof Error ? err.message : String(err);
  }
  return state;
}
