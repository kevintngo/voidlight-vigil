// Steel meeting steel, as the Vigil's fights need it seen: the instant a blade lands on a Warden, or a Warden's
// spear on the knight. Nothing here is a spell: no rings, no shells of light. A blow is what plate does when it is
// struck, and each part of it is gone in a different time:
//   the flare of it in the lens and its light on what stands near (two or three frames)
//   sparks: a hard fan off the plate, a jet off the edge as it leaves, a few heavy ones that fall, bounce and lie glowing
//   the hoarfrost the thing stood in, struck off it: glints of ice, and a breath of it that hangs and drifts
// What sells it is the thing struck (foes.ts: it is rocked, the edge's line is left glowing on it, plates come away).
import { R, RS, TAU } from '../core/math';
import { FX } from '../engine/particles';
import { VFX } from './stage';

type RGB = readonly [number, number, number];
/** Steel struck white-hot, and the cold of the mountain. */
export const HOT: RGB = [1, 0.7, 0.36], COLD: RGB = [0.56, 0.8, 1];

//   a line of light from the box's -z end to its +z end: uCa its colour, uK.x how bright
const STREAK = /* glsl */ `
void medium(vec3 p, out vec3 em, out vec3 sc, out vec3 ex){
  sc = vec3(0.); ex = vec3(0.);
  float a = uAge/uLife, r2 = dot(p.xy, p.xy), u = p.z*.5 + .5;
  float along = smoothstep(0., .85, u)*smoothstep(1., .94, u)*smoothstep(a*.9 - .15, a*.9 + .2, u);
  float tear = .55 + .45*grain(vec3(p.xy*4., p.z*5. - uAge*40. + uSeed));
  em = (mix(uCa, vec3(1.), .6)*exp(-r2*110.)*5. + uCa*exp(-r2*14.)*tear*.25)*along*(1. - a)*uK.x;
}`;
//   hoarfrost left lying on the ground where something cold came apart: needles thrown out in spokes, feathered, that go
//   uK.x: how much of it
const RIME = /* glsl */ `
vec4 mark(vec3 q, vec3 P, vec3 scn){
  float r = length(q.xz), an = atan(q.z, q.x), t = uAge, front = 1. - exp(-t*6.);
  float spoke = .3 + .7*pow(noise2(vec2(an*5. + uSeed, uSeed)), 1.5);
  float reach = front*(.3 + .68*spoke);
  float feather = fbm(P.xz*7. + uSeed), fine = fbm(P.xz*31. - uSeed);
  float frost = (1. - smoothstep(reach*.45, reach, r + (feather - .5)*.35))*smoothstep(.3, .7, fine + .3*(1. - r))*uK.x;
  frost *= 1. - smoothstep(uLife*.5, uLife, t);
  return vec4(vec3(.7, .8, .95)*frost*(scn*2. + .02), 1. - frost*.3);
}`;
VFX.volume('streak', STREAK, { steps: 10, unit: 1, pool: 4, order: 12 });
VFX.decal('rimemark', RIME, { pool: 5, order: 2 });

/**
 * A blow lands at (x, y, z) on plate. (dx, dz): the way the blow went; (tx, tz): the way the edge left (across it).
 * `w`: how hard (1 is a sword's cut, 1.6 its heavy one). `frost`: how much hoarfrost comes off (0 for none). `gy`: the
 * ground under it. `cold`: the colour of what comes off it besides sparks.
 */
export function clash(x: number, y: number, z: number, dx: number, dz: number, tx: number, tz: number, w: number, frost: number, gy: number, cold: RGB = COLD): void {
  const ex = tx * 0.75 + dx * 0.5, ez = tz * 0.75 + dz * 0.5;
  VFX.flare(x, y, z, 1.6 * w, 1, 0.66, 0.32, 0.09, tx, tz, 0.85);
  VFX.flash(x, y, z, 1, 0.64, 0.3, 7 * w, 3.6, 0.12, { pow: 1.5, glow: 0.6 });
  // sparks, three weights of them
  FX.sparks(x, y, z, dx * 0.5 + tx * 0.35, 0.2, dz * 0.5 + tz * 0.35, 36 * w, 12, 0.6, gy, 1);
  FX.sparks(x, y, z, tx * 0.95, 0.1, tz * 0.95, 16 * w, 13, 0.22, gy, 1.35);
  FX.sparks(x, y, z, -dx * 0.6, 0.5, -dz * 0.6, 6 * w, 6, 0.8, gy, 0.8);
  for (let i = FX.n(Math.round(6 * w)); i > 0; i--) {
    // (the heavy ones: slow, and they outlast everything else about the blow)
    const v = R(2.2, 5.5), a = R(TAU), s = R(0.3, 1);
    FX.add.spawn(x + RS(0.06), y + RS(0.06), z + RS(0.06), (ex * s + Math.cos(a) * 0.5) * v, R(1.5, 5), (ez * s + Math.sin(a) * 0.5) * v, R(0.9, 1.6), R(0.03, 0.048), 8, 4.6, 1.7, 17, 0, gy, 1);
  }
  if (frost > 0) {
    FX.sparks(x, y, z, dx * 0.45 + tx * 0.3, 0.4, dz * 0.45 + tz * 0.3, 12 * w * frost, 6, 0.95, gy, 0.7, [cold[0] * 2.4, cold[1] * 2.4, cold[2] * 2.4]);
    for (let i = FX.n(Math.round(3 * frost)); i > 0; i--) FX.soft.spawn(x + RS(0.12), y + RS(0.12), z + RS(0.12), (dx + tx * 0.4) * R(0.5, 1.6) + RS(0.5), R(0.1, 0.7), (dz + tz * 0.4) * R(0.5, 1.6) + RS(0.5), R(0.5, 0.9), R(0.28, 0.5) * w, 0.17, 0.2, 0.26, 0, 1.7);
  }
}

/** A thin line of light from a to b, gone in `life` seconds: what a thrust leaves in the air behind its point, a bolt in flight. */
export function streak(ax: number, ay: number, az: number, bx: number, by: number, bz: number, wide: number, life: number, c: RGB = COLD, gain = 1): void {
  const f = VFX.spawn('streak', 0, 0, 0, 0, 1, 1, 1, life);
  VFX.span(f, ax, ay, az, bx, by, bz, wide, wide);
  f.u.uCa.value.set(c[0], c[1], c[2]); f.u.uK.value.set(gain, 0, 0, 0);
}

/** Hoarfrost left on the ground out to `r` from (x, z) for `life` seconds. */
export function rime(x: number, y: number, z: number, r: number, life = 6, k = 1): void {
  const f = VFX.spawn('rimemark', x, y, z, R(TAU), r, 1.4, r, life);
  f.u.uK.value.set(k, 0, 0, 0);
}
