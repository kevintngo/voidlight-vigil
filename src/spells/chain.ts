// Chain Lightning. Current thrown from the open hand: it goes to whoever stands nearest the way it was thrown, and
// from that one to the next within reach, and the next, each leap a little weaker than the last and never to the same
// one twice. A bolt is not a line. It is drawn as a run of short arcs between kinks (vfx/arc.ts draws each: strands
// thrown again thirty times a second), with a fork or two that go nowhere, and it is struck three times, each fainter
// than the last and along another path: the stutter lightning has. It stays long enough to be seen (it was over in a
// quarter of a second once), the current goes on crawling over what it struck for a moment after, and it sounds like
// what it is: a clap of thunder at arm's length, not a spark. Its light is real and goes where the current goes. What
// it lands on locks where it stands with the current in it (foes.ts), and nothing about it is a ring or a ball.
import { Vector3 } from 'three';
import { Sound } from '../audio/sound';
import { Clock } from '../core/clock';
import { R, RS, TAU, angDiff } from '../core/math';
import { FX } from '../engine/particles';
import { Foes, type Foe } from '../foes/foes';
import type { Hero } from '../hero/hero';
import { FX_PARS } from '../vfx/shared-glsl';
import { VFX, type Flash } from '../vfx/stage';

/** How far the throw reaches and how wide of the aim it will take someone (rad); how far it leaps, how many times, and what each leap keeps; seconds between leaps. */
const REACH = 15, CONE = 0.8, LEAP = 9.5, LEAPS = 6, DMG = 46, KEEP = 0.85, GAP = 0.085;
/** A bolt's width (m) and brightness; when it is struck again and a third time, and how long each striking shows. */
const WIDE = 0.05, BRIGHT = 2.7, AGAIN = 0.08, THIRD = 0.21, SHOW = 0.22, SHOW2 = 0.32, SHOW3 = 0.36;
/** How long the current stays on what it struck (s), and how often it throws an arc there. */
const STAY = 0.65, CRAWL = 0.045;

// vfx/arc.ts draws a short arc with a glow that is cut square at its ends: nothing, on an arc the length of a hand at
// the brightness a joint sparks with. A bolt is brighter and is made of many arcs end to end, so here the glow is
// round: it falls away from the line on every side, past its ends too, and each arc's ends are lost in the next one's.
//   uCa, uCb: its ends, in the world.  uK: brightness, width (m), seed
const BOLT = /* glsl */ `${FX_PARS}
float ah(float n){ return fract(sin(n*127.1)*43758.5453); }
float wob(float x, float s){ float i = floor(x), f = fract(x); f = f*f*(3. - 2.*f); return mix(ah(i + s), ah(i + 1. + s), f)*2. - 1.; }
void main(){
  vec2 uv = gl_FragCoord.xy/uRes; vec2 s, a, b; if (!segPlane(uCa, uCb, uv, s, a, b)) discard;
  float len = max(length(b - a), 1e-3); vec2 dir = (b - a)/len;
  float t = dot(s - a, dir)/len, d = dot(s - a, vec2(-dir.y, dir.x)), tc = clamp(t, 0., 1.);
  float cap = length(s - a - dir*tc*len);
  if (cap > .45) discard;
  float za = dot(uCa - uCamPos, uCamFwd), zb = dot(uCb - uCamPos, uCamFwd);
  if (viewZ(uv) < mix(za, zb, tc) - .35) discard;
  float tick = floor(uAge*30.) + uK.z, env = sin(3.14159*tc), reach = min(len, 2.2), L = 0., core = 0.;
  for (int i = 0; i < 3; i++){
    float fi = float(i), sd = tick*7.31 + fi*31.7, x = tc*len;
    float off = (wob(x*2.1 + sd, sd)*.24 + wob(x*6.3 + sd*1.7, sd + 5.)*.1 + wob(x*17. + sd, sd + 9.)*.04)*env*(1. + fi*.7)*reach*.55;
    float dd = length(vec2(d - off, (t - tc)*len)), w = uK.y*(i == 0 ? 1. : .55), k = i == 0 ? 1. : .4;
    core += exp(-dd*dd/(w*w))*k; L += w/(dd + w)*k;
  }
  float halo = 1. - smoothstep(.08, .45, cap), fade = 1. - smoothstep(.55, 1., uAge/uLife);
  vec3 c = (vec3(.2, .62, 1.)*L*.34*halo*halo + vec3(.85, .97, 1.)*core*3.)*uK.x*fade*(.7 + .3*ah(tick));
  if (c.r + c.g + c.b < .003) discard;
  gl_FragColor = vec4(c, 1.);
}`;
VFX.make('chainbolt', BOLT, 96, 13);
//   (what keeps a chain's time: an arc of no brightness, far under the ground)
VFX.make('chainrun', BOLT, 3, 13);

const _hand = new Vector3();

/** One short arc of a bolt. */
function seg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, life: number, k: number, w: number): void {
  const f = VFX.spawn('chainbolt', (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, 0, Math.abs(bx - ax) / 2 + 0.5, Math.abs(by - ay) / 2 + 0.5, Math.abs(bz - az) / 2 + 0.5, life);
  f.u.uCa.value.set(ax, ay, az); f.u.uCb.value.set(bx, by, bz); f.u.uK.value.set(k, w, R(100), 0);
}
/** A bolt from a to b: kinked along its way, forked at some of the kinks. It keeps above the ground (`gy`). */
function bolt(ax: number, ay: number, az: number, bx: number, by: number, bz: number, gy: number, life: number, k: number): void {
  const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz) || 1e-3, flat = Math.hypot(dx, dz);
  const sx = flat > 0.05 ? dz / flat : 1, sz = flat > 0.05 ? -dx / flat : 0;
  const n = Math.max(2, Math.min(4, Math.round(len / 2.4))), dev = Math.min(0.8, 0.12 * len);
  let px = ax, py = ay, pz = az;
  for (let i = 1; i <= n; i++) {
    const t = i / n, e = i === n ? 0 : 1, o = RS(dev) * e;
    const qx = ax + dx * t + sx * o, qy = Math.max(gy + 0.2, ay + dy * t + RS(dev * 0.75) * e), qz = az + dz * t + sz * o;
    seg(px, py, pz, qx, qy, qz, life, k, WIDE);
    if (e && R() < 0.5) {
      // a fork: on the way it was going and off to one side, to nothing
      const fl = R(0.7, 1.8), a = RS(0.9);
      seg(qx, qy, qz, qx + ((dx / len) * 0.7 + sx * a) * fl, Math.max(gy + 0.1, qy + (dy / len + RS(0.5)) * fl), qz + ((dz / len) * 0.7 + sz * a) * fl, life * 0.8, k * 0.45, WIDE * 0.6);
    }
    px = qx; py = qy; pz = qz;
  }
}

/** Whoever the throw goes to: the one the knight is locked on, else the nearest to the way it was thrown. */
function first(h: Hero, yaw: number): Foe | null {
  const L = h.lock;
  let best: Foe | null = null, score = Infinity;
  for (const f of Foes.list) {
    if (!f.alive || !f.awake) continue;
    const ex = f.x - h.x, ez = f.z - h.z, d = Math.hypot(ex, ez);
    if (d - f.r > REACH || Math.abs(f.y - h.y) > 4.5) continue;
    if ((f as unknown) === L) return f;
    const off = Math.abs(angDiff(yaw, Math.atan2(ex, ez)));
    if (off > CONE && d > f.r + 1.5) continue;
    const sc = d * (1 + 1.5 * off);
    if (sc < score) { score = sc; best = f; }
  }
  return best;
}
/** Whoever it leaps to from (x, y, z): the nearest it has not yet been to. */
function onward(x: number, y: number, z: number, been: Foe[]): Foe | null {
  let best: Foe | null = null, near = LEAP;
  for (const f of Foes.list) {
    if (!f.alive || !f.awake || been.includes(f) || Math.abs(f.y - y) > 4.5) continue;
    const d = Math.hypot(f.x - x, f.z - z) - f.r;
    if (d < near) { near = d; best = f; }
  }
  return best;
}

/** The tell: current gathers in the open hand, and crawls off it. */
export function chainCall(h: Hero): void {
  h.at('handL', _hand);
  Sound.at('chain_call', h.x, h.z);
  const l = VFX.flash(_hand.x, _hand.y, _hand.z, 0.45, 0.72, 1, 11, 5, 0.3, { rise: 0.24, pow: 0.5, glow: 1.2 });
  let zap = 0;
  l.tick = (f, dt) => {
    if (h.state !== 'cast') { f.age = f.life; return; }
    h.at('handL', _hand); f.src.x = _hand.x; f.src.y = _hand.y; f.src.z = _hand.z;
    zap -= dt;
    if (zap > 0) return;
    zap = 0.04;
    const a = R(TAU), b = RS(1), r = R(0.22, 0.5);
    seg(_hand.x, _hand.y, _hand.z, _hand.x + Math.cos(a) * Math.cos(b) * r, _hand.y + Math.sin(b) * r, _hand.z + Math.sin(a) * Math.cos(b) * r, 0.09, 1, 0.016);
    FX.add.spawn(_hand.x, _hand.y, _hand.z, RS(1.6), R(0.4, 2.4), RS(1.6), R(0.12, 0.3), R(0.02, 0.04), 3.4, 6.5, 11, 9, 0);
  };
}

interface Again { t: number; show: number; ax: number; ay: number; az: number; bx: number; by: number; bz: number; gy: number; k: number }
/** Somewhere the current is still on: where, how big the thing is, how long it has left, and when it next arcs. */
interface Stay { x: number; y: number; z: number; r: number; gy: number; t: number; zap: number }
const lit = (): void => {};

/** The throw. */
export function chainLoose(h: Hero): void {
  h.at('handL', _hand);
  const yaw = h.aimYaw, dx = Math.sin(yaw), dz = Math.cos(yaw), hx = h.x, hz = h.z;
  let fx = _hand.x, fy = _hand.y, fz = _hand.z;                       // where the current is now
  const been: Foe[] = [], again: Again[] = [], stays: Stay[] = [];
  let next = first(h, yaw), leap = 0, due = 0, dmg = DMG, since = 0;
  const LIFE = LEAPS * GAP + THIRD + SHOW3 + STAY;
  // its light: one lamp, carried to wherever the current has just landed. (Another spell may take the lamp for its own;
  // it is this chain's only while its tick is still the one put on it here.)
  const lamp: Flash = VFX.flash(fx, fy, fz, 0.45, 0.72, 1, 30, 9.5, LIFE, { pow: 0.4, glow: 2.2 });
  lamp.tick = lit;
  const land = (x: number, y: number, z: number, gy: number, k: number, r: number): void => {
    bolt(fx, fy, fz, x, y, z, gy, SHOW, BRIGHT * k);
    again.push({ t: AGAIN, show: SHOW2, ax: fx, ay: fy, az: fz, bx: x, by: y, bz: z, gy, k: BRIGHT * 0.6 * k });
    again.push({ t: THIRD, show: SHOW3, ax: fx, ay: fy, az: fz, bx: x, by: y, bz: z, gy, k: BRIGHT * 0.32 * k });
    stays.push({ x, y, z, r, gy, t: STAY, zap: 0.1 });
    VFX.flare(x, y, z, 1.5 + 1.3 * k, 0.45, 0.75, 1, 0.1, x - fx, z - fz, 0.9);
    for (let i = FX.n(12); i > 0; i--) FX.add.spawn(x, y, z, RS(4.5), R(0.5, 6), RS(4.5), R(0.2, 0.5), R(0.025, 0.05), 3.4, 6.5, 11, 15, 0, gy, 0);
    if (lamp.tick === lit) { lamp.src.x = x; lamp.src.y = y + 0.3; lamp.src.z = z; }
    since = 0;
  };
  VFX.flare(fx, fy, fz, 1.5, 0.5, 0.78, 1, 0.1, dx, dz, 1);
  VFX.punch(-dx, -dz, 2.2);
  if (!next) {
    // no one to take it: it goes to ground out in front of him
    const gx = hx + dx * 9, gz = hz + dz * 9, gy = h.groundAt(gx, gz);
    land(gx, gy + 0.06, gz, gy, 0.85, 0.5);
    FX.sparks(gx, gy + 0.1, gz, -dx * 0.3, 1, -dz * 0.3, 20, 7, 0.9, gy, 0.9, [3.4, 6.5, 11]);
    Sound.at('chain_bolt', gx, gz, 0.8); Sound.at('chain_after', gx, gz, 0.8, 1, 0.25);
  }
  const run = VFX.spawn('chainrun', hx, -400, hz, 0, 0.01, 0.01, 0.01, LIFE);
  run.tick = (f, dt) => {
    since += dt;
    for (let i = again.length - 1; i >= 0; i--) {
      const q = again[i]; q.t -= dt;
      if (q.t <= 0) { bolt(q.ax, q.ay, q.az, q.bx, q.by, q.bz, q.gy, q.show, q.k); again.splice(i, 1); }
    }
    // the current still on what was struck: short arcs thrown off it, fewer and fainter as it dies
    for (let i = stays.length - 1; i >= 0; i--) {
      const q = stays[i]; q.t -= dt; q.zap -= dt;
      if (q.t <= 0) { stays.splice(i, 1); continue; }
      if (q.zap > 0) continue;
      const u = q.t / STAY;
      q.zap = CRAWL * (1.6 - 0.6 * u);
      const a = R(TAU), b = RS(1.1), l = R(0.35, 0.5 + 0.9 * q.r), ox = RS(q.r * 0.4), oz = RS(q.r * 0.4), oy = RS(0.5);
      seg(q.x + ox, Math.max(q.gy + 0.1, q.y + oy), q.z + oz, q.x + ox + Math.cos(a) * Math.cos(b) * l, Math.max(q.gy + 0.06, q.y + oy + Math.sin(b) * l), q.z + oz + Math.sin(a) * Math.cos(b) * l, 0.1, (0.5 + 0.8 * u) * BRIGHT * 0.4, 0.022);
      if (R() < 0.5) FX.add.spawn(q.x + ox, q.y + oy, q.z + oz, RS(2), R(0.3, 2.5), RS(2), R(0.15, 0.35), R(0.02, 0.035), 3.4, 6.5, 11, 12, 0, q.gy, 0);
    }
    while (next && f.age >= due) {
      const e = next, k = dmg / DMG; been.push(e);
      // it lands on the side of the thing that the current came from
      const tx = e.x, ty = e.y + e.def.height * 0.55, tz = e.z, l = Math.hypot(tx - fx, tz - fz) || 1;
      const ox = fx, oz = fz;
      if (e.alive) {
        land(tx - ((tx - fx) / l) * e.r * 0.5, ty, tz - ((tz - fz) / l) * e.r * 0.5, e.y, k, e.r);
        e.take({ dmg, harm: 'shock', push: 1.5 }, ox, oz);
        if (leap === 0) { Sound.at('chain_bolt', tx, tz); Sound.at('chain_after', tx, tz, 1, 1, 0.3); Clock.hitstop(0.05); }
        else Sound.at('chain_arc', tx, tz, 1, 1.12 - 0.05 * leap);
        fx = tx; fy = ty; fz = tz; dmg *= KEEP;
      }
      leap++; due += GAP;
      next = leap < LEAPS ? onward(fx, fy, fz, been) : null;
    }
    // (the lamp beats with each landing and is low between them; after the last it goes down as the current does)
    if (lamp.tick === lit) lamp.i = (5 + 30 * Math.exp(-since * 9)) * Math.min(1, Math.max(0, (f.life - f.age) / STAY) + 0.02);
  };
  run.tick(run, 0);
}
