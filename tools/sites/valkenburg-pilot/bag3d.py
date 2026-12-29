"""Read buildings from the raw 3DBAG CityJSON tiles.

One place for how a 3DBAG building becomes a feature, used by the analysis, the
build and the data check.

What the tiles hold (measured, experiment 001):
  - A `Building` object per `identificatie`, with every attribute and an LoD 0
    footprint at z = 0.
  - One or more `BuildingPart` children. A part has no attributes; it has LoD 1.2,
    1.3 and 2.2 solids.

What a part gives here (direction's ruling 1, session 2):
  - footprint: the ground surface of its LoD 1.2 solid, as a 2D polygon;
  - h_base, h_top: the lowest and highest z of that solid. Derived from geometry.

What the building gives (architecture 3.3, ADR-002 as accepted):
  - lod0: the registry outline, the LoD 0 footprint. It decides the crossing flag;
  - has_defective_roof_values: the one explicit rule for a defective source value.

Coordinates are EPSG:28992 and NAP, rounded to the millimetre.
"""

from __future__ import annotations

import gzip
import json
from dataclasses import dataclass, field

import shapely
from shapely.geometry import Polygon, box
from shapely.geometry.polygon import orient

import config as cfg


@dataclass
class Part:
    part_id: str            # "<identificatie>-<n>", as in the tile
    footprint: Polygon      # exterior counter-clockwise, holes clockwise
    h_base: float           # lowest z of the LoD 1.2 solid
    h_top: float            # highest z of the LoD 1.2 solid


@dataclass
class Building:
    identificatie: str
    tile_id: str
    attributes: dict
    lod0: Polygon           # the LoD 0 footprint on the Building object
    parts: list[Part] = field(default_factory=list)

    @property
    def footprint(self):
        """Union of the parts' footprints."""
        if len(self.parts) == 1:
            return self.parts[0].footprint
        return shapely.union_all([part.footprint for part in self.parts])

    @property
    def has_defective_roof_values(self) -> bool:
        """The rule of architecture 3.3: the published roof maximum is below the
        published ground. The package then writes the roof values as missing."""
        return self.attributes["b3_h_dak_max"] < self.attributes["b3_h_maaiveld"]


def _polygon(rings, vertex) -> Polygon:
    shell, *holes = [[vertex(index)[:2] for index in ring] for ring in rings]
    return orient(Polygon(shell, holes), 1.0)


def load_tile(tile_id: str) -> list[Building]:
    with gzip.open(cfg.bag3d_tile_file(tile_id), "rb") as handle:
        city = json.load(handle)
    assert city["type"] == "CityJSON"
    assert city["metadata"]["version"] == cfg.BAG3D_RELEASE
    assert city["metadata"]["referenceSystem"].endswith("/EPSG/0/7415")  # RD New + NAP
    scale, translate = city["transform"]["scale"], city["transform"]["translate"]
    raw_vertices = city["vertices"]

    def vertex(index: int) -> tuple[float, float, float]:
        v = raw_vertices[index]
        return (
            round(v[0] * scale[0] + translate[0], 3),
            round(v[1] * scale[1] + translate[1], 3),
            round(v[2] * scale[2] + translate[2], 3),
        )

    objects = city["CityObjects"]
    buildings: list[Building] = []
    for object_id in sorted(objects):
        obj = objects[object_id]
        if obj["type"] != "Building":
            continue
        assert obj["attributes"]["identificatie"] == object_id
        (lod0,) = obj["geometry"]
        assert lod0["lod"] == "0" and lod0["type"] == "MultiSurface"
        (lod0_surface,) = lod0["boundaries"]
        building = Building(
            identificatie=object_id,
            tile_id=tile_id,
            attributes=obj["attributes"],
            lod0=_polygon(lod0_surface, vertex),
        )
        for child_id in sorted(obj["children"]):
            child = objects[child_id]
            assert child["type"] == "BuildingPart" and child["parents"] == [object_id]
            (solid,) = [g for g in child["geometry"] if g["lod"] == "1.2"]
            assert solid["type"] == "Solid"
            (shell,) = solid["boundaries"]
            surface_types = [s["type"] for s in solid["semantics"]["surfaces"]]
            (values,) = solid["semantics"]["values"]
            (ground,) = [
                surface for surface, value in zip(shell, values)
                if surface_types[value] == "GroundSurface"
            ]
            zs = [vertex(index)[2] for surface in shell for ring in surface for index in ring]
            building.parts.append(Part(
                part_id=child_id,
                footprint=_polygon(ground, vertex),
                h_base=min(zs),
                h_top=max(zs),
            ))
        assert building.parts, object_id
        buildings.append(building)
    return buildings


def load_all() -> list[Building]:
    """Every building of the four tiles, sorted by identity. Identities are unique."""
    buildings = [b for tile_id in cfg.BAG3D_TILES for b in load_tile(tile_id)]
    buildings.sort(key=lambda b: b.identificatie)
    identities = [b.identificatie for b in buildings]
    assert len(set(identities)) == len(identities), "a building appears in two tiles"
    return buildings


PILOT_BOX = box(cfg.MIN_E, cfg.MIN_N, cfg.MAX_E, cfg.MAX_N)


def in_box(buildings: list[Building]) -> list[Building]:
    """Buildings whose footprint has any area inside the box. Kept whole."""
    return [b for b in buildings if b.footprint.intersection(PILOT_BOX).area > 0]


def crosses_box_edge(building: Building) -> bool:
    """Decided by the outline (LoD 0), not by the parts (ADR-002 as accepted)."""
    return not building.lod0.within(PILOT_BOX)
