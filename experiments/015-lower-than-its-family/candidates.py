"""Experiment 015, tasks B.2 and B.4: the candidates of test 4, side by side.

For the unchanged run and each candidate of candidates.json: the depth at the
six points at 3.0 h and at the peak, first water, and F at 1, 2 and 3 h,
against LISFLOOD-FP 8.0's `acc` and `fv1` at 5 m (Zenodo, ea4.zip); the front's
reach along the axis and the diagonals at 3 h; and how much of the unchanged
run's difference from `acc` the candidate takes away.

"Takes away" is measured on the depth at 3.0 h, before the published runs'
water starts to leave, at the five points of the axis: the mean over them of
(run - acc) / acc, for the candidate against the unchanged run.

It needs the kept grids of each run in .scratch/015/. No solver runs here. It
judges nothing.

Run from the repo root:
  uv run --project tools python -I experiments/015-lower-than-its-family/candidates.py
"""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
RAW = REPO / "data" / "raw" / "benchmark-ea2d" / "lisflood-fp-8.0"
KEEP = REPO / ".scratch" / "015"
WET_M = 0.01
NX, NY, DX = 200, 400, 5.0
HOURS = (1, 2, 3)


def series(archive: zipfile.ZipFile, name: str) -> np.ndarray:
    rows = [line.split() for line in archive.read(name).decode().splitlines() if line.strip()]
    return np.array(rows, dtype=np.float64)


def grid(archive: zipfile.ZipFile, name: str) -> np.ndarray:
    lines = archive.read(name).decode().split("\n")
    k = 0
    while lines[k].split()[0].lower() in ("ncols", "nrows", "xllcorner", "yllcorner", "cellsize", "nodata_value"):
        k += 1
    return np.array(" ".join(lines[k:]).split(), dtype=np.float64).reshape(NY, NX)


def first_water(times: np.ndarray, depths: np.ndarray) -> float | None:
    wet = np.nonzero(depths >= WET_M)[0]
    return float(times[wet[0]]) if wet.size else None


def reach(depth: np.ndarray, cells: list[tuple[int, int]]) -> float:
    last = -1
    for n, (r, c) in enumerate(cells):
        if 0 <= r < NY and 0 <= c < NX and depth[r, c] >= WET_M:
            last = n
    return float(last + 1)


def main() -> int:
    stated = json.loads((HERE / "candidates.json").read_text())
    z = zipfile.ZipFile(RAW / "ea4.zip")
    theirs: dict = {}
    for name in ("acc", "fv1"):
        table = series(z, f"ea4/ea4-5m/{name}/ea4.stage")
        at3h = table[np.nonzero(table[:, 0] >= 10800)[0][0]]
        theirs[name] = {
            "depthAt3hM": [float(at3h[1 + p]) for p in range(6)],
            "peakDepthM": [float(table[:, 1 + p].max()) for p in range(6)],
            "firstWaterSeconds": [first_water(table[:, 0], table[:, 1 + p]) for p in range(6)],
            "wet": {hour: grid(z, f"ea4/ea4-5m/{name}/ea4-{hour:04d}.wd") >= WET_M for hour in HOURS},
            "grid3h": grid(z, f"ea4/ea4-5m/{name}/ea4-0003.wd"),
        }
    axis = [(200, c) for c in range(NX)]
    diagonals = [[(200 + n, n) for n in range(NX)], [(199 - n, n) for n in range(NX)]]

    def reaches(field: np.ndarray) -> dict:
        return {"alongTheAxisM": reach(field, axis) * DX, "alongTheDiagonalsM": 0.5 * sum(reach(field, d) for d in diagonals) * DX * float(np.sqrt(2))}

    rows = []
    listed = [{"letter": "unchanged", **stated["unchanged"], "change": "the engine, every switch at its default, closed edges"}] + stated["candidates"]
    for candidate in listed:
        path = HERE / "results" / f"run-{candidate['name']}.json"
        if not path.exists():
            rows.append({"letter": candidate["letter"], "name": candidate["name"], "change": candidate["change"], "run": "not run"})
            continue
        run = json.loads(path.read_text())
        read = candidate.get("read")
        points = run["points"]
        pick = (lambda point, key: point[read][key]) if read else (lambda point, key: point[key])
        row: dict = {
            "letter": candidate["letter"],
            "name": candidate["name"],
            "change": candidate["change"],
            "readAt": read or "the point's own cell",
            "reachedTheEnd": run["reachedTheEnd"],
            "finite": run["finite"],
            "stoppedByTheGuard": run["stoppedByTheGuard"],
            "steps": run["steps"],
            "stepsFromToS": [run["numbers"]["smallestStepS"], run["numbers"]["largestStepS"]],
            "limits": run["limits"],
            "volumeOutM3": run["volumes"]["out"],
            "depthAt3hM": [pick(point, "depthAt3hM") for point in points],
            "peakDepthM": [pick(point, "peakDepthM") for point in points],
            "firstWaterSeconds": [pick(point, "firstWaterSeconds") for point in points],
        }
        for name in ("acc", "fv1"):
            other = theirs[name]
            row[f"at3hLess{name.capitalize()}M"] = [None if a is None else a - b for a, b in zip(row["depthAt3hM"], other["depthAt3hM"])]
            row[f"at3hLess{name.capitalize()}Relative"] = [None if a is None else (a - b) / b for a, b in zip(row["depthAt3hM"], other["depthAt3hM"])]
            row[f"peakLess{name.capitalize()}M"] = [a - b for a, b in zip(row["peakDepthM"], other["peakDepthM"])]
            row[f"firstWaterLess{name.capitalize()}S"] = [None if a is None or b is None else a - b for a, b in zip(row["firstWaterSeconds"], other["firstWaterSeconds"])]
            shape = {}
            for hour in HOURS:
                file = KEEP / f"{candidate['name']}-depth-{hour}h.f64"
                if not file.exists():
                    shape[f"{hour}h"] = None
                    continue
                mine = np.fromfile(file, dtype=np.float64).reshape(NY, NX) >= WET_M
                shape[f"{hour}h"] = float((mine & other["wet"][hour]).sum() / (mine | other["wet"][hour]).sum())
            row[f"FAgainst{name.capitalize()}"] = shape
        file = KEEP / f"{candidate['name']}-depth-3h.f64"
        if file.exists():
            field = np.fromfile(file, dtype=np.float64).reshape(NY, NX)
            row["reachAt3h"] = reaches(field)
            diff = field - theirs["acc"]["grid3h"]
            row["gridAt3hAgainstAcc"] = {
                "volumeElsewhereM3": float(np.abs(diff).sum() * DX * DX / 2),
                "rootMeanSquareOverCellsWetInEitherM": float(np.sqrt((diff[(field >= WET_M) | theirs["acc"]["wet"][3]] ** 2).mean())),
            }
        if all(v is not None for v in row["at3hLessAccRelative"][:5]):
            row["meanRelativeAt3hOnTheAxisAgainstAcc"] = float(np.mean(row["at3hLessAccRelative"][:5]))
            row["meanRelativeAt3hOnTheAxisAgainstFv1"] = float(np.mean(row["at3hLessFv1Relative"][:5]))
        rows.append(row)

    base = next(row for row in rows if row["letter"] == "unchanged")
    for row in rows:
        if "meanRelativeAt3hOnTheAxisAgainstAcc" in row and "meanRelativeAt3hOnTheAxisAgainstAcc" in base:
            row["shareOfTheUnchangedDifferenceFromAccTakenAway"] = 1 - row["meanRelativeAt3hOnTheAxisAgainstAcc"] / base["meanRelativeAt3hOnTheAxisAgainstAcc"]
        if "gridAt3hAgainstAcc" in row and "gridAt3hAgainstAcc" in base:
            row["shareOfTheWaterLyingElsewhereThanAccsTakenAway"] = 1 - row["gridAt3hAgainstAcc"]["volumeElsewhereM3"] / base["gridAt3hAgainstAcc"]["volumeElsewhereM3"]

    out = {
        "what": "experiment 015, tasks B.2 and B.4: the candidates of test 4 beside the unchanged run and LISFLOOD-FP 8.0's acc and fv1 at 5 m. Diagnostics: nothing is judged",
        "published": {name: {key: theirs[name][key] for key in ("depthAt3hM", "peakDepthM", "firstWaterSeconds")} | {"reachAt3h": reaches(theirs[name]["grid3h"])} for name in theirs},
        "takenAway": "1 less the candidate's mean of (run - acc) / acc at 3.0 h over points 1 to 5, over the unchanged run's",
        "waterElsewhere": "half the sum over cells of the size of (run - acc) at 3 h, times the cell's area: the volume that would have to be moved to make the run's grid acc's",
        "rows": rows,
    }
    (HERE / "results" / "candidates-test4.json").write_text(json.dumps(out, indent=1) + "\n")

    fmt = lambda values, scale=1000, form="{:+6.1f}": " ".join("   n/a" if v is None else form.format(scale * v) for v in values)
    print("published: depth at 3.0 h, m:  acc " + " ".join(f"{v:.4f}" for v in theirs["acc"]["depthAt3hM"]) + "   fv1 " + " ".join(f"{v:.4f}" for v in theirs["fv1"]["depthAt3hM"]))
    print("published reach at 3 h: " + json.dumps({name: reaches(theirs[name]["grid3h"]) for name in theirs}))
    for row in rows:
        print(f"== {row['letter']}: {row['name']}")
        if row.get("run") == "not run":
            print("   not run")
            continue
        print(f"   steps {row['steps']}, from {row['stepsFromToS'][0]:.4f} to {row['stepsFromToS'][1]:.4f} s; end reached {row['reachedTheEnd']}; finite {row['finite']}; out {row['volumeOutM3']:.1f} m3; limits {row['limits']}")
        print(f"   at 3.0 h less acc, mm: {fmt(row['at3hLessAccM'])}   relative, %: {fmt(row['at3hLessAccRelative'], 100)}")
        print(f"   at 3.0 h less fv1, mm: {fmt(row['at3hLessFv1M'])}   relative, %: {fmt(row['at3hLessFv1Relative'], 100)}")
        print(f"   peak less acc, mm:     {fmt(row['peakLessAccM'])}   less fv1: {fmt(row['peakLessFv1M'])}")
        print(f"   first water less acc, s: {fmt(row['firstWaterLessAccS'], 1, '{:+6.0f}')}   less fv1: {fmt(row['firstWaterLessFv1S'], 1, '{:+6.0f}')}")
        print(f"   F against acc {row['FAgainstAcc']}  against fv1 {row['FAgainstFv1']}")
        if "reachAt3h" in row:
            print(f"   reach at 3 h: axis {row['reachAt3h']['alongTheAxisM']:.0f} m, diagonals {row['reachAt3h']['alongTheDiagonalsM']:.0f} m; water lying elsewhere than acc's {row['gridAt3hAgainstAcc']['volumeElsewhereM3']:.0f} m3; rms {1000 * row['gridAt3hAgainstAcc']['rootMeanSquareOverCellsWetInEitherM']:.1f} mm")
        if "shareOfTheUnchangedDifferenceFromAccTakenAway" in row:
            print(f"   mean on the axis at 3.0 h against acc {100 * row['meanRelativeAt3hOnTheAxisAgainstAcc']:+.2f} % (fv1 {100 * row['meanRelativeAt3hOnTheAxisAgainstFv1']:+.2f} %): takes away {100 * row['shareOfTheUnchangedDifferenceFromAccTakenAway']:+.0f} % of the unchanged difference; of the water elsewhere {100 * row.get('shareOfTheWaterLyingElsewhereThanAccsTakenAway', float('nan')):+.0f} %")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
