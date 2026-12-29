// Copied from apps/viewer/src/pace.ts as it is (ADR-015: the frozen viewer is not
// shared; sharing the two is a later tidying). Only this line is new.
//
// The pace of the shared clock (the brief of the session before F2, ruling 6;
// D-081): a person chooses among a few paces, from real time to as fast as it
// goes, and the screen says in plain words how fast the clock runs. The pace
// is the app's: it goes through kernel/sim's pacer as it is (ruling 1).
//
// One clock: with a flood, the pace is the flood's, and the traffic follows the
// flood's simulated time (traffic.ts); with no flood, the pace is the traffic's
// own. A pace changes how many steps a frame takes, never a step: the same step
// of the flood holds the same fields at any pace.
//
// "As fast as it goes" is the most steps a frame may take, in every frame: the
// pacer's fixed count, with the frame then as long as those steps make it. It is
// as fast as the pacer lets the clock go, not a search for the machine's
// largest number.
//
// The defaults are what they were before this session: 60 times real time for
// the flood, with at most 30 steps a frame (flood.ts), and 5 times real time for
// a traffic of its own, with at most 40 (traffic.ts). A driver's pace given by
// the URL (steps, pace, maxsteps, trafficpace) stays, and the choice shows it.

import type { Pace } from '../../../kernel/sim/index';

export type PaceId = 'real' | 'x5' | 'x60' | 'fastest';

export interface ClockPace {
  readonly id: PaceId;
  /** What a person reads in the choice. */
  readonly label: string;
  /** Simulated seconds a second; null: as fast as it goes. */
  readonly ratio: number | null;
}

export const PACES: readonly ClockPace[] = [
  { id: 'real', label: 'Real time', ratio: 1 },
  { id: 'x5', label: '5 times real time', ratio: 5 },
  { id: 'x60', label: '60 times real time', ratio: 60 },
  { id: 'fastest', label: 'As fast as it goes', ratio: null },
];

/** The pacer's pace for a choice: a ratio, or the most steps a frame in every frame. */
export function paceOf(choice: ClockPace, maxStepsPerFrame: number): Pace {
  return choice.ratio === null ? { kind: 'steps', perFrame: maxStepsPerFrame } : { kind: 'ratio', simulatedPerSecond: choice.ratio, maxStepsPerFrame };
}

/** The choice a pace is, or null for a pace a driver set by the URL that is none of them. */
export function choiceOf(pace: Pace, maxStepsPerFrame: number): ClockPace | null {
  for (const choice of PACES) {
    const made = paceOf(choice, maxStepsPerFrame);
    if (made.kind === 'steps' && pace.kind === 'steps' && made.perFrame === pace.perFrame) return choice;
    if (made.kind === 'ratio' && pace.kind === 'ratio' && made.simulatedPerSecond === pace.simulatedPerSecond && made.maxStepsPerFrame === pace.maxStepsPerFrame) return choice;
  }
  return null;
}

const times = (ratio: number): string => (ratio === 1 ? 'real time' : `${ratio.toLocaleString('en-GB', { maximumFractionDigits: 1 })} times real time`);

/** What a second of the screen is in the simulation, in words. */
function aSecondIs(ratio: number, what: string): string {
  if (ratio === 1) return `a second of ${what} every second`;
  if (ratio < 60) return `${ratio.toLocaleString('en-GB', { maximumFractionDigits: 1 })} seconds of ${what} every second`;
  const minutes = ratio / 60;
  return minutes === 1 ? `a minute of ${what} every second` : `${minutes.toLocaleString('en-GB', { maximumFractionDigits: 1 })} minutes of ${what} every second`;
}

/**
 * How fast the clock runs, in plain words: the pace chosen, and the pace
 * measured over the last second when there is one.
 *
 * `what` names what the clock moves ("the flood"), `stepSeconds` is one step's
 * simulated seconds, `measured` the simulated seconds a second over about the
 * last second, null when it is not running.
 */
export function paceWords(pace: Pace, stepSeconds: number, what: string, measured: number | null): string {
  const now = measured === null ? '' : ` Now ${times(Math.round(measured))}.`;
  if (pace.kind === 'steps') {
    return `The clock runs as fast as it goes: ${pace.perFrame} steps of ${what} every frame, ${stepSeconds.toPrecision(2)} s each.${now}`;
  }
  const ratio = pace.simulatedPerSecond;
  return `The clock runs at ${times(ratio)}: ${aSecondIs(ratio, what)}.${now}`;
}
