// AEGIS. A ward raised round the knight, made to be seen through: he and what he is fighting stay in plain sight
// inside it, and it is drawn in thin gold light on a dark world rather than in panes.
//
// The lattice is a honeycomb laid on the plane and carried up onto the dome by the one projection that keeps a
// hexagon a hexagon (stereographic): the cells are true everywhere, and only grow finer toward the foot. Only the
// lines between the cells are lit, and the half of the dome that stands between the eye and the knight is let go all
// but dark: what carries the shape is the far half seen through it, the outline where the eye looks along the film,
// and the ring where it stands on the ground, with the light that ring throws on the wet. A cell is filled with light
// three times only: as it climbs into its place when the ward is raised (ring to crown, then a lock that runs back
// down), where a blow lands (and a ripple runs out from there over the lattice), and as it lets go (crown to ring).
// Before it lets go it falters twice, so that its going is no surprise.
// While it stands the blade wakes too: labradorite's lamellar flash (minerals/14_labradorite) runs over the steel.
import type { IUniform } from 'three';
import { Sound } from '../audio/sound';
import { R, RS, sat, TAU } from '../core/math';
import type { Patch } from '../engine/materials';
import { FX } from '../engine/particles';
import { CAM } from '../engine/view';
import { Foes } from '../foes/foes';
import type { Hero } from '../hero/hero';
import { FX_PARS, NOISE3 } from './shared-glsl';
import { VFX, type Fx } from './stage';
import { SCHILLER } from './thinfilm-glsl';

const RAD = 1.8, TALL = 2.15, LIFE = 5.2;
/** Its box is this much wider than the dome: room for the light its foot lays on the ground. */
const BOX = 1.3, BOXY = 1.05;
/** Seconds the cells take to climb from the ring to the crown, and to let go from the crown back down to the ring. */
const RISE = 0.34, FALL = 0.45;

//   uK.x: radius (m).  uK2, uCa, uCb: the last three blows (x, z of where each landed, from the centre; its age then)
const AEGIS = /* glsl */ `${FX_PARS}${NOISE3}
const float CELLS = 5., RISE = ${RISE.toFixed(3)}, FALL = ${FALL.toFixed(3)};
const vec3 GOLD = vec3(1., .62, .2), HOT = vec3(1., .92, .7), BOXS = vec3(${BOX.toFixed(3)}, ${BOXY.toFixed(3)}, ${BOX.toFixed(3)});
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed)*43758.5453); }
vec4 hexc(vec2 p){
  const vec2 s = vec2(1., 1.7320508);
  vec4 hC = floor(vec4(p, p - vec2(.5, 1.))/s.xyxy) + .5;
  vec4 h = vec4(p - hC.xy*s, p - (hC.zw + .5)*s);
  return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + .5);
}
float hexd(vec2 p){ p = abs(p); return max(dot(p, vec2(.5, .8660254)), p.x); }
// one blow, on the cell centred at nc, seen at n: x the cells it landed on, y the cells its ripple is crossing, z the thin ring of the ripple itself
vec3 blow(vec3 n, vec3 nc, vec3 k){
  float th = uAge - k.z;
  if (th < 0. || th > 1.5) return vec3(0.);
  vec3 hd = normalize(vec3(k.x*.8, .6, k.y*.8));
  float ac = acos(clamp(dot(nc, hd), -1., 1.)), ap = acos(clamp(dot(n, hd), -1., 1.)), front = 3.1*th;
  return vec3(exp(-ac*ac*16.)*exp(-th*4.5), exp(-sq((ac - front)*3.2))*exp(-th*2.6), exp(-sq((ap - front)*10.))*exp(-th*2.2));
}
// the ward where a ray along rdw crosses it at p (on the unit sphere), t metres from the eye; near: 1 on the side toward the eye
vec3 film(vec3 p, vec3 rdw, float t, float near){
  vec3 n = normalize(p);
  if (n.y < 0.) return vec3(0.);
  vec4 hx = hexc(n.xz/(1. + n.y)*CELLS); vec2 id = hx.zw, c = id*vec2(1., 1.7320508)/CELLS;
  float r2 = dot(c, c); vec3 nc = vec3(2.*c.x, 1. - r2, 2.*c.y)/(1. + r2);
  float rnd = h21(id), up = max(nc.y, 0.);
  // raised a cell at a time from the ring to the crown, and let go a cell at a time from the crown to the ring
  float b = uAge - up*RISE - rnd*.05, d = uAge - (uLife - FALL + (1. - up)*(FALL - .18) + rnd*.05);
  if (b < 0. || d > .16) return vec3(0.);
  float going = d > 0. ? 1. - d/.16 : 0.;
  float e = .5 - hexd(hx.xy), graze = 1. - abs(dot(n, rdw));
  // the side toward the eye is let go dark, all but where it turns edge on: he is not to be looked at through a grille
  float seen = mix(1., .035 + .965*graze*graze*graze, near), seenB = mix(1., .4, near);
  // a line is never thinner than the picture can hold
  float w = max(.017, 1.2*t*2.*uTan.y/uRes.y*CELLS/(uK.x*(1. + n.y)));
  float core = exp(-sq(e/w)), halo = exp(-e*13.);
  float shim = .5 + .5*sin(up*5.5 - uAge*1.6 + rnd*1.4);
  // it falters twice before it lets go
  float warn = uAge - (uLife - FALL - .9), blink = warn > 0. && d < 0. ? 1. - .6*(.5 - .5*cos(warn*13.96)) : 1.;
  // climbing into its place: the cell fills with light from its lower edge up, seats (its lines flash), and the light leaves it
  float rise = dot(hx.xy, -c/max(length(c), 1e-4));
  float fill = (1. - smoothstep(.12, .36, b))*smoothstep(-.04, .04, b/.13 - .5 - rise), lock = exp(-sq((b - .17)/.06));
  // the crown seats last, and that runs back down the dome as a ring
  float lk = uAge - RISE - .1, seal = lk > 0. ? exp(-sq((acos(clamp(n.y, -1., 1.)) - lk*4.4)*9.))*exp(-lk*2.2) : 0.;
  vec3 B = blow(n, nc, uK2.xyz) + blow(n, nc, uCa) + blow(n, nc, uCb);
  float lineI = (.4 + .3*shim)*blink + 2.*lock + 2.6*B.x + 3.*B.y + 1.6*seal + 2.6*going;
  vec3 L = mix(GOLD, HOT, sat(.22 + .5*lock + B.x + .6*B.y + seal + going))*lineI*(core + halo*.14)*seen;
  // the outline of the dome: both crossings turn edge on there
  L += GOLD*pow(graze, 6.)*.45*blink;
  // the pane itself is nothing, but for the three times it is lit
  L += mix(GOLD, HOT, .3 + .6*B.x)*smoothstep(0., .05, e)*((fill*.34 + going*.3)*mix(1., .1, near) + (B.x*1.3 + B.y*.1)*seenB);
  L += HOT*(B.z*1.3*mix(1., .3, near) + seal*.22*seen);
  return L;
}
void main(){
  vec2 uv = gl_FragCoord.xy/uRes;
  vec3 rdw = uCamFwd, ro = (uInv*vec4(planeAt(uv), 1.)).xyz*BOXS, rd = (uInv*vec4(rdw, 0.)).xyz*BOXS;
  float zs = viewZ(uv), a = dot(rd, rd), b = dot(ro, rd), c = dot(ro, ro) - 1., disc = b*b - a*c;
  vec3 L = vec3(0.);
  if (disc > 0.){
    float sd = sqrt(disc), t0 = (-b - sd)/a, t1 = (-b + sd)/a;
    if (t0 > 0. && t0 < zs) L += film(ro + rd*t0, rdw, t0, 1.);
    if (t1 > 0. && t1 < zs) L += film(ro + rd*t1, rdw, t1, 0.);
  }
  // where it stands on the ground: a hard ring of light, and what that lays on the wet either side of it. It is there
  // from the first instant (the cells climb out of it), and when the last of them has let go it runs out and is gone
  vec3 pl = (uInv*vec4(planeAt(uv) + rdw*zs, 1.)).xyz*BOXS;
  float q = sat((uAge - (uLife - .2))/.2), rr = (length(pl.xz) - 1. - .3*q)*uK.x;
  float gnd = smoothstep(.2, .05, abs(pl.y))*smoothstep(0., .08, uAge)*(1. - q), run = .75 + .25*sin(atan(pl.z, pl.x)*5. + uAge*1.3);
  L += (HOT*exp(-sq(rr/.03))*1.2 + GOLD*(exp(-abs(rr)/.28)*.15 + exp(-abs(rr)/.07)*.2))*gnd*run*(1. + 2.5*exp(-uAge*7.) + 2.*q);
  if (dot(L, vec3(1.)) <= 0.) discard;
  gl_FragColor = vec4(L, 1.);
}`;
VFX.make('aegis', AEGIS, 1, 12);

/** The blade's flash while the Aegis stands: 0..1, driven by the knight. */
export const uSheen = { value: 0 };
export const sheenPatch: Patch = {
  key: 'sheen',
  uniforms: { uSheen } as Record<string, IUniform>,
  vsPars: 'varying vec3 vBl;',
  vsMove: 'vBl = position;',
  fsPars: 'uniform float uSheen; varying vec3 vBl;\n' + SCHILLER,
  fsEmissive: /* glsl */ `if (uSheen > 0.){
    vec3 lh = normalize(normal + normalize(vViewPosition));
    vec2 lu = vec2(dot(vBl, vec3(1., 0., .7)), dot(vBl, vec3(0., 1., .7)))*1.7 + vec2(uTime*.05, 0.);
    totalEmissiveRadiance += labDomain(lu, lh, 0.)*uSheen*7.; }`,
};

/** The cast begins, the hand not yet up: light is drawn out of the ground where the ring will stand. */
export function aegisCall(h: Hero): void {
  for (let i = FX.n(80); i > 0; i--) { const a = R(TAU), life = R(0.16, 0.32); FX.add.spawn(h.x + Math.cos(a) * RAD, h.y + R(0.02, 0.15), h.z + Math.sin(a) * RAD, 0, R(0.5, 2.6), 0, life, R(0.035, 0.07), 3.2, 2.1, 0.7, 0, 0); }
  const l = VFX.flash(h.x, h.y + 0.4, h.z, 1, 0.78, 0.42, 9, 6, 0.26, { rise: 0.2, pow: 2, glow: 0.6 });
  l.tick = (q) => { q.src.x = h.x; q.src.z = h.z; };
}
/** The ward goes up round the knight, and throws back whatever stood too near. */
export function aegisRaise(h: Hero): void {
  const f = VFX.spawn('aegis', h.x, h.y, h.z, 0, RAD * BOX, TALL * BOXY, RAD * BOX, LIFE);
  f.u.uK.value.set(RAD, 0, 0, 0); f.u.uK2.value.set(0, 1, -9, 0); f.u.uCa.value.set(0, 1, -9); f.u.uCb.value.set(0, 1, -9);
  let sealed = false, down = false, spark = 0;
  f.tick = (o, dt) => {
    VFX.place(o, h.x, h.y - 0.02, h.z, 0, RAD * BOX, TALL * BOXY, RAD * BOX);
    const t = o.age, fall = (t - (LIFE - FALL)) / (FALL - 0.18);
    // what a point `u` of the way up the dome is, in the world (u: 0 the ring .. 1 the crown), at angle a round it
    const at = (u: number, a: number): void => { const r = Math.sqrt(1 - u * u) * RAD; px = h.x + Math.cos(a) * r; py = h.y + u * TALL; pz = h.z + Math.sin(a) * r; };
    if (t < RISE) {
      // motes go up the dome with the cells as they climb
      spark += dt * FX.n(150);
      while (spark > 1) { spark -= 1; at(sat(t / RISE + RS(0.08)), R(TAU)); FX.add.spawn(px, py, pz, RS(0.4), R(0.6, 2.4), RS(0.4), R(0.25, 0.6), R(0.025, 0.05), 3.2, 2.1, 0.7, -0.5, 1.5); }
    } else if (!sealed && t >= RISE + 0.1) {
      // the crown seats: one hard point of light at the top of it
      sealed = true;
      VFX.flare(h.x, h.y + TALL, h.z, 1.5, 1, 0.82, 0.5, 0.14, CAM.right.x, CAM.right.z, 0.9);
      VFX.flash(h.x, h.y + TALL, h.z, 1, 0.8, 0.45, 10, 7, 0.3, { pow: 2, glow: 0.8 });
    } else if (fall > 0) {
      if (!down) { down = true; Sound.at('aegis', h.x, h.z, 0.35, 1.6); }
      // it comes down as light: motes fall from wherever it is letting go just now, and the last of it runs out along the ground
      if (fall < 1) { spark += dt * FX.n(260); while (spark > 1) { spark -= 1; at(sat(1 - fall + RS(0.1)), R(TAU)); FX.add.spawn(px, py, pz, RS(0.5), R(-0.4, 0.8), RS(0.5), R(0.3, 0.7), R(0.025, 0.05), 3, 1.9, 0.6, 6, 0.6, h.y); } }
    }
  };
  h.aegis = LIFE - 0.25; h.aegisFx = f; h.flare = 3; blows = 0;
  // its light is real: a warm lamp that goes with him while it stands, and a flash as it goes up
  const l = VFX.flash(h.x, h.y + 1.3, h.z, 1, 0.76, 0.4, 4, 7, LIFE, { rise: 0.25, pow: 0.8, glow: 0.5 });
  l.tick = (q) => { q.src.x = h.x; q.src.z = h.z; };
  VFX.flash(h.x, h.y + 0.5, h.z, 1, 0.8, 0.45, 13, 9, 0.5, { pow: 2.2, glow: 1 });
  Foes.circle(h.x, h.y, h.z, 3.6, { dmg: 8, harm: 'force', push: 14 }, 0.3);
  Sound.at('aegis', h.x, h.z);
  VFX.punch(0.7, 0.7, 3);
  // the ring is struck out of the ground
  for (let i = FX.n(46); i > 0; i--) { const a = R(TAU), c = Math.cos(a), s = Math.sin(a); FX.add.spawn(h.x + c * RAD, h.y + R(0.02, 0.2), h.z + s * RAD, c * R(0.4, 2.6) + RS(0.2), R(0.8, 3.4), s * R(0.4, 2.6) + RS(0.2), R(0.4, 1), R(0.025, 0.055), 3.2, 2.1, 0.7, 4, 0.8, h.y); }
}
let blows = 0, px = 0, py = 0, pz = 0;
/** Something struck the ward, travelling along (dx, dz): the cells it landed on fill with light, and a ripple runs out from them over the lattice. */
export function aegisStruck(h: Hero, dx: number, dz: number): void {
  const f = h.aegisFx as Fx | null;
  if (f && f.live) {
    const slot = blows++ % 3;
    if (slot === 0) f.u.uK2.value.set(-dx, -dz, f.age, 1); else (slot === 1 ? f.u.uCa : f.u.uCb).value.set(-dx, -dz, f.age);
  }
  // where on the dome it landed
  const l = Math.hypot(0.8, 0.6), ux = -dx * 0.8 / l, uy = 0.6 / l, uz = -dz * 0.8 / l, x = h.x + ux * RAD, y = h.y + uy * TALL, z = h.z + uz * RAD;
  VFX.flash(x, y, z, 1, 0.82, 0.5, 15, 7, 0.32, { pow: 2, glow: 1 });
  VFX.flare(x, y, z, 1.7, 1, 0.84, 0.52, 0.12, -dz, dx, 1);
  Sound.at('aegis_hit', h.x, h.z);
  VFX.punch(dx, dz, 3);
  // what it turned comes off the place as sparks, back the way it came
  for (let i = FX.n(26); i > 0; i--) FX.add.spawn(x + RS(0.3), y + RS(0.35), z + RS(0.3), -dx * R(1, 5) + RS(2.4), R(0.2, 3.6), -dz * R(1, 5) + RS(2.4), R(0.2, 0.6), R(0.025, 0.055), 3.4, 2.3, 0.8, 7, 1.2, h.y);
}
