"""The second site, paiporta-pilot: its frame, its raw-data paths, its pinned operation.

One place for the site frame, the raw-data paths and the pinned coordinate
operation, so the download, build and check scripts of this site cannot drift
apart. Every file that reads this site's sources lives in this folder,
tools/sites/paiporta-pilot/; what every site shares is in tools/.

The values come from D-038 and docs/steps/step-02b-second-site-session-2.md,
task C, and the sources from experiment 005.
"""

from __future__ import annotations

from pathlib import Path

import pyproj

REPO = Path(__file__).resolve().parents[3]
RAW = REPO / "data" / "raw"
PROCESSED = REPO / "data" / "processed"
SCRATCH = REPO / ".scratch"

SITE_ID = "paiporta-pilot"

# Frame (architecture section 3). ETRS89 / UTM zone 30N horizontal. The vertical
# datum is unknown: the sources say "orthometric heights" and name no datum.
HORIZONTAL_CRS = "EPSG:25830"
VERTICAL_DATUM = None
VERTICAL_DATUM_NOTE = (
    "Unknown, and written as null. The terrain's catalogue record says only "
    "\"Alturas ortométricas\"; the specification of the LiDAR project it derives "
    "from says \"Altitudes ortométricas, geoide de referencia EGM08\". Neither names "
    "a vertical datum or gives a code, so none is written here. The buildings carry "
    "no elevation at all. Heights in this package are the terrain's own numbers and "
    "what the pipeline derives from them; an operation that needs an absolute "
    "elevation must refuse this site.")
ORIGIN_E, ORIGIN_N, ORIGIN_H = 722_100, 4_367_400, 0
MIN_E, MIN_N, MAX_E, MAX_N = 721_600, 4_366_900, 722_600, 4_367_900
BOX = (MIN_E, MIN_N, MAX_E, MAX_N)

# Terrain grid (architecture section 3.1): outer edge of the north-west corner,
# rows southward, columns eastward.
CELL_SIZE = 1.0
NX = round((MAX_E - MIN_E) / CELL_SIZE)
NY = round((MAX_N - MIN_N) / CELL_SIZE)
WEST_E, NORTH_N = MIN_E, MAX_N

# --- raw inputs ---------------------------------------------------------------

# The regional 1 m terrain model of 2015 (Institut Cartogràfic Valencià): sheet
# 0722 of the 1:50 000 grid. The address was found through the publisher's own
# map service (experiment 005).
TERRAIN_DATASET = "030201_2015PVAL0100"
TERRAIN_SHEET = "0722"
TERRAIN_SHEET_URL = (
    "https://descargas.icv.gva.es/dcd/03_mde/02_mdt/2015_PVAL_0100/01_Malla/"
    "01_25830_01_Hoja_CV50_03_TIF/030201_MDT_2015PVAL0100_25830_01_Hoja_CV50_0722.tif")
TERRAIN_FILE = RAW / "icv" / (
    f"030201_MDT_2015PVAL0100_hoja_{TERRAIN_SHEET}_window_{MIN_E}_{MIN_N}_{MAX_E}_{MAX_N}.tif")
# The window costs 73,304,062 bytes of stored strips (measured, experiment 005);
# approved under hard rule 13. The download refuses anything above this.
TERRAIN_WINDOW_LIMIT_BYTES = 80_000_000

# The Spanish Cadastre's INSPIRE files of municipality 46188, Paiporta. A fixed
# address whose content is replaced at each edition; the checksum pins the edition.
MUNICIPALITY = "46188"
CADASTRE_BUILDINGS_URL = (
    "https://www.catastro.hacienda.gob.es/INSPIRE/Buildings/46/46188-PAIPORTA/A.ES.SDGC.BU.46188.zip")
CADASTRE_PARCELS_URL = (
    "https://www.catastro.hacienda.gob.es/INSPIRE/CadastralParcels/46/46188-PAIPORTA/A.ES.SDGC.CP.46188.zip")
CADASTRE_BUILDINGS_FILE = RAW / "catastro" / "A.ES.SDGC.BU.46188.zip"
CADASTRE_PARCELS_FILE = RAW / "catastro" / "A.ES.SDGC.CP.46188.zip"
BUILDINGS_MEMBER = "A.ES.SDGC.BU.46188.building.gml"
PARTS_MEMBER = "A.ES.SDGC.BU.46188.buildingpart.gml"
PARCELS_MEMBER = "A.ES.SDGC.CP.46188.cadastralparcel.gml"
# The editions the probe of experiment 005 read, for comparison at download.
PROBE_SHA256 = {
    "A.ES.SDGC.BU.46188.zip": "b356e3922e3a9429d9868162edb472ee555aa4c6d7b3f6cf0c7315f75cb09bd2",
    "A.ES.SDGC.CP.46188.zip": "0a0e8419dd1ad51b19f68104685d85564d4ac759a811a8f4c2faa9f5bb1673be",
}

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
OSM_HIGHWAY_FILE = RAW / "osm" / f"overpass_highway_{SITE_ID}.json"
OSM_WATERWAY_FILE = RAW / "osm" / f"overpass_waterway_{SITE_ID}.json"
# The ravine: OSM way "Barranc de Xiva" (alt_name "Rambla de Poio"), found by the
# probe. Used for the data check and the overview images, not in the package.
RAVINE_WAY_ID = 41726575

# --- coordinate operation for OpenStreetMap ------------------------------------
#
# OSM longitude and latitude are treated as ETRS89 (reasoned, as for the first
# site: OSM stores what its mappers traced, mostly from imagery georeferenced in
# the national frame, and says "WGS 84" without an epoch; ETRS89 and today's WGS 84
# differ by about 0.9 m on the Iberian plate, reasoned from about 2.5 cm a year since
# 1989). EPSG:25830 is ETRS89 projected in UTM zone 30N, so the operation is
# the projection alone, with no datum shift and no grid. It is written out in full
# so the build does not depend on which operation PROJ would pick on a given
# machine. Input order is longitude, latitude in degrees; output is E, N in metres.
ETRS89_TO_UTM30_PIPELINE = (
    "+proj=pipeline "
    "+step +proj=unitconvert +xy_in=deg +xy_out=rad "
    "+step +proj=utm +zone=30 +ellps=GRS80"
)


def etrs89_to_frame() -> pyproj.Transformer:
    """The pinned OSM transformation. It needs no grid and no network."""
    pyproj.network.set_network_enabled(False)
    return pyproj.Transformer.from_pipeline(ETRS89_TO_UTM30_PIPELINE)


# The road network of step 6 (ADR-014, part 1): which roads carry vehicles and at
# what speed, by the value of the roads' column. The site's to say; nothing in
# kernel/, modules/ or apps/ names a class or a speed (hard rule 14).
NETWORK_COLUMN = "highway"
NETWORK_SPEEDS_KMH = {
    "tertiary": 50,
    "unclassified": 30,
    "residential": 30,
    "living_street": 20,
    "service": 20,
}
NETWORK_NOTE = (
    "Reasoned, not measured: the urban limits of Spain's traffic rules since 11 May 2021 (Real Decreto 970/2020): 50 km/h with two lanes or more each way, 30 with one, 20 where road and pavement are one level. The town's tertiary streets are taken as its through streets at 50, residential and unclassified at 30, living streets and service ways at 20. Tracks, paths, footways, cycleways, pedestrian streets and steps carry no vehicles. The package keeps no maxspeed tag, so no way's own limit is read. A thin traffic's speeds (step 6)."
)
