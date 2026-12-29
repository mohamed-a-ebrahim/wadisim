// How many steps a frame gets (ADR-010, part 2). Pure arithmetic: the caller
// hands in how long the frame before took, and the simulation's next step.

export type Pace =
  /** The same number of steps in every frame. What a measurement uses. */
  | { readonly kind: 'steps'; readonly perFrame: number }
  /** Simulated seconds per wall-clock second, with the most steps one frame may take. */
  | { readonly kind: 'ratio'; readonly simulatedPerSecond: number; readonly maxStepsPerFrame: number };

export interface Pacer {
  readonly pace: Pace;
  /**
   * Steps for the frame that follows `frameSeconds` of wall-clock time, given
   * the simulated seconds the simulation's next step advances.
   */
  stepsFor(frameSeconds: number, nextStep: number): number;
  /** Forgets the part of a step carried over from earlier frames. */
  reset(): void;
}

function requireWhole(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`pacer: ${what} must be a whole number, zero or more, got ${String(value)}`);
  }
}

export function createPacer(pace: Pace): Pacer {
  if (pace.kind === 'steps') {
    requireWhole(pace.perFrame, 'perFrame');
  } else {
    if (!Number.isFinite(pace.simulatedPerSecond) || pace.simulatedPerSecond < 0) {
      throw new Error(`pacer: simulatedPerSecond must be a finite number, zero or more, got ${String(pace.simulatedPerSecond)}`);
    }
    requireWhole(pace.maxStepsPerFrame, 'maxStepsPerFrame');
  }
  // With a ratio: simulated seconds owed and not yet taken, always less than one step.
  let owed = 0;

  return {
    pace,
    stepsFor(frameSeconds: number, nextStep: number): number {
      if (!Number.isFinite(frameSeconds) || frameSeconds < 0) {
        throw new Error(`pacer: frameSeconds must be a finite number, zero or more, got ${String(frameSeconds)}`);
      }
      if (!Number.isFinite(nextStep) || !(nextStep > 0)) {
        throw new Error(`pacer: nextStep must be a positive number, got ${String(nextStep)}`);
      }
      if (pace.kind === 'steps') return pace.perFrame;
      owed += frameSeconds * pace.simulatedPerSecond;
      const wanted = Math.floor(owed / nextStep);
      if (wanted > pace.maxStepsPerFrame) {
        // The surplus is dropped and not owed: a slow frame must not make the next one slower.
        owed = 0;
        return pace.maxStepsPerFrame;
      }
      owed -= wanted * nextStep;
      return wanted;
    },
    reset(): void {
      owed = 0;
    },
  };
}
