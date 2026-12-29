"""The first site's package against its sources (step 1, task E; step 2b, task D).

Reads data/processed/valkenburg-pilot/ and checks it against data/raw/. This is
the one check that knows this site's sources. The contract of the package format
is checked by tools/check_site.py, which names no site.

  - the manifest matches the frame of the brief and the checksums of data/raw/;
  - terrain: size, extent, no nodata, measured cells identical to the AHN extract;
  - mask: classes, counts, agreement with the AHN gaps and the footprints;
  - buildings: identity, order, extent, the outline against the raw LoD 0
    footprint, the crossing flag, the defective roof values, millimetre rounding,
    interiors by mask class;
  - roads: identity, order, extent, the cut flag, classes, samples by mask class;
  - alignment between layers, by shift tests: each vector layer is moved against
    the terrain in 0.5 m steps and must fit best at zero shift.

The checks were written for package version 0, where the parts were nested in the
buildings. The version 1 files are read into that shape at the top of each
section, so the checks and their names are the ones of experiment 001.

Prints a summary, writes the results as JSON, and exits with status 1 if any hard
check fails.

Run from the repo root, after tools/build_site.py:
  uv run --project tools python tools/sites/valkenburg-pilot/check_sources.py --results FILE
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import sys
from pathlib import Path

import numpy as np
import rasterio
import rasterio.features
import shapely
from affine import Affine
from shapely.geometry import LineString, Polygon, box

import bag3d
import config as cfg

PACKAGE = cfg.PROCESSED / cfg.SITE_ID
ROOF_NAMES = {"hRoof70p": "b3_h_dak_70p", "hRoofMin": "b3_h_dak_min",
              "hRoofMax": "b3_h_dak_max"}
DRIVABLE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified",
            "residential", "service", "living_street"}

failures: list[str] = []


def check(name: str, condition: bool) -> bool:
    if not condition:
        failures.append(name)
    return bool(condition)


def sha256(path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# --- shift tests -------------------------------------------------------------------


def raster_overlap(a: np.ndarray, b: np.ndarray, d_col: int, d_row: int) -> int:
    """Cells where a is set and b, moved by (d_col, d_row) cells, is set."""
    ny, nx = a.shape
    a_rows = slice(max(0, d_row), min(ny, ny + d_row))
    a_cols = slice(max(0, d_col), min(nx, nx + d_col))
    b_rows = slice(max(0, -d_row), min(ny, ny - d_row))
    b_cols = slice(max(0, -d_col), min(nx, nx - d_col))
    return int((a[a_rows, a_cols] & b[b_rows, b_cols]).sum())


def points_on(raster: np.ndarray, e: np.ndarray, n: np.ndarray, d_e: float, d_n: float):
    """Share of points, moved by (d_e, d_n) metres, that land on set cells.
    Points that leave the grid are not counted."""
    col = np.floor((e + d_e - cfg.WEST_E) / cfg.CELL_SIZE).astype(int)
    row = np.floor((cfg.NORTH_N - (n + d_n)) / cfg.CELL_SIZE).astype(int)
    inside = (col >= 0) & (col < cfg.NX) & (row >= 0) & (row < cfg.NY)
    return float(raster[row[inside], col[inside]].mean()), int(inside.sum())


def shift_table(score, reach_m: float = 5.0) -> dict:
    """Evaluate score(dE, dN) on a grid of shifts in steps of one cell."""
    steps = np.arange(-reach_m, reach_m + 1e-9, cfg.CELL_SIZE)
    table = {(float(de), float(dn)): score(float(de), float(dn)) for de in steps for dn in steps}
    return table


def summarise_shift(table: dict, best_is_max: bool) -> dict:
    pick = max if best_is_max else min
    best = pick(table, key=table.get)
    at = lambda de, dn: table[(de, dn)]
    return {
        "best_shift_dE_dN_m": list(best),
        "best_value": table[best],
        "value_at_zero": at(0.0, 0.0),
        "value_at_0.5_m": {"E+": at(0.5, 0.0), "E-": at(-0.5, 0.0),
                           "N+": at(0.0, 0.5), "N-": at(0.0, -0.5)},
        "value_at_1_m": {"E+": at(1.0, 0.0), "E-": at(-1.0, 0.0),
                         "N+": at(0.0, 1.0), "N-": at(0.0, -1.0)},
        "value_at_2_m": {"E+": at(2.0, 0.0), "E-": at(-2.0, 0.0),
                         "N+": at(0.0, 2.0), "N-": at(0.0, -2.0)},
        "value_at_5_m": {"E+": at(5.0, 0.0), "E-": at(-5.0, 0.0),
                         "N+": at(0.0, 5.0), "N-": at(0.0, -5.0)},
        "shifts_tested": len(table),
        "step_m": cfg.CELL_SIZE,
    }


def sample_lines(lines: list[LineString], spacing: float = 0.5):
    es, ns = [], []
    for line in lines:
        distances = np.arange(0.0, line.length, spacing)
        points = shapely.line_interpolate_point(line, distances)
        es.append(shapely.get_x(points))
        ns.append(shapely.get_y(points))
    return np.concatenate(es), np.concatenate(ns)


# --- checks --------------------------------------------------------------------------


def ring_encoding_ok(rings) -> bool:
    """ADR-002: every ring closed, the first counter-clockwise, the rest clockwise."""
    for index, ring in enumerate(rings):
        if ring[0] != ring[-1] or len(ring) < 4:
            return False
        if shapely.LinearRing(ring).is_ccw != (index == 0):
            return False
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--results", type=Path, required=True,
                        help="file that receives the results as JSON")
    out = parser.parse_args().results.resolve()
    if cfg.REPO not in out.parents:
        sys.exit("the results file must be inside the lab folder")
    results: dict = {}
    pilot_box = box(cfg.MIN_E, cfg.MIN_N, cfg.MAX_E, cfg.MAX_N)
    transform = Affine(cfg.CELL_SIZE, 0, cfg.WEST_E, 0, -cfg.CELL_SIZE, cfg.NORTH_N)

    # Files.
    results["files"] = {
        path.name: {"bytes": path.stat().st_size, "sha256": sha256(path)}
        for path in sorted(PACKAGE.iterdir())}
    check("package has exactly six files", sorted(results["files"]) == [
        "building_parts.json", "buildings.json", "roads.json", "site.json",
        "terrain-mask.u8", "terrain.f32"])

    # Manifest.
    manifest = json.loads((PACKAGE / "site.json").read_text())
    required = {
        "": ["packageVersion", "siteId", "frame", "terrain", "layers", "solids", "provenance"],
        "frame": ["horizontalCrs", "verticalDatum", "units", "origin", "bbox"],
        "terrain": ["file", "maskFile", "westE", "northN", "cellSize", "nx", "ny",
                    "source", "fill"],
        "provenance": ["toolVersion", "inputs", "licensesRef"],
    }
    missing = [f"{section}.{key}".strip(".") for section, keys in required.items()
               for key in keys
               if key not in (manifest if not section else manifest[section])]
    frame, t = manifest["frame"], manifest["terrain"]
    results["manifest"] = {
        "missing_required_fields": missing,
        "frame_matches_brief": (
            frame["horizontalCrs"] == "EPSG:28992" and frame["verticalDatum"] == "EPSG:5709"
            and frame["origin"] == {"e": 186300, "n": 319500, "h": 0}
            and frame["bbox"] == {"minE": 185800, "minN": 319000,
                                  "maxE": 186800, "maxN": 320000}),
        "inputs_checksums_match_raw": all(
            cfg.sha256_file(cfg.REPO / item["path"]) == item["sha256"]
            for item in manifest["provenance"]["inputs"]),
        "inputs": len(manifest["provenance"]["inputs"]),
        "fill": t["fill"],
        "mask_classes": t["maskClasses"],
    }
    check("manifest has every required field", not missing)
    check("frame matches the brief", results["manifest"]["frame_matches_brief"])
    check("input checksums match data/raw", results["manifest"]["inputs_checksums_match_raw"])

    # Terrain and mask.
    terrain_bytes = (PACKAGE / t["file"]).stat().st_size
    terrain = np.fromfile(PACKAGE / t["file"], dtype="<f4").reshape(t["ny"], t["nx"])
    mask = np.fromfile(PACKAGE / t["maskFile"], dtype=np.uint8).reshape(t["ny"], t["nx"])
    with rasterio.open(cfg.AHN_FILE) as source:
        raw = source.read(1)
        raw_valid = raw != np.float32(source.nodata)
        raw_bounds = tuple(source.bounds)
    extent = (t["westE"], t["northN"] - t["ny"] * t["cellSize"],
              t["westE"] + t["nx"] * t["cellSize"], t["northN"])
    counts = np.bincount(mask.ravel(), minlength=3)
    measured = mask == 0
    results["terrain"] = {
        "bytes": terrain_bytes,
        "expected_bytes": t["nx"] * t["ny"] * 4,
        "extent_minE_minN_maxE_maxN": extent,
        "extent_equals_box": extent == (cfg.MIN_E, cfg.MIN_N, cfg.MAX_E, cfg.MAX_N),
        "raw_extract_extent": raw_bounds,
        "all_finite": bool(np.isfinite(terrain).all()),
        "cells_equal_to_source_nodata_value": int((terrain == np.float32(3.4028234663852886e38)).sum()),
        "min": float(terrain.min()), "max": float(terrain.max()),
        "measured_min": float(terrain[measured].min()),
        "measured_max": float(terrain[measured].max()),
        "filled_min": float(terrain[~measured].min()),
        "filled_max": float(terrain[~measured].max()),
        "measured_cells_bit_identical_to_ahn": bool(
            np.array_equal(terrain[measured], raw[measured])),
        "mask_measured_equals_ahn_valid": bool(np.array_equal(measured, raw_valid)),
        "mask_values": sorted(int(v) for v in np.unique(mask)),
        "mask_cell_counts": {str(i): int(counts[i]) for i in range(3)},
        "mask_cell_shares": {str(i): float(counts[i] / mask.size) for i in range(3)},
        "mask_counts_match_manifest": t["maskCellCounts"] == {
            str(i): int(counts[i]) for i in range(3)},
    }
    check("terrain file size", terrain_bytes == t["nx"] * t["ny"] * 4)
    check("terrain extent equals the box", results["terrain"]["extent_equals_box"])
    check("terrain has no nodata", results["terrain"]["all_finite"]
          and results["terrain"]["cells_equal_to_source_nodata_value"] == 0)
    check("measured cells identical to AHN", results["terrain"]["measured_cells_bit_identical_to_ahn"])
    check("mask class 0 equals AHN valid cells", results["terrain"]["mask_measured_equals_ahn_valid"])
    check("mask values are 0, 1, 2", results["terrain"]["mask_values"] == [0, 1, 2])
    check("mask counts match the manifest", results["terrain"]["mask_counts_match_manifest"])

    # Buildings.
    # The version 1 files, read into the shape the checks below were written for:
    # one record per building with its attributes, its outline and its parts.
    entries = {entry["name"]: entry for entry in manifest["layers"]}
    building_entry, part_entry, road_entry = (
        entries[name] for name in ("buildings", "building_parts", "roads"))
    building_file = json.loads((PACKAGE / building_entry["file"]).read_text())
    part_file = json.loads((PACKAGE / part_entry["file"]).read_text())
    parts_of = collections.defaultdict(list)
    for part in part_file["features"]:
        parts_of[part["refs"]["building"]].append(
            {"partId": part["id"], **part["values"], "footprint": part["geometry"]})
    layer = {
        "crs": building_file["crs"],
        "count": building_file["count"],
        "features": [
            {"identificatie": f["id"], **f["values"], "outline": f["geometry"],
             "parts": parts_of[f["id"]]}
            for f in building_file["features"]],
    }
    check("every part belongs to a building of the package",
          sum(len(v) for v in parts_of.values()) == len(part_file["features"])
          and set(parts_of) <= {f["id"] for f in building_file["features"]})
    features = layer["features"]
    ids = [f["identificatie"] for f in features]
    polygons = {
        f["identificatie"]: [Polygon(p["footprint"][0], p["footprint"][1:]) for p in f["parts"]]
        for f in features}
    unions = {key: shapely.union_all(parts) for key, parts in polygons.items()}
    outlines = {f["identificatie"]: Polygon(f["outline"][0], f["outline"][1:])
                for f in features}
    all_coords = np.array(
        [xy for f in features for p in f["parts"] for ring in p["footprint"] for xy in ring]
        + [xy for f in features for ring in f["outline"] for xy in ring])
    # The crossing flag is decided by the outline (ADR-002 as accepted).
    flag_ok = all(
        f["crossesBoxEdge"] == (not outlines[f["identificatie"]].within(pilot_box))
        for f in features)
    flag_by_parts = sum(not u.within(pilot_box) for u in unions.values())
    overhang = max(
        max(cfg.MIN_E - u.bounds[0], cfg.MIN_N - u.bounds[1],
            u.bounds[2] - cfg.MAX_E, u.bounds[3] - cfg.MAX_N)
        for geometries in (unions, outlines) for u in geometries.values())

    # Against the raw tiles: the outline, the defect rule and the rounding.
    raw_buildings = {b.identificatie: b for b in bag3d.load_all()}
    outline_equals_raw = all(
        outlines[key].equals_exact(raw_buildings[key].lod0, 0.0) for key in ids)
    outline_area = sum(o.area for o in outlines.values())
    parts_area = sum(u.area for u in unions.values())
    defects = building_entry["sourceDefects"]
    rule_ids = sorted(
        key for key in ids
        if raw_buildings[key].attributes["b3_h_dak_max"]
        < raw_buildings[key].attributes["b3_h_maaiveld"])
    null_ids = sorted(f["identificatie"] for f in features
                      if any(f[name] is None for name in ROOF_NAMES))
    all_null_ids = sorted(f["identificatie"] for f in features
                          if all(f[name] is None for name in ROOF_NAMES))
    elevations_rounded = all(
        f["hGround"] == round(raw_buildings[f["identificatie"]].attributes["b3_h_maaiveld"], 3)
        and all(f[name] is None
                or f[name] == round(raw_buildings[f["identificatie"]].attributes[source], 3)
                for name, source in ROOF_NAMES.items())
        for f in features)
    longest_number = max(
        len(repr(f[name])) for f in features for name in ("hGround", *ROOF_NAMES)
        if f[name] is not None)
    footprint_cells = rasterio.features.rasterize(
        [(polygon, 1) for parts in polygons.values() for polygon in parts],
        out_shape=mask.shape, transform=transform, fill=0, all_touched=False,
        dtype="uint8").astype(bool)
    interior = np.bincount(mask[footprint_cells], minlength=3)

    # Per building: which mask class holds most of its cells.
    labels = rasterio.features.rasterize(
        [(unions[key], index + 1) for index, key in enumerate(ids)],
        out_shape=mask.shape, transform=transform, fill=0, all_touched=False, dtype="int32")
    per_building = np.zeros((len(ids) + 1, 3), dtype=np.int64)
    np.add.at(per_building, (labels.ravel(), mask.ravel()), 1)
    per_building = per_building[1:]
    cells_per_building = per_building.sum(axis=1)
    with_cells = cells_per_building > 0
    share_filled = np.divide(per_building[:, 1], cells_per_building,
                             out=np.zeros(len(ids)), where=with_cells)
    mostly_measured = [
        {"identificatie": ids[i], "cells": int(cells_per_building[i]),
         "share_class_1": float(share_filled[i]),
         "pointCloudSource": features[i]["pointCloudSource"],
         "constructionYear": features[i]["constructionYear"],
         "status": features[i]["status"]}
        for i in np.flatnonzero(with_cells & (share_filled < 0.5))]
    mostly_measured.sort(key=lambda row: -row["cells"])
    results["buildings"] = {
        "count": len(features),
        "count_matches_manifest": len(features) == building_entry["count"] == layer["count"],
        "parts": sum(len(f["parts"]) for f in features),
        "buildings_by_part_count": dict(collections.Counter(len(f["parts"]) for f in features)),
        "ids_unique": len(set(ids)) == len(ids),
        "ids_sorted": ids == sorted(ids),
        "ids_match_pattern": all(re.fullmatch(r"NL\.IMBAG\.Pand\.\d{16}", i) for i in ids),
        "crs_stated": layer["crs"],
        "extent_minE_minN_maxE_maxN": [float(all_coords[:, 0].min()), float(all_coords[:, 1].min()),
                                       float(all_coords[:, 0].max()), float(all_coords[:, 1].max())],
        "coordinates_on_millimetre": bool(np.array_equal(all_coords, np.round(all_coords, 3))),
        "crossing_box_edge": sum(f["crossesBoxEdge"] for f in features),
        "crossing_flag_consistent": flag_ok,
        "crossing_box_edge_if_decided_by_parts": int(flag_by_parts),
        "outline_present_for_every_building": all("outline" in f for f in features),
        "outline_equals_raw_lod0": outline_equals_raw,
        "outline_ring_encoding_ok": all(ring_encoding_ok(f["outline"]) for f in features),
        "part_ring_encoding_ok": all(
            ring_encoding_ok(p["footprint"]) for f in features for p in f["parts"]),
        "invalid_outlines": sum(1 for o in outlines.values() if not o.is_valid),
        "outlines_with_holes": sum(1 for f in features if len(f["outline"]) > 1),
        "outline_area_m2": float(outline_area),
        "parts_union_area_m2": float(parts_area),
        "every_outline_has_area_inside_box": all(
            o.intersection(pilot_box).area > 0 for o in outlines.values()),
        "source_defects_rule": defects["rule"],
        "source_defects_attributes": defects["columns"],
        "source_defects_count": defects["count"],
        "source_defects_identities": defects["identities"],
        "source_defects_match_rule_on_raw": defects["identities"] == rule_ids
        and defects["count"] == len(rule_ids),
        "null_roof_values_only_for_defects": null_ids == all_null_ids == defects["identities"],
        "roof_values_at_or_below_ground": [
            f["identificatie"] for f in features
            if f["hRoofMax"] is not None and f["hRoofMax"] <= f["hGround"]],
        "building_elevations_equal_raw_rounded_to_mm": elevations_rounded,
        "longest_building_elevation_as_text": int(longest_number),
        "all_have_area_inside_box": all(
            u.intersection(pilot_box).area > 0 for u in unions.values()),
        "largest_overhang_outside_box_m": float(overhang),
        "invalid_footprints": sum(
            1 for parts in polygons.values() for polygon in parts if not polygon.is_valid),
        "roof_elevations_equal_zero": [f["identificatie"] for f in features if f["hRoof70p"] == 0],
        "hTop_below_hBase": sum(1 for f in features for p in f["parts"] if p["hTop"] <= p["hBase"]),
        "interior_cells": int(footprint_cells.sum()),
        "interior_cells_by_mask_class": {str(i): int(interior[i]) for i in range(3)},
        "interior_share_class_1": float(interior[1] / footprint_cells.sum()),
        "interior_share_class_0": float(interior[0] / footprint_cells.sum()),
        "filled_cells_under_footprints_share": float(interior[1] / (counts[1] + counts[2])),
        "buildings_with_no_cell_centre_inside": int((~with_cells).sum()),
        "buildings_mostly_class_1": int((with_cells & (share_filled >= 0.5)).sum()),
        "buildings_mostly_class_0": len(mostly_measured),
        "buildings_fully_class_1": int((with_cells & (share_filled == 1.0)).sum()),
        "buildings_mostly_class_0_list": mostly_measured,
        "mostly_class_0_by_source": dict(collections.Counter(
            row["pointCloudSource"] for row in mostly_measured)),
        "mostly_class_0_built_2021_or_later": sum(
            1 for row in mostly_measured if row["constructionYear"] >= 2021),
    }
    b = results["buildings"]
    check("building count matches the manifest", b["count_matches_manifest"])
    check("building ids unique, sorted, well-formed",
          b["ids_unique"] and b["ids_sorted"] and b["ids_match_pattern"])
    check("crossing flag consistent", b["crossing_flag_consistent"])
    check("every building has an outline equal to the raw LoD 0 footprint",
          b["outline_present_for_every_building"] and b["outline_equals_raw_lod0"])
    check("ring encoding of outlines and part footprints",
          b["outline_ring_encoding_ok"] and b["part_ring_encoding_ok"])
    check("no invalid outline", b["invalid_outlines"] == 0)
    check("every outline has area inside the box", b["every_outline_has_area_inside_box"])
    check("sourceDefects matches the rule applied to the raw tiles",
          b["source_defects_match_rule_on_raw"])
    check("roof values are null for exactly the buildings in sourceDefects",
          b["null_roof_values_only_for_defects"])
    check("no roof value of zero or below ground remains",
          not b["roof_elevations_equal_zero"] and not b["roof_values_at_or_below_ground"])
    check("building-level elevations are the raw values rounded to the millimetre",
          b["building_elevations_equal_raw_rounded_to_mm"])
    check("every building has area inside the box", b["all_have_area_inside_box"])
    check("no mask class 2 inside a footprint", interior[2] == 0)
    check("building interiors are mostly class 1", b["interior_share_class_1"] > 0.5)

    # Roads.
    road_file = json.loads((PACKAGE / road_entry["file"]).read_text())
    road_layer = {
        "crs": road_file["crs"],
        "count": road_file["count"],
        "features": [{"osmWayId": f["id"], **f["values"], "lines": f["geometry"]}
                     for f in road_file["features"]],
    }
    roads = road_layer["features"]
    road_ids = [f["osmWayId"] for f in roads]
    road_coords = np.array([xy for f in roads for line in f["lines"] for xy in line])
    raw_osm = {str(e["id"]): e for e in json.loads(cfg.OSM_HIGHWAY_FILE.read_bytes())["elements"]}
    on_edge = lambda p: (p[0] in (cfg.MIN_E, cfg.MAX_E)) or (p[1] in (cfg.MIN_N, cfg.MAX_N))
    cut_touch_edge = all(
        any(on_edge(line[0]) or on_edge(line[-1]) for line in f["lines"])
        for f in roads if f["cut"])
    uncut_complete = all(
        len(f["lines"]) == 1 and len(f["lines"][0]) <= len(raw_osm[f["osmWayId"]]["geometry"])
        for f in roads if not f["cut"])
    road_lines = [LineString(line) for f in roads for line in f["lines"]]
    drivable_lines = [LineString(line) for f in roads if f["highway"] in DRIVABLE
                      for line in f["lines"]]
    e_all, n_all = sample_lines(road_lines)
    e_drive, n_drive = sample_lines(drivable_lines)

    def class_shares(e, n) -> dict:
        col = np.clip(np.floor((e - cfg.WEST_E) / cfg.CELL_SIZE).astype(int), 0, cfg.NX - 1)
        row = np.clip(np.floor((cfg.NORTH_N - n) / cfg.CELL_SIZE).astype(int), 0, cfg.NY - 1)
        c = np.bincount(mask[row, col], minlength=3)
        return {"samples": int(c.sum()), **{f"class_{i}": float(c[i] / c.sum()) for i in range(3)}}

    results["roads"] = {
        "count": len(roads),
        "count_matches_manifest": len(roads) == road_entry["count"] == road_layer["count"],
        "ways_in_raw_response": len(raw_osm),
        "ways_entirely_outside_box": len(raw_osm) - len(roads),
        "ids_unique": len(set(road_ids)) == len(road_ids),
        # Version 1 sorts every layer by identity as a string (ADR-008).
        "ids_sorted": road_ids == sorted(road_ids),
        "crs_stated": road_layer["crs"],
        "extent_minE_minN_maxE_maxN": [float(road_coords[:, 0].min()), float(road_coords[:, 1].min()),
                                       float(road_coords[:, 0].max()), float(road_coords[:, 1].max())],
        "all_coordinates_inside_box": bool(
            (road_coords[:, 0] >= cfg.MIN_E).all() and (road_coords[:, 0] <= cfg.MAX_E).all()
            and (road_coords[:, 1] >= cfg.MIN_N).all() and (road_coords[:, 1] <= cfg.MAX_N).all()),
        "coordinates_on_millimetre": bool(np.array_equal(road_coords, np.round(road_coords, 3))),
        "count_by_class": dict(sorted(collections.Counter(f["highway"] for f in roads).items())),
        "drivable_classes": sorted(DRIVABLE & {f["highway"] for f in roads}),
        "drivable_count": sum(1 for f in roads if f["highway"] in DRIVABLE),
        "cut": sum(f["cut"] for f in roads),
        "cut_roads_touch_the_box_edge": cut_touch_edge,
        "uncut_roads_are_one_piece": uncut_complete,
        "features_with_several_pieces": sum(1 for f in roads if len(f["lines"]) > 1),
        "pieces": sum(len(f["lines"]) for f in roads),
        "closed_rings": sum(f["closedRing"] for f in roads),
        "closed_rings_by_class": dict(sorted(collections.Counter(
            f["highway"] for f in roads if f["closedRing"]).items())),
        "area_tag_values": dict(collections.Counter(
            f["area"] for f in roads if f["area"] is not None)),
        "area_tag_by_class": dict(sorted(collections.Counter(
            f["highway"] for f in roads if f["area"] is not None).items())),
        "closed_rings_without_area_tag": sum(
            1 for f in roads if f["closedRing"] and f["area"] is None),
        "named": sum(1 for f in roads if f["name"] is not None),
        "total_length_m": float(sum(line.length for line in road_lines)),
        "drivable_length_m": float(sum(line.length for line in drivable_lines)),
        "samples_by_mask_class_all": class_shares(e_all, n_all),
        "samples_by_mask_class_drivable": class_shares(e_drive, n_drive),
    }
    r = results["roads"]
    check("road count matches the manifest", r["count_matches_manifest"])
    check("road ids unique and sorted", r["ids_unique"] and r["ids_sorted"])
    check("roads inside the box", r["all_coordinates_inside_box"])
    check("cut roads touch the box edge", r["cut_roads_touch_the_box_edge"])
    check("uncut roads are one piece", r["uncut_roads_are_one_piece"])

    # Alignment by shift tests.
    gaps = ~raw_valid
    building_shift = shift_table(lambda de, dn: raster_overlap(
        gaps, footprint_cells, round(de / cfg.CELL_SIZE), round(-dn / cfg.CELL_SIZE)))
    road_shift = shift_table(
        lambda de, dn: points_on(footprint_cells, e_drive, n_drive, de, dn)[0])
    road_gap_shift = shift_table(
        lambda de, dn: points_on(gaps, e_drive, n_drive, de, dn)[0])

    # Waterways are not in the package; they test OSM against the terrain gaps.
    transformer = cfg.etrs89_to_rd()
    water = json.loads(cfg.OSM_WATERWAY_FILE.read_bytes())["elements"]
    river_lines = []
    for element in water:
        if element["tags"].get("waterway") != "river":
            continue
        es, ns = transformer.transform(
            [p["lon"] for p in element["geometry"]], [p["lat"] for p in element["geometry"]])
        clipped = LineString(list(zip(es, ns))).intersection(pilot_box)
        river_lines.extend(
            part for part in getattr(clipped, "geoms", [clipped])
            if part.geom_type == "LineString" and part.length > 0)
    e_river, n_river = sample_lines(river_lines)
    water_cells = mask == 2
    river_shift = shift_table(
        lambda de, dn: points_on(water_cells, e_river, n_river, de, dn)[0], reach_m=10.0)

    results["alignment"] = {
        "buildings_vs_terrain": {
            "measure": "AHN4 nodata cells that fall under the footprints when the "
                       "footprints are moved by (dE, dN); higher is better",
            **summarise_shift(building_shift, best_is_max=True)},
        "roads_vs_buildings": {
            "measure": "share of samples along roads for vehicles (every 0.5 m) that "
                       "land on a footprint cell when the roads are moved by (dE, dN); "
                       "lower is better",
            "samples": int(e_drive.size),
            **summarise_shift(road_shift, best_is_max=False)},
        "roads_vs_terrain_gaps": {
            "measure": "share of the same samples that land on an AHN4 nodata cell "
                       "when the roads are moved by (dE, dN); lower is better",
            "samples": int(e_drive.size),
            **summarise_shift(road_gap_shift, best_is_max=False)},
        "river_vs_terrain_gaps": {
            "measure": "share of samples along OSM waterway=river lines (every 0.5 m) "
                       "that land on a mask class 2 cell when the lines are moved by "
                       "(dE, dN); higher is better. The river is not in the package",
            "samples": int(e_river.size),
            "river_length_in_box_m": float(sum(line.length for line in river_lines)),
            **{k: v for k, v in summarise_shift(river_shift, best_is_max=True).items()
               if k != "value_at_5_m"},
        },
    }
    best = results["alignment"]["buildings_vs_terrain"]["best_shift_dE_dN_m"]
    check("buildings fit the terrain gaps best at zero shift", best == [0.0, 0.0])

    results["failures"] = failures
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, indent=2) + "\n")

    shown = json.loads(json.dumps(results))
    shown["buildings"]["buildings_mostly_class_0_list"] = (
        shown["buildings"]["buildings_mostly_class_0_list"][:10])
    print(json.dumps(shown, indent=2))
    print(f"\nwritten to {out.relative_to(cfg.REPO)}")
    if failures:
        print("FAILED: " + "; ".join(failures))
        sys.exit(1)
    print("all hard checks passed")


if __name__ == "__main__":
    main()
