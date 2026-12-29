"""The inputs of tests 2, 4 and 5 as the lab runs them (experiment 014, task C.2).

Reads data/raw/benchmark-ea2d/ and writes data/processed/benchmark-ea2d/:

  README.txt          says that the folder is not a site package
  test2.json, test2-bed.f32
  test4.json, test4-bed.f32
  test5.json, test5-bed.f32, test5-blocked.u8
  test5-zenodo-bed.f32, test5-zenodo-known.u8    the 50 m bed of Zenodo's run,
                      for the one run ruling 10 of the go-ahead allows

and results/prepare.json in this experiment: what was made, the choices, and
how the lab's bed of test 5 differs from Zenodo's.

No solver runs here. The choices the tests leave open are made here and
written into each test's JSON, under "choices", before any run:

  - A terrain file is read as its header says: `xllcorner`, so a value is the
    value of a whole cell.
  - The lab's bed is the mean of the file's cells in each cell of the test's
    grid (the engine's block mean, architecture 8.3), over the file's cells
    that hold a value.
  - Test 5's modelled area is the outline polygon. A cell of the 10 m file is
    outside when its centre is outside the outline (the engine's rule for a
    footprint), and a 50 m cell is blocked when half or more of its 25 cells
    are outside (the engine's rule for a coarser grid).
  - Test 5's 50 m grid is made of whole cells of the 10 m file, placed as near
    to Zenodo's 255 x 225 grid as the file's cells allow. Zenodo's grid starts
    at the outline's corner, which is not on the file's cells.
  - An output point is given the cell that holds it; a point on a cell's west
    or north edge belongs to that cell (architecture 3.1).
  - An inflow is spread evenly over its cells. On an edge the cells are those
    whose centre lies in the stretch (the engine's rule). Test 5's inflow line
    lies inside the grid: its cells are the cells the line passes through that
    are not blocked.

Run from the repo root:
  uv run --project tools python -I experiments/014-benchmark/prepare.py
"""

from __future__ import annotations

import io
import json
import struct
import sys
import zipfile
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Polygon, box

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
RAW = REPO / "data" / "raw" / "benchmark-ea2d"
OUT = REPO / "data" / "processed" / "benchmark-ea2d"
RESULTS = HERE / "results" / "prepare.json"

HEADER_KEYS = ("ncols", "nrows", "xllcorner", "yllcorner", "cellsize", "nodata_value")


def read_ascii_grid(text: str) -> tuple[dict[str, float], np.ndarray]:
    """An ESRI ASCII grid: its header and its values, row 0 the northernmost."""
    lines = text.split("\n")
    header: dict[str, float] = {}
    k = 0
    while lines[k].split() and lines[k].split()[0].lower() in HEADER_KEYS:
        key, value = lines[k].split()
        header[key.lower()] = float(value)
        k += 1
    missing = [key for key in HEADER_KEYS[:5] if key not in header]
    if missing:
        raise ValueError(f"the grid's header lacks {missing}")
    values = np.array(" ".join(lines[k:]).split(), dtype=np.float64)
    rows, cols = int(header["nrows"]), int(header["ncols"])
    if values.size != rows * cols:
        raise ValueError(f"the grid holds {values.size} values, its header says {rows} x {cols}")
    return header, values.reshape(rows, cols)


def block_mean(values: np.ndarray, valid: np.ndarray, factor: int) -> tuple[np.ndarray, np.ndarray]:
    """The mean of the valid values of each block, and the count of valid values in it."""
    rows, cols = values.shape
    if rows % factor or cols % factor:
        raise ValueError("the window is not a whole number of blocks")
    shape = (rows // factor, factor, cols // factor, factor)
    total = np.where(valid, values, 0.0).reshape(shape).sum(axis=(1, 3))
    count = valid.reshape(shape).sum(axis=(1, 3))
    mean = np.divide(total, count, out=np.zeros_like(total), where=count > 0)
    return mean, count


def cell_of(grid: dict, x: float, y: float) -> tuple[int, int]:
    """The cell (row, col) that holds a point; a cell owns its west and north edges."""
    col = int(np.floor((x - grid["westE"]) / grid["cellSize"]))
    row = int(np.floor((grid["northN"] - y) / grid["cellSize"]))
    if not (0 <= col < grid["nx"] and 0 <= row < grid["ny"]):
        raise ValueError(f"the point ({x}, {y}) is outside the grid")
    return row, col


def table_from_csv(text: str) -> dict:
    """Minutes and cubic metres a second, as seconds and cubic metres a second."""
    times, values = [], []
    for line in text.strip().splitlines()[1:]:
        if not line.strip():
            continue
        minutes, flow = line.split(",")[:2]
        times.append(float(minutes) * 60.0)
        values.append(float(flow))
    return {"times": times, "values": values}


def table_integral(table: dict) -> float:
    t, v = table["times"], table["values"]
    return float(sum(0.5 * (v[k] + v[k + 1]) * (t[k + 1] - t[k]) for k in range(len(t) - 1)))


def points_from_csv(text: str) -> list[dict]:
    points = []
    for line in text.strip().splitlines()[1:]:
        if not line.strip():
            continue
        name, x, y = line.split(",")[:3]
        points.append({"id": int(name), "x": float(x), "y": float(y)})
    return points


def shape_points(data: bytes) -> np.ndarray:
    """The vertices of the one record of a polygon or polyline shapefile."""
    length = struct.unpack(">i", data[104:108])[0]
    record = data[108 : 108 + 2 * length]
    parts, count = struct.unpack("<2i", record[36:44])
    if parts != 1:
        raise ValueError("expected a shape of one part")
    start = 44 + 4 * parts
    return np.array(struct.unpack(f"<{2 * count}d", record[start : start + 16 * count])).reshape(-1, 2)


def write(name: str, array: np.ndarray) -> None:
    (OUT / name).write_bytes(array.tobytes())


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "README.txt").write_text(
        "This folder is not a site package. It holds the inputs of tests 2, 4 and 5 of the\n"
        "Environment Agency's 2D benchmark as the lab runs them (rung 5 of the flood's\n"
        "verification ladder, experiment 014). It is written by\n"
        "experiments/014-benchmark/prepare.py from data/raw/benchmark-ea2d/ and read by that\n"
        "experiment only. It has no site.json: nothing that loads a site can take it for one.\n"
        "Sources and licences: data/LICENSES.md, rows B1 to B3.\n"
    )
    outer = zipfile.ZipFile(RAW / "Benchmarking_Model_Data.zip")

    def dataset(test: int) -> zipfile.ZipFile:
        return zipfile.ZipFile(io.BytesIO(outer.read(f"Test{test}_dataset_2010.zip")))

    def member(archive: zipfile.ZipFile, ending: str) -> bytes:
        names = [name for name in archive.namelist() if name.lower().endswith(ending.lower())]
        if len(names) != 1:
            raise ValueError(f"expected one member ending {ending}, found {names}")
        return archive.read(names[0])

    report: dict = {"what": "experiment 014, task C.2: the inputs of tests 2, 4 and 5 as prepared; no solver ran", "tests": {}}

    # ---- Test 2: 2,000 x 2,000 m, 20 m cells, from a 2 m file. ----
    z2 = dataset(2)
    header, fine = read_ascii_grid(member(z2, "test2DEM.asc").decode())
    if header["cellsize"] != 2 or header["xllcorner"] != -200 or header["yllcorner"] != -200:
        raise ValueError("test 2's terrain is not as experiment 012 found it")
    top = header["yllcorner"] + header["nrows"] * header["cellsize"]
    col0 = int(round((0 - header["xllcorner"]) / 2))
    row0 = int(round((top - 2000) / 2))
    window = fine[row0 : row0 + 1000, col0 : col0 + 1000]
    if (window == header.get("nodata_value", -9999)).any():
        raise ValueError("test 2's window holds a cell with no value")
    bed2, _ = block_mean(window, np.ones_like(window, dtype=bool), 10)
    grid2 = {"westE": 0.0, "northN": 2000.0, "cellSize": 20.0, "nx": 100, "ny": 100}
    line2 = shape_points(member(z2, "Test2BC_polyline.shp"))
    points2 = points_from_csv(member(z2, "Test2output.csv").decode())
    for point in points2:
        point["row"], point["col"] = cell_of(grid2, point["x"], point["y"])
        point["bed"] = float(np.float32(bed2[point["row"], point["col"]]))
    inflow2 = table_from_csv(member(z2, "Test2_BC.csv").decode())
    write("test2-bed.f32", bed2.astype("<f4"))
    test2 = {
        "test": 2,
        "grid": grid2,
        "bedFile": "test2-bed.f32",
        "manning": 0.03,
        "untilSeconds": 48 * 3600,
        "sampleSeconds": 300,
        "inflow": {"kind": "edge", "edge": "west", "from": 1900.0, "to": 2000.0, "discharge": inflow2, "volumeM3": table_integral(inflow2)},
        "points": points2,
        "choices": {
            "terrain": f"test2DEM.asc, 1201 x 1201 values of 2 m, read as its header says (xllcorner -200): columns {col0} to {col0 + 999} and rows {row0} to {row0 + 999} are the 2,000 m square; a 20 m cell is the mean of its 100 values. The count of 1201 suggests values at points 2 m apart; read that way the bed would lie 1 m to the south-west, which is under 3 mm of height anywhere.",
            "inflow": f"the line of Test2BC_polyline.shp runs along the west side from y = {line2[:, 1].min():.3f} to {line2[:, 1].max():.3f}: the five cells of the west edge whose centres lie from 1,900 to 2,000 m, the discharge spread evenly over them and added to their depth, as the engine's edge inflow is",
            "points": "each output point is the centre of the cell that holds it",
            "edges": "all closed",
        },
    }
    (OUT / "test2.json").write_text(json.dumps(test2, indent=1) + "\n")
    report["tests"]["2"] = {
        "grid": grid2,
        "bedMinM": float(bed2.min()),
        "bedMaxM": float(bed2.max()),
        "inflowVolumeM3": test2["inflow"]["volumeM3"],
        "points": points2,
    }

    # ---- Test 4: 1,000 x 2,000 m, 5 m cells, flat at 0 m. ----
    z4 = dataset(4)
    grid4 = {"westE": 0.0, "northN": 2000.0, "cellSize": 5.0, "nx": 200, "ny": 400}
    points4 = points_from_csv(member(z4, "Test4output.csv").decode())
    for point in points4:
        point["row"], point["col"] = cell_of(grid4, point["x"], point["y"])
        point["bed"] = 0.0
    inflow4 = table_from_csv(member(z4, "Test4BC.csv").decode())
    write("test4-bed.f32", np.zeros((400, 200), dtype="<f4"))
    test4 = {
        "test": 4,
        "grid": grid4,
        "bedFile": "test4-bed.f32",
        "manning": 0.05,
        "untilSeconds": 5 * 3600,
        "sampleSeconds": 60,
        "gridSeconds": [3600, 7200, 10800, 14400],
        "inflow": {"kind": "edge", "edge": "west", "from": 990.0, "to": 1010.0, "discharge": inflow4, "volumeM3": table_integral(inflow4)},
        "points": points4,
        "choices": {
            "terrain": "flat at 0 m, as the specification says; no file",
            "inflow": "the 20 m in the middle of the west side: the four cells of the west edge whose centres lie from 990 to 1,010 m, the discharge spread evenly over them and added to their depth",
            "points": "each output point lies on the corner of four cells; it is given the cell that holds it by the rule that a cell owns its west and north edges, which is the cell to its south-east",
            "edges": "all closed, as the specification says; Zenodo's runs have free outflows on the east, south and north sides",
            "series": "the specification suggests 20 s; the series is sampled every 60 s, as Zenodo's is",
        },
    }
    (OUT / "test4.json").write_text(json.dumps(test4, indent=1) + "\n")
    report["tests"]["4"] = {"grid": grid4, "inflowVolumeM3": test4["inflow"]["volumeM3"], "points": points4}

    # ---- Test 5: the valley, 50 m cells, from a 10 m file. ----
    z5 = dataset(5)
    header, fine = read_ascii_grid(member(z5, "Test5DEM.asc").decode())
    nodata = header["nodata_value"]
    cell = header["cellsize"]
    top = header["yllcorner"] + header["nrows"] * cell
    zenodo = zipfile.ZipFile(RAW / "lisflood-fp-8.0" / "ea5.zip")
    zh, zmax = read_ascii_grid(zenodo.read("ea5/ea5-50m/acc-cpu/ea5.max").decode())
    _, zmxe = read_ascii_grid(zenodo.read("ea5/ea5-50m/acc-cpu/ea5.mxe").decode())
    znx, zny = int(zh["ncols"]), int(zh["nrows"])
    ztop = zh["yllcorner"] + zny * zh["cellsize"]
    # Whole cells of the file, as near to Zenodo's grid as they allow.
    col0 = int(round((zh["xllcorner"] - header["xllcorner"]) / cell))
    row0 = int(round((top - ztop) / cell))
    factor = 5
    grid5 = {"westE": header["xllcorner"] + col0 * cell, "northN": top - row0 * cell, "cellSize": 50.0, "nx": znx, "ny": zny}
    window = fine[row0 : row0 + zny * factor, col0 : col0 + znx * factor]
    if window.shape != (zny * factor, znx * factor):
        raise ValueError("the window does not fit in test 5's file")
    outline = Polygon(shape_points(member(z5, "Test5ActiveArea_region.shp")))
    xs = grid5["westE"] + (np.arange(znx * factor) + 0.5) * cell
    ys = grid5["northN"] - (np.arange(zny * factor) + 0.5) * cell
    X, Y = np.meshgrid(xs, ys)
    inside = shapely.contains_xy(outline, X, Y) & (window != nodata)
    bed5, count = block_mean(window, window != nodata, factor)
    inside_count = inside.reshape(zny, factor, znx, factor).sum(axis=(1, 3))
    # Blocked when half or more of the 25 cells are outside: 13 or more.
    blocked5 = (2 * (factor * factor - inside_count) >= factor * factor).astype(np.uint8)
    if ((blocked5 == 0) & (count == 0)).any():
        raise ValueError("an open cell of test 5 has no value")
    # A blocked cell's own value does not matter to the engine; it is kept finite.
    lowest_open = float(bed5[blocked5 == 0].min())
    bed5 = np.where(count > 0, bed5, lowest_open)

    points5 = points_from_csv(member(z5, "Test5output.csv").decode())
    for point in points5:
        point["row"], point["col"] = cell_of(grid5, point["x"], point["y"])
        point["bed"] = float(np.float32(bed5[point["row"], point["col"]]))
        point["blocked"] = bool(blocked5[point["row"], point["col"]])
    line5 = LineString(shape_points(member(z5, "Test5BC_polyline.shp")))
    source_cells = []
    left_out = []
    minx, miny, maxx, maxy = line5.bounds
    for row in range(zny):
        for col in range(znx):
            x0 = grid5["westE"] + col * 50.0
            y1 = grid5["northN"] - row * 50.0
            if x0 > maxx or x0 + 50 < minx or y1 < miny or y1 - 50 > maxy:
                continue
            inside_length = line5.intersection(box(x0, y1 - 50.0, x0 + 50.0, y1)).length
            if inside_length <= 0:
                continue
            entry = {"row": row, "col": col, "e": x0 + 25.0, "n": y1 - 25.0, "lineMetres": round(inside_length, 3), "bed": float(np.float32(bed5[row, col]))}
            (left_out if blocked5[row, col] else source_cells).append(entry)
    inflow5 = table_from_csv(member(z5, "Test5BC.csv").decode())
    write("test5-bed.f32", bed5.astype("<f4"))
    write("test5-blocked.u8", blocked5)
    test5 = {
        "test": 5,
        "grid": grid5,
        "bedFile": "test5-bed.f32",
        "blockedFile": "test5-blocked.u8",
        "manning": 0.04,
        "untilSeconds": 30 * 3600,
        "sampleSeconds": 100,
        "inflow": {"kind": "source", "cells": source_cells, "discharge": inflow5, "volumeM3": table_integral(inflow5)},
        "points": points5,
        "choices": {
            "terrain": f"Test5DEM.asc, 1378 x 1224 values of 10 m, read as its header says: columns {col0} to {col0 + znx * factor - 1} and rows {row0} to {row0 + zny * factor - 1}; a 50 m cell is the mean of its 25 values. The grid's north-west corner is at E {grid5['westE']}, N {grid5['northN']}; Zenodo's is at E {zh['xllcorner']}, N {ztop}, which is not on the file's cells: the lab's grid lies {grid5['westE'] - zh['xllcorner']:.3f} m east and {grid5['northN'] - ztop:.3f} m north of it.",
            "modelledArea": "the outline of Test5ActiveArea_region.shp: a 10 m cell is outside when its centre is outside the outline, and a 50 m cell is blocked when 13 or more of its 25 cells are outside",
            "inflow": f"the line of Test5BC_polyline.shp, {line5.length:.1f} m long, inside the grid: the {len(source_cells)} cells it passes through that are not blocked, the discharge spread evenly over them (ADR-004 amendment 3). {len(left_out)} cells it passes through are blocked and get nothing.",
            "points": "each output point is given the cell that holds it",
            "edges": "all closed: the grid's edges and the blocked cells",
            "series": "the specification suggests 60 s; the series is sampled every 100 s, as Zenodo's is",
        },
    }
    (OUT / "test5.json").write_text(json.dumps(test5, indent=1) + "\n")

    # Zenodo's bed, where its `acc` run at 50 m was ever wet: the largest water
    # level less the largest depth. Elsewhere the archive does not give it.
    known = zmax > 0
    zbed = np.where(known, zmxe - zmax, 0.0)
    difference = (bed5 - zbed)[known & (blocked5 == 0)]
    known_blocked = int((known & (blocked5 == 1)).sum())
    write("test5-zenodo-bed.f32", np.where(known, zbed, bed5).astype("<f4"))
    write("test5-zenodo-known.u8", known.astype(np.uint8))
    at_points = []
    for point in points5:
        r, c = point["row"], point["col"]
        at_points.append(
            {
                "id": point["id"],
                "row": r,
                "col": c,
                "labBedM": point["bed"],
                "zenodoBedM": round(float(zbed[r, c]), 3) if known[r, c] else None,
                "labLessZenodoM": round(float(bed5[r, c] - zbed[r, c]), 3) if known[r, c] else None,
            }
        )
    open_cells = int((blocked5 == 0).sum())
    report["tests"]["5"] = {
        "grid": grid5,
        "zenodoGrid": {"westE": zh["xllcorner"], "northN": ztop, "cellSize": zh["cellsize"], "nx": znx, "ny": zny},
        "labGridLiesEastOfZenodoM": grid5["westE"] - zh["xllcorner"],
        "labGridLiesNorthOfZenodoM": grid5["northN"] - ztop,
        "openCells": open_cells,
        "openAreaKm2": open_cells * 2500 / 1e6,
        "outlineAreaKm2": outline.area / 1e6,
        "specifiedAreaKm2": 19.02,
        "bedOfOpenCellsMinM": float(bed5[blocked5 == 0].min()),
        "bedOfOpenCellsMaxM": float(bed5[blocked5 == 0].max()),
        "inflowVolumeM3": test5["inflow"]["volumeM3"],
        "inflowLineMetres": line5.length,
        "sourceCells": source_cells,
        "cellsOfTheLineThatAreBlocked": left_out,
        "points": points5,
        "bedAgainstZenodo": {
            "how": "Zenodo's archive of test 5 holds no terrain file. Its bed is recovered where its `acc` run at 50 m was ever wet, as the largest water level (ea5.mxe) less the largest depth (ea5.max), both printed to a millimetre. The lab's cell (row, column) is compared with Zenodo's cell of the same row and column; the two grids lie 0.16 m and 2.44 m apart.",
            "cellsZenodoWasEverWet": int(known.sum()),
            "ofThemBlockedInTheLabsGrid": known_blocked,
            "cellsCompared": int(difference.size),
            "labLessZenodoM": {
                "largest": float(difference.max()),
                "smallest": float(difference.min()),
                "largestSize": float(np.abs(difference).max()),
                "mean": float(difference.mean()),
                "meanSize": float(np.abs(difference).mean()),
                "median": float(np.median(difference)),
                "percentile95OfSize": float(np.percentile(np.abs(difference), 95)),
                "cellsOver10cm": int((np.abs(difference) > 0.1).sum()),
                "cellsOver50cm": int((np.abs(difference) > 0.5).sum()),
                "cellsOver1m": int((np.abs(difference) > 1.0).sum()),
            },
            "atTheSevenPoints": at_points,
        },
    }
    RESULTS.parent.mkdir(parents=True, exist_ok=True)
    RESULTS.write_text(json.dumps(report, indent=1) + "\n")

    for test in ("2", "4", "5"):
        print(f"test {test}: grid {report['tests'][test]['grid']}, inflow volume {report['tests'][test]['inflowVolumeM3']} m3")
    five = report["tests"]["5"]
    print(f"test 5: {five['openCells']} open cells, {five['openAreaKm2']} km2 (outline {five['outlineAreaKm2']:.3f}, specified 19.02)")
    print(f"test 5: source cells {[(c['row'], c['col'], c['lineMetres']) for c in source_cells]}; blocked on the line {[(c['row'], c['col'], c['lineMetres']) for c in left_out]}")
    print(f"test 5: bed against Zenodo's: {json.dumps(five['bedAgainstZenodo']['labLessZenodoM'])}")
    for row in at_points:
        print(f"  point {row}")
    print(f"test 5 points: {[(p['id'], p['row'], p['col'], p['blocked']) for p in points5]}")
    print(f"test 2 points: {[(p['id'], p['row'], p['col'], round(p['bed'], 3)) for p in points2]}")
    print(f"test 4 points: {[(p['id'], p['row'], p['col']) for p in points4]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
