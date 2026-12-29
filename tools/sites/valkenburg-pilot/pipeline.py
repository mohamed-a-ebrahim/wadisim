"""The first site, valkenburg-pilot: from data/raw/ to a Package.

This file reads this site's sources: AHN4 for the terrain, 3DBAG for the
buildings and their parts, OpenStreetMap for the roads. It hands a Package to
tools/package.py, which knows the format and no site
(docs/adr/008-site-package-version-1.md). The frame, the raw-data paths and the
pinned coordinate operation are in config.py; the CityJSON reading is in
bag3d.py; how OpenStreetMap ways become roads is shared by every site, in
tools/osm.py.

The build reads only data/raw/ and writes no wall-clock time, so the same inputs
give byte-identical files.

Run through tools/build_site.py.
"""

from __future__ import annotations

import collections
import hashlib
import platform
import sys
from pathlib import Path

import numpy as np
import pyproj
import rasterio
import rasterio.features
import rasterio.fill
import shapely
from affine import Affine

sys.path.insert(1, str(Path(__file__).resolve().parents[2]))  # tools/: the modules every site shares

import bag3d  # noqa: E402
import config as cfg  # noqa: E402
import osm  # noqa: E402
import package  # noqa: E402

SITE_ID = cfg.SITE_ID
TOOL_VERSION = "wadisim-tools 0.5.0"

# Terrain fill (step 1 brief, task D): inverse-distance interpolation from the
# valid cells around each gap, no smoothing. The deepest gap cell in the box is 77
# cells from valid data (experiment 001); 200 cells leaves a wide margin, and the
# result is the same for any distance from 77 cells up (measured).
FILL_MAX_SEARCH_DISTANCE_CELLS = 200
FILL_SMOOTHING_ITERATIONS = 0

MASK_MEASURED, MASK_FILLED_BUILDING, MASK_FILLED_ELSEWHERE = 0, 1, 2

GRID_TRANSFORM = Affine(cfg.CELL_SIZE, 0, cfg.WEST_E, 0, -cfg.CELL_SIZE, cfg.NORTH_N)


# --- terrain ---------------------------------------------------------------------


def build_terrain(buildings) -> tuple[np.ndarray, np.ndarray]:
    with rasterio.open(cfg.AHN_FILE) as source:
        assert (source.width, source.height) == (cfg.NX, cfg.NY)
        assert source.transform == GRID_TRANSFORM, source.transform
        assert source.crs.to_epsg() == 28992
        raw = source.read(1)
        valid = raw != np.float32(source.nodata)
    assert raw.dtype == np.float32

    image = np.where(valid, raw, np.float32(0)).astype(np.float32)
    filled = rasterio.fill.fillnodata(
        image, mask=valid.astype(np.uint8),
        max_search_distance=FILL_MAX_SEARCH_DISTANCE_CELLS,
        smoothing_iterations=FILL_SMOOTHING_ITERATIONS,
    )
    assert filled.dtype == np.float32 and filled.shape == (cfg.NY, cfg.NX)
    # Measured cells are untouched, and no gap remains: every filled cell has a
    # finite value inside the range of the measured terrain.
    assert np.array_equal(filled[valid], raw[valid])
    assert np.isfinite(filled).all()
    low, high = raw[valid].min(), raw[valid].max()
    assert (filled[~valid] >= low).all() and (filled[~valid] <= high).all(), "a gap remains"

    under_footprint = rasterio.features.rasterize(
        [(part.footprint, 1) for b in buildings for part in b.parts],
        out_shape=(cfg.NY, cfg.NX), transform=GRID_TRANSFORM,
        fill=0, all_touched=False, dtype="uint8",
    ).astype(bool)
    mask = np.full((cfg.NY, cfg.NX), MASK_MEASURED, dtype=np.uint8)
    mask[~valid & under_footprint] = MASK_FILLED_BUILDING
    mask[~valid & ~under_footprint] = MASK_FILLED_ELSEWHERE
    return filled, mask


# --- buildings and their parts ---------------------------------------------------


def ring_coordinates(ring) -> list[list[float]]:
    return [[round(x, 3), round(y, 3)] for x, y in ring.coords]


def polygon_rings(polygon) -> list[list[list[float]]]:
    """The ring encoding of the package: the outer ring first, then the holes."""
    return [ring_coordinates(polygon.exterior)] + [
        ring_coordinates(hole) for hole in polygon.interiors]


# The published roof values the package carries, by package name. When the building
# has defective roof values (bag3d.Building.has_defective_roof_values) all of them
# are written as null: a defective source value is missing, never a number.
ROOF_ATTRIBUTES = {
    "hRoof70p": "b3_h_dak_70p",
    "hRoofMin": "b3_h_dak_min",
    "hRoofMax": "b3_h_dak_max",
}
SOURCE_DEFECT_RULE = (
    "When the published roof maximum (b3_h_dak_max) is below the published ground "
    "(b3_h_maaiveld), the published roof values are written as null.")

BUILDINGS_LAYER = "buildings"
PARTS_LAYER = "building_parts"
ROADS_LAYER = "roads"
PART_TO_BUILDING = "building"


def millimetre(value: float) -> float:
    """Published elevations are Float32 in the source and carry no more than
    millimetre information; written unrounded they print with false digits."""
    return round(value, 3)


def building_feature(building: bag3d.Building) -> dict:
    a = building.attributes
    defective = building.has_defective_roof_values
    return {
        "id": building.identificatie,
        "values": {
            "hGround": millimetre(a["b3_h_maaiveld"]),
            **{name: None if defective else millimetre(a[source])
               for name, source in ROOF_ATTRIBUTES.items()},
            "pointCloudSource": a["b3_pw_bron"],
            "pointCloudYear": a["b3_pw_datum"],
            "constructionYear": a["oorspronkelijkbouwjaar"],
            "status": a["status"],
            "crossesBoxEdge": bag3d.crosses_box_edge(building),
        },
        "geometry": polygon_rings(building.lod0),
    }


def part_features(building: bag3d.Building) -> list[dict]:
    return [
        {
            "id": part.part_id,
            "values": {"hBase": part.h_base, "hTop": part.h_top},
            "refs": {PART_TO_BUILDING: building.identificatie},
            "geometry": polygon_rings(part.footprint),
        }
        for part in building.parts
    ]


POLYGON_NOTE = (
    "A 2D polygon as a list of rings of [E, N] in metres, rounded to the millimetre. "
    "First ring outer and counter-clockwise, further rings holes and clockwise; each "
    "ring repeats its first point at the end.")

BUILDING_COLUMNS = [
    {"name": "hGround", "kind": "number", "unit": "m above NAP",
     "description": "Ground level at the building, rounded to the millimetre",
     "source": "b3_h_maaiveld", "origin": "published"},
    {"name": "hRoof70p", "kind": "number", "unit": "m above NAP",
     "description": "70th percentile of the roof elevation, rounded to the "
                    "millimetre; missing for the buildings in sourceDefects",
     "source": "b3_h_dak_70p", "origin": "published"},
    {"name": "hRoofMin", "kind": "number", "unit": "m above NAP",
     "description": "Lowest roof elevation, rounded to the millimetre; missing for "
                    "the buildings in sourceDefects",
     "source": "b3_h_dak_min", "origin": "published"},
    {"name": "hRoofMax", "kind": "number", "unit": "m above NAP",
     "description": "Highest roof elevation, rounded to the millimetre; missing for "
                    "the buildings in sourceDefects",
     "source": "b3_h_dak_max", "origin": "published"},
    {"name": "pointCloudSource", "kind": "category",
     "description": "AHN version of the point cloud the model was built from",
     "source": "b3_pw_bron", "origin": "published"},
    {"name": "pointCloudYear", "kind": "number", "unit": "year",
     "description": "Acquisition year of that point cloud",
     "source": "b3_pw_datum", "origin": "published"},
    {"name": "constructionYear", "kind": "number", "unit": "year",
     "description": "Original construction year in the BAG",
     "source": "oorspronkelijkbouwjaar", "origin": "published"},
    {"name": "status", "kind": "category",
     "description": "BAG status of the building, in the source's wording",
     "source": "status", "origin": "published"},
    {"name": "crossesBoxEdge", "kind": "boolean",
     "description": "True when the outline is not entirely inside frame.bbox; the "
                    "building is kept whole",
     "source": None, "origin": "derived"},
]

PART_COLUMNS = [
    {"name": "hBase", "kind": "number", "unit": "m above NAP",
     "description": "Lowest z of the part's LoD 1.2 solid",
     "source": "LoD 1.2 solid", "origin": "derived from geometry"},
    {"name": "hTop", "kind": "number", "unit": "m above NAP",
     "description": "Highest z of the part's LoD 1.2 solid",
     "source": "LoD 1.2 solid", "origin": "derived from geometry"},
]


# --- the package -----------------------------------------------------------------


def build() -> package.Package:
    buildings = bag3d.in_box(bag3d.load_all())
    heights, mask = build_terrain(buildings)
    building_features = [building_feature(b) for b in buildings]
    parts = [feature for b in buildings for feature in part_features(b)]
    defective_ids = [b.identificatie for b in buildings if b.has_defective_roof_values]
    box = (cfg.MIN_E, cfg.MIN_N, cfg.MAX_E, cfg.MAX_N)
    road_features = osm.road_features(cfg.OSM_HIGHWAY_FILE, cfg.etrs89_to_rd(), box)

    by_class = collections.Counter(f["values"]["highway"] for f in road_features)
    inputs = [
        (cfg.AHN_FILE, "terrain: AHN4 DTM 0.5 m, window of sheet " + cfg.AHN_SHEET),
        *[(cfg.bag3d_tile_file(t), f"buildings: 3DBAG {cfg.BAG3D_RELEASE}, tile {t}")
          for t in cfg.BAG3D_TILES],
        (cfg.OSM_HIGHWAY_FILE, "roads: OpenStreetMap highway ways, Overpass response"),
        (cfg.NSGI_GRID_FILE, "roads: RDNAPTRANS2018 grid for the OSM transformation"),
    ]
    with rasterio.open(cfg.AHN_FILE) as source:
        ahn_values_sha256 = hashlib.sha256(
            np.ascontiguousarray(source.read(1), dtype="<f4").tobytes()).hexdigest()
    osm_base = osm.data_timestamp(cfg.OSM_HIGHWAY_FILE)

    frame = {
        "horizontalCrs": cfg.HORIZONTAL_CRS,
        "verticalDatum": cfg.VERTICAL_DATUM,
        "units": "metre",
        "origin": {"e": cfg.ORIGIN_E, "n": cfg.ORIGIN_N, "h": cfg.ORIGIN_H},
        "bbox": {"minE": cfg.MIN_E, "minN": cfg.MIN_N,
                 "maxE": cfg.MAX_E, "maxN": cfg.MAX_N},
        "layersInFrameCrs": True,
        "coordinateNote": (
            "Every layer of this package is in the frame CRS: E and N in metres "
            "in EPSG:28992, heights in metres above NAP (EPSG:5709). Nothing is "
            "in WGS84 and nothing is relative to the origin."),
    }
    terrain = package.Terrain(
        heights=heights,
        mask=mask,
        west_e=cfg.WEST_E,
        north_n=cfg.NORTH_N,
        cell_size=cfg.CELL_SIZE,
        source="AHN4 DTM 0.5 m",
        fill={
            "method": "GDALFillNodata: inverse-distance weighting from the valid "
                      "cells found by a four-direction conic search around each "
                      "gap cell; no smoothing",
            "parameters": {
                "maxSearchDistanceCells": FILL_MAX_SEARCH_DISTANCE_CELLS,
                "smoothingIterations": FILL_SMOOTHING_ITERATIONS,
                "interpolation": "inv_dist",
            },
        },
        mask_classes=[
            {"value": MASK_MEASURED, "label": "measured"},
            {"value": MASK_FILLED_BUILDING,
             "label": "filled, cell centre under a building part footprint"},
            {"value": MASK_FILLED_ELSEWHERE, "label": "filled, elsewhere"},
        ],
    )
    layers = [
        package.Layer(
            name=BUILDINGS_LAYER,
            file="buildings.json",
            geometry="polygon",
            identity={"source": "identificatie",
                      "description": "BAG building identity"},
            columns=BUILDING_COLUMNS,
            features=building_features,
            extras={
                "source": f"3DBAG {cfg.BAG3D_RELEASE}",
                "geometryNote": "The registry outline of the building: the LoD 0 "
                                "footprint of the Building object. It is not what is "
                                "drawn: the parts are. " + POLYGON_NOTE,
                "sourceDefects": {
                    "rule": SOURCE_DEFECT_RULE,
                    "columns": list(ROOF_ATTRIBUTES),
                    "count": len(defective_ids),
                    "identities": defective_ids,
                },
            },
        ),
        package.Layer(
            name=PARTS_LAYER,
            file="building_parts.json",
            geometry="polygon",
            identity={"source": "CityJSON BuildingPart id",
                      "description": "Identity of the modelled part under its building"},
            columns=PART_COLUMNS,
            relations=[{"name": PART_TO_BUILDING, "to": BUILDINGS_LAYER,
                        "description": "The building the part belongs to"}],
            features=parts,
            extras={
                "source": f"3DBAG {cfg.BAG3D_RELEASE}",
                "geometryNote": "The footprint of the part: the ground surface of its "
                                "LoD 1.2 solid. " + POLYGON_NOTE,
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
                    "operation": "RDNAPTRANS2018, horizontal: inverse of EPSG:9282 "
                                 "'Amersfoort to ETRS89 (9)' with the NSGI grid, then RD New",
                    "projPipeline": cfg.ETRS89_TO_RD_PIPELINE,
                },
            },
        ),
    ]
    provenance = {
        "toolVersion": TOOL_VERSION,
        "inputs": [
            {"path": str(path.relative_to(cfg.REPO)), "sha256": cfg.sha256_file(path),
             "role": role,
             **({"valuesSha256": ahn_values_sha256} if path == cfg.AHN_FILE else {})}
            for path, role in inputs
        ],
        "licensesRef": "data/LICENSES.md",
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
        assumptions=[],
        provenance=provenance,
        network={"layer": ROADS_LAYER, "column": cfg.NETWORK_COLUMN, "speedsKmh": cfg.NETWORK_SPEEDS_KMH,
                 "source": f"tools/sites/{SITE_ID}/config.py", "note": cfg.NETWORK_NOTE},
    )
