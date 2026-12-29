"""Experiment 015, task B.1: the difference itself, on test 4, up to 3.0 h.

A run of the experiment's copy of the reference's step (by default the
unchanged engine, `t4-equal`) beside LISFLOOD-FP 8.0's `acc` and `fv1` at 5 m,
from Zenodo's ea4.zip (data/LICENSES.md row B2):

  - at the six points, the run's depth less each published solver's at every
    sample up to 3.0 h;
  - on the whole grid at 1, 2 and 3 h: the volume, the wet area, the front's
    reach along the axis, along the two diagonals and along the wall, and the
    mean depth by distance from the inflow in three sectors;
  - the area wet in both over the area wet in either, against each.

It needs the run's kept grids in .scratch/015/ (not committed). No solver runs
here. It judges nothing.

Run from the repo root:
  uv run --project tools python -I experiments/015-lower-than-its-family/difference.py [RUN]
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


def by_sample(table: np.ndarray) -> dict[int, np.ndarray]:
    """A series by the number of its sample: the count of whole minutes in its time."""
    return {int(row[0] // 60): row for row in table}


def reach(depth: np.ndarray, cells: list[tuple[int, int]]) -> float:
    """How far along a line of cells from the inflow the last cell with 1 cm or more lies, in cells."""
    last = -1
    for n, (r, c) in enumerate(cells):
        if 0 <= r < NY and 0 <= c < NX and depth[r, c] >= WET_M:
            last = n
    return float(last + 1)


def main() -> int:
    run = sys.argv[1] if len(sys.argv) > 1 else "t4-equal"
    result = json.loads((HERE / "results" / f"run-{run}.json").read_text())
    z = zipfile.ZipFile(RAW / "ea4.zip")
    published = {name: series(z, f"ea4/ea4-5m/{name}/ea4.stage") for name in ("acc", "fv1")}
    out: dict = {
        "what": "experiment 015, task B.1: a run of the experiment's copy of the reference's step beside LISFLOOD-FP 8.0's acc and fv1 on test 4 at 5 m, up to 3.0 h. It judges nothing",
        "run": run,
        "switchesNotTheEngines": result["options"]["switchesNotTheEngines"],
        "edges": result["options"]["edges"],
    }

    # ---- The six points, every sample up to 3.0 h ----
    times = np.array(result["series"]["times"])
    own = np.array(result["series"]["depthM"])  # points x samples
    lab = {int(t // 60): own[:, n] for n, t in enumerate(times)}
    points = []
    for p in range(6):
        row: dict = {"id": p + 1}
        for name, table in published.items():
            theirs = by_sample(table)
            samples = sorted(n for n in lab if n in theirs and n <= 180)
            diff = np.array([lab[n][p] - theirs[n][1 + p] for n in samples])
            there = np.array([theirs[n][1 + p] for n in samples])
            wet = there >= WET_M
            at = {f"{h}h": {"runM": float(lab[60 * h][p]), "theirsM": float(theirs[60 * h][1 + p]), "runLessTheirsM": float(lab[60 * h][p] - theirs[60 * h][1 + p])} for h in HOURS}
            for value in at.values():
                value["relative"] = value["runLessTheirsM"] / value["theirsM"] if value["theirsM"] > 0 else None
            row[name] = {
                "at": at,
                "largestRunOverTheirsM": float(diff.max()),
                "atSeconds": float(60 * samples[int(diff.argmax())]),
                "largestRunUnderTheirsM": float(diff.min()),
                "underAtSeconds": float(60 * samples[int(diff.argmin())]),
                "meanOverSamplesWhereTheirsIsWetM": float(diff[wet].mean()) if wet.any() else None,
                "meanRelativeWhereTheirsIsWet": float((diff[wet] / there[wet]).mean()) if wet.any() else None,
                # After the first hour of water at the point, when the front has passed.
                "meanRelativeFromOneHourAfterFirstWater": float((diff[wet][60:] / there[wet][60:]).mean()) if wet.sum() > 60 else None,
            }
        points.append(row)
    out["points"] = points

    # ---- The whole grid at 1, 2 and 3 h ----
    # Rows run south from the north edge; the inflow is at the west edge, between rows 199 and 200.
    rows, cols = np.mgrid[0:NY, 0:NX]
    x = (cols + 0.5) * DX
    y = (199.5 - rows) * DX  # north of the axis is positive
    radius = np.hypot(x, y)
    angle = np.degrees(np.arctan2(np.abs(y), x))  # 0 on the axis, 90 along the wall
    sectors = {"axis, within 15 degrees": angle < 15, "diagonal, 30 to 60 degrees": (angle >= 30) & (angle < 60), "wall, over 75 degrees": angle >= 75}
    axis = [(200, c) for c in range(NX)]
    diagonal_south = [(200 + n, n) for n in range(NX)]
    diagonal_north = [(199 - n, n) for n in range(NX)]
    wall_south = [(200 + n, 0) for n in range(NY // 2)]
    grids = []
    for hour in HOURS:
        fields = {
            "run": np.fromfile(KEEP / f"{run}-depth-{hour}h.f64", dtype=np.float64).reshape(NY, NX),
            "acc": grid(z, f"ea4/ea4-5m/acc/ea4-{hour:04d}.wd"),
            "fv1": grid(z, f"ea4/ea4-5m/fv1/ea4-{hour:04d}.wd"),
        }
        entry: dict = {"hours": hour}
        for name, field in fields.items():
            wet = field >= WET_M
            entry[name] = {
                "volumeM3": float(field.sum() * DX * DX),
                "cellsWith1cm": int(wet.sum()),
                "meanDepthOfWetCellsM": float(field[wet].mean()),
                "largestDepthM": float(field.max()),
                "depthAtTheInflowCellM": float(field[200, 0]),
                "reachM": {
                    "alongTheAxis": reach(field, axis) * DX,
                    "alongTheDiagonals": 0.5 * (reach(field, diagonal_south) + reach(field, diagonal_north)) * DX * np.sqrt(2),
                    "alongTheWall": reach(field, wall_south) * DX,
                },
                "volumeBySectorM3": {label: float(field[mask].sum() * DX * DX) for label, mask in sectors.items()},
            }
        for other in ("acc", "fv1"):
            a = fields["run"] >= WET_M
            b = fields[other] >= WET_M
            diff = fields["run"] - fields[other]
            both = a & b
            entry[f"runAgainst{other.capitalize()}"] = {
                "F": float((a & b).sum() / (a | b).sum()),
                "cellsWetInTheRunOnly": int((a & ~b).sum()),
                "cellsWetInTheirsOnly": int((~a & b).sum()),
                "cellsWhereTheRunIsShallowerByOver1mm": int((diff < -0.001).sum()),
                "cellsWhereTheRunIsDeeperByOver1mm": int((diff > 0.001).sum()),
                "volumeWhereTheRunIsShallowerM3": float(-diff[diff < 0].sum() * DX * DX),
                "volumeWhereTheRunIsDeeperM3": float(diff[diff > 0].sum() * DX * DX),
                "meanRelativeDifferenceWhereBothAreWet": float((diff[both] / fields[other][both]).mean()),
            }
            # The mean depth by distance from the inflow, in rings of 50 m, by sector.
            rings = []
            for inner in range(0, 600, 50):
                ring = (radius >= inner) & (radius < inner + 50)
                line: dict = {"fromM": inner, "toM": inner + 50}
                for label, mask in sectors.items():
                    cells = ring & mask
                    if cells.sum() == 0:
                        continue
                    mine = float(fields["run"][cells].mean())
                    theirs = float(fields[other][cells].mean())
                    line[label] = {"runM": mine, "theirsM": theirs, "runLessTheirsM": mine - theirs}
                rings.append(line)
            entry[f"ringsAgainst{other.capitalize()}"] = rings
        grids.append(entry)
    out["grids"] = grids

    (HERE / "results" / f"difference-{run}.json").write_text(json.dumps(out, indent=1) + "\n")

    # ---- A summary to read ----
    print(f"run {run}: switches not the engine's {out['switchesNotTheEngines']}, edges {out['edges']}")
    print("points: run less acc (and less fv1), m, at 1, 2, 3 h; mean relative difference once the front is an hour past")
    for row in points:
        a, f = row["acc"], row["fv1"]
        at = "  ".join(f"{h}h {a['at'][f'{h}h']['runLessTheirsM']:+.4f} ({f['at'][f'{h}h']['runLessTheirsM']:+.4f})" for h in HOURS)
        rel = lambda v: "   n/a" if v is None else f"{100 * v:+.1f} %"
        print(f"  point {row['id']}: {at}   later mean: acc {rel(a['meanRelativeFromOneHourAfterFirstWater'])}, fv1 {rel(f['meanRelativeFromOneHourAfterFirstWater'])}; most over acc {a['largestRunOverTheirsM']:+.4f} at {a['atSeconds']:.0f} s, most under {a['largestRunUnderTheirsM']:+.4f} at {a['underAtSeconds']:.0f} s")
    for entry in grids:
        print(f"at {entry['hours']} h:")
        for name in ("run", "acc", "fv1"):
            e = entry[name]
            r = e["reachM"]
            s = e["volumeBySectorM3"]
            print(f"  {name:>3}: volume {e['volumeM3']:10.1f} m3; wet cells {e['cellsWith1cm']:6d}; mean wet depth {e['meanDepthOfWetCellsM']:.4f} m; largest {e['largestDepthM']:.4f}; inflow cell {e['depthAtTheInflowCellM']:.4f}; reach axis {r['alongTheAxis']:.0f} m, diagonal {r['alongTheDiagonals']:.0f} m, wall {r['alongTheWall']:.0f} m; volume axis/diagonal/wall sectors {' / '.join(f'{v:.0f}' for v in s.values())}")
        for other in ("Acc", "Fv1"):
            e = entry[f"runAgainst{other}"]
            print(f"  against {other.lower()}: F {e['F']:.4f}; wet in the run only {e['cellsWetInTheRunOnly']}, in theirs only {e['cellsWetInTheirsOnly']}; shallower in {e['cellsWhereTheRunIsShallowerByOver1mm']} cells ({e['volumeWhereTheRunIsShallowerM3']:.0f} m3), deeper in {e['cellsWhereTheRunIsDeeperByOver1mm']} ({e['volumeWhereTheRunIsDeeperM3']:.0f} m3); mean relative difference where both are wet {100 * e['meanRelativeDifferenceWhereBothAreWet']:+.1f} %")
        print("  rings against acc: run less acc, mm, by distance; axis | diagonal | wall")
        for line in entry["ringsAgainstAcc"]:
            cells = [f"{1000 * line[label]['runLessTheirsM']:+7.1f} of {1000 * line[label]['theirsM']:6.1f}" if label in line else "       n/a      " for label in sectors]
            if any(label in line and line[label]["theirsM"] + line[label]["runM"] > 0 for label in sectors):
                print(f"    {line['fromM']:3d} to {line['toM']:3d} m: {' | '.join(cells)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
