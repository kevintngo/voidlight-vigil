// What comes out of the Fray's creatures, and the light they shed. A sac that bursts throws its light as a fluid:
// drops that fly and fall, a mist, a splash that lies glowing on the ground and goes dark. A living organ lights the
// ground under it (a mark laid on the ground, not a lamp: there are too many of them for lamps). And a ring that runs
// out over the ground from a blow: the medusa's current let go, the brute's forefeet coming down.
import { R, RS, TAU } from '../core/math';
import { FX } from '../engine/particles';
import { VFX, type Fx } from '../vfx/stage';
import '../vfx/blast';
import type { RGB } from './mech-kit';

//   uCa: its colour.  uK.x: how bright
const SPLASH = /* glsl */ `
vec4 mark(vec3 q, vec3 P, vec3 scn){
  float r = length(q.xz), grow = 1. - exp(-uAge*16.); vec2 dir = q.xz/max(r, 1e-4);
  // a small pool, and what was thrown out of it: thin tongues of differing length, and drops beyond them
  float lobe = (.2 + .13*noise2(dir*1.3 + uSeed) + .06*noise2(dir*4. - uSeed))*grow;
  float body = 1. - smoothstep(lobe - .07, lobe, r);
  float reach = lobe + (.15 + .6*noise2(dir*2.2 + uSeed*3.))*grow;
  float tongue = smoothstep(.6, .78, noise2(dir*5.5 + uSeed*5.))*(1. - smoothstep(reach - .2, reach, r))*step(r, .98);
  float drops = smoothstep(.76, .82, noise2(q.xz*12. + uSeed*3.))*smoothstep(.98, .5, r)*step(lobe, r)*step(r, grow);
  float m = clamp(max(body, max(tongue, drops)), 0., 1.);
  // it lies dark and wet; what light is left in it gathers at its edge and in threads through it, and goes out
  float rim = body*smoothstep(lobe - .17, lobe - .03, r), thread = pow(1. - abs(fbm(P.xz*8. + uSeed) - .5)*2., 5.);
  float fade = 1. - smoothstep(uLife*.55, uLife, uAge), lit = exp(-uAge*1.3)*(.8 + .2*sin(uAge*7. + r*9.));
  float glow = (rim*.8 + thread*.9 + tongue*.55 + drops*.9 + .1)*m;
  return vec4(uCa*(.35 + .65*uCa)*glow*(lit*1.5 + .05)*uK.x*fade, 1. - m*.6*fade);
}`;
//   uCa: the organ's colour.  uK.x: how bright.  uK.y: how much of the pool's width the body stands over, which is dark:
//   the organ is on its back, and it is in its own light
const POOL = /* glsl */ `
vec4 mark(vec3 q, vec3 P, vec3 scn){
  float r = length(q.xz), f = max(0., 1. - r); f *= f*smoothstep(uK.y*.45, uK.y*1.5, r);
  return vec4(uCa*uK.x*f*(scn*3.5 + .03), 1.);
}`;
//   uCa: its colour.  uK: brightness, how much of it is current (forked, jumping) and not dust
const RING = /* glsl */ `
vec4 mark(vec3 q, vec3 P, vec3 scn){
  float r = length(q.xz), a = atan(q.z, q.x), t = uAge/uLife, front = 1. - exp(-t*5.5);
  float d = r - front*.93 - (fbm(vec2(a*3., uAge*16. + uSeed)) - .5)*.2*uK.y;
  float ring = exp(-d*d/(.0012 + .005*t))*(1. - smoothstep(.45, 1., t));
  float fork = pow(1. - abs(fbm(vec2(a*4. + floor(uAge*26.)*3.7 + uSeed, r*2.6)) - .5)*2., 12.)*step(r, front)*smoothstep(0., .25, r)*(1. - smoothstep(.25, .8, t))*uK.y;
  float wash = (1. - r/max(front, .05))*step(r, front)*(1. - smoothstep(0., .55, t))*.22;
  return vec4((uCa*(ring*(1.2 + 3.8*uK.y) + fork*4. + wash) + vec3(ring*ring*2.5 + fork*fork*2.)*uK.y)*uK.x, 1. - wash*.4*(1. - uK.y));
}`;
VFX.decal('ichor', SPLASH, { pool: 16 });
VFX.decal('organlight', POOL, { pool: 14, order: 1 });
VFX.decal('foering', RING, { pool: 4, order: 2 });

/** A sac bursts at (x, y, z) over ground at `gy`: light thrown as fluid. `size` 1 is a sac the size of a head; `hot` and it burns as it goes. */
export function burst(x: number, y: number, z: number, gy: number, c: RGB, size = 1, hot = 0, dx = 0, dz = 0): void {
  const n = FX.n(Math.round(20 + 22 * size)), k = 4.5;
  for (let i = 0; i < n; i++) {
    const a = R(TAU), v = R(1.2, 6.5) * (0.6 + 0.4 * size), up = R(0.1, 1);
    FX.add.spawn(x + RS(0.1) * size, y + RS(0.1) * size, z + RS(0.1) * size, Math.cos(a) * v * (1.1 - up * 0.6) + dx * R(0, 4), up * v * 0.9 + 0.8, Math.sin(a) * v * (1.1 - up * 0.6) + dz * R(0, 4), R(0.35, 0.95), R(0.04, 0.1) * (0.7 + 0.3 * size), c[0] * k + hot * 3, c[1] * k + hot, c[2] * k, 15, 0.9);
  }
  for (let i = 0; i < 3; i++) FX.soft.spawn(x + RS(0.2) * size, y + RS(0.15), z + RS(0.2) * size, RS(1.2), R(0.3, 1.2), RS(1.2), R(0.5, 0.9), R(0.5, 0.9) * size, c[0] * 0.12 + 0.01, c[1] * 0.12 + 0.01, c[2] * 0.12 + 0.01, 0, 2);
  FX.glow(x, y, z, 1.5 * size, c[0] * 5 + 1, c[1] * 5 + 1, c[2] * 5 + 1, 0.12);
  VFX.flash(x, y + 0.2, z, c[0] + 0.15 + hot * 0.6, c[1] + 0.15 + hot * 0.2, c[2] + 0.15, 7 + 9 * size, 3 + 2.5 * size, 0.32, { pow: 2, glow: 0.8 + 0.6 * size });
  if (hot) {
    // it was alight: what comes out of it burns as it comes. The ball of flame of a blast, no bigger than the sac
    // was, and none of what a blast does to the ground: this is in the air
    const h = 0.6 + 0.7 * size, ball = VFX.spawn('blast', x, y + 0.05, z, 0, h, h, h, 0.42 + 0.12 * size);
    ball.u.uK.value.set(dx, dz, 0.9, 1);
    VFX.haze(x, y, z, 0.5 + 0.4 * size, 0.4, 0.5);
    for (let i = FX.n(Math.round(8 + 10 * size)); i > 0; i--) { const a = R(TAU), v = R(2, 8); FX.add.spawn(x, y, z, Math.cos(a) * v, R(0.5, 5), Math.sin(a) * v, R(0.25, 0.7), R(0.03, 0.06), 7.5, R(2.2, 4.2), 0.7, 9, 2); }
  }
  const r = 0.5 + 0.5 * size, m = VFX.spawn('ichor', x + dx * 0.3, gy, z + dz * 0.3, R(TAU), r, 0.7, r, R(5, 7));
  m.u.uCa.value.set(c[0], c[1], c[2]); m.u.uK.value.set(1.1, 0, 0, 0);
}
/** A smear of it from a wound: a few drops the way the blow was going, no splash. */
export function bleed(x: number, y: number, z: number, c: RGB, dx: number, dz: number, n = 9): void {
  n = FX.n(n);
  for (let i = 0; i < n; i++) FX.add.spawn(x + RS(0.08), y + RS(0.08), z + RS(0.08), dx * R(1, 6) + RS(2.2), R(0.5, 4), dz * R(1, 6) + RS(2.2), R(0.25, 0.6), R(0.03, 0.075), c[0] * 4, c[1] * 4, c[2] * 4, 14, 0.8);
  FX.glow(x, y, z, 0.7, c[0] * 3, c[1] * 3, c[2] * 3, 0.08);
}
/**
 * A blade through it at (x, y, z), over ground at `gy`: its light leaves with the edge, the way the edge went (tx, tz),
 * and some comes back off the wound at whoever swung (against dx, dz). A mist where it was opened; what was thrown
 * lies where it fell. `w` 1 is a sword's cut.
 */
export function gash(x: number, y: number, z: number, gy: number, c: RGB, dx: number, dz: number, tx: number, tz: number, w = 1): void {
  for (let i = FX.n(Math.round(28 * w)); i > 0; i--) {
    const back = R() < 0.3, ux = back ? -dx : tx, uz = back ? -dz : tz, v = R(1.5, 9) * (back ? 0.5 : 1), k = R(5, 10);
    FX.add.spawn(x + RS(0.1), y + RS(0.12), z + RS(0.1), ux * v + RS(1.8), R(0.6, 5.5), uz * v + RS(1.8), R(0.35, 0.8), R(0.045, 0.11), c[0] * k, c[1] * k, c[2] * k, 16, 0.6);
  }
  for (let i = 0; i < 5; i++) FX.soft.spawn(x + RS(0.1), y + RS(0.1), z + RS(0.1), tx * R(1.5, 5) + RS(0.8), R(0.3, 1.6), tz * R(1.5, 5) + RS(0.8), R(0.22, 0.42), R(0.14, 0.28) * w, c[0] * 0.5 + 0.02, c[1] * 0.5 + 0.02, c[2] * 0.5 + 0.02, 0, 3.5);
  FX.glow(x, y, z, 0.8 * w, c[0] * 5 + 0.6, c[1] * 5 + 0.6, c[2] * 5 + 0.6, 0.1);
  const d = R(0.8, 1.6), r = R(0.3, 0.46) * w, m = VFX.spawn('ichor', x + tx * d + dx * 0.3, gy, z + tz * d + dz * 0.3, R(TAU), r, 0.7, r, R(3.5, 5));
  m.u.uCa.value.set(c[0], c[1], c[2]); m.u.uK.value.set(0.9, 0, 0, 0);
}
/** A ring over the ground out to `r` from (x, z): `current` 1 is lightning, 0 is the dust of a blow. */
export function ring(x: number, y: number, z: number, r: number, c: RGB, current: number, life = 0.55, gain = 1): void {
  const f = VFX.spawn('foering', x, y, z, R(TAU), r, 1.4, r, life);
  f.u.uCa.value.set(c[0], c[1], c[2]); f.u.uK.value.set(gain, current, 0, 0);
}

// The light under each of them. A fixed handful of marks, dealt each frame to whoever asks first (the nearest: the
// foes are asked in the order they stand from the knight).
const lights: Fx[] = [];
let used = 0;
export const OrganLight = {
  begin(): void { used = 0; },
  /** A pool of radius r about (x, y, z); `body` is the radius of what stands in the middle of it, in its own light. */
  put(x: number, y: number, z: number, r: number, c: RGB, k: number, body = 0): void {
    if (used >= 14 || k <= 0.01) return;
    let f = lights[used];
    if (!f || !f.live) { f = lights[used] = VFX.spawn('organlight', x, y, z, 0, r, 1, r, 1e9); }
    used++;
    f.mesh.visible = true; VFX.place(f, x, y, z, 0, r, 1.1, r); f.u.uCa.value.set(c[0], c[1], c[2]); f.u.uK.value.set(k, body / r, 0, 0);
  },
  end(): void { for (let i = used; i < lights.length; i++) if (lights[i]?.live) lights[i].mesh.visible = false; },
  clear(): void { for (const f of lights) if (f?.live) VFX.kill(f); lights.length = 0; used = 0; },
};
