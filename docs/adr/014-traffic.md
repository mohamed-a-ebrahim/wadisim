# ADR-014: A second kind of simulation: bodies on a network

- **Date:** 2026-11-24
- **Status:** **Accepted as built, 2026-11-24 (D-081).** Written as
  Proposed and built in the same session, as
  the brief's ruling 2 asks (D-077: direction reviews after); written before
  the code that depends on it.
- **Step:** 6, session 1 (`docs/steps/step-06-traffic-session-1.md`)

## Context

The flood is a field on a grid, on the GPU. Step 6 puts a second kind of
simulation beside it, thin on purpose, to test the engine and not traffic
science: bodies moving on a network, on the CPU. The brief's rulings bind it:

- `kernel/` does not change (ruling 1). The traffic implements
  `Simulation<Inputs, Readings>` of `kernel/sim` (ADR-010) as it is, made by its
  own module's factory, and runs headless in Node.
- The network comes from the package, built by the pipeline from the site's
  roads, as a file the package declares and a loader may ignore (ruling 3).
  Which roads carry vehicles and at what speed is the site's to say. No class
  name and no speed of a site in `kernel/`, `modules/` or `apps/` (hard rule 14).
- `traffic` imports the kernel only. The two simulations meet in the app, as
  data: a road closes, whole, at its arrival time in the flood's results at the
  run's arrival depth (ruling 4). ADR-010 gives an input that changes over a run
  as a table over simulated time; whether such a table can grow while both
  simulations run is the question this step puts to `kernel/sim`.
- One clock: the app keeps the traffic at the flood's simulated time, each with
  its own time step; with no flood the traffic has a pace of its own (ruling 5).
- The bodies are drawn by a representation on the roads as they are draped
  (ruling 6).
- Thin (ruling 7): a stated number of vehicles from a seed; each a trip between
  two places of the network by the quickest way at the roads' speeds; no
  following, queues, signals, lanes or one-way streets. A vehicle on a road that
  closes, or with no way left, stands and is counted.

What the packages hold (D-080, measured in experiment 021): the roads are
OpenStreetMap ways cut to the box, a class column and no network: per way, the
pieces inside the box as polylines of [E, N] rounded to the millimetre. Ways
that meet in OpenStreetMap share a node, so they share a point of the package;
most junctions are inside a way, not at its ends.

## Options

**How the network is built**

| Option | Pros | Cons |
|---|---|---|
| **A plain build in `tools/`: nodes where points of the layer are shared or a piece ends, edges between them** | About 60 lines on the tools the lab has; the rule fits in a paragraph a check can be written from | Code of the lab's own to keep |
| `city2graph` (open question 33), version 1.1.0, BSD-3-Clause | A maintained library for street graphs | Its street function (`morphology.segments_to_graph`) makes nodes from the ends of the lines it is given only; the cut at shared interior points would still be the lab's. It needs about a dozen packages the tools lack (geopandas, pandas, duckdb, scipy, libpysal, momepy, networkx, rustworkx, overturemaps, timezonefinder), well over 25 MB |
| The OpenStreetMap response's node ids, in the site's pipeline | Junctions by the source's own identity | Reads the raw source again in every site's pipeline; the brief says the network comes from the package's roads |

**How the traffic meets the contract**

| Option | Pros | Cons |
|---|---|---|
| **Its population (the number of vehicles, a seed, a window of departures) given to the factory; the closures are its inputs, a table over simulated time** | What changes over a run is the input, as ADR-010 says of the flood's boundaries; `setInputs` keeps its meaning | Another population is another simulation, made again |
| Population and closures both as inputs | One object says the whole run | "Replaces the inputs from the next step on" has no meaning for trips already made |
| A `kind: 'agents'` in the contract (ADR-010 left it for step 6) | Says what the simulation is | Nothing reads it: the app composes both simulations by their own modules. Hard rule 4 |

**How the bodies are drawn**

| Option | Pros | Cons |
|---|---|---|
| **In `lines`, beside the ribbons: boxes on the draped roads, with the same ground and lift; the host's mesh handle takes new positions** | One rule for "on the road as draped"; no new name in the list of modules that may import `render-three` | `lines` draws two things; `render-three` gains a method |
| A new module `vehicles` in the named list | One module, one thing drawn | The list grows (an ADR, the dependency rules); the drape's height rule would be written twice, since a module does not import another |
| `traffic` draws them | Shortest | Against ruling 4 and principle 5 |

**When a closure is known**

| Option | Pros | Cons |
|---|---|---|
| **A closure is known from its time on: a vehicle plans over the roads open when it plans, and plans again at the node before a road that has closed** | A run depends only on the table's entries up to its own time: a table that grows in its future gives the same run, to the bit, as the whole table given at the start | A vehicle drives up to a closed road before it turns |
| Every vehicle plans again the moment any road closes | Closer to drivers who hear the news | More planning; the same property holds, at more cost |

## Decision

Four parts.

### 1. The network, in the package

- **The rule.** A node is a point [E, N] of the lines layer where a line may be
  entered or left: the first and last point of every piece of every line, and
  every point that occurs more than once in the layer (two lines, or two passes
  of one line, that share a point). Points are compared exactly, as the package
  writes them. Nodes are numbered in the order they first occur, reading the
  layer file in its order, each piece from its first point. An edge is the
  stretch of one piece of one line between two nodes that follow each other
  along it, with no node between. It keeps the identity of its line, the index
  of its piece, and the indices of its first and last point in it. A stretch of
  length zero is no edge.
- **Length and speed.** An edge's length is the sum of its segments in metres,
  rounded to the millimetre, as the file gives it. Its speed is in km/h: the
  speed the site's declaration gives its line's value in the declared column,
  or null when the declaration gives that value none (the edge is in the
  network and carries no vehicles). The time to drive an edge is `length /
  (speed / 3.6)` seconds. Edges are undirected.
- **The file.** `network.json`: `network` (the layer's name), `packageVersion`,
  `nodeCount`, `edgeCount`, `nodes` as [E, N], and `edges` as `{ road, piece,
  points: [first, last], from, to, length, speed, geometry }`. One node and one
  edge a line.
- **The declaration.** The manifest's optional `network` entry names the file,
  the layer, the counts, the rule in words, and `vehicles`: the column, the
  speed in km/h of each value that carries vehicles, the file of the site's
  configuration it comes from (`tools/sites/<site-id>/config.py`), and a note
  that says why. A loader may ignore it: the package stays at version 1.
- **Who builds it.** `tools/network.py`, which names no site; each site's
  pipeline hands it its roads layer and its declaration. `tools/package.py`
  writes the file and checks it with the contract. `io-site` reads it
  (`loadSite` gives `network`, or null) and checks that every edge names a road
  of its layer.

### 2. The traffic, through the contract

`modules/traffic` imports the kernel only. `createTraffic(network, population,
inputs)` returns a `Simulation<TrafficInputs, TrafficReadings>`:

- **Made from:** the network, in a shape `traffic` declares
  (`TrafficNetwork`: nodes, and edges with road, from, to, length, speed and
  points), which `io-site`'s network satisfies and the app passes on (the
  pattern of ADR-010, part 3); and its population: a number of vehicles, a
  seed (an unsigned 32-bit integer) and a window of departures in seconds.
- **The trips.** From the seed, by a 32-bit generator the module names: for
  each vehicle in turn, an origin drawn among the nodes of the vehicle
  network (the edges with a speed) that lie in a connected part of two nodes or
  more, a destination drawn among the other nodes of that part, and a
  departure time drawn in the window.
- **The inputs:** `closures`, a table over simulated time: `{ road, at }`, the
  road closed to vehicles from time `at` on. A road closes once and stays
  closed; the earliest entry counts. An entry for a road the network does not
  have is counted and does nothing.
- **The quickest way.** A vehicle plans when it departs, from its origin node,
  over the edges with a speed whose road is open at that moment (no entry with
  `at` at or before it), by the least sum of edge times (Dijkstra; ties go to
  the way found first, edges taken in the file's order). It drives its plan at
  each edge's speed.
- **A closure.** A vehicle on an edge whose road closes at a time before it
  reaches the edge's end stands there, at that time and place: *standing, its
  road closed*. A vehicle that reaches a node at a time at or after the closure
  of its next road plans again from that node; with no way left it stands at
  the node: *standing, no way*. A vehicle with no way when it departs stands at
  its origin. A closure is known from its own time on and not before.
- **States.** Every vehicle is in exactly one: waiting (not yet departed),
  moving, arrived, standing with its road closed, standing with no way. Arrived
  and standing are final.
- **Time.** A step is 0.25 s (`nextStep`), a fraction exact in binary; the
  run's time is the steps times the step. Departures, arrivals, closures and
  turns at nodes are handled at their own times inside a step, so where a
  vehicle is and what it did does not depend on the step; the step only says
  when positions are reported. Arithmetic in Float64, in one fixed order:
  the same network, population and inputs give the same run, to the bit.
- **Readings** (`read`, resolved at once, stamped): `counts` (the five states,
  the roads closed, the closure entries that named no road); `vehicles` (each
  vehicle's state, its place [E, N] and its heading); `roads` (for each road of
  the network: when it closed, how many vehicles drove onto it, how many stand
  on it); `trips` (each vehicle's origin, destination, departure, arrival, the
  edges it drove and the times it planned).
- **`setInputs`** replaces the closures from the next step on and keeps the
  state, with a new run identity (ADR-010). `reset` goes back to every vehicle
  waiting, with the inputs in place.

### 3. The bodies, drawn on the draped roads

- `lines` draws them, beside its ribbons, with `createBodies`: a box for each
  vehicle, lying on the ground under it by the drape's own rule
  (`groundBilinear` plus the lift), turned along its heading. The app gives it
  the traffic's `vehicles` reading each frame it changed. A vehicle waiting or
  arrived is hidden; moving and standing are drawn in two colours.
- The host's `MeshHandle` gains `setPositions(positions, normals)`: new
  vertices for the same mesh, the same count, uploaded before the next frame.
  The bodies receive shadows and cast none: a shadow cast from something that
  moves would ask for the shadow map every frame.
- Bodies are not picked (picking a vehicle is out of the step's scope); a click
  goes through them to the road.

### 4. One simulation's results reach another, in the app, as data

- **The question to `kernel/sim`, and its answer.** A closure table that grows
  while both simulations run is answered inside the contract: when a reading of
  the flood's results gives new arrivals, the app gives the traffic the longer
  table with `setInputs`. ADR-010 defines a change of inputs during a run: the
  state is kept and the run gets a new identity.
- **What makes it the same run.** The app never lets the traffic's time pass
  the simulated time of the newest flood results it has read. Every arrival a
  later reading adds is then later than the traffic's time, and by part 2 a
  closure is not known before its time: the run with a table that grew is the
  run with the whole table given at the start. That is checked in Node, to the
  bit.
- **What the contract does not say.** Each growth mints a new run identity,
  although the run is in effect one. Nothing in the slice depends on that
  identity. The smallest change that would say it: ADR-010's `setInputs` keeps
  the run's identity when the new inputs differ from the old only in entries of
  a table after the run's time. That is a change of a kernel contract and is
  not made (ruling 1).
- **The clock.** With a flood, the app advances the traffic each frame toward
  the flood's time, never past the time of the newest results read (read once a
  second, as step 4 reads them), by no more than a quarter more than the flood
  advanced that frame: so the vehicles move smoothly, about one reading behind
  the water. A paused flood pauses the traffic; a reset resets it. With no flood
  the traffic has its own pacer (`kernel/sim`'s), at a ratio of its own.
- **The scenario.** Each run of the flood (the base, the scenario) gets its own
  traffic, from the same population, fed by its own run's results. The one
  whose water is shown is drawn and counted on the screen; a click on a road
  shows both, side by side, as the flood's results are shown.
- **What a road's closure is.** The road's arrival in step 4's results
  (ADR-011: the earliest arrival over its cells, at the run's arrival depth,
  0.10 m by default), the whole road, by its identity. Both are declared limits.

## Evidence

Experiment 021 (`experiments/021-traffic/REPORT.md`):

- the network of both packages, checked by an independent script in Python
  written from part 1 of this text: every edge on its road, every piece covered
  end to end, one node at every point where the data meet (measured);
- the traffic's four checks in Node through the contract (task C): the same
  run to the bit, every vehicle in exactly one state at every step, the way
  taken as quick as an independent calculation's in Python on the network file
  for a sample of trips, and a closure closing its road at its time;
- a growing table against the whole table, to the bit (part 4);
- `city2graph` 1.1.0: its PyPI metadata and the source of
  `morphology.segments_to_graph`, read in its wheel (SHA-256
  `ab7a9a39841fa93ea2bc94e69e45ff538a58804859539110b13a2259a8b2e82d`) on
  2026-11-24, not installed.
- Three.js: a `BufferAttribute` whose array is changed is uploaded again when
  its `needsUpdate` is set (https://threejs.org/docs/#api/en/core/BufferAttribute,
  read 2026-11-24 for r187, the installed version).

## Consequences

**Easier**

- A second simulation of another kind runs behind the same contract, made by
  its own factory, with no change in `kernel/`.
- The network is in the package for whatever moves on roads next (crowds),
  with its own declaration of who may use which road.
- A result of one simulation reaches another as data, by feature identity.

**Harder, or open**

- The traffic runs about one reading of the flood's results behind the water.
- At the flood's pace (60 times real time by default), a vehicle crosses the
  1 km box in a few seconds of the screen.
- Each growth of the closure table is a new run identity (part 4).
- `lines` draws two things.

**To change in `docs/ARCHITECTURE.md`** (drafted, D-077): section
2 (the module `traffic`, which imports the kernel only); section 3 (the
package's optional network); section 6 (the traffic as the second use of the
contract; the growing table); section 8 (bodies drawn by `lines`, the mesh
handle's `setPositions`); section 12 (ADR-014).

**Not changed:** `kernel/`; the list of modules that may import `render-three`;
hard rule 3, apart from `traffic` among the modules that never
import `render-three`, which is direction's line to write.
