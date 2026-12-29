"""Check of a built site package, for any site (step 2b, task D).

Reads a package folder and checks it against the contract of site package
version 1 (docs/adr/008-site-package-version-1.md, part 1, with the multipolygon
kind of docs/adr/009-multipolygon-geometry.md), using nothing but the package
itself. It names no site and no source: what compares a package with its
raw sources is the site's own check.

Hard checks (a failure gives exit status 1):
  - the files are the ones the manifest names, and no others;
  - the contract: tools/package.py, `contract_errors`;
  - every layer is sorted by identity;
  - polygons are valid, the first ring counter-clockwise and the holes clockwise;
    in a multipolygon layer, each polygon of a feature by itself;
  - coordinates are on the millimetre;
  - the terrain grid lies on the frame's box, and the mask counts are the
    manifest's;
  - where the manifest declares `terrainCog` (ADR-015), its file holds the
    terrain's heights to the bit, on the terrain's grid and the frame's CRS.

Reported, not failed: properties of the data that a reader of the package should
know.
  - per solids declaration: solids with a missing base or top, with a top equal
    to the base, with a top below the base;
  - pairs of solids that overlap in plan, with their area and identities;
  - solids with terrain above their top, with how far and their identities;
  - features outside the frame's box, per layer;
  - in a multipolygon layer: features of several polygons, and features whose
    polygons overlap or share a boundary line (the loader does not refuse them).

Run from the repo root, after tools/build_site.py:
  uv run --project tools python tools/check_site.py PACKAGE_FOLDER [--results FILE]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
from pathlib import Path

import numpy as np
import rasterio.features
import shapely
from affine import Affine
from shapely.geometry import LineString, MultiPolygon, Polygon, box

sys.path.insert(0, str(Path(__file__).resolve().parent))  # tools/, also when Python is run with -I

import cog  # noqa: E402
import package  # noqa: E402

REPO = Path(__file__).resolve().parent.parent

# Two solids overlap in plan when their footprints share more than this area. The
# coordinates are on the millimetre, so neighbours that only touch share none.
OVERLAP_MIN_AREA_M2 = 0.01
LISTED = 60  # identities listed in full per finding; the counts are always whole

failures: list[str] = []


def check(name: str, condition: bool) -> bool:
    if not condition:
        failures.append(name)
    return bool(condition)


def polygon_of(geometry: list) -> Polygon:
    return Polygon(geometry[0], geometry[1:])


def signed_area(ring: list) -> float:
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(ring, ring[1:])) / 2.0


def polygons_of(feature: dict, kind: str) -> list[list]:
    """The polygons of a feature of a polygon or multipolygon layer, each a list of rings."""
    return feature["geometry"] if kind == "multipolygon" else [feature["geometry"]]


def parts_of(feature: dict, kind: str) -> list[list]:
    """Every ring or line of a feature, as one flat list."""
    if kind == "multipolygon":
        return [ring for polygon in feature["geometry"] for ring in polygon]
    return feature["geometry"]


def on_millimetre(features: list[dict], kind: str) -> bool:
    coords = np.array([xy for f in features for part in parts_of(f, kind) for xy in part], dtype=float)
    return coords.size == 0 or bool(np.array_equal(coords, np.round(coords, 3)))


def layer_report(entry: dict, content: dict, frame_box) -> dict:
    features = content["features"]
    ids = [f["id"] for f in features]
    report: dict = {
        "count": len(features),
        "geometry": entry["geometry"],
        "sortedByIdentity": ids == sorted(ids),
        "coordinatesOnMillimetre": on_millimetre(features, entry["geometry"]),
    }
    kind = entry["geometry"]
    if kind in ("polygon", "multipolygon"):
        # Each polygon is judged by itself: in a multipolygon layer, polygons of
        # one feature that overlap are reported below, not counted as invalid.
        pieces = [[polygon_of(rings) for rings in polygons_of(f, kind)] for f in features]
        report["invalidPolygons"] = [
            f["id"] for f, polygons in zip(features, pieces) if not all(p.is_valid for p in polygons)][:LISTED]
        report["ringsWithWrongDirection"] = sum(
            1 for f in features for rings in polygons_of(f, kind) for r, ring in enumerate(rings)
            if (signed_area(ring) > 0) != (r == 0))
        report["withHoles"] = sum(1 for f in features if any(len(rings) > 1 for rings in polygons_of(f, kind)))
        if kind == "polygon":
            shapes = [polygons[0] for polygons in pieces]
        else:
            shapes = [MultiPolygon(polygons) for polygons in pieces]
            several = [(f["id"], len(polygons)) for f, polygons in zip(features, pieces) if len(polygons) > 1]
            overlapping, touching = [], []
            for f, polygons in zip(features, pieces):
                area = 0.0
                shared = 0.0
                for a in range(len(polygons)):
                    for b in range(a + 1, len(polygons)):
                        if not polygons[a].intersects(polygons[b]):
                            continue
                        common = polygons[a].intersection(polygons[b])
                        area += common.area
                        shared += common.length if common.area == 0 else 0.0
                if area > 0:
                    overlapping.append({"id": f["id"], "areaM2": round(area, 3)})
                elif shared > 0:
                    touching.append({"id": f["id"], "sharedBoundaryM": round(shared, 3)})
            report["polygons"] = sum(len(polygons) for polygons in pieces)
            report["featuresOfSeveralPolygons"] = {
                "count": len(several),
                "mostPolygonsInOneFeature": max((n for _, n in several), default=1),
                "identities": [identity for identity, _ in several][:LISTED],
            }
            report["featuresWhosePolygonsOverlap"] = {"count": len(overlapping), "list": overlapping[:LISTED]}
            report["featuresWhosePolygonsShareABoundaryLine"] = {"count": len(touching), "list": touching[:LISTED]}
    else:
        shapes = [shapely.MultiLineString([LineString(line) for line in f["geometry"]]) for f in features]
    report["entirelyInsideTheBox"] = sum(1 for s in shapes if s.within(frame_box))
    report["crossingTheBoxEdge"] = sum(1 for s in shapes if s.intersects(frame_box) and not s.within(frame_box))
    report["entirelyOutsideTheBox"] = sum(1 for s in shapes if not s.intersects(frame_box))
    for column in entry["columns"]:
        if column["kind"] != "boolean":
            missing = sum(1 for f in features if f["values"][column["name"]] is None)
            if missing:
                report.setdefault("missingValues", {})[column["name"]] = missing
    for relation in entry.get("relations", []):
        targets = [f["refs"][relation["name"]] for f in features]
        report.setdefault("relations", {})[relation["name"]] = {
            "to": relation["to"],
            "withATarget": sum(1 for t in targets if t is not None),
            "distinctTargets": len({t for t in targets if t is not None}),
        }
    return report


def cells_inside(polygon: Polygon, terrain: dict, shape: tuple[int, int]):
    """Row and column indices of the grid cells whose centre is inside a polygon."""
    cell, west, north = terrain["cellSize"], terrain["westE"], terrain["northN"]
    ny, nx = shape
    min_e, min_n, max_e, max_n = polygon.bounds
    col0 = max(0, math.floor((min_e - west) / cell))
    col1 = min(nx, math.ceil((max_e - west) / cell))
    row0 = max(0, math.floor((north - max_n) / cell))
    row1 = min(ny, math.ceil((north - min_n) / cell))
    if col1 <= col0 or row1 <= row0:
        return np.empty(0, dtype=int), np.empty(0, dtype=int)
    window = rasterio.features.rasterize(
        [(polygon, 1)], out_shape=(row1 - row0, col1 - col0),
        transform=Affine(cell, 0, west + col0 * cell, 0, -cell, north - row0 * cell),
        fill=0, all_touched=False, dtype="uint8")
    rows, cols = np.nonzero(window)
    return rows + row0, cols + col0


def solids_report(entry: dict, layers: dict, contents: dict, manifest: dict, heights: np.ndarray) -> dict:
    layer = layers[entry["layer"]]
    features = contents[layer["file"]]["features"]
    base, top = entry["base"], entry["top"]
    relation = entry.get("feature")
    owner = (lambda f: f["refs"][relation]) if relation else (lambda f: f["id"])

    def height(feature: dict, column: str):
        return feature["values"][column]

    missing = [f["id"] for f in features if height(f, base) is None or height(f, top) is None]
    flat = [f["id"] for f in features
            if f["id"] not in missing and height(f, top) == height(f, base)]
    inverted = [f["id"] for f in features
                if f["id"] not in missing and height(f, top) < height(f, base)]
    drawn = [f for f in features
             if height(f, base) is not None and height(f, top) is not None and height(f, top) > height(f, base)]
    shapes = [polygon_of(f["geometry"]) for f in drawn]

    # Pairs of solids that overlap in plan.
    tree = shapely.STRtree(shapes)
    left, right = tree.query(shapes, predicate="intersects")
    pairs = []
    for a, b in zip(left.tolist(), right.tolist()):
        if a >= b:
            continue
        area = shapes[a].intersection(shapes[b]).area
        if area <= OVERLAP_MIN_AREA_M2:
            continue
        fa, fb = drawn[a], drawn[b]
        low = max(height(fa, base), height(fb, base))
        high = min(height(fa, top), height(fb, top))
        pairs.append({
            "solids": [fa["id"], fb["id"]],
            "features": [owner(fa), owner(fb)],
            "sameFeature": owner(fa) == owner(fb),
            "areaM2": round(area, 3),
            "shareOfTheSmaller": round(area / min(shapes[a].area, shapes[b].area), 4),
            "overlapInHeightM": round(max(0.0, high - low), 3),
        })
    pairs.sort(key=lambda p: -p["areaM2"])

    # Solids with terrain above their top: package cells whose centre is inside
    # the footprint and whose height is above the solid's top.
    grid = heights.reshape(manifest["terrain"]["ny"], manifest["terrain"]["nx"])
    buried = []
    without_cells = 0
    for feature, shape in zip(drawn, shapes):
        rows, cols = cells_inside(shape, manifest["terrain"], grid.shape)
        if rows.size == 0:
            without_cells += 1
            continue
        under = grid[rows, cols].astype(float)
        above = under > height(feature, top)
        if above.any():
            buried.append({
                "solid": feature["id"],
                "feature": owner(feature),
                "cellsAboveTheTop": int(above.sum()),
                "cellsUnderTheSolid": int(rows.size),
                "terrainAboveTheTopByM": round(float(under.max() - height(feature, top)), 3),
                "wholeSolidUnderTheTerrain": bool(above.all()),
            })
    buried.sort(key=lambda b: -b["terrainAboveTheTopByM"])

    return {
        "layer": entry["layer"],
        "base": base,
        "top": top,
        "feature": relation,
        "solids": len(features),
        "features": len({owner(f) for f in features}),
        "withAMissingBaseOrTop": {"count": len(missing), "identities": missing[:LISTED]},
        "withATopEqualToTheBase": {"count": len(flat), "identities": flat[:LISTED]},
        "withATopBelowTheBase": {"count": len(inverted), "identities": inverted[:LISTED]},
        "drawn": len(drawn),
        "overlapInPlan": {
            "minAreaM2": OVERLAP_MIN_AREA_M2,
            "pairs": len(pairs),
            "pairsOfDifferentFeatures": sum(1 for p in pairs if not p["sameFeature"]),
            "pairsThatAlsoOverlapInHeight": sum(1 for p in pairs if p["overlapInHeightM"] > 0),
            "largestAreaM2": pairs[0]["areaM2"] if pairs else 0.0,
            "list": pairs[:LISTED],
        },
        "terrainAboveTheTop": {
            "solids": len(buried),
            "features": len({b["feature"] for b in buried}),
            "wholeSolidUnderTheTerrain": sum(1 for b in buried if b["wholeSolidUnderTheTerrain"]),
            "largestM": buried[0]["terrainAboveTheTopByM"] if buried else 0.0,
            "solidsWithNoCellCentreInside": without_cells,
            "list": buried[:LISTED],
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("folder", type=Path, help="the package folder")
    parser.add_argument("--results", type=Path, help="file that receives the results as JSON")
    args = parser.parse_args()
    folder = args.folder.resolve()
    if not (folder / package.MANIFEST_FILE).is_file():
        sys.exit(f"{args.folder} holds no {package.MANIFEST_FILE}")
    if args.results is not None and REPO not in args.results.resolve().parents:
        sys.exit("the results file must be inside the lab folder")

    manifest, contents, heights, mask = package.read(folder)
    results: dict = {"siteId": manifest.get("siteId"), "packageVersion": manifest.get("packageVersion")}

    # Files.
    results["files"] = {
        path.name: {"bytes": path.stat().st_size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
        for path in sorted(folder.iterdir())}
    terrain = manifest.get("terrain", {})
    named = sorted({package.MANIFEST_FILE, str(terrain.get("file")), str(terrain.get("maskFile")),
                    *[str(layer.get("file")) for layer in manifest.get("layers", [])],
                    *([str(manifest["network"].get("file"))] if isinstance(manifest.get("network"), dict) else []),
                    *([str(manifest["terrainCog"].get("file"))] if isinstance(manifest.get("terrainCog"), dict) else [])})
    check("the files are the ones the manifest names", sorted(results["files"]) == named)

    # The terrain an engine draws (ADR-015): its full grid equal to the terrain's to the bit.
    declared_cog = manifest.get("terrainCog")
    if isinstance(declared_cog, dict) and (folder / str(declared_cog.get("file"))).is_file():
        cog_problems = cog.cog_errors((folder / declared_cog["file"]).read_bytes(),
                                      heights.reshape(terrain["ny"], terrain["nx"]), terrain["westE"],
                                      terrain["northN"], terrain["cellSize"], manifest["frame"]["horizontalCrs"])
        results["terrainCog"] = {"file": declared_cog["file"], "problems": cog_problems,
                                 "tileSize": declared_cog.get("tileSize"), "overviews": declared_cog.get("overviews")}
        check("the terrain's COG holds the terrain's heights to the bit, on its grid and CRS", not cog_problems)

    # The contract.
    errors = package.contract_errors(manifest, contents, heights, mask)
    results["contractErrors"] = errors
    if not check("the package meets the contract of version 1", not errors):
        print(json.dumps(results, indent=2))
        print("FAILED: the package breaks the contract; the other checks were not run")
        sys.exit(1)

    frame = manifest["frame"]
    bbox = frame["bbox"]
    frame_box = box(bbox["minE"], bbox["minN"], bbox["maxE"], bbox["maxN"])
    nx, ny, cell = terrain["nx"], terrain["ny"], terrain["cellSize"]

    # Terrain and mask.
    extent = [terrain["westE"], terrain["northN"] - ny * cell, terrain["westE"] + nx * cell, terrain["northN"]]
    values, counts = np.unique(mask, return_counts=True)
    mask_counts = {str(int(v)): int(c) for v, c in zip(values, counts)}
    results["terrain"] = {
        "grid": {"nx": nx, "ny": ny, "cellSize": cell},
        "extentEqualsTheBox": extent == [bbox["minE"], bbox["minN"], bbox["maxE"], bbox["maxN"]],
        "minHeight": float(heights.min()),
        "maxHeight": float(heights.max()),
        "maskClasses": terrain["maskClasses"],
        "maskCellCounts": mask_counts,
        "maskCountsMatchTheManifest": terrain.get("maskCellCounts") == mask_counts,
        "originInsideTheBox": frame_box.covers(shapely.Point(frame["origin"]["e"], frame["origin"]["n"])),
    }
    check("the terrain grid lies on the frame's box", results["terrain"]["extentEqualsTheBox"])
    check("the mask counts are the manifest's", results["terrain"]["maskCountsMatchTheManifest"])

    # Layers.
    layers = {layer["name"]: layer for layer in manifest["layers"]}
    results["layers"] = {
        name: layer_report(layer, contents[layer["file"]], frame_box) for name, layer in layers.items()}
    for name, report in results["layers"].items():
        check(f"layer {name} is sorted by identity", report["sortedByIdentity"])
        check(f"layer {name} has its coordinates on the millimetre", report["coordinatesOnMillimetre"])
        if report["geometry"] in ("polygon", "multipolygon"):
            check(f"layer {name} has no invalid polygon", not report["invalidPolygons"])
            check(f"layer {name} has every ring in the right direction", report["ringsWithWrongDirection"] == 0)

    # Solids, and the two data properties.
    results["solids"] = [solids_report(entry, layers, contents, manifest, heights) for entry in manifest["solids"]]

    # Assumptions.
    results["assumptions"] = []
    for entry in manifest.get("assumptions", []):
        features = contents[layers[entry["layer"]]["file"]]["features"]
        results["assumptions"].append({
            "layer": entry["layer"], "columns": entry["columns"], "marker": entry["marker"],
            "featuresMarked": sum(1 for f in features if f["values"][entry["marker"]]),
            "features": len(features),
        })

    results["failures"] = failures
    if args.results is not None:
        args.results.parent.mkdir(parents=True, exist_ok=True)
        args.results.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n")

    shown = json.loads(json.dumps(results))
    for solids in shown["solids"]:
        for key in ("overlapInPlan", "terrainAboveTheTop"):
            solids[key]["list"] = solids[key]["list"][:5]
    for report in shown["files"].values():
        report["sha256"] = report["sha256"][:16] + "…"
    print(json.dumps(shown, indent=2, ensure_ascii=False))
    if args.results is not None:
        print(f"\nwritten to {args.results.resolve().relative_to(REPO)}")
    if failures:
        print("FAILED: " + "; ".join(failures))
        sys.exit(1)
    print("all hard checks passed")


if __name__ == "__main__":
    main()
