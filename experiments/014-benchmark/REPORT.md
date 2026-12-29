# Experiment 014: Rung 5, the benchmark

- **Date:** 2026-11-18
- **Plan step:** 3, session 5 (`docs/steps/step-03-flood-session-5.md`).
- **Question:** by the yardstick of D-061, fixed before any run, do tests 2, 4
  and 5 of the Environment Agency's 2D benchmark pass on the flood's Float64
  reference, and are both backends within their tolerances of the reference?
  Before that: is ADR-004 amendment 2 built so that nothing moves at cap = D,
  and does the engine take a source inside the grid?
- **Success gate** (the session's, fixed in the brief): (1) amendment 2 is
  built, the reference gives the same bits at cap = D and rungs 1 to 4 give
  experiment 011's verdicts; (2) a source inside the grid is proposed, built
  and tested; (3) the expected values were committed before the first result of
  each test; (4) rung 5 is judged by the yardstick, test by test, pass or fail;
  (5) both backends are compared with the reference; (6) `npm run check`
  passes, the hidden page stayed within its limits, no visible page was used.

Every number is labelled measured or reasoned. "Measured" means by the lab's
code in Node or on a hidden page, or read from a source file by a script. The
technical report of the benchmark reserves its rights: it is cited by printed
page and nothing of it is copied.

## The verdict of rung 5, first

**Rung 5 does not pass as a whole.** By the yardstick, on the reference at
θ₀ = 0.9 (measured):

| Test | Judged quantities | Outside their range | Verdict |
|---|---|---|---|
| **2**, slow filling | 26: the volume, wet or dry at 15 points, the final level at 10 | 0 | **passes** |
| **4**, the advance of a front | 15: peak depth and first water at 6 points, the front's shape at 1, 2 and 3 h | 1: the peak depth at point 1, 0.9 mm under its range | **fails**, by that one quantity |
| **5**, a dam-break wave down a valley | 22: peak depth, first water and depth at the end at 7 points, and the run itself | 7: five peak depths and two depths at the end, all too low, by 1 mm to 0.39 m | **fails** |
| The backends | each test on WebGPU and on WebGL 2 against the reference | none | **within every tolerance**, by micrometres |

No run was stopped by the guard, so no test was run at a second D. Nothing of
the scheme, θ₀ or a tolerance was changed after a run. Test 5's verdict stands
only if ADR-004 amendment 3 (the source inside the grid) is accepted.

## Setup

- **Data:** `data/raw/benchmark-ea2d/` (rows B1 to B3 of `data/LICENSES.md`):
  the Environment Agency's data file, copied from `.lab/docs-012/` with its
  SHA-256 checked, and `ea4.zip` (16,849,162 bytes) and `ea5.zip` (73,741,528
  bytes) from Zenodo record 4661888, fetched whole by `download.py`. What the
  runs read is in `data/processed/benchmark-ea2d/`, written by `prepare.py`;
  it is not a site package and says so. No tool and no part of the viewer
  takes every folder of `data/processed/` for a site (checked: the viewer's
  server serves the folder and loads a site only by its id; the pipeline and
  the checks name a site).
- **Device and versions:** MacBook Air, Apple M4; Node 24.18.0; Chrome for
  Testing 157.0.8103.38; three r187. Every result file carries `madeBy`.
- **How it was run:** the reference by `node/run.test.ts` under Vitest, one run
  a call, each printing its options and its limit of 10 minutes first; the
  longest took 50 s. The backends by `gpu.mjs` on the experiment's page, one
  backend a block. Hidden page used in the session: **5.2 of 30 minutes** in
  four blocks (255 s, 4 s, 21 s, 32 s); none reached its limit. No visible
  page.
- **Order of commits:** the expected values and the stated choices are commit
  `d6dffaf`. Before it no solver stepped on a benchmark case, in Node or on a
  page; the case's own code was tested on made-up grids
  (`lib/lib.test.ts`, 11 tests). The first result of a test is in commit
  `7d7caac`. No run was voided by a fault of the case's code.
- **New dependency:** none. `pypdf` 6.1.1 was taken for one run to split the
  report's pages, as in experiment 012.

## Task A: ADR-004 amendment 2, built

The amendment's own section "As built" has the rule and its numbers. In short
(measured):

| Check | Result |
|---|---|
| B.3's run cut to 300 s (4,245 steps), reference, commit `5b1e988` before the amendment and `2020472` after, both clean trees, Node 24.18.0 | the four Float64 files have the same SHA-256: **equal to the last bit** (`results/run-a3-before.json`, `run-a3-after.json`) |
| A small flood at caps of 1 m and 4 m: mean difference of a cell's largest depth from the 1 m run | 0.97 mm with the rule, 5.27 mm with θ fixed (a unit test of `modules/flood`) |
| Rungs 1 to 3 on the reference (`results/ladder-reference.json`) | the verdicts of experiment 011. Rung 2: 8.3 × 10⁻¹⁶ where it was 1.2 × 10⁻¹⁵; experiment 011's ladder was made by a Node that was not recorded |
| Rungs 1 to 4 on both backends, one hidden block of 254 s (`results/ladder-gpu-amendment2.json`) | rungs 1, 2 and 4 pass as before; rung 3 flowing south fails its steadiness test with the same numbers (5 and 4.25 units against 4) |
| **Rung 3 flowing east on the GPU** | **passes now on both backends** (3.5 and 2.25 units against 4), where it failed in experiment 011 (5 to 6.5 units). **Not the verdict of experiment 011** |
| The two backends against each other on rung 4 | equal in every cell now, where they were 0.0035 mm apart |

How the rule is written so that the bits hold: when √(D / cap) is exactly 1 the
scheme's own numbers, 0.9 and 0.2, are returned and not recomputed; 1 − (1 − 0.2)
is not 0.2 in Float64.

The change of rung 3's verdict for one direction was not looked for. What
changed in the passes: θ, (1 − θ)/2 and the edge's rate are uniforms where they
were constants in the shader, with the same Float32 values. That the shader's
compiler then orders a face's arithmetic differently is reasoned, not shown. The lab
did not spend hidden-page time on it: the failure is of 2 to 3 µm and is
carried as a known limit (D-053).

Also in this task: `stabiliserdepth` in the viewer's URL (default: the cap);
D in the second site's run file; `DATUM_011_D` in experiment 011's runner; the
rulings of D-059 and D-060 written into ADR-006 amendment 3 and ADR-004
amendment 2. θ₀ is a creation option of the reference only; a result file
records it.

## Task B: a source inside the grid

ADR-004 amendment 3 is Proposed and built. A source is a list of points and a
table; each point names its cell; its cells take the next of the four numbers
that edge inflows use, and the depth pass adds to a cell the amount that
belongs to its number, as it did.

| Item | Result | Measured or reasoned |
|---|---|---|
| Cost in the passes | none: no pass, texture, texture read, uniform or arithmetic is added | reasoned from the code; nothing was timed since no pass changed |
| The limit that comes with it | edge inflows and sources share four numbers a run | |
| Reference: what enters against the table's integral (550 m³ over 200 s into three cells) | within 0.02 m³ at the end, and within three units of release part of the way; all of it is stored in the closed basin | measured, unit test |
| Reference: refusals | a point on a blocked cell, outside the grid, twice in a cell, on an edge inflow's cell; a source with no point; five in all | measured, unit tests |
| WebGPU and WebGL 2, the same basin against the reference (2,830 steps) | the inflow is equal to the reference's to the last unit; stored less inflow 4.7 × 10⁻⁸ of it; largest depth difference 0.36 µm; the same numbers on both backends | measured, hidden page |

## Task C: the data, the cases, the expected values

**What was stated before the runs** (all of it is in `expected.json` under
`statedBeforeTheRuns`, commit `d6dffaf`):

| Choice | Test 2 | Test 4 | Test 5 |
|---|---|---|---|
| Grid | 100 × 100 cells of 20 m | 200 × 400 cells of 5 m | 255 × 225 cells of 50 m, 7,649 of them open (19.12 km²; the outline is 19.11, the specification says 19.02) |
| Bed | the mean of the 100 values of the 2 m file in each cell | flat at 0 m | the mean of the 25 values of the 10 m file in each cell |
| Inflow | the five cells of the west edge from 1,900 to 2,000 m, evenly | the four cells of the west edge from 990 to 1,010 m, evenly | the nine cells the 263 m line passes through, evenly, as a source inside the grid; none of them is blocked |
| D and cap; time step | 1 m; 4.470 s | 1 m; 1.117 s | 10 m; 3.534 s |
| Series sampled every | 300 s | 60 s, as Zenodo's | 100 s, as Zenodo's |
| An output point | the cell that holds it; a cell owns its west and north edges | the same: the points lie on corners and get the cell to the south-east | the same |

Peak depth is the largest of the sampled series; first water is the first
sample with 1 cm or more; a speed is made from the means of a cell's opposite
faces over its depth and is not judged.

**Test 5's grid is not Zenodo's.** Zenodo's 50 m grid starts at the outline's
corner, which is not on the 10 m file's cells. The lab's grid is whole cells of
the file and lies 0.16 m east and 2.44 m north of Zenodo's. The modelled area
is the outline: a 50 m cell is blocked when 13 or more of its 25 cells have
their centre outside it.

**Test 5's bed against Zenodo's** (measured before any run, ruling 10;
`results/prepare.json`). Zenodo's archive of test 5 holds no terrain file. Its
bed is recovered where its `acc` run was ever wet, as the largest water level
less the largest depth: 3,427 cells.

| | Lab's bed less Zenodo's |
|---|---|
| Largest; smallest | +21.76 m; −5.57 m |
| Mean; mean size; median | +0.29 m; 0.67 m; +0.04 m |
| Cells over 0.1 m, 0.5 m, 1 m | 2,673; 1,162; 461 of 3,427 |
| At points 1 to 7 | −0.02, 0.00, **+0.43**, **+0.15**, −0.05, −0.06, **+0.29** m |

So Zenodo's 50 m bed is not the mean of the file's cells: it is lower in the
valley's line at points 3, 4 and 7. The yardstick compares depths, and a depth
over a bed that is 0.43 m higher is not the same quantity.

**The pair's values and the ranges** are in `expected.json`, from `ea4.zip` and
`ea5.zip` (`expected.py`). One thing differs from experiment 012: first water
at point 1 of test 4 is 601 s in `fv1` by the 1 cm rule, where experiment 012
gave 480 s for the first water of any depth.

**Zenodo's free edges in test 4** (measured): in `acc` no edge cell is wet at
1, 2 and 3 h; 496 are at 4 h; outflow starts at 11,160 s (3.1 h) and is
13.5 m³/s at 5 h. So hour 4 of the front's shape is reported and not judged.
**Not foreseen by the yardstick:** every point's peak in the pair comes at 3.97
to 4.12 h, after water has begun to leave; the pair's peaks are of a domain
that is losing water, the lab's of a closed one. It was written into
`expected.json` before the run and the peaks are judged as the yardstick says.

**The reading of test 2** (`test2-reading.json`; figure 4.5 of the report,
printed pages 24 to 30). `read_figures.py` found each plot's axis ticks
(0.1 m on 249.5 rows of the page image, 2.5 rows a millimetre) and listed the
rows that carry ink where the series end. The range of the full packages was
then judged by eye, leaving out the two flat lines that are plainly apart
(RFSM Direct and ISIS Fast Dynamic).

| Finding of the reading | Consequence |
|---|---|
| The plots of points 3, 4, 7 and 8 end at 24 h, not 48 h, with the levels still falling by about 0.5 mm an hour | the range is of 24 h; its uncertainty is 1.0 cm where the others have 0.5 cm |
| Point 5: the lines lie from 8.15 to 8.25 m at 48 h and still rise; the report says its final levels are not known (printed page 32) | not judged for its level |
| Point 10: one blue dashed line, ANUGA's by the legend, stays at its bed level while the others rise by 1 to 6 cm | the full packages do not agree: wet or dry is not judged there |
| Points 9 and 13 to 16 stay dry in every full package | judged dry |
| The 3-term packages cannot be told from the bundle at its end | a range may be a little wider than the full packages' own |

Fifteen of the sixteen points can be judged, so test 2 is judged on its levels
too. "Wet" is 1 cm or more at the end.

## Task D: rung 5 on the reference

All measured. `results/reference-testN-theta900-dD.json` has every series.

### Test 2: passes

| Quantity | Lab | Passes when |
|---|---|---|
| Volume at the end | 97,199.977 m³: 2.3 × 10⁻⁷ from the inflow's 97,200 | within 10⁻⁴ |
| Wet or dry at the end | wet at 1 to 8, 11 and 12; dry (under 0.1 mm) at 9 and 13 to 16; at point 10 wet, 4.6 cm | as the full packages at all 15 judged points |
| Largest depth anywhere | 0.539 m, under the 1 m cap | not judged |

| Point | Lab's level at 48 h (m) | The range as read (m) | The range it must lie in (m) |
|---|---|---|---|
| 1 | 8.585 | 8.573 to 8.596 | 8.538 to 8.631 |
| 2 | 8.877 | 8.868 to 8.882 | 8.833 to 8.917 |
| 3 | 9.208 | 9.203 to 9.218 (at 24 h) | 9.163 to 9.258 |
| 4 | 9.539 | 9.533 to 9.546 (at 24 h) | 9.493 to 9.586 |
| 5 | 8.193 | not readable | not judged |
| 6 | 8.627 | 8.618 to 8.632 | 8.583 to 8.667 |
| 7 | 8.958 | 8.954 to 8.968 (at 24 h) | 8.914 to 9.008 |
| 8 | 9.289 | 9.284 to 9.296 (at 24 h) | 9.244 to 9.336 |
| 10 | 8.089 | 8.053 to 8.104 | 8.018 to 8.139 |
| 11 | 8.532 | 8.513 to 8.575 | 8.478 to 8.610 |
| 12 | 8.867 | 8.858 to 8.898 | 8.823 to 8.933 |

Every level lies inside the range as read, before any widening. At points 3,
4, 7 and 8 the lab's level at 24 h is 4 to 6 mm higher than at 48 h and is
inside the read range too. Not judged: first water is at 903 s at point 4 and
at 35,400 s (9.8 h) at point 5, where the report's packages spread over hours.

### Test 4: fails by one quantity

| Point | Peak depth: lab | `acc`; `fv1` | Must lie in | First water: lab | `acc`; `fv1` | Must lie in | Peak speed (not judged) |
|---|---|---|---|---|---|---|---|
| 1 | **0.3081 m** | 0.3253; 0.3267 | **0.3090** to 0.3430 | 660 s | 601; 601 | 541 to 662 | 0.37 m/s |
| 2 | 0.2603 | 0.2751; 0.2716 | 0.2579 to 0.2888 | 1,020 | 1,021; 901 | 811 to 1,123 | 0.23 |
| 3 | 0.2152 | 0.2278; 0.2239 | 0.2126 to 0.2391 | 1,861 | 1,801; 1,681 | 1,513 to 1,981 | 0.15 |
| 4 | 0.1889 | 0.2002; 0.1966 | 0.1867 to 0.2101 | 2,821 | 2,701; 2,521 | 2,269 to 2,971 | 0.13 |
| 5 | 0.1696 | 0.1798; 0.1765 | 0.1676 to 0.1887 | 3,780 | 3,661; 3,420 | 3,078 to 4,027 | 0.10 |
| 6 | 0.1738 | 0.1753; 0.1718 | 0.1631 to 0.1840 | 3,661 | 3,960; 3,720 | 3,348 to 4,356 | 0.12 |

| The front's shape | F of the lab against `fv1` | F of `acc` against `fv1` | Must be at least | Wet cells: lab; `acc`; `fv1` |
|---|---|---|---|---|
| 1 h | 0.916 | 0.881 | 0.831 | 10,296; 9,852; 11,186 |
| 2 h | 0.925 | 0.905 | 0.855 | 34,264; 32,760; 36,206 |
| 3 h | 0.929 | 0.916 | 0.866 | 61,424; 58,752; 64,150 |
| 4 h, not judged | 0.987 | 0.971 | 0.921 | 77,996; 74,726; 76,970 |

- **What failed:** the peak depth at point 1, 50 m from the inflow: 0.3081 m
  against a lower bound of 0.3090 m. By 0.9 mm, 0.3 % of the depth.
- **The pattern behind it:** on the axis (points 1 to 5) the lab's peaks are
  5 to 6 % under both published values and sit just inside the lower bound at
  points 2 to 5; off the axis, at point 6, the lab's peak is between the two.
  First water on the axis is one or two samples (60 or 120 s) later than
  `acc`'s at four points and at point 1 is 1.1 s inside its upper bound; at point 6 it is
  300 s earlier than `acc`'s and 60 s earlier than `fv1`'s.
- **The front's shape passes, and it is the opposite of what the lab expected**
  (experiment 012, point 7). The lab's wet area lies between `acc`'s and
  `fv1`'s at 1, 2 and 3 h, and the lab is nearer to the full solver's shape
  than `acc` is at each hour.
- The volume on the grid is the table's at every sample of Zenodo's two runs
  that the lab checked, to 0.2 %, and the lab's at the end is 285,000.000 m³: the
  three hold the same water until Zenodo's begins to leave.
- The donor limit and the cell limit never acted (0 faces, 0 cells).
- The lab's domain is closed; at 4 h 616 of its edge cells have 1 cm or more.
- **What the literature says** (the report, printed pages 48 to 51, in the lab's
  words): the packages of both classes agreed within a few per cent in peak
  levels and about a tenth in travel times, and LISFLOOD-FP noted that an
  earlier form of its friction term sent flow along the diagonals. The lab's
  front is wider off the axis and shallower on it than `acc`'s; whether that is
  the diagonal preference or something else was not looked into. No remedy was
  built or tried.

### Test 5: fails

The run reaches 30 h, finite and under its cap: the largest depth anywhere is
5.95 m at 9,198 s (Zenodo: 6.14 m in `acc`, 6.31 m in `fv1`). The volume on
the grid at the end is the inflow's, 9,450,003 m³. The donor limit cut 3,030
faces and 15 cells were scaled, over 30,563 steps.

| Point | Lab's bed less Zenodo's | Peak depth: lab | `acc`; `fv1` | Must lie in | Depth at 30 h: lab | `acc`; `fv1` | Must lie in | First water: lab | Must lie in |
|---|---|---|---|---|---|---|---|---|---|
| 1 | −0.02 m | 3.27 m | 3.44; 3.54 | 3.24 to 3.74 | 0.95 m | 0.92; 0.89 | 0.69 to 1.12 | 1,601 s | 1,401 to 1,802 |
| 2 | 0.00 | **3.230** | 3.43; 3.65 | **3.231** to 3.85 | 0.01 | 0.02; 0.00 | −0.20 to 0.22 | 2,502 | 2,251 to 2,752 |
| 3 | +0.43 | **4.95** | 5.53; 5.73 | **5.33** to 5.93 | **1.84** | 2.29; 2.23 | **2.03** to 2.49 | 3,103 | 2,881 to 3,632 |
| 4 | +0.15 | **5.66** | 6.00; 6.13 | **5.80** to 6.33 | 3.68 | 3.86; 3.81 | 3.61 to 4.06 | 5,000 | 4,590 to 5,832 |
| 5 | −0.05 | **4.17** | 4.38; 4.43 | **4.18** to 4.63 | **4.17** | 4.38; 4.43 | **4.18** to 4.63 | 11,001 | 9,812 to 12,543 |
| 6 | −0.06 | 1.33 | 1.44; 1.46 | 1.24 to 1.66 | 0.00 | 0.00; 0.00 | −0.20 to 0.20 | 1,802 | 1,600 to 2,002 |
| 7 | +0.29 | **2.64** | 3.14; 3.22 | **2.94** to 3.42 | 0.00 | 0.02; 0.00 | −0.20 to 0.22 | 3,403 | 3,062 to 3,961 |

- **What failed:** seven depths, all too low: the peak at points 2 (by 1 mm),
  3 (0.39 m), 4 (0.14 m), 5 (0.01 m) and 7 (0.29 m), and the depth at 30 h at
  points 3 (0.19 m) and 5 (0.01 m). Every first water passes; all seven are
  within one sample (100 s) of `acc`'s.
- **Two things are in it, and the first is not the engine's.** At points 3, 4
  and 7 the lab's bed is 0.15 to 0.43 m higher than Zenodo's, and most of the
  miss is that. As water levels, the lab's peak is 0.15 to 0.26 m under
  `acc`'s at every one of the seven points (reasoned from the two beds and the
  two depths), where `acc` is 0.01 to 0.21 m under `fv1`. So the second thing:
  **the lab's peaks are lower than its own family's by about 0.2 m of level**,
  which alone would pass the yardstick's ±0.20 m at some points and miss it at
  others.
- **The one more run ruling 10 allows, on Zenodo's own bed** where the archive
  gives it and the lab's elsewhere (`reference-test5-theta900-d10-zenodo-bed.json`;
  it judges nothing): four quantities lie outside instead of seven. Points 3
  and 7 come inside (peaks 5.40 and 2.96 m); point 4's peak is 5.77 m, 0.03 m
  under; point 5 ends at 4.03 m, 0.15 m under; point 6's peak is 1.19 m,
  0.06 m under. So the bed explains points 3 and 7 and not the rest.
- **At the end:** the lab's levels at points 3 and 4 are within 3 cm of
  `acc`'s; at point 5, in the pond at the valley's end, the lab stands 0.26 m
  lower with the same volume on the grid, and 1,966 cells hold 1 cm or more
  against `acc`'s 1,863. Where the lab's water lies that `acc`'s does not was
  not found. Zenodo's bed is known only where `acc` was wet, so the two
  storages cannot be compared cell for cell.
- **Speeds** (not judged): the lab's peak speeds at the points are 1.1 to
  3.9 m/s. The report gives 1.5 to 2.2 m/s among the full packages at one point
  and calls the 3-term packages' speeds at times in significant disagreement
  (printed pages 63 to 67).
- **What the literature says** (the same pages, in the lab's words): the 3-term
  packages were broadly accurate for peak levels, slightly outside the full
  packages' range, and less so for travel times and speeds; the full packages
  differed among themselves by about 0.4 m in peak level. The lab is under its
  own family by half of that. No remedy was built or tried.

### θ₀ = 0.95 beside it (judges nothing)

| Test | What moves from θ₀ = 0.9 to 0.95 | Quantities outside their range |
|---|---|---|
| 2 | final levels by 0.3 mm at most; first water at no point | 0 of 26, as at 0.9 |
| 4 | peak depths by 0.2 mm at most; first water at no point; F by 0.0006 at most | 1 of 15, the same one: point 1's peak, 0.3079 m |
| 5 | peak depths by 0.006 to 0.030 m, lower at six points and higher at point 5; first water one sample earlier at points 1, 2 and 7 and two earlier at point 5; the largest depth anywhere 5.92 m | 7 of 22, the same seven |

So on these three tests the stabiliser's weight moves a depth by 3 cm at most
and changes no verdict.

## Task E: rung 5 on both backends

One hidden block a backend, the three tests at θ₀ = 0.9, the depth read at the
steps of the reference's samples (measured; `results/gpu-webgpu-run.json`,
`gpu-webgl2-run.json`). The two backends give the same numbers in every row.

| Test | Peak depth, largest difference from the reference at a point | Depth at the end | First water | Largest difference at any sample | Tolerance | Verdict |
|---|---|---|---|---|---|---|
| 2 | 4.4 µm | 4.4 µm | the same sample at every point that gets water | 9.7 µm | 5 mm; 300 s | within |
| 4 | 0.2 µm | 1.2 µm | the same sample at all six | 1.2 µm | 5 mm; 60 s | within |
| 5 | 2.1 µm | 1.4 µm | the same sample at all seven | 11.0 µm | 2 cm; 100 s | within |
| Test 2's volume | 97,199.967 m³: 3.3 × 10⁻⁷ from the inflow's | | | | 10⁻³ | within |

**One unit in the last place of Float32 at test 5's heights.** The engine
takes the bed relative to its lowest cell, 143.80 m, so the passes never see
the heights of 144 to 389 m as they are (reasoned from the layout; the values
are exact):

| Where | Height the pass holds | One unit in the last place |
|---|---|---|
| The seven points: the bed | 0.7 to 28.5 m | 0.06 to 1.9 µm |
| The seven points: the water level at its peak | 4.8 to 30.8 m | 0.5 to 1.9 µm |
| The highest open cell | 245.1 m | 15 µm |
| A blocked cell | 356.1 m | 31 µm |
| The same heights taken as they are, 150 to 400 m | | 15 to 31 µm |
| The unit a source is released in at a 10 m cap | | 0.95 µm |

**What the reads of the series cost** (measured on a hidden page, so rough).
A sample is a read of the whole depth target, waited for; the wait includes
the steps issued since the last sample, which the GPU has to finish first, so
it is an upper bound on the read.

| | Test 2 (576 samples, 38,659 steps) | Test 4 (300; 16,108) | Test 5 (1,080; 30,563) |
|---|---|---|---|
| WebGPU: the whole run; waiting at the samples | 8.0 s; 7.1 s, 12.4 ms a sample | 3.9 s; 3.5 s, 11.6 ms | 6.8 s; 6.2 s, 5.7 ms |
| WebGL 2 | 10.0 s; 8.4 s, 14.7 ms | 5.3 s; 4.4 s, 14.6 ms | 13.6 s; 11.7 s, 10.9 ms |
| Issuing a step, in JavaScript | 21 µs; 36 µs | 22 µs; 47 µs | 22 µs; 55 µs |

The grids are 10,000 to 80,000 cells; the solver asks for 0.5 to 3.6 MB.

## Task F: test 8's data

A probe into `.lab/docs-014/`: one request, 7,972,945 bytes of the 25 MB
allowed (measured, `results/requests.jsonl`).

| Question | Finding |
|---|---|
| What "LIT 8570" holds | two files: the technical report (8,771,052 bytes) and its summary (95,151 bytes), both dated 29 August 2013. No data. It is the report again, under the address of 2013 |
| Whether the data of tests 8A and 8B is published | **not found.** Three web searches and one wider one found no file of test 8's terrain, rain, inflow or building outlines on gov.uk, Zenodo or GitHub. A public issue of the ANUGA project (anuga-community/anuga_core, issue 478) records the same: the data is not public, and it would have to be asked of the Environment Agency or the report's authors |
| Its licence | none can be quoted, since no file was found. The same issue supposes the road and building outlines are Ordnance Survey data under licence; that is another project's note, not a statement of the owner |

The searches were made with the session's web search and are not requests of
the probe's script; only the search results were read, and no page of them was
fetched. Nothing of test 8 was run.

## What was not foreseen

1. **Rung 3 flowing east passes on the GPU after amendment 2.** The lab expected the
   verdicts of experiment 011 to the letter.
2. **Zenodo's archive of test 5 has no terrain file,** and its 50 m bed, as far
   as it can be recovered, is not the mean of the file's cells: 0.67 m apart at
   the mean, 0.43 m at point 3.
3. **Test 4's front passes its shape and fails a peak.** The lab had said the shape
   was the likeliest to fail.
4. **The pair's peaks in test 4 come after its water has begun to leave**
   through edges the test closes.
5. **Half of figure 4.5's plots end at 24 h,** and the legend hides the last
   third of every series.
6. **The report says the final level at point 5 is not known,** and one full
   package stays dry at point 10.
7. **The runs took seconds, not the minutes the lab gave** in experiment 012: 9 s,
   50 s and 18 s on the reference.

## Conclusion

- **Passed / failed / inconclusive:** the session's gate is met on items 2 to
  6. On item 1: the bits hold at cap = D, and rungs 1 to 4 give experiment
  011's verdicts with one exception, rung 3 flowing east on the GPU, which now
  passes. **Rung 5 itself is not passed:** test 2 passes; test 4 fails by one
  quantity of fifteen; test 5 fails by seven of twenty-two; both backends are
  within their tolerances.
- **What we learned:**
  - The engine fills depressions as the published full packages do: every
    final level inside the range read from the report, the volume to 2 × 10⁻⁷.
  - On a spreading front the engine's wet area is nearer the full solver's
    than its own family's is, and its depths on the axis are 5 to 6 % under
    both.
  - Down a valley the engine's peak levels are about 0.2 m under its own
    family's, which is itself up to 0.2 m under a full solver. Part of test
    5's miss is the bed: the yardstick compares depths over two beds that
    differ by up to 0.43 m at the points.
  - θ₀ from 0.9 to 0.95 changes no verdict and moves a depth by 3 cm at most.
  - The GPU is the reference to micrometres on all three tests, on both
    backends.
- **Resulting decision:** none here. The claim of D-061 cannot be made as
  written: it needs tests 4 and 5 to pass.
- **Next step:** direction's review.

## Questions for direction

1. **Test 5 and the two beds.** The yardstick judges depth, and the lab's bed
   differs from Zenodo's by up to 0.43 m at the output points, because
   Zenodo's 50 m bed is not the mean of the file's cells. Is test 5's verdict
   to stand as measured, or is the quantity to be the water level, with the
   bed's difference stated? The lab changed nothing; by level the lab is still 0.15
   to 0.26 m under `acc`.
2. **The lab is lower than its own family** in tests 4 and 5 with the same
   water on the grid, by 5 to 6 % of depth and about 0.2 m of level. Is the
   cause to be looked for in the next session? Candidates the lab can name without
   having tested any: the friction term's form (open question 27), the fixed
   time step from the cap where LISFLOOD-FP's follows the depth, how the
   inflow is put into its cells.
3. **Test 4's one failure is 0.9 mm,** and the pair's peaks come from a domain
   that is losing water through edges the test closes. Does the verdict stand
   as "fails", which is what the yardstick gives?
4. **Rung 3 flowing east on the GPU now passes.** Is the ladder's record to
   say "fails in one direction, passes in the other, by how the shader is
   compiled", and is that worth hidden-page time to show?
5. **ADR-004 amendment 3** is Proposed and built. Sources share the four
   numbers of the edge inflows. Is that limit acceptable, and is the refusal
   of a blocked cell right where an edge inflow skips one?
6. **Test 2's reading.** Four ranges are of 24 h because the report's plots
   end there, and the lab gave them 1 cm of uncertainty for it. Is that the right
   handling, or should those four points have been left unjudged?
7. **Test 8's data** is not published. Should the Environment Agency be asked
   for it?
