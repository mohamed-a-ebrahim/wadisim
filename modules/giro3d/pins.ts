// The versions the route of ADR-015 rests on, pinned (section 7). Giro3D 2.0.7
// declares three ^0.180.0 and runs here on the lab's 0.187.0, which its makers
// do not promise: an upgrade of either is made by moving these by hand, which
// makes `one-three.test.ts` fail until the package files agree, and by running
// experiment 026's hidden-page checks again.

export const PINNED = {
  three: '0.187.0',
  '@giro3d/giro3d': '2.0.7',
  ol: '10.8.0',
  proj4: '2.23.0',
} as const;
