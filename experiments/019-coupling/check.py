"""Experiment 019, task E: the independent calculation of the gate (ADR-011,
section 7; D-068's tolerance, fixed before the comparison).

For every building and line of a run, its status, largest depth, arrival
time and lengths, by the rules of ADR-011 section 2 as written there, and not
from the code of modules/query: another language, another reading of the
package (its JSON files), another point-in-polygon test (shapely's), another
way to cut a line by cells (shapely's intersection with each cell's square).
What it shares with the engine is the inputs: the two fields the engine's
query read, the blocked cells and the drawn solids the run was made with, the
arrival depth and the question's depth. It tests the query, not the flood.

The rules, as ADR-011 section 2 writes them:
- A cell is a building's when its centre lies inside the footprint of one of
  its drawn solids; a cell two buildings hold is both buildings'. On a coarser
  grid, a cell the flood blocked is held by every building that holds one of
  its fine cells.
- A building is read in the open cells that share a face with one of its
  blocked cells; with blocked cells and none such, "enclosed", no reading.
  A building that blocks no cell is read in the open cells its own outline
  passes through, "read in its outline"; with none, "no cell".
- A line is read in every open cell it passes through, with its length in
  each; a piece lying on a cell edge goes to the cell whose west or north edge
  it is. Its length in blocked cells is under solids, off the grid outside. A
  line with no length read: "under solids" if it has some there, else
  "outside the grid" if it has some there, else "no cell".
- Largest depth: the largest over its cells; arrival: the earliest over its
  cells that reached the arrival depth; a line's length under water: in cells
  whose largest depth reached the question's depth.

The tolerance (D-068): the same features and statuses, all of them; the
largest depth within 1 mm; the arrival within one time step; a line's lengths
within 1 cm or 0.1 %, whichever is larger; none outside, any one a failure
with its cells named.

Run from the repo root, with the inputs the measurement wrote:
  uv run --project tools python -I experiments/019-coupling/check.py gpu-webgpu-f1-base gpu-webgpu-f1-scenario
Options:
  --keep DIR       the folder of the inputs (default .scratch/019)
  --site ID        the site, when the inputs' meta does not name it (default paiporta-pilot)
  --scenario FILE  the scenario's file, for a run of a scenario (default data/scenarios/paiporta-pilot/street-barrier.json)
  --out FILE       the results as JSON (default experiments/019-coupling/results/check-<first prefix>.json)
"""

import argparse
import hashlib
import json
import math
import platform
import subprocess
import sys
from pathlib import Path

import numpy as np
import shapely

TOLERANCE = {'largestDepthM': 0.001, 'arrivalSteps': 1, 'lengthM': 0.01, 'lengthShare': 0.001}


def args():
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('prefixes', nargs='+')
    p.add_argument('--keep', default='.scratch/019')
    p.add_argument('--site', default='paiporta-pilot')
    p.add_argument('--scenario', default='data/scenarios/paiporta-pilot/street-barrier.json')
    p.add_argument('--out', default=None)
    return p.parse_args()


def load_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


class Grid:
    def __init__(self, west, north, size, nx, ny):
        self.west, self.north, self.size, self.nx, self.ny = float(west), float(north), float(size), int(nx), int(ny)

    def centres_in(self, minx, miny, maxx, maxy):
        """Rows and columns whose centre lies in the box, inclusive, clipped to the grid."""
        c0 = max(0, math.ceil((minx - self.west) / self.size - 0.5))
        c1 = min(self.nx - 1, math.floor((maxx - self.west) / self.size - 0.5))
        r0 = max(0, math.ceil((self.north - maxy) / self.size - 0.5))
        r1 = min(self.ny - 1, math.floor((self.north - miny) / self.size - 0.5))
        return r0, r1, c0, c1

    def cells_touching(self, minx, miny, maxx, maxy):
        """Rows and columns of every cell the box may touch, one cell of margin, clipped."""
        c0 = max(0, math.floor((minx - self.west) / self.size) - 1)
        c1 = min(self.nx - 1, math.floor((maxx - self.west) / self.size) + 1)
        r0 = max(0, math.floor((self.north - maxy) / self.size) - 1)
        r1 = min(self.ny - 1, math.floor((self.north - miny) / self.size) + 1)
        return r0, r1, c0, c1


def polygon_of(rings):
    return shapely.Polygon(rings[0], rings[1:])


def held_cells(grid, polygon):
    """Cells of the grid whose centre lies inside the polygon, by shapely's own test (the boundary is outside)."""
    minx, miny, maxx, maxy = polygon.bounds
    r0, r1, c0, c1 = grid.centres_in(minx, miny, maxx, maxy)
    if r1 < r0 or c1 < c0:
        return np.empty(0, dtype=np.int64)
    rows, cols = np.mgrid[r0:r1 + 1, c0:c1 + 1]
    xs = grid.west + (cols.ravel() + 0.5) * grid.size
    ys = grid.north - (rows.ravel() + 0.5) * grid.size
    inside = shapely.contains_xy(polygon, xs, ys)
    return (rows.ravel() * grid.nx + cols.ravel())[inside]


def line_cells(grid, coords, into):
    """Adds the length of a polyline in every cell of the grid into `into` (cell -> m) and returns its length off the grid.
    A cell's square is closed in shapely, so the pieces on its east and south edges are taken out of it: they are the next
    cell's west and north edges, or off the grid."""
    total = 0.0
    inside = 0.0
    for (x1, y1), (x2, y2) in zip(coords[:-1], coords[1:]):
        if x1 == x2 and y1 == y2:
            continue
        segment = shapely.LineString([(x1, y1), (x2, y2)])
        total += segment.length
        r0, r1, c0, c1 = grid.cells_touching(min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2))
        if r1 < r0 or c1 < c0:
            continue
        rows, cols = np.mgrid[r0:r1 + 1, c0:c1 + 1]
        rows, cols = rows.ravel(), cols.ravel()
        x0 = grid.west + cols * grid.size
        xe = x0 + grid.size
        yn = grid.north - rows * grid.size
        ys = yn - grid.size
        boxes = shapely.box(x0, ys, xe, yn)
        pieces = shapely.intersection(segment, boxes)
        lengths = shapely.length(pieces)
        hit = lengths > 0
        if not hit.any():
            continue
        east = shapely.linestrings(np.stack([np.stack([xe, ys], 1), np.stack([xe, yn], 1)], 1)[hit])
        south = shapely.linestrings(np.stack([np.stack([x0, ys], 1), np.stack([xe, ys], 1)], 1)[hit])
        own = lengths[hit] - shapely.length(shapely.intersection(pieces[hit], east)) - shapely.length(shapely.intersection(pieces[hit], south))
        for cell, length in zip((rows[hit] * grid.nx + cols[hit]).tolist(), own.tolist()):
            if length > 1e-9:
                into[cell] = into.get(cell, 0.0) + length
                inside += length
    return max(0.0, total - inside)


def check(prefix, opts, repo):
    keep = repo / opts.keep
    meta = load_json(keep / f'{prefix}-meta.json')
    site_id = meta.get('siteId', opts.site)
    root = repo / 'data' / 'processed' / site_id
    manifest = load_json(root / 'site.json')
    t = manifest['terrain']
    fine = Grid(t['westE'], t['northN'], t['cellSize'], t['nx'], t['ny'])
    g = meta['grid']
    grid = Grid(g['westE'], g['northN'], g['cellSize'], g['nx'], g['ny'])
    factor = round(grid.size / fine.size)
    assert grid.nx * factor == fine.nx and grid.ny * factor == fine.ny
    cells = grid.nx * grid.ny
    largest = np.fromfile(keep / f'{prefix}-largest.f32', dtype='<f4')
    arrival = np.fromfile(keep / f'{prefix}-arrival.f32', dtype='<f4')
    blocked = np.fromfile(keep / f'{prefix}-blocked.u8', dtype='u1').astype(bool)
    assert largest.size == cells and arrival.size == cells and blocked.size == cells
    engine = load_json(keep / f'{prefix}-table.json')
    dt = float(meta['timeStep'])
    arrival_depth = float(meta['arrivalDepth'])
    under = float(meta['underWaterDepth'])
    layers_by_name = {layer['name']: layer for layer in manifest['layers']}
    files = {}

    def features_of(name):
        if name not in files:
            files[name] = load_json(root / layers_by_name[name]['file'])['features']
        return files[name]

    scenario = None
    if meta.get('scenario'):
        scenario = load_json(repo / opts.scenario)
        assert scenario['scenario'] == meta['scenario'], 'the scenario file is not the run\'s'
    removed = {}
    for entry in (scenario or {}).get('remove', []):
        removed.setdefault(entry['layer'], set()).update(entry['ids'])

    # 1. Which building holds which cell: the drawn solids, by shapely, on the package grid.
    labels_fine = {}
    building_layers = []
    for declared, drawn in zip(manifest['solids'], meta['drawn']):
        solids_layer = declared['layer']
        relation = declared.get('feature')
        feature_layer = drawn['featureLayer']
        if feature_layer not in building_layers:
            building_layers.append(feature_layer)
        drawn_ids = set(drawn['drawnSolids'])
        for solid in features_of(solids_layer):
            if solid['id'] not in drawn_ids:
                continue
            owner = (feature_layer, solid['refs'][relation] if relation else solid['id'])
            geometry = solid['geometry']
            polygons = [geometry] if layers_by_name[solids_layer]['geometry'] == 'polygon' else geometry
            for rings in polygons:
                for cell in held_cells(fine, polygon_of(rings)).tolist():
                    labels_fine.setdefault(cell, set()).add(owner)
    # The engine's blocked cells against this reading of the rule: the flood's mask, as given with the run.
    fine_blocked = np.zeros(fine.nx * fine.ny, dtype=bool)
    fine_blocked[list(labels_fine.keys())] = True
    if factor == 1:
        mine = fine_blocked
    else:
        block = fine_blocked.reshape(grid.ny, factor, grid.nx, factor).sum(axis=(1, 3)).ravel()
        mine = 2 * block >= factor * factor
    mask_differs = np.flatnonzero(mine != blocked)
    labels = {}
    if factor == 1:
        labels = labels_fine
    else:
        for cell, owners in labels_fine.items():
            r, c = divmod(cell, fine.nx)
            coarse = (r // factor) * grid.nx + (c // factor)
            if blocked[coarse]:
                labels.setdefault(coarse, set()).update(owners)

    # 2. Rings: open cells that share a face with a blocked cell.
    ring = {}
    B = blocked.reshape(grid.ny, grid.nx)
    open_cells = ~B
    for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        src = np.zeros_like(B)
        # src[r, c]: cell (r, c) is open and its neighbour (r + dr, c + dc) is blocked.
        rs = slice(max(0, -dr), grid.ny - max(0, dr))
        cs = slice(max(0, -dc), grid.nx - max(0, dc))
        rn = slice(max(0, dr), grid.ny - max(0, -dr))
        cn = slice(max(0, dc), grid.nx - max(0, -dc))
        src[rs, cs] = open_cells[rs, cs] & B[rn, cn]
        for cell in np.flatnonzero(src.ravel()).tolist():
            r, c = divmod(cell, grid.nx)
            for owner in labels.get((r + dr) * grid.nx + (c + dc), ()):
                ring.setdefault(owner, set()).add(cell)
    blocked_of = {}
    for cell, owners in labels.items():
        for owner in owners:
            blocked_of[owner] = blocked_of.get(owner, 0) + 1

    def reduce(cell_lengths, line):
        if not cell_lengths:
            return None, None, 0, 0, 0.0, 0.0
        idx = np.fromiter(cell_lengths.keys(), dtype=np.int64)
        depths = largest[idx]
        times = arrival[idx]
        got = times >= 0
        deepest = float(depths.max())
        earliest = float(times[got].min()) if got.any() else None
        read = sum(cell_lengths.values()) if line else 0.0
        wet = sum(length for cell, length in cell_lengths.items() if largest[cell] >= under) if line else 0.0
        return deepest, earliest, len(idx), int(got.sum()), read, wet

    mine_results = {}
    # 3. Buildings.
    for layer_name in building_layers:
        for feature in features_of(layer_name):
            fid = feature['id']
            if fid in removed.get(layer_name, set()):
                continue
            owner = (layer_name, fid)
            if blocked_of.get(owner, 0) > 0:
                cells_of = {cell: 0.0 for cell in ring.get(owner, set())}
                status = 'read' if cells_of else 'enclosed'
            else:
                along = {}
                geometry = feature['geometry']
                polygons = [geometry] if layers_by_name[layer_name]['geometry'] == 'polygon' else geometry
                for rings in polygons:
                    for ring_coords in rings:
                        line_cells(grid, ring_coords, along)
                cells_of = {cell: 0.0 for cell in along if not blocked[cell]}
                status = 'read in its outline' if cells_of else 'no cell'
            deepest, earliest, n, reached, _, _ = reduce(cells_of, False)
            mine_results[owner] = {'status': status, 'largestDepth': deepest, 'arrival': earliest, 'cells': n, 'cellsReached': reached}

    # 4. Lines: every lines layer of the package, and of the scenario.
    line_layers = [(layer['name'], features_of(layer['name'])) for layer in manifest['layers'] if layer['geometry'] == 'lines']
    for added in (scenario or {}).get('layers', []):
        if added['geometry'] == 'lines':
            line_layers.append((added['name'], added['features']))
    for layer_name, features in line_layers:
        for feature in features:
            if feature['id'] in removed.get(layer_name, set()):
                continue
            along = {}
            outside = 0.0
            for part in feature['geometry']:
                outside += line_cells(grid, part, along)
            read_cells = {cell: length for cell, length in along.items() if not blocked[cell]}
            under_solids = sum(length for cell, length in along.items() if blocked[cell])
            deepest, earliest, n, reached, read, wet = reduce(read_cells, True)
            status = 'read' if read > 0 else 'under solids' if under_solids > 0 else 'outside the grid' if outside > 0 else 'no cell'
            mine_results[(layer_name, feature['id'])] = {
                'status': status, 'largestDepth': deepest, 'arrival': earliest, 'cells': n, 'cellsReached': reached,
                'length': {'read': read, 'underSolids': under_solids, 'outside': outside, 'underWater': wet},
            }

    # 5. The comparison, by the tolerance.
    theirs = {(f['layer'], f['id']): f for f in engine['features']}
    missing = sorted(set(mine_results) - set(theirs))
    extra = sorted(set(theirs) - set(mine_results))
    outside = []
    worst = {'largestDepthM': 0.0, 'arrivalS': 0.0, 'lengthM': 0.0}
    counts = {'compared': 0, 'statusDiffers': 0, 'largestDepthOutside': 0, 'arrivalOutside': 0, 'lengthOutside': 0, 'cellsDiffer': 0}
    for key in sorted(set(mine_results) & set(theirs)):
        a, b = mine_results[key], theirs[key]
        counts['compared'] += 1
        why = []
        if a['status'] != b['status']:
            counts['statusDiffers'] += 1
            why.append(f"status {a['status']} against {b['status']}")
        if (a['largestDepth'] is None) != (b['largestDepth'] is None):
            why.append('a largest depth on one side only')
            counts['largestDepthOutside'] += 1
        elif a['largestDepth'] is not None:
            d = abs(a['largestDepth'] - b['largestDepth'])
            worst['largestDepthM'] = max(worst['largestDepthM'], d)
            if d > TOLERANCE['largestDepthM']:
                counts['largestDepthOutside'] += 1
                why.append(f"largest depth {a['largestDepth']:.4f} against {b['largestDepth']:.4f}")
        if (a['arrival'] is None) != (b['arrival'] is None):
            why.append(f"arrival {a['arrival']} against {b['arrival']}")
            counts['arrivalOutside'] += 1
        elif a['arrival'] is not None:
            d = abs(a['arrival'] - b['arrival'])
            worst['arrivalS'] = max(worst['arrivalS'], d)
            if d > TOLERANCE['arrivalSteps'] * dt * (1 + 1e-9):
                counts['arrivalOutside'] += 1
                why.append(f"arrival {a['arrival']:.3f} against {b['arrival']:.3f}")
        if 'length' in a or 'length' in b:
            for name in ('read', 'underSolids', 'outside', 'underWater'):
                x = a.get('length', {}).get(name, 0.0)
                y = b.get('length', {}).get(name, 0.0)
                d = abs(x - y)
                worst['lengthM'] = max(worst['lengthM'], d)
                if d > max(TOLERANCE['lengthM'], TOLERANCE['lengthShare'] * max(abs(x), abs(y))):
                    counts['lengthOutside'] += 1
                    why.append(f'{name} {x:.4f} against {y:.4f} m')
        if a['cells'] != b['cells'] or a['cellsReached'] != b['cellsReached']:
            counts['cellsDiffer'] += 1
        if why:
            outside.append({'layer': key[0], 'id': key[1], 'why': why, 'mine': a, 'engine': b})
    statuses = {}
    for key, value in mine_results.items():
        statuses[f'{key[0]}: {value["status"]}'] = statuses.get(f'{key[0]}: {value["status"]}', 0) + 1
    passed = not missing and not extra and not outside
    return {
        'prefix': prefix, 'siteId': site_id, 'scenario': meta.get('scenario'), 'stamp': meta['stamp'], 'grid': g, 'factor': factor,
        'timeStep': dt, 'arrivalDepth': arrival_depth, 'underWaterDepth': under,
        'theRuleAgainstTheEnginesMask': {'cellsThatDiffer': int(mask_differs.size), 'first': mask_differs[:10].tolist()},
        'features': len(mine_results), 'statuses': statuses, 'counts': counts, 'worst': worst,
        'missingFromTheEngine': [list(k) for k in missing], 'extraInTheEngine': [list(k) for k in extra],
        'outsideTheTolerance': outside[:50], 'outsideCount': len(outside), 'passed': passed,
    }


def main():
    opts = args()
    repo = Path.cwd()
    results = {
        'what': 'experiment 019, task E: the independent calculation in Python, against the engine\'s tables, by the tolerance of D-068',
        'tolerance': TOLERANCE,
        'madeBy': {
            'python': sys.version.split()[0], 'numpy': np.__version__, 'shapely': shapely.__version__, 'platform': platform.platform(),
            'commit': subprocess.run(['git', 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip(),
            'script': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        },
        'runs': [],
    }
    for prefix in opts.prefixes:
        result = check(prefix, opts, repo)
        results['runs'].append(result)
        c = result['counts']
        print(f"{prefix}: {result['features']} features; {'PASSED' if result['passed'] else 'FAILED'}: {result['outsideCount']} outside, "
              f"{len(result['missingFromTheEngine'])} missing, {len(result['extraInTheEngine'])} extra; status {c['statusDiffers']}, depth {c['largestDepthOutside']}, "
              f"arrival {c['arrivalOutside']}, lengths {c['lengthOutside']}; worst depth {result['worst']['largestDepthM']:.2e} m, arrival {result['worst']['arrivalS']:.3f} s, "
              f"length {result['worst']['lengthM']:.2e} m; the rule against the engine's mask: {result['theRuleAgainstTheEnginesMask']['cellsThatDiffer']} cells differ")
    out = Path(opts.out) if opts.out else repo / 'experiments' / '019-coupling' / 'results' / f'check-{opts.prefixes[0]}.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, indent=1) + '\n', encoding='utf-8')
    print(f'written to {out}')


if __name__ == '__main__':
    main()
