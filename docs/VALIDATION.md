# Validation and limits

Every number here was measured, unless it says otherwise, and names what it was compared with. The reports are in `experiments/`.

**WadiSim is not for emergency or operational decisions.** The tests below show that the solver behaves like other solvers of its kind on three published test cases, with exceptions. They do not show that it predicts a flood in a real place. It has never been compared with one.

## The scheme

A simplified form of the shallow water equations, the local inertial form, on a square grid. It is the family used by LISFLOOD-FP's `acc` solver. It suits slow, spreading water. It leaves out the term that matters where water moves fast, so jumps, dam breaks and steep channels are outside what it represents well. The full description is section 7 of [ARCHITECTURE.md](ARCHITECTURE.md) and [adr/004-flood-numerical-scheme.md](adr/004-flood-numerical-scheme.md).

It is implemented from published papers, and no code was taken from another program:

- The local inertial form of Bates, Horritt and Fewtrell (2010), as given in Shaw and others (2021), [doi:10.5194/gmd-14-3577-2021](https://doi.org/10.5194/gmd-14-3577-2021).
- Its stabilised form, of de Almeida and others (2012), as given in Fassoni-Andrade and others (2018), [doi:10.1590/2318-0331.0318170069](https://doi.org/10.1590/2318-0331.0318170069), and Cozzolino and others (2019), [doi:10.1016/j.advwatres.2019.103422](https://doi.org/10.1016/j.advwatres.2019.103422). The paper of 2012 itself could not be opened.
- The friction in two dimensions, of de Almeida and Bates (2013), as given in Courty, Pedrozo-Acuña and Bates (2017), [doi:10.5194/gmd-10-1835-2017](https://doi.org/10.5194/gmd-10-1835-2017). The paper of 2013 itself could not be opened.

[Experiment 015](../experiments/015-lower-than-its-family/REPORT.md) did read parts of the source of LISFLOOD-FP 8.0 (GPL-2.0), to find why the two programs' results differed, and that reading pointed to the friction term.

## Against a published benchmark

The benchmark is the UK Environment Agency's set of tests for 2D flood models. Three of its tests were run. The accepted ranges come from the published results of other models, not from WadiSim's. ([Experiment 016](../experiments/016-amended-friction/REPORT.md); the set-up is in [014](../experiments/014-benchmark/REPORT.md).)

| Test | Checks passed | Result |
|---|---|---|
| 2, filling of hollows | 26 of 26 | Passed |
| 4, a flood spreading over a flat plain | 15 of 15 | Passed, **after the friction term was changed because of it**. It failed one check before, so it no longer tests the solver independently ([experiment 015](../experiments/015-lower-than-its-family/REPORT.md)) |
| 5, a valley after a dam failure | 19 of 22 | **Not passed.** At one point the peak and the final level are 7.2 cm too low; at another the final level is 7.4 cm too high |

As a whole, the benchmark is recorded as **not passed**.

## The solver's own checks

| Check | Result |
|---|---|
| A lake at rest stays at rest | Passed, exactly |
| Water is neither made nor lost in a closed basin with rain | Passed: an error of about 1 part in 100,000 on the graphics card |
| Steady flow down a slope reaches the depth of Manning's formula | The depth is right to about 1 part in 80,000. **The steadiness test fails on the graphics card:** the depth keeps moving by about 3 thousandths of a millimetre. It passes in double precision |
| The graphics card against double precision, on the benchmark | Within 0.02 mm |

## Results per building and road

The deepest water and the arrival time at each feature were calculated again by a separate Python program, from the same water depths. All 13,344 features agreed, in six cases, on both test sites and both graphics back ends. ([Experiment 019](../experiments/019-coupling/REPORT.md).)

This checks the reading of the results, not the flood behind them.

**Coarse cells make neighbours share a reading.** On the 24 km² area, with 5 m cells, 38.1 % of the buildings that have a reading share every cell of it with a neighbour. At 2 m on the 1 km² site it was 1.4 %. The panel does not say so when you click such a building. ([Experiment 026](../experiments/026-on-an-existing-engine/REPORT.md).)

## Speed

| Case | Result |
|---|---|
| The WebGPU viewer, one flood on a million cells of 1 m, with results, roads and traffic | 63.5 times real time over three minutes. The median frame took 16.7 ms, the display's own interval; 8 frames were long, the worst 83 ms |
| The same, with the scenario's flood running too | **The display rate is not held:** a median of 17.4 and 18.9 ms a frame in two runs |
| The viewer on Giro3D | Timed on a hidden page only, so there is no number to rely on |

All on one MacBook Air with an Apple M4. **No weaker computer was measured.** ([Experiment 023](../experiments/023-f2/REPORT.md).)

## What the Valkenburg run is

The run in the pictures and in `tools/demo.py` was made so that a newcomer has a flood to look at. 50 m³/s is a round number, chosen because it takes the river out of its banks in the town. It is not the flood of July 2021. The barriers were placed by eye. ([Experiment 028](../experiments/028-opening/REPORT.md).)

## What the Paiporta runs are

Many of the experiments ran on Paiporta, in Spain. Those runs are not a reconstruction of the flood of October 2024 and were not compared with it.

## Not represented

- Drains, sewers, pumps, culverts and infiltration.
- Water inside buildings. A building is a solid block.
- Bridges, as decks with water passing under them: the terrain decides.
- Debris, erosion, or a barrier that fails.
- Uncertainty. A run gives one answer, with no range around it.
