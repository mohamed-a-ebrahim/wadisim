"""Experiment 016: the expected values of rung 5 for its second run (D-061, D-063, D-064).

Writes experiments/016-amended-friction/expected.json. Nothing is read from a
run of the lab: the file is made from experiment 014's expected.json (D-061),
carried whole and unchanged, and from experiment 015's expected-levels.json
(D-063: test 5's peak and end as water levels), with one correction fixed by
direction before the run (D-064, ruling 3 at the stop of step 3 session 6):

  a point that ends with under 1 cm in the engine and in both published runs
  passes its end as "dry in all"; its end is not judged by a level. Every
  other end is judged by level.

Tests 2 and 4, first water in test 5, the run itself, theta_0 and the
backends' tolerances are D-061's, as experiment 014's file has them.

Run from the repo root:
  uv run --project tools python -I experiments/016-amended-friction/expected.py
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
E014 = HERE.parent / "014-benchmark" / "expected.json"
E015 = HERE.parent / "015-lower-than-its-family" / "expected-levels.json"
DRY_UNDER_M = 0.01


def main() -> int:
    raw014 = E014.read_bytes()
    raw015 = E015.read_bytes()
    expected = json.loads(raw014)
    levels = {row["id"]: row for row in json.loads(raw015)["test5Levels"]["points"]}
    points = []
    for point in expected["test5"]["points"]:
        level = levels[point["id"]]
        ends = point["depthAtTheEndM"]
        points.append(
            {
                "id": point["id"],
                "zenodoBedM": level["zenodoBedM"],
                "labBedM": level["labBedM"],
                "peakLevelM": level["peakLevelM"],
                "peakLevelPassesInM": level["peakLevelPassesInM"],
                "firstWaterSeconds": point["firstWaterSeconds"],
                "firstWaterPassesInSeconds": point["firstWaterPassesInSeconds"],
                "depthAtTheEndM": ends,
                "levelAtTheEndM": level["levelAtTheEndM"],
                "levelAtTheEndPassesInM": level["levelAtTheEndPassesInM"],
                "bothPublishedRunsEndUnder1cm": all(depth < DRY_UNDER_M for depth in ends.values()),
                # Reported beside, judging nothing (D-063).
                "depthsReportedBeside": {"peakDepthM": point["peakDepthM"], "depthAtTheEndM": ends},
            }
        )
    out = {
        "what": "experiment 016: the expected values of rung 5 for its second run, with ADR-004 amendment 4 built. Written before the run, from experiment 014's and 015's files and direction's ruling 3; no run of the lab is read",
        "yardstick": "D-061, with D-063's correction (test 5's peak and end as water levels: the engine's depth plus the engine's bed at the point, against the pair's depth plus Zenodo's bed, the pair's range widened by 0.20 m) and D-064's (the end of a point that is dry in all)",
        "ruling3": {
            "rule": "a point that ends with under 1 cm in the engine and in both published runs passes its end as dry in all, and its end is not judged by a level. Every other end is judged by level",
            "dryUnderM": DRY_UNDER_M,
            "pointsWhereBothPublishedRunsEndUnder1cm": [row["id"] for row in points if row["bothPublishedRunsEndUnder1cm"]],
            "howItIsApplied": "at such a point: the engine's end under 1 cm passes as dry in all; an engine's end of 1 cm or more is judged by its level against the range. At every other point the end is judged by its level, whatever the engine's depth",
        },
        "settings": {"theta0": 0.9, "sensitivity": "each test once more with theta0 = 0.95, on the reference; it judges nothing", "test5Bed": "the engine's own: the mean of the 10 m file's cells (D-064, ruling 2)", "test5Source": "the specification's line: the nine cells (ruling 4)", "D": expected["statedBeforeTheRuns"]["settings"]["D"]},
        "beside": "test 5 once more as the published run was set up, on Zenodo's bed where its results give it with every cell it never wetted closed (experiment 015's all-at-once run). It judges nothing (ruling 2)",
        "test5": {"points": points, "theRunItself": expected["test5"]["theRunItself"]},
        "carried": {
            "experiment014": {"file": "experiments/014-benchmark/expected.json", "sha256": hashlib.sha256(raw014).hexdigest(), "use": "tests 2 and 4, the backends' tolerances and every rule not named above are read from that file as it is"},
            "experiment015": {"file": "experiments/015-lower-than-its-family/expected-levels.json", "sha256": hashlib.sha256(raw015).hexdigest()},
        },
    }
    (HERE / "expected.json").write_text(json.dumps(out, indent=1) + "\n")
    for row in points:
        print(f"point {row['id']}: peak level in {row['peakLevelPassesInM'][0]:.3f} to {row['peakLevelPassesInM'][1]:.3f}; end: published depths {row['depthAtTheEndM']}, both under 1 cm: {row['bothPublishedRunsEndUnder1cm']}; level in {row['levelAtTheEndPassesInM'][0]:.3f} to {row['levelAtTheEndPassesInM'][1]:.3f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
