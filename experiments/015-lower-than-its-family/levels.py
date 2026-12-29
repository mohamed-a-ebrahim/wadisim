"""Experiment 015: the pair's water levels in test 5, for the yardstick's next run (D-063).

Writes experiments/015-lower-than-its-family/expected-levels.json. It carries
experiment 014's expected values of test 5 unchanged, and adds, for each of the
seven points, the pair's peak and end as water levels: the published depth plus
Zenodo's bed at the point, recovered as in experiment 014 (the largest water
level of `acc` less its largest depth), and the range a level must lie in from
the next run of rung 5: the pair's range widened by 0.20 m on each side.

Experiment 014's expected.json is not changed: it is the file that experiment
was judged by. No solver runs here.

Run from the repo root:
  uv run --project tools python -I experiments/015-lower-than-its-family/levels.py
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "014-benchmark" / "expected.json"
WIDENED_M = 0.20


def main() -> int:
    raw = SOURCE.read_bytes()
    expected = json.loads(raw)
    beds = {row["id"]: row for row in expected["statedBeforeTheRuns"]["test5BedAgainstZenodo"]["atTheSevenPoints"]}
    points = []
    for point in expected["test5"]["points"]:
        bed = beds[point["id"]]
        zenodo = bed["zenodoBedM"]
        peak = {name: zenodo + depth for name, depth in point["peakDepthM"].items()}
        end = {name: zenodo + depth for name, depth in point["depthAtTheEndM"].items()}
        points.append(
            {
                "id": point["id"],
                "zenodoBedM": zenodo,
                "labBedM": bed["labBedM"],
                "labBedLessZenodoM": bed["labBedM"] - zenodo,
                "peakLevelM": peak,
                "levelAtTheEndM": end,
                "peakLevelPassesInM": [min(peak.values()) - WIDENED_M, max(peak.values()) + WIDENED_M],
                "levelAtTheEndPassesInM": [min(end.values()) - WIDENED_M, max(end.values()) + WIDENED_M],
            }
        )
    out = {
        "what": "experiment 015: test 5's peak and end as water levels, for the next run of rung 5 (D-063; the brief of step 3 session 6). Committed before any run of test 5 in this session",
        "rule": "the engine's depth plus the engine's bed at the point, against the pair's depth plus Zenodo's bed at the point; the pair's range widened by 0.20 m on each side. Depths are reported beside and judge nothing. First water, the run itself, tests 2 and 4 and the backends' tolerances are as experiment 014's expected.json has them (D-061)",
        "zenodosBed": expected["statedBeforeTheRuns"]["test5BedAgainstZenodo"]["how"],
        "carriedFromExperiment014": {
            "file": "experiments/014-benchmark/expected.json",
            "sha256": hashlib.sha256(raw).hexdigest(),
            "test5": expected["test5"],
        },
        "test5Levels": {"widenedByM": WIDENED_M, "points": points},
    }
    (HERE / "expected-levels.json").write_text(json.dumps(out, indent=1) + "\n")
    for row in points:
        print(f"point {row['id']}: Zenodo's bed {row['zenodoBedM']:.3f} m (lab's {row['labBedLessZenodoM']:+.3f}); peak level acc {row['peakLevelM']['acc']:.3f}, fv1 {row['peakLevelM']['fv1']:.3f}, passes in {row['peakLevelPassesInM'][0]:.3f} to {row['peakLevelPassesInM'][1]:.3f}; end acc {row['levelAtTheEndM']['acc']:.3f}, fv1 {row['levelAtTheEndM']['fv1']:.3f}, passes in {row['levelAtTheEndPassesInM'][0]:.3f} to {row['levelAtTheEndPassesInM'][1]:.3f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
