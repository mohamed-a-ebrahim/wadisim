// Contract three: simulation (docs/ARCHITECTURE.md section 6, ADR-010).
//
// The contract is a lifecycle and nothing else: inputs, an advance by a number
// of steps, results read asynchronously with the run and the step they belong
// to, reset, dispose. A simulation is created by its own module's factory, with
// whatever that module needs; nothing here knows a grid, a bed or a GPU.
//
// The simulation clock is not the render clock. A simulation never reads a wall
// clock: whoever drives it decides how many steps a frame gets (pacer.ts).

/** Which run, and where in it. On every report and every reading. */
export interface RunStamp {
  readonly runId: string;
  /** Steps taken since the run began. */
  readonly steps: number;
  /** Simulated seconds since the run began. */
  readonly time: number;
}

/** What one call to `advance` did. */
export interface StepReport extends RunStamp {
  /** Steps this call took. */
  readonly stepsTaken: number;
  /** Simulated seconds this call advanced. */
  readonly advanced: number;
}

/** A result, with the run and the step it is of. */
export interface Reading<T> {
  readonly stamp: RunStamp;
  readonly value: T;
}

export interface Simulation<Inputs, Readings> {
  /** The run in progress. A new identity after `reset` and after `setInputs`. */
  readonly runId: string;
  /** Simulated seconds the next step will advance. */
  readonly nextStep: number;

  /** Replaces the inputs. They hold from the next step on. */
  setInputs(inputs: Inputs): void;
  /** Takes exactly `steps` steps, zero or more. On a GPU the work is issued, not waited for. */
  advance(steps: number): StepReport;
  /** Reads one result by its name. Asynchronous; the stamp says what it is a result of. */
  read<K extends keyof Readings>(what: K): Promise<Reading<Readings[K]>>;
  /** Back to the initial state, with the inputs in place. A new run. */
  reset(): void;
  dispose(): void;
}

/** Checks the argument of `advance`: a whole number of steps, zero or more. */
export function requireStepCount(steps: number): number {
  if (!Number.isInteger(steps) || steps < 0) {
    throw new Error(`simulation: advance takes a whole number of steps, zero or more, got ${String(steps)}`);
  }
  return steps;
}
