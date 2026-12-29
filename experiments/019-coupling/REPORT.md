# Experiment 019: Results per feature and a scenario, built

- **Date:** 2026-11-22
- **Plan step:** 4, session 2 (`docs/steps/step-04-coupling-session-2.md`;
  brief sha256 `e5d9d506…3350ba`, confirmed)
- **Question:** built as ADR-011 and ADR-012 were accepted (D-068), does a
  person get what the flood did to a building or a road, with and without a
  barrier, and does an independent calculation agree with the engine's table?
- **Success gate (the brief's):** 1. E passes by D-068's tolerance on the
  second site, base and scenario; 2. the link builds on both sites; 3. the
  slice works on both backends (hidden page); 4. `npm run check` passes, the
  dependency rules hold, `modules/query` imports the kernel only; 5. the papers
  of task A are up to date.

How the lab works now (D-077): the lab went on by its own defaults, stated at the
start and listed in full below. Nothing in the code contradicts an accepted ADR
or changes a kernel contract beyond ADR-011 and ADR-012, so the lab did not stop. No
visible page was used. Times from the hidden page are indicative.

## The results, first

- **The gate is met on all five items.**
- **E passes, all of it.** The independent calculation in Python with shapely
  agrees with the engine's table in every feature: on the second site, base
  and scenario, on WebGPU at 1 m and on WebGL 2 at 2 m. On the first site it
  agrees on a made-up field at 0.5 m and 1 m. That is 13,344 features compared
  over six cases. Every status is the same; the largest depth and the arrival
  are equal to the last bit; lengths differ by at most 1.05 × 10⁻⁹ m. No
  feature is missing, extra or outside the tolerance. (Measured.)
- **The slice works on both backends** (hidden page, measured). The second
  site is run with the bed-following run file to 3,000.1 s, base and scenario,
  in 42,449 steps (WebGPU, 1 m) and 21,225 steps (WebGL 2, 2 m). A click on a
  building, on the barrier, on a road in the list and on the terrain at a
  road's cell each shows each run's result side by side, with the change.
  After a reset both runs' results are marked stale, with the reason.
- **What the barrier does** (measured, WebGPU, 1 m). The barrier is 1.5 m high
  across the street mouth where the water enters the town. 671 of 2,279
  features change their largest depth by more than 5 cm: 524 buildings and
  147 roads. 217 buildings that the water reached at 0.10 m in the base run
  are not reached with the barrier, and 7 are reached only with it. The
  building next to the barrier goes from 1.144 m to 0.024 m. On WebGL 2 at
  2 m the same buildings change most (726 features over 5 cm).
- **The link builds on both sites,** at both grids, base and scenario. It takes
  110 ms on the second site at 1 m and 324 ms on the first at 0.5 m (Node,
  measured). The flood's blocked cells are unchanged to the last cell by the
  move of their scan into `kernel/frame`: 0 of 4,000,000 and 0 of 1,000,000
  cells differ, and none at twice the cell size (measured).
- **The fourth pass** (hidden page, host loop stopped, indicative) adds
  0.12 ms a step on WebGPU at 1 m (+45 %), 0.08 to 0.09 ms on WebGL 2 at 2 m,
  and 0.18 to 0.35 ms on WebGL 2 at 1 m. It adds 16.1 MB at a million cells. A
  read of the results takes 6.5 to 15 ms.
- **Beside the gate** (measured): against the Float64 reference, the GPU's
  largest depths are within 5 mm in all but 3 of 211,629 wet cells (worst
  1.2 cm), and in every feature (worst 1.5 mm). Arrival times are within one
  time step in 69 % of the cells and within 1 s in 99 %. The far ones, up to
  263 s apart (692 s with the barrier), are cells whose largest depth barely
  passes the arrival depth (median 0.1004 m). There a micrometre moves the
  crossing by minutes. 99 % of features arrive within 1 s.

## What was built

| Part | What | Where |
|---|---|---|
| B | `polygonCells` in `kernel/frame`, the flood's scan moved line for line; `blockedCells` calls it | `kernel/frame/grid.ts`, `modules/flood/blocked.ts` |
| B | An optional arrival depth among a run's inputs; with it the reference keeps the largest depth and the arrival of every cell after every step, and the GPU does it in a fourth pass; the reading `reached`. Without it a run is what it was, to the bit (tested) | `modules/flood/` |
| B | `modules/query`, on the kernel only: the link from cells to features, the reduction to a table with the run's record and identity (SHA-256), stale asked and not stored | `modules/query/link.ts`, `results.ts` |
| C | The store's scenarios: the store is its own base view, `view(scenario)` (a snapshot of a version), `ChangeSet`, `transaction` in its data form (`addLayer`, `removeFeatures`), whole or refused whole; a view's layer keeps the base's indices and says `present`. No `subscribe` | `kernel/store/store.ts` |
| C | The representation contract: `build(view)`, `apply(changes)`. `solids` hides a removed feature through its state and its pick passes over it; terrain and water take a change and do nothing | `kernel/repr/repr.ts`, `modules/solids/`, `modules/render-three/` |
| C | A barrier: its cells by the query's line rule, its bed raised; the comparison of two runs, refused unless they differ in the scenario alone | `modules/query/bed.ts`, `compare.ts` |
| C | The scenario's file, in the package's own layer encoding, refused on another package | `modules/io-site/scenario.ts`; `data/scenarios/paiporta-pilot/street-barrier.json` |
| D | The slice: two runs in step, the link and table of each, read at most once a second; the scenario loaded, applied and its barrier drawn as a wall; the panel with both runs and the change; lines under water in a list; buildings coloured by their class of largest depth | `apps/viewer/src/coupling.ts`, `flood.ts`, `main.ts` |
| E | The independent calculation, in Python with shapely, written from ADR-011's text | `check.py` |

Tests: 330 in `npm run test`, 34 of them new this session and 3 rewritten (the store's and the representation's, for the view).

## E: the comparison (D-068's tolerance, fixed before)

`results/check.json`, made from commit `ae42928`. The calculation shares no
code with `modules/query`. It reads the package's JSON and the scenario's file
itself, tests cell centres with shapely's `contains_xy`, and cuts lines by
shapely's intersection with each cell's square, with the pieces on the square's
east and south edges given to the next cell. What it shares with the engine
is the inputs: the two fields the engine's query read, the blocked cells, the
drawn solids, the arrival depth and the question's depth.

| Case | Features | Status differs | Largest depth outside 1 mm | Arrival outside one step | Lengths outside 1 cm / 0.1 % | Worst length difference |
|---|---|---|---|---|---|---|
| Second site, base, WebGPU 1 m | 2,279 | 0 | 0 | 0 | 0 | 1.05 × 10⁻⁹ m |
| Second site, scenario, WebGPU 1 m | 2,280 | 0 | 0 | 0 | 0 | 9.96 × 10⁻¹⁰ m |
| Second site, base, WebGL 2 2 m | 2,279 | 0 | 0 | 0 | 0 | 1.01 × 10⁻⁹ m |
| Second site, scenario, WebGL 2 2 m | 2,280 | 0 | 0 | 0 | 0 | 1.01 × 10⁻⁹ m |
| First site, made-up field, 0.5 m | 2,113 | 0 | 0 | 0 | 0 | 2.43 × 10⁻¹⁰ m |
| First site, made-up field, 1 m | 2,113 | 0 | 0 | 0 | 0 | 2.04 × 10⁻¹⁰ m |

Statuses on the second site: 1,635 buildings read, 2 read in their outline, 1
enclosed; 640 roads read, 1 under solids; with the scenario, the barrier read.

One thing the comparison found that is not in the tolerance: on the second
site **one cell** is blocked by the engine and held by no footprint in
shapely's reading. Its centre lies exactly on the edge two parts of one
building share. The scan gives a centre on a polygon's left edge to that
polygon; shapely's `contains` gives the boundary to neither. Both parts are
the same building's, and no result moves. (Measured; the first site has none.)

## Beside the gate: the GPU against the reference (ADR-011, section 7)

`results/beside-the-gate.json`. The same run, base and scenario, on the Float64
reference in Node (`results/reference-*.json`, 14 minutes each) and on WebGPU at
1 m. The reference reached 164,761 cells at 0.10 m, which is experiment 017's
number for the same run. All measured:

| | Base | Scenario |
|---|---|---|
| Wet cells with largest depth more than 5 mm apart | 3 of 211,629 (worst 1.2 cm) | 1 of 176,823 |
| Features with largest depth more than 5 mm apart | 0 of 2,279 (worst 1.5 mm) | 0 of 2,280 (worst 0.6 mm) |
| Cells reached in both: arrival within one step / 1 s / 10 s | 69 % / 99.1 % / 99.96 % | 76 % / 98.8 % / 99.94 % |
| Cells more than 60 s apart, and their largest depth | 4, median 0.1004 m | 10, median 0.1001 m |
| Features with arrival more than one step apart; within 1 s; worst | 436; 98.9 %; 8.2 s | 453; 97.2 %; 104 s |

So the arrival time at a fixed depth is ill-conditioned where the water levels
off at that depth (reasoned from the far cells' largest depths). Float32
against Float64 moves it by minutes there. The gate does not see this: it tests
the query on the fields the engine read. It is a limit of the reading itself,
in the questions below.

## The fourth pass's cost (hidden page, indicative)

`results/cost-*.json`: the same run with the pass and without it (`arrival=off`),
no scenario, second site at 300 s, five rounds of 1,024 steps, the host's loop
stopped so that no frame is drawn. A first block of each was made earlier the
same day from an uncommitted tree of the same code; its numbers are in brackets.

| Case | A step without | With | Added | Memory | A read of the results |
|---|---|---|---|---|---|
| WebGPU, 1 m | 0.265 ms | 0.385 ms | 0.120 ms, 45 % (0.119, 48 %) | 44.2 → 60.3 MB | 6.5 ms |
| WebGL 2, 2 m | 0.160 ms | 0.253 ms | 0.093 ms, 58 % (0.075, 43 %) | 11.1 → 15.1 MB | 8.2 ms |
| WebGL 2, 1 m | 0.624 ms | 0.970 ms | 0.345 ms, 55 % (0.183, 29 %) | 44.2 → 60.3 MB | 14.9 ms |

The WebGPU figure agrees with experiment 017's 0.11 ms. Reasoned: on the
WebGPU line of D-044, 15 steps a frame, the pass is about 1.8 ms more a frame
on a hidden page. Whether the line holds with it is not measured; the whole
frame is measured at F2 (D-077).

## What each addition cost (for `docs/COVERAGE.md`)

Lines of source changed since the brief's commit, tests apart (git, measured):
`kernel/frame` +64; `kernel/store` +189 −19; `kernel/repr` +13 −6;
`kernel/sim` 0; `modules/query` +728 (new); `modules/solids` +290 −15
(walls are 205 of them); `modules/flood` +171 −55; `modules/io-site` +155;
`modules/render-three` +44 −5; `terrain` and `water` +6 −2 each;
`apps/viewer` +539 −40.

The kernel changes are the three that ADR-011 and ADR-012 accepted, and no
other: one function moved in, the store's scenarios, and the
representation's `build(view)` and `apply`. The flood's scheme did not change.
The loader's package reading did not change. The first site needed no change.

## Defaults the lab took that direction should see

1. **The line rule stays in `modules/query`,** with two uses (roads and the
   barrier's cells). The query also raises the bed, and the app hands the new
   bed to the flood. The flood does not know a barrier. ADR-011 section 4 left
   this open; `kernel/frame` would have been a contract change beyond what was
   accepted.
2. **`arrivalDepth` is optional** in `FloodInputs`; without it there is no
   fourth pass and no `reached`. The viewer's default is 0.10 m, and
   `arrival=off` turns it off. **Experiment 009's driver, run again now,
   measures the lines of D-044 with the fourth pass**, because its URL does not
   say `off`.
3. On `setInputs` the accumulation goes on with the state. It starts again only
   when the arrival depth changes.
4. **The run's record:** `inputsSha256` is the SHA-256 of the canonical JSON of
   the inputs and the simulation factor. It stands in for ADR-011's
   `runFileSha256`, because the viewer gets its run in the URL and not as a
   file. A package's identity is the SHA-256 of its provenance inputs as
   `sha256sum` lines.
5. **The store is its own base view** (`Store extends StoreView`), so every
   `build(store)` of earlier code still compiles. Views are snapshots. Viewing
   a scenario no transaction made throws, and so does an empty transaction.
   Removal applies to base layers only. An identity named twice, or already
   removed, refuses the whole transaction. `indexOf` still gives a removed
   feature's index; `present` says it is gone. `presentCount` is added.
6. **`apply` is required** in the contract (terrain and water do nothing), and
   goes forward only. Back to the base view on screen is a rebuild.
7. **A removal hides through the feature state's alpha** (`alphaTest` 0.5, as
   the water's look does), and a pick passes over it. Removing one part of a
   building with several parts is refused.
8. **The scenario file** has its own version field (1). An added layer is the
   package's layer encoding with its declaration beside it, and a scenario's
   layer has no relations. The dev server serves `data/scenarios/` at
   `/scenarios/` through a small middleware in `vite.config.ts`.
9. **The barrier is drawn by `solids` as a wall** (`createWalls`), standing on
   the terrain's cell under each vertex. A wall has no thickness, so a ray
   straight down cannot click it; the driver clicks it from the street.
   No new module, so the list of modules that may import `render-three` is
   unchanged.
10. Where two barriers cross a cell, the cell is raised by the higher one, not
    by the sum.
11. **The barrier layer is read as a line** (every `lines` layer of the view is
    read), so it has its own result. The comparison lists it as in the
    scenario only.
12. **Roads are not drawn** (ADR-011 section 6). A road is clicked in a list of
    the 25 longest lengths under water, or found at a terrain click through the
    link's cell.
13. The two runs take the same steps every frame. The water drawn is the
    scenario's, and the status line shows the base run.
14. Results are read at most once a second while running, on pause, and on a
    click. The panel is shown again when the read returns.
15. The colour classes are dry (under 1 mm), under 0.1 m, 0.1 to 0.3 m,
    0.3 to 1 m and over 1 m, with grey for no reading.
16. The 5 cm noise of the comparison flags the largest depth only. Changes of
    arrival and of length are reported without a flag.
17. **The scenario was placed by the lab, by eye,** from the largest depths of the
    base run: 1.5 m across the street mouth south of the roundabout.
18. The question's depth for a road's length under water is 0.30 m by default
    (URL `underwater`).
19. A building with no solids at all is treated as one that blocks no cell:
    it is read along its outline.
20. A line with no length read takes the status under solids, then outside the
    grid, then no cell, in that order.
21. The architecture's sections 4.3, 6, 7.2 and 7.5 were brought up to date
    beyond the brief's list, because ADR-011's and ADR-012's own lists name
    them.
22. **The papers were drafted at the end, not first.** They are committed apart
    (`31a62a7`) and marked for review. Their numbers were then updated to the
    measurements from the committed code.
23. The cost blocks stop the viewer's loop. A first try with the loop running
    timed the scene's drawing on WebGL 2 (a read took 3 to 6 s), and was put
    aside.

## The session's gate, item by item

1. **E passes** on the second site, base and scenario, on both backends; and
   on the first site's made-up field (`results/check.json`). Met.
2. **The link builds on both sites**, at both grids, base and scenario
   (`results/node-link.json`). Met.
3. **The slice works on both backends**, hidden page: all five checks true on
   each (`results/slice-*.json`). Met.
4. **`npm run check` passes** (330 tests); the dependency check finds no
   violation; `modules/query` imports `kernel/frame`, `kernel/repr`,
   `kernel/sim` and `kernel/store` only. Experiment 007's rule 14 search finds
   nothing of a site that this session added beyond words and numbers of the
   kinds it found before (`name` as a JSON key, 1,000 ms in a second), once the
   link's kind `'buildings'`, both sites' layer name, was renamed `'solids'`.
   Met.
5. **The papers** are up to date as drafts for review: architecture 0.14,
   coverage, plan and status. Met, pending review.

## The machine's time

Hidden page: 6.5 of 30 minutes, in 13 blocks: four slice blocks of 15 to 41 s
and nine cost blocks of 6 to 136 s. Of these, the first slice blocks and the
first cost blocks were made from an uncommitted tree; they are not committed.
Visible page: none. Node: two reference runs of 14 minutes, in the background.

## What was not foreseen, and the faults

- **Measurements from an uncommitted tree.** The lab made the first slice, cost
  and check runs before committing the code. They were made again from
  `ae42928` with the same results to the digit (the cost blocks within the
  hidden page's noise). Only the second set is committed. The two reference
  runs record `6305db1` with the viewer's later files changed, which they do
  not import.
- **Three cost blocks did not start:** zsh does not split `$args`, which the lab's
  notes on this machine warn about. Nothing ran.
- **The viewer's loop drew the scene during the first cost blocks** on the
  hidden page, which made WebGL 2 look slower with the pass than without it.
  Found from the rounds, not from the verdict line; the loop is stopped now.
- **The lab ran experiment 007's rule 14 script with `--help`.** It takes no option,
  ran in full, and rewrote experiment 007's result file. The lab restored the file
  from git, unchanged, and compared today's search with it in `.scratch/`.
- Two mistakes in a unit test (a mistyped SHA-256 test vector, and a
  ring cell the lab had not counted), found by the test and corrected.

## Conclusion

- **Passed** on all five items of the gate.
- What we learned: the link and the scenario cost what the design said. The
  kernel took exactly the three accepted changes. The query agrees with an
  independent reading in every feature. A barrier's effect is visible and
  large, and is read feature by feature. The arrival time at a fixed depth is
  the one reading that is fragile where water levels off near that depth.
- Resulting decision: direction's review of the defaults above and of the
  papers.
- Next step (D-077): the visuals in the engine, form R with W2 (step 5).

## Questions for direction

1. **The line rule's place.** It has two uses now, roads and barriers, both
   inside `modules/query`. Keep it there until a use outside the query, or move
   it to `kernel/frame` beside `polygonCells` now?
2. **Arrival near its own depth.** Against the reference, 1 to 3 % of features
   arrive more than 1 s apart, up to 104 s, all in cells whose largest depth
   barely passes 0.10 m. Show the arrival as it is, or mark it when the largest
   depth is within some margin of the arrival depth?
3. **The fourth pass by default.** The viewer keeps the results unless told
   `arrival=off`, so experiment 009's driver now measures D-044's lines with
   the pass. Should the lines be measured that way at F2, or should the viewer
   keep nothing unless a run asks?
4. **Drawing lines.** Roads are found through a list or a terrain click.
   Drawing them (and the barrier better than a wall) is a separate addition:
   step 5's, or later?

## Summary for direction

Step 4 session 2 is built and its gate is met. Results per feature and a
scenario are built as ADR-011 and ADR-012 were accepted. The kernel took
exactly the three accepted changes: `polygonCells`, which leaves the flood's
mask unchanged to the cell on both sites; the store's view, version, change
set and transaction; and `build(view)` with `apply`.

On the second site a person runs the flood and clicks a building, the barrier
or a road, and reads its largest depth, arrival and status in both runs side
by side, with the change. The scenario is one barrier loaded from its file.

An independent Python calculation agrees with the engine in every one of
13,344 features over six cases, on both backends and both sites. Depths and
arrivals are equal to the last bit and lengths are within 10⁻⁹ m.

The barrier changes 671 features by more than 5 cm. The fourth pass costs
0.12 ms a step on WebGPU at 1 m on a hidden page. Against the reference, the
arrival at 0.10 m is fragile where the water levels off near that depth (up to
minutes), which the gate does not see.

23 defaults are listed for review. The three the lab would look at first:

- the line rule stays in `query`;
- the fourth pass is on by default, so experiment 009's driver now measures
  with it;
- the run record has an inputs checksum in place of a run file's.

The papers are drafted for review. 4 questions. Hidden page 6.5 of 30 minutes;
no visible page.
