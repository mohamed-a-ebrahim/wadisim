"""Site package version 1: its shape, its contract, its writer and its reader.

The contract is docs/adr/008-site-package-version-1.md, part 1, with the
multipolygon kind of docs/adr/009-multipolygon-geometry.md. This file names no
site and no source: a site's own file reads its sources and hands a Package to
`write`.

Three things live here:

  Package, Terrain, Layer   what a site's file fills in
  contract_errors           the rules of the ADR, checked on the manifest, the
                            layer files and the rasters as they are (or would
                            be) on disk; used by the writer before it writes and
                            by tools/check_site.py on what was written
  write, read               files out and files in

A package holds no build time: the same Package gives byte-identical files.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pyproj

import cog
import network

PACKAGE_VERSION = 1
MANIFEST_FILE = "site.json"
TERRAIN_FILE = "terrain.f32"
MASK_FILE = "terrain-mask.u8"
UNITS = "metre"

COLUMN_KINDS = ("number", "boolean", "category")
GEOMETRY_KINDS = ("polygon", "lines", "multipolygon")
NAME = re.compile(r"^[A-Za-z][A-Za-z0-9_]*$")
FILE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")

TERRAIN_ENCODING = (
    "Float32, little-endian, row-major, row 0 northernmost, column 0 westernmost, "
    "no header, metres on the frame's vertical datum")
MASK_ENCODING = "Uint8, row-major, same grid as the terrain, no header"


@dataclass
class Layer:
    """One layer: its declaration and its features.

    A feature is {"id": str, "values": {column: value}, "geometry": [[[e, n], ...], ...]},
    with "refs": {relation: identity or None} when the layer has relations. The
    geometry is a list of rings for a `polygon` layer, a list of lines for a
    `lines` layer, and a list of polygons, each a list of rings, for a
    `multipolygon` layer.
    """

    name: str
    file: str
    geometry: str
    identity: dict
    columns: list[dict]
    features: list[dict]
    relations: list[dict] = field(default_factory=list)
    # Further fields of the layer's manifest entry (source, notes, counts).
    extras: dict = field(default_factory=dict)


@dataclass
class Terrain:
    heights: np.ndarray  # float32, shape (ny, nx), row 0 northernmost
    mask: np.ndarray  # uint8, the same shape
    west_e: float
    north_n: float
    cell_size: float
    source: str
    fill: dict
    mask_classes: list[dict]  # {"value": int, "label": str}; class 0 included
    extras: dict = field(default_factory=dict)


@dataclass
class Package:
    site_id: str
    frame: dict
    terrain: Terrain
    layers: list[Layer]
    solids: list[dict]
    provenance: dict
    assumptions: list[dict] = field(default_factory=list)
    # The road network of a lines layer (ADR-014, part 1), or None: {"layer": name,
    # "column": the column that says which lines carry vehicles, "speedsKmh": {value:
    # km/h}, "source": where the site says so, "note": why}. A file a loader may
    # ignore: the package stays at version 1.
    network: dict | None = None


# --- from a Package to the content of its files ----------------------------------


def globe_of(frame: dict) -> dict:
    """Where the site is on the globe, and its grid bearing of true north (ADR-013).

    The centre of the box, in the frame's CRS, to latitude and longitude on
    WGS 84; and the grid bearing of the point 1 km true north of it, along the
    geodesic of azimuth 0 on the CRS's own ellipsoid, put back into the CRS.
    Experiment 018's method (sun/geo.py), where the sign was checked against
    PROJ's own meridian convergence. A field a loader may ignore: the package
    stays at version 1. Values are rounded to 1e-9 degrees, so that a build
    repeats them to the byte.
    """
    crs = pyproj.CRS.from_user_input(frame["horizontalCrs"])
    box = frame["bbox"]
    e = (box["minE"] + box["maxE"]) / 2
    n = (box["minN"] + box["maxN"]) / 2
    lon, lat = pyproj.Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform(e, n)
    ellipsoid = crs.ellipsoid
    geod = pyproj.Geod(a=ellipsoid.semi_major_metre, rf=ellipsoid.inverse_flattening)
    lon_n, lat_n, _ = geod.fwd(lon, lat, 0.0, 1000.0)
    e_n, n_n = pyproj.Transformer.from_crs("EPSG:4326", crs, always_xy=True).transform(lon_n, lat_n)
    bearing = math.degrees(math.atan2(e_n - e, n_n - n))
    return {
        "latitudeDeg": round(lat, 9),
        "longitudeDeg": round(lon, 9),
        "trueNorthGridBearingDeg": round(bearing, 9),
        "at": {"e": e, "n": n},
        "method": (
            "the box's centre to WGS 84 (EPSG:4326) by pyproj; the grid bearing of true north is that of "
            "the point 1000 m along the geodesic of azimuth 0 on the CRS's ellipsoid, put back into the CRS"
        ),
    }


def manifest_of(package: Package) -> dict:
    terrain = package.terrain
    ny, nx = terrain.heights.shape
    values, counts = np.unique(terrain.mask, return_counts=True)
    return {
        "packageVersion": PACKAGE_VERSION,
        "siteId": package.site_id,
        "frame": package.frame,
        "globe": globe_of(package.frame),
        "terrain": {
            "file": TERRAIN_FILE,
            "maskFile": MASK_FILE,
            "westE": terrain.west_e,
            "northN": terrain.north_n,
            "cellSize": terrain.cell_size,
            "nx": nx,
            "ny": ny,
            "source": terrain.source,
            "fill": terrain.fill,
            "maskClasses": terrain.mask_classes,
            "encoding": TERRAIN_ENCODING,
            "maskEncoding": MASK_ENCODING,
            "maskCellCounts": {str(int(v)): int(c) for v, c in zip(values, counts)},
            **terrain.extras,
        },
        "layers": [
            {
                "name": layer.name,
                "file": layer.file,
                "geometry": layer.geometry,
                "count": len(layer.features),
                "identity": layer.identity,
                "columns": layer.columns,
                **({"relations": layer.relations} if layer.relations else {}),
                **layer.extras,
            }
            for layer in package.layers
        ],
        "solids": package.solids,
        "assumptions": package.assumptions,
        "provenance": package.provenance,
    }


def layer_file_of(package: Package, layer: Layer) -> dict:
    """The layer file as an object. Features are sorted by identity."""
    features = []
    for feature in sorted(layer.features, key=lambda f: f["id"]):
        row = {"id": feature["id"], "values": {c["name"]: feature["values"][c["name"]] for c in layer.columns}}
        if layer.relations:
            row["refs"] = {r["name"]: feature["refs"][r["name"]] for r in layer.relations}
        row["geometry"] = feature["geometry"]
        features.append(row)
    return {
        "layer": layer.name,
        "packageVersion": PACKAGE_VERSION,
        "crs": package.frame["horizontalCrs"],
        "count": len(features),
        "features": features,
    }


def compact(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def layer_bytes(content: dict) -> bytes:
    """One JSON object, with the header fields first and one feature per line."""
    lines = ["{"]
    for key, value in content.items():
        if key != "features":
            lines.append(f"{json.dumps(key)}:{compact(value)},")
    lines.append('"features":[')
    features = content["features"]
    lines.extend(
        compact(feature) + ("," if index < len(features) - 1 else "")
        for index, feature in enumerate(features))
    lines.append("]")
    lines.append("}")
    return ("\n".join(lines) + "\n").encode("utf-8")


# --- the contract ----------------------------------------------------------------


def _is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _point_list_error(points, minimum: int, closed: bool) -> str | None:
    if not isinstance(points, list) or len(points) < minimum:
        return f"needs at least {minimum} points"
    for point in points:
        if not (isinstance(point, list) and len(point) == 2 and _is_number(point[0]) and _is_number(point[1])):
            return "has a point that is not a pair [E, N] of finite numbers"
    if closed and points[0] != points[-1]:
        return "is a ring that does not repeat its first point at the end"
    return None


def contract_errors(manifest: dict, layer_files: dict[str, dict], heights: np.ndarray, mask: np.ndarray,
                    limit: int = 50) -> list[str]:
    """Every breach of the version 1 contract, as sentences. Empty means valid.

    `layer_files` maps a layer's file name to its parsed content. `heights` and
    `mask` are the two rasters as flat or two-dimensional arrays.
    """
    errors: list[str] = []

    def fail(message: str) -> None:
        if len(errors) < limit:
            errors.append(message)

    if manifest.get("packageVersion") != PACKAGE_VERSION:
        fail(f"site.json: packageVersion is {manifest.get('packageVersion')!r}, not {PACKAGE_VERSION}")
    if not isinstance(manifest.get("siteId"), str) or not manifest.get("siteId"):
        fail("site.json: siteId must be a non-empty string")

    frame = manifest.get("frame", {})
    if not isinstance(frame.get("horizontalCrs"), str):
        fail("site.json: frame.horizontalCrs must be a string")
    if frame.get("verticalDatum") is not None and not isinstance(frame.get("verticalDatum"), str):
        fail("site.json: frame.verticalDatum must be a string or null")
    if frame.get("units") != UNITS:
        fail(f"site.json: frame.units must be {UNITS!r}")
    for group, keys in (("origin", ("e", "n", "h")), ("bbox", ("minE", "minN", "maxE", "maxN"))):
        for key in keys:
            if not _is_number(frame.get(group, {}).get(key)):
                fail(f"site.json: frame.{group}.{key} must be a number")

    # The terrain an engine draws (ADR-015): optional; its content is checked by cog.cog_errors.
    declared_cog = manifest.get("terrainCog")
    if declared_cog is not None:
        if not (isinstance(declared_cog, dict) and isinstance(declared_cog.get("file"), str)
                and FILE_NAME.match(declared_cog["file"])):
            fail("site.json: terrainCog.file must be a plain file name")
        elif declared_cog.get("of") != "terrain":
            fail("site.json: terrainCog.of must be \"terrain\"")
        crs = declared_cog.get("crs") if isinstance(declared_cog, dict) else None
        if not (isinstance(crs, dict) and crs.get("code") == frame.get("horizontalCrs") and isinstance(crs.get("wkt"), str)):
            fail("site.json: terrainCog.crs must give the frame's horizontalCrs as its code, and a WKT")

    # Terrain and mask.
    terrain = manifest.get("terrain", {})
    for key in ("file", "maskFile"):
        if not (isinstance(terrain.get(key), str) and FILE_NAME.match(terrain[key])):
            fail(f"site.json: terrain.{key} must be a plain file name")
    nx, ny = terrain.get("nx"), terrain.get("ny")
    if not (isinstance(nx, int) and isinstance(ny, int) and nx >= 1 and ny >= 1):
        fail("site.json: terrain.nx and terrain.ny must be positive integers")
        nx = ny = 0
    if not (_is_number(terrain.get("cellSize")) and terrain["cellSize"] > 0):
        fail("site.json: terrain.cellSize must be positive")
    for key in ("westE", "northN"):
        if not _is_number(terrain.get(key)):
            fail(f"site.json: terrain.{key} must be a number")
    if not isinstance(terrain.get("source"), str):
        fail("site.json: terrain.source must be a string")
    fill = terrain.get("fill", {})
    if not isinstance(fill.get("method"), str) or not isinstance(fill.get("parameters"), dict):
        fail("site.json: terrain.fill needs a method and parameters")
    if heights.size != nx * ny:
        fail(f"{terrain.get('file')}: holds {heights.size} values, and nx * ny is {nx * ny}")
    elif not np.isfinite(heights).all():
        fail(f"{terrain.get('file')}: every terrain value must be finite")
    classes = terrain.get("maskClasses")
    declared: list[int] = []
    if not isinstance(classes, list):
        fail("site.json: terrain.maskClasses must be a list")
    else:
        for index, entry in enumerate(classes):
            value = entry.get("value") if isinstance(entry, dict) else None
            if not (isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 255):
                fail(f"site.json: terrain.maskClasses[{index}].value must be an integer from 0 to 255")
                continue
            if value in declared:
                fail(f"site.json: terrain.maskClasses[{index}].value repeats class {value}")
            declared.append(value)
            if not (isinstance(entry.get("label"), str) and entry["label"]):
                fail(f"site.json: terrain.maskClasses[{index}].label must be a non-empty string")
        if 0 not in declared:
            fail("site.json: terrain.maskClasses must list class 0")
    if mask.size != nx * ny:
        fail(f"{terrain.get('maskFile')}: holds {mask.size} values, and nx * ny is {nx * ny}")
    else:
        undeclared = sorted(set(int(v) for v in np.unique(mask)) - set(declared))
        if undeclared:
            fail(f"{terrain.get('maskFile')}: holds the undeclared classes {undeclared}")

    # Layers.
    layers = manifest.get("layers")
    if not isinstance(layers, list):
        fail("site.json: layers must be a list")
        layers = []
    names = [layer.get("name") for layer in layers]
    files = [layer.get("file") for layer in layers]
    reserved = {MANIFEST_FILE, terrain.get("file"), terrain.get("maskFile")}
    ids_of: dict[str, set[str]] = {}
    declared_layers: dict[str, dict] = {}
    for index, layer in enumerate(layers):
        where = f"site.json: layers[{index}]"
        name, file = layer.get("name"), layer.get("file")
        if not (isinstance(name, str) and NAME.match(name)):
            fail(f"{where}.name must match {NAME.pattern}")
            continue
        if names.count(name) > 1:
            fail(f"{where}.name repeats the layer name {name!r}")
        if not (isinstance(file, str) and FILE_NAME.match(file)) or file in reserved or files.count(file) > 1:
            fail(f"{where}.file must be a plain file name used by nothing else in the package")
        if layer.get("geometry") not in GEOMETRY_KINDS:
            fail(f"{where}.geometry must be one of {GEOMETRY_KINDS}")
        if not (isinstance(layer.get("identity"), dict) and isinstance(layer["identity"].get("source"), str)):
            fail(f"{where}.identity.source must say what the identity is in the source")
        columns = layer.get("columns")
        if not isinstance(columns, list):
            fail(f"{where}.columns must be a list")
            columns = []
        relations = layer.get("relations", [])
        used: list[str] = []
        for c, column in enumerate(columns):
            if not (isinstance(column.get("name"), str) and NAME.match(column["name"])):
                fail(f"{where}.columns[{c}].name must match {NAME.pattern}")
            if column.get("kind") not in COLUMN_KINDS:
                fail(f"{where}.columns[{c}].kind must be one of {COLUMN_KINDS}")
            used.append(column.get("name"))
        for r, relation in enumerate(relations):
            if not (isinstance(relation.get("name"), str) and NAME.match(relation["name"])):
                fail(f"{where}.relations[{r}].name must match {NAME.pattern}")
            if relation.get("to") not in names:
                fail(f"{where}.relations[{r}].to names no layer of the manifest")
            if not isinstance(relation.get("optional", False), bool):
                fail(f"{where}.relations[{r}].optional must be true or false")
            used.append(relation.get("name"))
        if len(set(used)) != len(used):
            fail(f"{where}: column and relation names must be unique together")
        declared_layers[name] = layer

    # Layer files, first pass: structure, values, identities.
    for name, layer in declared_layers.items():
        file = layer.get("file")
        content = layer_files.get(file)
        if content is None:
            fail(f"{file}: missing")
            continue
        if content.get("layer") != name:
            fail(f"{file}: layer is {content.get('layer')!r}, and the manifest says {name!r}")
        if content.get("packageVersion") != PACKAGE_VERSION:
            fail(f"{file}: packageVersion is {content.get('packageVersion')!r}")
        if content.get("crs") != frame.get("horizontalCrs"):
            fail(f"{file}: crs is {content.get('crs')!r}, and the frame is in {frame.get('horizontalCrs')!r}")
        features = content.get("features")
        if not isinstance(features, list):
            fail(f"{file}: features must be a list")
            continue
        if not (content.get("count") == len(features) == layer.get("count")):
            fail(f"{file}: holds {len(features)} features; its count says {content.get('count')!r} "
                 f"and the manifest {layer.get('count')!r}")
        kinds = {c["name"]: c["kind"] for c in layer.get("columns", []) if isinstance(c.get("name"), str)}
        relation_names = {r["name"] for r in layer.get("relations", []) if isinstance(r.get("name"), str)}
        geometry_kind = layer.get("geometry")
        rings = geometry_kind in ("polygon", "multipolygon")
        ids: set[str] = set()
        for i, feature in enumerate(features):
            at = f"{file}: features[{i}]"
            identity = feature.get("id")
            if not (isinstance(identity, str) and identity):
                fail(f"{at}.id must be a non-empty string")
            elif identity in ids:
                fail(f"{at}.id repeats the identity {identity!r}")
            else:
                ids.add(identity)
            expected_keys = {"id", "values", "geometry"} | ({"refs"} if relation_names else set())
            if set(feature) != expected_keys:
                fail(f"{at} must have exactly the keys {sorted(expected_keys)}")
                continue
            values = feature["values"]
            if not isinstance(values, dict) or set(values) != set(kinds):
                fail(f"{at}.values must have exactly the declared columns")
            else:
                for column, kind in kinds.items():
                    value = values[column]
                    good = (
                        (kind == "number" and (value is None or _is_number(value)))
                        or (kind == "boolean" and isinstance(value, bool))
                        or (kind == "category" and (value is None or isinstance(value, str)))
                    )
                    if not good:
                        fail(f"{at}.values.{column} is not a {kind}: {value!r}")
            if relation_names and (not isinstance(feature["refs"], dict) or set(feature["refs"]) != relation_names):
                fail(f"{at}.refs must have exactly the declared relations")
            parts = feature["geometry"]
            if not isinstance(parts, list) or len(parts) < 1:
                fail(f"{at}.geometry must have at least one " + ("polygon" if geometry_kind == "multipolygon" else "part"))
            elif geometry_kind == "multipolygon":
                # One more level: a list of polygons, each a list of rings.
                for q, polygon in enumerate(parts):
                    if not isinstance(polygon, list) or len(polygon) < 1:
                        fail(f"{at}.geometry[{q}] must have at least one ring")
                        continue
                    for p, ring in enumerate(polygon):
                        problem = _point_list_error(ring, 4, True)
                        if problem:
                            fail(f"{at}.geometry[{q}][{p}] {problem}")
            else:
                for p, part in enumerate(parts):
                    problem = _point_list_error(part, 4 if rings else 2, rings)
                    if problem:
                        fail(f"{at}.geometry[{p}] {problem}")
        ids_of[name] = ids

    # Second pass: every reference resolves.
    for name, layer in declared_layers.items():
        content = layer_files.get(layer.get("file"))
        if content is None or not isinstance(content.get("features"), list):
            continue
        for relation in layer.get("relations", []):
            target = ids_of.get(relation.get("to"), set())
            optional = relation.get("optional", False)
            for i, feature in enumerate(content["features"]):
                refs = feature.get("refs")
                if not isinstance(refs, dict) or relation.get("name") not in refs:
                    continue
                reference = refs[relation["name"]]
                if reference is None:
                    if not optional:
                        fail(f"{layer['file']}: features[{i}].refs.{relation['name']} is null, "
                             "and the relation is not optional")
                elif reference not in target:
                    fail(f"{layer['file']}: features[{i}] ({feature.get('id')!r}): relation "
                         f"{relation['name']!r} names {reference!r}, which is not in layer {relation.get('to')!r}")

    # Solids and assumptions.
    def column_kind(layer_name: str, column: str) -> str | None:
        layer = declared_layers.get(layer_name, {})
        return next((c.get("kind") for c in layer.get("columns", []) if c.get("name") == column), None)

    solids = manifest.get("solids")
    if not isinstance(solids, list):
        fail("site.json: solids must be a list")
        solids = []
    solid_layers = [entry.get("layer") for entry in solids]
    for index, entry in enumerate(solids):
        where = f"site.json: solids[{index}]"
        layer = declared_layers.get(entry.get("layer"))
        if layer is None:
            fail(f"{where}.layer names no layer of the manifest")
            continue
        if layer.get("geometry") != "polygon":
            fail(f"{where}.layer must be a polygon layer")
        if solid_layers.count(entry["layer"]) > 1:
            fail(f"{where}.layer is the layer of more than one solids entry")
        for key in ("base", "top"):
            if column_kind(entry["layer"], entry.get(key)) != "number":
                fail(f"{where}.{key} must name a number column of layer {entry['layer']!r}")
        if "feature" in entry:
            relation = next((r for r in layer.get("relations", []) if r.get("name") == entry["feature"]), None)
            if relation is None or relation.get("optional", False):
                fail(f"{where}.feature must name a relation of the layer that is not optional")
    for index, entry in enumerate(manifest.get("assumptions", [])):
        where = f"site.json: assumptions[{index}]"
        if entry.get("layer") not in declared_layers:
            fail(f"{where}.layer names no layer of the manifest")
            continue
        for column in entry.get("columns", []):
            if column_kind(entry["layer"], column) is None:
                fail(f"{where}.columns names {column!r}, which is not a column of the layer")
        if not entry.get("columns"):
            fail(f"{where}.columns must name at least one column")
        if column_kind(entry["layer"], entry.get("marker")) != "boolean":
            fail(f"{where}.marker must name a boolean column of the layer")
        if not isinstance(entry.get("rule"), str) or not isinstance(entry.get("parameters"), dict):
            fail(f"{where} needs a rule and parameters")

    # The road network (ADR-014, part 1): optional; checked when it is there.
    declared_network = manifest.get("network")
    if declared_network is not None:
        if not isinstance(declared_network, dict) or declared_network.get("file") != network.NETWORK_FILE:
            fail(f"site.json: network.file must be {network.NETWORK_FILE!r}")
        elif declared_network["file"] not in layer_files:
            fail(f"site.json: network names {declared_network['file']!r}, which is not there")
        else:
            layer = declared_layers.get(declared_network.get("layer"), {})
            if layer.get("geometry") != "lines":
                fail("site.json: network.layer must name a lines layer")
            vehicles = declared_network.get("vehicles", {})
            if column_kind(declared_network.get("layer"), vehicles.get("column")) != "category":
                fail("site.json: network.vehicles.column must name a category column of its layer")
            for message in network.contract_errors(declared_network, layer_files[declared_network["file"]],
                                                   layer_files.get(layer.get("file"))):
                fail(message)

    provenance = manifest.get("provenance", {})
    if not isinstance(provenance.get("toolVersion"), str) or not isinstance(provenance.get("licensesRef"), str):
        fail("site.json: provenance needs toolVersion and licensesRef")
    for index, entry in enumerate(provenance.get("inputs", [])):
        if not isinstance(entry.get("path"), str) or not isinstance(entry.get("sha256"), str):
            fail(f"site.json: provenance.inputs[{index}] needs a path and a sha256")
    return errors


# --- files out, files in ---------------------------------------------------------


def write(package: Package, out: Path) -> dict[str, str]:
    """Writes the package into the folder `out` and returns the checksum of each file.

    Refuses to write a package that breaks the contract. Removes what was in the
    folder before.
    """
    manifest = manifest_of(package)
    contents = {layer.file: layer_file_of(package, layer) for layer in package.layers}
    heights = np.ascontiguousarray(package.terrain.heights, dtype="<f4")
    mask = np.ascontiguousarray(package.terrain.mask, dtype=np.uint8)
    if heights.shape != mask.shape:
        raise SystemExit("the terrain and its mask have different shapes")
    network_content = None
    if package.network is not None:
        declared = package.network
        layer = next((layer for layer in package.layers if layer.name == declared["layer"]), None)
        if layer is None or layer.geometry != "lines":
            raise SystemExit(f"the network's layer {declared['layer']!r} is not a lines layer of the package")
        network_content = network.build(layer.name, contents[layer.file]["features"], declared["column"], declared["speedsKmh"])
        entry = network.declaration(layer.name, declared["column"], declared["speedsKmh"], network_content,
                                    declared["source"], declared["note"])
        # The entry follows the layers in the manifest.
        manifest = {key: value for pair in (
            [(key, value)] + ([("network", entry)] if key == "layers" else []) for key, value in manifest.items()
        ) for key, value in pair}
        contents_with_network = {**contents, network.NETWORK_FILE: network_content}
    else:
        contents_with_network = contents
    # The terrain an existing engine draws (ADR-015, section 4): the same heights
    # as a Cloud Optimized GeoTIFF, declared after the terrain. A loader may ignore it.
    terrain = package.terrain
    cog_content = cog.cog_bytes(heights, terrain.west_e, terrain.north_n, terrain.cell_size,
                                package.frame["horizontalCrs"])
    cog_problems = cog.cog_errors(cog_content, heights, terrain.west_e, terrain.north_n, terrain.cell_size,
                                  package.frame["horizontalCrs"])
    if cog_problems:
        raise SystemExit("the terrain's COG is not right:\n  " + "\n  ".join(cog_problems))
    manifest = {key: value for pair in (
        [(key, value)] + ([("terrainCog", cog.declaration(cog_content, package.frame["horizontalCrs"]))]
                          if key == "terrain" else []) for key, value in manifest.items()
    ) for key, value in pair}
    errors = contract_errors(manifest, contents_with_network, heights, mask)
    if errors:
        raise SystemExit("the package breaks the contract:\n  " + "\n  ".join(errors))

    files: dict[str, bytes] = {
        TERRAIN_FILE: heights.tobytes(),
        MASK_FILE: mask.tobytes(),
        MANIFEST_FILE: (json.dumps(manifest, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8"),
    }
    files[cog.COG_FILE] = cog_content
    for file, content in contents.items():
        files[file] = layer_bytes(content)
    if network_content is not None:
        files[network.NETWORK_FILE] = network.file_bytes(network_content, compact)

    out.mkdir(parents=True, exist_ok=True)
    for stale in out.iterdir():
        stale.unlink()
    checksums = {}
    for name in sorted(files):
        (out / name).write_bytes(files[name])
        checksums[name] = hashlib.sha256(files[name]).hexdigest()
    return checksums


def read(folder: Path) -> tuple[dict, dict[str, dict], np.ndarray, np.ndarray]:
    """The manifest, the layer files by file name, and the two rasters as flat arrays."""
    manifest = json.loads((folder / MANIFEST_FILE).read_bytes())
    layer_files = {}
    for layer in manifest.get("layers", []):
        path = folder / str(layer.get("file"))
        if path.is_file():
            layer_files[layer["file"]] = json.loads(path.read_bytes())
    declared_network = manifest.get("network")
    if isinstance(declared_network, dict) and (folder / str(declared_network.get("file"))).is_file():
        layer_files[declared_network["file"]] = json.loads((folder / declared_network["file"]).read_bytes())
    heights = np.fromfile(folder / manifest["terrain"]["file"], dtype="<f4")
    mask = np.fromfile(folder / manifest["terrain"]["maskFile"], dtype=np.uint8)
    return manifest, layer_files, heights, mask
