import { defineConfig } from 'vitest/config';

// Experiment 014: the tests of the case's own code, on made-up grids. No
// benchmark case is built or run by them. Not part of `npm run test`.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/014-benchmark/lib/**/*.test.ts'],
  },
});
