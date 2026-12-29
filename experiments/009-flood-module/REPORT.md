# Experiment 009: The flood module, and the first four rungs of the ladder

- **Date:** 2026-11-13 and 2026-11-14
- **Plan step:** 3, session 2 (`docs/steps/step-03-flood-session-2.md`).
- **Question:** can the throwaway solver of experiment 008 become the engine's
  flood module, with a contract in the kernel, a reference it is checked
  against, and the first four rungs of the verification ladder, and still hold
  the two lines of the yardstick?
- **Success gate:** the seven items of the brief's gate, and the tolerances of
  rungs 1 to 4 that direction fixed on 2026-11-14, before any rung was run.

Every number is labelled measured or reasoned. A rung that failed is written as
failed, with its numbers. Nothing was tuned to pass.

## The four rungs against their tolerances, and the two blocks against their lines

| What | Tolerance or line | Float64 reference (Node) | WebGPU | WebGL 2 | Measured or reasoned |
|---|---|---|---|---|---|
| Rung 1. Lake at rest, after 1,000 and 10,000 steps: largest \|q\|; largest change of depth | reference 10⁻¹⁰ m²/s and 10⁻¹⁰ m; GPU 10⁻⁴ m²/s and 0.01 mm, no growth | **pass**: 0 and 0 at both readings | **pass**: 0 and 0 at both readings | **pass**: 0 and 0 at both readings | measured |
| Rung 2. Closed basin, 50 mm/h for an hour, then ten minutes: \|stored − rain\| / rain | reference 10⁻⁴, the clamp's volume included; GPU 10⁻³ | **FAIL**: 1.435 × 10⁻³ | **FAIL**: 1.435 × 10⁻³ | **FAIL**: 1.435 × 10⁻³ | measured |
| Rung 3. Uniform flow, south and east: \|h − h_n\| / h_n over 100 to 500 m | 10⁻³ on both | **pass**: 1.03 × 10⁻⁵ both ways, steady at 3,700 s | **FAIL as the case is written**: 1.35 × 10⁻⁵ both ways, but not steady at the 20,000 s bound | **FAIL as the case is written**: 1.35 × 10⁻⁵ south, 1.30 × 10⁻⁵ east, not steady | measured |
| Rung 4. GPU against the reference, small inflow case: after 500 steps largest, mean, stored; after 5,000 largest, stored | 1 mm, 0.01 mm, 10⁻⁴; then 5 mm, 10⁻³ | | **pass**: 0.00042 mm, 0.000075 mm, 2.9 × 10⁻⁸; then 0.044 mm, 9.5 × 10⁻⁹ | **pass**: 0.00042 mm, 0.000069 mm, 1.7 × 10⁻⁸; then 0.044 mm, 6.1 × 10⁻⁸ | measured |
| Block 1. WebGPU, 1 m cells, 15 steps a frame, 3 minutes after 3 minutes of rest | clean at 63.5 times real time; the line is 60 | | **held, clean**: 63.60 times; median 16.700 ms; 1 long frame of 10 allowed; worst 50.0 ms | | measured, visible page |
| Block 2. WebGL 2, 2 m cells, 3 steps a frame, the same | clean at 25.4 times; the line is 20 | | | **held, clean**: 25.44 times; median 16.700 ms; no long frame; worst 18.8 ms | measured, visible page |

Three things about this table that the reader should not have to find below:

- **Rung 2 fails for one reason on all three solvers:** the clamp at zero depth
  makes water in thin films of rain. The reference counts it: 0.294 m³ of
  204.8 m³ of rain, and its balance without the clamp's volume is zero to the
  last digit shown (stored − rain = 0.29397 m³, clamped 0.29397 m³; measured).
  The GPU's number is the same, so Float32 adds nothing that can be seen here.
- **Rung 3 on the GPU meets direction's tolerance 74 times over and fails the
  case's own test for "steady"**, which was the lab's, in ADR-004: no cell changes
  by more than 10⁻⁶ m in 100 simulated seconds. In Float32 the depth still
  moves by 2.0 to 3.1 × 10⁻⁶ m per 100 s at 20,000 s, the bound the lab set before
  the run. The lab reports it as failed because that is how the case was written, and
  leave to direction what the test for steadiness should be in Float32
  (question 2).
- **The clean-run rule is that of D-047.** The display interval was taken from
  five seconds of frames without steps inside each block: 16.700 ms both times.

## The gate, item by item

| # | Gate item | Result |
|---|---|---|
| 1 | ADR-004 and ADR-010 are accepted at the stop | Done: D-048 and D-049. The rulings are written into both ADRs (`24ba3f5`) |
| 2 | The instability has a cause and a remedy, or a stated bound | Done: the free overfall; the relaxed edge; and the depth cap as a hard limit (ADR-004) |
| 3 | Rungs 1 to 4 pass, or each failure is reported with its numbers | Rungs 1 and 4 pass. Rung 2 fails on all three. Rung 3 passes on the reference and fails on the GPU as written. The numbers are above and below |
| 4 | The engine's flood holds the two lines of task F | Held, clean, both |
| 5 | `flood` does not import `render-three`, and the reverse: shown by the dependency check | Shown: the check passes, and it reports each of four forbidden imports when one is planted |
| 6 | `npm run check` passes, and the checks of step 2 still pass on both sites (hidden page) | 283 tests, three type checks, no dependency violation. The hidden-page part of step 2's checks passes on both sites and both backends; the pointer check, the frame time and the screenshots of step 2 were not run |
| 7 | The visible page was used for 20 minutes or less | 12.9 minutes |

## Setup

- **Data:** `data/processed/paiporta-pilot/` (the second site, 1000 × 1000
  cells of 1 m) for the site runs; `data/processed/valkenburg-pilot/` for step
  2's checks. No new dataset. The ladder's cases are made by formulas.
- **Device and versions:** MacBook Air M4, macOS (Darwin 27.0.0), built-in
  display at 60 Hz. Chrome for Testing 157.0.8103.38 from `.lab/`. Three.js
  0.187.0. Node 22. Canvas 1280 × 720 CSS pixels at a pixel ratio of 2,
  antialiasing on (4 samples).
- **How it was run:** the commands are in the lab's papers. In Node: the instability
  work of task B, rungs 1 to 3 on the reference, the diagnostic. On a hidden
  page (the browser's window minimised): rungs 1 to 4 on the GPU, a rehearsal of
  the viewer's flood, step 2's checks. On a visible page, after the owner's go:
  the three blocks of task F.
- **No new dependency.**

### The owner's machine

| Use | Limit | Used | Measured or reasoned |
|---|---|---|---|
| Visible page: block 1 / block 2 / block 3 | 9 / 8 / 3 minutes, 20 in all (one minute moved from block 3 to block 1, as ruling 2 at the go-ahead allows, and said before the go) | 6.3 / 6.2 / 0.35 minutes: 12.9 | measured, `bench/limits.mjs` |
| Hidden page | 10 minutes a block, 30 in the session | 10.9 minutes in 14 blocks. Four ended at their limit: three in task A, where the limit itself was being tested at 6 seconds, and one of 2 minutes that the lab describe below | measured |
| The app's own browser pane | not a block | about one minute, to see the viewer's flood controls and the panel fix. No number was taken from it: the pane draws at 5 frames a second whatever it shows (measured) | measured |
| Node, long runs | | Task B: five runs of 52 to 104 minutes side by side, then the same four again by mistake, 80 minutes. Rungs 1 to 3: 4 min 52 s. The diagnostic: 68 s | measured |

Two things went wrong with the machine's time, both mine:

1. **Four Node runs meant for 5 minutes ran 80.** The shell here does not split
   a variable into words, so the script got its options as one argument, did not
   know it, and ran on its defaults. It cost the owner's CPU, not the screen or
   the GPU. Direction's rule followed: a script refuses an option it does not
   know and says its options and its limit first. `bench/options.mjs` does that
   now, with tests, and the tracer, the ladder driver and the measurement script
   use it. The repeated runs agreed with the first to the last digit.
2. **One hidden block ran to its limit of 2 minutes doing nothing.** A readback
   on the WebGL 2 backend never returns on a hidden page (see "What was not
   foreseen"). The limit did its work: the script stopped and wrote what it had.

## What was built (task D)

| Part | Where | What it is |
|---|---|---|
| The contract | `kernel/sim/` | `Simulation`, `RunStamp`, `StepReport`, `Reading`, and the pacer (a fixed count, or a ratio with the most steps a frame may take). ADR-010 without `kind`. 10 tests in Node |
| The scheme | `modules/flood/scheme.ts` | The numbers, the inputs (boundary segments in frame coordinates, tables over time, rain, Manning's n, the depth cap), the layout on the ring grid, the release of a source in units Float32 can add |
| The reference | `modules/flood/reference.ts` | The scheme in Float64, a `Simulation`; it counts the clamp and stops a run at the step its depth passes the cap |
| The GPU solver | `modules/flood/gpu-scheme.ts`, `gpu.ts` | The same scheme as two render-target passes a step, in TSL; the guard (the largest depth of 8 × 8 blocks, every 1,024 steps); the outflow summed in the ring over 1,024 steps, read back and added in Float64; `PassHost`, the interface it needs from a renderer |
| Blocked cells | `modules/flood/blocked.ts` | Cells whose centre is inside a polygon; a coarse cell when half its cells or more are |
| The host's side | `modules/render-three/host.ts` | `runPass` and `readTarget`, which satisfy `PassHost` by shape; `FieldTexture` and a field look. It imports no flood. A frame's triangles and draw calls leave the passes out |
| The water | `modules/water/` | A representation: one surface on the field's grid, raised and coloured by the depth from its texture, with no readback. `pick` returns null |
| Which solids block | `modules/solids/representation.ts` | `drawnFootprints()`: the footprints of the solids that are drawn |
| The viewer | `apps/viewer/src/flood.ts`, `main.ts`, `index.html` | A flood given by the URL (`inflow`, `outflow`, `rain`, `simfactor`, `cap`, `manning`, `steps` or `pace`, `run`), with Start, Pause and Reset; the status shows simulated time and the measured ratio. The status no longer runs under the panel (ruling 11 on experiment 008): measured, its right edge at 648 px and the panel's left at 672 px in a stage of 1024 px |
| The dependency rules | `.dependency-cruiser.cjs` | `water` joins `terrain` and `solids` |

**Hard rule 14.** The search of experiment 007 over `kernel/`, `modules/` and
`apps/`, with the names read from the two packages: no site name, coordinate,
CRS code, source field or mask label in code. Its nine hits in code are the
number 1000 as milliseconds or millimetres (four of them new, in
`apps/viewer/src/flood.ts`); a site's grid is also 1000 cells wide (measured,
`results/rule14.json`). Where the inflow enters and how much is in
`runs/paiporta-pilot.json`, outside the engine.

**The dependency check, shown to bite** (measured). With a one-line file planted
in each place, `npm run depcheck` reports four errors, and none when they are
removed:

| Planted import | Rule that reports it |
|---|---|
| `flood` imports `render-three` | `modules-do-not-import-each-other` |
| `render-three` imports `flood` | `modules-do-not-import-each-other` |
| `water` imports `flood` | `drawing-modules-import-only-render-three` |
| `water` imports `three/webgpu` | `only-render-three-imports-three` |

**Where the code went beyond the two ADRs as written.** Each is small; they are
listed so that direction can refuse one (question 5).

- A reading `discharge` beside `depth`, `volumes` and `deepest`: rung 1 asks for
  the largest \|q\|, and nothing else gives it on the GPU.
- `stopped` on both solvers, beside the contract: why and when the guard ended
  a run.
- A run may have four inflow segments at most (four uniforms in the depth pass).
- Where two segments cover a cell, the later one holds (written into ADR-004
  with the rulings).
- The bed's block mean is not called by `flood`: a module may not import
  `terrain`. The app calls the terrain's function and hands the flood its bed,
  so it is the same function, as the ADR says (question 4).
- For a driving script only, and only with `?selftest=1`: `advance` and
  `drawFrames` on the page's flood object, so that a hidden page, which has no
  frames, can be driven by hand.

## Results

### Task B: the instability (summary; the whole is in ADR-004)

| Item | Value | Measured or reasoned |
|---|---|---|
| Experiment 008's scheme in Float64, second site, 3,300 / 3,500 m³/s | fails at 283 s / 238 s at the east edge, at site row 501, column 999 | measured |
| The same at 5,000 m³/s | the inflow passes the 10 m cap at 94.9 s: a different failure | measured |
| Cause | the free overfall takes the outflow from the edge cell's own depth in the same step; the edge cell is then stable to s = 0.604 (7.44 m at that time step) where an inner cell is stable to 0.707 | reasoned, a model of one cell |
| A made-up channel, experiment 008's rule | holds with 7.25 m at the edge, fails with 7.50 m | measured |
| The remedy: the edge face moves a fifth of the way to critical flow each step | the second site holds for 6,000 s at 3,300 and 3,500 m³/s, and at 5,000 m³/s with a 15 m cap | measured |
| How far the remedy is tested | to s = 0.612 at the edge on the site, to 0.664 in the channel | measured |
| A time step that follows the largest depth, 5,000 m³/s | fails without becoming infinite: one cell changes by 5.4 to 5.6 m a step for the whole run | measured |
| The engine's reference against the tool of task B with the relaxed edge, experiment 008's small case, 3,000 steps | largest difference of depth 0.0003 mm. Not equal by decision: the engine takes the bed from its lowest cell and releases the inflow in units | measured |

### Task E: the ladder

Cases and tolerances: `ladder/cases.ts`. What each rung measures:
`ladder/rungs.ts`, the same code for the reference in Node and the GPU in the
page. Results: `results/ladder-reference.json`, `results/ladder-gpu-run.json`.

**Rung 1, a lake at rest.** 64 × 64 cells, an uneven bed with islands and
blocked cells, every edge closed, a level of 3.6 m over the lowest bed.

| Solver | After 1,000 steps: largest \|q\|, change of depth | After 10,000 steps | Verdict |
|---|---|---|---|
| Reference | 0 m²/s, 0 m | 0, 0 | pass |
| WebGPU | 0, 0 | 0, 0 | pass |
| WebGL 2 | 0, 0 | 0, 0 | pass |

All measured. The GPU is exactly at rest without the quantum on this case, as
experiment 008 found. Direction expected it could not be; it is exact here, and
that is one case, not a proof.

**Rung 2, mass in a closed basin with rain.** The same grid with slopes and a
hollow, dry at the start; 59,428 steps (4,200 s).

| Solver | Rain released | Stored | \|stored − rain\| / rain | Tolerance | Verdict |
|---|---|---|---|---|---|
| Reference | 204.80078 m³ | 205.09475 m³ | 1.4354 × 10⁻³ | 10⁻⁴ | **FAIL** |
| WebGPU | 204.80078 m³ | 205.09464 m³ | 1.4349 × 10⁻³ | 10⁻³ | **FAIL** |
| WebGL 2 | 204.80078 m³ | 205.09465 m³ | 1.4349 × 10⁻³ | 10⁻³ | **FAIL** |

All measured. The reference's clamp made 0.29397 m³, which is the whole of its
error. The largest depth was 1.03 m; no run was stopped. The GPU's stored volume
is 0.0001 m³ from the reference's, 5 × 10⁻⁷ of the rain: what Float32 and the
release in units leave is a thousandth of what the clamp makes.

Why the clamp makes this much here and 0.0002 % on the site's flood run
(reasoned): the donor limit looks at one face at a time, and in a thin film on a
slope a cell loses through two faces in the same step. In rain every wet cell is
such a film. ADR-004 names the remedy that removes it, scaling a cell's
outgoing faces together, which costs a third pass; it was measured in Node in
task B (the clamp fell from 35 m³ to 10⁻¹⁵ m³ on the site) and was not proposed.
Nothing was changed after this rung failed (question 1).

**Rung 3, uniform flow.** A channel 2,000 × 10 cells, slope 0.002, n = 0.035,
12.778 m³/s in at the top, free outflow at the bottom. h_n = 1.000022 m from
Manning's formula with those numbers.

| Solver | Steady (under 10⁻⁶ m of change in 100 s) | Depth over the reach | Largest \|h − h_n\| / h_n | Verdict |
|---|---|---|---|---|
| Reference, south and east | yes, at 3,700 s; last change 7.2 × 10⁻⁷ m | 1.000012 to 1.000023 m | 1.03 × 10⁻⁵ | pass |
| WebGPU, south and east | no, at the 20,000 s bound; last change 2.0 × 10⁻⁶ m | 1.000015 to 1.000036 m | 1.35 × 10⁻⁵ | **fail as written**; the tolerance is met |
| WebGL 2, south | no; 2.0 × 10⁻⁶ m | 1.000015 to 1.000036 m | 1.35 × 10⁻⁵ | **fail as written**; the tolerance is met |
| WebGL 2, east | no; 3.1 × 10⁻⁶ m | 1.000014 to 1.000035 m | 1.30 × 10⁻⁵ | **fail as written**; the tolerance is met |

All measured. South and east give the same numbers on the reference and on
WebGPU, digit for digit. Along the channel the depth is 1.0000 m from 100 m to
about 700 m, falls to 0.94 m at 1,800 m and to 0.55 m at the outflow, and is
1.08 m in the first cell, where the inflow enters as a source. One unit in the
last place of Float32 at 1 m is 1.2 × 10⁻⁷ m: the GPU's depth wanders by about
20 of them.

**Rung 4, the GPU against the reference.** Experiment 008's small inflow case
with every edge a free outflow. The reference runs in the page too, in Float64.

| Backend | After 500 steps: largest, mean over wet cells, stored | After 5,000 steps: largest, stored | Verdict |
|---|---|---|---|
| WebGPU | 4.2 × 10⁻⁷ m, 7.5 × 10⁻⁸ m, 2.9 × 10⁻⁸ | 4.4 × 10⁻⁵ m, 9.5 × 10⁻⁹ | pass |
| WebGL 2 | 4.2 × 10⁻⁷ m, 6.9 × 10⁻⁸ m, 1.7 × 10⁻⁸ | 4.4 × 10⁻⁵ m, 6.1 × 10⁻⁸ | pass |
| WebGL 2 against WebGPU (no tolerance fixed) | 4.8 × 10⁻⁷ m | 3.0 × 10⁻⁷ m | |
| The basin of rung 2 at the end of its hour, 50,938 steps, GPU against reference (no tolerance fixed) | | largest 0.74 mm, mean 0.011 mm, stored 2.2 × 10⁻⁶ (WebGPU); 0.74 mm, 0.011 mm, 2.1 × 10⁻⁶ (WebGL 2) | |

All measured. The whole GPU ladder was run twice, before and after a change to
the solver that does not touch the scheme (the guard is compiled at creation).
Every number of the second run equals the first, on both backends.

**The engine's own parts, beside the rungs** (measured, hidden page, both
backends, the same results on each):

| Check | Result |
|---|---|
| A read asked at step 300 and not waited for, with 200 more steps issued after it | equal, bit for bit, to a read at rest at step 300 |
| The guard's number against the largest value of a read of the depth | equal |
| 300 steps in one call against 20 calls of 15 | equal, bit for bit |
| After a reset, the same 300 steps | equal, bit for bit, with a new run identity |
| The outflow over four intervals (4,396 steps), against the reference | 2.7 × 10⁻⁶ of the outflow; the inflow equal to the last digit; a second reading at the same step gives the same numbers |

**The cost of a step and of an interval** (measured on a hidden page, so rough;
a made-up grid of a million cells, wet everywhere, which is the worst case for
the early-out):

| Backend | One step | The step that closes an interval, with the ring's four reads and the guard | The first such step, before the guard was compiled at creation |
|---|---|---|---|
| WebGPU | 0.52 ms | 1.2 to 1.4 ms | 121 ms |
| WebGL 2 | 0.55 to 0.61 ms | 5.4 to 5.5 ms | 207 ms |

An interval costs about 0.8 ms once in 1,024 steps on WebGPU: 0.15 % of the
steps' time (reasoned from the row above). The first one was a frame of 0.1 to
0.2 s, which the clean-run rule would have failed; the guard's materials are
now used once when the solver is created. In block 1 the three-minute run held
158 intervals and stayed clean (measured).

### The diagnostic of ruling 7

In Node, the engine's reference on the engine's domain, the 3,200 m³/s run on
the second site, 300 simulated seconds, 68 s of wall time. No tuning.
`results/diagnostic-largest-change.json` has the largest change of every ten
seconds, with the cell, its four neighbours and its four faces.

| Question | Answer | Measured or reasoned |
|---|---|---|
| When and where is the largest change of depth in one step? | 3.04 m at 167.3 s, at site row 488, column 968: in the ravine, 31 cells from the east edge. The cell rose from 3.03 m to 6.07 m | measured |
| At the inflow? | Never. The largest change of each ten seconds is 17 to 600 rows from the inflow edge | measured |
| At a step in the bed? | No. In the records up to 172 s the bed differs from its neighbours' by 0.03 to 0.6 m where the change is 0.3 to 3 m | measured |
| On the front? | Yes, in this sense: it is the cell just behind the leading edge of the wave that runs down the ravine. The cell is wet already (0.8 to 3 m); its downstream neighbours hold 1 to 8 cm, its upstream neighbours 1.3 to 6.4 m. It moves with the wave, from row 17 at 10 s to the east edge at 172 s, about 5.4 m/s between 100 and 149 s | measured |
| What did the donor limit allow there? | 21 to 90 m²/s on the face that fills the cell most, which carried 4 to 44 m²/s: a fifth to a half of the limit, in the records up to 172 s. The donor limit did not bind on any face of that cell in any of the 30 records | measured |
| Then what makes the jump? | What comes in from upstream is large and what leaves downstream is small. At 167.3 s: 43.8 + 6.5 + 1.3 m²/s in, 8.6 out, times Δt/Δx gives 3.04 m. In the same step the upstream neighbour falls from 6.35 m to 4.46 m. The wave's leading edge is not a smooth rise: two cells swap two metres of water | measured; that it is the scheme and not the flow is reasoned |
| How long does it last? | 2,200 of the first 4,245 steps have a change over 0.5 m, 630 over 2 m; the last over 0.5 m is at 176.7 s, when the wave has left the box. After that the largest change falls from 0.3 m to 0.02 m by 290 s | measured |

### The viewer's flood on the second site

The run: 3,200 m³/s after a ramp of 120 s into the stretch of the north edge
that experiment 008 used, every edge a free outflow, a 10 m cap, n = 0.035
(`runs/paiporta-pilot.json`).

| Item | WebGPU, 1 m cells | WebGL 2, 2 m cells | Measured or reasoned |
|---|---|---|---|
| Cells; blocked | 1,000,000; 406,558 | 250,000; 107,394 | measured |
| Blocked cells against the package's own mask (cells under a building part) | 406,558 against 407,209: 0.16 % fewer | | measured |
| Time step | 0.0706746 s | 0.1413493 s | measured |
| GPU memory the solver asks for | 36.2 MB | 9.1 MB | reasoned, from what it allocates |
| Hidden rehearsal: to full extent by hand | 3,343 s simulated in 13.1 s | 3,474 s in 12.8 s | measured, hidden |
| Largest depth; cells with 1 cm or more | 8.77 m; 217,934 | 8.90 m; 59,774 | measured, hidden |
| The same run in Float64 with experiment 008's blocked cells (task B) | 8.77 m; 216,102 at 3,000 s | | measured |
| Balance at the end of the visible run | 43.6 m³ of 46.3 million m³ in, after 14,543 s | 49.4 m³ of 24.7 million, after 7,769 s | measured |
| The clamp in the Float64 run | 46.0 m³ | | measured |
| Stopped by the guard | no | no | measured |

The GPU's balance is what the clamp makes and no more. Experiment 008's single
sum had drifted by 2.18 % after 326,244 s; ruling 9 asked that it not drift.

**The visible blocks** (measured; a visible page, the browser's window in front,
the screen unlocked, after the owner's go):

| Item | Block 1: WebGPU, 1 m, 15 steps | Block 2: WebGL 2, 2 m, 3 steps |
|---|---|---|
| Warm-up to full extent, at 120 steps a frame | 3,096 s simulated in 10.7 s | 3,189 s in 4.3 s |
| Rest, nothing drawn | 180 s | 180 s |
| Display interval, from 5 s of frames without steps | 16.700 ms (300 frames, worst 17.7 ms) | 16.700 ms (299 frames, worst 17.7 ms) |
| The run | 179.98 s, 10,797 frames, 161,955 steps | 179.98 s, 10,799 frames, 32,397 steps |
| Simulated time over wall-clock time | 63.60 | 25.44 |
| Median frame | 16.700 ms | 16.700 ms |
| Frames over 1.5 medians; allowed | 1 (50.0 ms); 10 | 0; 10 |
| Worst frame; allowed | 50.0 ms; 100 ms | 18.8 ms; 100 ms |
| Verdict | clean; line 60 held | clean; line 20 held |
| The block took | 378 s of its 540 | 372 s of its 480 |

One thing about how the blocks ran, which does not change a number as far as the lab
can tell: the browser's window was 693 CSS pixels high inside and the canvas is
720, so the bottom 27 pixels of the canvas were under the window's edge. The
canvas was drawn whole (2560 × 1440). The screenshots show it: the tools box is
cut at the bottom.

**Block 3, the screenshots.** In `.scratch/qa/flood-paiporta-pilot/`, not
committed: `webgpu-t60.png`, `-t300`, `-t1200`, `-t3000`, and the same four for
`webgl2`. The moments asked were 60, 300, 1,200 and 3,000 simulated seconds;
the pictures are at 93, 314, 1,204 and 3,019 s on WebGPU and 102, 305, 1,204
and 3,019 s on WebGL 2 (measured): the script asked every tenth of a second
while the flood ran at 500 times real time, so the first one overshot. They
show the ravine filled and the streets beside it flooding; whether they are
right is the owner's and direction's to say.

### Step 2's checks, hidden page

| Site | Backend | By ray | Terrain control points | Solid control points | Selection |
|---|---|---|---|---|---|
| valkenburg-pilot | both | 295 of 298, the 3 explained by the data, as before | 200 of 200 | 50 of 50 | 20 of 20 |
| paiporta-pilot | both | 328 of 328 | 200 of 200 | 50 of 50 | 20 of 20 |

Measured. Not run, because the page is hidden: the pointer check, the frame
time, the screenshots.

## What was not foreseen

1. **A readback on the WebGL 2 backend never returns on a hidden page.**
   Three.js waits for it by asking again in the next animation frame
   (`WebGLUtils.js`, `_clientWaitAsync`, revision 187), and a hidden page has
   none. The first hidden run of the ladder on that backend sat until its
   limit. The two drivers now make a frame request a timer on the hidden page
   they drive; the engine is not changed. It matters beyond the tests: a read
   asked while the viewer's tab goes to the background waits until it comes
   back (reasoned).
2. **The first interval of a run was one long frame**, 121 to 207 ms, because
   the guard's materials were built at their first use. Found on the hidden
   page before any visible block; fixed by using them once at creation.
3. **The clamp in rain.** ADR-004 said its size in a rain run was not known.
   It is 0.14 % of the rain on this basin, fourteen times the tolerance of the
   reference.
4. **Float32 does not come to rest in rung 3** by a test written for Float64.
5. **Frames drawn by hand on a hidden page mislead.** They gave 31 ms a frame
   on WebGL 2, where the viewer's own loop on a timer gave 8 ms and the visible
   block held 16.7 ms with no long frame. The lab kept the hand-drawn numbers out of
   the tables.

## What rung 5 will need

Rung 5 is the real event on the second site. Nothing of it was done here.

| Need | What is there now | What is missing |
|---|---|---|
| **An inflow over time for the real event** | An inflow segment takes a table of discharge over simulated time, read at the middle of each step, on the reference and on the GPU; the viewer's URL builds only a ramp to a constant | The hydrograph itself: a discharge series for the ravine at or above the box on the day, with its source and licence in `data/LICENSES.md` before it is used (hard rule 5). A way to give a table to the viewer: a file the driving script names, since a hydrograph does not fit a URL |
| **The flood's domain** | The package's box, 1 km square, with free outflow on every edge and the inflow on 81 m of the north edge | The box cuts the ravine 500 m above and below the town centre. Water that left the ravine upstream of the box cannot enter it, and the free outflow at the east edge sets the level there. A domain for the event needs the ravine's reach above the box, a decision on what the edges are (D-042's open point), and a bed for what the terrain does not show: the terrain has no gaps on this site, and whether its ravine bed is the bed on the day is not known. Open question 13 (what a class 2 terrain gap is) stays open for the first site |
| **A reference to compare with** | The Float64 reference, which is the same scheme: it tells whether the GPU computes the scheme, not whether the scheme is right | Something that is not this scheme: observed extent or depths of the event (flood marks, published maps, imagery), with licences; or a run of an established model on the same domain. And a measure fixed beforehand: which cells, which depths, what counts as agreement |
| **A depth cap known beforehand** | The time step is fixed from the cap, and a run that passes it is stopped | The event's discharge may be far over 3,200 m³/s. With a 15 m cap the same 15 steps a frame give 51.8 times real time, under the line of 60 (reasoned: the time step is 0.0577 s) |
| **A scheme that can be trusted at the front** | The diagnostic above: the wave's leading edge swaps metres of water between two cells, and thousands of faces are supercritical. Stable, and not shown to be right | A ruling on whether rung 5 is run on this scheme as it is, to see how far off it is, or after a change (question 3) |
| **The clamp** | 0.0002 % of the inflow on the flood run, 0.14 % of the rain in a rain run | If the event is run with rain on the box, the clamp's water is no longer small (question 1) |

## Conclusion

- **Passed / failed / inconclusive:** the session's gate is met on items 1, 2,
  4, 5, 6 and 7. On item 3 the gate's own wording is met (each failure is
  reported with its numbers), and two rungs do not pass: rung 2 on every solver,
  and rung 3 on the GPU as its case is written.
- **What we learned:**
  - The instability of experiment 008 was the outflow rule, and it has a
    remedy that costs no speed.
  - The engine's flood, behind a kernel contract and with a module that draws
    it, holds both lines clean, with the guard and the interval reads running.
  - The GPU computes the scheme: 0.044 mm from the Float64 reference after
    5,000 steps, the same on both backends, bit-identical from run to run.
  - What separates the result from "correct" is in the scheme and not in the
    GPU: the clamp's water in thin films, and the wave's leading edge.
- **Resulting decision:** none here. D-048 and D-049 were logged by
  direction at the stop.
- **Next step:** direction's rulings on the questions below, then rung 5.

## Questions for direction

1. **Rung 2 fails by the clamp: 0.14 % of the rain, on the reference and on
   both backends.** Three ways the lab can see, none taken: accept the scheme's clamp
   and set rung 2's tolerance to what it makes; scale a cell's outgoing faces
   together (a third pass a step, about half again the step by ADR-004's
   reasoning, and the clamp then makes nothing, measured in Node in task B); or
   leave rung 2 failed until rung 5 shows whether it matters for a river flood,
   where it is 0.0002 %.
2. **Rung 3 on the GPU: the tolerance is met, the case's test for "steady" is
   not.** The test was the lab's (10⁻⁶ m in 100 s). In Float32 at a depth of 1 m the
   depth wanders by 2 to 3 × 10⁻⁶ m. Is rung 3 on the GPU a pass on direction's
   tolerance, or does the steadiness test get a Float32 value, and which?
3. **The wave's leading edge** (ruling 7's diagnostic): two cells swap up to
   3 m of water in a step while the wave runs down the dry ravine; the donor
   limit is not involved. The lab thinks it is the scheme, which has no advection term,
   meeting a steep front, and not the flow; the lab did not test that. Is rung 5 run
   on the scheme as it is?
4. **`blockMean` and `coarseGrid` now have two users**, the terrain's render
   grid and the flood's bed. They live in `modules/terrain`, which `flood` may
   not import, so the app calls them and hands the flood its bed. Hard rule 4
   would now allow them in `kernel/frame`. The lab did not move them: it is a kernel
   change.
5. **Six small things beyond the two ADRs' text**, listed under "What was
   built": the `discharge` reading, `stopped`, four inflow segments at most, the
   later segment holds, the app makes the bed, and two functions for a driving
   script on a hidden page. Any to undo?
6. **Rung 1 is exact on the GPU without the quantum.** Direction's ruling
   expected it could not be. It is one case; the lab did not look for one that is not.
7. **A WebGL 2 readback waits for a frame**, so it never returns while a page is
   hidden. The drivers work round it on the hidden page only. Is that enough, or
   should the host read differently on that backend?
8. **`bench/verify.mjs` predates the rule on options** and still takes them the
   old way. Convert it in the next session?
9. **The screenshots of block 3** are for the owner and direction to judge. The
   first of each backend is at 93 and 102 simulated seconds, not 60.
10. **For rung 5:** the hydrograph and its licence, the domain and its edges, a
    reference that is not this scheme, and the depth cap. With a 15 m cap, 15
    steps a frame is 51.8 times real time, under the line of 60.
