// A burst of fire where fire meets something that can burst: the lance on whatever it reaches, a machine whose
// boiler lets go. A ball of flame that is all light for its first frames, eats itself hollow from the inside, and
// is a torn ring of soot by the time it has drifted off; under it a shock runs out over the ground and leaves it black.
import { R, RS, TAU } from '../core/math';
import { FX } from '../engine/particles';
import { VFX } from './stage';

//   uK: the way the blow was going (x, z, in the box), brightness, how thick the smoke
const BALL = /* glsl */ `
void medium(vec3 p, out vec3 em, out vec3 sc, out vec3 ex){
  em = vec3(0.); sc = vec3(0.); ex = vec3(0.);
  float a = uAge/uLife, grow = 1. - exp(-a*8.);
  vec3 q = p; q.y -= .3*a - .12; q.xz -= uK.xy*.3*grow;
  float r = length(q*vec3(1., 1.12, 1.))/(.14 + .6*grow);
  if (r > 1.3) return;
  float n = billow(q*2.4 + vec3(uSeed, -uAge*1.5, 0.)), n2 = billow(q*5.6 - vec3(0., uAge*2.4, uSeed));
  float shape = 1. - r + (n - .5)*.8 + (n2 - .5)*.32;
  float dens = smoothstep(0., .3, shape);
  // hollowed from the inside as it burns out
  dens *= 1. - .95*smoothstep(.12, .7, a)*smoothstep(.0, .7, a*1.7 - r*.9 + (n2 - .5)*.5);
  dens *= 1. - smoothstep(.3, .85, a + (n - .5)*.7);
  if (dens <= 0.) return;
  float heat = (1. - smoothstep(.02, .5, a - .1*n))*(.3 + .7*smoothstep(.0, .7, shape));
  vec3 fire = mix(vec3(2.6, .34, .03), vec3(6., 2.6, .55), smoothstep(.25, .9, heat));
  em = fire*dens*heat*heat*(1.1 + 2.6*exp(-a*12.))*uK.z;
  float soot = smoothstep(.08, .4, a)*(1. - smoothstep(.45, .9, a));
  ex = vec3(dens*(1.5*heat + .8*soot*uK.w));
  sc = dens*soot*(vec3(2.2, .7, .16)*heat + vec3(.06, .052, .05));
}`;
const MARK = /* glsl */ `
vec4 mark(vec3 q, vec3 P, vec3 scn){
  float r = length(q.xz), a = uAge, front = 1. - exp(-a*10.);
  float ring = exp(-pow((r - front*.92)/.06, 2.))*(1. - smoothstep(.08, .34, a))*step(r, 1.);
  float n = fbm(P.xz*2.4 + uSeed);
  float soot = (1. - smoothstep(.2, .7, r + (n - .5)*.55))*smoothstep(0., .1, a)*(1. - smoothstep(uLife*.55, uLife, a));
  float emb = smoothstep(.6, .78, fbm(P.xz*7. + uSeed*3.))*soot*exp(-a*1.2);
  return vec4(vec3(1., .55, .2)*ring*6.*uK.x + vec3(1., .3, .05)*emb*3.5, 1. - soot*.75);
}`;
VFX.volume('blast', BALL, { steps: 26, unit: 1, pool: 7, order: 11 });
VFX.decal('blastmark', MARK, { pool: 7 });

/** Fire bursts at a point; `size` is about its radius in metres; (dx, dz) is the way the blow that set it off was going. */
export function blast(x: number, y: number, z: number, size: number, dx = 0, dz = 0): void {
  const h = size * 1.5, life = 0.5 + 0.22 * size;
  const b = VFX.spawn('blast', x, y + size * 0.15, z, 0, h, h, h, life);
  b.u.uK.value.set(dx, dz, 1, 1);
  const m = VFX.spawn('blastmark', x, y - 1, z, R(TAU), size * 2.1, 2.4, size * 2.1, 6 + 2 * size);
  m.u.uK.value.set(0.55, 0, 0, 0);
  VFX.flash(x, y + 0.2, z, 1, 0.55, 0.18, 14 + 12 * size, 5 + 2.5 * size, 0.34 + 0.1 * size, { pow: 2.4, glow: 1.2 + 0.5 * size });
  VFX.haze(x, y, z, 0.7 + 0.7 * size, 0.45, 0.6);
  VFX.punch(dx || 0.7, dz || 0.7, 2.5 + 2.5 * size);
  // sparks thrown out, most of them the way the blow was going; cinders that hang; a breath of smoke after
  const n = FX.n(Math.round(26 + 30 * size));
  for (let i = 0; i < n; i++) {
    const a = R(TAU), v = R(3, 13) * (0.7 + 0.3 * size), up = R(-0.2, 1);
    FX.add.spawn(x + RS(0.15), y + RS(0.15), z + RS(0.15), Math.cos(a) * v * (1 - up * 0.5) + dx * R(0, 7), up * v * 0.8 + 1.2, Math.sin(a) * v * (1 - up * 0.5) + dz * R(0, 7), R(0.3, 0.95), R(0.03, 0.075), 7.5, R(2.2, 4.2), 0.7, 9, 2, y - 0.9, 1);   // (a blast is set off at chest height: they skip on the ground under it and cool)
  }
  for (let i = 0; i < n * 0.4; i++) FX.add.spawn(x + RS(size * 0.7), y + R(-0.3, size), z + RS(size * 0.7), RS(0.5), R(0.4, 1.6), RS(0.5), R(1, 2.4), R(0.03, 0.06), 6, 2.1, 0.5, -0.5, 0.6);
  for (let i = 0; i < 4; i++) FX.soft.spawn(x + RS(size * 0.4), y + R(0.2, size), z + RS(size * 0.4), RS(0.8) + dx, R(0.6, 1.5), RS(0.8) + dz, R(0.9, 1.6), R(0.6, 1.1) * size, 0.045, 0.04, 0.04, 0, 1.1);
}
