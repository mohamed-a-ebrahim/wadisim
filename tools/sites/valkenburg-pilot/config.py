"""The first site, valkenburg-pilot: its frame, its raw-data paths, its pinned operation.

One place for the site frame, the raw-data paths and the pinned coordinate
operation, so the download, analysis, build and check scripts of this site cannot
drift apart. Every file that reads this site's sources lives in this folder,
tools/sites/valkenburg-pilot/; what every site shares is in tools/.
The values come from docs/steps/step-01-lab-setup.md and D-020 to D-022.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

import pyproj

REPO = Path(__file__).resolve().parents[3]
RAW = REPO / "data" / "raw"
PROCESSED = REPO / "data" / "processed"
SCRATCH = REPO / ".scratch"

SITE_ID = "valkenburg-pilot"

# Frame (architecture section 3). EPSG:28992 horizontal, NAP vertical.
HORIZONTAL_CRS = "EPSG:28992"
VERTICAL_DATUM = "EPSG:5709"
ORIGIN_E, ORIGIN_N, ORIGIN_H = 186_300, 319_500, 0
MIN_E, MIN_N, MAX_E, MAX_N = 185_800, 319_000, 186_800, 320_000

# Terrain grid (architecture section 3.1): outer edge of the north-west corner,
# rows southward, columns eastward.
CELL_SIZE = 0.5
NX = round((MAX_E - MIN_E) / CELL_SIZE)
NY = round((MAX_N - MIN_N) / CELL_SIZE)
WEST_E, NORTH_N = MIN_E, MAX_N

# --- raw inputs ---------------------------------------------------------------

AHN_SHEET = "M_69BN2"
AHN_SHEET_URL = f"https://service.pdok.nl/rws/ahn/atom/downloads/dtm_05m/{AHN_SHEET}.tif"
AHN_FILE = RAW / "ahn4" / (
    f"ahn4_dtm_05m_{AHN_SHEET}_window_{MIN_E}_{MIN_N}_{MAX_E}_{MAX_N}.tif"
)

BAG3D_RELEASE = "v2025.09.03"
BAG3D_RELEASE_PATH = "v20250903"
BAG3D_TILES = ("9/688/48", "9/688/52", "9/692/48", "9/692/52")
BAG3D_TILE_INDEX_URL = f"https://data.3dbag.nl/{BAG3D_RELEASE_PATH}/tile_index.fgb"


def bag3d_tile_url(tile_id: str) -> str:
    name = tile_id.replace("/", "-")
    return f"https://data.3dbag.nl/{BAG3D_RELEASE_PATH}/tiles/{tile_id}/{name}.city.json.gz"


def bag3d_tile_file(tile_id: str) -> Path:
    return RAW / "3dbag" / BAG3D_RELEASE_PATH / f"{tile_id.replace('/', '-')}.city.json.gz"


OVERPASS_URL = "https://overpass-api.de/api/interpreter"
OSM_HIGHWAY_FILE = RAW / "osm" / f"overpass_highway_{SITE_ID}.json"
OSM_WATERWAY_FILE = RAW / "osm" / f"overpass_waterway_{SITE_ID}.json"

NSGI_GRID_NAME = "nl_nsgi_rdtrans2018.tif"
NSGI_GRID_URL = f"https://cdn.proj.org/{NSGI_GRID_NAME}"
NSGI_GRID_FILE = RAW / "nsgi" / NSGI_GRID_NAME

# --- coordinate operation for OpenStreetMap ------------------------------------
#
# OSM longitude and latitude are treated as ETRS89 (reasoned; see the report of
# experiment 001). The operation is EPSG:9282 "Amersfoort to ETRS89 (9)" inverted,
# followed by the RD New projection: RDNAPTRANS2018, horizontal part, with the NSGI
# correction grid. It is written out in full so the build does not depend on which
# operation PROJ would pick on a given machine. Input order is longitude, latitude
# in degrees; output is E, N in metres.
ETRS89_TO_RD_PIPELINE = (
    "+proj=pipeline "
    "+step +proj=unitconvert +xy_in=deg +xy_out=rad "
    f"+step +inv +proj=hgridshift +grids={NSGI_GRID_NAME} "
    "+step +proj=sterea +lat_0=52.1561605555556 +lon_0=5.38763888888889 "
    "+k=0.9999079 +x_0=155000 +y_0=463000 +ellps=bessel"
)

# The operation session 1 used (PROJ's default from EPSG:4326 without the grid):
# "Amersfoort to WGS 84 (4)" inverted + RD New, stated accuracy 1 m. Kept only to
# report the difference against the grid operation.
SESSION1_PIPELINE = (
    "+proj=pipeline "
    "+step +proj=unitconvert +xy_in=deg +xy_out=rad "
    "+step +proj=push +v_3 "
    "+step +proj=cart +ellps=WGS84 "
    "+step +inv +proj=helmert +x=565.4171 +y=50.3319 +z=465.5524 "
    "+rx=0.398957388243134 +ry=-0.343987817378283 +rz=1.87740163998045 "
    "+s=4.0725 +convention=coordinate_frame "
    "+step +inv +proj=cart +ellps=bessel "
    "+step +proj=pop +v_3 "
    "+step +proj=sterea +lat_0=52.1561605555556 +lon_0=5.38763888888889 "
    "+k=0.9999079 +x_0=155000 +y_0=463000 +ellps=bessel"
)


def etrs89_to_rd() -> pyproj.Transformer:
    """The pinned OSM transformation. Uses only the grid inside data/raw/."""
    if not NSGI_GRID_FILE.exists():
        raise SystemExit(f"missing grid {NSGI_GRID_FILE}; run tools/sites/valkenburg-pilot/download.py")
    # Never fetch grids from the network, and look for them in data/raw/nsgi/ only
    # in addition to the PROJ database that ships inside the pyproj wheel.
    pyproj.network.set_network_enabled(False)
    pyproj.datadir.append_data_dir(str(NSGI_GRID_FILE.parent))
    return pyproj.Transformer.from_pipeline(ETRS89_TO_RD_PIPELINE)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


# The road network of step 6 (ADR-014, part 1): which roads carry vehicles and at
# what speed, by the value of the roads' column. The site's to say; nothing in
# kernel/, modules/ or apps/ names a class or a speed (hard rule 14).
NETWORK_COLUMN = "highway"
NETWORK_SPEEDS_KMH = {
    "secondary": 50,
    "tertiary": 50,
    "unclassified": 50,
    "residential": 30,
    "service": 15,
}
NETWORK_NOTE = (
    "Reasoned, not measured: the Dutch limit inside a built-up area is 50 km/h, residential streets are taken as 30 km/h zones, and service ways at 15. Pedestrian streets (the town centre), tracks, paths, footways, cycleways, platforms and steps carry no vehicles. The package keeps no maxspeed tag, so no way's own limit is read. A thin traffic's speeds (step 6)."
)
