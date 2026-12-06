// The hero: Mira (HEROES). The body is a generated model rigged and skinned in Blender
// (tools/blender/rig-knight.py); its joints are axis-aligned at rest, so keyed moves drive them with plain rotations.
// Standing, walking and running are motion capture carried onto that rig (tools/blender/knight-moves.py), blended by
// speed and stride; a spell may play a capture of its own through its cast (Ability.mocap).
// The blows of the great sword are capture too: both hands on the hilt, the off hand held to it by its own arm's reach
// (the capture was made on other bones than these, and a hand that wanders off a hilt is seen at once).
// A hero whose rig has fingers closes them on the hilt, and lets the wrist take part of the blade's turn (hands.ts); one
// whose rig has cloth hanging free has it swung (cloth.ts).
// The blade is the one light the hero carries.
import { BackSide, DoubleSide, Euler, Group, Matrix4, Quaternion, Vector3, type Bone, type MeshStandardMaterial, type Object3D, type SkinnedMesh, type Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { R, RS, TAU, angDamp, clamp, damp, lerp, sat } from '../core/math';
import { Sound } from '../audio/sound';
import { Clock } from '../core/clock';
import { fetchAsset } from '../core/device';
import { ASSETS, instance } from '../engine/assets';
import { compressMaps } from '../engine/compress';
import { Contact } from '../engine/contact';
import { Lights, type LightSrc } from '../engine/lights';
import { BODY, patch } from '../engine/materials';
import { FX, LAMP } from '../engine/particles';
import { renderer, scene } from '../engine/post/pipeline';
import { GRADEU } from '../engine/post/shaders';
import { uTime } from '../engine/uniforms';
import { CAM, SELF_LAYER, SHAKE } from '../engine/view';
import { Foes } from '../foes/foes';
import { aegisStruck, sheenPatch, uSheen } from '../vfx/aegis';
import { VFX, type Fx } from '../vfx/stage';
import { ABILITIES, type Ability, type Mocap } from './abilities';
import { formPatch, uForm } from './form';
import { Loadout } from './loadout';
import { Cloth, type ClothMeta } from './cloth';
import { Hands } from './hands';
import { AIR_BLOW, BLOW, CLIPS, blowAt } from './clips';
import { Trail } from './trail';
import { C, CARRY, GUARD, NCH, sample, toPose, type Clip } from './pose';
import type { NavField } from '../world/nav';

/** What the player (or a script) wants this frame. mx, mz: world-space move direction, length up to 1. */
export interface HeroIntent {
  mx: number; mz: number;
  /** facing override (yaw), or null to face the way of travel */
  face: number | null;
  /** leave the ground (the press), and whether it is still held: let go early, the jump is cut short */
  jump: boolean; hold?: boolean;
  attack: boolean;
  /** swing or cast direction (yaw), or null for the current facing */
  aim: number | null;
  /** a loadout slot to cast (1..6), or 0 */
  cast: number;
  /** a spell to cast by its id, whatever the loadout holds (scripts) */
  spell?: string | null;
  /** the spot aimed at, when there is an aim */
  tx: number; tz: number;
  /**
   * Soulslike play (Hero.souls). The dodge button: pressed this frame, and held (a tap rolls, held it is a sprint, with
   * no way pushed it is a step back). A heavy blow: pressed, and held (it gathers while it is). The guard, held. The
   * lock, pressed.
   */
  roll?: boolean; rollHeld?: boolean; heavy?: boolean; heavyHeld?: boolean; guard?: boolean; lock?: boolean;
}

/** Someone a blow or the eye may be held on (the foes' own list is made of these). */
/** (`aloft`: how far off the floor it has gone, above where it stands: a leap) */
export interface LockMark { x: number; y: number; z: number; r: number; alive: boolean; awake: boolean; def?: { height: number }; aloft?: number }

/**
 * Soulslike play: every number of feel in one place (after Evensong's, where the reasons are written down). Speeds in
 * m/s, times in seconds. Nothing is paid for in wind: a roll, a blow and a sprint are had for the asking, and what
 * limits them is how long each takes.
 */
export const SOULS = {
  run: 4.7, sprint: 6.6, guardWalk: 2, strafe: 0.87, back: 0.74,
  /** a press is remembered this long; one made during a roll or a blow, this long; the dodge button held longer than `tap` is a sprint */
  buffer: 0.35, queue: 0.6, tap: 0.25,
  /** a heavy blow may be held drawn back this long, and is this much harder for it */
  hold: 0.9, charged: 0.55,
  /** the guard turns blows that come from within this angle of the facing (rad); this share of one's harm comes through it all the same */
  guardArc: 1.4, chip: 0.2,
  /** how far off someone may be locked on to (m), and how far off the lock lets go */
  lockAt: 22, lockOff: 28,
  /** what the knight can take; a blow of `stagger` harm or more staggers, and one of `down` or more throws them down */
  health: 200, stagger: 26, down: 46,
  /** seconds nothing lands after a blow that did, and after getting back up */
  mercy: 0.45, graceUp: 0.4,
  /** out of a fight, and once nothing has landed for `mendAfter` seconds, this much comes back a second */
  mend: 9, mendAfter: 5,
};
/**
 * The roll and the step back: captures (the hero's moves file), entered at `c0` and played at `speed`. Seconds into
 * the capture: from `cancel` a blow or another roll may begin, from `walk` a pushed stick takes over, at `end` it is
 * over. `safe`: seconds from the press during which nothing lands. `dist`: metres the roll covers over the first
 * `span` of the capture's own travel; `scale`: how much of the step's own travel is kept.
 */
const ROLL = { c0: 0.02, speed: 1.35, slow: 0.45, safe: 0.35, cancel: 0.92, walk: 1.0, end: 1.12, dist: 3.3, span: 0.84 };
const BACK = { c0: 0.58, speed: 1.75, safe: 0.24, cancel: 1.5, walk: 1.58, end: 1.75, scale: 1.05 };
/**
 * Being struck hard (after Evensong's knight, capture for capture). Each is entered at `c0` and played at `speed`, and
 * is over at `end` (the capture's own seconds); `travel`: how much of the capture's own way back over the floor is
 * kept; `push`: the speed the blow itself sends them off at (m/s, soon spent). Thrown down, they lie for `lie` seconds
 * and then get up; nothing lands on them from the blow until they are on their feet again.
 */
const STAGGER = { move: 'hit_big', c0: 0.02, speed: 1.35, end: 0.92, travel: 0.4, push: 5.2 };
const FALL = { move: 'stunned', c0: 0.05, speed: 1.25, end: 1.5, lie: 0.3, travel: 1.5, push: 2.2 };
const GETUP = { move: 'getup', c0: 4.25, speed: 1.75, end: 5.85, travel: 1 };
/** Dying: thrown onto their back where they stood, or flung, by how hard the last blow was. */
const DEATH = { back: 0.95, fly: 0.06, travel: 1, push: 0.8 };

interface KnightMeta { height: number; joints: Record<string, [number, number, number]>; fingers?: string[]; cloth?: ClothMeta }
const BASE = import.meta.env.BASE_URL + 'assets/hero/';
/**
 * pool: how much of the blade's own light there is (1 as it was made, for a dark wet town). A place sets it: on moonlit
 * snow the full pool is a lamp held to the ground, and it puts out the hero's own shadow.
 */
export const BLADE = { pool: 1 };
let MODEL: Group | null = null, META: KnightMeta | null = null;

/** Who there is to play. `blade` is the model carried (`slim`: cut that much narrower, for a smaller hand); `glow` the colour of its light. */
export interface HeroKind { id: string; name: string; blurb: string; blade: string; glow: readonly [number, number, number]; metal: number; slim?: number }
export const HEROES: Record<string, HeroKind> = {
  mira: { id: 'mira', name: 'Mira', blurb: 'A sister of the same watch. The same gunmetal and ragged blue, and a lighter hand on the ember blade.', blade: 'blade', glow: [1, 0.49, 0.16], metal: 0.6, slim: 0.72 },
};
let KIND: HeroKind = HEROES.mira;

/** A stretch of captured motion: for each frame, every joint's rotation (x, y, z, w) and how far the hips are off their rest. */
interface Move { n: number; dur: number; speed: number; q: Float32Array; hip: Float32Array }
const JOINTS = ['hips', 'torso', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'legL', 'shinL', 'footL', 'legR', 'shinR', 'footR'] as const;
const NJ = JOINTS.length, SWORD_ARM = 6;
let MOVES: Record<string, Move> | null = null;
/**
 * Add a move's pose at `u` (0..1 through it) into `out` with weight `w`. A cycle wraps; with `once` the move is played
 * through and held on its last frame. `kxz`, `ky`: how much of the hips' travel to keep.
 */
function addMove(m: Move, u: number, w: number, out: Float32Array, hip: Float32Array, once = false, kxz = 1, ky = 1, part = 0): void {
  if (w <= 0.0005) return;
  const f = once ? clamp(u, 0, 1) * (m.n - 1) : (u - Math.floor(u)) * m.n, i0 = Math.min(m.n - 1, Math.floor(f)), i1 = once ? Math.min(m.n - 1, i0 + 1) : (i0 + 1) % m.n, t = f - i0, q = m.q, a = i0 * NJ * 4, b = i1 * NJ * 4;
  for (let j = 0; j < NJ * 4; j += 4) {
    // (part 1: the trunk, the head and the arms; part 2: the hips and the legs under them)
    if (part && (part === 1) !== (j >= 4 && j < 36)) continue;
    const ax = q[a + j], ay = q[a + j + 1], az = q[a + j + 2], aw = q[a + j + 3];
    let bx = q[b + j], by = q[b + j + 1], bz = q[b + j + 2], bw = q[b + j + 3];
    if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
    const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t, v = aw + (bw - aw) * t;
    const s = out[j] * x + out[j + 1] * y + out[j + 2] * z + out[j + 3] * v < 0 ? -w : w;
    out[j] += x * s; out[j + 1] += y * s; out[j + 2] += z * s; out[j + 3] += v * s;
  }
  if (part !== 1) for (let k = 0; k < 3; k++) hip[k] += (m.hip[i0 * 3 + k] + (m.hip[i1 * 3 + k] - m.hip[i0 * 3 + k]) * t) * w * (k === 1 ? ky : kxz);
}
/** How far the hips of a capture are off their rest, `sec` seconds into it, along one axis (0: x, 1: y, 2: z). */
function hipAt(m: Move, sec: number, k: number): number {
  const f = clamp(sec / m.dur, 0, 1) * (m.n - 1), i = Math.min(m.n - 2, Math.floor(f)), t = f - i;
  return m.hip[i * 3 + k] + (m.hip[i * 3 + 3 + k] - m.hip[i * 3 + k]) * t;
}

/** Fetch a hero's rigged model and the motion captured for it. */
export async function loadHero(aniso: number, id = 'mira'): Promise<void> {
  KIND = HEROES[id] ?? HEROES.mira;
  type Raw = { n: number; dur: number; speed: number; q: number[]; hip: number[] };
  const [gltf, meta, moves] = await Promise.all([
    fetchAsset('hero', KIND.id + '.glb', (url) => new GLTFLoader().loadAsync(url)), fetch(BASE + KIND.id + '.json').then((r) => r.json() as Promise<KnightMeta>),
    fetch(BASE + KIND.id + '-moves.json').then((r) => r.json() as Promise<{ clips: Record<string, Raw> }>),
  ]);
  MODEL = gltf.scene; META = meta;
  MOVES = {};
  for (const k in moves.clips) { const c = moves.clips[k]; MOVES[k] = { n: c.n, dur: c.dur, speed: c.speed, q: new Float32Array(c.q), hip: new Float32Array(c.hip) }; }
  for (const k of ['idle', 'walk', 'run', 'sprint', 'walkb', 'walkl', 'walkr', 'runb', 'runl', 'runr', 'roll', 'backstep', 'guard', 'hit_big', 'stunned', 'getup', 'death_back', 'death_fly']) if (!MOVES[k]) throw new Error('the hero has no captured ' + k);
  MODEL.traverse((o) => {
    const me = o as SkinnedMesh;
    if (!me.isMesh) return;
    me.castShadow = me.receiveShadow = true; me.frustumCulled = false;
    const m = me.material as MeshStandardMaterial;
    m.metalness = KIND.metal; m.envMapIntensity = 0.5;
    // a made model's cloth is a sheet with one face, and its plates do not all meet: seen from the other side they were
    // not there, and the snow behind showed through the body in slits. Both faces are drawn (its shadow as before).
    m.side = DoubleSide; m.shadowSide = BackSide;
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.emissiveMap] as (Texture | null)[]) if (t && !(t as { isCompressedTexture?: boolean }).isCompressedTexture) { t.anisotropy = aniso; t.needsUpdate = true; }
    compressMaps(renderer, m);
    if (m.emissiveMap) { m.emissive.setRGB(1, 1, 1); m.emissiveIntensity = 3; }
    // out in the rain like everything else: wet, and edged with the storm's light
    if (!m.userData.patches) patch(m, BODY, formPatch);
  });
}

/** a captured cast's blade, when the spell does not say: out of the fist, a little forward of square to the forearm */
const MOCAP_BLADE = 0.2;
const _v1 = new Vector3(), _v2 = new Vector3(), _q1 = new Quaternion(), _q0 = new Quaternion();
const _S = new Vector3(), _T = new Vector3(), _d = new Vector3(), _n = new Vector3(), _u = new Vector3(), _f = new Vector3(), _rA = new Vector3();
const _xL = new Vector3(), _yL = new Vector3(), _zL = new Vector3(), _xW = new Vector3(), _yW = new Vector3(), _zW = new Vector3();
const _mW = new Matrix4(), _mL = new Matrix4(), _qW = new Quaternion(), _qP = new Quaternion();
const _e = new Euler(), _qX = new Quaternion(), _qB = new Quaternion(), _qG = new Quaternion(), _ax = new Vector3();
const HILT = new Vector3(0, 0, 1);
const REST = toPose(GUARD);
/** A jump: the speed it leaves the ground at (m/s) and what brings it back (m/s2): a little over a metre up, 0.7 s in the air. */
const JUMP_V = 7.5, GRAV = 21.5;
/** The captures the blows are cut from (clips.ts). Both hands are on the hilt in each. */
const BLOW_CAP: Mocap[] = BLOW.map((b) => ({ move: b.move, at: (t: number) => blowAt(b, t), fade: 0.1, two: true }));
/**
 * Soulslike play: the roll, the step back, and the guard (the great sword held across the body in both hands, over
 * legs that go on walking). The roll's and the step's clock is the hero's own `st`, kept in the capture's seconds.
 */
const ROLL_CAP: Mocap = { move: 'roll', at: (t) => ROLL.c0 + t, fade: 0.07 };
const BACK_CAP: Mocap = { move: 'backstep', at: (t) => BACK.c0 + t, fade: 0.07 };
const GUARD_CAP: Mocap = { move: 'guard', loop: true, at: () => uTime.value, fade: 0.12, two: true, upper: true, blade: () => 1.05 };
/** Struck hard: the stagger, the fall onto the back, the getting up, and the two ways of dying. */
const STAGGER_CAP: Mocap = { move: STAGGER.move, at: (t) => STAGGER.c0 + t, fade: 0.06 };
const FALL_CAP: Mocap = { move: FALL.move, at: (t) => FALL.c0 + t, fade: 0.08 };
const GETUP_CAP: Mocap = { move: GETUP.move, at: (t) => GETUP.c0 + t, fade: 0.25 };
const DEAD_BACK: Mocap = { move: 'death_back', at: (t) => DEATH.back + t, fade: 0.1 };
const DEAD_FLY: Mocap = { move: 'death_fly', at: (t) => DEATH.fly + t, fade: 0.1 };
/** What a step of soulslike play asks of the legs: a speed over the ground (x, z) and how hard it is taken up. */
const _go = [0, 0, 14];
/** Where on the hilt the off hand closes (the blade's own frame: z runs along it, the sword hand is at 0), and where in a hand its palm is. */
const GRIP_Z = -0.125, PALM = new Vector3(0, -0.06, 0.02);
/** A hilt's radius, for fingers to close round (m), and how far closed a hand is that holds one (0: open, 1: a fist). */
const HILT_R = 0.044, HOLD = 0.6;
/** How much of the captured stride's arm swing the sword arm takes, and the most a wrist turns toward a blade's line (radians, at 45 degrees off it). */
const SWING = 0.5, WRIST = 0.55;
/** The stretch of blade that leaves a trail: from just past the guard to the tip. */
const EDGE0 = 0.36, EDGE1 = 1.28;
/** Rain thrown off a swung blade is this colour (the storm's key on water), not the blade's. */
const WET = [0.5, 0.62, 0.86] as const;
// how closely each channel keeps to a clip: the head and the free arm trail the body a little, which is most of what
// makes a keyed move look carried through rather than set
const RATE = new Float32Array(NCH).fill(1);
RATE[C.headX] = RATE[C.headY] = 0.45; RATE[C.aLx] = RATE[C.aLy] = RATE[C.aLz] = 0.7; RATE[C.fLx] = RATE[C.hLx] = 0.6; RATE[C.blX] = RATE[C.blY] = 0.85;

export class Hero {
  x = 0; z = 0; y = 0; yaw = 0; vx = 0; vz = 0; r = 0.38;
  okX?: number; okZ?: number;
  state: 'free' | 'attack' | 'jump' | 'cast' | 'hurt' | 'roll' | 'backstep' | 'stagger' | 'down' | 'getup' | 'dead' = 'free';
  /**
   * Soulslike play (a place may ask for it: Level.souls): a roll, a step back, a sprint, a guard, a light and a heavy
   * blow, someone the eye is locked on to (SOULS), and health to lose: a hard blow staggers, a great one throws the
   * knight down, and the last one kills. Of spells, only those the place names (Level.spells), cast for their own wait.
   */
  souls = false;
  /** what the knight has left to take, out of `hpMax` (soulslike play only: elsewhere nothing is ever taken from it) */
  hp = SOULS.health; readonly hpMax = SOULS.health;
  /** the blow last offered went through where the knight was (a roll, a body already down): it landed on nothing */
  missed = false;
  /** seconds since a blow last landed; seconds since the knight died (0 while alive) */
  sore = 99; deadFor = 0;
  /** the speed a hard blow sent the knight off at (m/s, x and z: soon spent); how they are dying */
  private px = 0; private pz = 0; private deathCap: Mocap = DEAD_BACK;
  /** who the eye and the blade are held on, or null */
  lock: LockMark | null = null;
  /** the guard is up; running flat out; someone near means harm (a sprint costs nothing until then) */
  guard = false; sprint = false; fight = false;
  /** seconds for which the camera is still to come round behind the hero (the lock asked for with no one to hold) */
  behind = 0;
  /** seconds since each button was pressed; seconds the dodge button has been down */
  private press = { atk: 9, heavy: 9, roll: 9, jump: 9 }; private rollHeld = 0;
  /** the roll under way is one for certain (not the start of a sprint) */
  private decided = true;
  /** a heavy blow is being held drawn back, and for how long it has been; how hard the blow now swung is (1: as it comes) */
  private charging = false; private charge = 0; private power = 1;
  /** seconds for which nothing lands (a roll); seconds since the last roll, and since the last sprint */
  private iframes = 0; private sinceRoll = 9; private sinceSprint = 9;
  /** the way a blow is to face; the speed a dodge was begun at (kept until it is known to be a roll) */
  private aimAt = 0; private carry = 0;
  /** soulslike: a spell asked for (remembered as a press is), how long ago, and where it was meant */
  private castWant = ''; private castAge = 9; private castAim = 0; private castTx = 0; private castTz = 0;
  st = 0; atk = 0; queued = false; comboT = 0;
  /** off the ground by a jump (whatever else is being done meanwhile), and how fast it is rising */
  air = false; vy = 0;
  /** this swing has reached its blow */
  struck = false;
  /** the spell being cast, the next of its beats, and what it is aimed at */
  ab: Ability | null = null; beat = 0; aimYaw = 0; tx = 0; tz = 0;
  /** seconds until each spell can be cast again, by the spell's id */
  cd: Record<string, number> = {};
  readonly kind = KIND;
  /** Set by a spell while it is cast (Ability.tick); each eases back by itself afterwards. Metres off the ground: */
  lift = 0;
  /** the whole body turned about its hips: a somersault (forward positive), a barrel roll, a pirouette (added to the yaw) */
  pitch = 0; roll = 0; spin = 0;
  /** not seen (stepped out of the world) */
  hide = false;
  /** not in the world yet: a cutscene has still to bring them (nothing of them is drawn, shades the ground or can be struck) */
  absent = false;
  /** cannot be hit */
  safe = false;
  /** the camera pulls back by this factor (1: as the player set it) */
  zoom = 1;
  /** while set, the camera keeps to this place instead of the hero (a spell that steps about a fight) */
  camAt: { x: number; z: number } | null = null;
  /** how far a captured cast has taken the body over (0..1) */
  private mw = 0;
  /** extra light in the blade, set by spells; dies away by itself */
  flare = 0;
  /** seconds the Aegis has yet to stand, and the film itself */
  aegis = 0; aegisFx: Fx | null = null;
  ph = 0; move = 0; run = 0; lastStep = 0; speedNow = 0;
  /** how far the gait has gone over to a sprint (0..1), and to stepping backward, to the left and to the right (held on someone) */
  private spr = 0; private dB = 0; private dL = 0; private dR = 0;
  /** how far a keyed move has taken the body over from the captured gait (0..1) */
  private cw = 0; private idleT = R(0, 9);
  private mq = new Float32Array(NJ * 4); private mh = new Float32Array(3); private jb: Object3D[] = [];
  root = new Group();
  /** turns the body about its hips (pitch, roll) */
  private pivot = new Group();
  private b: Record<string, Object3D> = {};
  private hipY = 0;
  /** the pose asked for this frame, the pose the body is in, and the pose it had when the current clip began */
  private tgt = new Float32Array(NCH); private cur = toPose(GUARD); private from = new Float32Array(NCH);
  private clip: Clip | null = null;
  private capMove: Move | null = null; private capU = 0; private capXZ = 0; private capY = 1; private capBlade = MOCAP_BLADE;
  /** the capture of a sequence now playing, how far it has faded in, and the one it took over from */
  private capCue: Mocap | null = null; private capIn = 1; private capFade = 0.14;
  private wasMove: Move | null = null; private wasU = 0; private wasXZ = 0; private wasY = 1; private capOnce = true; private wasOnce = true; private capOwn = false;
  /** the capture has the trunk and the arms only (Mocap.upper), and so had the one before it */
  private capUpper = false; private wasUpper = false;
  /** how far the off hand has closed on the hilt (0..1) */
  private two = 0;
  private trail = new Trail(); private edge = new Vector3(); private edgeSet = false; private bit = false;
  /** fingers and cloth, where the rig has them; where a hilt lies in each hand; and the free hand as it is now: curl, fan, thumb */
  private hands: Hands | null = null; private cloth: Cloth | null = null;
  private palmL = PALM; private hold: Quaternion | null = null;
  private fc = 0.3; private ff = 0.6; private ft = 0.4; private lx = 0; private lz = 0;
  /** the line the blade is carried on when nothing is keyed: its pitch below level, and its turn out to the side */
  private carryX = 0.62; private carryY = CARRY.blY!;
  private bladeLight: LightSrc;
  private fill: LightSrc;

  constructor() {
    if (!MODEL || !META) throw new Error('the knight has not been loaded');
    const J = META.joints, b = this.b;
    this.pivot.rotation.order = 'YXZ'; this.pivot.position.y = J.hips[1]; MODEL.position.y = -J.hips[1];
    this.pivot.add(MODEL); this.root.add(this.pivot);
    scene.add(this.root);
    MODEL.traverse((o) => { if ((o as Bone).isBone) { b[o.name] = o; if (import.meta.env.DEV && Math.abs(o.quaternion.w) < 0.999) console.warn('[hero] joint not axis-aligned at rest:', o.name); } });
    for (const n of ['hips', 'torso', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'legL', 'shinL', 'footL', 'legR', 'shinR', 'footR']) if (!b[n]) throw new Error('the knight has no joint ' + n);
    for (const n of ['armL', 'armR', 'torso', 'head', 'hips']) b[n].rotation.order = 'YXZ';
    // a leg leans out sideways as a whole, knee and all: its sideways turn comes last
    b.legL.rotation.order = b.legR.rotation.order = 'ZXY';
    this.hipY = b.hips.position.y; this.jb = JOINTS.map((n) => b[n]);
    // the blade rides in the sword hand, grip at the palm
    const blade = new Group(); blade.name = 'blade'; blade.rotation.order = 'YXZ'; blade.position.set(0, -0.06, 0.02);
    const slim = KIND.slim ?? 1; let mount: Object3D = b.handR;
    if (META.fingers) {
      // a hand with fingers holds the hilt where a closed hand would: in the crook of the fingers, across the palm
      const hands = this.hands = new Hands(b, META), g = hands.grip(1, HILT_R * slim);
      mount = new Group(); mount.position.copy(g.at); mount.quaternion.copy(g.q); b.handR.add(mount); blade.position.set(0, 0, 0);
      this.hold = g.q; this.palmL = hands.grip(0, HILT_R * slim).at;
    }
    if (META.cloth) this.cloth = new Cloth(b, { joints: J, cloth: META.cloth });
    for (const part of ASSETS[KIND.blade].parts) if (!(part.mat.userData.patches as Array<{ key: string }> | undefined)?.some((q) => q.key === 'sheen')) patch(part.mat, sheenPatch, formPatch);
    // (the blade stands in the key's light and not in its own: SELF_LAYER)
    const sword = instance(KIND.blade, 0, 0, 0, 0, slim, slim, 1); sword.traverse((o) => { o.castShadow = true; o.layers.set(SELF_LAYER); });
    blade.add(sword); mount.add(blade); b.blade = blade;
    this.bladeLight = Lights.add(0, 1, 0, KIND.glow[0], KIND.glow[1] * 1.06, KIND.glow[2] * 1.25, 3.4, 5.5, 0.14);
    // it is the brightest thing near the knight, so it is the light that throws shadows: the knight's own away from
    // the blade, and that of whatever comes within its reach (where no showpiece has a better claim: see Lights)
    this.bladeLight.prio = 40; this.bladeLight.glow = 1.6; this.bladeLight.key = true;
    // a cool fill from the viewer's side (the storm's key is ahead of the eye, and would leave the knight's back black)
    this.fill = Lights.add(0, 2, 0, 0.62, 0.76, 1, 4.2, 5, 0); this.fill.prio = 40; this.fill.glow = 0.01;
  }
  get reach(): number { return 1.85; }
  place(x: number, z: number, yaw = 0, y = 0): void {
    this.x = x; this.z = z; this.y = y; this.yaw = yaw; this.vx = this.vz = 0; this.okX = x; this.okZ = z;
    this.root.position.set(x, y, z); this.root.rotation.y = yaw; this.root.updateMatrixWorld(true);
    this.cloth?.reset();
  }
  // ---------------------------------------------------------------- actions
  private play(c: Clip): void { this.clip = c; this.from.set(this.cur); }
  private nav: NavField | null = null;
  /** Height of the ground at a spot. */
  groundAt(x: number, z: number): number { return this.nav && this.nav.isGround(x, z) ? this.nav.height(x, z) : this.y; }
  /** The ground's height at a spot, or null where there is none to stand on. */
  floorAt(x: number, z: number): number | null { return this.nav && this.nav.isGround(x, z) ? this.nav.height(x, z) : null; }
  /** A point given in a joint's own frame, in the world. Joints: the rig's, and 'blade' (z runs along it). */
  at(joint: string, out: Vector3, x = 0, y = 0, z = 0): Vector3 { return this.b[joint].localToWorld(out.set(x, y, z)); }
  private startAttack(aim: number | null, blow = -1): void {
    if (blow >= 0) this.atk = blow; else if (this.air) this.atk = AIR_BLOW; else if (this.comboT <= 0 || this.atk >= 2) this.atk = 0; else this.atk++;
    this.state = 'attack'; this.st = 0; this.queued = false; this.struck = false; this.bit = false; this.clip = null;
    if (aim !== null) this.yaw = aim;
    this.trail.clear(); this.edgeSet = false;
    Sound.at(BLOW[this.atk].heavy ? 'swing3' : this.atk ? 'swing2' : 'swing1', this.x, this.z, 1, R(0.94, 1.08));
  }
  /** A blow is done with: back to the feet, or to the rest of the way down. */
  private endAttack(): void { this.st = 0; if (this.air) { this.state = 'jump'; this.play(CLIPS.fall); } else this.state = 'free'; }
  private startJump(): void {
    this.state = 'jump'; this.st = 0; this.air = true; this.vy = JUMP_V; this.play(CLIPS.jump); this.comboT = 0;
    Sound.at('step', this.x, this.z, 0.6, R(1.15, 1.3));
    this.splash(this.x, this.z, 0.5);
  }
  /** Back on the ground. */
  private land(): void {
    const v = -this.vy;
    this.air = false; this.lift = 0; this.vy = 0;
    if (this.state === 'jump') { this.state = 'free'; this.st = 0; this.play(CLIPS.land); }
    Sound.at('step', this.x, this.z, 0.9, R(0.72, 0.84));
    this.splash(this.x, this.z, 0.6 + v * 0.07); SHAKE.add(0.012 * v);
  }
  /** Standing water thrown up from a spot, and the wet dust under it. */
  private splash(x: number, z: number, w: number): void { FX.splash(x, this.groundAt(x, z), z, w); }
  /** Move the hero outright to a spot, if there is ground to stand on there. */
  warp(x: number, z: number): boolean {
    const nav = this.nav;
    if (!nav || !nav.isGround(x, z) || !nav.free(x, z, this.r)) return false;
    this.x = x; this.z = z; this.okX = x; this.okZ = z; this.y = nav.height(x, z); this.vx = this.vz = 0;
    return true;
  }
  /** Seconds until a spell can be cast again (0: ready). */
  cdOf(id: string): number { return Math.max(0, this.cd[id] ?? 0); }
  private endCast(cut: boolean): void {
    const ab = this.ab;
    this.state = 'free'; this.st = 0; this.clip = null; this.ab = null;
    if (ab?.end) ab.end(this, cut);
  }
  private startCast(id: string | undefined, I: HeroIntent): boolean {
    const ab = id ? ABILITIES[id] : undefined;
    if (!ab || (this.cd[ab.id] ?? 0) > 0) return false;
    const ml = Math.hypot(I.mx, I.mz);
    this.aimYaw = I.aim !== null ? I.aim : ml > 0.05 ? Math.atan2(I.mx, I.mz) : this.yaw;
    if (I.aim !== null) { this.tx = I.tx; this.tz = I.tz; } else { this.tx = this.x + Math.sin(this.aimYaw) * 6; this.tz = this.z + Math.cos(this.aimYaw) * 6; }
    this.state = 'cast'; this.st = 0; this.ab = ab; this.beat = 0; this.cd[ab.id] = ab.cd; this.comboT = 0;
    if (ab.clip) this.play(ab.clip); else this.clip = null;
    if (ab.start) ab.start(this);
    return true;
  }
  /** While the Aegis stands, how far out nothing can come. */
  get ward(): number { return this.aegis > 0 ? 1.85 : 0; }
  /** Where the knight's legs are, for whatever they wade through: each ankle, each knee and the hips (x, y, z of each); nothing while the knight is not there. */
  legs(out: number[]): void {
    out.length = 0;
    if (this.hide || this.absent) return;
    for (const n of ['footL', 'footR', 'shinL', 'shinR', 'hips']) { const e = this.b[n].matrixWorld.elements; out.push(e[12], e[13], e[14]); }
  }
  /** What the knight keeps off the ground: each foot, and the body over them. */
  shade(): void {
    if (this.hide || this.absent) return;
    const l = this.b.footL.matrixWorld.elements, r = this.b.footR.matrixWorld.elements, c = this.b.hips.matrixWorld.elements;
    // (a knight still being made keeps off the ground only what there is of them yet)
    const made = uForm.value.x, feet = Math.min(1, made * 5), body = Math.min(1, Math.max(0, (made - 0.3) / 0.3));
    if (feet > 0.05) { Contact.put(l[12], l[13] + 0.06, l[14], 0.26 * feet); Contact.put(r[12], r[13] + 0.06, r[14], 0.26 * feet); }
    if (body > 0.05) Contact.put(c[12], c[13] - 0.22, c[14], 0.6 * body);
  }
  /** On the ground and not getting any deader: thrown down, getting up, or dead. */
  get laid(): boolean { return this.state === 'down' || this.state === 'getup' || this.state === 'dead'; }
  get dead(): boolean { return this.state === 'dead'; }
  /**
   * Struck by something travelling (dx, dz). False if the blow was turned (the Aegis, a guard). `down`: it is one that
   * throws whoever it lands on off their feet, whatever its harm. `missed` says afterwards whether it met anyone at all.
   */
  hurt(dmg: number, dx: number, dz: number, down = false): boolean {
    this.missed = false;
    if (this.aegis > 0) { aegisStruck(this, dx, dz); return false; }
    if (this.safe || this.hide || this.absent || this.lift > 0.7 || this.laid) { this.missed = true; return true; }   // not there to be hit
    const souls = this.souls, flung = souls && (down || dmg >= SOULS.down);
    if (souls && this.guard && -(dx * Math.sin(this.yaw) + dz * Math.cos(this.yaw)) > Math.cos(SOULS.guardArc)) {
      // met on the flat of the blade: it rings, he is driven back a little, and a little of it comes through all the same
      // (never the last of him: nobody dies behind a guard)
      const gx = this.x + Math.sin(this.yaw) * 0.55, gy = this.y + 1.25, gz = this.z + Math.cos(this.yaw) * 0.55, w = clamp(dmg / 20, 0.3, 1.5);
      this.vx += dx * (1.6 + 1.6 * w); this.vz += dz * (1.6 + 1.6 * w); this.flare = 2 + 2 * w;
      Sound.at('aegis_hit', this.x, this.z, 0.8, R(1.25, 1.4)); Clock.hitstop(0.03 + 0.03 * w); SHAKE.add(0.02 * w);
      FX.sparks(gx, gy, gz, -dx * 0.6, 0.4, -dz * 0.6, 10 + 14 * w, 8, 0.7, this.y, 1);
      VFX.flash(gx, gy, gz, 1, 0.8, 0.55, 3 + 4 * w, 2.6, 0.12, { pow: 1.6, glow: 0.6 });
      this.hp = Math.max(Math.min(this.hp, 1), this.hp - dmg * SOULS.chip * (flung ? 2.5 : 1)); this.sore = 0;
      // (a blow that throws people down is not turned by a blade held across the body: it beats the guard aside, and
      // he is left staggering, which is still better than lying down)
      if (!flung) return false;
      this.iframes = Math.max(this.iframes, SOULS.mercy); this.reel('stagger', dx, dz);
      return true;
    }
    // how hard: a spinneret's nip is 9, a tenter's lunge 20
    const w = clamp(dmg / 20, 0.3, 1.5), kick = 3.6 + 3.4 * w, cx = this.x - dx * 0.32, cy = this.y + this.lift + 1.15, cz = this.z - dz * 0.32;
    this.vx += dx * kick; this.vz += dz * kick; this.flare = 3 + 3 * w;
    Sound.at('hero_hurt', this.x, this.z, 1, R(0.94, 1.06)); VFX.punch(dx, dz, 3.4 + 4.2 * w); Clock.hitstop(0.045 + 0.05 * w);
    // plate takes it: sparks off the armour the way the blow was going and a few back off its face, the flash of it,
    // and the ground under his heels as he is driven back
    FX.sparks(cx, cy, cz, dx * 0.75, 0.25, dz * 0.75, 14 + 22 * w, 10, 0.6, this.y, 1.1);
    FX.sparks(cx, cy, cz, -dx * 0.5, 0.5, -dz * 0.5, 5 + 7 * w, 6, 0.9, this.y, 0.8);
    VFX.flare(cx, cy, cz, 1.5 + 1.1 * w, 1, 0.8, 0.6, 0.11, -dz, dx, 1);
    VFX.flash(cx, cy, cz, 1, 0.72, 0.45, 5 + 7 * w, 3.6, 0.15, { pow: 1.6, glow: 0.7 });
    FX.dust(this.x + dx * 0.15, this.y, this.z + dz * 0.15, 0.35 + 0.75 * w, dx, dz);
    GRADEU.uHurt.value = Math.max(GRADEU.uHurt.value, 0.45 + 0.4 * w);
    if (souls) {
      this.hp = Math.max(0, this.hp - dmg); this.sore = 0; this.iframes = Math.max(this.iframes, SOULS.mercy);
      // (the plate meeting the floor is heard when the captured body does: the hips are down that long after the blow)
      if (this.hp <= 0) {
        this.deathCap = flung ? DEAD_FLY : DEAD_BACK; this.reel('dead', dx, dz); this.deadFor = 1e-4;
        Sound.at('hero_hurt', this.x, this.z, 1, R(0.62, 0.7)); Sound.at('plate_fall', this.x, this.z, 1, R(0.84, 0.9), flung ? 0.8 : 0.62);
        return true;
      }
      if (flung) { this.reel('down', dx, dz); SHAKE.add(0.05); Sound.at('plate_fall', this.x, this.z, 1, R(0.95, 1.05), (0.88 - FALL.c0) / FALL.speed); return true; }
      if (dmg >= SOULS.stagger) { this.reel('stagger', dx, dz); return true; }
    }
    // a lesser blow does not break a swing or a cast: only a knight caught standing gives with it
    if (this.state === 'free') { this.state = 'hurt'; this.st = 0; this.play(CLIPS.flinch); }
    return true;
  }
  /** A hard blow takes the knight over, whatever they were doing: staggered, thrown down, or killed. They are turned to face where it came from, and go back from it. */
  private reel(to: 'stagger' | 'down' | 'dead', dx: number, dz: number): void {
    const ab = this.ab, push = to === 'stagger' ? STAGGER.push : to === 'down' ? FALL.push : DEATH.push;
    if (this.state === 'cast' && ab) { this.ab = null; if (ab.end) ab.end(this, true); }
    this.state = to; this.st = 0; this.clip = null; this.guard = this.sprint = this.charging = false; this.comboT = 0;
    if (to === 'dead') this.lock = null;
    this.aimAt = Math.atan2(-dx, -dz); this.px = dx * push; this.pz = dz * push; this.vx = this.vz = 0;
    this.trail.clear(); this.edgeSet = false;
  }
  /** Whole again where they lie, and getting up from there (the place decides when): the fight goes on where it was. */
  raise(): void {
    this.hp = this.hpMax; this.state = 'getup'; this.st = 0; this.clip = null; this.deadFor = 0; this.sore = 99; this.px = this.pz = 0; this.vx = this.vz = 0;
    Sound.at('plate_rise', this.x, this.z, 1, R(0.95, 1.05), 0.1);
  }
  /** Nothing can hurt them for this long from now (s). */
  spare(secs: number): void { this.iframes = Math.max(this.iframes, secs); }
  /** Where a joint of the knight is in the world (hips, chest, head, a foot...); false if they have no such joint. */
  joint(name: string, out: Vector3): boolean { const j = this.b[name]; if (!j) return false; j.getWorldPosition(out); return true; }
  /** Alive again and whole, standing at a spot (the place decides where, and when). */
  revive(x: number, z: number, yaw: number): void {
    this.hp = this.hpMax; this.state = 'free'; this.st = 0; this.clip = null; this.deadFor = 0; this.sore = 99; this.iframes = 1; this.px = this.pz = 0;
    this.air = false; this.lift = 0; this.vy = 0; this.lock = null; this.mw = 0; this.capCue = null;
    this.place(x, z, yaw, this.nav && this.nav.isGround(x, z) ? this.nav.height(x, z) : this.y);
  }
  // ---------------------------------------------------------------- soulslike play
  /** Whoever stands nearest the way (wx, wz) from the hero, within `reach` metres and `cone` of it (cosine). */
  private nearest(wx: number, wz: number, reach: number, cone: number): LockMark | null {
    let best: LockMark | null = null, score = Infinity;
    for (const f of Foes.list as readonly LockMark[]) {
      if (!f.alive || !f.awake) continue;
      const dx = f.x - this.x, dz = f.z - this.z, d = Math.hypot(dx, dz), gap = Math.max(0.01, d - f.r);
      if (gap > reach || Math.abs(f.y - this.y) > 6) continue;
      const along = d > 0.01 ? (dx * wx + dz * wz) / d : 1;
      if (along < cone && d > f.r + 1.2) continue;
      const sc = gap * (2.2 - along);
      if (sc < score) { score = sc; best = f; }
    }
    return best;
  }
  /** The lock: let go if it is held; else taken on whoever the eye is nearest to; with no one there, the eye comes round behind. */
  private toggleLock(): void {
    if (this.lock) { this.lock = null; return; }
    const fl = Math.hypot(CAM.fwd.x, CAM.fwd.z) || 1;
    this.lock = this.nearest(CAM.fwd.x / fl, CAM.fwd.z / fl, SOULS.lockAt, 0.5);
    if (!this.lock) this.behind = 0.35;
  }
  /** Begin whatever was asked for most recently among what this moment allows. `keep`: how long ago a press may be. */
  /** Soulslike: the spell last asked for, if it was asked for within `keep` seconds and is ready: at whoever the lock is on, else where it was meant. */
  private soulsCast(I: HeroIntent, keep = SOULS.buffer): boolean {
    if (!this.castWant || this.castAge > keep) return false;
    const L = this.lock, aim = L ? Math.atan2(L.x - this.x, L.z - this.z) : this.castAim;
    const id = this.castWant; this.castWant = '';
    if (!this.startCast(id, { ...I, aim, tx: L ? L.x : this.castTx, tz: L ? L.z : this.castTz })) return false;
    this.guard = this.sprint = this.charging = false; this.iframes = 0;
    return true;
  }
  private act(I: HeroIntent, roll: boolean, blow: boolean, jump: boolean, keep = SOULS.buffer): boolean {
    const P = this.press;
    let best = '', age = keep;
    if (roll && P.roll < age) { best = 'roll'; age = P.roll; }
    if (blow && P.atk < age) { best = 'atk'; age = P.atk; }
    if (blow && P.heavy < age) { best = 'heavy'; age = P.heavy; }
    // (a jump is never kept longer than a third of a second: a double tap is one jump, not two)
    if (jump && !this.air && P.jump < Math.min(age, SOULS.buffer)) best = 'jump';
    if (!best) return false;
    if (best === 'jump') { P.jump = 9; this.guard = this.sprint = false; this.startJump(); return true; }
    if (best === 'roll') return this.startDodge(I);
    P.atk = P.heavy = 9;
    this.startBlow(best === 'heavy', I);
    return true;
  }
  /** A light or a heavy blow, by where it comes out of: the air, a sprint, a roll, or the last blow of a chain. */
  private startBlow(heavy: boolean, I: HeroIntent): void {
    const fast = this.sprint || this.sinceSprint < 0.25, L = this.lock, ml = Math.hypot(I.mx, I.mz);
    // light blows go down and back across, over and over; the heavy one is the great round cut the two lead into; out
    // of a sprint the heavy blow is the leap, and a light one the level cut the run already has the turn for
    const blow = this.air || (heavy && fast) ? AIR_BLOW : heavy ? 2 : fast || this.sinceRoll < 0.12 ? 1 : this.comboT > 0 && this.atk === 0 ? 1 : 0;
    // where it goes: at whoever the lock is on; else the way the stick is pushed, drawn on to someone who stands near that line
    let aim = ml > 0.12 ? Math.atan2(I.mx, I.mz) : this.yaw;
    if (L) aim = Math.atan2(L.x - this.x, L.z - this.z);
    else { const f = this.nearest(Math.sin(aim), Math.cos(aim), 4.5, 0.73); if (f) aim = Math.atan2(f.x - this.x, f.z - this.z); }
    this.guard = this.sprint = false; this.aimAt = aim;
    this.charging = heavy && blow === 2; this.charge = 0; this.power = 1;
    this.startAttack(null, blow);
  }
  /**
   * The dodge button. With a way pushed the roll starts at once, and nothing lands on it from then; whether it is a
   * roll (a tap) or the start of a sprint (still held after SOULS.tap) is settled as it goes. With no way pushed: a
   * step back.
   */
  private startDodge(I: HeroIntent): boolean {
    const ml = Math.hypot(I.mx, I.mz), held = !!I.rollHeld;
    this.press.roll = 9;
    // (an old hold is not a tap: it means "sprint", and a sprint needs no start)
    if (held && this.rollHeld >= SOULS.tap) return false;
    this.st = 0; this.clip = null; this.guard = this.sprint = false; this.comboT = 0;
    if (ml <= 0.12) {
      this.state = 'backstep'; this.iframes = BACK.safe;
      Sound.at('dash', this.x, this.z, 0.35, R(1.2, 1.35));
      return true;
    }
    this.yaw = Math.atan2(I.mx, I.mz); this.carry = Math.min(Math.hypot(this.vx, this.vz), SOULS.run);
    this.state = 'roll'; this.iframes = ROLL.safe; this.decided = !held;
    if (this.decided) this.commitRoll();
    return true;
  }
  private commitRoll(): void {
    this.decided = true;
    Sound.at('dash', this.x, this.z, 0.5, R(0.95, 1.08));
    FX.dust(this.x, this.y, this.z, 0.5, Math.sin(this.yaw), Math.cos(this.yaw));
  }
  /** Leave a roll, a step or a blow for the ground: straight into a run if a way is pushed, with some of the speed kept. */
  private afoot(carry: number, I: HeroIntent): void {
    this.state = 'free'; this.st = 0; this.clip = null; this.iframes = 0;
    if (carry > 0 && Math.hypot(I.mx, I.mz) > 0.12) { this.vx = Math.sin(this.yaw) * carry; this.vz = Math.cos(this.yaw) * carry; }
  }
  /** One step of soulslike play: what the state the hero is in lets the buttons and the stick do. Leaves the speed asked of the legs in `_go`. */
  private soulsStep(dt: number, I: HeroIntent, ml: number): void {
    const S = SOULS, P = this.press, M = MOVES!, wish = ml > 0.12, wy = wish ? Math.atan2(I.mx, I.mz) : this.yaw;
    let tvx = 0, tvz = 0, acc = 14;
    // every press is remembered for a third of a second, so one made during a recovery comes out the moment it can
    P.atk += dt; P.heavy += dt; P.roll += dt; P.jump += dt;
    if (I.attack) P.atk = 0; if (I.heavy) P.heavy = 0; if (I.roll) P.roll = 0; if (I.jump) P.jump = 0;
    this.castAge += dt;
    const asked = I.spell ?? (I.cast ? Loadout.slots[I.cast - 1] : undefined);
    if (asked) { this.castWant = asked; this.castAge = 0; this.castAim = I.aim ?? this.yaw; this.castTx = I.tx; this.castTz = I.tz; }
    this.rollHeld = I.rollHeld ? this.rollHeld + dt : 0;
    this.iframes -= dt; this.sinceRoll += dt; this.sinceSprint += dt; this.behind -= dt; this.sore += dt;
    this.px = damp(this.px, 0, 6, dt); this.pz = damp(this.pz, 0, 6, dt);
    if (this.deadFor > 0) this.deadFor += dt;
    // someone near who is up and about means harm
    let fight = false;
    for (const f of Foes.list as readonly LockMark[]) if (f.alive && f.awake && Math.hypot(f.x - this.x, f.z - this.z) < 30) { fight = true; break; }
    this.fight = fight;
    if (I.lock) this.toggleLock();
    let L = this.lock;
    if (L && (!L.alive || !L.awake || Math.hypot(L.x - this.x, L.z - this.z) > S.lockOff || !(Foes.list as readonly LockMark[]).includes(L))) L = this.lock = null;
    const toL = L ? Math.atan2(L.x - this.x, L.z - this.z) : this.yaw;
    const st = this.state;
    if (st === 'free' || st === 'hurt') {
      if (st === 'hurt') { acc = 9; if (this.st >= 0.3) { this.state = 'free'; this.st = 0; this.clip = null; } }
      else if (this.clip && (this.st >= CLIPS.land.dur || (wish && this.st > 0.09))) this.clip = null;
      if (this.state === 'free' && !this.soulsCast(I) && !this.act(I, true, true, true)) {
        const sprint = this.sprint = !!I.rollHeld && this.rollHeld >= S.tap && ml > 0.5;
        const guard = this.guard = !!I.guard && !sprint;
        if (sprint) this.sinceSprint = 0;
        const hold = !!L && !sprint;
        if (wish) {
          let sp = (guard ? S.guardWalk : sprint ? S.sprint : S.run) * Math.min(1, ml);
          // held on someone he keeps his face to them: sideways and backwards are slower than toward them
          if (hold) { const f = (Math.sin(this.yaw) * I.mx + Math.cos(this.yaw) * I.mz) / ml; sp *= f >= 0 ? lerp(S.strafe, 1, f) : lerp(S.strafe, S.back, -f); }
          tvx = (I.mx / ml) * sp; tvz = (I.mz / ml) * sp;
        }
        if (hold) this.yaw = angDamp(this.yaw, toL, 11, dt); else if (wish) this.yaw = angDamp(this.yaw, wy, guard ? 9 : 14, dt);
      }
    } else if (st === 'roll') {
      // the capture's own clock: `st` is kept in its seconds (and runs slowly while a tap may yet turn out to be a hold)
      const rate = ROLL.speed * (this.decided ? 1 : ROLL.slow), c1 = ROLL.c0 + (this.st += dt * (rate - 1)), c0 = c1 - dt * rate;
      if (!this.decided) {
        if (!I.rollHeld) this.commitRoll();
        else if (this.rollHeld >= S.tap) {
          // still held: it was the start of a sprint all along
          if (wish) { this.afoot(S.run, I); this.sprint = true; this.sinceSprint = 0; } else this.commitRoll();
        }
      }
      if (this.state === 'roll') {
        // carried by the capture's own travel, cut to the length a roll is to cover; it goes the way it was begun
        const k = ROLL.dist / (ROLL.span * (hipAt(M.roll, M.roll.dur, 2) - hipAt(M.roll, 0, 2)));
        // (until it is known to be a roll he keeps the pace he had: a sprint must not begin with a stumble)
        const v = Math.max(((hipAt(M.roll, c1, 2) - hipAt(M.roll, c0, 2)) * k) / Math.max(dt, 1e-4), this.decided ? 0 : this.carry);
        tvx = Math.sin(this.yaw) * v; tvz = Math.cos(this.yaw) * v; acc = 90;
        if (c1 >= ROLL.cancel && (this.soulsCast(I, S.queue) || this.act(I, true, true, true, S.queue))) this.sinceRoll = 0;
        else if (c1 >= ROLL.end || (c1 >= ROLL.walk && wish)) { this.sinceRoll = 0; this.afoot(3.6, I); }
      }
    } else if (st === 'backstep') {
      const c1 = BACK.c0 + (this.st += dt * (BACK.speed - 1)), c0 = c1 - dt * BACK.speed;
      const v = ((hipAt(M.backstep, c1, 2) - hipAt(M.backstep, c0, 2)) * BACK.scale) / Math.max(dt, 1e-4);
      tvx = Math.sin(this.yaw) * v; tvz = Math.cos(this.yaw) * v; acc = 90;
      if (L) this.yaw = angDamp(this.yaw, toL, 8, dt);
      if (c1 >= BACK.cancel && (this.soulsCast(I, S.queue) || this.act(I, true, true, true, S.queue))) { /* begun */ }
      else if (c1 >= BACK.end || (c1 >= BACK.walk && wish)) this.afoot(0, I);
    } else if (st === 'jump') {
      // in the air he keeps the way he was going, and can be steered a little; a blow there is the falling cut
      tvx = this.vx; tvz = this.vz; acc = 5;
      if (wish) { const sp = 4.9 * Math.min(1, ml); tvx = (I.mx / ml) * sp; tvz = (I.mz / ml) * sp; this.yaw = angDamp(this.yaw, L ? toL : wy, 9, dt); }
      this.act(I, false, true, false);
    } else if (st === 'attack') {
      const a = this.atk, B = BLOW[a], T = B.wind + B.rec;
      // a heavy blow held: it waits drawn back for as long as the button is down, and the blade gathers light for it
      if (this.charging && this.st >= B.wind * 0.42) {
        if (I.heavyHeld && this.charge < S.hold) { this.st -= dt; this.charge += dt; this.flare = Math.max(this.flare, 1.5 + 5 * (this.charge / S.hold)); }
        else { this.charging = false; this.power = 1 + S.charged * sat(this.charge / S.hold); }
      }
      const t = this.st, lunge = this.charging ? 0 : t < B.wind * 0.45 ? B.lunge * 0.3 : t < B.wind + 0.05 ? B.lunge : 0;
      if (this.air) { tvx = this.vx; tvz = this.vz; acc = 3; } else { tvx = Math.sin(this.yaw) * lunge; tvz = Math.cos(this.yaw) * lunge; acc = 26; }
      // he turns in to the blow, and goes on following whoever he is held on until just before it lands
      if (t < B.wind * 0.7) this.yaw = angDamp(this.yaw, L ? toL : this.aimAt, 18, dt);
      if (!this.struck && t >= B.wind - 0.012) {
        this.struck = true;
        const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), w = this.power;
        const landed = Foes.arc(this.x, this.y, this.z, this.yaw, B.from, B.to, this.reach * B.reach + 0.25, { dmg: B.dmg * w, harm: 'steel', push: B.push * w, blade: B.heavy ? 2 : 1 });
        if (landed) { Clock.hitstop(B.stop * w); VFX.punch(fx, fz, (B.heavy ? 6 : 3.2) * w); }
        if (B.heavy) SHAKE.add(0.05 * w);
      }
      this.comboT = 0.55;
      if (t > B.wind + B.rec * 0.34) {
        // a spell first, then the next blow of the chain; then, a little later, a roll or a jump out of the recovery; then the legs
        if (!this.air && this.soulsCast(I, S.queue)) { /* begun */ }
        else if (this.act(I, false, true, false, S.queue)) { /* begun */ }
        else if (t > B.wind + B.rec * 0.5 && !this.air && this.act(I, true, false, true, S.queue)) { /* begun */ }
        else if ((wish || I.guard) && t > B.wind + B.rec * 0.62) this.endAttack();
      }
      if (this.state === 'attack' && this.st >= T) this.endAttack();
    } else if (st === 'cast') {
      const ab = this.ab!, t = this.st, v = ab.move ? ab.move(t) : 0, turn = ab.turn ?? 22;
      tvx = Math.sin(this.yaw) * v; tvz = Math.cos(this.yaw) * v; acc = 40;
      // held on someone, the cast goes on following them until it is let go
      if (L && this.beat === 0) { this.aimYaw = toL; this.tx = L.x; this.tz = L.z; }
      if (turn > 0) this.yaw = angDamp(this.yaw, this.aimYaw, turn, dt);
      while (this.state === 'cast' && this.beat < ab.beats.length && t >= ab.beats[this.beat].t) ab.beats[this.beat++].fn(this);
      if (this.state === 'cast' && t > ab.cancel) {
        // (a roll, a blow or a jump out of it: the cast is cut, and whatever it has in the air is its own to finish)
        if (this.act(I, true, true, true, S.queue)) { this.ab = null; if (ab.end) ab.end(this, true); }
        else if (t >= ab.dur) this.endCast(false);
        else if (wish) this.endCast(true);
      }
    } else if (st === 'stagger' || st === 'down' || st === 'getup' || st === 'dead') {
      // struck hard: the capture has the body, and carries it back over the floor the way the blow went (he was turned
      // to face it as it landed); what the blow itself gave him is spent on top of that
      const D = st === 'stagger' ? STAGGER : st === 'down' ? FALL : st === 'getup' ? GETUP : null, speed = D ? D.speed : 1;
      const from = D ? D.c0 : this.deathCap === DEAD_FLY ? DEATH.fly : DEATH.back, m = M[D ? D.move : this.deathCap.move];
      const c1 = from + (this.st += dt * (speed - 1)), c0 = c1 - dt * speed;
      const v = ((hipAt(m, c1, 2) - hipAt(m, c0, 2)) * (D ? D.travel : DEATH.travel)) / Math.max(dt, 1e-4);
      tvx = Math.sin(this.yaw) * v + this.px; tvz = Math.cos(this.yaw) * v + this.pz; acc = 90;
      if (st !== 'getup') this.yaw = angDamp(this.yaw, this.aimAt, 16, dt);
      if (st === 'stagger' && c1 >= STAGGER.end) { if (!this.soulsCast(I, S.queue) && !this.act(I, true, true, true, S.queue)) this.afoot(0, I); }
      else if (st === 'down' && c1 >= FALL.end + FALL.lie * FALL.speed) { this.state = 'getup'; this.st = 0; Sound.at('plate_rise', this.x, this.z, 1, R(0.95, 1.05), 0.1); }
      else if (st === 'getup' && c1 >= GETUP.end) { this.iframes = S.graceUp; if (!this.act(I, true, false, false, S.queue)) this.afoot(0, I); }
    }
    // out of a fight, what was taken comes slowly back
    if (!fight && this.sore > S.mendAfter && this.hp > 0 && this.hp < this.hpMax) this.hp = Math.min(this.hpMax, this.hp + S.mend * dt);
    if (this.state !== 'free') { this.guard = false; if (this.state !== 'jump') this.sprint = false; }
    _go[0] = tvx; _go[1] = tvz; _go[2] = acc;
  }
  // ---------------------------------------------------------------- per-frame
  update(dt: number, I: HeroIntent, nav: NavField): void {
    this.st += dt; this.comboT -= dt; this.flare = damp(this.flare, 0, 5, dt);
    this.aegis -= dt; uSheen.value = damp(uSheen.value, this.aegis > 0 ? 1 : 0, 5, dt);
    this.nav = nav;
    for (const k in this.cd) this.cd[k] -= dt;
    const want = I.spell ?? (I.cast ? Loadout.slots[I.cast - 1] : undefined);
    let tvx = 0, tvz = 0, acc = 14;
    const ml = Math.hypot(I.mx, I.mz);
    if (this.souls) { this.soulsStep(dt, I, ml); tvx = _go[0]; tvz = _go[1]; acc = _go[2]; }
    else if (this.state === 'free') {
      // (the knees taking a landing are the one keyed move the knight is free in: they give way to the first step taken)
      if (this.clip && (this.st >= CLIPS.land.dur || (ml > 0.05 && this.st > 0.09))) this.clip = null;
      if (ml > 0.05) { const sp = 4.7 * Math.min(1, ml); tvx = (I.mx / ml) * sp; tvz = (I.mz / ml) * sp; this.yaw = angDamp(this.yaw, I.face !== null ? I.face : Math.atan2(I.mx, I.mz), 14, dt); }
      else if (I.face !== null) this.yaw = angDamp(this.yaw, I.face, 12, dt);
      if (I.jump && !this.air) this.startJump(); else if (want && this.startCast(want, I)) { /* begun */ } else if (I.attack) this.startAttack(I.aim);
    } else if (this.state === 'jump') {
      // in the air he keeps the way he was going, and can be steered a little
      tvx = this.vx; tvz = this.vz; acc = 5;
      if (ml > 0.05) { const sp = 4.9 * Math.min(1, ml); tvx = (I.mx / ml) * sp; tvz = (I.mz / ml) * sp; this.yaw = angDamp(this.yaw, I.face !== null ? I.face : Math.atan2(I.mx, I.mz), 9, dt); }
      if (want && this.startCast(want, I)) { /* begun */ } else if (I.attack) this.startAttack(I.aim);
    } else if (this.state === 'attack') {
      const a = this.atk, B = BLOW[a], T = B.wind + B.rec, t = this.st;
      // carried forward into the blow: a step as the blade is brought round, the weight of it as it lands
      const lunge = t < B.wind * 0.45 ? B.lunge * 0.3 : t < B.wind + 0.05 ? B.lunge : 0;
      if (this.air) { tvx = this.vx; tvz = this.vz; acc = 3; } else { tvx = Math.sin(this.yaw) * lunge; tvz = Math.cos(this.yaw) * lunge; acc = 26; }
      if (t < B.wind * 0.7 && I.aim !== null) this.yaw = angDamp(this.yaw, I.aim, 18, dt);
      if (!this.struck && t >= B.wind - 0.012) {
        this.struck = true;
        const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
        const landed = Foes.arc(this.x, this.y, this.z, this.yaw, B.from, B.to, this.reach * B.reach + 0.25, { dmg: B.dmg, harm: 'steel', push: B.push, blade: B.heavy ? 2 : 1 });
        if (landed) { Clock.hitstop(B.stop); VFX.punch(fx, fz, B.heavy ? 6 : 3.2); }
        if (B.heavy) SHAKE.add(0.05);
      }
      if (I.attack && t > B.wind * 0.4) this.queued = true;
      this.comboT = 0.55;
      if (t > B.wind + B.rec * 0.34) {
        if (I.jump && !this.air) this.startJump();
        else if (want && this.startCast(want, I)) { /* begun */ }
        else if (this.queued && a < 2) this.startAttack(I.aim);
        else if (ml > 0.05 && t > B.wind + B.rec * 0.62) this.endAttack();
      }
      // (`this.st`, not `t`: a queued blow that began just above has its own clock, and is not to be ended by the last one's)
      if (this.state === 'attack' && this.st >= T) { this.endAttack(); if (a >= 2) this.comboT = 0; }
    } else if (this.state === 'hurt') {
      acc = 9;
      if (this.st >= 0.3) { this.state = 'free'; this.st = 0; this.clip = null; }
    } else if (this.state === 'cast') {
      const ab = this.ab!, t = this.st, v = ab.move ? ab.move(t) : 0;
      tvx = Math.sin(this.yaw) * v; tvz = Math.cos(this.yaw) * v; acc = 40;
      const turn = ab.turn ?? 22;
      if (turn > 0) this.yaw = angDamp(this.yaw, this.aimYaw, turn, dt);
      while (this.state === 'cast' && this.beat < ab.beats.length && t >= ab.beats[this.beat].t) ab.beats[this.beat++].fn(this);
      if (t > ab.cancel) {
        if (I.jump && !this.air) { this.endCast(true); this.startJump(); }
        else if (I.attack) { this.endCast(true); this.comboT = 0; this.startAttack(I.aim); }
        else if (t >= ab.dur) this.endCast(false);
        else if (ml > 0.05) this.endCast(true);
      }
    }
    this.vx = damp(this.vx, tvx, acc, dt); this.vz = damp(this.vz, tvz, acc, dt);
    const dist = Math.hypot(this.vx, this.vz) * dt, steps = Math.max(1, Math.ceil(dist / 0.2)), ox = this.x, oz = this.z;
    for (let s = 0; s < steps; s++) { this.x += (this.vx * dt) / steps; this.z += (this.vz * dt) / steps; nav.collide(this); }
    this.speedNow = Math.hypot(this.x - ox, this.z - oz) / Math.max(dt, 1e-4);
    this.y = damp(this.y, nav.height(this.x, this.z), 22, dt);
    // a spell drives what a clip cannot (the leap, the turn in the air); out of a cast, all of that settles
    if (this.state === 'cast' && this.ab?.tick) { this.air = false; this.ab.tick(this, this.st, dt); }
    // a jump is the body's own, whatever the hands are doing: up, and down again, sooner if the key was let go
    if (this.air) {
      this.vy -= (this.vy > 0 && I.hold === false ? GRAV * 2.4 : GRAV) * dt; this.lift += this.vy * dt;
      if (this.lift <= 0 && this.vy < 0) this.land();
    }
    if (this.state !== 'cast') {
      if (!this.air) this.lift = this.lift > 0.02 ? Math.max(0, this.lift - (6 + this.lift * 9) * dt) : 0;
      this.pitch = angDamp(this.pitch, 0, 14, dt); this.roll = angDamp(this.roll, 0, 14, dt); this.spin = angDamp(this.spin, 0, 14, dt);
      this.zoom = damp(this.zoom, 1, 2.2, dt); this.hide = false; this.safe = false; this.camAt = null;
    }
    // (a roll goes through what is swung at him for its first third of a second)
    if (this.souls && (this.iframes > 0 || this.laid)) this.safe = true;
    this.animate(dt);
  }
  /**
   * Bend an arm so that its palm comes to `T` (world), as far as `w` says (0: left as it is, 1: there). Two bones and
   * the law of cosines; the elbow is kept toward `pole`. Every joint of the rig rests axis-aligned, which is what lets
   * the arm's own frame be read straight off where its forearm hangs.
   */
  private grip(arm: Object3D, fore: Object3D, hand: Object3D, T: Vector3, pole: Vector3, w: number): void {
    const a = _rA.copy(fore.position).length(), b = _v2.copy(hand.position).add(this.palmL).length();
    _rA.divideScalar(a);
    _S.setFromMatrixPosition(arm.matrixWorld);
    const len = _d.subVectors(T, _S).length(), dist = clamp(len, Math.abs(a - b) + 0.03, (a + b) * 0.992);
    _d.divideScalar(len || 1);
    const ca = clamp((a * a + dist * dist - b * b) / (2 * a * dist), -1, 1), sa = Math.sqrt(1 - ca * ca);
    _n.copy(pole).addScaledVector(_d, -pole.dot(_d));
    if (_n.lengthSq() < 1e-6) _n.set(0, -1, 0).addScaledVector(_d, _d.y);
    _n.normalize();
    // the upper arm, and from the elbow the forearm
    _u.copy(_d).multiplyScalar(ca).addScaledVector(_n, sa);
    _f.copy(_d).multiplyScalar(dist).addScaledVector(_u, -a).normalize();
    // the arm's own frame at rest (y back up the arm, x its elbow's hinge, z the way the forearm folds) and where that frame has to go
    _yL.copy(_rA).negate(); _xL.set(1, 0, 0).addScaledVector(_rA, -_rA.x).normalize(); _zL.crossVectors(_xL, _yL);
    const uf = clamp(_u.dot(_f), -1, 1);
    _yW.copy(_u).negate(); _zW.copy(_f).addScaledVector(_u, -uf).normalize(); _xW.crossVectors(_yW, _zW);
    _mW.makeBasis(_xW, _yW, _zW); _mL.makeBasis(_xL, _yL, _zL).transpose(); _mW.multiply(_mL); _qW.setFromRotationMatrix(_mW);
    arm.parent!.getWorldQuaternion(_qP).invert();
    arm.quaternion.slerp(_qP.multiply(_qW), w);
    fore.quaternion.slerp(_q0.setFromAxisAngle(_xL, -Math.acos(uf)), w);
    arm.updateMatrixWorld(true);
  }
  /** The fingers: the sword hand closed on its hilt; the free hand as what the hero is doing leaves it. */
  private fingers(dt: number): void {
    const hands = this.hands; if (!hands) return;
    const S = this.state, t = uTime.value, run = this.run, m = this.move;
    // loose at a stand, closing from the little finger; a fist as the pace picks up; thrown open by a spell or a fall
    let curl = 0.42 + 0.33 * run + 0.025 * Math.sin(t * 0.9), fan = 0.45 - 0.3 * run, thumb = 0.45 + 0.3 * run, k = 9;
    if (this.air) { curl = 0.2; fan = 1.05; thumb = 0.15; }
    if (S === 'cast') { curl = 0.07; fan = 1.25; thumb = 0.02; k = 16; }
    else if (S === 'attack') { curl = 0.72; fan = 0.1; thumb = 0.85; k = 18; }
    else if (S === 'hurt') { curl = 0.9; fan = 0; thumb = 0.95; k = 26; }
    const two = this.two;
    curl = lerp(curl, HOLD, two); fan = lerp(fan, 0.15, two); thumb = lerp(thumb, 0.95, two);
    this.fc = damp(this.fc, curl, k, dt); this.ff = damp(this.ff, fan, k, dt); this.ft = damp(this.ft, thumb, k, dt);
    // (an easy hand closes from the little finger; a fist is closed all across)
    hands.set(0, this.fc, this.ff, this.ft, 0.12 + 0.45 * (1 - run) * (1 - two) * (1 - m * 0.3));
    hands.set(1, HOLD + (S === 'attack' ? 0.05 : 0), 0.15, 0.95, 0.15);
  }
  private animate(dt: number): void {
    const b = this.b, t = uTime.value, st = this.st, S = this.state, P = this.tgt, Q = this.cur, M = MOVES!;
    const sp = S === 'free' || S === 'roll' ? Math.min(this.speedNow, this.souls ? 7.5 : 6) : 0;
    this.move = damp(this.move, sat(sp / 1.1), 10, dt); this.run = damp(this.run, sat((sp - 1.7) / 2.3), 7, dt);
    const m = this.move, run = this.run;
    // soulslike play: flat out the run becomes a sprint; held on someone he keeps his face to them, and his legs step
    // backward or to the side under him
    const spr = this.spr = damp(this.spr, this.souls ? sat((sp - 5.1) / 1.1) : 0, 7, dt);
    let tb = 0, tl = 0, tr = 0;
    if (this.lock && !this.sprint && S === 'free' && sp > 0.4) {
      const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), f = this.vx * sy + this.vz * cy, l = this.vx * cy - this.vz * sy, n = Math.hypot(f, l) || 1;
      tb = Math.max(0, -f / n) ** 2; tl = Math.max(0, l / n) ** 2; tr = Math.max(0, -l / n) ** 2;
    }
    const dB = this.dB = damp(this.dB, tb, 10, dt), dL = this.dL = damp(this.dL, tl, 10, dt), dR = this.dR = damp(this.dR, tr, 10, dt), dF = 1 - dB - dL - dR;
    // the captured gait: standing, walking and running, mixed by speed. The cycles keep one phase (0: the left foot
    // strikes, 0.5: the right), and it advances by the ground covered, so the feet hold the floor at any pace
    let stride = lerp(M.walk.speed * M.walk.dur, M.run.speed * M.run.dur * 0.86, run);
    if (spr > 0.001) stride = lerp(stride, M.sprint.speed * M.sprint.dur * 1.1, spr);
    if (dF < 0.999) stride = dF * stride + dB * lerp(-M.walkb.speed * M.walkb.dur, -M.runb.speed * M.runb.dur, run) + dL * lerp(M.walkl.speed * M.walkl.dur, M.runl.speed * M.runl.dur, run) + dR * lerp(M.walkr.speed * M.walkr.dur, M.runr.speed * M.runr.dur, run);
    this.ph += (sp * dt) / stride; this.idleT += dt;
    const ph = this.ph, mq = this.mq, mh = this.mh;
    mq.fill(0); mh.fill(0);
    // a capture takes the whole body, sword arm and all: a cast's own, a blow of the great sword, a roll; a guard
    // takes all but the legs
    const seq = S === 'cast' ? this.ab?.mocap : S === 'attack' ? BLOW_CAP[this.atk] : S === 'roll' ? ROLL_CAP : S === 'backstep' ? BACK_CAP
      : S === 'stagger' ? STAGGER_CAP : S === 'down' ? FALL_CAP : S === 'getup' ? GETUP_CAP : S === 'dead' ? this.deathCap : this.guard ? GUARD_CAP : undefined;
    let mc: Mocap | null = null;
    if (Array.isArray(seq)) { for (const c of seq) if ((c.from ?? 0) <= st) mc = c; } else if (seq) mc = seq;
    const cap = mc ? M[mc.move] : undefined;
    // (a roll that may yet turn out to be the start of a sprint only leans into it; and he is let up out of one more slowly than out of a blow)
    const mw = this.mw = cap ? Math.min(S === 'roll' && !this.decided ? Math.max(this.mw, 0.4) : 1, this.mw + dt * 11) : Math.max(0, this.mw - dt * (this.capCue === ROLL_CAP ? 4.5 : 7));
    if (cap && mc) {
      if (mc !== this.capCue) {
        // the next capture of a sequence: the one before plays on underneath while this one fades in
        if (this.capCue && this.capMove && mw > 0.5) { this.wasMove = this.capMove; this.wasU = this.capU; this.wasXZ = this.capXZ; this.wasY = this.capY; this.wasOnce = this.capOnce; this.wasUpper = this.capUpper; this.capIn = 0; this.capFade = Math.max(0.01, mc.fade ?? 0.14); } else this.capIn = 1;
        this.capCue = mc;
      }
      this.capMove = cap; this.capU = (mc.at ? mc.at(st) : st - (mc.from ?? 0)) / cap.dur; this.capXZ = mc.rootXZ ?? 0; this.capY = mc.rootY ?? 1; this.capOnce = !mc.loop; this.capBlade = mc.blade ? mc.blade(st) : MOCAP_BLADE; this.capOwn = !!mc.blade; this.capUpper = !!mc.upper;
    } else if (mw <= 0) this.capCue = null;
    if (this.capIn < 1) { this.capIn = Math.min(1, this.capIn + dt / this.capFade); if (this.wasMove) this.wasU += dt / this.wasMove.dur; }
    const on = mw > 0 && !!this.capMove, x = this.capIn * this.capIn * (3 - 2 * this.capIn), was = on && x < 1 && !!this.wasMove;
    // what is left to the gait: under a capture of the whole body nothing, under a guard the hips and the legs
    const gU = 1 - mw, gL = 1 - (on ? mw * ((this.capUpper ? 0 : was ? x : 1) + (was && !this.wasUpper ? 1 - x : 0)) : 0);
    const wI = 1 - m, wW = m * (1 - run), wR = m * run * (1 - spr), wS = m * run * spr, iu = this.idleT / M.idle.dur;
    if (gL - gU < 0.001 && dF > 0.999) { addMove(M.idle, iu, wI * gU, mq, mh); addMove(M.walk, ph, wW * gU, mq, mh); addMove(M.run, ph, wR * gU, mq, mh); addMove(M.sprint, ph, wS * gU, mq, mh); }
    else {
      addMove(M.idle, iu, wI * gU, mq, mh, false, 1, 1, 1); addMove(M.walk, ph, wW * gU, mq, mh, false, 1, 1, 1); addMove(M.run, ph, wR * gU, mq, mh, false, 1, 1, 1); addMove(M.sprint, ph, wS * gU, mq, mh, false, 1, 1, 1);
      addMove(M.idle, iu, wI * gL, mq, mh, false, 1, 1, 2); addMove(M.walk, ph, wW * dF * gL, mq, mh, false, 1, 1, 2); addMove(M.run, ph, wR * dF * gL, mq, mh, false, 1, 1, 2); addMove(M.sprint, ph, wS * dF * gL, mq, mh, false, 1, 1, 2);
      const rr = m * run * gL, ww = wW * gL;
      addMove(M.walkb, ph, ww * dB, mq, mh, false, 1, 1, 2); addMove(M.runb, ph, rr * dB, mq, mh, false, 1, 1, 2);
      addMove(M.walkl, ph, ww * dL, mq, mh, false, 1, 1, 2); addMove(M.runl, ph, rr * dL, mq, mh, false, 1, 1, 2);
      addMove(M.walkr, ph, ww * dR, mq, mh, false, 1, 1, 2); addMove(M.runr, ph, rr * dR, mq, mh, false, 1, 1, 2);
    }
    if (on) {
      if (was) addMove(this.wasMove!, this.wasU, mw * (1 - x), mq, mh, this.wasOnce, this.wasXZ, this.wasY, this.wasUpper ? 1 : 0);
      addMove(this.capMove!, this.capU, mw * x, mq, mh, this.capOnce, this.capXZ, this.capY, this.capUpper ? 1 : 0);
    }
    const stepN = Math.floor(ph * 2);
    if (stepN !== this.lastStep && m > 0.35 && S !== 'roll') {
      this.lastStep = stepN;
      Sound.at('step', this.x, this.z, 0.3 + 0.1 * run, 0.92 + R(0, 0.16));
      if (R() < 0.5) FX.puff(this.x, this.y + 0.08, this.z, 1, 0.12, 0.7, 0.35, 0.5);
    }
    let k = 18;
    if (this.clip) {
      sample(this.clip, st, this.from, P); k = 55;
      // a capture over a keyed cast: the keys still say where the blade points, unless the capture says so itself
      if (mw > 0 && this.capOwn) P[C.blX] = lerp(P[C.blX], this.capBlade, mw);
    } else {
      // nothing keyed: the body is the captured gait, all but the sword arm. That hangs easy at his side with the blade
      // low, point ahead and a little out; running, the hand comes back and the point lifts clear of the ground.
      // The blade's pitch is kept in the world, whatever the shoulders are doing above it
      P.set(REST);
      const bob = Math.sin(ph * TAU * 2 + 0.6) * m, sway = Math.sin(ph * TAU) * m;
      const hx = mq[0], hy = mq[1], hz = mq[2], hw = mq[3], hl = Math.hypot(hx, hy, hz, hw) || 1;
      _q1.set(hx / hl, hy / hl, hz / hl, hw / hl);
      const tl = Math.hypot(mq[4], mq[5], mq[6], mq[7]) || 1;
      _q1.multiply(_q0.set(mq[4] / tl, mq[5] / tl, mq[6] / tl, mq[7] / tl)); _v1.set(0, 1, 0).applyQuaternion(_q1);
      const lean = Math.atan2(_v1.z, _v1.y);
      P[C.aRx] = CARRY.aRx! + 0.22 * run + 0.07 * sway; P[C.aRz] = CARRY.aRz! + 0.05 * run;
      P[C.fRx] = CARRY.fRx! - 0.42 * run + 0.04 * bob + Math.sin(t * 1.3) * 0.012;
      this.carryX = 0.62 - 0.2 * run + 0.03 * bob; this.carryY = CARRY.blY! + 0.05 * sway;
      P[C.blX] = this.carryX - (lean + P[C.aRx] + P[C.fRx]); P[C.blY] = this.carryY;
      P[C.headY] = 0;
      if (mw > 0) { P[C.blX] = lerp(P[C.blX], this.capBlade, mw); P[C.blY] = lerp(P[C.blY], 0, mw); k = 40; }
    }
    // the head keeps to where the knight is going, whatever the shoulders do
    P[C.headY] -= 0.7 * (P[C.torY] + P[C.hipsY]);
    for (let i = 0; i < NCH; i++) Q[i] += (P[i] - Q[i]) * (1 - Math.exp(-k * RATE[i] * dt));
    const cw = this.cw = damp(this.cw, this.clip ? 1 : 0, this.clip ? 36 : 8, dt);
    // how much of the body is captured motion: all of it but what a keyed move holds, and all of it under a captured cast
    const own = Math.max(1 - cw, mw);
    b.hips.position.set(mh[0] * own, this.hipY + lerp(Q[C.hipY], mh[1], own), mh[2] * own);
    b.hips.rotation.set(Q[C.hipsX], Q[C.hipsY], 0);
    b.torso.rotation.set(Q[C.torX], Q[C.torY], Q[C.torZ]); b.head.rotation.set(Q[C.headX], Q[C.headY], 0);
    b.armL.rotation.set(Q[C.aLx], Q[C.aLy], Q[C.aLz]); b.foreL.rotation.set(Q[C.fLx], 0, 0); b.handL.rotation.set(Q[C.hLx], 0, 0);
    b.armR.rotation.set(Q[C.aRx], Q[C.aRy], Q[C.aRz]); b.foreR.rotation.set(Q[C.fRx], 0, 0); b.handR.quaternion.identity();
    b.legL.rotation.set(Q[C.lLx], 0, Q[C.lLz]); b.shinL.rotation.set(Q[C.sLx], 0, 0);
    b.legR.rotation.set(Q[C.lRx], 0, Q[C.lRz]); b.shinR.rotation.set(Q[C.sRx], 0, 0);
    // feet stay nearer level than the legs that carry them (and dead level when a clip plants them)
    b.footL.rotation.set(-(Q[C.lLx] + Q[C.sLx]) * Q[C.flat], 0, 0); b.footR.rotation.set(-(Q[C.lRx] + Q[C.sRx]) * Q[C.flat], 0, 0);
    // ...and under whatever of that is keyed, the captured gait. The sword arm has the blade to mind: it keeps its keyed
    // carry, and takes only a share of the captured swing as the pace picks up, so that it works with the stride and
    // does not hang dead beside it (its hand is given to the blade below)
    const free = (1 - cw) * (1 - mw), swing = free * m * SWING;
    if (own > 0.001) {
      const jb = this.jb;
      for (let j = 0; j < NJ; j++) {
        const arm = j >= SWORD_ARM && j < SWORD_ARM + 3, w = !arm ? own : j < SWORD_ARM + 2 ? Math.max(mw, swing) : mw;
        if (w <= 0) continue;
        const o = j * 4, l = Math.hypot(mq[o], mq[o + 1], mq[o + 2], mq[o + 3]) || 1;
        jb[j].quaternion.slerp(_q1.set(mq[o] / l, mq[o + 1] / l, mq[o + 2] / l, mq[o + 3] / l), w);
      }
    }
    this.fingers(dt);
    this.root.position.set(this.x, this.y + this.lift, this.z); this.root.rotation.y = this.yaw + this.spin;
    this.pivot.rotation.set(this.pitch, 0, this.roll); this.root.visible = !this.hide && !this.absent;
    this.root.updateMatrixWorld(true);
    // the blade. A keyed move says how it lies in the fist (blX, blY); with nothing keyed it is held to a line of its own
    // in the world, low and ahead, whatever the arm that carries it is doing. `_qX`: its turn out of the hand's frame
    const hold = this.hold;
    _qX.setFromEuler(_e.set(Q[C.blX], Q[C.blY], 0, 'YXZ'));
    if (hold) _qX.premultiply(hold).multiply(_qG.copy(hold).invert());
    if (free > 0.001) {
      this.root.getWorldQuaternion(_qB).multiply(_q0.setFromEuler(_e.set(this.carryX, this.carryY, 0, 'YXZ')));
      if (hold) _qB.multiply(_qG.copy(hold).invert());
      b.handR.getWorldQuaternion(_qW).invert();
      _qX.slerp(_qW.multiply(_qB), free);
    }
    if (hold) {
      // fingers closed on a hilt: the wrist gives what a wrist can toward where the hilt has to lie (either way up: a
      // fist holds a hilt the same turned end for end), and the hilt lies across the palm for the rest
      _v1.copy(HILT).applyQuaternion(hold); _v2.copy(_v1).applyQuaternion(_qX);
      const dot = _v1.dot(_v2); if (dot < 0) _v2.negate();
      const phi = Math.acos(Math.min(1, Math.abs(dot)));
      _ax.crossVectors(_v1, _v2);
      if (_ax.lengthSq() > 1e-8) {
        _qW.setFromAxisAngle(_ax.normalize(), WRIST * Math.sin(2 * phi));
        b.handR.quaternion.multiply(_qW); _qX.premultiply(_qW.invert());
      }
      b.blade.quaternion.copy(_qG.copy(hold).invert()).multiply(_qX).multiply(hold);
    } else b.blade.quaternion.copy(_qX);
    b.handR.updateMatrixWorld(true);
    // both hands on the hilt: the off hand is brought to it, elbow down and out to its own side
    const two = this.two = damp(this.two, mc?.two ? 1 : 0, mc?.two ? 20 : 9, dt), gw = two * sat(mw * 1.4);
    if (gw > 0.002) {
      b.blade.localToWorld(_T.set(0, 0, GRIP_Z));
      b.torso.getWorldQuaternion(_q1); _v1.set(0.55, -1, -0.3).applyQuaternion(_q1);
      this.grip(b.armL, b.foreL, b.handL, _T, _v1, gw);
    }
    // what the edge leaves in the air through a blow, and the rain it throws off itself
    if (S === 'attack') {
      const B = BLOW[this.atk];
      b.blade.localToWorld(_v1.set(0, 0, EDGE0)); b.blade.localToWorld(_v2.set(0, 0, EDGE1));
      if (st > B.wind - 0.13 && st < B.wind + 0.12) {
        this.trail.push(_v1, _v2, t);
        if (this.edgeSet && dt > 1e-4) {
          const vx = (_v2.x - this.edge.x) / dt, vy = (_v2.y - this.edge.y) / dt, vz = (_v2.z - this.edge.z) / dt;
          for (let i = FX.n(3); i > 0; i--) {
            const u = R(0.25, 1), c = R(0.5, 1.3), f = u * R(0.3, 0.6);
            FX.add.spawn(lerp(_v1.x, _v2.x, u), lerp(_v1.y, _v2.y, u), lerp(_v1.z, _v2.z, u), vx * f + RS(0.6), vy * f + RS(0.6), vz * f + RS(0.6), R(0.22, 0.5), R(0.016, 0.032), WET[0] * c, WET[1] * c, WET[2] * c, 12, 0.7, this.y);
          }
        }
        this.edge.copy(_v2); this.edgeSet = true;
      }
      // a blow that ends in the ground: the water lying there goes up
      if (!this.bit && st > B.wind + 0.03 && _v2.y < this.y + 0.3) { this.bit = true; this.splash(_v2.x, _v2.z, B.heavy ? 1.3 : 0.9); Sound.at('step', _v2.x, _v2.z, 0.7, R(0.6, 0.7)); }
    }
    this.trail.update(t);
    // cloth hangs from where the body now is (hung afresh if the hero was moved outright: a blink is not a gust)
    if (this.cloth) {
      if (Math.hypot(this.x - this.lx, this.z - this.lz) > 2.5) this.cloth.reset();
      this.lx = this.x; this.lz = this.z; this.cloth.update(dt);
    }
    // the blade's small pool of light
    const hum = 1 + 0.1 * Math.sin(t * 43);
    b.blade.localToWorld(_v1.set(0, 0, 0.6));
    const bl = this.bladeLight; bl.x = _v1.x; bl.y = clamp(_v1.y + 0.15, this.y + this.lift + 0.4, this.y + this.lift + 2); bl.z = _v1.z;
    bl.i = this.hide || this.absent ? 0 : 3.4 * hum * BLADE.pool + this.flare;
    LAMP.at.value.set(bl.x, bl.y, bl.z, bl.i * 0.45); LAMP.col.value.setRGB(bl.r, bl.g, bl.b);
    const fl = this.fill; fl.x = this.x - CAM.fwd.x * 1.7 + CAM.right.x * 0.9; fl.y = this.y + this.lift + 2.2; fl.z = this.z - CAM.fwd.z * 1.7 + CAM.right.z * 0.9;
  }
}
