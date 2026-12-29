import { defineConfig } from 'vitest/config';

// Unit tests run in plain Node: no browser, no DOM emulation. The tests in
// bench/ are of the measurement rules (hard rule 16), not of the engine.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['kernel/**/*.test.ts', 'modules/**/*.test.ts', 'bench/**/*.test.mjs'],
  },
});
