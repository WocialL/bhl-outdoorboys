// Single import point for the core package + small helpers used by bots and tests.
export * from '@siatka/core';

/** Deterministic RNG so bot identities are reproducible between runs. */
export const fixedRngForBots = (seed: number) => (n: number) => {
  const out = new Uint8Array(n);
  let x = (seed * 2654435761) >>> 0;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
};
