import { defineConfig } from 'vitest/config';

// One diagnostic run of test 4 or 5 on the experiment's copy of the reference's step, in Node (experiment 015, task B).
// Not part of `npm run test`. The options are environment variables, described
// in node/run.test.ts. The script holds itself to DATUM_015_LIMIT, 30 minutes
// at most; the runner's own limit is behind it.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/015-lower-than-its-family/node/run.test.ts'],
    testTimeout: 35 * 60_000,
    disableConsoleIntercept: true,
  },
});
