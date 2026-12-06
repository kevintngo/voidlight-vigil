// A tile of blue noise: every value 0..1 once over, placed so that near values lie far apart. A march of few steps
// through a thin cloud has to start each ray at a different depth; started by this, what is left of the steps is an
// even stipple the eye passes over, where an ordered pattern leaves a hatch.
// Made at boot by filling the emptiest place left, over and over (the void half of void-and-cluster), on a torus so
// that the tile repeats without a seam.
import { DataTexture, NearestFilter, RedFormat, RepeatWrapping, UnsignedByteType } from 'three';

export const BLUE_N = 64;

export function blueNoise(): DataTexture {
  const n = BLUE_N, N = n * n, K = 6, W = 2 * K + 1;
  const kern = new Float32Array(W * W);
  for (let y = -K; y <= K; y++) for (let x = -K; x <= K; x++) kern[(y + K) * W + x + K] = Math.exp(-(x * x + y * y) / (2 * 1.9 * 1.9));
  const crowd = new Float32Array(N), out = new Uint8Array(N);
  let s = 90217;
  for (let i = 0; i < N; i++) { s = (s * 1664525 + 1013904223) >>> 0; crowd[i] = s / 4294967296 * 1e-3; }
  for (let rank = 0; rank < N; rank++) {
    let at = 0, least = Infinity;
    for (let i = 0; i < N; i++) if (crowd[i] < least) { least = crowd[i]; at = i; }
    out[at] = Math.floor(rank * 256 / N); crowd[at] = Infinity;
    const ax = at % n, ay = (at - ax) / n;
    for (let y = -K; y <= K; y++) {
      const row = ((ay + y + n) % n) * n;
      for (let x = -K; x <= K; x++) crowd[row + (ax + x + n) % n] += kern[(y + K) * W + x + K];
    }
  }
  const tex = new DataTexture(out, n, n, RedFormat, UnsignedByteType);
  tex.wrapS = tex.wrapT = RepeatWrapping; tex.minFilter = tex.magFilter = NearestFilter; tex.needsUpdate = true;
  return tex;
}
