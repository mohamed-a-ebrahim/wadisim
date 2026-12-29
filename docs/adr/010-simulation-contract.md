# ADR-010: The simulation contract for step 3, and how a field is drawn

- **Date:** 2026-11-13
- **Status:** Accepted, 2026-11-14 (D-049), with one change: `kind` is removed.
  It has one value in use; it comes back with step 6 (hard rule 4). The pacer
  in the kernel, `FieldTexture` declared in `render-three`, `PassHost` declared
  in `flood` and the module `water` are accepted as written.
- **Step:** 3, session 2 (task C)

## Context

Architecture section 6 has a sketch of `kernel/sim`: `init(ctx)`, `setInputs`,
`step(maxDt)`, `read(request)`, `reset`, `dispose`. It was written before any
solver existed. Experiment 008 built one, and four things in it do not fit the
sketch:

- A GPU solver takes its steps in batches: a fixed number per frame, issued and
  not waited for. `step(maxDt)`, one step with one time step per call, does not
  describe that.
- What a solver is created from is its own: the flood needs a grid, a bed,
  blocked cells and something that can run a render pass. A moving-agents
  simulation will need a road network. No shared `SimContext` can be named yet.
- A result read from the GPU arrives later than it was asked for. The answer has
  to say which run and which step it belongs to.
- The water was drawn from the solver's own depth texture, with no readback. The
  kernel cannot name a texture, and `flood` may not import `render-three`
  (ADR-003 part 2, D-046).

Constraints:

- The kernel is pure TypeScript and names no renderer (hard rule 2). No
  flood-specific name enters it (the brief).
- The simulation contract is one of the kernel's four by design (D-003). Inside
  it, each item names the second use case that also needs it; what has none
  stays in `flood` (direction's ruling 7 at the go-ahead).
- A module does not import another module. Three.js is imported by
  `render-three`, and by `flood` for its passes (hard rule 3).
- The simulation does not know the scene (principle 5).
- Architecture section 6: the simulation clock is not the render clock; the same
  inputs give the same outputs; every run has an identity.

## Options

**The contract**

| Option | Pros | Cons |
|---|---|---|
| A. Keep the sketch of section 6 | Nothing to change in the architecture | `step(maxDt)` does not fit batches; `init(ctx)` needs a context that only the flood can define; a result carries no stamp |
| **B. A lifecycle only: inputs, advance by a count, stamped asynchronous reads, reset, dispose.** Creation is the module's own factory | Fits the GPU solver and the Float64 reference alike; each item has a second use | The kernel does not say how a simulation is made, so two simulations are created in two ways |
| C. No kernel contract yet: the flood's interface lives in `flood` until traffic exists | The strictest reading of "two use cases" | Against D-003; `query` (step 4) would depend on a module to read a field, which the dependency rules forbid |

**Who decides the steps of a frame**

| Option | Pros | Cons |
|---|---|---|
| The simulation, from the time since its last call | One call per frame | The simulation reads a wall clock: its results then depend on the frame rate |
| **The app, through a pacer that is pure arithmetic in `kernel/sim`** | The simulation sees only step counts; the rule is tested in Node; moving agents will use the same clock | One more thing in the kernel |
| The app, with its own arithmetic | Nothing in the kernel | The rule "not the render clock" is then a habit of one app, untested |

**How a field reaches whoever draws it**

| Option | Pros | Cons |
|---|---|---|
| A handle in the kernel whose content is `unknown` | One kernel type for any field | The kernel then knows that fields live on a GPU, and every user casts |
| **A type declared by `render-three`, which the flood's object satisfies by its shape, wired by the app** | No kernel change, no cast, the same pattern as the pass interface (D-046) | The two modules agree by shape only; the type check sees a mismatch in the app, not in `flood` |
| `flood` draws its own water | Shortest | `flood` would import `render-three`: against principle 5 and hard rule 3 |
| Read the field back and upload it again | Modules stay apart with plain arrays | 2 to 34 ms a read on WebGPU and 29 to 82 ms on WebGL 2 for a million cells (measured, experiment 008), every frame |

**Who draws the water**

| Option | Pros | Cons |
|---|---|---|
| **A small module `water`, a representation, allowed to import `render-three`** (direction's proposal) | The flood draws nothing; how water looks has one home, which step 5 will need | The list of modules that import `render-three` gains a name. The module is thin in step 3: the vertex and fragment work is a look inside `render-three`, because `water` may not import Three.js |
| `terrain` draws it | No new module | Terrain would know about a simulation's field |
| A general `field-surface` module | Ready for heat | One field exists: an abstraction before two use cases (principle 7) |

## Decision

Accepted: option B for the contract, the pacer in the kernel, the field through a
type of `render-three`, and the module `water`. Four parts.

### 1. The contract in `kernel/sim`

```ts
// kernel/sim

/** Which run, and where in it. On every report and every reading. */
export interface RunStamp {
  readonly runId: string;
  /** Steps taken since the run began. */
  readonly steps: number;
  /** Simulated seconds since the run began. */
  readonly time: number;
}

/** What one call to `advance` did. */
export interface StepReport extends RunStamp {
  /** Steps this call took. */
  readonly stepsTaken: number;
  /** Simulated seconds this call advanced. */
  readonly advanced: number;
}

/** A result, with the run and the step it is of. */
export interface Reading<T> {
  readonly stamp: RunStamp;
  readonly value: T;
}

export interface Simulation<Inputs, Readings> {
  /** The run in progress. A new identity after `reset` and after `setInputs`. */
  readonly runId: string;
  /** Simulated seconds the next step will advance. */
  readonly nextStep: number;

  /** Replaces the inputs. They hold from the next step on. */
  setInputs(inputs: Inputs): void;
  /** Takes exactly `steps` steps, zero or more. On a GPU the work is issued, not waited for. */
  advance(steps: number): StepReport;
  /** Reads one result by its name. Asynchronous; the stamp says what it is a result of. */
  read<K extends keyof Readings>(what: K): Promise<Reading<Readings[K]>>;
  /** Back to the initial state, with the inputs in place. A new run. */
  reset(): void;
  dispose(): void;
}
```

What the brief asks, item by item:

- **What a simulation is given.** Two things at two moments. At creation, by its
  own module's factory: its domain and whatever it computes with. That is not in
  the kernel: `init(ctx)` and `SimContext` leave the sketch, because no second
  simulation can say what a shared context holds. Through the contract: its
  inputs. An input that changes over a run is given as a function of simulated
  time, as data (a table of times and values), and the simulation reads it at
  its own clock. So a run does not depend on how many steps each frame got.
- **How it is stepped.** `advance(steps)`: a count, not a time. The time step is
  the simulation's own; `nextStep` says what it is, so that a caller can turn a
  pace into a count.
- **What it reports about a step.** A `StepReport`: steps taken, simulated
  seconds advanced, and the stamp after them.
- **How a result is read.** `read(name)` returns a promise of a `Reading`. The
  names and their types are the simulation's (`Readings`): for the flood, the
  depth as a `GridField` and the volumes (ADR-004). A reading asked before a
  `reset` and answered after it carries the stamp of the run it was taken from,
  so nobody can mistake it for the new run's.
- **Reset and dispose.** As in the sketch.
- **The identity of a run.** `runId` is a string the simulation makes, new on
  every `reset` and every `setInputs`. In step 3 it is a name and a counter. An
  identity that stays unique across sessions is needed when results are kept
  (step 4), and is left for then.

The second use case of each item:

| Item | First use | Second use |
|---|---|---|
| `setInputs`, `advance`, `StepReport`, `reset`, `dispose` | the flood, on the GPU and as the Float64 reference | moving agents on the road network (step 6); another field such as heat |
| `RunStamp`, `Reading`, `read` | the checks of the ladder read the depth and the volumes | `query` (step 4) reads a field and records the run in every result (architecture section 9) |
| `nextStep`, the pacer | the flood's steps in a frame | moving agents take their steps in the same frame, on the same clock |

Left in `flood`, with no second use to name: the grid, the bed and the blocked
cells; boundaries and rain; the interface to the renderer; the field as a
texture.

### 2. The clock

The app decides how many steps a frame gets. It asks a pacer, which is pure
arithmetic in `kernel/sim`, and passes the count to `advance`. The simulation
never reads a wall clock.

```ts
// kernel/sim
export type Pace =
  /** The same number of steps in every frame. What a measurement uses. */
  | { readonly kind: 'steps'; readonly perFrame: number }
  /** Simulated seconds per wall-clock second, with the most steps one frame may take. */
  | { readonly kind: 'ratio'; readonly simulatedPerSecond: number; readonly maxStepsPerFrame: number };

export interface Pacer {
  /** Steps for the frame that follows `frameSeconds` of wall-clock time, given the simulation's next step. */
  stepsFor(frameSeconds: number, nextStep: number): number;
  reset(): void;
}
export function createPacer(pace: Pace): Pacer;
```

- With a ratio, the part of a step that did not fit is carried to the next
  frame, so the ratio holds over many frames (14.17 steps a frame becomes 14 and
  now and then 15).
- `maxStepsPerFrame` is the simulation's share of the frame, the number
  architecture section 10 says is set by measurement. When the ratio asks for
  more, the surplus is dropped and not owed: a slow frame must not make the next
  one slower.
- A frame may get zero steps. Pausing is the app not asking.
- Where in the frame: the host already has `beforeFrame`. The app's listener
  there asks the pacer and calls `advance`.
- The ratio the viewer shows is measured, not the pace asked for: simulated
  seconds advanced over wall-clock seconds.

### 3. A field reaches its drawer through a type of `render-three`

Nothing about it is in the kernel.

```ts
// modules/render-three: declared by the side that draws
export interface FieldTexture {
  /** The grid the field lies on, in frame coordinates. */
  readonly grid: GridSpec;
  /** Cell (row, col) is the texel (col + margin, row + margin). */
  readonly margin: number;
  /** The texture that holds the field now. It may be another object after any step. */
  current(): Texture;
}
```

- `flood` gives out an object of this shape for its depth. It does not import
  the type: it imports `Texture` from `three/webgpu`, the same class, and the
  app, which may import both modules, passes the object on. This is the pattern
  of ruling 6 on experiment 008, turned round: there `flood` declares what it
  needs and the host satisfies it; here `render-three` declares what it draws
  and `flood` satisfies it.
- `current()` and not a fixed texture: the solver writes to two targets in turn,
  so the one that holds the newest depth changes with every step. The host calls
  `current()` before each frame.
- `margin`: the solver's grid has a ring of one cell around the site's cells
  (ADR-004).

For completeness, the other interface, which D-046 already ruled: what `flood`
needs from the renderer is declared in `flood` and satisfied by the host by its
shape.

```ts
// modules/flood
export interface PassHost {
  readonly backend: 'webgpu' | 'webgl2';
  /** Draws a full-target quad with the material into the target, then puts the renderer's own target back. */
  runPass(material: NodeMaterial, target: RenderTarget): void;
  /** Reads a rectangle of a float target. Rows come in the same order on both backends. */
  readTarget(target: RenderTarget, x: number, y: number, width: number, height: number): Promise<Float32Array>;
}
```

The host leaves the simulation's passes out of the frame's triangle and draw-call
counts.

### 4. The water is a module, `water`

Agreed with direction's proposal. `modules/water` implements the representation
contract and may import `render-three`. The named list of such modules becomes
`terrain`, `solids`, `water`.

- It is created with a `FieldTexture`, the bed heights of the field's grid, and
  the depth below which water is not drawn. It builds one grid mesh on the
  field's grid, with positions through `gridToLocalArray`, and asks the host to
  draw it. It ignores the store, as the terrain does.
- `pick` returns null in step 3: water has no identity, and a click on water
  goes through to the terrain or the building under it.
- The part that needs Three.js is a look in `render-three`, beside the lit look
  and the feature-state look: the vertex stage lifts a vertex by the field's
  value at its cell, read with `textureLoad`; the fragment stage colours by the
  value and drops what is under the minimum. `water` chooses the numbers; it
  writes no TSL.
- The water lies on the simulation's grid. With 2 m simulation cells under a 1 m
  terrain it is a 2 m surface over the bed the solver used (the block mean).
  How it looks beyond being seen is step 5.
- Nothing here needs an absolute height. The flood uses differences of heights
  only, so a site with an unknown vertical datum can be flooded, and
  `requireVerticalDatum` is not called. A boundary given as a water level would
  need the datum; no such boundary exists in step 3.

## Evidence

- Experiment 008 (`experiments/008-flood-feasibility/REPORT.md`), all measured:
  steps issued in batches of a fixed count per frame held the display rate at
  15 and at 24 steps a frame; the water drawn from the solver's own depth
  texture with no readback, on both backends; one read of a million cells takes
  2 to 34 ms on WebGPU and 29 to 82 ms on WebGL 2; the rows of a target come
  back in opposite orders on the two backends.
- The Three.js parts this relies on are those experiment 008 read in the
  documentation of revision 187 on 2026-11-13 and then used: `QuadMesh`
  (https://threejs.org/docs/pages/QuadMesh.html), `RenderTarget` with
  `FloatType` (https://threejs.org/docs/pages/RenderTarget.html),
  `NodeMaterial.fragmentNode`, `textureLoad`
  (https://threejs.org/docs/pages/TSL.html), and
  `readRenderTargetPixelsAsync`
  (https://threejs.org/docs/pages/Renderer.html). The version is still 0.187.0.
  They are read again when the code is written (hard rule 9).
- Nothing in this ADR is built yet. That the two shape-typed interfaces hold
  across the module boundary is reasoned from the same pattern in the scene
  host; the type check and the dependency check of task D are its test.

## Consequences

**Easier**

- The Float64 reference and the GPU solver are the same `Simulation`, so the
  ladder drives both through one interface.
- A measurement block fixes its load with `{ kind: 'steps' }`; the viewer runs at
  a ratio.
- `query` (step 4) reads a field through the kernel, without importing `flood`.

**Harder, or open**

- `kind` was in the proposal with the values `'field'` and `'agents'`. Removed
  by the ruling: one value is in use, so it waits for step 6.
- The pacer is the one item that could also live in the app. It is proposed for
  the kernel so that the clock rule has a test.
- Changing inputs in the middle of a run gives a new run identity and keeps the
  state. Step 4 decides what that does to results already derived (stale, by
  section 9).
- `water` is thin in step 3. If step 5 does not grow it, it can fold into
  `render-three`.

**Changed in `docs/ARCHITECTURE.md`** by direction, version 0.9. What was
listed here:

- Section 2: `water` in the layer list and in the dependency table, with
  `terrain` and `solids`; the named list becomes three. The sentence on what
  `flood` needs from the renderer can name `PassHost`.
- Section 6: the contract above replaces the sketch; `init(ctx)` goes; the pacer
  and its rules.
- Section 8.3: the water is drawn by `water` from the flood's depth texture,
  through `FieldTexture`; "the state texture" there is not the feature-state
  texture of 8.1.
- Section 10: the steps of a frame are issued in the host's `beforeFrame`, a
  count the pacer gives.
- Section 12: ADR-010 status.

**To change elsewhere**

- hard rule 3 (direction's): `terrain`, `solids` and `water` may
  import `render-three`.
- `.dependency-cruiser.cjs`, `modules/README.md`, `kernel/README.md`: with the
  code, in task D.
