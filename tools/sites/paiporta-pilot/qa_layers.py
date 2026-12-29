"""Overview images of the built site package of the second site, for review.

Reads data/processed/paiporta-pilot/ (the package itself, not data/raw/) and writes
into .scratch/qa/paiporta-pilot/, which is git-ignored:

  overview_1_terrain.png   hillshade with building parts, parcels, roads, the
                           ravine and the box
  overview_2_mask.png      terrain mask by class, with building outlines

The ravine is not in the package. Its line comes from the raw OSM waterway
response and is drawn only as a reference.

These files are for looking at. They are not part of the package and are not
byte-repeatable.

Run from the repo root, after tools/build_site.py:
  uv run --project tools python -I tools/sites/paiporta-pilot/qa_layers.py
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1])]  # this site's files, then tools/: what every site shares

# Matplotlib keeps its configuration and font list inside the lab folder
# (ADR-006 amendment 2). Set before the import.
os.environ["MPLCONFIGDIR"] = str(HERE.parents[2] / ".lab" / "matplotlib")

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib.collections import LineCollection, PathCollection  # noqa: E402
from matplotlib.colors import ListedColormap  # noqa: E402
from matplotlib.lines import Line2D  # noqa: E402
from matplotlib.patches import Patch, Rectangle  # noqa: E402
from matplotlib.path import Path as MplPath  # noqa: E402

import config as cfg  # noqa: E402

PACKAGE = cfg.PROCESSED / cfg.SITE_ID
QA = cfg.SCRATCH / "qa" / cfg.SITE_ID

# The colours of the first site's review images: two hues that pass colour-vision
# checks as a pair, and ink and grey for everything else. Parcels are told from
# roads by the weight and the pattern of their line, not by a hue.
BLUE, ORANGE = "#2a78d6", "#eb6834"
INK, INK_SOFT, SURFACE = "#0b0b0b", "#52514e", "#fcfcfb"
DRIVABLE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified",
            "residential", "service", "living_street"}


def read_package():
    manifest = json.loads((PACKAGE / "site.json").read_text())
    t = manifest["terrain"]
    shape = (t["ny"], t["nx"])
    terrain = np.fromfile(PACKAGE / t["file"], dtype="<f4").reshape(shape)
    mask = np.fromfile(PACKAGE / t["maskFile"], dtype=np.uint8).reshape(shape)
    entries = {entry["name"]: entry for entry in manifest["layers"]}
    read = lambda name: json.loads((PACKAGE / entries[name]["file"]).read_text())["features"]  # noqa: E731
    return manifest, entries, terrain, mask, read("buildings"), read("building_parts"), read("parcels"), read("roads")


def read_ravine() -> np.ndarray:
    osm = json.loads(cfg.OSM_WATERWAY_FILE.read_bytes())
    way = next(element for element in osm["elements"] if element["id"] == cfg.RAVINE_WAY_ID)
    es, ns = cfg.etrs89_to_frame().transform(
        [p["lon"] for p in way["geometry"]], [p["lat"] for p in way["geometry"]])
    return np.column_stack([es, ns])


def hillshade(terrain: np.ndarray, cell: float, azimuth=315.0, altitude=45.0, z=4.0):
    """Shaded relief lit from the north-west. Rows run southward, so the northward
    slope is minus the row gradient. The ground here spans 14 m over the box, so
    heights are exaggerated four times."""
    d_row, d_col = np.gradient(terrain.astype(np.float64) * z, cell)
    dz_east, dz_north = d_col, -d_row
    az, alt = np.radians(azimuth), np.radians(altitude)
    light = (np.sin(az) * np.cos(alt), np.cos(az) * np.cos(alt), np.sin(alt))
    norm = np.sqrt(dz_east**2 + dz_north**2 + 1.0)
    shade = (-dz_east * light[0] - dz_north * light[1] + light[2]) / norm
    return np.clip(shade, 0.0, 1.0)


def ring_paths(polygons) -> list[MplPath]:
    """One path per polygon, holes included. `polygons` are lists of rings."""
    paths = []
    for rings in polygons:
        vertices, codes = [], []
        for ring in rings:
            vertices.extend(ring)
            codes.extend([MplPath.MOVETO] + [MplPath.LINETO] * (len(ring) - 2) + [MplPath.CLOSEPOLY])
        paths.append(MplPath(vertices, codes))
    return paths


def frame_axes(ax, manifest, margin: float) -> None:
    b = manifest["frame"]["bbox"]
    crs = manifest["frame"]["horizontalCrs"]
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
    ax.set_xlabel(f"E (m), {crs}", fontsize=9, color=INK_SOFT)
    ax.set_ylabel(f"N (m), {crs}", fontsize=9, color=INK_SOFT)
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
    ax.text(x0 + 208, y0 + 4.5, "m", ha="left", va="center", fontsize=8, color=INK, zorder=11)

    # North arrow, inside the upper-left corner of the box (the ravine leaves the
    # upper right).
    xn, yn = b["minE"] + 45, b["maxN"] - 105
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


def overview_terrain(manifest, entries, terrain, parts, parcels, roads, ravine) -> None:
    figure, ax = plt.subplots(figsize=(11, 11.6), dpi=200, facecolor=SURFACE)
    ax.imshow(hillshade(terrain, manifest["terrain"]["cellSize"]), cmap="gray",
              vmin=0.15, vmax=1.0, extent=raster_extent(manifest), origin="upper", interpolation="bilinear")

    ax.add_collection(PathCollection(
        ring_paths([part["geometry"] for part in parts]), facecolor=ORANGE, edgecolor="#8f3a16",
        linewidth=0.2, alpha=0.72, zorder=4))
    ax.add_collection(PathCollection(
        ring_paths([rings for parcel in parcels for rings in parcel["geometry"]]),
        facecolor="none", edgecolor=INK_SOFT, linewidth=0.45, linestyle=(0, (3, 1.5)), zorder=5))

    drivable = [line for f in roads if f["values"]["highway"] in DRIVABLE for line in f["geometry"]]
    other = [line for f in roads if f["values"]["highway"] not in DRIVABLE for line in f["geometry"]]
    ax.add_collection(LineCollection(other, colors=INK_SOFT, linewidths=0.6, zorder=6))
    ax.add_collection(LineCollection(drivable, colors=SURFACE, linewidths=2.2, zorder=7))
    ax.add_collection(LineCollection(drivable, colors=INK, linewidths=1.1, zorder=8))
    ax.add_collection(LineCollection([ravine], colors=BLUE, linewidths=2.0, zorder=8))

    frame_axes(ax, manifest, margin=60)
    n_drivable = sum(1 for f in roads if f["values"]["highway"] in DRIVABLE)
    ax.legend(
        handles=[
            Patch(facecolor=ORANGE, edgecolor="#8f3a16", alpha=0.72,
                  label=f"Building parts ({entries['building_parts']['count']}, Spanish Cadastre)"),
            Line2D([], [], color=INK_SOFT, lw=0.8, linestyle=(0, (3, 1.5)),
                   label=f"Parcels ({entries['parcels']['count']}, Spanish Cadastre)"),
            Line2D([], [], color=INK, lw=1.4, label=f"Roads for vehicles ({n_drivable} OSM ways)"),
            Line2D([], [], color=INK_SOFT, lw=0.8,
                   label=f"Other highway ways ({entries['roads']['count'] - n_drivable})"),
            Line2D([], [], color=BLUE, lw=2.0,
                   label="The ravine (OSM line, reference only, not in the package)"),
            Line2D([], [], color=INK, lw=1.3, linestyle=(0, (6, 3)), label="Pilot box, 1 × 1 km"),
        ],
        loc="upper left", bbox_to_anchor=(0.0, -0.065), ncol=3, fontsize=8.5,
        frameon=False, labelcolor=INK)
    ax.set_title(
        "Site package paiporta-pilot: terrain as published (hillshade, lit from the "
        "north-west, heights × 4)\nwith building parts, parcels, roads, the ravine's "
        "line and the box. North is up.", fontsize=11, color=INK, loc="left", pad=10)
    figure.savefig(QA / "overview_1_terrain.png", bbox_inches="tight", facecolor=SURFACE)
    plt.close(figure)


def overview_mask(manifest, mask, buildings) -> None:
    figure, ax = plt.subplots(figsize=(11, 11.6), dpi=200, facecolor=SURFACE)
    colors = ["#dedcd5", ORANGE]
    ax.imshow(mask, cmap=ListedColormap(colors), vmin=-0.5, vmax=1.5,
              extent=raster_extent(manifest), origin="upper", interpolation="nearest")
    ax.add_collection(PathCollection(
        ring_paths([rings for building in buildings for rings in building["geometry"]]),
        facecolor="none", edgecolor=INK, linewidth=0.3, zorder=4))
    frame_axes(ax, manifest, margin=60)
    counts = manifest["terrain"]["maskCellCounts"]
    total = sum(counts.values())
    labels = {entry["value"]: entry["label"] for entry in manifest["terrain"]["maskClasses"]}
    short = {0: labels[0], 1: "as published, cell centre under a building part footprint"}
    ax.legend(
        handles=[
            Patch(facecolor=colors[i], edgecolor=INK_SOFT, linewidth=0.4,
                  label=f"{i}  {short[i]}: {counts[str(i)]:,} cells, {100 * counts[str(i)] / total:.1f} %")
            for i in (0, 1)
        ] + [Line2D([], [], color=INK, lw=0.6, label="Building outlines (Spanish Cadastre)"),
             Line2D([], [], color=INK, lw=1.3, linestyle=(0, (6, 3)), label="Pilot box, 1 × 1 km")],
        loc="upper left", bbox_to_anchor=(0.0, -0.065), ncol=2, fontsize=8.5,
        frameon=False, labelcolor=INK)
    ax.set_title(
        "Site package paiporta-pilot: terrain mask by class, with building outlines.\n"
        "Class 1 is reasoned from the footprints, not known from the source. North is up. "
        "One cell is 1 m.", fontsize=11, color=INK, loc="left", pad=10)
    figure.savefig(QA / "overview_2_mask.png", bbox_inches="tight", facecolor=SURFACE)
    plt.close(figure)


def main() -> None:
    manifest, entries, terrain, mask, buildings, parts, parcels, roads = read_package()
    QA.mkdir(parents=True, exist_ok=True)
    overview_terrain(manifest, entries, terrain, parts, parcels, roads, read_ravine())
    overview_mask(manifest, mask, buildings)
    for path in sorted(QA.glob("overview_*.png")):
        print(f"  {path.stat().st_size:>10}  {path.relative_to(cfg.REPO)}")


if __name__ == "__main__":
    main()
