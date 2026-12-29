# Experiment 025: a test of extent, the lab's slice on Giro3D over the event's domain

- **Date:** 2026-11-25, one session under D-077.
- **Plan step:** the test of extent ordered by D-085 and D-087, after the trial
  of what exists read "between" (D-086). Brief:
  `docs/steps/extent-on-an-existing-engine.md` (sha256 `ce21307f…4356af6`).
- **Question:** does the lab's slice, with its flood and its query as they are,
  stand on Giro3D over a site many times larger? And what are the flood's
  results per feature worth at the cell size such a site forces?
- **Success gate:** the brief's, fixed before: each of the five items in one of
  three states with its evidence; the measures of task C with the load; task
  D's table; the reading in the yardstick's words; nothing changed in
  `kernel/`, `modules/` or `apps/`, `npm run check` passing; the report and
  the papers. **The turn is the owner's; this report draws no verdict.**

## Setup

- **The site** (task B), `paiporta-domain`: the second site's event domain,
  E 717000 to 723000, N 4365500 to 4369500 (EPSG:25830), 6 by 4 km, 24 times
  the pilot. Why there (measured from OpenStreetMap's waterways): the ravine
  ("Barranc de Xiva") crosses the west edge at N 4368555, 589 m upstream of
  where the Horteta joins it at Torrent (open question 22's "where the water
  was still in its channels"), and leaves by the east edge; with the north edge
  at 4369000 it would cross that edge twice. The pilot box lies inside.
- **Downloads, measured: 251.4 MB of the brief's 300 MB.** The same three
  sources as the pilot (`data/LICENSES.md`, rows 9b to 13b, written before the
  pipeline read them):
  - The Cadastre: the files of the seven municipalities whose territory reaches
    the box (Alaquàs, Aldaia, Catarroja, Paiporta, Picanya, Torrent, València;
    València's reaches the north-east corner), 76.8 MB new, Paiporta's kept.
  - The terrain: the same 1 m sheet. Its strips are whole rows of 29,360
    cells, so GDAL's read of 4,000 rows costs 289.1 MB. LZW decodes a strip from
    its start, so each row was read only up to the box's east edge: 168.6 MB
    in 42 multi-range requests, decoded by this site's own decoder
    (`tools/sites/paiporta-domain/strips.py`). Checked: on nine whole strips it
    gives GDAL's values to the bit, and the pilot box inside the new window is
    the pilot's GDAL-written window to the bit (1,000,000 values).
  - OpenStreetMap: highways and waterways over the box, 4.6 MB.
  - Probes of the same sources (the Cadastre's feed, the sheet's strip table,
    municipal boundaries, multi-range support): 1.5 MB.
- **The package**, by the lab's pipeline as a new site
  (`tools/sites/paiporta-domain/`, the pilot's files with several
  municipalities): built in **41.5 s** (measured; peak resident memory 833 MB);
  the format's contract check passes in 6.9 s. It holds the terrain at
  **1 m: 6,000 × 4,000 cells** (96 MB, and a mask of 24 MB), **8,972
  buildings, 36,231 parts, 14,121 parcels, 5,816 roads** and the road
  network. The flood's grid is the viewer's rule at factor 5: **1,200 × 800 =
  960,000 cells of 5 m**, 108,919 of them blocked.
- **The run** (`runs/`): the pilot's run with its inflow on the west edge by
  D-068's rule (`inflow_stretch.py`): the column's lowest cell, row 943, and
  the unbroken run within 3 m of it, 30 m from N 4368547 to 4368577, which
  holds the ravine's crossing. 3,200 m³/s, ramped over 120 s, every other edge
  free. **The run as ruled keeps the pilot's 10 m cap**; a second run differs
  only by a 16 m cap (item 3).
- **The engine and three:** Giro3D 2.0.7 (still npm `latest`) on **one
  three.js, the lab's 0.187.0**, for Giro3D, the page and the flood. The
  experiment's own `node_modules` holds Giro3D, OpenLayers 10.8.0 and proj4
  2.23.0 and no three (`--legacy-peer-deps`); `vite.config.ts` aliases every
  name of three to the lab's package and pre-bundles none. 40 packages,
  installed from the lab's npm cache (`results/dependencies.txt`).
- **Device and browser:** Apple M4, macOS 27.2, Node 24.18.0, Chrome for
  Testing 157.0.8103.38. **Hidden page only:** 8 blocks, 8.9 of the session's
  30 hidden minutes; no visible page. Load averages are in each result file.
- **How it was run:** the page `trial.html` (`page/*.ts`, from experiment
  024's) on `npx vite experiments/025-extent --port 5205 --strictPort`; the
  driver `measure.mjs` (`smoke`, `check`, `frames`); in Node,
  `node/reference.test.ts` and `compare_tables.py`. The clock is in
  `results/clock.txt`.

## The five items

| # | Item | State | Evidence (measured unless marked) |
|---|---|---|---|
| 1 | The site drawn by Giro3D at the domain's extent, every identity | **Stands** | The terrain is the raw GeoTIFF window (6,000 × 4,000 cells of 1 m, 51.8 MB, 512-cell tiles, no overviews) as Giro3D's `GeoTIFFSource` tiles it, with nothing written for it. **36,029 building parts** extruded by one `FeatureCollection` (the package's 36,231 less the 202 whose top equals their base, which the lab does not draw either), each with its part's identity and its building's identity and attributes. **5,816 roads** draped by a `ColorLayer`, each with its OSM way id. The page is ready in 2.7 s and Giro3D's map idle 2.6 s later: **5.3 s to load** (5.3 to 6.1 s in all eight blocks). It draws at experiment 018's overview scaled to the domain (0.62 of its diagonal, 4.5 km from its middle) and along the street (018's street view as it is on the pilot box, 226 m from its target): `.scratch/qa/025/overview-final.png`, `street-final.png`. |
| 2 | A building picked by identity anywhere in it | **Stands** | 30 clicks, one in each of 6 by 5 equal cells of the domain (every cell has a building), at the roof of the cell's tallest part, the camera 250 m away: **30 of 30 return the building aimed at**, 29 the part aimed at and one an adjoining part of the same building; **30 of 30 attributes equal `buildings.json`**. During the close-ups Giro3D logged 98 warnings "Invalid near plane distance"; no pick failed. |
| 3 | The lab's flood, unchanged, over the whole domain on about a million cells of 5 m, in the same scene, nothing read back to draw it, hidden by the buildings in front | **Stands at a named cost: the run's depth cap raised from 10 to 16 m** | `modules/flood` unchanged, on a `WebGPURenderer` (WebGL 2 backend) made on Giro3D's own context, as in experiment 024, over **all 960,000 cells**. Its water is drawn by the lab's renderer **into Giro3D's own framebuffer**, after Giro3D has drawn its scene and with Giro3D's own camera, tested against Giro3D's depth buffer. **Hidden by the buildings in front: 851 water pixels at the overview, 78,412 along the street.** **Nothing read back to draw it:** in the page's 684 frames, all drawn by Giro3D's loop, the only GPU reads are the flood's own interval reads (10 intervals, 50 calls, as in the lab's viewer). **The depth drawn equals the flood's own read in all 960,000 cells** (42,702 wet, at 3,003 s). **The cost:** the run as ruled does not hold. The 3,200 m³/s on the 30 m stretch the bed rule gives pass the pilot's 10 m cap in the inflow cell itself: on the Float64 reference in Node at step 210 (74.2 s, 10.0035 m); on the GPU, which reads its guard at its interval read, the deepest cell was 134.4 m at step 1,024 (361.9 s) and the flood stopped (`results/check-ruled1.json`). With the cap at 16 m (D-060: a margin of safety, between D and 4 D; D stays 10 m) the run holds to 3,000 s: deepest 11.59 m, in the inflow cell, on the reference; **10,750 steps in Giro3D's loop in 41.8 s** of wall time on the GPU (hidden, indicative). This cost is the flood's own on this grid, not the engine's: the reference meets it first, in Node, with no engine and no GPU. Set beside the reference at the same step, the GPU's table on Giro3D's context agrees: **all 14,788 statuses equal, largest depths at most 0.19 mm apart, the same 853 features reached** (`results/compare-final-reference-cap16-s10750.json`). |
| 4 | The lab's query, unchanged: a result for every building and road | **Stands** | `buildLink`, `readResults` and `runIdentity` unchanged. The table at 3,003 s has **14,788 rows, one for each of the 8,972 buildings and 5,816 roads**: 14,762 with a largest depth, and 26 whose status gives no reading by the query's design (13 enclosed, 2 with no cell, 11 roads under solids). The link is built once, in 289 ms; a read of the whole table takes 36 ms, at a click and not in a frame. The same table twice (blocks `cap16-1` and `final`) is the same to the bit, fields included. |
| 5 | One version of three for both, no field three does not document | **Met**, with what it rests on shown | **One three, r187**, at run time: `three` and `three/webgpu` give the same `Object3D`, and Giro3D's camera and map objects are instances of the lab's classes (`results/check-final.json`, `oneThree`). **No undocumented field:** the water is drawn by the lab's renderer, so no texture crosses from one renderer to the other. Experiment 024's `Backend.get(texture).textureGPU` is not used; that way still works on one three and is kept for comparison only (`water=giro`, `results/smoke-giro-way.json`, depth equal in all cells). What the route rests on: **(a)** Giro3D 2.0.7 declares `three ^0.180.0` and runs here on 0.187.0, outside that range. The only sign is `THREE.Clock`'s deprecation warning from Giro3D's `MainLoop.js`; nothing tried failed, but Giro3D's makers do not promise it. **(b)** Sharing Giro3D's context rests on the WebGL 2 backend's `context` option. It is documented in three's source JSDoc (`WebGLBackend~Options`) and not on the docs site: `WebGPURenderer~Options` does not list it, and `WebGLBackend.html` is a 404 again today. This is as in experiment 024, which D-086 did not count. **(c)** That the lab's renderer draws straight to the canvas comes from documented properties (`autoClear`, `outputColorSpace`, `toneMapping`), but the effect is read from the source (`needsFrameBufferTarget`). That Giro3D draws straight to the canvas with a linear depth buffer is read from Giro3D's `c3DEngine.js`, not its pages. The occlusion counts of item 3 are the check that both hold. |

Written beyond experiment 024's page (measured by `git diff --no-index`):
`site.ts` +82 −43 (the domain, 018's two views, the buildings' level, a
hillshade and two plain lights in place of the sun); `flood.ts` +240 −156 (the
second way to draw the water, 38 code lines; the check of its texel mapping;
timings); `main.ts` +157 −115 (the run's choice, the water drawn after
Giro3D's scene, the frame loop, memory); `pick.ts` and `query.ts` unchanged;
`vite.config.ts` (one three). Documentation used, beyond experiment 024's
pages: Giro3D's `GeoTIFFSource` ("Performance might be degraded if the
GeoTIFF is not optimized for streaming"), `FeatureCollection` ("choose one
level ... configure both minLevel and maxLevel to this level"), `Map`
("Lighting and shadows"), `C3DEngine`, all under
`https://giro3d.org/latest/apidoc/`; three's `Renderer.html` (`autoClear`,
`outputColorSpace`, `toneMapping`, `setSize`, `resetState`) and
`WebGPURenderer.html`, under `https://threejs.org/docs/pages/`, read again
on 2026-11-25.

## The measures (task C), hidden page, indicative

| Measure | Value | Load (1 min) |
|---|---|---|
| Time to load, navigation to Giro3D idle | **5.3 s** (check `final`); 5.3 to 6.1 s in all eight blocks. Stages: the package by `io-site` 343 ms, Giro3D's site 648 ms, the flood 201 ms, the link 289 ms | 2.3 |
| Memory the page holds, at load | Chrome's heap 387 MB of objects and **990 MB of array buffers** (`Runtime.getHeapUsage`); `performance.memory` 1,372 MB used. Giro3D's own estimate of its scene 52.9 MB; three's counts in Giro3D's renderer **33,610 geometries**, 41 textures; the lab's renderer 80.9 MB (the flood's textures 42 MB, the water's geometry 38 MB). The browser gives no GPU total | 2.3 |
| Memory after the run and the table | 591 MB of objects and 1,526 MB of buffers; Giro3D 55.9 MB; the lab's renderer 96.3 MB | 3.5 |
| The pace | the mean step after 600 s is 0.2794 s (16 m cap): **4 steps a frame give 67.0 times real time** at 60 frames a second | |

The frame, experiment 018's cap-off case (the browser without its frame cap
and vsync, animation frames on a 2 ms timer, Giro3D's own loop, 3 s left out
and 6 s kept), the canvas 1,280 × 720 (device pixel ratio 2; Giro3D draws at
1), in median and mean ms, `results/frames-frames1.json`:

| Case | Round 1 | Round 2 |
|---|---|---|
| Overview, flood still | 13.3 / 39.2 (load 4.1) | 10.6 / 11.0 (3.3) |
| Overview, flood stepping 4 a frame | **68.8 / 75.0** (3.7) | 10.9 / 11.2 (3.3) |
| Street, flood still | 10.0 / 10.0 (3.8) | 10.4 / 10.2 (3.3) |
| Street, flood stepping 4 a frame | 10.7 / 10.6 (3.4) | 10.0 / 10.0 (3.0) |

Two repeats with diagnostics (`frames2`, `frames3`) give the same: round 1 at
the overview 67.1 and 71.3 ms median stepping, everything else 9.0 to 11.9 ms.
What the diagnostics show (measured): the first 250 or so frames after load
run at about 70 ms, the warm-up's 96 frames among them (77 ms each); after
that about 10 ms, whatever the view and the steps. It is not a backlog on the
GPU (a sync after the warm-up waits 32 ms), not the heap (flat through the
slow frames, 1,837 to 1,866 MB), and not Giro3D's loading (it reports loading
in 8 and 9 of those frames). **The cause is not established**; reasoned, the
JavaScript that walks 33,610 meshes a frame before the engine has optimised
it. About 10 ms may be the hidden page's own floor (nested timers): the cases
under it cannot be told apart.

## The flood's own limit at extent (task D)

The statuses of the link on the 5 m grid (the same in the page and in Node;
blocked cells the same, SHA-256 `1b2e5535…`):

| Layer | Status | Features | Share |
|---|---|---|---|
| Buildings (8,972) | read | 8,890 | **99.09 %** |
| | read in its outline | 67 | 0.75 % |
| | enclosed | 13 | 0.14 % |
| | no cell | 2 | 0.02 % |
| Roads (5,816) | read | 5,805 | 99.81 % |
| | under solids | 11 | 0.19 % |

**The fixed sentence does not apply:** far over half of the buildings are
"read". For comparison (measured, experiment 019): the pilot box at 1 m and at
2 m reads 1,635 of 1,638 buildings (99.8 %). Reasoned, not measured: at 5 m a
building is read in the open cells along it, and those cells are shared by
neighbouring buildings more often than at 1 m; the status does not count that
(question 3). In the run itself, 435 buildings and 418 roads reached the
arrival depth by 3,000 s; the run is not about the event's truth (D-067).

## The reading, in the yardstick's words

- **"The lab turns when items 1 to 4 stand at the event's domain and item 5
  is met."** Items 1, 2 and 4 stand at the event's domain, and item 5 is met.
  Item 3 stands at a named cost, so this reading is not reached as measured.
- **"The lab stays an engine when item 1 or item 3 is blocked at that extent,
  or item 5 shows the route cannot be had without two versions of three or an
  undocumented field."** None of these occurred. The site and the flood were
  had over the whole domain; the route was had on one three, without
  `textureGPU`.
- **"Between: they stand at named costs."** The costs, named:
  1. **The run's cap raised from 10 to 16 m (item 3).** The run as ruled stops
     at its cap in its inflow cell on the 5 m grid, at 74 s. This is the
     flood's own; the reference in Node meets it with no engine.
  2. **A median frame over 50 ms on the hidden page, with the load recorded**
     (2.3 to 4.1): at the overview with the flood stepping, in the first round
     of each of three blocks, the first 20 s or so after load (68.8, 67.1 and
     71.3 ms). After that every case is 9 to 12 ms.

  None of the costs the yardstick lists for extent itself occurred: the whole
  domain, not a part; 5 m, not coarser; a load of 5 to 6 s, not over a minute.

So the reading is **between**, on those two costs, and **the turn is the
owner's.** Both costs are set out apart from the engine's. The first belongs
to the flood and its run. The second is a transient whose cause is not
established. Were direction to rule that neither counts against the route,
nothing else measured here would stand in the way of the first reading. That
reading then asks for the frame at extent on a visible page before the turn
is final.

## What the lab's package format could and could not hold

- **It held everything asked, whole:** the 1 m terrain over 24 km² (24
  million cells, 120 MB with its mask), seven municipalities' buildings and
  parts, the parcels, the roads and the network. It was built in 41.5 s, the
  contract check passed, and `io-site` read it in 0.34 s from a local server
  (0.3 s in Node). So ruling 3's fallback, the terrain at the flood's cell
  size, was not needed.
- **It could not hold any of it in parts.** Every file is read whole: there
  are no tiles and no levels. The page held 1.37 GB of heap at load. Giro3D
  could not draw from the package's terrain, a headerless raw grid with no
  levels, and drew from the raw GeoTIFF instead (as the brief planned). It read
  the layers' JSON a second time to make its own features. ADR-008 said "fine
  for a neighbourhood, wrong for a city". At 24 km² it still works on this
  machine, and the cost shows in memory.
- **It cannot say where a feature came from when a layer has several
  sources.** A layer's source is free text ("municipalities 46005 Alaquàs,
  …"). Which municipality's file a building came from is not kept, and the
  format has no declared way for a layer of several editions or files. The
  pipeline checks that no identity is in two files (none is).
- Not of the format: the network's declaration is the pilot's, so the classes
  the pilot did not have (primary, trunk, motorways) carry no vehicles; the
  traffic was not asked.

## What could not be tried, and why

- **The run as ruled to 3,000 s:** it stops at its own cap at 74 s on the 5 m
  grid (item 3). A cap of 16 m is D-060's margin of safety; the inflow's
  stretch and discharge are the ruled ones.
- **Any visible page**, so no frame that counts: out of scope by the brief.
  Every frame here is from a hidden page and is indicative.
- **The cause of the slow first 20 s after load:** three causes are ruled
  out, and no fourth was tested.
- **The lab's own layer at this extent** (ruling 4); **WebGPU on this route,
  the accepted look, the water's look, the traffic** (out of scope).
- **A COG of the terrain**, which Giro3D's page recommends: the raw window
  loaded in seconds, so it was not needed and not tried. **Other levels of the
  `FeatureCollection`:** level 0, one tile for the domain, loads every part at
  once (33,610 geometries in three's renderer); a tiled level was not tried.
- **A comparison with the lab's own GPU run to the bit,** as experiment 024
  made: no such run of the domain exists. The comparison is with the Float64
  reference instead (item 3).
- **The GPU's memory:** the browser gives no total; only Giro3D's and three's
  own estimates.

## Faults on the way (mine)

1. The lab's first Overpass query for the municipal boundaries had latitudes typed
   from memory, which were wrong; it got no answer (the server was at
   capacity), and the query that was used was made from the box's corners.
2. The lab's first alias for `three/examples/...` would have pointed to
   `examples/jsm/jsm/...`; it was corrected before any page ran.
3. The check block of the run as ruled wrote `check-check1.json`. The lab renamed
   it `check-ruled1.json` after the block; its pictures keep the name
   `check1`.

None touched Giro3D, three or the lab's code.

## Conclusion

- **The gate:** passed as a record. Each item has its state and its evidence.
  The measures exist with the load, and so does task D's table. The reading is
  given in the yardstick's words. `kernel/`, `modules/` and `apps/` are
  unchanged since direction's commit (`git diff be194cd` is empty there), and
  `npm run check` passes (362 tests). The papers are drafted in a separate
  commit.
- **What we learned (measured):** over 24 km², Giro3D drew the event's domain
  from its raw terrain with every building part and road and their identities,
  in seconds, and picked buildings anywhere in it. The lab's flood ran
  unchanged over the whole domain on 960,000 cells in Giro3D's frame, hidden by
  its buildings, with nothing read back. The query gave a row for every
  feature, matching the lab's Float64 reference. All of it on one three.js and
  without three's undocumented field, Giro3D running outside its declared
  three. What did not hold is the flood's run at 5 m with the pilot's cap, and
  the first 20 s of frames after load.
- **Resulting decision:** the owner's (D-085, D-087).
- **Next step:** direction's review; then the owner's word on the turn.

## Questions for direction

1. **The run's cap.** The run as ruled passes its 10 m cap in its inflow cell
   on the 5 m grid (74 s), and the 16 m cap D-060 allows carries it to
   3,000 s. Is the cap a cost of the route, or the flood's own and outside the
   reading?
2. **The frame's rounds.** A median over 50 ms appears only in the first round
   of each block, in the first 20 s after load. Is a case over the line when
   it is over in any round, or, as D-083 read F2, only when it is over in both?
3. **What "read" means at 5 m.** 99.1 % of buildings are "read" at 5 m, as
   99.8 % are at 1 m on the pilot, so the fixed sentence does not apply. The
   status does not say how many neighbours share a building's cells. Is a
   measure of that wanted before results at this extent are said to be of a
   building?
4. **Giro3D outside its declared three.** The route rests on Giro3D 2.0.7
   running on three 0.187.0, which its makers do not declare, and on the
   `context` option, documented in three's source and not on its docs site.
   Are these acceptable, beyond a throwaway?
5. **The new package in the viewer.** `data/processed/paiporta-domain/` is
   listed by the viewer's dev server as a site (it lists every package). Its
   run is in this experiment, not in `data/runs/`, and the lab's own layer was
   not opened on it (ruling 4). Should the package be removed after the
   review, or kept as the lab's third package?
