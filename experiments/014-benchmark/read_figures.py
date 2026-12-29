"""An aid to reading figure 4.5 of the benchmark's report (experiment 014, task C.3).

The report (Néelz and Pender 2013, SC120002) reserves its rights: nothing of it
is copied into the repository. This script looks at page images that exist only
in .scratch/014/report-pages/big/ (rendered from the PDF in .lab/docs-012/ by
macOS's qlmanage; not committed) and prints, for each plot of figure 4.5, the
rows at which lines are drawn in two narrow windows: the strip between the
legend and the right-hand axis, which is the end of the series, and a strip
just left of the legend. A row becomes a level by the plot's own axis ticks.

What it prints is the lab's measurement of where ink lies on a page. Which
package a line belongs to, which lines are of full shallow-water packages, and
the range written into test2-reading.json were judged by eye from the same
pages, with this output beside them.

Run from the repo root:
  uv run --project tools python -I experiments/014-benchmark/read_figures.py
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from matplotlib import image

PAGES = Path(__file__).resolve().parent.parent.parent / ".scratch" / "014" / "report-pages" / "big"
# Page of the PDF file, then for its upper and lower plot: the point, the value
# of the highest tick drawn inside the plot's box and the number of such ticks
# (both read from the page; the ticks are 0.1 m apart).
PLOTS = {
    33: [(4, 9.7, 5), (3, 9.3, 6)],
    34: [(2, 8.9, 5), (1, 8.6, 6)],
    35: [(8, 9.4, 6), (7, 9.0, 5)],
    36: [(6, 8.6, 5), (5, 8.4, 5)],
    37: [(12, 8.9, 5), (11, 8.6, 5)],
    38: [(10, 8.1, 5), (9, 8.1, 5)],
}
STEP = 0.1


def runs(flags: np.ndarray) -> list[tuple[int, int]]:
    out, start = [], None
    for k, flag in enumerate(flags):
        if flag and start is None:
            start = k
        if not flag and start is not None:
            out.append((start, k - 1))
            start = None
    if start is not None:
        out.append((start, len(flags) - 1))
    return out


def colour_name(rgb: np.ndarray) -> str:
    r, g, b = rgb
    if max(rgb) < 0.4:
        return "black"
    if r > 0.7 and g > 0.7 and b < 0.4:
        return "yellow"
    if r > 0.6 and b > 0.6 and g < 0.5:
        return "magenta"
    if g > 0.6 and b > 0.6 and r < 0.5:
        return "cyan"
    if r > 0.6 and g < 0.5 and b < 0.5:
        return "red"
    if g > 0.5 and r < 0.5 and b < 0.5:
        return "green"
    if b > 0.5 and r < 0.5 and g < 0.5:
        return "blue"
    return "other"


def main() -> int:
    only = [int(a) for a in sys.argv[1:]]
    for page, plots in PLOTS.items():
        if only and page not in only:
            continue
        pixels = image.imread(PAGES / f"page-{page:03d}.pdf.png")[:, :, :3]
        dark = pixels.max(axis=2) < 0.35
        height, width = dark.shape
        # The boxes: rows that are dark over most of the plot's width.
        wide_rows = [r for r in runs(dark[:, width // 3 : int(width * 0.9)].mean(axis=1) > 0.9)]
        edges = [int((a + b) / 2) for a, b in wide_rows]
        boxes = [(edges[k], edges[k + 1]) for k in range(0, len(edges) - 1, 2)]
        for (top, bottom), (point, highest, count) in zip(boxes, plots):
            tall = dark[top:bottom, :].mean(axis=0)
            axis_cols = [int((a + b) / 2) for a, b in runs(tall > 0.95)]
            left, right = axis_cols[0], axis_cols[-1]
            legend_cols = [int((a + b) / 2) for a, b in runs((tall > 0.5) & (tall <= 0.95))]
            legend_cols = [c for c in legend_cols if left + 50 < c < right - 5]
            legend_left, legend_right = min(legend_cols), max(legend_cols)
            # Ticks are drawn inside both axes; a line may hide one on either side.
            ticks = [(a + b) / 2 + top + 6 for a, b in runs(dark[top + 6 : bottom - 5, left + 5 : left + 14].all(axis=1))]
            ticks += [(a + b) / 2 + top + 6 for a, b in runs(dark[top + 6 : bottom - 5, right - 14 : right - 5].all(axis=1))]
            ticks = sorted(ticks)
            ticks = [t for k, t in enumerate(ticks) if k == 0 or t - ticks[k - 1] > 3]
            # A line that starts at the left axis looks like a tick. The ticks are the
            # ones that lie on one lattice: the largest set with equal spacing.
            best: list[float] = []
            for first in ticks:
                for second in ticks:
                    if second - first < 100:
                        continue
                    lattice = [t for t in ticks if abs((t - first) / (second - first) - round((t - first) / (second - first))) < 0.02]
                    steps = sorted({round((t - first) / (second - first)) for t in lattice})
                    if len(lattice) > len(best) and steps == list(range(steps[0], steps[0] + len(steps))):
                        best = lattice
            ticks = best
            print(f"page {page}, point {point}: box rows {top} to {bottom}, columns {left} to {right}; legend {legend_left} to {legend_right}; {len(ticks)} ticks inside at rows {[round(t, 1) for t in ticks]}")
            if len(ticks) != count:
                print(f"   found {len(ticks)} ticks on one lattice where the page shows {count}: not read")
                continue
            lowest = highest - (count - 1) * STEP
            per_metre = (ticks[-1] - ticks[0]) / ((len(ticks) - 1) * STEP)  # rows a metre; ticks[-1] is the lowest tick
            level = lambda row: lowest + (ticks[-1] - row) / per_metre
            print(f"   {per_metre / 100:.2f} rows a centimetre; {len(ticks)} ticks on one lattice; box bottom {level(bottom):.3f} m, top {level(top):.3f} m")
            for name, (c0, c1) in {"end of the series": (legend_right + 4, right - 3), "left of the legend": (legend_left - 45, legend_left - 6)}.items():
                strip = pixels[top + 4 : bottom - 3, c0:c1, :]
                spread = strip.max(axis=2) - strip.min(axis=2)
                inked = (spread > 0.25) | (strip.max(axis=2) < 0.35)
                # A grid line is dotted grey: neither coloured nor dark. A tick row at the right axis is dark: left out below by its row.
                rows_inked = inked.mean(axis=1) > 0.3
                found = []
                for a, b in runs(rows_inked):
                    mid = (a + b) / 2 + top + 4
                    if any(abs(mid - t) < 3 for t in ticks) and (b - a) < 4 and name == "end of the series":
                        continue
                    block = strip[a : b + 1][inked[a : b + 1]]
                    names = sorted({colour_name(p) for p in block[:: max(1, len(block) // 40)]})
                    found.append(f"{level(b + top + 4 + 0.5):.3f}-{level(a + top + 4 - 0.5):.3f} ({'/'.join(names)})")
                print(f"   {name}, columns {c0} to {c1}: {'; '.join(found)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
