"""Experiment 016, task D.5: the second site's 3,200 m3/s run with the amended
friction against experiment 011's run of the same name, by the rule of
experiment 011's task B.3 (as experiment 013's compare.py has it): cells whose
largest depths differ by more than 5 cm, over cells with 10 cm or more in
either run, blocked cells out.

Both runs are `b3-engine-full`, by the engine's reference: experiment 011's in
.scratch/011/ with its result file there, this experiment's in .scratch/016/.
The channel's geometry and area are experiment 011's. No solver runs here.

Run from the repo root:
  uv run --project tools python -I experiments/016-amended-friction/site_compare.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
E011 = REPO / "experiments" / "011-open-rungs-and-channel"
sys.path.insert(0, str(E011))
import channel  # noqa: E402

NAME = "b3-engine-full"
DIFFERENCE_M = 0.05
WET_M = 0.10
LIMITS = (0.01, 0.02, 0.05, 0.10, 0.20, 0.50, 1.00)


def main() -> None:
    _, _, z, blocked = channel.load_site()
    ny, nx = z.shape
    open_cell = blocked == 0
    geo = json.loads((E011 / "results" / "channel-geometry.json").read_text())
    inside = channel.channel_area(geo, z.shape)
    bed_cells = [tuple(s["bedRowCol"]) for s in geo["list"] if 10 <= s["station"] <= 74]
    folders = {"experiment011": (REPO / ".scratch" / "011", E011 / "results"), "amended": (REPO / ".scratch" / "016", HERE / "results")}
    grid = lambda which, suffix: np.fromfile(folders[which][0] / f"{NAME}-{suffix}.f32", dtype="<f4").reshape(ny, nx).astype(np.float64)

    def of_run(which: str) -> dict:
        s = json.loads((folders[which][1] / f"run-{NAME}.json").read_text())
        e = grid(which, "end-h")
        f = grid(which, "largest")
        return {
            "madeBy": s.get("madeBy"), "options": s["options"], "timeStep": s["timeStep"], "steps": s["steps"], "reachedSeconds": s["reachedSeconds"],
            "failure": s["failure"], "stoppedAtLimit": s["stoppedAtLimit"], "wallSeconds": s["wallSeconds"],
            "largestDepthOverTheRunM": s["overTheRun"]["largestDepthM"], "cellsThatReached10cm": s["overTheRun"]["cellsThatReached10cm"],
            "atTheEnd": s["atTheEnd"], "volumes": s["volumes"], "limits": {k: v for k, v in (s.get("limits") or {}).items() if k != "byTenthsOfTheRun"},
            "cellsWith10cmAtTheEnd": {"all": int((open_cell & (e >= WET_M)).sum()), "outsideTheChannel": int((open_cell & ~inside & (e >= WET_M)).sum())},
            "cellsThatReached10cmOutsideTheChannel": int((open_cell & ~inside & (f >= WET_M)).sum()),
            "depthAlongTheChannelBedAtTheEndM": {"median": float(np.median([e[c] for c in bed_cells])), "smallest": float(min(e[c] for c in bed_cells)), "largest": float(max(e[c] for c in bed_cells))},
        }

    fb, eb = grid("experiment011", "largest"), grid("experiment011", "end-h")
    f, e = grid("amended", "largest"), grid("amended", "end-h")
    diff = np.where(open_cell, np.abs(f - fb), 0.0)
    signed = np.where(open_cell, f - fb, 0.0)
    wet = open_cell & ((f >= WET_M) | (fb >= WET_M))
    over = diff > DIFFERENCE_M
    worst = np.unravel_index(int(np.argmax(diff)), diff.shape)
    both = open_cell & (e >= WET_M) & (eb >= WET_M)
    out = {
        "what": "experiment 016, task D.5: the second site's 3,200 m3/s run to 3,000 s with ADR-004 amendment 4 against experiment 011's, by the rule of experiment 011's task B.3",
        "rule": {"differenceM": DIFFERENCE_M, "wetM": WET_M},
        "experiment011": of_run("experiment011"),
        "amended": of_run("amended"),
        "amendedAgainstExperiment011": {
            "cellsThatDifferByMoreThan5cm": int(over.sum()),
            "cellsWith10cmOrMoreInEitherRun": int(wet.sum()),
            "share": float(over.sum() / wet.sum()),
            "cellsOver": {f"{round(limit * 100)}cm": int((diff > limit).sum()) for limit in LIMITS},
            "deeperThanExperiment011": {f"{round(limit * 100)}cm": int((signed > limit).sum()) for limit in LIMITS},
            "shallowerThanExperiment011": {f"{round(limit * 100)}cm": int((signed < -limit).sum()) for limit in LIMITS},
            "largestDifferenceM": float(diff[worst]),
            "at": {"row": int(worst[0]), "col": int(worst[1]), "amendedM": float(f[worst]), "experiment011M": float(fb[worst]), "insideTheChannel": bool(inside[worst])},
            "over5cmInsideTheChannel": int((over & inside).sum()),
            "over5cmOutsideTheChannel": int((over & ~inside).sum()),
            "medianSizeOverWetCellsM": float(np.median(diff[wet])),
            "meanOfAmendedLessExperiment011OverWetCellsM": float(signed[wet].mean()),
            "atTheEnd": {
                "medianOfAmendedLessExperiment011WhereBothAreWetM": float(np.median((e - eb)[both])),
                "alongTheChannelBedMedianM": float(np.median([e[c] - eb[c] for c in bed_cells])),
            },
        },
    }
    (HERE / "results" / "site-b3-against-011.json").write_text(json.dumps(out, indent=1) + "\n")
    for which in ("experiment011", "amended"):
        r = out[which]
        print(f"{which}: reached {r['reachedSeconds']:.0f} s in {r['wallSeconds']:.0f} s; failure {r['failure']}; largest depth {r['largestDepthOverTheRunM']}; reached 10 cm {r['cellsThatReached10cm']} (outside the channel {r['cellsThatReached10cmOutsideTheChannel']}); at the end 10 cm {r['cellsWith10cmAtTheEnd']}; bed depth {r['depthAlongTheChannelBedAtTheEndM']}; limits {json.dumps(r['limits'])[:200]}")
    print(json.dumps(out["amendedAgainstExperiment011"], indent=1))


if __name__ == "__main__":
    main()
