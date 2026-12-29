import { describe, expect, it } from 'vitest';
import { createPacer, requireStepCount } from './index';
import type { Reading, Simulation, StepReport } from './index';

describe('the pacer with a fixed count', () => {
  it('gives the same count whatever the frame took', () => {
    const pacer = createPacer({ kind: 'steps', perFrame: 15 });
    expect(pacer.stepsFor(0.0167, 0.07)).toBe(15);
    expect(pacer.stepsFor(0.5, 0.07)).toBe(15);
    expect(pacer.stepsFor(0, 0.07)).toBe(15);
  });

  it('may give zero steps', () => {
    expect(createPacer({ kind: 'steps', perFrame: 0 }).stepsFor(0.0167, 0.07)).toBe(0);
  });
});

describe('the pacer with a ratio', () => {
  it('carries the part of a step that did not fit, so the ratio holds over many frames', () => {
    const nextStep = 0.0706746288284613;
    const frame = 1 / 60;
    const pacer = createPacer({ kind: 'ratio', simulatedPerSecond: 60, maxStepsPerFrame: 40 });
    let steps = 0;
    const seen = new Set<number>();
    const frames = 6000;
    for (let f = 0; f < frames; f += 1) {
      const count = pacer.stepsFor(frame, nextStep);
      seen.add(count);
      steps += count;
    }
    // 14.15 steps a frame: 14 in most frames and 15 now and then.
    expect([...seen].sort()).toEqual([14, 15]);
    const ratio = (steps * nextStep) / (frames * frame);
    expect(ratio).toBeGreaterThan(60 - 60 * 1e-4);
    expect(ratio).toBeLessThanOrEqual(60);
  });

  it('drops the surplus of a slow frame instead of owing it', () => {
    const pacer = createPacer({ kind: 'ratio', simulatedPerSecond: 10, maxStepsPerFrame: 5 });
    // One second at ratio 10 with a step of 0.1 s asks for 100 steps.
    expect(pacer.stepsFor(1, 0.1)).toBe(5);
    // The frame after it owes nothing from before: 0.016 s asks for 1.6 steps.
    expect(pacer.stepsFor(0.016, 0.1)).toBe(1);
  });

  it('gives zero steps to a frame that is too short for one, and keeps what it owes', () => {
    const pacer = createPacer({ kind: 'ratio', simulatedPerSecond: 1, maxStepsPerFrame: 5 });
    expect(pacer.stepsFor(0.04, 0.1)).toBe(0);
    expect(pacer.stepsFor(0.04, 0.1)).toBe(0);
    expect(pacer.stepsFor(0.04, 0.1)).toBe(1);
    pacer.reset();
    expect(pacer.stepsFor(0.04, 0.1)).toBe(0);
  });

  it('follows a step that changes', () => {
    const pacer = createPacer({ kind: 'ratio', simulatedPerSecond: 60, maxStepsPerFrame: 100 });
    expect(pacer.stepsFor(0.1, 0.1)).toBe(60);
    expect(pacer.stepsFor(0.1, 0.2)).toBe(30);
  });

  it('refuses numbers that are not usable', () => {
    expect(() => createPacer({ kind: 'steps', perFrame: 1.5 })).toThrow(/perFrame/);
    expect(() => createPacer({ kind: 'ratio', simulatedPerSecond: -1, maxStepsPerFrame: 5 })).toThrow(/simulatedPerSecond/);
    const pacer = createPacer({ kind: 'ratio', simulatedPerSecond: 60, maxStepsPerFrame: 5 });
    expect(() => pacer.stepsFor(Number.NaN, 0.1)).toThrow(/frameSeconds/);
    expect(() => pacer.stepsFor(0.016, 0)).toThrow(/nextStep/);
  });
});

describe('the simulation contract', () => {
  // The smallest simulation there is: a counter that grows by its input each step.
  interface Inputs {
    readonly rate: number;
  }
  interface Readings {
    readonly total: number;
  }
  function createCounter(name: string, first: Inputs): Simulation<Inputs, Readings> {
    let inputs = first;
    let run = 0;
    let steps = 0;
    let time = 0;
    let total = 0;
    const nextStep = 0.5;
    const runId = (): string => `${name}-${run}`;
    return {
      get runId() {
        return runId();
      },
      nextStep,
      setInputs(next: Inputs): void {
        inputs = next;
        run += 1;
      },
      advance(count: number): StepReport {
        requireStepCount(count);
        for (let s = 0; s < count; s += 1) total += inputs.rate * nextStep;
        steps += count;
        time += count * nextStep;
        return { runId: runId(), steps, time, stepsTaken: count, advanced: count * nextStep };
      },
      read<K extends keyof Readings>(what: K): Promise<Reading<Readings[K]>> {
        const stamp = { runId: runId(), steps, time };
        const value = { total }[what];
        // The answer comes later, as from a GPU.
        return Promise.resolve().then(() => ({ stamp, value }));
      },
      reset(): void {
        run += 1;
        steps = 0;
        time = 0;
        total = 0;
      },
      dispose(): void {},
    };
  }

  it('advances by a count and reports what it did', () => {
    const sim = createCounter('counter', { rate: 2 });
    const report = sim.advance(3);
    expect(report).toEqual({ runId: 'counter-0', steps: 3, time: 1.5, stepsTaken: 3, advanced: 1.5 });
    expect(sim.advance(0).stepsTaken).toBe(0);
    expect(() => sim.advance(-1)).toThrow(/whole number/);
    expect(() => sim.advance(0.5)).toThrow(/whole number/);
  });

  it('stamps a reading with the run and the step it was taken from, even when it arrives after a reset', async () => {
    const sim = createCounter('counter', { rate: 2 });
    sim.advance(4);
    const pending = sim.read('total');
    sim.reset();
    sim.advance(1);
    const reading = await pending;
    expect(reading.stamp).toEqual({ runId: 'counter-0', steps: 4, time: 2 });
    expect(reading.value).toBe(4);
    expect(sim.runId).toBe('counter-1');
    expect((await sim.read('total')).stamp.runId).toBe('counter-1');
  });

  it('gives a new run identity when the inputs change', () => {
    const sim = createCounter('counter', { rate: 2 });
    const before = sim.runId;
    sim.setInputs({ rate: 3 });
    expect(sim.runId).not.toBe(before);
  });
});
