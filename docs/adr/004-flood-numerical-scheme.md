# ADR-004: The flood's numerical scheme

- **Date:** 2026-11-13
- **Status:** Accepted, 2026-11-14 (D-048), without the quantum of depth. The
  ruling is the next section; where it differs from the proposal, it holds.
  **Amendment 1 is Accepted** (2026-11-14, D-053), as built, in three passes.
  **Amendment 2 is Accepted** (2026-11-18, D-060), and built: the stabiliser
  and the edge relaxation are referred to a depth given with the run.
  **Amendment 3 is Accepted** (2026-11-18, D-062), as built: a source inside
  the grid.
  **Amendment 4 is Accepted** (2026-11-18, D-064), and built: the friction
  term with the discharge taken in two dimensions. It is the last section of
  this file.
- **Step:** 3, session 2 (task B)

Every number is labelled measured or reasoned. "Measured" here means in Node, in
Float64, with the tool of `experiments/009-flood-module/instability/`, unless it
names experiment 008. Nothing in this ADR was measured on a GPU, and no rung of
the verification ladder was run.

## Ruling by direction, 2026-11-14 (D-048)

1. **The relaxed edge is accepted; α stays 0.7.** How far it is tested: on the
   second site to s = 0.612 at the edge (3,500 m³/s), in the made-up channel to
   s = 0.664. The model's limit of 0.79 beyond that is reasoned only.
2. **The quantum of depth: no, for now.** It is the lab's own idea and
   unreviewed; its cost on the yardstick's path is unmeasured; and it rests on
   heights under 32 m, which is true of the second site and not of the first.
   It stays in this ADR as an option (section 3). The path taken: experiment
   008's scheme, rain and inflow released in amounts Float32 can add, and the
   volume balance kept from sums over short intervals that are read back and
   added in Float64 (sections 3, 5, 7 and 10 are written for that path).
3. **The fixed time step with a depth cap and a guard: accepted.** The failed
   depth-following step stays reported as failed.
4. **Blocked cells from the drawn solids: accepted.** It answers open
   question 12.
5. **The tolerances of rungs 1 to 4 are fixed**, as in "Tolerances for rungs 1
   to 4" below. A rung that fails is reported with its numbers. A tolerance
   thought wrong is said so in the report and not changed.
6. **The two counts:** 15 steps a frame on WebGPU at 1 m cells, 3 on WebGL 2 at
   2 m cells.
7. **One diagnostic in task E**, in Node, with no tuning: where and when the
   largest change of depth in one step happens in the 3,200 m³/s run (which
   cells: at the inflow, on the front or at a step in the bed), and what the
   donor limit allowed there.

## Context

- Architecture 7.1 names the local inertial approximation of the shallow water
  equations (Bates et al. 2010) with the stabilisation of de Almeida et al.
  2012, and writes the plain form. Experiment 008 built both in a throwaway
  solver and measured: the plain form is not finite after 106 simulated seconds
  of the flood-the-streets run, so the stabilised form is required.
- That solver needed six things 7.1 does not have: a donor limit, a clamp at
  zero depth, a dry threshold, blocked cells as a raised bed, a free overfall at
  open edges, and a ramp on the inflow (question 4 of experiment 008).
- At 3,300 m³/s and above the run went unstable near the east edge, where the
  channel leaves the box. The cause was not looked for (question 3).
- The volume balance drifted on long runs: 2.18 % after 326,244 simulated
  seconds (question 9).
- Direction's rulings on experiment 008: find the instability first (3); the six
  things and the stabilised form go into this ADR (4); the dry-cell early-out
  goes into the solver (7); a simulation grid coarser than the package grid is a
  mode of the engine (8); propose how the balance is kept from drifting (9).
- The solver runs in Float32 on the GPU as render-target passes (ADR-003 part 2)
  and in Float64 in Node as the reference (architecture 7.4). One scheme, written
  for both.
- The yardstick of the session (D-044, and ruling 1 at the go-ahead): 60 times
  real time on WebGPU at 1 m cells and 20 times on the fallback at 2 m. The steps
  a frame follow from the time step this ADR fixes.

## The instability at 3,300 m³/s

### What fails, and where

Reproduced in the Float64 reference of experiment 008, on the full grid of the
second site (measured; `scheme64.ts` gives experiment 008's numbers value for
value on its two small cases over 3,000 steps, in both forms).

| Run | What happens | Measured or reasoned |
|---|---|---|
| 3,300 m³/s | Nothing unusual for 280 s: the deepest water is 9.0 to 9.4 m at the inflow. The front reaches the east edge at about 180 s. At 283.2 s (step 4,007) the edge cell at site row 501, column 999 passes the 10 m cap, with a change of 5.2 m in one step; 7 s later the largest value is 10⁵⁵ m | measured |
| 3,500 m³/s | The same cell, at 238.4 s | measured |
| 5,000 m³/s | A different failure: at 94.9 s, during the ramp, the depth at the inflow (site row 0, column 481) passes the 10 m cap. The time step was computed for 10 m; the run is not finite soon after | measured |
| The 70 steps before the failure at 3,300 m³/s, cell by cell near the edge | The water at the edge is 7.5 m deep and leaves at 65 m²/s, critical flow as the edge rule asks. Along the edge column the depth and the discharge alternate from row to row. The sawtooth grows by 2.7 % a step at first and faster after, from 0.11 m to 1.7 m in 54 steps, with the mean depth unchanged at 7.5 m | measured |

It is in Float64, so it is the scheme and not Float32 or the GPU.

### Why

The free overfall of experiment 008 sets an edge face's discharge from the edge
cell's own depth in the same step: q = h √(g h). A little more depth takes out
1.5 √(g h) times as much more discharge, at once. The inner faces answer a
change of depth through inertia, a step later. Together, at the edge cell, the
two are stiffer than the time step allows.

Reasoned, with a model of one edge cell (`edge-limit.ts`): write s = √(g h) Δt/Δx,
the Courant number of a gravity wave. An inner cell of this scheme is stable in
two dimensions while 8 s² < 4, s < 0.707: that is the usual limit, and why α is
0.7. For an edge cell in the row-to-row sawtooth, with the overfall, the
condition becomes 6 s² + 3 s < 4, s < 0.604. At the fixed time step of
experiment 008 (α = 0.7 at a 10 m cap) that is a depth of 7.44 m at the edge,
where an inner cell is stable to 10.2 m.

| Check of the explanation | Result | Measured or reasoned |
|---|---|---|
| A made-up channel, 40 cells wide, with a chosen depth at its outflow edge, experiment 008's rule | Holds with 7.25 m at the edge (s = 0.596). Fails with 7.50 m (s = 0.606), at the edge row, as a sawtooth. The same on a flat bed and on a sloped one | measured |
| The limit of the model | s = 0.604, 7.44 m | reasoned |
| The site at 3,300 m³/s | 7.5 m at the edge when it fails | measured |
| The site at 3,200 m³/s, experiment 008's choice | Stable for 10,806 s on the GPU (experiment 008) and for 6,000 s in Float64 here. The deepest edge cell at 598 s holds 7.34 m, s = 0.600: under the limit by 0.1 m | measured |

So the threshold between 3,200 and 3,300 m³/s is the discharge at which the
water at the outflow edge of this site passes 7.44 m. It is a property of the
edge rule and the time step, not of the site or the discharge.

### The remedy

| Option | Result | Cost | Measured or reasoned |
|---|---|---|---|
| A smaller time step: α = 0.6 | The channel holds at every depth tried, to 9.75 m at the edge. The site at 3,300 m³/s holds for 2,000 s. By the model the edge is then stable to 10.1 m at a 10 m cap: no margin | 14 % fewer simulated seconds a step, for every run, everywhere | measured; the margin reasoned |
| **The edge face moves a fifth of the way to critical flow each step:** q ← q + 0.2 (h √(g h) − q) | The channel holds with 9.0 m at the edge (s = 0.664). Above that it fails 68 rows away, at the inflow end, when the depth there passes the cap: the edge is no longer the weak point. By the model the edge is stable to s = 0.79, past the inner cells' 0.707. The steady state is critical flow, as before | None in speed: no extra read (the face's old discharge is already there), α stays 0.7. The outflow follows a change of depth within about ten steps, 0.7 s at 1 m cells | measured; the limit reasoned |
| The outflow from the depth after the step ("implicit"), as one formula per face | Not a remedy: the formula tried is not critical flow at the steady state (7.7 m at the edge where 5.0 m was asked) | | measured |
| Uniform flow on a given slope at the edge (LISFLOOD-FP's free boundary) | Not a remedy as tried: the face starts from rest and gathers speed slowly, the water piles up at the edge and passes the cap within 90 s. It also needs a slope for every outflow | | measured |

Taken: the second (ruling 1). Site runs with it (measured):

| Run, second site, 1 m, relaxed edge 0.2 | Result |
|---|---|
| 3,300 m³/s | Holds for 6,000 s (84,897 steps). Largest depth 9.42 m, at the inflow as the ramp ends; 8.89 m at the end. At 598 s the deepest edge cell holds 7.45 m (s = 0.604, on the old limit) and lets out 63.7 m²/s, critical flow. After 300 s no cell changes by more than 0.04 m in a step. Balance less the clamp: 4 × 10⁻⁵ m³ of 19.6 million m³ in |
| 3,500 m³/s | Holds for 6,000 s. Largest depth 9.65 m, 9.11 m at the end. At 598 s the deepest edge cell holds 7.64 m (s = 0.612, past the old limit; 25 edge cells are over 7.44 m) and lets out 66.1 m²/s, critical flow. After 300 s no cell changes by more than 0.05 m in a step. Balance less the clamp: 3 × 10⁻⁵ m³ of 20.8 million m³ in |
| 5,000 m³/s, time step from a 15 m cap | Holds for 6,000 s (103,977 steps of 0.0577 s). Largest depth 10.91 m at the inflow, 10.43 m at the end. At 598 s the deepest edge cell holds 8.53 m and lets out 78.0 m²/s, critical flow. With the smaller step that is s = 0.528, under the old limit: this run shows the cap, not the edge rule. After 300 s no cell changes by more than 0.18 m in a step. Balance less the clamp: 6 × 10⁻⁵ m³ of 29.7 million m³ in |
| 5,000 m³/s, time step following the largest depth | **Fails, without ever becoming infinite.** It reaches 6,000 s, and the totals at the end are within 0.2 % of the run above (716,446 m³ stored against 717,964). But once the inflow passes 10 m, at 94.9 s, cells near the inflow jump: by 20.7 m in one step at about 120 s (site row 14, column 484), and from 300 s to the end one cell 37 m from the inflow (site row 37, column 489) changes by 5.4 to 5.6 m in a step in every 20 s of the run and reaches 12.5 m. Not a valid run |

What the four runs show, and what they do not:

- The relaxed edge holds on the site where experiment 008's rule fails. It is
  tested there to s = 0.612 at the edge (3,500 m³/s), and in the channel to
  s = 0.664. Beyond that the model's 0.79 is reasoned only.
- The same run with experiment 008's rule at 3,200 m³/s holds for 6,000 s in
  Float64 too, and its deepest edge cell at 598 s holds 7.34 m, s = 0.600: just
  under the limit, as the explanation says (measured).
- 5,000 m³/s is the other failure. It needs a time step computed for the depth
  the run reaches: with a 10 m cap it fails at the inflow whatever the edge
  does, because 10 m is passed there. With a 15 m cap it holds.
- A time step that follows the largest depth is not a way round the cap at
  α = 0.7 (section 6).
- The edge depths are of the 81 rows kept around the cell that failed at
  3,300 m³/s (site rows 461 to 541); the wet part of the edge goes on south of
  them at 3,200 to 3,500 m³/s.
- The four long runs were made twice, by mistake the second time. The two sets
  agree to the last digit of every total (measured).

**The bound that remains.** The depth cap is a hard limit, not a guide: at
α = 0.7 an inner cell is stable to 10.2 m when the step was computed for 10 m
(reasoned; in the channel the run failed once the largest depth passed 9.95 m,
measured). A run that passes its cap is invalid and must be stopped (section 6).

## Options

The scheme itself has one candidate that works, experiment 008's, and the
question for each of its parts is kept, changed or dropped. The finite-volume
solver with a Riemann solver (HLL) stays the fallback of architecture 7.1; this
session found nothing that calls for it.

| Option | Pros | Cons |
|---|---|---|
| **Local inertial, stabilised form, with the parts below** | Measured on the yardstick's case at 101.6 times real time on passes; one update per face; agrees with its reference to 0.007 mm (experiment 008) | No advection term: weak where the flow is supercritical, see "Known limits" |
| HLL finite volume | Handles supercritical flow and jumps | Not built, more passes and more reads a step (reasoned) |

## Decision

The scheme of the engine, in ten parts. Sections 3, 5, 7 and 10 are as ruled:
without the quantum.

### 1. State and layout

Depth `h` at cell centres, unit-width discharge `q` on faces: `qx` on a cell's
west face, positive eastward; `qy` on its north face, positive southward. The
site's nx × ny cells get a ring of one cell, as in experiment 008: an edge face
lies between a site cell and a ring cell, and what leaves through it is counted
in the ring cell (section 10). The bed is the terrain relative to its lowest
cell, the subtraction done in Float64, like the frame's local origin.

### 2. The discharge of an inner face

```text
η = h + z
h_f = max(η₁, η₂) − max(z₁, z₂)                     cells 1 and 2 in the positive direction
q*  = θ q + (1 − θ)/2 (q_before + q_after)          θ = 0.9
q'  = ( q* − g h_f Δt (η₂ − η₁)/Δx ) / ( 1 + g Δt n² |q| / h_f^(7/3) )
```

`q_before` and `q_after` are the same component on the two faces next to this
one along its own direction. This is the q-centred scheme of de Almeida et al.
2012 (Water Resources Research 48, W05528, doi:10.1029/2011WR011570). That paper
returns 403 from both places it is published and was not read. The form was
read in two papers that restate it: Fassoni-Andrade et al. 2018 (RBRH 23, doi
10.1590/2318-0331.0318170069, equation 11; read in experiment 008), who use
θ = 0.9, and Cozzolino et al. 2019 (Advances in Water Resources, doi
10.1016/j.advwatres.2019.103422, equation 46; read 2026-11-13 from
arXiv:1904.12564), who use θ = 0.7 and α = 0.7 and give θ's range as 0 to 1.
θ = 0.9 is kept because it is what experiment 008 measured; a smaller θ smooths
more.

Manning's n is one number for the whole grid, given with the run. The friction
term uses the face's own old discharge, as in Bates et al. 2010.

### 3. The depth of a cell

```text
h'  = max( h + Δt/Δx ( q_west − q_east + q_north − q_south ) + source , 0 )
```

As in experiment 008, in Float32 on the GPU. What a face takes from one cell
and gives the next is the same discharge, but the two additions round each on
its own, so moving water is conserved to Float32's rounding and not exactly.
`source` is what sections 5 and 7 release in this step.

**Option, not taken (ruling 2): depths in whole quanta.** The lab's own
proposal, not from a paper. Every depth, every bed height and every amount
moved would be a whole multiple of one quantum, 2⁻¹⁹ m (1.9 µm):

```text
T   = round( q' Δt/Δx  to a whole number of quanta )      per face, the same number for its two cells
h'  = max( h + T_west − T_east + T_north − T_south + source , 0 )
```

Such numbers under 32 m add and subtract in Float32 with no rounding at all,
so what a face takes from one cell would be, to the last bit, what it gives the
other, on the GPU as in Node. What it would answer:

| What goes wrong in Float32 without it (arithmetic emulated in Node, `float32-balance.ts`) | Without | In quanta | Measured or reasoned |
|---|---|---|---|
| Rain of 10 mm/h for an hour on still water 8 m deep, added step by step | none of it arrives: each addition is under half a unit in the last place | exact | measured |
| The same at 50 mm/h on 0.5 to 8 m | 2.84 % too little | exact | measured |
| A steady trickle of 2 × 10⁻⁵ m²/s from a shallow cell into one 9 m deep | a third of what leaves the first never arrives | exact | measured |
| The same at 2 × 10⁻³ m²/s | 0.15 % lost | exact | measured |

The first two rows are answered without the quantum by how a source is
released (sections 5 and 7). The last two are not: a trickle into deep water
loses a part of itself in Float32. That is inside the tolerances of rungs 2
and 4, and is a known limit.

What the quantum would cost: a face moving less than half a quantum a step
moves nothing, a discharge under 1.35 × 10⁻⁵ m²/s; four roundings in the depth
pass (reasoned); and every height under 32 m, which the first site's terrain
does not meet relative to its lowest cell. Why it was not taken is in the
ruling.

### 4. The six things of experiment 008

| Thing | Verdict | Reason |
|---|---|---|
| Donor limit: a face takes at most what the cell it draws from holds, \|q\| ≤ h Δx/Δt | **Kept** | Without it the clamp made 570 times more water on experiment 008's small case (0.0080 % of the inflow against 0.000014 %, measured there). It also caps the speed of the flow at Δx/Δt, 14.1 m/s. On the site at 3,300 m³/s it cuts 50 to 120 faces a step, thin water on steep ground (measured) |
| Clamp at zero depth | **Kept, and its volume reported** | The donor limit is per face; a cell that loses through two faces at once can still go below zero. The clamp then makes water: 46.6 m³ of 726,043 m³ in, 0.0064 %, over the first 280 s of the 3,300 m³/s run (measured). The balance less the clamp is 4 × 10⁻⁸ m³ there (measured). The reference counts it; the GPU cannot |
| Dry threshold: a face with 1 mm of flow depth or less carries nothing | **Kept**, 1 mm | It stops the friction term from dividing by a vanishing depth |
| Blocked cell as a raised bed | **Changed**: raised to the highest bed of the grid plus 100 m, not to 10,000 m | Far above any water either way. At 10,000 m one unit in the last place of Float32 is 1 mm, so a film on a blocked cell (rain on a roof) could not be told from none; at about 150 m it is 0.015 mm (reasoned) |
| Free overfall at open edges | **Changed**: relaxed, as above | The instability |
| Inflow ramp of 120 s | **Dropped from the solver** | An inflow is a table of discharge over time (section 5). A ramp is a shape of that table, the scenario's to choose. Experiment 008's runs are the table 0 at 0 s, Q at 120 s, Q after |

Which cells are blocked: those whose centre falls inside the footprint of a solid
that is drawn, from the layers the package declares as solids. This answers open
question 12 with "the parts": what is seen is what blocks. It is computed by a
function in `flood` over the kernel's geometry; it moves to the kernel when
`query` needs the same raster in step 4 (hard rule 4). Experiment 008 read class
1 of the terrain mask instead, which is one package's wording and not the
engine's to know (hard rule 14).

The dry-cell early-out of ruling 7 is in: a face between two cells with no water
is zero without the arithmetic. It is exact.

### 5. Boundaries

A list of segments, as architecture 7.2 has it. Where two segments cover the
same cell, the later one in the list holds. A segment is an edge of the grid
(north, east, south or west), a stretch along it in frame coordinates, and a
kind. Frame coordinates, so that the same list serves 1 m and 2 m cells. A cell
belongs to a segment when its centre lies in the stretch.

| Kind | What the face does |
|---|---|
| Closed | Carries nothing. **An edge no segment covers is closed**, as 7.2 says. Experiment 008 had every edge open; a run like its flood-the-streets run now says so with outflow segments |
| Free outflow | The relaxed overfall: q ← q + 0.2 (h √(g h) − q), outward only, under the donor limit, zero when the edge cell is dry |
| Inflow | The face is closed. The segment's discharge Q(t), a table read at the middle of the step, is spread evenly over the segment's unblocked cells as a source of depth. It is released as rain is (section 7): in whole units Float32 can add, the rest kept by the CPU, so the volume in is known exactly |

### 6. The time step

```text
Δt = α Δx / √(g h_cap)        α = 0.7, h_cap given with the run, 10 m unless said
```

Fixed for a run. 0.0706746 s at 1 m cells and 0.1413493 s at 2 m with a 10 m
cap, as in experiment 008.

| Option | What it costs on the GPU | What it gives | Measured or reasoned |
|---|---|---|---|
| **Fixed from a cap, with a guard** | No pass. The guard: at a low rate, one pass that takes the largest depth of each 8 × 8 block, and a read of that small texture (64 kB at a million cells) | The same run every time. A run that passes its cap is stopped and marked invalid; it is run again with a higher cap. Slower than it could be while the water is shallower than the cap: by 6 % at the steady state of the 3,200 m³/s run (8.77 m under a 10 m cap) | reasoned |
| Following the largest depth, every step | The largest depth of the grid before every step: a chain of about four reducing passes. A pass costs about 0.065 ms before any texel (reasoned from experiment 008's warm-up rates at two grid sizes), so about 0.3 ms on a step that takes 0.29 ms: the step doubles. The time step would then live on the GPU, and the clock and the inflow with it | Larger steps while the water is shallow. **Not stable at α = 0.7** in the Float64 tool: the 5,000 m³/s run above. It keeps the deepest cell at s = 0.7 for the whole run, 1 % under the limit of the linear analysis, where a fixed step leaves the margin the run does not use | cost reasoned; the instability measured, its cause reasoned |
| Following the largest depth, every few hundred steps, from a read | One pass and one small read each time | The time step then changes when a read arrives, which depends on the frame: two runs of the same inputs differ. Against the determinism rule of architecture section 6 | reasoned |

Taken: fixed, with the guard (ruling 3). The Float64 tool has the following step as a
switch; the 5,000 m³/s run above shows that it is not a safe one as it stands,
and it is not proposed for the engine. It would need a smaller α, which was not
tried. Rung 5 will show whether a cap known beforehand is a burden.

How much room a cap leaves (measured, the runs above): the 3,500 m³/s run
reached 9.65 m under a 10 m cap, s = 0.688 at its deepest cell, and held. The
5,000 m³/s run reached 10.91 m under a 15 m cap, s = 0.597, and held.

### 7. Rain, and any other source of depth

One intensity over the whole grid, a table over time. A source is released in
amounts Float32 can add (ruling 2). The unit is one unit in the last place of
Float32 at the depth cap: 2⁻²⁰ m (0.95 µm) for a cap from 8 m to under 16 m.
The CPU adds the source up in Float64 and, each step, releases the whole units
that are full and keeps the rest. Adding whole units to a depth under the cap
is exact in Float32, except in the one step in which the depth passes a power
of two, where it rounds once by at most half a unit, up or down (reasoned).
The volume that came in is the sum of what was released, kept in Float64.

At 50 mm/h and 1 m cells that is a unit in almost every step; at 1 mm/h, one
every 49 steps. Rain falls on blocked cells too and runs off them through the
scheme: a blocked cell is only a very high bed. The inflow of a segment is
released in the same way, per cell.

### 8. A coarser simulation grid

The app chooses a whole factor that divides the grid, the rule the terrain's
render grid already has.

- **Bed:** the block mean of the package's terrain, the same function the
  terrain module uses.
- **Blocked:** found at the package's cell size by the cell-centre rule, then a
  coarse cell is blocked when at least half of its cells are.
- Measured in experiment 008 at factor 2 on the second site: the largest depth
  9.29 m against 9.22 m, and 47,789 cells of 2 m with 10 cm or more against
  173,968 of 1 m: 10 % more flooded area. Gaps narrower than a coarse cell
  close or open; that is what a coarser grid is.

### 9. The scheme's numbers

| Number | Value | Source |
|---|---|---|
| g | 9.81 m/s² | |
| θ | 0.9 | experiment 008; Fassoni-Andrade et al. 2018 |
| α | 0.7 | Bates et al. 2010; de Almeida et al. 2012 as cited by Cozzolino et al. 2019 |
| Depth cap | given with the run; 10 m unless said; under 32 m | this ADR |
| Dry threshold | 1 mm | experiment 008 |
| Donor share | 1 | experiment 008 |
| Edge relaxation | 0.2 a step | this ADR |
| Unit of a source | one unit in the last place of Float32 at the depth cap | this ADR, ruling 2 |
| Interval of the outflow sums and of the guard | 1,024 steps | this ADR, ruling 2 |
| Blocked bed | highest bed + 100 m | this ADR |
| Manning's n | given with the run | |

### 10. The volume balance (ruling 9 on experiment 008; ruling 2 above)

| Term | How it is kept | Why it does not drift |
|---|---|---|
| In (inflow and rain) | Summed in Float64 on the CPU, of the units actually released | Exact |
| Stored | A read of the depth, summed in Float64 on the CPU, when asked | No sum on the GPU |
| Out | Each ring cell sums what its face let out, in Float32, over a short interval: 1,024 steps. The ring is then read back, added in Float64 on the CPU, and starts again from zero | A Float32 sum goes wrong when it is large against what is added to it. Over 1,024 steps it loses at most 10 of its 24 bits (reasoned). Experiment 008's single sum for the whole run loses 2.16 % after 325,103 s in the emulation (measured), against the 2.18 % measured on the GPU there after 326,244 s |
| Made by the clamp | Counted by the reference. On the GPU it is not separate: it is inside what is left, stored + out − in | |

The flood's readings (ADR-010) are these: `depth`, a grid field; `volumes`, the
terms above; and `deepest`, the guard's number (section 6). Its inputs are the
boundary segments with their tables, the rain's table, Manning's n and the
depth cap.

The guard shares the interval: every 1,024 steps one pass takes the largest
depth of each 8 × 8 block of site cells, and that small texture is read. The
cost of the two reads is measured in task E on a hidden page, and their effect
on a frame in task F.

**Option, not taken:** with the quantum of section 3 the ring would count in
two exact words and need no interval.

## Tolerances for rungs 1 to 4

Fixed by direction on 2026-11-14 (ruling 5), before any rung was run. Without
the quantum, rung 1 cannot be exact in Float32.

| Rung | Case | What is compared | Float64 reference | GPU, Float32, both backends |
|---|---|---|---|---|
| 1. Lake at rest | 64 × 64 cells of 1 m, an uneven bed with islands above the level and blocked cells, every edge closed; read after 1,000 steps and again after 10,000 | Largest \|q\|; largest change of depth from the start | 10⁻¹⁰ m²/s; 10⁻¹⁰ m | 10⁻⁴ m²/s; 0.01 mm; and no growth between the two readings |
| 2. Mass in a closed basin with rain | The same grid with slopes and a hollow, every edge closed, dry at the start; 50 mm/h for one hour, then ten minutes with no rain | \|stored − rain released\| / rain released | 10⁻⁴, the clamp's volume included | 10⁻³ |
| 3. Uniform flow | A channel 2,000 × 10 cells of 1 m, slope 0.002, n = 0.035, sides closed, 1.2778 m³/s per metre of width in at the top, free outflow at the bottom; run until the depth changes by less than 10⁻⁶ m in 100 s; once flowing south, once flowing east | \|h − h_n\| / h_n over the reach 100 to 500 m from the inflow, h_n = 1.000 m from Manning | 10⁻³ | 10⁻³ |
| 4. GPU against the reference | The small inflow case of experiment 008 with outflow segments | After 500 steps: largest difference of depth in a cell; mean difference; stored volume. After 5,000 steps: largest difference; stored volume | | 1 mm; 0.01 mm; 10⁻⁴. Then 5 mm; 10⁻³ |

The reasons given for the proposal, kept for the record (none was
measured): uniform flow satisfies the discrete equations exactly, so in rung 3
what is left is the drawdown from the overfall, which dies away upstream by e
every 150 m (reasoned); in rung 4 a face at the dry threshold can open a step
earlier in one arithmetic than in the other and moves a film of that order,
1 mm, as in experiment 008, which measured 0.0072 mm at most after 500 steps
and 0.0076 mm between the backends.

## Evidence

All in `experiments/009-flood-module/`, measured in Node unless it says
otherwise. Results are in `results/`; each file records its options.

| Item | Value | Measured or reasoned |
|---|---|---|
| `scheme64.ts` against experiment 008's reference, lake at rest and small inflow, both forms, 3,000 steps | every depth and discharge equal (`equal.test.ts`) | measured |
| Experiment 008's scheme, second site, 1 m, 3,300 / 3,500 / 5,000 m³/s | fails at 283.2 s / 238.4 s at the east edge / 94.9 s at the inflow (`instability-survey-q*.json`) | measured |
| The edge before the failure, every step (`instability-dump-q3300.json`) | 7.5 m deep, 65 m²/s out, a sawtooth growing 2.7 % a step | measured |
| The made-up channel (`instability-channel.json`): experiment 008's rule | holds at 7.25 m, fails at 7.50 m at the edge | measured |
| The same, α = 0.6 | holds to 9.75 m at the edge | measured |
| The same, relaxed edge 0.5, 0.2 and 0.1 | hold to 9.0 m at the edge; beyond, the failure starts 68 rows or more from the edge, where the cap is passed | measured |
| The limit of the edge cell (`edge-limit.ts`, `edge-limit.json`): s for experiment 008's rule / relaxed 0.5 / relaxed 0.2 / an inner cell | 0.604 / 0.737 / 0.789 / 0.707 | reasoned |
| Second site, 3,300 m³/s, α = 0.6, 2,000 s | no failure; largest depth 8.97 m at the end | measured |
| Second site, relaxed edge 0.2, 6,000 s: 3,300 / 3,500 / 5,000 m³/s with a 15 m cap (`instability-relaxed-q3300.json`, `-q3500`, `-cap15-q5000`) | no failure; the table under "The remedy" | measured |
| Second site, relaxed edge 0.2, 5,000 m³/s, time step following the largest depth (`instability-relaxed-adaptive-q5000.json`) | finite to 6,000 s, with one-step changes of 5.4 to 20.7 m near the inflow throughout: failed | measured |
| Second site, experiment 008's rule at 3,200 m³/s, 6,000 s (`instability-survey-q3200.json`) | no failure | measured |
| The outflow edge at 598 s in those runs (`instability-edge-*.json`): deepest edge cell at 3,200 with experiment 008's rule / 3,300 / 3,500 / 5,000 with a 15 m cap | 7.34 m / 7.45 m / 7.64 m / 8.53 m; each lets out critical flow to four figures | measured |
| The clamp over 6,000 s: 3,200 / 3,300 / 3,500 / 5,000 m³/s | 46.0 / 46.3 / 46.6 / 29.9 m³, all but 0.2 m³ of it in the first 300 s; 0.0001 to 0.0002 % of what came in | measured |
| On the site at 3,300 m³/s before the failure: faces over a Froude number of 1 | 5,000 to 9,000 at a time, in water of 5 cm or more; the largest 8 to 25, in films of 5 to 10 cm | measured |
| Float32 arithmetic of rain, of a trickle and of the outflow sum (`float32-balance.json`) | the tables of sections 3 and 10 | measured in Node with `Math.fround`; not a solver, not a GPU |
| Speeds of experiment 008 that this ADR leaves unchanged: the time step, two passes a step, the reads of the discharge pass | 101.6 times real time clean on passes from a rested machine | measured in experiment 008 |

## Consequences

**The two counts for task F** (ruling 1 at the go-ahead; confirmed by ruling
6). The time step is unchanged, so they are the brief's:

| Block | Time step | Steps a frame for the line | Ratio at a 16.70 ms frame |
|---|---|---|---|
| WebGPU, 1 m cells, line 60 | 0.0706746 s | 15 (14.2 needed) | 63.5 |
| WebGL 2, 2 m cells, line 20 | 0.1413493 s | 3 (2.4 needed) | 25.4 |

**Easier**

- A run can be larger than 3,200 m³/s, with a cap that fits it.
- The GPU's volume balance no longer drifts with the length of a run.
- A boundary is data in frame coordinates; the solver names no site.

**Harder, or open**

- The guard and the interval reads of the ring are passes and reads experiment
  008 did not have; their cost is measured in tasks E and F.
- Moving water is conserved to Float32's rounding, not exactly (section 3).
- The clamp still makes water, 0.0064 % on a wetting front, and almost none
  after it: 46.3 m³ in the 6,000 s of the 3,300 m³/s run, all of it in the
  first 300 s, 0.00024 % of what came in (measured). The remedy that
  removes it, scaling all the faces a cell loses water through together, needs
  each cell to know its neighbours' new discharges: a third pass, about half
  again the step (reasoned). Not proposed. In Node it does what it says: over
  600 s of the 3,300 m³/s run the clamp then made 10⁻¹⁵ m³ where it made 35 m³
  without, with about 120 cells scaled a step (measured).
- One roughness for the whole grid.

**Known limits, unchanged by this ADR**

- No advection term. Cozzolino et al. 2019 collect the literature's view: the
  approximation is sound for Froude numbers under about 0.5, usable to 1 where
  the depth varies gently, and underestimates flooded extent above about 0.8.
  On this site thousands of faces are supercritical at any time, most in thin
  water on steep ground, and the channel itself leaves the box at critical flow.
  The scheme is stable there; whether it is right there is rung 5's question.
- The front that runs down a dry channel is steep: while it travels, in the
  first 180 s of every site run here, one cell changes by up to 3.3 m in one
  step (3.0 m in the 3,200 m³/s run with experiment 008's own rule). After
  300 s no cell changes by more than 0.05 m in a step at 3,200 to 3,500 m³/s
  (measured). What is behind it was not looked for.
- Blocked cells are never overtopped, whatever the building's height.
- The instability analysis is linear, for one edge cell. It predicted the
  threshold to 0.05 m on two cases; it is not a proof for every boundary shape.

**Changed in `docs/ARCHITECTURE.md`** by direction, version 0.9. What was
listed here:

- Section 7.1: the stabilised form written out, with θ; the parts
  kept, changed and dropped; the fixed time step, its cap as a hard limit, and
  the guard. The open instability is closed.
- Section 7.2: segments in frame coordinates; an uncovered edge is closed; the
  inflow as a table; the relaxed overfall; blocked cells from the drawn solids
  (closes open question 12 of `docs/DECISIONS.md`); rain on blocked cells.
- Section 7.3: the cases and tolerances of rungs 1 to 4, as direction fixes
  them.
- Section 7.5: the coarser grid's bed and blocked cells.
- Section 12: ADR-004 status.

## Amendment 1 (2026-11-14, step 3 session 3): a cell's outgoing faces are scaled together

- **Status:** Accepted, 2026-11-14 (D-053), as built, in three passes. Asked
  for by direction (D-050; ruling 1 of the brief of step 3 session 3), written
  before its code, and built in the same session as the brief says.

**Ruling by direction at the session's stop (D-053, D-054).**

1. The amendment is accepted as built. The same rule in two passes (the option
   below) is built only if the WebGPU line of D-044 is not held on the visible
   page in task E of the session.
2. Rung 3 on the GPU stays failed and recorded, by the test of four units in
   the last place of the water level. The limit is not moved. It does not
   block, and its cause is not looked for now (open question 24).
3. The result of a flood run depends on its time step, and so on its depth
   cap (experiment 011, task B.3). Until that is settled the cap is part of a
   run's identity, runs are compared only at one cap, and the lines of D-044
   stay tied to the 10 m cap. No remedy is built before the cause is shown.
4. The outflow at a slope stays experiment code.

Every number is labelled measured or reasoned. The numbers of this session are
in `experiments/011-open-rungs-and-channel/`.

### Why

Rung 2 failed on the reference and on both backends by one cause: the clamp at
zero depth made 0.14 % of the rain (experiment 009). The donor limit of section
4 looks at one face at a time. A cell that loses water through two or more
faces in one step can give more than it holds; the clamp then sets its depth to
zero, and the difference is water that was never there. In rain every wet cell
is a thin film that does this. Direction ruled that the tolerance stays and the
scheme gets the remedy named under "Consequences" above.

### The rule

After every face has its new discharge (sections 2 and 5, with the donor limit
of section 4), and before any depth is changed:

```text
for each cell of the grid, with depth h:
  out  = the sum of the discharge that leaves it through its four faces
         (an edge's free outflow face is one of them)
  most = h Δx / Δt
  if out > most:  every face that takes water from this cell is multiplied by most / out
```

- A face has one donor, the cell its water leaves: so the cells can be scaled
  in any order, or all at once, with the same result.
- What a cell holds is its depth before the step. What comes in during the
  step, through a face or as rain or inflow, is not counted: a cell cannot give
  away in a step what it receives in that step.
- The scaled discharge is the discharge of the step: it is what the depth
  update uses and what the next step's inertia and θ-weighting read.
- A ring cell gives nothing and is never scaled.
- The donor limit stays, as the first of the two limits. The clamp stays, and
  its volume is still reported: with the scaling it catches only what rounding
  leaves.
- The scheme's numbers (section 9) do not change. There is no new number.

### On the GPU

Three passes a step where there were two:

| Pass | Writes | Reads of a texel, full path | Leaves early |
|---|---|---|---|
| 1. Discharge, as before | the discharge before scaling, to a target of its own | 13 | after 3, when the cell and its west and north neighbours are dry |
| 2. Scaling (new) | the discharge of the step | 9: the cell's discharge, and for each of its two faces the donor's depth, the donor's discharge and the discharge of the donor's east and south neighbours | after 1, when both its faces carry nothing |
| 3. Depth, as before | the depth | 5 | no |

One more float target of two channels: 8 bytes a ring cell, 8.0 MB at a million
cells, so 44.2 MB where the solver asked for 36.2 MB (reasoned, from what is
allocated).

### What it costs, and what it changes for the yardstick's lines

| Item | Value | Measured or reasoned |
|---|---|---|
| Passes a step | 3 for 2 | |
| Reads a step, full path | 27 for 18 | reasoned, counted in the code |
| Passes a frame at the two counts of section "Consequences": 15 steps on WebGPU at 1 m, 3 steps on WebGL 2 at 2 m | 45 for 30; 9 for 6 | reasoned |
| Room on WebGPU at 1 m | Experiment 008 ran 24 steps a frame clean from a rested machine, 48 passes of the old scheme. 45 passes of the new one are under that count, but a scaling pass is not a discharge pass, so this is a guess at the margin and not a measurement of it | reasoned |
| Room on WebGL 2 at 2 m | Experiment 008 ran 12 steps a frame at 2 m (101.6 times real time), 24 passes, where 9 are now needed | reasoned |
| The time of a step on a hidden page, before and after | in "Evidence" below, indicative only | measured, hidden page |
| The lines of D-044 | **Not known until task E of the session measures them on a visible page.** Nothing here is a verdict on a line | |

The time step, the steps a frame and the ratio at a 16.70 ms frame are
unchanged: 63.5 and 25.4 times real time, if the frame is held.

### Option, not built: the same rule in two passes

The scaling can be folded into the two passes that read the discharge, with no
third pass and no third target:

- The discharge pass writes the discharge before scaling, as now.
- The depth pass scales each of the cell's four faces as it reads it: for each
  face the donor's depth and the donor's four faces.
- The next step's discharge pass reads five discharges of the step before (its
  own and its four neighbours' along the faces' directions) and has to scale
  each in the same way. The depth they are scaled by is the depth before that
  step, which is still in the other depth target at that moment.

That is about 20 reads more in the depth pass and about 25 more in the
discharge pass, against one more pass of 9 reads (reasoned). A pass costs about
0.065 ms before any texel (reasoned in section 6 from experiment 008's rates),
so which form is faster on a million cells is not known without building it.
It also leaves the unscaled discharge in the texture: the `discharge` reading
would have to be scaled on the CPU, and the scaling would be written in three
places. Not built, by direction's ruling at the go-ahead: correct before fast.

### Evidence

All measured on 2026-11-14 unless it says otherwise; the files are in
`experiments/011-open-rungs-and-channel/results/`.

| Item | Value | Measured or reasoned |
|---|---|---|
| The rule in the tool of experiment 009, before this amendment: 600 s of the 3,300 m³/s run on the second site | the clamp made 10⁻¹⁵ m³ where it made 35 m³ without, about 120 cells scaled a step | measured in experiment 009 |
| Rung 2 on the reference: stored against rain released | 204.80078125 m³ against 204.80078125 m³; relative error 1.2 × 10⁻¹⁵ against a tolerance of 10⁻⁴; the clamp made 0 m³ (it made 0.294 m³ before) | measured, `ladder-reference.json` |
| Rung 2 on the GPU | 3.5 × 10⁻⁶ on WebGPU and 4.2 × 10⁻⁶ on WebGL 2, against 10⁻³ (1.435 × 10⁻³ before) | measured, hidden page, `ladder-gpu-run.json` |
| Rungs 1 and 4 with the amended scheme | pass on the reference and on both backends; rung 4 after 5,000 steps: 0.046 mm from the reference on WebGPU, 0.045 mm on WebGL 2 | measured |
| Rung 3 with the amended scheme | the reference passes as before (1.03 × 10⁻⁵, steady at 3,700 s); the GPU meets the tolerance (1.35 × 10⁻⁵) and is not steady, as before | measured |
| The engine's reference against the tool with its cell limit on, experiment 008's small case, 3,000 steps | 0.0003 mm | measured, `engine-against-tool.json` |
| The flood-the-streets run of 3,200 m³/s on the second site, 3,000 s, on the engine's reference: what the clamp made | 0 m³ of 9.4 million m³ in (46.0 m³ over 6,000 s before); the balance less the clamp is 0 m³ | measured, `run-b3-engine-full.json` |
| A unit test of the reference: rain on a slope with a block of blocked cells | cells are scaled, and the clamp makes under 10⁻¹² of the rain | measured, `modules/flood/flood.test.ts` |

**The time of a step, hidden page, indicative only.** A made-up grid of a
million cells, wet everywhere, the two-pass solver of the commit before this
amendment against the three-pass solver, in one sitting, with nothing else
running. A hidden page gives rough times; these say how much a step grew, not
whether a line holds.

| Backend | Case | Two passes | Three passes | More |
|---|---|---|---|---|
| WebGPU | water at rest: the scaling pass leaves after one read | 0.50 ms | 0.75 ms | 50 % |
| WebGPU | water flowing in every cell: every pass takes its full path | 0.42 ms | 0.60 ms | 42 % |
| WebGL 2 | at rest | 0.54 ms | 0.75 ms | 39 % |
| WebGL 2 | flowing | 0.54 ms | 0.75 ms | 39 % |

Measured (`ladder-gpu-cost-two-passes.json`, `ladder-gpu-cost-three-passes.json`;
the median of four rounds of 1,023 steps each). The step that closes an
interval, with the ring's reads and the guard: 1.1 to 1.2 ms before and 1.3 to
1.6 ms after on WebGPU, about 8 ms before and after on WebGL 2. The third pass costs about the same
whether it leaves early or not, so on this page what a pass costs is mostly the
pass and not its reads; that is against the two-pass option's favour only if
the same holds on a visible page, which was not measured.

What follows for the lines (reasoned, and not a verdict): 15 steps a frame on
WebGPU were 6.3 to 7.5 ms of these hidden-page times and are 9.0 to 11.3 ms,
in a frame of 16.7 ms that also draws the scene (about 3.4 ms with the cap off,
experiment 007). The WebGPU line has little room left; whether it is held is
what task E measures.

### Consequences

- Rung 2 is run again against the same tolerances, and rungs 1, 3 and 4 with
  it, since the scheme changed (experiment 011).
- A step is three passes: the lines of D-044 are measured again in task E.
- The reference counts the cells it scales in a step (`cellsScaled`), beside
  the faces the donor limit cut.
- **To change in `docs/ARCHITECTURE.md` if this is accepted** (direction's
  file): section 7.1, the table of the scheme as built: a row "Cell limit: a
  cell's outgoing faces are scaled together to what it holds"; section 7.5:
  three passes a step, and the solver's memory.

## Amendment 2 (2026-11-18, step 3 session 4): the stabiliser stated per second

- **Status:** Accepted, 2026-11-18, by direction (D-060), and built in step 3
  session 5 (task A; "As built" at the end of this amendment). It was proposed
  in step 3 session 4 (D-057), with its evidence made by the tool of experiment
  009 in Node.

**Ruling by direction (D-060; the brief of step 3 session 5).**

- Reading b with option 2: the stabiliser is referred to a depth D given with
  the run, θ = 1 − (1 − θ₀) √(D / cap), with θ₀ = 0.9.
- The cap is at least D and at most 4 D, so θ stays between 0.9 and 0.95. A
  run outside that is refused.
- D is part of a run's identity, as the cap was (D-054); the cap is now a
  margin of safety. Two runs are compared only at one D.
- The edge relaxation is stated per second in the same way.
- The rule is the same at every cell size.
- Every result so far stands, read as D = 10 m with a 10 m cap.
- With the cap equal to D, a run of the reference is equal to the last bit to
  the same run before the amendment.

The text below is kept as it was proposed. Every number is labelled measured
or reasoned. The runs are in `experiments/013-run-identity-and-stabiliser/`.

### Why

The stabilised form of section 2 mixes a face's discharge with its two
neighbours' once a step:

```text
q* = θ q + (1 − θ)/2 (q_before + q_after) = q + (1 − θ)/2 (q_before − 2 q + q_after)
```

That is one explicit step of a smoothing along the face's direction, of
strength K with K Δt/Δx² = (1 − θ)/2:

```text
K = (1 − θ) Δx² / (2 Δt) = (1 − θ) Δx √(g h_cap) / (2 α)        since Δt = α Δx / √(g h_cap)
```

With θ fixed, a higher depth cap gives a smaller step and so more smoothing a
second: slower flow and deeper water. Measured in experiment 011 on the second
site's 3,200 m³/s run: half the step with θ = 0.9 moves 54.4 % of the wet cells
by more than 5 cm and deepens the channel by 12.2 cm; half the step with
θ = 0.95, which is the same smoothing a second, 6.3 % and 3.8 cm (D-057).

### 1. The rule

The mixing a face gets per simulated second is fixed, so θ follows the time
step. "Per second" can be read three ways; they agree at 1 m cells and differ
when the cell changes.

| Reading | What is held | θ as a formula |
|---|---|---|
| a | the smoothing K, in m²/s | 1 − θ = (1 − θ₀) (Δx_ref/Δx) √(h_ref/h_cap) |
| **b** | K/Δx = (1 − θ) Δx / (2 Δt), a speed | **1 − θ = (1 − θ₀) √(h_ref/h_cap)** |
| c | the share mixed a second, (1 − θ)/Δt | 1 − θ = (1 − θ₀) (Δx/Δx_ref) √(h_ref/h_cap) |

θ₀ = 0.9 is the scheme's number (section 9); h_ref is the depth it is referred
to (part 2 below); Δx_ref = 1 m, the cell at which every run so far was read.

**Proposed: reading b.** In the scheme's numbers:

```text
θ = 1 − (1 − θ₀) √(h_ref / h_cap) = 1 − (1 − θ₀) Δt / Δt_ref        Δt_ref = α Δx / √(g h_ref)
```

It holds (1 − θ₀) √(g h_ref) / (2 α) = 0.7075 m/s for h_ref = 10 m (reasoned).

θ under each reading, with h_ref = 10 m (reasoned):

| Depth cap | 2 m | 10 m | 16 m |
|---|---|---|---|
| Time step at 1 m cells; at 2 m cells | 0.1580 s; 0.3161 s | 0.0707 s; 0.1413 s | 0.0559 s; 0.1117 s |
| a, 1 m cells | 0.776 | 0.900 | 0.921 |
| a, 2 m cells | 0.888 | 0.950 | 0.960 |
| **b, 1 m and 2 m cells** | **0.776** | **0.900** | **0.921** |
| c, 1 m cells | 0.776 | 0.900 | 0.921 |
| c, 2 m cells | 0.553 | 0.800 | 0.842 |

Direction's intent, stated at the go-ahead, is reading b, and the lab agrees with it,
for three reasons (reasoned):

- **It is the published scheme at every cell size.** A fixed θ gives a
  smoothing that shrinks with the cell, K ∝ Δx: the scheme then tends to the
  equations it solves as the grid is refined. Reading b keeps exactly that and
  changes only how K follows the cap.
- **Reading a does not shrink with the cell.** It makes the smoothing a term of
  the equations, 0.7 m²/s at every cell size. At the benchmark's cells θ would
  be 0.98 at 5 m and 0.998 at 50 m: almost the plain form, which was not finite
  on the second site (experiment 008).
- **Reading c grows with the cell and leaves the range.** θ = 0.5 at 5 m cells
  and 10 m cap; zero at 10 m cells; negative beyond.

One caution about any reading: what the stabiliser cures grows per step, not
per second. A higher cap with the mixing a second held means less mixing a
step, θ nearer 1. How near is safe is not known in general; the evidence below
is two runs.

### 2. What it is referred to

Three options for h_ref, under reading b. θ at caps of 2, 10 and 16 m is the
same at 1 m and at 2 m cells (reasoned):

| Option | h_ref | θ at a cap of 2 m | 10 m | 16 m |
|---|---|---|---|---|
| 1. A fixed depth that belongs to the scheme | 10 m | 0.776 | 0.900 | 0.921 |
| 2. A depth given with the run, D: what the run expects, with the cap above it as a margin only | D = 10 m | not allowed: the cap is under D | 0.900 | 0.921 |
| | D = 2 m | 0.900 | 0.955 | 0.965 |
| | D = 0.5 m | 0.950 | 0.978 | 0.982 |
| 3. As now: per step, the cap a part of a run's identity | the cap itself | 0.900 | 0.900 | 0.900 |

| Question | Option 1 | Option 2 | Option 3 |
|---|---|---|---|
| The same run repeated with a higher cap | the same mixing a second; what is left is the size measured below, 2.7 % of wet cells from 10 to 16 m | the same, as long as D is kept | not the same computation: 54.4 % of wet cells for a step halved (experiment 011) |
| Where θ leaves the range the scheme allows (0 to 1) | below: θ = 0 at a cap of 0.1 m, negative under it. Never above 1 | never: θ is from θ₀ up to 1, since the cap is at least D. It nears 1 as the cap grows over D: 0.95 at a cap of 4 D, 0.975 at 16 D | never |
| A shallow run, such as a benchmark with under a metre of water | **over-smoothed against the published scheme.** At a 1 m cap θ = 0.684: a third of each face's discharge is replaced by its neighbours' every step, 3.2 times what θ = 0.9 does. The smoothing is fixed at what suits 10 m of water, whatever the run's water is. Ruling 10 would then mean a θ of 0.68 for such a test, not 0.9 | the published scheme at the run's own depth: θ = 0.9 when the cap is D | the published scheme, θ = 0.9 |
| What a run has to say about itself | its cap | its cap and its D | its cap |
| What it changes for results so far | nothing at the 10 m cap, at 1 m and at 2 m cells | nothing, when the runs so far are read as D = 10 m with a 10 m cap | nothing |
| What it leaves open | a number, 10 m, that is of the second site's flood and not of the scheme | a rule for D, so that it is not a knob | the dependence on the cap, in full |

**Which the lab would take: option 2, under reading b.** Reasons (reasoned):

- It separates two things the cap now does at once: it bounds the time step,
  which is a matter of safety, and it sets the smoothing, which is a matter of
  the answer. With option 2 the cap can be raised for safety without moving
  the answer by more than what is left.
- It is the published scheme, θ = 0.9, whenever a run's cap is its D. So every
  result so far stands, and a benchmark run at its own depth is run with the
  scheme as its authors state it. Option 1 is not, for any run that is not
  about 10 m of water; this is the weight ruling 2 at the go-ahead put against
  it.
- θ cannot leave its range.

What it costs: D is a second number a run has to give, and it moves the
answer, as the cap does now. It needs a rule so that it is not chosen after a
result. Proposed with it:

- D is given with the run and is part of its identity, as the cap is now
  (D-054). Two runs are compared only at one D.
- The cap is at least D and at most 4 D, so θ stays between 0.9 and 0.95: the
  range in which runs have been shown to hold (experiment 011's run at
  θ = 0.95; the two runs below at 0.921 and 0.918). A wider margin needs its
  own run first.
- For the benchmark, the rule for D is in experiment 012, point 7.

### 3. Evidence: two runs in Node, by the tool

Rules fixed before the runs, at the go-ahead (rulings 3 to 7): reading b
referred to 10 m, so θ = 0.9209 at a 16 m cap and 0.9184 at 15 m; the edge
relaxes at the same rate per second, 0.1617 and 0.1665 a step; the amended
scheme (amendment 1) on the engine's domain, by experiment 011's runner; the
old inflow stretch; a fresh base at the 10 m cap from the same commit. Each
run printed its options and its limit of 100 minutes first; none failed and
none reached its limit. All three were made by Node 24.18.0 from commit
`e2e68e3`, with a clean tree, as their result files record.

**The 3,200 m³/s run at a 16 m cap against the same run at 10 m** (measured;
`results/compare-cap16-against-base.json`). By B.3's rule: cells whose largest
depths differ by more than 5 cm, over cells with 10 cm or more in either run,
blocked cells out. No pass or fail.

| | The base: 10 m cap, θ = 0.9 | 16 m cap, θ = 0.9209 |
|---|---|---|
| Time step; steps to 3,000 s | 0.0706746 s; 42,449 | 0.0558732 s; 53,694 |
| Edge relaxation a step | 0.2 | 0.1617 |
| Failure | none | none |
| Largest depth over the run | 9.25 m | 9.28 m |
| Deepest cell at 3,000 s | 8.73 m, at the inflow | 8.75 m, at the inflow |
| Depth along the channel's bed at the end: median (smallest to largest) | 7.96 m (7.35 to 8.34) | 7.97 m (7.37 to 8.36) |
| Cells with 10 cm or more at 3,000 s; against a building | 164,762; 12,215 | 167,365; 12,814 |
| Cells that reached 10 cm at some time | 193,862 | 196,700 |
| Stored at 3,000 s | 382,293 m³ | 384,416 m³ |
| The clamp; balance less the clamp | 0 m³; 0 m³ | 0 m³; 0 m³ |
| Largest change of depth over the last 100 s | 0.53 m | 0.20 m |
| Faces the donor limit cut, a simulated second | 4,009 | 4,911 |
| Cells whose outgoing faces were scaled, a simulated second | 1,833 | 1,034 |

| The 16 m run against the base | Value |
|---|---|
| Cells where the two largest depths differ by more than 5 cm | 5,285 |
| Cells with 10 cm or more in either run | 197,551 |
| **Share** | **2.7 %** |
| The same with a 1 cm denominator | 5,285 of 237,429: 2.2 % |
| Cells that differ by more than 1, 2, 5, 10, 20, 50, 100 cm | 132,504; 22,590; 5,285; 1,664; 418; 39; 0 |
| Which way, over 5 cm | the 16 m run is the deeper in 3,389 and the shallower in 1,896 |
| Inside the channel; outside it | 116; 5,169 |
| Among cells against a building | 437 of 16,236 with 10 cm or more; largest 0.24 m |
| The largest difference, and where | 0.77 m, at grid row 87, column 377: a spot the base floods and the 16 m run does not. It is the cell where experiment 011's half-step run with θ = 0.95 differed most, by the same amount |
| Over the wet cells: median size of the difference; mean of this run less the base | 1.2 cm; +1.2 cm |
| At the end: share of wet cells that differ by more than 5 cm | 3.6 % |
| At the end, where both are wet: this run less the base, median | +1.4 cm |
| Along the channel's bed at the end: this run less the base, median | +1.5 cm |

So a cap raised from 10 to 16 m, with the mixing a second kept, still changes
2.7 % of the wet cells by more than 5 cm, and the water stands 1.2 to 1.5 cm
higher. Beside it (measured in experiment 011): a step halved with the mixing
kept, 6.3 % and 3.5 cm; a step halved with θ kept, 54.4 % and 7 cm. The step
here is 0.79 of the base's, where there it was 0.5. What is left has the same
sign as before: the smaller step is the deeper.

**The fresh base against the base kept on 14 November** (one line, as ruled):
they are not the same to the last bit. 392 cells differ in their largest
depth, by 0.0006 mm at most, and 3,063 cells at the end, by 0.011 mm at most;
no cell differs by a centimetre. The fresh base is equal in every kept value to
experiment 011's repeat of 17 November. This is taken up in ADR-006 amendment
3 and in experiment 013.

**The 5,000 m³/s run at its 15 m cap with θ = 0.9184, to 3,000 simulated
seconds: it holds** (measured; `results/run-b-q5000-cap15.json`).

| Item | Value |
|---|---|
| Time step; steps | 0.0577056 s; 51,989 |
| Failure; stopped at its limit | none: finite, and under its cap throughout; no (1,506 s of wall time) |
| Largest depth over the run | 10.81 m, under the 15 m cap |
| Deepest cell at 3,000 s | 10.30 m, at the inflow |
| Largest change of depth over the last 100 s | 0.03 m |
| Cells with 10 cm or more at 3,000 s; against a building | 398,159; 34,480 |
| In; stored; out | 14,700,280 m³; 715,159 m³; 13,985,122 m³ |
| The clamp; balance less the clamp | 0 m³; 0 m³ |
| Faces the donor limit cut; cells scaled, a simulated second | 1,508; 899 |

It is not compared number for number with this ADR's run of 5,000 m³/s under
"The remedy", and cannot be: that run was the scheme before amendment 1, on
experiment 009's own domain with blocked cells from the mask, with θ = 0.9 and
an edge relaxation of 0.2, to 6,000 s. Both hold; that is all the two have in
common. For the record that run reached 10.91 m and stored 717,964 m³ at
6,000 s.

What the two runs show, and what they do not: with reading b referred to 10 m,
a run holds at θ = 0.921 on the 3,200 m³/s flood and at θ = 0.918 on the
5,000 m³/s flood, each for 3,000 s on one site. They do not show a cap of 32 m,
a θ over 0.95, another site, or the GPU.

### 4. What it does not remove

The stabiliser is not the only number of the scheme that is stated per step.
These stay per step under this amendment:

| Number | As stated | What it does when the step changes |
|---|---|---|
| The donor limit (section 4) | a face takes at most what its donor holds in one step, \|q\| ≤ h Δx/Δt | a smaller step lets a face carry more a second. Measured: 4,009 faces cut a simulated second at the full step, 7,406 at half the step with θ = 0.95 (experiment 011), 4,911 at 0.79 of the step (above) |
| The cell limit (amendment 1) | a cell's outgoing faces together take at most what it holds in one step | measured: 1,834 cells scaled a simulated second at the full step, 459 at half, 1,034 at 0.79 |
| The edge relaxation (section 5) | a fifth of the way to critical flow each step | as stated it is a rate per step. In the comparisons of experiments 011 and 013 it was kept per second by hand: 1 − 0.8^(Δt/Δt_ref), which gives 0.1056 at half the step, 0.1617 at a 16 m cap and 0.1665 at 15 m. The engine has 0.2 a step whatever the cap. If this amendment is accepted it should be stated in the same way as θ, or the cap moves the outflow too |
| The unit of a source (section 7) | one unit in the last place of Float32 at the depth cap | a cap of 16 m or more doubles the unit; it changes how finely rain is released, not how much |
| The interval of the outflow sums and of the guard (section 9) | 1,024 steps | bookkeeping only: the sums are exact over any interval |

What is left with the mixing a second made equal (measured): 6.3 % of wet
cells over 5 cm and 3.5 cm at the median for a step halved (experiment 011);
2.7 % and 1.2 cm for a step at 0.79 (above). Whether the two limits make it, or
the discretisation in time itself does, is not known. By D-057 it is a declared
limit and was not looked for.

### 5. What it changes for the lines of D-044

| Option | The WebGPU line, 1 m cells, 10 m cap | The WebGL 2 line, 2 m cells, 10 m cap |
|---|---|---|
| 1, reading b | nothing: θ = 0.9 | nothing: θ = 0.9 |
| 2, reading b | nothing, with D = 10 m in the run file | nothing, with D = 10 m |
| 3 | nothing | nothing |
| Reading a, any option | nothing | **the scheme changes: θ = 0.95.** The speed does not: θ is one number in the discharge pass. The result of the 2 m runs, and experiment 008's comparison of 2 m with 1 m cells, would no longer be of the scheme |
| Reading c, any option | nothing | **the scheme changes: θ = 0.8** |

Under any option and reading the time step, the passes a step and the steps a
frame are unchanged, so the speeds measured for D-044 stand. θ becomes a number
given to the pass instead of a constant in it: no cost that could be measured
(reasoned). A run at another cap than 10 m has another time step and so another
number of steps a frame for the same line, as now.

### Consequences, if accepted

- `FloodInputs` gets the depth the stabiliser is referred to (option 2), or
  nothing (option 1); θ is computed once a run, in the layout, and given to the
  reference and to the discharge pass.
- The edge relaxation is stated per second in the same way.
- Section 9's table gets: θ₀ = 0.9 at the reference depth; the rule; the bound
  on the cap.
- The reference solver's tests get a case: the same run at two caps differs by
  less than the same run at two caps with θ fixed.
- Rungs 1 to 4 are run again if any of their cases has a cap that is not its
  reference depth; with D equal to the cap in each they are unchanged.
- **To change in `docs/ARCHITECTURE.md` if this is accepted** (direction's
  file): section 7.1, the paragraph "The scheme's own numbers move the answer":
  the cap is no longer part of a run's identity under options 1 and 2; D is,
  under option 2.

### As built (2026-11-18, step 3 session 5, task A)

- `FloodInputs` has `stabiliserDepth`, D, beside `depthCap`. A run whose cap is
  under D or over 4 D is refused when its layout is made.
- `stabiliserFor(D, cap)` in `modules/flood/scheme.ts` gives the two numbers
  once a run, with s = √(D / cap) = Δt / Δt at D:

  ```text
  θ          = 1 − (1 − θ₀) s
  edge relax = 1 − (1 − 0.2)^s          the same share of the way to critical flow per second
  ```

  **When s is exactly 1 the scheme's own numbers, 0.9 and 0.2, are returned as
  they are and not recomputed.** That is how the rule is written so that a run
  at cap = D is equal to the last bit to the same run before the amendment:
  1 − (1 − 0.2) is 0.19999999999999996 in Float64, not 0.2.
- The reference takes θ and the edge's rate from it; the GPU's discharge pass
  takes them as three uniforms (θ, (1 − θ)/2, the edge's rate) where it had
  constants. The time step, the unit of a source and the guard still follow the
  cap.
- θ₀ is a creation option of the reference solver only, 0.9 unless given, for
  the benchmark's reading of sensitivity (D-057). It is not a run input and the
  GPU solver has no such option. A result made with another θ₀ says so.
- The viewer's URL takes `stabiliserdepth`; without it D is the cap, which is
  every run so far. The run file of the second site says D = 10 m.

Measured, in `experiments/014-benchmark/`:

| Check | Result |
|---|---|
| B.3's run cut to 300 s (4,245 steps) on the reference, before the amendment (commit `5b1e988`) and after (commit `2020472`), both from a clean tree on Node 24.18.0 | the four Float64 files (largest depth, depth and both discharges at the end) have the same SHA-256: equal to the last bit |
| A small flood at caps of 1 m and 4 m (a step halved), the mean difference of the largest depth of a cell from the 1 m run | 0.97 mm with the rule (D = 1 m at both); 5.27 mm with θ fixed (D equal to each cap): a unit test of `modules/flood` |
| Rungs 1 to 3 on the reference | the verdicts and the numbers of experiment 011, except rung 2's relative error, 8.3 × 10⁻¹⁶ where it was 1.2 × 10⁻¹⁵: experiment 011's ladder was made on 14 November by a Node that was not recorded (ADR-006 amendment 3) |
| Rungs 1 to 4 on both backends, hidden page, 254 s | rungs 1, 2 and 4 pass as before; rung 3 flowing south fails its steadiness test with the same numbers as before (5 and 4.25 units against 4). **Rung 3 flowing east now passes** on both backends (3.5 and 2.25 units; it failed in experiment 011 with 5 to 6.5). The two backends now agree to the last bit on rung 4, where they were 0.0035 mm apart |

The last row is not the verdict of experiment 011, and it was not looked for.
What changed in the passes is that three numbers are uniforms where they were
constants written into the shader, with the same Float32 values. That a shader
compiler then orders the arithmetic of a face differently is reasoned, not
shown; the reference, which has no such freedom, is equal to the last bit.
Rung 3's failure on the GPU stays a known limit (D-053): it is of 2 to 3 µm,
and which way it falls for one direction is now seen to depend on how the
shader is compiled.

## Amendment 3 (2026-11-18, step 3 session 5): a source inside the grid

- **Status:** Accepted, 2026-11-18, by direction (D-062), as built. It was
  proposed and built in step 3 session 5 (task B; D-061), and test 5 of the
  benchmark was run with it; that test's verdict therefore stands.

**Ruling by direction (D-062; the brief of step 3 session 6).**

- The amendment is accepted as built.
- Four inflows and sources in a run, together, is a declared limit.
- The refusal of a source's point on a blocked cell is right, where an edge
  inflow leaves a blocked cell of its stretch out.

The text below is kept as it was proposed. Every number is labelled measured or
reasoned.

### Why

Section 5 gives water one way in besides rain: an inflow on a stretch of the
grid's edge. Test 5 of the Environment Agency's benchmark lets its water in
along a line of cells inside the modelled area, and test 8A at one point
(experiment 012, point 5). An edge inflow cannot stand in for either: the cells
are not on an edge.

### The rule

A run may give sources. A source is a list of points in frame coordinates and
a table of discharge over time, in cubic metres per second:

- Each point names the cell that holds it (section 3.1 of the architecture: a
  cell owns its west and north edges).
- The discharge is spread evenly over the source's cells and released as an
  edge inflow is (section 7): read at the middle of the step, added up in
  Float64, and given to each cell as whole units of depth that Float32 can add.
  What is not yet a whole unit is kept for the next step.
- **Refused when the layout is made:** a point outside the grid; a point on a
  blocked cell; two points of one run in one cell; a cell that an edge inflow
  feeds as well. An edge inflow leaves out the blocked cells of its stretch,
  because a stretch is given by its ends; a source names its cells one by one,
  so a blocked one is a mistake of the run and not a detail of the edge.
- A source's volume is counted with the inflow in the volume balance.

Nothing else of the scheme changes: a source cell is an ordinary cell whose
depth gets one more term, the same term an inflow cell gets.

### How it is built, and what it costs in the passes

A cell of an edge inflow already carries the number of its segment, 1 to 4, in
the layout's codes, and the depth pass adds to a cell the amount of the step
that belongs to its number. A source takes the next free number, and its cells
carry it.

| Item | Cost |
|---|---|
| Passes a step | none added: three, as amendment 1 left them |
| Textures, targets, texture reads in a pass | none added: the code is read with the bed, as before |
| Uniforms | none added: the four amounts of a step |
| Arithmetic in the depth pass | none added: the choice among four amounts by the cell's code was there |
| In JavaScript, a step | one table read and one release for each source, as for each inflow segment |
| GPU memory | none |

(Reasoned from the code; nothing was timed, since no pass changed.)

**The limit that comes with it:** edge inflow segments and sources share the
four numbers, so a run has four of them in all (`MAX_INFLOWS`). The benchmark
needs one. More would take a wider choice in the depth pass, or a texture of
amounts, and is not built.

### What it does not do

- It is not rain with a point source at once in a new way: test 8A already
  fits, rain being its own term.
- Nothing is said of a sink. A table holds no negative value.
- A source that releases a great depth in one step is not softened. In test 5
  the source gives each of its nine cells 0.47 m a step at the peak
  (reasoned: 3,000 m³/s over nine cells of 50 m at a step of 3.53 s).
  The donor limit and the cell limit act on what leaves a cell, as anywhere.

### Tests

In `modules/flood/flood.test.ts`, on the reference: the water that enters is
the table's integral, to within one unit of release a cell, and all of it is
stored in a closed basin; each refusal above. On the GPU, on the page of
experiment 014: the same closed basin against the reference, by the volume and
by the depth. The numbers are in `experiments/014-benchmark/REPORT.md`.

### Consequences, if accepted

- `FloodInputs` has an optional list `sources`.
- **To change in `docs/ARCHITECTURE.md`** (direction's file): section 7.1's
  table, the row "Inflow"; section 7.2, "Boundaries are a list of segments":
  water also enters at sources inside the grid.
- Open question 25 loses one item.

## Amendment 4 (2026-11-18, step 3 session 6): the friction term with the discharge in two dimensions

- **Status:** Accepted, 2026-11-18, by direction (D-064), and built in the
  same session after the ruling (task D.1; "As built" at the end of this
  amendment). It was proposed, not built, at the session's stop (task C;
  D-063).

**Ruling by direction (D-064; the rulings at the stop of step 3 session 6).**

- The amendment is accepted and built. It is a form the literature gives and
  it corrects a fault the diagnosis shows at work; it is not taken because it
  brings a number inside a range.
- θ₀ = 0.9, where the published runs have no stabiliser, is a declared
  difference from the published solver. It is not changed. Whether the engine
  still needs its stabiliser is open question 29.
- Rungs 1 to 4, rung 5 and the lines of D-044 are run again. The second
  site's earlier flood results are of the old friction term; the channel's
  overtopping is measured again (open question 21).

The text below is kept as it was proposed. Every number is labelled measured or reasoned. "Measured" means in Node, in
Float64, by experiment 015's copy of the reference's step, which is equal to
the reference to the last bit with its switches at their defaults. The runs
are diagnostics and judged nothing; they are in
`experiments/015-lower-than-its-family/`.

### Why

Rung 5 is not passed (D-062): on the benchmark's test 4 the engine's depths
on the axis are 5 to 6 % under both published solvers, and in test 5 its
levels are 0.15 to 0.26 m under the published solver of its own family.
Experiment 015 looked for the cause by a fixed list, one change at a time.

Section 2 takes the friction of a face from the face's own old discharge.
A flow that runs across the grid is carried by two components, and each face
then feels only its own: the resistance is that of a flow 1/√2 as fast when
the flow runs along a diagonal (reasoned). So water spreads too far along the
diagonals of the grid and too little along its axes. Measured on test 4 at
3 h: the engine's front reaches 935 m along the axis and 1,039 m along the
diagonals with the same 177,000 m³ on the grid, where LISFLOOD-FP 8.0's local
inertial solver reaches 970 m and 962 m.

### The rule

In section 2, one term changes: the size of the discharge in the friction.

```text
q'  = ( q* − g h_f Δt (η₂ − η₁)/Δx ) / ( 1 + g Δt n² |Q| / h_f^(7/3) )

|Q| = √( q² + p² )
p   = the mean of the old discharge of the other component on the four faces
      that touch the two cells of this face and are normal to it

for the west face of cell (i, j):   p = ( qy(i−1, j) + qy(i, j) + qy(i−1, j+1) + qy(i, j+1) ) / 4
for the north face of cell (i, j):  p = ( qx(i, j−1) + qx(i+1, j−1) + qx(i, j) + qx(i+1, j) ) / 4
```

q is the face's own old discharge, as now; q* and everything else of
section 2 are unchanged, and so are the donor limit, the cell limit, the
edges and the time step. A face of p's four that is an edge face or a face of
the ring counts with the discharge it has, which is zero on a closed edge.
A free outflow face keeps its own rule.

**Sources, read:**

- Courty, Pedrozo-Acuña and Bates (2017), "Itzï (version 17.1): an
  open-source, distributed GIS model for dynamic flood simulation", Geosci.
  Model Dev. 10, 1835 to 1847, doi:10.5194/gmd-10-1835-2017, CC BY 3.0:
  equation 6 (page 1838) is the size of the discharge vector at a face, which
  the paper credits to de Almeida and Bates (2013), and equation 7 the mean
  of the four neighbouring faces; its equation 2 is the θ-weighted update of
  this ADR's section 2, with θ = 0.9 proposed.
- LISFLOOD-FP 8.0's source (GPL-2.0, doi:10.5281/zenodo.4073011):
  `fp_acc.cpp`, lines 41 to 48 and 76, and 124 to 131 and 158. On by default
  (`lisflood.cpp` line 181); the keyword `1Dfriction` turns it off (user
  manual, page 19). In the program since release 5.5 of 27 June 2012
  (`VersionHistory.h`).
- Néelz and Pender (2013), printed page 50: LISFLOOD-FP's own note on test 4,
  that an earlier version showed a preference for diagonal flow and that a
  two-dimensional treatment of friction removed it at no added cost.
- **Not read:** de Almeida and Bates (2013), Water Resour. Res. 49, 4833,
  doi:10.1002/wrcr.20366, where the first source says the form comes from;
  its publisher returns 403.

No number is added to the scheme, and none is fitted to a benchmark value.

### Evidence

All measured; the tables are in experiment 015's report.

| Test | The engine as it is | With this rule and nothing else changed |
|---|---|---|
| 4: depth at 3.0 h less LISFLOOD-FP's `acc`, points 1 to 6 | −17.2, −14.8, −12.5, −11.4, −10.6, −0.3 mm | **+0.5, +0.2, +0.1, 0.0, 0.0, +0.7 mm** |
| 4: first water less `acc` | +59, 0, +60, +120, +119, −299 s | −1, −60, 0, 0, 0, 0 s |
| 4: the area wet in both over the area wet in either, against `acc`, at 3 h | 0.924 | 0.999 |
| 4: the front's reach at 3 h, axis; diagonals (`acc`: 970 m; 962 m) | 935 m; 1,039 m | 970 m; 962 m |
| 5: peak level less `acc`, points 1 to 7, on Zenodo's bed as far as its results fix it | −0.123, −0.144, −0.078, +0.056, −0.003, −0.115, −0.123 m | +0.040, +0.033, +0.040, +0.073, −0.015, +0.021, +0.038 m |
| 5: the same on the lab's own bed | −0.194, −0.203, −0.152, −0.194, −0.260, −0.178, −0.201 m | −0.038, −0.029, −0.040, −0.177, −0.272, −0.041, −0.042 m |

Every other candidate of the list moved a depth of test 4 by under 0.5 mm.
With this rule, no stabiliser, and the published runs' other settings, the
copy of the engine's step gives `acc`'s depths to 0.1 mm in test 4 and its
peak levels to the millimetre in test 5: nothing is left unexplained.

### What it does not remove

- **Test 5 on the lab's own bed.** About half of test 5's difference is the
  published run's bed, which its archive does not give: points 4 and 5 stay
  0.18 and 0.27 m under `acc` with this rule (the last row above).
- **The stabiliser.** The published runs have none; the engine keeps
  θ₀ = 0.9. With this rule the engine stands 0.02 to 0.07 m over `acc` in
  test 5 on a like-for-like bed, and its water arrives about 100 s later.
  θ₀ is not proposed for change (D-057).
- `acc` is a solver, not a measurement. The rule is proposed because the
  literature gives it and the engine's present form has a known fault that
  the diagnosis shows at work, not because it brings a number inside a range.

### What it costs in passes and reads

Reasoned from `modules/flood/gpu-scheme.ts`; nothing was built or timed.

| Item | Cost |
|---|---|
| Passes a step | none added: three |
| Textures, targets, uniforms | none added |
| Reads of the discharge in the discharge pass | **two more: seven where it has five.** The pass reads the discharge at the cell and its four neighbours, each read giving both components. The west face needs qy at (i−1, j+1) and the north face qx at (i+1, j−1); the other six values of the two means are in reads the pass already makes |
| Arithmetic in the discharge pass | a face: three additions, two multiplications and a square root in place of an absolute value |
| The dry cell's early-out, the scaling pass, the depth pass, the guard | unchanged |
| The reference | the same two reads and the same arithmetic |

### What it would change for rungs 1 to 4 and for the lines of D-044

| | Expected | Measured or reasoned |
|---|---|---|
| Rung 1, a lake at rest | nothing: every discharge is zero | reasoned |
| Rung 2, mass in a closed basin | the balance is the scheme's and does not depend on the friction's form; the numbers will move in their last places | reasoned |
| Rung 3, uniform flow in a channel along a grid axis | p is zero in the uniform reach, so the depth is Manning's as now. √(q²) is \|q\| exactly in Float64; on the GPU it may differ in the last place, and the steadiness test, which fails flowing south by one unit, has to be run again | reasoned |
| Rung 4, the GPU against the reference | to be run again: the pass changes | |
| Rung 5 | to be run again against the same yardstick, with test 5 by level (D-063) | |
| The lines of D-044 | **to be measured again on the visible page:** the discharge pass does two reads in seven more, and the WebGPU line at 1 m is held with room that was never measured (architecture, section 13) | reasoned |
| Every earlier flood result of the second site | moves: a flow across the grid meets more resistance, so it is slower and deeper. By how much is not measured | reasoned |

### Consequences, if accepted

- Section 2's last sentence, "the friction term uses the face's own old
  discharge, as in Bates et al. 2010", is replaced by the rule above.
- **To change in `docs/ARCHITECTURE.md`** (direction's file): the update
  written in section 7.1, and its table.
- Open question 27 is answered: the engine's present form is the one that
  prefers the diagonals; the published runs do not use it.
- After it is built: rungs 1 to 4 on the reference and both backends, rung 5
  on the reference with θ₀ = 0.95 beside it, both backends against the
  reference, and the visible page (the brief's tasks D and E).

### As built (2026-11-19, step 3 session 6, task D.1)

- `modules/flood/reference.ts`: an inner face takes `across`, the mean of the
  other component's old discharge on the four faces round it, summed in the
  order written in the rule above, and its friction uses √(q² + across²).
- `modules/flood/gpu-scheme.ts`: the discharge pass reads the discharge of the
  cell, of its four neighbours and of the cells to the south-west and the
  north-east, seven reads, each once; the two means are summed in the
  reference's order. No pass, target or uniform is added.
- Nothing else of the scheme changed: the donor limit, the cell limit, the
  edges, the stabiliser, the time step, the sources.
- Measured in Node: the reference as built is equal to the last bit to the
  diagnostic's candidate d of experiment 015 on the benchmark's tests 4 and 5
  (301 and 1,081 comparisons of the whole state; the copy's switches at their
  defaults with the planar friction). So the numbers under "Evidence" above
  are the built engine's.
- The ladder, rung 5 and the lines of D-044 with it are in
  `experiments/016-amended-friction/`.

