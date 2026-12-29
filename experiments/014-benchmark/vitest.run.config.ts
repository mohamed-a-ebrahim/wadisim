import { defineConfig } from 'vitest/config';

// One test of the benchmark on the reference, in Node (experiment 014, task D).
// Not part of `npm run test`. The options are environment variables, described
// in node/run.test.ts. The script holds itself to DATUM_014_LIMIT, 30 minutes
// at most; the runner's own limit is behind it.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/014-benchmark/node/run.test.ts'],
    testTimeout: 35 * 60_000,
    disableConsoleIntercept: true,
  },
});
