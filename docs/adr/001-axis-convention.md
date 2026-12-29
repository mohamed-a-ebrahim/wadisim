# ADR-001: Axis convention and local origin

- **Date:** 2026-11-12
- **Status:** Accepted, 2026-11-12 (D-029). Amendment 1 added 2026-11-13 by
  direction's ruling (ruling 3 on experiment 002). Amendment 2 added 2026-11-14
  by direction's ruling (ruling 4 on experiment 009, in the brief of step 3
  session 3) and accepted at that session's stop (D-053)
- **Step:** 2, session 1

Written before the code of `kernel/frame`. The evidence section was completed with
the test results of experiment 002.

## Amendment 1 (2026-11-13, step 2 session 2): a bulk function for grids

Ruled by direction with the acceptance of this ADR: "Add the grid bulk function it
mentions." The last-but-two point under "Consequences" below left it open; this
closes it.

**What.** `kernel/frame` has a second bulk conversion beside `toLocalArray`:

```ts
gridToLocalArray(frame, grid, heights, out, window?, outOffset?): number

interface GridWindow { row0: number; col0: number; rows: number; cols: number }
```

- `grid` is a `GridSpec` of architecture section 3.1. `heights` holds one height per
  cell of the whole grid, row-major, as a `Float32Array` or a `Float64Array`.
- It writes the scene position of the **centre** of every cell of the window, with
  that cell's height, as x, y, z triples into the caller's `Float32Array`, row by
  row of the window, from `outOffset`. With no window it converts the whole grid.
  It returns the number of points written.
- A window is a rectangle of cells, so one chunk of a terrain can be converted on
  its own. Two windows that share cells give the same numbers for those cells.
- No array of cell centres is built and nothing is allocated. The centre is
  computed as the grid functions compute it, in Float64, the origin is subtracted
  in Float64, and the result is rounded to Float32 once, by the assignment.
- It is still the frame's mapping and not a second definition: the result is
  exactly what `toLocalArray` gives when it is handed the cell centres.

**Evidence** (measured, `kernel/frame/grid.test.ts`, 7 tests): identical to
`toLocalArray` on the cell centres, value for value, for a whole grid of 37 × 23
cells with a cell size of 0.3 m, for a window of it, for a window touching the last
row and column, with Float64 heights and an output offset, and for a chunk at the
south-east corner of the pilot grid, whose last cell lands at (+499.75, +499.75).
Columns run along +x and rows along +z. Inputs that do not fit are refused with a
message that names what is wrong.

**Consequences.** The terrain module converts each chunk with one call and never
handles the origin or the sign of N. A grid field with Float64 values is accepted
here already, though `GridValues` does not have that type until step 3 (ruling 9).

## Amendment 2 (2026-11-14, step 3 session 3): the coarse grid and the block mean

Accepted, 2026-11-14 (D-053). Ruled by direction on question 4 of experiment 009: "`blockMean` and
`coarseGrid` move to `kernel/frame`, as ADR-001 amendment 2: they now have two
users."

**What.** `kernel/frame` has two more functions of the raster convention
(architecture section 3.1), beside `GridSpec` and `GridField`:

```ts
coarseGrid(grid: GridSpec, factor: number): GridSpec
blockMean(field: GridField<Float32Array>, factor: number): GridField<Float32Array>
```

- `coarseGrid` gives the grid that is `factor` times coarser: the same
  north-west corner, cells `factor` times larger. The factor is a whole number
  that divides both dimensions; any other is refused with a message.
- `blockMean` gives a field on that grid: each coarse cell is the mean of its
  factor × factor fine cells, summed in Float64 and stored as Float32. A value
  still belongs to the whole cell. With a factor of 1 the values are the same
  numbers in a new array.
- They are the functions `modules/terrain` had, moved as they were. Only the
  first word of their error messages changed, from "render grid" to "grid".

**The two users** (hard rule 4). The terrain's render grid (architecture 8.3),
since step 2. The flood's bed on a simulation grid coarser than the package's
(ADR-004, section 8), since step 3 session 2: `flood` may not import `terrain`,
so the app called the terrain's function and handed the flood its bed. The app
still makes the bed, and now takes the function from the kernel.

**What stays in `modules/terrain`.** `blockClassShares` (the shares of a mask's
classes in a coarse cell), `renderFactorFor` and `terrainTriangles`: they have
one user. `blockClassShares` calls the kernel's `coarseGrid`.

**Evidence** (measured). The tests of the two functions moved with them, from
`modules/terrain/terrain.test.ts` to `kernel/frame/grid.test.ts`: 6 tests, the
same assertions. `npm run check` passes: the kernel's own type check (no DOM,
no Node types), 284 tests, no dependency violation. The experiments that
imported `blockMean` from the terrain module (004, 007, 008) now import it from
the kernel; nothing else in them changed.

**Consequences.** Nothing in the frame's contract changes: no type is added
and none is changed. **To change in `docs/ARCHITECTURE.md`** (direction's file):
section 4.3, the list of what `kernel/frame` has beside the interface, gets
`coarseGrid` and `blockMean`; section 8.3 can say the block mean is the
kernel's.

## Context

Architecture section 4 fixes the problem and an initial mapping, and leaves five
points for this ADR:

1. The mapping from frame coordinates (E, N, H) to scene coordinates (x, y, z), and
   where it lives.
2. How a grid of architecture section 3.1 lands in the scene.
3. How coordinates cross from Float64 to Float32, and where.
4. What `toLocal` returns, and in which type.
5. What happens when the vertical datum is unknown.

Constraints:

- Coordinates of the first site are around (186,300 , 319,500) metres. Float32 has
  a step of 1.6 cm and 3.1 cm there (architecture 4.1), so raw coordinates cannot
  go to the GPU. A local origin is a requirement.
- `kernel/` is pure TypeScript: it cannot use Three.js vector types
  (hard rule 2).
- The mapping is defined once, in the frame, and never re-derived in a module (hard
  rule 7).
- Three.js is the only renderer (D-002). Its default up direction is +Y and a
  camera looks down its local −Z axis (official documentation, see Evidence).
- The store keeps geometry as flat Float64 arrays (architecture 5.4). The pilot has
  15,428 footprint points in its building parts and a terrain of 4,000,000 cells
  (measured, experiment 002), so a conversion that allocates an object per vertex
  is the wrong shape.
- The site package is in a projected CRS in metres. There is no reprojection at
  runtime (architecture 4.4).

## Options

### Axes

| Option | Pros | Cons |
|---|---|---|
| **E to +X, H to +Y, N to −Z** | Matches the Three.js default up (+Y). It is a rotation of (E, N, H), not a mirror, so triangle winding and handedness survive. Looking down −Z with +X to the right is looking north with east to the right: a map the right way round | North is a negative axis, which has to be remembered. The frame hides it |
| E to +X, N to +Y, H to +Z (Z up) | The GIS convention; no sign to remember | Every object's `up` must be changed from the Three.js default, and controls, helpers and examples that assume +Y up have to be adapted one by one (architecture 4.2) |
| E to +X, H to +Y, N to +Z | No negative sign | A mirror: determinant −1. It flips triangle winding, and the scene seen from above is a mirrored map |

### Local origin

| Option | Pros | Cons |
|---|---|---|
| **One fixed origin per site, from the manifest** | One subtraction, fixed for the life of the site. Scene coordinates are stable, so they can be cached, compared and tested | Precision falls with distance from the origin. Good for a few kilometres, not for a city |
| Camera-relative rendering (the origin follows the camera) | Precision is uniform at any extent | Every position buffer or its matrix changes as the camera moves. Not needed at 1 to 2 km |
| Origin at the south-west corner of the box | All scene coordinates are positive | Coordinates reach 1000 m instead of 500 m: half the precision for nothing |

### The crossing from Float64 to Float32

| Option | Pros | Cons |
|---|---|---|
| **In bulk, in `kernel/frame`, into a caller-provided `Float32Array`** | One loop, no allocation per vertex. The caller owns the output array, so it can be the vertex buffer itself. The subtraction is done in Float64 and only the result is rounded | The caller must size the output |
| Per vertex, through `toLocal`, then copy into a buffer | One function to learn | An object per vertex: tens of thousands for the buildings and millions for the terrain |
| Upload Float64 split in two Float32 (high and low) and subtract on the GPU | Precision at any extent | Shader complexity for a problem a fixed origin already solves at this size |

### The type `toLocal` returns

| Option | Pros | Cons |
|---|---|---|
| **A kernel-owned `Vec3`: a plain `{ x, y, z }` of Float64 numbers** | No dependency. Structurally compatible with what Three.js accepts for setting a vector from three numbers. Float64, so `toWorld(toLocal(p))` returns `p` | One small object per call; `toLocal` is for single points, not for meshes |
| A tuple `[x, y, z]` | Compact | Positions by index are easy to mix up |
| A `Float32Array` of three | Ready for the GPU | Loses precision on a path that is used for round trips and control points |

### An unknown vertical datum

| Option | Pros | Cons |
|---|---|---|
| **The frame is still built, `toLocal` and `toWorld` still work, and a separate guard throws** | A site without a declared datum can still be drawn: the mapping is a shift and does not care what the heights are measured from. Anything that needs an absolute height asks the guard and is refused | Each such operation must call the guard. Forgetting it is a review matter |
| `toLocal` and `toWorld` throw | Impossible to forget | A site with an unknown datum cannot be drawn at all, although drawing does not need the datum |
| Assume a datum | Nothing breaks | A guess presented as truth. Architecture 4.4 forbids it |

## Decision

### 1. Axes and origin

The mapping of architecture 4.2 is fixed:

```text
scene.x =  E − origin.e          east  is +X
scene.y =  H − origin.h          up    is +Y
scene.z = −(N − origin.n)        north is −Z
```

- The origin is `frame.origin` of the manifest, one per site, in Float64. For the
  pilot it is (186300, 319500, 0): the centre of the box, and scene `y` is the
  height above NAP.
- The unit is the metre on every axis. There is no scale and no rotation.
- The mapping lives only in `kernel/frame`. No module and no app subtracts the
  origin or negates N. A module gets scene coordinates from the frame and gives
  scene coordinates back to the frame.
- Grid north is up the map. True north differs by the meridian convergence
  (architecture 4.4); that is not part of this mapping.

### 2. A grid in the scene

A grid of architecture section 3.1 lands with **columns along +X and rows along
+Z**, with no flip. The centre of cell (row `r`, column `c`) is at:

```text
scene.x = (westE − origin.e) + (c + ½) · cellSize
scene.z = (r + ½) · cellSize − (northN − origin.n)
```

Row 0, the northernmost row, has the smallest `z`; column 0, the westernmost, has
the smallest `x`. For the pilot, cell (0, 0) is centred at (−499.75, −499.75) and
cell (1999, 1999) at (+499.75, +499.75). Row-major storage therefore reads in the
scene as: along +X within a row, then one step along +Z to the next row.

These formulas are a consequence of section 1 applied to the cell-centre functions
of `kernel/frame`. They are not a second definition: code gets cell centres from
the grid functions and scene coordinates from the frame.

### 3. From Float64 to Float32

- Everything in the store and the frame is Float64. Float32 appears only in what is
  handed to the renderer.
- The crossing happens in one place, a function of `kernel/frame`:

  ```ts
  toLocalArray(frame, en, h, out, outOffset?): number
  ```

  `en` is a `Float64Array` of interleaved E, N pairs, which is the layout of the
  store's geometry. `h` is the height: one number for all points (a ring at
  `hBase`), or an array with one height per point. `out` is a `Float32Array`
  provided by the caller; x, y, z triples are written from `outOffset`. It returns
  the number of points written. It allocates nothing.
- The subtraction of the origin is done in Float64. Only the result, a small local
  number, is rounded to Float32, once, by the assignment into `out`.
- Inside the pilot box (within 512 m of the origin) the rounding error is at most
  half a Float32 step, 0.0153 mm (reasoned); the largest error found is 0.0151 mm
  (measured). It stays below 0.1 mm for any coordinate within 2048 m of the origin
  (reasoned).

### 4. What `toLocal` returns

`toLocal(e, n, h)` returns a `Vec3`, defined in `kernel/frame`:

```ts
export interface Vec3 { readonly x: number; readonly y: number; readonly z: number }
```

The three numbers are Float64 scene coordinates. `toWorld(x, y, z)` is its exact
inverse and returns `{ e, n, h }`. Both are for single points: a camera target, a
control point, a picked position. Meshes go through `toLocalArray`.

`SpatialFrame` stays exactly as architecture 4.3 writes it. `toLocalArray` and the
guard below are separate functions that take the frame; they are not added to the
interface.

### 5. An unknown vertical datum

- `verticalDatum` may be `null`. The frame is built, and `toLocal`, `toWorld` and
  `toLocalArray` work: heights are then heights above an unstated reference, and
  the mapping is the same shift.
- An operation that relies on an absolute height calls

  ```ts
  requireVerticalDatum(frame, operation): string
  ```

  which returns the datum, or throws an error naming the operation when the datum
  is `null`. Examples of such operations: comparing heights that come from
  different sources, a water level given as an elevation, a sea level.
- Nothing guesses a datum.

## Evidence

Experiment: `experiments/002-kernel-and-loader/REPORT.md`. The tests are
`kernel/frame/frame.test.ts` and `kernel/frame/grid.test.ts`.

| Item | Value | Measured or reasoned |
|---|---|---|
| Round trip world to scene to world, at the four box corners and the centre, three heights each | error 0 m, exactly | measured |
| The same for 200,000 points at millimetre coordinates in the box | largest error 0 m, exactly | measured |
| Largest Float32 rounding error of a scene coordinate, 1,000,000 points in the box | 0.01514 mm | measured |
| Float32 step for a coordinate between 256 and 512 m | 2⁻¹⁵ m = 0.0305 mm; the rounding error is at most half of it, 0.0153 mm | reasoned |
| Float32 step between 1024 and 2048 m | 2⁻¹³ m = 0.122 mm; the error stays below 0.1 mm up to 2048 m | reasoned |
| The four box corners in the scene | (−500, −500) north-west, (+500, −500) north-east, (−500, +500) south-west, (+500, +500) south-east, as x and z | measured (test) |
| The mapping is a rotation, not a mirror | east × north = up holds in scene coordinates: (1, 0, 0) × (0, 0, −1) = (0, 1, 0) | measured (test) |
| Furthest building coordinate from the origin, on one axis | 554.1 m: an outline reaches 54.1 m outside the box | measured |
| Bulk conversion of 1,000,000 points in Node 22.23.1, one run | 5.7 ms | measured |

The round trip is exact here because the origin and the coordinates are small
enough for Float64 to subtract and add back without rounding; that is a property of
this site's numbers, not a guarantee (reasoned). The test asserts one micrometre.

Official documentation read on 2026-11-12, for the installed Three.js revision 187:

- Three.js docs, `Object3D`: https://threejs.org/docs/pages/Object3D.html
  (`DEFAULT_UP`: "The default up direction for objects … Default is `(0,1,0)`").
  The installed source agrees: `Object3D.DEFAULT_UP = new Vector3( 0, 1, 0 )` in
  `node_modules/three/src/core/Object3D.js`.
- Three.js docs, `Camera`: https://threejs.org/docs/pages/Camera.html
  ("A camera looks down its local, negative z-axis by default").
- Three.js docs, `BufferAttribute`: https://threejs.org/docs/pages/BufferAttribute.html
  (the constructor takes a typed array; the page does not say which type a position
  attribute uses). **Not verified here:** that a position attribute should be a
  `Float32Array`. Session 2 confirms it against the documentation when it builds
  the first mesh; this ADR only fixes that the kernel hands out Float32.

## Consequences

Easier:

- A module that draws needs no knowledge of the CRS, the origin or the sign of N.
  It asks the frame.
- The output of `toLocalArray` can be the position buffer itself: no intermediate
  objects and no second copy.
- Scene coordinates are stable for a site, so a control point has one scene
  position that a test can state.
- A site with an unknown vertical datum can still be loaded and drawn.

Harder, or limits to know about:

- North is −Z. Anything written by hand in scene coordinates (a camera position, a
  light direction) must go through the frame, or it will be mirrored north to south.
- A fixed origin limits the extent. The 0.1 mm bound holds within 2048 m of the
  origin. A city needs another answer (camera-relative rendering or tiles with
  their own origins); that is after step 6.
- `toLocalArray` takes heights separately from E and N because the store's geometry
  is two-dimensional and heights are columns. A source of interleaved E, N, H
  triples would need a second function; none exists yet.
- The terrain mesh of session 2 needs scene positions for a grid. Building a
  Float64 array of 4,000,000 cell centres only to convert it would be wasteful. A
  grid-specific bulk function in `kernel/frame` may be the right addition; it is
  left for session 2 to ask for, with a measurement.
- The guard is opt-in. An operation that should call `requireVerticalDatum` and
  does not will run on an unknown datum. This is a review rule, not a check.
- The typed arrays the kernel hands out can be written to by a consumer. Nothing
  enforces read-only at runtime.

To change in `docs/ARCHITECTURE.md` when this ADR is accepted:

- Section 4.2: drop `[initial decision, to be fixed in ADR-001]` and refer to this
  ADR.
- Section 4.3: define `Vec3`, and name `toLocalArray` and `requireVerticalDatum` as
  functions of `kernel/frame` beside the interface.
- Section 12: ADR-001 status.
