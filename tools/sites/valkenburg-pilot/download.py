"""Download the raw inputs of the first site, valkenburg-pilot, into data/raw/.

What it fetches (docs/steps/step-01-lab-setup.md, task B, and D-022):
  1. The NSGI grid for RDNAPTRANS2018 (PROJ-data GeoTIFF), used to transform OSM.
  2. AHN4 DTM 0.5 m: the box window of the published sheet, read by HTTP range
     requests and saved as a lossless GeoTIFF on the source grid. This file is an
     extract written here, not a published file.
  3. 3DBAG: the four CityJSON tiles of the release that cover the box, unchanged.
  4. OSM: the Overpass responses for highway=* and waterway=*, unchanged.

It also runs the WCS cross-check for the AHN window and writes a summary with every
checksum and HTTP header to .scratch/download_summary.json. data/LICENSES.md is
written from that summary.

data/raw/ is read-only once downloaded: an existing file is never overwritten, and
new files are made read-only.

Run from the repo root:
  uv run --project tools python tools/sites/valkenburg-pilot/download.py
"""

from __future__ import annotations

import gzip
import hashlib
import json
import math
import os
import sys
from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import Window

sys.path.insert(1, str(Path(__file__).resolve().parents[2]))  # tools/: the modules every site shares

import config as cfg  # noqa: E402
import fetch  # noqa: E402
from fetch import USER_AGENT, fetch_file, header, http  # noqa: E402

# --- AHN ------------------------------------------------------------------------


def values_sha256(array: np.ndarray) -> str:
    """Checksum of the decoded values: Float32, little-endian, row-major."""
    return hashlib.sha256(np.ascontiguousarray(array, dtype="<f4").tobytes()).hexdigest()


def fetch_ahn() -> dict:
    result: dict = {"sheet_url": cfg.AHN_SHEET_URL, "path": str(cfg.AHN_FILE.relative_to(cfg.REPO))}
    head_before, _ = http(cfg.AHN_SHEET_URL, method="HEAD")
    result["sheet"] = {
        "etag": header(head_before, "ETag"),
        "last_modified": header(head_before, "Last-Modified"),
        "content_length": int(header(head_before, "Content-Length")),
        "content_md5": header(head_before, "Content-MD5"),
        "head_date": header(head_before, "Date"),
    }
    result["gdal_version"] = rasterio.__gdal_version__
    result["rasterio_version"] = rasterio.__version__

    if cfg.AHN_FILE.exists():
        print(f"  kept   {cfg.AHN_FILE.relative_to(cfg.REPO)}")
        with rasterio.open(cfg.AHN_FILE) as kept:
            data = kept.read(1)
        result["status"] = "kept"
    else:
        # Range reads through GDAL's /vsicurl/. Do not list the directory and do not
        # look for sidecar files: one header read, then only the tiles of the window.
        env = rasterio.Env(
            GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
            CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
            GDAL_HTTP_USERAGENT=USER_AGENT,
            CPL_VSIL_SHOW_NETWORK_STATS="YES",
        )
        with env, rasterio.open(cfg.AHN_SHEET_URL) as sheet:
            transform = sheet.transform
            result["sheet"].update({
                "crs": sheet.crs.to_string(), "width": sheet.width, "height": sheet.height,
                "dtype": sheet.dtypes[0], "nodata": sheet.nodata,
                "cell_size": [transform.a, -transform.e],
                "west": transform.c, "north": transform.f,
                "block_shapes": sheet.block_shapes, "compression": str(sheet.compression),
                "area_or_point": sheet.tags().get("AREA_OR_POINT"),
            })
            assert sheet.crs.to_epsg() == 28992, sheet.crs
            assert transform.a == cfg.CELL_SIZE and transform.e == -cfg.CELL_SIZE
            assert transform.b == 0 and transform.d == 0
            col = (cfg.WEST_E - transform.c) / cfg.CELL_SIZE
            row = (transform.f - cfg.NORTH_N) / cfg.CELL_SIZE
            # The box bounds must fall exactly on cell edges of the sheet.
            assert col == int(col) and row == int(row), (col, row)
            window = Window(int(col), int(row), cfg.NX, cfg.NY)
            assert 0 <= window.col_off and window.col_off + cfg.NX <= sheet.width
            assert 0 <= window.row_off and window.row_off + cfg.NY <= sheet.height
            result["window"] = {"col_off": int(col), "row_off": int(row),
                                "width": cfg.NX, "height": cfg.NY}
            data = sheet.read(1, window=window)
            profile = {
                "driver": "GTiff", "dtype": "float32", "count": 1,
                "width": cfg.NX, "height": cfg.NY, "crs": sheet.crs,
                "transform": sheet.window_transform(window), "nodata": sheet.nodata,
                "compress": "DEFLATE", "predictor": 3, "zlevel": 9,
                "tiled": True, "blockxsize": 512, "blockysize": 512,
            }
        head_after, _ = http(cfg.AHN_SHEET_URL, method="HEAD")
        assert header(head_after, "ETag") == result["sheet"]["etag"], "sheet changed"
        assert data.shape == (cfg.NY, cfg.NX) and data.dtype == np.float32

        cfg.AHN_FILE.parent.mkdir(parents=True, exist_ok=True)
        with rasterio.open(cfg.AHN_FILE, "w", **profile) as out:
            out.write(data, 1)
            out.update_tags(AREA_OR_POINT="Area")
        cfg.AHN_FILE.chmod(0o444)
        result["status"] = "extracted"
        result["write_options"] = "GTiff, Float32, DEFLATE zlevel 9, predictor 3, tiled 512x512"
        print(f"  saved  {cfg.AHN_FILE.relative_to(cfg.REPO)}")

    # Read the file back: the saved values must be the values read from the sheet.
    with rasterio.open(cfg.AHN_FILE) as saved:
        back = saved.read(1)
        bounds = saved.bounds
        assert (bounds.left, bounds.bottom, bounds.right, bounds.top) == (
            cfg.MIN_E, cfg.MIN_N, cfg.MAX_E, cfg.MAX_N), bounds
        nodata = saved.nodata
    assert np.array_equal(back, data)
    valid = back != np.float32(nodata)
    result.update({
        "bytes": cfg.AHN_FILE.stat().st_size,
        "sha256": cfg.sha256_file(cfg.AHN_FILE),
        "values_sha256": values_sha256(back),
        "nodata": nodata,
        "nodata_cells": int((~valid).sum()),
        "min": float(back[valid].min()), "max": float(back[valid].max()),
    })
    return result


def wcs_cross_check() -> dict:
    """One 100 x 100 m WCS request against the same window of the saved extract."""
    e0, n0 = cfg.ORIGIN_E - 50, cfg.ORIGIN_N - 50
    e1, n1 = e0 + 100, n0 + 100
    url = (
        "https://service.pdok.nl/rws/ahn/wcs/v1_0?SERVICE=WCS&VERSION=2.0.1"
        "&REQUEST=GetCoverage&COVERAGEID=dtm_05m&FORMAT=image/tiff"
        f"&SUBSET=x({e0},{e1})&SUBSET=y({n0},{n1})"
    )
    headers, content = http(url)
    probe = cfg.SCRATCH / "wcs_probe_100m.tif"
    probe.parent.mkdir(parents=True, exist_ok=True)
    probe.write_bytes(content)
    with rasterio.open(probe) as wcs:
        wcs_data = wcs.read(1)
        wcs_bounds = tuple(wcs.bounds)
        wcs_nodata = wcs.nodata
    with rasterio.open(cfg.AHN_FILE) as saved:
        col = round((e0 - cfg.WEST_E) / cfg.CELL_SIZE)
        row = round((cfg.NORTH_N - n1) / cfg.CELL_SIZE)
        sheet_data = saved.read(1, window=Window(col, row, 200, 200))
        sheet_nodata = saved.nodata
    assert wcs_data.shape == sheet_data.shape == (200, 200), (wcs_data.shape, sheet_data.shape)
    assert wcs_bounds == (e0, n0, e1, n1), wcs_bounds
    wcs_valid = wcs_data != np.float32(wcs_nodata)
    sheet_valid = sheet_data != np.float32(sheet_nodata)
    both = wcs_valid & sheet_valid
    difference = np.abs(wcs_data[both].astype(np.float64) - sheet_data[both].astype(np.float64))
    return {
        "url": url, "bytes": len(content), "bounds": wcs_bounds,
        "cells": int(wcs_data.size),
        "valid_in_wcs": int(wcs_valid.sum()), "valid_in_sheet": int(sheet_valid.sum()),
        "nodata_pattern_identical": bool(np.array_equal(wcs_valid, sheet_valid)),
        "max_abs_difference_m": float(difference.max()) if difference.size else None,
        "bit_identical": bool(np.array_equal(wcs_data, sheet_data)),
        "wcs_nodata": wcs_nodata, "sheet_nodata": sheet_nodata,
    }


# --- OSM ------------------------------------------------------------------------


def overpass_bbox() -> tuple[float, float, float, float]:
    """South, west, north, east in degrees: the envelope of the four box corners,
    rounded outward to three decimals (roughly 70 to 110 m of margin), so a way
    that only clips a corner of the box is still returned."""
    inverse = cfg.etrs89_to_rd()
    corners = [(cfg.MIN_E, cfg.MIN_N), (cfg.MAX_E, cfg.MIN_N),
               (cfg.MAX_E, cfg.MAX_N), (cfg.MIN_E, cfg.MAX_N)]
    lons, lats = zip(*(inverse.transform(e, n, direction="INVERSE") for e, n in corners))
    down = lambda value: math.floor(value * 1000) / 1000
    up = lambda value: math.ceil(value * 1000) / 1000
    return down(min(lats)), down(min(lons)), up(max(lats)), up(max(lons))


def fetch_overpass(key: str, path: Path) -> dict:
    return fetch.fetch_overpass(cfg.OVERPASS_URL, key, overpass_bbox(), path)


# --- main -----------------------------------------------------------------------


def main() -> None:
    summary: dict = {}

    print("NSGI grid")
    summary["nsgi_grid"] = fetch_file(cfg.NSGI_GRID_URL, cfg.NSGI_GRID_FILE)

    print("AHN4 DTM window")
    summary["ahn"] = fetch_ahn()
    summary["ahn_wcs_cross_check"] = wcs_cross_check()

    print("3DBAG tiles")
    summary["bag3d"] = []
    for tile_id in cfg.BAG3D_TILES:
        entry = fetch_file(cfg.bag3d_tile_url(tile_id), cfg.bag3d_tile_file(tile_id))
        entry["tile_id"] = tile_id
        raw = cfg.bag3d_tile_file(tile_id).read_bytes()
        unpacked = gzip.decompress(raw)
        entry["sha256_uncompressed"] = hashlib.sha256(unpacked).hexdigest()
        entry["bytes_uncompressed"] = len(unpacked)
        entry["version_in_file"] = json.loads(unpacked)["metadata"]["version"]
        summary["bag3d"].append(entry)

    print("OSM")
    summary["osm_highway"] = fetch_overpass("highway", cfg.OSM_HIGHWAY_FILE)
    summary["osm_waterway"] = fetch_overpass("waterway", cfg.OSM_WATERWAY_FILE)

    out = cfg.SCRATCH / "download_summary.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        # Keep the headers recorded at the first download; a re-run only re-verifies.
        previous = json.loads(out.read_text())
        for key, value in summary.items():
            items = value if isinstance(value, list) else [value]
            olds = previous.get(key, [])
            olds = olds if isinstance(olds, list) else [olds]
            for item, old in zip(items, olds):
                if isinstance(item, dict) and item.get("status") == "kept":
                    assert item.get("sha256") == old.get("sha256"), (key, "checksum changed")
                    for field in ("etag", "last_modified", "date", "window", "write_options"):
                        if field in old and field not in item:
                            item[field] = old[field]
                    if key == "ahn" and "window" in old:
                        item["sheet_at_download"] = old["sheet"]
    out.write_text(json.dumps(summary, indent=2, default=str) + "\n")
    print(f"\nsummary written to {out.relative_to(cfg.REPO)}")
    print(json.dumps(summary, indent=2, default=str))


if __name__ == "__main__":
    os.chdir(cfg.REPO)
    main()
