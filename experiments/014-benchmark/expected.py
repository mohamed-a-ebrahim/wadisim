"""The expected values of rung 5, written before any run (experiment 014, task C.3).

Writes experiments/014-benchmark/expected.json, the one file the yardstick of
D-061 asks for:

  - tests 4 and 5: "the pair", LISFLOOD-FP 8.0's local inertial solver (`acc`)
    and its first-order full solver (`fv1`) at the test's own cell size, from
    the Zenodo record (CC BY 4.0; data/LICENSES.md rows B2 and B3), with the
    range each judged quantity must lie in;
  - test 4: F of `acc` against `fv1` at 1, 2, 3 and 4 h, and whether water
    reaches an edge in `acc`'s grids;
  - test 2: the lab's reading of the report's figure, from test2-reading.json.

No solver of the lab runs here.

Run from the repo root:
  uv run --project tools python -I experiments/014-benchmark/expected.py
"""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
RAW = REPO / "data" / "raw" / "benchmark-ea2d" / "lisflood-fp-8.0"
WET_M = 0.01


def series(archive: zipfile.ZipFile, name: str) -> np.ndarray:
    """A .stage file: one row a sample, the time and then the depth at each point."""
    rows = [line.split() for line in archive.read(name).decode().splitlines() if line.strip()]
    return np.array(rows, dtype=np.float64)


def grid(archive: zipfile.ZipFile, name: str) -> np.ndarray:
    lines = archive.read(name).decode().split("\n")
    k = 0
    header = {}
    while lines[k].split()[0].lower() in ("ncols", "nrows", "xllcorner", "yllcorner", "cellsize", "nodata_value"):
        key, value = lines[k].split()
        header[key.lower()] = float(value)
        k += 1
    return np.array(" ".join(lines[k:]).split(), dtype=np.float64).reshape(int(header["nrows"]), int(header["ncols"]))


def first_water(table: np.ndarray, point: int) -> float | None:
    wet = np.nonzero(table[:, 1 + point] >= WET_M)[0]
    return float(table[wet[0], 0]) if wet.size else None


def widened(low: float, high: float, share: float, least: float) -> list[float]:
    """A range widened by a share of its nearer end on each side, and by `least` at least."""
    return [low - max(share * low, least), high + max(share * high, least)]


def pair_of(archive: zipfile.ZipFile, acc_name: str, fv1_name: str, points: int) -> tuple[np.ndarray, np.ndarray, list[dict]]:
    acc = series(archive, acc_name)
    fv1 = series(archive, fv1_name)
    rows = []
    for p in range(points):
        rows.append(
            {
                "id": p + 1,
                "peakDepthM": {"acc": float(acc[:, 1 + p].max()), "fv1": float(fv1[:, 1 + p].max())},
                "peakAtSeconds": {"acc": float(acc[acc[:, 1 + p].argmax(), 0]), "fv1": float(fv1[fv1[:, 1 + p].argmax(), 0])},
                "firstWaterSeconds": {"acc": first_water(acc, p), "fv1": first_water(fv1, p)},
                "depthAtTheEndM": {"acc": float(acc[-1, 1 + p]), "fv1": float(fv1[-1, 1 + p])},
            }
        )
    return acc, fv1, rows


def main() -> int:
    out: dict = {
        "what": "experiment 014, task C.3: the expected values of rung 5 (D-061), written and committed before the first run of any test",
        "sources": {
            "pair": "Shaw, J., Kesserwani, G., Neal, J., Bates, P. and Sharifian, M. K., 'LISFLOOD-FP 8.0 simulation results', version 1.1, doi:10.5281/zenodo.4661888, CC BY 4.0: the files ea4.zip and ea5.zip. `acc` is its local inertial solver, `fv1` its first-order full shallow-water solver.",
            "test2": "the lab's own reading of figure 4.5 of Néelz and Pender (2013), report SC120002: test2-reading.json",
        },
        "rules": {
            "firstWater": f"the time of the first sample of a point's series with a depth of {WET_M} m or more, on a series sampled as the source's is",
            "peakDepth": "the largest depth of the sampled series",
            "widening": "a range widened by a percentage is widened by that share of its nearer end",
        },
    }

    # ---- Test 4 ----
    z4 = zipfile.ZipFile(RAW / "ea4.zip")
    acc, fv1, rows = pair_of(z4, "ea4/ea4-5m/acc/ea4.stage", "ea4/ea4-5m/fv1/ea4.stage", 6)
    for row in rows:
        peaks = row["peakDepthM"]
        low, high = min(peaks.values()), max(peaks.values())
        mean = 0.5 * (low + high)
        row["peakDepthPassesInM"] = [low - 0.05 * mean, high + 0.05 * mean]
        firsts = row["firstWaterSeconds"]
        row["firstWaterPassesInSeconds"] = widened(min(firsts.values()), max(firsts.values()), 0.10, 60.0)
        del row["depthAtTheEndM"]
    shape = []
    edges = []
    for hour in (1, 2, 3, 4, 5):
        a = grid(z4, f"ea4/ea4-5m/acc/ea4-{hour:04d}.wd")
        f = grid(z4, f"ea4/ea4-5m/fv1/ea4-{hour:04d}.wd")
        both = int(((a >= WET_M) & (f >= WET_M)).sum())
        either = int(((a >= WET_M) | (f >= WET_M)).sum())
        ring = np.concatenate([a[0, :], a[-1, :], a[:, -1]])
        if hour <= 4:
            F = both / either
            reached = bool((ring > 0).any())
            shape.append(
                {
                    "hours": hour,
                    "accWetCells": int((a >= WET_M).sum()),
                    "fv1WetCells": int((f >= WET_M).sum()),
                    "wetInBoth": both,
                    "wetInEither": either,
                    "FofAccAgainstFv1": F,
                    "theLabPassesAtOrOver": F - 0.05,
                    "waterHasReachedAnEdgeInAcc": reached,
                    "judged": not reached,
                }
            )
            # The full solver's wet cells, for the lab's F: one byte a cell, row 0 the northernmost.
            (REPO / "data" / "processed" / "benchmark-ea2d" / f"test4-fv1-wet-{hour}h.u8").write_bytes((f >= WET_M).astype(np.uint8).tobytes())
        edges.append({"hours": hour, "edgeCellsOfAccWith1cm": int((ring >= WET_M).sum()), "edgeCellsOfAccWithAnyWater": int((ring > 0).sum()), "largestDepthOnAnEdgeM": float(ring.max())})
    mass = [line.split() for line in z4.read("ea4/ea4-5m/acc/ea4.mass").decode().splitlines()[1:] if line.strip()]
    out_flow = [(float(row[0]), float(row[8])) for row in mass]
    first_out = next((t for t, q in out_flow if q > 0), None)
    out["test4"] = {
        "cellSizeM": 5,
        "seriesEverySeconds": 60,
        "files": {"acc": "ea4/ea4-5m/acc/ea4.stage", "fv1": "ea4/ea4-5m/fv1/ea4.stage", "grids": "ea4/ea4-5m/{acc,fv1}/ea4-000H.wd, one an hour"},
        "points": rows,
        "frontShape": {"wetIsM": WET_M, "F": "the area wet in both over the area wet in either", "atHours": shape},
        "zenodosFreeEdges": {
            "note": "Zenodo's test 4 has free outflows on its east, south and north sides (ea4.bci), where the test says closed. The lab runs the test as specified. An hour at which water has reached an edge in `acc`'s grid is reported and not judged.",
            "edgeCellsOfAccByHour": edges,
            "firstSampleWithOutflowInAccSeconds": first_out,
            "outflowAtTheEndInAccM3S": out_flow[-1][1],
            "onThePeaks": "Seen before any run, and not foreseen by the yardstick: in `acc` water starts to leave through the free edges at about 3.1 h, and every point's peak depth comes after that, at 3.97 to 4.12 h. The pair's peaks are of a domain that is losing water; the lab's closed domain keeps it. The peaks are judged as the yardstick says, and this is said with the verdict.",
        },
    }

    # ---- Test 5 ----
    z5 = zipfile.ZipFile(RAW / "ea5.zip")
    acc, fv1, rows = pair_of(z5, "ea5/ea5-50m/acc-cpu/ea5.stage", "ea5/ea5-50m/fv1-cpu/ea5.stage", 7)
    for row in rows:
        peaks = row["peakDepthM"]
        row["peakDepthPassesInM"] = [min(peaks.values()) - 0.20, max(peaks.values()) + 0.20]
        firsts = row["firstWaterSeconds"]
        row["firstWaterPassesInSeconds"] = widened(min(firsts.values()), max(firsts.values()), 0.10, 200.0)
        ends = row["depthAtTheEndM"]
        row["depthAtTheEndPassesInM"] = [min(ends.values()) - 0.20, max(ends.values()) + 0.20]
    out["test5"] = {
        "cellSizeM": 50,
        "seriesEverySeconds": 100,
        "endSeconds": float(acc[-1, 0]),
        "files": {"acc": "ea5/ea5-50m/acc-cpu/ea5.stage", "fv1": "ea5/ea5-50m/fv1-cpu/ea5.stage"},
        "points": rows,
        "largestDepthAnywhereM": {"acc": float(grid(z5, "ea5/ea5-50m/acc-cpu/ea5.max").max()), "fv1": float(grid(z5, "ea5/ea5-50m/fv1-cpu/ea5.max").max())},
        "theRunItself": "reaches 30 h, finite and under its cap; if the guard stops it, it is run again at the next D, both are reported and the second is judged",
    }

    # ---- Test 2 ----
    reading = json.loads((HERE / "test2-reading.json").read_text())
    points = []
    for point in reading["points"]:
        entry = dict(point)
        if point["levelM"] is not None:
            low, high = point["levelM"]
            entry["levelPassesInM"] = [round(low - 0.03 - point["uncertaintyM"], 4), round(high + 0.03 + point["uncertaintyM"], 4)]
        points.append(entry)
    out["test2"] = {
        "reading": {key: reading[key] for key in ("what", "howRead", "wetIs", "judgedPointsRule")},
        "volume": "the volume on the grid at the end is the inflow's volume, 97,200 m3, within a relative 1e-4",
        "inflowVolumeM3": 97200.0,
        "volumeTolerance": 1e-4,
        "levelRule": "at each point that ends wet in the lab's run and has a range: inside the range widened by 3 cm and by the reading's uncertainty on each side",
        "wetOrDryRule": "as the full packages, at every point where they agree among themselves (all but point 10)",
        "pointsThatCanBeJudged": sum(1 for p in reading["points"] if p["id"] != 5),
        "points": points,
    }

    # ---- The backends against the reference ----
    out["backends"] = {
        "tests2and4": {"peakDepthM": 0.005, "depthAtTheEndM": 0.005},
        "test5": {"peakDepthM": 0.02, "depthAtTheEndM": 0.02},
        "firstWater": "within one output interval: 300 s in test 2, 60 s in test 4, 100 s in test 5",
        "test2Volume": 1e-3,
    }
    # ---- What is stated before the runs: the settings and the choices the tests leave open ----
    processed = REPO / "data" / "processed" / "benchmark-ea2d"
    prepared = json.loads((HERE / "results" / "prepare.json").read_text())
    stated: dict = {
        "settings": {
            "theta0": 0.9,
            "D": "by the depth rule: the smallest of 1, 2, 5, 10 or 20 m that is at least 1.25 times the largest depth known before the lab runs the test; the cap is D. Test 2: none known, 1 m. Test 4: 0.54 m in Zenodo's `acc`, 1 m. Test 5: 6.14 m in Zenodo's `acc`, 10 m.",
            "aRunTheGuardStops": "is run again at the next D; both are reported and the second is judged (all three tests)",
            "sensitivity": "each test once more with theta0 = 0.95, on the reference only; it judges nothing",
        },
        "series": "sampled at the first step at or after each multiple of the interval (300 s, 60 s, 100 s), as the source's is; a sample carries its own time",
        "peakDepth": "the largest depth of the sampled series; the largest over every step is reported beside it and judges nothing",
        "speedFromFaces": "the mean of the discharge through a cell's west and east faces and the mean through its north and south faces, each divided by the cell's depth; the speed is the length of that vector; zero where the depth is 1 mm or less. Reported, not judged",
        "outputPoint": "the cell that holds it; a cell owns its west and north edges",
        "backendsPeaks": "from the sampled series of the backend and of the reference, at the same steps",
        "test5BedAgainstZenodo": prepared["tests"]["5"]["bedAgainstZenodo"],
        "test5OneMoreRun": "if a judged quantity of test 5 fails, one more run on Zenodo's own bed (where the archive gives it; the lab's bed elsewhere) is allowed by ruling 10 of the go-ahead: reported beside the verdict, judging nothing",
        "tests": {},
    }
    for test in (2, 4, 5):
        spec = json.loads((processed / f"test{test}.json").read_text())
        stated["tests"][str(test)] = {
            "grid": spec["grid"],
            "manning": spec["manning"],
            "untilSeconds": spec["untilSeconds"],
            "inflow": {key: value for key, value in spec["inflow"].items()},
            "pointCells": [{"id": p["id"], "x": p["x"], "y": p["y"], "row": p["row"], "col": p["col"], "bedM": p["bed"]} for p in spec["points"]],
            "choices": spec["choices"],
        }
    out["statedBeforeTheRuns"] = stated
    (HERE / "expected.json").write_text(json.dumps(out, indent=1) + "\n")

    for test in ("test4", "test5"):
        print(test)
        for row in out[test]["points"]:
            print("  ", json.dumps(row))
    for row in out["test4"]["frontShape"]["atHours"]:
        print("  ", json.dumps(row))
    print("  ", json.dumps(out["test4"]["zenodosFreeEdges"]))
    print("  test 5 largest depth anywhere:", out["test5"]["largestDepthAnywhereM"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
