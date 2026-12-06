// The rescue: the knight cannot lose. It is Evensong's, brought over as it is there (evensong/src/cine/rescue.js and
// rescue_props.js): when the knight falls, the place goes dark, a stage lamp clunks on over them, a woman nobody sees
// says one of two things, a red carton of fries (no print on it) falls down the beam onto their chest, and when it
// reaches them they are whole again and get up where they fell. The fight goes on where it was: whoever felled them
// has kept what they had taken from it.
//
// The level holds the fall for a moment in the play camera first (RESCUE.wait), then, in seconds:
//    0.00  from high over them, looking down: the place has gone dark. On 0.12 a lamp clunks on over them: a circle
//          of white with the knight lying in it. Her line begins (0.40).
//    1.15  from the floor by their head, up the beam: out of the light high above a red carton falls (1.20), the lens
//          tilting down with it
//    2.50  low beside them: it lands on their chest (about 2.8), stands there a breath, and goes up in warm light; they
//          are whole again and begin to get up
//    3.30  they get up inside the circle; the lamp clunks off (3.80) and the place comes back; the lens comes round to
//          where the play camera will be. 4.60 the end.
// The knight is not moved. What felled them is, if it is the hall's keeper and stands nearer than RESCUE.keep: back
// along the line between them (in the cut that opens it), so the lens has room and the knight a moment when it ends.
import { BufferGeometry, Color, Float32BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Music } from '../audio/music';
import { Sound } from '../audio/sound';
import type { Keeper } from '../boss/boss';
import { R, RS, TAU, clamp, lerp, sat } from '../core/math';
import { Lights, type LightSrc } from '../engine/lights';
import { BODY, patch } from '../engine/materials';
import { FX } from '../engine/particles';
import { GRADEU } from '../engine/post/shaders';
import { scene } from '../engine/post/pipeline';
import { SHAKE } from '../engine/view';
import { Foes } from '../foes/foes';
import type { Hero } from '../hero/hero';
import { VFX, type Fx } from '../vfx/stage';
import type { NavField } from '../world/nav';
import type { Piece, Shot, View } from './cine';

/** Seconds the fall is left in the play camera before it starts; seconds after it nothing can hurt the knight; the least room between them and the keeper while it plays (m). */
export const RESCUE = { wait: 0.7, grace: 1.5, keep: 7.5 };
/**
 * `dim`: how much of the place's own light the eye is given while it plays (the level closes its exposure by this, and
 * by more where there is more light to lose). `gain`: what the level says back: how much less the eye is taking in here
 * than it would in the hall the lamp was set for, so that the lamp and its beam look the same wherever the knight falls.
 */
export const Rescue = { dim: 1, gain: 1 };
/**
 * What she says, in turn (the first fall always has the first): when the take begins (s), the words as they are written
 * under the picture, and where in the take they are heard (the second opens on a sigh).
 */
const LINES = [
  { name: 'vo_save', at: 0.4, text: 'i need to save you too?', from: 0, to: 1.8 },
  { name: 'vo_fries', at: 0.2, text: 'what a waste of fries', from: 0.95, to: 2.7 },
] as const;
/** The lamp: how high it hangs over the floor, the circle it makes (m), its white, how strong it is (candela), where the light that does the work hangs, and how far round the circle the floor is kept dark (m). */
const SPOT = { height: 18, radius: 1.45, color: [1, 0.95, 0.86] as const, lamp: 200, at: 4.7, round: 9 };
/** The carton's fall: it comes out of the light `from` metres up at `drop` seconds, and against the air: it would come no faster than `vt` m/s however far it fell. */
const DROP = { drop: 1.2, from: 9, vt: 9 }, G = 9.8;
/** The carton: a real medium carton's sizes (m), all of it times `scale` so that it reads falling in a wide shot. */
const FRIES = { scale: 1.6, color: 0xc0181b, fries: 26 };
const GOLD = [1, 0.66, 0.26] as const;

// ---------------------------------------------------------------------------------------------------------- the beam
// A narrow cone of light from the lamp down to its circle, in the air: thinner toward the floor, dust drifting in it.
//   uK.x: how bright
const BEAM = /* glsl */ `
void medium(vec3 p, out vec3 em, out vec3 sc, out vec3 ex){
  em = vec3(0.); sc = vec3(0.); ex = vec3(0.);
  float h = (1. - p.y)*.5, R = mix(.05, 1., h), r = length(p.xz)/R;
  if (r > 1.) return;
  float hm = h*${SPOT.height.toFixed(1)};
  float edge = 1. - smoothstep(.72, 1., r), core = .55 + .45*(1. - r*r);
  float near = clamp(1./R, 1., 6.), dark = smoothstep(.5, 5., hm);
  float dust = .68 + .64*grain(vec3(p.x*3.1 + uSeed, hm*.55 - uAge*.12, p.z*3.1));
  float foot = mix(.28, 1., smoothstep(0., 3.5, ${SPOT.height.toFixed(1)} - hm));     // (thin near the floor: the lens stands there)
  em = vec3(${SPOT.color.join(', ')})*(edge*core*near*dark*dust*foot*uK.x);
}`;
// Its circle on the floor, with a hard edge as a stage lamp's has: what lies in it is seen as the lamp shows it, and the
// floor round it is kept dark (the light that does the lamp's work is a bare one, and would light the floor all round).
//   uK.x: how bright; uK.y: how much the eye is taking in here beside the hall it was set for
const POOL = /* glsl */ `
vec4 mark(vec3 q, vec3 P, vec3 scn){
  float away = length(q.xz), r = away/${((SPOT.radius * 1.16) / SPOT.round).toFixed(4)}, rim = smoothstep(.86, 1., r), lift = .6 + .4*(1. - min(r*r, 1.));
  // (what is dark is lifted a great deal, what is already pale (snow) much less: a circle of light, not a white hole)
  float pale = dot(scn, vec3(.3, .6, .1))*uK.y;
  vec3 add = vec3(${SPOT.color.join(', ')})*(scn*3./(1. + 2.*pale) + .03)*((1. - rim)*lift*uK.x);
  float shade = mix(.2, 1., smoothstep(.3, 1., away));
  return vec4(add, mix(1., mix(1., shade, rim), min(uK.x, 1.)));
}`;
VFX.volume('spotbeam', BEAM, { steps: 22, pool: 1, order: 12 });
VFX.decal('spotpool', POOL, { pool: 1, order: 3 });

// ---------------------------------------------------------------------------------------------------------- the carton
/** A deterministic random source (mulberry32), so the carton is the same carton on every load. */
function rng(seed: number): () => number { let s = seed >>> 0; return () => { let t = (s += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const _c = new Color(), _v = new Vector3();
const lin = (hex: number): Color => new Color(hex).convertSRGBToLinear();

interface Shape { H: { back: number; corner: number; mid: number }; half(y: number): [number, number]; point(i: number, a: number, b: number, r: number, out: number[]): number[]; top(xn: number, zn: number): number; R: number; T: number; N: number; ROWS: number }
/**
 * The carton's walls: a tapered tube with rounded corners, thick board (an outside, an inside and the cut edge between
 * them) and a bottom. The top edge is high at the back, slopes down the sides, and dips in an arc across the front.
 */
function cartonShape(S: number): Shape {
  const H = { back: 0.128 * S, corner: 0.097 * S, mid: 0.072 * S };
  const W0 = 0.074 * S, D0 = 0.043 * S, W1 = 0.108 * S, D1 = 0.066 * S, Rr = 0.0075 * S, T = 0.0016 * S;
  const EDGE = 14, ARC = 9, N = 4 * (EDGE + ARC), ROWS = 12;
  const half = (y: number): [number, number] => { const k = y / H.back; return [(W0 + (W1 - W0) * k) / 2, (D0 + (D1 - D0) * k) / 2]; };
  // a point of the rounded rectangle of half sizes a, b (corner radius r): sample i of N, going round, starting on the front's left
  const point = (i: number, a: number, b: number, r: number, out: number[]): number[] => {
    const seg = Math.floor(i / (EDGE + ARC)), j = i % (EDGE + ARC);
    const sx = [1, 0, -1, 0][seg], sz = [0, -1, 0, 1][seg], nx = [0, 1, 0, -1][seg], nz = [1, 0, -1, 0][seg];
    const along = seg % 2 === 0 ? a - r : b - r, off = seg % 2 === 0 ? b : a;
    if (j < EDGE) { const t = -along + (2 * along) * (j / EDGE); out[0] = nx * off + sx * t; out[1] = nz * off + sz * t; return out; }
    const u = (j - EDGE) / ARC, ang = Math.atan2(nz, nx) - u * Math.PI / 2, cx = nx * (off - r) + sx * along, cz = nz * (off - r) + sz * along;
    out[0] = cx + Math.cos(ang) * r; out[1] = cz + Math.sin(ang) * r; return out;
  };
  const top = (xn: number, zn: number): number => {
    const ax = Math.min(1, Math.abs(xn)), front = H.mid + (H.corner - H.mid) * Math.pow(ax, 2.3), back = H.back + 0.004 * S * (1 - ax * ax), s = (zn + 1) / 2;
    return back + (front - back) * (s * s * (3 - 2 * s));
  };
  return { H, half, point, top, R: Rr, T, N, ROWS };
}
function cartonGeometry(S: number): { geometry: BufferGeometry; shape: Shape } {
  const C = cartonShape(S), { N, ROWS, T } = C, Rr = C.R, p = [0, 0];
  const pos: number[] = [], idx: number[] = [], geoms: BufferGeometry[] = [], heights: number[] = [];
  const [aTop, bTop] = C.half(C.H.back);
  for (let i = 0; i < N; i++) { C.point(i, aTop, bTop, Rr, p); heights.push(C.top(p[0] / aTop, p[1] / bTop)); }
  // one wall surface: inset 0 (outside) or T (inside), from y0 up to the top edge
  const wall = (inset: number, y0: number, flip: boolean): void => {
    const base = pos.length / 3;
    for (let j = 0; j <= ROWS; j++) for (let i = 0; i < N; i++) {
      const h = heights[i], y = y0 + (h - y0) * (j / ROWS), [a, b] = C.half(y);
      C.point(i, a - inset, b - inset, Rr - inset * 0.8, p); pos.push(p[0], y, p[1]);
    }
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < N; i++) {
      const i1 = (i + 1) % N, a = base + j * N + i, b = base + j * N + i1, c = base + (j + 1) * N + i, d = base + (j + 1) * N + i1;
      if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
  };
  // colour (linear): the printed red outside, a little darker toward the foot; inside, the same red in its own shade;
  // the cut edge along the top shows the board's pale core, as real paperboard does
  const RED = lin(FRIES.color), INSIDE = lin(0x9e1216), EDGE = lin(0xe8dfd2), FOOT = lin(0x8e1013);
  const finish = (paint: (y: number, c: Color) => void): void => {
    const g = new BufferGeometry(), P = pos.splice(0), cols: number[] = [];
    for (let i = 0; i < P.length; i += 3) { paint(P[i + 1], _c); cols.push(_c.r, _c.g, _c.b); }
    g.setAttribute('position', new Float32BufferAttribute(P, 3)); g.setAttribute('color', new Float32BufferAttribute(cols, 3));
    g.setIndex(idx.splice(0)); g.computeVertexNormals(); geoms.push(g);
  };
  const H = C.H.back;
  wall(0, 0, false); finish((y, c) => c.copy(FOOT).lerp(RED, Math.min(1, 0.35 + y / (H * 0.45))));
  wall(T, T, true); finish((y, c) => c.copy(INSIDE).multiplyScalar(0.7 + 0.3 * Math.min(1, y / H)));
  // the cut edge along the top: outside ring to inside ring
  for (let i = 0; i < N; i++) {
    const h = heights[i], [a, b] = C.half(h);
    C.point(i, a, b, Rr, p); pos.push(p[0], h, p[1]);
    C.point(i, a - T, b - T, Rr - T * 0.8, p); pos.push(p[0], h, p[1]);
  }
  for (let i = 0; i < N; i++) { const i1 = (i + 1) % N, o = 2 * i, q = 2 * i1; idx.push(o, q + 1, o + 1, o, q, q + 1); }
  finish((_y, c) => c.copy(EDGE));
  // the bottom: outside (facing down) and inside (facing up)
  for (const [y, inset, up] of [[0, 0, false], [T, T, true]] as const) {
    const [a, b] = C.half(y); pos.push(0, y, 0);
    for (let i = 0; i < N; i++) { C.point(i, a - inset, b - inset, Rr - inset * 0.8, p); pos.push(p[0], y, p[1]); }
    for (let i = 0; i < N; i++) { const i1 = (i + 1) % N; if (up) idx.push(0, 1 + i, 1 + i1); else idx.push(0, 1 + i1, 1 + i); }
    finish((_y, c) => c.copy(up ? INSIDE : FOOT).multiplyScalar(up ? 0.6 : 1));
  }
  const g = mergeGeometries(geoms, false); for (const x of geoms) x.dispose();
  return { geometry: g, shape: C };
}
/**
 * The fries: square sticks with softened edges, pale gold, a little browner at their ends, each its own shade and
 * thickness. They stand in four rows (seven, six, seven, six, back to front), their feet higher toward the back where
 * the carton is wider, and fan out above the rim as fries in a carton do, the back rows tallest.
 */
function friesGeometry(S: number, C: Shape, n: number): BufferGeometry {
  const r = rng(11), geoms: BufferGeometry[] = [];
  const rows = [
    { z: -0.72, n: 7, foot: 0.09, up: [0.026, 0.045] }, { z: -0.24, n: 6, foot: 0.08, up: [0.022, 0.04] },
    { z: 0.24, n: 7, foot: 0.069, up: [0.017, 0.034] }, { z: 0.72, n: 6, foot: 0.057, up: [0.012, 0.028] },
  ];
  const pale = lin(0xf6d77e), gold = lin(0xeec05c), deep = lin(0xdfa947), tip = lin(0xc58a36);
  const up = new Vector3(0, 1, 0), q = new Quaternion(), twist = new Quaternion(), m = new Matrix4(), a = new Vector3(), b = new Vector3();
  let made = 0;
  for (const row of rows) for (let k = 0; k < row.n && made < n; k++, made++) {
    const half = row.n === 7 ? 0.74 : 0.62, u = -half + (2 * half) * (k / (row.n - 1));
    const ju = (r() - 0.5) * 0.02, jv = (r() - 0.5) * 0.06;
    const w = (0.0068 + 0.0016 * r()) * S, yb = (row.foot + (r() - 0.5) * 0.008) * S, [aB, bB] = C.half(yb);
    a.set((u + ju) * aB, yb, (row.z + jv) * bB * 0.86);
    const rimY = C.top(u, row.z), above = (row.up[0] + (row.up[1] - row.up[0]) * r()) * S, yTop = rimY + above, [aY, bY] = C.half(yTop);
    // above the rim they fan: outward a little more than the carton widens, each with a lean of its own
    const fan = 1.1 + 0.12 * r(), lx = (r() - 0.5) * 0.09, lz = (r() - 0.5) * 0.1;
    b.set(clamp((u + ju) * fan + lx, -0.97, 0.97) * aY, yTop, clamp((row.z + jv) * fan + lz, -0.95, 0.95) * bY * 0.86);
    const len = a.distanceTo(b), g = new RoundedBoxGeometry(w, len, w * (0.9 + 0.2 * r()), 2, w * 0.22);
    // colour along its length: the body pale to deep gold (each fry its own), its ends browned, the top end more
    const shade = r(), body = pale.clone().lerp(gold, Math.min(1, shade * 1.4)).lerp(deep, Math.max(0, shade - 0.7)), cols: number[] = [], P = g.attributes.position;
    const brown = 0.45 + 0.4 * r();
    for (let i = 0; i < P.count; i++) {
      const t = P.getY(i) / len + 0.5, end = t > 0.5 ? Math.max(0, (t - 0.88) / 0.12) : Math.max(0, (0.1 - t) / 0.1) * 0.5;
      _c.copy(body).lerp(tip, end * end * brown); cols.push(_c.r, _c.g, _c.b);
    }
    g.setAttribute('color', new Float32BufferAttribute(cols, 3));
    const turn = (r() - 0.5) * 0.5; q.setFromUnitVectors(up, _v.copy(b).sub(a).normalize()); twist.setFromAxisAngle(up, turn);
    m.compose(_v.copy(a).add(b).multiplyScalar(0.5), q.multiply(twist), new Vector3(1, 1, 1));
    g.applyMatrix4(m); geoms.push(g.index ? g.toNonIndexed() : g);
  }
  const g = mergeGeometries(geoms, false); for (const x of geoms) x.dispose();
  return g;
}

/** The rescue's things, made once, the first time they are wanted, and kept hidden between rescues. */
interface Props { carton: Group; board: MeshStandardMaterial; fry: MeshStandardMaterial; height: number; lamp: LightSrc }
let props: Props | null = null;
function things(): Props {
  if (props) return props;
  const { geometry: cg, shape } = cartonGeometry(FRIES.scale), fg = friesGeometry(FRIES.scale, shape, FRIES.fries);
  // (a body: the place lays no snow or rime on it, and takes none of its colour)
  const board = patch(new MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.62, metalness: 0, envMapIntensity: 0.4 }), BODY);
  const fry = patch(new MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.7, metalness: 0, envMapIntensity: 0.4 }), BODY);
  const carton = new Group();
  for (const m of [new Mesh(cg.index ? cg.toNonIndexed() : cg, board), new Mesh(fg, fry)]) { m.geometry.computeVertexNormals(); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; carton.add(m); }
  carton.visible = false; scene.add(carton);
  const lamp = Lights.add(0, 0, 0, SPOT.color[0], SPOT.color[1], SPOT.color[2], 0, 9.5, 0); lamp.on = 0; lamp.glow = 0.1;
  (lamp as LightSrc & { prio?: number }).prio = 40;
  return (props = { carton, board, fry, height: shape.H.back, lamp });
}
let warming = 0;
/** The level calls this when it is built: the rescue's things are made, and drawn once out of sight, so the first fall does not wait on them. */
export function rescueWarm(): void { const P = things(); P.carton.position.set(0, -500, 0); burst(P, 0); P.carton.visible = true; warming = 4; }
/** ...and this every frame. */
export function rescueIdle(): void { if (warming > 0 && --warming === 0 && props && !shownNow) props.carton.visible = false; }
let shownNow = false;
/** The carton giving itself up as light: k 0..1 (1 = gone). It warms to gold as it shrinks away. */
function burst(P: Props, k: number): void {
  const s = k <= 0 ? 1 : Math.max(0.001, 1 - k * k * (3 - 2 * k)), glow = k > 0 ? Math.sin(Math.min(1, k * 1.25) * Math.PI) : 0;
  P.carton.scale.setScalar(s);
  for (const m of [P.board, P.fry]) m.emissive.setRGB(GOLD[0], GOLD[1], GOLD[2]).multiplyScalar(2.4 * glow);
  if (k >= 1) P.carton.visible = false;
}

// ---------------------------------------------------------------------------------------------------------- the piece
const smoother = (x: number): number => { const u = sat(x); return u * u * u * (u * (u * 6 - 15) + 10); };
/** A value keyed at times, straight between them. */
function keyed(keys: ReadonlyArray<readonly [number, number]>, t: number): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) if (t < keys[i][0]) { const a = keys[i - 1], b = keys[i]; return lerp(a[1], b[1], (t - a[0]) / Math.max(1e-6, b[0] - a[0])); }
  return keys[keys.length - 1][1];
}
// fallen in t seconds from rest with drag: vt^2 / g * ln(cosh(g t / vt))
const fell = (t: number): number => (DROP.vt * DROP.vt / G) * Math.log(Math.cosh(G * t / DROP.vt));
const FALL_T = ((): number => { const h = DROP.from - 0.35; let lo = 0, hi = 6; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (fell(m) < h) lo = m; else hi = m; } return hi; })();
const LAND = DROP.drop + FALL_T, GO = LAND + 0.32, END = 4.6;
const LEVEL = [[0, 0], [0.11, 0], [0.12, 1], [0.15, 0.55], [0.18, 1], [3.79, 1], [3.8, 0.5], [3.84, 0.15], [3.92, 0]] as const;
// (the place falls away; the picture flares as the carton goes into them; the place comes back as the lamp goes)
const DARK = 0.3, EYE = [[0, DARK], [GO - 0.01, DARK], [GO + 0.04, DARK * 1.5], [GO + 0.6, DARK], [3.8, DARK], [4.3, 1]] as const;

/**
 * The piece. `b`: the hall's keeper, if she is in the fight (she leaves off, and is put back if she stands too near);
 * `n`: how many times the knight has been given back already (which line is said).
 */
export function rescue(h: Hero, nav: NavField, b: Keeper | null, n: number): Piece {
  const P = things(), say = LINES[n % LINES.length];
  const chest = new Vector3(), head = new Vector3(), hips = new Vector3(), drop = new Vector3(), live = new Vector3();
  let fx = 0, fz = 1, sx = 1, sz = 0, side = 0, y0 = h.y, land = h.y + 0.3, top = DROP.from;
  // where they lie, and a frame of reference on them: `f` from their head toward their feet, `s` to the side of them
  // that has the more room (the lens stands there). They may still be going down when it begins: it is measured again
  // as the carton appears, when they have come to rest, and every shot from then on stands on that.
  const measure = (): void => {
    if (!h.joint('torso', chest) && !h.joint('chest', chest)) chest.set(h.x, h.y + 0.25, h.z);
    if (!h.joint('head', head)) head.set(h.x - Math.sin(h.yaw) * 0.8, h.y + 0.2, h.z - Math.cos(h.yaw) * 0.8);
    if (!h.joint('hips', hips)) hips.set(h.x, h.y + 0.2, h.z);
    y0 = nav.isGround(chest.x, chest.z) ? nav.height(chest.x, chest.z) : h.y;
    const dx = hips.x - head.x, dz = hips.z - head.z, l = Math.hypot(dx, dz);
    if (l > 0.15) { fx = dx / l; fz = dz / l; } else { fx = Math.sin(h.yaw); fz = Math.cos(h.yaw); }
    sx = -fz; sz = fx;
    if (!side) {
      const room = (k: number): number => { const x = chest.x + sx * k * 2.6, z = chest.z + sz * k * 2.6; return nav.isGround(x, z) ? nav.sdf(x, z) : -9; };
      side = room(1) >= room(-1) ? 1 : -1;
    }
    sx *= side; sz *= side;
    land = Math.max(chest.y + 0.15, y0 + 0.3);      // (the top of their breastplate, lying)
  };
  measure();
  // a place for the lens, given from where they lie: drawn in toward them if a wall stands where it would be
  const at = (along: number, sd: number, y: number): [number, number, number] => {
    for (const k of [1, 0.8, 0.62, 0.46]) {
      const x = chest.x + (fx * along + sx * sd) * k, z = chest.z + (fz * along + sz * sd) * k;
      if (k < 0.5 || (nav.isGround(x, z) && nav.sdf(x, z) > 0.45)) return [x, y0 + y, z];
    }
    return [chest.x, y0 + y, chest.z];
  };
  const cartonAt = (out: Vector3, T: number): Vector3 => out.set(chest.x, Math.max(land, top - fell(Math.max(0, T - DROP.drop))), chest.z);
  const view = (p: [number, number, number], x: number, y: number, z: number, fov: number): View => [p[0], p[1], p[2], x, y, z, fov] as unknown as View;
  const still = (v: View): { from: View; to: View } => ({ from: v, to: v });
  const first = view(at(3.3, 1.5, 6.2), chest.x, chest.y + 0.1, chest.z, 36);
  const shots: Shot[] = [
    // from high over their feet and to one side, outside the beam, looking down through the dark at them
    { dur: 1.15, ...still(first), ease: 'even' },
    // on the floor beside their head, outside the beam: up it, and down again with what falls
    { dur: 1.35, ...still(first), ease: 'even', apert: 0.05 },
    // low beside them: it comes in at the top and the lens comes down with it onto their chest
    { dur: 0.8, ...still(first), ease: 'even', apert: 0.07 },
    // they get up inside the circle, and the lens comes round to the play camera
    { dur: END - 3.3, ...still(first), ease: 'even' },
  ];
  let beam: Fx | null = null, pool: Fx | null = null, wind = 0, healed = false, shown = false, ai = true;
  const lampAt = (k: number): void => {
    // (the light that does its work hangs a little to the lens's side of them: what stands on them is lit on the face the lens sees)
    const L = P.lamp; L.x = chest.x + sx * 2.1; L.y = y0 + SPOT.at; L.z = chest.z + sz * 2.1; L.i = SPOT.lamp * k * Rescue.gain; L.on = k > 0.001 ? 1 : 0;
    if (beam && beam.live) beam.u.uK.value.set(0.045 * k * Rescue.gain, 0, 0, 0);
    if (pool && pool.live) pool.u.uK.value.set(k, 1 / Rescue.gain, 0, 0);
  };
  // the beam and its circle, stood over where they lie
  const stand = (): void => {
    if (beam && beam.live) VFX.place(beam, chest.x, y0 + SPOT.height / 2, chest.z, 0, SPOT.radius, SPOT.height / 2, SPOT.radius);
    if (pool && pool.live) VFX.place(pool, chest.x, y0 + 0.4, chest.z, 0, SPOT.round, 1.4, SPOT.round);
  };
  const off = (): void => { P.carton.visible = shownNow = false; P.lamp.i = 0; P.lamp.on = 0; if (beam && beam.live) VFX.kill(beam); if (pool && pool.live) VFX.kill(pool); Rescue.dim = Rescue.gain = 1; };
  const heal = (): void => {
    if (healed) return; healed = true;
    if (h.dead) h.raise();
  };
  return {
    shots, land: 0.85,
    lines: [[say.at + say.from, say.at + say.to + 0.35, say.text]],
    begin() {
      for (const f of Foes.list) if ((f as unknown) !== b) { f.hold = true; if (f.state === 'chase' || f.state === 'alert') f.state = 'idle'; }
      if (b && b.alive) {
        ai = b.ai; b.rest(END + 1); b.ai = false;
        // her place: back along the line between them if she is near (the cut hides it), facing them
        let dx = b.x - h.x, dz = b.z - h.z; const d = Math.hypot(dx, dz);
        if (d < RESCUE.keep && b.state !== 'stagger') {
          if (d > 0.2) { dx /= d; dz /= d; } else { dx = Math.sin(h.yaw); dz = Math.cos(h.yaw); }
          for (const [ux, uz] of [[dx, dz], [-dz, dx], [dz, -dx], [-dx, -dz]]) {
            const x = h.x + ux * RESCUE.keep, z = h.z + uz * RESCUE.keep;
            if (nav.isGround(x, z) && nav.sdf(x, z) > 2.6) { b.put(x, z, Math.atan2(h.x - x, h.z - z)); break; }
          }
        }
      }
      GRADEU.uHurt.value = 0; Rescue.dim = DARK;
      beam = VFX.spawn('spotbeam', chest.x, y0 + SPOT.height / 2, chest.z, 0, SPOT.radius, SPOT.height / 2, SPOT.radius, END + 1);
      pool = VFX.spawn('spotpool', chest.x, y0 + 0.4, chest.z, 0, SPOT.round, 1.4, SPOT.round, END + 1);
      lampAt(0); Music.under(4);
    },
    cues: [
      [0.08, () => Sound.at('spot_on', chest.x, chest.z, 1, 1)],
      [say.at, () => { Sound.say(say.name, 1, 0.12); }],
      [DROP.drop, () => {
        measure(); top = land + fell(FALL_T);                     // where they have come to rest: the carton falls onto that
        P.carton.visible = shown = shownNow = true; burst(P, 0); cartonAt(drop, DROP.drop); P.carton.position.copy(drop);
        stand();
      }],
      [LAND, () => { SHAKE.add(0.05); Sound.at('plate_rise', chest.x, chest.z, 0.35, 1.5); }],
      // The carton goes into them: it sinks into the breastplate as it turns to gold and is gone; at that moment gold
      // sparks are thrown up off their chest and fall back round them, embers rise, the picture flares, and the heal
      // sounds. Then, as they get up, pale gold motes wind up round them from their feet to over their head.
      [GO, () => {
        const x = chest.x, y = land + 0.06, z = chest.z;
        // (fine ones: the lens is an arm's length from them)
        for (let i = FX.n(70); i > 0; i--) { const a = R(TAU), u = R(0.15, 1), v = R(1.5, 5.2), q = Math.sqrt(1 - u * u), k = R(0.7, 1.5); FX.add.spawn(x + RS(0.1), y + RS(0.06), z + RS(0.1), Math.cos(a) * q * v, u * v + 0.6, Math.sin(a) * q * v, R(0.35, 1.05), R(0.012, 0.026), 3.4 * k, 2.3 * k, 0.8 * k, 13, 0, y0, 1); }
        for (let i = FX.n(36); i > 0; i--) FX.add.spawn(x + RS(0.5), y + R(0, 0.3), z + RS(0.5), RS(0.5), R(0.5, 2.2), RS(0.5), R(0.9, 1.8), R(0.03, 0.055), 3 * R(0.6, 1.2), 1.7, 0.45, -0.6, 0.5, -1e3, 0.8);
        for (let i = FX.n(100); i > 0; i--) { const a = R(TAU), r = R(0.1, 0.9); FX.add.spawn(x + Math.cos(a) * r, y + R(0.1, 0.5), z + Math.sin(a) * r, Math.cos(a) * R(0.2, 1.2), R(0.4, 1.6), Math.sin(a) * R(0.2, 1.2), R(0.7, 1.5), R(0.02, 0.04), 2.6, 2, 0.9, -0.3, 0.8, -1e3, 0); }
        VFX.flash(x, y + 0.5, z, GOLD[0], GOLD[1], GOLD[2], 15 * Rescue.gain, 6, 0.55, { pow: 1.4, glow: 0.9 });
        SHAKE.add(0.1); Sound.at('rescue_heal', x, z, 1, 1);
      }],
      [GO + 0.08, heal],
      [3.62, () => Sound.at('spot_off', chest.x, chest.z, 1, 1)],
    ],
    tick(t, dt) {
      void dt;
      Rescue.dim = keyed(EYE, t);
      // a follow spot: on them while they come to rest, then still
      if (t < DROP.drop) { if (!h.joint('torso', live)) live.copy(chest); chest.lerp(live, 0.35); }
      lampAt(keyed(LEVEL, t));
      if (t < DROP.drop) stand();
      // the carton: it turns a little as it falls; it stands on them a breath; it sinks into them as warm light
      if (shown && t < GO) {
        cartonAt(drop, t); P.carton.position.copy(drop);
        const k = Math.min(t, LAND) - DROP.drop;
        if (t < LAND) P.carton.rotation.set(0.35 * Math.sin(k * 2.1), 0.6 + k * 1.3, 0.25 * Math.sin(k * 1.7 + 1)); else P.carton.rotation.set(0, 0.6 + FALL_T * 1.3, 0);
      } else if (shown && t < GO + 0.28) { const u = (t - GO) / 0.28; burst(P, u); P.carton.position.y = land - P.height * 0.55 * u * u; }
      else if (shown && P.carton.visible && t >= GO + 0.28) burst(P, 1);
      // the light they were given, leaving them slowly as they get up
      if (t > GO + 0.1 && t < GO + 1.35 && (wind++ % 2) === 0) {
        const u = (t - GO - 0.1) / 1.25, a = (t - GO) * 10, hy = 0.08 + u * 2, r = 0.6 - 0.3 * u;
        if (!h.joint('hips', hips)) hips.set(h.x, h.y, h.z);
        for (const k of [0, Math.PI]) FX.add.spawn(hips.x + Math.cos(a + k) * r, y0 + hy, hips.z + Math.sin(a + k) * r, 0, 0.25, 0, R(0.5, 0.9), R(0.025, 0.04), k ? 3 : 2.8, k ? 2.6 : 2, k ? 1.6 : 0.8, -0.2, 0.5, -1e3, 0);
      }
      // the lens
      const ty = (t < DROP.drop ? y0 + DROP.from + 1.2 : cartonAt(drop, t).y);
      if (t < 1.15) { const u = t; if (!h.joint('torso', live)) live.copy(chest); shots[0].from = shots[0].to = view(at(3.3 + u * 0.1, 1.5, 6.2 - u * 0.35), live.x, live.y + 0.1, live.z, lerp(36, 34, u / 1.15)); }
      else if (t < 2.5) { const u = t - 1.15; shots[1].from = shots[1].to = view(at(-0.9, 2.5, 0.32 + u * 0.03), chest.x + sx * 0.1, ty - 0.35, chest.z + sz * 0.1, lerp(46, 42, u / 1.2)); }
      else if (t < 3.3) {
        const u = t - 2.5, k = smoother((t - 2.5) / Math.max(0.1, LAND - 2.5));
        shots[2].from = shots[2].to = view(at(0.2, 1.85 - u * 0.08, 0.62 + u * 0.02), chest.x + sx * 0.05, lerp(Math.min(ty - 0.15, chest.y + 1.4), land + 0.1, k), chest.z + sz * 0.05, 31);
      } else { const u = t - 3.3; if (!h.joint('torso', live)) live.copy(chest); shots[3].from = shots[3].to = view(at(2.6 - u * 0.3, 2 + u * 0.2, 0.6 + u * 0.35), live.x, live.y + 0.25, live.z, 40); }
    },
    end(skipped) {
      if (skipped) { Sound.hush(say.name); }
      off();
      // (a skip lands here before the carton has: they are simply on their feet)
      if (h.dead) h.revive(h.x, h.z, h.yaw);
      h.spare(RESCUE.grace);
      for (const f of Foes.list) if ((f as unknown) !== b) f.hold = false;
      if (b && b.alive) { b.ai = ai; b.rest(0.7); }
    },
  };
}
