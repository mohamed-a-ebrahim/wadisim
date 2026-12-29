# ADR-015: The turn: the lab's simulation in an existing engine's scene

- **Date:** 2026-11-25
- **Status:** **Accepted as built, 2026-11-25 (D-090).** Written as
  Proposed and built in the same session, as
  the brief's ruling 1 asks (D-077: direction reviews after); written before
  the code that depends on it.
- **Step:** 7, session 1 (`docs/steps/step-07-on-an-existing-engine-session-1.md`)

## Context

The owner has turned the lab (D-089). It no longer builds a display engine: it
is the layer of simulation and its tie to features, set by an adapter in an
existing engine's scene, Giro3D. Two trials showed the route. Experiment 024
put the lab's slice on Giro3D 2.0.7 in 510 lines with `flood` and `query`
unchanged, on two versions of three and one field three does not document
(D-086). Experiment 025 put it over 24 km² on one three, r187, without that
field: the lab's renderer draws the water into Giro3D's own framebuffer, and
the lab's query gives the Float64 reference's statuses for all 14,788 features
(D-088). Both were throwaways with their own `node_modules`.

What binds this ADR (the brief's rulings): the kernel, `flood` and `query` do
not change; the frozen layer is not touched; the adapter is a module and the
new viewer an app, the module importing the engine, three and the kernel;
the dependencies enter the lab's own at exact versions, with a guard in
`npm run check`; the terrain the engine draws is a file the pipeline writes and
the package declares, one a loader may ignore; the sun is `modules/sun`'s; the
flood is on WebGL 2, 2 m on the pilot and 5 m on the domain.

What the engine is, by its documents (read 2026-11-24 and 25, pages saved in
`.lab/docs-024/`, `.lab/docs-025/` and `.lab/docs-026/`): Giro3D renders with
three's `WebGLRenderer` and takes no other (`InstanceOptions.renderer`); its
scene is in the coordinate system the instance is made with, registered from
a definition, "it is recommended to provide WKT definitions instead of proj
strings" (`CoordinateSystem.register`); it reads a terrain from a GeoTIFF by
range requests and supports a Cloud Optimized GeoTIFF, saying "Performance
might be degraded if the GeoTIFF is not optimized for streaming"
(`GeoTIFFSource`); it extrudes polygons with a style per feature, "All features
that share the same style will internally use the same material", and
restyles them by `updateStyles` (`FeatureCollection`); it drapes vector data
on its map (`ColorLayer`, `VectorSource.updateFeature`); it picks objects and,
with `pickFeatures`, the vector features under a point
(`Instance.pickObjectsAt`, `PickObjectsAtOptions`).

## Options

**Where the tie to the engine lives**

| Option | Pros | Cons |
|---|---|---|
| **A module, `modules/giro3d`, that imports the engine, OpenLayers, three and the kernel; the app imports only it of the engine** | One place knows Giro3D; the app composes the lab's modules and the adapter as it composes the frozen ones; another engine is another adapter | A second module that imports three |
| The engine imported by the app, as experiment 025's page did | No new module | Engine code in the app, which is composition only (ruling 4); every app on the route would repeat it |
| The adapter inside `render-three` | One module imports three | It is frozen (ruling 3), and it is the lab's own host, not an engine's |

**How the terrain reaches the engine**

| Option | Pros | Cons |
|---|---|---|
| **A Cloud Optimized GeoTIFF the pipeline writes from the package's own heights, declared in the manifest** | The form the engine's page recommends; the engine reads only the tiles and levels it draws; the same heights as `terrain.f32`, checked to the bit | One more file in the package, about the size of the terrain compressed, with its overviews |
| The raw GeoTIFF of the source, as experiments 024 and 025 drew | Nothing written | A source file is not the package: the package's heights are filled, windowed and checked, the raw file is not; the engine's file and the simulation's differ; a site with a source in another form has nothing to give |
| The engine reads `terrain.f32` through a source of its own written by the lab | One file | Code inside the engine's extension points; the whole grid read before the first tile |

**Coordinates in the engine's scene**

| Option | Pros | Cons |
|---|---|---|
| **The engine's own: its scene is in the frame's coordinate system, x east, y north, z up, the identity; Float32 is kept by the engine's own placement, and the adapter's meshes carry Float32 offsets from a Float64 origin of their own** | What Giro3D does with every tile and feature; the frame's coordinates go in as they are | Two conventions in the lab: ADR-001's in the frozen layer, the engine's here |
| ADR-001's mapping in the engine's scene | One convention | The engine's terrain, features and camera are in its CRS; a moved scene would be a fight with the engine |

## Decision

### 1. What is the lab's and what is the engine's

- **The lab's:** the kernel, `flood`, `query`, `traffic`, `sun`, `io-site` and the
  pipeline in `tools/`: the simulation, its results per feature, the scenario,
  the site package and its checks. They know no engine.
- **The engine's:** the scene, the camera and its controls, the terrain as it is
  drawn, the extrusion of buildings, the draping of roads, picking, lights and
  the frame loop. The look is the engine's plain one (ruling 7).
- **The adapter's** (`modules/giro3d`): the tie between the two. It draws a
  site from the store and the package's declarations through the engine, with
  every feature's identity; it turns a pick into a `FeatureRef` of the kernel
  and a point of the frame; it shares the engine's WebGL 2 context with the
  lab's renderer so that the flood's passes run on it; it draws the water of a
  flood's depth into the engine's frame with nothing read back; it gives the
  lab's sun to the engine's light; it draws a scenario's barriers; it colours a
  feature as the app asks.

### 2. Where the adapter lives and what it may import

`modules/giro3d` may import `@giro3d/giro3d`, `ol`, `three` (bare: the build of
`WebGLRenderer`, which is Giro3D's renderer, for what it puts in Giro3D's
scene), `three/webgpu` and `three/tsl` (for the lab's renderer on Giro3D's
context, which runs the flood's passes and draws the water), and the kernel. It
imports no other module: what it needs of the flood (a pass host, a depth
texture) it declares, the flood's objects satisfy it by their shape, and the
app wires them, as `render-three` and `flood` meet (architecture section 2). No
other module and no app imports `@giro3d/giro3d`, `ol` or `proj4`. The rule
that the lab imports three through `three/webgpu` and `three/tsl` only (ADR-003
part 1) holds everywhere else.

New lines of the dependency rules, in `docs/ARCHITECTURE.md` section 2 and in
`.dependency-cruiser.cjs`:

| From | May depend on | Forbidden |
|---|---|---|
| `modules/giro3d` | `kernel`; `@giro3d/giro3d`, `ol`, `three`, `three/webgpu`, `three/tsl` | any other module |
| any other module, any app | — | `@giro3d/giro3d`, `ol`, `proj4` |

Why a module may import an engine: it is the one place where the lab meets
the scene it is drawn in, as `render-three` is for the frozen layer. The app
composes `io-site`, `flood`, `query`, `sun` and `modules/giro3d`, and holds no
spatial or simulation logic.

The new viewer is `apps/viewer-giro3d`, a new app with its own dev server
(`npm run dev:giro3d`, port 5181). Where it needs what `apps/viewer` has, the
code is copied, not shared (ruling 3): its pace, its plain words and its
reading of a run file. Sharing the two is a later tidying.

### 3. What is frozen

`render-three`, `terrain`, `solids`, `lines`, `water` and `apps/viewer` are
kept, type-checked, tested and dependency-checked by `npm run check`, and given
no new work. They are the reference for the WebGPU path, the 1 m line and the
accepted look (form R with W2), which the engine's route does not have. The
turn can be undone: nothing of them is removed.

### 4. How the terrain reaches the engine

The pipeline writes the package's terrain once more, as a Cloud Optimized
GeoTIFF: the same Float32 heights as `terrain.f32`, on the same grid, in the
frame's CRS, by GDAL's COG driver through rasterio (512-cell tiles, DEFLATE
with the floating-point predictor, overviews by the mean of their cells). The
manifest declares it in `terrainCog`, with the CRS's code and its WKT, as the
engine's page advises; a loader may ignore it, and the package stays at
version 1. `tools/check_site.py` checks that the file's full grid equals
`terrain.f32` to the bit, its CRS and its placement. The flood and the query
still read `terrain.f32` through `io-site`: the engine draws what the
simulation computes on, from one set of heights in two encodings.

The engine's instance is made in the frame's CRS from that WKT. Nothing of a
site is written in the adapter or the app (hard rule 14): the CRS, the box,
the files and the layers come from the package.

### 5. Coordinates

The engine's scene is in the frame's coordinates: x is E, y is N, z is H, the
identity, so the adapter passes frame coordinates as they are and the frame's
`toWorld` is not needed to read a pick. ADR-001's mapping is the lab's own
scene's, the frozen layer's, and it is not used on this route. Hard rule 7's
aim holds by the engine's own placement: its tiles and features are drawn from
Float32 offsets to a Float64 origin, and the adapter's own meshes (the water,
the barriers) are made the same way, at an origin of their own (the grid's
north-west corner, a barrier's first point), their positions computed in
Float64 from the kernel's grid and store functions before the offset is
stored. The pipeline keeps a box within a few kilometres, where an offset in
Float32 is under a millimetre (reasoned: 2⁻¹² m at 6 km).

### 6. The flood on the engine's context

The flood runs on a `WebGPURenderer` forced to its WebGL 2 backend and made on
the engine's own context (experiments 024 and 025): the `context` option of
the WebGL 2 backend, which three documents in its source and not on its
documentation site. Each renderer forgets the other's state before it draws
(`Renderer.resetState`, `WebGLRenderer.resetState`, documented for a shared
context). The water is drawn by the lab's renderer into the engine's
framebuffer after the engine has drawn, with the engine's camera, against its
depth buffer: no texture crosses from one renderer to the other. The only
reads of the GPU in a frame are the flood's own interval reads. The grid
follows the site by the app's rule: the smallest factor of the package's grid
that gives cells of 2 m or more and a million cells or fewer, on WebGL 2 (2 m
on the pilot, 5 m on the domain, as measured in experiments 019, 024 and 025).
WebGPU is not on this route: Giro3D takes no other renderer.

### 7. The standing risk, and what guards it

The route rests on Giro3D 2.0.7 running on a three it does not declare (its
peer range is `^0.180.0`; the lab's three is 0.187.0), and on the WebGL 2
backend's `context` option (D-088). Guards:

- **Exact pins.** `package.json` names `three` 0.187.0, `@giro3d/giro3d` 2.0.7,
  `ol` 10.8.0 and `proj4` 2.23.0 exactly, and one `overrides` entry makes npm
  give Giro3D the lab's three: without it npm refuses the tree (ERESOLVE,
  measured). The override is the declared form of the risk, not a way around it.
- **A check in `npm run check`** (`modules/giro3d/one-three.test.ts`) that
  fails when a pinned version moves in `package.json`, the lock file or what
  is installed; when more than one three is installed; when Giro3D's `three`
  does not resolve to the lab's; or when, loaded in Node, Giro3D's objects are
  not instances of the classes the flood's `three/webgpu` gives.
- **At run time** the adapter refuses to start unless Giro3D's camera and map
  are objects of the lab's three, and unless the lab's renderer draws on the
  engine's context.
- **On an upgrade** of three or Giro3D the pins are moved by hand, which makes
  the check fail until it is read, and the hidden-page checks of the step
  (experiment 026) are run again.

The route ends (D-089) if the tie breaks on an upgrade and cannot be kept.

## Evidence

- Experiments 024 and 025 (D-086, D-088), measured: the slice on Giro3D, the
  flood and the query unchanged, the depth drawn equal to the flood's in every
  cell, the tables equal to the lab's own run and to the Float64 reference.
- npm 11.16.0, measured on 2026-11-25: `npm install --dry-run --offline` with
  the pins and without the override stops with ERESOLVE on "peer
  three@"^0.180.0" from @giro3d/giro3d@2.0.7"; with it, the tree resolves with
  one three (`.scratch/026/install-without-override.txt`).
- Giro3D 2.0.7's pages, read on 2026-11-24 and 25 under
  `https://giro3d.org/latest/apidoc/`: `classes/sources_GeoTIFFSource.GeoTIFFSource.html`,
  `classes/core_geographic_CoordinateSystem.CoordinateSystem.html`,
  `interfaces/core_Instance.InstanceOptions.html`,
  `classes/entities_FeatureCollection.FeatureCollection.html`,
  `classes/core_layer_ColorLayer.ColorLayer.html`,
  `classes/sources_VectorSource.VectorSource.html`,
  `classes/core_Instance.Instance.html`,
  `interfaces/core_Instance.PickObjectsAtOptions.html`. three r187's
  `docs/pages/Renderer.html` and `WebGPURenderer.html` (experiment 025).
- What this session measures is in experiment 026's report.

## Consequences

- Easier: a site at extent, picking, a sun, a camera and loading by tiles are
  the engine's; the lab's code on this route is the adapter and the app.
- Harder: the lab's look and its 1 m line on WebGPU are not on this route;
  they stay in the frozen layer. A frame on this route is the engine's and
  the flood's together, and is measured in step 8.
- Two coordinate conventions, ADR-001's in the frozen layer and the engine's
  here (section 5); two copies of the viewer's plain code until the tidying.
- `docs/ARCHITECTURE.md`: section 2 (the adapter, its line in the rules, the
  frozen layer), section 3 (the optional `terrainCog`), sections 4 (the
  engine's coordinates), 8 (the representation on this route), 12 and 13
  (this ADR; the standing risk).
