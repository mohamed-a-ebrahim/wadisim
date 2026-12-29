// When a measured run holds the display rate (D-047; ruling 2 on experiment 008,
// and ruling 4 at the start of step 3 session 2). A run is clean when all three
// hold:
//
//   1. its median frame interval is the display interval: within 0.5 ms of the
//      interval measured in the same block over a few seconds without steps;
//   2. at most 0.1 % of its frames are longer than 1.5 medians;
//   3. no frame is longer than 100 ms.
//
// The rule it replaces failed a run on one stray frame, about one run in ten.

export const CLEAN_RUN = {
  medianToleranceMs: 0.5,
  longFrameMedians: 1.5,
  longFrameShare: 0.001,
  worstFrameMs: 100,
};

export function median(values) {
  if (values.length === 0) return Number.NaN;
  const sorted = Float64Array.from(values).sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Judges one run.
 *   intervalsMs        the frame intervals of the run, milliseconds
 *   displayIntervalMs  the display interval measured in the same block without steps
 * Returns the numbers and the three verdicts; `clean` is all three.
 */
export function judgeRun(intervalsMs, displayIntervalMs) {
  const frames = intervalsMs.length;
  if (frames === 0 || !(displayIntervalMs > 0)) {
    return { frames, clean: false, reason: 'no frames, or no display interval to compare with' };
  }
  const medianMs = median(intervalsMs);
  const longOverMs = CLEAN_RUN.longFrameMedians * medianMs;
  const long = intervalsMs.filter((interval) => interval > longOverMs);
  let worstMs = 0;
  for (const interval of intervalsMs) if (interval > worstMs) worstMs = interval;
  // The most long frames the share allows: 10 of the 10,778 frames of three minutes at 59.9 a second.
  const longFramesAllowed = Math.floor(CLEAN_RUN.longFrameShare * frames);
  const medianIsDisplayInterval = Math.abs(medianMs - displayIntervalMs) <= CLEAN_RUN.medianToleranceMs;
  const longFramesWithinShare = long.length <= longFramesAllowed;
  const noFrameOverWorst = worstMs <= CLEAN_RUN.worstFrameMs;
  return {
    frames,
    medianMs,
    displayIntervalMs,
    longFrames: long.length,
    longFramesAllowed,
    longFramesMs: long.slice(0, 50),
    worstMs,
    medianIsDisplayInterval,
    longFramesWithinShare,
    noFrameOverWorst,
    clean: medianIsDisplayInterval && longFramesWithinShare && noFrameOverWorst,
  };
}
