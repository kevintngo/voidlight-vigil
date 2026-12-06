// Ondine's body. One casting, drawn and then built by Tripo (art/gen/keeper), given the knight's fifteen joints by the
// same script that rigs the heroes (tools/blender/rig-knight.py) and stood 6.6 m tall. What she does was captured for
// Evensong (Mixamo) and is carried onto these joints frame by frame (tools/blender/knight-moves.py,
// public/assets/hero/keeper-moves.json). Here a capture is played, and three things are laid over it:
//   - what a capture travels over the ground is taken out of its hips and handed back as travel for whoever stands the
//     body in the world (the fight, a scene); its rise and fall are left in; a capture that turns on its heel may give
//     its turn back the same way;
//   - both arms may be taken from another capture (the leap is a leaper's body with a swordswoman's arms);
//   - a blow she takes is added on top of whatever she is doing (her trunk gives, the struck leg gives).
import { BackSide, BufferAttribute, DoubleSide, Group, Quaternion, Vector3, Vector4, type Bone, type BufferGeometry, type IUniform, type Mesh, type MeshStandardMaterial, type Object3D, type Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { fetchAsset } from '../core/device';
import { clamp } from '../core/math';
import { compressMaps } from '../engine/compress';
import { BODY, patch, type Patch } from '../engine/materials';
import { renderer } from '../engine/post/pipeline';
import { SOFT_BACK } from '../engine/post/shaders';

/** How tall she stands (m): as she stood in Evensong. */
export const TALL = 6.6;

/** A capture: for each frame every joint's rotation (x, y, z, w) and how far the hips are off their rest (the model's own metres). */
export interface Clip { n: number; dur: number; loop: boolean; speed: number; q: Float32Array; hip: Float32Array }
const JOINTS = ['hips', 'torso', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'legL', 'shinL', 'footL', 'legR', 'shinR', 'footR'] as const;
export type Joint = (typeof JOINTS)[number];
const NJ = JOINTS.length;
const J = Object.fromEntries(JOINTS.map((n, i) => [n, i])) as Record<Joint, number>;
/** (both arms, shoulder to fist) */
const ARMS = [J.armL, J.foreL, J.handL, J.armR, J.foreR, J.handR];
interface Meta { height: number; joints: Record<string, [number, number, number]> }
const BASE = import.meta.env.BASE_URL + 'assets/hero/';
let MODEL: Group | null = null, META: Meta | null = null;
export const CLIPS: Record<string, Clip> = {};

/**
 * What every surface of her is told.
 *   uBoss      x: how much of her has been unmade (0 whole .. 1 nothing left), from the crown down, a block at a time
 *              y: where her feet are (world y); z: how tall she stands (m); w: how awake she is (0 as she waits, 1 in the fight, more in a scene)
 *   uBossHit   struck this instant: how much of that still shows
 */
export const uBoss = { value: new Vector4(0, 0, TALL, 0) }, uBossHit = { value: 0 };
// Her plate is her own: blued gunmetal with brass let into it, rime on what faces up, and a white mask. The casting's
// paint is kept as it came. What is added is what the hall does to a thing that size standing in the middle of it.
const keeperPatch: Patch = {
  key: 'keeper',
  uniforms: { uBoss, uBossHit } as Record<string, IUniform>,
  fsPars: /* glsl */ `uniform vec4 uBoss; uniform float uBossHit; float vdGone = 0.;
float bossCell(vec3 p){ p = fract(p*.3183099 + .1); p *= 17.; return fract(p.x*p.y*p.z*(p.x + p.y + p.z)); }`,
  // (the knight was made from the feet up, of blocks a thumb across; she is taken apart from the crown down, of blocks a hand across)
  fsAlbedo: /* glsl */ `if (uBoss.x > 0.){
    float bh = (vWPos.y - uBoss.y)/uBoss.z;
    float bc = .7*bossCell(floor(vWPos*6.5)) + .3*bossCell(floor(vWPos*26.) + 7.);
    float be = 1.04 - bh + bc*.34 - uBoss.x*1.46;
    if (be < 0.) discard;
    vdGone = 1. - smoothstep(0., .09, be);
  }`,
  // (the edge of her unmaking; a blow just taken; and, since she is dark steel in a dark hall, the cold of the sky
  // along whatever of her is turned edge-on to the eye, so that she is seen as a shape before she is seen as a thing)
  fsEmissive: /* glsl */ `{ float bRim = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 3.6);
    totalEmissiveRadiance += vec3(.5, .86, 1.)*vdGone*vdGone*6. + vec3(.045, .07, .1)*uBossHit + vec3(.06, .1, .17)*bRim*(.55 + .45*min(uBoss.w, 1.5)); }`,
  // (She stands in the middle of a dark hall, where the lamps reach her only edge-on: so that her plate is seen as
  // plate, she is given a little of the moon from above and of the fires from behind her, as a surface that size would
  // gather from a hall that size. And nothing near her whites her out: what the lamps give her is bent toward a ceiling.)
  fsLight: /* glsl */ `{ float bD = dot(reflectedLight.directDiffuse, vec3(.3, .5, .2)), bS = dot(reflectedLight.directSpecular, vec3(.3, .5, .2));
    reflectedLight.directDiffuse /= 1. + bD*1.6; reflectedLight.directSpecular /= 1. + bS*1.;
    vec3 bWn = inverseTransformDirection(normal, viewMatrix);
    vec3 bFill = vec3(.36, .46, .6)*(.35 + .65*saturate(bWn.y*.6 + .5)) + vec3(.75, .34, .12)*saturate(dot(bWn, vec3(0., .25, -.97)))*.8;
    reflectedLight.indirectDiffuse += diffuseColor.rgb*(1. - metalnessFactor)*bFill*.5;
    reflectedLight.indirectSpecular += mix(vec3(.04), diffuseColor.rgb, metalnessFactor)*bFill*.3*(1.2 - roughnessFactor); }`,
};
/** What is hung on her (the blades of her wings) is unmade with her: the same blocks, at the same height. */
export const unmade: Patch = {
  key: 'unmade',
  uniforms: { uBoss } as Record<string, IUniform>,
  fsPars: /* glsl */ `uniform vec4 uBoss; float vdGone = 0.;
float bossCell(vec3 p){ p = fract(p*.3183099 + .1); p *= 17.; return fract(p.x*p.y*p.z*(p.x + p.y + p.z)); }`,
  fsAlbedo: /* glsl */ `if (uBoss.x > 0.){
    float bh = (vWPos.y - uBoss.y)/uBoss.z;
    float bc = .7*bossCell(floor(vWPos*6.5)) + .3*bossCell(floor(vWPos*26.) + 7.);
    float be = 1.04 - min(bh, 1.) + bc*.34 - uBoss.x*1.46;
    if (be < 0.) discard;
    vdGone = 1. - smoothstep(0., .09, be);
  }`,
  fsEmissive: 'totalEmissiveRadiance += vec3(.5, .86, 1.)*vdGone*vdGone*6.;',
};
/** What she carries is as near whatever lights her as her own ribs are: the same ceiling on what the lamps give it. */
export const ownIce: Patch = {
  key: 'bossice', centroid: true,
  // The place's ice has its frost and its old breaks where they are in the world, as a crystal in the ground may. In a
  // blade that is carried they would stay where they were as it went through them: a wing opening had its frost
  // swimming over every blade. Hers are where they are in the ice: `vgOwn` is the place in it, in metres.
  // (Kevin, 2026-12-06, of the film: "it seems like there was some flickering/z-fighting on the boss's wings".)
  // `vgEye` is where the eye is in that same frame (what is inside the ice is seen past its face from there), and
  // `tVgSoft` the picture of a frame ago gone very soft, which is what shows through it (world/vigil/vigil.ts: ice).
  // `vgS1` and `vgS2` are the way its face is turned with the relief smaller than a thumb, and than a hand, smoothed
  // out of it (`soften`, below): what lights it from far enough off that a pixel covers that much of it. (A blade of
  // her wings is drawn thinner than it was cast and lit as it was cast, as wings.ts has it: so are these.)
  uniforms: { tVgSoft: SOFT_BACK } as Record<string, IUniform>,
  vsPars: 'attribute vec3 vgSm1, vgSm2; varying vec3 vgOwn, vgEye; centroid varying vec3 vgS1, vgS2;',
  vsMove: /* glsl */ `{ vec3 vgS = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz)), vgC = cameraPosition - modelMatrix[3].xyz;
    vgOwn = position*vgS; vgEye = vec3(dot(modelMatrix[0].xyz, vgC), dot(modelMatrix[1].xyz, vgC), dot(modelMatrix[2].xyz, vgC))/vgS;
    vec3 vgThin = vec3(1., 1., min(vgS.z/max(vgS.x, 1e-6), 1.));
    vgS1 = normalMatrix*(vgSm1*vgThin); vgS2 = normalMatrix*(vgSm2*vgThin); }`,
  fsPars: '#define VG_CARRIED\nvarying vec3 vgOwn, vgEye; centroid varying vec3 vgS1, vgS2; uniform sampler2D tVgSoft; float vgCalm = 0.;',
  fsLight: 'totalEmissiveRadiance /= 1. + dot(totalEmissiveRadiance, vec3(.3, .5, .2))*1.5;',
  // (and the last pass does not sharpen it: engine/materials.ts, vdCalm)
  fsEnd: 'vdCalm = vgCalm;',
};

/** How wide the two smoothings of `soften` are, in metres (each is a bell this wide at its shoulders). */
const SOFT = [0.008, 0.024];
/**
 * Give a carried piece of ice the two smoothed copies of the way its face is turned that `ownIce` lights it by from
 * far off (`vgSm1`, `vgSm2`). A blade of her wings is ridged like a feather, ridges a finger apart: from where she is
 * fought each pixel fell on one side of one ridge, and which one changed with every hair's breadth she or the eye
 * moved, so the whole wing shimmered (Kevin, 2026-12-06: "there is still a lot of flickering issues on the wing and
 * sword"). Drawn sixteen times as fine and shrunk, the same wing is calm, with its barbs soft and its big facets
 * whole: that picture is what these are for. Each corner takes the mean of the corners near it on its own side of the
 * ice (the far face of a thin blade is nearer than its neighbours are, and looks the other way).
 * `size`: how big the model is drawn on each of its axes, a typical one (metres to its unit); `cast`: the same for
 * its third axis as it was cast, where it is drawn thinner than that.
 */
export function soften(geo: BufferGeometry, size: readonly [number, number, number], cast = size[2]): void {
  if (geo.getAttribute('vgSm1')) return;
  const P = geo.getAttribute('position'), N = geo.getAttribute('normal'), I = geo.index, n = P.count;
  if (!N) return;
  const q = new Float32Array(n * 3), nn = new Float32Array(n * 3), w = new Float32Array(n), ns = [size[0], size[1], cast];
  let lo = [Infinity, Infinity, Infinity];
  for (let i = 0; i < n; i++) {
    const x = P.getX(i) * size[0], y = P.getY(i) * size[1], z = P.getZ(i) * size[2];
    q[i * 3] = x; q[i * 3 + 1] = y; q[i * 3 + 2] = z; lo = [Math.min(lo[0], x), Math.min(lo[1], y), Math.min(lo[2], z)];
    const a = N.getX(i) / ns[0], b = N.getY(i) / ns[1], c = N.getZ(i) / ns[2], l = Math.hypot(a, b, c) || 1;
    nn[i * 3] = a / l; nn[i * 3 + 1] = b / l; nn[i * 3 + 2] = c / l;
  }
  // (a corner counts for as much of the surface as is its share of the faces that meet at it)
  for (let t = 0, T = (I ? I.count : n) / 3; t < T; t++) {
    const a = (I ? I.getX(t * 3) : t * 3) * 3, b = (I ? I.getX(t * 3 + 1) : t * 3 + 1) * 3, c = (I ? I.getX(t * 3 + 2) : t * 3 + 2) * 3;
    const ux = q[b] - q[a], uy = q[b + 1] - q[a + 1], uz = q[b + 2] - q[a + 2], vx = q[c] - q[a], vy = q[c + 1] - q[a + 1], vz = q[c + 2] - q[a + 2];
    const ar = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 6;
    w[a / 3] += ar; w[b / 3] += ar; w[c / 3] += ar;
  }
  SOFT.forEach((sigma, k) => {
    const reach = sigma * 2.5, r2 = reach * reach, inv = 1 / reach, fall = -1 / (2 * sigma * sigma);
    const key = (x: number, y: number, z: number) => x + y * 4096 + z * 16777216;
    const grid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const h = key(Math.floor((q[i * 3] - lo[0]) * inv), Math.floor((q[i * 3 + 1] - lo[1]) * inv), Math.floor((q[i * 3 + 2] - lo[2]) * inv));
      const c = grid.get(h); if (c) c.push(i); else grid.set(h, [i]);
    }
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = q[i * 3], y = q[i * 3 + 1], z = q[i * 3 + 2], cx = Math.floor((x - lo[0]) * inv), cy = Math.floor((y - lo[1]) * inv), cz = Math.floor((z - lo[2]) * inv);
      let rx = nn[i * 3], ry = nn[i * 3 + 1], rz = nn[i * 3 + 2];
      // (three goes: the first finds which way this side of the ice faces, the next two keep to that side)
      for (let go = 0; go < 3; go++) {
        let sx = 0, sy = 0, sz = 0; const least = go ? 0 : -0.25;
        for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (cx + dx < 0 || cy + dy < 0 || cz + dz < 0) continue;
          const c = grid.get(key(cx + dx, cy + dy, cz + dz)); if (!c) continue;
          for (const j of c) {
            const ex = q[j * 3] - x, ey = q[j * 3 + 1] - y, ez = q[j * 3 + 2] - z, d2 = ex * ex + ey * ey + ez * ez; if (d2 > r2) continue;
            const jx = nn[j * 3], jy = nn[j * 3 + 1], jz = nn[j * 3 + 2]; if (jx * rx + jy * ry + jz * rz <= least) continue;
            const g = Math.exp(d2 * fall) * (w[j] + 1e-9); sx += jx * g; sy += jy * g; sz += jz * g;
          }
        }
        const l = Math.hypot(sx, sy, sz); if (l > 1e-12) { rx = sx / l; ry = sy / l; rz = sz / l; }
      }
      const ax = rx * ns[0], ay = ry * ns[1], az = rz * ns[2], l = Math.hypot(ax, ay, az) || 1;
      out[i * 3] = ax / l; out[i * 3 + 1] = ay / l; out[i * 3 + 2] = az / l;
    }
    geo.setAttribute('vgSm' + (k + 1), new BufferAttribute(out, 3));
  });
}

/** Fetch the body and what it does. */
export async function loadKeeper(aniso: number): Promise<void> {
  if (MODEL) return;
  type Raw = { n: number; dur: number; loop: boolean; speed?: number; q: number[]; hip: number[] };
  const [gltf, meta, moves] = await Promise.all([
    fetchAsset('hero', 'keeper.glb', (url) => new GLTFLoader().loadAsync(url)), fetch(BASE + 'keeper.json').then((r) => r.json() as Promise<Meta>),
    fetch(BASE + 'keeper-moves.json').then((r) => r.json() as Promise<{ clips: Record<string, Raw> }>),
  ]);
  META = meta;
  for (const k in moves.clips) { const c = moves.clips[k]; CLIPS[k] = { n: c.n, dur: c.dur, loop: !!c.loop, speed: c.speed ?? 0, q: new Float32Array(c.q), hip: new Float32Array(c.hip) }; }
  // (whoever was captured gathering power shook with it, head and fists, a dozen times a second: she does not)
  if (CLIPS.powerup) steady(CLIPS.powerup, 0.16);
  gltf.scene.traverse((o) => {
    const me = o as Mesh;
    if (!me.isMesh) return;
    me.castShadow = me.receiveShadow = true; me.frustumCulled = false;
    const m = me.material as MeshStandardMaterial;
    m.envMapIntensity = 0.95;
    // (a made model's plates do not all meet: both faces are drawn)
    m.side = DoubleSide; m.shadowSide = BackSide;
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.emissiveMap] as (Texture | null)[]) if (t && !(t as { isCompressedTexture?: boolean }).isCompressedTexture) { t.anisotropy = aniso; t.needsUpdate = true; }
    compressMaps(renderer, m);
    if (!m.userData.patches) patch(m, BODY, keeperPatch);
  });
  MODEL = gltf.scene;
}
export const keeperReady = (): boolean => !!MODEL;
/**
 * Take the tremble out of a capture: every joint's turning, and where the hips are, become their average over a short
 * while either side (a bell `sigma` seconds wide), so what the body slowly does is kept and what it shivers is not.
 */
function steady(c: Clip, sigma: number): void {
  const n = c.n, per = (n - 1) / c.dur, r = Math.ceil(sigma * per * 3), w: number[] = [];
  for (let k = -r; k <= r; k++) w.push(Math.exp(-0.5 * (k / (sigma * per)) ** 2));
  const q0 = c.q.slice(), h0 = c.hip.slice(), q = c.q, hip = c.hip, W = NJ * 4;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < W; j += 4) {
      const a = i * W + j; let x = 0, y = 0, z = 0, s = 0;
      for (let k = -r; k <= r; k++) {
        // (the same turning can be written two ways round: each is added the way round that agrees with this frame's)
        const b = clamp(i + k, 0, n - 1) * W + j, g = (q0[a] * q0[b] + q0[a + 1] * q0[b + 1] + q0[a + 2] * q0[b + 2] + q0[a + 3] * q0[b + 3] < 0 ? -1 : 1) * w[k + r];
        x += q0[b] * g; y += q0[b + 1] * g; z += q0[b + 2] * g; s += q0[b + 3] * g;
      }
      const l = Math.hypot(x, y, z, s) || 1; q[a] = x / l; q[a + 1] = y / l; q[a + 2] = z / l; q[a + 3] = s / l;
    }
    for (let d = 0; d < 3; d++) {
      let v = 0, t = 0;
      for (let k = -r; k <= r; k++) { v += h0[clamp(i + k, 0, n - 1) * 3 + d] * w[k + r]; t += w[k + r]; }
      hip[i * 3 + d] = v / t;
    }
  }
}

const _q = new Quaternion(), _e = new Quaternion();
const smooth = (x: number): number => x * x * (3 - 2 * x);

export interface PlayOpts {
  /** seconds into the capture it is entered at; how fast it runs; seconds over which it is taken up from the pose before it */
  at?: number; speed?: number; fade?: number;
  /** it goes round (a capture's own say, if left out) */
  loop?: boolean;
  /** how much of the capture's own travel over the ground becomes the body's (1 if left out; 0: it is played on the spot) */
  travel?: number;
  /** how much of the capture's own rise and fall is kept (1 if left out) */
  rise?: number;
  /** the capture turns on its heel: its turn is taken out of the hips and handed back as `dyaw` */
  turn?: boolean;
}
/** A blow laid over whatever she is doing: a capture's own change from its first frame, added to these joints. */
export interface FlinchOpts { weight: number; speed?: number; fadeIn?: number; fadeOut?: number; joints?: Joint[] }
interface Layer { clip: Clip; t: number; speed: number; w: number; fadeIn: number; fadeOut: number; joints: number[] }
const TRUNK: Joint[] = ['torso', 'head', 'armL', 'armR'];

export class Rig {
  /** where she stands (the fight sets this), and the made body under it, drawn out to her height */
  readonly root = new Group(); readonly model: Group;
  readonly b = {} as Record<Joint, Object3D>;
  /** how many times the model's own measure she stands */
  readonly K: number;
  readonly meta: Meta;
  /** the capture up now, by name; seconds into it; how fast it runs */
  name = ''; t = 0; speed = 1;
  /** what the capture travelled this step, in the body's own frame (m of the world: x to her left, z ahead), and what it turned (rad, + to her left) */
  dx = 0; dz = 0; dyaw = 0;
  /** laid over whatever plays: the trunk bowed forward and turned to her left (rad), the head turned to her left and bowed (rad) */
  bow = 0; twist = 0; turn = 0; nod = 0;
  private clip: Clip | null = null; private loop = false; private travel = 1; private rise = 1; private turning = false; private head0 = 0;
  /** the pose as it is written to the joints; the pose a new capture is taken up from; the capture's own pose now */
  private cur = new Float32Array(NJ * 4); private from = new Float32Array(NJ * 4); private tgt = new Float32Array(NJ * 4); private tmp = new Float32Array(NJ * 4);
  /** the capture before this one, kept walking while this one is taken up (only one that goes round) */
  private prev: Clip | null = null; private prevT = 0; private prevSpeed = 1;
  private hy = 0; private fromHy = 0; private fade = 0; private fadeT = 0; private hx = 0; private hz = 0;
  private rest = new Vector3(); private jb: Object3D[];
  private armsClip: Clip | null = null; private armsT = 0; private armsW = 0; private armsOn = false; private armsFade = 0.25;
  private layers: Layer[] = [];

  constructor() {
    if (!MODEL || !META) throw new Error('the keeper has not been loaded');
    this.model = MODEL; this.meta = META; this.K = TALL / META.height;
    MODEL.scale.setScalar(this.K); this.root.add(MODEL);
    const b = this.b as Record<string, Object3D>;
    MODEL.traverse((o) => { if ((o as Bone).isBone) b[o.name] = o; });
    for (const n of JOINTS) if (!b[n]) throw new Error('the keeper has no joint ' + n);
    this.jb = JOINTS.map((n) => b[n]); this.rest.copy(b.hips.position);
    for (let j = 0; j < NJ; j++) this.cur[j * 4 + 3] = 1;
  }
  get dur(): number { return this.clip?.dur ?? 1; }
  /** The capture has run out (one that goes round never does). */
  get done(): boolean { return !this.loop && this.t >= this.dur - 1e-4; }
  has(name: string): boolean { return !!CLIPS[name]; }
  /** How fast a walk covers ground at its own speed (m of the world a second). */
  pace(name: string): number { return (CLIPS[name]?.speed ?? 0) * this.K; }

  /** Take up a capture from the pose the body is in. */
  play(name: string, o: PlayOpts = {}): void {
    const c = CLIPS[name];
    if (!c) throw new Error('the keeper has no capture called ' + name);
    // (a walk is kept walking under the one that follows it: its feet do not freeze in mid stride)
    this.prev = this.clip && this.loop && this.clip !== c ? this.clip : null; this.prevT = this.t; this.prevSpeed = this.speed;
    this.from.set(this.cur); this.fromHy = this.hy;
    this.clip = c; this.name = name; this.t = o.at ?? 0; this.speed = o.speed ?? 1; this.loop = o.loop ?? c.loop; this.travel = o.travel ?? (this.loop ? 0 : 1); this.rise = o.rise ?? 1;
    this.turning = !!o.turn;
    this.fade = o.fade ?? 0.25; this.fadeT = 0;
    this.sample(c, this.t, this.loop, this.tgt); this.hx = _hip[0]; this.hz = _hip[2]; this.head0 = heading(this.tgt);
  }
  /** Both arms from another capture, `t` seconds into it (null: her own again), eased over `fade` seconds. */
  arms(name: string | null, t = 0, fade = 0.25): void {
    if (!name) { this.armsOn = false; this.armsFade = fade; return; }
    const c = CLIPS[name]; if (!c) return;
    if (this.armsClip !== c || !this.armsOn) this.armsFade = fade;
    this.armsClip = c; this.armsT = t; this.armsOn = true;
  }
  /** A blow shows on her: a capture's change from its own first frame, added to her trunk (or the joints named) and let go again. */
  flinch(name: string, o: FlinchOpts): void {
    const c = CLIPS[name]; if (!c) return;
    if (this.layers.length > 3) this.layers.shift();
    this.layers.push({ clip: c, t: 0, speed: o.speed ?? 1, w: o.weight, fadeIn: o.fadeIn ?? 0.03, fadeOut: o.fadeOut ?? 0.25, joints: (o.joints ?? TRUNK).map((n) => J[n]) });
  }
  /** One capture's pose `t` seconds in, into `out`; its hips' offset into _hip. */
  private sample(m: Clip, t: number, loop: boolean, out: Float32Array): void {
    const u = t / m.dur, f = loop ? (u - Math.floor(u)) * m.n : clamp(u, 0, 1) * (m.n - 1), i0 = Math.min(m.n - 1, Math.floor(f)), i1 = loop ? (i0 + 1) % m.n : Math.min(m.n - 1, i0 + 1), k = f - i0, q = m.q, a = i0 * NJ * 4, b = i1 * NJ * 4;
    for (let j = 0; j < NJ * 4; j += 4) {
      const ax = q[a + j], ay = q[a + j + 1], az = q[a + j + 2], aw = q[a + j + 3];
      let bx = q[b + j], by = q[b + j + 1], bz = q[b + j + 2], bw = q[b + j + 3];
      if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
      out[j] = ax + (bx - ax) * k; out[j + 1] = ay + (by - ay) * k; out[j + 2] = az + (bz - az) * k; out[j + 3] = aw + (bw - aw) * k;
    }
    for (let c = 0; c < 3; c++) _hip[c] = m.hip[i0 * 3 + c] + (m.hip[i1 * 3 + c] - m.hip[i0 * 3 + c]) * k;
  }
  /** Move the capture on by `dt` and write the pose to the joints. */
  update(dt: number): void {
    const c = this.clip;
    this.dx = this.dz = this.dyaw = 0;
    if (!c) return;
    this.t += dt * this.speed;
    if (!this.loop) this.t = clamp(this.t, 0, c.dur);
    this.sample(c, this.t, this.loop, this.tgt);
    const hipY = _hip[1];
    // what it travelled: the change in where its hips are over the ground (a capture that goes round has none)
    let lx = 0, lz = 0;
    if (this.loop) { lx = _hip[0]; lz = _hip[2]; }
    else { this.dx = (_hip[0] - this.hx) * this.K * this.travel; this.dz = (_hip[2] - this.hz) * this.K * this.travel; }
    this.hx = _hip[0]; this.hz = _hip[2];
    // what it turned: the way its hips face, taken out of them
    if (this.turning) {
      const h = heading(this.tgt), tgt = this.tgt;
      let d = h - this.head0; d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      this.dyaw = d; this.head0 = h;
      const s = Math.sin(-h / 2), w = Math.cos(-h / 2), x = tgt[0], y = tgt[1], z = tgt[2], qw = tgt[3];
      // (a turn about the world's up, laid before the hips' own)
      tgt[0] = w * x + s * z; tgt[1] = w * y + s * qw; tgt[2] = w * z - s * x; tgt[3] = w * qw - s * y;
    }
    this.fadeT += dt;
    const k = this.fade > 0 ? smooth(clamp(this.fadeT / this.fade, 0, 1)) : 1, cur = this.cur, tgt = this.tgt;
    let from = this.from;
    if (k < 1 && this.prev) { this.prevT += dt * this.prevSpeed; this.sample(this.prev, this.prevT, true, this.tmp); from = this.tmp; }
    else if (k >= 1) this.prev = null;
    for (let j = 0; j < NJ * 4; j += 4) nlerp(from, tgt, j, k, cur);
    // both arms from another capture
    this.armsW = clamp(this.armsW + (this.armsOn ? dt : -dt) / Math.max(1e-3, this.armsFade), 0, 1);
    if (this.armsW > 0 && this.armsClip) {
      this.sample(this.armsClip, this.armsT, false, this.tmp);
      const w = smooth(this.armsW);
      for (const j of ARMS) nlerp(cur, this.tmp, j * 4, w, cur);
    }
    // blows she has taken
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const L = this.layers[i]; L.t += dt * L.speed;
      if (L.t >= L.clip.dur) { this.layers.splice(i, 1); continue; }
      const env = L.w * Math.min(1, L.t / L.fadeIn) * clamp((L.clip.dur - L.t) / L.fadeOut, 0, 1);
      this.sample(L.clip, L.t, false, this.tmp);
      for (const j of L.joints) {
        const o = j * 4, q0 = L.clip.q;
        // (its change from its own first frame, as much of it as the blow weighs)
        _q.set(-q0[o], -q0[o + 1], -q0[o + 2], q0[o + 3]).multiply(_e.set(this.tmp[o], this.tmp[o + 1], this.tmp[o + 2], this.tmp[o + 3]));
        if (_q.w < 0) _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
        _e.set(0, 0, 0, 1).slerp(_q, Math.min(env, 1.6));
        _q.set(cur[o], cur[o + 1], cur[o + 2], cur[o + 3]).multiply(_e);
        cur[o] = _q.x; cur[o + 1] = _q.y; cur[o + 2] = _q.z; cur[o + 3] = _q.w;
      }
    }
    for (let j = 0; j < NJ; j++) this.jb[j].quaternion.set(cur[j * 4], cur[j * 4 + 1], cur[j * 4 + 2], cur[j * 4 + 3]);
    this.hy = this.fromHy + (hipY * this.rise - this.fromHy) * k;
    this.b.hips.position.set(this.rest.x + lx, this.rest.y + this.hy, this.rest.z + lz);
    if (this.bow || this.twist) { _q.set(0, Math.sin(this.twist / 2), 0, Math.cos(this.twist / 2)); this.b.torso.quaternion.multiply(_q.multiply(_e.set(Math.sin(this.bow / 2), 0, 0, Math.cos(this.bow / 2)))); }
    if (this.turn || this.nod) { _q.set(0, Math.sin(this.turn / 2), 0, Math.cos(this.turn / 2)); this.b.head.quaternion.multiply(_q.multiply(_e.set(Math.sin(this.nod / 2), 0, 0, Math.cos(this.nod / 2)))); }
  }
  /** Stand her in the world and bring every joint's place up to date. */
  stand(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z); this.root.rotation.y = yaw; this.root.updateMatrixWorld(true);
  }
  /** A point given in a joint's own frame (the model's metres), in the world. */
  at(joint: Joint, out: Vector3, x = 0, y = 0, z = 0): Vector3 { return this.b[joint].localToWorld(out.set(x, y, z)); }
  /** How high her hips ride above their rest this moment (m of the world): a leap's height, a kneel's depth. */
  get lift(): number { return this.hy * this.K; }
}
const _hip = [0, 0, 0];
/** Blend two poses' joint at `o` (the shorter way round), into `out`. */
function nlerp(a: Float32Array, b: Float32Array, o: number, k: number, out: Float32Array): void {
  const s = a[o] * b[o] + a[o + 1] * b[o + 1] + a[o + 2] * b[o + 2] + a[o + 3] * b[o + 3] < 0 ? -1 : 1;
  const x = a[o] * s + (b[o] - a[o] * s) * k, y = a[o + 1] * s + (b[o + 1] - a[o + 1] * s) * k, z = a[o + 2] * s + (b[o + 2] - a[o + 2] * s) * k, w = a[o + 3] * s + (b[o + 3] - a[o + 3] * s) * k;
  const l = Math.hypot(x, y, z, w) || 1;
  out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l; out[o + 3] = w / l;
}
/** The way a pose's hips face over the ground (rad, + to the left). */
function heading(p: Float32Array): number {
  const x = p[0], y = p[1], z = p[2], w = p[3];
  return Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
}
