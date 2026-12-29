// Vite config of experiment 009's page: the verification ladder on the GPU.
//   npx vite experiments/009-flood-module --port 5189 --strictPort
// The page imports the kernel and the modules from the repository.

import { defineConfig } from 'vite';

export default defineConfig({
  server: { fs: { allow: ['../..'] } },
});
