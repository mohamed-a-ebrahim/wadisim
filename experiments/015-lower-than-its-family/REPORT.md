# Experiment 015: Why the engine stands lower than its own family

- **Date:** 2026-11-18
- **Plan step:** 3, session 6 (`docs/steps/step-03-flood-session-6.md`).
- **Question:** rung 5 is not passed (D-062): on test 4 the engine's depths on
  the axis are 5 to 6 % under both published solvers, and in test 5 its water
  levels are 0.15 to 0.26 m under the published solver of its own family, with
  the same water on the grid. Why? Before anything is changed (D-063).
- **Success gate** (the session's, items 1 to 4, before the stop): (1) the
  published runs' settings are set beside the engine's, each row marked; (2)
  the difference is described on test 4: where, when and how much; (3) every
  candidate of the list is run and reported, one change at a time; (4) the
  account is given: what explains the difference, how much of it, and what is
  left; or that nothing does.

Every number is labelled measured or reasoned. "Measured" means by the lab's
code in Node, or read from a source file by a script. **Every run of this
experiment is a diagnostic and judges nothing.** No verdict of experiment 014
is touched, nothing in `kernel/` or `modules/` was changed, and no page of
either kind was used.

> **LISFLOOD-FP's code was read here, and none of it was taken** (note of
> 2026-12-29). The engine's scheme is implemented from published papers: the
> local inertial form of Bates, Horritt and Fewtrell (2010), as given in Shaw
> et al. (2021); its stabilised form, of de Almeida et al. (2012), as given in
> Fassoni-Andrade et al. (2018) and Cozzolino et al. (2019); and the friction in
> two dimensions, of de Almeida and Bates (2013), as given in Courty,
> Pedrozo-Acuña and Bates (2017), equations 6 and 7. The source of LISFLOOD-FP
> 8.0 (GPL-2.0) was read in this experiment to find why the results differ, and
> it pointed to the friction term. On 2026-12-29 the engine's face update and
> this experiment's switches were set beside `fp_acc.cpp` and `util.cpp` again:
> the engine shares the published formulas and no code. One switch of the
> experiment, the dry check, follows a rule of the program that no paper states;
> it is written anew here, serves this comparison only and is not in the engine.
> The papers' references are in `docs/adr/004-flood-numerical-scheme.md`.

## Setup

- **Data:** `data/raw/benchmark-ea2d/lisflood-fp-8.0/ea4.zip` and `ea5.zip`
  (rows B2 and B3 of `data/LICENSES.md`), and what experiment 014 prepared in
  `data/processed/benchmark-ea2d/`. Nothing new in `data/`.
- **Documents read** (task A; `.lab/docs-015/`, git-ignored; every request in
  `results/requests.jsonl`): **18.5 MB of the 25 MB allowed**, in 27 requests,
  five of them refused by the server.

  | Document | What was taken | Licence |
  |---|---|---|
  | Shaw, Kesserwani, Neal, Bates and Sharifian (2021), "LISFLOOD-FP 8.0: the new discontinuous Galerkin shallow-water solver for multi-core CPUs and GPUs", Geosci. Model Dev. 14, 3577 to 3602, doi:10.5194/gmd-14-3577-2021 | the whole paper, 9,958,366 bytes | CC BY 4.0 (its first page) |
  | LISFLOOD-FP developers (2020), "LISFLOOD-FP 8.0 hydrodynamic model", version 8.0, doi:10.5281/zenodo.4073011: `LISFLOOD-FP-8.zip`, 52,973,472 bytes | not the archive: its directory (the last 300,000 bytes) and seventeen members by their own byte ranges, 1.48 MB: the user manual (code release 5.9.6, document version 2.0) and the source files named in the table below | GPL-2.0 (the Zenodo record) |
  | Courty, Pedrozo-Acuña and Bates (2017), "Itzï (version 17.1): an open-source, distributed GIS model for dynamic flood simulation", Geosci. Model Dev. 10, 1835 to 1847, doi:10.5194/gmd-10-1835-2017. Found by one web search after the candidates had run (task C) | the whole paper, 6,986,919 bytes | CC BY 3.0 (its first page) |
  | de Almeida et al. (2012), de Almeida and Bates (2013), Neal et al. (2012b): the three papers the first cites for the solver | **not read: the publisher returns 403** to all three, and a university's copy of the first returns 401 | |

  Nothing is copied from either: a default is given as a number, and a form as
  mathematics in the lab's own writing, with the file and the line.
- **Device and versions:** MacBook Air, Apple M4; Node 24.18.0. Every result
  file carries `madeBy`.
- **How it was run:** `node/run.test.ts` under Vitest, one run a call, each
  printing its options and its limit of 10 minutes first; the longest took
  97 s. The analysis is in Python (`difference.py`, `candidates.py`,
  `test5.py`), which runs no solver.
- **New dependency:** none. `pypdf` 6.1.1 was taken for one run to read the
  two PDFs, as in experiments 012 and 014.

## Task A: what the published runs were made with

A.1: the rulings of D-062 are written into ADR-004 amendment 3, now Accepted.

A.2 and A.3: the published `acc` runs beside the engine's runs of experiment
014. "Source" is the LISFLOOD-FP 8.0 archive's file and line unless it says
otherwise; "the paper" is Shaw et al. (2021); "the manual" is the user manual
inside the archive. All of it is read, so "measured" here means read from a
file by the lab or by a script.

| # | Setting | The published `acc` runs | Where it is said | The engine (experiment 014) | Mark |
|---|---|---|---|---|---|
| 1 | The solver and its version | LISFLOOD-FP 8.0, started with `-acceleration`; the version of Neal et al. (2012b), not the optimised one of 2018 | `ea4/run.sh` in `ea4.zip`; the paper, page 3584 | ADR-004 with amendments 1 to 3 | different by nature |
| 2 | **θ, the stabiliser's weight** | **1: no stabiliser.** The parameter file gives none, and the program's default is 1, "the semi-implicit version of Bates et al. 2010" | `ea4/ea4.par`; `lisflood.cpp` line 180; the manual, page 20 ("Default: 1"); the paper's equation 19 has no weighting | 0.9 | **different** |
| 3 | The Courant number | 0.7 | `lisflood.cpp` line 164; the paper, page 3583 | 0.7 | the same |
| 4 | **Whether the time step follows the depth, and the steps it took** | **It follows the depth:** before every step, 0.7 Δx / √(g h_max) with h_max the largest depth on the grid, and the initial step at most and while the grid is dry. Test 4: initial step 5.0 s; steps from 5.0 s down to **1.5212 s** (10,858 steps). Test 5: **3.0000 s at every one of 36,000 steps**; the limit by depth, 4.5 s at 6.14 m, never binds | `fp_acc.cpp` lines 213 to 256, `iterateq.cpp` line 144; `ea4/ea4.par`; the `.mass` files of both archives, column `Tstep` | fixed for a run from the depth cap: **1.1175 s** in test 4 (1 m cap; 16,108 steps), **3.5337 s** in test 5 (10 m cap; 30,563 steps) | **different**, in opposite directions in the two tests |
| 5 | g | 9.80655 m/s² | `lisflood.cpp` line 162 | 9.81 m/s² | different, by 0.035 % |
| 6 | **The friction term's form** | the denominator 1 + g Δt n² \|Q\| / h_f^(7/3) with **\|Q\| = √(q² + p²)**: q the face's own old discharge, p the mean of the old discharge of the other component on the four faces round it. On by default; the keyword `1Dfriction` turns it off and the parameter file does not have it | `fp_acc.cpp` lines 41 to 48 and 76, 124 to 131 and 158; `lisflood.cpp` line 181; the manual, page 19; the version history, release 5.5 of 27 June 2012; LISFLOOD-FP's own note on test 4 in Néelz and Pender (2013), printed page 50. **The paper's equation 19 writes the face's own q** | \|Q\| = \|q\|, the face's own old discharge (ADR-004 section 2) | **different** |
| 7 | The depth below which a face carries nothing | a flow depth of 1 mm or less; and a face is not computed at all unless one of its two cells holds more than 1 mm | `lisflood.cpp` line 167; `fp_acc.cpp` lines 71 and 153; `fp_flow.cpp`, the two loops of `FloodplainQ` | a flow depth of 1 mm or less; a face is computed when either cell holds any water | the threshold the same; different in which faces are computed |
| 8 | The flow depth of a face, capped | at 10 m | `lisflood.cpp` line 169; `fp_acc.cpp` lines 64 and 146 | no cap | different, with no effect: no depth of either test reaches 10 m |
| 9 | Limits on what a cell gives | no limit on a face. A dry check, on by default: a cell over 1 mm whose net change in the step would take it under zero has its outgoing faces multiplied by depth / (−net change), cell after cell. Then a clamp at zero | `util.cpp` lines 17 to 50; `iterateq.cpp` lines 150 and 537 to 541 | the donor limit on a face; a cell's outgoing faces scaled to what it holds, whatever comes in; a clamp at zero | different. In experiment 014 neither of the engine's limits acted in test 4 (0 faces, 0 cells); in test 5 they acted on 3,030 faces and 15 cells in 30,563 steps |
| 10 | How the inflow is put in, test 4 | a discharge per unit width on the four edge faces of the west side from 990 to 1,010 m, 1 m²/s at its top over 5 m cells: 20 m³/s. Its table is read at the start of the step. It is a face, so it counts in the dry check | `ea4/ea4.bci`, `ea4/ea4.bdy`; `boundary.cpp` lines 391 to 396; `input.cpp` lines 1565 to 1577 | the same four cells and the same 20 m³/s, added to the depth; the table read at the middle of the step; released in whole units Float32 can add | the same water in the same cells; different in when the table is read and in the units |
| 11 | **How the inflow is put in, test 5** | **not stated: the archive of test 5 holds no parameter, boundary or terrain file.** Read from its results: the water does not enter through an edge (the `.mass` file's edge inflow is zero while the volume rises to 9,450,000 m³), and its volume after each step is the table read at the step's start; **the cells first wet, at the first printed time, are four: rows 214 to 217, columns 5 to 8, on a diagonal** | `ea5.zip`: `ea5/ea5-50m/acc-cpu/ea5.mass` and `ea5.inittm` (measured by script; the first-wet times are printed to 3.6 s) | the nine cells the 263 m line passes through, as a source inside the grid | not stated by the source; **different** as far as the results show: four cells against nine |
| 12 | **The edges, test 4** | **free outflow on the whole of the north, east and south sides**, with no slope given: the local inertial update with the size of the surface slope between the edge cell and its inner neighbour, always outward | `ea4/ea4.bci`; `boundary.cpp` lines 82 to 107; `input.cpp` line 1538 | closed, as the test specifies | **different.** Water starts to leave at 3.1 h (experiment 014) |
| 13 | The edges, test 5 | not stated. No water leaves in 30 h (the `.mass` file) | `ea5.mass` | closed | not stated; the same in effect |
| 14 | The bed and how it was made, test 4 | flat at 0 m, 200 × 400 cells of 5 m | `ea4/ea4-5m.dem.gz` (every value 0.0, measured) | the same | the same |
| 15 | **The bed and how it was made, test 5** | **not stated.** The archive has no terrain file; the paper says only "the standard DEM resolution of Δx = 50 m". As far as it can be recovered from the results it is not the mean of the 10 m file's cells: 0.67 m from it at the mean, up to 0.43 m at the output points (experiment 014) | the paper, page 3587; experiment 014, `results/prepare.json` | the mean of the 25 values of the 10 m file in each cell, on a grid 0.16 m east and 2.44 m north of Zenodo's | not stated; **different** as far as the results show |
| 16 | The precision of the arithmetic | double precision for all calculations | the paper, page 3584. (The build file `config/local` asks for double; `config.default.cmake` for single) | Float64 | the same |
| 17 | The cell of an output point | the cell that holds it; for a point on a corner, the cell to its north-east | `input.cpp` lines 72 and 73 | the cell that holds it; for a point on a corner, the cell to its south-east | the same but on a corner. Test 4's points all lie on corners: by the test's symmetry about the axis that changes nothing at points 1 to 5, and puts point 6 one cell (5 m) further from the axis |
| 18 | The series | sampled at the first step at or after each multiple of 60 s (test 4) and 100 s (test 5); printed to 0.1 mm | the `.stage` files. **`ea4/ea4.par` says 100 s for test 4 where the result files have 60 s:** the parameter file in the archive is not to the letter the one of the 5 m run, or an option was given that `run.sh` does not show | the same rule; Float64 | the same; one doubt about the parameter file recorded |
| 19 | Manning's n | 0.05 (test 4); 0.04 by the paper (test 5) | `ea4/ea4.par`; the paper, page 3587 | 0.05; 0.04 | the same |

Three things the lab did not expect to find:

1. **The published `acc` runs have no stabiliser.** D-048 took θ = 0.9 from
   two papers that restate de Almeida et al.; the program this lab is measured
   against runs the plain form of Bates et al. by default, and the plain form
   is what the paper prints as its equation 19.
2. **The published program's friction is not the one its paper prints.** The
   paper's equation has the face's own discharge; the program, by default,
   takes the size of the discharge in two dimensions. Open question 27 had
   this the wrong way round: the lab's form is the one LISFLOOD-FP's authors
   report as sending flow along the diagonals, and the published runs do not
   use it.
3. **Test 5's archive cannot be run again as it is:** no parameter file, no
   boundary file, no terrain. Its step (3.0 s) and its source cells (four) can
   be read from its results; its bed only where it was wet.

## Task B.0: the experiment's copy of the reference's step

`lib/switched.ts` is the step of `modules/flood/reference.ts` written again in
the experiment, with ten switches; it uses the engine's own layout, tables and
source release. With every switch at its default (measured,
`results/run-t4-equal.json` and `run-t5-equal.json`, commit `6effbb1`, before
any candidate):

| Test | Steps | Compared with the engine's reference, run beside it step for step | Result |
|---|---|---|---|
| 4 | 16,108 | the depth and both discharges of every ring cell, and the clock, at each of 300 samples and at the end | **equal to the last bit** at all 301; the three SHA-256 of the end state are the same |
| 5 | 30,563 | the same, at 1,080 samples and at the end | **equal to the last bit** at all 1,081; the same three SHA-256 |

These two runs are "the unchanged run" below. Their numbers are experiment
014's: the peaks 0.3081 m at point 1 of test 4 and 4.9467 m at point 3 of
test 5.

## Task B.1: the difference itself, on test 4, up to 3.0 h

All measured (`difference.py`, `results/difference-t4-equal.json`). The
published grids are Zenodo's `ea4-5m` at 1, 2 and 3 h.

**The same water is on the grid in all three:**

| Hour | Engine | `acc` | `fv1` |
|---|---|---|---|
| 1 | 33,009 m³ | 32,982 m³ | 32,992 m³ |
| 2 | 105,019 | 105,005 | 105,007 |
| 3 | 177,006 | 177,016 | 176,907 |

(The grids are taken at the first step at or after the hour, and the steps
differ, so 10 to 30 m³ is the inflow of a second or two.)

**At the six points, the engine less `acc` (and less `fv1`), in millimetres:**

| Point | At 1 h | At 2 h | At 3 h | Mean relative difference from one hour after first water to 3 h: against `acc`; against `fv1` |
|---|---|---|---|---|
| 1, on the axis at 50 m | −16.8 (−17.9) | −17.1 (−18.3) | −17.2 (−18.5) | −5.3 %; −5.7 % |
| 2, at 100 m | −14.3 (−9.5) | −14.7 (−10.6) | −14.8 (−11.0) | −5.5 %; −4.0 % |
| 3, at 200 m | −12.0 (−6.3) | −12.4 (−7.7) | −12.5 (−8.3) | −5.7 %; −3.7 % |
| 4, at 300 m | −12.0 (−7.5) | −11.3 (−6.6) | −11.4 (−7.2) | −6.1 %; −3.8 % |
| 5, at 400 m | −2.5 (−31.6), the front is passing | −10.9 (−6.2) | −10.6 (−6.5) | −6.5 %; −4.0 % |
| 6, off the axis, at 300 m and 300 m | +9.0 (+5.8) | +2.9 (+7.9) | −0.3 (+4.1) | +0.5 %; +3.6 % |

The difference on the axis is there from the first hour and does not grow: it
is a property of the shape, not something that builds up.

**Where the water lies, at 3 h:**

| | Engine | `acc` | `fv1` |
|---|---|---|---|
| Cells with 1 cm or more | 61,424 | 58,752 | 64,150 |
| The front's reach along the axis | **935 m** | 970 m | 1,000 m |
| along the wall the water enters through | **935 m** | 970 m | 1,000 m |
| along the two diagonals | **1,039 m** | 962 m | 1,011 m |
| Volume within 15° of the axis | 26,837 m³ | 29,586 | 29,608 |
| Volume from 30° to 60°, round the diagonal | 64,502 m³ | 58,841 | 58,798 |
| Volume within 15° of the wall | 26,847 m³ | 29,590 | 29,513 |
| Depth at the inflow cell | 0.5367 m | 0.5400 | 0.5150 |

- `acc`'s wet area is round to within a cell: 970, 970 and 962 m. The
  engine's is not: its front is **35 m short along the axis and along the
  wall and 77 m long along the diagonals**, at every hour in the same
  proportion (385 against 400 m and 424 against 396 m at 1 h).
- By distance from the inflow, in rings of 50 m, the engine is 9 to 19 mm
  shallower than `acc` in the axis and wall sectors at every distance. In the
  diagonal sector it is 11 to 12 mm shallower next to the inflow and deeper
  towards the front: 28 mm deeper in the last 50 m at 1 h.
- Against `acc`, 7,600 m³ of the 177,000 m³ lies in other cells at 3 h; it is
  shallower in 37,624 cells and deeper in 21,338. F against `acc` is 0.924.

**What kind of difference it is:** not a slower front, not a wider one, not a
flatter mound. **It is water in other places: the same volume, spread as a
square standing on its corner where the published solvers spread it as a
half circle.** Too much goes along the diagonals of the grid and too little
along its two axes. Every output point of the test but one lies on an axis,
which is why the engine reads 5 to 6 % low there and about right at point 6.
This is the pattern LISFLOOD-FP's authors describe for their earlier version
in Néelz and Pender (2013), printed page 50 (in the lab's words: a preference for
diagonal flow, which their two-dimensional treatment of friction removed).

## Task B.2: one change at a time, test 4

The candidates were written in `candidates.json` and committed (`a5ce0c3`)
before the first of them ran. All measured (`candidates.py`,
`results/candidates-test4.json`, one `results/run-NAME.json` a run). Every run
reached 5 h, finite and under its cap; the donor limit, the cell limit and the
clamp acted in none of them.

The published values at 3.0 h: `acc` 0.3242, 0.2732, 0.2241, 0.1946, 0.1717,
0.1664 m at points 1 to 6; `fv1` 0.3255, 0.2694, 0.2199, 0.1904, 0.1676,
0.1620 m.

| | Candidate | Depth at 3.0 h less `acc`, points 1 to 6 (mm) | Peak less `acc` (mm) | First water less `acc` (s) | F against `acc`; against `fv1`, at 3 h | Reach at 3 h: axis; diagonals | Takes away of the axis difference |
|---|---|---|---|---|---|---|---|
| | **The unchanged engine** | −17.2, −14.8, −12.5, −11.4, −10.6, −0.3 | −17.2, −14.8, −12.6, −11.3, −10.2, −1.5 | +59, 0, +60, +120, +119, −299 | 0.924; 0.929 | 935 m; 1,039 m | |
| a | Zenodo's free edges, the engine's outflow rule | the same to 0.1 mm | the same at points 1 to 3; −11.4, −10.6, −1.8 | the same | the same | the same | 0 %. 71,355 m³ leave by 5 h; nothing has reached an edge at 3 h |
| b | The step follows the depth (5 s at most; θ = 0.9 flat): 10,756 steps of 1.534 to 5 s | −17.3, then the same | −17.3, then the same | within 1 s of the unchanged | 0.924; 0.929 | the same | 0 % |
| c | θ₀ = 1, no stabiliser: **finite, to the end** | −17.7, −14.9, −12.6, −11.4, −10.6, −0.3 | −17.6, −14.9, −12.6, −11.3, −10.2, −1.5 | the same | 0.924; 0.929 | the same | −1 % |
| **d** | **The friction with the discharge in two dimensions** | **+0.5, +0.2, +0.1, 0.0, 0.0, +0.7** | +0.5, +0.2, +0.1, +0.2, +0.7, +1.2 | **−1, −60, 0, 0, 0, 0** | **0.999**; 0.915 | **970 m; 962 m** | **101 %**; of the 7,609 m³ lying in other cells than `acc`'s, 193 m³ are left |
| e | The inflow read at the step's start and added as it is | the same to 0.1 mm | the same | the same | the same | the same | 0 % |
| f | The mean of the four cells round a point (no new run) | −13.4, −13.0, −11.7, −10.8, −10.1, −0.3 | −13.4, −13.1, −11.8, −10.8, −9.8, −1.5 | −1, 0, +60, +120, +119, −299 | | | 10 %: it moves point 1 by 3.8 mm, 1.2 % |
| g1 | g = 9.80655 m/s² | the same to 0.1 mm | the same | within 1 s | the same | the same | 0 % |
| g2 | Free edges with the published program's rule | the same to 0.1 mm | as a, with −1.7 at point 6 | the same | the same | the same | 0 %. 53,537 m³ leave by 5 h, where the engine's rule lets 71,355 m³ out |
| g3 | The published program's limits | the same | the same | the same | the same | the same | 0 % (no limit acts either way) |
| g4 | A face computed only over 1 mm in a cell | the same | the same | the same | the same | the same | 0 % |
| g5 | The cell the published program samples, to the north-east (no new run) | the same at points 1 to 5; −1.0 at point 6 | −2.1 at point 6 | the same | | | 0 % |
| **all** | **All of the above at once, as the published runs were set up** | **−0.1, 0.0, 0.0, 0.0, 0.0, 0.0** | **−0.1, 0.0, 0.0, 0.0, 0.0, 0.0** | **0, +1, +1, +1, 0, +1** | **0.9993**; 0.915 | 970 m; 962 m | **100 %** |

- **One candidate carries the whole difference of test 4: d.** With the
  friction's discharge taken in two dimensions and nothing else changed, the
  engine's depths are within 0.7 mm of `acc`'s at all six points at 3.0 h,
  first water falls in the same sample at five of six, and the wet area is
  `acc`'s to one cell in a thousand.
- **Nothing else on the list moves a depth of test 4 by a millimetre** but f,
  which is a way of reading and not a cause.
- **Set up as the published runs were, the engine's step gives `acc`'s numbers:**
  0.1 mm at the most at any point, at 3.0 h and at the peak (the peaks now come
  from a domain that is losing water, as `acc`'s do), and first water within a
  second. So the experiment's copy, with its switches, is the published solver
  on this test, and there is nothing left on test 4 that the list does not
  explain.
- θ = 1 runs to the end on this test and changes almost nothing. The plain
  form failed on the second site's flood at 1 m (experiment 008); it does not
  fail here, on a flat bed with n = 0.05.
- With d, the engine's F against the full solver goes from 0.929 to 0.915,
  which is `acc`'s own (0.916). Experiment 014 found the engine "nearer the
  full solver's shape than `acc` is": that was the diagonal spread happening
  to cover cells `fv1` wets, not a better front.

## Task B.3: test 5, by water level

The pair's levels were committed first (`expected-levels.json`, commit
`cebdbdc`; it carries experiment 014's values of test 5 unchanged, with that
file's SHA-256). The candidates of test 5 were stated and committed
(`4c55cc9`) before any of them ran. All measured (`test5.py`,
`results/candidates-test5.json`). Every run reached 30 h, finite.

The pair: `acc` is under `fv1` at the peak by 0.097, 0.214, 0.201, 0.133,
0.044, 0.013 and 0.087 m at points 1 to 7.

**On the lab's bed and on Zenodo's where it is known:**

| | Run | Peak level less `acc`, points 1 to 7 (m) | Level at the end less `acc`: points 5 and 7 (m) | First water less `acc` (s) |
|---|---|---|---|---|
| | **The unchanged engine** (the lab's bed, its nine source cells) | −0.194, −0.203, −0.152, −0.194, −0.260, −0.178, −0.201 | −0.260; +0.274 | −1, 0, −98, −100, +99, +2, +1 |
| d | The friction in two dimensions | −0.038, −0.029, −0.040, −0.177, −0.272, −0.041, −0.042 | −0.272; +0.274 | −1, +99, +202, +303, +1,000, +101, +199 |
| bed | Zenodo's bed where known (3,427 cells), the lab's elsewhere | −0.189, −0.197, −0.132, −0.228, −0.351, −0.257, −0.174 | −0.351; +0.008 | −1, 0, +1, +3, +699, +101, +1 |
| d + bed | | −0.036, −0.022, −0.023, −0.216, −0.364, −0.105, −0.023 | −0.364; +0.018 | +101 to +1,600 |
| source | The source in Zenodo's four cells | the unchanged to 0.001 m | the same | −100 at point 1, else the same |
| step | The published step, 3.0 s (36,000 steps) | −0.189, −0.196, −0.145, −0.184, −0.262, −0.175, −0.192 | −0.262; +0.274 | within 200 s |
| θ | θ₀ = 1: finite, to the end | −0.225, −0.247, −0.188, −0.261, −0.247, −0.198, −0.250 | −0.247; +0.274 | −100 to −301, but +2 at point 6 |
| **all** | All at once, as far as the archive shows the set-up | **−0.068, −0.054, −0.059, −0.266, −0.349, −0.132, −0.056** | −0.349; +0.004 | +99 to +1,098 |

**It does not land on `acc`'s numbers.** Five points come within 0.05 to
0.13 m; points 4 and 5 stay 0.27 and 0.35 m under, and the pond at the
valley's end (point 5) stands 0.35 m low with the same volume on the grid. At
+0.274 m, point 7's end is the two beds and nothing else: the point ends dry
in every run, and a dry cell's level is its bed.

**What is left is the bed that the archive does not give** (measured from the
kept grids of that run):

| | |
|---|---|
| Cells that reach 1 cm in the all-at-once run; of them, cells the published run never wetted | 3,795; 401 |
| Water in such cells at 30 h | **817,280 m³ of 9,450,000 m³**, in 244 cells |
| The pond at point 5 at 30 h in that run: its level, its cells, its volume | 148.553 m; 1,027 cells; 6,051,837 m³ |
| The volume those cells would hold at `acc`'s level, 148.902 m | 6,948,250 m³: 896,000 m³ more |
| Cells the published run never wetted, next to one it did, whose bed in the lab's grid is **under** the largest level `acc` reached beside them | 304 of 652, by 2.33 m at the mean and 6.14 m at the most |

Zenodo's bed can be recovered only where its `acc` run was wet. Outside those
3,427 cells the runs above use the lab's bed, and in 304 cells along the wet
area's rim the lab's bed is metres lower than a bed `acc`'s water did not
enter. The engine's water goes in; 817,000 m³ of it stays there, which is the
896,000 m³ the pond is short of, to 9 %.

**One more diagnostic, stated after that was seen and before it ran**
(`candidates.json`, commits `a55cba7` and the one after): every cell the
published run never wetted is closed. That is the least `acc`'s own result
says of its bed there. On that bed the source has to be Zenodo's four cells:
the lab's nine include cells `acc` never wetted (the first run by that
statement was refused for it and made no step).

| | Run, on Zenodo's bed with the cells `acc` never wetted closed, the source in Zenodo's four cells | Peak level less `acc`, points 1 to 7 (m) | Level at the end, largest difference (m) | First water less `acc` (s) |
|---|---|---|---|---|
| L0 | **The engine, unchanged** | −0.123, −0.144, −0.078, +0.056, −0.003, −0.115, −0.123 | 0.005 | −100, −99, −98, −298, −301, +2, −200 |
| | with d | **+0.040, +0.033, +0.040, +0.073, −0.015, +0.021, +0.038** | 0.022 | −1, +99, +100, +102, +501, +101, +100 |
| | with θ₀ = 1 | −0.166, −0.187, −0.117, −0.028, +0.012, −0.135, −0.165 | 0.019 | −100 to −799 |
| | with the step of 3.0 s | −0.117, −0.137, −0.070, +0.068, −0.005, −0.111, −0.114 | 0.008 | within 100 s of L0 |
| | with d and θ₀ = 1 | −0.001, 0.000, −0.002, 0.000, 0.000, 0.000, 0.000 | 0.001 | −1, 0, +1, +3, 0, +2, +1 |
| | with d, θ₀ = 1 and the step of 3.0 s | **0.000 at all seven** | 0.001 | **0 at all seven** |
| | **all at once** | **0.000 at all seven** | 0.001 | **0 at all seven** |

Set up as the published run, on its bed as far as its own result fixes it,
**the engine's step gives `acc`'s test 5 to the millimetre**: every peak
level, every first-water sample, the largest depth anywhere (6.137 m in both).

## Task B.4: the account

**Test 4.** The engine reads 5 to 6 % under `acc` on the axis because its
friction term takes a face's own discharge, which resists a flow less the
more it runs across the grid, so water goes too far along the diagonals and
too little along the axes. The friction with the discharge in two dimensions
takes away all of it: 101 % of the axis difference, 97 % of the water lying
in other cells. The edges, the time step, the stabiliser, g, the inflow's
reading, the limits and the dry rule take away nothing (each under 1 %).
**Nothing is left** that the list does not explain: 0.1 mm.

**Test 5.** The engine's peak levels are 0.15 to 0.26 m under `acc`'s, 0.197 m
at the mean. Three things make that up, and the first is not the scheme's:

| Cause | What it carries | How it was measured |
|---|---|---|
| **The bed** (set-up): Zenodo's 50 m bed is not the lab's, at the points and, more, along the rim of the wet area | **0.105 m of the 0.197 m at the mean, and all of the difference at the end** (0.094 m at the mean becomes 0.003 m; the pond's 0.26 m becomes 0.003 m) | the unchanged engine on the lab's bed against the same on the like-for-like bed (L0): mean size 0.197 m against 0.092 m |
| **The friction's form** (scheme) | on the like-for-like bed, **−0.08 to −0.14 m at five points becomes +0.02 to +0.04 m**; the mean goes from −0.076 to +0.033 m | L0 against L0 with d |
| **The stabiliser** (scheme): the engine has θ = 0.9, the published run none | **+0.02 to +0.07 m**: with the friction in two dimensions the engine stands that much *over* `acc`, and its water arrives about 100 s later | L0 with d against L0 with d and θ₀ = 1, which is `acc` to 2 mm |
| The time step (3.0 s against 3.534 s) | under 0.01 m | L0 with the step |
| The source's cells (four against nine), g, the inflow's reading, the limits, the dry rule | under 0.002 m together | the single run of the source; the all-at-once run against L0 with d, θ₀ = 1 and the step |

**Nothing is left** that these do not explain: 0.000 m at all seven points.

Two things about what was found:

- The stabiliser and the friction pull opposite ways in test 5. Alone, θ₀ = 1
  takes the engine further under `acc` (by 0.02 to 0.07 m at six points); the friction alone
  takes it past `acc`. On the like-for-like bed the engine with the friction
  in two dimensions and its own θ = 0.9 is 0.02 to 0.07 m over `acc` and
  still under `fv1` at six points of seven.
- `acc` is a published solver, not the truth. Being equal to it shows that
  the cause is found; it does not show which of the two is right. The full
  solver stands 0.01 to 0.21 m over `acc` in this test.

## Task C: a proposal, and what is set-up

Both of the brief's first two cases hold, each for a part:

- **The friction's form accounts for all of test 4 and for the scheme's part
  of test 5, and the literature gives it.** After the candidates ran the lab
  searched once for the form in a paper the lab could read, and found it: Courty,
  Pedrozo-Acuña and Bates (2017), "Itzï (version 17.1): an open-source,
  distributed GIS model for dynamic flood simulation", Geosci. Model Dev. 10,
  1835 to 1847, doi:10.5194/gmd-10-1835-2017, CC BY 3.0, read from the
  journal (6,986,919 bytes): equation 6 on page 1838 is the size of the
  discharge vector at a face, credited there to de Almeida and Bates (2013),
  and equation 7 the mean of the other component on the four faces round it,
  in the θ-weighted scheme of equation 2 with θ = 0.9 proposed. It is the
  same form as LISFLOOD-FP 8.0's source. **ADR-004 amendment 4 is Proposed,
  not built**; it is the last section of the ADR.
- **About half of test 5's difference is how the published run was set up,**
  its bed. A like-for-like comparison, the unchanged engine on Zenodo's bed
  as far as its results fix it, gives peak levels from 0.14 m under `acc` to
  0.06 m over, 0.09 m at the mean, and levels at the end within 5 mm. With
  the amendment's friction on that bed: 0.015 m under to 0.073 m over.
- **The stabiliser is not proposed for change.** θ₀ is out of this session's
  scope, the plain form fails the engine's own flood run (experiment 008),
  and what it carries here, 2 to 7 cm in 6 m of water, is inside what D-057
  already states as the scheme's own uncertainty.

## What was not foreseen

1. That the published `acc` runs have no stabiliser, and that their friction
   is not the one their paper prints.
2. That one switch would carry the whole of test 4, to 0.7 mm.
3. That the copy of the engine's step, set up as published, would be the
   published solver to 0.1 mm and to the millimetre. The lab expected a remainder.
4. That half of test 5's difference would be a bed outside the cells where it
   can be recovered. Experiment 014 compared the beds only where `acc` was
   wet and concluded the bed explained two points.
5. That the lab's nine source cells of test 5 are not the published run's:
   it has four, and one of the lab's nine is a cell `acc` never wetted.
6. That `ea4.par` in the archive does not match its result files in one
   number (the interval of the series).

## Conclusion

- **Passed / failed / inconclusive:** the session's gate is met on items 1 to
  4. The cause is found on both tests, with nothing left unexplained.
- **What we learned:**
  - The engine stands lower than its family on test 4 because of the form of
    its friction term, and for no other reason on the list.
  - On test 5, about half is the published run's bed, which the archive does
    not give; the rest is the friction's form, less a few centimetres the
    stabiliser gives back.
  - The reference's step, switched to the published settings, reproduces
    LISFLOOD-FP 8.0's `acc` on both tests. The engine's own code is therefore
    not at fault anywhere else: its limits, its inflow, its edges and its
    fixed step change nothing that can be seen in these tests.
  - The published `acc` results are those of the plain form of Bates et al.
    with a two-dimensional friction, not of the stabilised form.
- **Resulting decision:** none here. ADR-004 amendment 4 is Proposed.
- **Next step:** direction's ruling at the stop.

## Questions for direction

1. **ADR-004 amendment 4:** is the friction with the discharge in two
   dimensions to be built? It changes a pass, so rungs 1 to 4, rung 5 and
   both lines of D-044 are run again, and every earlier flood result of the
   second site moves with it.
2. **Test 5 and the bed.** With the amendment the engine on its own bed would
   still stand 0.18 and 0.27 m under `acc` at points 4 and 5 (the single run
   d; a diagnostic), because the lab's 50 m bed lets water into ground the
   published bed keeps it out of. The yardstick's next run judges the engine
   on its own bed. Is test 5 to be run on the lab's bed as D-063 says, on
   Zenodo's as far as it is known with the rest closed, or on both with one
   named as judged? A bed taken from the published run's own results is a
   like-for-like comparison and also a set-up fitted to that run; the lab does not
   choose.
3. **A dry point's level is its bed.** By D-063's rule, point 7's level at
   the end is 0.274 m over `acc`'s on the lab's bed in every run, because the
   point ends dry in all of them and the two beds differ by 0.29 m there. It
   would lie outside the range of ±0.20 m by the beds alone. The same could
   hold at points 2 and 6, which also end dry, were their beds further apart.
   Is a point that ends dry to be judged by its level?
4. **Test 5's source.** The published run's water enters in four cells; the
   lab's nine are the cells the specification's line passes through. It moves
   a level by 1 mm. Does the lab keep the specification's line? The lab assumes yes.
5. **The stabiliser.** The published runs the lab is measured against have
   none. The engine keeps θ₀ = 0.9; with the amendment it would stand 2 to
   7 cm over `acc` in test 5 on a like-for-like bed for that reason. Is that
   to be recorded as a declared difference from the published solver, with
   D-057's uncertainty?
6. **Open question 27** has the friction the wrong way round: the lab's
   present form is the one reported as sending flow along the diagonals, and
   the published runs do not use it. Experiment 014's sentence that the
   engine's front is "nearer the full solver's" should be read with task
   B.2's last point.
