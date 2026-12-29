"""The second site's package against its sources (step 2b session 2, task C.4).

Reads data/processed/paiporta-pilot/ and checks it against data/raw/. This is the
one check that knows this site's sources. The contract of the package format is
checked by tools/check_site.py, which names no site.

Hard checks (a failure gives exit status 1):
  - the manifest matches the frame of D-038 and the checksums of data/raw/;
  - terrain: size, extent, no gap, every value identical to the raw window;
  - mask: its classes, and class 1 against the part footprints read again;
  - buildings, parts and parcels against the raw files read a second way, through
    GDAL instead of the pipeline's own reader: counts, identities, areas, floors;
  - heights follow the declared assumptions: a building's ground is recomputed
    with another point-in-polygon test, a part's base is its building's ground,
    and its top is the base plus 3.0 m a floor;
  - roads: identity, extent, the cut flag.

Measured, not failed: the alignment between layers. The buildings carry no
elevation and the terrain has no gaps, so the first site's test (footprints on
terrain gaps) cannot be run. What the data allows instead:
  - buildings against their parcels (one source: consistency, not alignment);
  - roads against buildings and against parcels, by shift tests: the roads are
    moved in 1 m steps, and the length of road inside a footprint or a parcel
    should be smallest at zero shift;
  - buildings against the terrain, by a shift test on the terrain's roughness:
    the publisher interpolated under buildings, so the ground there should be
    smoother than open ground, and smoothest under the footprints where they are;
  - the ravine's line against the low line of the terrain, on cross-sections.

Prints a summary, writes the results as JSON, and exits with status 1 if any hard
check fails.

Run from the repo root, after tools/build_site.py:
  uv run --project tools python -I tools/sites/paiporta-pilot/check_sources.py --results FILE
"""

from __future__ import annotations

import argparse
import collections
import json
import math
import sys
from pathlib import Path

import numpy as np
import pyogrio.raw
import rasterio
import rasterio.features
import shapely
from affine import Affine
from shapely.geometry import LineString, MultiLineString, MultiPolygon, Polygon, box

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1])]  # this site's files, then tools/: what every site shares

import catastro  # noqa: E402
import config as cfg  # noqa: E402
import fetch  # noqa: E402
import package  # noqa: E402

FOLDER = cfg.PROCESSED / cfg.SITE_ID
GRID = Affine(cfg.CELL_SIZE, 0, cfg.WEST_E, 0, -cfg.CELL_SIZE, cfg.NORTH_N)
BOX = box(*cfg.BOX)
STOREY_HEIGHT_M = 3.0  # D-038; the pipeline has its own copy, and this check must not import it

failures: list[str] = []


def check(name: str, condition: bool) -> bool:
    if not condition:
        failures.append(name)
    return bool(condition)


def polygon_of(rings: list) -> Polygon:
    return Polygon(rings[0], rings[1:])


def shape_of(feature: dict, kind: str):
    if kind == "multipolygon":
        polygons = [polygon_of(rings) for rings in feature["geometry"]]
        return polygons[0] if len(polygons) == 1 else MultiPolygon(polygons)
    return polygon_of(feature["geometry"])


def read_with_gdal(archive: Path, member: str) -> dict[str, list]:
    """The features of a GML file as GDAL reads them: identity to list of geometries
    and attribute rows. A second reader, independent of catastro.py."""
    meta, _, geometry, fields = pyogrio.raw.read(f"/vsizip/{archive}/{member}")
    names = list(meta["fields"])
    shapes = shapely.from_wkb(geometry)
    identities = fields[names.index("localId")]
    result: dict[str, list] = {}
    for row, (identity, shape) in enumerate(zip(identities, shapes)):
        result.setdefault(str(identity), []).append(
            (shape, {name: fields[names.index(name)][row] for name in names}))
    return result


def cell_centres_inside(geometry, heights: np.ndarray) -> np.ndarray:
    """Heights of the grid cells whose centre is inside a geometry, by testing the
    centres one by one (not by rasterising, which is how the pipeline does it)."""
    min_e, min_n, max_e, max_n = geometry.bounds
    col0 = max(0, math.floor((min_e - cfg.WEST_E) / cfg.CELL_SIZE))
    col1 = min(cfg.NX, math.ceil((max_e - cfg.WEST_E) / cfg.CELL_SIZE))
    row0 = max(0, math.floor((cfg.NORTH_N - max_n) / cfg.CELL_SIZE))
    row1 = min(cfg.NY, math.ceil((cfg.NORTH_N - min_n) / cfg.CELL_SIZE))
    if col1 <= col0 or row1 <= row0:
        return np.empty(0, dtype=np.float32)
    cols, rows = np.meshgrid(np.arange(col0, col1), np.arange(row0, row1))
    e = cfg.WEST_E + (cols + 0.5) * cfg.CELL_SIZE
    n = cfg.NORTH_N - (rows + 0.5) * cfg.CELL_SIZE
    inside = shapely.contains_xy(geometry, e, n)
    return heights[rows[inside], cols[inside]]


def shifted_length_inside(lines, areas_tree: shapely.STRtree, areas: np.ndarray, dx: float, dy: float) -> float:
    """Length of the lines, moved by (dx, dy), that lies inside any of the areas."""
    moved = shapely.transform(lines, lambda xy: xy + np.array([dx, dy]))
    left, right = areas_tree.query(moved, predicate="intersects")
    if left.size == 0:
        return 0.0
    return float(shapely.length(shapely.intersection(moved[left], areas[right])).sum())


def shift_test(measure, steps: range, step_m: float, values: dict | None = None) -> dict:
    """`measure(dx, dy)` on a square lattice of shifts; where it is smallest. The
    values can be given instead, keyed by the lattice steps."""
    if values is None:
        values = {(i, j): measure(i * step_m, j * step_m) for i in steps for j in steps}
    best = min(values, key=lambda key: (values[key], abs(key[0]) + abs(key[1])))
    at_zero = values[(0, 0)]
    ring = [values[key] for key in values if max(abs(key[0]), abs(key[1])) == 1]
    return {
        "stepM": step_m,
        "rangeM": [steps[0] * step_m, steps[-1] * step_m],
        "atZeroShift": at_zero,
        "smallest": values[best],
        "smallestAtShiftM": [best[0] * step_m, best[1] * step_m],
        "smallestIsAtZeroShift": best == (0, 0),
        "meanAtOneStepAway": float(np.mean(ring)),
        "largestInTheRange": max(values.values()),
        "alongEastAtZeroNorth": {str(i * step_m): values[(i, 0)] for i in steps},
        "alongNorthAtZeroEast": {str(j * step_m): values[(0, j)] for j in steps},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--results", type=Path, required=True, help="file that receives the results as JSON")
    args = parser.parse_args()
    out = args.results.resolve()
    if cfg.REPO not in out.parents:
        sys.exit("the results file must be inside the lab folder")

    manifest, contents, flat_heights, flat_mask = package.read(FOLDER)
    heights = flat_heights.reshape(cfg.NY, cfg.NX)
    mask = flat_mask.reshape(cfg.NY, cfg.NX)
    layers = {layer["name"]: layer for layer in manifest["layers"]}
    features = {name: contents[layer["file"]]["features"] for name, layer in layers.items()}
    results: dict = {"siteId": manifest["siteId"]}

    # --- manifest ---------------------------------------------------------------
    frame = manifest["frame"]
    results["manifest"] = {
        "frameAsRuled": check("the frame is the one of D-038", (
            manifest["siteId"] == cfg.SITE_ID
            and frame["horizontalCrs"] == "EPSG:25830" and frame["verticalDatum"] is None
            and frame["origin"] == {"e": 722100, "n": 4367400, "h": 0}
            and frame["bbox"] == {"minE": 721600, "minN": 4366900, "maxE": 722600, "maxN": 4367900})),
        "verticalDatumNoteQuotesTheSources": check(
            "the vertical datum note quotes the sources",
            "Alturas ortométricas" in frame.get("verticalDatumNote", "")
            and "EGM08" in frame.get("verticalDatumNote", "")),
        "inputChecksumsMatchDataRaw": check(
            "every input checksum in the manifest is the file's in data/raw/",
            all(fetch.sha256_file(cfg.REPO / item["path"]) == item["sha256"]
                for item in manifest["provenance"]["inputs"])),
        "inputs": len(manifest["provenance"]["inputs"]),
        "layers": {name: layer["count"] for name, layer in layers.items()},
        "geometryKinds": {name: layer["geometry"] for name, layer in layers.items()},
        "solids": manifest["solids"],
        "assumptions": len(manifest["assumptions"]),
    }

    # --- terrain ----------------------------------------------------------------
    with rasterio.open(cfg.TERRAIN_FILE) as source:
        raw = source.read(1)
        nodata = source.nodata
        raw_transform = source.transform
    terrain = manifest["terrain"]
    results["terrain"] = {
        "gridAsRuled": check("the terrain grid is 1000 by 1000 cells of 1 m on the box", (
            (terrain["nx"], terrain["ny"], terrain["cellSize"]) == (1000, 1000, 1.0)
            and (terrain["westE"], terrain["northN"]) == (721600, 4367900) and raw_transform == GRID)),
        "rawNodataCells": int((raw == np.float32(nodata)).sum()),
        "identicalToTheRawWindow": check("every terrain value is the raw window's", bool(np.array_equal(heights, raw))),
        "fillMethodSaysNone": check("the fill method says none", terrain["fill"]["method"].startswith("none")),
        "registrationStated": check("the manifest says how a point-registered source is read",
                                    "cell centred on its point" in terrain.get("registration", "")),
        "minHeight": float(heights.min()), "maxHeight": float(heights.max()),
        "cellsWithin1mmOfAWholeMetre": float((np.abs(heights - np.round(heights)) < 0.001).mean()),
    }
    check("the raw terrain window has no gap", results["terrain"]["rawNodataCells"] == 0)

    # --- the raw Cadastre, read a second way -------------------------------------
    gdal_buildings = read_with_gdal(cfg.CADASTRE_BUILDINGS_FILE, cfg.BUILDINGS_MEMBER)
    gdal_parts = read_with_gdal(cfg.CADASTRE_BUILDINGS_FILE, cfg.PARTS_MEMBER)
    gdal_parcels = read_with_gdal(cfg.CADASTRE_PARCELS_FILE, cfg.PARCELS_MEMBER)

    def raw_shape(entries: list):
        shapes = [shape for shape, _ in entries]
        return shapes[0] if len(shapes) == 1 else shapely.union_all(shapes)

    def against_raw(layer: str, raw_features: dict[str, list], expected_ids: set[str]) -> dict:
        kind = layers[layer]["geometry"]
        package_ids = [f["id"] for f in features[layer]]
        worst_area = 0.0
        worst_symmetric = 0.0
        worst_width = 0.0
        worst_id = ""
        for feature in features[layer]:
            source = raw_shape(raw_features[feature["id"]])
            ours = shape_of(feature, kind)
            worst_area = max(worst_area, abs(ours.area - source.area))
            # Rounding to the millimetre moves every vertex by at most 0.71 mm, so the
            # two shapes differ by a band along the boundary at most that wide: the
            # area between them, divided by the length of the boundary, is a width.
            symmetric = ours.symmetric_difference(source).area
            worst_symmetric = max(worst_symmetric, symmetric)
            width = symmetric / source.length
            if width > worst_width:
                worst_width, worst_id = width, feature["id"]
        report = {
            "count": len(package_ids),
            "identitiesAreTheRawOnesThatTouchTheBox": set(package_ids) == expected_ids,
            "largestAreaDifferenceM2": round(worst_area, 6),
            "largestSymmetricDifferenceM2": round(worst_symmetric, 6),
            "largestMeanDistanceBetweenTheTwoBoundariesMm": round(1000 * worst_width, 4),
            "largestMeanDistanceIdentity": worst_id,
        }
        check(f"{layer}: the identities are the raw ones that touch the box", report["identitiesAreTheRawOnesThatTouchTheBox"])
        check(f"{layer}: every geometry is the raw one, to the millimetre", worst_width < 0.001)
        return report

    touching = lambda raw_features: {  # noqa: E731
        identity for identity, entries in raw_features.items() if raw_shape(entries).intersects(BOX)}
    building_ids = touching(gdal_buildings)
    part_ids = {identity for identity in gdal_parts if catastro.part_owner(identity) in building_ids}
    parcel_ids = touching(gdal_parcels)

    results["buildings"] = against_raw("buildings", gdal_buildings, building_ids)
    results["buildingParts"] = against_raw("building_parts", gdal_parts, part_ids)
    results["parcels"] = against_raw("parcels", gdal_parcels, parcel_ids)

    # Shapes of the package, for everything below.
    building_shape = {f["id"]: shape_of(f, "multipolygon") for f in features["buildings"]}
    part_shape = {f["id"]: shape_of(f, "polygon") for f in features["building_parts"]}
    parcel_shape = {f["id"]: shape_of(f, "multipolygon") for f in features["parcels"]}
    parts_of: dict[str, list[dict]] = collections.defaultdict(list)
    for part in features["building_parts"]:
        parts_of[part["refs"]["building"]].append(part)

    # Buildings: what several polygons are, the crossing flag, the parts tiling the outline.
    polygons_per_building = collections.Counter(len(f["geometry"]) for f in features["buildings"])
    raw_patches = collections.Counter(
        sum(len(shape.geoms) if shape.geom_type.startswith("Multi") else 1 for shape, _ in gdal_buildings[f["id"]])
        for f in features["buildings"])
    tiling = [abs(building_shape[b].area - sum(part_shape[p["id"]].area for p in parts_of[b])) for b in building_shape]
    results["buildings"].update({
        "byNumberOfPolygons": {str(k): v for k, v in sorted(polygons_per_building.items())},
        "byNumberOfPolygonsInTheRawFile": {str(k): v for k, v in sorted(raw_patches.items())},
        "crossingFlagRight": check("buildings: the crossing flag is right", all(
            f["values"]["crossesBoxEdge"] == (not building_shape[f["id"]].within(BOX)) for f in features["buildings"])),
        "crossingTheBoxEdge": sum(1 for f in features["buildings"] if f["values"]["crossesBoxEdge"]),
        "withNoPart": sum(1 for b in building_shape if not parts_of[b]),
        "areaOfTheOutlinesM2": round(sum(s.area for s in building_shape.values()), 1),
        "areaOfThePartsM2": round(sum(s.area for s in part_shape.values()), 1),
        "largestDifferenceBetweenAnOutlineAndItsPartsM2": round(max(tiling), 4),
        "buildingsWhoseOutlineDiffersFromItsPartsByOver1M2": sum(1 for t in tiling if t > 1.0),
    })
    check("buildings: the polygon counts are the raw file's", polygons_per_building == raw_patches)
    check("buildings: every building has a part", results["buildings"]["withNoPart"] == 0)

    # Parts: the floors are the raw file's.
    floors_wrong = 0
    for part in features["building_parts"]:
        _, attributes = gdal_parts[part["id"]][0]
        for column, name in (("floorsAboveGround", "numberOfFloorsAboveGround"),
                             ("floorsBelowGround", "numberOfFloorsBelowGround"),
                             ("heightBelowGround", "heightBelowGround")):
            if float(part["values"][column]) != float(attributes[name]):
                floors_wrong += 1
    results["buildingParts"].update({
        "floorValuesThatDifferFromTheRawFile": floors_wrong,
        "byFloorsAboveGround": {str(k): v for k, v in sorted(collections.Counter(
            p["values"]["floorsAboveGround"] for p in features["building_parts"]).items())},
        "partsOfSeveralPolygonsInTheRawFile": sum(
            1 for identity in part_ids for shape, _ in gdal_parts[identity] if shape.geom_type != "Polygon"),
    })
    check("parts: the floor values are the raw file's", floors_wrong == 0)

    # Parcels: the joined pieces.
    pieces = {identity: len(entries) for identity, entries in gdal_parcels.items()}
    results["parcels"].update({
        "rawFeaturesThatTouchTheBox": sum(
            1 for identity in gdal_parcels for shape, _ in gdal_parcels[identity] if shape.intersects(BOX)),
        "identitiesInSeveralPiecesInTheMunicipality": sum(1 for n in pieces.values() if n > 1),
        "identitiesInSeveralPiecesInThePackage": sorted(
            f["id"] for f in features["parcels"] if f["values"]["pieces"] > 1),
        "piecesColumnRight": check("parcels: the pieces column is the raw count", all(
            f["values"]["pieces"] == pieces[f["id"]] for f in features["parcels"])),
        "rawFeaturesInTheFile": sum(pieces.values()),
        "rawIdentitiesInTheFile": len(pieces),
    })

    # Relations.
    results["relations"] = {
        "partsThatResolveToTheirBuilding": sum(
            1 for p in features["building_parts"] if p["refs"]["building"] in building_shape
            and p["refs"]["building"] == catastro.part_owner(p["id"])),
        "parts": len(features["building_parts"]),
        "buildingsWhoseParcelIsInThePackage": sum(
            1 for f in features["buildings"] if f["refs"]["parcel"] in parcel_shape),
        "buildings": len(features["buildings"]),
    }
    check("every part points to the building its identity names",
          results["relations"]["partsThatResolveToTheirBuilding"] == len(features["building_parts"]))
    check("every building points to a parcel of the package",
          results["relations"]["buildingsWhoseParcelIsInThePackage"] == len(features["buildings"]))

    # --- heights, against the declared assumptions --------------------------------
    ground_wrong, ground_modes = [], collections.Counter()
    spread = []
    for building in features["buildings"]:
        values = building["values"]
        under = cell_centres_inside(building_shape[building["id"]], heights)
        if values["hGroundFromCells"]:
            ground_modes["fromCellsUnderTheOutline"] += 1
            expected = round(float(under.min()), 3) if under.size else None
            spread.append(float(under.max() - under.min()))
        elif values["hGroundFromInteriorPoint"]:
            ground_modes["fromAnInteriorPoint"] += 1
            expected = values["hGround"] if under.size == 0 else None  # the rule applies only with no centre inside
            inside = building_shape[building["id"]].intersection(BOX)
            touched = cell_centres_inside(inside.buffer(cfg.CELL_SIZE), heights)
            if not (touched.size and touched.min() - 1e-3 <= values["hGround"] <= touched.max() + 1e-3):
                expected = None
        else:
            ground_modes["missing"] += 1
            expected = None if under.size == 0 else "a value"
        if expected != values["hGround"]:
            ground_wrong.append(building["id"])
    base_wrong = top_wrong = 0
    ground_of = {f["id"]: f["values"]["hGround"] for f in features["buildings"]}
    heights_above = []
    for part in features["building_parts"]:
        v = part["values"]
        if v["hBase"] != ground_of[part["refs"]["building"]] or v["hBaseAssumed"] != (v["hBase"] is not None):
            base_wrong += 1
        expected_top = None if v["hBase"] is None else round(v["hBase"] + STOREY_HEIGHT_M * v["floorsAboveGround"], 3)
        if v["hTop"] != expected_top or v["hTopAssumed"] != (v["hTop"] is not None):
            top_wrong += 1
        if v["hTop"] is not None:
            heights_above.append(v["hTop"] - v["hBase"])
    spread_array = np.array(spread)
    results["heights"] = {
        "storeyHeightM": STOREY_HEIGHT_M,
        "buildingsByHowTheGroundWasFound": dict(ground_modes),
        "buildingsWhoseGroundIsNotTheRule": ground_wrong[:20],
        "partsWhoseBaseIsNotTheirBuildingsGround": base_wrong,
        "partsWhoseTopIsNotBasePlusFloors": top_wrong,
        "partsWithATopEqualToTheBase": sum(1 for h in heights_above if h == 0),
        "tallestPartM": max(heights_above),
        "terrainRangeUnderOneOutlineM": {
            "median": round(float(np.median(spread_array)), 3),
            "p95": round(float(np.percentile(spread_array, 95)), 3),
            "largest": round(float(spread_array.max()), 3),
            "buildingsOver1M": int((spread_array > 1.0).sum()),
            "buildingsOver3M": int((spread_array > 3.0).sum()),
        },
        "assumptionsDeclared": [
            {"layer": a["layer"], "columns": a["columns"], "marker": a["marker"], "parameters": a["parameters"]}
            for a in manifest["assumptions"]],
    }
    check("a building's ground is the lowest cell under its outline, recomputed", not ground_wrong)
    check("a part's base is its building's ground", base_wrong == 0)
    check("a part's top is its base plus 3.0 m a floor above ground", top_wrong == 0)
    check("four assumptions are declared, each with a marker column", len(manifest["assumptions"]) == 4)

    # --- mask -------------------------------------------------------------------
    under_parts = rasterio.features.rasterize(
        [(shape, 1) for shape in part_shape.values()], out_shape=(cfg.NY, cfg.NX), transform=GRID,
        fill=0, all_touched=False, dtype="uint8").astype(bool)
    zero_floor = [part_shape[p["id"]] for p in features["building_parts"] if p["values"]["floorsAboveGround"] == 0]
    under_zero = rasterio.features.rasterize(
        [(shape, 1) for shape in zero_floor], out_shape=(cfg.NY, cfg.NX), transform=GRID,
        fill=0, all_touched=False, dtype="uint8").astype(bool) if zero_floor else np.zeros_like(under_parts)
    results["mask"] = {
        "classes": terrain["maskClasses"],
        "cells": {str(int(v)): int(c) for v, c in zip(*np.unique(mask, return_counts=True))},
        "class1IsTheCellsUnderAPart": check("mask class 1 is the cells whose centre is under a part",
                                            bool(np.array_equal(mask == 1, under_parts))),
        "class1CellsUnderAPartWithNoFloorAboveGround": int((under_zero & (mask == 1)).sum()),
        "shareOfClass1": round(float((mask == 1).mean()), 4),
    }
    check("the mask has classes 0 and 1 only", set(np.unique(mask).tolist()) <= {0, 1})
    check("class 0 is labelled as published", terrain["maskClasses"][0] == {"value": 0, "label": "as published"})

    # --- roads ------------------------------------------------------------------
    osm = json.loads(cfg.OSM_HIGHWAY_FILE.read_bytes())
    to_frame = cfg.etrs89_to_frame()
    raw_ways = {}
    for element in osm["elements"]:
        es, ns = to_frame.transform([p["lon"] for p in element["geometry"]], [p["lat"] for p in element["geometry"]])
        raw_ways[str(element["id"])] = LineString(list(zip(es, ns)))
    road_lines = {f["id"]: MultiLineString(f["geometry"]) for f in features["roads"]}
    expected_roads = {identity for identity, line in raw_ways.items() if line.intersection(BOX).length > 0}
    off_the_raw = max(road_lines[i].hausdorff_distance(raw_ways[i].intersection(BOX)) for i in road_lines)
    results["roads"] = {
        "count": len(road_lines),
        "waysInTheResponse": len(raw_ways),
        "identitiesAreTheWaysWithLengthInTheBox": check(
            "roads: the identities are the ways with length in the box", set(road_lines) == expected_roads),
        "allInsideTheBox": check("roads: every line is inside the box",
                                 all(line.within(BOX.buffer(1e-6)) for line in road_lines.values())),
        "largestDistanceFromTheRawWayM": round(off_the_raw, 6),
        "cutFlagRight": check("roads: the cut flag is right", all(
            f["values"]["cut"] == (not raw_ways[f["id"]].within(BOX)) for f in features["roads"])),
        "cut": sum(1 for f in features["roads"] if f["values"]["cut"]),
        "byClass": dict(sorted(collections.Counter(f["values"]["highway"] for f in features["roads"]).items())),
        "lengthM": round(sum(line.length for line in road_lines.values()), 1),
    }
    check("roads: every line is the raw way cut at the box, to the millimetre", off_the_raw < 0.002)

    # --- alignment: what the data allows -----------------------------------------
    alignment: dict = {}

    # 1. Buildings against their parcels. One publisher, so this says the two files
    # agree with each other. It says nothing about where they are on the ground.
    outside = []
    for building in features["buildings"]:
        shape = building_shape[building["id"]]
        outside.append(shape.difference(parcel_shape[building["refs"]["parcel"]]).area)
    outside_array = np.array(outside)
    alignment["buildingsAgainstTheirParcels"] = {
        "whatItSays": "consistency of the Cadastre's two files, not position on the ground",
        "buildings": len(outside),
        "entirelyInsideTheirParcelToWithin0.01M2": int((outside_array <= 0.01).sum()),
        "areaOutsideTheirParcelM2": round(float(outside_array.sum()), 3),
        "largestAreaOutsideM2": round(float(outside_array.max()), 3),
        "buildingsWithOver1M2Outside": int((outside_array > 1.0).sum()),
    }

    # 2. Roads against buildings and against parcels, by shift tests. Ways that run
    # through or under a building (tunnels, covered passages, ways inside a block)
    # are part of the measure at every shift alike.
    drivable = {"residential", "tertiary", "living_street", "unclassified", "service", "secondary", "primary"}
    road_array = np.array([road_lines[f["id"]] for f in features["roads"] if f["values"]["highway"] in drivable])
    footprint_array = np.array(list(building_shape.values()))
    footprint_tree = shapely.STRtree(footprint_array)
    parcel_array = np.array(list(parcel_shape.values()))
    parcel_tree = shapely.STRtree(parcel_array)
    steps = range(-10, 11)
    alignment["roadsAgainstBuildings"] = {
        "measure": "metres of drivable road centre line inside a building outline",
        "roadClasses": sorted(drivable),
        "roadLengthM": round(float(shapely.length(road_array).sum()), 1),
        **shift_test(lambda dx, dy: shifted_length_inside(road_array, footprint_tree, footprint_array, dx, dy), steps, 1.0),
    }
    alignment["roadsAgainstParcels"] = {
        "measure": "metres of drivable road centre line inside a cadastral parcel",
        **shift_test(lambda dx, dy: shifted_length_inside(road_array, parcel_tree, parcel_array, dx, dy), steps, 1.0),
    }

    # 3. Buildings against the terrain, by the terrain's roughness. Roughness of a
    # cell: the absolute difference between its height and the mean of its four
    # neighbours. Under a roof the publisher interpolated, so the ground there
    # should be smoother than open ground, and smoothest where the footprints are.
    padded = np.pad(heights.astype(np.float64), 1, mode="edge")
    roughness = np.abs(heights - (padded[:-2, 1:-1] + padded[2:, 1:-1] + padded[1:-1, :-2] + padded[1:-1, 2:]) / 4)
    inner = np.zeros_like(under_parts)
    inner[12:-12, 12:-12] = True

    def roughness_under(dx: float, dy: float) -> float:
        moved = np.roll(under_parts, (int(-dy), int(dx)), axis=(0, 1)) & inner
        return float(roughness[moved].mean())

    rough_steps = range(-10, 11)
    alignment["buildingsAgainstTheTerrain"] = {
        "measure": "mean roughness in metres of the terrain cells under the part footprints, "
                   "the footprints moved in steps of one cell; cells within 12 m of the box edge left out",
        "meanRoughnessOfClass0CellsM": round(float(roughness[(mask == 0) & inner].mean()), 5),
        "meanRoughnessOfClass1CellsM": round(float(roughness[(mask == 1) & inner].mean()), 5),
        **shift_test(roughness_under, rough_steps, 1.0),
    }

    # The same in half-metre steps, with the footprints themselves moved and
    # rasterised again at each step: finer than the grid, so it can see half a cell.
    part_array = np.array(list(part_shape.values()))

    # The four quarters of the box are measured apart as well: a shift that all four
    # agree on is a property of the data, not of one neighbourhood.
    half_steps = range(-6, 7)
    quarters = {
        "northWest": (slice(0, cfg.NY // 2), slice(0, cfg.NX // 2)),
        "northEast": (slice(0, cfg.NY // 2), slice(cfg.NX // 2, cfg.NX)),
        "southWest": (slice(cfg.NY // 2, cfg.NY), slice(0, cfg.NX // 2)),
        "southEast": (slice(cfg.NY // 2, cfg.NY), slice(cfg.NX // 2, cfg.NX)),
    }
    whole: dict = {}
    by_quarter: dict[str, dict] = {name: {} for name in quarters}
    for i in half_steps:
        for j in half_steps:
            moved = shapely.transform(part_array, lambda xy: xy + np.array([0.5 * i, 0.5 * j]))
            under = rasterio.features.rasterize(
                [(shape, 1) for shape in moved], out_shape=(cfg.NY, cfg.NX), transform=GRID,
                fill=0, all_touched=False, dtype="uint8").astype(bool) & inner
            whole[(i, j)] = float(roughness[under].mean())
            for name, window in quarters.items():
                by_quarter[name][(i, j)] = float(roughness[window][under[window]].mean())

    alignment["buildingsAgainstTheTerrainInHalfMetres"] = {
        "measure": "the same, with the footprints moved in steps of 0.5 m and rasterised again",
        **shift_test(None, half_steps, 0.5, whole),
        "byQuarterOfTheBox": {
            name: {key: value for key, value in shift_test(None, half_steps, 0.5, values).items()
                   if key in ("atZeroShift", "smallest", "smallestAtShiftM", "smallestIsAtZeroShift")}
            for name, values in by_quarter.items()},
    }

    # 4. The ravine's line against the low line of the terrain. On cross-sections
    # at right angles to the OSM line, every 10 m: the channel is the stretch around
    # the lowest point that stays within 2 m of it.
    waterways = json.loads(cfg.OSM_WATERWAY_FILE.read_bytes())
    way = next(element for element in waterways["elements"] if element["id"] == cfg.RAVINE_WAY_ID)
    es, ns = to_frame.transform([p["lon"] for p in way["geometry"]], [p["lat"] for p in way["geometry"]])
    ravine = LineString(list(zip(es, ns))).intersection(BOX)
    assert ravine.geom_type == "LineString", ravine.geom_type

    def height_at(e: float, n: float) -> float | None:
        col = math.floor((e - cfg.WEST_E) / cfg.CELL_SIZE)
        row = math.floor((cfg.NORTH_N - n) / cfg.CELL_SIZE)
        return float(heights[row, col]) if 0 <= row < cfg.NY and 0 <= col < cfg.NX else None

    half_width, spacing = 100.0, 10.0
    offsets = np.arange(-half_width, half_width + 0.5, 1.0)
    sections = []
    for distance in np.arange(spacing, ravine.length - spacing, spacing):
        here = ravine.interpolate(float(distance))
        ahead = ravine.interpolate(float(distance) + 1.0)
        tx, ty = ahead.x - here.x, ahead.y - here.y
        norm = math.hypot(tx, ty)
        nx_, ny_ = -ty / norm, tx / norm  # to the left of the line's direction
        profile = [height_at(here.x + o * nx_, here.y + o * ny_) for o in offsets]
        if any(value is None for value in profile):
            continue  # the cross-section leaves the box
        profile_array = np.array(profile)
        lowest = int(profile_array.argmin())
        low = lowest
        while low > 0 and profile_array[low - 1] <= profile_array[lowest] + 2.0:
            low -= 1
        high = lowest
        while high < len(offsets) - 1 and profile_array[high + 1] <= profile_array[lowest] + 2.0:
            high += 1
        sections.append({
            "at": float(distance),
            "lineIsInTheChannel": bool(offsets[low] <= 0 <= offsets[high]),
            "channelCentreOffsetM": float((offsets[low] + offsets[high]) / 2),
            "channelWidthM": float(offsets[high] - offsets[low] + 1),
            "channelTouchesTheEndOfTheSection": bool(low == 0 or high == len(offsets) - 1),
            "heightUnderTheLineM": float(profile_array[len(offsets) // 2]),
            "lowestM": float(profile_array[lowest]),
            "banksM": float(max(profile_array[0], profile_array[-1])),
        })
    centre_offsets = np.array([s["channelCentreOffsetM"] for s in sections])
    widths = np.array([s["channelWidthM"] for s in sections])
    depth_under_line = np.array([s["heightUnderTheLineM"] - s["lowestM"] for s in sections])
    alignment["ravineAgainstTheTerrain"] = {
        "osmWayId": cfg.RAVINE_WAY_ID,
        "lengthInTheBoxM": round(ravine.length, 1),
        "crossSections": len(sections),
        "spacingM": spacing,
        "halfWidthM": half_width,
        "channelIs": "the stretch of a cross-section around its lowest point that stays within 2 m of it",
        "sectionsWhereTheLineIsInTheChannel": int(sum(s["lineIsInTheChannel"] for s in sections)),
        "sectionsWhereTheChannelRunsOffTheSection": int(sum(s["channelTouchesTheEndOfTheSection"] for s in sections)),
        "channelWidthM": {"median": float(np.median(widths)), "min": float(widths.min()), "max": float(widths.max())},
        "offsetOfTheChannelCentreFromTheLineM": {
            "median": float(np.median(centre_offsets)),
            "medianAbsolute": float(np.median(np.abs(centre_offsets))),
            "p90Absolute": float(np.percentile(np.abs(centre_offsets), 90)),
            "largestAbsolute": float(np.abs(centre_offsets).max()),
        },
        "terrainUnderTheLineAboveTheLowestOfItsSectionM": {
            "median": round(float(np.median(depth_under_line)), 3),
            "p90": round(float(np.percentile(depth_under_line, 90)), 3),
            "largest": round(float(depth_under_line.max()), 3),
        },
        "depthOfTheChannelBelowItsBanksM": {
            "median": round(float(np.median([s["banksM"] - s["lowestM"] for s in sections])), 3),
        },
    }
    # Building parts near the line: with a channel some 50 m wide, a part within
    # 15 m of the line stands in the channel, or spans it.
    near = rasterio.features.rasterize(
        [(ravine.buffer(15.0), 1)], out_shape=(cfg.NY, cfg.NX), transform=GRID, fill=0, dtype="uint8").astype(bool)
    near_parts = [p["id"] for p in features["building_parts"] if part_shape[p["id"]].distance(ravine) < 15.0]
    alignment["buildingPartsWithin15MOfTheRavineLine"] = {
        "cellsWithin15MOfTheLine": int(near.sum()),
        "ofThemUnderABuildingPart": int((near & (mask == 1)).sum()),
        "parts": near_parts,
    }
    results["alignment"] = alignment

    results["couldNotBeChecked"] = [
        "The position of the buildings on the terrain by elevation: the buildings carry none, and the terrain has no gaps to fit them to.",
        "Heights against any vertical datum: the sources name none.",
        "What changed on the ground between 2015 (terrain) and 2026 (buildings), the 2024 flood included.",
        "That OpenStreetMap coordinates are ETRS89: they are treated as such, and the difference from today's WGS 84 is about 0.9 m (reasoned).",
        "That mask class 1 cells were interpolated by the publisher: reasoned from the footprints.",
    ]
    results["failures"] = failures

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n")
    shown = json.loads(json.dumps(results))
    for key in ("roadsAgainstBuildings", "roadsAgainstParcels", "buildingsAgainstTheTerrain",
                "buildingsAgainstTheTerrainInHalfMetres"):
        for axis in ("alongEastAtZeroNorth", "alongNorthAtZeroEast"):
            shown["alignment"][key][axis] = "(in the results file)"
    print(json.dumps(shown, indent=2, ensure_ascii=False))
    print(f"\nwritten to {out.relative_to(cfg.REPO)}")
    if failures:
        print("FAILED: " + "; ".join(failures))
        sys.exit(1)
    print("all hard checks passed")


if __name__ == "__main__":
    main()
