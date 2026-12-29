// Vite config of experiment 025's page: the lab's slice on Giro3D at extent, a throwaway.
//   npx vite experiments/025-extent --port 5205 --strictPort
//
// One three.js on this page (item 5 of the yardstick): the lab's, release
// 0.187.0, in the lab's node_modules. This folder's node_modules holds Giro3D
// 2.0.7, OpenLayers and proj4 and no three (installed with --legacy-peer-deps),
// so Giro3D's `three` resolves to the lab's, outside Giro3D's peer range
// ("three": "^0.180.0" in its package.json). Every name of three is aliased to
// that one package for every importer, and none is pre-bundled, so that Giro3D,
// the page and the lab's flood share one instance of it (experiment 024's
// second fault: a pre-bundled copy is a second instance).
//
// data/ is served at the root: /processed/paiporta-domain/ (the site package),
// /raw/icv/ (the terrain's raw GeoTIFF).

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const HERE = dirname(fileURLToPath(import.meta.url));
const LAB_THREE = resolve(HERE, '../../node_modules/three');

export default defineConfig({
  publicDir: '../../data',
  server: { fs: { allow: ['../..'] } },
  resolve: {
    alias: [
      { find: /^three$/, replacement: resolve(LAB_THREE, 'build/three.module.js') },
      { find: /^three\/webgpu$/, replacement: resolve(LAB_THREE, 'build/three.webgpu.js') },
      { find: /^three\/tsl$/, replacement: resolve(LAB_THREE, 'build/three.tsl.js') },
      { find: /^three\/examples\/(.*)$/, replacement: `${LAB_THREE}/examples/$1` },
      { find: /^three\/addons\/(.*)$/, replacement: `${LAB_THREE}/examples/jsm/$1` },
    ],
  },
  optimizeDeps: { exclude: ['three', 'three/webgpu', 'three/tsl'] },
});
