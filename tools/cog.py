"""The terrain an existing engine draws: a Cloud Optimized GeoTIFF of the package's heights.

ADR-015, section 4. The package's own terrain (`terrain.f32`) is what the flood
and the query compute on; an engine such as Giro3D reads a terrain from a
GeoTIFF by range requests, and its page recommends a Cloud Optimized GeoTIFF
(GeoTIFFSource: "Performance might be degraded if the GeoTIFF is not optimized
for streaming"). So the pipeline writes the same heights once more, in that
form, and the manifest declares the file in `terrainCog`. A loader may ignore
it; the package stays at version 1.

This file names no site. `cog_bytes` makes the file from a package's heights,
`declaration` the manifest's entry, and `cog_errors` checks a file against the
heights it was made from: the full grid equal to the bit, the CRS, the grid's
placement, and the tiles and overviews declared.

The file is made by GDAL's COG driver through rasterio, in memory, with fixed
options and no time in it, so that the same heights give the same bytes.
"""

from __future__ import annotations

import numpy as np
import pyproj
import rasterio
import rasterio.shutil
from affine import Affine
from rasterio.crs import CRS
from rasterio.io import MemoryFile

COG_FILE = "terrain-cog.tif"
BLOCK_SIZE = 512
# DEFLATE with the floating-point predictor (PREDICTOR=YES chooses predictor 3
# for Float32); overviews down to one tile, each the mean of its cells.
COG_OPTIONS = {
    "BLOCKSIZE": str(BLOCK_SIZE),
    "COMPRESS": "DEFLATE",
    "LEVEL": "6",
    "PREDICTOR": "YES",
    "OVERVIEWS": "AUTO",
    "RESAMPLING": "AVERAGE",
    "BIGTIFF": "NO",
    "NUM_THREADS": "1",
}
FORMAT = "Cloud Optimized GeoTIFF, GDAL's COG driver"


def _transform(west_e: float, north_n: float, cell_size: float) -> Affine:
    # The raster convention of the package (architecture 3.1): the outer edge of
    # the north-west corner, rows southward. A GeoTIFF's pixel is an area, so the
    # cell's value belongs to the whole cell there too.
    return Affine(cell_size, 0.0, west_e, 0.0, -cell_size, north_n)


def crs_wkt(horizontal_crs: str) -> str:
    """The CRS's WKT, as pyproj gives it (WKT2 2019): what the engine registers."""
    return pyproj.CRS.from_user_input(horizontal_crs).to_wkt()


def cog_bytes(heights: np.ndarray, west_e: float, north_n: float, cell_size: float, horizontal_crs: str) -> bytes:
    """The Cloud Optimized GeoTIFF of a package's heights, as bytes."""
    values = np.ascontiguousarray(heights, dtype="<f4")
    ny, nx = values.shape
    profile = {
        "driver": "GTiff",
        "width": nx,
        "height": ny,
        "count": 1,
        "dtype": "float32",
        "crs": CRS.from_user_input(horizontal_crs),
        "transform": _transform(west_e, north_n, cell_size),
    }
    with rasterio.Env(GDAL_NUM_THREADS="1"), MemoryFile() as source:
        with source.open(**profile) as dataset:
            dataset.write(values, 1)
        with source.open() as dataset, MemoryFile() as target:
            rasterio.shutil.copy(dataset, target.name, driver="COG", **COG_OPTIONS)
            target.seek(0)
            return target.read()


def declaration(content: bytes, horizontal_crs: str) -> dict:
    """The manifest's `terrainCog` entry for a file made by `cog_bytes`."""
    with MemoryFile(content) as memory, memory.open() as dataset:
        overviews = dataset.overviews(1)
        block = dataset.block_shapes[0]
    return {
        "file": COG_FILE,
        "of": "terrain",
        "format": FORMAT,
        "values": "the heights of terrain.file, Float32, on the same grid, the cell's value for the whole cell",
        "tileSize": [int(block[1]), int(block[0])],
        "compression": "DEFLATE, floating-point predictor",
        "overviews": {"factors": [int(f) for f in overviews], "resampling": "the mean of the cells"},
        "crs": {"code": horizontal_crs, "wkt": crs_wkt(horizontal_crs)},
        "note": "for an engine that draws the terrain (ADR-015); the flood and the query read terrain.file",
    }


def cog_errors(content: bytes, heights: np.ndarray, west_e: float, north_n: float, cell_size: float,
               horizontal_crs: str) -> list[str]:
    """What is wrong with a COG made for these heights; empty means it is right."""
    errors: list[str] = []
    expected = np.asarray(heights, dtype="<f4")
    ny, nx = expected.shape
    with MemoryFile(content) as memory, memory.open() as dataset:
        if (dataset.width, dataset.height, dataset.count) != (nx, ny, 1):
            errors.append(f"{COG_FILE}: {dataset.width} x {dataset.height} x {dataset.count}, not {nx} x {ny} x 1")
            return errors
        if dataset.dtypes[0] != "float32":
            errors.append(f"{COG_FILE}: its values are {dataset.dtypes[0]}, not float32")
        if dataset.transform != _transform(west_e, north_n, cell_size):
            errors.append(f"{COG_FILE}: its grid is placed at {tuple(dataset.transform)[:6]}, not the terrain's")
        if dataset.crs is None or not pyproj.CRS.from_user_input(dataset.crs.to_wkt()).equals(
                pyproj.CRS.from_user_input(horizontal_crs)):
            errors.append(f"{COG_FILE}: its CRS is not {horizontal_crs}")
        if dataset.nodata is not None:
            errors.append(f"{COG_FILE}: it declares a nodata value; the terrain has none")
        if dataset.block_shapes[0] != (BLOCK_SIZE, BLOCK_SIZE) and (nx > BLOCK_SIZE or ny > BLOCK_SIZE):
            errors.append(f"{COG_FILE}: its tiles are {dataset.block_shapes[0]}, not {BLOCK_SIZE} by {BLOCK_SIZE}")
        values = dataset.read(1)
        if not np.array_equal(values.view(np.uint32), expected.view(np.uint32)):
            differ = int(np.count_nonzero(values.view(np.uint32) != expected.view(np.uint32)))
            errors.append(f"{COG_FILE}: {differ} of {nx * ny} values differ from terrain.file")
        if dataset.tags(ns="IMAGE_STRUCTURE").get("LAYOUT") != "COG":
            errors.append(f"{COG_FILE}: GDAL does not read it as a COG layout")
    return errors
