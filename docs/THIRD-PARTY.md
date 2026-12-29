# Third-party software

A list of every dependency of the lab with its licence, started in step 7
session 1 (the brief's ruling 5; ADR-015) and kept with every change of a
dependency. It is of the code. What the data may be used for is
`data/LICENSES.md`, and no dataset is in this repository (hard rule 6).

Read on 2026-11-25 from `package-lock.json` and each installed package's own
`package.json` (npm), and from each installed distribution's metadata in
`tools/.venv` (Python). "Licence" is the package's own declaration. On
2026-12-29 the declarations were checked against the licence files; what was
found is in "Checked against the licence files" below.

## JavaScript: what a page of the lab runs

These are installed with `npm install` and bundled into a page built by
`npm run build` or `npm run build:giro3d`. The five the lab names in its own
`package.json` are marked **direct**; the others come with Giro3D. Pinned:
`three`, `@giro3d/giro3d`, `ol` and `proj4` are guarded by
`modules/giro3d/one-three.test.ts` (ADR-015, section 7).

| Package | Version | Licence | |
|---|---|---|---|
| `@giro3d/giro3d` | 2.0.7 | MIT | **direct** |
| `earcut` | 2.2.4 | ISC | Giro3D's own copy |
| `earcut` | 3.2.4 | ISC | **direct** |
| `ol` | 10.8.0 | BSD-2-Clause | **direct** |
| `proj4` | 2.23.0 | MIT | **direct** |
| `three` | 0.187.0 | MIT | **direct** |
| `3d-tiles-renderer` | 0.4.22 | Apache-2.0 |  |
| `@petamoriken/float16` | 3.9.3 | MIT |  |
| `@types/rbush` | 4.0.0 | MIT |  |
| `@zarrita/storage` | 0.1.4 | MIT |  |
| `chart.js` | 3.9.1 | MIT |  |
| `copc` | 0.0.8 | MIT |  |
| `cross-fetch` | 3.2.0 | MIT |  |
| `fflate` | 0.8.3 | MIT |  |
| `geotiff` | 3.0.5 | MIT |  |
| `laz-perf` | 0.0.7 | Apache-2.0 |  |
| `lerc` | 3.0.0 | Apache-2.0 |  |
| `lil-gui` | 0.17.0 | MIT |  |
| `lru-cache` | 10.4.3 | ISC |  |
| `mgrs` | 1.0.0 | MIT |  |
| `node-fetch` | 2.7.0 | MIT |  |
| `numcodecs` | 0.3.2 | MIT |  |
| `pako` | 2.2.0 | (MIT AND Zlib) |  |
| `parse-headers` | 2.0.6 | MIT |  |
| `pbf` | 4.0.1 | BSD-3-Clause |  |
| `protocol-buffers-schema` | 3.6.1 | MIT |  |
| `quick-lru` | 6.1.2 | MIT |  |
| `quickselect` | 3.0.0 | ISC |  |
| `rbush` | 4.0.1 | MIT |  |
| `reference-spec-reader` | 0.2.0 | MIT |  |
| `resolve-protobuf-schema` | 2.1.0 | MIT |  |
| `tr46` | 0.0.3 | MIT |  |
| `unzipit` | 1.4.3 | MIT |  |
| `uzip-module` | 1.0.3 | MIT |  |
| `web-worker` | 1.5.0 | Apache-2.0 |  |
| `webidl-conversions` | 3.0.1 | BSD-2-Clause |  |
| `whatwg-url` | 5.0.0 | MIT |  |
| `wkt-parser` | 1.9.0 | MIT |  |
| `xml-utils` | 1.10.2 | CC0-1.0 |  |
| `zarrita` | 0.6.2 | MIT |  |
| `zstddec` | 0.2.0 | MIT AND BSD-3-Clause |  |

## JavaScript: tools of the lab, not in a page

118 packages, installed for the type check, the tests, the dependency
check and the dev server; none is in a built page. The six the lab names:

| Package | Version | Licence |
|---|---|---|
| `@types/node` | 24.19.2 | MIT |
| `@types/three` | 0.187.0 | MIT |
| `dependency-cruiser` | 18.7.2 | MIT |
| `typescript` | 6.0.3 | Apache-2.0 |
| `vite` | 8.3.8 | MIT |
| `vitest` | 5.1.0 | MIT |

All of them, by licence: MIT 96, MPL-2.0 12, Apache-2.0 4, ISC 3, BlueOak-1.0.0 1, BSD-3-Clause 1, 0BSD 1.

## Python: the pipeline in `tools/`

Pinned in `tools/pyproject.toml` and `tools/uv.lock`; run by `uv` outside the
browser. rasterio and pyogrio carry GDAL and PROJ in their wheels (both MIT);
the terrain's COG is written by that GDAL (ADR-015, section 4).

| Distribution | Version | Licence |
|---|---|---|
| affine | 3.0.1 | BSD-3-Clause |
| attrs | 26.1.0 | MIT |
| certifi | 2026.10.23 | MPL-2.0 |
| click | 8.5.1 | BSD-3-Clause |
| contourpy | 1.4.0 | BSD-3-Clause |
| cycler | 0.12.1 | BSD |
| fonttools | 4.68.0 | MIT |
| kiwisolver | 1.5.1 | BSD |
| matplotlib | 3.11.2 | Python Software Foundation License |
| numpy | 2.5.4 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 |
| packaging | 26.3 | Apache-2.0 OR BSD-2-Clause |
| pillow | 13.0.0 | MIT-CMU |
| pyogrio | 0.13.0 | MIT |
| pyparsing | 3.3.3 | MIT |
| pyproj | 3.8.0 | MIT |
| python-dateutil | 4.0.0 | BSD-3-Clause |
| rasterio | 1.5.2 | BSD-3-Clause |
| shapely | 2.2.0 | BSD-3-Clause |
| tzdata | 2026.6 | Apache-2.0 |

## Programs the lab runs but does not ship

- Chrome for Testing 157.0.8103.38, fetched into `.lab/` by `bench/get_chrome.mjs`
  for the hidden and visible blocks.
- Node 24.18.0 and uv, on the machine (`bench/README.md`).

## Checked against the licence files

On 2026-12-29 (experiment 028), on an Apple silicon Mac, every installed npm
package's licence file was read by a script that recognises the common licence
texts, and compared with what the package declares.

- **What a page runs:** every package's file agrees with its declaration, with
  these exceptions. `laz-perf` 0.0.7 and `lerc` 3.0.0 (both declare Apache-2.0) and
  `tr46` 0.0.3 (declares MIT) ship **no licence file**, so only their declaration
  stands. `pako` 2.2.0 declares "(MIT AND Zlib)" and its file holds the MIT text;
  the script did not find the Zlib text in it.
- **Tools, not in a page:** the installed ones agree;
  `@rolldown/binding-darwin-arm64` ships no licence file. The builds for other
  systems (Windows, Linux) are not installed here and were not checked.
- **Python:** every distribution ships its licence files. The two that declare
  only "BSD" were read: `cycler` and `kiwisolver` are BSD-3-Clause. The others'
  files were not compared text by text. The wheels carry compiled libraries
  with licences of their own: `shapely` carries GEOS, which is LGPL-2.1 by its
  project's statement, and `rasterio`, `pyogrio` and `pyproj` carry GDAL, PROJ
  and what those need.

None of this software is copied into the repository: npm and uv fetch it. So the
repository carries no third-party notice of its own. **A built page would:**
`npm run build` bundles the packages of the first table, and whoever publishes
such a build has to ship their notices with it. No build is published.
