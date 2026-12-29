"""The second site's event domain, paiporta-domain: from data/raw/ to a Package.

paiporta-pilot's pipeline over the larger box of the test of extent (experiment
025), changed only where several municipalities and the larger box need it: the
Cadastre's files of every municipality of config.MUNICIPALITIES, the terrain window
of the domain, and the names of the sources in the manifest. Every rule is the
pilot's.

This file reads this site's sources: the regional 1 m terrain model of 2015 (ICV),
the Spanish Cadastre for the buildings, their parts and the parcels, and
OpenStreetMap for the roads. It hands a Package to tools/package.py, which knows
the format and no site (docs/adr/008-site-package-version-1.md and
docs/adr/009-multipolygon-geometry.md). The frame, the raw-data paths and the
pinned coordinate operation are in config.py; the reading of the Cadastre's GML is
in catastro.py; how OpenStreetMap ways become roads is shared by every site, in
tools/osm.py.

What is decided for this site is D-038 and the brief of step 2b session 2:
  - the vertical datum is unknown and written as null;
  - a published terrain value is the value of the cell centred on its point;
  - the terrain has no gaps, so nothing is filled; the mask is class 0 "as
    published" and one class for cells whose centre is under a part footprint;
  - heights are assumptions, declared with marker columns: a building's ground is
    the lowest terrain cell under its outline, every part has that base, and a
    part's top is its base plus 3.0 m times its floors above ground.

The build reads only data/raw/ and writes no wall-clock time, so the same inputs
give byte-identical files.

Run through tools/build_site.py.
"""

from __future__ import annotations

import collections
import hashlib
import math
import platform
import sys
from pathlib import Path

import numpy as np
import pyproj
import rasterio
import rasterio.features
import shapely
from affine import Affine

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1])]  # this site's files, then tools/: what every site shares

import catastro  # noqa: E402
import config as cfg  # noqa: E402
import fetch  # noqa: E402
import osm  # noqa: E402
import package  # noqa: E402

SITE_ID = cfg.SITE_ID
TOOL_VERSION = "wadisim-tools 0.5.0"

# The height of one storey above ground (D-038). The Cadastre itself uses 3 m a
# floor below ground: heightBelowGround is exactly 3 m times the floors below
# ground for every part of the municipality (measured, experiment 005).
STOREY_HEIGHT_M = 3.0

MASK_AS_PUBLISHED, MASK_UNDER_PART = 0, 1

GRID_TRANSFORM = Affine(cfg.CELL_SIZE, 0, cfg.WEST_E, 0, -cfg.CELL_SIZE, cfg.NORTH_N)

BUILDINGS_LAYER = "buildings"
PARTS_LAYER = "building_parts"
PARCELS_LAYER = "parcels"
ROADS_LAYER = "roads"
PART_TO_BUILDING = "building"
BUILDING_TO_PARCEL = "parcel"


# --- terrain ---------------------------------------------------------------------


def read_terrain() -> np.ndarray:
    with rasterio.open(cfg.TERRAIN_FILE) as source:
        assert (source.width, source.height) == (cfg.NX, cfg.NY)
        assert source.transform == GRID_TRANSFORM, source.transform
        assert source.crs.to_epsg() == 25830
        heights = source.read(1)
        nodata = source.nodata
    assert heights.dtype == np.float32
    # The source has no gaps in the box: there is nothing to fill.
    assert not (heights == np.float32(nodata)).any(), "the terrain window has a gap"
    assert np.isfinite(heights).all()
    return heights


def build_mask(parts: list[catastro.Feature]) -> np.ndarray:
    under_part = rasterio.features.rasterize(
        [(part.polygons[0], 1) for part in parts],
        out_shape=(cfg.NY, cfg.NX), transform=GRID_TRANSFORM,
        fill=0, all_touched=False, dtype="uint8",
    ).astype(bool)
    mask = np.full((cfg.NY, cfg.NX), MASK_AS_PUBLISHED, dtype=np.uint8)
    mask[under_part] = MASK_UNDER_PART
    return mask


# --- heights, as assumptions -----------------------------------------------------


def millimetre(value: float) -> float:
    """Terrain values are Float32 in the source and carry no more than millimetre
    information; written unrounded they print with false digits."""
    return round(float(value), 3)


def cell_of(e: float, n: float) -> tuple[int, int] | None:
    """Row and column of the grid cell that holds a point, or None outside the grid."""
    col = math.floor((e - cfg.WEST_E) / cfg.CELL_SIZE)
    row = math.floor((cfg.NORTH_N - n) / cfg.CELL_SIZE)
    return (row, col) if 0 <= row < cfg.NY and 0 <= col < cfg.NX else None


def cells_under(geometry) -> tuple[np.ndarray, np.ndarray]:
    """Rows and columns of the grid cells whose centre is inside a geometry."""
    min_e, min_n, max_e, max_n = geometry.bounds
    col0 = max(0, math.floor((min_e - cfg.WEST_E) / cfg.CELL_SIZE))
    col1 = min(cfg.NX, math.ceil((max_e - cfg.WEST_E) / cfg.CELL_SIZE))
    row0 = max(0, math.floor((cfg.NORTH_N - max_n) / cfg.CELL_SIZE))
    row1 = min(cfg.NY, math.ceil((cfg.NORTH_N - min_n) / cfg.CELL_SIZE))
    if col1 <= col0 or row1 <= row0:
        return np.empty(0, dtype=int), np.empty(0, dtype=int)
    window = rasterio.features.rasterize(
        [(geometry, 1)], out_shape=(row1 - row0, col1 - col0),
        transform=Affine(cfg.CELL_SIZE, 0, cfg.WEST_E + col0 * cfg.CELL_SIZE,
                         0, -cfg.CELL_SIZE, cfg.NORTH_N - row0 * cfg.CELL_SIZE),
        fill=0, all_touched=False, dtype="uint8")
    rows, cols = np.nonzero(window)
    return rows + row0, cols + col0


GROUND_FROM_CELLS, GROUND_FROM_INTERIOR_POINT, GROUND_MISSING = "cells", "interiorPoint", "missing"


def ground_of(building: catastro.Feature, heights: np.ndarray) -> tuple[float | None, str]:
    """A building's ground, and how it was found.

    The rule: the lowest terrain cell whose centre is inside the building's outline,
    among the cells of the box. A building with no cell centre inside takes the
    cell that holds an interior point of the part of its outline inside the box. A
    building with no such cell has no ground.
    """
    rows, cols = cells_under(building.geometry)
    if rows.size > 0:
        return millimetre(heights[rows, cols].min()), GROUND_FROM_CELLS
    inside = building.geometry.intersection(catastro.BOX)
    if inside.is_empty or inside.area == 0:
        return None, GROUND_MISSING
    point = inside.representative_point()
    cell = cell_of(point.x, point.y)
    if cell is None:
        return None, GROUND_MISSING
    return millimetre(heights[cell]), GROUND_FROM_INTERIOR_POINT


# --- features --------------------------------------------------------------------


def ring_coordinates(ring) -> list[list[float]]:
    return [[round(x, 3), round(y, 3)] for x, y in ring.coords]


def polygon_rings(polygon) -> list[list[list[float]]]:
    """The ring encoding of the package: the outer ring first, then the holes."""
    return [ring_coordinates(polygon.exterior)] + [
        ring_coordinates(hole) for hole in polygon.interiors]


def multipolygon_rings(feature: catastro.Feature) -> list[list[list[list[float]]]]:
    """The encoding of a multipolygon layer: a list of polygons, each a list of rings."""
    return [polygon_rings(polygon) for polygon in feature.polygons]


def year_of(text: str | None) -> int | None:
    return int(text[:4]) if text and text[:4].isdigit() else None


POLYGON_NOTE = (
    "Rings of [E, N] in metres, rounded to the millimetre. The first ring of a "
    "polygon is its outer boundary, counter-clockwise; further rings are holes, "
    "clockwise; each ring repeats its first point at the end.")
MULTIPOLYGON_NOTE = (
    "A list of polygons under one identity, each a list of rings. " + POLYGON_NOTE)

HEIGHT_UNIT = "m, on the terrain's own heights; the vertical datum is unknown"

BUILDING_COLUMNS = [
    {"name": "hGround", "kind": "number", "unit": HEIGHT_UNIT,
     "description": "Ground at the building: an assumption, derived from the terrain "
                    "(see assumptions); rounded to the millimetre. The source has no "
                    "elevation",
     "source": None, "origin": "derived from an assumption"},
    {"name": "hGroundFromCells", "kind": "boolean",
     "description": "True when hGround is the lowest terrain cell whose centre is "
                    "inside the outline",
     "source": None, "origin": "derived"},
    {"name": "hGroundFromInteriorPoint", "kind": "boolean",
     "description": "True when no cell centre is inside the outline and hGround is "
                    "the cell that holds an interior point of it",
     "source": None, "origin": "derived"},
    {"name": "condition", "kind": "category",
     "description": "Condition of the construction, in the source's wording",
     "source": "conditionOfConstruction", "origin": "published"},
    {"name": "constructionYear", "kind": "number", "unit": "year",
     "description": "Year the construction began",
     "source": "dateOfConstruction/beginning", "origin": "published"},
    {"name": "currentUse", "kind": "category",
     "description": "Current use, in the source's wording",
     "source": "currentUse", "origin": "published"},
    {"name": "dwellings", "kind": "number",
     "description": "Number of dwellings",
     "source": "numberOfDwellings", "origin": "published"},
    {"name": "buildingUnits", "kind": "number",
     "description": "Number of building units",
     "source": "numberOfBuildingUnits", "origin": "published"},
    {"name": "grossFloorArea", "kind": "number", "unit": "m2",
     "description": "Gross floor area as published",
     "source": "officialArea/value", "origin": "published"},
    {"name": "polygons", "kind": "number",
     "description": "Number of polygons of the outline",
     "source": None, "origin": "derived"},
    {"name": "crossesBoxEdge", "kind": "boolean",
     "description": "True when the outline is not entirely inside frame.bbox; the "
                    "building is kept whole",
     "source": None, "origin": "derived"},
]

PART_COLUMNS = [
    {"name": "hBase", "kind": "number", "unit": HEIGHT_UNIT,
     "description": "Base of the part: an assumption, the ground of its building "
                    "(see assumptions)",
     "source": None, "origin": "derived from an assumption"},
    {"name": "hTop", "kind": "number", "unit": HEIGHT_UNIT,
     "description": "Top of the part: an assumption, its base plus a storey height "
                    "times its floors above ground (see assumptions). A part with no "
                    "floor above ground has a top equal to its base",
     "source": None, "origin": "derived from an assumption"},
    {"name": "hBaseAssumed", "kind": "boolean",
     "description": "True when hBase was derived by the assumption; false when the "
                    "building has no ground and hBase is missing",
     "source": None, "origin": "derived"},
    {"name": "hTopAssumed", "kind": "boolean",
     "description": "True when hTop was derived by the assumption; false when hBase "
                    "is missing and hTop is missing with it",
     "source": None, "origin": "derived"},
    {"name": "floorsAboveGround", "kind": "number",
     "description": "Number of floors above ground",
     "source": "numberOfFloorsAboveGround", "origin": "published"},
    {"name": "floorsBelowGround", "kind": "number",
     "description": "Number of floors below ground",
     "source": "numberOfFloorsBelowGround", "origin": "published"},
    {"name": "heightBelowGround", "kind": "number", "unit": "m",
     "description": "Height below ground as published. In Paiporta's file it is 3 m "
                    "times the floors below ground in every part; over these "
                    "municipalities, see the parts layer's heightBelowGroundIsThreeMetresAFloor",
     "source": "heightBelowGround", "origin": "published"},
]

PARCEL_COLUMNS = [
    {"name": "area", "kind": "number", "unit": "m2",
     "description": "Area as published; for a parcel in several pieces, the sum of "
                    "the published areas of the pieces",
     "source": "areaValue", "origin": "published"},
    {"name": "pieces", "kind": "number",
     "description": "Number of features of the source that carry this identity and "
                    "were joined into this one",
     "source": None, "origin": "derived"},
    {"name": "polygons", "kind": "number",
     "description": "Number of polygons of the parcel",
     "source": None, "origin": "derived"},
    {"name": "crossesBoxEdge", "kind": "boolean",
     "description": "True when the parcel is not entirely inside frame.bbox; the "
                    "parcel is kept whole",
     "source": None, "origin": "derived"},
]


# --- the package -----------------------------------------------------------------


def build() -> package.Package:
    cadastre = catastro.load()
    buildings = cadastre.buildings
    parts = [part for building in buildings for part in cadastre.parts_of[building.id]]
    parcels = cadastre.parcels

    heights = read_terrain()
    mask = build_mask(parts)

    # Buildings, with their ground.
    parcel_ids = {parcel.id for parcel in parcels}
    every_building_has_its_parcel = all(building.id in parcel_ids for building in buildings)
    ground: dict[str, float | None] = {}
    how: dict[str, str] = {}
    building_features = []
    for building in buildings:
        ground[building.id], how[building.id] = ground_of(building, heights)
        a = building.attributes
        feature = {
            "id": building.id,
            "values": {
                "hGround": ground[building.id],
                "hGroundFromCells": how[building.id] == GROUND_FROM_CELLS,
                "hGroundFromInteriorPoint": how[building.id] == GROUND_FROM_INTERIOR_POINT,
                "condition": a["conditionOfConstruction"],
                "constructionYear": year_of(a["beginning"]),
                "currentUse": a["currentUse"],
                "dwellings": catastro._number(a["numberOfDwellings"]),
                "buildingUnits": catastro._number(a["numberOfBuildingUnits"]),
                "grossFloorArea": catastro._number(a["value"]),
                "polygons": len(building.polygons),
                "crossesBoxEdge": catastro.crosses_box_edge(building),
            },
            "geometry": multipolygon_rings(building),
        }
        if every_building_has_its_parcel:
            feature["refs"] = {BUILDING_TO_PARCEL: building.id}
        building_features.append(feature)

    # Parts: every part has its building's ground as base, and a top from its floors.
    part_features = []
    for building in buildings:
        base = ground[building.id]
        for part in cadastre.parts_of[building.id]:
            floors = catastro._number(part.attributes["numberOfFloorsAboveGround"])
            assert floors is not None and floors == int(floors) and floors >= 0, part.id
            top = None if base is None else round(base + STOREY_HEIGHT_M * floors, 3)
            part_features.append({
                "id": part.id,
                "values": {
                    "hBase": base,
                    "hTop": top,
                    "hBaseAssumed": base is not None,
                    "hTopAssumed": top is not None,
                    "floorsAboveGround": floors,
                    "floorsBelowGround": catastro._number(part.attributes["numberOfFloorsBelowGround"]),
                    "heightBelowGround": catastro._number(part.attributes["heightBelowGround"]),
                },
                "refs": {PART_TO_BUILDING: building.id},
                "geometry": polygon_rings(part.polygons[0]),
            })

    parcel_features = [
        {
            "id": parcel.id,
            "values": {
                "area": catastro._number(parcel.attributes["areaValue"]),
                "pieces": parcel.pieces,
                "polygons": len(parcel.polygons),
                "crossesBoxEdge": catastro.crosses_box_edge(parcel),
            },
            "geometry": multipolygon_rings(parcel),
        }
        for parcel in parcels
    ]

    road_features = osm.road_features(cfg.OSM_HIGHWAY_FILE, cfg.etrs89_to_frame(), cfg.BOX)
    by_class = collections.Counter(f["values"]["highway"] for f in road_features)
    osm_base = osm.data_timestamp(cfg.OSM_HIGHWAY_FILE)

    ground_counts = collections.Counter(how.values())
    floors_counts = collections.Counter(f["values"]["floorsAboveGround"] for f in part_features)
    edition = "edition of 21 August 2026"
    municipalities = ", ".join(f"{code} {name.title()}" for code, name in cfg.MUNICIPALITIES)

    frame = {
        "horizontalCrs": cfg.HORIZONTAL_CRS,
        "verticalDatum": cfg.VERTICAL_DATUM,
        "units": "metre",
        "origin": {"e": cfg.ORIGIN_E, "n": cfg.ORIGIN_N, "h": cfg.ORIGIN_H},
        "bbox": {"minE": cfg.MIN_E, "minN": cfg.MIN_N,
                 "maxE": cfg.MAX_E, "maxN": cfg.MAX_N},
        "verticalDatumNote": cfg.VERTICAL_DATUM_NOTE,
        "layersInFrameCrs": True,
        "coordinateNote": (
            "Every layer of this package is in the frame CRS: E and N in metres in "
            "EPSG:25830. Heights are in metres on the terrain's own heights, whose "
            "vertical datum is unknown. Nothing is in WGS84 and nothing is relative "
            "to the origin."),
    }
    terrain = package.Terrain(
        heights=heights,
        mask=mask,
        west_e=cfg.WEST_E,
        north_n=cfg.NORTH_N,
        cell_size=cfg.CELL_SIZE,
        source="MDT LiDAR 1 m, province of Valencia, 2015 (Institut Cartogràfic "
               f"Valencià, {cfg.TERRAIN_DATASET}), sheet {cfg.TERRAIN_SHEET}",
        fill={
            "method": "none: the source is published with no gaps in the box, so the "
                      "pipeline fills nothing and every value is the source's own",
            "parameters": {},
        },
        mask_classes=[
            {"value": MASK_AS_PUBLISHED, "label": "as published"},
            {"value": MASK_UNDER_PART,
             "label": "as published, cell centre under a building part footprint: "
                      "interpolated by the publisher (reasoned, not known)"},
        ],
        extras={
            "registration": (
                "The source is registered to points (AREA_OR_POINT=Point), and its "
                "points sit on half metres. A published value is written as the value "
                "of the cell centred on its point, so the cells have whole-metre "
                "edges and the grid lies on frame.bbox."),
            "maskNote": (
                "The publisher interpolated the ground under buildings and does not "
                "publish where. Class 1 marks the cells whose centre is under a "
                "building part footprint of this package. That those cells were "
                "interpolated is reasoned from the footprints, not known from the "
                "source; the footprints are from 2026 and the terrain from 2015."),
        },
    )
    layers = [
        package.Layer(
            name=BUILDINGS_LAYER,
            file="buildings.json",
            geometry="multipolygon",
            identity={"source": "inspireId/localId",
                      "description": "Cadastral reference of the building's parcel, 14 characters"},
            columns=BUILDING_COLUMNS,
            relations=([{"name": BUILDING_TO_PARCEL, "to": PARCELS_LAYER,
                         "description": "The parcel the building stands on: the parcel "
                                        "with the same cadastral reference"}]
                       if every_building_has_its_parcel else []),
            features=building_features,
            extras={
                "source": f"Spanish Cadastre, INSPIRE Buildings, municipalities {municipalities}, {edition}",
                "geometryNote": "The outline of the building as the Cadastre gives it: "
                                "its footprint, which can be several separate polygons "
                                "under one identity. It is not what is drawn: the parts "
                                "are. " + MULTIPOLYGON_NOTE,
                "selection": "Every building of these municipalities' files whose outline "
                             "touches frame.bbox, kept whole",
                "groundCounts": {
                    "fromCellsUnderTheOutline": ground_counts[GROUND_FROM_CELLS],
                    "fromAnInteriorPoint": ground_counts[GROUND_FROM_INTERIOR_POINT],
                    "missing": ground_counts[GROUND_MISSING],
                },
                "parcelRelation": (
                    "declared: every building's reference is the identity of a parcel "
                    "of this package" if every_building_has_its_parcel else
                    "left out: not every building's reference is the identity of a "
                    "parcel of this package"),
            },
        ),
        package.Layer(
            name=PARTS_LAYER,
            file="building_parts.json",
            geometry="polygon",
            identity={"source": "inspireId/localId",
                      "description": "The building's cadastral reference plus _partN"},
            columns=PART_COLUMNS,
            relations=[{"name": PART_TO_BUILDING, "to": BUILDINGS_LAYER,
                        "description": "The building the part belongs to"}],
            features=part_features,
            extras={
                "source": f"Spanish Cadastre, INSPIRE Buildings, municipalities {municipalities}, {edition}",
                "geometryNote": "The footprint of the part: one polygon. " + POLYGON_NOTE,
                "selection": "Every part of the buildings of this package",
                "countByFloorsAboveGround": {str(k): v for k, v in sorted(floors_counts.items())},
                "heightBelowGroundIsThreeMetresAFloor": {
                    "yes": sum(1 for f in part_features if f["values"]["heightBelowGround"] == STOREY_HEIGHT_M * (f["values"]["floorsBelowGround"] or 0)),
                    "no": sum(1 for f in part_features if f["values"]["heightBelowGround"] != STOREY_HEIGHT_M * (f["values"]["floorsBelowGround"] or 0)),
                },
            },
        ),
        package.Layer(
            name=PARCELS_LAYER,
            file="parcels.json",
            geometry="multipolygon",
            identity={"source": "inspireId/localId",
                      "description": "Cadastral reference of the parcel, 14 characters"},
            columns=PARCEL_COLUMNS,
            features=parcel_features,
            extras={
                "source": f"Spanish Cadastre, INSPIRE Cadastral Parcels, municipalities {municipalities}, {edition}",
                "geometryNote": "The parcel as the Cadastre gives it. " + MULTIPOLYGON_NOTE,
                "selection": "Every parcel of these municipalities' files that touches "
                             "frame.bbox, kept whole",
                "joinedIdentities": {
                    "rule": "The source carries some cadastral references on several "
                            "features. The pieces of one reference are joined into one "
                            "feature of several polygons, in the order of the file; the "
                            "polygons themselves are not changed.",
                    "inTheMunicipalities": sum(n["parcelIdentitiesInSeveralPieces"] for n in cadastre.counts["byMunicipality"].values()),
                    "inThisPackage": sum(1 for parcel in parcels if parcel.pieces > 1),
                    "identities": sorted(parcel.id for parcel in parcels if parcel.pieces > 1),
                },
            },
        ),
        package.Layer(
            name=ROADS_LAYER,
            file="roads.json",
            geometry="lines",
            identity={"source": "OSM way id",
                      "description": "OpenStreetMap way id, as a decimal string"},
            columns=osm.ROAD_COLUMNS,
            features=road_features,
            extras={
                "source": f"OpenStreetMap, data timestamp {osm_base}",
                "countByClass": dict(sorted(by_class.items())),
                "geometryNote": osm.ROAD_GEOMETRY_NOTE,
                "transformation": {
                    "from": "OSM longitude and latitude, treated as ETRS89 (EPSG:4258)",
                    "to": cfg.HORIZONTAL_CRS,
                    "operation": "The projection alone: UTM zone 30N on GRS80. "
                                 "EPSG:25830 is ETRS89 in that projection, so there is "
                                 "no datum shift and no grid",
                    "projPipeline": cfg.ETRS89_TO_UTM30_PIPELINE,
                },
            },
        ),
    ]
    assumptions = [
        {"layer": BUILDINGS_LAYER, "columns": ["hGround"], "marker": "hGroundFromCells",
         "rule": "hGround is the lowest terrain cell of this package whose centre is "
                 "inside the building's outline, rounded to the millimetre. Only cells "
                 "of the box count, also for a building that crosses its edge.",
         "parameters": {"cellSize": cfg.CELL_SIZE}},
        {"layer": BUILDINGS_LAYER, "columns": ["hGround"], "marker": "hGroundFromInteriorPoint",
         "rule": "Where no cell centre is inside the outline, hGround is the terrain "
                 "cell that holds an interior point of the part of the outline inside "
                 "the box. A building with no such cell has no hGround.",
         "parameters": {"cellSize": cfg.CELL_SIZE}},
        {"layer": PARTS_LAYER, "columns": ["hBase"], "marker": "hBaseAssumed",
         "rule": "hBase of a part is the hGround of its building: every part of a "
                 "building has the same base.",
         "parameters": {}},
        {"layer": PARTS_LAYER, "columns": ["hTop"], "marker": "hTopAssumed",
         "rule": "hTop = hBase + storeyHeight × floors above ground.",
         "parameters": {"storeyHeight": STOREY_HEIGHT_M}},
    ]

    inputs = [
        (cfg.TERRAIN_FILE, f"terrain: MDT 1 m 2015 (ICV), window of sheet {cfg.TERRAIN_SHEET}"),
        *[(cfg.cadastre_buildings_file(code), f"buildings and building parts: Spanish Cadastre, INSPIRE Buildings, {code} {name.title()}")
          for code, name in cfg.MUNICIPALITIES],
        *[(cfg.cadastre_parcels_file(code), f"parcels: Spanish Cadastre, INSPIRE Cadastral Parcels, {code} {name.title()}")
          for code, name in cfg.MUNICIPALITIES],
        (cfg.OSM_HIGHWAY_FILE, "roads: OpenStreetMap highway ways, Overpass response"),
    ]
    with rasterio.open(cfg.TERRAIN_FILE) as source:
        terrain_values_sha256 = hashlib.sha256(
            np.ascontiguousarray(source.read(1), dtype="<f4").tobytes()).hexdigest()
    provenance = {
        "toolVersion": TOOL_VERSION,
        "inputs": [
            {"path": str(path.relative_to(cfg.REPO)), "sha256": fetch.sha256_file(path),
             "role": role,
             **({"valuesSha256": terrain_values_sha256} if path == cfg.TERRAIN_FILE else {})}
            for path, role in inputs
        ],
        "licensesRef": "data/LICENSES.md",
        "sharing": "A package of this site is not shared before open question 18 of "
                   "docs/DECISIONS.md is settled: the Cadastre's licence forbids "
                   "passing on the original information.",
        "sourceCounts": cadastre.counts,
        "libraries": {
            "python": platform.python_version(),
            "numpy": np.__version__,
            "rasterio": rasterio.__version__,
            "gdal": rasterio.__gdal_version__,
            "shapely": shapely.__version__,
            "geos": shapely.geos_version_string,
            "pyproj": pyproj.__version__,
            "proj": pyproj.proj_version_str,
        },
    }
    return package.Package(
        site_id=SITE_ID,
        frame=frame,
        terrain=terrain,
        layers=layers,
        solids=[{"layer": PARTS_LAYER, "base": "hBase", "top": "hTop",
                 "feature": PART_TO_BUILDING}],
        assumptions=assumptions,
        provenance=provenance,
        network={"layer": ROADS_LAYER, "column": cfg.NETWORK_COLUMN, "speedsKmh": cfg.NETWORK_SPEEDS_KMH,
                 "source": f"tools/sites/{SITE_ID}/config.py", "note": cfg.NETWORK_NOTE},
    )
