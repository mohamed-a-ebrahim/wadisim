"""OpenStreetMap ways as the road layer of a site package.

It names no site: a site's pipeline gives the saved Overpass response, the
transformation from longitude and latitude to its frame, and its box. Every
road-like way of the response is kept with its class and its way id; lines are cut
at the box edge and flagged as cut (architecture section 3.4).
"""

from __future__ import annotations

import json
from pathlib import Path

Box = tuple[float, float, float, float]  # min E, min N, max E, max N


def clip_segment(p0, p1, box: Box):
    """Liang-Barsky clip of one segment against the closed box.

    Returns (a, b, starts_at_p0, ends_at_p1), or None when nothing is inside.
    """
    min_e, min_n, max_e, max_n = box
    (x0, y0), (x1, y1) = p0, p1
    dx, dy = x1 - x0, y1 - y0
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, x0 - min_e), (dx, max_e - x0),
                 (-dy, y0 - min_n), (dy, max_n - y0)):
        if p == 0:
            if q < 0:
                return None
            continue
        t = q / p
        if p < 0:
            if t > t1:
                return None
            t0 = max(t0, t)
        else:
            if t < t0:
                return None
            t1 = min(t1, t)
    a = p0 if t0 == 0.0 else (x0 + t0 * dx, y0 + t0 * dy)
    b = p1 if t1 == 1.0 else (x0 + t1 * dx, y0 + t1 * dy)
    return a, b, t0 == 0.0, t1 == 1.0


def clip_way(points: list[tuple[float, float]], closed: bool, box: Box) -> list[list[list[float]]]:
    """The pieces of a way inside the box, in the direction of the way."""
    min_e, min_n, max_e, max_n = box
    pieces: list[list[tuple[float, float]]] = []
    current: list[tuple[float, float]] | None = None
    for p0, p1 in zip(points, points[1:]):
        clipped = clip_segment(p0, p1, box)
        if clipped is None:
            current = None
            continue
        a, b, starts_at_p0, ends_at_p1 = clipped
        if current is not None and starts_at_p0:
            current.append(b)
        else:
            current = [a, b]
            pieces.append(current)
        if not ends_at_p1:
            current = None
    # A closed way cut by the box: the piece that runs through the ring's first
    # node was split there. Join it again.
    inside = lambda p: min_e <= p[0] <= max_e and min_n <= p[1] <= max_n
    if (closed and len(pieces) > 1 and inside(points[0])
            and pieces[0][0] == points[0] and pieces[-1][-1] == points[-1]):
        pieces[0] = pieces.pop() + pieces[0][1:]

    result = []
    for piece in pieces:
        rounded: list[list[float]] = []
        for x, y in piece:
            point = [round(x, 3), round(y, 3)]
            if not rounded or rounded[-1] != point:
                rounded.append(point)
        if len(rounded) >= 2:          # drop a piece that only touches the edge
            result.append(rounded)
    return result


def road_features(response: Path, transformer, box: Box) -> list[dict]:
    """The features of the road layer, from a saved Overpass response of highway ways.

    `transformer.transform(lons, lats)` gives E and N in the site's frame.
    """
    min_e, min_n, max_e, max_n = box
    osm = json.loads(response.read_bytes())
    features = []
    for element in osm["elements"]:
        assert element["type"] == "way" and "highway" in element["tags"]
        lons = [p["lon"] for p in element["geometry"]]
        lats = [p["lat"] for p in element["geometry"]]
        es, ns = transformer.transform(lons, lats)
        points = list(zip(es, ns))
        closed = element["nodes"][0] == element["nodes"][-1]
        lines = clip_way(points, closed, box)
        if not lines:
            continue                    # entirely outside the box
        tags = element["tags"]
        features.append({
            "id": str(element["id"]),
            "values": {
                "highway": tags["highway"],
                "name": tags.get("name"),
                "cut": any(
                    not (min_e <= e <= max_e and min_n <= n <= max_n)
                    for e, n in points),
                "closedRing": closed,
                "area": tags.get("area"),
            },
            "geometry": lines,
        })
    return features


ROAD_COLUMNS = [
    {"name": "highway", "kind": "category",
     "description": "OSM highway class; every class is kept, consumers filter",
     "source": "highway", "origin": "published"},
    {"name": "name", "kind": "category", "description": "OSM name, if any",
     "source": "name", "origin": "published"},
    {"name": "cut", "kind": "boolean",
     "description": "True when any part of the way lies outside frame.bbox and was "
                    "cut away",
     "source": None, "origin": "derived"},
    {"name": "closedRing", "kind": "boolean",
     "description": "True when the way's first and last node are the same node",
     "source": "OSM way nodes", "origin": "derived"},
    {"name": "area", "kind": "category",
     "description": "OSM area tag when present; a closed way is still kept as a line",
     "source": "area", "origin": "published"},
]

ROAD_GEOMETRY_NOTE = (
    "The pieces of the way inside frame.bbox, in the way's direction: a list of "
    "polylines of [E, N] in metres, rounded to the millimetre.")


def data_timestamp(response: Path) -> str:
    """The state of the OSM database a saved Overpass response was made from."""
    return json.loads(response.read_bytes())["osm3s"]["timestamp_osm_base"]
