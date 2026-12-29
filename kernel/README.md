# Kernel: four contracts

Status: in step 2, session 2, three contracts have code and tests: `kernel/frame`
(the spatial frame, the raster convention, `GridField` and the two bulk conversions;
ADR-001, Accepted), `kernel/store` (the read-only base: layers, identity, columns,
geometry views) and `kernel/repr` (the representation contract for step 2: build,
pick, dispose; ADR-007, Proposed). In step 3, session 2, the fourth has them:
`kernel/sim` (the simulation contract as a lifecycle, and the pacer that turns a
fixed count or a ratio into the steps of a frame; ADR-010, Accepted). In step
4, session 2: `polygonCells` in `kernel/frame` (ADR-011, option B), scenarios in
the store (a view, a version, a change set, a transaction; ADR-012) and the
representation's `build(view)` and `apply(changes)`. There is no `subscribe`.

The full definition, with interfaces, is in `docs/ARCHITECTURE.md` (sections 4 to 8).
That document wins if it disagrees with this summary.

The kernel is pure TypeScript: no Three.js, no DOM, no WebGPU. It is tested in Node.
The Three.js implementation of the representation contract lives in
`modules/render-three`.

## 1. Spatial frame

- Horizontal CRS and units.
- Vertical datum, or an explicit statement that it is unknown.
- A local origin for the scene: compute in double precision, render in small local
  coordinates.

## 2. Feature store

- A stable identity for every feature, independent of row order and of the mesh.
- Attributes and reference geometry.
- Starts with plain typed arrays. Internal storage can be swapped (to Arrow, for
  example) without changing the interface.

## 3. Simulation

Two families with the same run cycle (inputs, time step, outputs):

- **Grid fields:** floods, heat.
- **Moving agents:** traffic, crowds.

The outputs of any simulation must be linkable to features by ID.

## 4. Representation

- How feature and simulation state becomes a scene on Three.js.
- Picking returns the feature ID, not the mesh.
- The mesh is derived and can be regenerated. The truth is in the store.

## Rule for entering the kernel

Nothing enters here unless two different use cases need it. Otherwise it belongs in
`modules/`.
