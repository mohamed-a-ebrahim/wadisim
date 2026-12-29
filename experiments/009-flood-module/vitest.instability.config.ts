import { defineConfig } from 'vitest/config';

// Experiment 009, task B.1: the investigation's own scheme against experiment
// 008's reference. It is not part of `npm run test`.
//   npx vitest run --config experiments/009-flood-module/vitest.instability.config.ts
export default defineConfig({
  test: {
    environment: 'node',
    include: ['experiments/009-flood-module/instability/*.test.ts'],
  },
});
