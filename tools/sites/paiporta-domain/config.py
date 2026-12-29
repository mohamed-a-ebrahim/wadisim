"""The second site's event domain, paiporta-domain: its frame, its raw-data paths.

The test of extent (docs/steps/extent-on-an-existing-engine.md; D-087): the second
site's event domain of open question 22, about 6 km by 4 km around the pilot box,
24 times its area, from the same three sources as the pilot (the terrain, the
buildings, the roads) over the larger box. One place for the frame, the raw-data
paths and the pinned coordinate operation, so the download and the build of this
site cannot drift apart. Every file that reads this site's sources lives in this
folder; what every site shares is in tools/.

Where the box is, and why (experiment 025, task B; measured from the sources):
  - The ravine (OSM "Barranc de Xiva", the pilot's ravine) crosses the west edge
    E 717,000 at N 4,368,555, 589 m upstream of where the Horteta joins it at
    Torrent (OSM, and the paper's site 21 at 717,589 E, 4,368,701 N), which is
    where open question 22 puts the water still in its channels. It leaves by the
    east edge E 723,000 at N 4,366,539. Between the two it stays inside the box.
    With the north edge at 4,369,000 instead, it would cross that edge twice.
  - The pilot box (721,600 to 722,600 E, 4,366,900 to 4,367,900 N) is inside.
"""

from __future__ import annotations

from pathlib import Path

import pyproj

REPO = Path(__file__).resolve().parents[3]
RAW = REPO / "data" / "raw"
PROCESSED = REPO / "data" / "processed"
SCRATCH = REPO / ".scratch"

SITE_ID = "paiporta-domain"

# Frame (architecture section 3): the second site's, over the larger box.
HORIZONTAL_CRS = "EPSG:25830"
VERTICAL_DATUM = None
VERTICAL_DATUM_NOTE = (
    "Unknown, and written as null, as for paiporta-pilot: the terrain's catalogue "
    "record says only \"Alturas ortométricas\"; the specification of the LiDAR project "
    "it derives from says \"Altitudes ortométricas, geoide de referencia EGM08\". "
    "Neither names a vertical datum or gives a code. The buildings carry no elevation. "
    "An operation that needs an absolute elevation must refuse this site.")
MIN_E, MIN_N, MAX_E, MAX_N = 717_000, 4_365_500, 723_000, 4_369_500
BOX = (MIN_E, MIN_N, MAX_E, MAX_N)
ORIGIN_E, ORIGIN_N, ORIGIN_H = (MIN_E + MAX_E) // 2, (MIN_N + MAX_N) // 2, 0

# Terrain grid: the source's 1 m cells, outer edge of the north-west corner.
CELL_SIZE = 1.0
NX = round((MAX_E - MIN_E) / CELL_SIZE)
NY = round((MAX_N - MIN_N) / CELL_SIZE)
WEST_E, NORTH_N = MIN_E, MAX_N

# --- raw inputs ---------------------------------------------------------------

# The terrain: the same sheet as paiporta-pilot (config there), read by the start
# of each strip (strips.py): 4,000 rows of whole strips cost 289,090,858 bytes
# (measured from the sheet's strip table), more than the brief's 300 MB leaves
# beside the Cadastre's files. The western 9,890 columns of a row take about
# 40 kB of its 70 to 78 kB.
TERRAIN_DATASET = "030201_2015PVAL0100"
TERRAIN_SHEET = "0722"
TERRAIN_SHEET_URL = (
    "https://descargas.icv.gva.es/dcd/03_mde/02_mdt/2015_PVAL_0100/01_Malla/"
    "01_25830_01_Hoja_CV50_03_TIF/030201_MDT_2015PVAL0100_25830_01_Hoja_CV50_0722.tif")
TERRAIN_FILE = RAW / "icv" / (
    f"030201_MDT_2015PVAL0100_hoja_{TERRAIN_SHEET}_window_{MIN_E}_{MIN_N}_{MAX_E}_{MAX_N}.tif")
# The second site's own window, written by GDAL in step 2b: the check of this read.
PILOT_TERRAIN_FILE = RAW / "icv" / (
    f"030201_MDT_2015PVAL0100_hoja_{TERRAIN_SHEET}_window_721600_4366900_722600_4367900.tif")
PILOT_BOX = (721_600, 4_366_900, 722_600, 4_367_900)
# The brief allows 300 MB in all over the larger box (its ruling 1); the terrain's
# read refuses to start if its planned bytes pass this.
TERRAIN_READ_LIMIT_BYTES = 200_000_000

# The Spanish Cadastre's INSPIRE files, one pair a municipality. The municipalities
# are those whose territory reaches the box: OpenStreetMap's municipal boundaries
# with a member in the box (Torrent, Alaquàs, Paiporta, València, Catarroja,
# Picanya; Xirivella's has no length inside it), and Aldaia, whose extent in the
# Cadastre's own feed overlaps the box, taken so that no building at an edge is
# missed. Every feature is then kept or left by its own geometry. The codes are
# the Cadastre's, from its feed (ES.SDGC.bu.atom_46.xml), not INE's.
MUNICIPALITIES = [
    ("46005", "ALAQUAS"),
    ("46021", "ALDAIA"),
    ("46096", "CATARROJA"),
    ("46188", "PAIPORTA"),
    ("46195", "PICANYA"),
    ("46246", "TORRENT"),
    ("46900", "VALENCIA"),
]


def cadastre_buildings_url(code: str, name: str) -> str:
    return f"https://www.catastro.hacienda.gob.es/INSPIRE/Buildings/46/{code}-{name}/A.ES.SDGC.BU.{code}.zip"


def cadastre_parcels_url(code: str, name: str) -> str:
    return f"https://www.catastro.hacienda.gob.es/INSPIRE/CadastralParcels/46/{code}-{name}/A.ES.SDGC.CP.{code}.zip"


def cadastre_buildings_file(code: str) -> Path:
    return RAW / "catastro" / f"A.ES.SDGC.BU.{code}.zip"


def cadastre_parcels_file(code: str) -> Path:
    return RAW / "catastro" / f"A.ES.SDGC.CP.{code}.zip"


def buildings_member(code: str) -> str:
    return f"A.ES.SDGC.BU.{code}.building.gml"


def parts_member(code: str) -> str:
    return f"A.ES.SDGC.BU.{code}.buildingpart.gml"


def parcels_member(code: str) -> str:
    return f"A.ES.SDGC.CP.{code}.cadastralparcel.gml"


OVERPASS_URL = "https://overpass-api.de/api/interpreter"
OSM_HIGHWAY_FILE = RAW / "osm" / f"overpass_highway_{SITE_ID}.json"
OSM_WATERWAY_FILE = RAW / "osm" / f"overpass_waterway_{SITE_ID}.json"
# The ravine: OSM "Barranc de Xiva", as for the pilot (way 41726575), and its
# continuation upstream of the Horteta (way 1374277983), which crosses the box's
# west edge. Used to place the run's inflow, not in the package.
RAVINE_WAY_IDS = (41726575, 1374277983)

# --- coordinate operation for OpenStreetMap ------------------------------------
# The pilot's, unchanged (tools/sites/paiporta-pilot/config.py says why).
ETRS89_TO_UTM30_PIPELINE = (
    "+proj=pipeline "
    "+step +proj=unitconvert +xy_in=deg +xy_out=rad "
    "+step +proj=utm +zone=30 +ellps=GRS80"
)


def etrs89_to_frame() -> pyproj.Transformer:
    """The pinned OSM transformation. It needs no grid and no network."""
    pyproj.network.set_network_enabled(False)
    return pyproj.Transformer.from_pipeline(ETRS89_TO_UTM30_PIPELINE)


# The road network (ADR-014, part 1): the pilot's declaration, unchanged. Over the
# larger box there are classes the pilot did not have (primary, secondary,
# motorways); they carry no vehicles here, since the brief asks nothing of the
# traffic and the pilot's declaration is kept as it is.
NETWORK_COLUMN = "highway"
NETWORK_SPEEDS_KMH = {
    "tertiary": 50,
    "unclassified": 30,
    "residential": 30,
    "living_street": 20,
    "service": 20,
}
NETWORK_NOTE = (
    "The declaration of paiporta-pilot, unchanged (its note: the urban limits of Spain's traffic rules since 11 May 2021, Real Decreto 970/2020). Classes the pilot did not have carry no vehicles here: the test of extent asks nothing of the traffic."
)
