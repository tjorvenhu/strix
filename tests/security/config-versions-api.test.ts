import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

/**
 * Die Routen der Fassungen. Eine Fassung ist die ganze `haproxy.cfg` samt
 * Hashes: ohne Anmeldung kommt niemand daran, und keine Route reicht den Text
 * oder die Zeile aus der Datenbank durch.
 */
const read = (file: string) => readFileSync(file, 'utf8');
const SESSION = ['app/api/haproxy/versions/route.ts', 'app/api/haproxy/versions/[id]/route.ts', 'app/api/haproxy/versions/[id]/restore/route.ts'];
const INTERNAL = SESSION.map((file) => file.replace('app/api/', 'app/api/internal/'));

describe('Routen der Fassungen', () => {
  it.each(SESSION)('%s verlangt eine Sitzung, bevor etwas gelesen wird', (file) => {
    const source = read(file);
    const session = source.indexOf('await requireSession(request)');
    expect(session).toBeGreaterThan(-1);
    expect(session).toBeLessThan(source.search(/await (params|listConfigVersions|getConfigVersionDiff|startConfigRestore)/));
  });

  it('prüft beim Zurückholen zuerst den CSRF-Token', () => {
    const source = read(SESSION[2]);
    expect(source.indexOf('await requireCsrf(request)')).toBeGreaterThan(-1);
    expect(source.indexOf('await requireCsrf(request)')).toBeLessThan(source.indexOf('await requireSession(request)'));
  });

  it.each([...SESSION, ...INTERNAL])('%s fasst Speicher und Datenbank nicht selbst an', (file) => {
    const source = read(file);
    expect(source).not.toMatch(/config-version-store|@\/lib\/db|openConfig/);
  });
});
