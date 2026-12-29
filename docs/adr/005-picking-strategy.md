# ADR-005: Picking strategy

- **Date:** 2026-11-13; proposed 2026-11-19
- **Status:** **Accepted as deferred** (2026-11-19, D-068): option B, built
  the first time something picks on every frame, and not in step 4, which
  picks on a click only. The ruling is the next section. Proposed so in step 4
  session 1, 2026-11-19. Before that: reopened, 2026-11-13 (D-041): one pick takes 6 ms on
  the second site (166,638 solids triangles, experiment 007), over the 4 ms set
  as the threshold before measuring; scheduled before anything picks on every
  frame, by step 4 at the latest. Before that it was withdrawn on the same day
  as not needed on the pilot (direction's ruling 7 on experiment 004; D-035)
- **Step:** 2, session 2; proposed in step 4, session 1

## Ruling by direction, 2026-11-19 (D-068)

Accepted as deferred: option B, the walk over the height grid with one box a
part, as proposed below, is built the first time something picks on every
frame. Step 4 picks on clicks only.

## Proposed, step 4 session 1

D-041 asked for this ADR "before anything picks on every frame, by step 4 at
the latest". Direction's ruling 5 at the go-ahead of step 4 session 1: run the
measurement again in Node on the second site, the case that reopened it, and
propose from both records.

### The two records

Experiment 004's measurement, copied with the site as an option
(`experiments/017-coupling-design/node/pick.test.ts`), the same 200 rays a
view, Node 24.18.0, same machine (measured;
`experiments/017-coupling-design/results/pick-*.json`). "Every triangle" is a
plain loop; option B is the walk over the height grid and one box per part.

| Site, terrain factor | Solids triangles; parts | Terrain triangles | Every triangle, median | Option B, median | Same nearest hit |
|---|---|---|---|---|---|
| Second site, 1 | 166,638; 7,137 | 1,996,002 | 2.50 ms overview, 2.22 ms low | 0.036 and 0.037 ms | 200 of 200, both views |
| Second site, 2 | | 498,002 | 2.48 and 2.43 ms | 0.039 and 0.041 ms | 200 of 200 |
| Second site, 4 | | 124,002 | 2.47 and 2.41 ms | 0.038 and 0.040 ms | 200 of 200 |
| First site, 1 | 38,814; 1,492 | 7,992,002 | 0.77 and 0.79 ms (Node 22: 0.85 and 0.86) | 0.021 and 0.046 ms (0.021 and 0.044) | 200 of 200 |
| First site, 2 | | 1,996,002 | 0.80 and 0.81 ms (0.82 and 0.82) | 0.017 and 0.027 ms (0.015 and 0.025) | 200 of 200 |
| First site, 4 | | 498,002 | 0.80 and 0.81 ms (0.83 and 0.82) | 0.014 and 0.018 ms (0.012 and 0.016) | 200 of 200 |

- On the second site option B is **59 to 69 times** less work than every
  triangle, and gives the same hit at the same distance (largest difference
  0 m). On the first site, 17 to 57 times, as in the record of 2026-11-13
  (measured).
- The first site on Node 24 gives the record's numbers within 10 %, with the
  record's own rays (the camera's height of 97 m given as an option).
- On the second site the camera looks at the mean of the terrain's heights,
  22.8 m; experiment 004 had the first site's 97 m written in.
- In the viewer a pick on the second site took 6 ms (experiment 007, visible
  page, the renderer's ray caster). The plain loop here is 2.2 to 2.5 ms: the
  ray caster does more per triangle. So the gain in the viewer is larger than
  these ratios (reasoned).

### Does step 4 pick on every frame?

No:

- **A barrier comes from the scenario's data,** not from the pointer
  (direction's ruling 6; ADR-012). Drawing one would pick the terrain on every
  pointer move; that is left for later.
- **The query does not cast rays.** This ADR's context of 2026-11-13 expected
  "many rays at once, for queries along roads and around buildings"; ADR-011
  reads features through a link from grid cells, built once, with no ray.
- **A result is shown when a building is picked,** on a click, as today. Hover
  is not asked for: D-067 removed the audience, and nothing has to be shown
  live.

### Recommendation

**Option B, built when something first picks on every frame,** not in step 4.
The first candidates are named: a barrier drawn with the pointer (ADR-012,
section 5), and a hover that shows a building's result. Either brings this ADR
back as the first task of its session. Until then a click on the second site
costs 6 ms in the viewer, which fits a frame once.

The design is as written below, with one change: the module that has the boxes
per part is `solids`, not `buildings` (renamed in step 2b).

To change in `docs/ARCHITECTURE.md` if accepted: section 8.2 and section 12,
the status; section 13, the risk "picking time grows with the solids mesh"
stays, handled by this ADR when a frame needs it.

## The record of 2026-11-13

The brief of step 2 calls for this ADR "only if one pick takes longer than 4 ms at
the median; then propose an acceleration with numbers". It was drafted during a run
with the screen locked, when the page was hidden and one pick took 3.6 to 5.1 ms at
the median. On a visible page the median is 1.9 to 3.3 ms (Evidence, below), under
the threshold. So this ADR asks for nothing now. The comparison it holds is kept
for the day a larger site, or step 4, brings the question back; whether to keep the
file is a question in the experiment 004 report.

## Context

- A pick is a ray asked of every representation; the nearest hit wins (ADR-007).
  How a representation finds its hit is its own business, so the strategy can
  change without touching the kernel contract or the host.
- Today both representations hand the ray to the renderer's ray caster
  (`Raycaster`, through `MeshHandle.raycast` in `modules/render-three`). It tests
  the mesh's bounding sphere and box, and then every triangle of the mesh. It has
  no acceleration structure.
- The pilot has 38,814 building triangles in one mesh and, at the default render
  factor of 2, 1,996,002 terrain triangles in 64 chunks.
- A pick happens on a click, on the main thread. The frame budget is 16.6 ms
  (architecture section 10). Step 4 will also ask for many rays at once, for
  queries along roads and around buildings.
- No new JavaScript dependency without asking (the brief). The kernel stays pure.
- The result of a pick must not change: the same feature, the same position, to
  the precision of the checks of step 2 (0.1 mm).

## Options

| Option | Pros | Cons |
|---|---|---|
| A. Keep the renderer's ray caster on the merged meshes | Nothing to write. Exact. Under the threshold on the pilot: 1.9 to 3.3 ms per pick at the median on a visible page (measured) | Every triangle of every mesh the ray's box test lets through. Grows with the site. Twice as slow on a hidden page |
| **B. Each representation answers from its own data: a walk over the cells of the height grid for the terrain, and one box per part before its triangles for the buildings** | Pure TypeScript in the two modules, tested in Node, no renderer and no dependency. Exact: it tests the same triangles, so the hit is the same (measured: identical for 200 of 200 rays). 20 to 70 times less work than testing every triangle (measured in Node). The terrain walk needs no extra memory | Two pieces of geometry code to own and test. The boxes are a flat list: fine for thousands of parts, not for a city |
| C. A bounding-volume hierarchy over the triangles, from a library (`three-mesh-bvh`) | General: any mesh, any ray. Well known | A new dependency, which the brief does not allow without asking. Build time and memory for a structure the height grid does not need. Lives on renderer objects, so it cannot be tested in Node without the renderer |
| D. An identifier buffer: draw feature indices to an off-screen target and read one pixel | Cost does not grow with triangles. Picks exactly what is seen | Reading back is asynchronous on `WebGPURenderer` (ADR-003). It gives a feature, not a position: the position needs the depth as well. An extra render pass. It cannot answer a ray that does not come from the camera, which the control-point checks and step 4 need |

## Decision

None is asked for now: option A stays. If the question comes back, the candidate
is **option B**:

- **Terrain.** The ray is clipped to the box of the terrain's heights and then
  walked from cell to cell of the render grid, in the order the ray crosses them.
  In each cell the two triangles the mesh has there are tested, and the first cell
  with a hit ends the walk. The work is proportional to the number of cells the ray
  crosses, not to the number of triangles.
- **Buildings.** One axis-aligned box per part, computed once from the part's own
  vertices. A ray is tested against the boxes; only the triangles of parts whose
  box it enters before the best hit so far are tested.
- Both are pure functions on the arrays the modules already build. They live in
  `modules/terrain` and `modules/buildings`, with tests in Node that compare them
  with a test of every triangle.
- `MeshHandle.raycast` stays in `modules/render-three` as the reference to compare
  against in the browser.
- The contract of ADR-007 does not change, and neither does the host.

None of this is in the modules. The numbers come from throwaway code in the
experiment folder.

## Evidence

Experiment: `experiments/004-scene/REPORT.md`.

**The time of one pick today** (option A), in the viewer, 200 picks at pointer
positions spread over the site, terrain factor 2 (measured; the browser, backend
and visibility of each run are in the report):

| Browser, page | Overview, 38° above the horizon: median / worst | Low view, 12°: median / worst |
|---|---|---|
| Chrome for Testing 157.0.8103.38, visible, page on the WebGPU backend | 2.10 / 3.90 ms | 2.20 / 4.70 ms |
| The same, page on the WebGL 2 backend | 1.90 / 6.60 ms | 1.90 / 4.20 ms |
| Installed Chrome 157.0.8103.39, visible, WebGPU backend | 2.80 / 4.90 ms | 3.25 / 6.90 ms |
| The same, WebGL 2 backend | 2.80 / 5.90 ms | 3.20 / 6.50 ms |
| Chrome for Testing, screen locked, page hidden, WebGPU backend | 5.10 / 9.40 ms | 4.70 / 10.50 ms |
| The same, WebGL 2 backend | 3.60 / 8.60 ms | 4.00 / 9.10 ms |

A pick is computed on the main thread and does not use the backend; the two
backends differ only by run-to-run variation. With terrain factors 1, 4 and 8 the
median stays between 1.9 and 2.3 ms on a visible page (measured): most of the time
is the 38,814 building triangles, not the terrain.

**What option B would buy**, in Node 22.23.1 on the same machine, on the real
package, with the same 200 rays answered both ways
(`experiments/004-scene/pick_acceleration.test.ts`,
`results/pick-acceleration.json`). "Every triangle" is a plain loop written for the
comparison; it does less per triangle than the renderer's ray caster, so the gain
against option A in the browser is larger than these ratios (reasoned).

| Terrain factor | Terrain triangles | View | Every triangle, median / worst | Option B, median / worst | Same nearest hit |
|---|---|---|---|---|---|
| 1 | 7,992,002 | overview | 0.846 / 4.23 ms | 0.021 / 0.38 ms | 200 of 200 |
| 1 | 7,992,002 | low | 0.863 / 2.67 ms | 0.044 / 0.21 ms | 200 of 200 |
| 2 | 1,996,002 | overview | 0.817 / 2.33 ms | 0.015 / 0.19 ms | 200 of 200 |
| 2 | 1,996,002 | low | 0.818 / 1.77 ms | 0.025 / 0.15 ms | 200 of 200 |
| 4 | 498,002 | overview | 0.826 / 1.22 ms | 0.012 / 0.17 ms | 200 of 200 |
| 4 | 498,002 | low | 0.824 / 1.47 ms | 0.016 / 0.18 ms | 200 of 200 |

All measured. The largest difference in hit distance between the two ways is
exactly 0 m: they test the same triangles with the same arithmetic. In the
"every triangle" column the terrain is already cheap, because a ray enters the box
of only a few of the 64 chunks; most of that time is the 38,814 building
triangles. So the boxes per part are the larger part of the gain, and the terrain
walk is what keeps a pick cheap at factor 1.

No documentation of a fast-moving API is involved in option B. For option D:
`readRenderTargetPixelsAsync` returns a promise (Three.js API, `Renderer`, read
2026-11-12, cited in ADR-003).

## Consequences

Easier:

- A pick costs tens of microseconds, so many rays per frame are affordable. Step 4
  can sample along roads and around buildings on the main thread.
- Picking no longer depends on the renderer at all: it can run in Node, and in a
  worker if it is ever needed there.
- The render factor of the terrain can be chosen for drawing alone; it no longer
  sets the cost of a pick.

Harder, or limits to know about:

- The terrain walk must test exactly the triangles the mesh draws: the same
  vertices and the same diagonal in every cell. A test has to hold the two
  together.
- A flat list of boxes is linear in the number of parts. For a city it becomes a
  grid of boxes or a hierarchy; that is a later ADR, with a measurement.
- A new representation (roads, water) needs its own answer, or falls back to the
  renderer's ray caster.
- Without it, a pick on the pilot takes 2 to 3 ms. It is one click, well inside a
  frame.

To change in `docs/ARCHITECTURE.md` if this ADR is ever proposed and accepted:

- Section 8.2: a representation answers a ray from its own data; the renderer's
  ray caster is the reference, not the method.
- Section 12: ADR-005 status.
