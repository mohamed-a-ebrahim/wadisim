import { defineConfig } from 'vitest/config';

// Experiment 023 (feasibility point F2): the tests of the yardstick's readings
// (readings.mjs) on made-up result files. No page is run. Not part of `npm run test`.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/023-f2/**/*.test.mjs'],
  },
});
