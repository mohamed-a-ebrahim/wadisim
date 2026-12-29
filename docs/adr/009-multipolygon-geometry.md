# ADR-009: A third geometry kind in the kernel: `multipolygon`

- **Date:** 2026-11-13
- **Status:** Accepted (2026-11-13, by direction; D-039)
- **Step:** 2b, session 1 (text only); implemented in session 2, after the ruling

A kernel change. It is written before any code that depends on it, as
`docs/WORKFLOW.md` asks. Direction ruled the principle at the stop of step 2b
session 1 (ADR-008, part 3, point K1, option A; D-037): the kernel gets a third
geometry kind with one more level of offsets, and the two use cases below are
accepted as two. This ADR fixes the contract.

## Ruling (2026-11-13, in the brief of step 2b session 2; D-039)

Accepted as proposed, with the three questions at the end answered:

1. Every geometry answers `polygonCount`: 1 for `polygon`, 0 for `lines`.
2. The second site's buildings layer is `multipolygon` as a whole.
3. Overlapping polygons within one feature are reported by the package check and
   not refused by the loader.

## Context

The kernel's store has two geometry kinds (`kernel/store/layer.ts`; architecture
5.2 and 5.4). A `polygon` is **one** polygon: its parts are rings, "the first is
the outer boundary and the rest are holes". `lines` is one or more polylines
under one identity.

The second site has features that are several polygons under one identity
(experiment 005, measured on the Spanish Cadastre's files for Paiporta):

| Use case | Measured |
|---|---|
| 1. Building outlines. One cadastral building made of separate blocks on one parcel | 270 of 2295 buildings in the municipality, up to 13 polygons in one; 163 of 1638 in the pilot box, up to 3 |
| 2. Cadastral parcels published as several features with one identity | 5 identities in the municipality carry 2 or 3 features each; 1 in the pilot box. Direction ruled that the pieces are joined into one feature (ruling 10 at the stop) |

The first site has none: "every outline is one polygon" (ADR-002). Without a
kernel change the pipeline would have to write something untrue into the store:
a piece of a building under a made-up identity, or only the largest piece
(ADR-008, K1, options C and D).

Constraints:

- The kernel stays small and pure. What exists must keep working unchanged: the
  two kinds, their arrays, and every consumer of `Geometry`.
- Solids are not affected. Every building part of both sites is one polygon, and
  ADR-008 says a solids layer must be `polygon`.
- Nothing in step 2b draws or measures a multipolygon. Its first real consumers
  are in steps 3 and 4: which cells a building blocks, and queries per feature.
- Geometry is stored as flat arrays, "the nested-list layout GeoArrow uses,
  without depending on Arrow" (architecture 5.4).

## Options

| Option | Pros | Cons |
|---|---|---|
| **A. A third kind, `multipolygon`: the same arrays as `polygon` plus one array, `polygonOffsets`, between the features and the rings** | The GeoArrow layout for multipolygons. `polygon` and `lines` layers do not change by a byte. A consumer that only walks the rings of a feature (its bounding box, its coordinates) works on the new kind unchanged | One more array, one more branch in `createLayer`, and two more members on the geometry view |
| B. One polygon kind only, always stored with the polygon level | One layout for every polygon layer | Changes the arrays of every existing `polygon` layer and the meaning of `featureOffsets` for them, for no gain on the first site; solids would carry a level they never use |
| C. A flag per ring, "this ring starts a polygon", instead of offsets | One small array, no change to `featureOffsets` | Not the layout the store says it follows; finding polygon *k* of a feature means scanning its rings |
| D. Ring direction as structure: a counter-clockwise ring starts a polygon | No new array | Changes the meaning of data that already has consumers, and makes "ring direction is the producer's responsibility" false. Rejected in ADR-008 |

## Decision

Option A.

### The kernel contract

```ts
// kernel/store
export type GeometryKind = 'polygon' | 'lines' | 'multipolygon';

export interface Geometry {
  readonly kind: GeometryKind;
  /** Number of rings or lines, over the whole feature. At least 1. */
  readonly partCount: number;
  readonly pointCount: number;
  readonly coords: Float64Array;
  partStart(i: number): number;
  part(i: number): Float64Array;

  /**
   * Number of polygons of the feature: 1 for `polygon`, at least 1 for
   * `multipolygon`, 0 for `lines`.
   */
  readonly polygonCount: number;
  /**
   * The part at which polygon `i` starts. Valid for 0 to polygonCount:
   * polygon `i` is the rings polygonStart(i) to polygonStart(i + 1) - 1, the
   * first its outer boundary and the rest its holes, and
   * polygonStart(polygonCount) is partCount.
   */
  polygonStart(i: number): number;
}

export interface GeometryInput {
  readonly kind: GeometryKind;
  readonly coords: Float64Array;
  /** Where each ring or line starts in `coords`, in points, plus the total. */
  readonly partOffsets: Uint32Array;
  /**
   * For `multipolygon` only: where each polygon starts in `partOffsets`, plus
   * the total number of rings at the end. Absent for the other kinds.
   */
  readonly polygonOffsets?: Uint32Array;
  /**
   * Where each feature starts, plus the total at the end: in `polygonOffsets`
   * for `multipolygon`, in `partOffsets` for `polygon` and `lines`.
   */
  readonly featureOffsets: Uint32Array;
}
```

- **`polygon` does not change.** One polygon per feature, the arrays as they are.
  Its view answers `polygonCount` 1 and `polygonStart(0)` 0, so a consumer written
  for polygons in general handles both kinds with one loop.
- **`lines` does not change.** Its view answers `polygonCount` 0, and its
  `polygonStart` refuses every call, index 0 included: a geometry with no polygon
  has no start of one (direction's ruling 1 on experiment 007, 2026-11-13).
- **A `multipolygon` feature has one or more polygons.** A layer has one kind, so
  a multipolygon layer also holds its single-polygon features, each with
  `polygonCount` 1.
- **The rings of a feature stay one flat list.** `partCount`, `partStart` and
  `part` run over all rings of all its polygons, in order. What the new kind adds
  is where each polygon starts in that list.
- **Structure is checked when the layer is built**, as now, and for the new kind:
  `polygonOffsets` is present, starts at 0, does not decrease and ends at the
  number of rings; every feature has at least one polygon and every polygon at
  least one ring; every ring is closed and has at least four points. For the
  other two kinds a `polygonOffsets` is an error.
- **Not checked, as now:** ring direction, and whether the polygons of one
  feature overlap or touch. They are the producer's responsibility; the package
  check in `tools/` reports them.
- A pure function `polygonsOf(geometry)` beside the view gives the polygons of a
  feature as lists of rings, for consumers that want them that way. It copies
  nothing.

### The site package (an addition to ADR-008, part 1)

- `layers[].geometry` may be `multipolygon`.
- In the layer file of such a layer, `geometry` is a list of polygons, each a
  list of rings: one more level of nesting than in a `polygon` layer, whose
  `geometry` stays a list of rings. Ring rules are unchanged: the first ring of a
  polygon is its outer boundary, counter-clockwise; the rest are holes,
  clockwise; a ring repeats its first point at the end.
- Validation: a multipolygon feature has at least one polygon, and each polygon
  at least one ring of at least four points, closed.
- A solids layer must be `polygon` (ADR-008, rule 6). A multipolygon layer is
  never drawn as solids.
- `tools/package.py` and `tools/check_site.py` learn the kind: the contract
  check, the ring direction check per polygon, and validity through the geometry
  library. `packageVersion` stays 1: a package that does not use the new kind is
  unchanged, and the loader of step 2b session 1 refuses a kind it does not know.

### What uses it, and what does not

| Where | Change |
|---|---|
| `kernel/store` | The kind, the input array, the two members of the view, the checks, `polygonsOf`, tests |
| `modules/io-site` | Decodes a multipolygon layer file into the three offset arrays |
| `modules/buildings` | None. It draws solids, and they are `polygon`. It refuses a layer of another kind by name |
| `modules/terrain`, `modules/render-three` | None |
| `apps/viewer` | None: it lists a layer with its kind and draws only solids |
| `tools/` | The writer and the package check, and the second site's pipeline, which writes building outlines and parcels as `multipolygon` layers |
| Steps 3 and 4 | The first consumers: a point is inside a feature when it is inside one of its polygons and outside that polygon's holes |

### The first site

Unchanged. Its `buildings` layer stays `polygon`. A layer is `multipolygon` when
its source can have several polygons under one identity, not because one feature
happens to; the first site's source has one outline per building.

## Evidence

| Item | Value | Measured or reasoned |
|---|---|---|
| Buildings of several polygons, second-site candidate | 270 of 2295 in the municipality; 163 of 1638 in the box | measured (experiment 005) |
| Most polygons in one building | 13 in the municipality, 3 in the box | measured |
| Building parts of several polygons | 0 of 10,035 | measured |
| Parcel identities carried by more than one feature | 5 in the municipality, 1 in the box | measured |
| Buildings of several polygons, first site | 0 of 1488 | measured (experiment 001: every outline is one polygon) |
| Extra memory for a multipolygon layer | one `Uint32Array` of polygons + 1 entries: at least 1802 entries, about 7 kB, for the box's 1638 buildings | reasoned |
| Existing tests of `kernel/store` that must still pass unchanged | all of them: the two existing kinds keep their arrays and their meaning | reasoned; to be shown in session 2 |
| Kernel code and tests of the change | not written; this ADR is text only | |

Documentation read: none new. The layout is the nested-list layout the store
already follows (architecture 5.4), one level deeper.

## Consequences

Easier:

- A feature of several polygons is stored as what it is, under its source
  identity. Hard rule 8 holds on the second site.
- Repeated parcel identities have a home: the pieces of one parcel become one
  multipolygon feature.
- Later consumers get polygons explicitly, with their holes attached to the right
  polygon.

Harder, or limits to know about:

- The kernel has three geometry kinds instead of two, and every consumer that
  cares about polygons, from step 3 on, must loop over `polygonCount`. A consumer
  that reads `part(0)` as "the outline" is wrong for a multipolygon; none exists
  today outside the solids, which never see one.
- `featureOffsets` means "into `polygonOffsets`" for one kind and "into
  `partOffsets`" for the other two. It is stated in the type and checked at
  build.
- A layer file of a multipolygon layer nests one level deeper, so a reader must
  know the layer's kind before it reads a geometry. The manifest gives it.
- The store still does not check that the polygons of a feature do not overlap.

To change in `docs/ARCHITECTURE.md` when this ADR is accepted:

- Section 5.2, "Geometry of one feature": three kinds; a `multipolygon` is one or
  more polygons, each with its rings; the view's `polygonCount` and
  `polygonStart`.
- Section 5.4: `polygonOffsets` in the flat layout, for multipolygon layers.
- Section 3 (package version 1): the geometry kinds of a layer.
- Section 12: ADR-009 and its status.

`docs/adr/008-site-package-version-1.md` already says where this ADR adds to it:
the geometry kinds of a layer, and "a solids layer must be `polygon`".

## Questions for the ruling

All three were answered as proposed; see the ruling at the top.

1. **`polygonCount` on every geometry, or only on the new kind?** Proposed: on
   every geometry (1 for `polygon`, 0 for `lines`), so one loop handles both
   polygon kinds. The alternative keeps the existing view untouched and makes
   consumers branch on `kind`.
2. **Should the second site's buildings layer be `multipolygon` as a whole?**
   Proposed: yes, a layer has one kind, and 1475 of its 1638 features simply have
   one polygon.
3. **Overlapping polygons within one feature**: leave to the package check, as
   proposed, or refuse in the loader?
