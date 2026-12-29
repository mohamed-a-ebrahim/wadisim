# Experiment 028: Opening the lab: a first run for a stranger

- **Date:** 2026-12-29
- **Plan step:** the opening ordered by D-092. The lab stays parked.
- **Question:** can someone with a clean clone get from nothing to a flood
  moving on the screen, with data anyone can fetch, and can the pictures of the
  public pages be made from the running tool?
- **Success gate:** a fresh copy installs, passes its own checks, builds a site
  from its publishers' data and runs its flood in both viewers. Every picture
  comes from the running tool, and says its site, its run and its credits.

## Setup

- **Data:** the first site, `valkenburg-pilot`, fetched again on 2026-12-29
  (`data/LICENSES.md`, rows 1 to 8).
- **Device and versions:** MacBook Air, Apple M4; Node 24.18.0; the installed
  Chrome 159, not the lab's pinned browser; three r187. The result files carry
  `madeBy`; the commit in it is the one before this experiment's own, with these
  changes not yet committed.
- **How it was run:** on hidden pages, inside the lab's limits. No visible page
  was used, so **no frame time was measured**.
- **New dependency:** none.

## Why the first site

The second site is the one with the lab's floods, but on this day the Spanish
Cadastre's server did not answer this machine at all (measured: every try timed
out). The first site's four sources did. It had no flood, so one was made.

## Results

| Measurement | Value | Measured or reasoned |
|---|---|---|
| The first site from nothing | about 12 MB in 27 s; the package built in 2 s | measured |
| Raw files against their recorded SHA-256 | the terrain, the four 3DBAG tiles and the NSGI grid are the same; the OpenStreetMap files are not | measured |
| The run `geul-50.json` | 50 m³/s for two hours, both backends, no stop of the guard | measured |
| The three barriers, WebGPU, 1 m cells, at 7,200 s | 48 buildings reached without them are not reached with them; 6 not reached without them are; 181 reached in both | measured |
| The same, WebGL 2, 2 m cells | 47, 10 and 171 | measured |
| The largest harm seen, at 2,700 s and 1 m | the building `0994100002018240`: 0.08 m without the barriers, 1.57 m with them | measured |
| The same run on a second, separately built copy, 1 m | the same counts | measured |

- **The run is illustrative.** 50 m³/s is a round number and comes from no
  hydrograph. It is not the flood of July 2021 (open question 7).
- **The barriers were placed by eye**, in the third try. One barrier in one
  street protected nothing: the water went round it, and raised it at others by
  0.2 m. Two across other streets changed almost nothing. The three stand where
  the gaps between buildings close a basin, found from the largest depths.
- "Reached" is 10 cm of water at the feature's cells.
- **The clips are not recordings of the screen.** Frames were drawn one by one
  at stated moments (every 45 s and every 90 s of the flood), and the clips play
  450 times faster than the flood.

## What was changed in the code

- `apps/viewer/src/flood.ts`: the frozen viewer took a run file at a fixed
  factor, right for a terrain of 1 m. The factor now follows the rule the other
  viewer has: cells of at least 1 m on WebGPU and 2 m on WebGL 2, and at most a
  million. The second site's grids are unchanged by it (reasoned from the rule;
  its data could not be fetched to run it).
- Both viewers now always show whose data the site is drawn from
  (`data/credits/`), which neither did.
- With no site built, both viewers say how to build one, where they asked for
  the default site and failed.
- `tools/demo.py`: the newcomer's one command. `tools/export_public.py` and
  `tools/public/`: the public copy.

## The name

Looked up on 2026-12-29 (measured): no GitHub user, organisation or repository
found by search is named `wadisim`; npm has no `wadisim`, `wadi-sim`, `wadi_sim`
or `@wadisim/wadisim`; PyPI has no `wadisim`; `wadisim.com`, `.org` and `.io` have no
DNS record, which does not prove them free. A private repository would not show.
No trade mark register was searched.

## Conclusion

- **Passed**, on one machine. Windows and Linux were not tried.
- **What we learned:** a barrier's harm is as visible as its good, and the tool
  shows both. That is the most useful thing in the pictures.
- **Not done:** a site from a stranger's own data. There is no importer; what is
  missing is in `tools/public/docs/YOUR-OWN-AREA.md`.

## Questions for direction

None open. Both were answered on 2026-12-29 (D-093): the absence of an importer
is stated as a limit, and code contributions are declined.
