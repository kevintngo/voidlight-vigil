// Geometry toolkit for what the town builds in code (decks, stairs, walls, rails, water): a few unit primitives,
// a chunked static batcher, the modelling Kit that writes into it, and outline prisms with softened edges.
import { BufferAttribute, BufferGeometry, Euler, Group, Matrix4, Mesh, Quaternion, ShapeUtils, Vector2, Vector3 } from 'three';
import { HPI, PI, TAU } from '../core/math';
import { MATS, mat } from './materials';

// ------------------------------------------------------------------ primitives (position, normal, uv, indexed)
function geomFrom(p: number[], n: number[], u: number[], ix: number[] | null): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(n), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(u), 2));
  if (ix) g.setIndex(ix);
  return g;
}
function planeGeom(w = 1, h = 1, ws = 1, hs = 1): BufferGeometry {
  const p: number[] = [], n: number[] = [], u: number[] = [], ix: number[] = [];
  for (let j = 0; j <= hs; j++) for (let i = 0; i <= ws; i++) { p.push((i / ws - 0.5) * w, (0.5 - j / hs) * h, 0); n.push(0, 0, 1); u.push(i / ws, 1 - j / hs); }
  for (let j = 0; j < hs; j++) for (let i = 0; i < ws; i++) { const a = j * (ws + 1) + i, b = a + ws + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
  return geomFrom(p, n, u, ix);
}
function boxGeom(w = 1, h = 1, d = 1): BufferGeometry {
  const p: number[] = [], n: number[] = [], u: number[] = [], ix: number[] = [];
  const f = [[1, 0, 0, 0, 0, -1, 0, 1, 0], [-1, 0, 0, 0, 0, 1, 0, 1, 0], [0, 1, 0, 1, 0, 0, 0, 0, -1], [0, -1, 0, 1, 0, 0, 0, 0, 1], [0, 0, 1, 1, 0, 0, 0, 1, 0], [0, 0, -1, -1, 0, 0, 0, 1, 0]];
  f.forEach((q, k) => {
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const a = i * 2 - 1, b = j * 2 - 1;
      p.push(((q[0] + q[3] * a + q[6] * b) * w) / 2, ((q[1] + q[4] * a + q[7] * b) * h) / 2, ((q[2] + q[5] * a + q[8] * b) * d) / 2);
      n.push(q[0], q[1], q[2]); u.push(i, j);
    }
    const o = k * 4; ix.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
  });
  return geomFrom(p, n, u, ix);
}
function cylGeom(rt = 1, rb = 1, h = 1, seg = 8): BufferGeometry {
  const p: number[] = [], n: number[] = [], u: number[] = [], ix: number[] = [], sl = (rb - rt) / h;
  for (let j = 0; j < 2; j++) for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * TAU, s = Math.sin(a), c = Math.cos(a), r = j ? rb : rt, l = 1 / Math.hypot(1, sl);
    p.push(r * s, (0.5 - j) * h, r * c); n.push(s * l, sl * l, c * l); u.push(i / seg, 1 - j);
  }
  for (let i = 0; i < seg; i++) { const a = i, b = i + seg + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
  for (const top of [1, 0]) {
    const r = top ? rt : rb; if (r <= 0) continue;
    const o = p.length / 3, y = top ? h / 2 : -h / 2;
    p.push(0, y, 0); n.push(0, top ? 1 : -1, 0); u.push(0.5, 0.5);
    for (let i = 0; i <= seg; i++) { const a = (i / seg) * TAU; p.push(r * Math.sin(a), y, r * Math.cos(a)); n.push(0, top ? 1 : -1, 0); u.push(Math.sin(a) * 0.5 + 0.5, Math.cos(a) * 0.5 + 0.5); }
    for (let i = 0; i < seg; i++) { if (top) ix.push(o, o + 1 + i, o + 2 + i); else ix.push(o, o + 2 + i, o + 1 + i); }
  }
  return geomFrom(p, n, u, ix);
}
function sphereGeom(r = 1, ws = 12, hs = 8, p0 = 0, pl = TAU, t0 = 0, tl = PI): BufferGeometry {
  const p: number[] = [], n: number[] = [], u: number[] = [], ix: number[] = [];
  for (let j = 0; j <= hs; j++) for (let i = 0; i <= ws; i++) {
    const th = t0 + (j / hs) * tl, ph = p0 + (i / ws) * pl, x = -Math.cos(ph) * Math.sin(th), y = Math.cos(th), z = Math.sin(ph) * Math.sin(th);
    p.push(x * r, y * r, z * r); n.push(x, y, z); u.push(i / ws, 1 - j / hs);
  }
  for (let j = 0; j < hs; j++) for (let i = 0; i < ws; i++) { const a = j * (ws + 1) + i, b = a + ws + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
  return geomFrom(p, n, u, ix);
}
function torusGeom(r = 1, tube = 0.1, rs = 6, ts = 24, arc = TAU): BufferGeometry {
  const p: number[] = [], n: number[] = [], u: number[] = [], ix: number[] = [];
  for (let j = 0; j <= rs; j++) for (let i = 0; i <= ts; i++) {
    const a = (i / ts) * arc, v = (j / rs) * TAU, cx = Math.cos(a) * r, cy = Math.sin(a) * r;
    const x = (r + tube * Math.cos(v)) * Math.cos(a), y = (r + tube * Math.cos(v)) * Math.sin(a), z = tube * Math.sin(v);
    p.push(x, y, z); n.push((x - cx) / tube, (y - cy) / tube, z / tube); u.push(i / ts, j / rs);
  }
  for (let j = 1; j <= rs; j++) for (let i = 1; i <= ts; i++) { const a = (ts + 1) * j + i - 1, b = (ts + 1) * (j - 1) + i - 1, c = (ts + 1) * (j - 1) + i, d = (ts + 1) * j + i; ix.push(a, b, d, b, c, d); }
  return geomFrom(p, n, u, ix);
}
function translate(g: BufferGeometry, x: number, y: number, z: number): BufferGeometry {
  const p = g.attributes.position.array as Float32Array;
  for (let i = 0; i < p.length; i += 3) { p[i] += x; p[i + 1] += y; p[i + 2] += z; }
  return g;
}
function rotateX(g: BufferGeometry, a: number): BufferGeometry {
  const c = Math.cos(a), s = Math.sin(a);
  for (const name of ['position', 'normal']) {
    const p = g.attributes[name].array as Float32Array;
    for (let i = 0; i < p.length; i += 3) { const y = p[i + 1], z = p[i + 2]; p[i + 1] = y * c - z * s; p[i + 2] = y * s + z * c; }
  }
  return g;
}
function addWhite(g: BufferGeometry): BufferGeometry {
  if (!g.attributes.color) g.setAttribute('color', new BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
  return g;
}

// ------------------------------------------------------------------ primitive cache
export const G: Record<string, BufferGeometry> = {};
/** Unit cylinder on its base with any number of sides (made on demand). */
const cylG = (seg: number): BufferGeometry => G['cyl' + seg] ?? (G['cyl' + seg] = addWhite(translate(cylGeom(1, 1, 1, seg), 0, 0.5, 0)));

export function initGeoms(): void {
  G.box = boxGeom(1, 1, 1);
  G.boxB = translate(boxGeom(1, 1, 1), 0, 0.5, 0);
  G.sph = sphereGeom(1, 12, 8);
  G.torusHi = torusGeom(1, 0.05, 8, 48);
  G.plane = planeGeom(1, 1); G.planeUp = rotateX(planeGeom(1, 1), -HPI); G.planeB = translate(planeGeom(1, 1), 0, 0.5, 0);
  for (const k in G) addWhite(G[k]);
}

// ------------------------------------------------------------------ vertex appenders
interface Bin { mat: string; p: number[]; n: number[]; u: number[]; c: number[]; i: number[] }
const newBin = (m: string): Bin => ({ mat: m, p: [], n: [], u: [], c: [], i: [] });

/**
 * Append a transformed copy of `geom` to a bin. uvMode 1 projects world-space uv along the dominant normal axis
 * (uvS world units per repeat); otherwise the geometry's own uv is scaled by (us, vs).
 */
function appendGeom(b: Bin, geom: BufferGeometry, e: ArrayLike<number>, cr: number, cg: number, cb: number, uvMode: number, us: number, vs: number, uvS: number): void {
  const pa = geom.attributes.position.array as Float32Array, na = geom.attributes.normal.array as Float32Array;
  const ua = geom.attributes.uv ? (geom.attributes.uv.array as Float32Array) : null, ia = geom.index ? geom.index.array : null;
  const ca = geom.attributes.color ? (geom.attributes.color.array as Float32Array) : null;
  const base = b.p.length / 3, vc = pa.length / 3;
  const m0 = e[0], m1 = e[1], m2 = e[2], m4 = e[4], m5 = e[5], m6 = e[6], m8 = e[8], m9 = e[9], m10 = e[10], tx = e[12], ty = e[13], tz = e[14];
  // cofactor (inverse-transpose * det) for normals
  const c00 = m5 * m10 - m6 * m9, c01 = m6 * m8 - m4 * m10, c02 = m4 * m9 - m5 * m8;
  const c10 = m9 * m2 - m10 * m1, c11 = m10 * m0 - m8 * m2, c12 = m8 * m1 - m9 * m0;
  const c20 = m1 * m6 - m2 * m5, c21 = m2 * m4 - m0 * m6, c22 = m0 * m5 - m1 * m4;
  const det = m0 * c00 + m1 * c01 + m2 * c02, sg = det < 0 ? -1 : 1, inv = uvS > 0 ? 1 / uvS : 1;
  const P = b.p, N = b.n, U = b.u, C = b.c;
  for (let v = 0; v < vc; v++) {
    const x = pa[v * 3], y = pa[v * 3 + 1], z = pa[v * 3 + 2];
    const wx = m0 * x + m4 * y + m8 * z + tx, wy = m1 * x + m5 * y + m9 * z + ty, wz = m2 * x + m6 * y + m10 * z + tz;
    P.push(wx, wy, wz);
    const nx = na[v * 3], ny = na[v * 3 + 1], nz = na[v * 3 + 2];
    let ax = (c00 * nx + c10 * ny + c20 * nz) * sg, ay = (c01 * nx + c11 * ny + c21 * nz) * sg, az = (c02 * nx + c12 * ny + c22 * nz) * sg;
    const il = 1 / (Math.sqrt(ax * ax + ay * ay + az * az) || 1); ax *= il; ay *= il; az *= il;
    N.push(ax, ay, az);
    if (uvMode === 1 && uvS > 0) {
      const fx = Math.abs(ax), fy = Math.abs(ay), fz = Math.abs(az);
      if (fy >= fx && fy >= fz) U.push(wx * inv, wz * inv); else if (fx >= fz) U.push(wz * inv, wy * inv); else U.push(wx * inv, wy * inv);
    } else if (ua) U.push(ua[v * 2] * us, ua[v * 2 + 1] * vs); else U.push(0, 0);
    if (ca) C.push(cr * ca[v * 3], cg * ca[v * 3 + 1], cb * ca[v * 3 + 2]); else C.push(cr, cg, cb);
  }
  const I = b.i;
  if (ia) { if (sg > 0) for (let k = 0; k < ia.length; k++) I.push(base + ia[k]); else for (let k = 0; k < ia.length; k += 3) I.push(base + ia[k], base + ia[k + 2], base + ia[k + 1]); }
  else { if (sg > 0) for (let k = 0; k < vc; k++) I.push(base + k); else for (let k = 0; k < vc; k += 3) I.push(base + k, base + k + 2, base + k + 1); }
}
function binToGeometry(b: Bin): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(b.p), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(b.n), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(b.u), 2));
  g.setAttribute('color', new BufferAttribute(new Float32Array(b.c), 3));
  g.setIndex(new BufferAttribute(b.p.length / 3 > 65535 ? new Uint32Array(b.i) : new Uint16Array(b.i), 1));
  return g;
}

interface Sink {
  add(geom: BufferGeometry, mat: string, m: Matrix4, cr?: number, cg?: number, cb?: number, uvMode?: number, us?: number, vs?: number): void;
}

/** Static world geometry, merged per material per spatial chunk so culling (view and shadow) stays effective. */
export class Batcher implements Sink {
  private bins = new Map<string, Bin>();
  constructor(private cs = 16) {}
  private bin(m: string, x: number, z: number): Bin {
    const k = m + '|' + Math.floor(x / this.cs) + '|' + Math.floor(z / this.cs);
    let b = this.bins.get(k);
    if (!b) { mat(m); b = newBin(m); this.bins.set(k, b); }
    return b;
  }
  add(geom: BufferGeometry, m: string, mx: Matrix4, cr = 1, cg = 1, cb = 1, uvMode = 0, us = 1, vs = 1): void {
    const e = mx.elements;
    appendGeom(this.bin(m, e[12], e[14]), geom, e, cr, cg, cb, uvMode, us, vs, MATS[m].uvS);
  }
  /** One quad; a, b, c, d counter-clockwise seen from the normal side. c0..c3 shade the corners. */
  quad(m: string, ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number,
    nx: number, ny: number, nz: number, c0 = 1, c1 = 1, c2 = 1, c3 = 1, tr = 1, tg = 1, tb = 1): void {
    const b = this.bin(m, (ax + cx) * 0.5, (az + cz) * 0.5), base = b.p.length / 3, uvS = MATS[m].uvS, inv = uvS > 0 ? 1 / uvS : 1;
    b.p.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    b.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    const fx = Math.abs(nx), fy = Math.abs(ny), fz = Math.abs(nz);
    if (uvS <= 0) b.u.push(0, 0, 1, 0, 1, 1, 0, 1);
    else if (fy >= fx && fy >= fz) b.u.push(ax * inv, az * inv, bx * inv, bz * inv, cx * inv, cz * inv, dx * inv, dz * inv);
    else if (fx >= fz) b.u.push(az * inv, ay * inv, bz * inv, by * inv, cz * inv, cy * inv, dz * inv, dy * inv);
    else b.u.push(ax * inv, ay * inv, bx * inv, by * inv, cx * inv, cy * inv, dx * inv, dy * inv);
    b.c.push(c0 * tr, c0 * tg, c0 * tb, c1 * tr, c1 * tg, c1 * tb, c2 * tr, c2 * tg, c2 * tb, c3 * tr, c3 * tg, c3 * tb);
    b.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  /** Commit every bin as one mesh under `group`. */
  build(group: Group): Mesh[] {
    const out: Mesh[] = [];
    for (const b of this.bins.values()) {
      if (!b.p.length) continue;
      const def = MATS[b.mat], mesh = new Mesh(binToGeometry(b), def.m);
      mesh.castShadow = def.cast; mesh.receiveShadow = def.recv; mesh.renderOrder = def.order; mesh.matrixAutoUpdate = false;
      group.add(mesh); out.push(mesh);
    }
    this.bins.clear();
    return out;
  }
}

/** Collects one rigid part in local space (things that move). */
class PartSink implements Sink {
  private bins = new Map<string, Bin>();
  add(geom: BufferGeometry, m: string, mx: Matrix4, cr = 1, cg = 1, cb = 1, uvMode = 0, us = 1, vs = 1): void {
    let b = this.bins.get(m);
    if (!b) { mat(m); b = newBin(m); this.bins.set(m, b); }
    appendGeom(b, geom, mx.elements, cr, cg, cb, uvMode, us, vs, MATS[m].uvS);
  }
  finish(): Part[] {
    const out: Part[] = [];
    for (const b of this.bins.values()) out.push({ mat: b.mat, geometry: binToGeometry(b) });
    return out;
  }
}
export interface Part { mat: string; geometry: BufferGeometry }

// ------------------------------------------------------------------ modelling kit
const Y = new Vector3(0, 1, 0);
export class Kit {
  base = new Matrix4();
  col: [number, number, number] = [1, 1, 1];
  private m = new Matrix4(); private l = new Matrix4(); private q = new Quaternion(); private e = new Euler();
  private p = new Vector3(); private s = new Vector3(); private d = new Vector3(); private us = 1; private vs = 1;
  constructor(public sink: Sink) {}
  /** Set the working frame: origin, yaw, uniform scale. */
  at(x: number, y: number, z: number, ry = 0, sc = 1): this {
    this.e.set(0, ry, 0); this.q.setFromEuler(this.e); this.base.compose(this.p.set(x, y, z), this.q, this.s.set(sc, sc, sc));
    return this;
  }
  tint(r = 1, g?: number, b?: number): this {
    this.col[0] = r; this.col[1] = g === undefined ? r : g; this.col[2] = b === undefined ? r : b;
    return this;
  }
  /** A point of the working frame in world space. */
  wp(x: number, y: number, z: number): [number, number, number] {
    this.p.set(x, y, z).applyMatrix4(this.base);
    return [this.p.x, this.p.y, this.p.z];
  }
  geo(g: BufferGeometry, mt: string, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0, uvMode = 0, us = 1, vs = 1): this {
    this.e.set(rx, ry, rz); this.q.setFromEuler(this.e); this.l.compose(this.p.set(x, y, z), this.q, this.s.set(sx, sy, sz));
    this.m.multiplyMatrices(this.base, this.l);
    this.sink.add(g, mt, this.m, this.col[0], this.col[1], this.col[2], uvMode, us, vs);
    return this;
  }
  /** Geometry already in the working frame's units, world-projected uv. */
  raw(g: BufferGeometry, mt: string, x = 0, y = 0, z = 0, ry = 0): this { return this.geo(g, mt, x, y, z, 1, 1, 1, 0, ry, 0, 1); }
  box(mt: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0): this { return this.geo(G.box, mt, x, y, z, sx, sy, sz, rx, ry, rz, 1); }
  /** Box standing on its base. */
  boxB(mt: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0): this { return this.geo(G.boxB, mt, x, y, z, sx, sy, sz, rx, ry, rz, 1); }
  private uvs(mt: string, r: number, h: number): void {
    const s = MATS[mt].uvS;
    this.us = s > 0 ? Math.max(1, Math.round((TAU * r) / s)) : 1; this.vs = s > 0 ? Math.max(0.25, h / s) : 1;
  }
  /** Cylinder standing on its base. */
  cyl(mt: string, x: number, y: number, z: number, r: number, h: number, seg = 8, rx = 0, rz = 0): this {
    this.uvs(mt, r, h);
    return this.geo(cylG(seg), mt, x, y, z, r, h, r, rx, 0, rz, 0, this.us, this.vs);
  }
  sph(mt: string, x: number, y: number, z: number, r: number): this {
    this.uvs(mt, r, r * 2);
    return this.geo(G.sph, mt, x, y, z, r, r, r, 0, 0, 0, 0, this.us, this.vs);
  }
  /** Cylinder strut between two points. */
  beam(mt: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, seg = 6): this {
    this.d.set(x1 - x0, y1 - y0, z1 - z0); const len = this.d.length() || 0.001; this.d.multiplyScalar(1 / len); this.q.setFromUnitVectors(Y, this.d);
    this.l.compose(this.p.set(x0, y0, z0), this.q, this.s.set(r, len, r)); this.m.multiplyMatrices(this.base, this.l); this.uvs(mt, r, len);
    this.sink.add(cylG(seg), mt, this.m, this.col[0], this.col[1], this.col[2], 0, this.us, this.vs);
    return this;
  }
  /** An upright slab between two ground points: `h` tall from y, `t` thick. */
  wall(mt: string, x0: number, z0: number, x1: number, z1: number, y: number, h: number, t: number): this {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz) || 0.001;
    return this.geo(G.boxB, mt, (x0 + x1) / 2, y, (z0 + z1) / 2, len, h, t, 0, Math.atan2(-dz, dx), 0, 1);
  }
}

export function buildPart(fn: (k: Kit) => void): Part[] {
  const sink = new PartSink(), k = new Kit(sink);
  fn(k);
  return sink.finish();
}
/** Meshes for a built part. */
export function partObj(parts: Part[]): Group {
  const g = new Group();
  for (const p of parts) {
    const def = MATS[p.mat], mesh = new Mesh(p.geometry, def.m);
    mesh.castShadow = def.cast; mesh.receiveShadow = def.recv; mesh.renderOrder = def.order;
    g.add(mesh);
  }
  return g;
}

// ------------------------------------------------------------------ town shapes
export type Pt = readonly [number, number];

/** Points along an arc (centre cx, cz; angles measured from +x toward +z). */
export function arcPts(cx: number, cz: number, r: number, a0: number, a1: number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  return out;
}
/** Rectangle outline with rounded corners (radius r, n segments per corner), counter-clockwise seen from above (+y). */
function roundRectPts(x0: number, z0: number, x1: number, z1: number, r: number, n = 4): Pt[] {
  r = Math.min(r, (x1 - x0) / 2, (z1 - z0) / 2);
  if (r <= 0.001) return [[x0, z0], [x0, z1], [x1, z1], [x1, z0]];
  const out: Pt[] = [];
  const corner = (cx: number, cz: number, a0: number): void => { for (let i = 0; i <= n; i++) { const a = a0 + (HPI * i) / n; out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); } };
  corner(x0 + r, z0 + r, PI); corner(x1 - r, z0 + r, -HPI); corner(x1 - r, z1 - r, 0); corner(x0 + r, z1 - r, HPI);
  return fixWinding(dedupe(out));
}
function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4) out.push(p); }
  const a = out[0], b = out[out.length - 1];
  if (out.length > 1 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-4) out.pop();
  return out;
}
/** Signed area in the xz plane; positive when the outline winds so that its top face points up after our extrusion. */
function area(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
/** Outlines are kept with negative xz area: walking the outline, the outside is on the left when seen from above. */
function fixWinding(pts: Pt[]): Pt[] { return area(pts) > 0 ? pts.slice().reverse() : pts; }

export interface PrismOpts {
  /** soften the top edge by this much (a chamfer) */
  bevel?: number;
  /** vertex colour at the base and at the top of the walls (contact shading) */
  shade?: [number, number];
}
/**
 * Extrude an outline in the xz plane from y0 up to y1. Returns walls and top separately so the caller can give the
 * two different materials. Normals round over gentle corners.
 */
export function prismGeoms(outline: readonly Pt[], y0: number, y1: number, o: PrismOpts = {}): { walls: BufferGeometry; top: BufferGeometry } {
  const pts = fixWinding(dedupe(outline.slice())), bev = o.bevel ?? 0, smooth = 0.9, sh = o.shade ?? [1, 1];
  const wp: number[] = [], wn: number[] = [], wu: number[] = [], wc: number[] = [], wi: number[] = [];
  {
    const loop = pts, n = loop.length;
    // per-edge outward normals
    const en: Pt[] = [];
    for (let i = 0; i < n; i++) {
      const a = loop[i], b = loop[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
      en.push([-dz / l, dx / l]);
    }
    const insetPt = (i: number, d: number): Pt => {
      if (d === 0) return loop[i];
      const e0 = en[(i + n - 1) % n], e1 = en[i]; let mx = e0[0] + e1[0], mz = e0[1] + e1[1];
      const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
      const k = d / Math.max(0.35, mx * e1[0] + mz * e1[1]);
      return [loop[i][0] - mx * k, loop[i][1] - mz * k];
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, e = en[i], ep = en[(i + n - 1) % n], enx = en[j];
      const sm0 = Math.acos(Math.max(-1, Math.min(1, e[0] * ep[0] + e[1] * ep[1]))) < smooth, sm1 = Math.acos(Math.max(-1, Math.min(1, e[0] * enx[0] + e[1] * enx[1]))) < smooth;
      const nrm = (a: Pt, b: Pt, s: boolean): Pt => { if (!s) return a; const x = a[0] + b[0], z = a[1] + b[1], l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
      const n0 = nrm(e, ep, sm0), n1 = nrm(e, enx, sm1), a = loop[i], b = loop[j], yt = y1 - bev;
      const base = wp.length / 3;
      wp.push(a[0], y0, a[1], b[0], y0, b[1], b[0], yt, b[1], a[0], yt, a[1]);
      wn.push(n0[0], 0, n0[1], n1[0], 0, n1[1], n1[0], 0, n1[1], n0[0], 0, n0[1]);
      wu.push(0, 0, 1, 0, 1, 1, 0, 1); wc.push(sh[0], sh[0], sh[0], sh[0], sh[0], sh[0], sh[1], sh[1], sh[1], sh[1], sh[1], sh[1]);
      wi.push(base, base + 1, base + 2, base, base + 2, base + 3);
      if (bev > 0) {
        const a2 = insetPt(i, bev), b2 = insetPt(j, bev), s = Math.SQRT1_2, b0 = wp.length / 3;
        wp.push(a[0], yt, a[1], b[0], yt, b[1], b2[0], y1, b2[1], a2[0], y1, a2[1]);
        wn.push(n0[0] * s, s, n0[1] * s, n1[0] * s, s, n1[1] * s, n1[0] * s, s, n1[1] * s, n0[0] * s, s, n0[1] * s);
        wu.push(0, 0, 1, 0, 1, 1, 0, 1); for (let q = 0; q < 12; q++) wc.push(sh[1]);
        wi.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
      }
    }
  }
  const walls = new BufferGeometry();
  walls.setAttribute('position', new BufferAttribute(new Float32Array(wp), 3)); walls.setAttribute('normal', new BufferAttribute(new Float32Array(wn), 3));
  walls.setAttribute('uv', new BufferAttribute(new Float32Array(wu), 2)); walls.setAttribute('color', new BufferAttribute(new Float32Array(wc), 3)); walls.setIndex(wi);
  // the top face, inside the chamfer
  const tp: number[] = [], tn: number[] = [], tu: number[] = [], ti: number[] = [];
  const contour = (bev > 0 ? insetLoop(pts, bev) : pts).map((p) => new Vector2(p[0], p[1]));
  for (const v of contour) { tp.push(v.x, y1, v.y); tn.push(0, 1, 0); tu.push(v.x, v.y); }
  for (const t of ShapeUtils.triangulateShape(contour, [])) {
    const a = contour[t[0]], b = contour[t[1]], c = contour[t[2]], cr = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    // in xz, a positive cross product winds clockwise seen from +y
    if (cr > 0) ti.push(t[0], t[2], t[1]); else ti.push(t[0], t[1], t[2]);
  }
  const top = new BufferGeometry();
  top.setAttribute('position', new BufferAttribute(new Float32Array(tp), 3)); top.setAttribute('normal', new BufferAttribute(new Float32Array(tn), 3));
  top.setAttribute('uv', new BufferAttribute(new Float32Array(tu), 2)); top.setIndex(ti);
  return { walls: walls, top: addWhite(top) };
}
/** Shrink an outline by d (mitred). */
function insetLoop(loop: readonly Pt[], d: number): Pt[] {
  const pts = fixWinding(loop.slice()), n = pts.length, out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n], c = pts[i], q = pts[(i + 1) % n];
    let ax = -(c[1] - p[1]), az = c[0] - p[0]; const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
    let bx = -(q[1] - c[1]), bz = q[0] - c[0]; const bl = Math.hypot(bx, bz) || 1; bx /= bl; bz /= bl;
    let mx = ax + bx, mz = az + bz; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const k = d / Math.max(0.35, mx * bx + mz * bz);
    out.push([c[0] - mx * k, c[1] - mz * k]);
  }
  return out;
}

/** A box with rounded vertical corners and a softened top edge, standing on y = 0, centred on x and z. */
const rboxCache = new Map<string, { walls: BufferGeometry; top: BufferGeometry }>();
export function roundBox(w: number, h: number, d: number, r = 0.25, bevel = 0.08, shade: [number, number] = [0.72, 1]): { walls: BufferGeometry; top: BufferGeometry } {
  const key = [w, h, d, r, bevel, shade[0], shade[1]].map((v) => v.toFixed(3)).join(',');
  let g = rboxCache.get(key);
  if (!g) { g = prismGeoms(roundRectPts(-w / 2, -d / 2, w / 2, d / 2, r, 4), 0, h, { bevel, shade }); rboxCache.set(key, g); }
  return g;
}
