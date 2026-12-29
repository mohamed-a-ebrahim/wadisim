"""Read buildings, building parts and parcels from the Spanish Cadastre's INSPIRE files.

One place for how a feature of the Cadastre becomes a feature of the package, used
by the build, the data check and the review layers. The GML is read straight from
the zip archives in data/raw/catastro/; nothing is unpacked.

What the files hold (measured, experiment 005):
  - building.gml: one `Building` per cadastral reference (`inspireId/localId`, 14
    characters, the reference of its parcel). Its geometry is a surface of one or
    more polygon patches: a building can be several separate blocks under one
    identity. No height and no floor count at building level.
  - buildingpart.gml: `BuildingPart` features, identified by the building's
    reference plus `_partN`. Each is one polygon, with a number of floors above
    ground, a number of floors below ground and a height below ground.
  - cadastralparcel.gml: `CadastralParcel` features identified by their cadastral
    reference. A few references are carried by several features: the pieces of one
    parcel. They are joined here into one feature of several polygons.

Coordinates are EPSG:25830, easting then northing, rounded to the millimetre. A
polygon's outer ring is made counter-clockwise and its holes clockwise, as the
package format asks. There are no heights in these files.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass, field
from pathlib import Path

import shapely
from shapely.geometry import MultiPolygon, Polygon, box
from shapely.geometry.polygon import orient

import config as cfg


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _ring(pos_list: str) -> list[tuple[float, float]]:
    """A ring as the package writes it: on the millimetre, with no point repeated
    in a row, closed."""
    numbers = [float(value) for value in pos_list.split()]
    points: list[tuple[float, float]] = []
    for e, n in zip(numbers[0::2], numbers[1::2]):
        point = (round(e, 3), round(n, 3))
        if not points or points[-1] != point:
            points.append(point)
    if points and points[0] != points[-1]:
        points.append(points[0])
    return points


def _patches(element: ET.Element) -> tuple[list[Polygon], int]:
    """Every polygon patch under an element, as a polygon with its holes, oriented.
    Also how many rings had fewer than three distinct points after rounding and
    were left out (a hole), or made the patch unusable (an outer ring)."""
    polygons: list[Polygon] = []
    dropped = 0
    for patch in element.iter():
        if _local(patch.tag) != "PolygonPatch":
            continue
        exterior = None
        interiors = []
        for child in patch:
            name = _local(child.tag)
            pos = next((node.text for node in child.iter() if _local(node.tag) == "posList"), None)
            if pos is None:
                continue
            ring = _ring(pos)
            if len(ring) < 4:
                dropped += 1
                continue
            if name == "exterior":
                exterior = ring
            elif name == "interior":
                interiors.append(ring)
        if exterior is not None:
            polygons.append(orient(Polygon(exterior, interiors), 1.0))
    return polygons, dropped


def _text(element: ET.Element, name: str) -> str | None:
    for node in element.iter():
        if _local(node.tag) == name:
            return (node.text or "").strip() or None
    return None


def _number(text: str | None) -> float | None:
    if text is None:
        return None
    value = float(text)
    return int(value) if value == int(value) else value


@dataclass
class Feature:
    id: str
    polygons: list[Polygon]
    attributes: dict = field(default_factory=dict)
    # How many features of the source carry this identity (parcels in pieces).
    pieces: int = 1

    @property
    def geometry(self):
        return self.polygons[0] if len(self.polygons) == 1 else MultiPolygon(self.polygons)


def _read(archive: Path, member: str, feature_name: str, fields: list[str]) -> tuple[list[Feature], int]:
    features: list[Feature] = []
    dropped_rings = 0
    with zipfile.ZipFile(archive) as opened, opened.open(member) as stream:
        for _, element in ET.iterparse(stream, events=("end",)):
            if _local(element.tag) != feature_name:
                continue
            identity = _text(element, "localId")
            polygons, dropped = _patches(element)
            dropped_rings += dropped
            assert identity, "a feature without an identity"
            assert polygons, f"{identity} has no polygon"
            features.append(Feature(identity, polygons, {name: _text(element, name) for name in fields}))
            element.clear()
    return features, dropped_rings


BOX = box(*cfg.BOX)


def touches_box(feature: Feature) -> bool:
    return feature.geometry.intersects(BOX)


def crosses_box_edge(feature: Feature) -> bool:
    """True when the geometry is not entirely inside the box. The feature is kept whole."""
    return not feature.geometry.within(BOX)


@dataclass
class Cadastre:
    buildings: list[Feature]          # those that touch the box, kept whole
    parts_of: dict[str, list[Feature]]  # by building identity, in the order of the file
    parcels: list[Feature]            # those that touch the box, pieces joined
    counts: dict


def part_owner(part_id: str) -> str:
    return re.sub(r"_part\d+$", "", part_id)


def load() -> Cadastre:
    all_buildings, dropped_b = _read(
        cfg.CADASTRE_BUILDINGS_FILE, cfg.BUILDINGS_MEMBER, "Building",
        ["conditionOfConstruction", "beginning", "currentUse", "numberOfDwellings",
         "numberOfBuildingUnits", "value"])
    all_parts, dropped_p = _read(
        cfg.CADASTRE_BUILDINGS_FILE, cfg.PARTS_MEMBER, "BuildingPart",
        ["numberOfFloorsAboveGround", "numberOfFloorsBelowGround", "heightBelowGround"])
    parcel_features, dropped_c = _read(
        cfg.CADASTRE_PARCELS_FILE, cfg.PARCELS_MEMBER, "CadastralParcel", ["areaValue"])

    assert len({b.id for b in all_buildings}) == len(all_buildings), "a building identity is repeated"
    assert len({p.id for p in all_parts}) == len(all_parts), "a part identity is repeated"
    assert all(len(p.polygons) == 1 for p in all_parts), "a building part of several polygons"

    # Parcels: the pieces of one identity become one feature of several polygons,
    # in the order of the file. The published areas of the pieces are added up.
    joined: dict[str, Feature] = {}
    for piece in parcel_features:
        whole = joined.get(piece.id)
        if whole is None:
            joined[piece.id] = piece
        else:
            whole.polygons.extend(piece.polygons)
            whole.pieces += 1
            areas = [_number(whole.attributes["areaValue"]), _number(piece.attributes["areaValue"])]
            whole.attributes["areaValue"] = None if None in areas else str(sum(areas))
    all_parcels = list(joined.values())

    buildings = [b for b in all_buildings if touches_box(b)]
    kept = {b.id for b in buildings}
    parts_of: dict[str, list[Feature]] = {identity: [] for identity in kept}
    for part in all_parts:
        owner = part_owner(part.id)
        if owner in kept:
            parts_of[owner].append(part)
    parcels = [p for p in all_parcels if touches_box(p)]

    all_building_ids = {b.id for b in all_buildings}
    counts = {
        "municipality": {
            "buildings": len(all_buildings),
            "buildingParts": len(all_parts),
            "partsWhoseBuildingIsNotInTheFile": sum(1 for p in all_parts if part_owner(p.id) not in all_building_ids),
            "parcelFeatures": len(parcel_features),
            "parcelIdentities": len(all_parcels),
            "parcelIdentitiesInSeveralPieces": sum(1 for p in all_parcels if p.pieces > 1),
            "buildingsWhoseIdentityIsAParcelIdentity": len(all_building_ids & set(joined)),
        },
        "ringsDroppedAfterRounding": {"buildings": dropped_b, "buildingParts": dropped_p, "parcels": dropped_c},
    }
    return Cadastre(buildings, parts_of, parcels, counts)


def is_valid(feature: Feature) -> bool:
    return all(shapely.is_valid(polygon) for polygon in feature.polygons)
