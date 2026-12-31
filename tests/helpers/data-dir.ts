import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Je Testdatei ein eigener Daten-Ordner. Sonst läsen und schrieben die Tests Geheimnisse und
 * Zähler in `.data`, wo auch der Entwicklungsserver sie führt, und zählten sich gegenseitig mit.
 */
process.env.STRIX_DATA_DIR ??= fs.mkdtempSync(path.join(os.tmpdir(), 'strix-test-data-'));
