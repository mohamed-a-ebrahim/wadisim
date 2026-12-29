# Your own area

**A path you can follow without programming does not exist yet.** This page says what is missing, what a site needs, and where to start if you write Python.

## What is missing

The two places here, Valkenburg in the Netherlands and Paiporta in Spain, are each built by their own Python program, written for their sources. The shared code takes over only after a program has read, cleaned and aligned the data. To accept anyone's files, WadiSim would need:

1. An importer that reads a terrain raster, a buildings file and a roads file, described by a small settings file, in place of a program per site.
2. Checks that explain what is wrong with an input in plain words: the wrong coordinate system, heights in feet, gaps, broken outlines, repeated identities.
3. A way to say where the water enters. Today that is a file you write, with a stretch of the area's edge and a discharge.
4. A trial on a third place, by someone who did not write it.

## What a site needs

| Input | Required | What it must be |
|---|---|---|
| Terrain | Yes | Bare ground heights in metres on a square grid, in a projected coordinate system in metres. No gaps: they are filled beforehand and marked as filled |
| Buildings | For results per building | Outlines with a permanent identity, and a base and a top height for each. A building in several pieces needs a second layer with its parts |
| Roads | For results per road and for traffic | Lines with a permanent identity, meeting at shared points. A column with the road class gives the speed |
| Where the water enters | For a flood | One stretch of one edge of the area, a discharge in m³/s, and the bed's roughness |

All layers must be in the same coordinate system, and all heights must use the same vertical datum.

## Limits

- **The area is a rectangle.** The WebGPU viewer has been used on 1 km² only. The Giro3D viewer has been used on up to 24 km².
- **A flood has at most 1,000,000 cells**, of at least 1 m on WebGPU or 2 m on WebGL 2. A larger area gets larger cells: 24 km² ran at 5 m. A street narrower than a few cells is not represented well.
- **The grid's width and height in cells should share divisors**, such as 2000 × 2000, so the terrain can be drawn at a coarser size.
- **Water enters at one edge**, or falls as rain. There are no inflows inside the area in the viewers.

## What will not work

- Coordinates in degrees (longitude and latitude). Reproject first.
- A surface model with trees and roofs in it. The water would flow over them.
- Terrain that hides the channel: a river filled in, or crossed by bridge decks. The flood will be wrong and nothing will warn you.
- Shapefile, GeoPackage, CityGML, IFC or 3D Tiles directly. No reader is provided for you.
- Editing on screen. Barriers are written in a file.

## If you write Python

1. Read [adr/008-site-package-version-1.md](adr/008-site-package-version-1.md), the format of a site.
2. Copy `tools/sites/valkenburg-pilot/`, the shorter example: `config.py` holds the area, the coordinate system and the file names, `download.py` fetches the sources, and `pipeline.py` returns a `Package`. You will rewrite most of it.
3. Build and check it, with your folder's name:

   ```bash
   uv run --project tools python tools/build_site.py your-site
   ```

   ```bash
   uv run --project tools python tools/check_site.py data/processed/your-site
   ```

4. Copy `data/runs/valkenburg-pilot/geul-50.json` to `data/runs/your-site/` and change the site, the edge, the stretch and the discharge.
5. Write whose data it is in `data/credits/your-site.json`, so that the viewers show it.

The check looks at the format. It cannot tell whether your heights are right.
