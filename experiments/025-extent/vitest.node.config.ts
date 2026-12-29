import { defineConfig } from 'vitest/config';

// The Node measurements of experiment 025. Not part of `npm run test`.
// Options are environment variables starting DATUM_025_, described at the top of each file.
//   npx vitest run --config experiments/025-extent/vitest.node.config.ts
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/025-extent/node/*.test.ts'],
    testTimeout: 60 * 60_000,
    disableConsoleIntercept: true,
  },
});
