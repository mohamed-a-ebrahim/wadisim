# ADR-012: A scenario, the least that step 4 needs

- **Date:** 2026-11-19
- **Status:** **Accepted** (2026-11-19, D-068). The ruling is the next
  section. Nothing of it is built: it is built in step 4 session 2, after
  feasibility point FV. Proposed in step 4 session 1
- **Step:** 4, session 1 (`docs/steps/step-04-coupling-session-1.md`, task C)

Written before any code of scenarios. The numbers it rests on are in
`experiments/017-coupling-design/REPORT.md`, and each is labelled measured or
reasoned.

## Ruling by direction, 2026-11-19 (D-068)

Accepted. What was ruled:

1. **A barrier** is a line with a height above the ground that raises the bed
   of the cells it passes through (section 1, option A).
2. **The store** gets a view, a scenario's version, a change set and a
   transaction in its data form, for adding a layer and removing features.
   `subscribe` waits for live editing (section 2).
3. **The start of a run is a start-up moment,** as loading a package is
   (D-031). No worker. This answers the question section 4 leaves
   (experiment 017, question 4).
4. **When:** built in step 4 session 2, after feasibility point FV.

## Context

Step 4 has to answer what a change does to a place: a run with a barrier
against the same run without it, feature by feature. Architecture section 5.3
is the contract's sketch:

```ts
// in Store, "step 4 adds":
view(scenario?: ScenarioId): StoreView;        // base + scenario changes
transaction(scenario: ScenarioId, fn: (tx: Tx) => void): ChangeSet;
subscribe(listener: (cs: ChangeSet) => void): Unsubscribe;
```

with these rules: the base is read-only; a scenario is an ordered list of
`ChangeSet`s on the base; a read looks in the scenario's changes first; a
`ChangeSet` says what changed (type, layer, identities, columns); a
transaction succeeds or fails whole. ADR-007 left `build(view)` and
`apply(changes)` of the representation for step 4.

What constrains the design:

- **Hard rule 4.** Every kernel item names two different uses.
- **Hard rule 14.** No value of a site in `kernel/`, `modules/` or `apps/`. A
  barrier has coordinates; they are a site's, so they live with the site's
  data, not in code.
- **Hard rule 8.** Identity is the source's. A barrier is a feature with an
  identity the scenario gives it.
- **The package describes the site; a scenario describes a moment** (D-028).
  So a scenario is not part of the package, and the 13 buildings of the first
  site built in 2021 or later are "a scenario matter (step 4)" (architecture,
  section 13).
- **Direction's ruling 6 at the go-ahead:** the barrier of step 4 comes from
  the scenario's data. A barrier drawn with the pointer is an option for later.
- **D-067:** nothing has to be drawn live for an audience; step 4 answers what
  a person would ask of a place.
- **The second site's vertical datum is unknown** (D-038). An operation that
  needs an absolute height is refused (`requireVerticalDatum`, ADR-001).
- **The flood's domain is fixed when the flood is made:** a bed and a blocked
  mask (`FloodDomain`); `setInputs` changes the boundaries, the rain, the cap
  and D, and makes a new `runId`.
- **The main thread rule** (architecture section 10): while the scene is
  interactive no operation takes longer than one frame. Building the solids
  takes 39 to 41 ms on the second site (measured, experiment 007).

## 1. What a barrier is as data, and how it reaches the flood

### Options

| Option | Pros | Cons |
|---|---|---|
| **A. A line with a height above the ground**: a `lines` feature of a layer the scenario adds, with a number column for its height in metres; every cell of the flood's grid the line passes through has its bed raised by that height | Needs no vertical datum: it works on the second site. A barrier of 1 m is what a person sets out. Water deeper than it goes over it, which is the question a barrier is asked | A cell is 1 or 2 m wide, a barrier 0.3 m: the barrier takes whole cells (declared). The crest follows the ground, not a level |
| B. A line with a crest level | What a wall of fixed top is | Needs the vertical datum, so it is refused on the second site; a number a person has to look up |
| C. A polygon, its cells blocked by the flood's rule for solids | Uses the rule that exists | Blocked means never overtopped (100 m over the highest bed); a thin barrier covers no cell centre and leaks: 7 buildings of the first site and 1 of the second cover none at their package grids (measured) |

### Recommendation: A

- **As data.** A barrier is a feature of a `lines` layer that the scenario
  adds, with an identity the scenario gives it and one number column, its
  height above the ground, in metres. Its coordinates are frame coordinates,
  E and N in the site's CRS, as every geometry of the store (architecture
  5.2). Like the package's `solids`, the scenario declares which of its layers
  holds barriers and which column gives their height, so no code names a
  layer: `"barriers": [{ "layer": "...", "height": "..." }]`.
- **Into the flood.** On the simulation grid, after the block mean of the bed,
  every cell the barrier's line passes through has its bed raised by the
  barrier's height. A blocked cell stays blocked. "Passes through" is the
  rule ADR-011 proposes for roads: every cell that holds a piece of the line,
  a piece lying on a cell edge going to the cell whose edge it is. Such a
  chain of cells joins cells by a face or by a corner. The flood exchanges
  water through faces only, so no water passes between two cells of the
  chain that meet at a corner: the two cells beside that corner each share a
  face with both, and lie on the two sides (reasoned).
- **What reaches the flood** is a new bed: a new `FloodDomain`, so a new flood
  and a new run. The flood's contract does not change.
- **Declared limits:** the barrier takes whole cells; its crest follows the
  ground; it has no width or strength; it does not fail.

Where the line's cells are computed is the open point of ADR-011, section 4:
the flood needs the cells of a barrier and the query the cells of a road, by
the same rule, and neither may import the other.

## 2. The store: what step 4 needs of it

The base stays read-only. A scenario holds changes on it.

| Item | Step 4 needs it for | Second use, which justifies it in the kernel | In step 4? |
|---|---|---|---|
| `ScenarioId`, and a scenario's **version**, a number that grows with every change | a result records the scenario and version it came from; a result whose version is not the current one is stale (ADR-011, section 5) | the same record for any derived result: traffic in step 6 | yes |
| **`view(scenario)`**, a `StoreView`: the base's layers, less what the scenario removes, with the scenario's added layers | the flood's domain is built from the view (barriers raise the bed; removed solids do not block); the query reports the view's features | D-028: a run of a past event leaves out the buildings built after it. That is a removal, not an addition, and another use case: a state of the place in time, not an intervention. Later: a closed road for traffic (step 6) | yes |
| **`ChangeSet`**: the scenario, its new version, the layers and identities a change touched, and the kind of change | which results go stale; which representation updates, and what (section 4) | traffic re-routes on a closed road (step 6) | yes |
| **`transaction`**: one list of changes, checked and applied whole or refused whole | loading a scenario from its data: an identity that does not exist, a layer name that clashes, a geometry of the wrong kind refuses the whole scenario | editing a scenario in the viewer, later (the drawn barrier of section 5) | yes, in its data form |
| `subscribe` | **not needed**: in step 4 a scenario changes only by being loaded, and a result knows its version, so stale is a comparison, not an event | live editing, later | no, left for then |

What a change may be in step 4, and no more:

- **Add a layer** the base does not have, with its features, columns and
  geometry kind (the barriers).
- **Remove features** of a base layer by identity (D-028's buildings).

Changing an attribute or a geometry of a base feature is left for later: step
4 has no use for it.

### How a view's layer keeps the base's indices

A removed feature keeps its index in the view, and the view's layer says it is
not there (`present(index)`), where re-indexing would give every remaining
feature a new index. With the base's indices the solids' merged mesh, whose
vertices carry the feature index (architecture 8.1), stays valid in every
view, and a removed building is hidden by one texel of feature state (section
4). A consumer that iterates over a layer's indices asks `present` first; the
base answers yes for all.

### The sketch's `transaction(scenario, fn)` against a list of changes

The sketch takes a callback that makes changes. A scenario in step 4 is data,
read from a file, so the transaction takes the list of changes the file holds.
The callback can come back on top of it when the viewer edits a scenario.
This is a change to architecture section 5.2, made through this ADR.

### Proposed shape, for the ruling (not built)

```ts
// kernel/store, step 4
export type ScenarioId = string;

export type Change =
  | { readonly kind: 'addLayer'; readonly layer: LayerInput }
  | { readonly kind: 'removeFeatures'; readonly layer: string; readonly ids: readonly FeatureId[] };

export interface ChangeSet {
  readonly scenario: ScenarioId;
  readonly version: number;                         // the scenario's version after it
  readonly touched: readonly { readonly layer: string; readonly kind: Change['kind']; readonly ids: readonly FeatureId[] }[];
}

export interface StoreView {
  readonly scenario: ScenarioId | null;             // null: the base
  readonly version: number;                         // 0 for the base
  readonly layerNames: readonly string[];
  layer(name: string): ViewLayer;
}

export interface ViewLayer extends Layer {
  present(index: number): boolean;                  // false for a feature the scenario removed
}

// added to Store:
view(scenario?: ScenarioId): StoreView;
transaction(scenario: ScenarioId, changes: readonly Change[]): ChangeSet;   // throws, changing nothing, when any change is refused
```

### The scenario's file

A scenario names a site, and its coordinates are that site's, so it lives with
the site's data: `data/scenarios/<site-id>/<scenario>.json`, small and
committed, written by hand or by a tool. It records the package it was written
against (the manifest's `siteId` and the checksum of its inputs), and is
refused on another. It holds the changes of section 2 and the `barriers`
declaration of section 1. Nothing of it is written in `apps/`; the viewer is
given the file in its URL, as it is given a run.

## 3. Two runs and their comparison

- **The same inputs, with and without the scenario.** Run A on the base view,
  run B on the scenario's view: the same run file (inflow, edges, Manning's n,
  cap, D), the same grid, the same solver, to the same simulated time. Only the
  domain differs: B's bed has the barriers, and B's blocked mask lacks the
  removed solids.
- **What identifies each run** is ADR-011's record: the `runId` with the
  scenario, its version, the package's identity, the run file's checksum, the
  grid, the cap, D, the solver and the steps and time reached.
- **The comparison** is refused unless the two records differ only in the
  scenario and reached the same simulated time. It is a table by `FeatureId`
  over the features in both views:
  - the change of largest depth and of arrival time, and, for a line, of its
    length under water;
  - whether the feature was reached in A, in B, in both or in neither, by
    ADR-011's arrival depth;
  - features in one view only, listed apart: the barriers themselves, and the
    buildings the scenario removed.
- **What the comparison can resolve.** Both runs use the same scheme and the
  same numbers, so the scheme's own uncertainty of 5 to 12 cm (D-057) is not a
  difference between them. But a small change moves a wetting front, and a
  front moves cells far from the change: a cap raised from 10 to 16 m, with
  nothing else changed, moves 0.69 % of the wet cells by more than 5 cm, the
  largest by 0.79 m (measured, experiment 017, task A.2; 2.7 % with the old
  friction, experiment 013). So the comparison reports, beside each
  difference, whether it is over 5 cm, and says that a difference under it is
  not read as the barrier's effect.
- **What is stale when the scenario changes.** Run B, its results and the
  comparison. Run A and its results stay fresh: the base did not change. A
  result is stale when its scenario's version is not the current one
  (section 2), and when its run is reset or given new inputs (ADR-011).

## 4. The representation: `apply(changes)` or a rebuild

### Options

| Option | Cost | For step 4's two changes |
|---|---|---|
| A rebuild of every representation the view touches | Building the solids takes 39 to 41 ms on the second site and 14 to 16 ms on the first (measured, experiment 007), over one frame on the second site | breaks the one-frame rule on a scenario switch, or needs a worker |
| **`apply(changes)`**, of ADR-007's note | A removed building: one texel of the feature state, which already holds a colour per building; the solids' look would also hide a feature by a flag in its state. Barriers: a new representation of the scenario's line layer, built from a few features | one texel, and a mesh of a few lines; the solids' mesh is not touched |

### Recommendation: `apply`, for what step 4's changes are

- `solids` implements `apply(changes)` for a removal: the removed feature is
  hidden through its state, with no rebuild. A change of a solid's geometry or
  height still means a rebuild; step 4 has none.
- The barriers are drawn by a representation of the scenario's barrier layer,
  built when the scenario is loaded, plainly, as lines on the terrain or thin
  solids of the barrier's height: how they look is step 5's (out of scope).
- `build` takes the `StoreView` (ADR-007's note).
- The flood is not a representation: for a scenario it gets a new domain and a
  new run (section 1).

**One question this leaves:** loading a scenario starts a new run, and that
means building the flood's targets and, where solids are removed, the link
from cells to features again (ADR-011: 51 to 62 ms on the second site and 132
to 191 ms on the first, measured in Node). Is the start of a run a start-up moment, as loading the
package is (D-031), or does the one-frame rule hold there and the link go to a
worker? It is in the questions of experiment 017.

## 5. What is left for later, with what it would add and cost

- **A barrier drawn with the pointer** (ruling 6). It would let a person try a
  line and see its effect without writing a file. It needs: a pick of the
  terrain on every pointer move while drawing (ADR-005's acceleration, since
  that is a pick every frame), the transaction's callback form, `subscribe` or
  an equal event so that results go stale while editing, and a way to save the
  scenario. Its cost is reasoned: picking per frame plus a new run per edit.
- Changing a feature's attributes or geometry in a scenario (a building made
  higher).
- Scenarios on scenarios, and merging them.

## Decision

Proposed:

1. A barrier is a `lines` feature of a layer a scenario adds, with a height
   above the ground; the scenario declares which layer and column. It raises
   the bed of every cell its line passes through on the simulation grid.
2. The store gets `view`, `ChangeSet`, a scenario version and `transaction` in
   its data form, for two kinds of change: add a layer, remove features.
   `subscribe` is left for live editing.
3. Two runs are compared by feature identity only when their records differ in
   the scenario alone; a difference under 5 cm is reported and not read as the
   scenario's effect.
4. `apply(changes)` for a removal (feature state) and a new representation for
   the barriers; no rebuild of the solids' mesh.

## Evidence

- `experiments/017-coupling-design/REPORT.md`: the buildings that cover no
  cell centre, the link's build time, task A.2.
- `experiments/007-second-site/REPORT.md`: the solids' build time on both
  sites.
- `experiments/013-run-identity-and-stabiliser/REPORT.md`: what a change of
  nothing but the cap moves.
- No documentation of a fast-moving API is involved: nothing here names a
  renderer type.

## Consequences

Easier:

- A scenario is a file beside the site's data: it can be read, checked and
  compared like a run file.
- Removing a building costs one texel on the screen.
- The flood's contract does not change: a scenario is a new domain.

Harder, or limits to know about:

- Every consumer that iterates over a layer asks `present` in a view.
- A barrier takes whole cells and its crest follows the ground.
- A new run per scenario: a comparison is two full runs.
- The cells along a line are needed by two modules that cannot share code
  (ADR-011, section 4).

To change in `docs/ARCHITECTURE.md` if accepted:

- Section 5.2: `Store` with `view` and `transaction` in the data form;
  `StoreView`, `ViewLayer`, `ChangeSet`; no `subscribe` in step 4.
- Section 5.3: what a change may be in step 4; the scenario's file.
- Section 7.2: a barrier raises the bed of the cells its line passes through.
- Section 8: `build(view)` and `apply(changes)`; a removal is a state.
- Section 12: ADR-012.
