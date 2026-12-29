import { defineConfig } from 'vitest/config';

// Runs rungs 1 to 3 of the verification ladder on the Float64 reference, in Node.
// It is not part of `npm run test`.
//   npx vitest run --config experiments/009-flood-module/vitest.ladder.config.ts
// Each rung has ten minutes: past that the runner stops it.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/009-flood-module/ladder/reference.test.ts'],
    testTimeout: 600_000,
    disableConsoleIntercept: true,
  },
});
