"""Experiment 019, beside the gate (ADR-011, section 7; not part of it): the
GPU's two fields against the Float64 reference's for the same run, base and
scenario, on WebGPU at 1 m: how many cells differ by more than 5 mm in their
largest depth and by more than one time step in their arrival; and the same
per feature, from the two tables the query made of them.

  uv run --project tools python -I experiments/019-coupling/beside.py
"""

import json
from pathlib import Path

import numpy as np

KEEP = Path('.scratch/019')
OUT = Path('experiments/019-coupling/results/beside-the-gate.json')
LIMIT_M = 0.005


def compare(name):
    gpu = f'gpu-webgpu-f1-{name}'
    ref = f'reference-{name}-f1'
    meta = json.loads((KEEP / f'{gpu}-meta.json').read_text())
    dt = meta['timeStep']
    g_l = np.fromfile(KEEP / f'{gpu}-largest.f32', dtype='<f4').astype(np.float64)
    g_a = np.fromfile(KEEP / f'{gpu}-arrival.f32', dtype='<f4').astype(np.float64)
    r_l = np.fromfile(KEEP / f'{ref}-largest.f32', dtype='<f4').astype(np.float64)
    r_a = np.fromfile(KEEP / f'{ref}-arrival.f32', dtype='<f4').astype(np.float64)
    blocked = np.fromfile(KEEP / f'{gpu}-blocked.u8', dtype='u1').astype(bool)
    wet = ~blocked & ((g_l >= 0.001) | (r_l >= 0.001))
    d_l = np.abs(g_l - r_l)
    both = (g_a >= 0) & (r_a >= 0)
    one = (g_a >= 0) != (r_a >= 0)
    d_a = np.abs(g_a - r_a)
    gpu_table = {(f['layer'], f['id']): f for f in json.loads((KEEP / f'{gpu}-table.json').read_text())['features']}
    ref_table = {(f['layer'], f['id']): f for f in json.loads((KEEP / f'{ref}-table.json').read_text())['features']}
    features = {'compared': 0, 'largestOver5mm': 0, 'arrivalOverOneStep': 0, 'arrivalOnOneSideOnly': 0, 'worstLargestM': 0.0}
    for key in gpu_table.keys() & ref_table.keys():
        a, b = gpu_table[key], ref_table[key]
        features['compared'] += 1
        if a['largestDepth'] is not None and b['largestDepth'] is not None:
            d = abs(a['largestDepth'] - b['largestDepth'])
            features['worstLargestM'] = max(features['worstLargestM'], d)
            features['largestOver5mm'] += int(d > LIMIT_M)
        if (a['arrival'] is None) != (b['arrival'] is None):
            features['arrivalOnOneSideOnly'] += 1
        elif a['arrival'] is not None and abs(a['arrival'] - b['arrival']) > dt * (1 + 1e-9):
            features['arrivalOverOneStep'] += 1
    # How far apart the arrivals are, and where the far ones are: a cell whose depth
    # levels off at the arrival depth crosses it at a time a few micrometres move.
    d_both = d_a[both]
    far = both & (d_a > 60)
    arrivals = {
        'shareWithinOneStep': float((d_both <= dt * (1 + 1e-9)).mean()),
        'shareWithin1s': float((d_both <= 1).mean()),
        'shareWithin10s': float((d_both <= 10).mean()),
        'stepsApartMedian': float(np.median(d_both) / dt),
        'stepsApart99thPercentile': float(np.percentile(d_both, 99) / dt),
        'cellsOver60sApart': int(far.sum()),
        'theirLargestDepthMedianM': float(np.median(r_l[far])) if far.any() else None,
        'theirLargestDepthMaxM': float(r_l[far].max()) if far.any() else None,
    }
    feature_gaps = np.array([abs(gpu_table[k]['arrival'] - ref_table[k]['arrival']) for k in gpu_table.keys() & ref_table.keys()
                             if gpu_table[k]['arrival'] is not None and ref_table[k]['arrival'] is not None])
    features['reachedInBoth'] = int(feature_gaps.size)
    features['arrivalShareWithin1s'] = float((feature_gaps <= 1).mean())
    features['worstArrivalS'] = float(feature_gaps.max())
    return {
        'run': name, 'gpu': gpu, 'reference': ref, 'timeStep': dt, 'stamp': meta['stamp'], 'arrivals': arrivals,
        'cells': {
            'wetInEither': int(wet.sum()),
            'largestOver5mm': int((wet & (d_l > LIMIT_M)).sum()),
            'shareOfWet': float((wet & (d_l > LIMIT_M)).sum() / max(1, wet.sum())),
            'worstLargestM': float(d_l[wet].max()) if wet.any() else 0.0,
            'reachedInBoth': int(both.sum()),
            'reachedOnOneSideOnly': int(one.sum()),
            'arrivalOverOneStep': int((both & (d_a > dt * (1 + 1e-9))).sum()),
            'worstArrivalS': float(d_a[both].max()) if both.any() else 0.0,
        },
        'features': features,
    }


runs = [compare(name) for name in ('base', 'scenario')]
OUT.write_text(json.dumps({'what': 'experiment 019, beside the gate: the GPU (WebGPU, 1 m) against the Float64 reference, same run', 'limitM': LIMIT_M, 'runs': runs}, indent=1) + '\n')
for run in runs:
    print(run['run'], json.dumps(run['cells']), json.dumps(run['features']), json.dumps(run['arrivals']))
