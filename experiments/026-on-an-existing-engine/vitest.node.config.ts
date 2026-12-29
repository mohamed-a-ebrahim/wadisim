import { defineConfig } from 'vitest/config';

// The Node measurements of experiment 026. Not part of `npm run test`.
//   npx vitest run --config experiments/026-on-an-existing-engine/vitest.node.config.ts
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/026-on-an-existing-engine/node/*.test.ts'],
    testTimeout: 30 * 60_000,
    disableConsoleIntercept: true,
  },
});
