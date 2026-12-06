// Ondine, Keeper of the Vigil: what the round hall was built to keep, and who keeps it. She is the Cantor of Evensong
// made again for this place: the same woman, six and a half metres of her, in blued gunmetal with brass let into it and
// a white mask, with a great sword of ice in both fists and wings of ice blades where the Cantor had organ pipes. She
// fights as she fought there: the same moves from the same captures at the same speeds (moves.ts), chosen the same
// way, on the same footwork, with the same poise and the same fall to one knee when it breaks.
//
// Her body and what plays on it are in rig.ts; her wings in wings.ts; what she sends at the knight that is not her
// blade in frost.ts. Here is the fight: how she goes about the knight, what she swings and when, what that does to
// the knight and to the floor, and how she takes a blade and a spell. Her three scenes (she wakes; she is broken open;
// she is unmade) are in scenes.ts.
//
// Her weight is in four things. A blow is gathered slowly, held, and let go all at once (every part of a move says how
// fast it runs). Nothing of hers passes through anything: the blade's point rides on the floor, and where it first
// meets the floor in a live stroke is the slam, there and then. The world answers her: the floor under each foot,
// the stone where the blade comes down, the lens. And she pays for what she commits to: on her knees after the cleave,
// on one knee when her poise is broken.
import { Group, Matrix4, Quaternion, Vector3, type Object3D } from 'three';
import { Sound } from '../audio/sound';
import { Clock } from '../core/clock';
import { R, RS, TAU, angDiff, clamp, damp, lerp, sat } from '../core/math';
import { ASSETS } from '../engine/assets';
import { Contact } from '../engine/contact';
import { Lights, type LightSrc } from '../engine/lights';
import { patch, type Patch } from '../engine/materials';
import { FX } from '../engine/particles';
import { scene } from '../engine/post/pipeline';
import { SHAKE } from '../engine/view';
import { Foes, type Hit } from '../foes/foes';
import { smite } from '../foes/wardens';
import type { Hero } from '../hero/hero';
import { Trail } from '../hero/trail';
import { clash, rime } from '../vfx/clash';
import { VFX } from '../vfx/stage';
import type { NavField } from '../world/nav';
import { Frost, carried, type Told } from './frost';
import { DAMAGE, MOVES, ORDER, STOMP, type Arm, type Mind, type Move, type Part, type Seen, type Touch } from './moves';
import { CLIPS, Rig, TALL, ownIce, soften, uBoss, uBossHit, unmade, type Joint } from './rig';
import { Wings } from './wings';

/** What she can take; the share of it left at which she is broken open (the second scene). */
const HP = 2800, HALF = 0.5;
/** Evensong's knight had a hundred to lose and this one has two hundred: what her blows cost is that much more, so that the same few of them are a death. */
const HARM = 1.5;
/**
 * Her poise, as in Evensong: enough put into her in a short time and she drops to one knee. Seconds without being
 * struck before it starts to come back, and how fast; how long she is down, how much more a blow tells then, and how
 * long before she can be brought down again. `PRESSED`: what he has just done her from at her feet (it ebbs by
 * `PRESS_EBB` a second); over it she rests less and stamps more. A blow that lands while she winds up or strikes takes
 * only `ARMOUR` of its poise: her poise is broken by punishing her openings, not by trading blows with her.
 */
const POISE = 130, POISE_WAIT = 2, POISE_BACK = 8, STAGGER_TIME = 3.2, STAGGER_HURT = 1.3, STAGGER_REST = 12, PRESSED = 30, PRESS_EBB = 9, ARMOUR = 0.3;
/** What a blow of this knight's takes off her poise, and adds to `pressed`, for what it takes off her health (their plain cut takes thirty; Evensong's took twelve of poise). */
const POISE_OF = 0.4, PRESS_OF = 0.55;
/** How fast she walks forward, backward, sideways (m/s). */
const WALK = { f: 2.9, b: 2.2, s: 2.5 };
/** Where her blade's point rides when a stroke meets the floor (m over it); the most her wrist gives to keep it there (rad): both arms give the rest from the shoulders. */
const RIDE = 0.06, WRIST = 0.26;
/** She never moves further than this without asking the hall and the knight (m); how far her middle keeps from the walls, wings folded and wings open. */
const STEP = 0.3, WALL = [2.2, 3.5] as const;
/** A cut stopped by his guard springs back for so long, and the rest of it is not played; a falling stroke is thrown back for so long and held; and when that was the move's last stroke she holds so long before she stands. */
const BOUNCE = 0.15, BOUNCE_FALL = 0.5, FALL_REST = 0.75, BLOCKED_REST = 0.55;
/** How far her head is bowed as she waits (rad). */
const BOWED = 0.3;
/**
 * THE SWORD IN HER FIST. Mixamo animated these great-sword captures on a figure of its own that carries the sword;
 * Evensong measured where that sword sits in the right hand (evensong/docs/grips.md), and the same hold is carried
 * onto this body's joints by the turn that fits its arms to Mixamo's (tools/blender/knight-moves.py). In the right
 * hand's own frame, the model's units: which way the blade runs, the normal of its flat, the way its edge faces, and
 * where the middle of the fist is; and the middle of the left fist in the left hand's.
 * (Checked on the captures: on guard the point stands 5.4 m ahead of her and 6.9 m up; at the end of the cleave the
 * blade lies on the floor straight ahead; and the left fist's own place in every two-handed capture is within 0.2 of
 * the grip a hand's breadth under the right, which is how far this body's arms differ from the one they were made on.)
 */
const HOLD = { blade: [-0.0841, -0.3315, 0.9397], flat: [0.7224, -0.6698, -0.1716], edge: [-0.6863, -0.6644, -0.2958], palm: [-0.0061, -0.0923, 0.0143], palmL: [0.0062, -0.0922, 0.0147] } as const;
/**
 * The sword's own measure (its model lies along +z, the middle of its grip at the origin, its broad face to y): where
 * along it the right fist closes, how far under that the left one does, where the edge begins and where the point is;
 * and how far the edge stands out from the middle line there and further down (the blade is broad: its edge must not
 * go under the floor either).
 */
const GRIP = 0.07, LEFT = 0.14, BASE = 0.34, TIP = 1.65;
const BROAD: readonly (readonly [number, number])[] = [[TIP, 0.02], [1.45, 0.085], [1.15, 0.125], [0.75, 0.135]];

/**
 * HER LAST ACT WITH IT (Kevin, 2026-12-06: "when she dies, the animation where she puts her sword down looks off": it
 * lay in her fist until she knelt, and was then turned over and stood in the floor by nobody, a step from her). It is
 * done as Evensong's Cantor does it: the sword is in her fist until it stands in the floor. From the first frame of her
 * end the scene has the blade, and her right arm goes with its grip, the fist closed on it in every frame:
 *   .. TAKE      it is where the capture's own fist has it (she reels from the blow)
 *   .. OVER      she lifts the hilt while the blade goes over OUTWARD, to her right, until it hangs point down
 *   .. HANG      and brings it over the place beside her where it will stand, its point a hand off the floor
 *   DROP .. LAND her knees give, and her falling weight drives it into the floor
 *   .. SLIPS     she hangs from its grip by that one hand, on her knees beside it; the hand slips, three times
 *   OFF          and comes off: the arm falls, and hangs (a weight on a string from her shoulder), and her head sinks
 * The grip is never taken further from her shoulder than her arm reaches: where she cannot reach, the sword waits.
 * (Seconds into her end, as the scene counts them.)
 */
const TAKE = 0.6, OVER = 2.0, HANG = 2.2, DROP = 2.4, LAND = 2.9, SLIPS = [5.15, 5.55, 5.9] as const, OFF = 6.2;
/** Where it stands: its grip so far to her right of where she kneels and so far ahead of it, so high off the floor (m); its head leaning toward her (rad). It is in the floor by what is left of its length: a blow meant to go in. */
const PUT = { right: 1.85, ahead: -0.1, up: 4.7, lean: 0.07 } as const;
interface Last {
  /** seconds into her end */
  t: number;
  /** the sword in her right hand's frame, as every capture carries it; her hand in the sword's, the blade leaving it by the thumb and by the little finger, and the line of the hand in each; which she has (0..1) and is coming to; how far her elbow has been carried round */
  hold: Matrix4; fist: Quaternion[]; along: Vector3[]; over: number; overTo: number; elbow: number;
  /** the blade's way over: level and outward (a little above level), then as it will stand; how far it has been turned about its own length, so far */
  out: Vector3; down: Vector3; turn: number;
  /** how it stands (its place, its turn), the same a hand above the floor, and where the fist is on it in each */
  pb: Vector3; qb: Quaternion; fb: Vector3; fh: Vector3;
  /** her shoulder to the middle of her fist, the arm all but straight (m) */
  reach: number;
  wet: boolean; landed: boolean; done: boolean;
  /** the arm let go: the string's angle from the plumb line and its speed, as it was let go, its length, which way out it swung; and how the hand was turned then */
  arm: { on: boolean; phi: number; w: number; phi0: number; len: number; x: number; z: number; q: Quaternion };
  /** (development) how far the wrist is bent off its rest at the worst, and when; how far the arm was short of the grip at the worst */
  strain: number; strainT: number; short: number;
}

type State = 'asleep' | 'idle' | 'walk' | 'turn' | 'attack' | 'stagger' | 'scene' | 'dying' | 'dead';
type Stage = 'idle' | 'windup' | 'active' | 'recover';

const _v = new Vector3(), _w = new Vector3(), _a = new Vector3(), _b = new Vector3(), _t = new Vector3(), _d = new Vector3(), _ax = new Vector3(), _g = new Vector3(), _f = new Vector3(), _e0 = new Vector3(), _e1 = new Vector3();
const _ia = new Vector3(), _ib = new Vector3(), _ic = new Vector3(), _iu = new Vector3(), _iv = new Vector3(), _ix = new Vector3();
const _r = new Quaternion(), _pw = new Quaternion(), _rot = new Quaternion(), _m = new Matrix4();
const _la = new Vector3(), _lb = new Vector3(), _lc = new Vector3(), _ld = new Vector3(), _le = new Vector3(), _ls = new Vector3(), _qa = new Quaternion(), _qm = new Quaternion(), _qd = new Quaternion(), _qn = new Quaternion(), _qh = new Quaternion(), _qc = new Quaternion(), _qf = new Quaternion();
const AHEAD = new Vector3(0, 0, 1);
const smoother = (x: number): number => { const u = sat(x); return u * u * u * (u * (u * 6 - 15) + 10); };
const UP = new Vector3(0, 1, 0);
const COLD = [0.56, 0.8, 1] as const, CHIP = [2.2, 4.4, 6.4] as const;
const smooth = (x: number): number => { const u = sat(x); return u * u * (3 - 2 * u); };

/** Turn a joint by a rotation given in the world, and bring what hangs on it up to date. */
function turnBone(bone: Object3D, worldRot: Quaternion): void {
  bone.parent!.getWorldQuaternion(_pw);
  _r.copy(_pw).invert().multiply(worldRot).multiply(_pw).multiply(bone.quaternion);
  bone.quaternion.copy(_r); bone.updateMatrixWorld(true);
}
/** Bend an arm at its elbow and swing it at its shoulder until its wrist is at `target` (as near as its length lets it). */
function reach(arm: Object3D, fore: Object3D, hand: Object3D, target: Vector3): void {
  const a = arm.getWorldPosition(_ia), b = fore.getWorldPosition(_ib), c = hand.getWorldPosition(_ic);
  const l1 = a.distanceTo(b), l2 = b.distanceTo(c), d = clamp(a.distanceTo(target), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  const u = _iu.subVectors(b, a).normalize(), v = _iv.subVectors(c, b).normalize();
  // (how far the forearm is turned off the upper arm's line now, and how far it has to be for that reach)
  const now = Math.acos(clamp(u.dot(v), -1, 1)), need = Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));
  _ix.crossVectors(u, v);
  if (_ix.lengthSq() > 1e-8) { turnBone(fore, _rot.setFromAxisAngle(_ix.normalize(), need - now)); hand.getWorldPosition(c); }
  _iu.subVectors(c, a).normalize(); _iv.subVectors(target, a).normalize();
  turnBone(arm, _rot.setFromUnitVectors(_iu, _iv));
}
/** How far a capture turns on its heel from its first frame to its last (rad, + to her left). */
function turned(name: string): number {
  const c = CLIPS[name]; if (!c) return 0;
  const head = (f: number): number => { const o = f * 60, x = c.q[o], y = c.q[o + 1], z = c.q[o + 2], w = c.q[o + 3]; return Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)); };
  let a = 0, h0 = head(0);
  for (let f = 1; f < c.n; f++) { const h = head(f); let d = h - h0; d -= Math.round(d / TAU) * TAU; a += d; h0 = h; }
  return a;
}

export class Keeper implements Mind {
  x: number; y: number; z: number; yaw: number; r = 1.5; okX: number; okZ: number;
  readonly kind = 'keeper'; readonly name = 'Ondine'; readonly def = { height: TALL, big: true, r: 1.5, mass: 60 };
  hp = HP; readonly hpMax = HP;
  state: State = 'asleep'; st = 0;
  /** (what the keepers of the list ask of everything in it) */
  awake = true; gone = false; hold = false; shine = 0; organ = COLD; pullT = 0; pressing = false; readonly lain = true;
  /** 1 as she wakes, 2 once she has been broken open */
  phase = 1;
  /** nothing lands on her (a scene has her) */
  safe = true;
  /** how hard the cold light she carries burns, and what that is easing toward (0 as she waits, 1 in the fight) */
  star = 0; starTo = 0;
  /** how far off the floor the whole of her is carried (a scene) */
  lift = 0;
  /** How far off the floor a leap has taken her (the eye that is held on her goes up with her). */
  get aloft(): number { return this.flying ? Math.max(0, this.rig.lift) : 0; }
  /** how far into the floor the point of her blade may go (m): nothing, but where a scene means it to go in */
  bite = 0;
  readonly rig = new Rig(); readonly wings: Wings; readonly frost: Frost;
  /** the sword, as it is carried; it may be stood in the floor instead (`planted`, with its point at `stood`) */
  readonly sword = new Group(); planted = false; readonly stood = new Vector3();
  /** a scene asks: she is broken open; she is ended. And is told when each has been played */
  onHalf: (() => void) | null = null; onEnd: (() => void) | null = null;
  /** she chooses what to do (development: without it she only stands and watches, and does what she is told to) */
  ai = true;
  // ---- what the table asks of her (moves.ts)
  punish = 0; hugged = 0; pressed = 0; var: Record<string, number> = {};
  rand(): number { return R(); }

  private ground: number; private wall: number = WALL[0];
  private hero: Hero | null = null;
  private s: Seen = { dist: 99, bearing: 0, face: 0 };
  // the move under way
  private move: Move | null = null; private parts: Part[] = []; private pi = -1; private part: Part | null = null; private stg: Stage = 'idle';
  private aim = 0; private holdT = -1; private partFrom = 0; private armed: Arm | null = null; private touch: Touch | null = null;
  private spent = false; private bounced = false; private bounce = 0; private bouncedArm: Arm | null = null; private stopped = 0;
  private cool: Record<string, number> = {}; private last = ''; private last2 = ''; private forced: string | null = null; private opened = false;
  // between moves
  private breath = 3; private planT = 0; private side = 1; private stand = false; private blockedT = 0;
  private vel = { x: 0, z: 0 }; private pivotK = 1; private turns: Record<string, number> = {};
  // her poise
  private poise = POISE; private poiseWait = 0; private staggered = false; private staggerRest = 0; private stT = 0; private stStage = 0; private kneeDown = false;
  private halved = false;
  // the leap
  private flying = false; private leapFrom = new Vector3(); private leapTo = new Vector3(); private slamAt = new Vector3();
  // her posture over the capture, her left hand, her wings
  private post = { stoop: 0, lower: 0, up: 0 }; private leftOn = 0; private leftWant = false; private flare = 0;
  /** how far the capture's thrust steps (m), measured off it */
  private thrust = 1.35;
  private e = { a0: new Vector3(), b0: new Vector3(), set: false, v: 0 };
  private trail = new Trail(); private clock = 0;
  private foot = [{ y: 0, down: true }, { y: 0, down: true }];
  private lamp: LightSrc;
  private act: Last | null = null;

  constructor(x: number, z: number, yaw: number, private nav: NavField) {
    this.x = this.okX = x; this.z = this.okZ = z; this.yaw = yaw; this.y = this.ground = nav.height(x, z);
    const rig = this.rig;
    scene.add(rig.root);
    // what she carries is lit as she is, and the blades of her wings are unmade with her
    for (const id of ['keeper_sword', 'keeper_plume']) for (const q of ASSETS[id].parts) {
      const P = (q.mat.userData.patches as Patch[] | undefined) ?? [];
      if (!P.includes(ownIce)) patch(q.mat, ownIce);
      if (id === 'keeper_plume' && !P.includes(unmade)) patch(q.mat, unmade);
      // (how big each is drawn: the sword as long as she is tall, a blade of her wings four metres and a third as thick as cast)
      if (id === 'keeper_plume') soften(q.geo, [1.8, 2, 0.58], 1.8); else soften(q.geo, [3.27, 3.27, 3.27]);
    }
    // the sword in her right fist (HOLD)
    const H = HOLD;
    this.sword.add(carried('keeper_sword'));
    this.sword.quaternion.setFromRotationMatrix(_m.makeBasis(_a.fromArray(H.edge), _b.fromArray(H.flat), _t.fromArray(H.blade)));
    this.sword.position.fromArray(H.palm).addScaledVector(_t, -GRIP);
    rig.b.handR.add(this.sword);
    this.wings = new Wings(rig);
    this.frost = new Frost(nav, this.wings, (h, dmg, dx, dz, down) => this.land(h, dmg, dx, dz, down));
    // her light: behind and above her shoulders, where the wings are, so that it rims her and lights the hall and does not bleach her mask
    this.lamp = Lights.add(x, this.y + 7, z, 0.62, 0.8, 1, 0, 19, 0.06); this.lamp.prio = 30;
    for (const k of ORDER) this.cool[k] = 0;
    for (const k of ['turn_180', 'turn_l', 'turn_r']) this.turns[k] = turned(k);
    { const c = CLIPS.upward_thrust; if (c) { const f = (t: number): number => c.hip[Math.min(c.n - 1, Math.round(t / c.dur * (c.n - 1))) * 3 + 2]; const d = (f(0.92) - f(0.62)) * rig.K; if (d > 0.3) this.thrust = d; } }
    uBoss.value.set(0, this.y, TALL, 0);
    this.still(); rig.update(0); rig.stand(x, this.y, z, yaw); this.wings.snap(0);
    (Foes.list as unknown as Keeper[]).push(this);
  }
  get root(): Object3D { return this.rig.root; }
  /** There to be fought (and to hold the eye). */
  get alive(): boolean { return this.state !== 'asleep' && this.state !== 'dying' && this.state !== 'dead'; }
  /** (The list's keepers move its members; this one moves herself: see `step`.) */
  update(): void { /* nothing */ }
  pull(): void { /* she is not drawn anywhere */ }
  limb(out: Vector3): Vector3 { const j: Joint[] = ['hips', 'torso', 'legL', 'legR', 'shinL', 'shinR', 'armR', 'foreL']; return this.rig.at(j[Math.floor(R(j.length))], out, RS(0.08), RS(0.1), RS(0.08)); }
  dispose(): void { scene.remove(this.rig.root); scene.remove(this.sword); this.wings.dispose(); this.frost.dispose(); this.lamp.i = 0; this.lamp.on = 0; }
  /** What she keeps off the floor: each foot, and the middle of her. */
  shade(): void {
    if (this.state === 'dead' || uBoss.value.x > 0.6) return;
    for (const f of ['footL', 'footR'] as const) { const p = this.rig.at(f, _v); if (p.y - this.ground < 1.6) Contact.put(p.x, p.y, p.z, 0.95); }
    const p = this.rig.at('hips', _v); if (p.y - this.ground < 5) Contact.put(p.x, p.y - 0.6, p.z, 1.5);
  }
  /** Where the point of her blade is, and where its edge begins. */
  tip(out: Vector3): Vector3 { return this.sword.localToWorld(out.set(0, 0, TIP)); }
  base(out: Vector3): Vector3 { return this.sword.localToWorld(out.set(0, 0, BASE)); }

  // ------------------------------------------------------------------ taking a blow
  /** Take a blow that came from (fx, fz). True if it landed. */
  take(h: Hit, fx: number, fz: number, ux?: number, uz?: number, sweep = 0): boolean {
    if (!this.alive || this.safe) return false;
    let dx = ux ?? this.x - fx, dz = uz ?? this.z - fz; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    this.hp -= h.dmg * (this.staggered ? STAGGER_HURT : 1); uBossHit.value = 1;
    // an edge meets the part of her nearest the blade: a shin, a knee, her hand if that is down
    let px = this.x - dx * 0.8, py = this.y + 1.4, pz = this.z - dz * 0.8, best = 1e9;
    for (const j of ['shinL', 'shinR', 'footL', 'footR', 'legL', 'legR', 'handL', 'hips', 'head'] as const) {
      const p = this.rig.at(j, _v), e = Math.hypot(p.x - fx, p.z - fz) + Math.abs(p.y - this.ground - 1.3) * 1.2;
      if (e < best) { best = e; px = p.x - dx * 0.25; py = Math.min(p.y, this.ground + 2.6); pz = p.z - dz * 0.25; }
    }
    const heavy = h.blade === 2 || h.dmg >= 45, w = Math.min(1.7, 0.75 + h.dmg / 40), tx = sweep ? dz * sweep : -dz, tz = sweep ? -dx * sweep : dx;
    if (h.harm === 'steel') {
      clash(px, py, pz, dx, dz, tx, tz, w, 1.2, this.ground);
      for (let i = FX.n(heavy ? 12 : 6); i > 0; i--) FX.add.spawn(px + RS(0.15), py + RS(0.15), pz + RS(0.15), (dx + tx * 0.5) * R(1, 5) + RS(1.5), R(0.5, 4.5), (dz + tz * 0.5) * R(1, 5) + RS(1.5), R(0.4, 0.9), R(0.025, 0.05), CHIP[0], CHIP[1], CHIP[2], 13, 0.3, this.ground, 0);
      Sound.at(heavy ? 'mech_hit_heavy' : 'mech_hit', this.x, this.z, 1, R(0.62, 0.72));
    } else {
      // fire, current, whatever else: it goes up the whole height of her
      const hot = h.harm === 'fire';
      for (let i = FX.n(hot ? 16 : 22); i > 0; i--) { const p = this.limb(_v); FX.add.spawn(p.x, p.y, p.z, RS(3) + dx * 2, R(1, 6), RS(3) + dz * 2, R(0.3, 0.8), R(0.03, 0.055), hot ? 9 : 3.4, hot ? 3.4 : 6.5, hot ? 0.8 : 11, 12, 0, this.ground, hot ? 1 : 0); }
      FX.sparks(px, py + 1, pz, dx * 0.6, 0.4, dz * 0.6, 14 * w, 9, 0.8, this.ground, 0.9, hot ? undefined : [COLD[0] * 2.4, COLD[1] * 2.4, COLD[2] * 2.4]);
      VFX.flash(px, py + 1.5, pz, hot ? 1 : 0.5, hot ? 0.55 : 0.75, hot ? 0.2 : 1, 12 * w, 7, 0.22, { pow: 1.6, glow: 1.4 });
      Sound.at('mech_hit_heavy', this.x, this.z, 0.7, R(0.55, 0.65));
    }
    if (this.hp <= 0) { this.hp = 0; this.flinch(dx, dz, px, py, pz, true, true); Clock.hitstop(0.2); this.end(); return true; }
    if (!this.halved && this.hp <= this.hpMax * HALF) { this.halved = true; this.hp = Math.max(this.hp, this.hpMax * HALF - 1); this.half(); return true; }
    // her poise: not while she is in the air, and little of it while she is committed to a blow
    if (!this.staggered && this.staggerRest <= 0 && !this.flying) {
      const armoured = this.state === 'attack' && (this.stg === 'windup' || this.stg === 'active') && this.stopped <= 0;
      this.poise -= Math.min(45, h.dmg * POISE_OF) * (armoured ? ARMOUR : 1); this.poiseWait = POISE_WAIT;
      if (this.poise <= 0) { this.struck(px, py, pz); this.stagger(); return true; }
    }
    // struck while she stands: she answers. Struck from at her feet: it mounts up (and ebbs), and she rests less and stamps more
    if (this.ai && (this.state === 'idle' || this.state === 'walk')) this.breath = Math.min(this.breath, 0.15 + R() * 0.35);
    if (this.s.dist < 4.4) this.pressed = Math.min(90, this.pressed + h.dmg * PRESS_OF);
    this.flinch(dx, dz, px, py, pz, heavy, false);
    if (heavy) Clock.hitstop(0.09);
    return true;
  }
  private hitAt = new Vector3();
  private struck(x: number, y: number, z: number): void { this.hitAt.set(x, y, z); }
  /**
   * Every blow shows on her. She has poise, so it does not stop her, but the struck side answers, as a layer added on
   * top of whatever she is doing, scaled by the blow. Which way she gives is the blow's own line: from the front she
   * recoils, from behind her knees give and she pitches forward, from her left she is thrown over to her right, and a
   * blow at her head throws it back (he reaches it only when she is down). While her own blade is live the layer is
   * under half as strong: the stroke's path is a promise. And the struck leg gives.
   */
  private flinch(dx: number, dz: number, px: number, py: number, pz: number, heavy: boolean, last: boolean): void {
    const rig = this.rig, big = last ? 1.2 : heavy ? 0.9 : 0.55, k = big * (this.stg === 'active' ? 0.45 : 1);
    // the blow's line in her own frame: f > 0 it travels the way she faces (she is struck from behind), l > 0 toward her left
    const sn = Math.sin(this.yaw), cs = Math.cos(this.yaw), f = dx * sn + dz * cs, l = dx * cs - dz * sn;
    this.struck(px, py, pz);
    const high = rig.at('head', _w).distanceTo(this.hitAt) < 0.3 * TALL;
    let clip: string, w: number;
    if (last) { clip = 'hit2'; w = 1.7 * k; }
    else if (high) { clip = 'hit_head'; w = 0.7 * k; }
    else if (f > 0.35) { clip = 'hit'; w = 0.6 * k; }
    else if (l < -0.55) { clip = 'hit_head'; w = 0.5 * k; }
    else if (l > 0.55) { clip = 'hit'; w = 0.45 * k; }
    else { clip = big > 0.6 ? 'hit2' : 'hit3'; w = 1.7 * k; }      // (these two are small captures: at her size they need the gain to be seen)
    rig.flinch(clip, { weight: w, speed: 1.15, fadeIn: 0.03, fadeOut: 0.25 });
    if (this.flying || this.state === 'stagger') return;
    const hip = rig.at('hips', _w);
    if (hip.y - this.ground > TALL * 0.42 && py < hip.y) {
      const L = rig.at('footL', _a), Rt = rig.at('footR', _b), left = Math.hypot(px - L.x, pz - L.z) <= Math.hypot(px - Rt.x, pz - Rt.z);
      rig.flinch('hit', { weight: 0.3 * k, speed: 1.3, fadeIn: 0.03, fadeOut: 0.22, joints: left ? ['legL', 'shinL'] : ['legR', 'shinR'] });
    }
  }
  /** Her poise breaks: the hard stop, the drop to one knee. */
  private stagger(): void {
    this.abortMove(); this.frost.clear();
    this.staggered = true; this.state = 'stagger'; this.stT = 0; this.stStage = 0; this.poise = POISE; this.poiseWait = 0; this.kneeDown = false;
    this.rig.play('kneel_down', { fade: 0.2, at: 0.45, speed: 1.9, travel: 0, loop: false });
    this.rig.flinch('hit_head', { weight: 0.5, speed: 1.3, fadeIn: 0.02, fadeOut: 0.3 });      // the blow that broke her throws her head back as she goes down
    this.wings.beat(1);
    Clock.hitstop(0.2); SHAKE.add(0.22);
    Sound.at('mech_break', this.x, this.z, 0.8, R(0.6, 0.7)); Sound.at('ice_break', this.x, this.z, 0.7, R(0.7, 0.8));
    const p = this.hitAt; FX.sparks(p.x, p.y, p.z, 0, 0.6, 0, 30, 10, 1, this.ground, 1, [COLD[0] * 2.4, COLD[1] * 2.4, COLD[2] * 2.4]);
  }
  private staggerPost(dt: number, h: Hero): void {
    const rig = this.rig;
    this.stT += dt;
    if (!this.kneeDown && this.stStage === 0 && rig.t >= 1.5) {
      // her knee meets the floor (the knee itself is watched, not the capture's clock): the floor answers, there and then
      const kl = rig.at('shinL', _a), kr = rig.at('shinR', _b), k = kl.y < kr.y ? kl : kr;
      if (k.y - this.ground <= 0.62 || rig.t >= 2.2) {
        this.kneeDown = true; this.slam(k.x, k.z, 0.9, h, 0, 0);
        Sound.at('plate_fall', k.x, k.z, 1, R(0.55, 0.62));
      }
    }
    if (this.stStage === 0 && (rig.done || rig.t >= rig.dur - 0.05)) { this.stStage = 1; rig.play('kneel_idle', { fade: 0.25, loop: true }); }
    if (this.stStage < 2 && this.stT >= STAGGER_TIME) { this.stStage = 2; this.staggered = false; this.staggerRest = STAGGER_REST; rig.play('kneel_up', { fade: 0.25, speed: 1.5, travel: 0, loop: false }); }
    else if (this.stStage === 2 && (rig.done || rig.t >= rig.dur - 0.35)) { this.state = 'idle'; rig.play('idle', { fade: 0.4 }); this.breath = 0.4; }
  }
  private half(): void { this.abortMove(); this.frost.clear(); this.safe = true; this.state = 'scene'; this.phase = 2; this.onHalf?.(); }
  private end(): void { this.abortMove(); this.frost.clear(); this.safe = true; this.state = 'dying'; this.onEnd?.(); }

  // ------------------------------------------------------------------ what a scene asks of her
  /** A scene has her: she does nothing of her own, and nothing lands on her. */
  stage(): void { this.abortMove(); this.frost.clear(); this.state = 'scene'; this.safe = true; this.lift = 0; this.bite = 0; this.trail.clear(); const g = this.rig; g.bow = g.twist = g.turn = g.nod = 0; this.vel.x = this.vel.z = 0; this.staggered = false; }
  /** As she waits: upright on her feet, her sword's point lowered, her head bowed, her wings shut. */
  still(): void { this.rig.play('idle4', { fade: 0 }); this.rig.turn = 0; this.rig.nod = BOWED; }
  /** The scene is over: she is the knight's to fight (after `wait` seconds in which she only looks at them). */
  fight(wait = 0.9): void {
    this.abortMove(); this.state = 'idle'; this.safe = false; this.st = 0; this.breath = wait; this.lift = 0; this.poise = POISE; this.poiseWait = 0; this.staggered = false; this.vel.x = this.vel.z = 0; this.planT = 0;
    this.rig.play('idle', { fade: 0.5 });
    // broken open, she opens with the Volley: blades off the wings she has just spread
    if (this.phase === 2 && !this.opened) { this.opened = true; this.forced = 'volley'; this.breath = Math.max(wait, 1.6); }
  }
  /** She leaves off whatever she was at and only watches for `wait` seconds (the knight is down, and is being given back). */
  rest(wait: number): void { if (!this.alive || this.state === 'scene') return; this.abortMove(); this.frost.clear(); if (this.state !== 'stagger') { this.state = 'idle'; this.rig.play('idle', { fade: 0.5 }); } this.breath = Math.max(this.breath, wait); this.vel.x = this.vel.z = 0; }
  /** Stand her somewhere, facing some way. */
  put(x: number, z: number, yaw: number): void { this.x = x; this.z = z; this.yaw = yaw; this.y = this.ground = this.nav.height(x, z); this.rig.stand(x, this.y + this.lift, z, yaw); this.wings.teleport(); this.e.set = false; }
  /**
   * Her end begins: the sword becomes the scene's, where it is in her fist (HER LAST ACT WITH IT, above). She must be
   * standing where she will kneel, facing as she will.
   */
  carry(): void {
    if (this.act) return;
    const S = this.sword, K = this.rig.K, B = this.rig.b, g = this.ground;
    this.rig.root.updateMatrixWorld(true);
    const p = S.getWorldPosition(new Vector3()), q = S.getWorldQuaternion(new Quaternion());
    S.updateMatrix(); const hold = S.matrix.clone();
    B.handR.remove(S); scene.add(S); S.scale.setScalar(K); S.position.copy(p); S.quaternion.copy(q); S.updateMatrixWorld(true);
    this.planted = true;
    // how it will stand: its head leans toward her, its flat faces the way she does
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), rx = -cy, rz = sy;
    const up = new Vector3(-rx * Math.sin(PUT.lean), Math.cos(PUT.lean), -rz * Math.sin(PUT.lean)), down = up.clone().negate();
    const flat = new Vector3(sy, 0, cy); flat.addScaledVector(down, -flat.dot(down)).normalize();
    const qb = new Quaternion().setFromRotationMatrix(_m.makeBasis(new Vector3().crossVectors(flat, down), flat, down));
    const fb = new Vector3(this.x + rx * PUT.right + sy * PUT.ahead, g + PUT.up, this.z + rz * PUT.right + cy * PUT.ahead), pb = fb.clone().addScaledVector(down, -GRIP * K);
    // (where it goes into the floor; and how far it must be lifted along itself for its point to be a hand above that)
    this.stood.copy(pb).addScaledVector(down, (pb.y - g) / up.y);
    const deep = g - (pb.y + down.y * TIP * K), fh = fb.clone().addScaledVector(up, (deep + 0.22) / up.y);
    // (her hand in the sword's frame, either way round; and the line of the hand, wrist to knuckles, in each)
    const f0 = new Quaternion().setFromRotationMatrix(hold).invert(), fist = [f0, new Quaternion().setFromAxisAngle(UP, Math.PI).multiply(f0)];
    const along = fist.map((q) => new Vector3(HOLD.palm[0], HOLD.palm[1], HOLD.palm[2]).normalize().applyQuaternion(q));
    const l1 = B.armR.getWorldPosition(_la).distanceTo(B.foreR.getWorldPosition(_lb)), l2 = _lb.distanceTo(B.handR.getWorldPosition(_lc));
    this.act = {
      t: 0, hold, fist, along, over: 0, overTo: 0, elbow: 0, out: new Vector3(rx, 0.3, rz).normalize(), down, turn: 0, pb, qb, fb, fh,
      reach: (l1 + l2 + Math.hypot(HOLD.palm[0], HOLD.palm[1], HOLD.palm[2]) * K) * 0.96, wet: false, landed: false, done: false,
      arm: { on: false, phi: 0, w: 0, phi0: 1, len: 1, x: 1, z: 0, q: new Quaternion() }, strain: 0, strainT: 0, short: 0,
    };
  }
  /** How far into her end she is (the scene that plays it says, every frame). */
  ending(t: number): void { if (this.act) this.act.t = t; }
  /** The sword is simply where her end leaves it, stood in the floor beside where she knelt (a scene skipped, or none played). */
  plant(): void {
    this.carry();
    const L = this.act!, S = this.sword;
    S.position.copy(L.pb); S.quaternion.copy(L.qb); S.updateMatrixWorld(true); L.landed = L.done = true;
  }
  /**
   * Her right hand closed on the sword's grip at `at` (the world). The arm is bent and swung to bring it there, and
   * the fist is turned about the grip until the hand lies as nearly along the forearm as a fist on that grip can.
   * A fist holds a grip one of two ways round: with the blade leaving it by the thumb, as she has fought, or by the
   * little finger, as anyone holds a sword that stands point down and is hung from. It is whichever bends the wrist
   * less, and it changes over as the blade goes over (the hand rolls on the forearm, as a hand taking a new hold does);
   * and the elbow is carried a little round, about the line from shoulder to wrist, to where the wrist is bent least.
   * Returns how far the wrist is still bent (rad).
   */
  private grasp(L: Last, at: Vector3, dt: number): number {
    const B = this.rig.b, K = this.rig.K, S = this.sword, P = HOLD.palm, bend = [0, 0], turn = [0, 0];
    /** for the forearm as it is (turned `phi` more about `_lc`): how far each hold bends the wrist, and how each is turned about the grip */
    const fit = (phi: number): void => {
      const f = _lb.subVectors(B.handR.getWorldPosition(_le), B.foreR.getWorldPosition(_ls)).normalize(); if (phi) f.applyAxisAngle(_lc, phi);
      f.applyQuaternion(_qc.copy(S.quaternion).invert());
      for (let g = 0; g < 2; g++) {
        const a = L.along[g];
        turn[g] = Math.atan2(f.y, f.x) - Math.atan2(a.y, a.x);
        bend[g] = Math.acos(clamp(a.z * f.z + Math.hypot(a.x, a.y) * Math.hypot(f.x, f.y), -1, 1));
      }
    };
    /** the fist's turn in the world for that, into _qh; and the arm brought to it */
    const put = (): void => {
      for (let g = 0; g < 2; g++) (g ? _qm : _qh).copy(S.quaternion).multiply(_qf.set(0, 0, Math.sin(turn[g] / 2), Math.cos(turn[g] / 2))).multiply(L.fist[g]);
      _qh.slerp(_qm, smooth(L.over));
      reach(B.armR, B.foreR, B.handR, _le.set(P[0], P[1], P[2]).multiplyScalar(-K).applyQuaternion(_qh).add(at));
    };
    for (let i = 0; i < 3; i++) { fit(0); put(); }
    // (which way round: the one that bends the wrist less, and not changed for a little)
    if (bend[1] < bend[0] - 0.14) L.overTo = 1; else if (bend[0] < bend[1] - 0.14) L.overTo = 0;
    L.over = clamp(L.over + (L.overTo ? dt : -dt) / 0.24, 0, 1);
    // (the elbow: tried a step at a time either way; a turn costs a little of itself, so it is not made for nothing)
    _lc.subVectors(B.handR.getWorldPosition(_le), B.armR.getWorldPosition(_ls)).normalize();
    let best = 0, cost = Infinity;
    for (let k = -6; k <= 6; k++) { const phi = k * 0.15; fit(phi); const c = bend[L.overTo] + 0.3 * Math.abs(phi); if (c < cost) { cost = c; best = phi; } }
    L.elbow = dt > 0 ? damp(L.elbow, best, 5, dt) : best;
    if (Math.abs(L.elbow) > 1e-3) turnBone(B.armR, _rot.setFromAxisAngle(_lc, L.elbow));
    for (let i = 0; i < 2; i++) { fit(0); put(); }
    B.foreR.getWorldQuaternion(_qn); B.handR.quaternion.copy(_qn.invert().multiply(_qh)); B.handR.updateMatrixWorld(true);
    const bent = lerp(bend[0], bend[1], L.over);
    return bent;
  }
  /** Every frame of her end, after the capture's pose is on her joints: where the sword is, and what her right arm does about it. */
  private lastAct(dt: number): void {
    const L = this.act; if (!L || L.done) return;
    const t = L.t, S = this.sword, K = this.rig.K, B = this.rig.b, rig = this.rig, g = this.ground;
    const sh = B.armR.getWorldPosition(_la);
    if (!L.landed) {
      // where the capture's own fist would have it
      _m.multiplyMatrices(B.handR.matrixWorld, L.hold).decompose(_lb, _qa, _ls);
      // ---- its turn: from there by way of level and outward to how it will stand, and about its own length as it goes
      const ko = smoother((t - TAKE) / (OVER - TAKE)), dir = _lc.copy(AHEAD).applyQuaternion(_qa);
      _qm.setFromUnitVectors(dir, L.out).multiply(_qa); _qd.setFromUnitVectors(L.out, L.down).multiply(_qm);
      const a1 = dir.angleTo(L.out), a2 = L.out.angleTo(L.down), split = clamp(a1 / (a1 + a2), 0.1, 0.9);
      _qc.copy(_qd).invert().multiply(L.qb);
      let turn = 2 * Math.atan2(_qc.z, _qc.w); turn -= Math.round((turn - L.turn) / TAU) * TAU; L.turn = turn;
      if (ko < split) S.quaternion.copy(_qa).slerp(_qm, ko / split); else S.quaternion.copy(_qm).slerp(_qd, (ko - split) / (1 - split));
      S.quaternion.multiply(_qf.set(0, 0, Math.sin(turn * ko / 2), Math.cos(turn * ko / 2)));
      // ---- where her fist is wanted: up to the place over the floor, then down with her
      const at = _ld.set(0, 0, GRIP * K).applyQuaternion(_qa).add(_lb);
      if (t < DROP) at.lerp(L.fh, smoother((t - TAKE) / (HANG - TAKE))); else at.lerpVectors(L.fh, L.fb, Math.pow(sat((t - DROP) / (LAND - DROP)), 1.6));
      // ... and no further from her shoulder than her arm reaches (until it hangs over its place: from there it goes
      // straight down, and an arm a hand short of it is not seen; a blade dragged sideways through the floor would be)
      at.sub(sh); const far = at.length(), free = sat((t - HANG) / (DROP - HANG)); if (far > L.reach) at.multiplyScalar(lerp(L.reach / far, 1, free)); at.add(sh);
      // (and as she drops it goes down no slower than her fist takes it: her weight drives it, it does not follow her down)
      if (t >= DROP) { const hx = at.x - sh.x, hz = at.z - sh.z, up2 = L.reach * L.reach - hx * hx - hz * hz; if (up2 > 0 && at.y > sh.y + Math.sqrt(up2)) at.y = Math.max(L.fb.y, sh.y + Math.sqrt(up2)); }
      S.position.copy(at).addScaledVector(_lc.copy(AHEAD).applyQuaternion(S.quaternion), -GRIP * K); S.updateMatrixWorld(true);
      // (nothing of it goes under the floor until it is driven there)
      if (t < DROP) { const low = this.lowest(_lc).y; if (low < g + 0.05) { S.position.y += g + 0.05 - low; S.updateMatrixWorld(true); } }
      const tipY = this.tip(_lc).y, x = this.stood.x, z = this.stood.z;
      if (!L.wet && t >= DROP && tipY < g) {                              // the point meets the floor
        L.wet = true;
        FX.sparks(x, g + 0.2, z, 0, 1, 0, 26, 9, 1, g, 1, [COLD[0] * 2.4, COLD[1] * 2.4, COLD[2] * 2.4]);
        Sound.at('ice_hit', x, z, 1, R(0.8, 0.88)); SHAKE.add(0.1);
      }
      if (t >= LAND) {                                                    // it is as deep as it goes
        L.landed = true; S.position.copy(L.pb); S.quaternion.copy(L.qb); S.updateMatrixWorld(true);
        for (let i = FX.n(46); i > 0; i--) { const a = R(TAU), v = R(1.5, 6); FX.add.spawn(x + Math.cos(a) * 0.3, g + 0.1, z + Math.sin(a) * 0.3, Math.cos(a) * v, R(2, 9), Math.sin(a) * v, R(0.5, 1.3), R(0.04, 0.08), CHIP[0], CHIP[1], CHIP[2], 13, 0.3, g, 0); }
        FX.dustRing(x, g, z, 1.1, 12, 1.5); rime(x, g + 0.02, z, 3.6, 14, 1);
        Sound.at('brute_slam', x, z, 0.7, R(0.85, 0.95)); SHAKE.add(0.16);
      }
    }
    // ---- her right arm
    const fist = S.localToWorld(_ld.set(0, 0, GRIP));
    if (t < OFF) {
      // (each slip takes the grip a little out of her fist, toward her and down, and lets her down a little)
      let n = 0; for (const s of SLIPS) n += smooth((t - s) / 0.14);
      if (n > 0) { const hx = sh.x - fist.x, hz = sh.z - fist.z, hl = Math.hypot(hx, hz) || 1; fist.x += hx / hl * 0.11 * n; fist.z += hz / hl * 0.11 * n; fist.y -= 0.08 * n; }
      const short = Math.max(0, fist.distanceTo(sh) - L.reach / 0.96); if (short > L.short) L.short = short;
      const bent = this.grasp(L, fist, dt); if (bent > L.strain) { L.strain = bent; L.strainT = t; }
      if (L.landed) { rig.bow = damp(rig.bow, 0.05 + 0.035 * n, 5, dt); rig.nod = damp(rig.nod, 0.16 + 0.07 * n, 5, dt); }
      return;
    }
    // let go: the hand falls from where it is, slowly at first and then fast, comes down beside her, and hangs as the capture has it
    const A = L.arm, mine = B.handR.getWorldPosition(_lb), own = B.handR.getWorldQuaternion(_qa);
    if (!A.on) {
      this.grasp(L, fist, 0); const w = B.handR.getWorldPosition(_lc), ex = w.x - sh.x, ey = w.y - sh.y, ez = w.z - sh.z, l = Math.hypot(ex, ey, ez) || 1, h = Math.hypot(ex, ez);
      A.on = true; A.len = l; A.phi = A.phi0 = Math.max(0.02, Math.acos(clamp(-ey / l, -1, 1))); A.w = 0; if (h > 1e-4) { A.x = ex / h; A.z = ez / h; }
      B.handR.getWorldQuaternion(A.q);
    }
    // (an arm held above the shoulder does not balance there like a rod stood on end: its elbow gives at once)
    A.w += (-8.5 * (Math.sin(A.phi) + 0.6 * Math.max(0, -Math.cos(A.phi))) - 1.7 * A.w) * dt; A.phi += A.w * dt;
    if (A.phi < -0.1) { A.phi = -0.1; A.w = Math.abs(A.w) * 0.25; }
    const k = smoother(1 - A.phi / A.phi0), sn = Math.sin(A.phi), len = lerp(A.len, sh.distanceTo(mine), k) * (1 - 0.4 * sn * sn), s = sn * len;
    // (on the way down the string is shorter: the elbow leads, the hand comes down near her and is not swung round at arm's length)
    reach(B.armR, B.foreR, B.handR, _ld.set(sh.x + A.x * s, sh.y - Math.cos(A.phi) * len, sh.z + A.z * s).lerp(mine, k));
    B.foreR.getWorldQuaternion(_qn); B.handR.quaternion.copy(_qn.invert().multiply(_qh.copy(A.q).slerp(own, k))); B.handR.updateMatrixWorld(true);
    rig.bow = damp(rig.bow, 0.22, 2.2, dt); rig.nod = damp(rig.nod, 0.52, 2.6, dt);
    if (k > 0.999 && Math.abs(A.w) < 0.05 && t > OFF + 3) L.done = true;
  }
  /**
   * The knight fell to her and the fight is begun again from nothing (development; the Vigil itself gives the knight
   * back where they fell): she is whole and stands at (x, z) facing `yaw`, and does nothing until she is told to fight.
   */
  reset(x: number, z: number, yaw: number): void {
    this.hp = HP; this.phase = 1; this.halved = false; this.opened = false; this.poise = POISE; this.staggerRest = 0; this.pressed = this.hugged = 0; this.forced = null; this.last = this.last2 = '';
    for (const k of ORDER) this.cool[k] = 0;
    this.stage(); this.frost.clear(true); this.star = this.starTo = 1; this.put(x, z, yaw); this.rig.play('idle', { fade: 0.2 });
  }
  /** Gone: there is nothing of her left to fight, to hold the eye or to draw (the sword she left stands where it fell). */
  finish(): void {
    this.state = 'dead'; this.rig.root.visible = false; this.wings.visible = false; this.lamp.i = 0; this.starTo = this.star = 0; uBoss.value.w = 0; this.trail.clear();
    const L = Foes.list as unknown as Keeper[], i = L.indexOf(this); if (i >= 0) L.splice(i, 1);
  }
  /** Development: do this move next, whatever the distance. */
  force(name: string): boolean { if (!(name in MOVES)) return false; this.forced = name; this.breath = 0; return true; }

  // ------------------------------------------------------------------ every frame
  /** Every frame (the level's own update calls it, with the knight himself, whatever a scene has the lens on). */
  step(dt: number, h: Hero): void {
    this.hero = h;
    this.frost.update(dt, h, this.ground);
    if (this.state === 'dead') return;
    const rig = this.rig;
    this.wings.visible = rig.root.visible;
    this.st += dt; this.clock += dt;
    uBossHit.value = Math.max(0, uBossHit.value - dt * 7);
    this.star = damp(this.star, this.starTo, 2.2, dt);
    const s = this.look(h), st = this.state, own = st === 'idle' || st === 'walk' || st === 'turn' || st === 'attack' || st === 'stagger';
    if (own) {
      for (const k of ORDER) if (this.cool[k] > 0) this.cool[k] -= dt;
      if (this.poiseWait > 0) this.poiseWait -= dt; else if (this.poise < POISE) this.poise = Math.min(POISE, this.poise + POISE_BACK * dt);
      if (this.staggerRest > 0) this.staggerRest -= dt;
      if (this.punish > 0) this.punish -= dt;
      if (this.pressed > 0) this.pressed = Math.max(0, this.pressed - PRESS_EBB * dt);
      this.hugged = s.dist < 3.9 ? this.hugged + dt : Math.max(0, this.hugged - dt * 2);
    }
    // before the pose: decide
    if (st === 'attack') this.movePre(dt, s);
    else if (st === 'idle' || st === 'walk') this.footwork(dt, s, h);
    this.watch(dt, s, h);
    rig.update(dt);
    // after the pose: travel, and what depends on where the capture has got to
    const now = this.state;
    if (now === 'attack') this.movePost(dt, s, h);
    else if (now === 'turn') this.pivotPost(h);
    else if (now === 'stagger') this.staggerPost(dt, h);
    else if (rig.dx || rig.dz) { const c = Math.cos(this.yaw), sn = Math.sin(this.yaw); this.x += rig.dx * c + rig.dz * sn; this.z += -rig.dx * sn + rig.dz * c; }
    this.y = this.ground + this.lift;
    rig.stand(this.x, this.y, this.z, this.yaw);
    this.posture(dt);
    this.leftHand(dt);
    this.lastAct(dt);
    if (this.touch && (this.armed || this.spent) && this.tip(_t).y <= this.ground + RIDE + 0.22) this.touchDown(h);
    this.cut(dt, h);
    this.dress(dt, own);
    this.wings.update(dt, this.ground + 0.05);
    uBoss.value.y = this.y; uBoss.value.w = this.star;
    this.feet(h);
    const p = rig.at('torso', _v, 0, 0.32, 0);
    this.lamp.x = p.x - Math.sin(this.yaw) * 1.7; this.lamp.y = p.y + 2.2; this.lamp.z = p.z - Math.cos(this.yaw) * 1.7; this.lamp.i = 9 * Math.min(this.star, 2.2) * (1 - uBoss.value.x);
  }
  /** Where the knight is, seen from her. */
  private look(h: Hero): Seen {
    const s = this.s, dx = h.x - this.x, dz = h.z - this.z;
    s.dist = Math.hypot(dx, dz); s.face = Math.atan2(dx, dz); s.bearing = angDiff(this.yaw, s.face);      // + = to her left
    return s;
  }
  /**
   * Her masked head follows the knight. Between blows her chest turns a little with it; in a blow only the head does,
   * so the blade goes exactly where the move says. (A scene poses her head itself.)
   */
  private watch(dt: number, s: Seen, h: Hero): void {
    const rig = this.rig, st = this.state;
    if (st === 'scene' || st === 'asleep' || st === 'dying') return;
    const want = !h.absent && !h.dead && (st === 'idle' || st === 'walk' || st === 'attack'), blow = st === 'attack';
    const a = want ? clamp(s.bearing, -1.1, 1.1) : 0, down = want ? clamp(Math.atan2(TALL * 0.82, Math.max(1, s.dist)) * 0.6, 0, 0.6) : 0;
    rig.turn = damp(rig.turn, a * (blow ? 0.8 : 0.6), blow ? 5 : 4, dt); rig.twist = damp(rig.twist, blow ? 0 : a * 0.3, 4, dt); rig.nod = damp(rig.nod, down, 4, dt);
  }

  // ------------------------------------------------------------------ footwork
  private footwork(dt: number, s: Seen, h: Hero): void {
    if (h.dead || h.absent) { this.walk(0, 0, dt, h); return; }
    if (!this.ai) { if (this.forced) this.startMove(this.taken()); else this.walk(0, 0, dt, h); return; }
    const ab = Math.abs(s.bearing);
    this.breath -= dt; this.planT -= dt; if (this.blockedT > 0) this.blockedT -= dt;
    // her next blow
    if (this.breath <= 0) { const name = this.choose(s); if (name) { this.startMove(name); return; } }
    // he is behind her: she comes round on her heel
    if (ab > 2.0) { this.startPivot(s.bearing); return; }
    const rate = Math.min(1.5 + (this.phase === 2 ? 0.25 : 0), ab * 3 + 0.15) * dt;
    this.yaw += clamp(s.bearing, -rate, rate);
    // a duellist's distance: come on when he is far, give ground when he crowds her, otherwise circle or stand
    if (this.planT <= 0) { this.planT = 1.4 + R() * 1.8; this.side = R() < 0.5 ? 1 : -1; this.stand = R() < 0.3; }
    const keepFar = this.phase === 2 ? 9 : 8, keepNear = 4.2;
    let vx = 0, vz = 0;
    if (ab > 1.2) { /* turning to find him: feet still */ }
    else if (s.dist > keepFar) vz = WALK.f;
    else if (s.dist < keepNear && this.breath > 0.3 && this.blockedT <= 0) vz = -WALK.b;
    else if (!this.stand) { vx = this.side * WALK.s; vz = clamp((s.dist - 6.2) * 0.7, -1, 1.2); }
    const touched = this.walk(vx, vz, dt, h);
    if (touched) { if (vz < 0) this.blockedT = 1.5; if (vx) this.side = -this.side; }
  }
  /** Walk at (vx, vz) metres a second in her own frame (+x is her left), with a little weight; 0, 0 stands. True if the hall stopped her. */
  private walk(vx: number, vz: number, dt: number, h: Hero): boolean {
    const rig = this.rig, v = this.vel;
    v.x = damp(v.x, vx, 5, dt); v.z = damp(v.z, vz, 5, dt);
    const sp = Math.hypot(v.x, v.z);
    if (sp < 0.25) {
      if (this.state !== 'idle' || rig.name !== 'idle') { this.state = 'idle'; rig.play('idle', { fade: 0.5 }); }
      return false;
    }
    this.state = 'walk';
    // (her legs go the way most of her is going, and do not change their mind for a little)
    const fwd = Math.abs(v.z) >= Math.abs(v.x) * (rig.name === 'walk_l' || rig.name === 'walk_r' ? 1.25 : 0.8);
    const clip = fwd ? (v.z > 0 ? 'walk_f' : 'walk_b') : (v.x > 0 ? 'walk_l' : 'walk_r');
    if (rig.name !== clip) rig.play(clip, { fade: 0.4 });
    rig.speed = clamp(sp / (rig.pace(clip) || 3.5), 0.35, 1.1);
    return this.shift(v.x * dt, v.z * dt, 0, h);
  }
  /**
   * Move her (her own frame, metres). She goes in steps no longer than STEP, so nothing is jumped (a lunge covers a
   * third of a metre a frame and more), and after each she is kept in the hall and off the knight. True if she touched
   * either.
   */
  private shift(x: number, z: number, yaw: number, h: Hero | null): boolean {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), dx = x * c + z * s, dz = -x * s + z * c;
    if (yaw) this.yaw += yaw;
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / STEP)); let hit = false;
    for (let i = 0; i < n; i++) if (this.go(dx / n, dz / n, h)) hit = true;
    return hit;
  }
  private free(x: number, z: number): boolean { return this.nav.isGround(x, z) && this.nav.sdf(x, z) > this.wall; }
  private go(mx: number, mz: number, h: Hero | null): boolean {
    let nx = this.x + mx, nz = this.z + mz, hit = false;
    if (!this.free(nx, nz)) {
      hit = true;
      if (this.free(nx, this.z)) nz = this.z; else if (this.free(this.x, nz)) nx = this.x; else return true;
    }
    // her middle never nearer to him than her own radius and his
    if (h && !this.flying && !h.absent && !h.dead) {
      const dx = nx - h.x, dz = nz - h.z, d = Math.hypot(dx, dz), min = this.r + h.r;
      if (d < min && d > 1e-4) { hit = true; const px = h.x + dx / d * min, pz = h.z + dz / d * min; if (this.free(px, pz)) { nx = px; nz = pz; } else { nx = this.x; nz = this.z; } }
    }
    this.x = nx; this.z = nz;
    return hit;
  }
  private startPivot(bearing: number): void {
    const clip = Math.abs(bearing) > 2.5 ? 'turn_180' : bearing > 0 ? 'turn_l' : 'turn_r', T = this.turns[clip] || (bearing > 0 ? 1.57 : -1.57);
    let want = bearing; if (clip === 'turn_180' && T * bearing < 0) want = bearing - Math.sign(bearing) * TAU;       // (that capture turns one way only)
    this.pivotK = clamp(want / T, 0.2, 1.6); this.state = 'turn'; this.vel.x = this.vel.z = 0;
    this.rig.play(clip, { fade: 0.25, speed: 0.6, turn: true, travel: 0.4, loop: false });
  }
  private pivotPost(h: Hero): void {
    const rig = this.rig;
    this.shift(rig.dx, rig.dz, rig.dyaw * this.pivotK, h);
    if (rig.done || rig.t >= rig.dur - 0.04) { this.state = 'idle'; rig.play('idle', { fade: 0.35 }); this.breath = Math.min(this.breath, 0.35); }
  }

  // ------------------------------------------------------------------ choosing
  private taken(): string { const n = this.forced!; this.forced = null; return n; }
  private choose(s: Seen): string | null {
    if (this.forced) return this.taken();
    let total = 0, pick: string | null = null;
    for (const name of ORDER) total += this.weigh(MOVES[name], s);
    if (total <= 0) return null;
    let r = R() * total;
    for (const name of ORDER) { const w = this.weigh(MOVES[name], s); if (w <= 0) continue; pick = name; r -= w; if (r <= 0) break; }
    return pick;
  }
  private weigh(mv: Move, s: Seen): number {
    if (mv.phase > this.phase || this.cool[mv.name] > 0) return 0;
    if (s.dist < mv.range[0] || s.dist > mv.range[1]) return 0;
    if (Math.abs(angDiff(mv.aim, s.bearing)) > mv.arc) return 0;
    if (mv.fits && !mv.fits(this, s)) return 0;                  // the stroke would not reach him where he stands
    let w = mv.weight;
    if (this.phase === 2 && mv.phase === 1) w *= 0.75;           // broken open, her new moves come first
    if (mv.name === this.last) w *= 0.12; else if (mv.name === this.last2) w *= 0.5;
    if (mv.w) w *= mv.w(this, s);
    return w;
  }
  /** How long she waits before the next blow. */
  private breathe(): number {
    const close = this.s.dist < 4.8, r = R();                    // he is at her feet: she does not stand and take it
    let t = this.phase === 2 ? (close ? lerp(0.25, 0.7, r) : lerp(0.6, 1.2, r)) : (close ? lerp(0.35, 0.9, r) : lerp(0.9, 1.7, r));
    if (this.hp < this.hpMax * 0.2) t *= 0.8;
    if (close && this.pressed > PRESSED) return t * 0.4;         // he stands at her feet and keeps striking: she does not rest, she answers
    return t;
  }

  // ------------------------------------------------------------------ playing a move
  private startMove(name: string): void {
    const mv = MOVES[name as keyof typeof MOVES]; if (!mv) return;
    for (const k in this.var) delete this.var[k];
    this.move = mv; this.state = 'attack'; this.stg = 'idle'; this.pi = -1; this.aim = mv.aim; this.stopped = 0; this.bounce = 0; this.bounced = false;
    this.vel.x = this.vel.z = 0;
    mv.begin?.(this);
    this.parts.length = 0; for (const p of mv.parts) if (!p.when || p.when(this)) this.parts.push(p);
    this.cool[name] = mv.cool * (mv.coolPressed !== undefined && this.pressed > PRESSED ? mv.coolPressed : 1); this.last2 = this.last; this.last = name;
    this.nextPart();
  }
  private nextPart(): void {
    const rig = this.rig, h = this.hero;
    this.pi++;
    if (this.pi >= this.parts.length) { this.endMove(); return; }
    const p = this.part = this.parts[this.pi];
    if (this.pi > 0 && p.stage === 'windup' && this.stg !== 'windup' && h && h.dead) { this.endMove(); return; }      // he is dead: she does not begin another stroke on him
    if (p.clip) rig.play(p.clip, { at: p.at ?? 0, fade: p.fade ?? 0.2, speed: 1, loop: false, travel: 1 });
    this.partFrom = rig.t;
    if (p.aim !== undefined) this.aim = p.aim;
    this.holdT = p.hold !== undefined ? Math.max(0.02, typeof p.hold === 'function' ? p.hold(this) : p.hold) : -1;
    // both arms from another capture (the leap: a leaper's body, the cleave's arms)
    if (p.arms) rig.arms(p.arms.clip, p.arms.t0, p.fade ?? 0.25); else rig.arms(null, 0, p.fade ?? 0.15);
    if (p.arm) {
      if (this.armed !== p.arm) {
        // a new stroke
        this.spent = false; this.armed = p.arm; this.touch = null;
        const t = this.tip(_t); Sound.at('ice_swing', t.x, t.z, p.arm.heavy ? 1 : 0.8, p.arm.heavy ? R(0.78, 0.86) : R(0.92, 1.02));
      }
      if (p.touch) this.touch = p.touch;                           // this stretch's first touch of the floor is its slam
    } else if (this.armed) this.disarm();
    if (p.stage) this.stg = p.stage;
    rig.speed = this.partSpeed(p);
    p.on?.(this);
  }
  private disarm(): void { this.armed = null; this.touch = null; }
  private partSpeed(p: Part): number {
    if (this.holdT >= 0) return p.speed ?? 0.03;
    return p.speed ?? 1;
  }
  private movePre(dt: number, s: Seen): void {
    const p = this.part, rig = this.rig; if (!p) return;
    if (this.stopped > 0) { rig.speed = 0; return; }
    if (this.bounced) {
      // a blow was stopped by his guard: this stroke is over, the blade springs back off it, then she goes on to what follows
      this.bounced = false;
      if (this.armed) { const arm = this.armed; this.disarm(); this.bouncedArm = arm; this.bounce = 1e-4; }
    }
    if (this.bounce > 0) {
      // (thrown back fast, then slower: a rebound, not a film run backward)
      const fall = !!this.bouncedArm?.knockdown, u = 1 - Math.min(1, this.bounce / BOUNCE_FALL);
      rig.speed = fall ? -1.35 * u * Math.sqrt(u) : -0.7;
      return;
    }
    // she turns her whole body to put him where the stroke will land, no faster than the part says
    if (p.track) { const k = p.track * dt * (this.phase === 2 ? 1.15 : 1); this.yaw += clamp(angDiff(this.yaw, s.face - this.aim), -k, k); }
    rig.speed = this.partSpeed(p);
    // the borrowed arms run from t0 to t1 across the part
    if (p.arms) { const u = this.holdT >= 0 ? 1 : sat((rig.t - this.partFrom) / Math.max(1e-4, (p.to ?? rig.dur) - this.partFrom)); rig.arms(p.arms.clip, lerp(p.arms.t0, p.arms.t1, u), 0.25); }
  }
  private movePost(dt: number, s: Seen, h: Hero): void {
    const rig = this.rig;
    if (this.stopped > 0) { this.stopped -= dt; if (this.stopped <= 0) this.endMove(); return; }
    if (this.bounce > 0) {
      // the blade springs back off his guard for a moment; the rest of that stroke is not played (it would carry the blade through him)
      this.bounce += dt;
      const arm = this.bouncedArm, fall = !!arm?.knockdown;
      if (this.bounce < (fall ? BOUNCE_FALL : BOUNCE)) return;
      this.bounce = 0; this.bouncedArm = null;
      let j = this.pi + 1; while (j < this.parts.length && this.parts[j].arm === arm) j++;      // the same stroke's later parts are not played
      if (!fall && j < this.parts.length && this.parts[j].clip) { this.pi = j - 1; this.nextPart(); }      // the next stroke of the combo
      else { this.stopped = fall ? FALL_REST : BLOCKED_REST; this.stg = 'recover'; }      // nothing more to come but that stroke's own end: she holds a moment where she was stopped, then stands
      return;
    }
    for (let guard = 0; guard < 4 && this.state === 'attack'; guard++) {
      const p = this.part!;
      if (guard === 0) {
        const tr = p.travel === undefined ? 1 : typeof p.travel === 'function' ? p.travel(this) : p.travel, bk = p.back === undefined ? tr : p.back;
        let mz = rig.dz * (rig.dz >= 0 ? tr : bk);
        if (mz > 0 && s.dist < this.r + 2.1 && Math.abs(s.bearing) < 1.1) mz = 0;         // she does not walk through him: she keeps him at her blade's distance
        if (!this.flying) this.shift(rig.dx * (p.side === undefined ? Math.min(tr, 1) : p.side), mz, 0, h);      // (a boosted step is boosted forward, not sideways)
        p.each?.(this, dt);
      }
      if (this.holdT >= 0) { this.holdT -= dt; if (this.holdT > 0) return; this.holdT = -1; this.nextPart(); continue; }
      if (rig.t >= (p.to ?? rig.dur) - 1e-4 || rig.done) { this.nextPart(); continue; }
      return;
    }
  }
  /** The move is over (or cut short): stand, and breathe before the next. */
  private endMove(): void {
    this.move?.end?.(this);
    this.abortMove();
    this.state = 'idle'; this.rig.play('idle', { fade: 0.45 });
    this.breath = this.breathe(); this.planT = 0;
  }
  /** Cut a move short without ceremony (her poise breaks, she is ended, a scene takes her). */
  private abortMove(): void {
    this.disarm(); this.rig.arms(null, 0, 0.2);
    this.move = null; this.part = null; this.parts.length = 0; this.pi = -1; this.stg = 'idle'; this.holdT = -1; this.rig.speed = 1; this.flying = false;
    this.spent = false; this.bounced = false; this.bounce = 0; this.bouncedArm = null; this.stopped = 0;
  }

  // ------------------------------------------------------------------ what the moves ask for by name (moves.ts)
  /** The lunge: how far it goes. Leaning, her point lies well out before her and the capture's own step is short: it goes two metres past where he stood, so a step back does not save him. */
  lungeAim(): void { this.var.reach = clamp((this.s.dist - 4.7) / this.thrust, 0.4, 6.5); }
  /** The leap: she leaves the floor. The blade will fall where he stands now. */
  leapStart(): void {
    const h = this.hero!, g = this.ground;
    this.leapFrom.set(this.x, 0, this.z); this.leapSpot(this.leapTo, h);
    this.var.yaw = Math.atan2(h.x - this.leapTo.x, h.z - this.leapTo.z) - this.aim;
    this.flying = true;
    this.frost.mist(this.x, g, this.z, 0.7); FX.dustRing(this.x, g, this.z, 1.6, 16, 1.7); FX.dust(this.x, g, this.z, 2.4, 0, 0); this.wings.beat(1);
    Sound.at('skybreak_launch', this.x, this.z, 0.9, R(0.6, 0.68)); Sound.at('giant_step', this.x, this.z, 1, R(0.6, 0.7)); SHAKE.add(0.3 * this.near(h, this.x, this.z));
  }
  /** Where the leap brings her down: short of him by the blade's reach, on open floor. */
  private leapSpot(out: Vector3, h: Hero): Vector3 {
    const REACH = 4.8;                                           // her feet come down this far short of him, so the blade (it lies well ahead of her) falls on him
    let dx = h.x - this.x, dz = h.z - this.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    const go = Math.max(-4, d - REACH);                          // he is at her feet: she goes up and BACK, and the blade still falls on him
    for (const k of [1, 0.75, 0.5, 0.25, 0]) { out.set(this.x + dx * go * k, 0, this.z + dz * go * k); if (this.free(out.x, out.z)) break; }
    return out;
  }
  leapFly(): void {
    const h = this.hero!, to = this.leapTo, u = smooth((this.rig.t - 0.56) / 0.9);
    if (!h.dead && !h.absent) {
      // he may run in under her: she comes down beside him, never on him
      const dx = to.x - h.x, dz = to.z - h.z, d = Math.hypot(dx, dz), min = this.r + h.r + 0.6;
      if (d < min) {
        let nx = to.x, nz = to.z;
        if (d > 1e-3) { const k = Math.min(min - d, 0.2) / d; nx += dx * k; nz += dz * k; } else { nx -= Math.sin(this.yaw) * 0.2; nz -= Math.cos(this.yaw) * 0.2; }
        if (this.free(nx, nz)) { to.x = nx; to.z = nz; }
      }
    }
    this.x = lerp(this.leapFrom.x, to.x, u); this.z = lerp(this.leapFrom.z, to.z, u);
    this.yaw += angDiff(this.yaw, this.var.yaw) * Math.min(1, u * 1.5 + 0.02);
  }
  leapLand(): void {
    this.x = this.leapTo.x; this.z = this.leapTo.z; this.flying = false;
    Sound.at('skybreak_dive', this.x, this.z, 1, R(0.62, 0.7));
  }
  /** The floor throws off its snow in a ring from where the blade struck (touchDown has just put that in slamAt). */
  leapRing(): void {
    const h = this.hero!, x = this.slamAt.x, z = this.slamAt.z;
    const g = this.frost.ring(x, z, { speed: 12, max: 11, damage: DAMAGE.leapRing, r0: 0.3, band: 0.4, quiet: 0.1, high: 0.8 });
    // whoever rolled through the blade itself, on the spot, has earned the ring too (one roll cannot cover both)
    if (g && h.safe && Math.hypot(h.x - x, h.z - z) < 3.2) g.done = true;
    // (the feet that came down with it)
    this.frost.mist(this.x, this.ground, this.z, 0.9); FX.dustRing(this.x, this.ground, this.z, 1.5, 14, 1.6); Sound.at('giant_step', this.x, this.z, 1, R(0.6, 0.68));
  }
  /** The stomp: the heel is down. Whoever stands by her is thrown back. */
  stompLand(): void {
    const h = this.hero!, at = this.rig.at('footL', _v), x = at.x, z = at.z;
    this.slam(x, z, 0.8, h, 0, 0);
    FX.dustRing(this.x, this.ground, this.z, STOMP.radius * 0.55, 18, 1.6); Sound.at('giant_step', x, z, 1, R(0.55, 0.62));
    // (the floor bursts round HER: the knight behind her feet is thrown as well as the one before them)
    const dx = h.x - this.x, dz = h.z - this.z, d = Math.hypot(dx, dz);
    if (d < STOMP.radius && h.lift < 0.5) { if (d > 1e-3) this.land(h, STOMP.damage, dx / d, dz / d); else this.land(h, STOMP.damage, Math.sin(this.yaw), Math.cos(this.yaw)); }
  }
  /** Her wings beat. */
  beat(strength: number): void {
    this.wings.beat(strength);
    Sound.at('ice_swing', this.x, this.z, 0.5 + 0.5 * strength, R(0.5, 0.56));
  }
  /** The Volley: blades break off her wings and hang in the air round her; then they are loosed. */
  volleyCast(): void { this.beat(0.6); this.frost.volley(this.hp < this.hpMax * 0.25 ? 8 : 7, DAMAGE.volley, this.x, this.ground, this.z, this.yaw); }
  volleyLoose(): void { this.frost.loose(0.46, 0.3); }
  /**
   * The Rime's crest leaves, once, the way she has put him (her `aim`), from where the blade's reach ends: nearer than
   * that the blade is the danger, beyond it the crest. Called when the point cuts the floor.
   */
  rimeLoose(): void {
    if (this.var.rimed) return; this.var.rimed = 1;
    const a = this.yaw + this.aim, fx = Math.sin(a), fz = Math.cos(a);
    this.wings.beat(0.8);
    this.frost.crest(this.x + fx * 6.2, this.z + fz * 6.2, fx, fz, { speed: 11, width: 46, max: 40, damage: DAMAGE.crest });
  }

  // ------------------------------------------------------------------ her posture over the capture
  /**
   * After the pose. Nothing here aims the blade by the wrist: the captures carry it, in both fists.
   *  - stoop: her whole body bows the way the blade points;
   *  - lower: the sword arm comes down from the shoulder, in the blade's own upright plane (the one-handed lunge);
   *  - up: both arms turned from the shoulders until the blade stands upright (the stomp: her trunk leans far over);
   *  - the floor: a blade is a solid thing. Where the stroke would carry it under the floor, it rides on it.
   */
  private posture(dt: number): void {
    const P = this.post, p = this.state === 'attack' ? this.part : null, rate = p?.snap ? 26 : 8, B = this.rig.b;
    P.stoop = damp(P.stoop, p?.stoop ?? 0, rate, dt); P.lower = damp(P.lower, p?.lower ?? 0, rate, dt); P.up = damp(P.up, p?.up ?? 0, 6, dt);
    if (this.planted) return;
    if (P.up >= 0.004) {
      // the blade is kept upright whatever her trunk does: both arms from the shoulders, the fists as they are
      const d = _d.subVectors(this.tip(_t), this.base(_b));
      if (d.lengthSq() > 1e-6) {
        d.normalize(); const ang = Math.acos(clamp(d.y, -1, 1)) * P.up;
        if (ang > 1e-3 && _ax.crossVectors(d, UP).lengthSq() > 1e-8) { _rot.setFromAxisAngle(_ax.normalize(), Math.min(ang, 1.2)); turnBone(B.armR, _rot); if (this.leftWant) { _rot.setFromAxisAngle(_ax, Math.min(ang, 1.2)); turnBone(B.armL, _rot); } }
      }
    }
    if (P.stoop >= 0.004 || P.lower >= 0.004) {
      const d = _d.subVectors(this.tip(_t), this.base(_b)); d.y = 0;
      if (d.lengthSq() > 1e-6) {
        _ax.crossVectors(UP, d).normalize();                     // the level axis square to the blade: a turn about it tips the point down
        if (P.stoop >= 0.004) turnBone(B.torso, _rot.setFromAxisAngle(_ax, P.stoop));
        if (P.lower >= 0.004) turnBone(B.armR, _rot.setFromAxisAngle(_ax, P.lower));
      }
    }
    this.rideFloor();
  }
  /** The lowest of the blade: its point, or the low corner of its edge where it is broad. */
  private lowest(out: Vector3): Vector3 {
    const S = this.sword; let best = Infinity;
    const drop = Math.abs(S.localToWorld(_e1.set(1, 0, 0)).y - S.localToWorld(_e0.set(0, 0, 0)).y);      // (how far a unit of the edge's way goes down, in the world)
    for (const [z, hw] of BROAD) { const p = S.localToWorld(_e0.set(0, 0, z)), y = p.y - hw * drop; if (y < best) { best = y; out.copy(p); out.y = y; } }
    return out;
  }
  /**
   * The blade rides on the floor. It is turned about the level axis square to it, just far enough: first in the wrist
   * (a wrist gives that much), then by both arms together from the shoulders, so both fists stay where they are on the grip.
   */
  private rideFloor(): void {
    const B = this.rig.b, fy = this.ground + RIDE - this.bite; let wrist = 0;
    for (let i = 0; i < 4; i++) {
      const t = this.lowest(_t); if (t.y >= fy - 0.003) break;
      const arms = wrist >= WRIST - 1e-3, pivot = arms ? B.armR : B.handR;
      const v = pivot.getWorldPosition(_w), d = _d.subVectors(t, v), len = d.length(), flat = Math.hypot(d.x, d.z);
      if (len < 1e-3 || flat < 0.2 * len) break;                  // it stands on its point: there is no side to swing it out to
      let ang = Math.asin(clamp((fy - v.y) / len, -1, 1)) - Math.atan2(d.y, flat);        // + raises the point
      if (ang < 1e-4) break;
      _ax.set(d.x, 0, d.z).normalize(); _ax.crossVectors(_ax, UP).normalize();
      if (arms) { ang = Math.min(ang, 0.7); turnBone(B.armR, _rot.setFromAxisAngle(_ax, ang)); if (this.leftWant) turnBone(B.armL, _rot.setFromAxisAngle(_ax, ang)); }
      else { ang = Math.min(ang, WRIST - wrist); wrist += ang; turnBone(B.handR, _rot.setFromAxisAngle(_ax, ang)); }
    }
  }
  /**
   * Her left fist on the grip. The captures were made with both fists on a sword, on a body whose arms are not quite
   * hers: where the capture has the left fist near the grip, the left arm is bent and swung until it is ON it, a hand's
   * breadth under the right; where the capture lets go (the lunge, a cast), it is left alone.
   */
  private leftHand(dt: number): void {
    const B = this.rig.b, K = this.rig.K, L = HOLD.palmL;
    if (this.planted) { this.leftOn = 0; this.leftWant = false; return; }
    const grip = this.sword.localToWorld(_g.set(0, 0, GRIP - LEFT)), fist = B.handL.localToWorld(_f.set(L[0], L[1], L[2])), d = fist.distanceTo(grip) / K;
    if (this.leftWant ? d > 0.36 : d < 0.27) this.leftWant = !this.leftWant;
    this.leftOn = clamp(this.leftOn + (this.leftWant ? dt : -dt) * 9, 0, 1);
    if (this.leftOn < 0.01) return;
    grip.sub(fist).multiplyScalar(smooth(this.leftOn)).add(fist);      // (where the fist is to be, this much of the way to the grip)
    for (let i = 0; i < 2; i++) {
      B.handL.localToWorld(_f.set(L[0], L[1], L[2]));
      reach(B.armL, B.foreL, B.handL, _a.copy(B.handL.getWorldPosition(_b)).add(grip).sub(_f));
    }
  }
  /** What she wears answers what she does: her wings open before what can hurt, and stand open once she is broken open. */
  private dress(dt: number, own: boolean): void {
    const p = this.state === 'attack' ? this.part : null;
    this.flare = damp(this.flare, p?.wings ?? 0, 5, dt);
    if (!own) return;
    const open = this.phase === 2 ? 1 : 0.1 + 0.5 * this.flare;
    this.wings.open = open;
    this.wall = damp(this.wall, lerp(WALL[0], WALL[1], open), 1.2, dt);      // open wings need room: she keeps further from the walls
  }

  // ------------------------------------------------------------------ her blade, the knight and the floor
  /** Something of hers has reached the knight, going the way (dx, dz); `down`: it throws them off their feet whatever its harm. */
  private land(h: Hero, dmg: number, dx: number, dz: number, down = false): Told {
    if (h.absent || h.dead) return 0;
    if (!h.hurt(dmg * HARM, dx, dz, down)) return 1;
    if (h.missed) return 0;
    smite(h, dx, dz, dmg); return 2;
  }
  /** Where the edge is now, and what it has met on the way from where it was a step ago. */
  private cut(dt: number, h: Hero): void {
    const E = this.e;
    if (this.planted) { E.set = false; this.trail.update(this.clock, 0.55); return; }
    const a = this.base(_a), b = this.tip(_b);
    if (!E.set) { E.set = true; E.a0.copy(a); E.b0.copy(b); }
    E.v = dt > 1e-5 ? b.distanceTo(E.b0) / dt : 0;
    const arm = this.armed;
    if (arm && !this.spent && !h.absent && !h.dead) {
      // the knight: anywhere along the edge, anywhere on its way from where it was a step ago
      const y0 = h.y + h.lift - 0.25, y1 = h.y + h.lift + 2.1, rr = h.r + 0.5;
      scan: for (let s = 0; s <= 4; s++) for (let k = 0; k <= 12; k++) {
        const u = s / 4, w = k / 12;
        const ax = lerp(E.a0.x, a.x, u), ay = lerp(E.a0.y, a.y, u), az = lerp(E.a0.z, a.z, u), bx = lerp(E.b0.x, b.x, u), by = lerp(E.b0.y, b.y, u), bz = lerp(E.b0.z, b.z, u);
        const x = lerp(ax, bx, w), y = lerp(ay, by, w), z = lerp(az, bz, w);
        if (y < y0 || y > y1 || Math.hypot(x - h.x, z - h.z) > rr) continue;
        // (he goes the way the edge was going, or away from her)
        let vx = b.x - E.b0.x, vz = b.z - E.b0.z;
        if (Math.hypot(vx, vz) < 0.05 || arm.knockdown) { vx = h.x - this.x; vz = h.z - this.z; }
        const l = Math.hypot(vx, vz) || 1, told = this.land(h, arm.damage, vx / l, vz / l, !!arm.knockdown);
        if (told === 2) { this.spent = true; this.frost.spare(); Clock.hitstop(arm.heavy ? 0.09 : 0.06); SHAKE.add(arm.heavy ? 0.12 : 0.06); }
        else if (told === 1) { this.spent = true; this.bounced = true; }      // turned: the blade stops on it and springs back (movePre)
        break scan;
      }
    }
    // what the blade leaves in the air (its outer third, and only while it is a blow: a line drawn in the air, not a sheet of light)
    if (arm && E.v > 9) this.trail.push(_w.lerpVectors(a, b, 0.66), b, this.clock);
    this.trail.update(this.clock, this.phase > 1 ? 0.8 : 0.55);
    E.a0.copy(a); E.b0.copy(b);
  }
  /** The first touch of a live stroke on the floor is the slam: told at the very place, the floor struck there. */
  private touchDown(h: Hero): void {
    const o = this.touch!, t = this.tip(_t), b = this.base(_b), at = this.slamAt, E = this.e; this.touch = null;
    if (o.line) {
      // the blade lies along the floor: it bursts along the whole length, and the blow's middle is the place
      this.frost.burst(lerp(b.x, t.x, 0.25), lerp(b.z, t.z, 0.25), t.x, t.z, o.power, this.ground);
      at.set(lerp(b.x, t.x, 0.6), this.ground, lerp(b.z, t.z, 0.6));
    } else at.set(t.x, this.ground, t.z);
    this.slam(at.x, at.z, o.power, h, t.x - E.b0.x, t.z - E.b0.z);
    o.on?.(this);
  }
  /** How much of what she does to the floor at (x, z) is felt where the knight stands (0..1). */
  private near(h: Hero, x: number, z: number): number { return sat(1 - Math.hypot(h.x - x, h.z - z) / 30); }
  /** Something of hers has struck the floor at (x, z), going the way (vx, vz), this hard (0.4 a cut's point, 1 the cleave). */
  private slam(x: number, z: number, power: number, h: Hero, vx: number, vz: number): void {
    const g = this.ground, l = Math.hypot(vx, vz), ux = l > 1e-3 ? vx / l : 0, uz = l > 1e-3 ? vz / l : 0, near = this.near(h, x, z);
    FX.dustRing(x, g, z, 0.8 + 0.6 * power, Math.round(8 + 12 * power), 1.1 + 0.9 * power);
    if (power >= 0.9) FX.dustRing(x, g, z, 2.6 + power, 14, 1.3);
    FX.dust(x, g, z, 1.6 + 1.2 * power, ux, uz);
    this.frost.mist(x, g, z, power, ux, uz);
    for (let i = FX.n(16 + 44 * power); i > 0; i--) { const a = R(TAU), v = R(1.5, 5 + 5 * power); FX.add.spawn(x + Math.cos(a) * 0.4, g + 0.1, z + Math.sin(a) * 0.4, Math.cos(a) * v + ux * R(0, 4), R(2, 6 + 6 * power), Math.sin(a) * v + uz * R(0, 4), R(0.4, 1.2), R(0.03, 0.07), CHIP[0], CHIP[1], CHIP[2], 14, 0.3, g, 0); }
    FX.sparks(x, g + 0.15, z, ux * 0.5, 0.8, uz * 0.5, 14 + 22 * power, 10, 0.8, g, 1, [COLD[0] * 2.4, COLD[1] * 2.4, COLD[2] * 2.4]);
    rime(x, g + 0.02, z, 1.6 + 3.2 * power, 6 + 4 * power, 0.9);
    Sound.at('brute_slam', x, z, 0.6 + 0.4 * Math.min(1, power), R(0.9, 1) - 0.25 * Math.min(1, power));
    if (power >= 0.9) { Sound.at('faultline_slam', x, z, 0.9, R(0.7, 0.8)); Sound.at('ice_hit', x, z, 1, R(0.78, 0.86), 0.03); Clock.hitstop(0.07); }
    else Sound.at('ice_hit', x, z, 0.6, R(0.95, 1.1));
    SHAKE.add((0.14 + 0.62 * power) * (0.25 + 0.75 * near)); if (l > 1e-3) VFX.punch(ux, uz, (2 + 6 * power) * near);
  }
  /** Her feet: each time one comes down, the floor says so. */
  private feet(h: Hero): void {
    const names = ['footL', 'footR'] as const, st = this.state;
    for (let i = 0; i < 2; i++) {
      const p = this.rig.at(names[i], _v), f = this.foot[i], hgt = p.y - this.ground, fell = f.y - hgt;
      if (!f.down && hgt < 0.66 && fell > 0.003) {
        f.down = true;
        if (st !== 'asleep' && st !== 'dead' && uBoss.value.x < 0.5 && !this.flying) {
          const near = this.near(h, p.x, p.z), hard = st === 'walk' || st === 'idle' || st === 'turn' ? 1 : 1.4;
          FX.dustRing(p.x, this.ground, p.z, 0.7, 6, 0.55 * hard);
          Sound.at('giant_step', p.x, p.z, 0.85, R(0.72, 0.86)); SHAKE.add(0.11 * hard * near * near);
          if (this.phase > 1) rime(p.x, this.ground + 0.02, p.z, 2.3, 7, 0.8);
        }
      } else if (f.down && hgt > 0.92) f.down = false;
      f.y = hgt;
    }
  }
}
