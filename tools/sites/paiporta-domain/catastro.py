"""Read buildings, building parts and parcels from the Spanish Cadastre's INSPIRE files,
over several municipalities.

paiporta-pilot's catastro.py, with one change: the files of every municipality of
config.MUNICIPALITIES are read, and a feature is kept by its own geometry, whichever
file it comes from. How a feature of the Cadastre becomes a feature of the package
is the pilot's, unchanged. The GML is read straight from the zip archives in
data/raw/catastro/; nothing is unpacked.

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


def _read(archive: Path, member: str, feature_name: str, fields: list[str],
          keep=None) -> tuple[list[Feature], int, list[str]]:
    """The features of one member, and every identity in it. With `keep`, only
    the features it accepts are returned whole (a large municipality's file is
    mostly outside the box); every identity is still listed, for the counts."""
    features: list[Feature] = []
    identities: list[str] = []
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
            identities.append(identity)
            feature = Feature(identity, polygons, {name: _text(element, name) for name in fields})
            if keep is None or keep(feature):
                features.append(feature)
            element.clear()
    return features, dropped_rings, identities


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
    municipality_of: dict[str, str]   # building or parcel identity to its file's municipality


def part_owner(part_id: str) -> str:
    return re.sub(r"_part\d+$", "", part_id)


def load_municipality(code: str) -> tuple[list[Feature], dict[str, list[Feature]], list[Feature], dict]:
    """One municipality's buildings, parts and parcels that touch the box: the
    pilot's load(), for the files of `code`."""
    buildings, dropped_b, building_ids = _read(
        cfg.cadastre_buildings_file(code), cfg.buildings_member(code), "Building",
        ["conditionOfConstruction", "beginning", "currentUse", "numberOfDwellings",
         "numberOfBuildingUnits", "value"], keep=touches_box)
    kept = {b.id for b in buildings}
    # A part is kept when its building is; its geometry is not tested.
    parts, dropped_p, part_ids = _read(
        cfg.cadastre_buildings_file(code), cfg.parts_member(code), "BuildingPart",
        ["numberOfFloorsAboveGround", "numberOfFloorsBelowGround", "heightBelowGround"],
        keep=lambda part: part_owner(part.id) in kept)
    # A parcel of several pieces is kept when one of its pieces touches the box;
    # its other pieces are then read again below, so that it is kept whole.
    pieces, dropped_c, parcel_piece_ids = _read(
        cfg.cadastre_parcels_file(code), cfg.parcels_member(code), "CadastralParcel", ["areaValue"],
        keep=touches_box)
    touching = {piece.id for piece in pieces}
    pieces, _, _ = _read(
        cfg.cadastre_parcels_file(code), cfg.parcels_member(code), "CadastralParcel", ["areaValue"],
        keep=lambda piece: piece.id in touching)

    assert len(set(building_ids)) == len(building_ids), f"{code}: a building identity is repeated"
    assert len(set(part_ids)) == len(part_ids), f"{code}: a part identity is repeated"
    assert all(len(p.polygons) == 1 for p in parts), f"{code}: a building part of several polygons"

    # Parcels: the pilot's joining of pieces, on the pieces of the kept parcels.
    joined: dict[str, Feature] = {}
    for piece in pieces:
        whole = joined.get(piece.id)
        if whole is None:
            joined[piece.id] = piece
        else:
            whole.polygons.extend(piece.polygons)
            whole.pieces += 1
            areas = [_number(whole.attributes["areaValue"]), _number(piece.attributes["areaValue"])]
            whole.attributes["areaValue"] = None if None in areas else str(sum(areas))
    parcels = list(joined.values())

    parts_of: dict[str, list[Feature]] = {identity: [] for identity in kept}
    for part in parts:
        parts_of[part_owner(part.id)].append(part)

    all_building_ids = set(building_ids)
    piece_counts: dict[str, int] = {}
    for identity in parcel_piece_ids:
        piece_counts[identity] = piece_counts.get(identity, 0) + 1
    counts = {
        "buildings": len(building_ids),
        "buildingParts": len(part_ids),
        "partsWhoseBuildingIsNotInTheFile": sum(1 for p in part_ids if part_owner(p) not in all_building_ids),
        "parcelFeatures": len(parcel_piece_ids),
        "parcelIdentities": len(piece_counts),
        "parcelIdentitiesInSeveralPieces": sum(1 for n in piece_counts.values() if n > 1),
        "buildingsWhoseIdentityIsAParcelIdentity": len(all_building_ids & set(piece_counts)),
        "buildingsTouchingTheBox": len(buildings),
        "partsOfThoseBuildings": len(parts),
        "parcelsTouchingTheBox": len(parcels),
        "ringsDroppedAfterRounding": {"buildings": dropped_b, "buildingParts": dropped_p, "parcels": dropped_c},
    }
    return buildings, parts_of, parcels, counts


def load() -> Cadastre:
    buildings: list[Feature] = []
    parts_of: dict[str, list[Feature]] = {}
    parcels: list[Feature] = []
    counts: dict = {"byMunicipality": {}}
    municipality_of: dict[str, str] = {}
    for code, name in cfg.MUNICIPALITIES:
        b, p, c, n = load_municipality(code)
        counts["byMunicipality"][f"{code} {name}"] = n
        for building in b:
            # A cadastral reference names one parcel in all of Spain; one building
            # in two municipalities' files would be an error of this reading.
            assert building.id not in parts_of, f"building {building.id} is in two files"
            municipality_of[building.id] = code
        buildings.extend(b)
        parts_of.update(p)
        parcels.extend(c)
    parcel_ids = [parcel.id for parcel in parcels]
    counts["parcelIdentitiesInTwoFiles"] = len(parcel_ids) - len(set(parcel_ids))
    assert counts["parcelIdentitiesInTwoFiles"] == 0, "a parcel is in two municipalities' files"
    return Cadastre(buildings, parts_of, parcels, counts, municipality_of)


def is_valid(feature: Feature) -> bool:
    return all(shapely.is_valid(polygon) for polygon in feature.polygons)
