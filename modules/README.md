# Modules

Each module is a separate folder that depends on the kernel contracts only. A module
does not import another module. The one exception: `terrain`, `solids`, `water`
and `lines` may import `render-three` (architecture section 2; `lines` since
ADR-013). `flood` never does: what it
needs from a renderer it declares itself, and the render host satisfies it by its
shape (ADR-010).

## Planned

| Module | Step | Function |
|---|---|---|
| io-site | 2 | Load the site package |
| render-three | 2 | Implement the representation contract on Three.js, including picking that returns the feature ID |
| terrain | 2 | Terrain from the DEM |
| solids | 2 | Extruded solids of any layer a site package declares, from a footprint, a base and a top. Named `buildings` until step 2b session 2 |
| flood | 3 | The flood as a simulation: the Float64 reference solver on the CPU and the same scheme as render-target passes on the GPU (ADR-004, ADR-003 part 2) |
| water | 3 | Draws the water from a simulation's depth field, with no readback (ADR-010) |
| query | 4 | Simulation results per feature, a scenario's barriers on a grid, and the comparison of two runs (ADR-011, ADR-012) |
| lines | 5 | A `lines` layer drawn as ribbons draped on the terrain, picked by identity (ADR-013) |
| sun | 5 | The sun's direction for a site, a date and an hour, from the package's `globe` (ADR-013) |
| traffic | 6 | Vehicles on the package's road network, behind kernel/sim's contract; imports the kernel only (ADR-014) |
| giro3d | 7 | The adapter of the turn (ADR-015): the site drawn by Giro3D with every identity, picks as FeatureRefs, the lab's renderer on Giro3D's context for the flood's passes and the water, the lab's sun on the engine's light. Imports Giro3D, OpenLayers, three and the kernel, and no other module. Since the turn `render-three`, `terrain`, `solids`, `lines` and `water` are frozen |

In step 2, session 2, four modules are written, with tests in Node for everything
that needs no renderer: `io-site`, `render-three` (the scene host on
`WebGPURenderer`; ADR-003 part 1), `terrain` and `solids` (then called
`buildings`). In step 3, session 2, `flood` and `water` are written, with the
flood's reference solver, its layout and its blocked-cell functions tested in
Node, and its GPU solver checked against the reference on a hidden page
(`experiments/009-flood-module/`). In step 4, session 2, `query` is written
(results per feature, a scenario's barriers on a grid, the comparison of two
runs; it imports the kernel only), `io-site` reads a scenario's file, `solids`
draws walls and hides a removed feature, and `flood` keeps the largest depth
and the arrival of every cell in a fourth pass (experiment 019). In step 5, session 1,
the look of feasibility point FV goes into `render-three`'s host, not into a
module of its own (ADR-013): levels, form R, the sun, shadows, sky, haze and the
render pipeline; `lines` and `sun` are written, `flood` gives out its discharge
as a texture, `water` takes a mesh step and the flow, `terrain` an image, and
`solids` draws walls with a thickness (experiment 020). In step 6, session 1,
`traffic` is written (vehicles on the network, by the quickest way, standing
where a road closes; ADR-014), with its checks in Node; `io-site` reads the
package's optional road network; `lines` draws bodies on the draped roads,
for which `render-three`'s mesh handle takes new positions (experiment 021).
