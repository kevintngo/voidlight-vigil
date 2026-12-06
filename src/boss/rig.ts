// The Instrument's body. One casting, drawn and then built by Tripo (art/gen/instrument), given the knight's fifteen
// joints by the same script that rigs the heroes (tools/blender/rig-knight.py) and stood 6.6 m tall. What it does was
// captured for Evensong's Cantor (Mixamo) and is carried onto these joints frame by frame (tools/blender/knight-moves.py,
// public/assets/hero/instrument-moves.json). Here a capture is played: one at a time, each taken up from the pose the
// body was left in; what a capture travels over the ground is taken out of its hips and handed back as travel for
// whoever stands the body in the world (the fight, a scene), and its rise and fall are left in.
import { BackSide, DoubleSide, Group, Quaternion, Vector3, Vector4, type Bone, type IUniform, type Mesh, type MeshStandardMaterial, type Object3D, type Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { fetchAsset } from '../core/device';
import { clamp } from '../core/math';
import { compressMaps } from '../engine/compress';
import { BODY, TEX, patch, type Patch } from '../engine/materials';
import { renderer } from '../engine/post/pipeline';

/** How tall it stands (m): the Cantor's height. */
export const TALL = 6.6;

/** A capture: for each frame every joint's rotation (x, y, z, w) and how far the hips are off their rest (the model's own metres). */
export interface Clip { n: number; dur: number; loop: boolean; q: Float32Array; hip: Float32Array }
const JOINTS = ['hips', 'torso', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'legL', 'shinL', 'footL', 'legR', 'shinR', 'footR'] as const;
export type Joint = (typeof JOINTS)[number];
const NJ = JOINTS.length;
interface Meta { height: number; joints: Record<string, [number, number, number]> }
const BASE = import.meta.env.BASE_URL + 'assets/hero/';
let MODEL: Group | null = null, META: Meta | null = null;
export const CLIPS: Record<string, Clip> = {};

/**
 * What every surface of it is told.
 *   uBoss      x: how much of it has been unmade (0 whole .. 1 nothing left), from the crown down, a block at a time
 *              y: where its feet are (world y); z: how tall it stands (m); w: how hard its own lights burn (the star, the eye)
 *   uBossHit   struck this instant: how much of that still shows
 */
export const uBoss = { value: new Vector4(0, 0, TALL, 0) }, uBossHit = { value: 0 };
// Its plate. The casting came with paint of its own, and the paint is not good enough to stand next to: it was laid on
// in thousands of scraps with the light and shade of a drawing painted into it, and under the hall's lamps it read as
// wet black plastic. So only two things are kept of it, which metal each part is (grey steel, or the brass of its works)
// and a little of its light and dark; the surface itself is laid over the body where it was cast (so it stays put as
// the body moves): worn steel plate with its seams and scratches, rust in the seams and low on the legs, and the
// grain of both in how the light comes off it.
//   uBossK    metres to one of the casting's own units

const uBossK = { value: 1 }, tBossC = { value: null as Texture | null }, tBossN = { value: null as Texture | null }, tBossO = { value: null as Texture | null }, tBossR = { value: null as Texture | null };
const bossPatch: Patch = {
  key: 'instrument',
  uniforms: { uBoss, uBossHit, uBossK, tBossC, tBossN, tBossO, tBossR } as Record<string, IUniform>,
  vsPars: 'varying vec3 vBossP; varying vec3 vBossN;',
  vsMove: 'vBossP = position; vBossN = normal;',
  fsPars: /* glsl */ `uniform vec4 uBoss; uniform float uBossHit; float vdGone = 0.;
varying vec3 vBossP; varying vec3 vBossN; uniform float uBossK; uniform sampler2D tBossC, tBossN, tBossO, tBossR;
vec3 bossW = vec3(0.), bossAt = vec3(0.), bossO = vec3(1., .5, 1.); float bossRust = 0., bossBrass = 0.;
vec4 bossTri(sampler2D t, vec3 p){ return texture2D(t, p.zy)*bossW.x + texture2D(t, p.xz)*bossW.y + texture2D(t, p.xy)*bossW.z; }
float bossCell(vec3 p){ p = fract(p*.3183099 + .1); p *= 17.; return fract(p.x*p.y*p.z*(p.x + p.y + p.z)); }`,
  // (the knight was made from the feet up, of blocks a thumb across; this is taken apart from the crown down, of blocks a hand across)
  fsAlbedo: /* glsl */ `if (uBoss.x > 0.){
    float bh = (vWPos.y - uBoss.y)/uBoss.z;
    float bc = .7*bossCell(floor(vWPos*6.5)) + .3*bossCell(floor(vWPos*26.) + 7.);
    float be = 1.04 - bh + bc*.34 - uBoss.x*1.46;
    if (be < 0.) discard;
    vdGone = 1. - smoothstep(0., .09, be);
  }
  {
    bossAt = vBossP*uBossK;
    bossW = pow(abs(normalize(vBossN)), vec3(4.)); bossW /= bossW.x + bossW.y + bossW.z;
    vec3 bSt = bossTri(tBossC, bossAt*.85).rgb, bRu = bossTri(tBossR, bossAt*1.5).rgb;
    bossO = bossTri(tBossO, bossAt*.85).rgb;
    // which metal: the casting's paint is warm where its works are brass
    vec3 bOwn = diffuseColor.rgb; float bL = dot(bOwn, vec3(.3, .5, .2));
    bossBrass = smoothstep(.16, .34, (bOwn.r - bOwn.b)/(bOwn.r + bOwn.b + .06));
    vec3 bMetal = mix(vec3(.43, .45, .48), vec3(.82, .55, .24), bossBrass);
    // its grain: the worn plate's own light and dark, and a little of the casting's
    float bG = clamp(pow(dot(bSt, vec3(.3, .5, .2))/.17, 1.35), .45, 1.7);
    bMetal *= bG*mix(.82, 1.14, smoothstep(.08, .55, bL));
    // rust: in the plate's seams and pits, and more of it toward the feet
    float bLow = 1. - smoothstep(.0, .42, (vWPos.y - uBoss.y)/uBoss.z);
    float bN = dot(bossTri(tBossR, bossAt*.37).rgb, vec3(.3, .5, .2))*7.5, bT0 = .3 + .38*bLow + .45*(1. - bossO.r);
    bossRust = (1. - smoothstep(bT0 - .1, bT0 + .1, bN))*(.6 + .4*bLow)*(1. - .6*bossBrass);
    diffuseColor.rgb = mix(bMetal, bRu*vec3(1.15, .95, .85), bossRust);
  }`,
  // (steel long out of the forge, in a hall with little in it to mirror: half of what it shows is its own grey, as old
  // iron's is, and half what it mirrors; satin, with the plate's own scratches in how rough it is. Rust mirrors nothing)
  fsSurface: /* glsl */ `metalnessFactor = mix(mix(.5, .72, bossBrass), .08, bossRust);
  roughnessFactor = mix(clamp(mix(.3, .2, bossBrass) + .6*bossO.g, .25, .85), .92, bossRust);`,
  // (the plate's seams, pits and scratches in the light: its normal map laid on from three sides where the body was
  // cast, and its lean carried onto the body as it now stands by what the surface itself does across a pixel)
  fsNormal: /* glsl */ `{
    vec3 bX = texture2D(tBossN, bossAt.zy*.85).xyz*2. - 1., bY = texture2D(tBossN, bossAt.xz*.85).xyz*2. - 1., bZ = texture2D(tBossN, bossAt.xy*.85).xyz*2. - 1.;
    vec3 bV = bossW.x*vec3(0., bX.y, bX.x) + bossW.y*vec3(bY.x, 0., bY.y) + bossW.z*vec3(bZ.x, bZ.y, 0.);
    vec3 bPx = dFdx(vViewPosition), bPy = dFdy(vViewPosition), bQx = dFdx(bossAt), bQy = dFdy(bossAt);
    float bA = dot(bQx, bQx), bB = dot(bQx, bQy), bC = dot(bQy, bQy), bD = bA*bC - bB*bB;
    if (bD > 1e-14){
      float bU = dot(bV, bQx), bW2 = dot(bV, bQy);
      vec3 bT = ((bC*bU - bB*bW2)*bPx + (bA*bW2 - bB*bU)*bPy)/bD;
      // (vViewPosition runs from the surface to the eye: a step along the surface is the other way)
      normal = normalize(normal - 1.1*bT*(1. + bossRust));
    }
  }`,
  // (its own lights; the edge of its unmaking; a blow just taken; and, since it is dark iron in a dark hall, the cold of
  // the sky along whatever of it is turned edge-on to the eye, so that it is seen as a shape before it is seen as a thing)
  fsEmissive: /* glsl */ `{ float bRim = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 4.);
    totalEmissiveRadiance = totalEmissiveRadiance*uBoss.w + vec3(.5, .86, 1.)*vdGone*vdGone*6. + vec3(.3, .42, .6)*uBossHit + vec3(.05, .085, .15)*bRim*(.5 + .5*min(uBoss.w, 1.5)); }`,
  // (it carries its own light in its chest, an arm's length from most of it: none of it is lit by that as if the star
  // were a point, or it would be a white cut-out of itself. What the lamps give it is bent over toward a ceiling)
  // (And it stands in the middle of a dark hall, where the lamps reach it only edge-on: so that its plate is seen as
  // plate, it is given a little of the moon from above and of the fires from behind it, as a surface that size would
  // gather from a hall that size. Its star's share of that follows the star.)
  fsLight: /* glsl */ `{ float bD = dot(reflectedLight.directDiffuse, vec3(.3, .5, .2)), bS = dot(reflectedLight.directSpecular, vec3(.3, .5, .2));
    reflectedLight.directDiffuse /= 1. + bD*2.3; reflectedLight.directSpecular /= 1. + bS*1.2;
    vec3 bWn = inverseTransformDirection(normal, viewMatrix);
    vec3 bFill = vec3(.36, .46, .6)*(.35 + .65*saturate(bWn.y*.6 + .5)) + vec3(.75, .34, .12)*saturate(dot(bWn, vec3(0., .25, -.97)))*.8 + vec3(.5, .8, 1.)*.12*min(uBoss.w, 2.);
    bFill = mix(bFill, dot(bFill, vec3(.3, .5, .2))*vec3(1.3, 1., .62), bossBrass*.75);
    reflectedLight.indirectDiffuse += diffuseColor.rgb*(1. - metalnessFactor)*bFill*.5;
    reflectedLight.indirectSpecular += mix(vec3(.04), diffuseColor.rgb, metalnessFactor)*bFill*.22*(1.2 - roughnessFactor); }`,
};
/** Its sword is as near the star as its ribs are, and is steel as they are: the same ceiling on what the lamps give it. */
export const ownSteel: Patch = { key: 'bosssteel', fsLight: `{ float bD = dot(reflectedLight.directDiffuse, vec3(.3, .5, .2)), bS = dot(reflectedLight.directSpecular, vec3(.3, .5, .2));
    reflectedLight.directDiffuse /= 1. + bD*2.3; reflectedLight.directSpecular /= 1. + bS*1.2; }` };
/** The ice it carries is as near its star as its own ribs are: what it shows of that light is kept under a ceiling too. */
export const ownIce: Patch = { key: 'bossice', fsLight: 'totalEmissiveRadiance /= 1. + dot(totalEmissiveRadiance, vec3(.3, .5, .2))*1.5;' };

/** Fetch the body and what it does. */
export async function loadInstrument(aniso: number): Promise<void> {
  if (MODEL) return;
  type Raw = { n: number; dur: number; loop: boolean; q: number[]; hip: number[] };
  const [gltf, meta, moves] = await Promise.all([
    fetchAsset('hero', 'instrument.glb', (url) => new GLTFLoader().loadAsync(url)), fetch(BASE + 'instrument.json').then((r) => r.json() as Promise<Meta>),
    fetch(BASE + 'instrument-moves.json').then((r) => r.json() as Promise<{ clips: Record<string, Raw> }>),
  ]);
  META = meta;
  for (const k in moves.clips) { const c = moves.clips[k]; CLIPS[k] = { n: c.n, dur: c.dur, loop: !!c.loop, q: new Float32Array(c.q), hip: new Float32Array(c.hip) }; }
  gltf.scene.traverse((o) => {
    const me = o as Mesh;
    if (!me.isMesh) return;
    me.castShadow = me.receiveShadow = true; me.frustumCulled = false;
    const m = me.material as MeshStandardMaterial;
    m.metalness = 1; m.roughness = 1; m.envMapIntensity = 0.95;
    // (a made model's plates do not all meet, and its cage is sheet with one face: both faces are drawn)
    m.side = DoubleSide; m.shadowSide = BackSide;
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.emissiveMap] as (Texture | null)[]) if (t && !(t as { isCompressedTexture?: boolean }).isCompressedTexture) { t.anisotropy = aniso; t.needsUpdate = true; }
    compressMaps(renderer, m);
    if (m.emissiveMap) { m.emissive.setRGB(1, 1, 1); m.emissiveIntensity = 3.4; }
    if (!m.userData.patches) patch(m, BODY, bossPatch);
    // (the plate laid over it is the hull's own, and its rust the pipes': content/surfaces.ts has fetched both)
    tBossC.value = TEX.hullplate.map; tBossN.value = TEX.hullplate.normalMap; tBossO.value = TEX.hullplate.orm; tBossR.value = TEX.rust.map; uBossK.value = TALL / meta.height;
  });
  MODEL = gltf.scene;
}
export const instrumentReady = (): boolean => !!MODEL;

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
}

export class Rig {
  /** where it stands (the fight sets this), and the made body under it, drawn out to its height */
  readonly root = new Group(); readonly model: Group;
  readonly b = {} as Record<Joint, Object3D>;
  /** how many times the model's own measure it stands */
  readonly K: number;
  readonly meta: Meta;
  /** the capture up now, by name; seconds into it; how fast it runs */
  name = ''; t = 0; speed = 1;
  /** what the capture travelled this step, in the body's own frame (m of the world: x to its left, z ahead) */
  dx = 0; dz = 0;
  /** laid over whatever plays: the trunk bowed forward (rad), the head turned to its left and bowed (rad) */
  bow = 0; turn = 0; nod = 0;
  private clip: Clip | null = null; private loop = false; private travel = 1; private rise = 1;
  private cur = new Float32Array(NJ * 4); private from = new Float32Array(NJ * 4); private tgt = new Float32Array(NJ * 4);
  private hy = 0; private fromHy = 0; private fade = 0; private fadeT = 0; private hx = 0; private hz = 0;
  private rest = new Vector3(); private jb: Object3D[];

  constructor() {
    if (!MODEL || !META) throw new Error('the Instrument has not been loaded');
    this.model = MODEL; this.meta = META; this.K = TALL / META.height;
    MODEL.scale.setScalar(this.K); this.root.add(MODEL);
    const b = this.b as Record<string, Object3D>;
    MODEL.traverse((o) => { if ((o as Bone).isBone) b[o.name] = o; });
    for (const n of JOINTS) if (!b[n]) throw new Error('the Instrument has no joint ' + n);
    this.jb = JOINTS.map((n) => b[n]); this.rest.copy(b.hips.position);
    for (let j = 0; j < NJ; j++) this.cur[j * 4 + 3] = 1;
  }
  get dur(): number { return this.clip?.dur ?? 1; }
  /** The capture has run out (one that goes round never does). */
  get done(): boolean { return !this.loop && this.t >= this.dur - 1e-4; }

  /** Take up a capture from the pose the body is in. */
  play(name: string, o: PlayOpts = {}): void {
    const c = CLIPS[name];
    if (!c) throw new Error('the Instrument has no capture called ' + name);
    this.from.set(this.cur); this.fromHy = this.hy;
    this.clip = c; this.name = name; this.t = o.at ?? 0; this.speed = o.speed ?? 1; this.loop = o.loop ?? c.loop; this.travel = o.travel ?? (this.loop ? 0 : 1); this.rise = o.rise ?? 1;
    this.fade = o.fade ?? 0.25; this.fadeT = 0;
    this.sample(c, this.t, this.tgt); this.hx = _hip[0]; this.hz = _hip[2];
  }
  /** One capture's pose `t` seconds in, into `out`; its hips' offset into _hip. */
  private sample(m: Clip, t: number, out: Float32Array): void {
    const u = t / m.dur, f = this.loop ? (u - Math.floor(u)) * m.n : clamp(u, 0, 1) * (m.n - 1), i0 = Math.min(m.n - 1, Math.floor(f)), i1 = this.loop ? (i0 + 1) % m.n : Math.min(m.n - 1, i0 + 1), k = f - i0, q = m.q, a = i0 * NJ * 4, b = i1 * NJ * 4;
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
    this.dx = this.dz = 0;
    if (!c) return;
    this.t += dt * this.speed;
    if (!this.loop) this.t = clamp(this.t, 0, c.dur);
    this.sample(c, this.t, this.tgt);
    // what it travelled: the change in where its hips are over the ground (a capture that goes round has none)
    let lx = 0, lz = 0;
    if (this.loop) { lx = _hip[0]; lz = _hip[2]; }
    else { this.dx = (_hip[0] - this.hx) * this.K * this.travel; this.dz = (_hip[2] - this.hz) * this.K * this.travel; }
    this.hx = _hip[0]; this.hz = _hip[2];
    this.fadeT += dt;
    const k = this.fade > 0 ? smooth(clamp(this.fadeT / this.fade, 0, 1)) : 1, cur = this.cur, from = this.from, tgt = this.tgt;
    for (let j = 0; j < NJ * 4; j += 4) {
      const s = from[j] * tgt[j] + from[j + 1] * tgt[j + 1] + from[j + 2] * tgt[j + 2] + from[j + 3] * tgt[j + 3] < 0 ? -1 : 1;
      const x = from[j] * s + (tgt[j] - from[j] * s) * k, y = from[j + 1] * s + (tgt[j + 1] - from[j + 1] * s) * k, z = from[j + 2] * s + (tgt[j + 2] - from[j + 2] * s) * k, w = from[j + 3] * s + (tgt[j + 3] - from[j + 3] * s) * k;
      const l = Math.hypot(x, y, z, w) || 1;
      cur[j] = x / l; cur[j + 1] = y / l; cur[j + 2] = z / l; cur[j + 3] = w / l;
      this.jb[j >> 2].quaternion.set(cur[j], cur[j + 1], cur[j + 2], cur[j + 3]);
    }
    this.hy = this.fromHy + (_hip[1] * this.rise - this.fromHy) * k;
    this.b.hips.position.set(this.rest.x + lx, this.rest.y + this.hy, this.rest.z + lz);
    if (this.bow) this.b.torso.quaternion.multiply(_e.set(Math.sin(this.bow / 2), 0, 0, Math.cos(this.bow / 2)));
    if (this.turn || this.nod) { _q.set(0, Math.sin(this.turn / 2), 0, Math.cos(this.turn / 2)); this.b.head.quaternion.multiply(_q.multiply(_e.set(Math.sin(this.nod / 2), 0, 0, Math.cos(this.nod / 2)))); }
  }
  /** Stand it in the world and bring every joint's place up to date. */
  stand(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z); this.root.rotation.y = yaw; this.root.updateMatrixWorld(true);
  }
  /** A point given in a joint's own frame (the model's metres), in the world. */
  at(joint: Joint, out: Vector3, x = 0, y = 0, z = 0): Vector3 { return this.b[joint].localToWorld(out.set(x, y, z)); }
  /** How high its hips ride above their rest this moment (m of the world): a leap's height, a kneel's depth. */
  get lift(): number { return this.hy * this.K; }
}
const _hip = [0, 0, 0];
