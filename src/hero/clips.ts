// The knight's moves. The blows of the great sword are captured motion, cut and timed here (BLOW); what the spells and
// a landing need is blocked pose by pose (CLIPS). Angles are radians on the rig's own axes (see hero.ts): a negative arm
// or leg x swings it forward, a positive shin or negative forearm x bends it, torso y turns to the left.
import { CARRY, clip, legs } from './pose';

/**
 * A blow of the great sword. Each is a stretch of one captured two-handed combination (the hero's moves file), played
 * a little faster than it was performed up to where the edge lands and let run out after: `c0`, `hit`, `c1` are seconds
 * into the capture (where the blow begins, lands, and is let go), `wind` and `rec` the seconds of play either side of
 * the landing. `from` to `to` is the sector the edge crosses (rad about the facing, left positive), `reach` how far out
 * (of the hero's own reach).
 */
export interface Blow {
  move: string; c0: number; hit: number; c1: number; wind: number; rec: number;
  from: number; to: number; reach: number; lunge: number;
  dmg: number; push: number; stop: number; heavy: boolean;
}
export const BLOW: Blow[] = [
  // down from over the right shoulder, across, and into the ground by the left foot
  { move: 'comboslash', c0: 0.5, hit: 0.86, c1: 1.3, wind: 0.24, rec: 0.38, from: -0.8, to: 0.95, reach: 1.05, lunge: 3, dmg: 30, push: 4.5, stop: 0.07, heavy: false },
  // back the other way, level, the whole body turning behind it
  { move: 'comboslash', c0: 1.38, hit: 1.75, c1: 2.1, wind: 0.25, rec: 0.38, from: 1.9, to: -1.7, reach: 1.05, lunge: 2.6, dmg: 34, push: 5.5, stop: 0.08, heavy: false },
  // once round over the head for the weight of it, then everything there is, wide
  { move: 'comboslash', c0: 2.2, hit: 2.65, c1: 3.3, wind: 0.33, rec: 0.56, from: 2.5, to: -2, reach: 1.3, lunge: 4.2, dmg: 64, push: 9, stop: 0.13, heavy: true },
  // out of the air: the blade brought over and down with the fall behind it
  { move: 'jumpattack', c0: 0.88, hit: 1.11, c1: 1.5, wind: 0.2, rec: 0.4, from: -0.9, to: 1.2, reach: 1.15, lunge: 2, dmg: 46, push: 6, stop: 0.1, heavy: true },
];
/** Which blow is struck out of the air. */
export const AIR_BLOW = 3;
/** Seconds into its capture a blow is, `t` seconds after it began: quickening into the landing, easing out of it. */
export function blowAt(b: Blow, t: number): number {
  if (t < b.wind) return b.c0 + (b.hit - b.c0) * Math.pow(t / b.wind, 1.25);
  const s = Math.min(1, (t - b.wind) / b.rec);
  return b.hit + (b.c1 - b.hit) * s * (1.5 - 0.5 * s);
}

export const CLIPS = {
  // a jump: off the lead foot with the knee driven up and the free arm thrown out, gathered over the top, then the legs
  // let down again for the ground. (The legs are placed as if standing and the hips kept where they were: the feet come up.)
  jump: clip([
    { t: 0.1, e: 'out', p: { torX: 0.14, headX: -0.1, aLx: -0.55, aLy: 0, aLz: 0.45, fLx: -0.9, aRx: 0.38, aRy: 0, aRz: 0.2, fRx: -0.55, blX: 1.15, blY: -0.15, ...legs(0.1, 0.3, -0.24, { upL: 0.26, flat: 0.15 }), hipY: 0 } },
    { t: 0.34, e: 'io', p: { torX: 0.2, aLx: -0.2, aLz: 0.72, fLx: -0.7, aRx: 0.15, aRz: 0.4, fRx: -0.7, blX: 1.0, ...legs(0.16, 0.2, -0.06, { upL: 0.22, upR: 0.17, flat: 0.3 }), hipY: 0 } },
    { t: 0.62, e: 'io', p: { torX: 0.1, headX: 0.06, aLx: 0.1, aLz: 0.78, fLx: -0.5, aRx: 0, aRz: 0.46, fRx: -0.5, blX: 0.9, ...legs(0.05, 0.14, -0.1, { upL: 0.05, upR: 0.02, flat: 0.6 }), hipY: 0 } },
  ]),
  // still in the air with a blow just struck: the same way down
  fall: clip([
    { t: 0.16, e: 'io', p: { torX: 0.1, headX: 0.06, aLx: 0.1, aLy: 0, aLz: 0.78, fLx: -0.5, aRx: 0, aRy: 0, aRz: 0.46, fRx: -0.5, blX: 0.9, blY: -0.15, ...legs(0.05, 0.14, -0.1, { upL: 0.05, upR: 0.02, flat: 0.6 }), hipY: 0 } },
  ]),
  // down out of a jump: the knees take it, the blade is kept clear of the ground, and he stands
  land: clip([
    { t: 0.07, e: 'out', p: { torX: 0.3, headX: -0.12, aLx: 0.25, aLz: 0.42, fLx: -0.8, ...CARRY, aRz: 0.2, ...legs(0.26, 0.22, -0.18) } },
    { t: 0.26, e: 'io', p: { torX: 0.06, headX: 0, aLx: 0.02, aLz: 0, fLx: -0.22, ...CARRY, ...legs(0.04, 0.12, -0.1) } },
  ]),
  // the aegis: the free hand thrown up open over the head, as if lifting the film off the ground; the blade kept low
  aegis: clip([
    { t: 0.12, e: 'out', p: { torX: 0.2, headX: 0.15, aLx: -0.3, aLz: 0.5, fLx: -1.1, ...CARRY, aRx: 0.2, ...legs(0.16, 0.1, -0.2) } },
    { t: 0.26, e: 'back', p: { torX: -0.12, headX: -0.25, aLx: -2.75, aLy: 0, aLz: 0.35, fLx: -0.25, aRx: 0.05, aRz: 0.3, ...legs(0.03, 0.16, -0.16) } },
    { t: 0.5, e: 'io', p: { torX: -0.06, aLx: -2.6, fLx: -0.35, ...legs(0.04, 0.16, -0.16) } },
    { t: 0.7, e: 'io', p: { torX: 0.04, headX: 0, ...CARRY, aLx: 0.02, aLy: 0, aLz: 0, fLx: -0.22, ...legs(0.03, 0.1, -0.08) } },
  ]),
  // chain lightning: the free hand drawn in to the chest as the current gathers in it, then thrown out flat at arm's
  // length with the shoulder behind it and held there, shaking, while it runs; the blade kept low and back
  chain: clip([
    { t: 0.17, e: 'out', p: { hipsY: 0.2, torY: 0.34, torX: 0.12, headX: 0.12, headY: -0.2, aLx: -0.55, aLy: 0.3, aLz: 0.3, fLx: -2.05, ...CARRY, aRx: 0.3, aRz: 0.22, ...legs(0.14, 0.2, -0.22) } },
    { t: 0.27, e: 'in', p: { hipsY: -0.3, torY: -0.5, torX: 0.24, torZ: 0.04, headX: -0.14, headY: 0.26, aLx: -1.56, aLy: 0.28, aLz: 0.06, fLx: -0.06, aRx: 0.5, aRz: 0.34, ...legs(0.2, -0.3, 0.4) } },
    { t: 0.33, e: 'back', p: { torX: 0.2, aLx: -1.5, ...legs(0.18, -0.28, 0.38) } },
    { t: 0.62, e: 'lin', p: { torX: 0.17, torY: -0.44, aLx: -1.47, fLx: -0.1, ...legs(0.17, -0.27, 0.36) } },
    { t: 0.86, e: 'io', p: { hipsY: 0, torY: 0, torX: 0.06, torZ: 0, headX: 0, headY: 0, ...CARRY, aLx: 0.02, aLy: 0, aLz: 0, fLx: -0.22, ...legs(0.05, -0.1, 0.14) } },
  ]),
  // struck: the body gives with the blow and comes back
  flinch: clip([
    { t: 0.07, e: 'out', p: { torX: -0.26, torY: 0.22, headX: -0.3, aLx: 0.45, aLz: 0.45, fLx: -0.9, aRz: 0.3, ...legs(0.1, -0.2, 0.14) } },
    { t: 0.3, e: 'io', p: { torX: 0.04, torY: 0, headX: 0, aLx: 0.02, aLz: 0, fLx: -0.22, aRz: 0.06, ...legs(0.03, 0.06, -0.05) } },
  ]),
};
