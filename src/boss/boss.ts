// The Instrument: what the Vigil's round hall was built to keep, and what keeps it. Six and a half metres of clean iron
// on brass joints, a cage of struts about a white star for a chest, and for a right arm a blade of ice that has grown
// down over the arm it had: that is all it fights with, and it fights right-handed. It stands on the hall's stone
// before the stone knight until someone comes; then it turns.
//
// Its body and what it does are in rig.ts. Here is the fight: how it goes about the knight, what it swings and when,
// what that does to the knight and to the floor, and how it takes a blade and a spell. Nothing it swings is a number
// on a clock: a blow lands where the ice actually is, while it is moving fast enough to be a blow, and the floor is
// struck where the point actually meets it. Its three scenes (it wakes; it is broken open; it is unmade) are in
// scenes.ts.
import { Group, Mesh, Quaternion, Vector3, type Object3D } from 'three';
import { Sound } from '../audio/sound';
import { Cine } from '../cine/cine';
import { Clock } from '../core/clock';
import { R, RS, TAU, angDiff, clamp, damp, lerp, sat } from '../core/math';
import { ASSETS } from '../engine/assets';
import { Contact } from '../engine/contact';
import { Lights, type LightSrc } from '../engine/lights';
import { FX } from '../engine/particles';
import { scene } from '../engine/post/pipeline';
import { SHAKE } from '../engine/view';
import { Foes, type Hit } from '../foes/foes';
import { Debris } from '../foes/mech';
import { DIM, smite } from '../foes/wardens';
import type { Hero } from '../hero/hero';
import { Trail } from '../hero/trail';
import { clash, rime } from '../vfx/clash';
import { VFX } from '../vfx/stage';
import type { NavField } from '../world/nav';
import { patch, type Patch } from '../engine/materials';
import { CLIPS, Rig, TALL, ownIce, uBoss, uBossHit, type Joint } from './rig';

/** What it can take; the share of it left at which it is broken open (the second scene); how much it shrugs off before it reels. */
const HP = 2800, HALF = 0.5, POISE = 300;
/** How fast it turns to face (rad/s), how fast its walk is played, and the distance it likes to stand off at (m). */
const TURN = 1.5, GAIT = 0.8, KEEP = 7.5;
/** How it waits: on its feet, upright, facing the door, with its head bowed this far (rad) and its star dark. */
const BOWED = 0.34;
/** A weapon is a blow while its point moves faster than this (m/s). */
const LIVE = 15;
/**
 * The ice: how many times its model's length and width (its root is at the right elbow; it is as long as it can be
 * and still clear the floor when the arm hangs), and how far along the model (from the elbow) the part that cuts runs.
 */
const ICE = 0.8, ICE_W = 0.74, ICE0 = 0.4, ICE1 = 1.5;

/** A thing it does to the knight. Distances are from its middle to the knight's (m). */
export interface MoveDef {
  id: string; clip: string;
  /** seconds of the capture: where it is entered and where it is over; how fast it is played up to `cut` (the drawing back) and after it (the blow) */
  at: number; end: number; pre: number; cut: number; speed: number;
  /** how far it leans down into the blow (rad): the captures were swung at something its own height, and the knight comes up to its knee */
  bow: number;
  /** the stretches of the capture in which what it swings is a blow */
  live: [number, number][];
  /** tried when the knight is between these and within `arc` of where the blow comes down, which is `aim` to the left of dead ahead (rad); how likely beside the others that fit */
  from: number; to: number; aim: number; arc: number; w: number;
  /** what lands (the ice's; its foot's is four fifths of it); how much of the capture's own travel is kept */
  dmg: number; travel: number;
  /** until this far into the capture it still turns to put him where the blow comes down, this fast (rad/s) */
  track: number; turn: number;
  /** seconds before it does anything else; seconds before it may do this again; only once it has been broken open */
  rest: number; own: number; phase?: number;
}
/**
 * (Measured off the captures on this body, leaning as it does, with the ice on its arm: when each edge is fast, where it
 * passes at the knight's height, and from how far off a knight who stands still is in fact struck. They were swung with
 * a sword in the hand once; the ice is on the forearm and a good metre shorter, so every reach here is shorter than the
 * capture looks, and the sideways cut is a low one now: the old one went over the knight's head.)
 */
export const MOVES: MoveDef[] = [
  { id: 'cleave', clip: 'slash_down', at: 0, end: 1.22, pre: 0.42, cut: 0.42, speed: 0.8, bow: 0.24, live: [[0.42, 0.86]], from: 1.6, to: 6.4, aim: 0.42, arc: 0.7, w: 3, dmg: 30, travel: 1, track: 0.44, turn: 2.6, rest: 1.1, own: 2.5 },
  { id: 'combo', clip: 'combo_2h', at: 0.05, end: 3.15, pre: 0.5, cut: 0.36, speed: 0.78, bow: 0.14, live: [[0.38, 0.84], [1.13, 1.78], [1.98, 2.62]], from: 4.5, to: 8.6, aim: 0.15, arc: 0.7, w: 3, dmg: 26, travel: 1, track: 1.1, turn: 1.9, rest: 1.6, own: 7 },
  { id: 'swipe', clip: 'slash_low', at: 0, end: 1.7, pre: 0.55, cut: 0.62, speed: 0.85, bow: 0.15, live: [[0.6, 1.32]], from: 0, to: 6, aim: 0.2, arc: 1.3, w: 4, dmg: 30, travel: 1, track: 0.62, turn: 2.4, rest: 1.1, own: 3.5 },
  { id: 'heavy', clip: 'heavy_swing', at: 1.0, end: 4.4, pre: 0.8, cut: 2.2, speed: 0.95, bow: 0.12, live: [[2.2, 2.95]], from: 1, to: 5.6, aim: 0.45, arc: 0.8, w: 2, dmg: 40, travel: 1, track: 2.2, turn: 1.6, rest: 0.9, own: 8 },
  { id: 'lunge', clip: 'jump_attack', at: 0, end: 2.1, pre: 0.6, cut: 0.6, speed: 0.8, bow: 0.22, live: [[0.74, 1.6]], from: 6, to: 13.4, aim: 0, arc: 0.5, w: 2, dmg: 34, travel: 1.5, track: 0.6, turn: 2.4, rest: 1.4, own: 9, phase: 2 },
  { id: 'spin', clip: 'spin_high', at: 0, end: 1.8, pre: 0.6, cut: 0.2, speed: 0.72, bow: 0.26, live: [[0.2, 1.62]], from: 6.6, to: 12.4, aim: 0.3, arc: 0.6, w: 3, dmg: 34, travel: 0.9, track: 0.3, turn: 2.4, rest: 1.5, own: 7, phase: 2 },
];
/**
 * The leap: it gathers itself, goes up off the floor about its own height, is at the top of that for a moment with the
 * ice over its head, and comes down point first where the knight is standing. (It jumps: it does not fly.) Seconds: the gathering, the going up, the
 * hanging, the coming down; how high its hips go above where they ride (m); how far ahead of its body the point lands (m);
 * how far out what it does to the floor throws a body down (m).
 */
export const LEAP = { crouch: 1.05, rise: 0.95, hang: 0.3, fall: 0.24, high: 6.2, reach: 4.5, shock: 6.5, dmg: 48, splash: 20, from: 9, own: 13, rest: 2.3 };

type State = 'asleep' | 'stand' | 'walk' | 'attack' | 'leap' | 'reel' | 'scene' | 'dying' | 'dead';
/** One of the things it swings: the two ends of its edge in the world now and a step ago, how fast its point goes, whether this swing has bitten or met the floor. */
interface Edge { a: Vector3; b: Vector3; a0: Vector3; b0: Vector3; v: number; vy: number; live: boolean; bit: boolean; struck: boolean; quiet: number; set: boolean }
const edge = (): Edge => ({ a: new Vector3(), b: new Vector3(), a0: new Vector3(), b0: new Vector3(), v: 0, vy: 0, live: false, bit: false, struck: false, quiet: 9, set: false });

const _v = new Vector3(), _w = new Vector3(), _a = new Vector3(), _b = new Vector3(), _q = new Quaternion(), _r = new Quaternion(), _up = new Vector3(0, 1, 0);
const COLD = [0.56, 0.8, 1] as const;

/** A model carried about: its parts as plain meshes under one group (nothing is placed by the world's own lists). */
function carried(id: string): Group {
  const g = new Group();
  for (const p of ASSETS[id].parts) { const m = new Mesh(p.geo, p.mat); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.matrixAutoUpdate = false; m.matrix.copy(p.at); g.add(m); }
  return g;
}

/** Ice that comes up out of the floor where a blow has gone in, stands a while, and breaks. */
interface Spike { g: Group; live: boolean; t: number; x: number; z: number; y: number; s: number; yaw: number; hurt: boolean }
const SPIKE = { n: 12, up: 0.22, stay: 3.4, go: 0.5, tall: 3.6 };

export class Instrument {
  x: number; y: number; z: number; yaw: number; r = 1.4; okX: number; okZ: number;
  readonly kind = 'instrument'; readonly name = 'The Instrument'; readonly def = { height: TALL, big: true, r: 1.4, mass: 60 };
  hp = HP; readonly hpMax = HP;
  state: State = 'asleep'; st = 0;
  /** (what the keepers of the list ask of everything in it) */
  awake = true; gone = false; hold = false; shine = 0; organ = COLD; pullT = 0; pressing = false; readonly lain = true;
  /** 1 as it wakes, 2 once it has been broken open */
  phase = 1;
  /** nothing lands on it (a scene has it) */
  safe = true;
  /** how hard its lights burn, and what that is easing toward */
  star = 0; starTo = 0;
  /** how far off the floor the whole of it is carried (a leap; a scene) */
  lift = 0;
  /** how far into the floor the point of its ice may go (m): nothing, but where a blow is meant to go in (the leap's; a scene's) */
  bite = 0;
  readonly rig = new Rig();
  /** the ice, as it is carried; it may be stood in the world instead, broken off the arm (`planted`) */
  readonly ice = new Group(); planted = false;
  /** a scene asks: it is broken open; it is ended. And is told when each has been played */
  onHalf: (() => void) | null = null; onEnd: (() => void) | null = null;
  private ground: number;
  private move: MoveDef | null = null; private last: MoveDef | null = null; private own: Record<string, number> = {}; private cool = 1.2;
  private poise = 0; private halved = false;
  /** seconds for which nothing more of its lands on the knight (one blow is one blow, however much of it was there) */
  private sore = 0;
  private eI = edge(); private eF = edge();
  private trail = new Trail(); private clock = 0;
  private foot = [{ y: 0, down: true }, { y: 0, down: true }];
  private lamp: LightSrc;
  /** the leap: which part of it, where it left from and where it comes down, how high its hips ride */
  private lp = { part: 0, t: 0, sx: 0, sz: 0, tx: 0, tz: 0, h0: 0, h: 0 };
  private spikes: Spike[] = [];
  private iceDir = new Vector3(0, -1, 0); private bit = 0;

  constructor(x: number, z: number, yaw: number, private nav: NavField) {
    this.x = this.okX = x; this.z = this.okZ = z; this.yaw = yaw; this.y = this.ground = nav.height(x, z);
    const rig = this.rig, J = rig.meta.joints;
    scene.add(rig.root);
    // the ice has the right forearm in it: its root at the elbow, its point well past where the hand was. (The hand it
    // grew over is not drawn: it was inside the ice, and its faces fought the ice's.)
    const d = this.iceDir.set(J.handR[0] - J.foreR[0], J.handR[1] - J.foreR[1], J.handR[2] - J.foreR[2]).normalize();
    for (const q of ASSETS.boss_ice.parts) if (!((q.mat.userData.patches as Patch[] | undefined) ?? []).includes(ownIce)) patch(q.mat, ownIce);
    const ic = carried('boss_ice'); ic.scale.set(ICE_W, ICE, ICE_W); this.ice.add(ic);
    this.ice.quaternion.setFromUnitVectors(_up, d); this.ice.position.copy(d).multiplyScalar(-0.1);
    rig.b.foreR.add(this.ice);
    rig.b.handR.scale.setScalar(0.001);
    this.lamp = Lights.add(x, this.y + 4, z, 0.62, 0.8, 1, 0, 17, 0.06); this.lamp.prio = 30; this.lamp.glow = 2.2;
    for (let i = 0; i < SPIKE.n; i++) { const g = carried('ice_spikes'); g.visible = false; scene.add(g); this.spikes.push({ g, live: false, t: 0, x: 0, z: 0, y: 0, s: 1, yaw: 0, hurt: false }); }
    uBoss.value.set(0, this.y, TALL, 0);
    this.still(); rig.update(0); rig.stand(x, this.y, z, yaw);
    (Foes.list as unknown as Instrument[]).push(this);
  }
  get root(): Object3D { return this.rig.root; }
  /** There to be fought (and to hold the eye). */
  get alive(): boolean { return this.state !== 'asleep' && this.state !== 'dying' && this.state !== 'dead'; }
  /** (The list's keepers move its members; this one moves itself: see `step`.) */
  update(): void { /* nothing */ }
  pull(): void { /* it is not drawn anywhere */ }
  limb(out: Vector3): Vector3 { const j: Joint[] = ['hips', 'torso', 'legL', 'legR', 'shinL', 'shinR', 'armR', 'foreL']; return this.rig.at(j[Math.floor(R(j.length))], out, RS(0.08), RS(0.1), RS(0.08)); }
  dispose(): void { scene.remove(this.rig.root); scene.remove(this.ice); for (const s of this.spikes) scene.remove(s.g); this.lamp.i = 0; this.lamp.on = 0; }
  /** What it keeps off the floor: each foot, and the middle of it. */
  shade(): void {
    if (this.state === 'dead' || uBoss.value.x > 0.6) return;
    for (const f of ['footL', 'footR'] as const) { const p = this.rig.at(f, _v); if (p.y - this.ground < 1.6) Contact.put(p.x, p.y, p.z, 0.95); }
    const p = this.rig.at('hips', _v); if (p.y - this.ground < 5) Contact.put(p.x, p.y - 0.6, p.z, 1.5);
  }

  // ------------------------------------------------------------------ taking a blow
  /** Take a blow that came from (fx, fz). True if it landed. */
  take(h: Hit, fx: number, fz: number, ux?: number, uz?: number, sweep = 0): boolean {
    if (!this.alive || this.safe) return false;
    let dx = ux ?? this.x - fx, dz = uz ?? this.z - fz; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const reeling = this.state === 'reel';
    this.hp -= h.dmg * (reeling ? 1.25 : 1); uBossHit.value = 1;
    // an edge meets the part of it nearest the blade: a shin, a knee, its hand if that is down
    let px = this.x - dx * 0.8, py = this.y + 1.4, pz = this.z - dz * 0.8, best = 1e9;
    for (const j of ['shinL', 'shinR', 'footL', 'footR', 'legL', 'legR', 'handL', 'hips'] as const) {
      const p = this.rig.at(j, _v), e = Math.hypot(p.x - fx, p.z - fz) + Math.abs(p.y - this.ground - 1.3) * 1.2;
      if (e < best) { best = e; px = p.x - dx * 0.25; py = Math.min(p.y, this.ground + 2.6); pz = p.z - dz * 0.25; }
    }
    const w = Math.min(1.7, 0.75 + h.dmg / 40), tx = sweep ? dz * sweep : -dz, tz = sweep ? -dx * sweep : dx;
    if (h.harm === 'steel') {
      clash(px, py, pz, dx, dz, tx, tz, w, 1.2, this.ground);
      Debris.rivets(px, py, pz, h.blade === 2 ? 6 : 3, (dx + tx * 0.5) * 3.6, 3.6, (dz + tz * 0.5) * 3.6, 2.4, DIM);
      Sound.at(h.blade === 2 ? 'mech_hit_heavy' : 'mech_hit', this.x, this.z, 1, R(0.62, 0.72));
    } else {
      // fire, current, whatever else: it goes up the whole height of it
      const hot = h.harm === 'fire';
      for (let i = FX.n(hot ? 16 : 22); i > 0; i--) { const p = this.limb(_v); FX.add.spawn(p.x, p.y, p.z, RS(3) + dx * 2, R(1, 6), RS(3) + dz * 2, R(0.3, 0.8), R(0.03, 0.055), hot ? 9 : 3.4, hot ? 3.4 : 6.5, hot ? 0.8 : 11, 12, 0, this.ground, hot ? 1 : 0); }
      FX.sparks(px, py + 1, pz, dx * 0.6, 0.4, dz * 0.6, 14 * w, 9, 0.8, this.ground, 0.9, hot ? undefined : [COLD[0] * 2.4, COLD[1] * 2.4, COLD[2] * 2.4]);
      VFX.flash(px, py + 1.5, pz, hot ? 1 : 0.5, hot ? 0.55 : 0.75, hot ? 0.2 : 1, 12 * w, 7, 0.22, { pow: 1.6, glow: 1.4 });
      Sound.at('mech_hit_heavy', this.x, this.z, 0.7, R(0.55, 0.65));
    }
    if (this.hp <= 0) { this.hp = 0; this.end(); return true; }
    if (!this.halved && this.hp <= this.hpMax * HALF) { this.halved = true; this.hp = Math.max(this.hp, this.hpMax * HALF - 1); if (this.state !== 'leap') this.half(); return true; }
    // it reels when enough has been put into it, unless it is already committed to something that is coming down
    this.poise += h.dmg;
    if (this.poise >= POISE && (this.state === 'stand' || this.state === 'walk' || (this.state === 'attack' && this.rig.t < (this.move?.track ?? 0)))) {
      this.poise = 0; this.state = 'reel'; this.st = 0; this.move = null;
      this.rig.play(R() < 0.5 ? 'hit' : 'hit_head', { fade: 0.12, travel: 0.5 });
      Sound.at('mech_break', this.x, this.z, 0.9, R(0.6, 0.7)); SHAKE.add(0.1);
    }
    return true;
  }
  private half(): void { this.safe = true; this.state = 'scene'; this.move = null; this.phase = 2; this.onHalf?.(); }
  private end(): void { this.safe = true; this.state = 'dying'; this.move = null; this.onEnd?.(); }

  // ------------------------------------------------------------------ what a scene asks of it
  /** A scene has it: it does nothing of its own, and nothing lands on it. */
  stage(): void { this.state = 'scene'; this.safe = true; this.move = null; this.lift = 0; this.bite = 0; this.trail.clear(); this.rig.bow = this.rig.turn = this.rig.nod = 0; this.lp.part = 0; }
  /** As it waits. */
  still(): void { this.rig.play('idle', { fade: 0 }); this.rig.turn = 0; this.rig.nod = BOWED; }
  /** Where the point of its ice is. */
  tip(out: Vector3): Vector3 { return this.planted ? out.copy(this.ice.position) : this.rig.b.foreR.localToWorld(out.copy(this.iceDir).multiplyScalar(ICE1 * ICE - 0.1)); }
  /** The scene is over: it is the knight's to fight (after `wait` seconds in which it only looks at him). */
  fight(wait = 0.9): void { this.state = 'stand'; this.safe = false; this.st = 0; this.cool = wait; this.lift = 0; this.poise = 0; this.rig.play('idle', { fade: 0.5 }); }
  /** Stand it somewhere, facing some way. */
  put(x: number, z: number, yaw: number): void { this.x = x; this.z = z; this.yaw = yaw; this.y = this.ground = this.nav.height(x, z); this.rig.stand(x, this.y + this.lift, z, yaw); }
  /** The ice breaks off the arm where it is and stands in the floor, point down. */
  plant(yaw = R(TAU)): void {
    if (this.planted) return;
    const p = this.rig.at('handR', _v), g = this.ground, K = this.rig.K, lean = 0.36, x = p.x, z = p.z;
    this.planted = true; this.rig.b.foreR.remove(this.ice); scene.add(this.ice);
    // (point down: its own length runs along +y, so that is turned to the floor. It leans well over, as a thing that
    // fell and not as a thing set up)
    this.ice.scale.setScalar(K); this.ice.quaternion.identity(); this.ice.rotation.order = 'YXZ'; this.ice.rotation.set(Math.PI - lean, yaw, 0);
    this.ice.position.set(x, g + (ICE1 * ICE * Math.cos(lean) - 0.32) * K, z); this.ice.updateMatrixWorld(true);
    // what it broke off with, and what the floor does where the point goes in
    for (let i = FX.n(46); i > 0; i--) FX.add.spawn(p.x + RS(0.5), p.y + RS(0.5), p.z + RS(0.5), RS(4), R(-1, 4), RS(4), R(0.5, 1.3), R(0.04, 0.08), 2.2, 4.4, 6.4, 13, 0.3, g, 0);
    Debris.rivets(p.x, p.y, p.z, 6, RS(2), 2, RS(2), 3, DIM);
    FX.dustRing(x, g, z, 1.1, 12, 1.5); FX.sparks(x, g + 0.2, z, 0, 1, 0, 26, 9, 1, g, 1, [COLD[0] * 2.4, COLD[1] * 2.4, COLD[2] * 2.4]); rime(x, g + 0.02, z, 3.6, 14, 1);
    Sound.at('ice_break', x, z, 1, R(0.9, 0.98)); Sound.at('ice_hit', x, z, 0.8, R(0.8, 0.88), 0.12); SHAKE.add(0.14);
  }
  /**
   * The knight fell to it: it is whole again and stands at (x, z) facing `yaw`, as it was when it had just turned to
   * them, and does nothing until it is told to fight. (Its first scene is not played twice.)
   */
  reset(x: number, z: number, yaw: number): void {
    this.hp = HP; this.phase = 1; this.halved = false; this.poise = 0; this.own = {}; this.sore = 0;
    for (const sp of this.spikes) { sp.live = false; sp.g.visible = false; }
    this.stage(); this.star = this.starTo = 1; this.put(x, z, yaw); this.rig.play('idle', { fade: 0.2 });
  }
  /** Gone: there is nothing of it left to fight, to hold the eye or to draw (the ice it left stands where it fell). */
  finish(): void {
    this.state = 'dead'; this.rig.root.visible = false; this.lamp.i = 0; this.starTo = this.star = 0; uBoss.value.w = 0;
    const L = Foes.list as unknown as Instrument[], i = L.indexOf(this); if (i >= 0) L.splice(i, 1);
  }

  // ------------------------------------------------------------------ every frame
  /** Every frame (the level's own update calls it, with the knight himself, whatever a scene has the lens on). */
  step(dt: number, h: Hero): void {
    if (this.state === 'dead') { this.icicles(dt, h); return; }
    const rig = this.rig;
    this.st += dt; this.clock += dt; this.cool -= dt; this.sore -= dt;
    for (const k in this.own) this.own[k] -= dt;
    uBossHit.value = Math.max(0, uBossHit.value - dt * 7);
    this.star = damp(this.star, this.starTo, 2.2, dt);
    const dx = h.x - this.x, dz = h.z - this.z, d = Math.hypot(dx, dz) || 1e-3, face = Math.atan2(dx, dz), off = angDiff(this.yaw, face);
    const turn = (rate: number): void => { this.yaw += clamp(off, -rate * dt, rate * dt); };
    let look = 0, lean = 0;
    switch (this.state) {
      case 'stand': case 'walk': {
        look = 1;
        turn(TURN);
        const m = this.cool <= 0 && !h.absent && !h.dead ? this.choose(d, off) : null;
        if (m === LEAPING) { this.spring(h); break; }
        if (m) { this.begin(m); break; }
        // it closes when he is far, and steps round when he has got behind it
        const far = d > KEEP, round = Math.abs(off) > 0.7;
        if ((far || round) !== (this.state === 'walk')) {
          this.state = far || round ? 'walk' : 'stand'; this.st = 0;
          rig.play(this.state === 'walk' ? 'walk_f' : 'idle', { fade: 0.4, speed: this.state === 'walk' ? GAIT * (this.phase > 1 ? 1.2 : 1) : 1 });
        }
        if (this.state === 'walk' && far) {
          // (no faster than its feet are going, and slower while it is still coming round)
          const v = WALK * rig.K * rig.speed * sat(1.25 - Math.abs(off) * 1.1);
          this.go(Math.sin(this.yaw) * v * dt, Math.cos(this.yaw) * v * dt);
        }
        break;
      }
      case 'attack': {
        const M = this.move!;
        rig.speed = (rig.t < M.cut ? M.pre : M.speed) * (this.phase > 1 ? 1.14 : 1);
        // (it turns to put him where the blow will come down, which is seldom dead ahead of it)
        if (rig.t < M.track) this.yaw += clamp(angDiff(this.yaw, face - M.aim), -M.turn * dt, M.turn * dt);
        lean = rig.t < M.end - 0.45 ? M.bow : 0;
        if (rig.t >= M.end) { this.state = 'stand'; this.st = 0; this.cool = M.rest * (this.phase > 1 ? 0.6 : 1); this.own[M.id] = M.own; rig.play('idle', { fade: 0.45 }); this.move = null; }
        break;
      }
      case 'leap': this.leaping(dt, h, off); break;
      case 'reel': if (rig.done || this.st > 1.3) { this.state = 'stand'; this.st = 0; this.cool = 0.35; rig.play('idle', { fade: 0.35 }); } break;
      default: break;
    }
    // its head follows him about (a scene poses the head itself)
    if (this.state !== 'scene' && this.state !== 'dying' && this.state !== 'asleep') {
      rig.turn = damp(rig.turn, look ? clamp(off, -0.8, 0.8) : 0, 4, dt); rig.nod = damp(rig.nod, look ? clamp(Math.atan2(TALL * 0.82, d) * 0.55, 0, 0.55) : 0, 4, dt);
      rig.bow = damp(rig.bow, lean, 7, dt);
    }
    rig.update(dt);
    // what the capture travelled is the body's travel
    if (rig.dx || rig.dz) { const c = Math.cos(this.yaw), s = Math.sin(this.yaw); this.go(rig.dx * c + rig.dz * s, -rig.dx * s + rig.dz * c); }
    this.y = this.ground + this.lift;
    rig.stand(this.x, this.y, this.z, this.yaw);
    this.bit = damp(this.bit, this.state === 'leap' && this.lp.part === 4 ? 0.7 : this.bite, 9, dt);
    this.clear();
    uBoss.value.y = this.y; uBoss.value.w = this.star;
    this.feet(h);
    this.edges(dt, h);
    this.icicles(dt, h);
    // the star's light, held a little out before the cage (the cage is not lit by it as if the star were a point inside it)
    const p = rig.at('torso', _v, 0, 0.22, 0.6);
    this.lamp.x = p.x; this.lamp.y = p.y; this.lamp.z = p.z; this.lamp.i = 12 * Math.min(this.star, 1.5) * (1 - uBoss.value.x);
  }
  /**
   * The ice is kept out of the floor. The captures were made by a man with a sword in his hand, on a body a third of
   * this one's height: an arm that hung clear of his floor puts two metres of ice through ours. So when the pose has
   * the ice's point (or the thick of it, halfway along) under the stone, the forearm is turned up about the elbow by
   * just what brings it back to the floor, the way the ice was going; a blow that is meant to go in may go in by `bit`.
   */
  private clear(): void {
    if (this.planted) return;
    const fore = this.rig.b.foreR, L = (ICE1 * ICE - 0.1) * this.rig.K, g = this.ground - this.bit;
    const e = fore.getWorldPosition(_v), p = this.tip(_w), dx = (p.x - e.x) / L, dy = (p.y - e.y) / L, dz = (p.z - e.z) / L;
    const need = clamp(Math.max((g + 0.05 - e.y) / L, (g + 0.34 - e.y) / (L * 0.55)), -1, 0.95);
    if (dy >= need) return;
    // (the way it was pointing over the floor; straight down, it goes the way the body faces)
    let hx = dx, hz = dz; const hl = Math.hypot(hx, hz);
    if (hl > 0.05) { hx /= hl; hz /= hl; } else { hx = Math.sin(this.yaw); hz = Math.cos(this.yaw); }
    const k = Math.sqrt(1 - need * need);
    _q.setFromUnitVectors(_a.set(dx, dy, dz).normalize(), _b.set(hx * k, need, hz * k));
    fore.getWorldQuaternion(_r).premultiply(_q);
    fore.quaternion.copy(fore.parent!.getWorldQuaternion(_q).invert().multiply(_r));
    fore.updateMatrixWorld(true);
  }
  /** Move over the floor, as far as the hall lets it. */
  private go(mx: number, mz: number): void {
    const nx = this.x + mx, nz = this.z + mz;
    if (this.nav.isGround(nx, nz) && this.nav.sdf(nx, nz) > 1.6) { this.x = nx; this.z = nz; }
    else if (this.nav.isGround(nx, this.z) && this.nav.sdf(nx, this.z) > 1.6) this.x = nx;
    else if (this.nav.isGround(this.x, nz) && this.nav.sdf(this.x, nz) > 1.6) this.z = nz;
  }
  /** What it does next, of what fits where the knight is. */
  private choose(d: number, off: number): MoveDef | typeof LEAPING | null {
    if (d >= LEAP.from && d < 34 && Math.abs(off) < 0.6 && (this.own.leap ?? 0) <= 0) return LEAPING;
    // (broken open, it goes up whenever it has the wind for it, wherever he is)
    if (this.phase > 1 && d > 3.5 && (this.own.leap ?? 0) <= 0 && R() < 0.5) return LEAPING;
    const ok = MOVES.filter((m) => (m.phase ?? 1) <= this.phase && d >= m.from && d <= m.to && Math.abs(off - m.aim) <= m.arc && (this.own[m.id] ?? 0) <= 0);
    if (!ok.length) return null;
    const pool = ok.length > 1 ? ok.filter((m) => m !== this.last) : ok;
    let t = R(pool.reduce((s, m) => s + m.w, 0));
    for (const m of pool) { t -= m.w; if (t <= 0) return m; }
    return pool[0];
  }
  private begin(m: MoveDef): void {
    this.move = this.last = m; this.state = 'attack'; this.st = 0;
    this.rig.play(m.clip, { at: m.at, speed: m.pre, fade: 0.3, travel: m.travel });
    for (const e of [this.eI, this.eF]) { e.bit = e.struck = false; e.quiet = 9; }
    Sound.at('mangle_attack', this.x, this.z, 0.55, R(0.6, 0.7));
  }

  // ------------------------------------------------------------------ the leap
  private spring(h: Hero): void {
    const L = this.lp;
    this.state = 'leap'; this.st = 0; this.move = null; L.part = 0; L.t = 0; L.sx = this.x; L.sz = this.z; L.tx = h.x; L.tz = h.z; L.h = 0;
    this.own.leap = LEAP.own * (this.phase > 1 ? 0.6 : 1);
    this.rig.play('jump_mutant', { at: 0.05, speed: 0.45 / LEAP.crouch, fade: 0.3, travel: 0 });
    for (const e of [this.eI, this.eF]) { e.bit = e.struck = true; }
    Sound.at('mangle_alert', this.x, this.z, 0.9, R(0.55, 0.62));
  }
  private leaping(dt: number, h: Hero, off: number): void {
    const L = this.lp, rig = this.rig;
    L.t += dt;
    // where it means to come down: its point on him, so its body short of him by the ice's reach, along the way it is going
    const aim = (): void => {
      const ax = h.x - L.sx, az = h.z - L.sz, al = Math.hypot(ax, az) || 1, far = Math.max(0, al - LEAP.reach);
      let tx = L.sx + (ax / al) * far, tz = L.sz + (az / al) * far;
      if (!this.nav.isGround(tx, tz) || this.nav.sdf(tx, tz) < 2) { tx = L.tx; tz = L.tz; }
      L.tx = tx; L.tz = tz;
    };
    if (L.part === 0) {
      // gathering: it sinks on its legs
      this.yaw += clamp(off, -2.4 * dt, 2.4 * dt);
      L.tx = this.x; L.tz = this.z; aim();
      if (L.t >= LEAP.crouch) {
        L.part = 1; L.t = 0; L.h0 = rig.lift; L.sx = this.x; L.sz = this.z;
        rig.play('jump_mutant', { at: 0.5, speed: 0.97 / LEAP.rise, fade: 0.08, travel: 0 });
        FX.dustRing(this.x, this.ground, this.z, 1.6, 16, 1.7); FX.dust(this.x, this.ground, this.z, 2.4, 0, 0);
        Sound.at('skybreak_launch', this.x, this.z, 0.9, R(0.6, 0.68)); Sound.at('giant_step', this.x, this.z, 1, R(0.6, 0.7)); SHAKE.add(0.3 * this.near(h));
      }
    } else if (L.part === 1) {
      // up: fast off the floor and slowing, carried over to where it will come down, turning to keep him before it
      const u = sat(L.t / LEAP.rise), e = 1 - Math.pow(1 - u, 2.3), g = u * u * (3 - 2 * u);
      if (u < 0.8) aim();
      this.yaw += clamp(angDiff(this.yaw, Math.atan2(h.x - this.x, h.z - this.z)), -3 * dt, 3 * dt);
      this.x = lerp(L.sx, L.tx, g); this.z = lerp(L.sz, L.tz, g); L.h = lerp(L.h0, LEAP.high, e);
      if (u >= 1) { L.part = 2; L.t = 0; rig.play('cast', { at: HANG.at, speed: (HANG.to - HANG.at) / LEAP.hang, fade: 0.22, travel: 0 }); Sound.at('star_gather', this.x, this.z, 0.7, 0.55); }
    } else if (L.part === 2) {
      // hanging: the ice goes up over its head, and it looks down
      L.h = LEAP.high + 0.3 * Math.sin((L.t / LEAP.hang) * Math.PI);
      if (L.t >= LEAP.hang) {
        L.part = 3; L.t = 0; rig.play('cast', { at: HANG.to, speed: (HANG.hit - HANG.to) / LEAP.fall, fade: 0.06, travel: 0 });
        for (const e of [this.eI, this.eF]) { e.bit = false; e.struck = true; }
        Sound.at('skybreak_dive', this.x, this.z, 1, R(0.62, 0.7));
      }
    } else if (L.part === 3) {
      // down: all of it at once
      const u = sat(L.t / LEAP.fall);
      L.h = LEAP.high * (1 - Math.pow(u, 2.2));
      if (u >= 1) { L.part = 4; L.t = 0; L.h = 0; rig.play('cast', { at: HANG.hit, speed: 0.95, fade: 0.05, travel: 0 }); this.slam(h); }
    } else if (rig.t >= HANG.end) {
      this.state = 'stand'; this.st = 0; this.cool = LEAP.rest * (this.phase > 1 ? 0.55 : 1); this.lift = 0; rig.play('idle', { fade: 0.5 });
      // (broken open while it was in the air: it is broken open now)
      if (this.halved && this.phase === 1) this.half();
      return;
    }
    // (the captures only pose it: how high it rides is said here, whatever they would have its hips do)
    this.lift = L.part >= 1 && L.part <= 3 ? L.h - rig.lift : 0;
  }
  /** It has come down: the ice goes into the floor its own length ahead of it, and the stone gives what it has. */
  private slam(h: Hero): void {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), g = this.ground, px = this.x + s * LEAP.reach, pz = this.z + c * LEAP.reach, near = this.near(h);
    // the floor: dust thrown out off the point and off its feet, chips of ice and grit up out of where it went in, frost
    FX.dustRing(px, g, pz, 1.6, 26, 2.2); FX.dustRing(px, g, pz, 3.4, 18, 1.5); FX.dustRing(this.x, g, this.z, 1.5, 14, 1.6);
    for (let i = 0; i < 6; i++) { const a = R(TAU); FX.dust(px + Math.cos(a) * 0.8, g, pz + Math.sin(a) * 0.8, 2.2, Math.cos(a), Math.sin(a)); }
    for (let i = FX.n(70); i > 0; i--) { const a = R(TAU), v = R(2, 10); FX.add.spawn(px + Math.cos(a) * 0.6, g + 0.1, pz + Math.sin(a) * 0.6, Math.cos(a) * v, R(3, 13), Math.sin(a) * v, R(0.5, 1.3), R(0.035, 0.075), 2.2, 4.4, 6.4, 15, 0.3, g, 0); }
    FX.sparks(px, g + 0.2, pz, s * 0.3, 1, c * 0.3, 40, 12, 0.9, g, 1.1, [COLD[0] * 2.6, COLD[1] * 2.6, COLD[2] * 2.6]);
    Debris.rivets(px, g + 0.3, pz, 8, s * 2, 5, c * 2, 4, DIM);
    rime(px, g + 0.02, pz, 5.5, 9, 1);
    VFX.flash(px, g + 1.2, pz, 0.6, 0.8, 1, 30, 16, 0.4, { pow: 2, glow: 2.4 });
    Sound.at('brute_slam', px, pz, 1, R(0.62, 0.7)); Sound.at('faultline_slam', px, pz, 0.9, R(0.7, 0.8)); Sound.at('ice_hit', px, pz, 1, R(0.78, 0.86), 0.03);
    SHAKE.add(0.35 + 0.75 * near); VFX.punch(s, c, 9 * near); Clock.hitstop(0.07);
    // the knight: under the point, or near enough that the floor takes his feet (off the floor, it does not)
    const dp = Math.hypot(h.x - px, h.z - pz), dbody = Math.hypot(h.x - this.x, h.z - this.z), dx = h.x - px, dz = h.z - pz, dl = Math.hypot(dx, dz) || 1;
    const on = this.line(h.x, h.z, this.x + s * 1.5, this.z + c * 1.5, px + s * 1.2, pz + c * 1.2) < 1.3 + h.r;
    if (on) this.land(h, LEAP.dmg, s, c, true);
    else if ((dp < LEAP.shock || dbody < 3.6) && !h.air && h.lift < 0.3) this.land(h, LEAP.splash, dx / dl, dz / dl, true);
    // broken open, ice runs out of the wound in the floor toward him
    if (this.phase > 1) {
      const a0 = Math.atan2(h.x - px, h.z - pz);
      for (let k = 0; k < 3; k++) for (let i = 1; i <= 2; i++) { const a = a0 + (k - 1) * 0.75, r = 2.6 + i * 3.1; this.erupt(px + Math.sin(a) * r, pz + Math.cos(a) * r, 0.12 * i + 0.05 * k, R(0.8, 1.1)); }
    } else this.erupt(px, pz, 0.02, 0.75);
  }
  /** Something of its has reached the knight, going the way (dx, dz); `down`: it throws him off his feet whatever its harm. True if it told on him. */
  private land(h: Hero, dmg: number, dx: number, dz: number, down = false): boolean {
    if (this.sore > 0 || h.absent || h.laid) return false;
    if (!h.hurt(dmg, dx, dz, down)) { this.sore = 0.55; return false; }
    if (h.missed) return false;
    this.sore = 0.55; smite(h, dx, dz, dmg); return true;
  }
  /** How far (x, z) is from the stretch a..b. */
  private line(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
    const ex = bx - ax, ez = bz - az, t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1e-6), 0, 1);
    return Math.hypot(x - ax - ex * t, z - az - ez * t);
  }
  /** How much of what it does to the floor is felt where the knight stands (0..1). */
  private near(h: Hero): number { return sat(1 - Math.hypot(h.x - this.x, h.z - this.z) / 34); }

  // ------------------------------------------------------------------ ice out of the floor
  /** A spike comes up at (x, z) after `wait` seconds. */
  erupt(x: number, z: number, wait: number, size: number): void {
    if (!this.nav.isGround(x, z) || this.nav.sdf(x, z) < 0.6) return;
    const s = this.spikes.find((q) => !q.live) ?? this.spikes.reduce((a, b) => (a.t > b.t ? a : b));
    s.live = true; s.t = -wait; s.x = x; s.z = z; s.y = this.nav.height(x, z); s.s = size; s.yaw = R(TAU); s.hurt = false; s.g.visible = false;
  }
  private icicles(dt: number, h: Hero): void {
    for (const s of this.spikes) {
      if (!s.live) continue;
      const was = s.t; s.t += dt;
      if (s.t < 0) continue;
      const end = SPIKE.up + SPIKE.stay + SPIKE.go;
      if (was < 0) {
        // it breaks the floor
        FX.dustRing(s.x, s.y, s.z, 0.9 * s.s, 9, 1.2); Sound.at('freeze', s.x, s.z, 0.7, R(0.7, 0.85));
        for (let i = FX.n(18); i > 0; i--) { const a = R(TAU), v = R(1.5, 6); FX.add.spawn(s.x + Math.cos(a) * 0.5, s.y + 0.1, s.z + Math.sin(a) * 0.5, Math.cos(a) * v, R(3, 9), Math.sin(a) * v, R(0.5, 1.1), R(0.03, 0.06), 2.2, 4.4, 6.4, 14, 0.3, s.y, 0); }
        rime(s.x, s.y + 0.02, s.z, 2.6 * s.s, 7, 0.9);
      }
      if (s.t >= end) {
        s.live = false; s.g.visible = false; continue;
      }
      // up fast (and past, and back); down as it breaks
      const u = sat(s.t / SPIKE.up), out = sat((s.t - SPIKE.up - SPIKE.stay) / SPIKE.go), k = (1 - Math.pow(1 - u, 3)) * (1 + 0.12 * Math.sin(u * Math.PI)) * (1 - out * out);
      if (out > 0 && was <= SPIKE.up + SPIKE.stay) {
        for (let i = FX.n(26); i > 0; i--) FX.add.spawn(s.x + RS(1.2 * s.s), s.y + R(0.2, SPIKE.tall * s.s), s.z + RS(1.2 * s.s), RS(3.5), R(-1, 4), RS(3.5), R(0.5, 1.2), R(0.04, 0.08), 2.2, 4.4, 6.4, 13, 0.3, s.y, 0);
        FX.puff(s.x, s.y + 1, s.z, 6, 0.5, 3, 1, 0.9); Sound.at('shatter', s.x, s.z, 0.5, R(1, 1.2));
      }
      s.g.visible = true; s.g.position.set(s.x, s.y - 0.25, s.z); s.g.rotation.y = s.yaw; s.g.scale.set(s.s, Math.max(0.02, k) * s.s, s.s); s.g.updateMatrixWorld(true);
      // whoever stands where it comes up is thrown off it
      if (!s.hurt && u < 1 && !h.absent && Math.hypot(h.x - s.x, h.z - s.z) < 1.5 * s.s + h.r && h.lift < 1) {
        s.hurt = true; const dx = h.x - s.x, dz = h.z - s.z, dl = Math.hypot(dx, dz) || 1;
        this.land(h, 18, dx / dl, dz / dl);
      }
    }
  }

  // ------------------------------------------------------------------ its feet, and what it swings
  private feet(h: Hero): void {
    const names = ['footL', 'footR'] as const;
    for (let i = 0; i < 2; i++) {
      const p = this.rig.at(names[i], _v), f = this.foot[i], hgt = p.y - this.ground, fell = f.y - hgt;
      if (!f.down && hgt < 0.72 && fell > 0.004) {
        f.down = true;
        if (this.state !== 'asleep' && this.state !== 'dead' && uBoss.value.x < 0.5) {
          const near = this.near(h), hard = this.state === 'walk' || this.state === 'stand' ? 1 : 1.5;
          FX.dustRing(p.x, this.ground, p.z, 0.7, 6, 0.55 * hard);
          Sound.at('giant_step', p.x, p.z, 0.85, R(0.72, 0.86)); SHAKE.add(0.11 * hard * near * near);
          if (this.phase > 1) rime(p.x, this.ground + 0.02, p.z, 2.3, 7, 0.8);
        }
      } else if (f.down && hgt > 1.05) f.down = false;
      f.y = hgt;
    }
  }
  /** Where each edge is now, how fast it goes, and what it has met on the way from where it was. */
  private edges(dt: number, h: Hero): void {
    const rig = this.rig, K = rig.K, M = this.move, inv = dt > 1e-5 ? 1 / dt : 0;
    const one = (e: Edge, kind: 0 | 2): void => {
      e.a0.copy(e.a); e.b0.copy(e.b);
      if (kind === 0) {
        if (this.planted || !this.ice.visible) { e.set = false; e.live = false; return; }
        const d = this.iceDir; rig.b.foreR.localToWorld(e.a.copy(d).multiplyScalar(ICE0 * ICE)); rig.b.foreR.localToWorld(e.b.copy(d).multiplyScalar(ICE1 * ICE - 0.1));
      } else { rig.at('shinR', e.a); rig.at('footR', e.b, 0, -0.1, 0.12); }
      if (!e.set) { e.set = true; e.a0.copy(e.a); e.b0.copy(e.b); e.v = 0; e.vy = 0; return; }
      e.v = e.b.distanceTo(e.b0) * inv; e.vy = (e.b.y - e.b0.y) * inv;
      const armed = this.state === 'attack' && !!M && M.live.some((q) => rig.t >= q[0] && rig.t <= q[1]);
      const fast = armed && e.v > (kind === 2 ? LIVE * 0.55 : LIVE);
      if (fast && !e.live) {
        // a new swing
        if (e.quiet > 0.14) { e.bit = false; e.struck = this.state === 'leap'; if (kind < 2) Sound.at('ice_swing', e.b.x, e.b.z, 1, R(0.94, 1.04)); }
      }
      e.live = fast; e.quiet = fast ? 0 : e.quiet + dt;
      if (!fast || !armed) return;
      const dmg = (M?.dmg ?? 24) * (kind === 0 ? 1 : 0.8) * (this.phase > 1 ? 1.15 : 1);
      // the knight: anywhere along the edge, anywhere on its way from where it was a step ago
      if (!e.bit && !h.absent) {
        const y0 = h.y + h.lift - 0.35, y1 = h.y + h.lift + 2.4, rr = h.r + (kind === 2 ? 0.75 : 0.55);
        scan: for (let s = 0; s <= 3; s++) for (let k = 0; k <= 7; k++) {
          const u = s / 3, w = k / 7;
          const ax = lerp(e.a0.x, e.a.x, u), ay = lerp(e.a0.y, e.a.y, u), az = lerp(e.a0.z, e.a.z, u), bx = lerp(e.b0.x, e.b.x, u), by = lerp(e.b0.y, e.b.y, u), bz = lerp(e.b0.z, e.b.z, u);
          const x = lerp(ax, bx, w), y = lerp(ay, by, w), z = lerp(az, bz, w);
          if (y < y0 || y > y1 || Math.hypot(x - h.x, z - h.z) > rr) continue;
          e.bit = true;
          // (he goes the way the edge was going, or away from it)
          let vx = e.b.x - e.b0.x, vz = e.b.z - e.b0.z; const vl = Math.hypot(vx, vz);
          if (vl < 0.05) { vx = h.x - this.x; vz = h.z - this.z; }
          const l = Math.hypot(vx, vz) || 1;
          if (this.land(h, dmg, vx / l, vz / l)) Clock.hitstop(0.06);
          break scan;
        }
      }
      // the floor: where its point meets it, coming down
      if (!e.struck && kind < 2 && e.b.y < this.ground + 0.3 && e.vy < -5) {
        e.struck = true; this.strike(e.b.x, e.b.z, h, 1, e.b.x - e.b0.x, e.b.z - e.b0.z);
      }
    };
    one(this.eI, 0); one(this.eF, 2);
    // what the ice leaves in the air
    // (the outer third of the edge, and only while it is a blow: a line drawn in the air, not a sheet of light)
    if (this.eI.set && this.eI.v > LIVE && (this.eI.live || (this.state === 'leap' && this.lp.part === 3))) this.trail.push(_w.lerpVectors(this.eI.a, this.eI.b, 0.68), this.eI.b, this.clock);
    this.trail.update(this.clock, this.phase > 1 ? 0.8 : 0.55);
    void K;
  }
  /** A point has gone into the floor at (x, z). */
  private strike(x: number, z: number, h: Hero, w: number, vx: number, vz: number): void {
    const g = this.ground, l = Math.hypot(vx, vz) || 1, near = sat(1 - Math.hypot(h.x - x, h.z - z) / 26);
    FX.dustRing(x, g, z, 0.9, 12, 1.5 * w); FX.dust(x, g, z, 2.2 * w, vx / l, vz / l);
    for (let i = FX.n(22); i > 0; i--) FX.add.spawn(x + RS(0.4), g + 0.1, z + RS(0.4), (vx / l) * R(1, 5) + RS(2.5), R(2, 8), (vz / l) * R(1, 5) + RS(2.5), R(0.4, 1), R(0.03, 0.06), 2.2, 4.4, 6.4, 14, 0.3, g, 0);
    rime(x, g + 0.02, z, 1.8 * w, 6, 0.8);
    FX.sparks(x, g + 0.15, z, (vx / l) * 0.5, 0.8, (vz / l) * 0.5, 22 * w, 10, 0.8, g, 1, [COLD[0] * 2.4, COLD[1] * 2.4, COLD[2] * 2.4]);
    Sound.at('brute_slam', x, z, 0.8 * w, R(0.8, 0.92)); SHAKE.add(0.4 * w * near); VFX.punch(vx, vz, 4 * near);
    if (this.phase > 1) this.erupt(x + (vx / l) * 1.6, z + (vz / l) * 1.6, 0.06, 0.7);
  }
}
/** How fast the walk covers ground at its own measure and speed (the capture's own: tools/blender/knight-moves.py printed it). */
const WALK = 0.99;
const LEAPING = Symbol('leap');
/** The overhead blow the leap borrows (the capture `cast`): seconds where the ice is going up, is at its height, has come down, and where it has got its feet back. */
export const HANG = { at: 1.25, to: 2.02, hit: 2.42, end: 4.3 };
void CLIPS; void Cine; void _q;
