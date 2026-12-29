# Test data for `modules/io-site`

Two tiny site packages made by hand. They follow
`docs/adr/008-site-package-version-1.md` and are committed, unlike the real package
in `data/processed/`. They are not derived from any dataset and have no licence
row. They share the format and nothing else: no layer name and no column name of
one is in the other, so a name written into the loader fails one of them.

## `synthetic/`

| File | Content |
|---|---|
| `site.json` | Frame with origin (1000, 2000, 0) and a 20 × 20 m box; a 4 × 4 terrain grid of 5 m cells; mask classes 0, 1 and 2; three layers, one relation (`building`, from `building_parts` to `buildings`) and one solids entry. The CRS and datum names are made up: `LOCAL:synthetic`, `LOCAL:synthetic-height` |
| `terrain.f32` | 16 heights, Float32 little-endian: `10 + row + 0.25 · column` |
| `terrain-mask.u8` | 16 bytes, by row: `0 0 1 1`, `0 1 1 2`, `0 0 2 2`, `0 0 0 2` |
| `buildings.json` | Two buildings. `T.001` has missing roof values (`null`). `T.002` has an outline with a hole and crosses the box edge |
| `building_parts.json` | Three parts: `T.001-0` of `T.001`; `T.002-0` and `T.002-1` of `T.002` |
| `roads.json` | One road, `501`, in two pieces, with no `area` value (`null`) |

## `synthetic-other/`

| File | Content |
|---|---|
| `site.json` | Frame with origin (500015, 4000010, 0), a 30 × 20 m box and **no vertical datum** (`null`); a 3 × 2 terrain grid of 10 m cells; mask classes 0 and 7; three layers, one of them `multipolygon`; solids declared on `plots` with no relation, so a solid is its own feature; one assumption with the marker column `roofAssumed` |
| `terrain.f32` | 6 heights: `3 3.5 4`, `2 2.5 3` |
| `terrain-mask.u8` | 6 bytes: `0 0 7`, `0 7 7` |
| `paths.json` | Two paths, listed before the layer they point to. `p-1` points to plot `B`; `p-2` has no plot (`null`: the relation `plot` is optional) and no surface |
| `plots.json` | Three plots. `A` is a solid from 3 m to 9 m. `B` has a top equal to its base. `C` has no top and no floors |
| `estates.json` | A `multipolygon` layer (`docs/adr/009-multipolygon-geometry.md`), added in step 2b session 2. `north` is two polygons under one identity: a square with a hole, and a triangle. `west` is one square and has no owner (`null`) |

The tests in `site-package.test.ts` state these values, so a change to a file here
fails a test. Both packages were written through `tools/package.py`, which checks
the same contract in Python; `estates.json` was written by hand in the same shape,
and `tools/check_site.py` passes on both folders.
