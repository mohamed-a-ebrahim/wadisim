"""Analysis of the raw inputs before the build (step 1, task C).

Measures, on data/raw/ only:
  1. Nodata in the AHN4 window: share, split under a 3DBAG footprint and elsewhere,
     and the largest gap.
  2. Terrain against buildings: b3_h_maaiveld minus the AHN4 ground near each
     building (5th percentile of valid DTM cells within 4 m of the footprint).
  3. Buildings by point-cloud source and by construction year.
  4. The scale factor of the projection at the box centre and corners.
  5. The OSM transformation: the grid operation against the session 1 operation.
  6. Part heights from geometry against the published attributes.
  7. The parts' footprints against the LoD 0 footprint.

Prints a summary and writes experiments/001-data-check/results/analysis.json.

Run from the repo root:
  uv run --project tools python tools/sites/valkenburg-pilot/analyze_raw.py
"""

from __future__ import annotations

import collections
import json
import math

import numpy as np
import pyproj
import rasterio
import rasterio.features
import shapely
from affine import Affine
from shapely.geometry import shape
from rasterio.windows import Window

import bag3d
import config as cfg

RESULTS = cfg.REPO / "experiments" / "001-data-check" / "results"
GRID_TRANSFORM = Affine(cfg.CELL_SIZE, 0, cfg.WEST_E, 0, -cfg.CELL_SIZE, cfg.NORTH_N)
CELL_AREA = cfg.CELL_SIZE * cfg.CELL_SIZE


def read_dtm() -> tuple[np.ndarray, np.ndarray]:
    with rasterio.open(cfg.AHN_FILE) as source:
        data = source.read(1)
        valid = data != np.float32(source.nodata)
    return data, valid


def footprint_cells(buildings) -> np.ndarray:
    """Cells whose centre is inside a footprint (GDAL's default rasterisation)."""
    return rasterio.features.rasterize(
        [(b.footprint, 1) for b in buildings],
        out_shape=(cfg.NY, cfg.NX), transform=GRID_TRANSFORM,
        fill=0, all_touched=False, dtype="uint8",
    ).astype(bool)


def nodata_analysis(valid: np.ndarray, under_footprint: np.ndarray) -> dict:
    nodata = ~valid
    total = valid.size
    n_nodata = int(nodata.sum())
    n_under = int((nodata & under_footprint).sum())

    # Gaps as 8-connected regions of nodata cells.
    regions = [
        shape(geometry) for geometry, _ in rasterio.features.shapes(
            nodata.astype("uint8"), mask=nodata, connectivity=8, transform=GRID_TRANSFORM)
    ]
    regions.sort(key=lambda polygon: -polygon.area)
    largest = regions[0]
    largest_area, largest_bounds = largest.area, largest.bounds
    largest_cells = round(largest_area / CELL_AREA)
    # What the largest gap is made of.
    largest_mask = rasterio.features.geometry_mask(
        [largest], out_shape=nodata.shape, transform=GRID_TRANSFORM, invert=True)
    assert int((largest_mask & nodata).sum()) == largest_cells
    largest_under = int((largest_mask & nodata & under_footprint).sum())

    # Depth of the gaps: how many cells a nodata cell is from the nearest valid cell,
    # in 4-connected steps. Grow the valid area one cell at a time until it is full.
    filled = valid.copy()
    depth = 0
    while not filled.all():
        grown = filled.copy()
        grown[1:, :] |= filled[:-1, :]
        grown[:-1, :] |= filled[1:, :]
        grown[:, 1:] |= filled[:, :-1]
        grown[:, :-1] |= filled[:, 1:]
        filled = grown
        depth += 1

    sizes = np.array([round(polygon.area / CELL_AREA) for polygon in regions])
    return {
        "cells_total": total,
        "nodata_cells": n_nodata,
        "nodata_share": n_nodata / total,
        "nodata_under_footprint_cells": n_under,
        "nodata_under_footprint_share_of_box": n_under / total,
        "nodata_elsewhere_cells": n_nodata - n_under,
        "nodata_elsewhere_share_of_box": (n_nodata - n_under) / total,
        "footprint_cells": int(under_footprint.sum()),
        "footprint_cells_with_data": int((valid & under_footprint).sum()),
        "gap_count_8_connected": len(regions),
        "gaps_of_one_cell": int((sizes == 1).sum()),
        "largest_gap_cells": largest_cells,
        "largest_gap_area_m2": largest_area,
        "largest_gap_bounds": largest_bounds,
        "largest_gap_extent_m": [largest_bounds[2] - largest_bounds[0],
                                 largest_bounds[3] - largest_bounds[1]],
        "largest_gap_cells_under_footprint": largest_under,
        "five_largest_gaps_cells": [int(v) for v in sizes[:5]],
        "max_steps_to_valid_cell": depth,
        "max_steps_to_valid_cell_m": depth * cfg.CELL_SIZE,
    }


def terrain_vs_buildings(buildings, dtm: np.ndarray, valid: np.ndarray) -> dict:
    rows = []
    skipped = []
    for building in buildings:
        footprint = building.footprint
        near = footprint.buffer(4.0)
        min_e, min_n, max_e, max_n = near.bounds
        col0 = max(0, math.floor((min_e - cfg.WEST_E) / cfg.CELL_SIZE))
        col1 = min(cfg.NX, math.ceil((max_e - cfg.WEST_E) / cfg.CELL_SIZE))
        row0 = max(0, math.floor((cfg.NORTH_N - max_n) / cfg.CELL_SIZE))
        row1 = min(cfg.NY, math.ceil((cfg.NORTH_N - min_n) / cfg.CELL_SIZE))
        window = Window(col0, row0, col1 - col0, row1 - row0)
        inside = rasterio.features.geometry_mask(
            [near], out_shape=(row1 - row0, col1 - col0),
            transform=rasterio.windows.transform(window, GRID_TRANSFORM), invert=True,
        )
        values = dtm[row0:row1, col0:col1][inside & valid[row0:row1, col0:col1]]
        attributes = building.attributes
        if values.size == 0:
            skipped.append(building.identificatie)
            continue
        ground = float(np.percentile(values.astype(np.float64), 5))
        rows.append({
            "identificatie": building.identificatie,
            "b3_h_maaiveld": attributes["b3_h_maaiveld"],
            "ahn4_ground_p5": ground,
            "difference": attributes["b3_h_maaiveld"] - ground,
            "cells": int(values.size),
            "clipped_by_box": not near.within(bag3d.PILOT_BOX),
            "b3_pw_bron": attributes["b3_pw_bron"],
            "b3_pw_datum": attributes["b3_pw_datum"],
            "oorspronkelijkbouwjaar": attributes["oorspronkelijkbouwjaar"],
            "status": attributes["status"],
        })
    differences = np.array([row["difference"] for row in rows])

    def stats(values: np.ndarray) -> dict:
        return {
            "count": int(values.size),
            "median": float(np.median(values)),
            "p5": float(np.percentile(values, 5)),
            "p95": float(np.percentile(values, 95)),
            "mean": float(values.mean()),
            "max_abs": float(np.abs(values).max()),
            "within_0.10_m": int((np.abs(values) <= 0.10).sum()),
            "within_0.25_m": int((np.abs(values) <= 0.25).sum()),
            "within_0.50_m": int((np.abs(values) <= 0.50).sum()),
            "over_1.00_m": int((np.abs(values) > 1.00).sum()),
        }

    by_source = {}
    for source in sorted({row["b3_pw_bron"] for row in rows}):
        by_source[source] = stats(np.array(
            [row["difference"] for row in rows if row["b3_pw_bron"] == source]))
    interior = np.array([row["difference"] for row in rows if not row["clipped_by_box"]])
    worst = sorted(rows, key=lambda row: -abs(row["difference"]))[:10]
    return {
        "definition": "b3_h_maaiveld minus the 5th percentile of valid AHN4 DTM cells "
                      "whose centre is within 4 m of the union of the parts' footprints",
        "buildings": len(buildings),
        "buildings_without_valid_cells": skipped,
        "buildings_with_buffer_clipped_by_box": sum(row["clipped_by_box"] for row in rows),
        "all": stats(differences),
        "buffer_fully_inside_box": stats(interior),
        "by_source": by_source,
        "min_cells_per_building": int(min(row["cells"] for row in rows)),
        "median_cells_per_building": float(np.median([row["cells"] for row in rows])),
        "ten_worst": worst,
    }


def buildings_by_source_and_age(buildings) -> dict:
    by_source = collections.Counter(
        (b.attributes["b3_pw_bron"], b.attributes["b3_pw_datum"]) for b in buildings)
    years = [b.attributes["oorspronkelijkbouwjaar"] for b in buildings]
    status = collections.Counter(b.attributes["status"] for b in buildings)
    newer = [b for b in buildings if (b.attributes["oorspronkelijkbouwjaar"] or 0) >= 2021]
    return {
        "buildings": len(buildings),
        "parts": sum(len(b.parts) for b in buildings),
        "buildings_by_part_count": dict(collections.Counter(len(b.parts) for b in buildings)),
        "by_source_and_date": [
            {"b3_pw_bron": source, "b3_pw_datum": date, "buildings": count}
            for (source, date), count in sorted(by_source.items())],
        "construction_year_missing": sum(1 for y in years if y is None),
        "construction_year_min": min(y for y in years if y is not None),
        "construction_year_max": max(y for y in years if y is not None),
        "built_2022_or_later": sum(1 for y in years if y is not None and y >= 2022),
        "built_2021": sum(1 for y in years if y == 2021),
        "built_2021_or_later_list": [
            {"identificatie": b.identificatie,
             "oorspronkelijkbouwjaar": b.attributes["oorspronkelijkbouwjaar"],
             "status": b.attributes["status"], "b3_pw_bron": b.attributes["b3_pw_bron"]}
            for b in newer],
        "by_status": dict(status),
        "crossing_box_edge": sum(bag3d.crosses_box_edge(b) for b in buildings),
        "extrusion_fallback": sum(
            1 for b in buildings if b.attributes["b3_extrusie"] != "standard"),
        "roof_min_max_missing": sum(
            1 for b in buildings if b.attributes["b3_h_dak_min"] is None),
    }


def part_height_check(buildings) -> dict:
    """Ruling 1: hBase and hTop from the LoD 1.2 solid against the attributes."""
    single = [b for b in buildings if len(b.parts) == 1]
    base = np.array([b.parts[0].h_base - b.attributes["b3_h_maaiveld"] for b in single])
    top = np.array([b.parts[0].h_top - b.attributes["b3_h_dak_70p"] for b in single])
    worst_base = single[int(np.abs(base).argmax())]
    worst_top = single[int(np.abs(top).argmax())]
    # Buildings whose published roof elevations are exactly 0.0 (a defect in the
    # source: the building stands tens of metres above NAP).
    zero_roof = [b for b in buildings if b.attributes["b3_h_dak_70p"] == 0]
    zero_ids = {b.identificatie for b in zero_roof}
    top_rest = np.array([
        b.parts[0].h_top - b.attributes["b3_h_dak_70p"]
        for b in single if b.identificatie not in zero_ids])
    top_vs_max = np.array([
        b.parts[0].h_top - b.attributes["b3_h_dak_max"]
        for b in single if b.identificatie not in zero_ids])
    top_vs_min = np.array([
        b.parts[0].h_top - b.attributes["b3_h_dak_min"]
        for b in single if b.identificatie not in zero_ids])
    multi = [
        {"identificatie": b.identificatie,
         "b3_h_maaiveld": b.attributes["b3_h_maaiveld"],
         "b3_h_dak_70p": b.attributes["b3_h_dak_70p"],
         "parts": [{"part": p.part_id, "h_base": p.h_base, "h_top": p.h_top,
                    "area_m2": p.footprint.area} for p in b.parts]}
        for b in buildings if len(b.parts) > 1]
    return {
        "single_part_buildings": len(single),
        "max_abs_hbase_minus_maaiveld": float(np.abs(base).max()),
        "max_abs_hbase_building": worst_base.identificatie,
        "hbase_differs_over_2mm": int((np.abs(base) > 0.002).sum()),
        "max_abs_htop_minus_dak_70p": float(np.abs(top).max()),
        "max_abs_htop_building": worst_top.identificatie,
        "buildings_with_roof_attributes_zero": [
            {"identificatie": b.identificatie,
             "b3_h_maaiveld": b.attributes["b3_h_maaiveld"],
             "b3_h_dak_min": b.attributes["b3_h_dak_min"],
             "b3_h_dak_50p": b.attributes["b3_h_dak_50p"],
             "b3_h_dak_70p": b.attributes["b3_h_dak_70p"],
             "b3_h_dak_max": b.attributes["b3_h_dak_max"],
             "h_top_from_solid": b.parts[0].h_top,
             "footprint_area_m2": b.footprint.area} for b in zero_roof],
        "htop_minus_dak_70p_without_zero_roof": {
            "count": int(top_rest.size),
            "min": float(top_rest.min()), "p5": float(np.percentile(top_rest, 5)),
            "median": float(np.median(top_rest)), "p95": float(np.percentile(top_rest, 95)),
            "max": float(top_rest.max()), "max_abs": float(np.abs(top_rest).max()),
            "within_2_mm": int((np.abs(top_rest) <= 0.002).sum()),
            "within_0.10_m": int((np.abs(top_rest) <= 0.10).sum()),
            "within_0.50_m": int((np.abs(top_rest) <= 0.50).sum()),
            "over_1.00_m": int((np.abs(top_rest) > 1.0).sum()),
        },
        "htop_above_dak_max_by_over_2mm": int((top_vs_max > 0.002).sum()),
        "htop_below_dak_min_by_over_2mm": int((top_vs_min < -0.002).sum()),
        "invalid_part_footprints": sum(
            1 for b in buildings for p in b.parts if not p.footprint.is_valid),
        "multi_part_buildings": multi,
    }


def footprint_comparison(buildings, valid: np.ndarray) -> dict:
    """The parts' footprints (LoD 1.2 ground surfaces) against the LoD 0 footprint."""
    lod0_only = np.array([b.lod0.difference(b.footprint).area for b in buildings])
    parts_only = np.array([b.footprint.difference(b.lod0).area for b in buildings])
    symmetric = lod0_only + parts_only

    def cells(geometries) -> np.ndarray:
        return rasterio.features.rasterize(
            [(g, 1) for g in geometries], out_shape=(cfg.NY, cfg.NX),
            transform=GRID_TRANSFORM, fill=0, all_touched=False, dtype="uint8").astype(bool)

    in_lod0 = cells([b.lod0 for b in buildings])
    in_parts = cells([b.footprint for b in buildings])
    nodata = ~valid
    tree = shapely.STRtree([b.footprint for b in buildings])
    left, right = tree.query([b.footprint for b in buildings], predicate="overlaps")
    overlaps = [
        buildings[i].footprint.intersection(buildings[j].footprint).area
        for i, j in zip(left, right) if i < j]
    order = np.argsort(-symmetric)[:5]
    return {
        "lod0_area_m2": float(sum(b.lod0.area for b in buildings)),
        "parts_area_m2": float(sum(b.footprint.area for b in buildings)),
        "lod0_only_area_m2": float(lod0_only.sum()),
        "parts_only_area_m2": float(parts_only.sum()),
        "buildings_differing_over_0.01_m2": int((symmetric > 0.01).sum()),
        "buildings_differing_over_1_m2": int((symmetric > 1).sum()),
        "buildings_differing_over_10_m2": int((symmetric > 10).sum()),
        "largest_differences": [
            {"identificatie": buildings[i].identificatie,
             "lod0_area_m2": buildings[i].lod0.area,
             "parts_area_m2": buildings[i].footprint.area,
             "lod0_only_m2": float(lod0_only[i])} for i in order],
        "cells_in_lod0": int(in_lod0.sum()),
        "cells_in_parts": int(in_parts.sum()),
        "cells_in_lod0_only": int((in_lod0 & ~in_parts).sum()),
        "cells_in_parts_only": int((in_parts & ~in_lod0).sum()),
        "nodata_cells_in_lod0_only": int((nodata & in_lod0 & ~in_parts).sum()),
        "nodata_cells_in_parts_only": int((nodata & in_parts & ~in_lod0).sum()),
        "overlapping_building_pairs": len(overlaps),
        "largest_overlap_m2": float(max(overlaps, default=0.0)),
        "total_overlap_m2": float(sum(overlaps)),
    }


def scale_factor() -> dict:
    rd = pyproj.Proj("EPSG:28992")
    points = {
        "centre": (cfg.ORIGIN_E, cfg.ORIGIN_N),
        "SW": (cfg.MIN_E, cfg.MIN_N), "SE": (cfg.MAX_E, cfg.MIN_N),
        "NE": (cfg.MAX_E, cfg.MAX_N), "NW": (cfg.MIN_E, cfg.MAX_N),
    }
    result = {"proj_version": pyproj.proj_version_str, "points": {}}
    for name, (e, n) in points.items():
        # Longitude and latitude on the projection's own datum (Amersfoort, Bessel).
        lon, lat = rd(e, n, inverse=True)
        factors = rd.get_factors(lon, lat)
        result["points"][name] = {
            "e": e, "n": n, "lon_amersfoort": lon, "lat_amersfoort": lat,
            "meridional_scale": factors.meridional_scale,
            "parallel_scale": factors.parallel_scale,
            "areal_scale": factors.areal_scale,
            "angular_distortion": factors.angular_distortion,
            "meridian_convergence_deg": factors.meridian_convergence,
        }
    k = result["points"]["centre"]["meridional_scale"]
    result["centre_scale_factor"] = k
    result["centre_ppm"] = (k - 1) * 1e6
    result["effect_over_1000_m_in_mm"] = (k - 1) * 1000 * 1000
    return result


def transformation_difference() -> dict:
    grid = cfg.etrs89_to_rd()
    session1 = pyproj.Transformer.from_pipeline(cfg.SESSION1_PIPELINE)
    points = {
        "centre": (cfg.ORIGIN_E, cfg.ORIGIN_N),
        "SW": (cfg.MIN_E, cfg.MIN_N), "SE": (cfg.MAX_E, cfg.MIN_N),
        "NE": (cfg.MAX_E, cfg.MAX_N), "NW": (cfg.MIN_E, cfg.MAX_N),
    }
    result = {"grid_pipeline": cfg.ETRS89_TO_RD_PIPELINE,
              "session1_pipeline": cfg.SESSION1_PIPELINE, "points": {}}
    for name, (e, n) in points.items():
        lon, lat = grid.transform(e, n, direction="INVERSE")
        e_back, n_back = grid.transform(lon, lat)
        e_old, n_old = session1.transform(lon, lat)
        result["points"][name] = {
            "lon_etrs89": lon, "lat_etrs89": lat,
            "grid_round_trip_error_m": math.hypot(e_back - e, n_back - n),
            "session1_minus_grid_dE": e_old - e, "session1_minus_grid_dN": n_old - n,
            "session1_minus_grid_distance": math.hypot(e_old - e, n_old - n),
        }
    return result


def main() -> None:
    dtm, valid = read_dtm()
    everything = bag3d.load_all()
    buildings = bag3d.in_box(everything)
    under = footprint_cells(buildings)

    results = {
        "inputs": {
            "ahn": str(cfg.AHN_FILE.relative_to(cfg.REPO)),
            "bag3d_tiles": list(cfg.BAG3D_TILES),
            "buildings_in_the_four_tiles": len(everything),
            "parts_in_the_four_tiles": sum(len(b.parts) for b in everything),
        },
        "dtm": {
            "min": float(dtm[valid].min()), "max": float(dtm[valid].max()),
            "mean": float(dtm[valid].astype(np.float64).mean()),
        },
        "nodata": nodata_analysis(valid, under),
        "terrain_vs_buildings": terrain_vs_buildings(buildings, dtm, valid),
        "buildings": buildings_by_source_and_age(buildings),
        "part_heights": part_height_check(buildings),
        "footprints": footprint_comparison(buildings, valid),
        "scale_factor": scale_factor(),
        "osm_transformation": transformation_difference(),
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    out = RESULTS / "analysis.json"
    out.write_text(json.dumps(results, indent=2) + "\n")
    print(json.dumps(results, indent=2))
    print(f"\nwritten to {out.relative_to(cfg.REPO)}")


if __name__ == "__main__":
    main()
