// Vite config of experiment 014's page: tests 2, 4 and 5 of the benchmark on
// the GPU solver.
//   npx vite experiments/014-benchmark --port 5194 --strictPort
// The page imports the kernel and the modules from the repository, and fetches
// the prepared inputs from data/processed/benchmark-ea2d/, served at /.

import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: '../../data/processed/benchmark-ea2d',
  server: { fs: { allow: ['../..'] } },
});
