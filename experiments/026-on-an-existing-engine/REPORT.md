# Experiment 026: the lab's tool on an existing engine (step 7, session 1)

- **Date:** 2026-11-25, one session under D-077.
- **Plan step:** 7, the tool on the existing engine (`docs/PLAN.md`, "The turn";
  D-089). Brief: `docs/steps/step-07-on-an-existing-engine-session-1.md`
  (sha256 `f36e1885…b81b462`).
- **Question:** can the lab's layer of simulation and its tie to features be set,
  as part of the lab and not as a throwaway, in Giro3D's scene, as a tool a
  person opens with no URL, on the pilot and on the domain of 24 km²?
- **Success gate:** the brief's, fixed before: nothing changed in `kernel/`,
  `flood`, `query` or the frozen layer; both sites open from the site list with
  no URL; the pilot's tables equal experiment 019's and the domain's equal
  experiment 025's, and picks return the feature aimed at; the scenario's flood
  steps only when asked for; `npm run check` passes with the guard of ruling 5,
  the dependency rules hold, no value of a site in the module or the app; the
  report written and the papers drafted.

## What was built

- **ADR-015, Proposed, built at once** (`docs/adr/015-the-turn.md`). In a
  paragraph: the lab's are the kernel, `flood`, `query`, `traffic`, `sun`,
  `io-site` and the pipeline; the engine's are the scene, the camera, the
  terrain as drawn, the extrusion, the draping, picking, the lights and the
  frame loop, in its plain look. The tie is one module, `modules/giro3d`, which
  may import Giro3D, OpenLayers, three (bare, for what it puts in Giro3D's
  scene; `three/webgpu` and `three/tsl` for the lab's renderer on Giro3D's
  context) and the kernel, and no other module; no other module or app may
  import the engine, OpenLayers or proj4 (a new dependency rule). The frozen
  layer (`render-three`, `terrain`, `solids`, `lines`, `water`, `apps/viewer`)
  is kept, checked and given no work. The terrain reaches the engine as a
  Cloud Optimized GeoTIFF the pipeline writes from the package's own heights,
  declared in the manifest as `terrainCog` with the CRS's code and WKT, checked
  to the bit against `terrain.f32`, and ignorable by a loader. The engine's
  scene is in the frame's own coordinates (the identity), its Float32
  precision kept by object origins, so ADR-001's mapping stays the frozen
  layer's. The standing risk of D-088 (Giro3D 2.0.7 on a three it does not
  declare; the WebGL 2 backend's `context` option, documented in source only)
  is guarded by exact pins, one npm `overrides` entry, a check in
  `npm run check` and a run-time refusal.
- **The pipeline** (`tools/cog.py` new; `tools/package.py`, `tools/check_site.py`
  changed): every package gets `terrain-cog.tif` and its declaration.
- **The adapter** `modules/giro3d/`: `site.ts` (the drawn solids of a view, the
  barriers' walls, the water's mesh: plain functions on the kernel, tested in
  Node), `scene.ts` (the site in Giro3D from the store and the package's
  declarations, picks as `FeatureRef`s, colours and a selection per feature,
  the sun on the engine's light, the camera), `gpu.ts` (the lab's renderer on
  Giro3D's context, the flood's pass host by shape, the water drawn into
  Giro3D's frame), `pins.ts`, and two test files.
- **The viewer** `apps/viewer-giro3d/` (`npm run dev:giro3d`, port 5181): the site
  list, the flood with run, pause, reset and the pace, which run's water is on
  the screen said on the screen, the scenario by ruling 8 with its barrier
  drawn, a click on a building, a road or a barrier with both runs side by side
  in the lab's viewer's words, buildings and roads coloured by their class of
  largest depth, the sun's date and hour. No traffic (out of scope).
- **The run of the domain** copied to `data/runs/paiporta-domain/ravine-3200-cap16.json`
  (ruling 9; the 16 m cap of D-088).
- **The dependencies** in the lab's own `package.json`: `@giro3d/giro3d` 2.0.7,
  `ol` 10.8.0, `proj4` 2.23.0, exact, and `overrides` giving Giro3D the lab's
  three; 38 packages added, installed offline from the lab's npm cache
  (measured). Why: Giro3D is the engine D-089 names; OpenLayers holds the
  features Giro3D extrudes and drapes; proj4 is Giro3D's peer for coordinate
  systems. `docs/THIRD-PARTY.md` is started: 41 packages a page runs, with
  their licences, the 118 tools' packages by licence, the 19 Python ones.

## Setup

- **Data:** the three packages of `data/processed/` rebuilt (below); the runs
  `data/runs/paiporta-pilot/ravine-3200.json` and the copied domain run; the
  scenario `data/scenarios/paiporta-pilot/street-barrier.json`. Experiment
  019's kept WebGL 2 run (`.scratch/019/gpu-webgl2-f2-*`) and experiment 025's
  kept table (`.scratch/025/table-final.json`) as the answers.
- **Device and browser:** Apple M4, macOS 27.2, Node 24.18.0, npm 11.16.0,
  Chrome for Testing 157.0.8103.38. **Hidden page only**: no visible page.
- **How it was run:** `node experiments/026-on-an-existing-engine/measure.mjs`
  (`smoke`, `pilot`, `domain`, `person`, `frames`) against `npm run dev:giro3d`;
  in Node `node/shared.test.ts`; `count_lines.py`, `rule14_search.py`. Two
  shims of the harness, put in every page before it loads: a hidden page runs
  no animation frames, so they run on a timer; and `window.confirm` records its
  question and answers yes, as a person who agrees.

## What the packages became

Rebuilt by `tools/build_site.py` (measured, SHA-256 of every file before and
after, `.scratch/026/package-*.sha256`): in each, **`site.json` changed and
`terrain-cog.tif` is new; every other file is the same to the byte.**
`site.json` without its new `terrainCog` entry is the old file to the byte.

| Package | COG | Tiles | Overviews | Contract check |
|---|---|---|---|---|
| `paiporta-pilot` | 2,577,029 bytes | 512 | 2 | passes, the COG equal to `terrain.f32` to the bit |
| `paiporta-domain` | 70,592,246 bytes | 512 | 2, 4, 8, 16 | passes, likewise |
| `valkenburg-pilot` | 11,016,542 bytes | 512 | 2, 4 | passes, likewise |

A second build of the domain took 41 s and gave the same bytes (measured).
The first site was rebuilt too: the writer is shared, and its package would
otherwise not draw on the engine (a default; it is listed with no flood).

## The checks (hidden page)

Results in `results/` (`pilot-final.json`, `domain-final.json`,
`person-final.json`; earlier blocks of the same checks kept beside them).

| Check | Result (measured) |
|---|---|
| **The pilot: picks** | 30 clicks, one in each of 6 by 5 cells of the box (two cells hold no building, their picks go to the fullest cells): **30 of 30 return the building aimed at**, 30 of 30 with the attributes of `buildings.json` (values and references), 30 of 30 panels naming it |
| **The pilot: the base run** | One flood steps (`runs()` holds the base alone). Run to 21,225 steps in the engine's frames, 25 a frame: **all 2,279 features equal experiment 019's WebGL 2 run**, the run identity the same (`0ca81725…`), the largest-depth and arrival fields and the blocked cells equal by SHA-256; the depth drawn equals the flood's own in **all 250,000 cells** (53,168 wet); the GPU's reads in frames are 100, the flood's own interval reads (20 intervals) |
| **Ruling 8** | The scenario's box clicked after the base had run 50 min: the question was asked once, "The flood is at 50 min 0 s. To compare the place with and without street-barrier, both cases must run from the same moment, so turning the scenario on starts the flood again from the beginning, in both cases. Start again with the scenario?"; answered yes, **both runs stood at step 0** and two stepped from then |
| **The pilot: both runs** | Both to 21,225 steps: the scenario's **2,280 features equal 019's scenario run**, identity the same; the base's 2,279 again; the comparison made over 2,279 features in both; the scenario's depth drawn equals its own in all 250,000 cells |
| **The domain: picks** | 30 clicks spread over 6 by 5 cells of the domain, every cell covered: **30 of 30** the building aimed at, with its attributes |
| **The domain: the run** | To 10,750 steps (3,003.18 s): **all 14,788 features equal experiment 025's table**, the run identity the same (`fa40fb8e…`); the depth drawn equals the flood's own in **all 960,000 cells** (42,702 wet); reads in frames 50, the flood's own (10 intervals) |
| **The person's path** | `/`, nothing written: the list shows `paiporta-domain (with a flood)`, `paiporta-pilot (with a flood)`, `valkenburg-pilot`; the pilot opens, ready in 1.6 s. Run: "60 times faster than real time"; the pace set to "As fast as it goes" by its list; the scenario's box: the question, then "Both cases run, side by side". A click by the browser's own mouse events at the canvas's middle shows a building with both runs: highest water beside it 0.89 m as it is and 0.51 m with the barrier ("street-barrier changes its highest water by -0.38 m"), 10 cm reached after 5 min 14 s and after 15 min 23 s. The domain chosen from the list: the question about ending the pilot's run, then the domain ready in 2.7 s, its scenario's box hidden; Run and pause; a click in the middle shows the ground, its height "as published" and the point |

Each pick and each comparison was made through the app's own functions
(`window.datumTool` with `selftest=1`, the same code a click runs); the
person's path used only the page's controls and the mouse.

## The measures, hidden page, indicative

**Load** (the domain, `domain-final.json`): ready 3.4 s after navigation, the
map idle 0.4 s later; the package 358 ms, the scene 373 ms, the flood 232 ms,
the link 324 ms. The pilot: ready in 1.5 to 3.6 s over the blocks (2.1 s in
`pilot-final.json`). A run in the engine's frames at 25 steps a frame took 15.1 s
(the pilot, one flood, 21,225 steps), 17.0 s (both floods) and 42.5 s (the
domain, 10,750 steps) of wall time.

**Frames**, experiment 018's cap-off case (the browser uncapped, animation
frames on a 2 ms timer, the engine's own loop, 3 s left out and 6 s kept;
1440 by 693 CSS pixels, device pixel ratio 2), median / mean ms, the 1-minute
load before each case; the flood stepping at the steps a frame that give
about 60 times real time at 60 Hz (7 on the pilot, 59 times; 4 on the domain,
67 times). `frames-paiporta-pilot.json`, `frames-paiporta-domain.json`:

| Case | Pilot, round 1 | Pilot, round 2 | Domain, round 1 | Domain, round 2 |
|---|---|---|---|---|
| First 30 s after load, still | 8.0 / 11.1 (p90 16.5, max 401; load 3.3) | | 10.3 / 21.9 (p90 77.4, max 733; load 2.4) | |
| Overview, still | 7.3 / 7.5 (3.2) | 7.7 / 7.8 (2.6) | 11.1 / 11.0 (3.4) | 12.7 / 12.8 (10.3) |
| Overview, stepping | 7.7 / 7.4 (3.1) | 7.9 / 7.8 (2.4) | 11.8 / 11.8 (3.1) | 13.0 / 13.1 (14.9) |
| Street, still | 7.5 / 7.3 (2.8) | 7.7 / 7.5 (2.3) | 10.3 / 10.5 (4.1) | 10.0 / 10.1 (20.4) |
| Street, stepping | 7.8 / 7.6 (2.5) | 7.5 / 7.5 (2.3) | 10.3 / 10.4 (6.5) | 10.2 / 10.0 (22.7) |

The domain's first 30 s carry experiment 025's slow start, shorter: a median of
10.3 ms but a tenth of the frames over 77 ms. The load rose from 3 to 23 during
the domain's second round (other work on the machine); the cases are read
with it. No case after the first 30 s has a median over 13 ms.

**D-088's measure, in Node** (`node/shared.test.ts`, `results/node-shared.json`):
of the buildings "read" (in the open cells beside their walls), how many read a
cell that another building reads too.

| | Read | A shared cell | Half or more of its cells shared | Every cell shared | Mean share of its cells shared |
|---|---|---|---|---|---|
| The domain at 5 m | 8,890 | 92.7 % | 70.9 % | **38.1 %** | 0.67 |
| The pilot at 2 m | 1,635 | 94.8 % | 32.3 % | 1.4 % | 0.34 |
| The pilot at 1 m (the WebGPU line, for comparison) | 1,635 | 79.4 % | 0.9 % | 0.1 % | 0.12 |

At 5 m, 14,561 of the 55,964 cells read for buildings are read for two or more,
up to 7. On the pilot at 2 m, in experiment 019's run (which this session's run
equals to the bit), 416 of the 1,251 buildings that got wet (33.3 %) take their
largest depth from a cell another building reads, and from no cell of their
own. So, said plainly: at 5 m a building's value is, for more than a third of
the buildings, wholly a value of the street it shares with its neighbours.

**The lab's own default, checked:** the frozen `solids` module's area check would
leave out no solid on either site (0 on both; measured), so the adapter's drawn
set equals the frozen layer's: 7,099 parts on the pilot, 36,029 on the domain.

## What was copied and what was written new

By experiment 024's rule (`count_lines.py`, `results/lines.json`): code lines,
comments and blank lines apart; a code line is "copied" when it lies in a run
equal to a run of the file it came from.

| | Code lines | Copied | New |
|---|---|---|---|
| `apps/viewer-giro3d/src/main.ts` | 749 | 375 | 374, of which 162 the driver's hooks |
| `apps/viewer-giro3d/src/flood.ts` | 334 | 197 | 137 |
| `apps/viewer-giro3d/src/coupling.ts` | 264 | 199 | 65 |
| `apps/viewer-giro3d/src/pace.ts` | 39 | 39 | 0 |
| **The viewer's TypeScript** | **1,386** | **810** | **576** |
| `vite.config.ts`, `index.html` | 81, 285 | 79, 279 | 2, 6 |
| **The adapter** `modules/giro3d` | **751** | 86 equal to lines of experiment 025's page | 665 |
| Its tests | 156 | | |

The frozen viewer's `src` holds 2,793 code lines. The pipeline: `tools/cog.py`
(new, 126 lines), `package.py` +27, `check_site.py` +16 −2 (`git diff --numstat`).

## Gate

1. **Nothing changed in `kernel/`, `flood`, `query` or the frozen layer:**
   `git diff 4250455 -- kernel modules/flood modules/query modules/render-three modules/terrain modules/solids modules/lines modules/water apps/viewer` is empty.
2. **Both sites open from the site list with no URL written:** the person's path.
3. **Tables and picks:** the pilot's base 2,279 of 2,279 and scenario 2,280 of
   2,280 equal experiment 019's; the domain's 14,788 of 14,788 equal experiment
   025's; 60 of 60 picks return the building aimed at, with its attributes.
4. **The scenario's flood steps only when asked for:** one run until the box is
   turned on; turned on after a run, the question, then both from step 0.
5. **`npm run check` passes** (371 tests, 24 files), with the guard of ruling 5
   (`modules/giro3d/one-three.test.ts`, 5 tests). Made to fail on purpose and
   put back: a pin moved to 2.0.8 fails 2 of its tests; an app file importing
   `ol` fails the new dependency rule. **No value of a site** in the module or
   the app: `rule14_search.py` over both folders and all three packages finds
   the viewer's default site id alone (the one exception), after one rename
   (below).
6. **The report** is this; **the papers** are drafted in a separate commit.

## Defaults the lab took

1. The module is `modules/giro3d`, the app `apps/viewer-giro3d` on port 5181;
   its default site `paiporta-pilot`, which has a flood and a scenario.
2. The CRS's WKT is in `terrainCog.crs` with its code, not in the frame, so
   that the frame and its checks do not change; Giro3D registers it.
3. The COG's form: GDAL's COG driver, 512-cell tiles, DEFLATE with the
   floating-point predictor, overviews by the mean down to one tile, the file
   `terrain-cog.tif`, written in memory with fixed options.
4. The first site's package was rebuilt too (the shared writer); the viewer
   lists it, with no flood.
5. The flood's grid: the smallest factor of the package's grid with cells of
   2 m or more and a million cells or fewer; held by the app as a budget, as
   the lab's viewer chose its factor by backend.
6. The adapter's drawn solids are those with a top above their base and a
   feature, present in the view; the frozen area check is not repeated (it
   leaves out nothing on either site, measured).
7. The light: the map lit by the scene's lights, an ambient light and the sun
   from `modules/sun` with the grid's convergence; no shadow maps (the look is
   out of scope, and a shadow map over 24 km² is a look's choice); under the
   horizon the sun is off; with no `globe`, the lab's viewer's fixed sun.
8. The scenario: loaded at open with its walls drawn hidden; its flood made at
   the first turning on; turned off, its flood stops and the base's water is
   shown; turned on when the runs do not stand at one step, the question, and
   both start again; the panel shows the base alone while it is off.
9. A road clicked on the map is shown as the road (Giro3D's `pickFeatures`); a
   click on the ground shows the ground and the roads read in its cell.
10. Colours as in the lab's viewer; a dry road keeps the plain road colour.
11. The camera: three's `MapControls` set through `View.setControls`; the
    first view from the south at 38°, 0.75 of the box's diagonal away.
12. The buildings at one level of the `FeatureCollection` (level 0), experiment
    025's measured choice.
13. The driver's shims (animation frames on a timer, `confirm` answering yes),
    so that the page itself carries no hook for a hidden page.
14. The guard loads Giro3D's `View` in Node (its `Map` starts web workers and
    does not load there); the adapter checks the `Map` at run time.
15. The adapter's own feature properties are named `datum…`: the search of
    rule 14 found it had named two of them as a package's columns (`hBase`,
    `hTop`), read by the declared names but written as a site's; renamed, and
    the final blocks run on the renamed code.
16. A hidden row of the controls is hidden by CSS (`[hidden]`); the copied
    `label { display: block }` showed the domain's empty scenario box.
17. `docs/THIRD-PARTY.md` lists every package a page runs, the tools' by
    licence with the six named, and every Python distribution.

## What could not be tried, and why

- Any visible page, the weaker device, WebGPU on this route, the look, the
  traffic: out of scope (step 8 and later).
- The domain's per-cell fields were not kept, so "whose value" is measured on
  the pilot's run only; on the domain, the shares of cells.
- The cause of the domain's slow first seconds: not looked for; step 8's.

## Faults on the way (mine)

1. The first attribute check compared JSON texts whose keys came in different
   orders, and then left out the relation (`parcel`) the file keeps in `refs`:
   0 of 30 twice, the picks themselves right. Fixed in the driver and the
   hook (a relation given as its identity, as the panel shows it).
2. The rule-14 names and the hidden row (defaults 15 and 16), found by the
   search and by a picture.
3. The lab's first guard imported Giro3D's `Map` in Node, which fails there.

None touched the kernel, `flood`, `query` or the frozen layer. Hidden page:
13.8 of the session's 30 minutes over 11 blocks (`bench/session.mjs`'s record);
no visible page.

## Conclusion

- **Passed**, on the six items of the gate, on a hidden page.
- **What we learned (measured):** the lab's flood and query, unchanged, run as
  part of the lab on Giro3D from a package the pipeline writes, with a person's
  viewer, and give experiments 019's and 025's runs to the bit on both sites,
  scenario included. The route's one standing risk is now guarded in every
  check. At 5 m, 38 % of the read buildings share every read cell with a
  neighbour.
- **Resulting decision:** direction's review of ADR-015 and of this step.
- **Next step:** step 8, the frame on this route on a visible page and on the
  weaker device.

## Questions for direction

1. **ADR-001 on this route.** ADR-015 section 5 sets the engine's coordinates
   (the frame's own, with object origins) beside ADR-001's mapping, which stays
   the frozen layer's. Is a second convention accepted, or should the frame
   define the engine's mapping too? That would be a change of `kernel/frame`,
   not made.
2. **What the panel says of a shared value.** At 5 m, 38.1 % of read buildings
   share every read cell with a neighbour. Should a building's result say so?
   It needs the query to report it (a change of `query`, not made), or the app
   to count it (logic in the app, not made).
3. **The first site in the list.** `valkenburg-pilot` is listed with no flood.
   Keep it, or list only sites with a run file?
4. **The slow first seconds at extent** persist (the domain's first 30 s: a
   tenth of the frames over 77 ms). Is their cause step 8's, before its
   yardstick is written?
5. **Two signs of the standing risk, both warnings:** Giro3D's `THREE.Clock`
   deprecation on r187, and its "Invalid near plane distance" at close views.
   Nothing failed. Are they to be counted in step 8's reading?
