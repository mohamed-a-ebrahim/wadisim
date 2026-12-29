# ADR-013: The look in the engine

- **Date:** 2026-11-22
- **Status:** **Accepted as built, 2026-11-23 (D-079).** Written
  as Proposed and built in the same session, as the brief's ruling 2 asked
  (D-077: direction reviews after); written before the code that depends on
  it. **Amendment 1** (the water's second form, 2026-11-24): accepted as built (D-082),
  written before its code, as the brief of the session before
  F2 rules (its ruling 2).
- **Step:** 5, session 1 (`docs/steps/step-05-look-session-1.md`, task B)

## Context

Feasibility point FV measured the visuals in a throwaway, experiment 018, with
its own copy of the scene host: nothing of it is in the engine. The owner
accepted form R with W2 (D-077). In that form the whole list of D-069 runs at
half the internal resolution, the water's mesh is coarser than the flood's
grid, and the flood runs at 1 m cells and 63.61 times real time. The look was
clean in the same frame on a free machine (measured, visible page,
experiment 018).

Experiment 018 found what the modules lack for it (architecture 8.4):

1. the flood gives out its depth and not its discharge;
2. the host keeps its renderer, scene, camera and lights to itself;
3. its sun is fixed;
4. no mesh casts or receives a shadow;
5. a look's material numbers are fixed when it is made;
6. the frame is one render call: no render pipeline, tone mapping, output
   colour space or upscaling;
7. the water's look gets the depth and not the bed;
8. the terrain's look takes no image;
9. the package does not say where the site is on the globe, and nothing
   gives the grid's convergence;
10. the host cannot read its canvas;
11. the water's mesh is built on its field's grid only.

The brief rules four things in advance. The kernel does not change for the
sun. This ADR is written and built in one session. The flood may give out its
discharge. Lines get a representation of their own.

The constraints that stand:

- `render-three` is the only module that owns renderer objects;
- `flood` imports `three/tsl` and `three/webgpu` and never `render-three`;
- the simulation does not know the scene (principle 5);
- no value of a site in `kernel/`, `modules/` or `apps/`;
- the frame-to-scene mapping lives once, in the frame;
- picks and the flood's depths must not change with a look (the brief's
  check of B).

## Options

**1. Where the look lives.**

| Option | Pros | Cons |
|---|---|---|
| A. In `render-three`'s host. The host owns lights, sky, haze, shadows, the render pipeline and every material. A look is set whole by one call with a settings object; the app holds the settings | One owner of renderer objects, as now. Experiment 018's host is this, so the code is the measured code. Terrain, solids, water and lines stay free of three | The host grows. A setting that is not in the settings type needs a change of the host |
| B. A new module `look` that owns the renderer's frame | The host stays small | Two modules own renderer objects, which breaks section 2. `look` would need the host's scene, camera and meshes: the same coupling under another name |
| C. Each drawing module makes its own materials | A module knows its own surface best | Three modules import three. The pipeline, the lights and the shadows still need one owner |

**2. How the flow reaches the water.**

| Option | Pros | Cons |
|---|---|---|
| A. The flood gives out its discharge texture as it is: on faces, the staggered layout the solver keeps. The drawing side declares that shape. The water's vertex stage reads the four faces of its cell | No pass is added to a step. Four texel reads a vertex, at the water's vertices only | The shape names a staggered layout. It is a standard one (discharge through the west and the north face of each cell), and it is declared once, by the drawing side |
| B. A fifth pass a step writes a velocity at cell centres | The drawing side gets a plain cell field | One pass a step more, paid by the simulation for the sake of a picture. On the WebGPU line at 1 m that is 15 passes a frame |
| C. Keep 018's slope of the water level | Nothing changes in the flood | The flow shown is not the flow simulated (D-070 said so), and ruling 3 asks for the discharge |

**3. Lines** (ruling 4).

| Option | Pros | Cons |
|---|---|---|
| A. A new module `lines`: a `lines` layer as ribbons of a width, draped on a ground field, each vertex carrying its feature's index, picked by identity. A barrier stays a wall of `solids` and gets a thickness | A road is a surface on the ground, and a barrier is a body that stands on it: two representations for two things | One more module in the named list that may import `render-three` |
| B. Roads as flat walls of `solids` | No new module | `solids` would draw something that is not a solid; its name would lie again (D-040) |
| C. Lines drawn into the terrain's texture | No geometry | Not picked by identity without a second map, and it blurs at the terrain's cell size |

## Decision

Option 1A, 2A and 3A, with the following.

**The host (`render-three`).**

- `setLook(settings: LookSettings): Promise<void>` sets every light,
  material, shadow, sky, haze and pass to a level and resolves when the new
  shaders are compiled. The levels are experiment 018's, each with the one
  before:
  - 0, the host as it was;
  - 1, a sun at its place, light from a sky model, PBR materials, ACES tone
    mapping, temporal anti-aliasing (TRAA) in a render pipeline;
  - 2, one shadow map;
  - 3, ambient occlusion (GTAO, with a pre-pass for normals, depth and
    velocity);
  - 4, the sky drawn, haze, and the water's own material.

  An optional `upscale` makes form R: the scene and its effects at a scale
  of the canvas, brought up by TAAU and a sharpening pass, ambient occlusion
  at its own scale, and shadows drawn once per sun. The numbers are a
  `LookSettings` object, which the app holds as it holds its colours.
  Experiment 018's settings are the app's presets: L0, L4, R, and R with W2.
- `setSun(toward: { e, n, h } | null)` gives the direction toward the sun in
  frame terms. The host turns it into the scene through the frame, as it
  does its up direction. With null the host keeps its old fixed sun (150°,
  48° from grid north). The sky model, the environment light made from it and
  the shadow follow the sun. Under the horizon the sun light is off.
- **Shadows**: lit and feature-state meshes cast and receive, a field mesh
  receives. A mesh can say it only receives (`shadows: 'receive'`), as a
  draped line does. The shadow camera covers the box of every mesh that
  casts, computed by the host from the meshes it draws. Nothing of a site is
  given for it.
- **Looks** keep what they were made from, so every level can make its own
  material for them, and a mesh is drawn with its look's material at the
  current level. A feature-state look at every level keeps the alpha that
  hides a removed feature (ADR-012). A look may be `draped`, drawn with a
  polygon offset over the surface under it.
- **An image on a lit look** (`image: { source, box }`): the box in frame
  coordinates is mapped to the scene through `frame.toLocal` of its corners,
  and the image is laid on the surface by world position. It is drawn from
  level 1 (L5 of experiment 018).
- **A field look** may also be given the field's `bed` and a `flow`. Level 4
  then draws 018's water: colour by depth, the sky's reflection, a normal
  from the slope of the water level, and ripples. The ripples move along the
  flow, and their strength follows its speed. Without a flow the ripples
  follow the slope of the water level, as in 018. Without a bed the water is
  drawn lit, as at levels 1 to 3. Where the water is and how deep is the
  same at every level: the same vertex raised by the same depth, the same
  cells left out.
- `FaceFlowTexture` is the shape of a flow on faces that the host declares.
  It is a grid, a margin, and `current()`. Texel (c + margin, r + margin)
  holds in x the discharge per unit width through the west face of cell
  (r, c), positive toward east, and in y through its north face, positive
  toward south. The host takes east and south in the scene from the frame.
  A cell's flow is the mean of its two faces each way, divided by its depth.
- `readCanvas()` draws one frame and returns the canvas as RGBA bytes.
- `MeshHandle.setVisible(on)`: a mesh can be left out of the frame without
  being disposed. It is how the viewer shows one run's water at a time.

**The flood (`flood`).** `GpuFlood.dischargeTexture` has the shape of
`FaceFlowTexture`. It is the discharge target the last step wrote, the one
the reading `discharge` reads: ruling 3. Nothing is added to a step.

**The water (`water`).** `WaterOptions.meshStep` is the step of its mesh in
cells, 1 by default. With 2 it is W2 as D-075 fixed it: a vertex at the
centre of every second cell each way, with the last row and column, each on
its own cell's bed and reading its own cell's depth. It is not a mean. The
water hands its look its bed and, when given one, its flow.
`Water.setVisible(on)` passes through to its mesh.

**The terrain (`terrain`).** `TerrainOptions.image` is an optional image with
the box it covers. It is given to its lit look.

**Lines (`lines`, new).** It draws a `lines` layer of a view as ribbons. Each
line is cut into pieces no longer than the ground field's cell, and each
piece stands at the ground's height, bilinear between cell centres, lifted a
few centimetres and drawn with a polygon offset. It has a feature state per
layer: a colour per feature, a selection, and the alpha that hides a removed
one. `pick` returns the line's feature. It may import `render-three`, so it
joins the named list: `terrain`, `solids`, `water`, `lines`. The width, the
lift and the colours are the app's. No layer is named: the app drapes the
`lines` layers a package declares, and a scenario's barriers stay walls.

**Walls (`solids`).** `WallsOptions.width` gives a wall a thickness: a box
along each segment, standing on the ground and reaching a little under it.
With width 0 a wall is what it was.

**The sun (`sun`, new; ruling 1).** It is a module on nothing but plain
TypeScript; it imports no other module and nothing of three. It holds:

- experiment 018's solar position (NOAA's calculator, after Meeus), checked
  in a Node test against JPL Horizons;
- the turn from true to grid north by the site's grid bearing of true north;
- the direction toward the sun in frame terms;
- local mean solar time from a longitude, for the viewer's stated default
  hour.

**The package (`tools`, `io-site`; ruling 1).** The shared writer of a package
(`tools/package.py`) adds a field `globe` to the manifest, for every site:

- `latitudeDeg` and `longitudeDeg` of the box's centre;
- `trueNorthGridBearingDeg`, the grid bearing of true north there;
- the point `at` (e, n) they are of, and how they were found.

They are found by pyproj, by experiment 018's method: the centre to WGS 84,
then the point 1 km along the geodesic of azimuth 0, back into the CRS. The
package stays at version 1, and the field is one a loader may ignore. `io-site`
checks the field when it is there and gives it out as `manifest.globe`. A
package without it has `globe` undefined, and the viewer then says on the
screen that the sun is the host's fixed one.

**What does not change.** The kernel: no contract and no function. The flood's
scheme, its passes and its readings. The picks: a look changes materials and
passes, never geometry, and a pick is a ray against the geometry. That is the
brief's check of B, measured and not assumed.

## Evidence

- **Experiment 018** (`experiments/018-visual-feasibility/REPORT.md`), all
  measured unless said:
  - the levels and their settings, and their cost with the cap off;
  - form R with W2 clean at 63.61 times real time on a free machine;
  - picks of experiment 007's rays identical at L0, L4 and in R, on both sites
    and both backends;
  - the flood's depth after 3,000 steps equal in every cell at every level;
  - the sun within 0.0062° of JPL Horizons;
  - the convergence's sign checked on its own.

  The water's 1 m mesh costs 3.0 ms a frame with the cap off: the three
  quarters of its triangles that W2 leaves out.
- **Three.js r187**, the installed package (`node_modules/three`, 0.187.0),
  read in experiment 018 and again in this session for what is new here:
  - `src/renderers/common/RenderPipeline.js` (`outputNode`, `render`);
  - `src/nodes/display/PassNode.js` (`setResolutionScale`, `setMRT`);
  - `examples/jsm/tsl/display/TRAANode.js`, `TAAUNode.js`, `SharpenNode.js`
    and `GTAONode.js`;
  - `examples/jsm/objects/SkyMesh.js`;
  - `src/renderers/common/extras/PMREMGenerator.js` (`fromScene`);
  - `src/nodes/fog/Fog.js`;
  - `src/nodes/lighting/ShadowNode.js` (`autoUpdate`, `needsUpdate`);
  - `src/materials/Material.js` (`polygonOffset`, `polygonOffsetFactor`,
    `polygonOffsetUnits`);
  - `src/core/Object3D.js` (`visible`).
- **The flow shape** is the solver's own storage: `modules/flood/scheme.ts`,
  its header ("qx(i, j) through the west face of cell (i, j), positive
  eastward; qy(i, j) through the north face, positive southward").
- **Ripple strength by speed** (reasoned): 018's thresholds were water-level
  slopes of 0.0004 and 0.004. Manning's formula with n = 0.035 at 1 m of depth
  turns them into speeds of 0.57 and 1.81 m/s. The settings take 0.5 and
  1.8 m/s. The pattern still moves at 018's 1.6 m/s along the direction, so
  that its phase does not shear where the speed changes.

## Consequences

- **Easier.** A person meets the engine in the look the owner accepted, from
  the viewer, with no URL. A new look is a settings object. The flow drawn is
  the flow simulated. Roads and a barrier are seen and clicked.
- **Harder.**
  - The host is the largest file of the engine, and every look is its
    business.
  - Level 1 and above draw through a render pipeline, so a frame there is
    several passes. A hidden page times them and no visible page does, until
    feasibility point F2.
  - The sky's environment light is made again when the sun moves: a cost when
    the viewer's hour is changed, not in a frame of the loop.
- **Not settled here.**
  - The look on the fallback backend at full rate. Experiment 018 did not
    measure its frame with the full set, and W2 on WebGL 2 was not checked
    there; this session checks it on the hidden page.
  - A weaker device (open question 1).
- **`docs/ARCHITECTURE.md`:**
  - section 2, two modules, `sun` and `lines`, and `lines` in the named list;
  - section 3, the manifest's `globe`;
  - section 4.4, the convergence applied;
  - section 6, the discharge as a texture;
  - section 8, the host's look and the shapes it declares;
  - section 8.1, walls with a thickness;
  - section 8.2, lines picked;
  - section 8.3, the terrain's image and the water's mesh step;
  - section 8.4, the look as designed, in place of as measured;
  - section 9.5, lines drawn;
  - sections 12 and 13.
- **`.dependency-cruiser.cjs`:** `lines` joins the named list of modules that
  may import `render-three`.

---

## Amendment 1 (2026-11-24, the session before F2): the water's second form

- **Status:** **Accepted as built, 2026-11-24 (D-082).** Written
  as Proposed before its code, as the brief
  rules (`docs/steps/before-f2-water-and-clock.md`, rulings 2 to 5; D-081).
- **Experiment:** 022 (`experiments/022-water-and-clock/`).

### Context

The owner used the viewer on 2026-11-24: the water does not read as real
water, which he had expected (D-080, open question 37). The water of level 4
is drawn opaque, coloured by depth, with ripples in the shading that fade out
between 120 and 450 m from the camera. What it lacks, as direction reads it
in the host (the brief's ruling 4):

1. it is opaque from the first centimetre;
2. nothing marks fast water or the front;
3. its ripples are gone beyond 450 m, so from an overview it is a flat brown
   sheet;
4. the sun does not glint on it.

Two causes of 3 and 4 are in the host as built, and are reasoned here, not
measured:

- the sky reaches the water through the scene's environment light, which every
  material shares at an intensity of 0.18 (`LookSettings.physical`), so water
  reflects the sky at about a fifth of the brightness the sky is drawn with;
- with a roughness of 0.05 the sun's highlight is a lobe of a few tenths of a
  degree; on a half-resolution scene brought up by TAAU it is smaller than a
  pixel and is averaged away, and where the ripples have faded nothing widens
  it.

The brief rules: the second form is a setting of the look beside the first,
both kept and offered; the first stays the default until F2; where the water
is and how deep may not change (the same vertices raised by the same depth,
the same cells left out, the same mesh step), so picks and the flood's fields
stay identical to the bit; it is made from what the engine has at the
surface (the depth, the bed, the simulated discharge, the sun and the sky),
with no image and no asset; its cost is said, not judged; the surface's own
material is preferred to a new pass.

### Options

**1. Where the second form lives.**

| Option | Pros | Cons |
|---|---|---|
| A. A setting of the look: `LookSettings.water.form` is `'first'` or `'second'`, and `water.second` holds the second form's numbers. The host builds level 4's water material from it | One owner of renderer objects, as the ADR decided. The viewer offers it beside any full look. Each part can be left out by its settings, so its cost can be measured | The host grows again |
| B. A fifth level, or more presets in the viewer | No new field | The water is one choice among the looks' four: every look would be doubled |
| C. In `modules/water` | The water module knows its surface | It would need three; section 2 keeps three in `render-three` |

**2. Shallow water that shows the ground** (item 1).

| Option | Pros | Cons |
|---|---|---|
| A. Blending in the water's own material, premultiplied: the light the surface sends (its reflection and its body colour by depth) over the ground already drawn, which shows through by the share the water lets through, `(1 − F) · exp(−depth / clearDepth)`, with F Schlick's Fresnel of water | No pass: the water is drawn after the opaque meshes in the same scene pass. The reflection keeps its strength over thin water | The water is no longer in level 3's pre-pass of normals, depth and velocity (three's pass leaves transparent objects out of it): TAAU and TRAA reproject it by the depth of the ground under it when the camera moves, and ambient occlusion is the ground's |
| B. The frame behind the water read in the shader (three's backdrop and viewport texture) | Refraction could be drawn too | A copy of the frame in every frame: a pass by another name |
| C. Dithered, in the opaque queue, resolved by the temporal anti-aliasing | Stays in the pre-pass | Noise that the half-resolution form shows; the reflection would need a division by the share drawn |
| D. The body colour mixed toward a colour declared for the ground | Opaque and cheap | False wherever the ground is not that colour, as under the aerial photograph and in shadow |

**3. Fast water and the front** (item 2).

| Option | Pros | Cons |
|---|---|---|
| A. In the shader, from the discharge and the depth: foam where the speed is high, and a front where water stands beside a dry cell and flows toward it | Made of the simulated flow and depth only, as ruling 4 lists; the neighbours' depths are read already, for the slope of the water level | The front is a band about one cell of the mesh wide, as the mesh's step lets it be |
| B. The front from the arrival field the fourth pass keeps | It is the simulation's own arrival | Not in ruling 4's list, and absent when results are not kept |

**4. The water seen from far** (item 3).

| Option | Pros | Cons |
|---|---|---|
| A. A second, longer pattern of ripples that moves with the flow and is drawn to a few kilometres; and the ripples that are no longer drawn turned into roughness | Shading that reads at an overview's distance; the roughness is what the faded ripples were | Two more evaluations of noise a fragment |
| B. The first pattern drawn farther | Nothing new | It aliases: a 3 m pattern is two or three pixels across at an overview's distance in form R |

**5. The sky and the sun** (items 3 and 4).

| Option | Pros | Cons |
|---|---|---|
| A. The sky's environment, which the host already makes from its sky model, read along the reflected ray at the water's roughness and weighted by Fresnel, so that the water reflects the sky at the strength it is drawn with; the sun's glint widened by the roughness of item 4 | One more environment read a fragment; no pass. The glint is where the geometry puts it | Buildings are not reflected, only the sky |
| B. Screen-space reflections | Buildings reflected | A pass over the frame, and holes at the edge of the screen |

### Decision

Options 1A, 2A, 3A, 4A and 5A.

**The settings (`render-three/look.ts`).** `WaterLookSettings` gets
`form: 'first' | 'second'` and `second: SecondWaterSettings`. The first form is
level 4's water as it was, line for line, and stays the default of every look
until F2. The second form has four parts, each of which is null to leave it
out (for its cost, and for a person's eye):

- `clarity`: shallow water shows the ground: `clearDepth` (metres) and
  Fresnel's `f0`. Without it the second form is opaque.
- `reflection`: the sky at a `strength` given in units of the sky as drawn,
  a roughness from `nearRoughness` to `farRoughness` as the first pattern's
  ripples fade with distance (scaled, as they are, by the flow and the depth),
  and Fresnel's `f0`.
- `marks`: foam where the speed is between `fastFrom` and `fastFull` metres
  a second; a front where a neighbour cell is dry and the water flows toward
  it at `frontFrom` to `frontFull` metres a second; the foam's colour, the
  share of the pattern it covers and its mean where the pattern is no longer
  drawn.
- `far`: the second pattern: its wavelength, amplitude, speed, and the
  distance at which it is gone.

**The host.** At level 4, `form: 'second'` builds the second material. What
it shares with the first, unchanged: the vertex raised by its cell's depth;
the colour by depth; the normal from the slope of the water level; the first
pattern of ripples; the flow from the discharge. A cell under the minimum
depth is discarded by a mask in place of the alpha test, so that a thin
water may be drawn at a low alpha and still be discarded where the first
form is (`depth ≥ minimum`, the same comparison on the same varying). With
`clarity` the material is transparent, blended as premultiplied light (one,
one minus the source's alpha), drawn in a single pass on both sides, and
writes depth; the haze is applied to it in its premultiplied form. The sky's
environment is read through three's `pmremTexture`, and pointed at the new
environment when the sun moves. Nothing is added to the render pipeline.
`describe()` says which form the water has.

**The viewer.** A choice under the look, "Water", with two entries in plain
words; the first form is the default. For drivers, `water=first|second` and
`waterwithout=` a list of the parts left out.

**What does not change.** The kernel. The flood. The water module and its
mesh. The first form and every look's other numbers: every earlier check and
picture is what it was. The picks: water is not picked.

### Evidence

- **Three.js r187**, the installed package (`node_modules/three`, 0.187.0),
  read for this amendment:
  - `src/materials/nodes/NodeMaterial.js` (`maskNode`, `setupDiffuseColor`'s
    alpha test, `setupOutput`, `setupFog`, `premultipliedAlpha`, `outputNode`,
    `envNode`);
  - `src/renderers/common/Renderer.js` (a transparent double-sided material is
    drawn twice unless `forceSinglePass`);
  - `src/renderers/webgpu/utils/WebGPUPipelineUtils.js` and
    `src/renderers/webgl-fallback/utils/WebGLState.js` (`CustomBlending`);
  - `src/nodes/pmrem/PMREMNode.js` (`pmremTexture(value, uv, level)`, a
    texture made by `PMREMGenerator` is used as it is);
  - `src/nodes/lighting/EnvironmentNode.js` and
    `src/nodes/accessors/MaterialProperties.js` (the environment's intensity is
    the scene's for every material without an `envMap`);
  - `src/materials/nodes/MeshStandardNodeMaterial.js` (`roughnessNode`,
    `emissiveNode`).
- **Water's Fresnel at normal incidence**, reasoned: ((1.33 − 1) / (1.33 + 1))²
  = 0.020.
- **The second form's numbers** are drawing choices, reasoned in experiment
  022's report, and are the app's (`apps/viewer/src/looks.ts`).
- **What each part costs** is measured on a hidden page, as differences inside
  one block, indicative (experiment 022). The frame is judged at F2.

### Consequences

- **Easier.** The owner can judge the water beside the first form in the same
  look, and F2 can measure both in the same frame.
- **Harder.**
  - The water's second form is not in the pre-pass: when the camera moves,
    the temporal passes reproject it by the ground's depth, which can smear
    deep water in the channel while the camera moves; a still picture is not
    affected.
  - The sky is reflected and buildings are not.
  - The front is about one mesh cell wide: 1 m, or 2 m with W2.
- **Not settled here.** Which form the engine keeps: F2 (open question 37).
- **`docs/ARCHITECTURE.md`:** section 8.4, the water's two forms.
