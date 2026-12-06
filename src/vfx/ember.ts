// Ember: the fire the knight's blade throws. Three studies carry it.
//   volumes/14 soot flame    -> the sheet of fire a great swing leaves standing in the air (and the soot it turns to)
//   volumes/19 shock cells   -> the lance, once: its core still breathes along its length, but it is rebuilt to be read from behind
//   wear/15 charring front   -> the burn either leaves on the ground: cracked char, embers in the cracks, a glowing edge
import { Sound } from '../audio/sound';
import { Clock } from '../core/clock';
import { Foes } from '../foes/foes';
import { Vector3 } from 'three';
import { R, RS, clamp, lerp, sat } from '../core/math';
import { FX } from '../engine/particles';
import type { Hero } from '../hero/hero';
import { blast } from './blast';
import { VFX } from './stage';

/** Half the side of the square of ground an arc of fire may cover, and half the height of the air above it. */
const HALF = 4.6, HH = 1.5;

// The study's plume stands on a straight axis; here that axis is bent into the arc the blade swept, so the same
// noise-eaten column becomes a curved sheet: narrow at the foot, bellying out, its lower part flame (brightest along
// the edges, where the study puts its filaments) and its top the cooler soot that hides the fire behind it. Each part
// of the arc keeps its own clock, started when the blade passed it: the sheet stands up behind the blade, burns down
// from the end that was lit first, and rolls outward as it goes.
//   uK: angle the sweep begins at, angle it ends at, radius it is lit at, height of the flames (m)
//   uK2: how much soot, seconds the sweep takes, how thick the sheet is, how far it rolls out (m)
const FLAME = /* glsl */ `
void medium(vec3 p, out vec3 em, out vec3 sc, out vec3 ex){
  em = vec3(0.); sc = vec3(0.); ex = vec3(0.);
  vec2 w = p.xz*${HALF.toFixed(1)}; float r = length(w), y = (p.y + 1.)*${HH.toFixed(1)};
  if (abs(r - uK.z - .5*uK2.w - .3) > 1.25 + .5*uK2.w) return;
  float th = atan(w.x, w.y), u = (th - uK.x)/(uK.y - uK.x);
  if (u < -.08 || u > 1.08) return;
  float a = uAge - uK2.y*clamp(u, 0., 1.);                          // how long ago the blade passed this part
  if (a <= 0.) return;
  float end = uLife - uK2.y, L = end*.6;
  float burn = smoothstep(0., .03, a)*(1. - smoothstep(.16, L, a));
  float s = th*uK.z, rise = 3.3*a + 1.2*a*a;
  // tongues: the top of the sheet is ragged, and what is left of it late is a few separate flames
  float lick = grain(vec3(s*2.2 + uSeed, a*1.5, 3.7));
  float top = uK.w*smoothstep(0., .07, a)*(1. - .45*smoothstep(.2, L, a))*(.42 + 1.1*lick);
  float h = 1.25*y/max(top, .02);
  if (h > 2.1) return;
  float noise = billow(vec3(s*2.3, y*1.6 - rise, r*2.4 + uSeed)*1.5);
  float axis = uK.z + uK2.w*(1. - exp(-a*4.2)) + .16*h*h + .07*sin(2.6*s + 4.*h - 2.2*rise);
  float width = uK2.z*(.075 + .17*sin(1.55*min(h, 1.9)));
  float q = abs(r - axis)/width;
  float ends = smoothstep(-.08, .03, u)*(1. - smoothstep(.97, 1.08, u));
  float plume = smoothstep(-.35, .36, 1. - q + 1.7*(noise - .5))*ends;
  float flame = plume*(1. - smoothstep(.28, 1.44, h + .42*(.5 - noise)));
  float soot = plume*smoothstep(.45, 1.15, h)*(1. - smoothstep(1.55, 2., h))*smoothstep(.06, .3, a)*(1. - smoothstep(L*.8, end, a))*uK2.x;
  float edge = gauss((q - .72 - .36*(noise - .5))/.24);
  flame *= (.32 + 1.4*edge)*burn;
  vec3 fire = mix(vec3(5.4, 1.9, .25), vec3(2.5, .33, .035), smoothstep(.1, .93, h));
  ex = vec3(2.4*soot + .7*flame);
  // soot has no light of its own: the fire under it warms its belly, the cold of the void finds the rest
  sc = .82*soot*(vec3(2.2, .7, .16)*exp(-1.5*h)*burn + vec3(.03, .04, .065));
  em = fire*flame*(.35 + 1.65*noise)*2.5;
}`;

// The study chars a billet from one end: a noisy front crosses the wood, behind it the surface breaks into cells of
// charcoal with light in the gaps, and the front itself is a thin bright line. Here the front is wherever the fire
// reached, and the ground is whatever the scene has there. The cells are broken up more than the study's (two sizes,
// warped, and the light left in them is patchy): its even grid suits a plank, not a floor seen from afar.
export const CHAR = /* glsl */ `
vec3 charCells(vec2 p){ vec2 k = floor(p); float first = 9., second = 9., seed = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){ vec2 id = k + vec2(x, y), v = id + .08 + .84*hash2(id) - p; float d = dot(v, v);
    if (d < first){ second = first; first = d; seed = hash(id + 3.9); } else second = min(second, d); }
  return vec3(sqrt(second) - sqrt(first), sqrt(first), seed); }
float roughness(vec2 g){ return .5*(fbm(g*1.7 + uSeed) - .5) + .2*(fbm(g*6.) - .5) + .04*(fbm(g*31.) - .5); }
// g: the ground; burnt: how charred this spot is; f: metres to the front (negative behind it); edge: where the front
// may glow; a: seconds since the fire came; heat: what is left of it; fade: what is left of the mark; scn: the scene
vec4 charred(vec2 g, float burnt, float f, float edge, float a, float heat, float fade, vec3 scn){
  float grit = fbm(g*61.), ash = fbm(g*5.3 + 3.1);
  vec2 warp = vec2(fbm(g*2.1 + 11.), fbm(g*2.1 + 37.)) - .5;
  vec3 big = charCells(g*4.6 + 1.7*warp), small = charCells(g*12.5 + 2.6*warp.yx + 5.);
  float crack = exp(-big.x*13.) + .4*exp(-small.x*19.)*smoothstep(.3, .65, ash);
  vec3 coal = mix(vec3(.085, .08, .078), vec3(.3, .285, .26), smoothstep(.38, .78, ash + .16*(big.z - .5)));
  coal *= (.6 + .55*grit)*(1. - .7*min(crack, 1.));
  // the char is lit by whatever lights the ground under it
  float lum = dot(scn, vec3(.3, .5, .2));
  float cover = burnt*fade*(.74 + .16*smoothstep(.01, .2, big.x));
  vec3 add = coal*lum*1.5*cover;
  // heat: strongest just behind the front, and what is left of it later lies in patches
  float patchy = mix(smoothstep(.36, .7, fbm(g*1.5 + uSeed*.7)), 1., exp(-a*3.));
  float ember = (exp(-abs(f + .12)*5.5) + .16)*(.25 + .75*patchy)*heat;
  add += (vec3(1.03, .257, .038)*pow(min(crack, 1.), .9) + vec3(.64, .107, .011)*exp(-big.x*4.5)*.3)*ember*burnt*4.2;
  add += vec3(.61, .167, .034)*exp(-abs(f)*30.)*(.2 + .8*grit)*edge*heat*heat*5.;
  return vec4(add, 1. - cover);
}
float heatLeft(float a){ return (exp(-a*2.1) + .5*(1. - smoothstep(0., .4, a)))*(1. - smoothstep(2.4, 4., a)); }
float markLeft(float a){ return smoothstep(0., .08, a)*(1. - smoothstep(uLife - 4.5, uLife - .2, uAge)); }`;

// The burn a sweep of fire leaves: the ring it rolled out along.
//   uK: begin angle, end angle, radius the fire was lit at, how far it rolled.  uK2: heat, seconds the sweep took
const SCORCH = /* glsl */ `${CHAR}
vec4 mark(vec3 q, vec3 P, vec3 scn){
  vec2 w = q.xz*${HALF.toFixed(1)}; float r = length(w), th = atan(w.x, w.y), u = (th - uK.x)/(uK.y - uK.x);
  if (u < -.2 || u > 1.2 || r > uK.z + uK.w + .8) return vec4(0., 0., 0., 1.);
  float a = uAge - uK2.y*clamp(u, 0., 1.);
  if (a <= 0.) return vec4(0., 0., 0., 1.);
  vec2 g = P.xz; float rough = roughness(g);                        // the grain of the burn belongs to the ground, not to the swing
  float ends = smoothstep(-.02, .14, min(u, 1. - u)*abs(uK.y - uK.x)*max(r, .6) + rough*.9);
  float f = r - (uK.z + .12 + uK.w*(1. - exp(-a*4.2))) + rough;     // the front: negative is burnt
  float inner = uK.z - .55 - r + rough*.7;
  float burnt = (1. - smoothstep(-.04, .05, f))*(1. - smoothstep(-.1, .12, inner))*ends;
  if (burnt <= .001 && abs(f) > .25) return vec4(0., 0., 0., 1.);
  return charred(g, burnt, f, ends, a, uK2.x*heatLeft(a), markLeft(a), scn);
}`;

// The lance. The study's jet was a thin thing, read from the side; the knight is watched from behind and above, where a
// thin line running away from the eye is nothing at all. So this one is built to be seen along its length as well as
// across it: a white-gold core thick enough to be a disc of light end-on, and round it a sheath of flame that opens
// out like a horn toward its far end and stands taller above the core than below it. The sheath has two lobes that
// wind round the core as they go, so from any side its outline is a twisting band and not a tube. It is fired (its
// head runs out from the blade), it holds, and then it does not go out: the core dies from the blade outward and the
// flames lift off the line, redden and tear apart.
//   uK: its length (m), how far its head has got (m), where its core now begins (m), brightness
//   uK2: how far the fire has streamed (m), how far gone it is (0..1), how far the lobes have turned.  uCa: the core's colour
const LW = 1, LH = 1.25, LOFF = 0.45;                                // half its box across and up (m); how far the core lies under the middle of it
const SHAFT = /* glsl */ `
void medium(vec3 p, out vec3 em, out vec3 sc, out vec3 ex){
  em = vec3(0.); sc = vec3(0.); ex = vec3(0.);
  float xm = (p.z*.5 + .5)*uK.x;
  if (xm > uK.y + .5) return;
  float gone = uK2.y, al = xm/uK.x;
  vec2 c = vec2(p.x*${LW.toFixed(2)}, p.y*${LH.toFixed(2)} + ${LOFF.toFixed(2)});
  float R = (.24 + .46*al)*(1. + .25*gone);
  // flames stand up: the sheath is taller above the core than it is wide
  vec2 ce = vec2(c.x, c.y > 0. ? c.y/(1.3 + .5*gone) : c.y*1.4); float r2 = dot(ce, ce);
  if (r2 > R*R*3.3) return;
  float r = sqrt(r2), n = billow(vec3(c.x*2.3, c.y*2.3 - 2.2*uAge, xm*1.05 - uK2.x) + uSeed);
  float tw = 3.4*xm - 2.*uK2.z, lobe = .5 + .5*((ce.x*ce.x - ce.y*ce.y)*cos(tw) + 2.*ce.x*ce.y*sin(tw))/max(r2, 1e-4);
  float q = r/(R*(.5 + .68*lobe*(1. - .5*gone)));
  float head = 1. - smoothstep(uK.y - 1., uK.y + .4, xm + 1.1*(n - .5)), far = 1. - smoothstep(uK.x - 1.4, uK.x - .1, xm + 1.3*(n - .5));
  float near = smoothstep(uK.z*.4 - .3, uK.z*.4 + .7, xm + .9*(n - .5));
  float plume = smoothstep(-.3, .34, 1. - q + (1.9 + 1.1*smoothstep(0., R, c.y))*(n - .5) - 1.05*gone)*head*far*near;
  float flame = plume*(.3 + 1.35*gauss((q - .7 - .34*(n - .5))/.26));
  float rc = (.095 + .05*al)*(1. + .22*sin(xm*4.6 - uK2.x*1.7)), d0 = length(c)/rc;
  float core = d0 < 2.4 ? gauss(d0)*sq(1. - gone)*smoothstep(uK.z - .1, uK.z + .5, xm)*(1. - smoothstep(uK.y - .5, uK.y, xm))*(1. - smoothstep(uK.x - .7, uK.x - .05, xm)) : 0.;
  vec3 fire = mix(vec3(4.5, 1.05, .085), vec3(1.9, .16, .012), smoothstep(.1, 1., .85*q + .8*gone + .3*(.5 - n)));
  em = (fire*flame*(.3 + 1.7*n)*.56 + uCa*core*9.)*uK.w;
  // the core is thick enough to hide what is behind it: seen end-on it is as bright as it is from the side, and no brighter
  ex = vec3(1.3*flame + 9.*core);
}`;

// The burn under the lance. The fire passed over the ground, it was not ruled on it: what it leaves wanders, swells,
// breaks off in places and is never quite black (a straight dark bar across the floor reads as a fault in the picture).
// While the lance burns overhead the ground under its whole length is lit by it, and the wet shows that as a road of
// light; a point light or two cannot reach that far, so the mark carries the rest.
//   uK: length (m), speed of the fire's head (m/s), half the width of the burn (m), half the width of its box (m).  uK2: heat, light
const SEAR = /* glsl */ `${CHAR}
vec4 mark(vec3 q, vec3 P, vec3 scn){
  float x = (q.z*.5 + .5)*uK.x, z = q.x*uK.w, a = uAge - x/uK.y;
  if (a <= 0.) return vec4(0., 0., 0., 1.);
  vec2 g = P.xz; float rough = roughness(g), along = x/uK.x;
  float lit = uK2.y*exp(-z*z/(.5 + 1.1*along))*smoothstep(0., .05, a)*exp(-a*2.6)*smoothstep(0., .8, x)*(1. - smoothstep(uK.x - 1.2, uK.x, x));
  vec3 glow = (vec3(1., .4, .085)*(.25 + dot(scn, vec3(1.6))) + vec3(.5, .13, .02)*fbm(g*3. - vec2(0., uAge*.6)))*lit;
  float wander = .42*(fbm(g*.55 + uSeed) - .5) + .3*rough;
  float broken = smoothstep(.3, .6, fbm(g*.85 + uSeed*1.7 + 4.) + .3*(1. - along));
  float wide = uK.z*(.5 + 1.7*fbm(g*.7 + 9. + uSeed))*(.6 + .4*smoothstep(0., 2.5, x));
  float ends = smoothstep(0., .6, x + rough)*(1. - smoothstep(uK.x*.5, uK.x - .2, x + 2.*rough));
  float f = abs(z + wander) - wide + .3*rough;
  float burnt = (1. - smoothstep(-.2, .12, f))*ends*broken;
  if (burnt <= .001 && abs(f) > .25) return vec4(glow, 1.);
  vec4 ch = charred(g, burnt*.6, f, ends*broken, a, uK2.x*heatLeft(a), markLeft(a), scn);
  return vec4(ch.rgb + glow, ch.a);
}`;

VFX.volume('flame', FLAME, { steps: 30, unit: 0.9, pool: 3, order: 10 });
VFX.decal('scorch', SCORCH, { pool: 5 });
VFX.volume('lance', SHAFT, { steps: 22, pool: 2, order: 11 });
VFX.decal('sear', SEAR, { pool: 4 });

/**
 * A swing that throws fire: a sheet of flame along the arc from angle `from` to `to` (about `yaw`, the way the knight
 * faces), lit as the blade passes over `sweep` seconds, rolling outward from `reach`, and the burn it leaves.
 * `power` 0..1 scales its height, how far it rolls and how long it lasts.
 */
export function emberWave(x: number, y: number, z: number, yaw: number, from: number, to: number, reach: number, sweep: number, power = 1): void {
  Sound.at('cleave', x, z, 0.6 + 0.4 * power);
  const roll = 1.25 * power, life = 0.72 + 0.62 * power;
  const head = (t: number): number => lerp(from, to, sat(t / sweep));
  const fl = VFX.spawn('flame', x, y + HH, z, yaw, HALF, HH, HALF, life);
  fl.u.uK.value.set(from, to, reach + 0.1, 0.5 + 0.55 * power); fl.u.uK2.value.set(0.35 + 0.65 * power, sweep, 0.75 + 0.5 * power, roll);
  if (power > 0.5) {
    const sc = VFX.spawn('scorch', x, y, z, yaw, HALF, 0.9, HALF, 9 + 4 * power);
    sc.u.uK.value.set(from, to, reach + 0.1, roll); sc.u.uK2.value.set(power, sweep, 0, 0);
  }
  // the light of it: a hard flare that rides the blade, then the glow of the sheet
  const mid = (from + to) / 2, mx = x + Math.sin(yaw + mid) * reach * 0.8, mz = z + Math.cos(yaw + mid) * reach * 0.8;
  const fa = VFX.flash(mx, y + 1.1, mz, 1, 0.5, 0.17, 12 + 26 * power, 6 + 5 * power, 0.45 + 0.5 * power, { pow: 2.2, glow: 1 + 2.5 * power });
  fa.tick = (f) => { const a = head(f.age), rr = (reach + roll * (1 - Math.exp(-f.age * 4.2))) * 0.75; f.src.x = x + Math.sin(yaw + a) * rr; f.src.z = z + Math.cos(yaw + a) * rr; };
  fa.tick(fa, 0);
  if (power > 0.5) VFX.haze(mx, y + 0.6, mz, 2.2, 0.9 * power, 1.4);
  // sparks torn off the arc, and cinders that hang in the air after
  const n = FX.n(8 + 48 * power);
  for (let i = 0; i < n; i++) {
    const a = yaw + lerp(from, to, R()), c = Math.cos(a), s = Math.sin(a), rr = reach + RS(0.25), v = R(2.5, 8) * (0.6 + 0.4 * power);
    FX.add.spawn(x + s * rr, y + R(0.15, 1.1), z + c * rr, s * v + RS(0.8), R(0.6, 3.6), c * v + RS(0.8), R(0.35, 1.05), R(0.035, 0.08), 7.5, R(2.2, 4), 0.7, 7, 2.2, y, 1);
  }
  for (let i = 0; i < n * 0.5; i++) {
    const a = yaw + lerp(from, to, R()), rr = reach + R(1.6) * power;
    FX.add.spawn(x + Math.sin(a) * rr, y + R(0.2, 1.4), z + Math.cos(a) * rr, RS(0.3), R(0.4, 1.3), RS(0.3), R(1.2, 2.8), R(0.03, 0.06), 6, 2.1, 0.5, -0.4, 0.6);
  }
}

const LANCE = 8, HEAD = 70, HOLD = 0.3, BLADE = 1.3, DIES = 0.78;
const _tip = new Vector3();

/**
 * The tell: the blade takes fire as it is drawn back. Light gathers on it and on the wet ground round the knight's
 * feet, cinders are pulled in to its point, and it glints once just before the thrust.
 */
export function lanceDraw(h: Hero): void {
  h.at('blade', _tip, 0, 0, BLADE * 0.6);
  let glinted = false;
  const lit = VFX.flash(_tip.x, _tip.y, _tip.z, 1, 0.5, 0.15, 30, 7.5, 0.4, { rise: 0.28, pow: 0.5, glow: 2.6 });
  lit.tick = (f) => {
    if (h.state !== 'cast') { f.age = f.life; return; }
    const k = sat(f.age / 0.3);
    h.at('blade', _tip, 0, 0, BLADE * 0.6); f.src.x = _tip.x; f.src.y = _tip.y; f.src.z = _tip.z;
    h.flare = Math.max(h.flare, 7 * k);
    h.at('blade', _tip, 0, 0, BLADE);
    for (let i = 0; i < 3; i++) {
      const a = R(6.283), b = R(-0.5, 1.1), rr = R(0.7, 1.5), cx = Math.cos(a) * Math.cos(b) * rr, cy = Math.sin(b) * rr, cz = Math.sin(a) * Math.cos(b) * rr;
      FX.add.spawn(_tip.x + cx, _tip.y + cy, _tip.z + cz, -cx * 5.5, -cy * 5.5, -cz * 5.5, 0.17, R(0.04, 0.08), 8, R(2.4, 4.4), 0.8, 0, 0);
    }
    if (!glinted && f.age > 0.2) { glinted = true; VFX.flare(_tip.x, _tip.y, _tip.z, 3, 1, 0.62, 0.25, 0.17, Math.sin(h.aimYaw), Math.cos(h.aimYaw), 1.4); }
  };
}

/** The lance: fire from the point of the knight's blade to what it is aimed at, bursting on each thing it reaches. */
export function emberLance(h: Hero): void {
  const yaw = h.aimYaw, dx = Math.sin(yaw), dz = Math.cos(yaw), life = HOLD + DIES;
  const hx = h.x, hz = h.z, inWay = Foes.along(h.x, h.y, h.z, yaw, LANCE + 1.2, 0.8);
  h.at('blade', _tip, 0, 0, BLADE);
  let ax = _tip.x, ay = Math.max(_tip.y, h.y + 0.5), az = _tip.z;
  const x0 = ax, y0 = ay, z0 = az;
  // It is a line from the blade to what it hits. A thing that stands over the knight is struck where its body is, not
  // between its legs, so the lance lifts toward the first thing in its way: which also lifts it clear of the knight's
  // own back, for the eye behind him.
  let rise = 0.07;
  for (const q of inWay) if (q.f.alive) { rise = clamp((q.f.y + q.f.def.height * 0.55 - ay) / Math.max(2, q.d), -0.06, 0.4); break; }
  const pitch = Math.atan(rise), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const bx = ax + dx * cp * LANCE, by = ay + sp * LANCE, bz = az + dz * cp * LANCE;
  // (its box is set a little above its line: the flames stand taller over the core than they hang under it)
  const ox = -sp * dx * LOFF, oy = cp * LOFF, oz = -sp * dz * LOFF;
  const shaft = VFX.spawn('lance', ax, ay, az, yaw, LW, LH, LANCE / 2, life);
  shaft.u.uCa.value.set(6.2, 4.2, 1.65);
  let struck = 0, ended = false;
  shaft.tick = (f) => {
    const t = f.age, head = 0.5 + HEAD * t;
    // it stays on the point of the blade while the knight holds the thrust, and on what it struck at the other end
    if (h.state === 'cast' && t < HOLD) { h.at('blade', _tip, 0, 0, BLADE); ax = _tip.x; ay = Math.max(_tip.y, h.y + 0.5); az = _tip.z; }
    // as it dies the fire lifts off its line, the far end of it most
    const gone = sat((t - HOLD) / DIES), up = 0.85 * gone;
    VFX.span(f, ax + ox, ay + oy + up * 0.4, az + oz, bx + ox, by + oy + up * 1.4, bz + oz, LW, LH);
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    f.u.uK.value.set(len, Math.min(len + 1, head), Math.max(0, t - HOLD) * 30, (0.86 + 0.14 * Math.sin(t * 80)) * (1 - 0.35 * gone));
    f.u.uK2.value.set(21 * t, gone, 11 * t, 0);
    // the fire bursts on each thing it reaches, in the order it reaches them
    while (struck < inWay.length && inWay[struck].d <= head) {
      const near = clamp(inWay[struck].d / 6, 0.45, 1), e = inWay[struck++].f;
      if (!e.alive) continue;
      const first = !ended, big = e.r > 0.6, ex = e.x - dx * e.r * 0.6, ez = e.z - dz * e.r * 0.6, ey = e.y + e.def.height * 0.55;
      const died = e.take({ dmg: 70, harm: 'fire', push: 11, burn: 2.6 }, hx, hz, dx, dz) && !e.alive;
      // what it kills goes up with its own boiler; what stands takes the burst on its plate
      if (!died) blast(ex, ey, ez, first ? (big ? 1.2 : 1) : 0.85, dx, dz);
      // (the ball of fire is kept modest: it is marched, and costs by its size. The instant of the hit is a card of light, which costs nothing)
      // (and smaller the nearer it is to the knight, who must not be lost behind it)
      if (first) VFX.flare(ex, ey, ez, (big ? 7 : 3.4) * near, 1, 0.66, 0.3, 0.16, dx, dz, 1.3);
      Sound.at('blast', ex, ez, first ? 1 : 0.6, R(0.9, 1.12));
      if (first) Clock.hitstop(0.07);
      ended = true;
    }
    // with nothing in its way it still ends in something: the fire bursts where it runs out
    if (!ended && head >= LANCE) { ended = true; blast(bx, by, bz, 1, dx, dz); Sound.at('blast', bx, bz, 0.5, R(1, 1.15)); }
  };
  shaft.tick(shaft, 0);
  Sound.at('lance', h.x, h.z);
  const sear = VFX.spawn('sear', x0 + dx * LANCE / 2, h.y, z0 + dz * LANCE / 2, yaw, 1.7, 0.9, LANCE / 2, 7.5);
  sear.u.uK.value.set(LANCE, HEAD * 0.5, 0.24, 1.7); sear.u.uK2.value.set(0.9, 1, 0, 0);
  // light: a hard bloom at the blade, and the glow of the fire lying along the ground under it
  VFX.flare(x0 + dx * 0.2, y0, z0 + dz * 0.2, 3, 1, 0.6, 0.24, 0.13, dx, dz, 1.1);
  VFX.flash(x0 + dx * 0.4, y0 + 0.2, z0 + dz * 0.4, 1, 0.55, 0.2, 44, 8, 0.5, { pow: 2, glow: 3 });
  const run = VFX.flash(x0, h.y + 1, z0, 1, 0.5, 0.17, 34, 10, life, { pow: 1.3, glow: 2.6 });
  run.tick = (f) => { const d = Math.min(LANCE * 0.55, 1.5 + 40 * f.age); f.src.x = x0 + dx * d; f.src.z = z0 + dz * d; };
  VFX.haze(x0 + dx * 2, y0, z0 + dz * 2, 1.7, 0.85, 1.3); VFX.haze((x0 + bx) / 2 + dx, (y0 + by) / 2, (z0 + bz) / 2 + dz, 2, 0.75, 1.5);
  VFX.punch(-dx, -dz, 6.5);
  h.flare = 9;
  // sparks thrown down its length, and cinders that hang along it and drift up after it has gone
  const n = FX.n(46), ux = dx * cp, uz = dz * cp;
  for (let i = 0; i < n; i++) {
    const d = R(LANCE * 0.85), v = R(5, 17), a = R(6.283), o = R(0.08, 0.3 + 0.06 * d);
    FX.add.spawn(x0 + ux * d + dz * Math.cos(a) * o, y0 + sp * d + Math.sin(a) * o, z0 + uz * d - dx * Math.cos(a) * o, ux * v + RS(1.8), sp * v + R(-0.6, 2.8), uz * v + RS(1.8), R(0.3, 0.8), R(0.03, 0.075), 7.5, R(2.2, 4), 0.7, 5, 2.4, -1000, 1);
  }
  for (let i = 0; i < n * 0.8; i++) {
    const d = R(0.6, LANCE), a = R(6.283), o = R(0.1, 0.35 + 0.09 * d);
    FX.add.spawn(x0 + ux * d + dz * Math.cos(a) * o, y0 + sp * d + Math.abs(Math.sin(a)) * o * 1.6, z0 + uz * d - dx * Math.cos(a) * o, RS(0.5) + ux * R(0, 1.5), R(0.5, 1.9), RS(0.5) + uz * R(0, 1.5), R(1.1, 2.6), R(0.035, 0.07), 6.5, 2.2, 0.5, -0.5, 0.7, -1000, 0.8);
  }
}
