# ADR-007: The representation contract for step 2

- **Date:** 2026-11-13
- **Status:** Accepted (2026-11-13, by direction; D-035). Both departures from the
  architecture's sketch are accepted: `pick` takes a ray and returns a hit, and
  `build` takes the read-only `Store`
- **Step:** 2, session 2

Written before the code of `kernel/repr`.

## Context

Architecture section 8 gives contract four as a sketch:

```ts
export interface Representation {
  build(view: StoreView, frame: SpatialFrame): Promise<void>;
  apply(changes: ChangeSet): void;               // selective update; step 4
  pick(hit: PickHit): FeatureRef | null;         // { layer, id }
  dispose(): void;
}
```

and leaves the exact shape for step 2 open, "including what a `PickHit` is without
naming a renderer type". The brief asks this ADR to fix `build`, `pick` and
`dispose`, with no `apply`, and to define a feature reference, a pick hit and a
pick result. A pick on terrain has a position and no feature.

Constraints:

- `kernel/` is pure TypeScript: no renderer type may appear in the contract (hard
  rule 2). The kernel has its own `Vec3` (ADR-001).
- `StoreView`, `ChangeSet` and scenarios do not exist until step 4 (architecture
  5.3). Step 2 has the read-only `Store`.
- Terrain is not in the store. It is two grid fields beside it (architecture 5.4).
- The mapping between frame and scene coordinates lives in the frame only (hard
  rule 7). A picked position is reported in frame coordinates through
  `frame.toWorld`.
- Step 2 has two representations, terrain and buildings, in two modules that do not
  import each other. Something outside them has to compare their answers.
- The renderer is `WebGPURenderer` (ADR-003 part 1). Its ray caster works on its
  own mesh objects, which only `modules/render-three` may hold.
- Nothing enters the kernel unless two use cases need it (hard rule 4).

## Options

### What `pick` takes

| Option | Pros | Cons |
|---|---|---|
| **A ray in scene coordinates; the representation answers where the ray meets it** | No renderer type: a ray is two `Vec3`. Each representation decides how it is hit (a mesh today, a height grid or an ID buffer later, ADR-005) without the contract changing. The caller needs to know nothing about which mesh belongs to whom | Every representation is asked for every pick |
| A hit made by the renderer (object, face index) that the representation turns into a feature | One ray cast for the whole scene | The hit names renderer objects, or needs an opaque handle that the kernel cannot describe. The caller must map each mesh back to its representation |
| A pointer position in pixels | Closest to the user's action | The representation would need the camera, which is the host's |

### What `pick` returns

| Option | Pros | Cons |
|---|---|---|
| **A hit: distance along the ray, the position in scene coordinates, and a feature reference or none** | A hit without a feature is a real answer (terrain). Distances from different representations can be compared, so the nearest wins | Two types: the hit of one representation, and the result of the whole pick |
| A feature reference or `null`, as in the sketch | Smallest | Terrain cannot answer, and buildings behind a hill would be picked through it |

### What `build` takes

| Option | Pros | Cons |
|---|---|---|
| **`build(store, frame)`, with the read-only `Store` where the sketch has `StoreView`** | The sketch's shape. In step 4 the parameter becomes the view, which is a superset of what is read now | A representation of something outside the store (terrain) receives a store it does not read |
| `build()` with everything given at construction | No unused parameter | Moves away from the sketch one step before scenarios need the view passed in |
| `build(source)` with a union of store and fields | Honest about terrain | A new kernel type for one use case |

## Decision

`kernel/repr` holds these types and two functions.

```ts
/** A feature, by the name of its layer and its identity. Never a mesh or an index. */
export interface FeatureRef {
  readonly layer: string;
  readonly id: FeatureId;
}

/** A ray in scene coordinates, Float64. The direction has length 1. */
export interface PickRay {
  readonly origin: Vec3;
  readonly direction: Vec3;
}

/** Where a ray meets one representation. */
export interface PickHit {
  readonly distance: number;            // along the ray, in metres, >= 0
  readonly position: Vec3;              // scene coordinates
  readonly feature: FeatureRef | null;  // null: something without identity, such as terrain
}

/** The answer to a pick over the whole scene. */
export interface PickResult {
  readonly feature: FeatureRef | null;
  readonly position: WorldPoint;        // frame coordinates, through frame.toWorld
  readonly distance: number;
}

export interface Representation {
  build(store: Store, frame: SpatialFrame): Promise<void>;
  pick(ray: PickRay): PickHit | null;   // null: the ray does not meet it
  dispose(): void;
}
```

1. **`build(store, frame)`.** The representation derives everything it draws. It
   may be called once; a second scene is a second representation. A representation
   of data outside the store receives that data when it is created and ignores the
   store. There is no `apply` in step 2.
2. **`pick(ray)`.** The representation returns its nearest intersection with the
   ray, or `null`. A representation whose surface has no features returns hits with
   `feature: null`. `pick` is synchronous and may be called only after `build` has
   resolved.
3. **`dispose()`.** Frees what `build` created. The store and the fields are not
   the representation's and are left alone.
4. **A feature reference is a layer name and an identity.** For buildings it names
   the building, not the part (architecture 3.3).
5. **Two functions with behaviour**, tested in Node:
   - `createPickRay(origin, direction)` returns a ray with a direction of length 1,
     and throws for a direction of length 0 or a number that is not finite.
   - `pickNearest(representations, ray, frame)` asks every representation, takes the
     hit with the smallest distance, and returns it as a `PickResult` with the
     position converted by `frame.toWorld`. No hit gives `null`. On equal distances
     the earlier representation in the list wins.
6. **`rayDown(frame, e, n, fromH)`** builds the ray that starts at (e, n, fromH) in
   frame coordinates and points straight down, using only `frame.toLocal`. The
   control-point checks on terrain and on buildings both need it.

What is **not** in the contract: how a pointer becomes a ray (the host, which owns
the camera), selection and feature state (the host's state texture, ADR-003), and
any mesh, material or vertex attribute.

## Evidence

- `kernel/repr/repr.test.ts`: tests of the two functions and of `rayDown`, with
  hand-made representations.
- The contract is used by `modules/terrain` and `modules/buildings` and by the host
  in `modules/render-three`; the picking results are in
  `experiments/004-scene/REPORT.md`.

No documentation of a fast-moving API is involved: the contract names no renderer.

## Consequences

Easier:

- Terrain and buildings are picked the same way, and a hill hides a building behind
  it because distances are compared.
- A representation can change how it is hit (ADR-005) without touching the kernel
  or the host.
- The whole pick is tested in Node without a renderer.

Harder, or limits to know about:

- Every representation is asked for every pick. With two it does not matter; with
  many a spatial index over representations would be needed.
- `build` takes a store that a terrain representation does not read. That is the
  price of keeping the sketch's shape until step 4.
- In step 4 `build` takes the `StoreView` and `apply` is added. `pick` is not
  expected to change.
- A `PickRay` is in scene coordinates. That is right for the renderer side, and the
  frame turns the result back; a caller that has frame coordinates uses `rayDown`
  or `frame.toLocal`.
- The contract does not say what happens when `pick` is called before `build`
  resolves. The two implementations return `null`.

Changed in `docs/ARCHITECTURE.md` version 0.5, on acceptance:

- Section 8: the interface above replaces the sketch, with `apply` and the view
  marked as step 4.
- Section 8.2: a pick is a ray asked of every representation; the nearest hit wins.
- Section 12: ADR-007 status.
