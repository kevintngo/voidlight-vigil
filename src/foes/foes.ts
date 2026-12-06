// What walks Selvage: the machines that served its looms (mech-kinds.ts). What lives in the Fray: machines that have
// grown, or growth that has taken machines (bio-kinds.ts). Their bodies are rigid pieces moved by rule (mech.ts), their
// attacks are in moves.ts; everything about how they take the knight's blade and spells, and how they end, is here.
//
// A blow is not a number coming off a bar. Each kind of harm does its own thing to a machine, and unmakes it its own way:
//   steel   rings on it, throws sparks and bolts, beats its armour off plate by plate; killed so, it falls to pieces
//           where it stood
//   fire    heats it till the metal glows; killed so, it bursts, and its pieces fly burning
//   void    drags it toward the star; killed so, it is taken apart piece by piece and drawn in
//   frost   stops it where it stands, rimed white; killed so, or struck while frozen, it breaks like ice and slides
//   force   throws it back (and the Aegis, struck, puts current through whatever struck it)
//   shock   locks it: every servo seizes and sparks fountain from its joints; killed so, it stands shaking while its
//           core overloads, and blows
// What has grown takes the same harms as flesh takes them. Steel cuts limbs and plates from it that lie twitching, and
// it bleeds light; fire boils its sacs till they burst, and chars the shell; cold stiffens it long after it has
// thawed; current convulses it, and its organs flicker, overload and burst one after another. And each kind has its
// own way of going down (see LAYS): whole, as a body, with its own weight. Its hull falls and its limbs go limp
// (mech.ts, Body.fall); it lands, and the ground answers; it lies a while, and then it burns away from its edges.
import { Vector3 } from 'three';
import { Sound } from '../audio/sound';
import { R, RS, TAU, angDamp, angDiff, clamp, damp, sat } from '../core/math';
import { Contact } from '../engine/contact';
import { Lights, type LightSrc } from '../engine/lights';
import { FX } from '../engine/particles';
import { scene } from '../engine/post/pipeline';
import { arcBolt } from '../vfx/arc';
import { clash, rime } from '../vfx/clash';
import { blast } from '../vfx/blast';
import { VFX } from '../vfx/stage';
import type { NavField } from '../world/nav';
import { OrganLight, bleed, burst, gash } from './ichor';
import { Body, Debris, type Blueprint, type Motion, type Piece, type Slump, type Throw } from './mech';
import type { Kind } from './mech-kinds';
import type { Move } from './moves';
import { DIM, RIME, WARDENS, Wardens, knell, loadWardens as openWardens, smite } from './wardens';

export type { Kind } from './mech-kinds';
export type Harm = 'steel' | 'fire' | 'void' | 'frost' | 'force' | 'shock';
/** A blow as the foes take it: how hard, of what, and how fast it throws them (m/s, away from where it came from). */
/** A blow. `blade`: it is the sword's own edge (1) or its heavy finisher (2), and what it lands on answers in kind. */
export interface Hit { dmg: number; harm: Harm; push?: number; burn?: number; freeze?: number; blade?: 1 | 2 }
/** Whoever the foes are after. `hurt` returns false when the blow was turned. */
/** (`missed`: the blow last offered went through where they were, a roll or a body already down, and met nothing) */
export interface Target { x: number; y: number; z: number; r: number; hurt(dmg: number, dx: number, dz: number, down?: boolean): boolean; ward?: number; missed?: boolean }

export interface KindDef {
  /** how many times larger than its blueprint it stands (1 if left out); everything else here is in the world's metres */
  size?: number;
  height: number; hp: number; r: number; mass: number;
  /** stalking and charging speed (m/s); it charges from beyond `chargeAt` metres */
  walk: number; run: number; chargeAt: number;
  reach: number; dmg: number; aggro: number; poise: number;
  /** seconds of its blow before it lands and after; seconds between blows */
  wind: number; after: number; rest: number;
  voice: 'mech' | 'mangle' | 'skitter' | 'stalker' | 'medusa';
  /** its attacks, the first that fits being the one it uses */
  moves: Move[];
  big?: boolean;
  /** grown: it bleeds light, and dies as its kind dies */
  bio?: boolean;
  /**
   * How it closes with its quarry. A machine walks straight at it (the default). `dart`: in rushes and stops,
   * circling at `keep` metres. `loom`: slowly, holding off at `keep` and sidling. `drift`: it floats in, never quite
   * still. `pace`: heavily, turning like a cart.
   */
  way?: 'dart' | 'loom' | 'drift' | 'pace';
  /** the distance it keeps; and the nearer one it closes to when the first of its attacks is ready */
  keep?: number; close?: number;
  /** how fast it turns to face (1/s); how long it stands and makes its noise when it first sees the knight (s) */
  turn?: number; notice?: number;
  /** how many come where one is asked for */
  brood?: number;
  /** its footfalls are heard: how loud, and how hard each shakes the picture */
  tread?: readonly [number, number];
  /** how wide it is to walls and rocks, where that is less than how wide it is to bodies */
  girth?: number;
  /** a Warden: it stood in the snow, frost comes off it with the sparks, and it ends cold and soon */
  cold?: boolean;
  /** they take turns at their quarry, as the grown things do, and do not all strike at once */
  turns?: boolean;
  /** what it says on seeing its quarry, where its voice has no such sound of its own: a sound, and how it is pitched */
  cry?: readonly [string, number];
  /** it carries a shield (a piece called `shield`): steel that comes at it from within this of dead ahead (rad), while it stands behind it, is taken on that */
  shield?: number;
}
const KINDS: Record<Kind, KindDef> = { ...WARDENS };
const PRINTS: Partial<Record<Kind, Blueprint>> = {};
const _v = new Vector3(), _a = new Vector3(), _n = new Vector3();

/** Fetch the Wardens. */
export async function loadWardens(aniso: number): Promise<void> { Object.assign(PRINTS, await openWardens(aniso)); }

type State = 'idle' | 'alert' | 'chase' | 'attack' | 'hit' | 'frozen' | 'dying' | 'dead';
type Death = '' | 'fall' | 'burn' | 'void' | 'shatter' | 'force' | 'shock' | 'drop';
const CINDER = [1, 0.45, 0.12] as const, EMBER = [1, 0.36, 0.07] as const, VIOLET = [0.62, 0.24, 1] as const, ICE = [0.5, 0.8, 1] as const, SPARK = [0.5, 0.8, 1] as const;
/** what flies off plate that the void has bitten */
const VOID_SPARK = [6, 3, 11] as const;

/**
 * A death that takes time: the body goes on being posed (its pose reads how it is dying and how far through), things
 * happen on the way (`beats`: [when, what]), and at the end whatever is left of it is let go to the world.
 */
interface Ending {
  dur: number;
  beats?: ReadonlyArray<readonly [number, (f: Foe, nav: NavField) => void]>;
  tick?(f: Foe, t: number, dt: number): void;
  done(f: Foe, nav: NavField): void;
}
type Beat = readonly [number, (f: Foe, nav: NavField) => void];
/**
 * A death in which the body goes down whole and lies where it fell. `slump` says how its hull is given to the ground
 * (told the way the blow went, in the body's own frame); the rest is what happens round that.
 */
interface Lay {
  /** seconds something holds it up first (the current), before it is let go */
  seize?: number;
  slump(f: Foe, lx: number, lz: number): Slump;
  /** thrown bodily along the blow: how fast (m/s, for something of mass 1) */
  hurl?: number;
  /** what happens on the way, by seconds since the blow; and by seconds since its hull came down */
  beats?: ReadonlyArray<Beat>; after?: ReadonlyArray<Beat>;
  tick?(f: Foe, t: number, dt: number): void;
  /** its hull meets the ground: how hard (m/s), and whether for the first time */
  land?(f: Foe, hard: number, first: boolean): void;
  /** seconds it lies; seconds it takes to go; the colour its edges burn as it goes (its own light's, if left out) */
  rest: number; fade: number; edge?: readonly [number, number, number];
}
/** The lamps the big grown ones carry: a few real lights, shared out among whichever of them are about. */
const lamps: Array<{ src: LightSrc; held: boolean }> = [];

export class Foe {
  x: number; z: number; y: number; yaw: number; r: number; okX?: number; okZ?: number;
  hp: number; state: State = 'idle'; st = 0; death: Death = '';
  /** thrown: what is left of a blow's push */
  kx = 0; kz = 0;
  burn = 0; frost = 0; doom = 0; stun = 0; stagger = 0; cool = R(0.2, 0.8); struck = false; gone = false; awake = true;
  /** kept from noticing the knight (a scene being staged) */
  hold = false;
  /** being drawn toward a point (the void star), for this long yet */
  pullT = 0; pullX = 0; pullZ = 0; pullUp = 0.5; lift = 0;
  /** current running through it, for this long yet */
  shock = 0;
  /** the attack it is making (or made last); a number that attack keeps (how far a leap is to carry); a timer it keeps */
  move: Move; aim = 0; mark = 0;
  /** it ran into something this frame and was stopped by it */
  blocked = false;
  readonly def: KindDef; readonly body: Body; readonly hpMax: number;
  private flash = 0; private heat = 0; private ice = 0; private acc = 0; private px: number; private pz: number; private zap = 0;
  /** when its blow fell (by `st`), or -1; how cold it still is after a thaw; each move's own wait */
  private hitAt = -1; private chill = 0; private own: Record<string, number> = {};
  /** how it is going about its quarry: which way round, whether it is rushing or stopped, for how long yet; the way it is bodily going */
  private side = R() < 0.5 ? 1 : -1; private rush = false; private nap = R(0.5); private gx = 0; private gz = 0;
  /** its way round what stands between it and him (when the straight way is shut); how long till it looks again */
  private route: Array<[number, number]> | null = null; private seek = R(0.4);
  /** how long it has had no ground under it */
  private air = 0;
  /** its dying: what plays, which beat is next, the way the blow went, how fast it is falling */
  private end: Ending | null = null; private beat = 0; private ex = 0; private ez = 0; private fallV = 0;
  /** its lying down, if that is how it dies: which of the things that happen once it is down is next, how long it has lain, how far gone it is (0..1) */
  private lay: Lay | null = null; private laid = 0; private cold = 0; private dim = 0;
  private lamp: { src: LightSrc; held: boolean } | null = null;
  /** struck an instant ago: how hard it still feels it, and the way the blow went (its own frame) */
  jar = 0; private jx = 0; private jz = 0;
  /** the mark the last edge left on it: where and how it lies (its own frame), and how hot it still is */
  private scarH = 0; private scarAt = new Vector3(); private scarE = new Vector3(1, 0, 0); private scarN = new Vector3(0, 1, 0);
  private m: Motion = { x: 0, y: 0, z: 0, yaw: 0, lift: 0, vx: 0, vz: 0, state: 'idle', st: 0, wind: 1, after: 1, look: 0, frozen: false, shock: 0, move: '', go: 0, hit: -1, dist: 9, hp: 1, stiff: 0, burn: 0, death: '', dur: 1, dx: 0, dz: 0 };

  constructor(readonly kind: Kind, x: number, z: number, yaw: number, y: number, nav: NavField) {
    const D = this.def = KINDS[kind];
    this.x = this.px = x; this.z = this.pz = z; this.y = y; this.yaw = yaw; this.r = D.r; this.hp = this.hpMax = D.hp; this.okX = x; this.okZ = z; this.move = D.moves[0];
    this.body = new Body(PRINTS[kind]!, D.size ?? 1); scene.add(this.body.root);
    // a great foot comes down in standing water: it is heard, it throws the water up, and near enough it is felt
    if (D.tread) this.body.onStep = (sx, sy, sz) => {
      const near = sat(1 - Math.hypot(sx - Foes.hx, sz - Foes.hz) / 34);
      if (near <= 0) return;
      FX.splash(sx, sy, sz, D.big ? 2.4 : 1);
      Sound.at('giant_step', sx, sz, D.tread![0], D.big ? R(0.8, 0.95) : R(1.35, 1.6));
      if (D.tread![1] > 0) VFX.punch(0.5, 0.5, D.tread![1] * near * near);
    };
    if (D.bio && D.big) { let l = lamps.find((q) => !q.held); if (!l && lamps.length < 3) { l = { src: Lights.add(x, y, z, 1, 0.4, 0.1, 0, 7, 0.3), held: false }; l.src.glow = 1.2; lamps.push(l); } if (l) { l.held = true; this.lamp = l; } }
    this.motion(0.016); this.body.plant(this.m, nav); this.body.update(0.016, this.m, nav); this.body.paint(0, 0, 0, 0);
  }
  get root(): Body['root'] { return this.body.root; }
  private motion(dt: number): Motion {
    const m = this.m, M = this.move, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    m.x = this.x; m.y = this.y; m.z = this.z; m.yaw = this.yaw; m.lift = this.lift; m.vx = (this.x - this.px) / dt; m.vz = (this.z - this.pz) / dt;
    m.state = this.state; m.st = this.st; m.wind = this.state === 'alert' ? this.def.notice ?? 1 : M.wind; m.after = M.after; m.frozen = this.state === 'frozen'; m.shock = sat(this.shock / 0.25);
    m.move = M.id; m.go = M.go; m.hit = this.state === 'attack' && this.hitAt >= 0 ? this.st - this.hitAt : -1;
    m.hp = sat(this.hp / this.hpMax); m.stiff = this.chill; m.burn = this.def.bio ? sat(this.burn / 1.2) * (this.state === 'hit' || this.state === 'dying' ? 1 : 0.35) : 0;
    m.death = this.death; m.dur = this.end?.dur ?? (this.lay ? 1.2 : 1); m.dx = this.ex * c - this.ez * s; m.dz = this.ex * s + this.ez * c;
    this.jar = Math.max(0, this.jar - dt * 3.1); m.jolt = this.jar; m.jx = this.jx; m.jz = this.jz;
    // the mark the last edge left on it goes with it, and cools
    if (this.scarH > 0) {
      this.scarH = Math.max(0, this.scarH - dt * 1.5);
      const p = this.scarAt, e = _a.set(this.scarE.x * c + this.scarE.z * s, this.scarE.y, -this.scarE.x * s + this.scarE.z * c), n = _n.set(this.scarN.x * c + this.scarN.z * s, this.scarN.y, -this.scarN.x * s + this.scarN.z * c);
      this.body.scar(this.x + p.x * c + p.z * s, this.y + this.lift + p.y, this.z - p.x * s + p.z * c, e, n, this.scarH * this.scarH);
    }
    this.px = this.x; this.pz = this.z;
    return m;
  }
  /** A point somewhere on the body, in the world. */
  limb(out: Vector3): Vector3 { return this.body.point(out); }
  get alive(): boolean { return this.state !== 'dead' && this.state !== 'dying'; }
  /** Part way into an attack: its blow has not fallen yet. */
  get pressing(): boolean { return this.state === 'attack' && this.hitAt < 0; }
  /** The colour it bleeds. */
  private get ichor(): readonly [number, number, number] { return this.body.bp.bio!.organ; }

  /** Take a blow that came from (fx, fz). True if it landed on something still alive. `sweep`: a blade crossed it, toward
   *  the attacker's right (1) or left (-1); what the edge throws off goes that way. */
  take(h: Hit, fx: number, fz: number, ux?: number, uz?: number, sweep = 0): boolean {
    if (!this.alive) return false;
    const D = this.def, frozen = this.state === 'frozen', bio = !!D.bio, firm = this.state === 'attack' && !!this.move.hold && this.st >= this.move.wind && this.hitAt < 0;
    let dx = ux ?? this.x - fx, dz = uz ?? this.z - fz; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    // a shield: what comes at its front while it stands behind it rings on the shield, and little of it gets through.
    // (Not once it has committed to its own blow, nor while it reels: then the shield is somewhere else)
    if (D.shield && !frozen && h.harm === 'steel' && (this.state === 'idle' || this.state === 'alert' || this.state === 'chase' || (this.state === 'attack' && this.st < this.move.wind * 0.35)) && Math.abs(angDiff(this.yaw, Math.atan2(-dx, -dz))) < D.shield) {
      const p = this.body.where('shield', _v), w = Math.min(1.6, 0.7 + h.dmg / 40), tx = sweep ? dz * sweep : -dz, tz = sweep ? -dx * sweep : dx, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
      this.hp -= h.dmg * 0.25; this.flash = 0.45; this.body.hitColour(0.24, 0.28, 0.34);
      this.body.recoil(dx, dz, this.yaw, 0.3 / Math.sqrt(D.mass)); this.jar = Math.min(0.8, 0.3 + h.dmg / 80); this.jx = dx * c - dz * s; this.jz = dx * s + dz * c;
      this.kx += dx * (h.push ?? 0) * 0.3 / D.mass; this.kz += dz * (h.push ?? 0) * 0.3 / D.mass;
      clash(p.x - dx * 0.12 + tx * RS(0.3), p.y + RS(0.4), p.z - dz * 0.12 + tz * RS(0.3), -dx, -dz, tx, tz, w * 0.8, 0.7, this.y);
      Sound.at('mech_hit_heavy', this.x, this.z, 0.9, R(0.62, 0.7));
      if (this.hp <= 0) this.die('fall', fx, fz, dx, dz);
      return true;
    }
    this.hp -= h.dmg * (frozen && h.harm !== 'frost' ? 1.6 : 1); this.flash = 1;
    const push = firm ? 0 : (h.push ?? 0) / (h.harm === 'force' ? Math.sqrt(D.mass) : D.mass); this.kx += dx * push; this.kz += dz * push;
    if (h.harm === 'void') this.body.hitColour(0.35, 0.16, 0.8); else if (h.harm === 'force') this.body.hitColour(0.2, 0.6, 0.8); else if (h.harm === 'shock') this.body.hitColour(0.25, 0.75, 1);
    else if (bio && h.harm === 'steel') { const c = this.ichor; this.body.hitColour(0.3 + c[0] * 0.5, 0.3 + c[1] * 0.5, 0.3 + c[2] * 0.5); }
    else if (D.cold) this.body.hitColour(0.24, 0.28, 0.34);
    else this.body.hitColour(0.36, 0.25, 0.15);
    if (!frozen) this.body.recoil(dx, dz, this.yaw, Math.min(1.5, 0.35 + h.dmg / 45) / Math.sqrt(D.mass));
    if (D.cold && !frozen) { const c = Math.cos(this.yaw), s = Math.sin(this.yaw); this.jar = Math.min(1.4, 0.55 + h.dmg / 50); this.jx = dx * c - dz * s; this.jz = dx * s + dz * c; }
    if (h.blade) Sound.at(bio ? (h.blade === 2 ? 'hit_heavy' : 'shell_hit') : h.blade === 2 ? 'mech_hit_heavy' : 'mech_hit', this.x, this.z, 1, R(0.94, 1.08));
    let hy = this.y + Math.min(D.height * R(0.45, 0.7), R(1.6, 3.2)), cutX = this.x - dx * D.r * 0.7, cutZ = this.z - dz * D.r * 0.7;
    // an edge meets what it can reach: of something that stands over him, the part of it nearest the blade
    if (h.blade && D.height > 2.4) {
      let best = 1e9;
      for (let i = 0; i < 10; i++) { const p = this.body.point(_v), e = Math.hypot(p.x - fx, p.z - fz) + Math.abs(p.y - this.y - 1.3) * 1.5; if (e < best) { best = e; cutX = p.x; hy = p.y; cutZ = p.z; } }
    }
    if (h.harm === 'fire') { if (this.burn <= 0) VFX.flash(this.x, this.y + 1.1, this.z, 1, 0.45, 0.12, 9, 5, 1.1, { pow: 1.3, glow: 1.2 }); this.burn = Math.max(this.burn, h.burn ?? 2.4); }
    if (h.harm === 'steel') {
      // where the edge met it (the side it was struck from), and the way the edge was going as it left
      const w = Math.min(1.6, 0.7 + h.dmg / 40), tx = sweep ? dz * sweep : -dz, tz = sweep ? -dx * sweep : dx;
      const wx = cutX, wz = cutZ;
      // driven back on its feet: the ground under it goes with the blow (what hangs in the air has none to give)
      if (D.way !== 'drift' && !firm) FX.dust(this.x, this.y, this.z, (0.3 + 0.3 * w) * Math.min(1.4, Math.sqrt(D.mass)), dx, dz);
      if (bio) {
        // steel in shell: it is opened, and its light leaves it with the blade; flakes of the shell fly
        const c = this.ichor;
        gash(wx, hy, wz, this.y, c, dx, dz, tx, tz, w);
        FX.sparks(wx, hy, wz, tx * 0.7 + dx * 0.2, 0.2, tz * 0.7 + dz * 0.2, 16 * w, 9, 0.5, this.y, 1.1, [c[0] * 6 + 1.5, c[1] * 6 + 1.5, c[2] * 6 + 1.5]);
        VFX.flare(wx, hy, wz, 1.8 * w, c[0] + 0.25, c[1] + 0.25, c[2] + 0.25, 0.11, tx, tz, 0.9);
        VFX.flash(wx, hy, wz, c[0] + 0.2, c[1] + 0.2, c[2] + 0.2, 6 * w, 3.2, 0.14, { pow: 1.5, glow: 0.6 });
        Debris.chips(wx, hy, wz, frozen ? 0 : 3, (tx + dx) * 2.5, 3, (tz + dz) * 2.5, 1.8);
      } else if (D.cold) {
        // steel on a Warden: the whole of a blow (vfx/clash.ts), the frost it stood in struck off it, the line the edge
        // drew across it left glowing, and the thing itself thrown by it
        const heavy = h.blade === 2, c = Math.cos(this.yaw), s = Math.sin(this.yaw), ty = RS(0.45);
        clash(wx, hy, wz, dx, dz, tx, tz, w * (heavy ? 1.25 : 1), 1, this.y);
        Debris.rivets(wx, hy, wz, frozen ? 0 : heavy ? 5 : 3, (dx + tx * 0.5) * 3.4, 3.4, (dz + tz * 0.5) * 3.4, 2.2, DIM);
        _a.set(tx, ty, tz).normalize(); _n.set(dx, 0, dz).cross(_a).normalize();
        this.scarAt.set((wx - this.x) * c - (wz - this.z) * s, hy - this.y, (wx - this.x) * s + (wz - this.z) * c);
        this.scarE.set(_a.x * c - _a.z * s, _a.y, _a.x * s + _a.z * c); this.scarN.set(_n.x * c - _n.z * s, _n.y, _n.x * s + _n.z * c); this.scarH = 1;
      } else {
        // steel on plate: a fan of sparks off the plate, a jet of them off the edge as it leaves, and whatever small
        // was not bolted down hard enough
        FX.sparks(wx, hy, wz, dx * 0.5 + tx * 0.35, 0.2, dz * 0.5 + tz * 0.35, 34 * w, 12, 0.6, this.y, 1);
        FX.sparks(wx, hy, wz, tx * 0.95, 0.1, tz * 0.95, 14 * w, 11, 0.22, this.y, 1.3);
        VFX.flare(wx, hy, wz, 2.1 * w, 1, 0.62, 0.28, 0.1, tx, tz, 1);
        VFX.flash(wx, hy, wz, 1, 0.6, 0.25, 7 * w, 3.5, 0.12, { pow: 1.5, glow: 0.6 });
        Debris.scrap(wx, hy, wz, frozen ? 0 : 2, (dx + tx * 0.5) * 3, 3, (dz + tz * 0.5) * 3, 1.8);
      }
    }
    else if (!frozen && h.dmg >= 14 && (h.harm === 'fire' || h.harm === 'force' || h.harm === 'void')) {
      // any other blow that lands hard throws something off it, the way the blow was going
      const w = Math.min(1.5, h.dmg / 40);
      if (bio) bleed(this.x - dx * 0.2, hy, this.z - dz * 0.2, this.ichor, dx, dz, 5 + 8 * w);
      else FX.sparks(this.x - dx * 0.2, hy, this.z - dz * 0.2, dx * 0.7, 0.3, dz * 0.7, 6 + 14 * w, 10, 0.7, this.y, h.harm === 'fire' ? 1.1 : 0.7, h.harm === 'void' ? VOID_SPARK : undefined);
      if (h.dmg >= 30) VFX.flare(this.x - dx * 0.3, hy, this.z - dz * 0.3, 1.2 + w, h.harm === 'void' ? 0.6 : 1, h.harm === 'void' ? 0.35 : 0.6, h.harm === 'void' ? 1 : 0.28, 0.1, -dz, dx, 0.8);
    }
    if (h.harm === 'shock' && !frozen) {
      // current: it locks where it stands. From a machine's joints, sparks; a grown thing's organs stutter
      this.shock = Math.max(this.shock, Math.min(1.5, 0.5 + h.dmg * 0.014)); this.zap = 0;
      for (let i = 0; i < FX.n(bio ? 8 : 20); i++) { const p = this.limb(_v); FX.add.spawn(p.x, p.y, p.z, RS(3.2), R(1.5, 7.5), RS(3.2), R(0.25, 0.7), R(0.025, 0.05), 3.4, 6.5, 11, 15, 0, this.y, 0); }
      Sound.at('shock', this.x, this.z, 0.55, R(1, 1.2));
    }
    if (h.harm === 'frost') {
      // stopped where it stands. If the cold was enough to kill, it holds a breath as a statue, then bursts
      this.state = 'frozen'; this.st = 0; this.kx = this.kz = 0; this.burn = 0; this.shock = 0; this.lift = 0;
      this.frost = h.freeze ?? 3.2; this.doom = this.hp <= 0 ? R(0.5, 0.95) : 0;
      Sound.at('freeze', this.x, this.z, 0.7, R(0.9, 1.15));
      return true;
    }
    if (this.hp <= 0) { if (frozen) this.shatter(); else this.die(h.harm === 'fire' ? 'burn' : h.harm === 'void' ? 'void' : h.harm === 'force' ? 'force' : h.harm === 'shock' ? 'shock' : 'fall', fx, fz, dx, dz); return true; }
    if (frozen) return true;
    // its armour does not all last: plates come away as it is beaten down (and of what has grown, limbs, and sacs burst)
    const left = this.hp / this.hpMax, hot = h.harm === 'fire' ? 1 : 0;
    if (bio) for (const p of this.body.pieces) if (p.on && p.def.organ && p.def.sheds !== undefined && left < p.def.sheds) this.pop(p, hot);
    const shed = this.body.release((p) => p.def.sheds !== undefined && left < p.def.sheds, (p, at) => {
      if (bio) { bleed(at.x, at.y, at.z, this.ichor, dx, dz, 8); Debris.chips(at.x, at.y, at.z, 2, dx * 2, 3, dz * 2, 2, hot); }
      else if (D.cold) { clash(at.x, at.y, at.z, dx, dz, -dz, dx, 0.7, 1.4, this.y); return { vx: dx * R(2.5, 5) + RS(1.8), vy: R(3.5, 6), vz: dz * R(2.5, 5) + RS(1.8), spin: R(5, 12), life: R(3.6, 4.4), edge: DIM, fade: 1.8, motes: RIME }; }
      else FX.sparks(at.x, at.y, at.z, dx * 0.4, 0.3, dz * 0.4, 12, 8, 0.8, this.y);
      return { vx: dx * R(2, 4.5) + RS(1.6), vy: R(3, 5.5), vz: dz * R(2, 4.5) + RS(1.6), spin: R(6, 14), life: R(4.5, 6.5), edge: EMBER, heat: hot, twitch: p.def.limb ? R(1.2, 2.2) : 0, bleed: bio ? this.ichor : undefined };
    });
    if (D.cold && shed) { Sound.at('mech_break', this.x, this.z, 0.6, R(1.15, 1.35)); this.jar = 1.4; }
    if (bio && shed) Sound.at('chitin_crack', this.x, this.z, 0.8, R(0.9, 1.15));
    if (firm) return true;
    // what has grown cannot bear fire: it thrashes
    this.stagger += bio && h.harm === 'fire' ? D.poise : h.dmg;
    if (this.stagger >= D.poise) { this.stagger = 0; this.state = 'hit'; this.st = 0; if (this.pullT <= 0) this.lift = 0; this.stun = 0.34 + 0.012 * Math.min(h.dmg, 40); }
    // (a Warden that keeps its feet is still put off its blow for an instant by a heavy one)
    else if (D.cold && h.blade === 2 && this.state === 'attack' && this.hitAt < 0 && this.st < this.move.wind) this.st = Math.max(0, this.st - 0.25);
    return true;
  }
  /** Draw it toward a point for a while, `up` metres off the ground (what is heavy comes up less far). */
  pull(x: number, z: number, t: number, up = 0.5): void {
    if (!this.alive || this.state === 'frozen') return;
    this.pullX = x; this.pullZ = z; this.pullT = t; this.state = 'hit'; this.st = 0; this.stun = t + 0.25;
    this.pullUp = up > 0.5 ? 0.5 + (up - 0.5) / Math.max(1, Math.sqrt(this.def.mass)) : up;
  }
  /** Current goes through it (it struck the Aegis): it locks, shaking, and arcs crawl over it. */
  jolt(t: number, dmg: number): void {
    if (!this.alive || this.state === 'frozen') return;
    this.shock = t; this.zap = 0; this.flash = 1; this.body.hitColour(0.25, 0.75, 1);
    this.hp -= dmg;
    if (this.hp <= 0) this.die('force', this.x, this.z, 0, 0);
  }
  /**
   * Its blow reaches for its quarry (`on`: whether it was near enough). True if it struck. Turned by the Aegis, it is
   * thrown back, and what it struck with carries the current back into it.
   */
  bite(h: Target, dmg: number, on: boolean): boolean {
    const D = this.def, dx = h.x - this.x, dz = h.z - this.z, d = Math.hypot(dx, dz) || 1e-3;
    if (!on) return false;
    if (h.hurt(dmg, dx / d, dz / d)) { if (D.cold && !h.missed) smite(h, dx / d, dz / d, dmg); return true; }
    this.kx -= (dx / d) * 9 / D.mass; this.kz -= (dz / d) * 9 / D.mass; this.stagger = 0; this.state = 'hit'; this.st = 0; this.stun = 0.5; this.lift = 0;
    if (h.ward) {
      const sx = h.x - (dx / d) * h.ward, sz = h.z - (dz / d) * h.ward, p = this.limb(_v);
      arcBolt(sx, h.y + 1.1, sz, p.x, p.y, p.z, 0.3, 1); arcBolt(sx, h.y + 0.8, sz, this.x, this.y + D.height * 0.6, this.z, 0.22, 0.8);
      Sound.at('shock', this.x, this.z, 0.9, R(0.92, 1.1)); this.stun = 0.75; this.jolt(0.6, 10);
    }
    return false;
  }
  /** End the going of its attack now (it has met something). */
  stop(): void { if (this.state === 'attack' && this.hitAt < 0) this.hitAt = -2; }
  /** Knock the sense out of it for a while. */
  daze(t: number): void { if (this.alive && this.state !== 'frozen') { this.state = 'hit'; this.st = 0; this.stun = t; this.stagger = 0; this.lift = 0; this.cool = Math.max(this.cool, 0.5); } }
  /** A leg comes off it whole (the one farthest the way the blow was going), and lies twitching. */
  sever(): void {
    const b = this.body;
    let best = -1, far = -1e9;
    for (let i = 0; i < b.legs.length; i++) { const l = b.legs[i]; if (l.off || l.def.arm) continue; const d = (l.x - this.x) * this.ex + (l.z - this.z) * this.ez + R(0.2); if (d > far) { far = d; best = i; } }
    if (best < 0) return;
    const l = b.legs[best], c = this.ichor;
    // (it is not thrown: it has been cut from under the thing, and goes over where it stood)
    b.release((p) => p.mesh === l.up || p.mesh === l.low || p.mesh === l.foot, (_p, at) => { bleed(at.x, at.y, at.z, c, this.ex, this.ez, 8); return { vx: this.ex * R(0.8, 2) + RS(0.5), vy: R(0.3, 1.1), vz: this.ez * R(0.8, 2) + RS(0.5), spin: R(0.5, 1.6), life: R(5.5, 7), edge: c, twitch: R(1.4, 2.2), bleed: c }; });
    Sound.at('chitin_crack', this.x, this.z, 0.9, R(0.9, 1.1));
  }
  /** Up to n of its limbs come away from it where it has landed on them, and lie beside it. */
  shed(n: number): void {
    const b = this.body, c = this.ichor;
    for (const l of b.legs) {
      if (n <= 0) break;
      if (l.off || R() < 0.3) continue;
      n--;
      b.release((p) => p.mesh === l.up || p.mesh === l.low || p.mesh === l.foot, (_p, at) => { bleed(at.x, at.y, at.z, c, this.ex, this.ez, 5); return { vx: this.ex * R(0.5, 2) + RS(0.9), vy: R(0.6, 1.8), vz: this.ez * R(0.5, 2) + RS(0.9), spin: R(1, 3), life: R(4, 5.5), edge: c, twitch: R(1, 1.8), bleed: c }; });
    }
    Sound.at('chitin_crack', this.x, this.z, 0.8, R(0.95, 1.15));
  }
  /** One of its sacs bursts. */
  pop(p: Piece, hot = 0): void {
    const at = this.body.drop(p, _v), big = Math.max(p.half.x, p.half.y, p.half.z);
    burst(at.x, at.y, at.z, this.y, this.ichor, clamp(big / 0.22, 0.6, 1.8), hot, this.ex, this.ez);
  }
  /** The next of its sacs that is still whole bursts (never the one named `spare`). False if none was left. */
  popNext(hot = 0, spare?: string): boolean { const p = this.body.pieces.find((q) => q.on && q.def.organ && q.def.name !== spare); if (p) this.pop(p, hot); return !!p; }
  popAll(hot = 0): void { for (const p of this.body.pieces) if (p.on && p.def.organ) this.pop(p, hot); }
  /** A plate comes away from it, with no blow to send it anywhere: it slides off and falls. */
  slough(): void {
    const p = this.body.pieces.find((q) => q.on && !q.def.organ && q.def.sheds !== undefined);
    if (!p) return;
    this.body.release((q) => q === p, (_q, at) => { Debris.chips(at.x, at.y, at.z, 3, 0, 2, 0, 2); return { vx: (at.x - this.x) * R(1, 2.5) + RS(0.8), vy: R(1, 2.5), vz: (at.z - this.z) * R(1, 2.5) + RS(0.8), spin: R(2, 6), life: R(5, 7), edge: EMBER }; });
    Sound.at('chitin_crack', this.x, this.z, 0.9, R(0.85, 1.1));
  }
  /**
   * Everything left of it is let go: thrown `out` from its middle, `up`, and `along` the way the blow went (each a
   * least and a most, m/s). `more` adds to what is done with each piece.
   */
  strew(out: readonly [number, number], up: readonly [number, number], along: readonly [number, number], spin: readonly [number, number], edge: readonly [number, number, number], more?: (p: Piece) => Partial<Throw>): void {
    const cx = this.x, cz = this.z, cy = this.y + this.def.height * 0.4, dx = this.ex, dz = this.ez, bio = !!this.def.bio;
    this.body.release(() => true, (p, at): Throw => {
      _a.set(at.x - cx, (at.y - cy) * 0.5, at.z - cz); const l = _a.length() || 1, k = 1 / Math.sqrt(p.def.mass ?? 1), o = R(out[0], out[1]) / l, al = R(along[0], along[1]);
      return { vx: (_a.x * o + dx * al) * k, vy: (R(up[0], up[1]) + _a.y * o) * k, vz: (_a.z * o + dz * al) * k, spin: R(spin[0], spin[1]), life: R(5.5, 8), edge, twitch: p.def.limb ? R(1, 2.2) : 0, bleed: bio && p.def.limb ? this.ichor : undefined, ...more?.(p) };
    });
  }

  /**
   * A Warden comes apart: what held it together lets go all at once, and it is pieces. They lie where they fall a moment
   * in the frost that came off them, and then go as the Fray's dead go: from their edges inward, in sparks. Fire and
   * current end it the same way, and only what its pieces carry differs: out of fire they fall glowing and trail it,
   * and there is no frost left on them to come off; with current in it, the last of that jumps between them as they part.
   */
  sunder(dx: number, dz: number, how: Death = 'fall'): void {
    const D = this.def, cx = this.x, cz = this.z, cy = this.y + D.height * 0.5;
    const tall = D.height > 1.9, k0 = tall ? 1.25 : 0.9, far = how === 'force' ? 2.6 : 1, hot = how === 'burn', live = how === 'shock';
    Sound.at('mech_break', cx, cz, 0.9, R(0.92, 1.1), 0.06);
    if (hot) {
      VFX.flash(cx, cy, cz, 1, 0.55, 0.2, tall ? 15 : 10, 5.5, 0.4, { pow: 1.8, glow: 1.4 });
      VFX.flare(cx, cy, cz, tall ? 2.6 : 1.9, 1, 0.62, 0.26, 0.14, -dz || 1, dx, 0.9);
      FX.sparks(cx, cy, cz, dx * 0.5, 0.6, dz * 0.5, 34 * k0, 8, 1, this.y, 1.1, [7, 2.6, 0.5]);
      for (let i = FX.n(tall ? 22 : 12); i > 0; i--) { const p = this.limb(_v); FX.add.spawn(p.x, p.y, p.z, dx * R(0, 2) + RS(1.2), R(1, 4.5), dz * R(0, 2) + RS(1.2), R(0.5, 1.3), R(0.04, 0.09), 7.5, R(2.2, 3.8), 0.6, -1, 1); }
      Sound.at('blast', cx, cz, 0.4, R(1.25, 1.45), 0.05);
    } else {
      knell(cx, cy, cz, tall);
      FX.sparks(cx, cy, cz, dx * 0.5, 0.4, dz * 0.5, 30 * k0, 9, 1, this.y, 1);
      for (let i = 0; i < (tall ? 30 : 16); i++) { const p = this.limb(_v); FX.add.spawn(p.x, p.y, p.z, dx * R(0, 4) + RS(3.5), R(0.5, 6), dz * R(0, 4) + RS(3.5), R(0.5, 1.3), R(0.03, 0.06), 4.6, 7, 10, 13, 0.2, this.y, 0.4); }
      rime(cx, this.y, cz, 2.2 * k0, 7, 0.8);
    }
    if (live) for (let i = 0; i < 4; i++) { const a = this.limb(_v).clone(), b = this.limb(_v); arcBolt(a.x, a.y, a.z, b.x + RS(0.5), b.y + R(0.2, 0.7), b.z + RS(0.5), 0.14, 0.7); }
    FX.dust(cx, this.y, cz, 1.1 * k0, dx, dz);
    Debris.rivets(cx, cy, cz, tall ? 8 : 5, dx * 3.5, 4, dz * 3.5, 3.6, DIM);
    this.body.release(() => true, (p, at): Throw => {
      _a.set(at.x - cx, (at.y - cy) * 0.5, at.z - cz); const o = _a.multiplyScalar((R(1, 3.2) * far) / (_a.length() || 1)), k = 1 / Math.sqrt(p.def.mass ?? 1);
      return { vx: (dx * R(1.2, 4) * far + o.x) * k, vy: (R(1.8, 5) + o.y) * k, vz: (dz * R(1.2, 4) * far + o.z) * k, spin: R(4, 12), life: R(3.5, 4.3), edge: hot ? EMBER : DIM, fade: 1.9, motes: hot ? CINDER : RIME, heat: hot ? R(0.7, 1.15) : undefined };
    });
  }

  /** It comes apart. Every piece is thrown as the blow that killed it would throw it. */
  private die(how: Death, fx: number, fz: number, dx: number, dz: number): void {
    const D = this.def, big = !!D.big, cx = this.x, cz = this.z, cy = this.y + D.height * 0.5;
    this.ex = dx; this.ez = dz; this.death = how; this.lift = how === 'drop' ? this.lift : 0;
    const out = (at: Vector3, k: number): Vector3 => { _a.set(at.x - cx, (at.y - cy) * 0.5, at.z - cz); const l = _a.length() || 1; return _a.multiplyScalar(k / l); };
    const light = (p: Piece): number => 1 / Math.sqrt(p.def.mass ?? 1);
    let n = 0;
    if (how === 'void') {
      // unmade: the star takes it a piece at a time, the farthest last (and a grown thing's sacs burst as they are drawn)
      this.state = 'dead'; this.st = 0; this.gone = true;
      if (D.bio) { this.popAll(); Sound.at(D.voice + '_death', cx, cz, 0.7, R(0.95, 1.15), 0.06); }
      this.body.release(() => true, (p, at): Throw => ({ vx: RS(0.6), vy: R(0.6, 1.8), vz: RS(0.6), spin: R(4, 11), life: 3, edge: VIOLET, to: [fx, this.y + 1.15, fz], wait: 0.02 + 0.03 * n++ * (big ? 0.6 : 1) + 0.05 * Math.hypot(at.x - fx, at.z - fz) }));
      return;
    }
    // what has grown goes down whole, its own kind's way, and lies where it fell
    const lay = how !== 'drop' && D.bio ? LAYS[this.kind]?.[how] ?? LAYS[this.kind]?.fall : undefined;
    if (lay) {
      // (a death that came from nowhere in particular still has to fall some way)
      if (!dx && !dz) { const a = R(TAU); this.ex = Math.sin(a); this.ez = Math.cos(a); }
      this.state = 'dying'; this.st = 0; this.lay = lay; this.end = null; this.beat = 0; this.laid = 0; this.cold = 0; this.dim = 0; this.stagger = 0; this.pullT = 0;
      if (!lay.seize) this.shock = 0;
      if (lay.hurl) { const v = lay.hurl / Math.sqrt(D.mass); this.kx = this.ex * v; this.kz = this.ez * v; }
      this.body.edge(lay.edge ?? this.ichor); this.body.onLand = (hard, first) => lay.land?.(this, hard, first);
      Sound.at(D.voice + '_death', cx, cz, 0.9, R(0.92, 1.1), 0.06);   // a beat after the blow that did it, so both are heard
      if (!lay.seize) this.letGo();
      return;
    }
    // a death that plays out: a machine's seizing, a fall off the edge of the world
    const end = how === 'drop' ? DROP : !D.bio && how === 'shock' ? (D.cold ? SEIZE_COLD : big ? SEIZE_BIG : SEIZE) : null;
    if (end) {
      this.state = 'dying'; this.st = 0; this.end = end; this.beat = 0; this.stagger = 0; this.pullT = 0;
      if (D.bio) Sound.at(D.voice + '_death', cx, cz, 0.9, R(0.92, 1.1), 0.06);   // a beat after the blow that did it, so both are heard
      return;
    }
    this.state = 'dead'; this.st = 0; this.gone = true;
    if (D.cold) { this.sunder(dx, dz, how); return; }
    if (how === 'burn') {
      // it bursts: the pieces go out hot, mostly the way the fire was going
      blast(cx, cy, cz, big ? 1.65 : 1.15, dx, dz);
      Sound.at('mech_explode', cx, cz, big ? 1.15 : 0.85, R(0.92, 1.1) * (big ? 0.82 : 1), 0.07);
      Debris.scrap(cx, cy, cz, big ? 12 : 6, dx * 5, 5, dz * 5, 4.5, 1.4);
      this.body.release(() => true, (p, at): Throw => {
        const o = out(at, R(2.5, 7)), k = light(p) * (big ? 1.5 : 1);
        return { vx: (dx * R(3, 9.5) + o.x) * k, vy: (R(3.5, 9) + o.y) * k, vz: (dz * R(3, 9.5) + o.z) * k, spin: R(8, 22), life: R(5.5, 8), edge: EMBER, heat: R(1.1, 1.75) };
      });
      return;
    }
    // steel (or a throw): it stops, and is pieces, and the pieces fall
    const far = how === 'force' ? 2.6 : 1;
    Sound.at('mech_break', cx, cz, big ? 1.1 : 0.9, R(0.92, 1.1) * (big ? 0.75 : 1), 0.06);
    VFX.flash(cx, cy, cz, 1, 0.7, 0.35, big ? 16 : 9, 5, 0.22, { pow: 2, glow: 1.2 });
    for (let i = 0; i < (big ? 40 : 22); i++) { const p = this.limb(_v); FX.add.spawn(p.x, p.y, p.z, dx * R(0, 5) + RS(4.5), R(0.5, 7), dz * R(0, 5) + RS(4.5), R(0.35, 1.1), R(0.03, 0.06), 11, 7.6, 3.8, 15, 0, this.y, 1); }
    VFX.flare(cx, cy, cz, big ? 3.4 : 2.2, 1, 0.6, 0.26, 0.13, -dz, dx, 1);
    FX.dust(cx, this.y, cz, big ? 1.7 : 0.8, dx, dz);
    Debris.scrap(cx, cy, cz, big ? 9 : 5, dx * 3, 3.5, dz * 3, 3);
    this.body.release(() => true, (p, at): Throw => {
      const o = out(at, R(0.5, 2.2) * far), k = light(p) * (big ? 1.5 : 1);
      return { vx: (dx * R(0.8, 3.2) * far + o.x) * k, vy: (R(1.2, 4.2) + o.y) * k, vz: (dz * R(0.8, 3.2) * far + o.z) * k, spin: R(3, 11), life: R(6, 9), edge: EMBER };
    });
  }
  /** Frozen through and struck: it breaks the way ice breaks, and what is left of it slides. */
  private shatter(): void {
    const D = this.def, big = !!D.big, cx = this.x, cz = this.z, cy = this.y + D.height * 0.5;
    this.state = 'dead'; this.death = 'shatter'; this.gone = true;
    Sound.at('shatter', cx, cz, 1, R(0.92, 1.1)); Sound.at(D.bio ? 'chitin_crack' : 'mech_break', cx, cz, D.bio ? 0.8 : 0.5, R(1.1, 1.3));
    VFX.flash(cx, cy, cz, 0.5, 0.8, 1, 16, 6, 0.3, { pow: 2, glow: 1.5 });
    const n = big ? 90 : 46;
    for (let i = 0; i < n; i++) {
      const p = this.limb(_v), a = R(TAU), s = R(1.2, 6.5);
      FX.add.spawn(p.x + RS(0.15), p.y + RS(0.15), p.z + RS(0.15), Math.cos(a) * s, R(0.5, 5), Math.sin(a) * s, R(0.45, 1.15), R(0.035, 0.11), 1.6, 3.2, 5, 13, 0.6);
    }
    for (let i = 0; i < 5; i++) FX.soft.spawn(cx + RS(0.4), this.y + R(0.3, D.height * 0.8), cz + RS(0.4), RS(1.6), R(0.2, 1), RS(1.6), R(0.5, 1), R(0.45, 0.85), 0.16, 0.22, 0.3, 0, 2);
    this.body.release(() => true, (p, at): Throw => {
      _a.set(at.x - cx, 0, at.z - cz); const l = _a.length() || 1, k = R(2.2, 6.5) / Math.sqrt(p.def.mass ?? 1) / l;
      return { vx: _a.x * k + RS(1.2), vy: R(1, 4.5), vz: _a.z * k + RS(1.2), spin: R(4, 13), life: R(3.2, 4.6), edge: ICE, ice: true };
    });
  }
  /** Nothing holds it up any longer: its body is given to the ground, the way the blow went. */
  private letGo(): void {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    this.body.fall(this.lay!.slump(this, this.ex * c - this.ez * s, this.ex * s + this.ez * c), this.x, this.y + this.lift, this.z, this.yaw);
  }
  /** Its lying down, a frame of it: what happens on the way, what happens once it is down, and at last its going. */
  private lie(dt: number, nav: NavField): void {
    const E = this.lay!, b = this.body;
    if (!b.slump && this.st >= (E.seize ?? 0)) this.letGo();
    while (E.beats && this.beat < E.beats.length && this.st >= E.beats[this.beat][0]) E.beats[this.beat++][1](this, nav);
    while (E.after && this.laid < E.after.length && b.down >= E.after[this.laid][0]) E.after[this.laid++][1](this, nav);
    E.tick?.(this, this.st, dt);
    if (!b.still && b.down < 3) return;
    this.cold += dt;
    if (this.cold < E.rest) return;
    // it goes from its edges inward, and what it was goes up from it as sparks of its own colour
    const c = E.edge ?? this.ichor;
    this.dim = sat((this.cold - E.rest) / E.fade);
    if (R() < dt * 34 * (1 - this.dim)) { const p = this.limb(_v); FX.add.spawn(p.x + RS(0.1), p.y + RS(0.1), p.z + RS(0.1), RS(0.3), R(0.5, 1.7), RS(0.3), R(0.45, 1), R(0.03, 0.065), c[0] * 5 + 0.4, c[1] * 5 + 0.4, c[2] * 5 + 0.4, -1.3, 0.6); }
    if (this.dim >= 1) { this.state = 'dead'; this.gone = true; }
  }
  /** Its dying, a frame of it. */
  private expire(dt: number, nav: NavField): void {
    const E = this.end!;
    while (E.beats && this.beat < E.beats.length && this.st >= E.beats[this.beat][0]) E.beats[this.beat++][1](this, nav);
    E.tick?.(this, this.st, dt);
    if (this.st >= E.dur) { E.done(this, nav); this.state = 'dead'; this.gone = true; }
  }

  update(dt: number, h: Target, nav: NavField, all: Foe[]): void {
    const D = this.def, M = this.move;
    this.st += dt; this.cool -= dt; this.flash = Math.max(0, this.flash - dt * 6.5);
    const dx = h.x - this.x, dz = h.z - this.z, d = Math.hypot(dx, dz) || 1e-3, face = Math.atan2(dx, dz);
    // a ward about the knight (the Aegis) is as far as anything gets
    const hr = Math.max(h.r, h.ward ?? 0), edge = d - hr, turn = D.turn ?? 8, slow = 1 - 0.5 * this.chill;
    // its own way this frame: along its heading (mv), and bodily (sx, sz: a thing that circles or backs off)
    let mv = 0, sx = 0, sz = 0;
    // alight: the metal heats as it burns, throws embers, and the fire eats at it
    if (this.burn > 0) {
      this.burn -= dt; this.heat = damp(this.heat, 0.85, 3, dt);
      this.acc += dt * 42;
      while (this.acc > 1) { this.acc--; const p = this.limb(_v); FX.add.spawn(p.x + RS(0.12), p.y + RS(0.12), p.z + RS(0.12), RS(0.35), R(0.9, 2.6), RS(0.35), R(0.25, 0.7), R(0.05, 0.12), 6, 2.1, 0.45, -1.6, 0.6); }
      if (this.state !== 'frozen' && this.state !== 'dying') { this.hp -= 11 * dt; if (this.hp <= 0) { this.die('burn', this.x, this.z, 0, 0); if (this.gone) return; } }
    } else this.heat = damp(this.heat, 0, 1.2, dt);
    this.ice = damp(this.ice, this.state === 'frozen' ? 1 : Math.min(0.5, this.chill * 0.6), this.state === 'frozen' ? 16 : 3, dt);
    if (this.state !== 'frozen') this.chill = Math.max(0, this.chill - dt / 4);
    for (const k in this.own) this.own[k] -= dt;
    // current: it cannot move, and small arcs walk over it
    if (this.shock > 0) {
      this.shock -= dt; this.zap -= dt;
      if (this.zap <= 0) { this.zap = 0.07; const a = this.limb(_v).clone(), b = this.limb(_v); arcBolt(a.x, a.y, a.z, b.x, b.y + 0.2, b.z, 0.1, 0.5); FX.add.spawn(b.x, b.y, b.z, RS(2), R(0.5, 3), RS(2), R(0.12, 0.3), R(0.03, 0.05), 2, 5, 8, 9, 1); }
    }

    switch (this.state) {
      case 'idle':
        if (!this.hold && d < D.aggro && Math.abs(h.y - this.y) < 1.7) { this.state = D.notice ? 'alert' : 'chase'; this.st = 0; Sound.at(D.cry ? D.cry[0] : D.voice + '_alert', this.x, this.z, 0.8, R(0.9, 1.1) * (D.cry ? D.cry[1] : 1)); }
        break;
      case 'alert':
        // it has seen him: it turns, and makes its noise, before it comes
        this.yaw = angDamp(this.yaw, face, turn * 0.6, dt);
        if (this.st >= D.notice!) { this.state = 'chase'; this.st = 0; }
        break;
      case 'chase': {
        // the grown ones find their way round what stands between: the Fray is open ground strewn with stone, and a
        // thing that only ever walks straight at him ends its hunt against the first rock
        let ux = dx / d, uz = dz / d, to = face;
        if (D.way) {
          this.seek -= dt;
          if (this.seek <= 0) {
            const wide = Math.max(0.42, Math.min(D.girth ?? D.r, 2.4) * 0.9), shut = d < 40 && !nav.clear(this.x, this.z, h.x, h.z, wide);
            this.route = shut ? nav.path(this.x, this.z, h.x, h.z, wide) : null;
            this.seek = shut && !this.route ? R(1.6, 2.4) : R(0.35, 0.6);
          }
          const way = this.route;
          if (way) {
            while (way.length > 1 && Math.hypot(way[0][0] - this.x, way[0][1] - this.z) < this.r + 0.5) way.shift();
            const wx = way[0][0] - this.x, wz = way[0][1] - this.z, wd = Math.hypot(wx, wz);
            if (wd > 0.2) { ux = wx / wd; uz = wz / wd; to = Math.atan2(wx, wz); }
          }
        }
        const round = this.route !== null;
        this.yaw = angDamp(this.yaw, to, turn * slow, dt);
        const near = D.reach * 0.78 + hr;
        if (!D.way) { if (d > near) mv = d > D.chargeAt ? D.run : D.walk; }
        else if (D.way === 'dart') {
          // rushes and stops: in toward its ring about him, round it, out again if he comes at it
          this.nap -= dt;
          if (this.nap <= 0) { this.rush = !this.rush; this.nap = this.rush ? R(0.28, 0.6) : R(0.1, 0.38); if (R() < 0.3) this.side = -this.side; }
          if (this.rush) { const rad = round || edge > D.keep! + 0.9 ? 1 : edge < D.keep! - 1.1 ? -0.8 : 0, tan = round ? 0 : this.side * (rad ? 0.45 : 1), k = D.run / Math.hypot(rad, tan); sx = (ux * rad - uz * tan) * k; sz = (uz * rad + ux * tan) * k; }
        } else if (D.way === 'loom') {
          // it comes slowly to the distance its hooks reach from, holds there, and sidles while it waits
          const rad = round || edge > D.keep! + 0.5 ? 1 : edge < D.keep! - 1.6 ? -0.75 : 0, tan = rad ? 0 : this.side * 0.45, sp = edge > D.chargeAt ? D.run : D.walk;
          this.nap -= dt; if (this.nap <= 0) { this.nap = R(2, 4.5); this.side = -this.side; }
          sx = (ux * rad - uz * tan) * sp; sz = (uz * rad + ux * tan) * sp;
        } else if (D.way === 'drift') {
          // it floats in to hang over him, and goes slowly round
          const keep = D.close !== undefined && this.cool <= 0.6 && (this.own[D.moves[0].id] ?? 0) <= 0.6 ? D.close : D.keep!;
          const rad = round || edge > keep + 0.3 ? 1 : edge < keep - 0.9 ? -0.5 : 0, tan = round ? 0 : this.side * 0.4, sp = edge > D.chargeAt ? D.run : D.walk;
          this.nap -= dt; if (this.nap <= 0) { this.nap = R(2.5, 5); this.side = -this.side; }
          sx = (ux * rad - uz * tan) * sp; sz = (uz * rad + ux * tan) * sp;
        } else if (edge > D.reach * 0.6 && Math.abs(angDiff(this.yaw, to)) < 1.1) mv = d > D.chargeAt ? D.run : D.walk;
        const off = Math.abs(angDiff(this.yaw, face));
        let pick: Move | null = null;
        // (of a swarm, two at a time come in, and no two begin together)
        if (this.cool <= 0 && (!(D.bio || D.turns) || (Foes.lull <= 0 && (Foes.pressing[this.kind] ?? 0) < 2))) for (const m of D.moves) if (edge >= m.from && edge < m.to && off < m.arc && (this.own[m.id] ?? 0) <= 0 && !(round && m.drive) && (!m.can || m.can(this, h, nav))) { pick = m; break; }
        if (pick) {
          this.state = 'attack'; this.st = 0; this.struck = false; this.hitAt = -1; this.move = pick; this.mark = 0; this.blocked = false;
          if (pick.own) this.own[pick.id] = pick.wind + pick.go + pick.own * R(0.85, 1.2);
          if (D.bio || D.turns) { Foes.pressing[this.kind] = (Foes.pressing[this.kind] ?? 0) + 1; Foes.lull = 0.45; }
          pick.begin?.(this, h, nav);
          Sound.at(D.voice + '_attack', this.x, this.z, 0.85, R(0.92, 1.08));
        } else if (d > D.aggro * 2.4) this.state = 'idle';
        break;
      }
      case 'attack': {
        // the tell, in which it still turns to him (till it has chosen its line); the going; the blow; the recovery
        if (this.st < M.wind) { if (this.st < M.wind * M.lock) this.yaw = angDamp(this.yaw, face, M.track * slow, dt); M.tell?.(this, this.st / M.wind, h, nav, dt); }
        else if (this.hitAt === -1 && this.st < M.wind + M.go) { mv = M.drive ? M.drive(this, (this.st - M.wind) / M.go, h, nav, dt) : 0; if (this.state !== 'attack') break; }
        if (this.hitAt < 0 && (this.hitAt === -2 || this.st >= M.wind + M.go)) {
          this.struck = true; this.hitAt = this.st;
          M.land(this, h, nav);
        }
        if (this.state === 'attack' && this.hitAt >= 0 && this.st >= this.hitAt + M.after) { this.state = 'chase'; this.st = 0; this.cool = M.rest * R(0.8, 1.3); }
        break;
      }
      case 'hit':
        if (this.st >= this.stun) { this.state = 'chase'; this.st = 0; }
        break;
      case 'frozen':
        if (this.doom > 0) { this.doom -= dt; if (this.doom <= 0) { this.shatter(); return; } }
        else { this.frost -= dt; if (this.frost <= 0) { this.state = 'chase'; this.st = 0; if (D.bio) this.chill = 1; } }
        break;
      case 'dying':
        if (this.lay) this.lie(dt, nav); else this.expire(dt, nav);
        if (this.gone) return;
        break;
      case 'dead': return;
    }

    // the star's pull overrides its own feet; otherwise it goes where it meant to, plus whatever threw it
    if (this.pullT > 0) {
      this.pullT -= dt;
      const px = this.pullX - this.x, pz = this.pullZ - this.z, pd = Math.hypot(px, pz);
      if (pd > 0.5) { const s = Math.min(pd - 0.5, (4 + pd * 3.5) * dt) / pd; this.x += px * s; this.z += pz * s; }
      this.lift = damp(this.lift, this.pullUp, this.pullUp > 0.6 ? 4.5 : 8, dt);
    } else if (!(this.state === 'attack' && this.move.drive) && this.death !== 'drop') this.lift = damp(this.lift, 0, 9, dt);
    // (a body thrown dead keeps its way while it is in the air, and loses it fast once it is down and dragging)
    const kd = this.lay && this.body.slump ? (this.body.down < 0 ? 0.5 : 7) : 5.5;
    this.kx = damp(this.kx, 0, kd, dt); this.kz = damp(this.kz, 0, kd, dt);
    if (this.shock > 0) mv = sx = sz = 0;
    // what goes bodily gathers and loses its way gradually, and the more slowly the heavier it is: a small thing is off
    // at once and stops dead, a great one leans into its going and has to be brought up; what floats is slowest of all
    if (D.way) { const k = D.way === 'dart' ? 9 : D.way === 'drift' ? 1.8 : 4.4 / Math.sqrt(D.mass); this.gx = damp(this.gx, sx * slow, k, dt); this.gz = damp(this.gz, sz * slow, k, dt); }
    const x0 = this.x, z0 = this.z, wx = (Math.sin(this.yaw) * mv * slow + this.gx + this.kx) * dt, wz = (Math.cos(this.yaw) * mv * slow + this.gz + this.kz) * dt;
    if (this.death === 'drop') {
      // over the edge: nothing under it, and it goes down turning, into the dark
      this.x += this.kx * dt; this.z += this.kz * dt; this.fallV += 26 * dt; this.y -= this.fallV * dt;
      this.root.rotation.x += dt * 2.6; this.root.rotation.z += dt * 1.7;
      const m = this.motion(dt); m.look = 0; m.dist = d;
      this.body.update(dt, m, nav); this.body.paint(sat(this.st / this.end!.dur - 0.3), this.flash, this.ice, this.heat);
      return;
    }
    if (this.state !== 'frozen') { this.x += wx; this.z += wz; }
    // bodies do not stand in one another, nor in the knight (what lies dead is not shouldered about by the living)
    if (!this.lay) for (const o of all) {
      if (o === this || !o.alive) continue;
      const ox = this.x - o.x, oz = this.z - o.z, od = Math.hypot(ox, oz), need = this.r + o.r;
      if (od < need && od > 1e-4) { const s = ((need - od) / od) * 0.5 * (o.def.mass / (o.def.mass + D.mass)) * 2; this.x += ox * s; this.z += oz * s; }
    }
    const need = this.r + hr;
    if (d < need && this.alive) { this.x -= (dx / d) * (need - d); this.z -= (dz / d) * (need - d); }
    // thrown at the lip of the world, where there is a lip: over it goes
    const thrown = Math.hypot(this.kx, this.kz);
    if (Foes.edges && thrown > 3.2 && this.state !== 'frozen' && nav.sdf(this.x, this.z) < this.r) {
      const ux = this.kx / thrown, uz = this.kz / thrown;
      if (!nav.isGround(this.x + ux * (this.r + 0.7), this.z + uz * (this.r + 0.7)) && !nav.isGround(this.x + ux * (this.r + 1.8), this.z + uz * (this.r + 1.8))) {
        this.kx = ux * Math.max(thrown, 4.5); this.kz = uz * Math.max(thrown, 4.5); this.lift = 0.5; this.fallV = -2;
        if (this.alive) { this.death = 'drop'; this.die('drop', this.x, this.z, ux, uz); } else { this.death = 'drop'; this.end = DROP; this.lay = null; this.body.loose = true; this.st = 0; }
        return;
      }
    }
    // (the brute shoulders between things a little narrower than it is: against the world it is not quite its full width)
    this.r = D.girth ?? D.r;
    const hit = nav.collide(this);
    this.r = D.r;
    // and whatever has, however it came there, nothing under it at all, falls
    if (Foes.edges && this.alive && this.state !== 'frozen' && !nav.isGround(this.x, this.z)) {
      this.air += dt;
      if (this.air > 0.3) { this.lift = 0; this.fallV = 0; this.death = 'drop'; this.die('drop', this.x, this.z, 0, 0); return; }
    } else this.air = 0;
    this.blocked = hit && Math.hypot(this.x - x0, this.z - z0) < Math.hypot(wx, wz) * 0.45;
    this.y = damp(this.y, nav.height(this.x, this.z), 20, dt);
    const m = this.motion(dt); m.look = angDiff(this.yaw, face); m.dist = d;
    this.body.update(dt, m, nav);
    this.body.paint(this.dim, this.flash, this.ice, this.heat);
    if (this.lamp) { const s = this.lamp.src, c = this.ichor; this.body.where('hull', _v); s.x = _v.x; s.y = _v.y + 0.9; s.z = _v.z; s.r = c[0]; s.g = c[1]; s.b = c[2]; s.i = 5 * this.body.lamp * (this.body.left > 4 ? 1 : 0); s.on = this.awake ? 1 : 0; }
  }
  /** How bright its organs stand just now (for the light they lay on the ground). */
  /** What it keeps off the ground it stands on: its body, and each foot of the tall ones. */
  shade(): void {
    const D = this.def, hull = this.body.hull, e = hull.matrixWorld.elements, tall = D.height > 1.2, k = 1 - this.dim, fr = clamp(D.height * 0.09, 0.14, 0.55) * k;
    hull.updateWorldMatrix(true, false);   // where it is now, not where it was last drawn
    // (what hangs in the air is given more than its size: the dark under it is all that says where it is)
    Contact.put(e[12], Math.max(e[13], this.y + 0.2), e[14], Math.max(this.r, D.height * (D.way === 'drift' ? 0.52 : 0.3)) * k);
    if (tall && k > 0.5) for (const l of this.body.legs) if (!l.off && !l.def.arm) Contact.put(l.x, l.y + fr * 0.4, l.z, fr);
  }
  /** Dead, and lying where it fell (it still keeps the light off the ground). */
  get lain(): boolean { return this.state === 'dying' && !!this.lay; }
  get shine(): number { return this.def.bio && this.state !== 'frozen' && this.body.pieces.some((p) => p.on && p.def.organ) ? this.body.lamp : 0; }
  get organ(): readonly [number, number, number] { return this.ichor; }
  /** The way it is going down (the way the blow that killed it was going). */
  get falling(): readonly [number, number] { return [this.ex, this.ez]; }
  /** Send it bodily over the ground (m/s). */
  shove(vx: number, vz: number): void { this.kx += vx; this.kz += vz; }
  dispose(): void { this.body.dispose(); if (this.lamp) { this.lamp.src.i = 0; this.lamp.held = false; this.lamp = null; } }
}

// ------------------------------------------------------------------ deaths that take time
/** Sparks out of it, upward, from wherever its joints are. */
function fountain(f: Foe, n: number): void {
  for (let i = 0; i < n; i++) { const p = f.limb(_v); FX.add.spawn(p.x, p.y, p.z, RS(1.8), R(2, 7), RS(1.8), R(0.25, 0.6), R(0.025, 0.05), 3.5, 5.5, 9, 13, 1); }
}
/** A machine with the current in it: every servo locked and shaking, sparks from every joint, till its core lets go. */
const seize = (dur: number, size: number): Ending => ({
  dur,
  tick(f, t, dt) { f.shock = Math.max(f.shock, 0.3); if (R() < dt * (20 + 60 * t / dur)) fountain(f, 2); },
  done(f) {
    const cy = f.y + f.def.height * 0.5;
    blast(f.x, cy, f.z, size, 0, 0); VFX.flash(f.x, cy, f.z, 0.5, 0.75, 1, 20, 7, 0.3, { pow: 2, glow: 1.6 });
    Sound.at('mech_explode', f.x, f.z, 0.9, R(1, 1.15)); Sound.at('shock', f.x, f.z, 0.8, R(0.8, 0.95));
    fountain(f, FX.n(30)); Debris.scrap(f.x, cy, f.z, 6, 0, 5, 0, 4, 1);
    f.strew([1.5, 5.5], [2.5, 7], [0, 0], [6, 18], SPARK, () => ({ heat: R(0.2, 0.55), smoke: 3.5 }));
  },
});
const SEIZE = seize(0.8, 0.85), SEIZE_BIG = seize(1.15, 1.3);
/** A Warden with the current in it: locked and shaking a moment, sparks from every joint, and then it lets go as its kind does. */
const SEIZE_COLD: Ending = {
  dur: 0.5,
  tick(f, t, dt) { f.shock = Math.max(f.shock, 0.3); if (R() < dt * (26 + 60 * t * 2)) fountain(f, 2); },
  done(f) { Sound.at('shock', f.x, f.z, 0.5, R(0.85, 1)); f.sunder(0, 0, 'shock'); },
};
/** Over the edge. Nothing is left of it to let go: it is gone into the dark below. */
const DROP: Ending = { dur: 1.5, done(f) { f.body.release(() => true, () => ({ vx: 0, vy: 0, vz: 0, spin: 0, life: 0.01, edge: EMBER })); } };

// ------------------------------------------------------------------ how the grown ones go down

/** (How a kind lies down when it has a way of its own: none of the Wardens has. They stand, and come apart.) */
const LAYS: Partial<Record<Kind, Partial<Record<Death, Lay>>>> = {};

// ------------------------------------------------------------------ who lives where
/**
 * What lives in a level. A pack is a band and where it keeps: [x, z, how many small ones, how many big ones]. `edges`:
 * the level's ground ends in open drops, and what is thrown off it falls.
 */
export interface SpawnTable {
  packs: Array<[number, number, number, number]>; small: Kind[]; big: Kind; edges?: boolean;
  /** those that keep a post instead of running in a band: [what, x, z, the way it faces] (a kind that comes in a clutch stands in a ring about the spot) */
  posts?: Array<[Kind, number, number, number]>;
}
/** What the Fray breeds (its level places the packs). Its ground ends in open air. */

/** How far from the knight they are still drawn and still live (m): things this size are seen a long way off through the rain. */
const WAKE = 62;

export const Foes = {
  list: [] as Foe[],
  /** the fallen: they walk again when the knight is well away */
  graves: [] as Array<{ kind: Kind; x: number; z: number; t: number }>,
  /** whether the fallen come back (not while a scene is being staged) */
  restless: true,
  /** the level has open edges: what is thrown at one goes over it, and dies falling */
  edges: false,
  /**
   * The grown things take turns, so that each one's tell can be read: how many of each kind are part way into an
   * attack, and how long before another of them may begin one.
   */
  pressing: {} as Partial<Record<Kind, number>>, lull: 0,
  /** where their quarry was last (what happens far from him is neither drawn nor felt) */
  hx: 0, hz: 0,
  get ready(): boolean { return !!PRINTS.lancer; },

  spawn(kind: Kind, x: number, z: number, yaw: number, nav: NavField): Foe | null {
    if (!PRINTS[kind]) return null;
    const f = new Foe(kind, x, z, yaw, nav.height(x, z), nav);
    this.list.push(f);
    return f;
  },
  clear(): void { for (const f of this.list) f.dispose(); this.list.length = 0; this.graves.length = 0; Debris.clear(); OrganLight.clear(); },
  /** Open ground near a spot, for a body of radius r. */
  ground(nav: NavField, x: number, z: number, r: number): [number, number] | null {
    // (a great body needs room about it, though not floor as level as a small one needs)
    for (let i = 0; i < 90; i++) { const a = i * 2.4, d = i * 0.22, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d; if (nav.isGround(px, pz) && nav.free(px, pz, Math.min(r, 0.8) + 0.25) && nav.sdf(px, pz) >= Math.min(r, 2.6)) return [px, pz]; }
    return null;
  },
  populate(nav: NavField, table: SpawnTable): void {
    let n = 0;
    this.edges = !!table.edges;
    for (const [x, z, small, big] of table.packs) for (let i = 0; i < small + big; i++) {
      const kind: Kind = i < small ? table.small[n++ % table.small.length] : table.big;
      // some come in a clutch where one was asked for
      for (let j = 0; j < (KINDS[kind].brood ?? 1); j++) {
        const K = KINDS[kind], a = R(TAU), d = K.big ? R(1) : R(0.6, 2.6) + K.r, p = this.ground(nav, x + Math.cos(a) * d, z + Math.sin(a) * d, K.girth ?? K.r);
        if (p) this.spawn(kind, p[0], p[1], R(TAU), nav);
      }
    }
    for (const [kind, x, z, yaw] of table.posts ?? []) {
      const K = KINDS[kind], many = K.brood ?? 1;
      for (let j = 0; j < many; j++) {
        const a = j * TAU / many + 0.6, d = many > 1 ? K.r * 2.6 : 0, p = this.ground(nav, x + Math.cos(a) * d, z + Math.sin(a) * d, K.girth ?? K.r);
        if (p) this.spawn(kind, p[0], p[1], yaw + (many > 1 ? RS(0.6) : 0), nav);
      }
    }
  },
  update(dt: number, h: Target, nav: NavField): void {
    const L = this.list, P = this.pressing;
    this.lull -= dt; this.hx = h.x; this.hz = h.z;
    for (const k in P) P[k as Kind] = 0;
    for (const f of L) if (f.pressing) P[f.kind] = (P[f.kind] ?? 0) + 1;
    for (let i = L.length - 1; i >= 0; i--) {
      // (the small ones are lost in the rain well before the great ones are, and are let sleep sooner)
      const f = L[i], far = Math.hypot(f.x - h.x, f.z - h.z) > (f.def.height > 3 ? WAKE : WAKE * 0.65) && f.alive;
      if (far !== !f.awake) { f.awake = !far; f.root.visible = !far; }
      if (!far) f.update(dt, h, nav, L);
      if (f.gone) { if (this.restless) this.graves.push({ kind: f.kind, x: f.okX ?? f.x, z: f.okZ ?? f.z, t: 0 }); f.dispose(); L.splice(i, 1); }
    }
    Wardens.update(dt, h, nav);
    Debris.update(dt, nav);
    // what they keep off the ground, and the light their organs lay on it: the nearest of them get both
    const near = L.filter((q) => q.awake).sort((p, q) => Math.hypot(p.x - h.x, p.z - h.z) - Math.hypot(q.x - h.x, q.z - h.z));
    for (const f of near) if (f.alive || f.lain) f.shade();
    OrganLight.begin();
    // (the tall ones carry their light clear of the ground, and it falls straight under them)
    for (const f of near) if (f.shine > 0) OrganLight.put(f.x, f.y, f.z, 1.3 + f.def.height * 0.9 + f.r, f.organ, f.shine * (f.def.big ? 0.5 : 0.36), f.def.height > 2.4 ? 0 : f.r * 1.15);
    OrganLight.end();
    const G = this.graves;
    for (let i = G.length - 1; i >= 0; i--) { const g = G[i]; g.t += dt; if (g.t > 40 && Math.hypot(g.x - h.x, g.z - h.z) > WAKE) { this.spawn(g.kind, g.x, g.z, R(TAU), nav); G.splice(i, 1); } }
  },
  // ---------------------------------------------------------------- blows. Each returns how many it landed on
  /** Everything in a sector about (x, z): from angle `a0` to `a1` either side of `yaw`, out to `reach`. */
  arc(x: number, y: number, z: number, yaw: number, a0: number, a1: number, reach: number, hit: Hit): number {
    const lo = Math.min(a0, a1) - 0.2, hi = Math.max(a0, a1) + 0.2;
    let n = 0;
    for (const f of this.list) {
      if (!f.alive || !f.awake || Math.abs(f.y - y) > 1.9) continue;
      const dx = f.x - x, dz = f.z - z, d = Math.hypot(dx, dz);
      if (d - f.r > reach) continue;
      const a = angDiff(yaw, Math.atan2(dx, dz));
      if (d > f.r + 0.3 && (a < lo || a > hi)) continue;
      if (f.take(hit, x, z, undefined, undefined, Math.sign(a1 - a0))) n++;
    }
    return n;
  },
  /** Everything along a line from (x, z) toward `yaw`, `len` long and `half` to either side; thrown along it. */
  line(x: number, y: number, z: number, yaw: number, len: number, half: number, hit: Hit): number {
    const ux = Math.sin(yaw), uz = Math.cos(yaw);
    let n = 0;
    for (const f of this.list) {
      if (!f.alive || !f.awake || Math.abs(f.y - y) > 1.9) continue;
      const dx = f.x - x, dz = f.z - z, along = dx * ux + dz * uz, side = Math.abs(dx * uz - dz * ux);
      if (along < -f.r || along > len + f.r || side > half + f.r) continue;
      if (f.take(hit, x, z, ux, uz)) n++;
    }
    return n;
  },
  /** Who stands along a line from (x, z) toward `yaw`, and how far along it each is: for a blow that travels. */
  along(x: number, y: number, z: number, yaw: number, len: number, half: number): Array<{ f: Foe; d: number }> {
    const ux = Math.sin(yaw), uz = Math.cos(yaw), out: Array<{ f: Foe; d: number }> = [];
    for (const f of this.list) {
      if (!f.alive || !f.awake || Math.abs(f.y - y) > 1.9) continue;
      const dx = f.x - x, dz = f.z - z, along = dx * ux + dz * uz, side = Math.abs(dx * uz - dz * ux);
      if (along < -f.r || along > len + f.r || side > half + f.r) continue;
      out.push({ f, d: Math.max(0, along - f.r) });
    }
    return out.sort((a, b) => a.d - b.d);
  },
  /** Everything within `r` of (x, z); the blow and its push fall off toward the rim by `soft` (0: none). */
  circle(x: number, y: number, z: number, r: number, hit: Hit, soft = 0): number {
    let n = 0;
    for (const f of this.list) {
      if (!f.alive || !f.awake || Math.abs(f.y - y) > 2.2) continue;
      const d = Math.hypot(f.x - x, f.z - z);
      if (d - f.r > r) continue;
      const k = 1 - soft * sat(d / r);
      if (f.take({ ...hit, dmg: hit.dmg * k, push: (hit.push ?? 0) * k }, x, z)) n++;
    }
    return n;
  },
  /** Draw everything within `r` of (x, z) toward it for `t` seconds, `up` metres off the ground. */
  pull(x: number, y: number, z: number, r: number, t: number, up = 0.5): void {
    for (const f of this.list) if (f.alive && f.awake && Math.abs(f.y - y) < 2.2 && Math.hypot(f.x - x, f.z - z) < r) f.pull(x, z, t, up);
  },
  /** How many still stand within `r` of a spot. */
  near(x: number, z: number, r: number): number { let n = 0; for (const f of this.list) if (f.alive && Math.hypot(f.x - x, f.z - z) < r) n++; return n; },
};
