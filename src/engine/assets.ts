// Models made outside the game: art/manifest.json -> tools/assets.mjs -> public/assets/models. Loading and placing.
import { Group, Matrix4, Mesh, MeshStandardMaterial, type BufferGeometry, type Object3D, type Texture } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { LITE, fetchAsset } from '../core/device';
import { compressMaps } from './compress';
import { modelPatch, patch } from './materials';
import { renderer } from './post/pipeline';
import { RAIN_LAYER, SHADOW_LAYER } from './view';

export interface AssetInfo {
  /** bounding box in metres: x, y (up), z */
  size: [number, number, number];
  tris: number;
  /** where it meets the ground: a convex outline as [x, z, x, z, ...] */
  foot: number[];
  /** the hue of its lights ('' when it has none) */
  glow: string;
  /** its painted lights, gathered into points: [x, y, z, strength, ...] in model space */
  lights: number[];
  /** how many triangles its plain copy has (<id>.far.glb), where it has one */
  far?: number;
}
/** `at` places a part within its model: compressed models keep their vertices as small integers and scale them back up here. */
interface Part { geo: BufferGeometry; mat: MeshStandardMaterial; at: Matrix4 }
/** `far`: the same model in a quarter of the triangles, wearing the same pictures: its shadow, and itself from a way off. */
export interface Asset { id: string; info: AssetInfo; parts: Part[]; far: Part[] | null }

/** development: every model asked for by name so far, to hold each place's list of models (level.ts) to what it takes */
export const ASKED = new Set<string>();
export const ASSETS: Record<string, Asset> = import.meta.env.DEV
  ? new Proxy({} as Record<string, Asset>, { get: (t, k) => { if (typeof k === 'string') ASKED.add(k); return t[k as string]; } })
  : {};
const _m = new Matrix4(), _t = new Matrix4();
/** (the lighter game draws no plain copies: it has no shadows of theirs to draw, and less to hold) */
const LITE_FAR = false;
const BASE = import.meta.env.BASE_URL + 'assets/models/';

/** How hard each kind of painted light glows. Lit windows and lamps must be the brightest things in a dark town. */
const GLOW_GAIN: Record<string, number> = { amber: 2.6, teal: 2.2, cold: 2.2, violet: 2.6, red: 3 };

function tune(m: MeshStandardMaterial, info: AssetInfo, aniso: number): void {
  // generated models come out more metallic than they look: bare metal goes black where the town has no sky to reflect
  m.metalness = 0.55; m.envMapIntensity = 0.45;
  // (a material met a second time has its pictures in blocks already, and those are not sent up again)
  for (const t of [m.map, m.normalMap, m.roughnessMap, m.emissiveMap] as (Texture | null)[]) if (t && !(t as { isCompressedTexture?: boolean }).isCompressedTexture) { t.anisotropy = aniso; t.needsUpdate = true; if (LITE) t.onUpdate = letGo; }
  // on a desktop card they are held in its own blocks, a quarter of the memory (compress.ts); a phone keeps them plain
  compressMaps(renderer, m);
  if (m.emissiveMap) { m.emissive.setRGB(1, 1, 1); m.emissiveIntensity = GLOW_GAIN[info.glow.split('+')[0]] ?? 2.5; }
  patch(m, modelPatch);
}

/**
 * On a phone a picture is not kept twice: once the graphics card has it, the copy the page was holding is let go.
 * (Should the card ever lose it, there is nothing to send again: main.ts starts the page afresh.)
 */
function letGo(t: Texture): void {
  t.onUpdate = null as unknown as Texture['onUpdate'];
  (t.image as Partial<ImageBitmap> | null)?.close?.();
}

let index: Record<string, AssetInfo> = {};
/** development: how the models asked for by name so far differ from `listed` ('' when they do not) */
export function strays(listed: string[]): string {
  const missing = [...ASKED].filter((id) => index[id] && !listed.includes(id)), idle = listed.filter((id) => !ASKED.has(id));
  return (missing.length ? `Asked for, not listed: ${missing.join(' ')}. ` : '') + (idle.length ? `Listed, never asked for: ${idle.join(' ')}.` : '');
}

/** Fetch the index and every model in it, or only those named in `only`. `onProgress` is called with 0..1. */
export async function loadAssets(aniso: number, onProgress: (p: number) => void, only?: string[]): Promise<void> {
  index = (await (await fetch(BASE + 'index.json')).json()) as Record<string, AssetInfo>;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const ids = only ? [...new Set(only)].filter((id) => index[id]) : Object.keys(index);
  let done = 0, next = 0;
  if (!ids.length) onProgress(1);
  const one = async (): Promise<void> => {
    while (next < ids.length) {
      const id = ids[next++];
      // (asked for twice, by a guess at the title screen and then by the place picked: fetched once)
      let job = jobs.get(id);
      if (!job) jobs.set(id, job = load(id, index[id], loader, aniso));
      await job;
      onProgress(++done / ids.length);
    }
  };
  await Promise.all(Array.from({ length: 6 }, one));
}
const jobs = new Map<string, Promise<void>>();
async function load(id: string, info: AssetInfo, loader: GLTFLoader, aniso: number): Promise<void> {
  const gltf = await fetchAsset('models', id + '.glb', (url) => loader.loadAsync(url));
  const parts: Asset['parts'] = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    const me = o as Mesh;
    if (!me.isMesh) return;
    const mat = me.material as MeshStandardMaterial; tune(mat, info, aniso);
    parts.push({ geo: me.geometry, mat, at: me.matrixWorld.clone() });
  });
  let far: Part[] | null = null;
  if (info.far && !LITE_FAR) {
    const g2 = await fetchAsset('models', id + '.far.glb', (url) => loader.loadAsync(url));
    far = [];
    g2.scene.updateMatrixWorld(true);
    g2.scene.traverse((o) => { const me = o as Mesh; if (me.isMesh) far!.push({ geo: me.geometry, mat: parts[Math.min(far!.length, parts.length - 1)].mat, at: me.matrixWorld.clone() }); });
  }
  ASSETS[id] = { id, info, parts, far };
}

const outlines = new Map<string, number[]>();
/**
 * The convex outline, seen from above, of everything of a model that lies below `top` metres, as [x, z, ...] in the
 * model's own space: what a body walking past it would meet (a boulder is wider at the knee than where it meets the
 * ground). At most 14 corners.
 */
export function outline(id: string, top: number): number[] {
  const key = id + ':' + Math.round(top * 4);
  let out = outlines.get(key);
  if (out) return out;
  const pts: [number, number][] = [];
  for (const p of ASSETS[id].parts) {
    const pos = p.geo.attributes.position, e = p.at.elements;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (e[1] * x + e[5] * y + e[9] * z + e[13] < top) pts.push([e[0] * x + e[4] * y + e[8] * z + e[12], e[2] * x + e[6] * y + e[10] * z + e[14]]);
    }
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]): [number, number][] => { const h: [number, number][] = []; for (const q of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  const hull = [...half(pts), ...half(pts.slice().reverse())];
  // thinned: the corner that cuts off the least goes first
  while (hull.length > 14) {
    let bi = 0, ba = Infinity;
    for (let i = 0; i < hull.length; i++) { const a = Math.abs(cross(hull[(i + hull.length - 1) % hull.length], hull[i], hull[(i + 1) % hull.length])); if (a < ba) { ba = a; bi = i; } }
    hull.splice(bi, 1);
  }
  out = hull.flat();
  outlines.set(key, out);
  return out;
}

/**
 * A placed model that has a plain copy: which of the two the eye is shown turns on how far off it stands, and which of
 * the two throws its shadow on whether it stands right by the eye (`near`).
 */
interface Lod { hi: Mesh[]; lo: Mesh[]; x: number; y: number; z: number; r: number; far: boolean; near: boolean }
const LODS: Lod[] = [];
/**
 * How far past a model's own reach the eye must be before its plain copy will do (m), and how much nearer before it
 * will not. That is for a thing three or four metres across: a small thing may be plain sooner, a great one later.
 */
const LOD_AT = 26, LOD_BACK = 4;
/** How near the eye a model must stand for its fine copy to throw its shadow (m past its own reach): its plain copy's shadow is a blunter thing, which shows only close to. */
const SHADOW_FINE = 9;

/**
 * One placed copy of a model: shares the model's geometry and materials. A model with a plain copy comes as a group of
 * both: the fine one is all the eye sees of it up close and throws no shadow; the plain one throws the shadow, stops
 * the rain, and from a distance is the model.
 */
export function instance(id: string, x: number, y: number, z: number, rot = 0, sx = 1, sy = sx, sz = sx, tilt?: readonly [number, number]): Object3D {
  const a = ASSETS[id];
  if (!a) throw new Error('unknown model: ' + id);
  const c = Math.cos(rot), s = Math.sin(rot);
  _m.set(c * sx, 0, s * sz, x, 0, sy, 0, y, -s * sx, 0, c * sz, z, 0, 0, 0, 1);
  // (leaned: it is turned and sized where it stands, then tipped about its foot)
  if (tilt) { _m.setPosition(0, 0, 0); _m.premultiply(_t.makeRotationZ(tilt[1])).premultiply(_t.makeRotationX(tilt[0])); _m.setPosition(x, y, z); }
  const make = (p: Part): Mesh => {
    const m = new Mesh(p.geo, p.mat);
    m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; m.matrix.multiplyMatrices(_m, p.at); m.matrixWorld.copy(m.matrix);
    return m;
  };
  if (!a.far) {
    if (a.parts.length === 1) { const m = make(a.parts[0]); m.layers.enable(RAIN_LAYER); return m; }
    const g = new Group(); g.matrixAutoUpdate = false;
    for (const p of a.parts) { const m = make(p); m.layers.enable(RAIN_LAYER); g.add(m); }
    return g;
  }
  const g = new Group(); g.matrixAutoUpdate = false;
  // (`hi`: a mirror floor shows the plain copy in its place, however near: engine/mirror.ts)
  const hi = a.parts.map((p) => { const m = make(p); m.castShadow = false; m.userData.hi = true; g.add(m); return m; });
  const lo = a.far.map((p) => { const m = make(p); m.layers.set(SHADOW_LAYER); m.layers.enable(RAIN_LAYER); g.add(m); return m; });
  const sz3 = a.info.size;
  LODS.push({ hi, lo, x, y: y + sz3[1] * sy * 0.5, z, r: 0.5 * Math.hypot(sz3[0] * sx, sz3[1] * sy, sz3[2] * sz), far: false, near: false });
  return g;
}

/**
 * Every frame: show each placed model fine or plain, by how far the eye (at x, y, z) is from it. `k` scales how far
 * the fine copies are kept (a picture drawn small needs them less far).
 */
export function updateLods(x: number, y: number, z: number, k = 1): void {
  for (const l of LODS) {
    const d = Math.hypot(l.x - x, l.y - y, l.z - z) - l.r, at = LOD_AT * k * Math.min(1.25, Math.max(0.5, l.r / 3.5)), far = d > (l.far ? at - LOD_BACK : at);
    if (far !== l.far) {
      l.far = far;
      for (const m of l.hi) m.visible = !far;
      for (const m of l.lo) if (far) m.layers.enable(0); else m.layers.disable(0);
    }
    const near = !LITE && d < (l.near ? SHADOW_FINE + 2 : SHADOW_FINE);
    if (near !== l.near) {
      l.near = near;
      for (const m of l.hi) m.castShadow = near;
      for (const m of l.lo) m.castShadow = !near;
    }
  }
}
