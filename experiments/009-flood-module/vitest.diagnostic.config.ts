import { defineConfig } from 'vitest/config';

// Runs the diagnostic of ruling 7 (the largest change of depth in one step), in
// Node. It is not part of `npm run test`.
//   npx vitest run --config experiments/009-flood-module/vitest.diagnostic.config.ts
// The script stops itself after 10 minutes; the runner's limit is behind it.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/009-flood-module/diagnostic/largest-change.test.ts'],
    testTimeout: 660_000,
    disableConsoleIntercept: true,
  },
});
