// The yardstick's readings (readings.mjs) on made-up result files: each branch
// of D-083 as the brief copies it.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readAll } from './readings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const spec = JSON.parse(readFileSync(resolve(HERE, 'cases', 'f2.json'), 'utf8'));

/** A block 1 file: medians[case] = [round 1, round 2]; loads likewise (default 1.5). */
function block1(medians, loads = {}) {
  const runs = [];
  for (let round = 1; round <= 2; round += 1) {
    for (const entry of spec.cases) {
      const median = medians[entry.name]?.[round - 1];
      if (median === undefined) continue;
      runs.push({
        name: entry.name,
        round,
        frames: { median, mean: median + 0.5, count: 400 },
        flood: { timesRealTime: 60 },
        loadBefore: { loadAverage1m5m15m: [loads[entry.name]?.[round - 1] ?? 1.5, 2, 2] },
        pageVisibility: 'visible',
      });
    }
  }
  return { options: { visible: true, cap: 'off', backend: 'webgpu' }, cases: { ...spec, cases: spec.cases.map((entry) => ({ ...entry })) }, runs, startWait: { under: 2, started: true, waitedSeconds: 0 }, loadAtStart: { loadAverage1m5m15m: [1.5, 2, 2] } };
}

const UNDER = { p: [15, 15.2], l: [12, 12.1], b: [11, 11], w1: [14.8, 15], s: [19, 19.5] };

/** A judged run: `frames` intervals of `interval` ms, `long` of them 40 ms; `simPerFrame` simulated seconds a frame. */
function judged(name, { interval = 16.667, long = 0, simPerFrame = 1.06, load = 1.5 } = {}) {
  const frames = 10800;
  const intervalsMs = Array.from({ length: frames }, (_, k) => (k < long ? 40 : interval));
  const wall = intervalsMs.reduce((sum, value) => sum + value, 0) / 1000;
  return {
    options: { visible: true, cap: 'on', backend: 'webgpu', rest: '180' },
    judged: {
      name,
      complete: true,
      baseline: { displayIntervalMs: 16.667 },
      loadBefore: { loadAverage1m5m15m: [load, 2, 2] },
      loadBeforeRest: { loadAverage1m5m15m: [load, 2, 2] },
      restedSeconds: 180,
      run: {
        intervalsMs,
        flood: { first: { time: 3000, steps: 0 }, last: { time: 3000 + simPerFrame * frames, steps: 15 * frames } },
        judged: { clean: null, longFrames: null, medianMs: null },
        timesRealTime: (simPerFrame * frames) / wall,
      },
    },
  };
}

describe("F2's yardstick, read by the script", () => {
  it('green: P under the line and its judged run clean at 60 times real time or more', () => {
    const r = readAll(block1(UNDER), [judged('p')]);
    expect(r.problems).toEqual([]);
    expect(r.block2Case).toBe('p');
    expect(r.judgedRuns[0].result).toBe('clean');
    expect(r.verdict.colours).toEqual(['green']);
    expect(r.sNote).toMatch(/S is over the line and P is not/);
  });

  it('a clean P under 60 times real time is neither green nor amber by the words: red, with a note', () => {
    const r = readAll(block1(UNDER), [judged('p', { simPerFrame: 0.95 })]);
    expect(r.verdict.colours).toEqual(['red']);
    expect(r.verdict.notes[0]).toMatch(/does not speak to a clean P/);
  });

  it("P's run not clean on a free machine: not settled between amber and red until L's run is made", () => {
    const r = readAll(block1(UNDER), [judged('p', { long: 100 })]);
    expect(r.judgedRuns[0].result).toBe('not clean');
    expect(r.verdict.statement).toBe('Not settled between amber and red.');
    expect(r.verdict.next.join(' ')).toMatch(/L's judged run/);
  });

  it("P's run not clean, L's run clean: amber", () => {
    const r = readAll(block1(UNDER), [judged('p', { long: 100 }), judged('l', { simPerFrame: 0.57 })]);
    expect(r.outOfRule).toEqual([]);
    expect(r.verdict.colours).toEqual(['amber']);
  });

  it("P's run not clean under load: not settled, named with the run that would settle it", () => {
    const r = readAll(block1(UNDER), [judged('p', { long: 100, load: 4.5 }), judged('l', { simPerFrame: 0.57 })]);
    expect(r.judgedRuns[0].result).toBe('not settled');
    expect(r.verdict.statement).toBe('Not settled between green and amber.');
    expect(r.verdict.settle[0]).toMatch(/P's judged run on a free machine/);
  });

  it('a pass under load stands', () => {
    const r = readAll(block1(UNDER), [judged('p', { load: 6 })]);
    expect(r.verdict.colours).toEqual(['green']);
  });

  it('P over the line in both rounds on a free machine: block 2 is of L; L clean gives amber', () => {
    const b = block1({ ...UNDER, p: [16.5, 17] });
    const r = readAll(b, [judged('l', { simPerFrame: 0.57 })]);
    expect(r.block1.cases.p.overTheLine).toBe('yes');
    expect(r.block2Case).toBe('l');
    expect(r.verdict.colours).toEqual(['amber']);
  });

  it('P over in one round only is not over the line', () => {
    const r = readAll(block1({ ...UNDER, p: [16.5, 15.9] }), []);
    expect(r.block1.cases.p.overTheLine).toBe('no');
    expect(r.block2Case).toBe('p');
  });

  it('P over in both rounds with one under load: not settled, and block 2 is of P', () => {
    const r = readAll(block1({ ...UNDER, p: [16.5, 17] }, { p: [1.5, 4.2] }), []);
    expect(r.block1.cases.p.overTheLine).toBe('not settled');
    expect(r.block2Case).toBe('p');
  });

  it('P and L over the line: no run is made, red', () => {
    const r = readAll(block1({ ...UNDER, p: [17, 17], l: [16.2, 16.4] }), []);
    expect(r.block2Case).toBe(null);
    expect(r.verdict.colours).toEqual(['red']);
  });

  it('a case that ran once is read in that round', () => {
    const r = readAll(block1({ p: [17], l: [15], b: [11], w1: [16], s: [18] }), []);
    expect(r.block1.cases.p.overTheLine).toBe('yes');
    expect(r.block2Case).toBe('l');
  });

  it('the differences are from P inside the block, round by round', () => {
    const r = readAll(block1(UNDER), []);
    const [pb, pw, sp] = r.differences;
    expect(pb.rounds.map((round) => round.medianMs)).toEqual([4, 15.2 - 11]);
    expect(pw.medianMsOverRounds).toBeCloseTo((0.2 + 0.2) / 2, 12);
    expect(sp.name).toBe('S less P');
    expect(sp.rounds[0].medianMs).toBe(4);
  });

  it('a judged run of L that the yardstick does not call for is named', () => {
    const r = readAll(block1(UNDER), [judged('p'), judged('l')]);
    expect(r.outOfRule.join(' ')).toMatch(/does not call for it/);
  });

  it('a block 1 of other cases is named as not of the yardstick', () => {
    const b = block1(UNDER);
    b.cases.cases[0].query = { ...b.cases.cases[0].query, look: 'L4' };
    expect(readAll(b, []).problems.join(' ')).toMatch(/not those of cases\/f2.json/);
  });
});
