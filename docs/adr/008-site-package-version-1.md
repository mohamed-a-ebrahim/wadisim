# ADR-008: Site package version 1: declared layers, columns and solids

- **Date:** 2026-11-13
- **Status:** Accepted (2026-11-13, by direction; D-037), with the changes of the
  ruling below written in
- **Step:** 2b, session 1

Written before any code of version 1. It has two parts that were ruled on
separately: **part 1** is the package, **part 2** is the rule by which the viewer
chooses the terrain render grid. Part 3 holds two points about the kernel that
the second-site probe raised, with their rulings.

## Ruling (2026-11-13, at the stop of step 2b session 1)

1. **Part 1 is accepted**, with three changes, written into the text below:
   a. `terrain.maskClasses` lists every class, class 0 included. By contract class
      0 means "the value is the source's own, not made by the pipeline"; its label
      says what that means for the source. For the first site: "measured".
   b. A solid whose top equals its base is valid and is not drawn. The viewer
      counts such solids in its status text.
   c. The geometry kinds are `polygon` and `lines` now; `multipolygon` is added by
      ADR-009. A solids layer must be `polygon`.
2. **Part 2 is accepted** with one change: the triangle budget is 2,500,000, not
   2,000,000. A grid whose dimensions share no useful divisor is a recorded limit;
   the pipeline keeps box sizes divisible.
3. **K1: option A.** The kernel gets a third geometry kind, `multipolygon`. The two
   use cases are accepted as two. It is written as ADR-009 and implemented in
   session 2 after its own ruling.
4. **K2: option A as the contract** (1a above), plus the idea of option B as a
   declared class: on the second site the pipeline adds a class for cells whose
   centre is under a building part footprint, labelled as published by the source
   and interpolated by the publisher, reasoned.

Where the text below still shows what was proposed and not accepted, it says so.

## Context

Version 0 of the site package (ADR-002) fixes three layers and their columns, and
those are the first site's: `modules/io-site` has the nine building attributes of
3DBAG and the five road attributes of OpenStreetMap written in its code, requires
a manifest with `buildings` and `roads`, and reads a `buildings.json` in which the
parts are nested inside the buildings. `apps/viewer` assumes a terrain and a
buildings layer with parts, and writes the names `hBase` and `hTop`
(`experiments/004-scene/REPORT.md`, "Hard rule 14: what breaks it"). A site with
another schema fails validation.

Direction fixed the frame of version 1 in the step 2b brief
(`docs/steps/step-02b-second-site.md`, task B, points 1 to 9) and ruled four
points at the go-ahead. This ADR works inside both:

1. `packageVersion` is 1; one format; the loader reads version 1 only.
2. The manifest lists the layers: name, file, geometry kind, count, what the
   identity is in the source, and the columns, each of one of the kernel's three
   kinds, with an optional unit and description.
3. Every layer file has the same encoding. Building parts are a layer in their own
   file.
4. A relation between two layers is declared in the manifest. In the file it is an
   identity; the loader resolves it to an index. **Ruled:** relations are declared
   apart from the columns and become a `number` column, with no kernel change.
5. The manifest says which layer holds solids, which columns are a solid's base
   and top, and through which relation a solid belongs to a feature. None, one or
   several. Meaning, not style. **Ruled:** the relation is optional; without it the
   solid is its own feature.
6. Terrain stays: one filled grid and its mask, required. The mask classes are
   declared with their labels. **Ruled at the go-ahead:** class 0 is "measured" by
   contract; every other class is declared; the mask colours are style and stay
   in the app. **Ruled at the stop**, after the probe: class 0 means "the value is
   the source's own", and it is declared with its label like the others.
7. A value derived from an assumption is allowed only when the manifest states the
   rule and a column marks the features it applies to.
8. `modules/io-site` and `apps/viewer` name no layer and no column.
9. No kernel change is expected.

Other constraints, unchanged from ADR-002: the package is read by `fetch`,
`JSON.parse` and typed-array views, with no dependency; coordinates are frame
coordinates; the same inputs give byte-identical files; identity comes from the
source.

**What the second-site probe adds** (experiment 005, measured on the Spanish
Cadastre's files for Paiporta and a proposed 1 × 1 km box):

| Fact | Value | Why it matters here |
|---|---|---|
| Buildings whose outline is several polygons | 163 of 1638 in the box; up to 13 polygons in one building in the municipality | The kernel's `polygon` is one polygon with holes. Part 3, point K1 |
| Building parts that are one polygon | 7137 of 7137 in the box | The solids of both sites fit the kernel as it is |
| Parts per building | 4.4 on average, up to 41 in the box (first site: 1492 parts for 1488 buildings) | The part-to-building relation carries real weight on the second site |
| Height of a part | a number of floors above ground, 0 to 9; no measured height | Frame point 7 is needed: a top derived from an assumption |
| Parts with no floor above ground | 38 in the box | A solid can have no height; it must be allowed and not drawn |
| A second relation | every building identity is also a parcel identity (2295 of 2295) | Relations are not only part to building |
| Parcel identities used more than once | 5 in the municipality, 1 in the box | The source does not always give unique identities; a pipeline matter, noted for session 2 |
| The regional terrain model has no gaps | 0 nodata cells in a 60 000-cell sample | The publisher filled it and does not say where. Part 3, point K2 |

## Part 1: the package

### Options

**How a feature is written in a layer file** (measured on the first site's three
layers, written by a throwaway script from the version 0 package):

| Option | Size of the three layer files | With gzip -9 | Read and `JSON.parse`, Node 22, best of 15 | Pros | Cons |
|---|---|---|---|---|---|
| **A. One object per feature: `id`, `values` by column name, `refs` by relation name, `geometry`; one feature per line** | 1,507,450 bytes | 323,209 | 11.1 ms | Readable; a changed feature is one changed line in a diff, as in ADR-002; a missing or misspelt column is caught by name | The column names repeat in every feature: 33 % larger than B before compression, 10 % after |
| B. Columnar: one array per column, one array of identities, one array of geometries | 1,136,006 bytes | 294,498 | 10.0 ms | Smallest; closest to the store | One feature is spread over many arrays, so a diff shows nothing useful and a wrong array length shifts every later feature silently unless every length is checked; the one-feature-per-line rule of ADR-002 is lost |
| C. One array per feature, values by position | 1,163,041 bytes | 310,356 | 10.0 ms | Nearly as small as B, still one feature per line | Unreadable; a column added in the manifest and forgotten in the writer shifts values without an error when kinds happen to match |

For comparison, version 0's two layer files are 1,426,338 bytes, 232,068 with gzip,
and parse in 11.3 ms (measured, same run). The differences in parse time are
within 1.2 ms, at start-up.

**The key of the identity in a layer file:**

| Option | Pros | Cons |
|---|---|---|
| **A fixed key, `id`; the manifest records what the identity is in the source** | Every layer file has the same shape (frame point 3); the loader reads no source field name, not even through the manifest | The file no longer shows the source's own field name; the manifest does |
| The source's name (`identificatie`, `osmWayId`), declared in the manifest as in version 0 | The file reads like the source | A different key in every file; the loader's code path depends on a source name read from data |

**A relation, in the store** (ruled; the alternative is set beside it as asked):

| Option | Pros | Cons |
|---|---|---|
| **Declared apart from the columns; the loader resolves each identity to the row of the target feature and builds a `number` column named after the relation** | No kernel change. It is what version 0 already does for `buildingIndex`, and what `modules/buildings` reads | The store cannot tell that this number is a row of another layer: the knowledge stays in the manifest, and a consumer that wants to show the target's identity reads the declaration. A row is a Float64 where an integer would do |
| A fourth column kind in the kernel, `reference`: a target layer name and an `Int32Array` of rows, −1 for none | The store knows its relations; `isPresent` covers a missing reference like any missing value; a panel can show the target's identity without the manifest | A kernel change: a fourth case in every switch over column kinds. Hard rule 4 asks for two different use cases that *need* it. There are two relations in sight (part to building on both sites, building to parcel on the second), but both work as number columns, so neither needs it |

Nothing in step 2b needs the kernel to know a relation, so the reference kind is
not proposed. It becomes worth asking for when a kernel function has to follow a
relation by itself, which scenarios in step 4 might.

**A reference that does not resolve** (asked for at the go-ahead):

| Option | Pros | Cons |
|---|---|---|
| **The package is rejected, naming the layer, the feature and the identity. A reference may be `null` only when the relation is declared optional; `null` becomes a missing value (`NaN`)** | A package is either whole or refused, like every other validation of the loader; "this feature has no parent" stays possible and explicit | A pipeline must clean its relations before writing |
| An unresolved identity becomes a missing value, with a count in the load result | A slightly broken package still loads | A typing error in one identity silently detaches a solid from its building, and the scene looks right |

### Decision

Version 1 of the site package is one JSON manifest, two raw binary rasters, and
one JSON file per layer, all of one shape. For the first site that is six files:

```text
data/processed/<site-id>/
  site.json              manifest
  terrain.f32            heights, as in ADR-002
  terrain-mask.u8        mask, as in ADR-002
  buildings.json         one file per layer, named by the manifest
  building_parts.json
  roads.json
```

The rasters keep the encoding of ADR-002. The layer encodings of ADR-002 and its
fixed manifest fields `buildings` and `roads` are replaced by what follows.

#### The manifest

`frame`, `terrain` (but for `maskClasses`) and `provenance` are as in version 0.
The first site as an example, shortened:

```jsonc
{
  "packageVersion": 1,
  "siteId": "valkenburg-pilot",
  "frame": { "horizontalCrs": "EPSG:28992", "verticalDatum": "EPSG:5709", "units": "metre",
             "origin": { "e": 186300, "n": 319500, "h": 0 },
             "bbox": { "minE": 185800, "minN": 319000, "maxE": 186800, "maxN": 320000 } },
  "terrain": {
    "file": "terrain.f32", "maskFile": "terrain-mask.u8",
    "westE": 185800, "northN": 320000, "cellSize": 0.5, "nx": 2000, "ny": 2000,
    "source": "AHN4 DTM 0.5 m",
    "fill": { "method": "…", "parameters": {} },
    "maskClasses": [
      { "value": 0, "label": "measured" },
      { "value": 1, "label": "filled, cell centre under a building part footprint" },
      { "value": 2, "label": "filled, elsewhere" }
    ]
  },
  "layers": [
    { "name": "buildings", "file": "buildings.json", "geometry": "polygon", "count": 1488,
      "identity": { "source": "identificatie", "description": "BAG building identity" },
      "columns": [
        { "name": "hGround", "kind": "number", "unit": "m",
          "description": "published ground elevation", "source": "b3_h_maaiveld" },
        { "name": "status", "kind": "category", "description": "BAG status of the building" },
        { "name": "crossesBoxEdge", "kind": "boolean",
          "description": "the outline is not entirely inside frame.bbox" }
      ] },
    { "name": "building_parts", "file": "building_parts.json", "geometry": "polygon", "count": 1492,
      "identity": { "source": "3DBAG BuildingPart id", "description": "identity of the modelled part" },
      "columns": [
        { "name": "hBase", "kind": "number", "unit": "m", "description": "lowest z of the LoD 1.2 solid" },
        { "name": "hTop", "kind": "number", "unit": "m", "description": "highest z of the LoD 1.2 solid" }
      ],
      "relations": [
        { "name": "building", "to": "buildings", "description": "the building the part belongs to" }
      ] },
    { "name": "roads", "file": "roads.json", "geometry": "lines", "count": 625,
      "identity": { "source": "OSM way id", "description": "OpenStreetMap way id, as a decimal string" },
      "columns": [ { "name": "highway", "kind": "category", "description": "OSM highway class" } ] }
  ],
  "solids": [
    { "layer": "building_parts", "base": "hBase", "top": "hTop", "feature": "building" }
  ],
  "assumptions": [],
  "provenance": { "toolVersion": "…", "inputs": [], "licensesRef": "data/LICENSES.md" }
}
```

Field by field:

| Field | Content | Required |
|---|---|---|
| `layers` | The layers, in the order the store will list them. May be empty | yes |
| `layers[].name` | The layer's name in the store | yes |
| `layers[].file` | A plain file name in the package folder | yes |
| `layers[].geometry` | `polygon` or `lines`: the kernel's geometry kinds now. `multipolygon` is added by ADR-009 | yes |
| `layers[].count` | Number of features in the file | yes |
| `layers[].identity` | `source`: what the identity is in the source, in words or as the source's field name; `description` optional. Documentation: the loader does not use it | yes |
| `layers[].columns` | The columns, in the order the store will list them. May be empty | yes |
| `layers[].columns[].name`, `.kind` | The column's name, and `number`, `boolean` or `category` | yes |
| `layers[].columns[].unit`, `.description` | A unit and one line of text | no |
| `layers[].relations` | The relations that start at this layer. Absent means none | no |
| `layers[].relations[].name` | The name of the relation, and of the column the loader builds for it | yes |
| `layers[].relations[].to` | The name of the target layer | yes |
| `layers[].relations[].optional` | `true` when a feature may have no target. Absent means `false` | no |
| `solids` | The declarations of solids to draw. May be empty: such a site shows its terrain alone | yes |
| `solids[].layer` | The layer whose features are the solids. Its geometry kind must be `polygon` | yes |
| `solids[].base`, `.top` | Two `number` columns of that layer: the height of the solid's base and of its top, absolute, on the frame's vertical datum (architecture 3.3) | yes |
| `solids[].feature` | A relation of that layer, not optional: the solid belongs to the target feature, and a pick returns that feature. Absent: the solid is its own feature | no |
| `assumptions` | The rules by which the pipeline derived values from an assumption. Absent or empty means none | no |
| `assumptions[].layer`, `.columns` | The layer and the columns that hold derived values | yes |
| `assumptions[].marker` | A `boolean` column of that layer: true for the features the rule was applied to | yes |
| `assumptions[].rule`, `.parameters` | The rule as one sentence, and its numbers | yes |
| `terrain.maskClasses` | A list of `{ "value", "label" }` for every class the mask may hold, class 0 included. By contract class 0 means "the value is the source's own, not made by the pipeline"; its label says what that means for the source ("measured" for the first site). Every other class is the site's own | yes |

A package may still add fields anywhere (`source`, `countByClass`,
`sourceDefects`, `transformation` and the others of ADR-002 stay as additions on
the layer entries). The loader ignores a field it does not know. What version 0
required and version 1 drops: `buildings.idField`, `buildings.heightReference`
(now a contract statement on `solids`), `buildings.partCount`, and the fixed
members `buildings` and `roads` themselves.

An example of `assumptions`, as the second site would need it (the numbers are an
illustration, not a proposal for that site):

```jsonc
"assumptions": [
  { "layer": "building_parts", "columns": ["hTop"], "marker": "hTopFromFloors",
    "rule": "hTop = hBase + storeyHeight × floors above ground",
    "parameters": { "storeyHeight": 3.0 } }
]
```

#### A layer file

Every layer file is one JSON object in UTF-8, with one feature per line:

```jsonc
{ "layer": "building_parts", "packageVersion": 1, "crs": "EPSG:28992", "count": 1492,
  "features": [
    { "id": "NL.IMBAG.Pand.0994100002010693-0",
      "values": { "hBase": 67.904, "hTop": 71.824 },
      "refs": { "building": "NL.IMBAG.Pand.0994100002010693" },
      "geometry": [ [ [186087.322, 319574.747], "…" ] ] }
  ] }
```

- `id` is the identity, a non-empty string, unique in the file.
- `values` has exactly the columns the manifest declares for the layer: a `number`
  is a finite JSON number or `null`; a `category` is a string or `null`; a
  `boolean` is `true` or `false` and never `null` (kernel: a boolean is never
  missing). `null` is a missing value.
- `refs` has exactly the relations the manifest declares: each an identity of the
  target layer, or `null` when the relation is optional. It is left out when the
  layer has no relation.
- `geometry` is a list of point lists, `[E, N]` in metres in the frame CRS. For a
  `polygon` layer they are the rings of one polygon: the first the outer boundary,
  counter-clockwise, the rest holes, clockwise, each repeating its first point at
  the end. For a `lines` layer they are the polylines of the feature.
- The pipeline writes features sorted by identity, numbers in their shortest
  round-trip form, and keys in a fixed order, so two builds are byte-identical.
  The loader does not depend on the order of features.
- A layer file no longer states a vertical datum. Heights are columns, and the
  frame states the datum once.

#### Validation by the loader

The loader throws an error naming the file and the field, as now. New or changed
rules:

1. `packageVersion` is 1, in the manifest and in every layer file. A version 0
   package is refused with a message that says so.
2. Layer names are unique. File names are plain names, unique over the package,
   and none is `site.json` or a raster's name.
3. Names of layers, columns and relations match `[A-Za-z][A-Za-z0-9_]*`. Within a
   layer, column and relation names are unique together, because a relation
   becomes a column.
4. A column kind is one of the three. A geometry kind is one of the two.
5. A relation's `to` names a layer of the manifest. A layer may point to itself.
6. Every `solids` entry names a `polygon` layer, two `number` columns of it, and,
   if present, a relation of it that is not optional. A layer is the `layer` of at
   most one entry.
7. Every `assumptions` entry names a layer, columns of it, and a `boolean` column
   of it as marker.
8. A layer file's `layer`, `crs` and `count` equal the manifest's name, the frame
   CRS and the manifest's count, and the number of features equals both counts.
9. Every feature has `id`, `values`, `geometry`, and `refs` when the layer has
   relations; `values` and `refs` have exactly the declared keys, with values of
   the declared kinds. An undeclared key is an error: the manifest stays the truth
   about what a layer holds.
10. Identities are unique within a layer.
11. Every reference resolves to a feature of the target layer, or is `null` on an
    optional relation. Anything else rejects the package, naming the layer, the
    feature, the relation and the identity.
12. Geometry: at least one part; a ring has at least four points and is closed; a
    line has at least two points; every coordinate is a pair of finite numbers.
    The kernel checks structure again when the layer is built.
13. Mask: `maskClasses` values are integers from 0 to 255, unique, each with a
    non-empty label; class 0 is listed; every byte of the mask file is a declared
    value.

Not validated by the loader, and left to the package check in `tools/`: ring
direction, self-intersection, a top below a base, solids that overlap in plan, a
solid under the terrain. A solid whose top equals its base is a valid feature and
is not drawn; so is one whose base or top is missing, or whose top is below its
base. The drawing module leaves them out and counts them, and the viewer shows
the count in its status text.

#### What the loader gives

- The store holds one layer per `layers` entry, in that order, with the declared
  columns in their order, followed by one `number` column per relation holding the
  row of the target feature (`NaN` for none).
- The site carries the typed declarations: layers with their columns and
  relations, solids, assumptions, and the mask classes as declared. The loader
  holds no label of its own: "measured" is the first site's label for class 0.
- `modules/io-site` exports no layer name and no column name. The constants
  `BUILDINGS_LAYER`, `BUILDING_PARTS_LAYER`, `ROADS_LAYER`, `BUILDING_INDEX_COLUMN`
  and the three `MASK_*` constants go.

#### How the viewer turns the declarations into representations

- **Terrain:** always, from the grid and the mask, at the factor of part 2.
- **Solids:** one representation of `modules/buildings` per `solids` entry. It is
  given the solids layer, the names of the base and top columns, and either the
  relation's column and its target layer, or nothing. Without a relation every
  solid is its own feature and the feature index of a vertex is the row of the
  solid. With none declared, the scene is the terrain alone.
- **A pick** returns the feature the declaration says: the relation's target, or
  the solid. The viewer keeps one selection over all representations.
- **The panel** shows every column of the picked feature, as now. A relation
  column is shown as the target's identity, read through the declaration, never
  as a row number: a row is internal to the store (architecture 5.1). Where a
  feature has solids through a relation, the panel says how many.
- **Layers that nothing draws** (roads now, parcels later) are in the store. The
  viewer lists every layer with its geometry kind and its count, and says which
  ones are drawn as solids. Drawing them is out of scope.
- **Style stays in the app:** the terrain colour, one colour per solids
  declaration, the selection colour, and a mask palette that gives class 0 one
  colour and any number of further classes distinct ones. A package holds no
  colour.
- **The self-test** of the viewer finds its layers through the same declarations.
  The numbers a site is checked against stay with the experiment's driver.
- `modules/buildings` changes in task D: the relation becomes optional, and its
  option names stop saying "building" where they mean "feature".

### Evidence

The encoding numbers above are measured by a throwaway script on the first site's
package (`.scratch/adr-008/encodings.py`; not kept in the repo). The probe facts
are in `experiments/005-second-site-probe/REPORT.md`. The rest is reasoned until
task D builds it:

| Item | Value | Measured or reasoned |
|---|---|---|
| The first site as version 1 fits the declarations with no kernel change: three layers, one relation, one solids entry, two mask classes | yes | reasoned from the version 0 package and the kernel's `createLayer` |
| The second-site candidate's solids (7137 parts, one polygon each, a floor count, a relation to 1638 buildings) fit the declarations with one `assumptions` entry | yes | reasoned from the probe |
| The second-site candidate's building outlines fit the kernel's `polygon` | no: 163 of 1638 are several polygons | measured |
| Layer files of the first site, option A | 732,941 + 592,049 + 182,460 bytes | measured |
| Load time of version 1 in the browser | not measured; task D reruns the load timings | |
| Kernel changes needed by part 1 | none | reasoned |

Official documentation read: none new. The JSON reading relies on `JSON.parse`,
as in ADR-002.

### Consequences

Easier:

- A site is described by its own manifest. The loader and the viewer read names
  from it and hold none.
- Parts stop being a special shape nested in buildings; a parcel layer, or any
  other, needs no code.
- A relation is declared once and checked at load.
- An assumed height can exist without passing for a measured one.

Harder, or limits to know about:

- The first site's package grows from five files to six, and its layer files
  from 1.43 MB to 1.51 MB (measured). Still read in one piece: fine for a
  neighbourhood, wrong for a city, as ADR-002 says.
- The manifest is now a schema, and the loader's validation is generic: its error
  messages name a declared field instead of a known one. The tests of
  `modules/io-site` are rewritten around a synthetic package, and a second
  synthetic package with another schema is added so that no name can hide in the
  code.
- A consumer that wants the meaning of a column (which one is the roof height of
  a building?) gets it only where the contract declares meaning: solids, their
  base and top, and their feature. Every other column is a named value with a
  kind. That is deliberate; a new meaning is a new declaration, through an ADR.
- The store cannot tell a relation column from a number. The viewer reads the
  declaration to show it.
- `tools/` splits in two: a package writer and a package check that name no site
  and no source, and one file per site that reads its sources (task D).
- Version 0 packages stop loading. The one that exists is rebuilt.

To change in `docs/ARCHITECTURE.md` when this part is accepted (direction applies
it at the review):

- Section 3: the file list and the manifest example become version 1; the note
  "Version 1 [open: ADR-008]" goes.
- Section 3.2: class 0 of the mask means "the value is the source's own, not made
  by the pipeline", and every class, 0 included, is declared in the manifest with
  its label. "0 measured, 1 filled under a building part footprint, 2 filled
  elsewhere" becomes the first site's declaration, not the contract. "No nodata
  value exists at runtime" and "the fill method is recorded" stay.
- Sections 3.3 and 3.4: what is contract (solids from a base to a top, absolute
  heights, a defective value written as missing, features kept whole or cut and
  flagged) is separated from what is the first site's schema.
- Section 5.4: the layer table is the first site's; a relation is a `number`
  column holding the row of the target feature, declared in the manifest.
- Section 8.1: one merged mesh per solids declaration; the feature index is the
  row of the relation's target, or of the solid itself.
- Section 12: ADR-008 status; ADR-002 is superseded for the layer files and the
  manifest's layer fields, and stands for the rasters and the build rules.

## Part 2: the terrain render grid, for any site

This part is about how the viewer draws, not about the package. Nothing of it is
in a package.

### Context

`apps/viewer` has `DEFAULT_TERRAIN_FACTOR = 2` and `TERRAIN_CHUNK_QUADS = 125`. The
factor is right for a 0.5 m package grid and wrong for any other: on a 2 m grid it
would draw 4 m cells. Experiment 004 measured, for the pilot's 2000 × 2000 grid on
the primary device, with terrain and buildings together and the display cap off:

| Factor | Render cell | Terrain triangles | WebGPU, mean frame | WebGL 2 fallback, mean frame |
|---|---|---|---|---|
| 1 | 0.5 m | 7,992,002 | 8.95 ms | 13.24 ms |
| 2 | 1 m | 1,996,002 | 3.44 ms | 7.56 ms |
| 4 | 2 m | 498,002 | 1.48 ms | 5.10 ms |
| 8 | 4 m | 124,002 | 0.97 ms | 4.84 ms |

All measured. Its conclusions: at 8 million triangles the fallback needs 13.2 ms
of a 16.6 ms frame, too close; at 2 million both backends use under half the
frame; 2 m cells blur the street edges and the banks; the fallback has a floor
near 4.8 ms however small the terrain.

### Options

| Option | Pros | Cons |
|---|---|---|
| A target cell size only: the smallest factor whose render cell is at least 1 m | Simple; keeps the detail that experiment 004 judged right | A site of 4 × 4 km at 0.5 m would draw 32 million triangles |
| A triangle budget only: the smallest factor that fits 2 million triangles | Bounds the cost | A small site with a fine grid is drawn at full resolution for no visible gain: a 500 m box at 0.25 m would get 0.25 m cells |
| **Both: the smallest factor that reaches the target cell size and fits the budget** | Each condition covers the other's failure; both numbers come from experiment 004 | Two numbers to keep honest |

### Decision

The render factor of a terrain is the **smallest common divisor `f` of `nx` and
`ny`** for which both hold:

1. `cellSize × f ≥ 1 m` (the target render cell);
2. `2 × (nx/f − 1) × (ny/f − 1) ≤ 2,500,000` (the triangle budget).

The budget was proposed as 2,000,000, the largest size experiment 004 measured
and found comfortable; the pilot would have sat at 99.8 % of it. Direction set it
at 2,500,000 at the ruling: by interpolation between the two measured points
(1,996,002 triangles at 7.56 ms and 7,992,002 at 13.24 ms on the fallback
backend) a terrain of 2.5 million triangles costs about 8.0 ms a frame there
(reasoned), still under half the frame. It takes both sites off the edge.

Both conditions get easier as `f` grows, so the first divisor that meets them is
the answer. If no common divisor meets both, the largest common divisor is used
and the viewer says so in its status text.

- The rule is a pure function in `modules/terrain`, tested in Node. It takes the
  grid and the two numbers. The two numbers are constants of the app: they are
  choices about drawing on the lab's devices, not values of a site.
- `factor=<n>` in the URL still overrides it, for measurements.
- **Chunks.** A chunk has at most 125 quads a side, as now: 15,876 vertices and
  31,250 triangles. This is a constant of the app too. It is not shaped by the
  pilot's grid: `chunkWindows` splits any grid into even pieces under the limit
  (tested in experiment 004). The number of draw calls is then
  `ceil((nx/f − 1) / 125) × ceil((ny/f − 1) / 125)`.

What the rule gives:

| Grid | Factor | Render cell | Triangles | Chunks | Measured or reasoned |
|---|---|---|---|---|---|
| The pilot: 0.5 m, 2000 × 2000 | 2 | 1 m | 1,996,002 | 64 | reasoned from the rule; equal to what experiment 004 chose and measured |
| The second-site candidate with the regional 1 m model: 1 m, 1000 × 1000 | 1 | 1 m | 1,996,002 | 64 | reasoned |
| The same box with the national 5 m service: 5 m, 200 × 200 | 1 | 5 m | 79,202 | 4 | reasoned |
| A 2 × 2 km box at 0.5 m: 4000 × 4000 | 4 | 2 m | 1,996,002 | 64 | reasoned |
| A 1.1 × 1.1 km box at 0.5 m: 2200 × 2200 | 2 | 1 m | 2,415,602 | 81 | reasoned |

### Limits

- **The budget is reasoned, not measured.** Experiment 004 has no measurement
  between 2 and 8 million triangles; 2,500,000 is an interpolation between them.
- **A grid whose dimensions share no useful divisor is not handled** (recorded at
  the ruling). The factor must divide both grid dimensions, because a render cell
  is the mean of whole package cells (architecture 8.3); 1999 × 2001 has only 1.
  For such a grid the rule falls back to the largest common divisor and the
  viewer says so; nothing better is attempted. The pipeline keeps box sizes
  divisible: a box whose side is a round number of metres on a grid of 0.5 m, 1 m
  or 2 m always is.
- **One device.** Both numbers come from the primary device. A weaker one (open
  question 1) may need a smaller budget; the rule has one number to change.
- The budget counts terrain triangles only. Solids are small beside it on both
  sites (38,814 triangles on the pilot, measured).

To change in `docs/ARCHITECTURE.md` when this part is accepted: section 8.3, the
sentence "the rule that derives it for any site is set in step 2b" becomes the
rule above, with factor 2 for the pilot as its result.

## Part 3: two points about the kernel, as argued before the ruling

Frame point 9 says that no kernel change is expected and asks that a needed one
be argued with two use cases and left for the ruling. Part 1 needs none. The probe
of the second site raised two points. Neither blocks task D on the first site.
**Ruled:** K1 option A, through ADR-009; K2 option A as the contract, with option
B's class declared by the second site's pipeline. The text is kept as it was
argued.

### K1. A feature whose geometry is several polygons

The kernel's `polygon` geometry is one polygon: "the first [ring] is the outer
boundary and the rest are holes" (`kernel/store/layer.ts`). In the Cadastre's
file for Paiporta, 270 of 2295 buildings are several polygons under one identity
(163 of 1638 in the proposed box; up to 13 in one building). They are real: one
cadastral building made of separate blocks on one parcel. The first site has
none ("every outline is one polygon", ADR-002).

Solids are not affected: all 10,035 building parts of the municipality are single
polygons. What cannot be stored is the outline of those buildings in the
buildings layer.

| Option | What it means | Cost |
|---|---|---|
| A. A third geometry kind, `multipolygon`, with one more level of offsets (polygons, then rings, then points) | Says what it is; the layout GeoArrow uses for multipolygons; `polygon` layers and their consumers are untouched | A kernel change: a third kind, and one more offsets array in `GeometryInput` and in the view |
| B. Keep `polygon`, and let ring direction separate polygons: a counter-clockwise ring starts a new polygon, clockwise rings are its holes | No new array | A kernel change of meaning. It makes ring direction, today "the producer's responsibility", carry structure; every consumer of polygons must then read direction, the triangulation included |
| C. No kernel change. The pipeline writes such a building as one feature per polygon, with an identity made from the source identity and a number | The engine stays as it is | Breaks hard rule 8 in spirit: the feature identity is no longer the source's, and a pick returns a piece of a building |
| D. No kernel change. The buildings layer of such a site carries, for a building of several polygons, only its largest polygon, and a column says so | The engine stays as it is; identity is the source's | The store holds a geometry that is knowingly not the building's. In step 2b nothing draws or measures the outline, so nothing shows it; step 3 or 4 would, when a building's outline blocks cells or is queried |

Two use cases, as hard rule 4 asks: (1) the buildings of the second-site candidate,
measured above; (2) cadastral parcels, which the same source publishes as
multi-surfaces by schema, and of which 5 identities in the municipality are given
two or three times as separate features, which is the same thing written another
way (measured). Whether those count as two *different* use cases is direction's
call: both are "a land-registry feature in several pieces".

**The lab's recommendation is A**, decided before session 2 builds the second site's
package, because C and D both write something untrue into the store, and B
changes the meaning of a geometry that already has consumers. It is not needed
for task D.

### K2. What class 0 of the mask means when the source has no gaps

Ruled at the go-ahead: class 0 is "measured" by contract. The regional 1 m terrain
model that the probe recommends for the second site has no gaps at all (0 nodata
cells in a 60,000-cell sample that crosses buildings and the ravine): the
publisher interpolated under buildings and does not publish where. A pipeline
that copies it can say only "this value is the source's, not mine". It cannot say
"measured".

| Option | For that site |
|---|---|
| A. Class 0 means "the value is the source's, not made by the pipeline", and the manifest gives its label, which for the first site is "measured" | The mask is all 0 and the label says "as published; the publisher's interpolation is not marked" |
| B. Class 0 stays "measured". The pipeline derives a declared class for cells under a building footprint: "as published; under a building footprint, so interpolated by the publisher" | No cell is called measured without a reason, and the mask keeps a use. The class is reasoned, not known, and the manifest says so |
| C. Class 0 stays "measured" and such a site's mask is all 0 | Simple, and untrue under every building |

This changes one sentence of part 1 (whether class 0 has a label in the manifest),
so it is put here for the ruling instead of being decided there. **The lab's
recommendation is B** if step 3 will want to know which cells are real ground,
and A otherwise.
