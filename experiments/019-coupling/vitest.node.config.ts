import { defineConfig } from 'vitest/config';

// The Node measurements of experiment 019. Not part of `npm run test`.
// Options are environment variables starting DATUM_019_, described at the top of each file.
//   npx vitest run --config experiments/019-coupling/vitest.node.config.ts experiments/019-coupling/node/link.test.ts
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/019-coupling/node/*.test.ts'],
    testTimeout: 60 * 60_000,
    disableConsoleIntercept: true,
  },
});
