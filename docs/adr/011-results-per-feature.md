# ADR-011: Results per feature

- **Date:** 2026-11-19
- **Status:** **Accepted** (2026-11-19, D-068). The ruling is the next
  section; where it differs from the proposal, it holds. Nothing of it is
  built: it is built in step 4 session 2, after feasibility point FV. Proposed
  in step 4 session 1
- **Step:** 4, session 1 (`docs/steps/step-04-coupling-session-1.md`, task B)

Written before any code of the query. Every number below is from
`experiments/017-coupling-design/REPORT.md` and is labelled measured or
reasoned there and here. "Hidden page" numbers are indicative: a hidden page is
slower than a visible one, and gives no frame times.

## Ruling by direction, 2026-11-19 (D-068)

Accepted. What was ruled, on this ADR and on the questions of experiment 017
that bear on it:

1. **What is kept:** the largest depth and the arrival time of every cell, by
   a fourth pass on the GPU (section 1, option A).
2. **The arrival depth is 0.10 m,** a run input recorded with the result
   (experiment 017, question 5).
3. **Which cells are a feature's:** a building is read in the open cells that
   share a face with its blocked cells, and a cell next to two buildings is in
   both; a line is read in the cells it passes through, with its lengths;
   statuses in place of made-up values (sections 2 and 3).
4. **The rule of which cells a polygon holds moves to `kernel/frame`**
   (section 4, option B), when the query is built, with the flood's mask
   unchanged to the last cell (question 6).
5. **The start of a run is a start-up moment,** as loading a package is
   (D-031). No worker (question 4).
6. **The fourth pass is measured against the lines of D-044 in the session
   that builds it.** Feasibility point FV uses the flood as it is (question 7).
7. **Step 4 reports from the run whose inflow follows the bed** (experiment
   017, task A.3); the lines of D-044 stay on the old run file (question 3).
8. **The gate's tolerance is fixed as proposed** (section 7), before the
   comparison: the same features and statuses, all of them; the largest depth
   within 1 mm; the arrival time within one time step; a line's lengths within
   1 cm or 0.1 %; no feature outside (question 8).
9. **When:** built in step 4 session 2, after feasibility point FV.

## Context

Step 4 turns a flood into an answer about a place: for every building and road,
by its identity, how deep the water got and when it came. The gate: the results
per feature match an independent calculation, within a tolerance fixed before
the comparison. Architecture section 9 is the sketch: a building's cells are
blocked, so it is read in the ring of cells around it; a road by samples along
its line; a table by `FeatureId` with the largest depth and the arrival time,
each result with its run, its scenario and its grid, fresh or stale.

What constrains the design:

- **The dependency rules** (architecture section 2): `modules/query` depends on
  the kernel only. It never imports `flood`, `solids` or `render-three`.
- **Hard rule 4:** nothing enters `kernel/` without two different uses.
- **Hard rule 14:** no layer name, no column name and no value of a site in
  `kernel/`, `modules/` or `apps/`. Which layer is "the buildings" and which
  "the roads" comes from what a package declares.
- **Hard rule 8:** identity is the source's, never a row's place. A rule that
  prefers one feature over another by index is a rule by row order.
- **Architecture section 6:** cumulative outputs (largest depth, arrival time)
  are accumulated on the GPU and read at a low rate.
- **ADR-010:** `runId` is new on every `reset` and `setInputs`, and is a name
  and a counter. "An identity that stays unique across sessions is needed when
  results are kept (step 4), and is left for then."
- **What exists:** `flood`'s `blockedCells` turns the footprints of the drawn
  solids into one mask of 0 and 1, with no record of which building blocked a
  cell; `solids` hands the app its drawn footprints (`drawnFootprints()`); the
  app passes them to the flood (`apps/viewer/src/flood.ts`, line 198). The
  feature state of `solids` holds one colour per feature, one texel each.
- **The main thread rule** (architecture section 10): while the scene is
  interactive no operation takes longer than one frame.

## 1. What is accumulated, and where

Per cell of the simulation grid, over a run:

- the **largest depth** reached after any step;
- the **arrival time**: the simulated time after the first step at which the
  depth reached the **arrival depth**, or "not reached".

**The arrival depth** has to be fixed before a run: it is accumulated while the
run goes. Proposed: **0.10 m**, given with the run and recorded with every
result. Reasons: it is the lab's own "wet" in every comparison since experiment
011; it is far above the 1 mm dry threshold and the thin films of the leading
edge, whose timing is the scheme's least certain number (D-050, D-053); and "the
water reached the door" means more than a film. The other depths a person asks
about (a road under 0.3 m of water) are applied to the largest depth when the
table is made, so they need no new run.

### On the GPU

| Option | Passes | Reads and writes a cell, a step | Memory at a million cells | Cost of a step, hidden page, a million cells (measured) |
|---|---|---|---|---|
| **A. A pass after every step**, two RG float targets swapped, as the flood's own | 4 where there are 3 | reads the depth and the last accumulation, writes 8 bytes | +16.1 MB on the flood's 44.2 MB | WebGPU 0.62 → 0.73 ms (+17 %); WebGL 2 0.76 → 0.97 ms (+28 %) |
| B. The same pass after every tenth step | 3.1 | a tenth of A | +16.1 MB | WebGPU +2.5 %; WebGL 2 +4.1 % |
| C. In the depth pass, as a second output | 3 | the depth is in hand; reads the last accumulation, writes 8 bytes | +16.1 MB | not measured. Reasoned: less than A by one draw and one read of the depth. It changes the flood's depth pass and needs two outputs from one pass on both backends, which this session did not check against the documentation |

The pass was checked on a hidden page before it was timed: on a grid of 64 × 64
over 300 steps, its two channels equal the depth read back after every step
and accumulated on the CPU, in every cell, on both backends; 2,934 cells
reached the check's arrival depth, at 294 different times (measured).

**Recommendation: A.** It gives every step, as the reference does, so the two
can be compared value for value. B samples: a peak that lasts less than ten
steps (0.7 s) is missed, and the leading edge is where depth changes fastest
(D-050). C is the remedy if A costs a line of D-044.

**What A would do to the lines of D-044** (reasoned, not measured): on the
WebGPU line, 15 steps a frame at a million cells, A adds about 1.6 ms a frame
on a hidden page, to a flood that takes about 9.3 ms of a 16.7 ms frame there.
The room above 15 steps a frame has never been measured on a visible page
(architecture 7.5). So the line is not shown held with A until a visible block
measures it; that belongs with the session that builds it, or with FV. On the
WebGL 2 line, 3 steps a frame at a quarter of the cells, A adds well under a
millisecond a frame. If the WebGPU line is not held, C, then B.

### On the reference

The same two quantities, kept after every step in Float64, with the same
arrival depth: a loop over the cells. It costs 1.09 ms a step on the second
site's million cells, a step going from 15.4 to 16.6 ms (+7 %), and 16.1 MB
(measured, Node).

### How the flood gives them

A reading of the flood, beside `depth` and `volumes`: `reached`, the two fields
as `GridField`s, from one readback of the accumulation target, with the
`RunStamp` of the step it was read at. The arrival depth is an input of the run
(`FloodInputs`), part of its identity like D. The kernel does not change: a
reading's name and type are the simulation's (ADR-010).

### How often it is read, and what a read costs

| Read, hidden page, a million cells (measured, median of 5) | WebGPU | WebGL 2 |
|---|---|---|
| The whole accumulation target (1,002 × 1,002 × 2 floats) | 2.0 ms | 16.8 ms |
| One texel: what any read costs at least | 0.5 ms | 4.9 ms |
| The flood's depth, for comparison | 2.0 ms | 9.6 ms |

The reduction from the two fields to every feature takes 0.06 ms for the
buildings and 0.13 ms for the roads on the second site at 1 m (measured, Node).

**Recommendation:** read at the end of a run, when the run is paused, when a
feature is picked, and while it runs at most once a second of wall time. On
WebGL 2 a read takes a frame's length, so it is not made every frame.

## 2. Which cells are a feature's

The rule is the same for every site; the counts are measured on both
(`node-link.json`).

### Which features

- **Buildings** are the features of a solids declaration: the layer its
  `feature` relation points to, or the solids' own layer when it has none
  (ADR-008). On both sites that is the layer of 1,488 and 1,638 buildings.
- **Lines** are the features of every layer whose geometry is `lines`. On both
  sites that is one layer: 625 and 641 roads.
- No layer is named in code.

### Buildings

1. **Which cells a building blocks.** A cell is blocked when its centre lies
   inside the footprint of a drawn solid (architecture 7.2). It is the
   building's when that solid is the building's. A cell whose centre two
   buildings' footprints hold is **both** buildings': no building is preferred
   to another, since that would be a rule by row order. (361 cells on the first
   site's 0.5 m grid, where footprints overlap; 2 on the second site's.)
2. **On a coarser grid** a cell is blocked by the flood's rule (half its fine
   cells or more) and is the building of **every** building that holds one of
   its fine cells.
3. **A building is read in the open cells that share a face with one of its
   blocked cells** (4 neighbours), not in cells that only touch a corner
   (8 neighbours). The flood exchanges water through faces only, so water in a
   face neighbour stands against the wall; water in a corner cell touches the
   building at a point. With 8 neighbours the rings hold 17 to 51 % more cells
   and two to three times as many shared cells, and give a cell to no building
   that 4 neighbours leave without one (measured, all four grids).
4. **A cell next to two buildings is in both rings.** Water there stands
   against both walls. Shared cells are common in a town of terraced houses:
   1,299 of the second site's 1,638 buildings share at least one ring cell
   with a neighbour at 1 m, and 1,052 of 1,488 on the first site at 0.5 m
   (measured). A building's value is its own largest over its ring, so sharing
   does not move it.
5. **A building with no open cell round it** (all its face neighbours are
   blocked, or outside the grid) gets **no reading**, with the status
   "enclosed", and no value is made up for it. One building on each site, at
   every grid (measured).
6. **A building that blocks no cell**: its solids were left out (one building
   of the second site, all of whose solids are left out), or they are too small to
   hold a cell centre (three on the first site, one on the second at 1 m).
   It is read in **the open cells its own outline passes through**, by the rule
   of the lines below, with the status "not a solid in the flood": water flows
   through it in the run, and the value says so. That reaches 9 of the 10
   such cases over the four grids; the first candidate, the cells whose centre
   lies inside its outline, reaches 2 (measured). A building that still has
   no open cell gets no reading.

### Lines

1. **A line is read in every cell it passes through**, with the length of the
   line inside each. A piece lying on a cell edge goes to the cell whose west
   or north edge it is (a cell owns those edges, ADR-001).
2. **A piece of line in a blocked cell is not read.** A road under a building
   (a passage, or a misfit of the data) has that length reported as "under a
   solid". 21 of the second site's 641 roads have some length under blocked
   cells, 315 m of 45.1 km in all; one road lies wholly under them (measured,
   1 m). On the first site at 0.5 m: 40 roads, 1,871 m of 37.8 km, one wholly
   under. A coarser grid puts more under: 56 roads and 1,146 m on the second
   site at 2 m.
3. **A road wholly under blocked cells, or wholly outside the grid**, gets no
   reading, with that status. A road cut by the grid's edge is read inside it
   and its length outside is reported. (Both packages cut their roads at the
   box, so none lies outside today; measured.)

### Where the link lives, and what it costs

The link from cells to features is a list of cells per feature (with a length
per cell for lines), computed once for a site, a grid, the drawn solids and a
scenario's removals. It lives in `modules/query`, as plain arrays. Measured in
Node, median of three builds, all of it (labels, rings, lines):

| Site, grid | Cells | Build | Link's size |
|---|---|---|---|
| Second site, 1 m | 1,000,000 | 62 ms | 0.9 MB, and 4 MB of labels while building |
| Second site, 2 m | 250,000 | 51 ms | 0.4 MB |
| First site, 0.5 m | 4,000,000 | 191 ms | 1.5 MB, and 16 MB of labels while building |
| First site, 1 m | 1,000,000 | 132 ms | 0.8 MB |

That is longer than a frame. It is built where a run starts, which is a
start-up moment or a worker's job: a question for direction (ADR-012, section
4). It is rebuilt when a scenario removes solids; a barrier does not change it
(ADR-012: a barrier raises the bed and blocks nothing).

## 3. What a feature gets

| Value | Building | Road | In the first build |
|---|---|---|---|
| Largest depth over the run, m | the largest over its ring | the largest over its cells | yes |
| Arrival time, s | the earliest over its ring | the earliest over its cells | yes |
| Length under water, m, and its share | | the length in cells whose largest depth reached a depth given with the question | yes |
| Status | read; read in its outline (not a solid); enclosed; no cell | read; under solids; outside the grid | yes |
| How many of its cells, and how many reached the arrival depth | the ring | the cells | yes: it costs nothing and tells a reader how much of the ring got wet |
| Time of the largest depth | | | no: a third channel |
| How long the water stood over a depth | | | no: a third channel |
| Speed, and a hazard to people or cars | | | no: needs the discharge accumulated, and a stated hazard rule |
| The depth at a given time | | | no accumulation needed: the `depth` reading at that time and the same link; left for when it is asked |

What the largest depth of a building means is declared with it: the largest
depth in the open cells beside its walls over the run, at the grid's cell
size. It is not the depth at its door or inside it.

## 4. Where the code lives

`modules/query` is given, by the app:

- the `StoreView` (ADR-012), from which it reads the solids' feature layer and
  the line layers, by their declared kinds;
- the solids declaration and which solids were drawn (from `solids`, through
  the app, as the flood gets them);
- the simulation grid (`GridSpec`) and the blocked mask the flood ran with;
- the readings (`reached`, with their stamps) and the run's record;
- the arrival depth (from the run) and the depths of a question.

It produces the result table of section 5. It imports nothing but the kernel.

**Which building blocked which cell** is the one item that is not in hand: the
flood's `blockedCells` gives one mask with no building in it, and `query` may
not import `flood`. The rule must be the flood's exactly, or a ring is read
round the wrong cells. Experiment 017's link repeats `blockedCells`'s scan
line for line with a building in place of the 1, and its cells equal the
flood's mask cell for cell on four grids of two sites (measured: 0 cells
differ). Two ways to give it to `query`:

### Option A: a labelled mask from `flood`

`modules/flood/blocked.ts` gets the labelled scan (`labelledCells`), and
`blockedCells` becomes its union. `solids` gives each drawn footprint with its
feature's index. The app passes the labels from the flood to the query, as it
passes the footprints to the flood today.

- **Costs:** no kernel change. One function in `flood`, one change to
  `drawnFootprints()`, a few lines in the app.
- **What it means for a third consumer:** the rule of where a solid is on a
  grid is owned by a simulation. A third use (a second field simulation after
  step 6; open question 32's "what lies in an area" over a raster; a traffic
  model that needs which cells a building covers) either asks the app for the
  flood's labels, which ties it to the flood being there, or copies the scan,
  and then three copies have to stay equal to the cell.

### Option B: the rasterisation in `kernel/frame`

`kernel/frame` gets the scan as a function that visits the cells whose centre
lies inside a polygon (`polygonCells(grid, rings, visit)`), next to the cell
functions of section 3.1 it is made of (`cellCentreE`, `cellCentreN`). The
flood's `blockedCells` calls it and writes a 1; the query calls it and writes
a building.

- **Its two uses, with their code:**
  1. **The flood's blocking:** `blockedCells` in `modules/flood/blocked.ts`,
     called by the viewer (`apps/viewer/src/flood.ts`, line 198) and by every
     Node run of the second site (`experiments/011-open-rungs-and-channel/node/domain.ts`,
     line 64). Built and in use since step 3.
  2. **The query's link:** `labelledCells` in
     `experiments/017-coupling-design/node/link.ts`, which is the same scan
     with a building in place of the 1, measured equal to the first use cell
     for cell. It is experiment code today; it becomes `modules/query`'s in
     the session that builds step 4. That is the honest state: the second use
     is written and measured, not yet in a module.
- **Costs:** a change of the kernel (about 50 lines and their tests, moved from
  `flood`); `flood`'s mask must stay the same, which is checked by the flood's
  own mask on both sites before and after (0 cells may differ).
- **What it means for a third consumer:** it calls the kernel and gets the
  same cells, with nothing to keep equal and nothing to ask of the flood.

### Recommendation: B

Where a solid stands on a grid is spatial truth, not hydraulics: the flood and
the query each need it, they must agree to the cell, and the place for it is
beside the grid's other cell rules. A is the fallback if direction does not
want the kernel touched until the query is a module.

### The cells a line passes through: the same question, one step later

Roads need the cells a line passes through, with lengths (`lineCells` in the
same file). ADR-012's barrier needs the same cells, in the flood. If both are
built, `flood` and `query` need one rule and cannot share code: the same two
options, with these two uses. Until a barrier is built, the line rule is the
query's alone, and stays in `modules/query` (one use: hard rule 4).

Nothing else of the query is proposed for the kernel: the result table, the
link and the record have one use each, the query's.

## 5. The result's record

```ts
// modules/query (proposed, not built)
interface RunRecord {                     // what made the run, so that it can be found again
  readonly runId: string;                 // the simulation's, for this session
  readonly identity: string;              // SHA-256 of everything below but the stamp: the same run made again has the same identity
  readonly solver: 'reference' | 'gpu-webgpu' | 'gpu-webgl2';
  readonly package: { readonly siteId: string; readonly inputsSha256: string };
  readonly runFileSha256: string;
  readonly scenario: { readonly id: string; readonly version: number } | null;
  readonly grid: GridSpec;
  readonly stabiliserDepth: number;       // D
  readonly depthCap: number;
  readonly arrivalDepth: number;
  readonly stamp: RunStamp;               // steps and simulated time the readings were taken at
}

interface FeatureResult {
  readonly layer: string;
  readonly id: FeatureId;
  readonly status: 'read' | 'read in its outline' | 'enclosed' | 'under solids' | 'outside the grid' | 'no cell';
  readonly largestDepth: number | null;   // m
  readonly arrival: number | null;        // s; null: not reached
  readonly cells: number;
  readonly cellsReached: number;
  readonly length?: { readonly read: number; readonly underSolids: number; readonly outside: number; readonly underWater: number }; // lines, m
}

interface ResultTable {
  readonly run: RunRecord;
  readonly question: { readonly underWaterDepth: number };
  readonly features: readonly FeatureResult[];
}
```

- **Fresh or stale** is not a field written once: it is asked. A table is
  stale when its `runId` is not the simulation's current one (a reset or new
  inputs), when its scenario's version is not the current one (ADR-012), or
  when the package is another. A table read while the run goes on is the run
  up to its stamp; the viewer shows the stamp with it, and a newer reading
  replaces it.
- **No old result is shown as current:** the viewer shows a stale table only
  marked stale, or not at all.
- **The identity across sessions** that ADR-010 left for step 4: the record's
  `identity`, a checksum of what made the run, since the same run made again
  gives the same result (D-058, D-059: bit for bit on the reference; within
  micrometres on the GPU). `runId` stays the session's name. The kernel does
  not change.

## 6. How it is shown

- **A building takes its value through the feature state of `solids`**, one
  colour per building: a plain colour for each class of largest depth (not
  reached; under 0.1 m; 0.1 to 0.3 m; 0.3 to 1 m; over 1 m) and one for "no
  reading". The classes are the engine's, not a site's. How it looks beyond a
  plain colour is step 5's.
- **A picked building** shows its result with its attributes: the largest
  depth, the arrival time, the status, how much of its ring was reached, and
  the run's stamp and identity; marked stale when it is.
- **Roads are not drawn today** (`docs/COVERAGE.md`: loaded, not drawn), so in
  the first build their results are a table in the panel, ordered by length
  under water. Drawing the lines is a separate addition.
- **Nothing of a site is written in `apps/`:** the layers come from the
  package's declarations, the arrival depth from the run, the under-water
  depth from the URL, as the run's other options are given.

## 7. The independent calculation of the gate

- **What:** for every building and road of the second site's run, its status,
  largest depth, arrival time and lengths, by the rules of section 2, written
  again from this ADR's text and not from the query's code.
- **In what language:** Python, in `tools/`' environment, with numpy and
  shapely (both pinned already, `tools/pyproject.toml`): which cell centres lie
  in a footprint by shapely's own test, the rings by shifted arrays, the length
  of a line in a cell by shapely's intersection of the line with the cell's
  square.
- **From which inputs:** the site package's files, read as JSON; the two
  fields the engine's query read, written to Float32 files with their grid by
  the measurement script; the blocked mask and the list of drawn solids the
  run was made with (they are the run's inputs, not the query's work); the
  arrival depth and the question's depth.
- **Why it is independent:** it shares no code with `modules/query`: another
  language, another reading of the package, another point-in-polygon test,
  another way to cut a line by cells. What it shares is the inputs and the
  rule as written. It tests the query (cells to features, the reduction,
  identities, statuses), not the flood.
- **Which run:** the second site's run of task A.3 (the inflow following the
  bed), to 3,000 s, on WebGPU at 1 m and on WebGL 2 at 2 m. The first site has
  no run file; its link is checked the same way on a made-up field.
- **Beside the gate, not part of it:** the GPU's two fields against the
  reference's for the same run: how many cells differ by more than 5 mm in
  their largest depth, and by more than one step in arrival.

**Proposed tolerance**, for direction to fix before the comparison:

| Item | Tolerance |
|---|---|
| The features, and each one's status | the same, all of them |
| Largest depth | within 1 mm (both take the largest of the same Float32 values, so they differ only if they read different cells; 1 mm is the dry threshold, and nothing is read finer) |
| Arrival time | the same Float32 value; at most one time step apart |
| A line's lengths | within 1 cm or 0.1 %, whichever is larger |
| Features outside the tolerance | none; any one is a failure, with its cells named |

## Decision

Proposed:

1. The largest depth and the arrival time at 0.10 m, per cell, every step, in
   a fourth pass on the GPU and in a loop on the reference, read as one
   reading at a low rate.
2. Buildings are read in the open face neighbours of their blocked cells,
   shared cells in both rings; an enclosed building gets no reading; a
   building that blocks nothing is read along its outline and says so. Lines
   are read in the cells they pass through, with lengths, less what lies under
   solids.
3. The first build gives the largest depth, the arrival time, a line's length
   under water at a depth asked, the status and the counts.
4. `modules/query` is given everything by the app and imports the kernel only.
   The rule of which cells a polygon holds moves to `kernel/frame` (option B),
   with its two uses named above.
5. Every table carries the record of its run, with an identity that is the
   same for the same run; stale is asked, not stored.
6. Buildings are coloured through their feature state; roads are a table.
7. The gate's independent calculation is in Python with shapely, from the
   package's files and the fields the query read.

## Evidence

- `experiments/017-coupling-design/REPORT.md`, task E: the link on both sites
  and four grids; the accumulation in Node and on a hidden page, on both
  backends; the reads.
- `experiments/011-open-rungs-and-channel/REPORT.md` and architecture 7.5: the
  lines of D-044 and the hidden page's slowness.
- Three.js, installed revision 187: `RenderTarget` with `RGFormat` and
  `FloatType`, and the TSL functions `textureLoad`, `screenCoordinate`,
  `uniform`, `max` and `select`, as `modules/flood/gpu.ts` uses them
  (https://threejs.org/docs/pages/RenderTarget.html,
  https://threejs.org/docs/pages/TSL.html, read 2026-11-14 for the flood and
  used as they are; experiment 017's pass uses nothing else).

## Consequences

Easier:

- A result names its run, so a comparison of two runs (ADR-012) refuses runs
  that differ in more than the scenario.
- The same rule of cells serves the flood and the query, so a ring cannot be
  read round a cell the flood did not block.
- The reduction is cheap enough to run at every read.

Harder, or limits to know about:

- A fourth pass costs 17 to 28 % of a step on a hidden page; the WebGPU line is
  not shown held with it until a visible block measures it.
- The arrival depth is fixed before a run.
- The building's value is its walls' water at the grid's cell size; small
  buildings, buildings left out and enclosed buildings are declared, not
  valued.
- Building the link takes longer than a frame: a start of a run, or a worker.

To change in `docs/ARCHITECTURE.md` if accepted:

- Section 4.3: the polygon rule in `kernel/frame` (option B).
- Section 6: the reading `reached` in the flood's readings; the arrival depth
  among a run's inputs.
- Section 7.5: a fourth pass, its memory.
- Section 9: replaced by sections 2 to 6 of this ADR.
- Section 12: ADR-011.
