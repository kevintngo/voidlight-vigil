// The temple's own masonry: what the generated pieces (the portal, the wall bays, the columns, the gate) stand in and
// against. The great stair and the forecourt's retaining walls; the facade behind the portal; the nave's walls, floor
// and roof, the vault under the roof that the columns carry, and the lancets high in its walls that the moon comes in
// by; the gate's wall
// and the passage down through it; the round hall's floor, drum and dome, open at the crown. Plain dressed stone and
// old hull plate, in the tiling sets made for it: every surface a player's eye rests on has a model in front of it.
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Matrix4, Mesh, MeshStandardMaterial, Quaternion, RepeatWrapping, SRGBColorSpace, Vector3, type Group, type Material, type Object3D } from 'three';
import { vnoise } from '../../core/math';
import { TEX, patch, std } from '../../engine/materials';
import type { NavField } from '../nav';
import { EYE_Y, DESCENT, FACE, FLOOR, GATE, HALL, KEY, NAVE, STAIR, COURT } from './plan';

/** Triangles gathered for one material. Texture coordinates are laid from the world, so courses of stone run on across pieces. */
class Acc {
  p: number[] = []; n: number[] = []; u: number[] = []; i: number[] = [];
  /** `solid`: its boxes stand in a body's way (SOLIDS) */
  constructor(readonly tile: number, readonly solid = true) {}
  /** a, b, c, d counter-clockwise seen from the side the face is looked at from */
  quad(a: number[], b: number[], c: number[], d: number[]): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const v0 = this.p.length / 3, ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz), t = this.tile;
    for (const q of [a, b, c, d]) {
      this.p.push(q[0], q[1], q[2]); this.n.push(nx, ny, nz);
      if (ay >= ax && ay >= az) this.u.push(q[0] / t, q[2] / t); else if (ax >= az) this.u.push(q[2] / t, q[1] / t); else this.u.push(q[0] / t, q[1] / t);
    }
    this.i.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
  }
  /** The same, turned whichever way round makes it face along (nx, ny, nz). */
  face(a: number[], b: number[], c: number[], d: number[], nx: number, ny: number, nz: number): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    if ((uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz < 0) this.quad(a, d, c, b); else this.quad(a, b, c, d);
  }
  /** A flat face of any number of corners, in order round it, turned to face along (nx, ny, nz). */
  poly(pts: number[][], nx: number, ny: number, nz: number): void {
    const N = pts.length; if (N < 3) return;
    let ax = 0, ay = 0, az = 0;
    for (let k = 0; k < N; k++) { const a = pts[k], b = pts[(k + 1) % N]; ax += (a[1] - b[1]) * (a[2] + b[2]); ay += (a[2] - b[2]) * (a[0] + b[0]); az += (a[0] - b[0]) * (a[1] + b[1]); }
    const l = Math.hypot(ax, ay, az); if (l < 1e-9) return;
    const flip = ax * nx + ay * ny + az * nz < 0, s = (flip ? -1 : 1) / l, mx = ax * s, my = ay * s, mz = az * s;
    const v0 = this.p.length / 3, bx = Math.abs(mx), by = Math.abs(my), bz = Math.abs(mz), t = this.tile;
    for (const q of pts) {
      this.p.push(q[0], q[1], q[2]); this.n.push(mx, my, mz);
      if (by >= bx && by >= bz) this.u.push(q[0] / t, q[2] / t); else if (bx >= bz) this.u.push(q[2] / t, q[1] / t); else this.u.push(q[0] / t, q[1] / t);
    }
    for (let k = 1; k + 1 < N; k++) { if (flip) this.i.push(v0, v0 + k + 1, v0 + k); else this.i.push(v0, v0 + k, v0 + k + 1); }
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    if (this.solid) SOLIDS.push([x0, y0, z0, x1, y1, z1]);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
  }
  /** A flat shape stood up facing south (its corners in x and y, counter-clockwise seen from the south), from z0 back to z1 forward. */
  prism(pts: ReadonlyArray<readonly [number, number]>, z0: number, z1: number, back = true): void {
    for (let k = 1; k + 1 < pts.length; k++) {
      const a = pts[0], b = pts[k], c = pts[k + 1];
      this.quad([a[0], a[1], z1], [b[0], b[1], z1], [c[0], c[1], z1], [c[0], c[1], z1]);
      if (back) this.quad([a[0], a[1], z0], [c[0], c[1], z0], [b[0], b[1], z0], [b[0], b[1], z0]);
    }
    for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length]; this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]); }
  }
  /** A pinnacle: a square shaft `w` wide from y0 to y1, and a spire on it to y2. */
  spike(x: number, z: number, w: number, y0: number, y1: number, y2: number): void {
    const h = w / 2, e = h * 1.25;
    this.box(x - h, y0, z - h, x + h, y1, z + h);
    this.box(x - e, y1 - 0.3, z - e, x + e, y1, z + e);
    const c = [[x - e, y1, z + e], [x + e, y1, z + e], [x + e, y1, z - e], [x - e, y1, z - e]], top = [x, y2, z];
    for (let k = 0; k < 4; k++) this.quad(c[k], c[(k + 1) % 4], top, top);
  }
  mesh(group: Group, m: Material, tag?: (me: Mesh) => void): number {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.u), 2)); g.setIndex(new BufferAttribute(new Uint32Array(this.i), 1));
    const me = new Mesh(g, m); me.castShadow = me.receiveShadow = true; me.matrixAutoUpdate = false; group.add(me); tag?.(me);
    return this.i.length / 3;
  }
}

/** Every box of masonry that can stand in a body's way, as [x0, y0, z0, x1, y1, z1]: the map of where a body may go is closed under them (shellWalls). */
const SOLIDS: number[][] = [];

/**
 * The lancets high in the nave's walls, which on the western side the moon comes in by. `at`: where along the wall
 * each is (z) and half its width; `sill`, `head`: above the floor. They are not in the middle of the bays. The moon
 * stands north of west, so its light goes down the nave more than across it, and a column is 3.8 m thick: of every
 * ten metres of wall only three send their light between two columns and not into one, and these are those. From
 * there it comes to the floor on the nave's own middle line.
 * `back`, `up`: the wall is 1.4 m thick, so the way through it is cut along the moon's own line: that far north and
 * that much higher at its outer face than at its inner.
 */
export const MOONWIN = { at: [[-155.1, 1.3], [-144.3, 0.58], [-135.1, 1.3]], sill: 10.4, head: 16.2, back: 2.15, up: 1.75 };
/** How high the nave's vault is over x (it lies on the columns' fanned heads, which end 18.9 m up, 7.4 m out). */
export const vaultY = (x: number): number => FLOOR + 17 + 4.5 * (1 - Math.pow(Math.min(1, Math.abs(x) / NAVE.x1), 1.6));

/**
 * What is painted on the vault between its ribs: the night, deep blue, sown with gilt stars, a few of them great.
 * `gilt`: only the gilt, on black (what little of the fires' light it gives back by itself). Tiles.
 */
function starfield(gilt: boolean): CanvasTexture {
  const S = 512, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d')!, h = (k: number, n: number): number => { const v = Math.sin(k * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v); };
  // (a blue on the green side of ultramarine: firelight on a redder blue turns it plum, and no purple is wanted in here)
  g.fillStyle = gilt ? '#000' : '#081630'; g.fillRect(0, 0, S, S);
  // (the blue is laid on by hand: no two spans of it quite alike)
  if (!gilt) for (let k = 0; k < 150; k++) {
    g.fillStyle = `rgba(${Math.round(8 + 16 * h(k, 1))}, ${Math.round(22 + 30 * h(k, 2))}, ${Math.round(56 + 56 * h(k, 3))}, 0.1)`;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.beginPath(); g.arc(h(k, 4) * S + ox, h(k, 5) * S + oy, 24 + 64 * h(k, 6), 0, 7); g.fill(); }
  }
  const star = (x: number, y: number, r: number, pts: number, turn: number): void => {
    g.beginPath();
    for (let i = 0; i < pts * 2; i++) { const a = turn + (i * Math.PI) / pts, rr = i & 1 ? r * 0.36 : r; g.lineTo(x + Math.sin(a) * rr, y - Math.cos(a) * rr); }
    g.closePath(); g.fill();
  };
  for (let k = 0; k < 54; k++) {
    const big = h(k, 9), r = big > 0.9 ? 21 : big > 0.6 ? 10.5 : 5.5;
    g.fillStyle = gilt ? `rgb(${Math.round(150 * (0.6 + 0.4 * h(k, 10)))}, ${Math.round(105 * (0.6 + 0.4 * h(k, 10)))}, 40)` : `rgb(${Math.round(196 + 40 * h(k, 11))}, ${Math.round(150 + 34 * h(k, 11))}, 74)`;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) star(h(k, 7) * S + ox, h(k, 8) * S + oy, r, big > 0.9 ? 8 : 4, h(k, 12));
  }
  const t = new CanvasTexture(cv);
  t.wrapS = t.wrapT = RepeatWrapping; t.colorSpace = SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Leaded glass with a fire behind it: small panes, each its own amber, and the fire's light uneven across them. Tiles every metre across and four up. */
function leaded(): CanvasTexture {
  const W = 128, Hh = 512, cv = document.createElement('canvas'); cv.width = W; cv.height = Hh;
  const g = cv.getContext('2d')!, n = 4, s = W / n;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, Hh);
  for (let j = -1; j <= (Hh / s) * 2; j++) for (let i = -1; i <= n; i++) {
    const cx = (i + (j & 1 ? 0.5 : 0)) * s + s / 2, cy = (j * s) / 2, k = vnoise(((i % n) + n) % n * 3.7 + (j & 1) * 1.9, j * 2.3, 37), low = 0.78 + 0.22 * Math.cos((cy / Hh) * Math.PI * 2);
    const v = (0.5 + 0.5 * k) * low;
    g.fillStyle = `rgb(${Math.round(255 * v)}, ${Math.round((150 + 70 * k) * v)}, ${Math.round((40 + 80 * k * k) * v)})`;
    g.beginPath(); g.moveTo(cx, cy - s / 2 + 1.5); g.lineTo(cx + s / 2 - 1.5, cy); g.lineTo(cx, cy + s / 2 - 1.5); g.lineTo(cx - s / 2 + 1.5, cy); g.closePath(); g.fill();
  }
  const t = new CanvasTexture(cv);
  t.wrapS = t.wrapT = RepeatWrapping; t.colorSpace = SRGBColorSpace; t.repeat.set(1, 0.25); t.anisotropy = 4;
  return t;
}

// ------------------------------------------------------------------------------------------- what is broken, and held
// The temple was broken open once, toward the moon, and whatever keeps the vigil here stopped it there: the pieces
// never came down. They hang where they were when it stopped, a little way into their fall, turning no faster than a
// thought. The hall's wall and dome are torn from the crown to a third of the way up the wall; the nave's vault and the
// roof over it have a hole a bay wide. By both the moon comes in.
const KH = Math.hypot(KEY[0], KEY[2]);
/** The way to the moon over the ground (unit: x, z); and how far its light falls for every metre it goes along the ground. */
export const MOON = { x: KEY[0] / KH, z: KEY[2] / KH, fall: KEY[1] / KH };
/**
 * The hall's breach, as seen from the hall's middle looking toward the moon: `u0` how far to the side its own middle
 * line stands (m), `lip` how high above the floor its lowest point is, `w` half its width where the wall ends and the
 * dome begins. It widens up the dome and takes the moon's side of the crown's ring with it.
 */
export const BREACH = { u0: -4, lip: 11, w: 10 };
/** Where a point of the hall stands by the moon: how far toward it from the hall's middle (v) and how far across (u). */
export const moonward = (x: number, z: number): [number, number] => { const dx = x - HALL.x, dz = z - HALL.z; return [dx * MOON.z - dz * MOON.x, dx * MOON.x + dz * MOON.z]; };
/** And back: the point of the hall that stands u across and v toward the moon. */
const fromMoon = (u: number, v: number): [number, number] => [HALL.x + v * MOON.x + u * MOON.z, HALL.z + v * MOON.z - u * MOON.x];
/** Half the breach's width at a height above the hall's floor, as it was torn (a clean line: breached() roughens it). */
const breachHalf = (h: number): number => (h <= BREACH.lip ? 0 : h < HALL.spring ? BREACH.w * Math.pow((h - BREACH.lip) / (HALL.spring - BREACH.lip), 0.6) : BREACH.w + (h - HALL.spring) * 0.2);
/**
 * How far into the breach a point of the hall's shell is, h above its floor: above nought, the shell is gone there. (A
 * measure and not a yes or no, so that the shell can be cut along the line where it is nought: torn().)
 */
export function breachF(x: number, z: number, h: number): number {
  const [u, v] = moonward(x, z);
  if (v < 5) return v - 6;
  // (the edge is ragged by the metre and by the half metre, and wanders a metre and more either way as it climbs: each
  // side of the breach lies near an upright plane, which from anywhere in the hall is a ruled line; and it is not ragged
  // at all where the breach begins)
  const rough = Math.min(1, Math.max(0, (h - BREACH.lip) / 3));
  const hw = breachHalf(h) * (0.82 + 0.36 * vnoise(u * 0.23 + 7.1, h * 0.23, 61)) + rough * ((vnoise(u * 0.9, h * 0.9 + 3.3, 62) - 0.5) * 1.5 + (vnoise(u * 1.9 + 1.3, h * 1.9, 63) - 0.5) * 0.6 + (vnoise(h * 0.4 + 2.2, u * 0.11, 64) - 0.5) * 3.2);
  return Math.min(hw - Math.abs(u - BREACH.u0), v - 6);
}
/** Whether the hall's shell is gone at (x, z), h above its floor. */
export const breached = (x: number, z: number, h: number): boolean => breachF(x, z, h) > 0;
/** The hole in the nave's vault: its middle (x, z) and its reach either way. It lies between two of the great ribs, which cross it whole. */
export const RENT = { x: -6.3, z: -148, rx: 4.2, rz: 4.3 };
/** How far into that hole a point of the vault is (above nought: in it), the hole reckoned `more` metres wider every way. */
export const rentF = (x: number, z: number, more = 0): number => {
  const box = Math.min(z - (RENT.z - RENT.rz - more), RENT.z + RENT.rz + more - z, x + 11.3 + more, -1.3 + more - x);
  if (box <= -0.5) return box;
  return Math.min(box, 0.84 + 0.3 * vnoise(x * 0.7 + 1.7, z * 0.7, 71) + 0.12 * vnoise(x * 2.1, z * 2.1 + 5.2, 72) - Math.hypot((x - RENT.x) / (RENT.rx + more), (z - RENT.z) / (RENT.rz + more)));
};
export const rentAt = (x: number, z: number, more = 0): boolean => rentF(x, z, more) > 0;

type UV = [number, number];
/**
 * One cell of a sheet that has a hole torn in it. `c`: its corners as the sheet reckons them (two numbers each), in
 * order round it; `f`: how far into the hole each is (above nought: gone). What is left of the cell is cut off along
 * the line where f is nought, straight from side to side of it: so the hole's edge runs as it likes across the sheet,
 * and is not a stair of whole cells (which against a bright sky is a picture seen too large). `face` lays what is left;
 * `rim` is told the two ends of the cut, and a point each of what is left and of what is gone, for the sheet's
 * thickness to be shown there facing the hole.
 */
function torn(c: UV[], f: number[], face: (pts: UV[]) => void, rim: (a: UV, b: UV, kept: UV, gone: UV) => void): void {
  const N = c.length; let kn = 0;
  for (const v of f) if (v <= 0) kn++;
  if (!kn) return;
  if (kn === N) { face(c); return; }
  const out: UV[] = [], cross: number[] = [];
  let kx = 0, ky = 0, gx = 0, gy = 0;
  for (let k = 0; k < N; k++) {
    const A = c[k], B = c[(k + 1) % N], fa = f[k], fb = f[(k + 1) % N];
    if (fa <= 0) { out.push(A); cross.push(0); kx += A[0]; ky += A[1]; } else { gx += A[0]; gy += A[1]; }
    if ((fa <= 0) !== (fb <= 0)) { const t = fa / (fa - fb); out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]); cross.push(fa <= 0 ? 1 : 2); }
  }
  if (out.length >= 3) face(out);
  const kept: UV = [kx / kn, ky / kn], gone: UV = [gx / (N - kn), gy / (N - kn)];
  for (let k = 0; k < out.length; k++) if (cross[k] === 1 && cross[(k + 1) % out.length] === 2) rim(out[k], out[(k + 1) % out.length], kept, gone);
}
/** Of the side of a cell from a to b (how far into the hole each is: fa, fb), the part that is left: its two ends, or nothing. */
function leftOf(a: UV, b: UV, fa: number, fb: number): [UV, UV] | null {
  if (fa > 0 && fb > 0) return null;
  if (fa <= 0 && fb <= 0) return [a, b];
  const t = fa / (fa - fb), m: UV = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return fa <= 0 ? [a, m] : [m, b];
}

/** The models that hang in the hall's breach (props.ts places them), as balls nothing else hangs in: x, h above the floor, z from the hall's middle, and reach. */
const GREAT: ReadonlyArray<readonly [number, number, number, number]> = [[-9.6, 27.5, -25.5, 7.5], [-6.5, 30, -13, 12.5], [-18.5, 17, -18.5, 7.5]];
/** What hangs in the air: a piece, where it was put (`m0`), the point it sways about and the axis, how far and how slowly; how far it rides up and down and how slowly. */
export interface Held { me: Object3D; m0: Matrix4; p: Vector3; ax: Vector3; sway: number; swayT: number; bob: number; bobT: number; ph: number }
export const HELD: Held[] = [];
const _hq = new Quaternion(), _hm = new Matrix4(), _hn = new Matrix4();
/** Every frame: nothing that hangs here hangs quite still. */
export function updateHeld(t: number, stir = 0): void {
  for (const h of HELD) {
    // (stirred, it is shaken where it hangs: a quick small turn and a start upward, on top of its own slow ones)
    _hq.setFromAxisAngle(h.ax, h.sway * Math.sin((t * 6.2832) / h.swayT + h.ph) + stir * 0.03 * Math.sin(t * 5.3 + h.ph * 3) * Math.sin(t * 1.9 + h.ph));
    _hm.makeTranslation(-h.p.x, -h.p.y, -h.p.z); _hn.makeRotationFromQuaternion(_hq).multiply(_hm);
    _hn.premultiply(_hm.makeTranslation(h.p.x, h.p.y + h.bob * Math.sin((t * 6.2832) / h.bobT + h.ph * 1.7) + stir * (0.45 + 0.2 * Math.sin(t * 3.1 + h.ph * 2)), h.p.z));
    h.me.matrix.multiplyMatrices(_hn, h.m0); h.me.matrixWorld.copy(h.me.matrix);
  }
}
/** Hang `me` (already placed: its matrix is where it hangs) to sway about (x, y, z). `k`: how loose it is, 0 to 1. */
export function hold(me: Object3D, x: number, y: number, z: number, k: number, seed: number): void {
  const r = (n: number): number => { const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
  HELD.push({ me, m0: me.matrix.clone(), p: new Vector3(x, y, z), ax: new Vector3(r(1) - 0.5, (r(2) - 0.5) * 0.6, r(3) - 0.5).normalize(), sway: 0.015 + 0.075 * k * (0.5 + r(4)), swayT: 34 + 40 * r(5), bob: 0.05 + 0.3 * k * (0.4 + r(6)), bobT: 23 + 30 * r(7), ph: r(8) * 6.2832 });
}

type P3 = [number, number, number];
/**
 * A broken piece of masonry, into `acc`: a block w wide, h high and d deep about (ox, oy, oz), with `cuts` of its
 * corners and edges struck off, each by a plane. `flat`: a slab, broken only round its edge (its two great faces are
 * left whole).
 */
function shard(acc: Acc, w: number, h: number, d: number, seed: number, cuts: number, flat: boolean, ox = 0, oy = 0, oz = 0): void {
  const hx = w / 2, hy = h / 2, hz = d / 2, r = (n: number): number => { const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
  let faces: P3[][] = [
    [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]],
    [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]],
    [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]],
  ];
  for (let c = 0; c < cuts; c++) {
    const th = r(c * 5 + 1) * 6.2832, ny0 = flat ? (r(c * 5 + 2) - 0.5) * 0.3 : (r(c * 5 + 2) - 0.5) * 1.8, l = Math.hypot(1, ny0), n: P3 = [Math.cos(th) / l, ny0 / l, Math.sin(th) / l];
    // (a slab is struck deeper round its edge than a block is at its corners: a plate of the dome that kept its four
    // corners is a square hung in the sky)
    const t = (Math.abs(n[0]) * hx + Math.abs(n[1]) * hy + Math.abs(n[2]) * hz) * (flat ? 0.4 + 0.42 * r(c * 5 + 3) : 0.52 + 0.36 * r(c * 5 + 3)), cap: P3[] = [], next: P3[][] = [];
    for (const poly of faces) {
      const out: P3[] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length], da = a[0] * n[0] + a[1] * n[1] + a[2] * n[2] - t, db = b[0] * n[0] + b[1] * n[1] + b[2] * n[2] - t;
        if (da <= 0) out.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const k = da / (da - db), q: P3 = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; out.push(q); cap.push(q); }
      }
      if (out.length >= 3) next.push(out);
    }
    if (cap.length >= 3) {
      // the cut's own face: its corners, in order round the way it faces
      const e1: P3 = Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [1, 0, 0], l1 = Math.hypot(e1[0], e1[1], e1[2]); e1[0] /= l1; e1[1] /= l1; e1[2] /= l1;
      const e2: P3 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
      let mx = 0, my = 0, mz = 0; for (const q of cap) { mx += q[0]; my += q[1]; mz += q[2]; } mx /= cap.length; my /= cap.length; mz /= cap.length;
      const ang = (q: P3): number => Math.atan2((q[0] - mx) * e2[0] + (q[1] - my) * e2[1] + (q[2] - mz) * e2[2], (q[0] - mx) * e1[0] + (q[1] - my) * e1[1] + (q[2] - mz) * e1[2]);
      cap.sort((a, b) => ang(a) - ang(b));
      const one = cap.filter((q, i) => { const o = cap[(i + cap.length - 1) % cap.length]; return Math.hypot(q[0] - o[0], q[1] - o[1], q[2] - o[2]) > 1e-4; });
      if (one.length >= 3) next.push(one);
    }
    faces = next;
  }
  for (const poly of faces) {
    // (whichever way round it came out, it is laid so that it faces away from the piece's own middle)
    let nx = 0, ny = 0, nz = 0, mx = 0, my = 0, mz = 0;
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]); mx += a[0]; my += a[1]; mz += a[2]; }
    const pts = nx * mx + ny * my + nz * mz < 0 ? poly.slice().reverse() : poly, o = (q: P3): number[] => [q[0] + ox, q[1] + oy, q[2] + oz];
    for (let k = 1; k + 1 < pts.length; k++) acc.quad(o(pts[0]), o(pts[k]), o(pts[k + 1]), o(pts[k + 1]));
  }
}

/** The level pier half way up each cheek of the great stair: where it is (z), and its top. */
export const PIER = { z: -78.6, y: STAIR.y0 + 0.5 * (STAIR.y1 - STAIR.y0) + 1.75, x: 10.4 };

/** Build the masonry under `group`. Returns the triangle count. */
export function buildShell(group: Group): number {
  SOLIDS.length = 0;
  const stone = new Acc(5), plate = new Acc(6), floor = new Acc(7), step = new Acc(2.2, false), glass = new Acc(1);
  /** the nave's vault: its painted field, and its ribs (seen from below only) */
  const sky = new Acc(7, false), rib = new Acc(2.6, false), tracery = new Acc(5, false);
  const F = FLOOR, top = F + NAVE.spring;

  // ---- the great stair, and the walls that hold the forecourt up. A tread's top is where a body stands on it (plan.ts: stairY).
  const N = STAIR.n, run = (STAIR.z0 - STAIR.z1) / N, rise = (STAIR.y1 - STAIR.y0) / N;
  for (let i = 0; i < N; i++) { const z = STAIR.z0 - i * run, y = STAIR.y0 + (i + 1) * rise; step.box(-STAIR.hw - 0.05, y - 1.6, z - run, STAIR.hw + 0.05, y, z); }
  for (const s of [-1, 1]) {
    // a cheek wall up each side, its top keeping to the stair's own slope; a newel block at its foot, and half way up a
    // level pier for a fire to stand on
    const xl = Math.min(s * STAIR.hw, s * 11.4), xr = Math.max(s * STAIR.hw, s * 11.4), zA = STAIR.z0, zB = STAIR.z1 + 1.2, yA = STAIR.y0 + 1.15, yB = STAIR.y1 - 1.2 * (rise / run) + 1.15;
    stone.quad([xl, yA, zA], [xr, yA, zA], [xr, yB, zB], [xl, yB, zB]);
    stone.quad([xl, 8, zB], [xl, 8, zA], [xl, yA, zA], [xl, yB, zB]); stone.quad([xr, 8, zA], [xr, 8, zB], [xr, yB, zB], [xr, yA, zA]);
    for (let k = 0; k < 8; k++) { const z = zA + ((zB - zA) * k) / 8, z2 = zA + ((zB - zA) * (k + 1)) / 8; SOLIDS.push([xl, 8, z2, xr, yA + ((yB - yA) * (k + 1)) / 8, z]); }
    stone.box(Math.min(s * 8.7, s * 11.8), 8, STAIR.z0, Math.max(s * 8.7, s * 11.8), STAIR.y0 + 1.75, STAIR.z0 + 2.7);
    stone.box(Math.min(s * 8.8, s * 12), 8, PIER.z - 1.7, Math.max(s * 8.8, s * 12), PIER.y, PIER.z + 1.7);
    stone.box(Math.min(s * 10.4, s * (COURT.x1 + 1.4)), 6, COURT.z1 - 1.2, Math.max(s * 10.4, s * (COURT.x1 + 1.4)), F + 0.95, COURT.z1 + 1.3);
    stone.box(Math.min(s * COURT.x1, s * (COURT.x1 + 1.4)), s > 0 ? -6 : 12, FACE.z0, Math.max(s * COURT.x1, s * (COURT.x1 + 1.4)), F + 0.95, COURT.z1 + 1.3);
  }

  // ---- the face behind the portal: two shoulders, the wall over the door, a stepped gable
  for (const s of [-1, 1]) stone.box(Math.min(s * FACE.door, s * 13.4), 15, FACE.z0 - 0.4, Math.max(s * FACE.door, s * 13.4), F + 22.4, FACE.z1 - 0.6);
  stone.box(-FACE.door, F + FACE.doorH, FACE.z0 - 0.4, FACE.door, F + 22.4, FACE.z1 - 0.6);
  // over them the gable, pointed as the vault behind it is: a coping up each rake, pinnacles at its feet, its shoulders
  // and its head, and lancets in its field with the nave's light behind them
  {
    const zb = FACE.z0 - 0.4, zf = FACE.z1 - 0.6, gx = 13.4, g0 = F + 22.4, apex = F + 34.2, rake = (x: number): number => apex - ((apex - g0) * Math.abs(x)) / gx;
    stone.prism([[-gx, g0], [gx, g0], [0, apex]], zb, zf);
    for (const sg of [-1, 1]) {
      const a: [number, number] = [sg * (gx + 0.5), g0 - 0.2], b: [number, number] = [0, apex + 0.1], c: [number, number] = [0, apex + 0.95], d: [number, number] = [sg * (gx + 0.5), g0 + 0.65];
      stone.prism(sg > 0 ? [a, d, c, b] : [a, b, c, d], zb - 0.3, zf + 0.5);
      stone.spike(sg * 13.2, zf + 0.15, 1.9, F + 14, F + 28.2, F + 34.4);
      stone.spike(sg * 6.7, zf - 0.6, 1.0, rake(6.7) - 0.4, rake(6.7) + 3.1, rake(6.7) + 6.4);
      // a buttress strip down each corner of the face, stepped out toward the ground
      stone.box(sg * 13.2 - 1.2, F - 1, zf, sg * 13.2 + 1.2, F + 14.6, zf + 1.25);
    }
    stone.spike(0, zf - 0.9, 1.3, apex - 0.6, apex + 3.4, apex + 8.2);
    // a string course under the gable: snow lies along it
    stone.box(-gx - 0.5, g0 - 0.55, zf, gx + 0.5, g0, zf + 0.6);
    const lancet = (x: number, y0: number, y1: number, w: number): void => {
      const h = w / 2, tip = y1 + w * 0.95;
      glass.prism([[x - h, y0], [x + h, y0], [x + h, y1], [x, tip], [x - h, y1]], zf, zf + 0.04, false);
      // its frame, a sill, and the bars across the glass
      stone.box(x - h - 0.3, y0 - 0.35, zf, x + h + 0.3, y0, zf + 0.42);
      for (const e of [-1, 1]) {
        stone.box(x + e * h - (e < 0 ? 0.3 : 0), y0, zf, x + e * h + (e > 0 ? 0.3 : 0), y1, zf + 0.3);
        const p: [number, number][] = e > 0 ? [[x + h, y1], [x + h + 0.3, y1], [x, tip + 0.42], [x, tip]] : [[x - h - 0.3, y1], [x - h, y1], [x, tip], [x, tip + 0.42]];
        stone.prism(p, zf, zf + 0.3, false);
      }
      stone.box(x - 0.07, y0, zf, x + 0.07, y1 + w * 0.5, zf + 0.16);
      for (let y = y0 + 1.5; y < y1 - 0.4; y += 1.5) stone.box(x - h, y - 0.05, zf, x + h, y + 0.05, zf + 0.13);
    };
    lancet(0, F + 23.5, F + 30.2, 1.7);
    for (const sg of [-1, 1]) { lancet(sg * 3.5, F + 23.5, F + 27.5, 1.5); lancet(sg * 6.9, F + 23.5, F + 24.9, 1.3); lancet(sg * 10.4, F + 15.2, F + 20.2, 1.25); }
  }

  // ---- the nave: floor, walls with their lancets, the roof, and the vault under it
  floor.quad([NAVE.x0, F, FACE.z1 + 0.6], [NAVE.x1, F, FACE.z1 + 0.6], [NAVE.x1, F, GATE.z1 - 2], [NAVE.x0, F, GATE.z1 - 2]);
  // (the floor comes out past the temple's face as a sill, and the forecourt's ground falls away under it from there:
  // the sill has stone under its edge, or from the forecourt the eye went in under the floor and out the other side)
  stone.box(NAVE.x0, F - 4, FACE.z1 - 0.4, NAVE.x1, F - 0.012, FACE.z1 + 0.6);
  // the walls, with the lancets high in them
  for (const sd of [-1, 1]) {
    const xi = sd * NAVE.x1, xa = Math.min(xi, xi + sd * 1.4), xb = Math.max(xi, xi + sd * 1.4), W = MOONWIN, sill = F + W.sill, head = F + W.head;
    let zp = NAVE.z0;
    for (const [zc, hw] of W.at) {
      // the way through the wall, wide enough for the moon's line from every part of the lancet
      const za = zc - hw - W.back - 0.25, zb = zc + hw + 0.25, ya = sill - 0.3, yb = head + W.up + 0.3;
      stone.box(xa, 14, zp, xb, top + 0.6, za);
      stone.box(xa, 14, za, xb, ya, zb); stone.box(xa, yb, za, xb, top + 0.6, zb);
      // and across its inner end the lancet's own stone, thin: one light, or two with a mullion between, each with a
      // head that comes to a point (in steps, which the moon's own softness rounds off)
      const m = (y0: number, z0: number, y1: number, z1: number): void => { if (z1 - z0 > 0.01 && y1 - y0 > 0.01) tracery.box(Math.min(xi, xi + sd * 0.2), y0, z0, Math.max(xi, xi + sd * 0.2), y1, z1); };
      m(ya, za, yb, zc - hw); m(ya, zc + hw, yb, zb); m(ya, zc - hw, sill, zc + hw); m(head, zc - hw, yb, zc + hw);
      const two = hw > 0.9, lw = two ? (hw - 0.13) / 2 : hw;
      if (two) m(sill, zc - 0.13, head, zc + 0.13);
      for (const c of two ? [zc - 0.13 - lw, zc + 0.13 + lw] : [zc]) for (let k = 0; k < 5; k++) {
        const y0 = head - 1.6 + k * 0.32, open = lw * (1 - (k + 1) / 5.5);
        m(y0, c - lw, y0 + 0.32, c - open); m(y0, c + open, y0 + 0.32, c + lw);
      }
      zp = zb;
    }
    stone.box(xa, 14, zp, xb, top + 0.6, FACE.z0);
  }
  // the roof: a pointed barrel over everything, which is what the temple shows the sky
  // (it is gone where the moon's line through it goes on through the hole in the vault below: one blow made both)
  const SEG = 80, RZ = 0.3125, vault = (u: number): [number, number] => { const a = u * Math.PI; return [-NAVE.x1 * Math.cos(a), top + (NAVE.top - NAVE.spring) * Math.pow(Math.sin(a), 0.72)]; };
  /** how far into the hole the roof is, `u` of the way across it, at z */
  const roofF = (u: number, z: number): number => {
    if (u > 0.5 || Math.abs(z - RENT.z) > 40) return -1;
    const [x, y] = vault(u);
    let sd = 8; for (let i = 0; i < 5; i++) sd = (y - vaultY(x - MOON.x * sd)) / MOON.fall;
    return sd > 0 ? rentF(x - MOON.x * sd, z - MOON.z * sd, 0.9) : -1;
  };
  {
    // (the broken edge has the roof's thickness)
    const th = 0.55, up = (q: UV, d = 0): number[] => { const [x, y] = vault(q[0]); return [x, y - d, q[1]]; };
    for (let z = NAVE.z0; z < FACE.z0 - 0.01; z += RZ) for (let k = 0; k < SEG; k++) {
      const ua = k / SEG, ub = (k + 1) / SEG;
      if (k > SEG / 2 || Math.abs(z - RENT.z) > 41) { plate.quad(up([ua, z]), up([ua, z + RZ]), up([ub, z + RZ]), up([ub, z])); continue; }
      torn([[ua, z], [ua, z + RZ], [ub, z + RZ], [ub, z]], [roofF(ua, z), roofF(ua, z + RZ), roofF(ub, z + RZ), roofF(ub, z)],
        (pts) => plate.poly(pts.map((q) => up(q)), 0, 1, 0),
        (a, b, kept, gone) => { const K = up(kept), G = up(gone); tracery.face(up(a), up(b), up(b, th), up(a, th), G[0] - K[0], G[1] - K[1], G[2] - K[2]); });
    }
  }
  // ---- and under the roof, the vault. The columns' heads fan out to carry one, so it lies on them: a shallow arch from
  // wall to wall, close over the fans. A rib from each column across to its fellow, one along the ridge, and from every
  // column four more, to the ridge and to the wall, so the whole of it is a net of lozenges with a boss where ribs
  // meet; and in the lozenges the night, painted, sown with gilt stars.
  {
    // (the hole in it is between two of the great ribs and under none of the others' feet: the ribs cross it whole, bare against the sky)
    const VN = 96, dz = 0.25, w = NAVE.x1 - NAVE.x0, th = 0.42, vp = (q: UV, d = 0): number[] => [q[0], vaultY(q[0]) + d, q[1]];
    for (let z = NAVE.z0; z < FACE.z0 - 0.01; z += dz) for (let k = 0; k < VN; k++) {
      const xa = NAVE.x0 + (k * w) / VN, xb = NAVE.x0 + ((k + 1) * w) / VN;
      if (Math.abs(z - RENT.z) > RENT.rz + 2) { sky.quad(vp([xa, z]), vp([xb, z]), vp([xb, z + dz]), vp([xa, z + dz])); continue; }
      torn([[xa, z], [xb, z], [xb, z + dz], [xa, z + dz]], [rentF(xa, z), rentF(xb, z), rentF(xb, z + dz), rentF(xa, z + dz)],
        (pts) => sky.poly(pts.map((q) => vp(q)), 0, -1, 0),
        (a, b, kept, gone) => rib.face(vp(a), vp(b), vp(b, th), vp(a, th), gone[0] - kept[0], 0, gone[1] - kept[1]));
    }
    /** a rib under the vault from (ax, az) to (bx, bz), following it: `wd` wide, hanging `d` below it */
    const run = (ax: number, az: number, bx: number, bz: number, wd: number, d: number): void => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(len / 0.8)), px = (-(bz - az) / len) * wd * 0.5, pz = ((bx - ax) / len) * wd * 0.5;
      for (let i = 0; i < n; i++) {
        const xs = ax + ((bx - ax) * i) / n, zs = az + ((bz - az) * i) / n, xe = ax + ((bx - ax) * (i + 1)) / n, ze = az + ((bz - az) * (i + 1)) / n, ys = vaultY(xs), ye = vaultY(xe);
        const a0 = [xs - px, ys - d, zs - pz], a1 = [xs + px, ys - d, zs + pz], b0 = [xe - px, ye - d, ze - pz], b1 = [xe + px, ye - d, ze + pz];
        // (its under side faces down, whichever way it runs)
        if ((a1[2] - a0[2]) * (b0[0] - a0[0]) - (a1[0] - a0[0]) * (b0[2] - a0[2]) < 0) rib.quad(a0, a1, b1, b0); else rib.quad(a0, b0, b1, a1);
        rib.quad(a0, b0, [b0[0], ye + 0.1, b0[2]], [a0[0], ys + 0.1, a0[2]]); rib.quad(a1, [a1[0], ys + 0.1, a1[2]], [b1[0], ye + 0.1, b1[2]], b1);
      }
    };
    const boss = (z: number, r: number, d: number): void => rib.box(-r, vaultY(0) - d, z - r, r, vaultY(0) - 0.2, z + r);
    run(0, NAVE.z0, 0, FACE.z0, 0.5, 0.55);
    for (let z = FACE.z0 - 5; z > NAVE.z0 + 1; z -= NAVE.bay) {
      run(NAVE.x0, z, NAVE.x1, z, 0.7, 0.7); boss(z, 0.55, 1.15);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) { run(sx * NAVE.col, z, 0, z + sz * 5, 0.36, 0.45); run(sx * NAVE.col, z, sx * NAVE.x1, z + sz * 5, 0.36, 0.45); }
    }
    for (let z = FACE.z0 - 10; z > NAVE.z0 + 1; z -= NAVE.bay) boss(z, 0.4, 0.85);
  }

  // ---- the gate's wall, and the way down through it
  for (const s of [-1, 1]) stone.box(Math.min(s * (GATE.hw + 0.2), s * (NAVE.x1 + 1.4)), 14, GATE.z0 - 0.7, Math.max(s * (GATE.hw + 0.2), s * (NAVE.x1 + 1.4)), top + 9, GATE.z1);
  stone.box(-GATE.hw - 0.2, F + GATE.h, GATE.z0 - 0.7, GATE.hw + 0.2, top + 9, GATE.z1);
  // (the last tread runs on under the hall's floor, which is at its own height: it is a finger higher, so that where they
  // overlap one of them is on top, and not each by turns)
  for (let k = 0; k < DESCENT.n; k++) { const z = DESCENT.z - k * DESCENT.run, y = F - (k + 1) * ((F - HALL.y) / DESCENT.n), last = k === DESCENT.n - 1; step.box(-GATE.hw - 0.2, y - 1.5, z - DESCENT.run - (last ? 2 : 0), GATE.hw + 0.2, y + (last ? 0.012 : 0), z); }
  // (the nave's floor is a sheet: where the way down leaves it, it needs a face under its edge, or the hall looks in under the nave)
  step.quad([GATE.hw + 0.2, F - 1.5, DESCENT.z], [-GATE.hw - 0.2, F - 1.5, DESCENT.z], [-GATE.hw - 0.2, F, DESCENT.z], [GATE.hw + 0.2, F, DESCENT.z]);

  // ---- the round hall: floor, drum, and the dome with its crown open; and all of it torn open toward the moon
  const R = HALL.r, cx = HALL.x, cz = HALL.z, S = 72, hy = HALL.y, sp = hy + HALL.spring;
  const at = (a: number, r: number, y: number): number[] => [cx + Math.sin(a) * r, y, cz + Math.cos(a) * r];
  // (the wall is laid in courses, and breaks along them: a stone at a time)
  const FN = 8, NA = S * FN, ROW = 0.375, NR = Math.ceil(HALL.spring / ROW), TAU = Math.PI * 2;
  // (how far into the breach the wall is where column ka's line meets course i's: reckoned once each)
  const WF = new Float32Array(NA * (NR + 1)).fill(NaN);
  const wf = (ka: number, i: number): number => {
    const k = ((ka % NA) + NA) % NA, n = k * (NR + 1) + i;
    if (WF[n] !== WF[n]) { const a = (k / NA) * TAU; WF[n] = breachF(cx + Math.sin(a) * R, cz + Math.cos(a) * R, Math.min(HALL.spring, i * ROW)); }
    return WF[n];
  };
  const eye = Math.acos(HALL.eye / R), M = 112;
  const dpt = (a: number, f: number, out = 0): number[] => {
    const p = at(a, R * Math.cos(f), sp + HALL.rise * Math.sin(f));
    if (out) { const nr = Math.cos(f) / R, ny = Math.sin(f) / HALL.rise, l = Math.hypot(nr, ny); p[0] += (Math.sin(a) * nr * out) / l; p[1] += (ny * out) / l; p[2] += (Math.cos(a) * nr * out) / l; }
    return p;
  };
  const DF = new Float32Array(NA * (M + 1)).fill(NaN);
  const df = (ka: number, j: number): number => {
    const k = ((ka % NA) + NA) % NA, n = k * (M + 1) + j;
    if (DF[n] !== DF[n]) { const q = dpt((k / NA) * TAU, (j / M) * eye); DF[n] = breachF(q[0], q[2], q[1] - hy); }
    return DF[n];
  };
  const W = R + 2.4, TH = 0.9, toward = (K: number[], G: number[]): [number, number, number] => [G[0] - K[0], G[1] - K[1], G[2] - K[2]];
  for (let k = 0; k < S; k++) {
    const A0 = (k / S) * TAU, A1 = ((k + 1) / S) * TAU;
    for (let j = 0; j < 4; j++) { const r0 = Math.max(0.02, (R + 0.6) * (j / 4)), r1 = (R + 0.6) * ((j + 1) / 4); floor.quad(at(A0, r0, hy), at(A0, r1, hy), at(A1, r1, hy), at(A1, r0, hy)); }
    // (the way in is at the south: the drum's foot is left open there)
    // (any length of it that so much as reaches into the way: a corner of the drum left standing there is a wall across the passage)
    const door = Math.min(Math.abs(Math.sin(A0)), Math.abs(Math.sin(A1))) * R < GATE.hw + 0.3 && Math.cos((A0 + A1) / 2) > 0;
    for (let f = 0; f < FN; f++) {
      const ka = k * FN + f, a0 = (ka / NA) * TAU, a1 = ((ka + 1) / NA) * TAU, am = (a0 + a1) / 2, [u, v] = moonward(cx + Math.sin(am) * R, cz + Math.cos(am) * R);
      if (door || v < 0 || Math.abs(u - BREACH.u0) > BREACH.w + 6) {
        stone.quad(at(a1, R, door ? F + GATE.h : hy - 2), at(a0, R, door ? F + GATE.h : hy - 2), at(a0, R, sp), at(a1, R, sp));
        stone.quad(at(a0, R + 2.4, door ? F + GATE.h : 8), at(a1, R + 2.4, door ? F + GATE.h : 8), at(a1, R + 2.4, sp), at(a0, R + 2.4, sp));
      } else {
        stone.quad(at(a1, R, hy - 2), at(a0, R, hy - 2), at(a0, R, hy), at(a1, R, hy));
        stone.quad(at(a0, R + 2.4, 8), at(a1, R + 2.4, 8), at(a1, R + 2.4, hy), at(a0, R + 2.4, hy));
        // (the wall is cut along the breach's own line, and where it is cut its thickness shows)
        const sn = Math.sin(am), cs = Math.cos(am);
        for (let i = 0; i < NR; i++) {
          const y0 = hy + i * ROW, y1 = Math.min(sp, y0 + ROW);
          torn([[a0, y0], [a1, y0], [a1, y1], [a0, y1]], [wf(ka, i), wf(ka + 1, i), wf(ka + 1, i + 1), wf(ka, i + 1)],
            (pts) => { stone.poly(pts.map((q) => at(q[0], R, q[1])), -sn, 0, -cs); stone.poly(pts.map((q) => at(q[0], W, q[1])), sn, 0, cs); },
            (p, q, kept, gone) => stone.face(at(p[0], R, p[1]), at(q[0], R, q[1]), at(q[0], W, q[1]), at(p[0], W, p[1]), ...toward(at(kept[0], R, kept[1]), at(gone[0], R, gone[1]))));
        }
        // (its top, where the dome over it is gone)
        if (df(ka, 0) > 0 || df(ka + 1, 0) > 0 || df(ka, 1) > 0 || df(ka + 1, 1) > 0) { const e = leftOf([a0, sp], [a1, sp], wf(ka, NR), wf(ka + 1, NR)); if (e) stone.face(at(e[0][0], R, sp), at(e[1][0], R, sp), at(e[1][0], W, sp), at(e[0][0], W, sp), 0, 1, 0); }
      }
      for (let j = 0; j < M; j++) {
        const f0 = (j / M) * eye, f1 = ((j + 1) / M) * eye, fm = (f0 + f1) / 2;
        torn([[a1, f0], [a0, f0], [a0, f1], [a1, f1]], [df(ka + 1, j), df(ka, j), df(ka, j + 1), df(ka + 1, j + 1)],
          (pts) => plate.poly(pts.map((q) => dpt(q[0], q[1])), -Math.sin(am) * Math.cos(fm), -Math.sin(fm), -Math.cos(am) * Math.cos(fm)),
          (p, q, kept, gone) => tracery.face(dpt(p[0], p[1]), dpt(q[0], q[1]), dpt(q[0], q[1], TH), dpt(p[0], p[1], TH), ...toward(dpt(kept[0], kept[1]), dpt(gone[0], gone[1]))));
      }
      // (the dome's foot, where the wall under it is gone)
      if (wf(ka, NR - 1) > 0 || wf(ka + 1, NR - 1) > 0) { const e = leftOf([a0, 0], [a1, 0], df(ka, 0), df(ka + 1, 0)); if (e) tracery.face(dpt(e[0][0], 0), dpt(e[1][0], 0), dpt(e[1][0], 0, TH), dpt(e[0][0], 0, TH), 0, -1, 0); }
    }
    // the crown's rim, a heavy ring of stone (what the breach took of it hangs with the rest)
    { const am = (A0 + A1) / 2; if (breached(cx + Math.sin(am) * HALL.eye, cz + Math.cos(am) * HALL.eye, EYE_Y)) continue; }
    stone.quad(at(A1, HALL.eye, hy + EYE_Y - 1.4), at(A0, HALL.eye, hy + EYE_Y - 1.4), at(A0, HALL.eye, hy + EYE_Y + 0.5), at(A1, HALL.eye, hy + EYE_Y + 0.5));
    stone.quad(at(A1, HALL.eye + 1.6, hy + EYE_Y - 1.4), at(A0, HALL.eye + 1.6, hy + EYE_Y - 1.4), at(A0, HALL.eye, hy + EYE_Y - 1.4), at(A1, HALL.eye, hy + EYE_Y - 1.4));
  }

  const mStone = std(TEX.ashlar, { vertexColors: false, color: 0x9aa2b8, envMapIntensity: 0.4 });
  const mPlate = std(TEX.ribplate, { vertexColors: false, color: 0x8f96aa, envMapIntensity: 0.45, side: DoubleSide });
  // (the floors are their own stone again: for a while they stood a finger deep in still water that mirrored the hall)
  const mFloor = std(TEX.starfloor, { vertexColors: false, color: 0xb4bcd0, envMapIntensity: 0.6 });
  const mStep = std(TEX.flagstone, { vertexColors: false, color: 0x8d97b4, envMapIntensity: 0.4 });
  // (the lancets' glass: lit from within, the colour of the fires)
  const mGlass = patch(new MeshStandardMaterial({ color: 0x140b06, emissive: new Color(1, 0.62, 0.3), emissiveMap: leaded(), emissiveIntensity: 1.25, roughness: 0.35, metalness: 0 }));
  // (the vault: its field is paint, matt, and the gilt on it gives a little of the fires back; its ribs are a warmer stone than the walls)
  const mSky = patch(new MeshStandardMaterial({ map: starfield(false), emissive: new Color(1, 0.74, 0.36), emissiveMap: starfield(true), emissiveIntensity: 0.55, roughness: 0.7, metalness: 0, side: DoubleSide }));
  const mRib = std(TEX.ashlar, { vertexColors: false, color: 0xc4b596, envMapIntensity: 0.4, side: DoubleSide });
  let tris = stone.mesh(group, mStone) + plate.mesh(group, mPlate) + floor.mesh(group, mFloor) + step.mesh(group, mStep) + glass.mesh(group, mGlass) + sky.mesh(group, mSky) + rib.mesh(group, mRib) + tracery.mesh(group, mStone);

  // ---- what was broken out, hanging where it was stopped. A piece near the edge of a breach has hardly left its seat;
  // one from the middle is well on its way down and has begun to turn over. None hangs low enough to be touched, and
  // none in anything that still stands.
  HELD.length = 0;
  const rr = (a: number, b: number): number => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
  const _x = new Vector3(), _y = new Vector3(), _z = new Vector3(), _b = new Matrix4(), _q = new Quaternion(), _t = new Quaternion();
  /** hang what is in `acc` at (x, y, z): its own x, y and z laid along the three given, then turned `turn` about a line of its own */
  const hang = (acc: Acc, m: Material, x: number, y: number, z: number, turn: number, loose: number, id: number): void => {
    _q.setFromRotationMatrix(_b.makeBasis(_x, _y, _z));
    _q.premultiply(_t.setFromAxisAngle(new Vector3(rr(id, 11) - 0.5, rr(id, 12) - 0.5, rr(id, 13) - 0.5).normalize(), turn));
    tris += acc.mesh(group, m, (me) => { me.matrix.compose(new Vector3(x, y, z), _q, new Vector3(1, 1, 1)); me.matrixWorld.copy(me.matrix); hold(me, x, y, z, loose, id); });
  };
  /** the crumbs that go with a piece: small stones about it, of its own stuff, moving as one with it */
  const crumbs = (acc: Acc, reach: number, id: number): void => {
    const n = Math.floor(rr(id, 20) * 4);
    for (let c = 0; c < n; c++) {
      const sz = 0.3 + 0.75 * rr(id, 21 + c), th = rr(id, 25 + c) * 6.2832, d = reach * (0.75 + 0.9 * rr(id, 29 + c));
      shard(acc, sz, sz * (0.6 + 0.6 * rr(id, 33 + c)), sz * (0.7 + 0.5 * rr(id, 37 + c)), id * 7 + c, 4, false, Math.cos(th) * d, (rr(id, 41 + c) - 0.5) * reach * 1.3, Math.sin(th) * d);
    }
  };
  /** the hall: whether a piece `r` across may hang at (x, z), h above the floor */
  const free = (x: number, z: number, h: number, r: number): boolean => {
    if (h < 9 + r * 0.6) return false;
    for (let k = 0; k < 8; k++) {
      const a = ((22.5 + k * 45) * Math.PI) / 180, d = Math.hypot(x - cx - Math.sin(a) * 31.5, z - cz - Math.cos(a) * 31.5);
      // (the pillar the breach broke is a stump; the others carry their crowns, which spread)
      if (k === 4 ? h < 21 + r && d < 8.5 + r : d < (h > 23 - r ? 13.5 : 7.5) + r && h < 37 + r) return false;
    }
    // the great pieces that hang there (props.ts: HUNG), each as a ball
    for (const g of GREAT) if (Math.hypot(x - cx - g[0], h - g[1], z - cz - g[2]) < g[3] + r) return false;
    // the kneeling knight, and the fires either side of it
    if (h < 22 + r && Math.hypot(x - cx, z - cz + 21) < 10 + r) return false;
    return Math.hypot(x - cx, z - cz) < R - 1 - r;
  };
  let id = 0;
  for (let hh = BREACH.lip + 1.5; hh < EYE_Y - 0.6; hh += 3.3) for (let uu = BREACH.u0 - 18; uu <= BREACH.u0 + 18; uu += 3.3) {
    id++;
    const h = hh + (rr(id, 1) - 0.5) * 2.2, u = uu + (rr(id, 2) - 0.5) * 2.2, wall = h < HALL.spring;
    const f = wall ? 0 : Math.asin(Math.min(0.999, (h - HALL.spring) / HALL.rise)), rs = wall ? R + 1.2 : R * Math.cos(f);
    if (Math.abs(u) > rs - 1) continue;
    const [x, z] = fromMoon(u, Math.sqrt(rs * rs - u * u));
    if (!breached(cx + ((x - cx) * (wall ? R : rs)) / rs, cz + ((z - cz) * (wall ? R : rs)) / rs, h) || rr(id, 3) > 0.8) continue;
    // how far in from the breach's edge it was: that is how far it has gone
    const e = Math.min(1, Math.max(0, 1 - Math.abs(u - BREACH.u0) / Math.max(breachHalf(h), 1))) * Math.min(1, (h - BREACH.lip) / 9);
    const ox = (x - cx) / rs, oz = (z - cz) / rs;
    const w = wall ? 1.7 + 2.8 * rr(id, 4) : 2.6 + 3.6 * rr(id, 4), d = wall ? 1.8 + 0.6 * rr(id, 5) : 2.6 + 3.2 * rr(id, 5), th = wall ? 1.2 + 2.1 * rr(id, 6) : 0.8, rad = 0.5 * Math.hypot(w, d, th);
    let far = 0.7 + 15 * Math.pow(e, 1.3) * rr(id, 7), ok = false, fx = 0, fy = 0, fz = 0;
    const up = rr(id, 8) < 0.2 ? 0.3 + 2.4 * e * rr(id, 9) : -(0.3 + 11 * e * rr(id, 9)), side = (rr(id, 10) - 0.5) * 5 * e;
    for (let tries = 0; tries < 4 && !ok; tries++, far *= 0.55) {
      fx = x - ox * far - oz * side; fz = z - oz * far + ox * side; fy = h + (up * far) / (far + 3);
      ok = free(fx, fz, fy, rad);
    }
    if (!ok) continue;
    const acc = new Acc(wall ? 5 : 6, false);
    shard(acc, w, th, d, id, wall ? 5 : 10, !wall);
    crumbs(acc, rad, id);
    // (as it sat: a wall stone upright with its depth through the wall, a plate of the dome lying in the dome's own skin)
    _x.set(-oz, 0, ox);
    if (wall) { _y.set(0, 1, 0); _z.crossVectors(_x, _y); } else { const nr = Math.cos(f) / R, ny = Math.sin(f) / HALL.rise, l = Math.hypot(nr, ny); _y.set((ox * nr) / l, ny / l, (oz * nr) / l); _z.crossVectors(_x, _y); }
    hang(acc, wall ? mStone : mPlate, fx, hy + fy, fz, (wall ? 0.06 : 0.22) + 1.25 * e * rr(id, 14), 0.2 + 0.8 * e, id);
  }
  // the crown's ring, where it went: its stones still in their round, sunk a little and come apart
  for (let k = 0; k < S; k += 2) {
    const a = ((k + 1) / S) * TAU, x = cx + Math.sin(a) * (HALL.eye + 0.8), z = cz + Math.cos(a) * (HALL.eye + 0.8);
    if (!breached(cx + Math.sin(a) * HALL.eye, cz + Math.cos(a) * HALL.eye, EYE_Y)) continue;
    id++;
    const acc = new Acc(5, false), sink = 0.6 + 3.2 * rr(id, 1);
    shard(acc, 1.75, 1.9, 1.6, id, 4, false); crumbs(acc, 1.4, id);
    _x.set(Math.cos(a), 0, -Math.sin(a)); _y.set(0, 1, 0); _z.set(Math.sin(a), 0, Math.cos(a));
    hang(acc, mStone, x - Math.sin(a) * sink * 0.5, hy + EYE_Y - 0.45 - sink, z - Math.cos(a) * sink * 0.5, 0.1 + 0.5 * rr(id, 2), 0.5, id);
  }
  // ---- and the nave's: panels of the painted vault, under the hole they left, their stars still on them
  for (let gz = RENT.z - RENT.rz + 0.8; gz <= RENT.z + RENT.rz; gz += 2.1) for (let gx = RENT.x - RENT.rx + 0.8; gx <= RENT.x + RENT.rx; gx += 2.1) {
    id++;
    const x = gx + (rr(id, 1) - 0.5) * 1.4, z = gz + (rr(id, 2) - 0.5) * 1.4;
    if (!rentAt(x, z) || rr(id, 3) > 0.85) continue;
    const e = Math.max(0, 1 - Math.hypot((x - RENT.x) / RENT.rx, (z - RENT.z) / RENT.rz)), w = 1.5 + 1.9 * rr(id, 4), d = 1.5 + 1.9 * rr(id, 5), rad = 0.5 * Math.hypot(w, d);
    const y = vaultY(x) - 0.5 - 9.5 * Math.pow(e, 0.8) * rr(id, 6);
    // (clear of the columns either end of the bay and the fans of their heads, and of the chandelier)
    const col = Math.min(Math.hypot(x + 7.4, z + 143), Math.hypot(x + 7.4, z + 153));
    if (y < F + 8 || col < (y > F + 12 ? 4.4 : 2.8) + rad || Math.hypot(x, z + 153) < 5 + rad) continue;
    const acc = new Acc(7, false);
    shard(acc, w, 0.34, d, id, 6, true); crumbs(acc, rad * 0.8, id);
    _x.set(1, 0, 0); _y.set(0, 1, 0); _z.set(0, 0, 1);
    hang(acc, mSky, x + (rr(id, 7) - 0.5) * 1.6 * e, y, z + (rr(id, 8) - 0.5) * 1.6 * e, 0.08 + 0.9 * e * rr(id, 9), 0.25 + 0.75 * e, id);
  }
  return tris;
}

/** Before the floors are laid in the map of where a body may stand: the temple's whole footprint is ground of a kind (so its walls can be solid to the eye). */
export function shellGround(nav: NavField): void {
  nav.circle(HALL.x, HALL.z, HALL.r + 2.6, HALL.y);
  nav.rect(NAVE.x0 - 2.6, GATE.z0, NAVE.x1 + 2.6, FACE.z1 + 0.4, FLOOR);
}
/** And after (and after buildShell): the masonry itself is closed, wherever a box of it stands between a body's knee and its head. */
export function shellWalls(nav: NavField): void {
  for (const b of SOLIDS) nav.blockBand(b[0], b[2], b[3], b[5], b[1], b[4]);
  const pts: [number, number][] = [];
  for (let k = 0; k < 96; k++) { const a = (k / 96) * Math.PI * 2 + 0.14; if (Math.abs(Math.sin(a) * HALL.r) < GATE.hw + 0.4 && Math.cos(a) > 0) continue; pts.push([HALL.x + Math.sin(a) * (HALL.r + 1.3), HALL.z + Math.cos(a) * (HALL.r + 1.3)]); }
  nav.blockPath(pts, 2.6, false);
}
