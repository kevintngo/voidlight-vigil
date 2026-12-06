// The ways a foe attacks. Every attack has the same three parts: a tell (it winds up where it stands, and can be
// read), a going (a leap, a rush: nothing, for a blow struck where it stands), and a recovery in which it can be
// punished. A move says how long each lasts, from how far it is tried, and what happens in each part. The machines
// of Selvage have one each, a plain blow (`strike`); what lives in the Fray has the rest.
import { Sound } from '../audio/sound';
import { Clock } from '../core/clock';
import { PI, R, RS, TAU, angDiff, clamp, sat } from '../core/math';
import { FX } from '../engine/particles';
import { arcBolt } from '../vfx/arc';
import { Rubble } from '../vfx/rubble';
import { VFX } from '../vfx/stage';
import { Land } from '../world/land';
import type { NavField } from '../world/nav';
import { Vector3 } from 'three';
import type { Foe, Target } from './foes';
import { ring } from './ichor';

export interface Move {
  id: string;
  /** tried when the quarry's edge is between these (m) and within `arc` of dead ahead */
  from: number; to: number; arc: number;
  /** the tell, the going, the recovery; the wait before it attacks again; the wait before it may use this one again */
  wind: number; go: number; after: number; rest: number; own?: number;
  dmg: number;
  /** how fast it turns to its quarry through the tell (1/s), and the share of the tell after which it has chosen its line */
  track: number; lock: number;
  /** through its going nothing staggers it or throws it */
  hold?: boolean;
  can?(f: Foe, h: Target, nav: NavField): boolean;
  begin?(f: Foe, h: Target, nav: NavField): void;
  /** each frame of the tell (u: 0..1 through it) */
  tell?(f: Foe, u: number, h: Target, nav: NavField, dt: number): void;
  /** each frame of the going: how fast it moves along its heading. It may end the going early (f.stop()). */
  drive?(f: Foe, u: number, h: Target, nav: NavField, dt: number): number;
  /** the blow falls */
  land(f: Foe, h: Target, nav: NavField): void;
}

const _a = new Vector3(), _b = new Vector3();
const VIOLET = [0.62, 0.3, 1] as const;
const gap = (f: Foe, h: Target): number => Math.hypot(h.x - f.x, h.z - f.z);
const off = (f: Foe, h: Target): number => Math.abs(angDiff(f.yaw, Math.atan2(h.x - f.x, h.z - f.z)));
const guard = (h: Target): number => Math.max(h.r, h.ward ?? 0);

/**
 * How many times larger than its blueprint each of the Fray's kinds stands: they are built as things a man could look
 * in the eye, and stand as things he fights from underneath. A move's distances are the world's; a pose's are its
 * blueprint's (HOOK, JAB and STOMP below are those: times its size, each is a place in the world).
 */
export const SIZE = { spinneret: 2.2, tenter: 2, distaff: 2 } as const;

/** A machine's blow: struck where it stands, at what is in front of it. */
export function strike(reach: number, dmg: number, wind: number, after: number, rest: number): Move {
  return {
    id: 'strike', from: -99, to: reach - 0.15, arc: 0.6, wind, go: 0, after, rest, dmg, track: 4, lock: 1,
    land(f, h) {
      const on = gap(f, h) < reach + guard(h) + 0.3 && off(f, h) < 1;
      if (f.def.big) { Sound.at('brute_slam', f.x, f.z, on ? 1 : 0.7); FX.dust(f.x + Math.sin(f.yaw) * 1.5, f.y, f.z + Math.cos(f.yaw) * 1.5, 1.7, Math.sin(f.yaw), Math.cos(f.yaw)); VFX.punch(0.7, 0.7, 4); }
      f.bite(h, dmg, on);
    },
  };
}

/** The spinneret's leap: it gathers itself, goes through the air in a real arc to where its quarry stood, and comes down on its needles. */
export const pounce: Move = {
  id: 'pounce', from: 2.2, to: 7.6, arc: 0.5, wind: 0.42, go: 0.5, after: 0.5, rest: 1.6, dmg: 9, track: 9, lock: 1,
  begin(f, h) { f.aim = clamp(gap(f, h) - guard(h) - 0.5, 2, 7.2); },
  drive(f, u) { f.lift = 4 * (0.66 + 0.13 * f.aim) * u * (1 - u); return f.aim / pounce.go; },
  land(f, h) {
    const sx = f.x + Math.sin(f.yaw) * 0.55 * SIZE.spinneret, sz = f.z + Math.cos(f.yaw) * 0.55 * SIZE.spinneret;
    f.lift = 0;
    for (let i = 0; i < FX.n(8); i++) FX.add.spawn(sx + RS(0.3), f.y + 0.05, sz + RS(0.3), RS(3.5), R(1, 4), RS(3.5), R(0.15, 0.35), R(0.02, 0.045), 6, 4, 2, 10, 1);
    FX.splash(f.x, f.y, f.z, 1.1);
    f.bite(h, pounce.dmg, gap(f, h) < f.r + guard(h) + 1 && off(f, h) < 1.2);
  },
};

/** How far ahead of its body the tenter's hooks come down. */
export const HOOK = 2.5;
/** The tenter's blow: it rears, hooks raised, for most of a second; then throws itself forward and spears the place it had chosen. */
export const lunge: Move = {
  id: 'lunge', from: 4.2, to: 10, arc: 0.4, wind: 1.05, go: 0.2, after: 1.05, rest: 2.2, dmg: 20, track: 5, lock: 0.7,
  tell(f, u, h) { if (u < lunge.lock) f.aim = clamp(gap(f, h), (HOOK - 0.3) * SIZE.tenter, (HOOK + 2.6) * SIZE.tenter); },
  drive(f) { return Math.max(0, f.aim - HOOK * SIZE.tenter) / lunge.go; },
  land(f, h, nav) {
    const px = f.x + Math.sin(f.yaw) * HOOK * SIZE.tenter, pz = f.z + Math.cos(f.yaw) * HOOK * SIZE.tenter, py = nav.height(px, pz);
    for (let i = 0; i < FX.n(18); i++) FX.add.spawn(px + RS(0.4), py + 0.05, pz + RS(0.4), RS(4.5), R(1, 6), RS(4.5), R(0.15, 0.45), R(0.02, 0.05), 7, 4, 1.6, 11, 1);
    FX.splash(px, py, pz, 2.2); FX.dust(px, py, pz, 1.2, Math.sin(f.yaw), Math.cos(f.yaw)); Land.shatter(px, pz, 1.3, 0.35); Rubble.burst(px, py, pz, 5, { speed: 4.5, up: 0.8, size: 0.14 });
    VFX.punch(Math.sin(f.yaw), Math.cos(f.yaw), 3.4); Sound.at('hit_heavy', px, pz, 0.8, R(0.95, 1.1));
    f.bite(h, lunge.dmg, Math.hypot(h.x - px, h.z - pz) < 1.35 + guard(h));
  },
};

/** How far ahead of it the tenter's nearer blow falls. */
export const JAB = 1.25;
/** The tenter's nearer blow, for what has got in under it: one hook lifted and put straight down. */
export const jab: Move = {
  id: 'jab', from: -99, to: 4, arc: 0.8, wind: 0.6, go: 0, after: 0.7, rest: 1.3, dmg: 12, track: 6, lock: 0.8,
  land(f, h, nav) {
    const px = f.x + Math.sin(f.yaw) * JAB * SIZE.tenter, pz = f.z + Math.cos(f.yaw) * JAB * SIZE.tenter, py = nav.height(px, pz);
    for (let i = 0; i < FX.n(10); i++) FX.add.spawn(px + RS(0.3), py + 0.05, pz + RS(0.3), RS(3.5), R(1, 5), RS(3.5), R(0.15, 0.35), R(0.02, 0.045), 7, 4, 1.6, 11, 1);
    FX.splash(px, py, pz, 1.5); VFX.punch(Math.sin(f.yaw), Math.cos(f.yaw), 2); Sound.at('hit_heavy', px, pz, 0.55, R(1.1, 1.3));
    f.bite(h, jab.dmg, Math.hypot(h.x - px, h.z - pz) < 1.3 + guard(h));
  },
};

/** How far out the distaff's current runs through the ground. (What is off the ground when it is let go is not touched.) */
const SURGE = 5.2;
/** The distaff gathers current: arcs crawl down its tendrils for a second, then it lets all of it go into the ground about it. */
export const discharge: Move = {
  id: 'discharge', from: -99, to: 4.6, arc: PI, wind: 1.25, go: 0, after: 0.9, rest: 1.5, own: 5.5, dmg: 15, track: 2, lock: 1,
  tell(f, u, _h, _nav, dt) {
    f.mark -= dt;
    if (f.mark > 0 || !f.body.chains.length) return;
    f.mark = 0.11 - 0.06 * u;
    const c = Math.floor(R(f.body.chains.length)), n = f.body.chains[c].seg.length, mid = Math.ceil(n / 2), a = f.body.joint(c, 0, _a), b = f.body.joint(c, mid, _b);
    arcBolt(a.x, a.y, a.z, b.x, b.y, b.z, 0.14, 0.3 + 0.5 * u);
    if (u > 0.4) { f.body.joint(c, n, _a); arcBolt(b.x, b.y, b.z, _a.x, _a.y, _a.z, 0.14, 0.3 + 0.5 * u); FX.add.spawn(_a.x, _a.y, _a.z, RS(1.5), R(-1, 1), RS(1.5), R(0.12, 0.3), R(0.03, 0.05), 4, 2.5, 9, 6, 1); }
  },
  land(f, h) {
    const top = f.y + f.def.height * 0.6;
    ring(f.x, f.y, f.z, SURGE + 0.6, VIOLET, 1, 0.6, 0.62);
    for (let i = 0; i < 7; i++) { const a = R(TAU), r = R(1.6, SURGE); arcBolt(f.x + RS(0.5), top, f.z + RS(0.5), f.x + Math.cos(a) * r, f.y + 0.05, f.z + Math.sin(a) * r, R(0.2, 0.36), R(0.6, 1)); }
    for (let i = 0; i < FX.n(34); i++) { const a = R(TAU), v = R(3, 12); FX.add.spawn(f.x, f.y + 0.15, f.z, Math.cos(a) * v, R(0.3, 2.5), Math.sin(a) * v, R(0.2, 0.5), R(0.03, 0.06), 4, 2.4, 9, 4, 2); }
    VFX.flash(f.x, top, f.z, 0.6, 0.4, 1, 34, 13, 0.4, { pow: 2.2, glow: 2 }); VFX.punch(0.6, 0.6, 4);
    Land.shock(f.x, f.z, SURGE, 0.6); Sound.at('shock', f.x, f.z, 1, R(0.85, 1));
    if (f.bite(h, discharge.dmg, gap(f, h) < SURGE + guard(h))) Clock.hitstop(0.05);
  },
};
/** The distaff's nearer blow: tendrils thrown at what has come too close. */
export const lash: Move = {
  id: 'lash', from: -99, to: 3.4, arc: 1, wind: 0.5, go: 0, after: 0.6, rest: 1.2, dmg: 9, track: 6, lock: 1,
  land(f, h) {
    const d = gap(f, h) || 1, on = d < 4 + guard(h) && off(f, h) < 1.2, k = sat((d - 0.4) / d), px = f.x + (h.x - f.x) * k, pz = f.z + (h.z - f.z) * k;
    for (let i = 0; i < FX.n(8); i++) FX.add.spawn(px + RS(0.15), h.y + R(0.6, 1.3), pz + RS(0.15), RS(2.5), R(-1, 2), RS(2.5), R(0.12, 0.3), R(0.025, 0.05), 5, 2.4, 9, 6, 1);
    f.bite(h, lash.dmg, on);
  },
};

