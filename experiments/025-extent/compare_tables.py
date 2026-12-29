"""Experiment 025: the page's table of results beside the Float64 reference's, feature by feature.

The page's table (.scratch/025/table-<page run>.json) is modules/query's reading of
the GPU flood on Giro3D's WebGL 2 context at step 10,750; the reference's
(.scratch/025/table-<reference run>.json) is the same query on the flood's Float64
reference in Node at the same step, the same grid, blocked cells and run
(node/reference.test.ts). No lab GPU run of the domain exists to compare with to the
bit, as experiment 024 did: the lab's own layer is not tried at this extent (the
brief's ruling 4). The two solvers are not expected to agree to the bit (Float32
against Float64); what is counted is how many features agree in status, how far
their largest depths are apart, and whether the same features were reached.

    uv run --project tools python -I experiments/025-extent/compare_tables.py cap16-1 reference-cap16-s10750
"""

import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
KEEP = REPO / ".scratch" / "025"
OUT = Path(__file__).resolve().parent / "results"


def main() -> None:
    page_name, reference_name = sys.argv[1], sys.argv[2]
    page = json.loads((KEEP / f"table-{page_name}.json").read_text())
    reference = json.loads((KEEP / f"table-{reference_name}.json").read_text())
    by_key = {(f["layer"], f["id"]): f for f in reference["features"]}
    assert len(by_key) == len(reference["features"])
    rows = {}
    differences = []
    for feature in page["features"]:
        other = by_key[(feature["layer"], feature["id"])]
        layer = rows.setdefault(feature["layer"], {
            "features": 0, "sameStatus": 0, "bothWithADepth": 0, "within1cm": 0, "within5cm": 0, "over5cm": 0,
            "reachedOnPageOnly": 0, "reachedInReferenceOnly": 0, "reachedInBoth": 0, "arrivalWithin60s": 0,
        })
        layer["features"] += 1
        layer["sameStatus"] += feature["status"] == other["status"]
        a, b = feature["largestDepth"], other["largestDepth"]
        if a is not None and b is not None:
            layer["bothWithADepth"] += 1
            gap = abs(a - b)
            layer["within1cm"] += gap <= 0.01
            layer["within5cm"] += gap <= 0.05
            layer["over5cm"] += gap > 0.05
            differences.append(gap)
        reached_page, reached_reference = feature["arrival"] is not None, other["arrival"] is not None
        layer["reachedInBoth"] += reached_page and reached_reference
        layer["reachedOnPageOnly"] += reached_page and not reached_reference
        layer["reachedInReferenceOnly"] += reached_reference and not reached_page
        if reached_page and reached_reference:
            layer["arrivalWithin60s"] += abs(feature["arrival"] - other["arrival"]) <= 60
    differences.sort()
    result = {
        "what": "experiment 025: the page's table (GPU on Giro3D's context) beside the Float64 reference's, at the same step",
        "page": {"table": f".scratch/025/table-{page_name}.json", "run": page["run"]},
        "reference": {"table": f".scratch/025/table-{reference_name}.json", "stamp": reference["run"]["stamp"]},
        "byLayer": rows,
        "largestDepthGap": {
            "features": len(differences),
            "median": differences[len(differences) // 2] if differences else None,
            "p99": differences[int(0.99 * (len(differences) - 1))] if differences else None,
            "max": differences[-1] if differences else None,
        },
    }
    out = OUT / f"compare-{page_name}-{reference_name}.json"
    out.write_text(json.dumps(result, indent=1) + "\n")
    print(json.dumps(result, indent=1))


if __name__ == "__main__":
    main()
