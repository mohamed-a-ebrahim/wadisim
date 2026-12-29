# Data sources and licences

No dataset is used before it has a complete row here (hard rule 5).
`data/raw/` is not committed, so this file is the record of what was downloaded:
each row gives the exact request, the licence, the attribution, the date, the path
and the SHA-256 of the file as it sits in `data/raw/`.

Files in `data/raw/` are read-only and are never overwritten. There are two sites;
each has its own table.

## Files in `data/raw/` of the first site, `valkenburg-pilot`

Fetched again on 2026-12-29 by the same script (experiment 028): rows 1 to 5 and 8 came
back with the SHA-256 below; rows 6 and 7, OpenStreetMap's, did not, since it
changes every day. What the viewers show of each site's credits is in
`data/credits/<site-id>.json`, in the words of this file.

Fetched on 2026-11-12 by the site's download script (then `tools/download_raw.py`,
now `tools/sites/valkenburg-pilot/download.py`), for the box E 185800 to 186800,
N 319000 to 320000, EPSG:28992.

| # | Path in `data/raw/` | Dataset and version | Exact URL or query | Licence | Attribution | Downloaded | SHA-256 of the file |
|---|---|---|---|---|---|---|---|
| 1 | `ahn4/ahn4_dtm_05m_M_69BN2_window_185800_319000_186800_320000.tif` | AHN4 DTM 0.5 m, flown over this box 2020-12-06 to 2021-02-24. **An extract written by the pipeline, not a published file** (details below) | Range requests on `https://service.pdok.nl/rws/ahn/atom/downloads/dtm_05m/M_69BN2.tif`, window columns 1600 to 3599, rows 10000 to 11999 | CC0 1.0 (see the note on wording below) | None required. Data owner: Rijkswaterstaat, for the AHN partnership. Vertical datum NAP | 2026-11-12 | `f653cdae9e96969a991f9ba181d10c06ae6ba291f9136d1ddf0766681db819b9` |
| 2 | `3dbag/v20250903/9-688-48.city.json.gz` | 3DBAG release v2025.09.03, CityJSON tile 9/688/48 | `https://data.3dbag.nl/v20250903/tiles/9/688/48/9-688-48.city.json.gz` | CC BY 4.0 | © 3DBAG by tudelft3d and 3DGI, https://docs.3dbag.nl/en/copyright/ | 2026-11-12 | `1883c0a870ce67cf68431671d39428f1cd5c1e784b5d74174dd2b5077ae71da7` |
| 3 | `3dbag/v20250903/9-688-52.city.json.gz` | 3DBAG release v2025.09.03, CityJSON tile 9/688/52 | `https://data.3dbag.nl/v20250903/tiles/9/688/52/9-688-52.city.json.gz` | CC BY 4.0 | © 3DBAG by tudelft3d and 3DGI, https://docs.3dbag.nl/en/copyright/ | 2026-11-12 | `25b5f739b11ee093445dbb561d39fe9028fc2314e4925e266519afacf090977d` |
| 4 | `3dbag/v20250903/9-692-48.city.json.gz` | 3DBAG release v2025.09.03, CityJSON tile 9/692/48 | `https://data.3dbag.nl/v20250903/tiles/9/692/48/9-692-48.city.json.gz` | CC BY 4.0 | © 3DBAG by tudelft3d and 3DGI, https://docs.3dbag.nl/en/copyright/ | 2026-11-12 | `51505d8e027a974dfcda435cf5a8a5a100318bd784861220a4328ab1a3987417` |
| 5 | `3dbag/v20250903/9-692-52.city.json.gz` | 3DBAG release v2025.09.03, CityJSON tile 9/692/52 | `https://data.3dbag.nl/v20250903/tiles/9/692/52/9-692-52.city.json.gz` | CC BY 4.0 | © 3DBAG by tudelft3d and 3DGI, https://docs.3dbag.nl/en/copyright/ | 2026-11-12 | `2b0d4da6fbc4f45209648054c8fa5940ccdd200b15819aaf66c52c4f837d1411` |
| 6 | `osm/overpass_highway_valkenburg-pilot.json` | OpenStreetMap, ways tagged `highway`, OSM data timestamp 2026-11-12T16:55:36Z | POST to `https://overpass-api.de/api/interpreter` with `data=[out:json][timeout:60];way["highway"](50.859,5.824,50.869,5.839);out geom;` | ODbL 1.0 | © OpenStreetMap contributors, https://www.openstreetmap.org/copyright | 2026-11-12 | `7ddb76973d1902fa580e290e1db1a3b7db1a242d4c3f3ca888ece71656f01b9b` |
| 7 | `osm/overpass_waterway_valkenburg-pilot.json` | OpenStreetMap, ways tagged `waterway`, OSM data timestamp 2026-11-12T16:56:36Z. Used only for the overview images, not in the site package | POST to `https://overpass-api.de/api/interpreter` with `data=[out:json][timeout:60];way["waterway"](50.859,5.824,50.869,5.839);out geom;` | ODbL 1.0 | © OpenStreetMap contributors, https://www.openstreetmap.org/copyright | 2026-11-12 | `2e26c33705bf722fba64d310f7fbba4adc12b8de036cfc45d9fb1428b7ddd1cc` |
| 8 | `nsgi/nl_nsgi_rdtrans2018.tif` | RDNAPTRANS2018 horizontal correction grid (RD to ETRS89), PROJ-data GeoTIFF, file dated 2022-03-15. Used to transform OSM coordinates to EPSG:28992 | `https://cdn.proj.org/nl_nsgi_rdtrans2018.tif` | CC BY 4.0 | Source: NSGI (Nederlandse Samenwerking Geodetische Infrastructuur), RDNAPTRANS™2018, https://www.nsgi.nl/rdnaptrans. GeoTIFF conversion with corrected metadata by PROJ-data | 2026-11-12 | `7653831191b424e715a906468962fc60071cfb71a3186b2a58f098bab8bf41de` |

## Details per dataset

### 1. AHN4 DTM window (an extract)

The published file is the sheet `M_69BN2.tif` (327,487,638 bytes). Only the tiles
covering the box were read from it, by HTTP range requests, and the window was saved
as a new GeoTIFF on the source grid. The values are the sheet's values; the bytes of
the file are the pipeline's. So this row has two checksums.

| Item | Value |
|---|---|
| Sheet URL | `https://service.pdok.nl/rws/ahn/atom/downloads/dtm_05m/M_69BN2.tif` |
| Sheet `ETag` | `0x8DB16F466CB4E7F` (same before and after the read) |
| Sheet `Last-Modified` | Sat, 25 Feb 2023 05:51:55 GMT |
| Sheet `Content-MD5` | `rPthwVRDKSMrsv3TrbqvyA==` |
| Sheet grid | EPSG:28992, 10000 × 12500 cells of 0.5 m, north-west corner at E 185000, N 325000, `AREA_OR_POINT=Area` |
| Window | column offset 1600, row offset 10000, 2000 × 2000 cells: E 185800 to 186800, N 319000 to 320000 |
| Written with | GDAL 3.12.2 through rasterio 1.5.2: GTiff, Float32, DEFLATE level 9, predictor 3, 512 × 512 tiles |
| Nodata value | 3.4028234663852886e+38, as in the sheet |
| SHA-256 of the file | `f653cdae9e96969a991f9ba181d10c06ae6ba291f9136d1ddf0766681db819b9` (depends on the encoder) |
| SHA-256 of the decoded values | `ec8b69ec80bf224504ab0ec30a8f8f16ec341b9fab771d06a68ef528087ccdee` (4,000,000 values as Float32, little-endian, row-major, north row first; independent of the encoder) |
| Cross-check | One WCS request of 100 × 100 m at the box centre gave bit-identical values (experiment 001) |

**Licence wording.** The AHN dataset record, the PDOK Atom feed and the WCS
capabilities state CC0 1.0. Three service records in the Nationaal Georegister cite
the Public Domain Mark 1.0 instead. Both are unrestricted. No source resolves the
difference (experiment 000; open question 11 in `docs/DECISIONS.md`).

### 2 to 5. 3DBAG tiles

Kept as downloaded, gzip-compressed. Each file's SHA-256 equals the `cj_sha256`
published for that tile in the release's tile index
(`https://data.3dbag.nl/v20250903/tile_index.fgb`). Each file states
`"version": "v2025.09.03"` in its metadata.

| Tile | Bytes | `ETag` | `Last-Modified` |
|---|---|---|---|
| 9/688/48 | 1,820,072 | `"f80c8ce4f5791f038e86134008f78b83"` | Fri, 23 Oct 2026 17:12:49 GMT |
| 9/688/52 | 1,594,331 | `"b22065adbde1c77456803f7979d191a0"` | Fri, 23 Oct 2026 17:12:49 GMT |
| 9/692/48 | 481,717 | `"3db667e85b33d5d7a0183fd60ae3ba1a"` | Fri, 23 Oct 2026 17:12:49 GMT |
| 9/692/52 | 430,308 | `"01c42b74e84ddc95aee665676ca5cea2"` | Fri, 23 Oct 2026 17:12:49 GMT |

`Last-Modified` is more than a year after the release date. The release tiles are
not immutable; the checksum is what pins them.

Building identity is the `identificatie` field (`NL.IMBAG.Pand.` plus 16 digits).

### 6 and 7. OpenStreetMap

The Overpass responses are saved byte for byte. An Overpass response is generated by
the server and cannot be fetched again identically; the OSM data timestamp
(`osm3s.timestamp_osm_base` inside each file) says which state of the database it
is. The bounding box is south, west, north, east: the envelope of the four box
corners in ETRS89, rounded outward to three decimals.

### 8. NSGI grid

The README of the PROJ-data package (`https://cdn.proj.org/nl_nsgi_README.txt`, dated
2025-03-25) states: the files originate from NSGI with corrected metadata; source
`https://www.nsgi.nl/coordinatenstelsels-en-transformaties/coordinatentransformaties/rdnap-etrs89-rdnaptrans`;
format GeoTIFF converted from NTv2; licence Creative Commons Attribution 4.0. It
gives no attribution wording of its own, so the attribution above names the source
and the converter. `ETag` `"965680e2d9be9502006c351b4d9e39c6"`, `Last-Modified`
Tue, 15 Mar 2022 18:37:38 GMT.

## Files in `data/raw/` of the second site, `paiporta-pilot`

Fetched on 2026-11-13 by `tools/sites/paiporta-pilot/download.py`, for the box
E 721600 to 722600, N 4366900 to 4367900, EPSG:25830 (D-038). The sources, their
licences and their conditions were read in experiment 005
(`experiments/005-second-site-probe/REPORT.md`), which quotes them.

**A site package of `paiporta-pilot` is not shared, and neither are these files,
until open question 18 of `docs/DECISIONS.md` is settled.** The Cadastre's licence
forbids passing on the original information, and the ICV's conditions ask that
whoever receives its data accepts the same conditions. Both are fine for the lab as
it is: `data/raw/` and `data/processed/` are never committed and nothing is
published.

| # | Path in `data/raw/` | Dataset and version | Exact URL or query | Licence | Attribution | Downloaded | SHA-256 of the file |
|---|---|---|---|---|---|---|---|
| 9 | `icv/030201_MDT_2015PVAL0100_hoja_0722_window_721600_4366900_722600_4367900.tif` | "Modelo Digital del Terreno (MDT) de LIDAR de 1 metro de resolución de la provincia de Valencia 2015", Institut Cartogràfic Valencià, identifier `030201_2015PVAL0100`, sheet 0722 of the 1:50 000 grid; LiDAR flown in 2015. **An extract written by the pipeline, not a published file** (details below) | Range requests on `https://descargas.icv.gva.es/dcd/03_mde/02_mdt/2015_PVAL_0100/01_Malla/01_25830_01_Hoja_CV50_03_TIF/030201_MDT_2015PVAL0100_25830_01_Hoja_CV50_0722.tif`, window columns 8490 to 9489, rows 8200 to 9199 | CC BY 4.0, with the ICV's conditions of use (below) | "MDT 1 m 2015 CC BY 4.0 © Institut Cartogràfic Valencià, Generalitat. Producto derivado de LIDAR-PNOA 2015 CC-BY 4.0 scne.es". The first half follows the form on the ICV's conditions page, read in full on 2026-12-29 | 2026-11-13 | `4c06082259d20e07b12e909b58101b3933b1ee8083e99119a3420cc571f66d25` |
| 10 | `catastro/A.ES.SDGC.BU.46188.zip` | INSPIRE Buildings of the Spanish Cadastre (Dirección General del Catastro), municipality 46188 Paiporta, edition of 21 August 2026: buildings, building parts, other constructions | `https://www.catastro.hacienda.gob.es/INSPIRE/Buildings/46/46188-PAIPORTA/A.ES.SDGC.BU.46188.zip` | "Licencia de acceso y uso de los servicios y conjuntos de datos INSPIRE de la Dirección General del Catastro", version 1.0, July 2016. **Not CC BY** (conditions below) | "Dirección General del Catastro (Ministerio de Hacienda), author and owner of the information" | 2026-11-13 | `b356e3922e3a9429d9868162edb472ee555aa4c6d7b3f6cf0c7315f75cb09bd2` |
| 11 | `catastro/A.ES.SDGC.CP.46188.zip` | INSPIRE Cadastral Parcels of the Spanish Cadastre, municipality 46188 Paiporta, edition of 21 August 2026: parcels and zoning | `https://www.catastro.hacienda.gob.es/INSPIRE/CadastralParcels/46/46188-PAIPORTA/A.ES.SDGC.CP.46188.zip` | The same licence as row 10 | The same as row 10 | 2026-11-13 | `0a0e8419dd1ad51b19f68104685d85564d4ac759a811a8f4c2faa9f5bb1673be` |
| 12 | `osm/overpass_highway_paiporta-pilot.json` | OpenStreetMap, ways tagged `highway`, OSM data timestamp 2026-11-13T08:58:20Z | POST to `https://overpass-api.de/api/interpreter` with `data=[out:json][timeout:60];way["highway"](39.422,-0.426,39.433,-0.413);out geom;` | ODbL 1.0 | © OpenStreetMap contributors, https://www.openstreetmap.org/copyright | 2026-11-13 | `65e76142a7297637b9e86ac48852d87e535c52011773f8828986186fea6b96d6` |
| 13 | `osm/overpass_waterway_paiporta-pilot.json` | OpenStreetMap, ways tagged `waterway`, OSM data timestamp 2026-11-13T08:58:20Z. Used only for the data check and the overview images (the ravine's line), not in the site package | POST to `https://overpass-api.de/api/interpreter` with `data=[out:json][timeout:60];way["waterway"](39.422,-0.426,39.433,-0.413);out geom;` | ODbL 1.0 | © OpenStreetMap contributors, https://www.openstreetmap.org/copyright | 2026-11-13 | `e4fdfb89857e5a9e4e031c7577bfc3111684d7d31d9860de90349c6fd1d478f6` |

No grid file is needed for this site: OpenStreetMap coordinates are treated as
ETRS89 and EPSG:25830 is ETRS89 in UTM zone 30N, so the operation is the projection
alone (`tools/sites/paiporta-pilot/config.py`).

## Details per dataset of the second site

### 9. The regional terrain model, a window (an extract)

The published file is sheet 0722 (1,376,091,360 bytes). Only the strips covering the
box were read from it, by HTTP range requests, and the window was saved as a new
GeoTIFF on the source grid. The values are the sheet's values; the bytes of the file
are the pipeline's. So this row has two checksums.

| Item | Value |
|---|---|
| Sheet URL | the address in row 9, found through the publisher's own map service (experiment 005) |
| Sheet `ETag` | `"52057ce0-64e4fc4e7879a"` |
| Sheet `Last-Modified` | Tue, 31 Mar 2026 10:52:53 GMT (the same before and after the read) |
| Sheet layout | EPSG:25830, 29,360 × 19,460 values of 1 m, Float32, LZW, one row per strip, nodata −9999 |
| Sheet registration | Tagged `AREA_OR_POINT=Point`: a value belongs to a point. The tie point as written is E 713110.5, N 4376099.5, so the points sit on half metres |
| How it is read | A published value is the value of the cell centred on its point (ruled, D-038). The cells then have whole-metre edges, and the box falls exactly on them |
| Window | column offset 8490, row offset 8200, 1000 × 1000 cells: E 721600 to 722600, N 4366900 to 4367900 |
| Cost of the read | 1000 strips, 73,304,062 bytes stored; every strip is the full width of the sheet. Approved under hard rule 13 |
| Written with | GDAL 3.12.2 through rasterio 1.5.2: GTiff, Float32, DEFLATE level 9, predictor 3, 512 × 512 tiles; tagged `AREA_OR_POINT=Area`, with the sheet's own tag kept as `SOURCE_AREA_OR_POINT` |
| Gaps | none: 0 nodata cells of 1,000,000. The publisher interpolated under buildings and does not publish where |
| Values | 14.263 m to 28.568 m |
| SHA-256 of the file | `4c06082259d20e07b12e909b58101b3933b1ee8083e99119a3420cc571f66d25` (depends on the encoder) |
| SHA-256 of the decoded values | `cf6ca59f9b16015ace171395d13ddad6913375dbf9299fceec878df992d5fdb5` (1,000,000 values as Float32, little-endian, row-major, north row first; independent of the encoder) |
| Cross-check | The 60 rows the probe of experiment 005 read from the same sheet are bit-identical to the same rows of this window |

**Licence and conditions, as experiment 005 found them.** The catalogue record
(`spaicv030201_2015PVAL0100`) states "Atribución 4.0 Internacional de Creative
Commons (CC BY 4.0)" and, in its description, "Producto derivado de LIDAR-PNOA 2015
CC-BY 4.0 scne.es". The map service states fees "No se aplican condiciones" and
access constraints "CC BY 4.0 Generalitat". The ICV's conditions page
(https://icv.gva.es/es/condiciones-de-uso-de-la-geoinformacion-icv) says CC BY 4.0
"salvo que se indique lo contrario", asks that the origin be cited "en lugar
visible", and gives the form "Proyecto año CC BY 4.0 www.scne.es" for LiDAR. One
clause goes beyond CC BY: passing data or derived products to someone else requires
that they accept the same conditions (clause 7). That page was read in full on
2026-12-29 and says this; for the ICV's own products it gives the form "Producto
año CC BY 4.0 © Institut Cartogràfic Valencià, Generalitat" (clause 4).

**Vertical datum.** The record says "Alturas ortométricas" and names no datum; the
specification of the LiDAR project says "Altitudes ortométricas, geoide de
referencia EGM08". No source gives a code, so the site's frame has no vertical
datum (D-038).

### 10 and 11. The Spanish Cadastre

Kept as downloaded, as zip files. Both are the edition the probe of experiment 005
read: the checksums are equal. The address is fixed and **the content is replaced at
each edition** ("Los datos se actualizan 2 veces al año"); there is no address for
an older edition, so the checksum is the only record of which edition was used.

| File | Bytes | `ETag` | `Last-Modified` | Inside |
|---|---|---|---|---|
| `A.ES.SDGC.BU.46188.zip` | 1,575,782 | `"18b4368b8f31dd1:0"` | Fri, 21 Aug 2026 17:07:27 GMT | `building.gml` (10,817,694 bytes), `buildingpart.gml` (25,588,184), `otherconstruction.gml` (271,137), a metadata file |
| `A.ES.SDGC.CP.46188.zip` | 621,596 | `"6ab9b4276c31dd1:0"` | Fri, 21 Aug 2026 12:54:08 GMT | `cadastralparcel.gml` (6,693,341 bytes), `cadastralzoning.gml` (895,950), a metadata file |

The pipeline reads `building.gml`, `buildingpart.gml` and `cadastralparcel.gml`
straight from the archives. The other constructions (open-air pools) and the zoning
are not used.

**Licence and conditions, as experiment 005 found them** (the licence document,
https://www.catastro.hacienda.gob.es/webinspire/documentos/Licencia.pdf, was read
in full):

- Allowed: use "para uso propio del usuario titular de la licencia, o para la
  elaboración y distribución de nuevos productos de valor añadido a partir la
  información catastral, siempre que ésta sea transformada"; and "Se autoriza el
  uso público, incluido el comercial, de la información catastral que haya sido
  sometida a cualquier proceso previo de transformación".
- Forbidden: "no se autoriza la difusión, distribución o comercialización de la
  información original suministrada, que no puede ser difundida por Internet ni
  por ningún otro medio sin su previa transformación". A derived product must not
  be called "cartografía catastral" or "información catastral".
- Attribution, from the dataset's entry in the feed: the service can be used free
  of charge "as long as that the D. G. of the Cadastre (Ministry of Finance) is
  mentioned as author and owner of the information".
- A contradiction in the source: the top-level feed says "Copyright (c) 2012,
  ES.SDGC; all rights reserved", while the dataset's entry and the licence
  document say the above. No source resolves it.
- Whether a site package, which holds footprints with their cadastral references,
  is "transformed" enough to be passed on is a legal reading the lab has not had
  (open question 18).

Identity: a building is the 14-character cadastral reference of its parcel
(`inspireId/localId`); a part is that reference plus `_partN`; a parcel is its
cadastral reference. The CRS is EPSG:25830; there are no heights.

### 12 and 13. OpenStreetMap

As for the first site: the Overpass responses are saved byte for byte, and the OSM
data timestamp inside each file says which state of the database it is. The
bounding box is south, west, north, east: the envelope of the four box corners in
ETRS89, rounded outward to three decimals. The highway response holds 870 ways and
the waterway response 11.

## Files in `data/raw/` of the second site's event domain, `paiporta-domain`

The test of extent (experiment 025, `docs/steps/extent-on-an-existing-engine.md`,
ruling 1): the same three sources as `paiporta-pilot`, over the larger box E 717000
to 723000, N 4365500 to 4369500 (EPSG:25830; 6 × 4 km). **The datasets, their
licences, conditions and attribution are those of rows 9 to 13 above**, which this
section extends to the larger extent; only the files are new. The same rule on
sharing holds: none of these files, and no package built from them, is shared until
open question 18 is settled. Downloaded 2026-11-25 by
`tools/sites/paiporta-domain/download.py`; every header is in
`.scratch/download_summary_paiporta-domain.json` and in experiment 025's results.

| # | Path in `data/raw/` | Dataset and version | Exact URL or query | Licence | Attribution | Downloaded | SHA-256 of the file |
|---|---|---|---|---|---|---|---|
| 9b | `icv/030201_MDT_2015PVAL0100_hoja_0722_window_717000_4365500_723000_4369500.tif` | Row 9's dataset, the same sheet 0722 (the same `ETag` and `Last-Modified` as row 9). **An extract written by the pipeline, not a published file** (details below) | Range requests on row 9's URL, columns 3890 to 9889, rows 6600 to 10599, each row read by the start of its strip | As row 9 | As row 9 | 2026-11-25 | `9bcf12010eba4355f47405dbcb724d3d863ba4823bc3b8f1b9de067fe7671829` |
| 10b | `catastro/A.ES.SDGC.BU.{46005,46021,46096,46195,46246,46900}.zip`, and row 10's file for 46188 | Row 10's dataset for the municipalities 46005 Alaquàs, 46021 Aldaia, 46096 Catarroja, 46188 Paiporta, 46195 Picanya, 46246 Torrent, 46900 València (the Cadastre's own codes), edition of 21 August 2026 | `https://www.catastro.hacienda.gob.es/INSPIRE/Buildings/46/<code>-<NAME>/A.ES.SDGC.BU.<code>.zip`, the enclosures of the Cadastre's feed `ES.SDGC.bu.atom_46.xml` | As row 10 | As row 10 | 2026-11-25 (46188: 2026-11-13, row 10) | each in the table below |
| 11b | `catastro/A.ES.SDGC.CP.{46005,46021,46096,46195,46246,46900}.zip`, and row 11's file for 46188 | Row 11's dataset for the same municipalities, edition of 21 August 2026 | `https://www.catastro.hacienda.gob.es/INSPIRE/CadastralParcels/46/<code>-<NAME>/A.ES.SDGC.CP.<code>.zip` | As row 10 | As row 10 | 2026-11-25 (46188: 2026-11-13, row 11) | each in the table below |
| 12b | `osm/overpass_highway_paiporta-domain.json` | Row 12's dataset, OSM data timestamp 2026-11-25T08:31:06Z | POST to `https://overpass-api.de/api/interpreter` with `data=[out:json][timeout:60];way["highway"](39.41,-0.48,39.448,-0.408);out geom;` | ODbL 1.0 | © OpenStreetMap contributors, https://www.openstreetmap.org/copyright | 2026-11-25 | `d9750e91fba18425414a5dcb4c49a470d3e70a4ce0d88b195e7d849c99c1766d` |
| 13b | `osm/overpass_waterway_paiporta-domain.json` | Row 13's dataset, OSM data timestamp 2026-11-25T08:32:04Z. Used to place the run's inflow and for checks, not in the site package | POST to `https://overpass-api.de/api/interpreter` with `data=[out:json][timeout:60];way["waterway"](39.41,-0.48,39.448,-0.408);out geom;` | ODbL 1.0 | © OpenStreetMap contributors, https://www.openstreetmap.org/copyright | 2026-11-25 | `5b46b56ba2e0d851a8662742e6b265a557f72c947946808bae6a9aeaa81c3f06` |

### 9b. The terrain window of the domain (an extract)

| Item | Value |
|---|---|
| Window | column offset 3890, row offset 6600, 6000 × 4000 cells of 1 m: E 717000 to 723000, N 4365500 to 4369500 |
| How it is read | Row 9's registration and rule (D-038). The sheet stores one row a strip, LZW, no predictor (its header, read again). GDAL reads whole strips, 289,090,858 bytes for these rows; LZW is decoded from the start of a strip, so the first 9,890 values of a row (up to the box's east edge) were read from the start of each strip alone: 39,358 to 40,780 bytes a row of 70 to 78 kB, 168,569,176 bytes in all with the header, in 42 multi-range requests. The decoder is `tools/sites/paiporta-domain/strips.py` |
| Checks of the read | Row 9's window, written by GDAL from whole strips, is the same to the bit as the pilot box inside this extract (1,000,000 values). On nine whole strips of these rows, the decoder gives GDAL's values to the bit (experiment 025's probe) |
| Written with | GDAL 3.12.2 through rasterio 1.5.2: GTiff, Float32, DEFLATE level 9, predictor 3, 512 × 512 tiles; tagged `AREA_OR_POINT=Area`, `SOURCE_AREA_OR_POINT=Point` |
| Gaps | none: 0 nodata cells of 24,000,000 |
| Values | 10.765 m to 94.136 m |
| SHA-256 of the decoded values | `6f433a326aedd07417d5ad7e2de6480af575d9805665b3e3a2d53a1de38d06fc` (Float32, little-endian, row-major, north row first) |

### 10b and 11b. The Cadastre's files of the domain

Which municipalities: those whose territory reaches the box by OpenStreetMap's
municipal boundaries (a member in the box: Torrent, Alaquàs, Paiporta, València,
Catarroja, Picanya; Xirivella's has no length inside it), and Aldaia, whose extent
in the Cadastre's feed overlaps the box. València's territory reaches the box's
north-east corner. Each feature is then kept or left by its own geometry.

| File | Municipality | Bytes | `ETag` | `Last-Modified` | Inside (bytes) | SHA-256 |
|---|---|---|---|---|---|---|
| `catastro/A.ES.SDGC.BU.46005.zip` | 46005 Alaquàs | 1,458,916 | `"5f3bb8397c31dd1:0"` | Fri, 21 Aug 2026 14:49:10 GMT | `building.gml` (11,504,432), `buildingpart.gml` (23,002,384), `otherconstruction.gml` (73,124) | `fc30da5703a411a07a010473b23eacc6b787c05d0ee1af697114ccdc9c21c417` |
| `catastro/A.ES.SDGC.CP.46005.zip` | 46005 Alaquàs | 583,770 | `"f12260af6a31dd1:0"` | Fri, 21 Aug 2026 12:43:36 GMT | `cadastralparcel.gml` (6,198,502), `cadastralzoning.gml` (866,951) | `02db7822919afdc4c960ad4d2d232064d2708620554084a066321024528a1b8d` |
| `catastro/A.ES.SDGC.BU.46021.zip` | 46021 Aldaia | 2,001,839 | `"9744faa7d31dd1:0"` | Fri, 21 Aug 2026 14:59:28 GMT | `building.gml` (17,051,387), `buildingpart.gml` (29,826,150), `otherconstruction.gml` (186,676) | `a34e15f8b336097e5ad9545afb3fd3a18ea5c0f08cca443ba21ccecba5ba98b4` |
| `catastro/A.ES.SDGC.CP.46021.zip` | 46021 Aldaia | 1,377,061 | `"fc66fc26a31dd1:0"` | Fri, 21 Aug 2026 12:44:08 GMT | `cadastralparcel.gml` (14,400,489), `cadastralzoning.gml` (1,169,708) | `d995f1c59544b81f4eaf0c36fce8bc8ba5d79c506bc9b5d3d1c3f0f0f614f55d` |
| `catastro/A.ES.SDGC.BU.46096.zip` | 46096 Catarroja | 2,026,754 | `"a57ad1b48431dd1:0"` | Fri, 21 Aug 2026 15:49:53 GMT | `building.gml` (17,755,644), `buildingpart.gml` (32,504,666), `otherconstruction.gml` (200,494) | `62802f04b7baeb8dceb18a04f78035f0ead63d1fb5b11f99bf35072198002ba9` |
| `catastro/A.ES.SDGC.CP.46096.zip` | 46096 Catarroja | 1,242,341 | `"157a4a426b31dd1:0"` | Fri, 21 Aug 2026 12:47:43 GMT | `cadastralparcel.gml` (14,606,014), `cadastralzoning.gml` (924,855) | `f3c2fb49a4f136156f92aae003a85bacee080cbb5aa95d9b0d3c7df9b428fda8` |
| `catastro/A.ES.SDGC.BU.46188.zip` | 46188 Paiporta | row 10 | row 10 | row 10 | row 10 | `b356e3922e3a9429d9868162edb472ee555aa4c6d7b3f6cf0c7315f75cb09bd2` |
| `catastro/A.ES.SDGC.CP.46188.zip` | 46188 Paiporta | row 11 | row 11 | row 11 | row 11 | `0a0e8419dd1ad51b19f68104685d85564d4ac759a811a8f4c2faa9f5bb1673be` |
| `catastro/A.ES.SDGC.BU.46195.zip` | 46195 Picanya | 1,051,377 | `"1d84d88d9031dd1:0"` | Fri, 21 Aug 2026 17:14:41 GMT | `building.gml` (7,093,496), `buildingpart.gml` (16,177,952), `otherconstruction.gml` (324,547) | `68dacb1dfb8d3a5868095d54929004a25745ff347c19a0e425cf650dc4df6ac5` |
| `catastro/A.ES.SDGC.CP.46195.zip` | 46195 Picanya | 647,305 | `"e72990356c31dd1:0"` | Fri, 21 Aug 2026 12:54:31 GMT | `cadastralparcel.gml` (6,701,639), `cadastralzoning.gml` (667,104) | `eab84655947fccfddb5c9e375d647ee70df6d6014568ce75a93cfb82879f667d` |
| `catastro/A.ES.SDGC.BU.46246.zip` | 46246 Torrent | 8,704,271 | `"201ca6229631dd1:0"` | Fri, 21 Aug 2026 17:54:38 GMT | `building.gml` (65,808,731), `buildingpart.gml` (120,917,529), `otherconstruction.gml` (13,047,630) | `21d5da74453db32dfbf4426726e6309e41a65497c3cd3380563ccf3e94b5c9b2` |
| `catastro/A.ES.SDGC.CP.46246.zip` | 46246 Torrent | 6,571,758 | `"e8ece1af6c31dd1:0"` | Fri, 21 Aug 2026 12:57:56 GMT | `cadastralparcel.gml` (52,822,705), `cadastralzoning.gml` (5,570,583) | `5ed654f90888a97755681f11385085cebb5ef5732c97fccd38b9a695f8606d8b` |
| `catastro/A.ES.SDGC.BU.46900.zip` | 46900 València | 35,915,979 | `"30e4cbb79931dd1:0"` | Fri, 21 Aug 2026 18:20:17 GMT | `building.gml` (179,750,547), `buildingpart.gml` (563,165,032), `otherconstruction.gml` (2,060,865) | `55fd72416544006495649609a6228f247001ce0eb253fd040dc5ab184f6b3ca0` |
| `catastro/A.ES.SDGC.CP.46900.zip` | 46900 València | 15,176,172 | `"869d23cd6c31dd1:0"` | Fri, 21 Aug 2026 12:58:45 GMT | `cadastralparcel.gml` (130,736,980), `cadastralzoning.gml` (19,065,871) | `e51102d182ba0ad678ddbd86c9d1a7e4fbc787f28f1074645cbcbe0df31c4ca4` |

### 12b and 13b. OpenStreetMap over the domain

Row 12's and 13's rule: the envelope of the box's corners in ETRS89, rounded outward
to three decimals. The highway response holds 6,106 ways and the waterway response
271.

**Bytes over the larger box, measured:** 76,757,543 of the Cadastre's new files,
168,569,176 of the terrain, 4,607,601 of OpenStreetMap, and 1,467,865 of experiment
025's probes of the same sources: 251,402,185 bytes, under the brief's 300 MB.

## Recorded but not downloaded

| Dataset | Source | Licence | Status |
|---|---|---|---|
| AHN DSM 0.5 m | PDOK, AHN service | CC0 1.0 | Not downloaded, not used. Listed at the founding of the lab as optional for the pilot |

## Files in `data/raw/` of the benchmark, `benchmark-ea2d`

Not a site: the inputs and the published results of rung 5 of the flood's
verification ladder (D-061; experiment 014). Put there on 2026-11-18 by
`experiments/014-benchmark/download.py`. The licences were read in experiment
012, whose report quotes each statement with its address.

| # | Path in `data/raw/` | Dataset and version | Exact URL | Licence | Attribution | Downloaded | SHA-256 of the file |
|---|---|---|---|---|---|---|---|
| B1 | `benchmark-ea2d/Benchmarking_Model_Data.zip` | Environment Agency, benchmark tests for 2D flood modelling packages: the data sets of 2010 for tests 1 to 7 (project SC120002, with Heriot-Watt University). 52,456,734 bytes. Used: the terrains, inflow tables, outlines and output points of tests 2, 4 and 5 | `https://assets.publishing.service.gov.uk/media/6033a9bbd3bf7f72182e99ca/Benchmarking_Model_Data.zip`, offered on `https://www.gov.uk/flood-and-coastal-erosion-risk-management-research-reports/2d-benchmarking-evaluating-the-latest-generation-of-the-hydraulic-models-for-fcrm` | Open Government Licence v3.0, by the statement of the page that offers it; the file states none itself | Contains public sector information licensed under the Open Government Licence v3.0. Source: Environment Agency, project SC120002 (Néelz and Pender 2013) | 2026-11-18, by experiment 012's probe; copied from `.lab/docs-012/` with its SHA-256 checked, not fetched again | `388c2789570e5975fe909033e34bedbe5d7bde5e6d7f9b7d7c1eaf04e58bc732` |
| B2 | `benchmark-ea2d/lisflood-fp-8.0/ea4.zip` | Shaw, Kesserwani, Neal, Bates and Sharifian, "LISFLOOD-FP 8.0 simulation results", version 1.1 (2020-10-09): test 4, the solvers `acc`, `fv1` and `dg2` | `https://zenodo.org/api/records/4661888/files/ea4.zip/content`, of the record `https://zenodo.org/records/4661888` | CC BY 4.0 | Shaw, J., Kesserwani, G., Neal, J., Bates, P. and Sharifian, M. K., University of Sheffield and University of Bristol, doi:10.5281/zenodo.4661888 | 2026-11-18 | `ea6d2cd7599beafbfcec1db37ff3129e71850f61e724e5b148c8bc153da18bf2` |
| B3 | `benchmark-ea2d/lisflood-fp-8.0/ea5.zip` | The same record: test 5 | `https://zenodo.org/api/records/4661888/files/ea5.zip/content` | CC BY 4.0 | as B2 | 2026-11-18 | `039ba8ef155e1b6ccd8066ac7f81e4a743c05cbb5742640912b5774551c4e140` |

Notes:

- The technical report of the benchmark (Néelz and Pender 2013, report
  SC120002) is a document, not a dataset, and is not in `data/raw/`. It
  reserves all rights: it is read and cited, and nothing of it is copied. The
  lab's own reading of its figures for test 2 is in
  `experiments/014-benchmark/expected.json`, with the figure and the page.
- Two more documents were read for experiment 015 and are not datasets and
  not in `data/raw/`; they are in `.lab/docs-015/`, with every request logged
  in `experiments/015-lower-than-its-family/results/requests.jsonl`. The
  paper of LISFLOOD-FP 8.0 (Shaw, Kesserwani, Neal, Bates and Sharifian 2021,
  Geosci. Model Dev. 14, 3577 to 3602, doi:10.5194/gmd-14-3577-2021) is under
  CC BY 4.0. The program itself, "LISFLOOD-FP 8.0 hydrodynamic model"
  (LISFLOOD-FP developers 2020, doi:10.5281/zenodo.4073011), is under GPL-2.0
  by its Zenodo record: seventeen of its files were read by their own byte
  ranges, among them its user manual (code release 5.9.6). A third, Courty,
  Pedrozo-Acuña and Bates 2017 (Geosci. Model Dev. 10, 1835 to 1847,
  doi:10.5194/gmd-10-1835-2017), is under CC BY 3.0. Nothing of them
  is copied into the lab: a default is stated as a number and a form as
  mathematics in the lab's own writing, with the file and the line.
- Test 6's terrain, in B1, is adapted from a laboratory model of a university
  and is not used; its rights would have to be cleared first (experiment 012).
- What is made from these files for the runs is in
  `data/processed/benchmark-ea2d/`, which is not a site package: it is written
  by `experiments/014-benchmark/prepare.py` and read by that experiment only.

## Files in `data/raw/` of experiment 018, `aerial-018`

The aerial photographs of level L5 of feasibility point FV, which is for the
look only and outside the yardstick (`docs/steps/fv-visual-feasibility.md`,
task B.4). One image of each box, asked of each country's orthophoto service
in the site's own CRS, so that the lab reprojects nothing. Fetched on
2026-11-19 by `experiments/018-visual-feasibility/probe_fetch.py`, which logs
every request in `experiments/018-visual-feasibility/results/requests.jsonl`
and holds 50 MB a box. They are server-generated responses (WMS GetMap), not
fixed published files (D-022 prefers those): one request a box gives the box
in its own CRS without a reprojection by the lab, and the request is recorded
whole. Not part of either site package.

| # | Path in `data/raw/` | Dataset and version | Exact URL | Licence | Attribution | Downloaded | SHA-256 of the file |
|---|---|---|---|---|---|---|---|
| A1 | `aerial-018/valkenburg-pilot/pdok-2025_ortho25-185800_319000_186800_320000-2000px.jpg` | Luchtfoto Beeldmateriaal 2025, 25 cm RGB, open data (layer `2025_ortho25` of PDOK's `luchtfotorgb` WMS; flown 2025-05-15 to 2025-08-15 by its metadata record), the first site's box at 0.5 m a pixel, 2000 by 2000 px, JPEG, 881,018 bytes | `https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=2025_ortho25&STYLES=&CRS=EPSG:28992&BBOX=185800,319000,186800,320000&WIDTH=2000&HEIGHT=2000&FORMAT=image/jpeg` | CC BY 4.0: the metadata record (Nationaal Georegister, uuid `7b424340-25c5-4c95-8dbf-bf1d87888566`) gives `creativecommons.org/licenses/by/4.0/deed.nl` and "Geen beperkingen" with "Naamsvermelding verplicht, Beeldmateriaal.nl" | Beeldmateriaal.nl, via PDOK | 2026-11-19 | `a322729621bb25d929a1f7b03605c3dea0f1523d3ee780cb183019178b92a76b` |
| A2 | `aerial-018/paiporta-pilot/ign-pnoa-ma-721600_4366900_722600_4367900-2000px.jpg` | PNOA máxima actualidad, the orthophoto of the Plan Nacional de Ortofotografía Aérea (layer `OI.OrthoimageCoverage` of IGN's `pnoa-ma` WMS; "mosaics of different dates and resolutions, 50 and 25 cm", by the service's abstract; the date of this mosaic was not read), the second site's box at 0.5 m a pixel, 2000 by 2000 px, JPEG, 1,238,183 bytes | `https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25830&BBOX=721600,4366900,722600,4367900&WIDTH=2000&HEIGHT=2000&FORMAT=image/jpeg` | CC BY 4.0: the service's capabilities give `AccessConstraints` "CC BY 4.0 scne.es" and `Fees` "No se aplican condiciones" | PNOA cedido por © Instituto Geográfico Nacional de España (scne.es) | 2026-11-19 | `63437980fb0be8d929a6f917513aec00ab2f8580219f47baaf4534d941915bfa` |

Notes:

- The capabilities and the metadata record the licences are read from are in
  `.lab/docs-018/aerial/`, logged with the requests.
- The photographs show roofs, trees and cars as they are: they are the source's
  own content, not an asset the lab made. They are draped on the terrain only,
  for the look; the solids stand on them where they are.
- What the page reads is a copy of each file with the box it covers, in
  `data/processed/aerial-018/`, written by
  `experiments/018-visual-feasibility/aerial/prepare.py`.
