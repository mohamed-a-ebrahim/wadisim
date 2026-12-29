# ADR-003: Renderer and compute path

- **Date:** 2026-11-12
- **Status:** Part 1 Accepted, 2026-11-12 (D-033). Part 2 Accepted, 2026-11-13 (D-046)
- **Step:** 2, session 2 (part 1); 3 (part 2)

This ADR has two parts. Part 1 chooses the renderer that draws the scene. Part 2
chooses how the flood simulation computes on the GPU; it was written in step 3,
session 1, from experiment 008. Part 1 was written first because the renderer fixes
how materials are written, and it limits what part 2 can choose (D-030).

---

## Part 1: which renderer draws the scene

### Context

- Three.js is the only renderer (D-002). It ships two: `WebGLRenderer`, and
  `WebGPURenderer` with a WebGPU backend and a WebGL 2 backend as fallback
  (architecture 8.0).
- A custom material written for one does not run on the other: `WebGLRenderer`
  takes GLSL (`ShaderMaterial`, `onBeforeCompile`); `WebGPURenderer` takes node
  materials written in TSL and does not support the GLSL ones (Three.js manual).
- Step 2 needs one custom material at once: the feature-state texture of
  architecture 8.1, read per building by `featureIndex`. Steps 3 to 5 add more
  (water, state colouring, visual quality).
- Step 3 needs GPU compute for the flood solver (architecture 7.4, 7.5).
- The compass asks for a light engine on the web that runs on modest hardware
  (D-001, D-013; open question 3 of `docs/DECISIONS.md`: WebGPU only, or a WebGL
  fallback).
- The installed revision is three 0.187.0, pinned. Renderer objects live in
  `modules/render-three` only (architecture section 2).
- Direction's order of weight: first, does every check work in every case; second,
  what the documentation says about status and support; third, frame time, mainly
  as a disqualifier.

### Options

| Option | Pros | Cons |
|---|---|---|
| **A. `WebGLRenderer`**, built-in materials changed in GLSL | The mature renderer: "still maintained and the recommended choice for pure WebGL 2 applications" (manual). Runs wherever WebGL 2 runs. Lowest main-thread time in the render call (0.10 ms at the median, measured). All checks pass | No GPU compute interface: step 3 would have to do its own, as GLSL render-to-texture passes or as raw WebGPU on a second device. "No plans to add larger new features" (manual). Every custom material is GLSL injected into built-in shaders by text replacement, and would be rewritten if the lab moved later |
| **B. `WebGPURenderer`**, WebGPU backend, WebGL 2 backend as its automatic fallback; node materials in TSL | One material source for both backends: the same node material ran on both, unchanged, with identical pixels (measured). Compute is exposed here, in the same language as the materials, on the same device as the rendering. It is where Three.js development goes (manual). Fastest in the headroom runs on its WebGPU backend. All checks pass on both backends | "Still in an experimental state" (manual). Its interface moves between revisions: several methods are deprecated in r187 and `renderer.compute` changed behaviour in r187 (documentation). Its WebGL 2 backend is the slowest of the three cases (about 14 % fewer frames than option A with the cap off, measured). Asynchronous start. Some features need the WebGPU backend |
| C. `WebGPURenderer` forced to WebGL 2 always | Node materials, one backend to test | The slowest case, and gives up the WebGPU backend, which is the reason to take this renderer. Not a real candidate; it is option B's fallback measured on its own |
| D. `WebGLRenderer` with node materials through `WebGLNodesHandler` | Materials in TSL while staying on the mature renderer; the documentation describes it as a way "to prepare for migration to WebGPURenderer" | Not tested here: it is not one of the brief's three cases. An addon, not part of the renderer. No compute. The manual calls node material support in `WebGLRenderer` "limited" and under investigation |

### Decision

Proposed: **option B.** The scene is drawn by `WebGPURenderer` from `three/webgpu`,
with node materials written in TSL. The WebGPU backend is the main path and the
renderer's own WebGL 2 backend is the fallback. No material is written in GLSL.

Why, in direction's order:

1. **The checks do not separate the options.** All four pass in all three cases.
2. **Status and support point two ways, and step 3 tips it.** `WebGLRenderer` is
   the stable one; `WebGPURenderer` is labelled experimental. But compute is
   exposed only through `WebGPURenderer`, and the lab needs compute in the next
   step but one. With option A the lab would write its materials in GLSL now and
   either build its own compute path beside the renderer or move to option B in
   step 3 and write the materials again, which is what D-030 set out to avoid.
3. **Frame time disqualifies nothing.** About 3 ms per frame with the cap off in
   every case, against a budget of 16.6 ms.

The cost that is accepted with this choice is the experimental label. It is
contained by three things the lab already has: the version of `three` is pinned,
renderer objects live in one module, and the kernel does not know the renderer.

This was the recommendation as proposed. Direction accepted it; the ruling follows.

### Ruling by direction, 2026-11-12 (D-033)

Option B is accepted: the scene is drawn by `WebGPURenderer` with node materials in
TSL, and its WebGL 2 backend is the fallback. The ruling adds these points, which
are part of the decision:

1. **Feature index.** A per-vertex integer attribute: `Uint32Array` with
   `gpuType = IntType`. It is an identifier, not a quantity. It is recorded here
   and not in ADR-007, because the kernel contract does not know vertex attributes.
2. **Option D is left out.** `WebGLNodesHandler` has no compute, is an addon, and
   the manual calls that support "limited".
3. **Imports.** Lab code imports from `three/webgpu` and `three/tsl` only, never
   from bare `three`. The dependency check enforces it (rule
   `three-only-through-webgpu-and-tsl` in `.dependency-cruiser.cjs`, added in task
   D with the first code that imports the renderer). Task D also checks that a
   production bundle holds one copy of the Three.js core, and reports it.
4. **Both backends are first-class.** The viewer's self-test takes the backend as a
   parameter. Every check of task H that reads pixels or the state texture runs on
   both. Gate item 4 of step 2 is frame time on the WebGPU backend and on the
   forced WebGL 2 backend.
5. **State texture.** Callers set state per feature and never touch the texture.
   There is one upload per frame, however many texels changed. That keeps a partial
   upload possible later without changing callers. A partial upload is not measured
   now. The limit is recorded: a change uploads the whole texture, four bytes per
   feature, which is 6,144 bytes for the 64 × 24 texture of the experiment
   (measured) and would be 400,000 bytes for 100,000 features (reasoned).
6. **Frame statistics.** The host owns the render loop and the reset of
   `renderer.info`. The self-test renders through the host.
7. **The weaker device** stays open question 1 of `docs/DECISIONS.md`. It is
   direction's.

The dev server's settings keep their entry for the experiment page.

### Evidence

Experiment: `experiments/003-renderer-choice/REPORT.md`. Standalone Chrome
157.0.8103.39, Apple M4, three 0.187.0, canvas 2560 × 1440 device pixels, 4 samples
in every case.

| Item | `WebGLRenderer` | `WebGPURenderer`, WebGPU | `WebGPURenderer`, WebGL 2 | Measured or reasoned |
|---|---|---|---|---|
| Each of 1,500 boxes takes the colour of its own texel (64 × 24 state texture, shuffled feature order) | 1500 of 1500 | 1500 of 1500 | 1500 of 1500 | measured |
| One texel changed: exactly that box changes, 20 trials | 20 of 20 | 20 of 20 | 20 of 20 | measured |
| Buffers sent to the GPU for that change | none | none | none | measured |
| Texture bytes sent for that change | 6,144 (the whole texture) | 6,144 | 6,144 | measured |
| Lit grid of 1,002,528 triangles drawn | yes | yes | yes | measured |
| Ray cast returns the right feature index | 2400 of 2400 | 2400 of 2400 | 2400 of 2400 | measured |
| Frame interval with the display cap, median / 95th percentile | 16.70 / 18.40 ms | 16.70 / 18.40 ms | 16.70 / 18.40 ms | measured |
| Main-thread time in the render call, median / 95th percentile | 0.10 / 0.20 ms | 0.20 / 0.30 ms | 0.30 / 0.40 ms | measured |
| Headroom, cap off: frames per second, three runs | 341 to 366 | 371 to 390 | 301 to 306 | measured |
| Start (import, construct, `init`), median of six loads | 88 ms | 143 ms | 120 ms | measured |
| First frame, median of six loads | 56 ms | 50 ms | 108 ms | measured |
| Pixels of the two `WebGPURenderer` backends at 2,921 points | | identical | identical | measured |
| Roof pixels against `WebGLRenderer` at 1,500 points | | identical | identical | measured |

Official documentation, read on 2026-11-12, for revision 187 (the site and the
installed package agree):

- Manual, "WebGPURenderer": https://threejs.org/manual/#webgpurenderer. The
  unsupported material types; "still in an experimental state"; `WebGLRenderer` is
  "still maintained and the recommended choice for pure WebGL 2 applications" with
  "no plans to add larger new features"; asynchronous initialisation;
  `forceWebGL`.
- API, `Renderer`: https://threejs.org/docs/pages/Renderer.html. `init`, `render`,
  `compute`, `hasFeature`, the deprecated methods.
- API, `WebGPURenderer`: https://threejs.org/docs/pages/WebGPURenderer.html. The
  options.
- API, `StorageTexture` and `IndirectStorageBufferAttribute` ("can only be used
  with `WebGPURenderer` and a WebGPU backend"), `StorageBufferAttribute` ("can only
  be used with `WebGPURenderer`"): `https://threejs.org/docs/pages/<Name>.html`.
- API, `WebGLRenderer`, `setNodesHandler`:
  https://threejs.org/docs/pages/WebGLRenderer.html.
- TSL reference: https://threejs.org/docs/pages/TSL.html. `attribute`,
  `textureLoad`, `varying`, `compute`, `storage`.

The full list, with what each page says, is in the experiment report.

### Consequences

**For materials**

- Every custom material is a node material in TSL. `ShaderMaterial`,
  `RawShaderMaterial` and `onBeforeCompile` are not used anywhere.
- The feature-state material of architecture 8.1 has a proven shape: read the
  building index with `attribute( 'featureIndex', … )`, fetch the texel with
  `textureLoad` at (`index mod width`, `index div width`) in the vertex stage, and
  pass it on as a flat varying into `colorNode`. The state texture is
  two-dimensional. It worked with an integer attribute and with a float one
  (measured); which one the engine uses is open (question 2 of the report).
- A state change writes one texel on the CPU and uploads the whole texture
  (measured). Acceptable for the pilot; to be looked at again for a large site.
- Imports come from `three/webgpu` and `three/tsl`, not from `three`. Addons such
  as camera controls import `three` themselves; that both resolve to one shared
  core is true of the build files (measured: `Raycaster` is defined once, in
  `three.core.js`), but what a production bundle then contains was not checked. To
  be checked in task D.
- Post-processing in step 5 uses the node stack of `WebGPURenderer`, not
  `EffectComposer` (manual).
- Picking does not change: `Raycaster` is the same code under both renderers.

**For the WebGL 2 fallback**

- The fallback is the renderer's own. The app does not choose a backend; it can ask
  which one it got (`renderer.backend.isWebGPUBackend`), and `forceWebGL` forces it
  for tests.
- Materials are written once. Both backends are measured in step 2 (gate item 4)
  and should be exercised by the self-test from now on, since the fallback is the
  path a weaker machine takes.
- On the fallback the headroom is the lowest of the three cases and the first frame
  is the slowest (measured, on a machine that has WebGPU). It has not been run on a
  device that lacks WebGPU.
- Some things exist only on the WebGPU backend (documentation): storage textures,
  indirect dispatch, the bit-count functions. Nothing step 2 needs is among them.
- This answers open question 3 of `docs/DECISIONS.md` for the scene: WebGPU first,
  with a WebGL 2 fallback, from one code base.

**For the app**

- Start-up is asynchronous. The app either drives frames with
  `renderer.setAnimationLoop`, or awaits `renderer.init()` before the first
  `render`, `compute` or `hasFeature` (documentation). After `init`, `render` is an
  ordinary synchronous call (measured).
- Reading pixels back from a render target is asynchronous
  (`readRenderTargetPixelsAsync`).
- Outside `setAnimationLoop` the renderer does not reset `renderer.info`; code that
  renders frames by hand, such as a self-test, resets it itself (measured).

**For step 3 (part 2 of this ADR)**

- Both compute paths stay open: compute through Three.js (TSL compute nodes run by
  `renderer.compute`), or direct WebGPU. Part 2 chooses, by experiment.
- With option A neither would be available as designed: there is no compute
  interface on `WebGLRenderer`, and raw WebGPU would be a second device beside a
  WebGL canvas (reasoned).
- A fallback for the simulation is a separate question from a fallback for the
  scene. The documentation restricts storage textures to the WebGPU backend and
  does not say whether compute runs on the WebGL 2 backend. The installed source
  has a transform-feedback path for compute over a one-dimensional count; that is a
  reading of the source, not documentation, and nothing was run. Part 2 must settle
  whether the flood runs without WebGPU at all, and if so how.
- Principle 5 (the simulation does not know the scene) and the rule that `flood`
  never imports `render-three` are untouched by part 1. Whether `flood` may import
  `three` stays open for part 2 (architecture section 2).

**Risks that come with the choice**

- The interface may change in a later revision. The version is pinned; an upgrade
  of `three` is a deliberate task with the checks of this experiment run again. The
  experiment folder is kept for that.
- Everything here was measured on one machine and one browser.

**To change in `docs/ARCHITECTURE.md` if part 1 is accepted**

- Section 8.0: replace `[open: ADR-003 part 1]` with the decision, and name node
  materials and TSL as the way custom materials are written.
- Section 8.1: the state texture is two-dimensional, indexed by (`index mod width`,
  `index div width`).
- Section 10 or 8: start-up of the renderer is asynchronous.
- Section 12: ADR-003 part 1 status.
- Section 13: the risk "WebGPU interfaces in Three.js change" now covers the scene
  as well as the flood module.
- `docs/DECISIONS.md`, open question 3: answered for the scene.

---

## Part 2: the compute path

Proposed, 2026-11-13, and accepted the same day (D-046; the ruling is below the
decision). Evidence: `experiments/008-flood-feasibility/REPORT.md`. Every number
below is measured there unless it says reasoned.

### Context

- Architecture 7.5 names three candidates: compute nodes through Three.js, direct
  WebGPU on a device shared with rendering, and render-target passes written as
  node materials. Whether the flood runs without WebGPU at all is part of the
  decision.
- Direction's ruling on part 1 added the third candidate and called it "the one
  expected to run on both backends". This part had only that note until now; the
  note is replaced by what follows.
- The brief of step 3, session 1 asked for two of them on the GPU, with the same
  scheme: compute as the WebGPU backend offers it, and render-target passes.
  Direct WebGPU was not built.
- The yardstick of feasibility point F1 (D-044): 60 times real time or more on the
  WebGPU backend at 1 m cells, with the scene drawn and the display rate held; and
  on the WebGL 2 backend the same solver, the same result within tolerance, at 20
  times or more on 2 m cells.
- Principle 5: the simulation does not know the scene. `flood` never imports
  `render-three` (architecture section 2). Whether `flood` may import `three` was
  left open for this part.
- Part 1 put the scene on `WebGPURenderer` with node materials in TSL, with its
  WebGL 2 backend as the fallback, both first-class (D-033 point 4).

### What the documentation says

Official documentation of revision 187, read on 2026-11-13; the pages and the
installed package agree. The full list is in the report.

- Compute is run by `renderer.compute( computeNodes )`, on nodes made with
  `Fn( … )().compute( count )` over storage buffers (`instancedArray`, `storage`).
  One call is one compute pass; an array of nodes runs in that one pass
  (https://threejs.org/docs/pages/Renderer.html).
- `StorageTexture` and `StorageTextureNode` "can only be used with
  `WebGPURenderer` and a WebGPU backend"
  (https://threejs.org/docs/pages/StorageTexture.html).
- The documentation does not say whether compute runs on the WebGL 2 backend. The
  installed source has a path for it through transform feedback; that is a reading
  of the source, not documentation.
- A pass is a `QuadMesh` with a `NodeMaterial` drawn into a `RenderTarget` of
  `FloatType` (https://threejs.org/docs/pages/QuadMesh.html,
  https://threejs.org/docs/pages/RenderTarget.html). `fragmentNode` writes the
  value as it is.
- A value comes back with `renderer.readRenderTargetPixelsAsync` or
  `renderer.getArrayBufferAsync`; both are asynchronous.
- No page gives a limit on compute calls or passes inside one frame.

### Options

| Option | Pros | Cons |
|---|---|---|
| **A. Compute nodes through Three.js**, state in storage buffers | The intended interface for compute. Any number of steps in one compute pass. The faster path on a small grid: 180 steps a frame clean on 500 × 500 cells, against 60 for option B | On the WebGL 2 backend it runs with no error and gives a wrong result: in the small inflow case the water never leaves the inflow cells (largest difference from the reference 34.6 m). On the yardstick's case it is the slower path: not clean at 15 steps a frame from a rested machine, and 49 s for a warm-up that option B does in 18 s. With dry cells leaving the pass early it is clean at 24 steps a frame |
| **B. Render-target passes with node materials**, state in float textures, two per field, swapped each step | One solver on both backends, with the same result: 0.0076 mm between the backends after 500 steps, 0.0072 mm from the Float64 reference. On the yardstick's case: 24 steps a frame clean in all three runs from a rested machine (101.6 times real time), and 15 steps a frame held for 8 minutes. On the fallback at 2 m cells: 12 steps a frame clean in all three runs (101.6 times). The water material reads the depth texture directly | Two render passes per step, each issued by the renderer on the main thread, so a small grid gains less than its cell count (reasoned from the warm-up rates: 5,790 steps a second on 250,000 cells against 3,480 on a million). It writes to `fragmentNode`, which bypasses the material's usual output. The rows of a render target read back in the opposite order on the two backends |
| C. Direct WebGPU on the renderer's device | Full control of dispatch and bind groups | Not built. No fallback: there is no WebGPU device on the WebGL 2 backend, so the flood would need a second implementation there (reasoned) |

### Decision

Proposed: **option B.** The flood solver runs as render-target passes written as
node materials in TSL, on whichever backend the renderer has. Option A is not
built into the engine now.

Why:

1. **It is the only path measured to run the same solver on both backends.**
   Option A fails on the fallback without saying so, and option C cannot exist
   there.
2. **On the yardstick's case it is the faster of the two.**
3. **The scheme is written once.** In the experiment the scheme's nodes are one
   file used by both solvers; a solver only says how a cell's depth, bed and
   discharge are read. If a later, larger or smaller grid makes option A worth
   having on the WebGPU backend, it can be added behind the same interface
   without touching the scheme.

**Can the flood run on the fallback?** Yes, with option B: the same code, the same
result within the tolerance fixed before the run (1 mm and 0.1 % after 500 steps),
and 101.6 times real time on 2 m cells against the 20 the yardstick asks. On 1 m
cells the fallback holds 6 steps a frame, 25.4 times real time (one 10 s run each
at 2, 4 and 6 steps, all clean; 8 was not). It needs float render targets, which the
WebGL 2 backend gets from the extension `EXT_color_buffer_float` (a reading of the
installed source). It has not been run on a device that lacks WebGPU.

### Ruling by direction, 2026-11-13 (D-046)

Accepted: option B. From the brief of step 3, session 2:

1. The flood is computed as render-target passes written as node materials, on
   whichever backend the renderer has.
2. Compute nodes are not built into the engine, so there is nothing to refuse on
   the fallback. The finding that they run on the WebGL 2 backend with no error
   and a wrong result stays in this record as it is.
3. `flood` imports `three/tsl` and `three/webgpu`, and never `render-three`. The
   interface it needs from the renderer is declared by `flood`, satisfied by the
   render host through its shape, and wired by the app. No kernel type names a
   renderer. This settles the question at the end of the next section.
4. The dry-cell early-out goes into the engine's solver, and a simulation grid
   coarser than the package grid is a mode of the engine with the factor chosen
   by the app (ADR-004).

Architecture 0.8 carries the changes listed at the end of this part.

### What the render host has to expose

`flood` must not import `render-three`, and the passes must run on the renderer's
own device, because the water material reads the depth texture with no readback.
So the app, which may import both, hands the flood module a small object that the
host implements. From what the experiment's solver used:

1. **Run a pass.** Draw a full-target quad with a given node material into a given
   render target, and put the renderer's target back afterwards. The experiment
   used `renderer.setRenderTarget`, `QuadMesh.render` and
   `renderer.setRenderTarget( null )`.
2. **A place in the frame.** A call before the scene is drawn, in which the flood
   issues its steps. The host owns the render loop and the reset of
   `renderer.info` (D-033 point 6); the passes of the simulation are render calls
   and would be counted in the frame's statistics unless the host leaves them out.
3. **Read a target back.** `readRenderTargetPixelsAsync`, wrapped so that rows
   come back in one order on both backends. The experiment found them reversed on
   the WebGL 2 backend and handles that in one function; in the engine that
   function belongs to the host.
4. **Which backend it is**, so that a later compute path could be chosen on the
   WebGPU backend only.
5. **The depth as a texture for whoever draws the water.** The flood gives out its
   current depth texture and the grid it lies on; a module allowed to draw builds
   the water surface from it. The flood draws nothing.

This leaves one thing to decide, which is direction's: the flood has to write its
scheme in TSL and create node materials and float render targets, so it imports
`three/tsl` and `three/webgpu` itself, while still never importing
`render-three`. Architecture section 2 says Three.js is imported by
`render-three` only. Either that sentence gains `flood` as an exception, or the
host also wraps the creation of materials and targets, which does not remove the
import of `three/tsl`. The first is proposed. Where the small object's interface
lives (in `render-three`, typed by the app; or in the kernel beside `kernel/sim`)
is a kernel question and is not decided here.

### Evidence

Experiment 008. MacBook Air, Apple M4, Chrome for Testing 157.0.8103.38, three
0.187.0, a visible page, canvas 2800 × 1386 device pixels, the second site at
3,200 m³/s (the flood-the-streets run), the stabilised form.

| Item | Compute nodes | Render-target passes | Measured or reasoned |
|---|---|---|---|
| Small inflow case, 64 × 64, 500 steps, WebGPU: largest depth difference from the Float64 reference | 0.0072 mm | 0.0072 mm | measured |
| The same on WebGL 2 | 34,608 mm: wrong | 0.0071 mm | measured |
| WebGL 2 against WebGPU, cell by cell | 42,093 mm | 0.0076 mm | measured |
| Lake at rest, 500 steps: largest depth change, both backends | 0 | 0 | measured |
| Yardstick's case, WebGPU, 1 m, rested machine: runs clean of three at 15 / 18 / 24 steps a frame | 0 / 0 / 0 | 2 / 2 / 3 | measured |
| The same after a search that held the machine at saturating loads for 65 minutes: largest count clean in all three | 12 (50.8 times) | 7 (29.6 times) | measured |
| 15 steps a frame held for 24 runs of 20 s, WebGPU, 1 m | not run | 22 clean; 2 long frames of 28,771 | measured |
| With dry cells leaving the discharge pass early, WebGPU, 1 m, one run each at 12, 15, 18, 24 | all clean | not run capped | measured |
| WebGPU, 2 m cells, one run per count: largest clean | 180 (240 not) | 60 (120 not) | measured |
| WebGL 2, 2 m cells: largest count clean in all three of 3, 6, 12 | wrong result, not timed | 12 (101.6 times) | measured |
| WebGL 2, 1 m cells, one 10 s run per count: largest clean | wrong result, not timed | 6 (25.4 times; 8 not) | measured |
| Warm-up of 63,671 steps with the scene drawn, WebGPU, 1 m | 48.9 s | 18.3 s | measured |
| Display cap off, WebGPU, 1 m: most steps a second with the scene drawn, among 15, 30 and 60 steps a frame | 2,449 at 60 a frame (41 frames a second) | 2,426 at 60 a frame (40 frames a second) | measured |
| Display cap off, WebGPU, 1 m: steps a second with nothing drawn, in batches of 100, each waited for | 2,022 | 3,261 | measured |
| Reading the depth of 1,004,004 cells back, WebGPU, one reading after each of six or seven runs | 2.3 to 126.3 ms | 2.3 to 33.6 ms | measured |
| The same on WebGL 2, three readings | | 29.3, 58.1 and 82.1 ms | measured |
| GPU memory at 1 m, from what is allocated | 28.1 MB | 32.1 MB | reasoned |

### Consequences

**For `modules/flood`**

- The solver is a set of node materials and float render targets: depth in two
  one-channel targets, discharge in two two-channel targets, the bed and the
  initial depth in two textures. Two passes a step.
- The stabilised form reads the neighbours' old discharge, so discharge needs its
  two targets; depth could be updated in place in a compute path but not in a
  pass.
- Reading the state back is for checks and for queries at a low rate: for the
  depth of a million cells, 2 to 34 ms on the WebGPU backend and 29 to 82 ms on
  the WebGL 2 backend (measured, single readings after a run). The water never
  needs it.
- The Float64 reference of architecture 7.4 stays the judge of the GPU path, on
  both backends.

**For the host**

- The five points above. The frame statistics need a rule for the simulation's
  passes.

**For the fallback**

- The flood has a fallback, from the same code. This answers the question part 1
  left: the flood runs without WebGPU.
- Compute nodes must not be used on the WebGL 2 backend in this revision: they
  return without an error and with a wrong result (measured).

**Risks that come with the choice**

- `fragmentNode`, float render targets as simulation state, and the row order of
  a readback are less travelled than drawing a scene; the renderer is labelled
  experimental (part 1). The version is pinned and the experiment's sanity check
  is the test to run again on an upgrade.
- The speed depends on the machine's state. After an hour of saturating load the
  same machine held 7 to 12 steps a frame where it held 24 when rested. The
  primary device has no fan (reasoned: heat).
- Everything was measured on one machine and one browser.

**To change in `docs/ARCHITECTURE.md` if part 2 is accepted**

- Section 7.5: replace `[open: ADR-003]` with the decision.
- Section 2: the row for `flood`, and the sentence "Three.js itself is imported by
  `render-three` only", as direction rules on the import.
- Section 8.3: the water reads the flood's depth texture; no readback.
- Section 10: the simulation's steps are issued inside the frame, before the
  scene is drawn, a fixed number per frame.
- Section 12: ADR-003 part 2 status. Section 13: the risk of heat on a fanless
  device.
