// Dependency rules for WadiSim.
//
// Enforces hard rules 2 and 3 and the table in docs/ARCHITECTURE.md
// section 2. Run with `npm run depcheck`. See docs/adr/006-tooling.md.
//
// Paths are regular expressions matched against paths relative to the repo root.
//
// Not enforced here:
// - Use of DOM or Node globals inside kernel/ (no import involved) is caught by
//   the type check instead: kernel/tsconfig.json has no DOM lib and no Node types.
// - Use of Node globals (process, Buffer) in non-test code of modules/ and apps/
//   is caught by the type check as well: tsconfig.json has no Node types.

// The only modules that may import modules/render-three. This is the named list in
// docs/ARCHITECTURE.md section 2 and hard rule 3. It changes only through
// an ADR. Written as a regular-expression alternation.
const DRAWING_MODULES = 'terrain|solids|water|lines';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'kernel-is-pure',
      comment:
        'Rule 2: kernel/ source depends on nothing outside kernel/. No three, no ' +
        'npm package, no Node built-in, no module, no app.',
      severity: 'error',
      from: { path: '^kernel/', pathNot: '\\.test\\.ts$' },
      to: { pathNot: '^kernel/' },
    },
    {
      name: 'kernel-tests-only-add-the-test-runner',
      comment:
        'Rule 2: a kernel test file may import the test runner (vitest). It is ' +
        'otherwise bound by the same rule as kernel source.',
      severity: 'error',
      from: { path: '^kernel/.+\\.test\\.ts$' },
      to: { pathNot: ['^kernel/', '^node_modules/vitest/'] },
    },
    {
      name: 'modules-do-not-import-apps',
      comment: 'Rule 3: dependencies point one way, apps -> modules -> kernel.',
      severity: 'error',
      from: { path: '^modules/' },
      to: { path: '^apps/' },
    },
    // The modules allowed to import render-three are a named list, DRAWING_MODULES
    // above. The two rules below split on that list: modules on it may import
    // themselves and render-three; every other module may import only itself.
    {
      name: 'modules-do-not-import-each-other',
      comment:
        'Rule 3: a module does not import another module. This covers flood, ' +
        'query, io-site, sun, traffic and render-three itself: none of them may ' +
        'import render-three or any other module (traffic: ADR-014).',
      severity: 'error',
      from: { path: '^modules/([^/]+)/', pathNot: `^modules/(${DRAWING_MODULES})/` },
      to: { path: '^modules/[^/]+/', pathNot: '^modules/$1/' },
    },
    {
      name: 'drawing-modules-import-only-render-three',
      comment:
        'Rule 3: terrain, solids, water and lines may import render-three, and no other ' +
        'module. The list changes only through an ADR (water: ADR-010, D-049; lines: ADR-013).',
      severity: 'error',
      from: { path: `^modules/(${DRAWING_MODULES})/` },
      to: {
        path: '^modules/[^/]+/',
        pathNot: ['^modules/$1/', '^modules/render-three/'],
      },
    },
    {
      name: 'no-node-builtins-in-browser-code',
      comment:
        'ADR-006 amendment 1: code of modules/ and apps/ runs in the browser and ' +
        'imports no Node built-in. The exceptions run in Node: test files, which ' +
        'may read test data from disk, and the Vite config of an app.',
      severity: 'error',
      from: {
        path: '^(modules|apps)/',
        pathNot: ['\\.test\\.ts$', '^apps/[^/]+/vite\\.config\\.ts$'],
      },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'three-only-through-webgpu-and-tsl',
      comment:
        'ADR-003 part 1, ruling point 3: lab code imports Three.js through ' +
        '`three/webgpu` and `three/tsl` (and addons under `three/addons/`), never ' +
        'through bare `three`, which is the build of the other renderer. One ' +
        'exception, ADR-015: the adapter `giro3d` imports bare `three` for what it ' +
        "puts in Giro3D's scene, whose renderer is that other renderer.",
      severity: 'error',
      from: { path: '^(kernel|modules|apps)/', pathNot: '^modules/giro3d/' },
      to: { path: '^node_modules/three/build/three\\.(module|cjs|core)(\\.min)?\\.js$' },
    },
    {
      name: 'only-render-three-imports-three',
      comment:
        'Architecture section 2: render-three is the only module that owns ' +
        'renderer objects. No other module and no app imports Three.js at all, ' +
        'with two exceptions: flood writes its passes in TSL (ADR-003 part 2, ' +
        'D-046), through `three/tsl` and `three/webgpu` only, which the rule ' +
        "above holds it to; and the adapter giro3d (ADR-015), which puts the site " +
        "in Giro3D's scene and makes the lab's renderer on Giro3D's context.",
      severity: 'error',
      from: { path: '^(kernel|modules|apps)/', pathNot: '^modules/(render-three|flood|giro3d)/' },
      to: { path: '^node_modules/(three|@types/three)/' },
    },
    {
      name: 'only-giro3d-imports-the-engine',
      comment:
        "ADR-015: the existing engine, Giro3D, and the libraries of its scene " +
        '(OpenLayers, proj4) are imported by the adapter `modules/giro3d` only. ' +
        'The app composes the adapter with the lab\'s modules and imports none of them.',
      severity: 'error',
      from: { path: '^(kernel|modules|apps)/', pathNot: '^modules/giro3d/' },
      to: { path: '^node_modules/(@giro3d/giro3d|ol|proj4)/' },
    },
    {
      name: 'tools-are-standalone',
      comment:
        'Architecture section 2: tools/ shares no code with the browser side, in ' +
        'either direction.',
      severity: 'error',
      from: { path: '^(kernel|modules|apps)/' },
      to: { path: '^tools/' },
    },
    {
      name: 'tools-do-not-import-engine-code',
      comment: 'Architecture section 2: tools/ is standalone.',
      severity: 'error',
      from: { path: '^tools/' },
      to: { path: '^(kernel|modules|apps)/' },
    },
  ],
  options: {
    // Check the edge into node_modules, but do not analyse the packages themselves.
    doNotFollow: { path: ['node_modules'] },
    // Never scan the Python environment or the app's build output. Keep these
    // patterns anchored: an unanchored `dist/` would also hide every npm package
    // that resolves into its own dist/ folder, and so hide violations.
    exclude: { path: ['^tools/\\.venv/', '^apps/[^/]+/dist/'] },
    // Count type-only imports too: `import type { X } from 'three'` in kernel/ is
    // still a dependency on three.
    tsPreCompilationDeps: true,
    // Also catch process.getBuiltinModule('fs') style access to Node built-ins.
    detectProcessBuiltinModuleCalls: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
  },
};
