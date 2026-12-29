# WadiSim architecture

- **Version:** 0.19 (2026-11-25), drafted (D-077) after
  experiment 026 (step 7 session 1, the turn of D-089), accepted by direction (D-090).
  0.18 was drafted after experiment 023 (feasibility point F2) and accepted by
  direction (D-084). 0.17 was
  accepted by direction on 2026-11-24 (D-082). Changes are listed in section 14.
- **Status:** the design the code is checked against. A living document, updated
  with every step.
- **Labels used:** `[decided]` agreed, `[hypothesis]` to be confirmed or refuted by an
  experiment, `[open]` to be settled in an ADR.

This document is the reference for implementation. Code that contradicts it is either
wrong, or the document needs changing through an ADR before the code is merged.

---

## 1. Principles

1. **Truth lives in the store; the scene is derived.** Any mesh or texture can be
   deleted and regenerated without losing information.
2. **Dependencies point one way.** The app depends on modules, modules on the kernel.
   The kernel depends on nothing.
3. **The kernel is pure TypeScript.** No Three.js, no DOM, no WebGPU, so it runs and
   is tested in Node without a browser. `[decided]`
4. **Compute in double precision, render in single precision around a local origin.**
5. **The simulation does not know the scene.** It takes inputs and produces fields or
   agents; the representation draws them.
6. **Every claim has a test.** Correctness before performance, and performance
   measured, not expected.
7. **No abstraction before two use cases.**

---

## 2. Layers

Since the turn (D-089, ADR-015) the lab is the layer of simulation and its
tie to features, set in an existing engine's scene, Giro3D, by one module,
`giro3d`, and composed by one app, `viewer-giro3d`. The lab's own scene layer
(`render-three`, `terrain`, `solids`, `lines`, `water` and `apps/viewer`) is
**frozen**: kept, checked by `npm run check`, given no new work, and held as
the reference for the WebGPU path, the 1 m line and the accepted look.

```text
apps/viewer-giro3d     the tool on the existing engine (ADR-015): composes io-site,
                       flood, query, sun and giro3d, and shows the UI
apps/viewer            the lab's own viewer, frozen: composes the modules below
      │
modules/               each module is independent
  io-site              loads the site package
  render-three         implements the representation contract on Three.js
  terrain              terrain
  solids               extruded solids of any layer a package declares
                       (named `buildings` until step 2b session 2), and walls:
                       a lines layer drawn as solids of a thickness on the ground
  lines                a lines layer drawn as ribbons draped on the terrain,
                       picked by identity (ADR-013); and bodies on the draped
                       lines, such as vehicles (ADR-014)
  flood                flood simulation
  traffic              vehicles on the package's road network, behind the
                       simulation contract (ADR-014); plain TypeScript
  water                draws the water from the flood's depth and discharge
  query                simulation results per feature, a scenario's barriers
                       on a grid, the comparison of two runs (ADR-011, ADR-012)
  sun                  the sun's direction for a site, a date and an hour
                       (ADR-013); plain TypeScript
  giro3d               the adapter (ADR-015): the site drawn by Giro3D from the
                       store with every identity, picks as FeatureRefs, the lab's
                       renderer on Giro3D's context for the flood's passes and the
                       water, the lab's sun on the engine's light
      (frozen: render-three, terrain, solids, lines, water)
      │
kernel/                the four contracts + core types (pure TypeScript)
  frame   store   sim   repr

tools/                 data preparation pipeline (outside the browser); builds the site package
```

### Dependency rules

| From | May depend on | Forbidden |
|---|---|---|
| `kernel` | nothing | any rendering library, DOM, WebGPU, Node-only APIs |
| `modules/*` | `kernel` | another module directly |
| `modules/terrain`, `modules/solids`, `modules/water`, `modules/lines` | `kernel`, `modules/render-three` | any other module |
| `modules/flood` | `kernel`; `three/tsl` and `three/webgpu` for its passes (ADR-003 part 2) | `render-three` (principle 5), any other module |
| `modules/query` | `kernel` | `render-three`, any other module |
| `modules/traffic` | `kernel` | `render-three`, `flood`, `query`, any other module (ADR-014) |
| `modules/sun` | nothing (it may import `kernel`) | any module |
| `modules/giro3d` | `kernel`; `@giro3d/giro3d`, `ol`, `three`, `three/webgpu`, `three/tsl` (ADR-015) | any other module |
| `apps/*` | any module, and `kernel` directly | spatial or simulation logic inside the app; `@giro3d/giro3d`, `ol`, `proj4` (ADR-015) |
| `tools/*` | standalone | sharing code with the browser |

The modules allowed to import `render-three` are a named list (`terrain`,
`solids`, `water`, and `lines` since ADR-013), not "modules that draw". The
list changes only through an ADR.

Three.js itself is imported by `render-three` only, from `three/webgpu` and
`three/tsl` and never from bare `three` (ADR-003 part 1). `terrain` and `solids`
compute their geometry as plain arrays and ask the host in `render-three` to draw
it. `flood` is the one other module that imports Three.js, and only `three/tsl`
and `three/webgpu`: its solver is written as passes in TSL (ADR-003 part 2). It
still never imports `render-three`. What it needs from the renderer (run a pass, a
place in the frame, read a target back, which backend) is an interface that
`flood` declares, the render host satisfies by its shape, and the app wires. The
kernel does not know it. Principle 5 holds: the simulation knows the GPU, not the
meshes, the camera or the picking.

The engine has two runtime dependencies of its own: `three`, and `earcut` for
the triangulation of footprints in `solids` (D-041). The route of ADR-015 adds
three, pinned exactly: `@giro3d/giro3d` 2.0.7, `ol` 10.8.0 and `proj4` 2.23.0,
imported by `modules/giro3d` only. Giro3D declares three `^0.180.0` and runs on
the lab's 0.187.0, given it by one npm `overrides` entry; a check in
`npm run check` fails when it and the flood do not share one three or a pin
moves. Every dependency and its licence is in `docs/THIRD-PARTY.md`.

These rules are enforced by two automated checks, not by agreement alone (ADR-006):
the kernel type check (no DOM lib, no Node types) and `npm run depcheck`. They are
local commands for now and move into CI when a remote exists. "No spatial or
simulation logic in the app" cannot be checked automatically; it is a review rule.

---

## 3. Site package

The browser does not read raw source data. The pipeline in `tools/` converts it once
into a runtime-ready package, and the package is the contract between pipeline and
engine. `[decided]`

**Why:** source files are large and in analytical formats (GeoTIFF, CityJSON).
Separating preparation from runtime keeps the engine light, and makes any new site
just a new package with no code change.

```text
data/processed/<site-id>/
  site.json              the manifest
  terrain.f32            terrain heights, Float32 little-endian, no nodata, no header
  terrain-mask.u8        one byte per cell: where each height comes from
  <layer>.json           one file per layer the manifest declares, all of one encoding
```

The package is at **version 1** (ADR-008, Accepted; it replaces the fixed layers of
ADR-002, whose raster encodings stay). A package declares what it holds, so the
loader and the viewer name no layer and no column of any site (hard rule 14):

- **Layers.** The manifest lists them: name, file, geometry kind (`polygon`,
  `lines` or `multipolygon`, section 5.2), count, what the identity is in the
  source, and the columns with their kinds. In the file of a multipolygon layer a
  geometry is a list of polygons, each a list of rings.
- **Relations.** A layer may declare that its features point to features of another
  layer. In the file a reference is an identity; the loader resolves it to an index
  in a number column. A reference that does not resolve rejects the package.
- **Solids.** The manifest says which layer holds solids to draw, which two columns
  give a solid its base and its top, and, optionally, the relation through which a
  solid belongs to a feature: a pick then returns that feature. Without it the
  solid is its own feature. A package may declare none, one or several. This is
  meaning, not style: a package holds no colour.
- **Assumptions.** A value the pipeline derived from an assumption, such as a top
  from a floor count, is declared: the rule, its numbers, and a boolean column that
  marks the features it applies to. It is never presented as measured.
- A layer that nothing draws (roads, parcels) is in the store and listed by the
  viewer.

The first site as version 1 is six files and gives the same scene to the last
digit (measured, experiment 006). The second site, Paiporta, is a package of four
layers, two relations, two multipolygon layers, four assumptions and an unknown
vertical datum, and it loads, draws and picks on the same code (measured,
experiment 007).

```jsonc
// site.json, shortened (ADR-008 has every field)
{
  "packageVersion": 1,
  "siteId": "valkenburg-pilot",
  "frame": {
    "horizontalCrs": "EPSG:28992",
    "verticalDatum": "EPSG:5709",        // NAP
    "units": "metre",
    "origin": { "e": 186300, "n": 319500, "h": 0 },
    "bbox":   { "minE": 185800, "minN": 319000, "maxE": 186800, "maxN": 320000 }
  },
  "terrain": {
    "file": "…", "maskFile": "…",
    "westE": 185800, "northN": 320000, "cellSize": 0.5, "nx": 2000, "ny": 2000,
    "source": "AHN4 DTM 0.5 m",
    "fill": { "method": "…", "parameters": {} },
    "maskClasses": [ { "value": 0, "label": "measured" }, { "value": 1, "label": "…" } ]
  },
  "layers": [
    { "name": "buildings", "file": "buildings.json", "geometry": "polygon", "count": 0,
      "identity": { "source": "identificatie" },
      "columns": [ { "name": "hGround", "kind": "number", "unit": "m" } ] },
    { "name": "building_parts", "file": "building_parts.json", "geometry": "polygon", "count": 0,
      "identity": { "source": "…" },
      "columns": [ { "name": "hBase", "kind": "number" }, { "name": "hTop", "kind": "number" } ],
      "relations": [ { "name": "building", "to": "buildings" } ] }
  ],
  "solids": [ { "layer": "building_parts", "base": "hBase", "top": "hTop", "feature": "building" } ],
  "assumptions": [],
  "provenance": {
    "toolVersion": "…",
    "inputs": [ { "path": "data/raw/…", "sha256": "…" } ],
    "licensesRef": "data/LICENSES.md"
  }
}
```

A package may add fields; the loader ignores a field it does not know. The rules
below are fixed as the contract.

**Where the site is on the globe** (ADR-013). The shared
writer of a package (`tools/package.py`) adds `globe` for every site: the
latitude and longitude of the box's centre (`at`) on WGS 84 and the grid
bearing of true north there, by pyproj: the point 1 km along the geodesic of
azimuth 0, put back into the CRS (experiment 018's method; the sign checked
against PROJ's convergence). The package stays at version 1; `io-site` checks
the field when it is there and gives it out as `manifest.globe`. Both
packages were rebuilt with it: only `site.json` changed (measured).

**The terrain an engine draws** (ADR-015). The shared writer adds
`terrain-cog.tif` to every package: the package's own heights as a Cloud
Optimized GeoTIFF (512-cell tiles, DEFLATE with the floating-point predictor,
overviews by the mean), declared in `terrainCog` with the CRS's code and WKT. A
loader may ignore it; the package stays at version 1. `tools/check_site.py`
checks it against `terrain.f32` to the bit. All three packages were rebuilt
with it: only `site.json` changed and the file was added (measured,
experiment 026). The flood and the query still read `terrain.f32`.

### 3.1 Raster convention `[decided]`

One convention for every raster in a package and for every simulation grid:

- A grid is defined by the **outer edge of its north-west corner** (`westE`,
  `northN`), `cellSize`, `nx` and `ny`.
- Row 0 is the northernmost row; rows increase southward. Column 0 is the westernmost
  column; columns increase eastward. Storage is row-major.
- A value belongs to the whole cell, not to a point. Cell (row `r`, column `c`) covers
  E from `westE + c·cellSize` to `westE + (c+1)·cellSize`, and N from
  `northN − (r+1)·cellSize` to `northN − r·cellSize`. Its centre is at the half cell.
- This matches the scene mapping in section 4.2: columns run along +X and rows along
  +Z, so a grid maps to the scene with no flip.

### 3.2 Terrain is complete, and says where each height comes from `[decided]`

Rendering and simulation need a value in every cell, and the truth about where a
value comes from must survive. So the package carries both:

- **Terrain:** every cell has a height. No nodata value exists at runtime.
- **Terrain mask:** one class per cell, and the manifest declares every class with
  its label. Class 0 means, by contract, "the value is the source's own, not made
  by the pipeline"; what that is worth depends on the source, and the label says
  it. Every other class is the package's to define.

Two sources, two meanings (ADR-008):

- The first site's DTM has gaps under buildings and over water, and the pipeline
  fills them. Class 0 is "measured", class 1 is filled where the cell centre is
  inside a building part footprint, class 2 is filled elsewhere.
- The second site's terrain is published with no gaps: the publisher interpolated
  under buildings and does not say where. Class 0 is "as published", and one more
  class marks cells under a part footprint as interpolated by the publisher,
  which is reasoned, not known.

A source that is registered to points is read so that a published value becomes
the value of the cell centred on its point, and the manifest says so.

The fill method and its parameters are recorded in the manifest. In the pilot box
70.4 % of cells are measured, 19.6 % are class 1 and 10.0 % are class 2 (measured,
experiment 001).

Class 2 is not classified further. In the pilot it holds the Geul channel, many small
gaps, and at least one large gap that is neither water line nor building. A filled
cell over water is not a river bed: the DTM does not see under water, and the fill
leaves visible streaks along the banks. A water class and a bed are open for step 3
(section 7.2).

### 3.3 Buildings of the first site `[decided]`

What follows is how the first site's package describes its buildings. It is that
package's content, declared in its manifest, not a rule of the engine: the second
site has cadastral buildings whose parts carry a floor count and no height
(D-038).

- **The feature is the building:** one `identificatie`, one feature. Picking returns
  the building.
- **A building has two geometries, and they differ.** The *outline* is the registry
  footprint (3DBAG LoD 0). The *parts* are the footprints of what is modelled in 3D
  (the ground surface of each LoD 1.2 solid). In the pilot the parts cover 2.3 % less
  area than the outlines, and 396 of 1488 buildings differ (measured).
- **What is drawn is the part:** its footprint, from `hBase` to `hTop`, both taken
  from the solid's geometry. This is always a sane solid, also for buildings with
  several parts and for buildings whose published roof values are defective.
- **Published elevations are attributes of the building:** ground, roof 70th
  percentile, roof minimum and maximum, rounded to the millimetre. They are not what
  is drawn: the solid's top agrees with the published 70th percentile to 2 mm for
  only 172 of 1481 buildings, and differs by up to 8 m (measured).
- **A defective source value is written as missing, never as a number.** The rule is
  explicit: when the published roof maximum is below the published ground, the roof
  values of that building (70th percentile, minimum, maximum) are missing. The
  manifest lists the rule, the count and the identities (`buildings.sourceDefects`).
- Heights are absolute elevations on the vertical datum, never heights above ground.
- A building whose outline crosses the box edge is kept whole and flagged, not cut.
- Which geometry blocks cells in the flood grid, the outline or the parts, is
  `[open, step 3]`.

### 3.4 Roads `[decided]`

All road-like features of the source are kept, each with its class and its source
identity. The pipeline does not decide what counts as a road; consumers filter by
class (traffic takes the drivable classes, flood queries may take all). Lines are cut
at the box edge and flagged as cut.

**The road network** `[decided: ADR-014]`. A package may declare a network
built from a lines layer, as a file a loader may ignore (`network.json`; the
package stays at version 1). A node is a point of the layer where a piece ends
or that occurs more than once in the layer (compared exactly, as written); an
edge is the stretch of one piece between two nodes that follow each other,
keeping its road's identity, its piece and its points. Which values of the
layer's class column carry vehicles, and at what speed, is the site's to say:
its `config.py` declares it, the manifest's `network` entry carries the
declaration, and every edge its speed (km/h, or null). Nothing in `kernel/`,
`modules/` or `apps/` names a class or a speed. `tools/network.py` builds it
for any site; `io-site` reads it. Edges are undirected: no one-way streets, no
turns.

### 3.5 Repeatable builds `[decided]`

A package contains no build time. Provenance is the checksum of every input file plus
the tool and library versions, so the same inputs and versions give byte-identical
outputs. The version or timestamp of an input, read from the input itself, is allowed:
it is the same on every build.

---

## 4. Contract one: spatial frame (`kernel/frame`)

### 4.1 The numerical problem

The first site is in EPSG:28992 with coordinates around (186,300 , 319,600) metres.
Float32 precision at those magnitudes (computed):

| Value | Smallest step Float32 can represent |
|---|---|
| E ≈ 186,300 | 1.6 cm |
| N ≈ 319,600 | 3.1 cm |
| After the local origin, within ±1000 m | 0.06 mm |

So uploading raw coordinates to the GPU gives centimetre-level jitter when zoomed in,
and error in a simulation on a half-metre grid. The local origin is not an
optimisation; it is a requirement. `[decided]`

### 4.2 Mapping to scene coordinates

Three.js has Y as its vertical axis. The mapping is defined once in the frame and is
never repeated in any module:

```text
scene.x =  E − origin.e
scene.y =  H − origin.h
scene.z = −(N − origin.n)        // north points toward −Z
```

Fixed in ADR-001 (Accepted). It is a rotation, not a mirror: east × north is up. The
alternative (Z up) breaks the assumptions of many tools in the Three.js ecosystem. A
grid of section 3.1 lands with columns along +X and rows along +Z.

### 4.3 The contract

```ts
// kernel/frame
export interface SpatialFrame {
  readonly horizontalCrs: string;          // "EPSG:28992"
  readonly verticalDatum: string | null;   // null = unknown; allowed, and declared
  readonly origin: { e: number; n: number; h: number };   // Float64
  readonly bbox: { minE: number; minN: number; maxE: number; maxN: number };

  toLocal(e: number, n: number, h: number): Vec3;     // Float64 in, local out
  toWorld(x: number, y: number, z: number): { e: number; n: number; h: number };
}

export interface Vec3 { readonly x: number; readonly y: number; readonly z: number }
```

Beside the interface, `kernel/frame` has (ADR-001):

- `toLocal` and `toWorld` are for single points, in Float64. `Vec3` is the kernel's
  own type; the kernel never uses a renderer's vector type.
- `toLocalArray(frame, en, h, out, outOffset?)` is the one place where a coordinate
  becomes Float32: interleaved E, N pairs and heights in, x, y, z triples into an
  array the caller provides. The origin is subtracted in Float64 and nothing is
  allocated. Meshes go through it, or through `gridToLocalArray`, the same for the
  cell centres of a grid or of a window of it (ADR-001 amendment 1).
- `requireVerticalDatum(frame, operation)` is the guard of section 4.4. The mapping
  itself works with an unknown datum; an operation that needs an absolute height
  calls the guard and is refused.
- `GridSpec`, `GridField` (a grid with one typed array) and the cell functions of
  section 3.1. A cell owns its west and north edges, so a point belongs to at most
  one cell and a point on the east or south edge of a grid is outside it.
- `coarseGrid` and `blockMean`: a grid made of whole blocks of another grid's
  cells, and the mean of a field over each block (ADR-001 amendment 2). The
  terrain's render grid and the flood's coarser simulation grid both use them.
- `polygonCells(grid, rings, visit)`: the cells whose centre lies inside a
  polygon, a centre on an edge counted as the scan decides (ADR-011, option B,
  D-068). Its two uses: the flood's blocked cells and the query's link from
  cells to features, which must agree to the cell. It is the flood's scan of
  step 3 moved line for line; the flood's mask is unchanged to the last cell
  on both sites (measured, experiment 019).

Measured in experiment 002: the round trip is exact for this site, and the largest
Float32 error of a scene coordinate in the box is 0.015 mm.

### 4.4 Declared limits

- All sources of the first site share one CRS, so there is no reprojection at runtime.
  Reprojection is the job of `tools/`, not the engine.
- The projection has a small scale distortion. On a 1–2 km site it is documented, not
  corrected. At the pilot box centre the scale factor is 1.0000403: 1000 m on the grid
  is 40.3 mm more than on the ellipsoid (measured, experiment 001).
- Grid north is not true north. At the pilot box the meridian convergence is 0.35°
  (measured). This does not affect geometry, but anything that depends on true
  directions must apply it. The sun does (ADR-013): `modules/sun` turns the
  sun's true azimuth to the grid by the package's `globe`, and is within
  0.01° of JPL Horizons on both sites (measured in Node).
- If `verticalDatum` is unknown, any operation that relies on absolute height refuses
  to run instead of guessing.

### 4.5 Coordinates in an existing engine's scene `[decided: ADR-015]`

The mapping of 4.2 is the lab's own scene's, the frozen layer's. Giro3D's scene
is in the frame's coordinate system itself: x is E, y is N, z is H, the
identity, and the engine keeps Float32 precision by placing every tile and
feature at a Float64 origin of its own. The adapter's own meshes (the water,
a scenario's barriers) are made the same way, their positions computed in
Float64 from the kernel's grid and store functions, at the grid's north-west
corner or a barrier's first point. So the lab has two conventions, one per
route; whether the frame should define the engine's too is a question for
direction (experiment 026).

---

## 5. Contract two: feature store (`kernel/store`)

### 5.1 Identity

- `FeatureId`: a stable string from the source (for the first site: `identificatie`
  from BAG). Never generated from row order.
- `FeatureIndex`: a dense internal integer per layer, for performance only. It changes
  between sessions, and nothing outside the store keeps it.
- Two maps: `id → index` and `index → id`.

### 5.2 Storage

Columns, not objects (struct of arrays): a numeric column is a typed array, and a
categorical column is a dictionary plus an index array. This gives the benefit of
columnar storage without depending on Arrow, and the interface does not expose the
storage, so a later switch to Arrow does not break consumers. `[decided]`

```ts
// kernel/store
export type FeatureId = string;

export interface Layer {
  readonly name: string;                         // "buildings"
  readonly count: number;
  readonly columnNames: readonly string[];
  indexOf(id: FeatureId): number;                // −1 if absent
  idAt(index: number): FeatureId;
  column(name: string): Column;                  // the caller narrows by `kind`
  geometryAt(index: number): Geometry;           // frame coordinates, Float64
}

// Scenarios (ADR-012, Accepted; built in step 4 session 2, experiment 019)
export type ScenarioId = string;

export type Change =
  | { readonly kind: 'addLayer'; readonly layer: LayerInput }
  | { readonly kind: 'removeFeatures'; readonly layer: string; readonly ids: readonly FeatureId[] };

export interface ChangeSet {
  readonly scenario: ScenarioId;
  readonly version: number;                      // the scenario's version after it: 1 after the first
  readonly touched: readonly { layer: string; kind: Change['kind']; ids: readonly FeatureId[] }[];
}

export interface ViewLayer extends Layer {
  present(index: number): boolean;               // false for a feature the scenario removed
  readonly presentCount: number;
}

export interface StoreView {
  readonly scenario: ScenarioId | null;          // null: the base
  readonly version: number;                      // 0 for the base
  readonly layerNames: readonly string[];        // the base's, then the scenario's added layers
  layer(name: string): ViewLayer;
}

export interface Store extends StoreView {       // the store is its own base view
  readonly scenario: null;
  readonly version: 0;
  view(scenario?: ScenarioId): StoreView;
  transaction(scenario: ScenarioId, changes: readonly Change[]): ChangeSet;   // whole, or throws and changes nothing
}
```

`subscribe` is not in the contract: in step 4 a scenario changes only by being
loaded, and a result knows its version, so stale is a comparison and not an
event (ADR-012, ruling 2). It comes with live editing. The sketch's
`transaction(scenario, fn)` with a callback is replaced by the data form: a
scenario is a file, and the transaction takes the list of changes it holds.

**Columns** come in three kinds, and each declares its kind, so a consumer can tell a
flag from a number without a convention:

| Kind | Storage | Missing |
|---|---|---|
| `number` | `Float64Array` | `NaN` |
| `boolean` | `Uint8Array`, 0 or 1 | never |
| `category` | a dictionary of strings plus `Int32Array` indices | index −1 |

One question, `isPresent(index)`, covers all three. `column(name)` returns the union;
`numberColumn`, `booleanColumn` and `categoryColumn` return one kind and throw when
the column is of another. There is no unchecked generic.

**Geometry** of one feature is a view with a kind, its parts (rings or lines), and
the coordinates as E, N pairs. There are three kinds, and a layer has one:

| Kind | One feature is | Since |
|---|---|---|
| `polygon` | one polygon: its outer ring first, then its holes | step 2 |
| `lines` | one or more lines | step 2 |
| `multipolygon` | one or more polygons under one identity, each with its own holes | ADR-009, step 2b |

Every geometry answers `polygonCount` (1 for a polygon, 0 for lines) and where each
polygon starts in the list of rings, so one loop handles both polygon kinds.
`multipolygon` is the first change to a kernel contract. Its two use cases: building
outlines of the second site (163 of 1638 are several polygons), and cadastral
parcels that come in pieces. A solids layer is always `polygon`. It is two-dimensional; heights are columns. The store
checks structure when a layer is built: lengths, offsets, unique identities, closed
rings, minimum point counts. Ring direction is the producer's responsibility.

### 5.3 Scenarios `[decided: ADR-012]`

- **The base is read-only.** It is not modified after loading. The store is
  its own base view, at version 0.
- **A scenario is an ordered list of change sets on the base,** made by
  transactions. Step 4 has two kinds of change and no more: add a layer the
  base does not have (its features, columns and geometry kind), and remove
  features of a base layer by identity. Changing an attribute or a geometry of
  a base feature is left for later: step 4 has no use for it.
- **A transaction is checked and applied whole, or refused whole,** with
  nothing changed: an identity that does not exist or is removed already, a
  layer name that clashes, a layer whose arrays do not fit together, a removal
  from a layer the scenario added. Each makes a new version of its scenario.
- **A view is a snapshot of one version.** A later transaction makes a new
  view; an older one stays what it was. A result records the scenario and the
  version it came from, and is stale when the version is not the current one.
- **A view's layer keeps the base's indices.** A removed feature keeps its
  index and `present(index)` says it is not there, so a mesh whose vertices
  carry a feature index stays valid in every view, and a removed building is
  hidden by one texel of its state (section 8). Every consumer that iterates
  over a layer asks `present`.
- **The scenario's file.** A scenario names a site and its coordinates are the
  site's, so it lives beside the site's data and not in its package (D-028):
  `data/scenarios/<site-id>/<name>.json`, small and committed. It records the
  package it was written against (its `siteId` and the SHA-256 of its
  provenance inputs, one line `<sha256>  <path>` each) and is refused on
  another. An added layer is written in the package's own layer encoding with
  its declaration beside it, and is read by the package's own layer reader. A
  `barriers` declaration names which added `lines` layer holds barriers and
  which number column gives their height above the ground, as the package's
  `solids` declaration does for solids: no code names a layer.
- **A barrier** is a line with a height above the ground; on the simulation
  grid it raises the bed of every cell its line passes through (section 7.2).
- The first scenario is the second site's `street-barrier.json`: one barrier
  of 1.5 m across a street mouth (experiment 019).

### 5.4 Geometry and layers `[decided]`

- **Geometry is stored as flat arrays, not as objects per vertex:** one Float64
  coordinate array per layer, with offset arrays for rings (or lines) and for
  features, and for a multipolygon layer one more offsets array between them, for
  polygons (ADR-009). This is the nested-list layout GeoArrow uses, without
  depending on Arrow. The rings of a feature stay one flat list in every kind; on
  a `lines` geometry `polygonCount` is 0 and `polygonStart` refuses every call.
  `geometryAt(index)` returns a view into those arrays, not a copy.
- **A missing numeric value is `NaN`** in its typed array. The layer can say whether a
  value is present.
- **Layers of the first site:**

  | Layer | Identity | Geometry | Notes |
  |---|---|---|---|
  | `buildings` | `identificatie` | the outline (polygon with rings) | published attributes |
  | `building_parts` | the part id | the part footprint (polygon with rings) | `hBase`, `hTop`, and the index of its building |
  | `roads` | the OSM way id | one or more lines | class, name, flags |

  Parts are their own layer because they have their own geometry and heights. A part
  always resolves to its building, and picking returns the building.
- **Terrain is not in the store.** It is a raster field: a `GridSpec` plus typed
  arrays for heights and mask.

---

## 6. Contract three: simulation (`kernel/sim`)

```ts
// kernel/sim (ADR-010, Accepted)
export interface RunStamp {                // which run, and where in it
  readonly runId: string;
  readonly steps: number;                  // steps since the run began
  readonly time: number;                   // simulated seconds since the run began
}
export interface StepReport extends RunStamp {
  readonly stepsTaken: number;
  readonly advanced: number;               // simulated seconds this call advanced
}
export interface Reading<T> { readonly stamp: RunStamp; readonly value: T }

export interface Simulation<Inputs, Readings> {
  readonly runId: string;                  // new after reset and after setInputs
  readonly nextStep: number;               // simulated seconds the next step advances
  setInputs(inputs: Inputs): void;
  advance(steps: number): StepReport;      // on a GPU the work is issued, not waited for
  read<K extends keyof Readings>(what: K): Promise<Reading<Readings[K]>>;
  reset(): void;
  dispose(): void;
}

// How many steps a frame gets is the app's decision, through a pacer:
// a fixed count for measurements, or a ratio of simulated to real time.
export function createPacer(pace: Pace): Pacer;
```

The contract is a lifecycle and nothing else. A simulation is created by its own
module's factory, with whatever that module needs; the kernel does not know a
grid, a bed or a GPU. `GridSpec` stays in `kernel/frame`.

**The second kind** (step 6, ADR-014): the traffic, bodies on a
network on the CPU, implements the same contract as it is, made by its own
factory from the network and a population (a number of vehicles, a seed, a
window of departures); its inputs are closures, a table over simulated time.
The kernel did not change for it (experiment 021). `kind` is still not in the
contract: nothing reads it, since the app composes each simulation through its
own module. **A table that grows while two simulations run** is given by
`setInputs`, which keeps the state and gives a new run identity. The app never
lets the traffic pass the simulated time of the newest flood results it has
read, so every entry added lies in the traffic's future, and the run is the run
with the whole table given at the start (shown to the bit in Node). What the
contract does not say: each growth is a new run identity, although the run is
in effect one; the smallest change that would say it (an unchanged identity
when only a table's entries after the run's time change) is a change of this
contract and is not made.

A field reaches whoever draws it with no readback and no kernel type: the side
that draws declares what a field texture is (`render-three`), the simulation's
object satisfies it by its shape, and the app wires the two. The water is drawn
by the module `water`, which implements the representation contract.

The flood also gives out its discharge as a texture, as it gives its depth
(ADR-013, ruling 3 of step 5): the faces' discharge the last step wrote, in the
shape `render-three` declares for a flow on faces. Nothing is added to a step.

The flood's readings are `depth`, `discharge`, `volumes`, `deepest` and, since
step 4, `reached`: the largest depth of every cell and the simulated time it
first reached the arrival depth, as two `GridField`s (ADR-011). The arrival
depth is an input of the run, part of its identity like D; without it nothing
is kept and the run is what it was before step 4, to the bit. A reading's name
and type are the simulation's: the kernel did not change.

### Rules

- **The simulation clock is not the render clock.** One frame may run zero or more
  simulation steps. The simulation never reads a wall clock; the pacer does the
  arithmetic.
- **Determinism.** The same inputs give the same outputs within Float32 tolerance.
  Any randomness has a recorded seed.
- **Reading back from the GPU is expensive and asynchronous.** Cumulative outputs
  (maximum depth, arrival time) are accumulated on the GPU and read at a low rate.
- **Every run has an identity** (`runId`) that is recorded with any result derived
  from it.
- **Two simulations meet in the app, as data** (ADR-014): one's results become
  the other's inputs by feature identity; neither imports the other.
- **The pace is the app's** (D-081, experiment 022): a person chooses how fast
  the shared clock runs, from real time to as fast as it goes (the pacer's
  most steps a frame, in every frame), through the pacer as it is. A pace
  changes how many steps a frame takes, never a step: the same step holds the
  same fields at any pace (measured, flood and traffic, to the bit). With a
  flood the clock is the flood's and the traffic follows it; without one the
  traffic has its own.

---

## 7. Flood simulation (`modules/flood`)

### 7.1 Numerical formulation `[hypothesis: ADR-004]`

First candidate: the local inertial approximation of the shallow water equations
(Bates et al. 2010, with the stabilisation of de Almeida et al. 2012). Staggered grid:
depth `h` at cell centres, unit-width discharge `q` on faces.

```text
h_f  = max(η_i, η_{i+1}) − max(z_i, z_{i+1})            η = h + z

q'   = ( q − g · h_f · Δt · (η_{i+1} − η_i)/Δx )
       ───────────────────────────────────────────
       1 + g · Δt · n² · |q| / h_f^(7/3)

h'   = h + Δt · ( Σq_in − Σq_out )/Δx + R · Δt

Δt   = α · Δx / sqrt(g · h_max)                          α around 0.7
```

`z` is bed elevation, `n` is Manning's coefficient, `R` is rainfall intensity.

**The scheme as built (ADR-004, Accepted).** The update written above is the plain
form of Bates et al. It does not survive a flood run on 1 m cells (experiment 008).
The engine uses the stabilised form of de Almeida et al.: a face's discharge is
weighted with its neighbours' (θ = 0.9) before the update. Around it:

| Item | Rule |
|---|---|
| Friction (amendment 4) | the size of the discharge at a face is taken in two dimensions: \|Q\| = √(q² + p²), p the mean of the other component on the four faces round it. The face's own q alone, as written above, gives a flow across the grid too little resistance |
| Donor limit | a face takes no more than its donor cell holds in one step |
| Cell limit (amendment 1) | a cell whose outgoing faces together would take more than it holds has them multiplied by one factor |
| Clamp at zero depth | kept, and the volume it makes is reported; with the cell limit it catches only what rounding leaves |
| Dry threshold | 1 mm |
| Blocked cell | a raised bed: the highest bed of the grid plus 100 m |
| Free outflow | the edge face moves a fifth of the way to critical flow each step when the cap is D; at a higher cap, the same rate per second (amendment 2) |
| Inflow | a table of discharge over time, on a boundary segment or on a list of cells inside the grid (amendment 3). A run has four of them in all |
| Time step | fixed for a run, α = 0.7, from a depth cap given with the run; a guard stops a run that passes its cap |
| Stabiliser depth D (amendment 2) | given with the run and part of its identity. θ = 1 − (1 − θ₀) √(D / cap), θ₀ = 0.9. The cap is at least D and at most 4 D, so θ is between 0.9 and 0.95. The same at every cell size |
| Rain | released in amounts Float32 can add to the depth |
| Coarser grid | block mean of the bed; a coarse cell is blocked when half its cells or more are |

The free outflow was the cause of the instability of experiment 008: taken at once
from the edge cell's own depth, it leaves that cell less stable than an inner one
(a limit of 7.44 m at that time step, reasoned, and seen between 7.25 and 7.50 m).
Relaxed, it holds on the second site at 3,300, 3,500 and 5,000 m³/s (measured,
Float64 reference). Known limits, kept open: one cell on the wetting front changes
by up to 3.3 m in a step; the scheme has no advection term and many faces on the
second site are supercritical; a time step that follows the depth failed when
tried, so a run needs its depth cap in advance.

**The scheme's own numbers move the answer** (experiment 011, measured in the
Float64 reference on the second site's flood run, 3,200 m³/s):

| Change | Cells whose largest depth moves by more than 5 cm | Depth in the channel at the end |
|---|---|---|
| Half the time step, θ = 0.9 | 54.4 % of wet cells | 12.2 cm deeper |
| Half the time step, θ = 0.95 (the same mixing per second) | 6.3 % | 3.8 cm deeper |
| The same time step, θ = 0.95 (half the mixing) | 11.7 % | 5.1 cm shallower |

The stabiliser mixes a face's discharge with its neighbours' once a step, a
smoothing of strength (1 − θ) Δx² / (2 Δt): a smaller step, which is what a higher
depth cap gives, means more smoothing per second, slower flow and deeper water.
So the stabiliser is referred to a depth D given with the run, not to the cap
(ADR-004 amendment 2, D-060): the mixing per second is held when the cap is
raised, and the cap becomes a margin of safety. With the cap equal to D the
scheme is the published one, θ = 0.9, and every earlier result stands as D = 10 m
with a 10 m cap. Measured with the rule: a cap raised from 10 to 16 m moves
2.7 % of wet cells by more than 5 cm and the channel by 1.5 cm (experiment 013).
D is part of a run's identity, and two runs are compared only at one D. θ₀ is
not tuned against a result (D-057); on the benchmark, 0.95 in place of 0.9
moves a depth by 3 cm at most (experiment 014). The donor limit and the cell
limit are still stated per step; what they leave is a declared limit.

**Why this first:** one simple update per face, well suited to the GPU, and used in
established flood models.

**Known limits:** weak for supercritical flow and hydraulic jumps, which can occur in
a steep channel. The fallback if it fails: a finite-volume solver with a Riemann
solver (HLL), which is more expensive and more complex. The decision is made by
experiment, not in advance.

### 7.2 Buildings and boundaries

- **Buildings:** cells whose centre falls inside the footprint of a drawn solid are
  blocked (bed elevation raised). What is seen is what blocks: a solid with no
  height, such as a courtyard, blocks nothing. This answers which geometry blocks
  cells: the parts, not the registry outline. Simple and well known; its weakness
  is dependence on grid resolution.
- **Boundaries are a list of segments**, each a stretch of the grid edge with a type:
  inflow (a hydrograph distributed over its cells), free outflow, or closed. Any edge
  not covered by a segment is closed. `[hypothesis]`
- **Rain:** a uniform source over the grid.
- **A barrier** (ADR-012): every cell of the simulation grid its line passes
  through, after the block mean of the bed, has its bed raised by the barrier's
  height above the ground; a blocked cell stays blocked; where two barriers
  cross a cell, the higher counts. The cells are found by the rule the query
  reads a road with (section 9), in `modules/query`, which gives the app the
  new bed; the flood gets it as a new domain and does not know a barrier. The
  cells of such a line join by a face or a corner, and no water passes between
  two cells that meet at a corner only (reasoned). Declared limits: the
  barrier takes whole cells, its crest follows the ground, it has no width or
  strength, and it does not fail.

What the first site showed (experiment 000):

- The Geul crosses the pilot box once in and once out, but two tributaries (Hekerbeek,
  Kattebeek) also cross the edge, and the Geul runs as two arms through the centre.
  The arms are just terrain. The tributaries are extra inflow segments, zero by
  default.
- In a flood the water fills the valley floor, not only the channel, so inflow and
  outflow segments must span the floodplain at the edge, not just the channel width.
  The flood domain may need to be larger than the pilot box. `[open, step 3]`
- The DTM has no river bed: cells over water are gaps and get filled from the banks
  (section 3.2). A channel with no depth has no capacity. A bed has to be added from
  another source or by an assumed cross-section. `[open, step 3]`

### 7.3 Verification ladder

Each rung is a gate for the next:

| # | Test | Expected |
|---|---|---|
| 1 | Lake at rest over an uneven bed | No motion, `q = 0` |
| 2 | Mass conservation in a closed basin with rain | Volume = accumulated rain; relative error below an agreed bound |
| 3 | Uniform flow in a sloped channel | Depth matches Manning: `q = (1/n) · h^(5/3) · S^(1/2)` |
| 4 | GPU implementation against the reference implementation | Difference below tolerance on small grids |
| 5 | A published benchmark with known inputs (D-055) | Comparison with the published results of existing packages; the yardstick is fixed before the run |

As measured (experiments 009 and 011; tolerances fixed before each run and not
moved):

| Rung | Float64 reference | WebGPU | WebGL 2 |
|---|---|---|---|
| 1 | pass, exactly | pass, exactly | pass, exactly |
| 2 | pass: 1.2 × 10⁻¹⁵ against 10⁻⁴ | pass: 3.5 × 10⁻⁶ against 10⁻³ | pass: 4.2 × 10⁻⁶ against 10⁻³ |
| 3 | pass: 1.03 × 10⁻⁵ against 10⁻³ | depth within 1.20 × 10⁻⁵ of Manning's; **steadiness test failed** in both directions: the depth keeps moving by 3.5 µm, 7.25 and 6.5 units in the last place of the water level against 4 | the same |
| 4 | the reference itself | pass: 2.8 µm after 5,000 steps against 5 mm | the same |
| 5 | **not passed as a whole**: tests 2 and 4 pass, test 5 fails three quantities of 22 (below) | within 20 µm of the reference on all three tests, against 5 mm and 2 cm | the same |

Rung 3's failure on the GPU is carried as a known limit and does not block
(D-053): nothing the engine reports is read finer than its 1 mm dry threshold.

**Rung 5** is tests 2, 4 and 5 of the UK Environment Agency's 2D benchmark
(Néelz and Pender, 2013), run from `experiments/` as the ladder's cases are,
with no site package. The yardstick was fixed before any run (D-061): the
published values of LISFLOOD-FP 8.0's local inertial solver and of its full
first-order solver, at the tests' own cell sizes. As measured on the reference
with the scheme as it is now (experiment 016, D-065):

| Test | Judged | Outside | What it shows |
|---|---|---|---|
| 2, slow filling of depressions | 26 | 0 | the volume to the inflow's; every final level inside the range of the published full packages |
| 4, the advance of a front | 15 | 0 | peak depths within 1.2 mm of the published local inertial solver's; the front is round, as theirs |
| 5, a dam-break wave down a valley, judged by water level | 22 | 3, by 7 cm | every arrival and five of seven peaks pass on the engine's own bed. The three that fail are the bed: set up as the published run was, on its bed, the engine gives its peak levels to the millimetre |

The first run of rung 5 failed tests 4 and 5 (experiment 014), and its cause
was found before anything was changed (experiment 015): the friction term took
a face's own discharge, so a flow across the grid met too little resistance
and spread along the diagonals. Amendment 4 is the literature's form. The
published run's bed for test 5 is not in its archive; the engine is judged on
its own, the mean of the file's cells, and choosing a bed by which it passes
would be fitting to the benchmark. So rung 5 is recorded as not passed as a
whole, and step 3's gate is passed with that exception declared (D-066).

Declared differences from the published runs: they have no stabiliser, the
engine keeps θ₀ = 0.9 and its front arrives a little later for it. The
benchmark does not test what the scheme is known to be unfit for: the lab's
family did not run the momentum test or the dam break, and the test nearest to
the lab's use, rain in streets at 2 m cells, has no published data.

A real event is not a rung. The flood of 29 October 2024 on the second site
cannot be tested in a 1 km box: the official footprint covers every cell of it,
no inflow is both measured and open, and most of the water reached the box over
the ground (experiment 010). It returns as a demonstration on a larger domain,
decided with feasibility point F2.

### 7.4 Two implementations, not one `[decided]`

- **A CPU reference** in TypeScript and Float64, simple and readable, running in Node.
  Its job is testing, not performance.
- **A GPU implementation**, the same formulation in Float32.

Without the reference there is no way to tell whether an error on the GPU comes from
the formulation or from the implementation.

### 7.5 GPU path `[decided: ADR-003 part 2]`

The flood is computed as render-target passes written as node materials, on
whichever backend the renderer has (experiment 008). It is the only path that runs
the same solver on both backends with the same result (0.008 mm apart, and
0.007 mm from the Float64 reference), and on a million cells it is the faster one.
Compute nodes are not built: on the WebGL 2 backend they run without an error and
give a wrong result. The simulation grid may be coarser than the package grid: 2 m
cells under a 1 m terrain run about eight times faster, and are how the fallback
holds its line.

Measured on the primary device, second site, a million cells of 1 m, the scene
drawn at the display rate: 101.6 times real time from a rested machine, 63.5
times held for 8 minutes; 29.6 to 50.8 times after an hour of saturating load on
the fanless machine. The fallback: 25.4 times on 1 m cells, 101.6 on 2 m. Those
are of the two-pass scheme of experiment 008.

A step is now three passes: discharge, the cell limit, depth (ADR-004 amendment
1). The solver asks for 44.2 MB of GPU memory at a million cells. A step takes
39 to 50 % longer on a hidden page, and both lines of D-044 are still held on the
visible page, clean, at the 10 m cap: 63.6 times real time on WebGPU at 1 m cells
with 15 steps a frame, 25.4 times on WebGL 2 at 2 m cells with 3 (experiment 011,
D-056). The room above 15 steps a frame at 1 m is not measured. The same rule in
two passes is written in the amendment and not built.

With amendment 4 the discharge pass reads the discharge seven times where it
read it five. Both lines are held again, with no long frame: 63.6 and 25.4 times
real time (experiment 016, D-065). That run now reaches 9.33 m of its 10 m cap.

**A fourth pass with an arrival depth (ADR-011, step 4 session 2).** After the
depth pass, the largest depth and the arrival time of every cell are kept in two
RG float targets swapped each step: 16.1 MB more at a million cells, 60.3 MB in
all. On a hidden page with the host's loop stopped, on the second site at 300 s
of the bed-following run (median of five rounds of 1,024 steps, from the
committed code; in brackets, a first block of each the same day; indicative):

| Case | A step without it | With it | Added |
|---|---|---|---|
| WebGPU, 1 m | 0.265 ms | 0.385 ms | 0.120 ms, 45 % (0.119 ms, 48 %) |
| WebGL 2, 2 m | 0.160 ms | 0.253 ms | 0.093 ms, 58 % (0.075 ms, 43 %) |
| WebGL 2, 1 m | 0.624 ms | 0.970 ms | 0.345 ms, 55 % (0.183 ms, 29 %) |

The added time on WebGPU agrees with experiment 017's 0.11 ms; its share is
larger because a step on the real site is cheaper than on 017's wet grid. On
WebGL 2 two blocks differ by up to a factor of two: the hidden page's noise. On
the WebGPU line, 15 steps a frame, the pass is about 1.8 ms more a frame on a
hidden page (reasoned). On a visible page the line is held with it: at
feasibility point F2 the viewer's default page, the 1 m flood at 15 steps with
results kept and read, the roads drawn and the traffic following, held the
display rate clean at 63.54 times real time (measured, experiment 023). A run without an arrival depth has no fourth pass. A read of the two
fields with the reduction to every feature takes 6.5 ms on WebGPU at 1 m, and
8.2 and 14.9 ms on WebGL 2 at 2 m and 1 m.

The other candidates were compute nodes through Three.js and direct WebGPU; ADR-003
part 2 has the comparison.

---

## 8. Contract four: representation (`kernel/repr` + `modules/render-three`)

```ts
// kernel/repr (ADR-007, Accepted)
export interface FeatureRef { readonly layer: string; readonly id: FeatureId }

export interface PickRay {                 // scene coordinates, Float64
  readonly origin: Vec3;
  readonly direction: Vec3;                // length 1
}

export interface PickHit {                 // where a ray meets one representation
  readonly distance: number;               // along the ray, metres
  readonly position: Vec3;                 // scene coordinates
  readonly feature: FeatureRef | null;     // null: no identity, such as terrain
}

export interface PickResult {              // the answer for the whole scene
  readonly feature: FeatureRef | null;
  readonly position: WorldPoint;           // frame coordinates, through frame.toWorld
  readonly distance: number;
}

export interface Representation {
  build(view: StoreView, frame: SpatialFrame): Promise<void>;   // the store is its own base view
  pick(ray: PickRay): PickHit | null;      // null: the ray does not meet it, or meets only what it hides
  apply(changes: ChangeSet): void;         // a scenario's changes, with no rebuild (ADR-012)
  dispose(): void;
}
```

`apply` takes what a representation can draw without a rebuild. A removal is a
state: the solids hide a removed feature through one texel of its feature
state, and a pick passes over it. A change of a solid's geometry or height
would still be a rebuild; step 4 has none. A layer a scenario adds is drawn by
a representation of its own, built when the scenario is loaded: the barriers
are walls (section 8.1). Representations of data outside the store (terrain,
water) take a change and do nothing. `apply` goes forward only: going back to
the base view is a rebuild, which the viewer of step 4 does not need.

No renderer type appears in the contract. `pickNearest(representations, ray, frame)`
asks every representation and returns the nearest hit, so terrain hides a building
behind it, and two modules that do not know each other are picked through one
kernel function. A representation of data outside the store, such as terrain,
receives that data when it is created and ignores the store.

### 8.0 Which renderer `[decided: ADR-003 part 1]`

The scene is drawn by `WebGPURenderer` (from `three/webgpu`). Its WebGPU backend is
the main path and its own WebGL 2 backend is the fallback, from one code base.

- Every custom material is a node material written in TSL. `ShaderMaterial`,
  `RawShaderMaterial` and `onBeforeCompile` are not used: that renderer does not
  support them (Three.js manual, "WebGPURenderer").
- The app does not choose a backend. It can ask which one it got, and force the
  fallback for tests.
- Both backends are first-class: every gate check that reads pixels or the state
  texture runs on both, and frame time is measured on both.
- The renderer starts asynchronously. The host owns the start, the loop and the
  frame statistics.
- The manual calls this renderer "still in an experimental state". The version of
  `three` is pinned, Three.js is imported by one module, and experiment 003 is kept
  so its checks can be run again on an upgrade.

Measured in experiment 003: one node material runs unchanged on both backends with
identical pixels. Part 2 of ADR-003, the compute path, is decided in section 7.5.

### 8.1 Solids

The module draws the solids a package declares (section 3): any polygon layer with
a base and a top column. Buildings are the first use, and the text below speaks of
them. A solid whose top equals its base is valid and is not drawn.

Footprints are triangulated by `earcut`. The lab's own triangulation broke on 9 of
342 footprints with holes on the second site and was replaced, not patched
(experiment 007). Every solid's roof area is checked against its footprint area;
a solid that fails is left out and counted, like one with no height.

- One merged mesh per chunk of the site, not one mesh per building. The pilot is one
  chunk: its 1492 parts are a few tens of thousands of triangles.
- What is meshed is the part, from `hBase` to `hTop` (section 3.3).
- Every vertex carries `featureIndex` as an attribute. It is the index of the
  building, not of the part, so picking and state are per building.
- **Feature state lives in a data texture** indexed by `featureIndex`: colour,
  selection, flood depth. Changing a building's state is writing one texel, with no
  geometry rebuild.
- `featureIndex` is an integer attribute: it is an identifier, not a quantity. The
  texture is two-dimensional, and feature `i` is the texel at (`i mod width`,
  `i div width`), so the count is not limited by the width of one row.
- Callers set state per feature and never touch the texture. The whole texture is
  uploaded once per frame in which anything changed, however many texels (4 bytes
  per feature: 6 kB for the pilot, 400 kB for 100,000 features). A partial upload
  can be added behind the same interface when a site is large enough to need it.
- Changing the geometry itself (height, shape) rebuilds only the affected chunk.
- **A feature can be hidden** through the alpha of its texel, which the look
  discards below one half, as the water's look discards what is under its
  minimum; a pick asks the hit triangles nearest first and passes over a hidden
  feature (ADR-012, section 4).
- **A feature can have a colour of its own,** which a selection replaces and
  gives back: how a building shows its class of largest depth (section 9).
- **Walls:** `solids` also draws a `lines` layer as solids standing on the
  ground, each line a wall of its feature's height above the ground: the
  ground under a point is the terrain's cell that holds it. With a width
  (ADR-013) each segment is a box of that thickness, reaching a foot under the
  ground; with none, a vertical quad drawn on both faces. A pick returns the
  line's feature. It is how a scenario's barriers are drawn: 0.5 m thick in
  the viewer.

### 8.2 Picking `[decided: ADR-005, deferred]`

The host turns a pointer position into a ray. The ray is asked of every
representation and the nearest hit wins (section 8). Inside the buildings
representation: a ray against the merged mesh, then `featureIndex` from the hit
triangle, then `idAt(index)`. The result is always a `FeatureId`, never a mesh, and
it is the nearest surface: where two buildings overlap in plan, the higher one is
returned; a feature a scenario removed is passed over.

One pick takes 2 to 3 ms on the first site (38,814 solids triangles) and 6 ms on
the second (166,638), with no acceleration (measured, experiments 004 and 007).
That fits a click. ADR-005 is accepted as deferred (D-068): a walk of the
height grid with one box a part gives the same hits 59 to 69 times faster on
the second site (measured in Node, experiment 017), and it is built the first
time something picks on every frame, such as a barrier drawn with the pointer.
Step 4 picks on clicks only.

A `lines` layer is drawn by `modules/lines` (ADR-013): ribbons draped on the
terrain's render field, each vertex carrying its feature's index, so a click
on a road returns the road by identity. A road is also found at the cell the
query reads it in, by a click on the terrain, and in the panel's list.

### 8.3 Terrain and water

- Terrain is a height grid split into chunks, at a render resolution that may be
  coarser than the simulation resolution. A coarser grid is the block mean of the
  package grid, which keeps "a value belongs to the whole cell" true. Vertices sit at
  cell centres, and chunks share their edge vertices so there are no cracks.
- For the pilot the factor is 2: 1 m cells, about 2 million triangles in 64 chunks,
  chosen by the measurement with the display cap off (experiment 004).
- For any site the factor comes from a rule (ADR-008, part 2): the smallest common
  divisor of the grid's two dimensions that gives a render cell of at least 1 m and
  at most 2,500,000 triangles. The two numbers are choices about drawing on the
  lab's devices, held by the app. The budget is reasoned from the two measured
  points of experiment 004. A grid whose dimensions share no useful divisor is not
  handled; the pipeline keeps box sizes divisible.
- Water is a surface on the simulation grid, drawn by the module `water`; it takes
  its level from the flood's depth texture, with no readback, and is hidden below a
  minimum depth. Its mesh may be coarser than the field (ADR-013): with a step
  of 2 (W2 of D-075), a vertex at the centre of every second cell each way and
  the last row and column, each on its own cell's bed and reading its own
  cell's depth, not a mean. It hands its look its bed and the flow.
- The terrain may take an image laid on it by world position over a box, such
  as an aerial photograph (ADR-013); it is not in the package.
- Rendering reads the latest available state and does not wait for the simulation.
- **Bodies** (ADR-014): `lines` draws a box for each body of a
  simulation (a vehicle) on the ground under it by the drape's own rule, turned
  along its heading, hidden or coloured by a kind. `render-three`'s mesh handle
  takes new positions for the same vertices (`setPositions`). The bodies
  receive shadows and cast none; they are not picked.

### 8.4 The look `[decided: ADR-013; built in step 5 session 1]`

Feasibility point FV measured the visuals in a throwaway (experiment 018, D-069
to D-077): by D-069's yardstick the plain form is red on the primary device;
form R with W2 held the frame with the flood at 1 m and 63.61 times real time,
and the owner accepts its look. ADR-013 puts it in the engine:

- **The host owns the look.** `setLook(settings)` sets lights, materials,
  shadows, sky, haze and passes to a level, each with the one before: 0, the
  host before step 5; 1, a sun at its place, light from a sky model (an
  environment map of three's `SkyMesh`), PBR materials, ACES tone mapping,
  TRAA in a render pipeline; 2, one shadow map fitted to the meshes that cast;
  3, GTAO from a pre-pass; 4, the sky drawn, haze and the water's material. An
  upscale makes form R: the scene at half the canvas each way, TAAU and
  sharpening, GTAO at a quarter, shadows drawn once per sun. The numbers are
  a settings object the app holds, experiment 018's (`apps/viewer/src/looks.ts`).
- **The sun** is given by `setSun(toward)` in frame terms, from `modules/sun`
  and the package's `globe`; without them the host keeps its fixed sun and the
  viewer says so. Under the horizon the sun light is off.
- **The water at level 4** is experiment 018's: colour by depth, the sky's
  reflection, a normal from the slope of the water level, ripples on the
  shading normal only; the ripples move along the simulated flow (the
  discharge, in the shape `FaceFlowTexture` the host declares) and are as
  strong as it is fast. Where the water is and how deep is the same at every
  level.
- **The water has two forms** `[decided: ADR-013 amendment 1]`, a
  setting of the look (`water.form`); since F2 the viewer opens in the
  second without its marks, the owner's choice (D-083), and the first stays
  offered. The second, from what the engine has at
  the surface and with no pass or asset, adds four parts, each of which can
  be left out: the ground through shallow water (blended as premultiplied
  light; the water then leaves level 3's pre-pass), the sky's environment
  reflected at its own strength with the faded ripples as roughness, foam
  where the water is fast and at the front, and a second pattern drawn to
  kilometres. Where the water is and how deep is the first form's (measured:
  picks and the flood's fields identical to the bit in both forms, both
  backends; experiment 022). Its cost on a hidden page: about 0.2 to 0.3 ms
  with the flood stepping; each part's below what a hidden block resolves.
- **What a look does not change** (measured, experiment 020, hidden page):
  under L0, L4, R and R with W2, every pick of experiment 007's rays, the
  terrain's control points and points on the roads, and the flood's depth,
  largest depth and arrival after 3,000 steps, are identical to the bit on
  both sites and both backends.
- **Its frame on a hidden page** (indicative, experiment 020; the browser's
  cap off): R with W2 with the 1 m flood at 15 steps, 22.3 ms, 48 times real
  time on WebGPU; L4 the same, 33.8 ms. **On a visible page** (measured,
  experiment 023, feasibility point F2, D-083's yardstick): R with W2 and the
  owner's water, the 1 m flood at 15 steps with results kept and read, roads
  and the traffic, held the display rate along experiment 018's orbit, clean
  at 63.54 times real time (green). With the cap off its median frame was
  11.9 and 12.5 ms; with the scenario's flood and traffic stepping too, 17.4
  and 18.9 ms, over the line of 16.0 ms.

### 8.5 On the existing engine `[decided: ADR-015; built in step 7 session 1]`

On the route of the turn, the representation is the engine's: Giro3D draws
the terrain from the package's COG, the drawn solids of the store extruded
from base to top with their feature's identity (one `FeatureCollection` a
solids declaration, one level), and every lines layer draped by a
`ColorLayer`. A click is `Instance.pickObjectsAt` over the solids, the
barriers and the map, nearest first, with the map's vector features under the
point: the adapter gives the app a `FeatureRef` and a point of the frame. A
feature's colour is a shared style per class, restyled only for the features
that changed. The adapter's drawn solids are the frozen module's less its area
check, which leaves out nothing on either site (measured). The flood runs on a
`WebGPURenderer` forced to WebGL 2 on Giro3D's own context; its water is drawn
by that renderer into Giro3D's framebuffer after Giro3D has drawn, with
Giro3D's camera and depth, from the flood's texture with nothing read back
(the depth drawn equal to the flood's own in every cell, both sites, measured).
The grid: 2 m on the pilot, 5 m on the domain, by the app's rule. The look is
Giro3D's plain one, lit by the lab's sun. The pilot's tables equal experiment
019's and the domain's equal experiment 025's in every feature (experiment 026).

---

## 9. Query (`modules/query`) `[decided: ADR-011; built in step 4 session 2]`

Turns a simulation's fields into results on features, by identity. It imports
the kernel only: the app gives it the view, the solids drawn in it (from
`solids`, with their features), the simulation grid and the blocked cells the
flood ran with, and the run's readings. Built and checked in experiment 019.

### 9.1 What is kept of a run

The largest depth of every cell and the simulated time it first reached the
**arrival depth, 0.10 m** (D-068), after every step: a fourth pass on the GPU,
a loop on the reference (sections 6 and 7.5). Read at a low rate: at the end of
a run, when it is paused, when a feature is picked, and while it runs at most
once a second. The other depths a person asks about, such as a road under
0.3 m of water, are applied to the largest depth when the table is made.

### 9.2 Which cells are a feature's

- **Buildings** are the features of a solids declaration; **lines** the
  features of every `lines` layer of the view, a scenario's barriers included.
  No layer is named in code.
- A cell is a building's when its centre lies inside the footprint of one of
  its drawn solids (`polygonCells`, the flood's rule); a cell two buildings
  hold is both buildings'. On a coarser grid, a cell the flood blocked is held
  by every building that holds one of its fine cells.
- **A building is read in the open cells that share a face with its blocked
  cells,** a cell next to two buildings in both rings. Blocked cells and no
  such cell: "enclosed", no reading. No blocked cell (its solids left out, or
  too small to hold a centre): read in the open cells its own outline passes
  through, "read in its outline"; with none, "no cell".
- **A line is read in every open cell it passes through,** with its length in
  each; a piece on a cell edge goes to the cell whose west or north edge it is.
  Its length in blocked cells is "under solids", off the grid "outside"; a line
  with no length read has the status of where its length is, or "no cell".
- The link is built once per view, grid and drawn solids, at the start of a
  run, which is a start-up moment (D-068): 110 ms on the second site at 1 m and
  324 ms on the first at 0.5 m (measured, Node, median of three, experiment 019). A barrier
  does not change it except by adding its own line.

### 9.3 What a feature gets

```ts
// modules/query (built)
interface FeatureResult {
  layer: string; id: FeatureId;
  status: 'read' | 'read in its outline' | 'enclosed' | 'under solids' | 'outside the grid' | 'no cell';
  largestDepth: number | null;   // m: the largest over its cells
  arrival: number | null;        // s: the earliest over its cells; null: not reached
  arrivalMarked: boolean;        // the largest depth is within 1 cm of the arrival depth (D-078)
  cells: number; cellsReached: number;
  length?: { read: number; underSolids: number; outside: number; underWater: number };   // lines, m
}
interface RunRecord {            // what made the run, so that it can be found again
  runId: string;                 // the simulation's, for this session
  identity: string;              // SHA-256 of all below but the stamp: the same run made again has the same identity
  solver: 'reference' | 'gpu-webgpu' | 'gpu-webgl2';
  package: { siteId: string; inputsSha256: string };
  inputsSha256: string;          // the run's inputs as canonical JSON
  scenario: { id: ScenarioId; version: number } | null;
  grid: GridSpec; stabiliserDepth: number; depthCap: number; arrivalDepth: number;
  stamp: RunStamp;               // steps and simulated time the fields were read at
}
interface ResultTable { run: RunRecord; question: { underWaterDepth: number }; features: FeatureResult[] }
```

A building's largest depth is declared for what it is: the largest depth in
the open cells beside its walls over the run, at the grid's cell size; not the
depth at its door or inside it.

**Fresh or stale is asked, not stored:** a table is stale when its run is not
the simulation's current one (a reset, new inputs), when its scenario's
version is not the current one, or when the package is another; the viewer
shows a stale table marked stale, with the reason. No old result is shown as
current.

### 9.4 Two runs compared (ADR-012, section 3)

Run A on the base view, run B on the scenario's: the same inputs, grid, solver
and simulated time; only the domain differs. The comparison is refused unless
the two records differ in the scenario alone and were read at the same step.
It is a table by `FeatureId` over the features in both views: the change of
largest depth, of arrival and of a line's length under water; whether each run
reached the arrival depth; features in one view only (a removed building, a
barrier) apart. A change of largest depth under 5 cm is reported and not read
as the scenario's effect: a small change moves a wetting front far from it.

### 9.5 How it is shown

A building takes a plain colour for its class of largest depth (dry; under
0.1 m; 0.1 to 0.3 m; 0.3 to 1 m; over 1 m; grey for no reading); a road, drawn
since step 5, takes the same classes, and road grey when dry. The colours
follow the run whose water is shown. A clicked building, barrier or road shows
its result in each run, side by side, with the change, in words a person
reads; an arrival within 1 cm of the arrival depth is marked uncertain
(D-078). The viewer says on the screen which run's water it shows (D-078).
Nothing of a site is written in the app: the sites are those the dev server
finds, the flood comes from the site's run file (`data/runs/<site-id>/`), the
layers from the package's and the scenario's declarations.

### 9.6 The independent check of the gate

A calculation in Python with shapely (`experiments/019-coupling/check.py`),
written from ADR-011's text and not from the query's code, from the package's
files, the scenario's file and the fields the query read, compared by D-068's
tolerance. On the second site, base and scenario, on WebGPU at 1 m and on
WebGL 2 at 2 m, and on the first site on a made-up field at 0.5 m and 1 m:
every feature and status the same, largest depth and arrival equal to the last
bit, lengths within 10⁻⁹ m (measured, experiment 019).

---

## 10. Concurrency and frame budget

| Where | Responsibility |
|---|---|
| Main thread | Rendering, orchestration, UI |
| Workers | Decoding the site package, the reference implementation, CPU query computations |
| GPU | Simulation and rendering |

- The budget at 60 frames per second is 16.6 ms for the whole frame. The simulation's
  share is a number set by measurement in step 3.
- While the scene is interactive, no operation on the main thread takes longer than
  one frame. Anything longer goes to a worker.
- Start-up is different: nothing is interactive yet. Loading the pilot package holds
  the main thread for 18.9 ms at the median (measured, experiment 002), which is
  accepted. Building the meshes needs no worker either: the longest block is 21 ms,
  at start-up only (measured, experiment 004).
- The renderer starts asynchronously; nothing is drawn or computed before the host
  has initialised it (section 8.0).

---

## 11. Testing

| Level | Tool | Covers |
|---|---|---|
| Unit | Vitest in a Node environment (ADR-006) | the whole kernel, and the flood reference implementation |
| Numerical verification | the same runner | rungs 1–4 of the verification ladder |
| Integration | Chrome for Testing at a pinned version, in a window, driven by a script (ADR-006 amendment 2) | package loading, picking, control points and frame time on both backends; later, GPU against reference |
| Gate | a report in `experiments/` | the gate of each step |

The principle is fixed: the kernel is tested without a browser. `npm run check` runs
the type check, the tests and the dependency check together.

Measurements on the owner's machine have limits (D-047): a visible-page block is at
most 10 minutes, enforced by the script; a session at most 20 minutes; blocks are
batched at the end and start on the owner's word; only frame-time numbers use a
visible page; a block measures a fixed list, not a search. A speed number is taken
after three minutes of rest, over one run of three minutes. A run is clean when
its median is the display interval, at most 0.1 % of frames are longer than 1.5
medians, and none is longer than 100 ms.

A run records what made it: the Node or browser version, the platform, the commit
and its options (D-058). The same reference run twice on one Node is equal to the
last bit; the lab's commands refuse a Node whose major version is not the pinned
one.

A gate number from the browser comes from a visible page: the screen unlocked and
the window in front. A hidden page gives no frame times, and picks about twice as
slow (measured, experiment 004). Gate numbers are confirmed once on the installed
Chrome, since the pinned build is not the one users update to.

---

## 12. Architecture decision records (ADR)

`docs/DECISIONS.md` is for project-level and direction decisions. `docs/adr/` is for
technical decisions, one file each.

| ADR | Subject | Settled in |
|---|---|---|
| 001 | Axis convention and local origin | Accepted, 2026-11-12, with amendments 1 and 2 (grid helpers in `kernel/frame`; amendment 2 accepted 2026-11-14, D-053) |
| 002 | Site package file names and encodings | Accepted with amendments, 2026-11-12 |
| 003 | Part 1: which renderer draws the scene. Part 2: the compute path | Part 1 accepted, 2026-11-12 (D-033). Part 2 accepted, 2026-11-13 (D-046) |
| 004 | Flood numerical formulation | Accepted, 2026-11-14 (D-048), without its exact-arithmetic proposal. Amendment 1, the cell limit, accepted 2026-11-14 (D-053). Amendment 2, the stabiliser referred to a depth given with the run, accepted and built 2026-11-18 (D-060). Amendment 3, a source inside the grid, accepted 2026-11-18 (D-062). Amendment 4, the friction term in two dimensions, accepted and built 2026-11-18 (D-064). Rungs 1, 2 and 4 pass; rung 5 is not passed as a whole (D-065, D-066) |
| 010 | The simulation contract for step 3 (`kernel/sim`), and how a field is drawn | Accepted, 2026-11-14 (D-049) |
| 005 | Picking strategy | Accepted as deferred, 2026-11-19 (D-068): a walk of a grid with one box a part, 59 to 69 times faster on experiment 017's measurements; built the first time something picks on every frame. Not built: step 4 picks on clicks only |
| 006 | Tooling: package manager, testing, dependency check, the environment inside the folder | Accepted, 2026-11-12, with amendments 1, 2 and 3 (a run records what made it; Node 24; accepted 2026-11-18, D-059) |
| 007 | The representation contract for step 2 | Accepted, 2026-11-13 (D-035) |
| 008 | Site package version 1: declared layers, columns, relations and solids; the terrain render rule | Accepted, 2026-11-13 (D-037) |
| 009 | A third geometry kind in the kernel: `multipolygon` | Accepted, 2026-11-13 (D-039); built in step 2b session 2 |
| 011 | Results per feature: the largest depth and the arrival time of a building and a road, and where they are read | Accepted, 2026-11-19 (D-068); built in step 4 session 2 (experiment 019), with `polygonCells` in `kernel/frame` (option B). The rule of the cells a line passes through stays in `modules/query`, used for roads and for barriers (a default of execution, for review) |
| 012 | A scenario: a barrier, the store's view of a scenario, a change set and a transaction | Accepted, 2026-11-19 (D-068); built in step 4 session 2 (experiment 019): `view`, versions, `ChangeSet`, `transaction` in its data form, `build(view)` and `apply(changes)`; no `subscribe` |
| 014 | A second kind of simulation: the road network in the package, the traffic through `kernel/sim`, bodies drawn by `lines`, one simulation's results reaching another in the app | Accepted as built, 2026-11-24 (D-081); written and built in step 6 session 1 (experiment 021), as its brief ruled |
| 015 | The turn: the lab's simulation in an existing engine's scene (Giro3D); the adapter `modules/giro3d` and its line in the rules; the frozen layer; the terrain's COG in the package; the engine's coordinates; the standing risk of Giro3D on an undeclared three and its guard | Accepted as built, 2026-11-25 (D-090); written and built in step 7 session 1 (experiment 026), as its brief ruled |
| 013 | The look in the engine: the host's levels and form R, the sun from the package's `globe` (`modules/sun`), the flood's discharge as a texture, the water's mesh step, an image on the terrain, `modules/lines`, walls with a thickness | Accepted as built, 2026-11-23 (D-079); written and built in step 5 session 1 (experiment 020), as its brief ruled. Amendment 1, the water's second form: accepted as built (D-082), written and built in the session before F2 (experiment 022) |

---

## 13. Architectural risks

| Risk | Impact | Handling |
|---|---|---|
| WebGPU interfaces in Three.js change; the renderer is labelled experimental | Rewrite of the materials and of the flood module | The version is pinned; Three.js is imported by one module; experiment 003 is kept to run again on an upgrade; ADR-003 |
| The fallback backend costs about twice the frame of the WebGPU backend, and was measured only on a machine that has WebGPU | A weak device misses the frame budget | Both backends are measured at every gate; a second, weaker device is open question 1 |
| Everything is proven on two sites, both European, both about 1 km² | An assumption shared by the two hides in the frame, the store or the package | Step 2b found ten things the second site forced, one in the kernel (experiment 007). A third site, or a larger one, will find more; none is planned before step 6 |
| Picking time grows with the solids mesh: 6 ms on 167,000 triangles | A site of a city's size cannot be picked in a frame; a barrier drawn with the pointer picks on every frame | ADR-005, accepted as deferred: built the first time something picks on every frame. Step 4 picks on clicks only |
| The inertial formulation fails on steep slopes | Wrong results in the channel | The verification ladder; HLL fallback defined. On the second site the channel's mean flow has a Froude number of 0.6 to 0.95 and single cells go far over 1 (experiment 011). The benchmark's tests of slow and of spreading water pass; its valley test passes its arrivals and five of seven peak levels (experiment 016). The family's unfit cases, the momentum test and the dam break, are not tested |
| The second site's flood results made before amendment 4 are of the old friction term: the flood is now a third wider and 0.1 to 0.2 m deeper | A number or a picture quoted from experiments 008 to 013 is not the engine's | D-065: those numbers are not quoted as the engine's; what a decision rests on is measured again (the lines, the channel's overtopping, done; the stabiliser's evidence, step 4) |
| The 3,200 m³/s flood reaches 9.33 m of its 10 m cap | A larger flood needs a higher cap, a smaller time step, and falls under 60 times real time at 1 m cells | The cap may rise to 4 D without moving the answer (amendment 2); 2 m simulation cells; the two-pass form |
| The flood's result moves with the scheme's own numbers: 5 to 12 cm of depth and up to a sixth of the wet cells for a factor of two in the stabiliser's mixing | A result quoted without its uncertainty; two runs that differ only by their depth cap disagree | Section 7.1: the stabiliser is referred to a depth given with the run (ADR-004 amendment 2), so a higher cap moves 2.7 % of wet cells where it moved 54 %; θ₀ is not tuned; the benchmark is run with a second θ₀ beside it |
| A step is three passes, and the WebGPU line at 1 m is held with unmeasured room | A weaker machine, or a higher depth cap, falls under 60 times real time | The two-pass form is written and not built; 2 m simulation cells under a 1 m terrain run about eight times faster (experiment 008) |
| GPU readback chokes the frame | Stutter | Cumulative outputs, low-rate reads: results per feature are read at most once a second while a run goes; a read of both runs' results at 1 m took 222 ms on a hidden page with the scene drawn between (WebGPU, indicative) and 6.5 ms for one run with nothing drawn: on a visible page with the cap on, the judged run of F2 had no frame over 83.2 ms with reads once a second; with the cap off a case that reads results had single frames of 109 to 332 ms (measured, experiment 023) |
| The fourth pass costs a step's time | The WebGPU line of D-044 (60 times real time at 1 m) is not held with results per feature kept | Measured at feasibility point F2 on a visible page: held, clean at 63.54 times real time with results kept and read, roads and traffic (experiment 023). Without an arrival depth a run is what it was |
| A comparison is two runs | A scenario doubles the GPU's work while both run | The two runs take the same steps in every frame. On a visible page with the cap off, the page with the scenario's flood stepping took 17.4 and 18.9 ms a frame, over the line of 16.0 ms (experiment 023); by D-083 the viewer is to stop stepping the scenario's flood until a person asks for it, in a later session |
| A result per feature is at the grid's cell size | A small building, a building left out, a narrow road: a value that is not what a person thinks it is | The statuses say how a feature was read ("read in its outline", "enclosed", "under solids"); a building's value is declared as its walls' water at the cell size, not the depth at its door |
| A small change moves a wetting front far from it | A difference of a few centimetres read as a barrier's effect | The comparison reports a change under 5 cm and does not read it as the scenario's effect (ADR-012) |
| `apply` goes forward only | Back from a scenario to the base view on screen is a rebuild | Both runs step together; the viewer of step 5 shows either run's water and hides the barrier's walls with the scenario off, and both runs' results side by side. A feature a scenario removes stays hidden with the scenario off: no scenario of the lab removes one yet |
| The cells a line passes through are found in `modules/query` | A third consumer of the line rule has to ask the query, or copy it | A default (ADR-011, section 4 left it open): one copy, two uses in one module. The traffic did not need it: it reads a road's arrival from the query's table, by identity (experiment 021). It moves to `kernel/frame` when a use outside the query needs it |
| The visuals hold the frame only in form R with W2 on the primary device | A weaker device, or the plain form, misses the frame with the flood | D-077: the lab goes on in form R with W2; the plain form is out on this device; a weaker device is open question 1 and a condition that ends or turns the work |
| The look in the engine holds its frame on one device | A weaker device misses the frame with the flood | Measured at feasibility point F2 on a visible page: R with W2 with the flood at 1 m and 15 steps, results, roads and traffic, clean at 63.54 times real time (experiment 023). A weaker device is open question 1 |
| A change of look, and of the sun's hour, builds shaders or an environment map | A pause of up to 5.5 s at a change of look on a hidden page; the cost of the environment map at each step of the hour is not measured | A start-up moment, not a frame of the loop; measured when it matters |
| A kernel contract turns out wrong in step 6 | Rewrite | Tested in step 6 session 1 (experiment 021): the traffic entered with no change in `kernel/`. One thing the contract does not say: a table that grows in a run's future mints a new run identity at each growth (section 6) |
| The traffic runs behind the water | A road closes on screen a little after the water reaches it | The traffic is held at the time of the newest results read (once a second while the flood runs), so that no closure is learnt late; about one reading behind |
| The water's second form is not in the pre-pass | While the camera moves, the temporal passes reproject it by the ground's depth, which can smear deep water; ambient occlusion on it is the ground's | A still picture is not affected; whether it shows while moving is for the owner's eye at F2 (ADR-013 amendment 1). The second form without its marks is the viewer's default since F2 (D-083); the first is unchanged and offered |
| The traffic is thin | A count of vehicles standing read as a forecast | Declared limits: one trip a vehicle, the quickest way, no queues or following, whole roads closed at their first arrival, standing final (ADR-014) |
| The site package grows when scaling to a city | Slow loading | Chunking and streaming, deferred until after step 6. On the engine's route the terrain is read by tiles and levels from the COG; the layers' JSON is still read whole (1.37 GB of heap at load over 24 km², experiment 025) |
| Giro3D 2.0.7 runs on a three it does not declare (`^0.180.0`; the lab's is 0.187.0), and the flood shares its context through an option three documents in its source only (D-088) | An upgrade of either breaks the route; the route ends if the tie cannot be kept (D-089) | ADR-015: exact pins, one `overrides` entry, a check in `npm run check` (one three, the pins), a run-time refusal in the adapter; on an upgrade the pins move by hand and experiment 026's blocks run again. Signs so far: Giro3D's `THREE.Clock` deprecation warning; nothing failed |
| At 5 m a building's cells are its neighbours' too | A building's value read as its own when it is its street's | Measured (experiment 026): of the domain's read buildings, 38.1 % share every read cell with a neighbour (1.4 % at 2 m, 0.1 % at 1 m). The panel does not say so yet (a question for direction) |
| Two coordinate conventions, one per route (section 4.5) | A position passed between the routes in the wrong one | The adapter passes frame coordinates only; the frozen layer keeps ADR-001's mapping. A question for direction |
| Terrain and buildings come from different survey years (AHN4 terrain, mostly AHN5 buildings) | Buildings float or sink against the terrain; buildings that did not exist at the flood | Measured in experiment 001: median −0.035 m, 93.5 % within 0.25 m, 39 of 1487 over 1 m. Not material; D-021 stands. Step 2 shows the outliers. 13 buildings built in 2021 or later are a scenario matter (step 4) |
| The DTM has no river bed | The channel carries no water in the simulation | Open for step 3 (section 7.2) |
| Filled terrain has artefacts: streaks along the river banks and under large buildings | The river looks wrong when drawn | Under buildings it is hidden. For water, a water class in the mask and a water surface; open, step 3 or step 5 |

---

## 14. Changes

### 0.19 (2026-11-25), after experiment 026 (step 7 session 1); drafted (D-077), accepted by direction (D-090)

- Section 2: the turn (D-089); the adapter `giro3d` and the app
  `viewer-giro3d`; the frozen layer; the rule's new lines; the route's
  dependencies (ADR-015).
- Section 3: the optional `terrainCog`.
- Section 4.5, new: coordinates in the engine's scene.
- Section 8.5, new: the representation on the existing engine.
- Sections 12 and 13: ADR-015; three risks added, one restated.

### 0.18 (2026-11-24), after experiment 023 (feasibility point F2); drafted (D-077), accepted by direction (D-084)

- Section 7.5: the WebGPU line is held on a visible page with the fourth pass.
- Section 8.4: the viewer's default water is the second form without its
  marks (D-083); the look's frame on a visible page (F2).
- Section 13: five risks restated with F2's measurements: the readback, the
  fourth pass, a comparison's two runs, the look's frame, the second form's
  default.

### 0.17 (2026-11-24), after experiment 022; drafted (D-077), accepted by direction (D-082)

- Section 6: the pace of the shared clock is the app's, through the pacer.
- Section 8.4: the water's two forms (ADR-013 amendment 1).
- Sections 12 and 13: ADR-013 amendment 1; the second form outside the
  pre-pass as a risk.

### 0.16 (2026-11-24), after experiment 021; drafted (D-077), accepted by direction (D-081)

- Section 2: the module `traffic` (kernel only); `lines` draws bodies too.
- Section 3.4: the package's optional road network (ADR-014).
- Section 6: the second kind of simulation behind the same contract; a table
  that grows while two simulations run; a rule that two simulations meet in
  the app, as data.
- Section 8.3: bodies, and the mesh handle's `setPositions`.
- Sections 12 and 13: ADR-014; the risk of step 6 tested; two risks added.

### 0.15 (2026-11-22), after experiment 020; drafted (D-077), accepted by direction (D-079)

- Section 2: the modules `lines` and `sun`; `lines` in the named list
  (ADR-013).
- Section 3: the manifest's optional `globe`.
- Section 4.4: the convergence applied, by the sun.
- Section 6: the discharge given out as a texture.
- Sections 8.1, 8.2 and 8.3: walls with a thickness; lines drawn and picked;
  the water's mesh step and flow; an image on the terrain.
- Section 8.4: the look as built (ADR-013), in place of as measured in a
  throwaway.
- Section 9: the arrival mark (D-078); lines drawn and coloured; what the
  viewer says.
- Sections 12 and 13: ADR-013; two risks added.

### 0.14 (2026-11-22), after experiments 018 and 019; drafted (D-077), accepted by direction (D-079)

- Section 2: `query` as built; `solids` also draws walls.
- Section 4.3: `polygonCells` in `kernel/frame` (ADR-011 option B).
- Sections 5.2 and 5.3: the store's view, version, change set and transaction
  as built (ADR-012); no `subscribe`; the scenario's file.
- Section 6: the reading `reached`, and the arrival depth among a run's inputs.
- Section 7.2: a barrier raises the bed of the cells its line passes through.
- Section 7.5: the fourth pass, its memory and its cost on the hidden page.
- Section 8: `build(view)` and `apply(changes)`; a removal hidden through the
  feature state; a colour per feature; walls.
- Section 8.2: ADR-005 accepted as deferred.
- Section 8.4, new: the visuals as measured in experiment 018, not designed.
- Section 9: replaced by ADR-011 as built, with ADR-012's comparison and the
  independent check.
- Sections 12 and 13: ADR-011 and ADR-012 built; risks restated and added.
- Sections 4.3, 6, 7.2 and 7.5 are beyond the brief's list (5.2, 5.3, 8, 8.2,
  9, 12, 13): ADR-011 and ADR-012 name them in their own lists of what changes.

### 0.13 (2026-11-19), after experiment 017

- Section 12 only: ADR-005 accepted as deferred, ADR-011 and ADR-012 accepted
  (D-068). Sections 5.2, 5.3, 8.2 and 9 still show step 4 as it was sketched;
  they are rewritten to the accepted ADRs with the brief of step 4 session 2.

### 0.12 (2026-11-19), after experiments 015 and 016

- Section 7.1: the friction term in two dimensions (ADR-004 amendment 4).
- Section 7.3: rung 5 as measured with the amended scheme; what was found and
  what is declared; rung 3 on the GPU; step 3's gate.
- Section 7.5: the lines held again.
- Sections 12 and 13: the amendment; one risk restated, two added.

### 0.11 (2026-11-18), after experiments 012, 013 and 014

- Section 7.1: the stabiliser referred to a depth given with the run (ADR-004
  amendment 2, built); a source inside the grid (amendment 3); the edge
  relaxation per second.
- Section 7.3: rung 5 is three tests of a published benchmark; it is run and not
  passed, with what each test shows; rung 3's record on the GPU.
- Sections 12 and 13: the amendments; two risks restated with what was measured.

### 0.10 (2026-11-18), after experiments 010 and 011

- Section 4.3: `coarseGrid` and `blockMean` are in `kernel/frame` (ADR-001
  amendment 2).
- Section 7.1: the cell limit (ADR-004 amendment 1); how the stabiliser and the
  time step move the answer, and what holds until amendment 2.
- Section 7.3: rung 5 is a published benchmark, not a real event; the ladder as
  measured.
- Section 7.5: three passes a step, the solver's memory, the two lines held again.
- Section 11: a run records what made it.
- Sections 12 and 13: the amendments; three risks added or restated.

### 0.9 (2026-11-14), after ADR-004 and ADR-010

- Section 2: the module `water`, third in the list that may import `render-three`.
- Section 6: the simulation contract of ADR-010 replaces the sketch.
- Section 7.1: the scheme as built, the cause and remedy of the instability, and
  the limits kept open.
- Section 7.2: which cells a solid blocks.
- Sections 7.5, 8.0 and 8.3: stale text on the compute path removed; who draws the
  water.
- Section 12: ADR-004 and ADR-010 accepted.

### 0.8 (2026-11-13), after experiment 008

- Section 2: `flood` imports `three/tsl` and `three/webgpu`, never `render-three`;
  the interface it needs from the renderer.
- Section 7.1: the stabilised form is required; six things the solver needed and
  one open instability, for ADR-004.
- Section 7.5: the compute path is decided (ADR-003 part 2), with the measured
  speeds of feasibility point F1.
- Section 11: the limits on measurements, and the rule for a clean run (D-047).
- Section 12: ADR-003 part 2 accepted; ADR-010 added.

### 0.7 (2026-11-13), after experiment 007

- Section 2: the two runtime dependencies.
- Sections 3 and 5.4: brought in line with ADR-009: the geometry kinds of a layer,
  the third level of offsets; the second site's package.
- Section 8.1: the triangulation is `earcut`'s; a solid that fails the area check
  is left out.
- Section 8.2: pick times on both sites; ADR-005 reopened.
- Section 13: the one-site risk becomes a two-site risk; picking time added.

### 0.6 (2026-11-13), after experiments 005 and 006

- Section 2: the module `buildings` becomes `solids`.
- Section 3: the package is at version 1 (ADR-008): declared layers, relations,
  solids and assumptions.
- Section 3.2: the mask says where each height comes from; class 0 is "the source's
  own value", with a declared label; a point-registered source.
- Section 3.3: marked as the first site's content, not a rule of the engine.
- Section 5.2: a third geometry kind, `multipolygon` (ADR-009).
- Section 8.1: solids, of any declared layer.
- Section 8.3: the terrain render rule.
- Section 12: ADR-008 and ADR-009 accepted.

### 0.5 (2026-11-13), after experiments 003 and 004

- Section 2: Three.js is imported by `render-three` only.
- Section 3: package version 1 is announced as open (ADR-008, step 2b).
- Section 4.3: `gridToLocalArray` (ADR-001 amendment 1).
- Section 8: the contract of ADR-007 replaces the sketch: a pick is a ray, the
  answer is a hit, the nearest hit wins.
- Section 8.0: the renderer is decided (ADR-003 part 1): `WebGPURenderer`, node
  materials in TSL, its WebGL 2 backend as fallback, both backends first-class.
- Section 8.1: integer feature index, two-dimensional state texture, one upload per
  changed frame.
- Section 8.2: picking as built; ADR-005 withdrawn.
- Section 8.3: factor 2 for the pilot.
- Sections 10 and 11: no worker for mesh building; the renderer starts
  asynchronously; integration checks run on a pinned Chrome for Testing, on a
  visible page.
- Section 12: ADR-003 part 1, ADR-006 amendment 2 and ADR-007 accepted; ADR-005
  withdrawn; ADR-008 added.
- Section 13: two risks added, one widened.

### 0.4 (2026-11-12), after experiment 002

- Section 3.3: the roof values are three, not four.
- Sections 4.2 and 4.3: ADR-001 is accepted; `Vec3`, `toLocalArray`,
  `requireVerticalDatum`, `GridField` and the cell-edge rule are written in.
- Section 5.2: `Store` has `layerNames`; `Layer` has `columnNames` and `column(name)`
  without a generic; the three column kinds and the geometry view are defined.
- Section 8: the representation is implemented without `apply` in step 2 (ADR-007);
  new section 8.0 on the renderer choice (ADR-003 part 1); buildings are one chunk
  with the building index per vertex; the terrain render grid is a block mean.
- Section 10: the one-frame rule applies while the scene is interactive.
- Section 12: ADR-001 accepted; ADR-003 split in two parts; ADR-007 added.

### 0.3 (2026-11-12), after experiment 001

- Section 3: the five file names; ADR-002 is accepted with amendments. Required
  manifest fields are a minimum, not a ceiling.
- Section 3.2: class 1 is defined by the part footprints of the package; class 2 is
  no longer described as "mostly water".
- Section 3.3: a building has an outline and parts; the part is what is drawn, from
  `hBase` to `hTop`; published elevations are attributes; a defective source value is
  written as missing.
- Section 3.5: input versions and timestamps are allowed; build time is not.
- Section 4.4: the measured scale factor and meridian convergence.
- Section 5.4: flat geometry arrays, missing values, the three layers, terrain
  outside the store.
- Section 6: `GridSpec` is defined in `kernel/frame`.
- Section 13: the terrain-to-building mismatch is measured; one risk added.

### 0.2 (2026-11-12), after experiment 000

- Section 2: `apps` may import `kernel` directly. The modules allowed to import
  `render-three` are a named list. Enforcement is named (ADR-006).
- Section 3: the pilot box moved 100 m south (D-020). Raster convention (3.1), filled
  terrain with a mask (3.2), buildings with parts and absolute heights (3.3), roads
  (3.4) and repeatable builds without wall-clock time (3.5) are decided.
- Section 6: `GridSpec` names its corner.
- Section 7.2: boundaries are a list of segments; the tributaries, the floodplain
  width and the missing river bed are recorded as open.
- Sections 11 and 12: tooling is named; ADR-006 is accepted.
- Section 13: two risks added.
