# ADR-002: Site package file names and encodings

- **Date:** 2026-11-12
- **Status:** Accepted (2026-11-12, by direction; D-025), with three amendments
- **Step:** 1; amended at the start of step 2

The three amendments are part of the decision below, not a note on it: every
building carries its outline, a defective source value is written as missing, and
building-level elevations are rounded to the millimetre. They were applied in
experiment 002 (`experiments/002-kernel-and-loader/REPORT.md`). `packageVersion`
stays 0: nothing had read the package before the amendments.

## Context

Architecture section 3 fixes what a site package contains and the rules it obeys:
the manifest shape, the raster convention (3.1), filled terrain with a mask (3.2),
buildings with parts and absolute heights (3.3), roads (3.4) and repeatable builds
(3.5). It leaves the internal file names and encodings open for this ADR.

Constraints:

- The package is read in the browser by `modules/io-site` (step 2), possibly in a
  worker (architecture section 10). The kernel is pure TypeScript with no
  dependencies, and the lab keeps dependencies few.
- Coordinates in every layer are frame coordinates: E, N in metres in EPSG:28992,
  heights in metres above NAP. A file must not claim to be WGS84.
- The same inputs must give byte-identical files (3.5). No wall-clock time.
- Feature identity comes from the source ID (hard rule 8).
- Version 0 holds one neighbourhood: a 2000 × 2000 terrain grid, about 1,500
  buildings and about 600 roads. City scale is explicitly later (after step 6).
- GeoArrow, GeoParquet and 3D Tiles are deferred until scale or need forces them
  (D-010).

## Options

### Terrain and terrain mask

| Option | Pros | Cons |
|---|---|---|
| **Raw binary: Float32 little-endian for heights, one byte per cell for the mask, no header** | Read with one `fetch` and one typed-array view; no decoder, no dependency. Lossless. The grid is described once, in the manifest. Byte-identical by construction | No self-description: useless without `site.json`. No compression in the file (the server's transport compression does that) |
| GeoTIFF or COG | Self-describing, opens in QGIS directly, compressed | Needs a TIFF decoder in the browser (a dependency or own code). The compressed bytes depend on the encoder version |
| PNG with heights packed into channels | Decoded by the browser itself, small | Quantised or awkwardly packed; canvas decoding can alter values (colour management, premultiplied alpha) |
| Raw binary, gzip-compressed in the file | Smaller on disk | The browser needs `DecompressionStream`; byte-identity then depends on the compressor |

### Buildings and roads

| Option | Pros | Cons |
|---|---|---|
| **Plain JSON with our own small schema, CRS stated in the file** | Parsed by `JSON.parse`, no dependency. One feature per building with nested parts, exactly the shape of section 3.3. States its CRS. Readable in a diff. Deterministic when written with a fixed key order | Not a standard GIS format: QGIS does not open it (the QGIS layers in `.scratch/qa/` are written separately). Text is larger than binary. Parsed in one piece, which is fine at this size and not at city scale |
| GeoJSON (RFC 7946) | Standard, opens everywhere | RFC 7946 defines coordinates as WGS84 longitude and latitude and removed the `crs` member, so frame coordinates in a `.geojson` file are what the brief forbids. Nested parts with their own attributes do not fit one feature |
| FlatGeobuf | Binary, streamable, states its CRS, spatial index | Needs a JavaScript library. Flat attribute table: parts need a second layer or a join |
| GeoPackage | Standard, several layers in one file | SQLite in the browser means a WebAssembly dependency of about a megabyte |
| GeoParquet or Arrow | Columnar, matches the store's design | Deferred by D-010; needs a reader library |
| Own binary layout of typed arrays | Fastest to load, closest to the store's columns | A format to design and maintain before the store exists (architecture principle 7: no abstraction before two use cases) |

### Attribute names

| Option | Pros | Cons |
|---|---|---|
| **English names in the package, with the source attribute recorded per name in the manifest** | Follows the lab's English-only convention. The mapping to the source is explicit and in one place | One more thing to keep in step with the source |
| Source names as they are (`b3_h_maaiveld`, `oorspronkelijkbouwjaar`) | No mapping | Dutch identifiers through the engine code. Names differ by 3DBAG route (experiment 000) |

The identity field keeps its source name, `identificatie`, as architecture section 3
already writes it.

## Decision

Version 0 of the site package is five files: one JSON manifest, two raw binary
rasters and two JSON layers.

```text
data/processed/<site-id>/
  site.json          manifest
  terrain.f32        heights, Float32 little-endian, nx × ny values, no header
  terrain-mask.u8    one unsigned byte per cell, nx × ny values, no header
  buildings.json     buildings with their outline and their parts
  roads.json         roads
```

### Rasters

- Both follow architecture section 3.1: row-major, row 0 is the northernmost row,
  column 0 the westernmost. The value at byte offset `4 · (r · nx + c)` of
  `terrain.f32` belongs to cell (row `r`, column `c`).
- `terrain.f32` holds metres above NAP. Every value is finite. There is no nodata
  value.
- `terrain-mask.u8` holds `0` measured, `1` filled under a building footprint,
  `2` filled elsewhere. "Under a building footprint" means the cell centre is inside
  a part footprint of `buildings.json`, so the mask can be reproduced from the
  package itself. The outline does not enter the mask. Class 2 is not classified
  further; it is not "water".

### Layers

Both layer files are one JSON object in UTF-8, written with one feature per line.
Coordinates are `[E, N]` pairs in metres, rounded to the millimetre.

`buildings.json`:

```jsonc
{
  "layer": "buildings", "packageVersion": 0,
  "crs": "EPSG:28992", "verticalDatum": "EPSG:5709",
  "idField": "identificatie", "count": 1, "partCount": 1,
  "features": [
    { "identificatie": "NL.IMBAG.Pand.0994100002010693",
      "hGround": 67.905, "hRoof70p": 71.826,
      "hRoofMin": 71.718, "hRoofMax": 74.259,
      "pointCloudSource": "ahn5", "pointCloudYear": 2024,
      "constructionYear": 1979, "status": "Pand in gebruik",
      "crossesBoxEdge": false,
      "outline": [ [ [186094.772, 319603.259], "…" ] ],
      "parts": [
        { "partId": "NL.IMBAG.Pand.0994100002010693-0",
          "hBase": 67.904, "hTop": 71.824,
          "footprint": [ [ [186087.322, 319574.747], "…" ] ] } ] }
  ]
}
```

- One feature per `identificatie`, sorted by `identificatie`. Parts are sorted by
  `partId`.
- **A building has two geometries.** `outline` is the registry footprint: the LoD 0
  footprint of the 3DBAG `Building` object. It is the building's geometry. The
  `footprint` of each part is the ground surface of that part's LoD 1.2 solid; the
  parts are what is drawn, from `hBase` to `hTop`. The two differ: the parts cover
  2.3 % less area than the outlines (measured, experiment 001).
- `outline` and `footprint` use one ring encoding: a list of rings, the first the
  outer boundary, counter-clockwise; further rings are holes, clockwise. A ring
  repeats its first point at the end. Every outline is one polygon.
- `crossesBoxEdge` is decided by the outline: it is true when the outline is not
  entirely inside `frame.bbox`. A crossing building is kept whole.
- **Building-level elevations** (`hGround`, `hRoof70p`, `hRoofMin`, `hRoofMax`) are
  the published 3DBAG attributes, rounded to the millimetre. The source holds them
  as Float32, which carries no more than millimetre information; unrounded they
  print with false digits (`67.90499877929688`).
- **A defective source value is written as `null`, never as a number.** The rule is
  explicit and is the only one: when the published roof maximum (`b3_h_dak_max`) is
  below the published ground (`b3_h_maaiveld`), the three published roof values the
  package carries (`hRoof70p`, `hRoofMin`, `hRoofMax`) are `null`. The manifest
  lists the rule, the count and the identities in `buildings.sourceDefects`.
  `hGround` and the parts are not affected: such a building is still drawn from its
  parts.
- `hBase` and `hTop` of a part are the lowest and highest z of its LoD 1.2 solid:
  derived from geometry, not published attributes.

`roads.json`:

```jsonc
{
  "layer": "roads", "packageVersion": 0,
  "crs": "EPSG:28992", "idField": "osmWayId", "count": 1,
  "features": [
    { "osmWayId": "7062145", "highway": "residential", "name": "Example",
      "cut": false, "closedRing": false, "area": null,
      "lines": [ [ [186205.123, 319480.456], "…" ] ] }
  ]
}
```

- One feature per OSM way, sorted by way id as a number. `osmWayId` is a string,
  because the store's `FeatureId` is a string.
- `lines` is a list of polylines: the pieces of the way inside the box, in the
  direction of the way. A way that leaves and re-enters the box has several pieces
  under one identity.
- `cut` is true when any part of the way lies outside the box. `closedRing` is true
  when the way's first and last node are the same node in OSM. `area` is the OSM
  `area` tag, or `null`. A closed way is kept as a line, not turned into a polygon.

### Manifest

`site.json` has every field of architecture section 3, with the names and meanings
given there. Version 0 adds these fields (direction's ruling 3 of session 2: the
section 3 fields are required, not a ceiling):

| Added field | Content |
|---|---|
| `frame.layersInFrameCrs` | `true`, with `frame.coordinateNote`: every layer is in the frame CRS and the vertical datum |
| `terrain.encoding`, `terrain.maskEncoding` | The binary layout of the two raster files |
| `terrain.maskClasses` | The three class codes and their meaning |
| `terrain.maskCellCounts` | Cells per class |
| `buildings.partCount` | Number of parts |
| `buildings.sourceDefects` | The defective-value rule: `rule` (the sentence), `attributes` (the names written as `null`), `count` and `identities` (sorted) |
| `buildings.attributes`, `roads.attributes` | The attribute list of each layer: name, level, type, unit, source attribute, and whether it is published or derived |
| `buildings.geometry`, `roads.geometry` | One sentence on the geometry encoding |
| `roads.idField` | `osmWayId` |
| `roads.countByClass` | Features per `highway` value |
| `roads.transformation` | The pinned coordinate operation from OSM to the frame CRS |
| `provenance.inputs[].role`, `provenance.inputs[].valuesSha256` | What each input is; for the AHN extract, the checksum of the decoded values |
| `provenance.libraries` | Versions of the libraries the output bytes depend on |

Per-feature flags (`crossesBoxEdge`, `cut`, `closedRing`) stay in the layer files.

### Repeatable builds

- No timestamps anywhere. `provenance` holds the SHA-256 of every input and the tool
  and library versions.
- JSON is written with a fixed key order and Python's shortest round-trip number
  formatting. Binary files are written directly from arrays.
- The package is not committed. It is rebuilt from `data/raw/` with one command.

## Evidence

Experiment: `experiments/001-data-check/REPORT.md`. The build is
`tools/build_site.py`; the check is `tools/check_site.py`.

The sizes of `buildings.json`, `site.json` and the whole package are those of the
amended package (experiment 002). Before the amendments they were 945,654 bytes
(186,151 with gzip -9), 10,748 bytes and 21,133,890 bytes (experiment 001). The two
rasters and `roads.json` did not change by a byte.

| Item | Value | Measured or reasoned |
|---|---|---|
| `terrain.f32` | 16,000,000 bytes; 12,283,487 with gzip -9 | measured |
| `terrain-mask.u8` | 4,000,000 bytes; 211,315 with gzip -9 | measured |
| `buildings.json` (1488 buildings with outlines, 1492 parts) | 1,248,850 bytes; 191,375 with gzip -9 | measured |
| `roads.json` (625 roads) | 177,488 bytes; 40,719 with gzip -9 | measured |
| `site.json` | 11,863 bytes | measured |
| Whole package | 21,438,201 bytes | measured |
| Buildings with `null` roof values | 4, the four the rule finds in the raw tiles | measured |
| Longest building-level elevation as text | 7 characters (was 17) | measured |
| Outline against the raw LoD 0 footprint | identical for all 1488 | measured |
| `crossesBoxEdge` by outline against by parts | 44 buildings either way, the same 44 | measured |
| Two builds in a row | byte-identical, all five files | measured |
| Build time, including Python start | 1.5 s | measured |
| Measured terrain cells against the AHN extract | bit-identical, 2,815,582 cells | measured |
| `JSON.parse` of `buildings.json` in Node 22.23.1, one run | 4.6 ms | measured |
| `JSON.parse` of `roads.json` in Node 22.23.1, one run | 1.2 ms | measured |
| Read `terrain.f32` and view it as a `Float32Array` in Node, one run | 1.9 ms | measured |
| Load time in a browser, over HTTP, in a worker | not measured; step 2 | |
| Platforms where a `Float32Array` view is not little-endian | none among current browsers and devices | reasoned |

Official documentation read on 2026-11-12:

- RFC 7946, The GeoJSON Format, section 4: https://www.rfc-editor.org/rfc/rfc7946.txt
  ("The coordinate reference system for all GeoJSON coordinates is a geographic
  coordinate reference system, using the World Geodetic System 1984"; the
  alternative CRS member of the 2008 specification "has been removed").
- GDAL, `gdal_fillnodata`: https://gdal.org/en/stable/programs/gdal_fillnodata.html
  (inverse distance weighting by default; maximum search distance in pixels;
  smoothing iterations default to zero).
- rasterio, `rasterio.fill.fillnodata`:
  https://rasterio.readthedocs.io/en/stable/api/rasterio.fill.html ("a four
  direction conic search is done to find values to interpolate from").

## Consequences

Easier:

- `modules/io-site` needs no dependency: `fetch`, `JSON.parse` and typed-array views
  read the whole package.
- Any change in the output shows up as a changed checksum, and the JSON layers can
  be compared line by line, one feature per line.
- A second site is a second folder with the same five files.

Harder, or limits to know about:

- The layers are not standard GIS files. To look at a package in QGIS, run
  `tools/qa_layers.py`, which writes a GeoPackage and GeoTIFFs into `.scratch/qa/`.
- The terrain is 16 MB uncompressed and compresses poorly (to 77 % with gzip,
  measured), because Float32 heights have noisy low bits. If transfer size matters
  later, the options are quantising heights to an integer grid (millimetres or
  centimetres) or a predictor before compression. Not needed for a local lab.
- Byte-identical output is promised for the same inputs **and the same library
  versions**. The filled cells come from GDAL's fill algorithm, so a different GDAL
  version may change them. `provenance.libraries` records the versions.
- JSON is read in one piece. That is fine for one neighbourhood and wrong for a
  city; chunking and streaming are already deferred (architecture section 13).
- English attribute names mean a mapping from the 3DBAG names. It lives in one
  place, `buildings.attributes` in the manifest, with the source name of each.
- A reader must accept `null` for the three roof values and treat it as missing.
  A roof value is never a reason to move a building: what is drawn comes from the
  parts.
- The outline adds 303,196 bytes to `buildings.json` uncompressed and 5,224 bytes
  with gzip -9 (measured), because most outlines repeat the coordinates of the one
  part.
- An outline can reach further outside the box than the parts: the largest overhang
  of any building geometry is now 54.1 m, against 30.6 m for the parts alone
  (measured).
- The source has a fourth roof value, `b3_h_dak_50p`. The package does not carry
  it (direction's ruling 1 of step 2, session 1).

Changes to `docs/ARCHITECTURE.md` that this ADR asked for are done in version 0.3.
One wording differs and is direction's to fold in: section 3.3 says "the four roof
values are missing"; the package carries three, and three are written as `null`.

Settled by direction after experiment 001 (D-025, D-027): a building has both
geometries, the outline is the building's geometry and the parts are what is drawn,
and a building's top is the part's `hTop`. Which geometry blocks cells in the flood
grid is open for step 3.
