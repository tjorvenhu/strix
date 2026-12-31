import { defineConfig } from 'vitest/config';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

export default defineConfig({
  resolve: {
    alias: { '@': resolve(__dirname, '.') },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/helpers/data-dir.ts'],
    // Nie der echte Ordner: auf dem Rechner der CI ist er gesperrt, anderswo läge er wirklich da.
    env: { STRIX_ACME_HOME: join(tmpdir(), `strix-test-acme-${process.pid}`) },
  },
});
