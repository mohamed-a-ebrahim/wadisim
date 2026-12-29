"""Review layers and overview images of the built site package.

Reads data/processed/valkenburg-pilot/ (the package itself, not data/raw/) and
writes into .scratch/qa/, which is git-ignored:

  terrain_filled.tif       the filled terrain as a GeoTIFF, for QGIS
  terrain_mask.tif         the terrain mask as a GeoTIFF, for QGIS
  valkenburg-pilot.gpkg    layers: box, buildings (the outlines), building_parts
                           (the part footprints), roads, waterways
  overview_1_terrain.png   hillshade with buildings, roads, waterways and the box
  overview_2_mask.png      terrain mask by class with building outlines

Waterways are not in the package. They come from the raw OSM waterway response and
are drawn only as a reference.

These files are for looking at. They are not part of the package and are not
byte-repeatable.

Run from the repo root, after tools/build_site.py:
  uv run --project tools python tools/sites/valkenburg-pilot/qa_layers.py
"""

from __future__ import annotations

import json
import os
from pathlib import Path

# Matplotlib keeps its font list and settings in a configuration directory, by
# default ~/.matplotlib on macOS. The lab keeps it inside the folder (D-012;
# ADR-006 amendment 2; ruling 10 on experiment 004). The variable must be set
# before matplotlib is imported.
os.environ["MPLCONFIGDIR"] = str(Path(__file__).resolve().parents[3] / ".lab" / "matplotlib")

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pyogrio.raw
import rasterio
import shapely
from affine import Affine
from matplotlib.collections import LineCollection, PathCollection
from matplotlib.colors import ListedColormap
from matplotlib.lines import Line2D
from matplotlib.patches import Patch, Rectangle
from matplotlib.path import Path as MplPath
from shapely.geometry import LineString, MultiLineString, Polygon, box

import config as cfg

PACKAGE = cfg.PROCESSED / cfg.SITE_ID
QA = cfg.SCRATCH / "qa"
CRS_WKT = None  # filled in main() from the manifest's CRS

# Colours. The two hues are slots 1 and 2 of the validated default palette of the
# dataviz skill (they pass its colour-vision checks as a pair); everything else is
# ink or grey, and the box outline is told apart by its dash pattern, not a hue.
BLUE, ORANGE = "#2a78d6", "#eb6834"
INK, INK_SOFT, SURFACE = "#0b0b0b", "#52514e", "#fcfcfb"
DRIVABLE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified",
            "residential", "service", "living_street"}


# --- reading the package -----------------------------------------------------------


def read_package():
    manifest = json.loads((PACKAGE / "site.json").read_text())
    t = manifest["terrain"]
    shape = (t["ny"], t["nx"])
    terrain = np.fromfile(PACKAGE / t["file"], dtype="<f4").reshape(shape)
    mask = np.fromfile(PACKAGE / t["maskFile"], dtype=np.uint8).reshape(shape)
    # Site package version 1 has one file per layer. This review script is the
    # first site's own, so it names its layers, and reads them into the shape its
    # drawing code was written for: one record per building, with its parts.
    entries = {entry["name"]: entry for entry in manifest["layers"]}
    read = lambda name: json.loads((PACKAGE / entries[name]["file"]).read_text())  # noqa: E731
    building_file, part_file, road_file = read("buildings"), read("building_parts"), read("roads")
    parts_of: dict[str, list] = {}
    for part in part_file["features"]:
        parts_of.setdefault(part["refs"]["building"], []).append(
            {"partId": part["id"], **part["values"], "footprint": part["geometry"]})
    buildings = {"crs": building_file["crs"], "features": [
        {"identificatie": f["id"], **f["values"], "outline": f["geometry"], "parts": parts_of.get(f["id"], [])}
        for f in building_file["features"]]}
    roads = {"crs": road_file["crs"], "features": [
        {"osmWayId": f["id"], **f["values"], "lines": f["geometry"]} for f in road_file["features"]]}
    manifest["roads"] = entries["roads"]
    manifest["buildings"] = {**entries["buildings"], "partCount": part_file["count"]}
    return manifest, terrain, mask, buildings, roads


def rings_polygon(rings) -> Polygon:
    shell, *holes = rings
    return Polygon(shell, holes)


def read_waterways() -> list[dict]:
    osm = json.loads(cfg.OSM_WATERWAY_FILE.read_bytes())
    transformer = cfg.etrs89_to_rd()
    ways = []
    for element in sorted(osm["elements"], key=lambda e: e["id"]):
        es, ns = transformer.transform(
            [p["lon"] for p in element["geometry"]], [p["lat"] for p in element["geometry"]])
        ways.append({
            "osmWayId": str(element["id"]),
            "waterway": element["tags"]["waterway"],
            "name": element["tags"].get("name"),
            "line": LineString(list(zip(es, ns))),
        })
    return ways


# --- QGIS layers ---------------------------------------------------------------------


def write_geotiff(path, array, manifest, nodata=None) -> None:
    t = manifest["terrain"]
    transform = Affine(t["cellSize"], 0, t["westE"], 0, -t["cellSize"], t["northN"])
    with rasterio.open(
        path, "w", driver="GTiff", width=t["nx"], height=t["ny"], count=1,
        dtype=array.dtype, crs=manifest["frame"]["horizontalCrs"], transform=transform,
        compress="DEFLATE", tiled=True, nodata=nodata,
    ) as out:
        out.write(array, 1)


def write_layer(path, layer, geometries, fields: dict, geometry_type) -> None:
    pyogrio.raw.write(
        path,
        geometry=np.array([shapely.to_wkb(g) for g in geometries], dtype=object),
        field_data=[np.array(values) for values in fields.values()],
        fields=list(fields),
        layer=layer, driver="GPKG", geometry_type=geometry_type, crs=CRS_WKT,
    )


def write_geopackage(manifest, buildings, roads, waterways) -> None:
    path = QA / f"{cfg.SITE_ID}.gpkg"
    path.unlink(missing_ok=True)
    b = manifest["frame"]["bbox"]
    write_layer(path, "box", [box(b["minE"], b["minN"], b["maxE"], b["maxN"])],
                {"siteId": [manifest["siteId"]]}, "Polygon")

    features = buildings["features"]
    text = lambda values: np.array(["" if v is None else str(v) for v in values], dtype=object)
    # A missing roof value (null in the package) is written as NaN, which pyogrio
    # stores as NULL in the GeoPackage.
    number = lambda values: np.array(
        [np.nan if v is None else v for v in values], dtype=np.float64)
    # The building's geometry is its outline; the parts are their own layer.
    write_layer(
        path, "buildings",
        [rings_polygon(f["outline"]) for f in features],
        {
            "identificatie": text(f["identificatie"] for f in features),
            "hGround": number(f["hGround"] for f in features),
            "hRoof70p": number(f["hRoof70p"] for f in features),
            "hRoofMin": number(f["hRoofMin"] for f in features),
            "hRoofMax": number(f["hRoofMax"] for f in features),
            "pointCloudSource": text(f["pointCloudSource"] for f in features),
            "pointCloudYear": [f["pointCloudYear"] for f in features],
            "constructionYear": [f["constructionYear"] for f in features],
            "status": text(f["status"] for f in features),
            "crossesBoxEdge": [f["crossesBoxEdge"] for f in features],
            "partCount": [len(f["parts"]) for f in features],
        }, "Polygon")

    parts = [(f, p) for f in features for p in f["parts"]]
    write_layer(
        path, "building_parts", [rings_polygon(p["footprint"]) for _, p in parts],
        {
            "partId": text(p["partId"] for _, p in parts),
            "identificatie": text(f["identificatie"] for f, _ in parts),
            "hBase": [p["hBase"] for _, p in parts],
            "hTop": [p["hTop"] for _, p in parts],
        }, "Polygon")

    rf = roads["features"]
    write_layer(
        path, "roads", [MultiLineString(f["lines"]) for f in rf],
        {
            "osmWayId": text(f["osmWayId"] for f in rf),
            "highway": text(f["highway"] for f in rf),
            "name": text(f["name"] for f in rf),
            "cut": [f["cut"] for f in rf],
            "closedRing": [f["closedRing"] for f in rf],
            "area": text(f["area"] for f in rf),
        }, "MultiLineString")

    write_layer(
        path, "waterways", [w["line"] for w in waterways],
        {
            "osmWayId": text(w["osmWayId"] for w in waterways),
            "waterway": text(w["waterway"] for w in waterways),
            "name": text(w["name"] for w in waterways),
        }, "LineString")


# --- overview images -----------------------------------------------------------------


def hillshade(terrain: np.ndarray, cell: float, azimuth=315.0, altitude=45.0, z=2.0):
    """Shaded relief lit from the north-west. Rows run southward, so the northward
    slope is minus the row gradient."""
    d_row, d_col = np.gradient(terrain.astype(np.float64) * z, cell)
    dz_east, dz_north = d_col, -d_row
    az, alt = np.radians(azimuth), np.radians(altitude)
    light = (np.sin(az) * np.cos(alt), np.cos(az) * np.cos(alt), np.sin(alt))
    norm = np.sqrt(dz_east**2 + dz_north**2 + 1.0)
    shade = (-dz_east * light[0] - dz_north * light[1] + light[2]) / norm
    return np.clip(shade, 0.0, 1.0)


def polygon_paths(buildings) -> list[MplPath]:
    paths = []
    for feature in buildings["features"]:
        for part in feature["parts"]:
            vertices, codes = [], []
            for ring in part["footprint"]:
                vertices.extend(ring)
                codes.extend([MplPath.MOVETO] + [MplPath.LINETO] * (len(ring) - 2)
                             + [MplPath.CLOSEPOLY])
            paths.append(MplPath(vertices, codes))
    return paths


def frame_axes(ax, manifest, margin: float) -> None:
    b = manifest["frame"]["bbox"]
    ax.set_xlim(b["minE"] - margin, b["maxE"] + margin)
    ax.set_ylim(b["minN"] - margin, b["maxN"] + margin)
    ax.set_aspect("equal")
    ax.set_xticks(np.arange(b["minE"], b["maxE"] + 1, 200))
    ax.set_yticks(np.arange(b["minN"], b["maxN"] + 1, 200))
    ax.ticklabel_format(style="plain", useOffset=False)
    ax.tick_params(labelsize=8, colors=INK_SOFT, length=3)
    for label in ax.get_yticklabels():
        label.set_rotation(90)
        label.set_verticalalignment("center")
    ax.set_xlabel("E (m), EPSG:28992", fontsize=9, color=INK_SOFT)
    ax.set_ylabel("N (m), EPSG:28992", fontsize=9, color=INK_SOFT)
    for spine in ax.spines.values():
        spine.set_color(INK_SOFT)
        spine.set_linewidth(0.6)

    # Box outline: white under black dashes, so it reads on any background.
    for color, width, style in ((SURFACE, 2.6, "-"), (INK, 1.3, (0, (6, 3)))):
        ax.add_patch(Rectangle(
            (b["minE"], b["minN"]), b["maxE"] - b["minE"], b["maxN"] - b["minN"],
            fill=False, edgecolor=color, linewidth=width, linestyle=style, zorder=9))

    # Scale bar, 200 m, inside the lower-left corner of the box.
    x0, y0 = b["minE"] + 40, b["minN"] + 40
    ax.add_patch(Rectangle((x0 - 14, y0 - 14), 252, 62, facecolor=SURFACE,
                           edgecolor="none", alpha=0.85, zorder=10))
    for index in range(4):
        ax.add_patch(Rectangle(
            (x0 + 50 * index, y0), 50, 9, zorder=11, linewidth=0.6, edgecolor=INK,
            facecolor=INK if index % 2 == 0 else SURFACE))
    for value in (0, 100, 200):
        ax.text(x0 + value, y0 + 14, f"{value}", ha="center", va="bottom",
                fontsize=8, color=INK, zorder=11)
    ax.text(x0 + 208, y0 + 4.5, "m", ha="left", va="center", fontsize=8, color=INK,
            zorder=11)

    # North arrow, inside the upper-right corner of the box.
    xn, yn = b["maxE"] - 45, b["maxN"] - 105
    ax.add_patch(Rectangle((xn - 22, yn - 12), 44, 100, facecolor=SURFACE,
                           edgecolor="none", alpha=0.85, zorder=10))
    ax.annotate("", xy=(xn, yn + 58), xytext=(xn, yn), zorder=11,
                arrowprops=dict(arrowstyle="-|>", color=INK, lw=1.4))
    ax.text(xn, yn + 62, "N", ha="center", va="bottom", fontsize=11,
            fontweight="bold", color=INK, zorder=11)


def raster_extent(manifest):
    t = manifest["terrain"]
    west, north = t["westE"], t["northN"]
    return (west, west + t["nx"] * t["cellSize"], north - t["ny"] * t["cellSize"], north)


def overview_terrain(manifest, terrain, buildings, roads, waterways) -> None:
    figure, ax = plt.subplots(figsize=(11, 11.6), dpi=200, facecolor=SURFACE)
    extent = raster_extent(manifest)
    ax.imshow(hillshade(terrain, manifest["terrain"]["cellSize"]), cmap="gray",
              vmin=0.15, vmax=1.0, extent=extent, origin="upper", interpolation="bilinear")

    ax.add_collection(PathCollection(
        polygon_paths(buildings), facecolor=ORANGE, edgecolor="#8f3a16",
        linewidth=0.25, alpha=0.78, zorder=4))

    drivable = [line for f in roads["features"] if f["highway"] in DRIVABLE
                for line in f["lines"]]
    other = [line for f in roads["features"] if f["highway"] not in DRIVABLE
             for line in f["lines"]]
    ax.add_collection(LineCollection(other, colors=INK_SOFT, linewidths=0.6, zorder=5))
    ax.add_collection(LineCollection(drivable, colors=SURFACE, linewidths=2.2, zorder=6))
    ax.add_collection(LineCollection(drivable, colors=INK, linewidths=1.1, zorder=7))

    ax.add_collection(LineCollection(
        [np.asarray(w["line"].coords) for w in waterways],
        colors=BLUE, linewidths=1.8, zorder=8))

    frame_axes(ax, manifest, margin=60)
    counts = manifest["roads"]["countByClass"]
    n_drivable = sum(v for k, v in counts.items() if k in DRIVABLE)
    ax.legend(
        handles=[
            Patch(facecolor=ORANGE, edgecolor="#8f3a16", alpha=0.78,
                  label=f"Building parts ({manifest['buildings']['partCount']}, 3DBAG)"),
            Line2D([], [], color=INK, lw=1.4,
                   label=f"Roads for vehicles ({n_drivable} OSM ways)"),
            Line2D([], [], color=INK_SOFT, lw=0.8,
                   label=f"Other highway ways ({manifest['roads']['count'] - n_drivable})"),
            Line2D([], [], color=BLUE, lw=1.8,
                   label="Waterways (OSM, reference only, not in the package)"),
            Line2D([], [], color=INK, lw=1.3, linestyle=(0, (6, 3)),
                   label="Pilot box, 1 × 1 km"),
        ],
        loc="upper left", bbox_to_anchor=(0.0, -0.065), ncol=3, fontsize=8.5,
        frameon=False, labelcolor=INK)
    ax.set_title(
        "Site package valkenburg-pilot: filled terrain (hillshade, lit from the "
        "north-west, heights × 2)\nwith buildings, roads, waterways and the box. "
        "North is up.", fontsize=11, color=INK, loc="left", pad=10)
    figure.savefig(QA / "overview_1_terrain.png", bbox_inches="tight", facecolor=SURFACE)
    plt.close(figure)


def overview_mask(manifest, mask, buildings) -> None:
    figure, ax = plt.subplots(figsize=(11, 11.6), dpi=200, facecolor=SURFACE)
    colors = ["#dedcd5", ORANGE, BLUE]
    ax.imshow(mask, cmap=ListedColormap(colors), vmin=-0.5, vmax=2.5,
              extent=raster_extent(manifest), origin="upper", interpolation="nearest")
    ax.add_collection(PathCollection(
        polygon_paths(buildings), facecolor="none", edgecolor=INK, linewidth=0.3,
        zorder=4))
    frame_axes(ax, manifest, margin=60)
    counts = manifest["terrain"]["maskCellCounts"]
    total = sum(counts.values())
    labels = ["0  measured", "1  filled, under a building part footprint",
              "2  filled, elsewhere"]
    ax.legend(
        handles=[
            Patch(facecolor=colors[i], edgecolor=INK_SOFT, linewidth=0.4,
                  label=f"{labels[i]}: {counts[str(i)]:,} cells, "
                        f"{100 * counts[str(i)] / total:.1f} %")
            for i in range(3)
        ] + [Line2D([], [], color=INK, lw=0.6, label="Building part outlines (3DBAG)"),
             Line2D([], [], color=INK, lw=1.3, linestyle=(0, (6, 3)),
                    label="Pilot box, 1 × 1 km")],
        loc="upper left", bbox_to_anchor=(0.0, -0.065), ncol=2, fontsize=8.5,
        frameon=False, labelcolor=INK)
    ax.set_title(
        "Site package valkenburg-pilot: terrain mask by class, with building part "
        "outlines.\nNorth is up. One cell is 0.5 m.", fontsize=11, color=INK,
        loc="left", pad=10)
    figure.savefig(QA / "overview_2_mask.png", bbox_inches="tight", facecolor=SURFACE)
    plt.close(figure)


def main() -> None:
    global CRS_WKT
    manifest, terrain, mask, buildings, roads = read_package()
    assert buildings["crs"] == roads["crs"] == manifest["frame"]["horizontalCrs"]
    CRS_WKT = rasterio.crs.CRS.from_string(manifest["frame"]["horizontalCrs"]).to_wkt()
    waterways = read_waterways()
    QA.mkdir(parents=True, exist_ok=True)

    write_geotiff(QA / "terrain_filled.tif", terrain, manifest)
    write_geotiff(QA / "terrain_mask.tif", mask, manifest)
    write_geopackage(manifest, buildings, roads, waterways)
    overview_terrain(manifest, terrain, buildings, roads, waterways)
    overview_mask(manifest, mask, buildings)
    for path in sorted(QA.iterdir()):
        print(f"  {path.stat().st_size:>10}  {path.relative_to(cfg.REPO)}")


if __name__ == "__main__":
    main()
