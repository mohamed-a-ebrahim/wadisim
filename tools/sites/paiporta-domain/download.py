"""Download the raw inputs of the second site's event domain, paiporta-domain, into data/raw/.

The same three sources as paiporta-pilot over the larger box (the brief of the test
of extent, ruling 1: up to 300 MB in all):
  1. The Spanish Cadastre's INSPIRE files of each municipality whose territory
     reaches the box (config.MUNICIPALITIES): buildings with their parts, and
     parcels. Kept unchanged; a file already in data/raw/ (Paiporta's) is kept.
  2. The regional 1 m terrain model of 2015: the box window of the same sheet,
     read by the start of each strip (strips.py) in multi-range requests, and
     saved as a lossless GeoTIFF on the source grid, as paiporta-pilot's window
     was. This file is an extract written here, not a published file. The read is
     refused when its planned bytes pass config.TERRAIN_READ_LIMIT_BYTES. The
     extract is checked against paiporta-pilot's window, which GDAL wrote from
     whole strips: the pilot box inside it must be the same to the bit.
  3. OpenStreetMap: the Overpass responses for highway=* and waterway=*, unchanged.

It writes a summary with every checksum, size and HTTP header to
.scratch/download_summary_paiporta-domain.json. data/LICENSES.md is written
from that summary, before the pipeline uses any of the files.

data/raw/ is read-only once downloaded: an existing file is never overwritten, and
new files are made read-only.

Run from the repo root:
  uv run --project tools python -I tools/sites/paiporta-domain/download.py
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import struct
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
import rasterio
from affine import Affine

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1])]  # this site's files, then tools/: what every site shares

import config as cfg  # noqa: E402
import fetch  # noqa: E402
import strips  # noqa: E402
from fetch import USER_AGENT, header, http  # noqa: E402

NODATA = -9999.0


def values_sha256(array: np.ndarray) -> str:
    """Checksum of the decoded values: Float32, little-endian, row-major."""
    return hashlib.sha256(np.ascontiguousarray(array, dtype="<f4").tobytes()).hexdigest()


# --- the Cadastre -----------------------------------------------------------------


def fetch_cadastre(url: str, path: Path) -> dict:
    entry = fetch.fetch_file(url, path)
    with zipfile.ZipFile(path) as archive:
        entry["members"] = [
            {"name": info.filename, "bytes": info.file_size,
             "modified": "%04d-%02d-%02d" % info.date_time[:3],
             "sha256": hashlib.sha256(archive.read(info.filename)).hexdigest()}
            for info in archive.infolist()]
    return entry


# --- the terrain ------------------------------------------------------------------


class Counter:
    """Every byte of the terrain's responses, bodies and multipart framing alike."""

    def __init__(self) -> None:
        self.bytes = 0
        self.requests = 0


def ranged(url: str, ranges: list[tuple[int, int]], counter: Counter) -> dict[int, bytes]:
    """One request for several byte ranges (inclusive), the bodies by first byte."""
    spec = ",".join(f"{first}-{last}" for first, last in ranges)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Range": f"bytes={spec}"})
    delay = 5.0
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=300) as response:  # noqa: S310
                kind = response.headers.get("Content-Type", "")
                body = response.read()
                assert response.status == 206, response.status
                break
        except urllib.error.HTTPError as error:
            if error.code not in (429, 502, 503, 504) or attempt == 5:
                raise
            time.sleep(delay)
            delay *= 2
    counter.bytes += len(body)
    counter.requests += 1
    if len(ranges) == 1:
        assert not kind.startswith("multipart/"), kind
        assert len(body) == ranges[0][1] - ranges[0][0] + 1
        return {ranges[0][0]: body}
    boundary = re.search(r"boundary=([^;\s]+)", kind).group(1).encode()
    out: dict[int, bytes] = {}
    for piece in body.split(b"--" + boundary)[1:-1]:
        head, _, content = piece.partition(b"\r\n\r\n")
        found = re.search(rb"bytes (\d+)-(\d+)/", head)
        first, last = int(found.group(1)), int(found.group(2))
        content = content[:-2] if content.endswith(b"\r\n") else content
        assert len(content) == last - first + 1, (first, last, len(content))
        out[first] = content
    assert sorted(out) == sorted(first for first, _ in ranges), "a range is missing from the answer"
    return out


TIFF_TYPES = {3: ("H", 2), 4: ("I", 4), 12: ("d", 8), 16: ("Q", 8)}


def read_ifd(url: str, size: int, counter: Counter) -> dict:
    """The sheet's first IFD and its arrays: classic TIFF, little-endian. The
    sheet keeps them at its end (experiment 025's probe), so the end is read."""
    head = ranged(url, [(0, 7)], counter)[0]
    assert head[:4] == b"II*\0", head
    ifd_at = struct.unpack("<I", head[4:8])[0]
    tail = ranged(url, [(ifd_at, size - 1)], counter)[ifd_at]

    def at(offset: int, length: int) -> bytes:
        assert ifd_at <= offset and offset + length <= size
        return tail[offset - ifd_at: offset - ifd_at + length]

    count = struct.unpack("<H", at(ifd_at, 2))[0]
    tags: dict[int, tuple] = {}
    for i in range(count):
        tag, kind, n, value = struct.unpack("<HHII", at(ifd_at + 2 + 12 * i, 12))
        if kind not in TIFF_TYPES:
            continue
        code, width = TIFF_TYPES[kind]
        if n * width <= 4:
            raw = struct.pack("<I", value)[: n * width]
        else:
            raw = at(value, n * width)
        tags[tag] = struct.unpack("<" + code * n, raw)
    return {"ifd_at": ifd_at, "tail_bytes": len(tail), "tags": tags}


def fetch_terrain() -> dict:
    url = cfg.TERRAIN_SHEET_URL
    result: dict = {"sheet_url": url, "path": str(cfg.TERRAIN_FILE.relative_to(cfg.REPO))}
    head_before, _ = http(url, method="HEAD")
    size = int(header(head_before, "Content-Length"))
    result["sheet"] = {
        "etag": header(head_before, "ETag"),
        "last_modified": header(head_before, "Last-Modified"),
        "content_length": size,
        "accept_ranges": header(head_before, "Accept-Ranges"),
        "head_date": header(head_before, "Date"),
    }
    if cfg.TERRAIN_FILE.exists():
        print(f"  kept   {cfg.TERRAIN_FILE.relative_to(cfg.REPO)}")
        result["status"] = "kept"
    else:
        counter = Counter()
        ifd = read_ifd(url, size, counter)
        tags = ifd["tags"]
        width, height = tags[256][0], tags[257][0]
        # What strips.py and this read assume of the sheet, checked on its header.
        assert tags[258] == (32,) and tags[259] == (5,) and tags[277] == (1,), "Float32, LZW, one band"
        assert tags[278] == (1,) and tags.get(284, (1,)) == (1,), "one row a strip"
        assert tags.get(317, (1,)) == (1,), "no predictor"
        assert tags[339] == (3,), "floating point"
        scale, tie = tags[33550], tags[33922]
        assert scale[:2] == (cfg.CELL_SIZE, cfg.CELL_SIZE), scale
        # The sheet is registered to points: its tie point is the centre of its
        # first cell (paiporta-pilot's download read 713110.5, 4376099.5). Cells
        # have whole-metre edges half a cell to the west and north of the points.
        west, north = tie[3] - cfg.CELL_SIZE / 2, tie[4] + cfg.CELL_SIZE / 2
        col0 = (cfg.WEST_E - west) / cfg.CELL_SIZE
        row0 = (north - cfg.NORTH_N) / cfg.CELL_SIZE
        assert col0 == int(col0) and row0 == int(row0), (col0, row0)
        col0, row0 = int(col0), int(row0)
        assert 0 <= col0 and col0 + cfg.NX <= width and 0 <= row0 and row0 + cfg.NY <= height
        offsets, counts = tags[273], tags[279]
        assert len(offsets) == height and len(counts) == height
        wanted = (col0 + cfg.NX) * 4  # bytes of a row up to the box's east edge
        whole = sum(counts[row0:row0 + cfg.NY])
        # A first guess of each strip's prefix; a row whose guess is short is
        # read again with more (measured on nine rows: 39,493 to 40,566 bytes).
        guess = 42_000
        planned = sum(min(guess, counts[row]) for row in range(row0, row0 + cfg.NY))
        result["sheet"].update({
            "width": width, "height": height, "tie_point_as_written": list(tie[3:5]),
            "cell_size": list(scale[:2]), "strip_table_at": ifd["ifd_at"],
            "strip_table_bytes": ifd["tail_bytes"],
        })
        result["window"] = {"col_off": col0, "row_off": row0, "width": cfg.NX, "height": cfg.NY,
                            "whole_strips_bytes": int(whole), "planned_prefix_bytes": int(planned),
                            "prefix_wanted_bytes_per_row": wanted}
        print(f"  the window's whole strips are {whole} bytes; the planned prefixes {planned}")
        if planned > cfg.TERRAIN_READ_LIMIT_BYTES:
            raise SystemExit(f"refused: {planned} bytes planned is over {cfg.TERRAIN_READ_LIMIT_BYTES}")

        data = np.empty((cfg.NY, cfg.NX), dtype="<f4")
        used = np.zeros(cfg.NY, dtype=np.int64)
        prefixes: dict[int, bytes] = {}
        rows = list(range(row0, row0 + cfg.NY))
        batch = 100
        started = time.time()
        pending = rows
        rounds = 0
        while pending:
            rounds += 1
            assert rounds <= 6, "a row's prefix keeps falling short"
            short: list[int] = []
            for start in range(0, len(pending), batch):
                chunk = pending[start:start + batch]
                ranges = []
                for row in chunk:
                    have = len(prefixes.get(row, b""))
                    want = min(counts[row], guess if have == 0 else have + 8_000)
                    ranges.append((offsets[row] + have, offsets[row] + want - 1))
                got = ranged(url, ranges, counter)
                for row, (first, _) in zip(chunk, ranges):
                    prefixes[row] = prefixes.get(row, b"") + got[first]
                    try:
                        values, n = strips.decode_prefix(prefixes[row], wanted)
                    except strips.ShortInput:
                        assert len(prefixes[row]) < counts[row], f"row {row} is short with its whole strip"
                        short.append(row)
                        continue
                    data[row - row0] = np.frombuffer(values, dtype="<f4")[col0:col0 + cfg.NX]
                    used[row - row0] = n
                    prefixes[row] = b""  # done; keep memory low
                done = rows.index(chunk[-1]) + 1
                print(f"  rows {done}/{cfg.NY}  {counter.bytes / 1e6:.1f} MB  {time.time() - started:.0f} s", flush=True)
            pending = short
        result["window"].update({
            "requests": counter.requests, "bytes_received": counter.bytes,
            "rounds": rounds, "seconds": round(time.time() - started, 1),
            "prefix_bytes_used_min": int(used.min()), "prefix_bytes_used_max": int(used.max()),
            "prefix_bytes_used_sum": int(used.sum()),
        })
        head_after, _ = http(url, method="HEAD")
        assert header(head_after, "Last-Modified") == result["sheet"]["last_modified"], "sheet changed"

        profile = {
            "driver": "GTiff", "dtype": "float32", "count": 1,
            "width": cfg.NX, "height": cfg.NY, "crs": "EPSG:25830",
            "transform": Affine(cfg.CELL_SIZE, 0, cfg.WEST_E, 0, -cfg.CELL_SIZE, cfg.NORTH_N),
            "nodata": NODATA,
            "compress": "DEFLATE", "predictor": 3, "zlevel": 9,
            "tiled": True, "blockxsize": 512, "blockysize": 512,
        }
        cfg.TERRAIN_FILE.parent.mkdir(parents=True, exist_ok=True)
        with rasterio.open(cfg.TERRAIN_FILE, "w", **profile) as out:
            out.write(data, 1)
            out.update_tags(AREA_OR_POINT="Area", SOURCE_AREA_OR_POINT="Point")
        cfg.TERRAIN_FILE.chmod(0o444)
        result["status"] = "extracted"
        result["write_options"] = "GTiff, Float32, DEFLATE zlevel 9, predictor 3, tiled 512x512"
        result["read"] = ("By the start of each strip (tools/sites/paiporta-domain/strips.py): "
                          "multi-range requests of 100 rows, LZW decoded by this site's own "
                          "decoder up to the box's east edge")
        print(f"  saved  {cfg.TERRAIN_FILE.relative_to(cfg.REPO)}")

    with rasterio.open(cfg.TERRAIN_FILE) as saved:
        back = saved.read(1)
        bounds = saved.bounds
        assert (bounds.left, bounds.bottom, bounds.right, bounds.top) == cfg.BOX, bounds
    valid = back != np.float32(NODATA)
    result.update({
        "bytes": cfg.TERRAIN_FILE.stat().st_size,
        "sha256": fetch.sha256_file(cfg.TERRAIN_FILE),
        "values_sha256": values_sha256(back),
        "nodata": NODATA,
        "nodata_cells": int((~valid).sum()),
        "min": float(back[valid].min()), "max": float(back[valid].max()),
    })

    # The check: paiporta-pilot's window, written by GDAL from whole strips, is the
    # same to the bit as the pilot box inside this extract.
    with rasterio.open(cfg.PILOT_TERRAIN_FILE) as pilot:
        pilot_values = pilot.read(1)
    min_e, min_n, max_e, max_n = cfg.PILOT_BOX
    r0, c0 = round(cfg.NORTH_N - max_n), round(min_e - cfg.WEST_E)
    inside = back[r0:r0 + pilot_values.shape[0], c0:c0 + pilot_values.shape[1]]
    result["pilot_window_check"] = {
        "pilot_file": str(cfg.PILOT_TERRAIN_FILE.relative_to(cfg.REPO)),
        "cells": int(pilot_values.size),
        "bit_identical": bool(np.array_equal(inside.view("<u4"), pilot_values.view("<u4"))),
    }
    assert result["pilot_window_check"]["bit_identical"], "the extract differs from the pilot's window"
    return result


# --- OSM --------------------------------------------------------------------------


def overpass_bbox() -> tuple[float, float, float, float]:
    """South, west, north, east in degrees: the envelope of the four box corners,
    rounded outward to three decimals, as for paiporta-pilot."""
    transformer = cfg.etrs89_to_frame()
    corners = [(cfg.MIN_E, cfg.MIN_N), (cfg.MAX_E, cfg.MIN_N),
               (cfg.MAX_E, cfg.MAX_N), (cfg.MIN_E, cfg.MAX_N)]
    lons, lats = zip(*(transformer.transform(e, n, direction="INVERSE") for e, n in corners))
    down = lambda value: math.floor(value * 1000) / 1000
    up = lambda value: math.ceil(value * 1000) / 1000
    return down(min(lats)), down(min(lons)), up(max(lats)), up(max(lons))


# --- main -------------------------------------------------------------------------


def main() -> None:
    out = cfg.SCRATCH / f"download_summary_{cfg.SITE_ID}.json"
    summary: dict = json.loads(out.read_text()) if out.exists() else {}
    only = set(sys.argv[1:])  # cadastre, terrain, osm; all when none is named

    if not only or "cadastre" in only:
        for code, name in cfg.MUNICIPALITIES:
            print(f"Cadastre: {code} {name}")
            summary[f"cadastre_buildings_{code}"] = fetch_cadastre(
                cfg.cadastre_buildings_url(code, name), cfg.cadastre_buildings_file(code))
            summary[f"cadastre_parcels_{code}"] = fetch_cadastre(
                cfg.cadastre_parcels_url(code, name), cfg.cadastre_parcels_file(code))
    if not only or "terrain" in only:
        print("Terrain window")
        kept = summary.get("terrain", {})
        summary["terrain"] = fetch_terrain()
        if summary["terrain"]["status"] == "kept":
            for field in ("window", "write_options", "read", "status_at_download"):
                if field in kept:
                    summary["terrain"][field] = kept[field]
            summary["terrain"]["sheet_at_download"] = kept.get("sheet")
    if not only or "osm" in only:
        print("OSM")
        bbox = overpass_bbox()
        summary["osm_highway"] = fetch.fetch_overpass(cfg.OVERPASS_URL, "highway", bbox, cfg.OSM_HIGHWAY_FILE)
        summary["osm_waterway"] = fetch.fetch_overpass(cfg.OVERPASS_URL, "waterway", bbox, cfg.OSM_WATERWAY_FILE)

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(summary, indent=2, default=str) + "\n")
    print(f"\nsummary written to {out.relative_to(cfg.REPO)}")


if __name__ == "__main__":
    os.chdir(cfg.REPO)
    main()
