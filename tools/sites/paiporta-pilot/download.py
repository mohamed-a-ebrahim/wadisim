"""Download the raw inputs of the second site, paiporta-pilot, into data/raw/.

What it fetches (docs/steps/step-02b-second-site-session-2.md, task C.2; D-022):
  1. The Spanish Cadastre's INSPIRE files of the municipality: buildings with
     their parts, and cadastral parcels. Two zip files, kept unchanged.
  2. The regional 1 m terrain model of 2015: the box window of the published
     sheet, read by HTTP range requests and saved as a lossless GeoTIFF on the
     source grid. This file is an extract written here, not a published file. The
     read is refused when the stored size of the window is over the approved limit.
  3. OpenStreetMap: the Overpass responses for highway=* and waterway=*, unchanged.

It writes a summary with every checksum and HTTP header to
.scratch/download_summary_paiporta-pilot.json. data/LICENSES.md is written
from that summary, before the pipeline uses any of the files.

data/raw/ is read-only once downloaded: an existing file is never overwritten, and
new files are made read-only.

Run from the repo root:
  uv run --project tools python -I tools/sites/paiporta-pilot/download.py
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import sys
import zipfile
from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import Window

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1])]  # this site's files, then tools/: what every site shares

import config as cfg  # noqa: E402
import fetch  # noqa: E402
from fetch import USER_AGENT, header, http  # noqa: E402


def values_sha256(array: np.ndarray) -> str:
    """Checksum of the decoded values: Float32, little-endian, row-major."""
    return hashlib.sha256(np.ascontiguousarray(array, dtype="<f4").tobytes()).hexdigest()


# --- the Cadastre -----------------------------------------------------------------


def fetch_cadastre(url: str, path: Path) -> dict:
    entry = fetch.fetch_file(url, path)
    # What is inside, read from the archive without unpacking it.
    with zipfile.ZipFile(path) as archive:
        entry["members"] = [
            {"name": info.filename, "bytes": info.file_size,
             "modified": "%04d-%02d-%02d" % info.date_time[:3],
             "sha256": hashlib.sha256(archive.read(info.filename)).hexdigest()}
            for info in archive.infolist()]
    probe = cfg.PROBE_SHA256.get(path.name)
    entry["sha256_read_by_the_probe"] = probe
    entry["same_edition_as_the_probe"] = probe == entry["sha256"]
    return entry


# --- the terrain ------------------------------------------------------------------


def fetch_terrain() -> dict:
    url = cfg.TERRAIN_SHEET_URL
    result: dict = {"sheet_url": url, "path": str(cfg.TERRAIN_FILE.relative_to(cfg.REPO))}
    head_before, _ = http(url, method="HEAD")
    result["sheet"] = {
        "etag": header(head_before, "ETag"),
        "last_modified": header(head_before, "Last-Modified"),
        "content_length": int(header(head_before, "Content-Length")),
        "accept_ranges": header(head_before, "Accept-Ranges"),
        "head_date": header(head_before, "Date"),
    }
    result["gdal_version"] = rasterio.__gdal_version__
    result["rasterio_version"] = rasterio.__version__

    if cfg.TERRAIN_FILE.exists():
        print(f"  kept   {cfg.TERRAIN_FILE.relative_to(cfg.REPO)}")
        with rasterio.open(cfg.TERRAIN_FILE) as kept:
            data = kept.read(1)
        result["status"] = "kept"
    else:
        # Range reads through GDAL's /vsicurl/. Do not list the directory and do not
        # look for sidecar files: the header, then only the strips of the window.
        options = dict(
            GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
            CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
            GDAL_HTTP_USERAGENT=USER_AGENT,
            CPL_VSIL_CURL_CHUNK_SIZE="1048576",
            CPL_VSIL_CURL_CACHE_SIZE="134217728",
        )
        # How the file registers its grid. Its own tag says whether a value belongs
        # to a point or to an area. GDAL, by default, turns a point-registered grid
        # into cells centred on the points; with GTIFF_POINT_GEO_IGNORE it gives the
        # tie point as it is written. Reading both shows where the points are.
        with rasterio.Env(**options, GTIFF_POINT_GEO_IGNORE="TRUE"), rasterio.open(f"/vsicurl/{url}") as as_written:
            written = as_written.transform
        with rasterio.Env(**options), rasterio.open(f"/vsicurl/{url}") as sheet:
            transform = sheet.transform
            area_or_point = sheet.tags().get("AREA_OR_POINT")
            result["sheet"].update({
                "crs": sheet.crs.to_string(), "width": sheet.width, "height": sheet.height,
                "dtype": sheet.dtypes[0], "nodata": sheet.nodata,
                "cell_size": [transform.a, -transform.e],
                "west": transform.c, "north": transform.f,
                "block_shapes": sheet.block_shapes, "compression": str(sheet.compression),
                "area_or_point": area_or_point,
                "first_value_at_as_gdal_reads_it": [transform.c + transform.a / 2, transform.f + transform.e / 2],
                "tie_point_as_written": [written.c, written.f],
            })
            assert sheet.crs.to_epsg() == 25830, sheet.crs
            assert transform.a == cfg.CELL_SIZE and transform.e == -cfg.CELL_SIZE
            assert transform.b == 0 and transform.d == 0
            col = (cfg.WEST_E - transform.c) / cfg.CELL_SIZE
            row = (transform.f - cfg.NORTH_N) / cfg.CELL_SIZE
            # The box bounds must fall exactly on the edges of the cells GDAL reads.
            assert col == int(col) and row == int(row), (col, row)
            window = Window(int(col), int(row), cfg.NX, cfg.NY)
            assert 0 <= window.col_off and window.col_off + cfg.NX <= sheet.width
            assert 0 <= window.row_off and window.row_off + cfg.NY <= sheet.height
            result["window"] = {"col_off": int(col), "row_off": int(row),
                                "width": cfg.NX, "height": cfg.NY}

            # What the read costs: the stored size of every block the window touches.
            block_h, block_w = sheet.block_shapes[0]
            rows = range(int(row) // block_h, (int(row) + cfg.NY - 1) // block_h + 1)
            cols = range(int(col) // block_w, (int(col) + cfg.NX - 1) // block_w + 1)
            cost = sum(sheet.block_size(1, r, c) for r in rows for c in cols)
            result["window"]["blocks"] = len(rows) * len(cols)
            result["window"]["stored_bytes"] = int(cost)
            print(f"  the window is {len(rows) * len(cols)} blocks, {cost} bytes stored")
            if cost > cfg.TERRAIN_WINDOW_LIMIT_BYTES:
                raise SystemExit(f"refused: {cost} bytes is over the approved {cfg.TERRAIN_WINDOW_LIMIT_BYTES}")

            data = sheet.read(1, window=window)
            profile = {
                "driver": "GTiff", "dtype": "float32", "count": 1,
                "width": cfg.NX, "height": cfg.NY, "crs": sheet.crs,
                "transform": sheet.window_transform(window), "nodata": sheet.nodata,
                "compress": "DEFLATE", "predictor": 3, "zlevel": 9,
                "tiled": True, "blockxsize": 512, "blockysize": 512,
            }
        head_after, _ = http(url, method="HEAD")
        assert header(head_after, "Last-Modified") == result["sheet"]["last_modified"], "sheet changed"
        assert data.shape == (cfg.NY, cfg.NX) and data.dtype == np.float32

        cfg.TERRAIN_FILE.parent.mkdir(parents=True, exist_ok=True)
        with rasterio.open(cfg.TERRAIN_FILE, "w", **profile) as out:
            out.write(data, 1)
            # The extract holds cells: each published value is the value of the cell
            # centred on its point. The sheet's own tag is kept in the summary.
            out.update_tags(AREA_OR_POINT="Area", SOURCE_AREA_OR_POINT=str(area_or_point))
        cfg.TERRAIN_FILE.chmod(0o444)
        result["status"] = "extracted"
        result["write_options"] = "GTiff, Float32, DEFLATE zlevel 9, predictor 3, tiled 512x512"
        print(f"  saved  {cfg.TERRAIN_FILE.relative_to(cfg.REPO)}")

    # Read the file back: the saved values must be the values read from the sheet.
    with rasterio.open(cfg.TERRAIN_FILE) as saved:
        back = saved.read(1)
        bounds = saved.bounds
        assert (bounds.left, bounds.bottom, bounds.right, bounds.top) == (
            cfg.MIN_E, cfg.MIN_N, cfg.MAX_E, cfg.MAX_N), bounds
        nodata = saved.nodata
    assert np.array_equal(back, data)
    valid = back != np.float32(nodata)
    result.update({
        "bytes": cfg.TERRAIN_FILE.stat().st_size,
        "sha256": fetch.sha256_file(cfg.TERRAIN_FILE),
        "values_sha256": values_sha256(back),
        "nodata": nodata,
        "nodata_cells": int((~valid).sum()),
        "min": float(back[valid].min()), "max": float(back[valid].max()),
        "distinct_values": int(np.unique(back[valid]).size),
    })

    # Cross-check: the 60 rows the probe of experiment 005 read from the same sheet.
    probe = cfg.SCRATCH / "probe-005" / "icv" / "mdt01_2015_strip.tif"
    if probe.exists():
        with rasterio.open(probe) as sample:
            sample_values = sample.read(1)
            left, bottom, right, top = sample.bounds
        row0 = round((cfg.NORTH_N - top) / cfg.CELL_SIZE)
        col0 = round((left - cfg.WEST_E) / cfg.CELL_SIZE)
        same = back[row0:row0 + sample_values.shape[0], col0:col0 + sample_values.shape[1]]
        result["probe_cross_check"] = {
            "bounds": [left, bottom, right, top], "cells": int(sample_values.size),
            "bit_identical": bool(same.shape == sample_values.shape and np.array_equal(same, sample_values)),
        }
    return result


# --- OSM --------------------------------------------------------------------------


def overpass_bbox() -> tuple[float, float, float, float]:
    """South, west, north, east in degrees: the envelope of the four box corners,
    rounded outward to three decimals (roughly 90 to 110 m of margin), so a way
    that only clips a corner of the box is still returned."""
    transformer = cfg.etrs89_to_frame()
    corners = [(cfg.MIN_E, cfg.MIN_N), (cfg.MAX_E, cfg.MIN_N),
               (cfg.MAX_E, cfg.MAX_N), (cfg.MIN_E, cfg.MAX_N)]
    lons, lats = zip(*(transformer.transform(e, n, direction="INVERSE") for e, n in corners))
    down = lambda value: math.floor(value * 1000) / 1000
    up = lambda value: math.ceil(value * 1000) / 1000
    return down(min(lats)), down(min(lons)), up(max(lats)), up(max(lons))


# --- main -------------------------------------------------------------------------


def main() -> None:
    summary: dict = {}

    print("Cadastre: buildings and building parts")
    summary["cadastre_buildings"] = fetch_cadastre(cfg.CADASTRE_BUILDINGS_URL, cfg.CADASTRE_BUILDINGS_FILE)
    print("Cadastre: parcels")
    summary["cadastre_parcels"] = fetch_cadastre(cfg.CADASTRE_PARCELS_URL, cfg.CADASTRE_PARCELS_FILE)

    print("Terrain window")
    summary["terrain"] = fetch_terrain()

    print("OSM")
    bbox = overpass_bbox()
    summary["osm_highway"] = fetch.fetch_overpass(cfg.OVERPASS_URL, "highway", bbox, cfg.OSM_HIGHWAY_FILE)
    summary["osm_waterway"] = fetch.fetch_overpass(cfg.OVERPASS_URL, "waterway", bbox, cfg.OSM_WATERWAY_FILE)

    out = cfg.SCRATCH / f"download_summary_{cfg.SITE_ID}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        # Keep the headers recorded at the first download; a re-run only re-verifies.
        previous = json.loads(out.read_text())
        for key, value in summary.items():
            old = previous.get(key, {})
            if value.get("status") == "kept":
                assert value.get("sha256") == old.get("sha256"), (key, "checksum changed")
                for field in ("etag", "last_modified", "date", "window", "write_options"):
                    if field in old and field not in value:
                        value[field] = old[field]
                if key == "terrain" and "window" in old:
                    value["sheet_at_download"] = old["sheet"]
    out.write_text(json.dumps(summary, indent=2, default=str) + "\n")
    print(f"\nsummary written to {out.relative_to(cfg.REPO)}")
    print(json.dumps(summary, indent=2, default=str))


if __name__ == "__main__":
    os.chdir(cfg.REPO)
    main()
