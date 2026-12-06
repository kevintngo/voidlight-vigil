// Poses and clips for the knight. A pose is one number per channel (a joint angle, mostly); a clip is a few poses on
// a timeline, each reached with its own easing, the way an animator blocks a move: anticipation, the blow, the
// overshoot, the settle. Walking and running are motion capture (hero.ts); clips take over for blows, the dash and the spells.
import { sat } from '../core/math';

export const CHANNELS = [
  'hipY', 'hipsY', 'hipsX', 'torX', 'torY', 'torZ', 'headX', 'headY',
  'aLx', 'aLy', 'aLz', 'fLx', 'hLx', 'aRx', 'aRy', 'aRz', 'fRx', 'blX', 'blY',
  'lLx', 'lLz', 'sLx', 'lRx', 'lRz', 'sRx', 'flat', 'sw',
] as const;
export type Chan = (typeof CHANNELS)[number];
export type PoseSpec = Partial<Record<Chan, number>>;
export type Pose = Float32Array;
export const NCH = CHANNELS.length;
/** Channel name -> its place in a pose. */
export const C = Object.fromEntries(CHANNELS.map((c, i) => [c, i])) as Record<Chan, number>;

export type Ease = 'lin' | 'in' | 'out' | 'io' | 'in3' | 'out3' | 'snap' | 'back' | 'hold';
const EASE: Record<Ease, (u: number) => number> = {
  lin: (u) => u,
  in: (u) => u * u,
  out: (u) => 1 - (1 - u) * (1 - u),
  io: (u) => u * u * (3 - 2 * u),
  in3: (u) => u * u * u,
  out3: (u) => 1 - (1 - u) ** 3,
  snap: (u) => 1 - (1 - u) ** 5,
  // past the mark and back to it
  back: (u) => 1 + 2.70158 * (u - 1) ** 3 + 1.70158 * (u - 1) ** 2,
  hold: (u) => (u < 1 ? 0 : 1),
};

/** A key: at time `t` the body is in pose `p` (channels not named keep the key before's), arriving with ease `e`. */
export interface Key { t: number; e?: Ease; p: PoseSpec }
export interface Clip { t: number[]; e: Ease[]; k: Pose[]; dur: number }

/** The sword at rest: the arm easy at his side, the blade low, its point ahead of the right foot and a little out. */
export const CARRY: PoseSpec = { aRx: 0.1, aRy: 0, aRz: 0.06, fRx: -0.3, blX: 0.8, blY: -0.22 };
/** The stance the knight keeps when nothing else is asked (the gait itself is motion capture: see hero.ts). */
export const GUARD: PoseSpec = {
  hipY: 0, hipsY: 0, hipsX: 0, torX: 0.02, torY: 0, torZ: 0, headX: 0, headY: 0,
  aLx: 0.02, aLy: 0, aLz: 0, fLx: -0.22, hLx: 0, ...CARRY,
  lLx: 0, lLz: 0, sLx: 0, lRx: 0, lRz: 0, sRx: 0, flat: 0.55, sw: 0,
};

export function toPose(spec: PoseSpec, from?: Pose): Pose {
  const p = from ? new Float32Array(from) : new Float32Array(NCH);
  for (const k in spec) p[C[k as Chan]] = spec[k as Chan]!;
  return p;
}
/** Build a clip. The first key may come after time 0: the body then eases into it from whatever it was doing. */
export function clip(keys: Key[], dur?: number): Clip {
  const out: Clip = { t: [], e: [], k: [], dur: dur ?? keys[keys.length - 1].t };
  let prev = toPose(GUARD);
  for (const key of keys) { prev = toPose(key.p, prev); out.t.push(key.t); out.e.push(key.e ?? 'io'); out.k.push(prev); }
  return out;
}
/** The clip's pose at time t, into `out`. `from` is the pose the body had when the clip began. */
export function sample(c: Clip, t: number, from: Pose, out: Pose): void {
  const n = c.t.length;
  let i = 0;
  while (i < n && c.t[i] <= t) i++;
  if (i >= n) { out.set(c.k[n - 1]); return; }
  const a = i === 0 ? from : c.k[i - 1], b = c.k[i], t0 = i === 0 ? 0 : c.t[i - 1], t1 = c.t[i];
  const e = EASE[c.e[i]](t1 > t0 ? sat((t - t0) / (t1 - t0)) : 1);
  for (let j = 0; j < NCH; j++) out[j] = a[j] + (b[j] - a[j]) * e;
}

const THIGH = 0.4224, LEG = THIGH * 2;
/**
 * Legs for feet standing where they are asked to: the hips dropped by `crouch`, each foot `f` metres ahead of its hip
 * (negative: behind) and `s` metres out to its side, optionally lifted `up` off the ground. Two-bone IK, done once
 * when a clip is written; the knee always bends forward.
 */
export function legs(crouch: number, fL: number, fR: number, o: { sL?: number; sR?: number; upL?: number; upR?: number; flat?: number } = {}): PoseSpec {
  const one = (f: number, s: number, up: number): [number, number, number] => {
    const down = LEG - crouch - up, plane = Math.hypot(down, s), d = Math.min(Math.hypot(plane, f), LEG * 0.999), k = Math.acos(d / LEG);
    return [-(Math.atan2(f, plane) + k), 2 * k, Math.atan2(s, down)];
  };
  const l = one(fL, o.sL ?? 0, o.upL ?? 0), r = one(fR, o.sR ?? 0, o.upR ?? 0);
  return { hipY: -crouch, lLx: l[0], sLx: l[1], lLz: l[2], lRx: r[0], sRx: r[1], lRz: -r[2], flat: o.flat ?? 1 };
}
