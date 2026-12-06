// Pyre Cleave: the great cut, with fire in it. The blade takes fire as it comes round over the head; the cut leaves a
// sheet of flame along its own arc (vfx/ember.ts), and from that arc a wall of fire runs out along the ground the way
// the knight faces: a crescent, its middle leading and its horns trailing, taller than he is where it passes and
// burning low behind itself for a breath after. It is fire and not a blast: nothing of it is a ring or a ball. What it
// reaches is set alight as the front crosses it, in the order it reaches them.
import { Vector3 } from 'three';
import { Sound } from '../audio/sound';
import { Clock } from '../core/clock';
import { R, RS, lerp, sat } from '../core/math';
import { FX } from '../engine/particles';
import { SHAKE } from '../engine/view';
import { Foes } from '../foes/foes';
import type { Hero } from '../hero/hero';
import { CHAR, emberWave } from '../vfx/ember';
import { VFX } from '../vfx/stage';

/** `wind`: seconds from the cast to the cut; `len`, `speed`: how far the wall runs and how fast; `half0`, `half1`: half its width at the blade and at its end. */
export const PYRE = { wind: 0.4, len: 13, speed: 21, half0: 1.5, half1: 3.1, dmg: 62 };
/** Half its box across and up (m); how far its horns trail (of their own distance out); seconds the ground burns behind it; where it leaves the blade. */
const HX = 4.3, HY = 1.9, BOW = 0.75, BURN = 1.25, LEAVE = 0.9, BLADE = 1.3;

// The wall. Its box lies along the ground from the knight to where the fire ends: z along it, x across, y up. Every
// part of the ground has its own clock, started when the front crossed it: the fire stands tallest in that instant,
// with a white-gold root, and is down to low tongues a moment later. The tongues belong to the ground (they do not
// slide along with the front), and the noise that eats them climbs, so what is seen is fire standing and rising where a
// thing passed, and not a picture of fire being dragged.
//   uK: length (m), how far the front has run (m), half width at the blade, half width at the end
//   uK2: height of the front (m), brightness, speed (m/s)
const WALL = /* glsl */ `
void medium(vec3 p, out vec3 em, out vec3 sc, out vec3 ex){
  em = vec3(0.); sc = vec3(0.); ex = vec3(0.);
  float zm = (p.z*.5 + .5)*uK.x, xm = p.x*${HX.toFixed(2)}, ym = (p.y + 1.)*${HY.toFixed(2)}, ax = abs(xm);
  float al = zm/uK.x, wide = mix(uK.z, uK.w, al);
  if (ax > wide + .8) return;
  // one noise carries the shape of it: it climbs, and it is stretched upward, so what it cuts out of the fire are tongues
  float n = billow(vec3(xm*1.9, ym*.95 - 5.*uAge, zm*1.9 + uSeed));
  // seconds since the front crossed here. The front is no ruled line: it is ragged, and it leans back as it climbs
  float a = (uK.y - ${BOW.toFixed(2)}*xm*xm/wide - zm)/uK2.z - .028*ym + .03*(n - .5);
  if (a <= 0.) return;
  float spent = 1. - .45*smoothstep(.5, 1., al);                     // it has less in it toward its end
  // the front stands up in a stride and is down again in two, and its top changes as it runs
  float tongue = grain(vec3(xm*1.5 + uSeed, uAge*3.5, 7.1)), up = 1. - exp(-a*40.), swell = up*exp(-a*12.);
  // behind it the ground burns in patches (they belong to the ground, and do not slide with the front), low, and goes out
  float lies = smoothstep(.42, .75, grain(vec3(xm*1.3 + uSeed, zm*1.3, 2.3)) + .3*exp(-a*3.));
  float top = uK2.x*spent*(swell*(1.15 + 1.1*tongue) + .27*up*exp(-a*2.4)*lies);
  if (ym > top*1.5 + .05) return;
  float h = ym/max(top, .03);
  float side = 1. - smoothstep(wide - .55, wide + .2, ax + 1.2*(n - .5));
  float near = smoothstep(.4, 1.3, zm + .5*(n - .5)), far = 1. - smoothstep(uK.x - 1.4, uK.x - .1, zm + 1.2*(n - .5));
  // solid at the foot, and the higher the more of it is the gaps between tongues
  float body = smoothstep(0., .2, n - (.2 + .42*h))*smoothstep(1.5, 1.15, h)*side*near*far;
  float flame = body*(1. - smoothstep(${(BURN * 0.5).toFixed(2)}, ${BURN.toFixed(2)}, a));
  // the root of the front in the instant it passes: white gold, a hand high
  float root = side*near*far*up*exp(-a*26.)*smoothstep(.55, .05, h);
  vec3 fire = mix(vec3(5.4, 1.9, .25), vec3(2.5, .33, .035), smoothstep(.06, .95, h + .25*(.5 - n)));
  // (it is looked at along its length as often as across it: it is thick enough to hide itself, so a depth of it is
  // the colour of fire and not white, and what burns behind the front is duller than the front)
  em = (fire*flame*(.35 + 1.65*n)*1.5*(.45 + .55*exp(-a*10.)) + vec3(7.5, 4.3, 1.45)*root*(.55 + .9*n))*uK2.y;
  ex = vec3(1.25*flame + 1.6*root);
}`;

// What it leaves on the ground: a swath of char as wide as the wall was, never a ruled band (it is broad where the fire
// was fiercest and breaks up toward its horns and its end), and while the wall is passing, the light of it on the
// ground under and ahead of it.
//   uK: length (m), speed (m/s), wide width at the blade, wide width at the end.  uK2: heat, light
const MARK = /* glsl */ `${CHAR}
vec4 mark(vec3 q, vec3 P, vec3 scn){
  float zm = (q.z*.5 + .5)*uK.x, xm = q.x*${HX.toFixed(2)}, al = zm/uK.x, wide = mix(uK.z, uK.w, al);
  float a = uAge - (zm - ${LEAVE.toFixed(2)} + ${BOW.toFixed(2)}*xm*xm/wide)/uK.y;
  if (a <= 0.) return vec4(0., 0., 0., 1.);
  vec2 g = P.xz; float rough = roughness(g);
  float lit = uK2.y*exp(-a*5.)*smoothstep(0., .04, a)*(1. - smoothstep(wide*.5, wide + 1.3, abs(xm)))*smoothstep(.3, 1.5, zm)*(1. - smoothstep(uK.x - 1.6, uK.x + .2, zm));
  vec3 glow = (vec3(1., .4, .085)*(.25 + dot(scn, vec3(1.6))) + vec3(.5, .13, .02)*fbm(g*3. - vec2(0., uAge*.6)))*lit;
  float broken = smoothstep(.25, .6, fbm(g*.8 + uSeed*1.7 + 4.) + .35*(1. - al) - .22*abs(xm)/wide);
  float ends = smoothstep(.5, 1.6, zm + rough)*(1. - smoothstep(uK.x*.6, uK.x - .1, zm + 2.*rough));
  float f = abs(xm) - wide*(.5 + .5*fbm(g*.6 + 9. + uSeed)) + .5*rough;
  float burnt = (1. - smoothstep(-.25, .15, f))*ends*broken;
  if (burnt <= .001 && abs(f) > .25) return vec4(glow, 1.);
  vec4 ch = charred(g, burnt*.55, f, ends*broken, a, uK2.x*heatLeft(a), markLeft(a), scn);
  return vec4(ch.rgb + glow, ch.a);
}`;
VFX.volume('pyre', WALL, { steps: 40, pool: 2, order: 11 });
VFX.decal('pyremark', MARK, { pool: 2 });

const _tip = new Vector3();

/**
 * The tell: the blade takes fire as it is brought round. Light gathers on it, cinders are drawn in to its edge, and it
 * glints once just before the cut.
 */
export function pyreDraw(h: Hero): void {
  h.at('blade', _tip, 0, 0, BLADE * 0.6);
  let glinted = false;
  Sound.at('lance', h.x, h.z, 0.35, 0.62);
  const lit = VFX.flash(_tip.x, _tip.y, _tip.z, 1, 0.5, 0.15, 13, 6, PYRE.wind + 0.06, { rise: PYRE.wind * 0.8, pow: 0.5, glow: 2.2 });
  lit.tick = (f) => {
    if (h.state !== 'cast') { f.age = f.life; return; }
    const k = sat(f.age / PYRE.wind);
    h.at('blade', _tip, 0, 0, BLADE * 0.6); f.src.x = _tip.x; f.src.y = _tip.y; f.src.z = _tip.z;
    h.flare = Math.max(h.flare, 5 * k);
    // cinders drawn in along the whole edge, and a few shaken off it as it moves
    for (let i = 0; i < 3; i++) {
      h.at('blade', _tip, 0, 0, R(0.35, BLADE));
      const a = R(6.283), b = R(-0.5, 1.1), rr = R(0.6, 1.4), cx = Math.cos(a) * Math.cos(b) * rr, cy = Math.sin(b) * rr, cz = Math.sin(a) * Math.cos(b) * rr;
      FX.add.spawn(_tip.x + cx, _tip.y + cy, _tip.z + cz, -cx * 5.5, -cy * 5.5, -cz * 5.5, 0.17, R(0.04, 0.08), 8, R(2.4, 4.4), 0.8, 0, 0);
    }
    if (k > 0.35) { h.at('blade', _tip, 0, 0, R(0.3, BLADE)); FX.add.spawn(_tip.x, _tip.y, _tip.z, RS(0.8), R(0.4, 1.6), RS(0.8), R(0.3, 0.7), R(0.03, 0.06), 7.5, R(2.2, 3.6), 0.6, -0.6, 0.8); }
    if (!glinted && f.age > PYRE.wind - 0.13) { glinted = true; h.at('blade', _tip, 0, 0, BLADE); VFX.flare(_tip.x, _tip.y, _tip.z, 2.6, 1, 0.62, 0.25, 0.15, Math.cos(h.yaw), -Math.sin(h.yaw), 1.3); }
  };
}

/** The cut: fire along the blade's arc, and the wall that leaves it. */
export function pyreCleave(h: Hero): void {
  const yaw = h.yaw, dx = Math.sin(yaw), dz = Math.cos(yaw), x0 = h.x, z0 = h.z, g0 = h.y;
  // how far the ground lets it run: to a wall or a drop, and no farther; and how the ground lies to there
  let len = PYRE.len, g1 = g0;
  for (let d = 0.5, gp = g0; d <= PYRE.len; d += 0.5) {
    const g = h.floorAt(x0 + dx * d, z0 + dz * d);
    if (g === null || Math.abs(g - gp) > 0.9) { len = Math.max(5, d - 0.25); break; }
    gp = g; g1 = g;
  }
  const life = (len - LEAVE) / PYRE.speed + BURN + 0.25;
  // the edge itself, on whatever stands inside the cut
  Foes.arc(x0, g0, z0, yaw, 2.3, -1.9, h.reach * 1.3 + 0.25, { dmg: 26, harm: 'steel', push: 5, blade: 2 });
  emberWave(x0, g0, z0, yaw, 2.3, -1.9, h.reach * 0.92, 0.07, 0.5);
  // the wall
  const wall = VFX.spawn('pyre', 0, 0, 0, 0, 1, 1, 1, life);
  VFX.span(wall, x0, g0 + HY - 0.12, z0, x0 + dx * len, g1 + HY - 0.12, z0 + dz * len, HX, HY);
  wall.u.uK.value.set(len, LEAVE, PYRE.half0, PYRE.half1); wall.u.uK2.value.set(1.6, 1, PYRE.speed, 0);
  const inWay = Foes.along(x0, g0, z0, yaw, len, PYRE.half1);
  let struck = 0, first = true, shed = 0;
  wall.tick = (f, dt) => {
    const front = LEAVE + PYRE.speed * f.age;
    f.u.uK.value.y = front;
    while (struck < inWay.length && inWay[struck].d <= front) {
      const q = inWay[struck++], e = q.f;
      if (!e.alive) continue;
      // (the wall is narrower where it leaves the blade than where it ends)
      if (Math.abs((e.x - x0) * dz - (e.z - z0) * dx) > lerp(PYRE.half0, PYRE.half1, sat(q.d / len)) + e.r) continue;
      const ex = e.x - dx * e.r * 0.5, ez = e.z - dz * e.r * 0.5, top = e.def.height;
      if (!e.take({ dmg: PYRE.dmg * (1 - 0.3 * sat(q.d / len)), harm: 'fire', push: 6, burn: 2.6 }, x0, z0, dx, dz)) continue;
      // the fire breaks on it and goes up it
      for (let i = FX.n(16); i > 0; i--) FX.add.spawn(ex + RS(e.r * 0.8), e.y + R(0.1, top * 0.8), ez + RS(e.r * 0.8), dx * R(0.5, 3.5) + RS(1.2), R(1.8, 6), dz * R(0.5, 3.5) + RS(1.2), R(0.3, 0.75), R(0.05, 0.1), 7.5, R(2.2, 4), 0.7, -1.5, 1.2);
      FX.sparks(ex, e.y + top * 0.55, ez, dx * 0.7, 0.5, dz * 0.7, 18, 9, 0.8, e.y, 1.1, [7, 2.6, 0.5]);
      Sound.at('blast', ex, ez, first ? 0.5 : 0.3, R(1.2, 1.4));
      if (first) { Clock.hitstop(0.05); first = false; }
    }
    // cinders torn off the front as it runs, and off the ground it has just lit
    if (front < len) {
      const half = lerp(PYRE.half0, PYRE.half1, sat(front / len)), gy = lerp(g0, g1, sat(front / len));
      shed += dt * 150;
      for (let n = FX.n(Math.floor(shed)); n > 0; n--) {
        const s = RS(half), d = front - (BOW * s * s) / half - R(0.6), v = R(2, 9);
        FX.add.spawn(x0 + dx * d + dz * s, gy + R(0.1, 1.9), z0 + dz * d - dx * s, dx * v + RS(1.4), R(0.8, 4.5), dz * v + RS(1.4), R(0.35, 1), R(0.03, 0.075), 7.5, R(2.2, 4), 0.7, 5, 2.2, gy, 1);
      }
      shed -= Math.floor(shed);
    } else if (f.age < life - 0.5 && R() < dt * 26) {
      // what is left burning throws up the odd cinder till it is out
      const d = R(1.5, len - 0.5), s = RS(lerp(PYRE.half0, PYRE.half1, d / len) * 0.8);
      FX.add.spawn(x0 + dx * d + dz * s, lerp(g0, g1, d / len) + R(0.1, 0.5), z0 + dz * d - dx * s, RS(0.3), R(0.7, 2), RS(0.3), R(0.9, 2), R(0.03, 0.06), 6, 2.1, 0.5, -0.5, 0.7);
    }
  };
  wall.tick(wall, 0);
  const mark = VFX.spawn('pyremark', x0 + (dx * len) / 2, (g0 + g1) / 2, z0 + (dz * len) / 2, yaw, HX, 0.9 + Math.abs(g1 - g0) / 2, len / 2, 8.5);
  mark.u.uK.value.set(len, PYRE.speed, PYRE.half0, PYRE.half1); mark.u.uK2.value.set(0.9, 0.7, 0, 0);
  // the light of it: a hard bloom where it leaves the blade, and one that runs with the front
  VFX.flare(x0 + dx * 1.2, g0 + 1, z0 + dz * 1.2, 3.2, 1, 0.6, 0.24, 0.13, dz, -dx, 1.1);
  const run = VFX.flash(x0 + dx, g0 + 1.1, z0 + dz, 1, 0.5, 0.17, 34, 11, life * 0.75, { pow: 1.5, glow: 2.6 });
  run.tick = (f) => { const d = Math.min(len * 0.8, 1 + PYRE.speed * 0.85 * f.age), k = d / len; f.src.x = x0 + dx * d; f.src.z = z0 + dz * d; f.src.y = lerp(g0, g1, k) + 1.1; };
  VFX.haze(x0 + dx * len * 0.3, lerp(g0, g1, 0.3) + 0.8, z0 + dz * len * 0.3, 2.4, 0.9, 1.6);
  VFX.haze(x0 + dx * len * 0.7, lerp(g0, g1, 0.7) + 0.8, z0 + dz * len * 0.7, 2.6, 0.8, 1.9);
  Sound.at('lance', x0, z0, 0.8, 0.82);
  VFX.punch(-dx, -dz, 5); SHAKE.add(0.07);
  h.flare = 9;
}
