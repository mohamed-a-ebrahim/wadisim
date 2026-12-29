"""A road network from a site package's lines layer (ADR-014, part 1).

It names no site, no layer and no class. A site's pipeline gives the features
of its lines layer as the package writes them, the column whose value says
which roads carry vehicles, and the speed of each value that does, from the
site's own configuration. What comes out is the content of the package's
network file and the declaration its manifest carries.

The rule, in the words of ADR-014:

- A node is a point [E, N] of the layer at which a line may be entered or left:
  the first and the last point of every piece of every line, and every point
  that occurs more than once in the layer (where two lines, or two passes of
  one line, share a point of the data). Points are compared exactly, as the
  package writes them (rounded to the millimetre). Nodes are numbered in the
  order in which they first occur, reading the layer file in its order
  (features by identity), each piece from its first point.
- An edge is the stretch of one piece of one line between two nodes that
  follow each other along it, with no node in between. It keeps the identity
  of its line, the index of the piece and the indices of its first and last
  point in that piece, and its points. A stretch of length zero (two equal
  points in a row) is no edge.
- Its length is the sum of its segments' lengths in metres, rounded to the
  millimetre. Its speed is the speed the declaration gives the line's value in
  the declared column, in km/h, or null when the declaration gives that value
  none: the edge is in the network, and carries no vehicles.
- Edges are undirected. The network has no turns, no lanes and no one-way
  streets (step 6's brief, ruling 7).
"""

from __future__ import annotations

import math

NETWORK_FILE = "network.json"


def build(layer_name: str, features: list[dict], column: str, speeds_kmh: dict[str, float]) -> dict:
    """The network file's content. `features` in the order the layer file has them."""
    ordered = sorted(features, key=lambda feature: feature["id"])
    occurrences: dict[tuple[float, float], int] = {}
    for feature in ordered:
        for piece in feature["geometry"]:
            for point in piece:
                key = (point[0], point[1])
                occurrences[key] = occurrences.get(key, 0) + 1

    node_of: dict[tuple[float, float], int] = {}
    nodes: list[list[float]] = []

    def node(point) -> int:
        key = (point[0], point[1])
        index = node_of.get(key)
        if index is None:
            index = len(nodes)
            node_of[key] = index
            nodes.append([point[0], point[1]])
        return index

    edges: list[dict] = []
    for feature in ordered:
        value = feature["values"].get(column)
        speed = speeds_kmh.get(value) if isinstance(value, str) else None
        for piece_index, piece in enumerate(feature["geometry"]):
            last = len(piece) - 1
            start = 0
            node(piece[0])
            for at in range(1, last + 1):
                point = piece[at]
                if not (at == last or occurrences[(point[0], point[1])] > 1):
                    continue
                stretch = piece[start:at + 1]
                length = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(stretch, stretch[1:]))
                if length > 0:
                    edges.append({
                        "road": feature["id"],
                        "piece": piece_index,
                        "points": [start, at],
                        "from": node(piece[start]),
                        "to": node(point),
                        "length": round(length, 3),
                        "speed": speed,
                        "geometry": stretch,
                    })
                else:
                    node(point)
                start = at
    return {
        "network": layer_name,
        "packageVersion": 1,
        "nodeCount": len(nodes),
        "edgeCount": len(edges),
        "nodes": nodes,
        "edges": edges,
    }


def declaration(layer_name: str, column: str, speeds_kmh: dict[str, float], content: dict, source: str, note: str) -> dict:
    """The manifest's `network` entry: the file, what it is built from, and the site's declaration of vehicles."""
    carrying = [edge for edge in content["edges"] if edge["speed"] is not None]
    return {
        "file": NETWORK_FILE,
        "layer": layer_name,
        "nodes": content["nodeCount"],
        "edges": content["edgeCount"],
        "edgesCarryingVehicles": len(carrying),
        "rule": (
            "A node is a point of the layer where a line may be entered or left: the ends of every piece, and every "
            "point that occurs more than once in the layer, compared exactly. An edge is the stretch of one piece "
            "between two nodes that follow each other along it; it keeps its line's identity, its piece and the "
            "indices of its first and last point. Length in metres, rounded to the millimetre; edges are undirected "
            "(ADR-014, part 1)."
        ),
        "vehicles": {
            "column": column,
            "speedKmhByValue": dict(sorted(speeds_kmh.items())),
            "otherValues": "carry no vehicles: their edges have speed null",
            "source": source,
            "note": note,
        },
        "lengthUnit": "metre",
        "speedUnit": "km/h",
    }


def file_bytes(content: dict, compact) -> bytes:
    """One JSON object: the header fields first, then one node and one edge per line."""
    lines = ["{"]
    for key, value in content.items():
        if key not in ("nodes", "edges"):
            lines.append(f'"{key}":{compact(value)},')
    for key in ("nodes", "edges"):
        rows = content[key]
        lines.append(f'"{key}":[')
        lines.extend(compact(row) + ("," if index < len(rows) - 1 else "") for index, row in enumerate(rows))
        lines.append("]" + ("," if key == "nodes" else ""))
    lines.append("}")
    return ("\n".join(lines) + "\n").encode("utf-8")


def contract_errors(manifest_entry: dict, content: dict, layer_file: dict | None) -> list[str]:
    """The network file against its manifest entry and its layer. Empty when it holds."""
    errors: list[str] = []
    nodes = content.get("nodes")
    edges = content.get("edges")
    if not isinstance(nodes, list) or not isinstance(edges, list):
        return [f"{NETWORK_FILE}: needs nodes and edges"]
    if content.get("nodeCount") != len(nodes) or content.get("edgeCount") != len(edges):
        errors.append(f"{NETWORK_FILE}: nodeCount and edgeCount must be the lengths of nodes and edges")
    if manifest_entry.get("nodes") != len(nodes) or manifest_entry.get("edges") != len(edges):
        errors.append("site.json: network.nodes and network.edges must be the counts of the file")
    if layer_file is None:
        errors.append(f"site.json: network.layer names no layer of the package")
        return errors
    ids = {feature["id"] for feature in layer_file["features"]}
    speeds = manifest_entry.get("vehicles", {}).get("speedKmhByValue", {})
    allowed_speeds = set(speeds.values())
    for index, edge in enumerate(edges):
        where = f"{NETWORK_FILE}: edges[{index}]"
        if edge.get("road") not in ids:
            errors.append(f"{where}.road names no feature of layer {manifest_entry.get('layer')!r}")
        for end in ("from", "to"):
            if not (isinstance(edge.get(end), int) and 0 <= edge[end] < len(nodes)):
                errors.append(f"{where}.{end} is not a node")
        if not (isinstance(edge.get("length"), (int, float)) and edge["length"] > 0):
            errors.append(f"{where}.length must be above 0")
        if edge.get("speed") is not None and edge["speed"] not in allowed_speeds:
            errors.append(f"{where}.speed is not a speed of the declaration")
        if len(errors) >= 50:
            break
    return errors
