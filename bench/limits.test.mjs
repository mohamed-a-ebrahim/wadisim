// The limits of hard rule 16 and the clean-run rule of D-047, tested in Node.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLEAN_RUN, judgeRun, median } from './clean-run.mjs';
import { EXIT_AT_LIMIT, allow, readSession, startBlock, startSession, totals } from './limits.mjs';

// Temporary files stay inside the lab folder (hard rule 1).
const SCRATCH = resolve(dirname(fileURLToPath(import.meta.url)), '..', '.scratch');

describe('the clean-run rule', () => {
  const display = 16.7;
  const steady = (frames) => Array.from({ length: frames }, (_, k) => display + (k % 2 === 0 ? 0.05 : -0.05));

  it('takes the median of an even and of an odd count', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('passes a steady run', () => {
    const verdict = judgeRun(steady(10778), display);
    expect(verdict.clean).toBe(true);
    expect(verdict.longFrames).toBe(0);
    expect(verdict.longFramesAllowed).toBe(10);
  });

  it('allows 0.1 % of the frames to be long, and not one more', () => {
    const run = steady(10778);
    for (let k = 0; k < 10; k += 1) run[100 + k * 500] = 33.4;
    expect(judgeRun(run, display).clean).toBe(true);
    run[9000] = 33.4;
    const verdict = judgeRun(run, display);
    expect(verdict.longFrames).toBe(11);
    expect(verdict.longFramesWithinShare).toBe(false);
    expect(verdict.clean).toBe(false);
  });

  it('fails on one frame over 100 ms, and passes one of 84.5 ms', () => {
    const run = steady(10778);
    run[5000] = 84.5;
    expect(judgeRun(run, display).clean).toBe(true);
    run[5000] = 100.1;
    const verdict = judgeRun(run, display);
    expect(verdict.noFrameOverWorst).toBe(false);
    expect(verdict.clean).toBe(false);
  });

  it('fails when the median is not the display interval', () => {
    const slow = steady(2000).map((interval) => interval * 2);
    const verdict = judgeRun(slow, display);
    expect(verdict.medianIsDisplayInterval).toBe(false);
    expect(verdict.clean).toBe(false);
    expect(judgeRun(steady(2000).map((interval) => interval + 0.4), display).clean).toBe(true);
    expect(judgeRun(steady(2000).map((interval) => interval + 0.6), display).clean).toBe(false);
  });

  it('counts a frame as long against the run\'s own median', () => {
    const run = steady(4000);
    run[10] = 1.5 * display + 0.5;
    run[20] = 1.5 * display - 0.5;
    expect(judgeRun(run, display).longFrames).toBe(1);
  });

  it('is not clean with nothing to judge', () => {
    expect(judgeRun([], display).clean).toBe(false);
    expect(judgeRun(steady(10), 0).clean).toBe(false);
    expect(CLEAN_RUN.worstFrameMs).toBe(100);
  });
});

describe('a block and its session', () => {
  let folder;
  let file;
  let nowMs;
  const timers = [];
  const setTimer = (fn, ms) => {
    const timer = { fn, ms };
    timers.push(timer);
    return timer;
  };
  const block = (extra = {}) =>
    startBlock({ name: 'a block', kind: 'visible', limitMinutes: 8, list: ['one run'], file, now: () => nowMs, setTimer, exit: () => {}, ...extra });

  beforeEach(() => {
    mkdirSync(SCRATCH, { recursive: true });
    folder = mkdtempSync(resolve(SCRATCH, 'bench-test-'));
    file = resolve(folder, 'session.json');
    nowMs = Date.UTC(2026, 10, 13, 20, 0, 0);
    timers.length = 0;
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('does not start without a session', () => {
    expect(() => block()).toThrow(/no session/);
  });

  it('does not start with a limit over 10 minutes, or with no list', () => {
    startSession('test', file, nowMs);
    expect(() => block({ limitMinutes: 10.5 })).toThrow(/at most 10 minutes/);
    expect(() => block({ limitMinutes: 0 })).toThrow(/at most 10 minutes/);
    expect(() => block({ list: [] })).toThrow(/fixed list/);
    expect(() => block({ list: undefined })).toThrow(/fixed list/);
    expect(() => block({ kind: 'headless' })).toThrow(/visible or hidden/);
    expect(readSession(file).blocks).toHaveLength(0);
  });

  it('records the time a block took, and its list before it runs', () => {
    startSession('test', file, nowMs);
    const running = block();
    expect(readSession(file).blocks[0]).toMatchObject({ name: 'a block', kind: 'visible', list: ['one run'], seconds: null });
    nowMs += 400000;
    expect(running.leftMs()).toBe(80000);
    running.close();
    expect(readSession(file).blocks[0]).toMatchObject({ seconds: 400, stoppedAtLimit: false });
    expect(totals(readSession(file)).visible).toEqual({ usedSeconds: 400, budgetSeconds: 1200, leftSeconds: 800 });
    expect(totals(readSession(file)).hidden.usedSeconds).toBe(0);
  });

  it('sets its timer at the limit; at the limit it calls the handler, records and exits with code 3', async () => {
    startSession('test', file, nowMs);
    const calls = [];
    block({ onLimit: async () => calls.push('written'), exit: (code) => calls.push(code) });
    expect(timers[0].ms).toBe(480000);
    nowMs += 480000;
    await timers[0].fn();
    expect(calls).toEqual(['written', EXIT_AT_LIMIT]);
    expect(readSession(file).blocks[0]).toMatchObject({ seconds: 480, stoppedAtLimit: true });
  });

  it('still records and exits when the handler throws', async () => {
    startSession('test', file, nowMs);
    const calls = [];
    block({
      onLimit: async () => {
        throw new Error('the browser is gone');
      },
      exit: (code) => calls.push(code),
    });
    await timers[0].fn();
    expect(calls).toEqual([EXIT_AT_LIMIT]);
    expect(readSession(file).blocks[0].stoppedAtLimit).toBe(true);
  });

  it('exits at the limit even when the handler never comes back', async () => {
    startSession('test', file, nowMs);
    const calls = [];
    block({ onLimit: () => new Promise(() => {}), wait: async () => {}, exit: (code) => calls.push(code) });
    nowMs += 480000;
    await timers[0].fn();
    expect(calls).toEqual([EXIT_AT_LIMIT]);
    expect(readSession(file).blocks[0]).toMatchObject({ seconds: 480, stoppedAtLimit: true });
  });

  it('refuses a block that does not fit in what the session has left', () => {
    startSession('test', file, nowMs);
    for (const limitMinutes of [8, 8]) {
      const running = block({ limitMinutes });
      nowMs += limitMinutes * 60000;
      running.close();
    }
    expect(() => block({ limitMinutes: 5 })).toThrow(/4\.0 minutes of visible page left: stop and ask the owner/);
    block({ limitMinutes: 4 }).close();
    // The hidden budget is its own.
    block({ kind: 'hidden', limitMinutes: 10 }).close();
  });

  it('counts a block that was never closed as its whole limit', () => {
    startSession('test', file, nowMs);
    block({ limitMinutes: 8 });
    expect(totals(readSession(file)).visible.usedSeconds).toBe(480);
  });

  it('gives more minutes only with a note', () => {
    startSession('test', file, nowMs);
    expect(() => allow('visible', 5, '', file, nowMs)).toThrow(/note/);
    allow('visible', 5, 'the owner agreed', file, nowMs);
    expect(totals(readSession(file)).visible.budgetSeconds).toBe(1500);
    expect(readSession(file).allowances).toHaveLength(1);
  });
});
