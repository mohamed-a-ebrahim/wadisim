"""Experiment 015, tasks B.3 and B.4: the candidates of test 5, by water level.

For the unchanged run and each candidate of candidates.json's `test5`: the
water level at the seven points at the peak and at the end, the run's depth
plus the run's own bed at the point, against the levels of LISFLOOD-FP 8.0's
`acc` and `fv1` (their depth plus Zenodo's bed; expected-levels.json), with
first water beside; and how much of the unchanged run's difference from `acc`
the candidate takes away.

"Takes away" is measured on the peak level: 1 less the mean over the seven
points of the size of (run - acc), over the unchanged run's.

The ranges of expected-levels.json are laid beside as a reading. Nothing is
judged: these are diagnostics. No solver runs here.

Run from the repo root:
  uv run --project tools python -I experiments/015-lower-than-its-family/test5.py
"""

from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main() -> int:
    stated = json.loads((HERE / "candidates.json").read_text())
    levels = json.loads((HERE / "expected-levels.json").read_text())
    pair = levels["test5Levels"]["points"]
    carried = levels["carriedFromExperiment014"]["test5"]["points"]
    listed = [{"letter": "unchanged", "name": "t5-equal", "change": "the engine, every switch at its default, the lab's bed and its nine source cells"}] + stated["test5"] + stated.get("test5Walled", [])
    rows = []
    for candidate in listed:
        path = HERE / "results" / f"run-{candidate['name']}.json"
        if not path.exists():
            rows.append({"letter": candidate["letter"], "name": candidate["name"], "change": candidate["change"], "run": "not run"})
            continue
        run = json.loads(path.read_text())
        points = run["points"]
        row: dict = {
            "letter": candidate["letter"],
            "name": candidate["name"],
            "change": candidate["change"],
            "bed": run["options"]["bed"],
            "source": run["options"].get("source", "lab"),
            "reachedTheEnd": run["reachedTheEnd"],
            "finite": run["finite"],
            "stoppedByTheGuard": run["stoppedByTheGuard"],
            "steps": run["steps"],
            "stepsFromToS": [run["numbers"]["smallestStepS"], run["numbers"]["largestStepS"]],
            "limits": run["limits"],
            "largestDepthAnywhereM": run["largestDepthAnywhere"]["value"],
            "cellsWith1cmAtTheEnd": run["cellsWith1cmAtTheEnd"],
            "volumeBalanceM3": run["volumes"]["balance"],
            "bedAtThePointM": [point["bedM"] for point in points],
            "peakDepthM": [point["peakDepthM"] for point in points],
            "peakLevelM": [point["peakLevelM"] for point in points],
            "levelAtTheEndM": [point["levelAtTheEndM"] for point in points],
            "firstWaterSeconds": [point["firstWaterSeconds"] for point in points],
        }
        for name in ("acc", "fv1"):
            row[f"peakLevelLess{name.capitalize()}M"] = [a - b["peakLevelM"][name] for a, b in zip(row["peakLevelM"], pair)]
            row[f"levelAtTheEndLess{name.capitalize()}M"] = [a - b["levelAtTheEndM"][name] for a, b in zip(row["levelAtTheEndM"], pair)]
            row[f"firstWaterLess{name.capitalize()}S"] = [None if a is None else a - b["firstWaterSeconds"][name] for a, b in zip(row["firstWaterSeconds"], carried)]
        inside = lambda value, low_high: low_high[0] <= value <= low_high[1]
        row["besideTheNextYardstick"] = {
            "judges": "nothing",
            "peakLevelsOutsideTheRange": [b["id"] for a, b in zip(row["peakLevelM"], pair) if not inside(a, b["peakLevelPassesInM"])],
            "levelsAtTheEndOutsideTheRange": [b["id"] for a, b in zip(row["levelAtTheEndM"], pair) if not inside(a, b["levelAtTheEndPassesInM"])],
        }
        row["meanSizeOfPeakLevelLessAccM"] = sum(abs(v) for v in row["peakLevelLessAccM"]) / 7
        row["meanPeakLevelLessAccM"] = sum(row["peakLevelLessAccM"]) / 7
        row["meanSizeOfLevelAtTheEndLessAccM"] = sum(abs(v) for v in row["levelAtTheEndLessAccM"]) / 7
        rows.append(row)
    base = next(row for row in rows if row["letter"] == "unchanged")
    for row in rows:
        if "meanSizeOfPeakLevelLessAccM" in row and "meanSizeOfPeakLevelLessAccM" in base:
            row["shareOfTheUnchangedDifferenceFromAccTakenAway"] = 1 - row["meanSizeOfPeakLevelLessAccM"] / base["meanSizeOfPeakLevelLessAccM"]

    out = {
        "what": "experiment 015, tasks B.3 and B.4: the candidates of test 5 by water level, beside the unchanged run and LISFLOOD-FP 8.0's acc and fv1 at 50 m. Diagnostics: nothing is judged",
        "published": [{"id": p["id"], "peakLevelM": p["peakLevelM"], "levelAtTheEndM": p["levelAtTheEndM"], "accLessFv1AtThePeakM": p["peakLevelM"]["acc"] - p["peakLevelM"]["fv1"]} for p in pair],
        "takenAway": "1 less the candidate's mean over the seven points of the size of (run - acc) in peak level, over the unchanged run's",
        "rows": rows,
    }
    (HERE / "results" / "candidates-test5.json").write_text(json.dumps(out, indent=1) + "\n")

    fmt = lambda values, form="{:+6.3f}": " ".join("   n/a" if v is None else form.format(v) for v in values)
    print("published: acc less fv1 at the peak, m: " + fmt([p["peakLevelM"]["acc"] - p["peakLevelM"]["fv1"] for p in pair]) + "   at the end: " + fmt([p["levelAtTheEndM"]["acc"] - p["levelAtTheEndM"]["fv1"] for p in pair]))
    for row in rows:
        print(f"== {row['letter']}: {row['name']}")
        if row.get("run") == "not run":
            print("   not run")
            continue
        print(f"   bed {row['bed']}, source {row['source']}; steps {row['steps']}, from {row['stepsFromToS'][0]:.4f} to {row['stepsFromToS'][1]:.4f} s; end reached {row['reachedTheEnd']}; finite {row['finite']}; largest depth {row['largestDepthAnywhereM']:.3f} m; wet at the end {row['cellsWith1cmAtTheEnd']}; limits {row['limits']}")
        print(f"   peak level less acc, m:   {fmt(row['peakLevelLessAccM'])}   less fv1: {fmt(row['peakLevelLessFv1M'])}")
        print(f"   end level less acc, m:    {fmt(row['levelAtTheEndLessAccM'])}   less fv1: {fmt(row['levelAtTheEndLessFv1M'])}")
        print(f"   first water less acc, s:  {fmt(row['firstWaterLessAccS'], '{:+6.0f}')}")
        y = row["besideTheNextYardstick"]
        print(f"   mean peak level less acc {row['meanPeakLevelLessAccM']:+.3f} m; mean size {row['meanSizeOfPeakLevelLessAccM']:.3f} m: takes away {100 * row.get('shareOfTheUnchangedDifferenceFromAccTakenAway', float('nan')):+.0f} %; at the end mean size {row['meanSizeOfLevelAtTheEndLessAccM']:.3f} m; beside the next yardstick (judging nothing): peaks outside at points {y['peakLevelsOutsideTheRange']}, ends outside at {y['levelsAtTheEndOutsideTheRange']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
