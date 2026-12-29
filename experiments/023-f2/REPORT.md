# Experiment 023: Feasibility point F2, the whole on a visible page

- **Date:** 2026-11-24
- **Plan step:** feasibility point F2 (`docs/steps/f2-the-whole.md`, sha256
  `2560088d…cab69`; D-077 to D-083).
- **Question:** does the engine, as a person meets it today, hold in one frame
  what feasibility point FV held in a throwaway (the accepted look with the
  flood at 1 m cells and 60 times real time), now with the flood's results
  kept for every feature, the roads drawn, and a second simulation following
  the first?
- **Success gate:** the brief's five items (below, under Conclusion). The
  yardstick is D-083's, written before any measurement and copied here.

## The yardstick (D-083)

**The frame of every case:** the second site, WebGPU, the page visible, the
canvas of D-070 (1280 by 720 CSS pixels at pixel ratio 2), R with W2, the
person's run file warmed to 3,000 s.

| Case | What it is | Its part |
|---|---|---|
| P | One flood at 15 steps a frame, results kept and read, lines, the traffic following, the owner's water (the second form without its marks) | **judged** |
| L | P at 8 steps a frame | judged only if P is not |
| B | P without results, lines and traffic (`arrival=off`, `lines=off`, `traffic=off`) | measured: P less B is what the engine added since FV |
| W1 | P in the water's first form | measured: P less W1 is what the owner's water costs |
| S | P with the scenario loaded, so that a second flood and its traffic step too: the page as a person opens it | measured: S less P is what a comparison costs |

**Block 1, the cap off:** the five cases, two rounds, interleaved in the order
P, L, B, W1, S, ten minutes at most. A case is over the line when its median is
over 16.0 ms in both rounds. **Block 2:** one judged run by D-047 (the display
interval measured, three minutes of rest, three minutes along experiment 018's
orbit with the cap on, judged by `bench/clean-run.mjs`), of P unless P is over
the line, then of L unless L is, then none. **Green:** P's judged run is clean
at 60 times real time or more. **Amber:** P is over the line or not clean, and
L's judged run is clean. **Red:** neither. Load, one-sided: block 1 starts
under a 1-minute load of 2.0; a run begun over 4.0 is under load, where a pass
stands and a fail is not settled. Nothing tuned, added or run a third time
after a number.

## Setup

- **Data:** `data/processed/paiporta-pilot/`, the run file
  `data/runs/paiporta-pilot/ravine-3200.json`, the scenario
  `data/scenarios/paiporta-pilot/street-barrier.json`.
- **Device and versions (measured, from the result files):** Apple M4, macOS
  (Darwin 27.2.0); Chrome for Testing 157.0.8103.38, WebGPU; three r187;
  Node 24.18.0. The canvas drawn at 2560 by 1440 in every run.
- **How it was run:** `node bench/frame.mjs --cases experiments/023-f2/cases/f2.json
  --results experiments/023-f2/results --name block1 --visible --start-under 2.0 --wait 5`,
  then `… --name block2 --judged p --visible --cap on`, both at commit
  `aff0fef`; the verdict by `node experiments/023-f2/readings.mjs --block1
  … --judged … --out results/readings.json`. The machine's state was read with
  experiment 018's `machine_state.mjs` before each visible block and attached
  to its file.
- **Task A:** direction's files committed as they are (`5c09298`). The viewer
  opens in the owner's water (`787b658`): `water` defaults to `second` and
  `waterwithout` to `marks`; `waterwithout=none` draws every part; the first
  form stays on the screen. Experiment 022's check, run on the new default on
  both backends (`results/check-*-f2-default.json`): the page opened in the
  second form without its marks; under L0 and under L4, R and R with W2 in
  both forms, every pick and the flood's depth, largest depth and arrival after
  3,000 steps are identical to the bit, and equal experiment 022's records.
- **Task B** (`aff0fef`): the cases file; the judged run in `bench/frame.mjs`
  (`--judged`), with `recordAlong` in the viewer's self-test for the orbit;
  `readings.mjs` with 14 tests on made-up files. The rehearsal of both blocks on
  the hidden page through the visible path took 286 s and 216 s (the second
  with a rest of 10 s); it judged nothing and its numbers are not set beside
  the visible ones.

## The machine (measured)

| | Block 1 | Block 2 |
|---|---|---|
| Started | 16:42 UTC, after 30 s of waiting for the load | 16:48 UTC |
| 1-minute load at the start of the block | 1.98 (2.52 when read before the wait) | 2.84 |
| Virtual machines | two, running 2 days 9 h and 10 h, 6.9 % and 0.3 % of a CPU | the same, 5.7 % and 0.5 % |
| Media playing | no | no |
| Display | kept awake by `caffeinate -d`; screen unlocked; page visible in every run | the same |
| Visible page used | 291 s | 384 s |

The session used 11.3 of its 20 visible minutes and 10.1 of its 30 hidden.

## Block 1, the cap off (measured)

| Case | Round | Median ms | Mean ms | Longest ms | Times real time | Load before (1 min) |
|---|---|---|---|---|---|---|
| P | 1 | 11.90 | 11.91 | 230.1 | 89.2 | 1.98 |
| L | 1 | 9.10 | 9.52 | 311.8 | 59.7 | 2.36 |
| B | 1 | 10.70 | 10.72 | 13.2 | 99.4 | 2.15 |
| W1 | 1 | 12.80 | 12.74 | 250.6 | 83.4 | 2.75 |
| S | 1 | 17.40 | 18.00 | 109.3 | 59.4 | 2.69 |
| P | 2 | 12.50 | 13.38 | 256.9 | 79.7 | 2.80 |
| L | 2 | 10.00 | 11.19 | 331.5 | 50.8 | 4.23 (under load) |
| B | 2 | 12.80 | 12.83 | 16.2 | 83.2 | 3.67 |
| W1 | 2 | 14.55 | 15.01 | 288.3 | 71.2 | 3.55 |
| S | 2 | 18.90 | 19.88 | 124.5 | 53.9 | 3.98 |

Over the line, by the script: P no, L no, B no, W1 no, **S yes** (neither of
its rounds under load). So block 2 judges P.

## The judged run of P (measured)

The display interval: 16.700 ms (median of 301 frames over 5 s, L0, the flood
still). Three minutes of rest. Then three minutes along experiment 018's orbit
in R with W2 and the owner's water, the flood at 15 steps a frame:

| Measurement | Value |
|---|---|
| Median interval | 16.700 ms: the display interval |
| Frames longer than 1.5 medians | 8 of 10,790; 10 allowed |
| Longest frame | 83.2 ms (the first); the other seven 31.7 to 35.1 ms |
| Times real time | 63.54 (11,438.7 simulated seconds, from 3,001 s to 14,440 s, in 180.0 s) |
| Load before the run (1 min) | 1.50; 2.60 before the rest: not under load |
| **Clean (D-047)** | **yes** |

## Verdict, as the script gives it

**Green: P's judged run is clean, at 60 times real time or more. The engine as
a person meets it holds FV's frame with everything added since.**

Nothing is left not settled. L's judged run was not called for and not made.
The script also prints the yardstick's fixed reading for S: *S is over the line
and P is not: the viewer will stop stepping the scenario's flood until a
person turns the scenario on, a change of the app's default in a later
session. It does not change the verdict.*

## The three differences, inside block 1 (measured; no verdict drawn)

Medians, round by round, with the mean over the two rounds:

| Difference | Round 1 | Round 2 | Over the rounds | Means over the rounds |
|---|---|---|---|---|
| P less B: what the engine added since FV | +1.20 ms | −0.30 ms | +0.45 ms | +0.87 ms |
| P less W1: what the owner's water costs | −0.90 ms | −2.05 ms | −1.48 ms | −1.23 ms |
| S less P: what a comparison costs | +5.50 ms | +6.40 ms | +5.95 ms | +6.29 ms |

The load rose from 1.98 to 4.23 during the block and every case was slower in
its second round, by 0.6 to 2.1 ms (measured); P runs first in each round, so
each difference also carries its place in the order. The owner's water did not
cost more than the first form in either round.

## What else was seen (measured, and reasoned where said)

- **Single long frames with the cap off.** Every case that reads results (P,
  L, W1, S) had at least one frame of 109 to 332 ms in its six seconds; B had
  none over 16.2 ms. The judged run with the cap on had none over 83.2 ms. On
  the hidden page the judged run's rehearsal had one of about 250 ms every
  2 s, and the visible run did not. Reasoned, not measured: a read of the
  results (at most once a second) waits for the GPU's work, which is deep when
  the cap is off and on a hidden page's timer. The medians of the line are not
  moved by it.

## Conclusion

- **Passed** on the five items of the gate:
  1. The viewer opens in the owner's water; picks and fields identical under
     it on both backends.
  2. Block 1 and the judged run made by the yardstick, the load recorded
     before every run.
  3. The verdict stated by the script in the yardstick's words: green; nothing
     not settled.
  4. `npm run check` passes (362 tests); `git diff 5c09298 -- kernel/` is
     empty.
  5. This report; the papers drafted apart, for direction's review.
- **What we learned:** the engine's default page with one flood, results kept,
  lines and the traffic holds the display rate at 63.54 times real time on a
  visible page, as FV's throwaway held 63.61. The page a person opens, with the
  scenario's flood stepping too, does not hold it (S over the line).
- **Task D:** the viewer was left open for the owner at the second site, in
  the default look; his word goes to direction. The dev server runs until he
  says.

### Defaults taken

1. The owner's water: `waterwithout` defaults to `marks`, and `none` draws
   every part; a driver's `chooseWater(id)` without a list keeps the parts left
   out as they are, as a person's choice does.
2. Experiment 022's check records the water the page opened in and the parts
   left out (two fields added to its driver; nothing it compares changed).
3. The cases: 3 s left out and 6 s recorded, as experiment 022's rehearsal and
   experiments 018, 020 and 021; P's query names `water=second` and
   `waterwithout=marks`, the same as the default.
4. The judged run as experiment 018 made it: the display interval over 5 s in
   L0 with the flood still, at the orbit's start; the orbit's centre in 018's
   box (the terrain's lowest point to the highest drawn solid); no frame left
   out at the start of the run.
5. "The load before" the judged run is read right before its three minutes,
   after the rest (1.50); before the rest it was 2.60. Under 4.0 either way.
6. A case over the line in both rounds with a round under load would be "not
   settled", and block 2 of P. It did not arise.
7. A visible block holds `caffeinate -d`, as experiment 018's did.
8. The script's own check that it judges as the driver did compared the median
   to the last bit; the driver keeps intervals to the microsecond, so after
   block 2 it compares at that precision. Every judged field was the same
   before and after: clean, 8 long frames of 10, the worst under 100 ms.

## Questions for direction

1. S is over the line and P is not. By the yardstick, the viewer stops stepping
   the scenario's flood until a person turns the scenario on, in a later
   session. Which session takes it?
2. The single long frames of the cases that read results, seen with the cap off
   on both pages and every 2 s in the hidden rehearsal of the judged run, did
   not appear in the judged run. Is the read's wait to be looked at, or left as
   a property of the cap-off method?
3. D-083 asks the owner's word on going on with the frame's verdict. It is
   direction's to ask.
