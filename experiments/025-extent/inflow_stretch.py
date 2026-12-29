"""Experiment 025: the run file of the domain, its inflow by the rule that follows the bed.

The brief's ruling 2: the inflow is the pilot run's discharge, entering where the
ravine crosses the domain's edge, by the rule of the inflow that follows the bed
(D-068). The rule, as experiment 017 stated and applied it on the pilot's north
row (experiments/017-coupling-design/inflow_stretch.py): on the edge's line of
cells of the package's terrain grid, the inflow takes the unbroken run of cells
that contains the line's lowest cell and whose bed lies no more than 3.0 m above
that lowest cell. The run file gives the run as a stretch along the edge, from the
edge of its first cell to the edge of its last, so that the engine's rule (a cell
belongs to a segment when its centre lies in it) gives the same cells.

The edge is the west edge, where the ravine (OSM "Barranc de Xiva", way 1374277983)
crosses it (the site's config.py). The rule is applied to the whole west column;
the script prints where the stretch lies against the ravine's crossing, read from
the domain's waterway response, and stops if the stretch does not hold it.

Everything else of the run is the pilot's run file, data/runs/paiporta-pilot/
ravine-3200.json, read and not changed. Writes runs/paiporta-domain-ravine-3200.json.

    uv run --project tools python -I experiments/025-extent/inflow_stretch.py
"""

import json
from pathlib import Path

import numpy as np
import pyproj
from shapely.geometry import LineString

HEIGHT_M = 3.0
HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
SITE = "paiporta-domain"
PILOT_RUN = REPO / "data" / "runs" / "paiporta-pilot" / "ravine-3200.json"
WATERWAYS = REPO / "data" / "raw" / "osm" / f"overpass_waterway_{SITE}.json"
RAVINE_WAY = 1374277983
OUT = HERE / "runs" / f"{SITE}-ravine-3200.json"
# The pilot's pinned operation (tools/sites/paiporta-domain/config.py).
PIPELINE = "+proj=pipeline +step +proj=unitconvert +xy_in=deg +xy_out=rad +step +proj=utm +zone=30 +ellps=GRS80"


def main() -> None:
    pilot = json.loads(PILOT_RUN.read_text())
    site = REPO / "data" / "processed" / SITE
    manifest = json.loads((site / "site.json").read_text())
    terrain = manifest["terrain"]
    nx, ny, size = terrain["nx"], terrain["ny"], terrain["cellSize"]
    north = terrain["northN"]
    heights = np.fromfile(site / terrain["file"], dtype="<f4").reshape(ny, nx)
    line = heights[:, 0].astype(np.float64)  # the west column, north first

    lowest = int(np.argmin(line))
    first = lowest
    while first > 0 and line[first - 1] - line[lowest] <= HEIGHT_M:
        first -= 1
    last = lowest
    while last < ny - 1 and line[last + 1] - line[lowest] <= HEIGHT_M:
        last += 1
    elsewhere = int(sum(1 for r in range(ny) if line[r] - line[lowest] <= HEIGHT_M and not first <= r <= last))
    # Rows count south from the north edge: the stretch in N, south edge of the last row to north edge of the first.
    stretch_from = north - (last + 1) * size
    stretch_to = north - first * size

    # Where the ravine crosses the west edge.
    transform = pyproj.Transformer.from_pipeline(PIPELINE)
    ways = json.loads(WATERWAYS.read_text())["elements"]
    way = next(w for w in ways if w["id"] == RAVINE_WAY)
    ravine = LineString([transform.transform(p["lon"], p["lat"]) for p in way["geometry"]])
    west = terrain["westE"]
    edge = LineString([(west, north - ny * size), (west, north)])
    crossing = ravine.intersection(edge)
    crossing_n = crossing.y if crossing.geom_type == "Point" else None
    holds = crossing_n is not None and stretch_from <= crossing_n <= stretch_to
    print(f"lowest cell of the west column: row {lowest} (N {north - (lowest + 0.5) * size}), bed {line[lowest]:.3f} m")
    print(f"within {HEIGHT_M} m, unbroken around it: rows {first} to {last}, {last - first + 1} cells; N {stretch_from} to {stretch_to}")
    print(f"cells within {HEIGHT_M} m outside that run: {elsewhere}")
    print(f"the ravine (OSM way {RAVINE_WAY}) crosses the west edge at N {crossing_n}: inside the stretch: {holds}")
    if not holds:
        raise SystemExit("the rule's stretch does not hold the ravine's crossing: not written")

    run = {
        "comment": (
            "Experiment 025, the test of extent: the pilot's run (data/runs/paiporta-pilot/ravine-3200.json) on the "
            "second site's event domain, its inflow on the west edge where the ravine crosses it, by the rule that "
            f"follows the bed (D-068): the unbroken run of cells of the package's west column that contains the "
            f"column's lowest cell and whose bed lies no more than {HEIGHT_M} m above it, rows {first} to {last}, given "
            "here as N from the south edge of the last cell to the north edge of the first. The ravine (OSM way "
            f"{RAVINE_WAY}) crosses the west edge at N {round(crossing_n, 1)}. Everything else is the pilot's run file. "
            "The run is not about the event's truth (D-067)."
        ),
        "title": "The ravine at the domain's west edge: 3,200 m³/s",
        "siteId": SITE,
        "inflow": {**pilot["inflow"], "edge": "west", "from": stretch_from, "to": stretch_to},
        "outflow": pilot["outflow"],
        "depthCap": pilot["depthCap"],
        "stabiliserDepth": pilot["stabiliserDepth"],
        "manning": pilot["manning"],
        "fullExtentSimulatedSeconds": pilot["fullExtentSimulatedSeconds"],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(run, indent=2, ensure_ascii=False) + "\n")
    print(f"wrote {OUT.relative_to(REPO)}")


if __name__ == "__main__":
    main()
