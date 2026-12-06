// Where the knight can stand. The town is authored as walkable shapes with heights (terraces, stairs as ramps) and
// blockers (walls, rails, props), rasterised to a fine grid; a signed distance field over that grid gives smooth
// sliding collision against any outline, and a coarser pass of it answers click-to-move path queries.
import { clamp } from '../core/math';

export type P2 = readonly [number, number];
/** A mesh's vertices, as three.js keeps them. */
export interface Verts { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number }

export class NavField {
  readonly w: number;
  readonly h: number;
  private walk: Uint8Array;
  private blk: Uint8Array;
  private hgt: Float32Array;
  private dist!: Float32Array;
  private baked = false;
  /** how far the floor may rise or fall across a disc that still counts as open (decks are level; wild ground is not) */
  private tol = 0.05;
  /** the lowest and the highest floor laid by field() */
  private foot = 1e9; private top = -1e9;
  // A* scratch (half resolution)
  private cw = 0; private ch = 0;
  private open!: Uint8Array; private g!: Float32Array; private from!: Int32Array; private stamp!: Uint32Array; private st = 0;

  constructor(readonly x0: number, readonly z0: number, x1: number, z1: number, readonly cell = 0.25) {
    this.w = Math.ceil((x1 - x0) / cell); this.h = Math.ceil((z1 - z0) / cell);
    const n = this.w * this.h;
    this.walk = new Uint8Array(n); this.blk = new Uint8Array(n); this.hgt = new Float32Array(n);
  }
  private each(xa: number, za: number, xb: number, zb: number, fn: (i: number, x: number, z: number) => void): void {
    const c = this.cell, i0 = clamp(Math.floor((Math.min(xa, xb) - this.x0) / c), 0, this.w - 1), i1 = clamp(Math.ceil((Math.max(xa, xb) - this.x0) / c), 0, this.w - 1);
    const j0 = clamp(Math.floor((Math.min(za, zb) - this.z0) / c), 0, this.h - 1), j1 = clamp(Math.ceil((Math.max(za, zb) - this.z0) / c), 0, this.h - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * this.w + i, this.x0 + (i + 0.5) * c, this.z0 + (j + 0.5) * c);
  }
  // ---- walkable ground
  rect(xa: number, za: number, xb: number, zb: number, y: number): this {
    const lx = Math.min(xa, xb), hx = Math.max(xa, xb), lz = Math.min(za, zb), hz = Math.max(za, zb);
    this.each(xa, za, xb, zb, (i, x, z) => { if (x >= lx && x <= hx && z >= lz && z <= hz) { this.walk[i] = 1; this.hgt[i] = y; } });
    return this;
  }
  circle(cx: number, cz: number, r: number, y: number): this {
    this.each(cx - r, cz - r, cx + r, cz + r, (i, x, z) => { if ((x - cx) ** 2 + (z - cz) ** 2 <= r * r) { this.walk[i] = 1; this.hgt[i] = y; } });
    return this;
  }
  poly(pts: readonly P2[], y: number): this {
    const b = bounds(pts);
    this.each(b[0], b[1], b[2], b[3], (i, x, z) => { if (inPoly(pts, x, z)) { this.walk[i] = 1; this.hgt[i] = y; } });
    return this;
  }
  /** A stair or ramp: height runs from ya at (xa, za) to yb at (xb, zb) along that line; `half` is its half width. */
  ramp(xa: number, za: number, xb: number, zb: number, half: number, ya: number, yb: number): this {
    const dx = xb - xa, dz = zb - za, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len;
    this.each(Math.min(xa, xb) - half, Math.min(za, zb) - half, Math.max(xa, xb) + half, Math.max(za, zb) + half, (i, x, z) => {
      const t = (x - xa) * ux + (z - za) * uz, s = Math.abs((x - xa) * -uz + (z - za) * ux);
      if (t >= 0 && t <= len && s <= half) { this.walk[i] = 1; this.hgt[i] = ya + ((yb - ya) * t) / len; }
    });
    return this;
  }
  /**
   * Natural ground: every cell where `on` holds becomes floor at the height `y` gives there. Ground that rolls is
   * level nowhere, so from then on free() lets the floor differ by `tol` across the disc it tests.
   */
  field(on: (x: number, z: number) => boolean, y: (x: number, z: number) => number, tol = 0.7): this {
    this.each(this.x0, this.z0, this.x0 + this.w * this.cell, this.z0 + this.h * this.cell, (i, x, z) => { if (on(x, z)) { this.walk[i] = 1; const v = (this.hgt[i] = y(x, z)); if (v < this.foot) this.foot = v; if (v > this.top) this.top = v; } });
    this.tol = Math.max(this.tol, tol);
    return this;
  }
  /** Remove ground (open water, void). */
  cutRect(xa: number, za: number, xb: number, zb: number): this {
    const lx = Math.min(xa, xb), hx = Math.max(xa, xb), lz = Math.min(za, zb), hz = Math.max(za, zb);
    this.each(xa, za, xb, zb, (i, x, z) => { if (x >= lx && x <= hx && z >= lz && z <= hz) this.walk[i] = 0; });
    return this;
  }
  cutRing(cx: number, cz: number, r0: number, r1: number): this {
    this.each(cx - r1, cz - r1, cx + r1, cz + r1, (i, x, z) => { const d = (x - cx) ** 2 + (z - cz) ** 2; if (d >= r0 * r0 && d <= r1 * r1) this.walk[i] = 0; });
    return this;
  }
  // ---- obstacles
  blockCircle(cx: number, cz: number, r: number): this {
    this.each(cx - r, cz - r, cx + r, cz + r, (i, x, z) => { if ((x - cx) ** 2 + (z - cz) ** 2 <= r * r) this.blk[i] = 1; });
    return this;
  }
  /** Box of size w x d centred at (cx, cz), turned by rot about y. */
  blockBox(cx: number, cz: number, w: number, d: number, rot = 0): this {
    const c = Math.cos(rot), s = Math.sin(rot), ext = Math.hypot(w, d) / 2;
    this.each(cx - ext, cz - ext, cx + ext, cz + ext, (i, x, z) => {
      const dx = x - cx, dz = z - cz, lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) <= w / 2 && Math.abs(lz) <= d / 2) this.blk[i] = 1;
    });
    return this;
  }
  blockRect(xa: number, za: number, xb: number, zb: number): this { return this.blockBox((xa + xb) / 2, (za + zb) / 2, Math.abs(xb - xa), Math.abs(zb - za)); }
  /** A wall or rail between two points, `wd` wide. */
  blockSeg(xa: number, za: number, xb: number, zb: number, wd = 0.5): this {
    const dx = xb - xa, dz = zb - za, l2 = dx * dx + dz * dz || 1, hw = wd / 2;
    this.each(Math.min(xa, xb) - hw, Math.min(za, zb) - hw, Math.max(xa, xb) + hw, Math.max(za, zb) + hw, (i, x, z) => {
      const t = clamp(((x - xa) * dx + (z - za) * dz) / l2, 0, 1), px = xa + dx * t, pz = za + dz * t;
      if ((x - px) ** 2 + (z - pz) ** 2 <= hw * hw) this.blk[i] = 1;
    });
    return this;
  }
  blockPath(pts: readonly P2[], wd = 0.5, closed = false): this {
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; this.blockSeg(a[0], a[1], b[0], b[1], wd); }
    return this;
  }
  blockPoly(pts: readonly P2[]): this {
    const b = bounds(pts);
    this.each(b[0], b[1], b[2], b[3], (i, x, z) => { if (inPoly(pts, x, z)) this.blk[i] = 1; });
    return this;
  }
  /**
   * Close the ground under whatever of a box (xa..xb, y0..y1, za..zb) stands in a body's way: between a knee and a
   * head above the floor there. What a body can step onto or walk under leaves the floor open.
   */
  blockBand(xa: number, za: number, xb: number, zb: number, y0: number, y1: number, lo = 0.45, hi = 1.75): this {
    const lx = Math.min(xa, xb), hx = Math.max(xa, xb), lz = Math.min(za, zb), hz = Math.max(za, zb);
    this.each(xa, za, xb, zb, (i, x, z) => { if (x >= lx && x <= hx && z >= lz && z <= hz && this.walk[i] && y0 < this.hgt[i] + hi && y1 > this.hgt[i] + lo) this.blk[i] = 1; });
    return this;
  }
  /**
   * The same for a mesh, a triangle at a time: `pos` its vertices, `idx` its triangles (or null: every three vertices
   * are one), `e` what carries them into the world (a matrix's sixteen numbers, by columns). A model closes the ground
   * exactly where it is, and nowhere else: under an arch's legs and not under its span.
   */
  blockMesh(pos: Verts, idx: { count: number; getX(i: number): number } | null, e: ArrayLike<number>, lo = 0.45, hi = 1.75): this {
    const n = pos.count, w = new Float32Array(n * 3), c = this.cell, W = this.w, H = this.h, x0 = this.x0, z0 = this.z0, walk = this.walk, hgt = this.hgt, blk = this.blk;
    let ylo = 1e9, yhi = -1e9;
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), o = i * 3;
      w[o] = e[0] * x + e[4] * y + e[8] * z + e[12]; w[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; w[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      if (w[o + 1] < ylo) ylo = w[o + 1]; if (w[o + 1] > yhi) yhi = w[o + 1];
    }
    const mark = (x: number, z: number): void => { const i = Math.floor((x - x0) / c), j = Math.floor((z - z0) / c); if (i >= 0 && j >= 0 && i < W && j < H) blk[j * W + i] = 1; };
    const tri = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, depth: number): void => {
      const ex = Math.max(ax, bx, cx) - Math.min(ax, bx, cx), ez = Math.max(az, bz, cz) - Math.min(az, bz, cz), ey = Math.max(ay, by, cy) - Math.min(ay, by, cy);
      if ((ex > c * 1.4 || ez > c * 1.4 || ey > 0.7) && depth < 8) {
        const px = (ax + bx) / 2, py = (ay + by) / 2, pz = (az + bz) / 2, qx = (bx + cx) / 2, qy = (by + cy) / 2, qz = (bz + cz) / 2, rx = (cx + ax) / 2, ry = (cy + ay) / 2, rz = (cz + az) / 2;
        tri(ax, ay, az, px, py, pz, rx, ry, rz, depth + 1); tri(px, py, pz, bx, by, bz, qx, qy, qz, depth + 1); tri(rx, ry, rz, qx, qy, qz, cx, cy, cz, depth + 1); tri(px, py, pz, qx, qy, qz, rx, ry, rz, depth + 1);
        return;
      }
      const mx = (ax + bx + cx) / 3, mz = (az + bz + cz) / 3, i = Math.floor((mx - x0) / c), j = Math.floor((mz - z0) / c);
      if (i < 0 || j < 0 || i >= W || j >= H || !walk[j * W + i]) return;
      const f = hgt[j * W + i];
      if (Math.min(ay, by, cy) > f + hi || Math.max(ay, by, cy) < f + lo) return;
      blk[j * W + i] = 1; mark(ax, az); mark(bx, bz); mark(cx, cz);
    };
    // (none of it reaches the floors at all: a thing in the sky, or sunk in the ground)
    if (ylo > this.top + hi || yhi < this.foot + lo) return this;
    const m = idx ? idx.count : n;
    for (let t = 0; t + 2 < m; t += 3) {
      const a = (idx ? idx.getX(t) : t) * 3, b = (idx ? idx.getX(t + 1) : t + 1) * 3, d = (idx ? idx.getX(t + 2) : t + 2) * 3;
      const y0 = Math.min(w[a + 1], w[b + 1], w[d + 1]);
      if (y0 > this.top + hi) continue;
      tri(w[a], w[a + 1], w[a + 2], w[b], w[b + 1], w[b + 2], w[d], w[d + 1], w[d + 2], 0);
    }
    return this;
  }
  /** How far each cell is from the nearest thing that stands on the ground (m, to within a tenth; 0 inside one). */
  blockDist(): Float32Array {
    const w = this.w, h = this.h, d = new Float32Array(w * h), c = this.cell, a = c, b = c * 1.4142;
    for (let i = 0; i < w * h; i++) d[i] = this.blk[i] && this.walk[i] ? 0 : 1e6;
    for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; d[k] = Math.min(d[k], d[k - 1] + a, d[k - w] + a, d[k - w - 1] + b, d[k - w + 1] + b); }
    for (let j = h - 2; j > 0; j--) for (let i = w - 2; i > 0; i--) { const k = j * w + i; d[k] = Math.min(d[k], d[k + 1] + a, d[k + w] + a, d[k + w + 1] + b, d[k + w - 1] + b); }
    return d;
  }
  /** Clear obstacles in a rectangle (a doorway through a rail). */
  unblockRect(xa: number, za: number, xb: number, zb: number): this {
    const lx = Math.min(xa, xb), hx = Math.max(xa, xb), lz = Math.min(za, zb), hz = Math.max(za, zb);
    this.each(xa, za, xb, zb, (i, x, z) => { if (x >= lx && x <= hx && z >= lz && z <= hz) this.blk[i] = 0; });
    return this;
  }

  /** Close the grid: drops become walls, then build the distance field and the path grid. */
  bake(): void {
    const w = this.w, h = this.h, n = w * h, op = new Uint8Array(n);
    for (let i = 0; i < n; i++) op[i] = this.walk[i] && !this.blk[i] ? 1 : 0;
    // a step taller than a stair tread is a ledge: nobody walks off a terrace
    const ledge = new Uint8Array(n);
    for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
      const k = j * w + i; if (!op[k]) continue;
      const y = this.hgt[k];
      if ((op[k + 1] && Math.abs(this.hgt[k + 1] - y) > 0.45) || (op[k + w] && Math.abs(this.hgt[k + w] - y) > 0.45)) ledge[k] = 1;
    }
    for (let k = 0; k < n; k++) if (ledge[k]) { op[k] = 0; if (k + 1 < n) op[k + 1] = 0; if (k + w < n) op[k + w] = 0; }
    for (let i = 0; i < w; i++) { op[i] = 0; op[(h - 1) * w + i] = 0; }
    for (let j = 0; j < h; j++) { op[j * w] = 0; op[j * w + w - 1] = 0; }
    // heights bleed outward so sampling next to a wall never reads garbage
    const known = new Uint8Array(n);
    for (let i = 0; i < n; i++) known[i] = this.walk[i];
    for (let pass = 0; pass < 6; pass++) {
      const add: number[] = [];
      for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
        const k = j * w + i; if (known[k]) continue;
        let s = 0, c = 0;
        if (known[k - 1]) { s += this.hgt[k - 1]; c++; } if (known[k + 1]) { s += this.hgt[k + 1]; c++; }
        if (known[k - w]) { s += this.hgt[k - w]; c++; } if (known[k + w]) { s += this.hgt[k + w]; c++; }
        if (c) { this.hgt[k] = s / c; add.push(k); }
      }
      for (const k of add) known[k] = 1;
    }
    // exact Euclidean distance to the nearest closed cell (Felzenszwalb & Huttenlocher)
    const INF = 1e12, f = new Float64Array(Math.max(w, h)), d = new Float64Array(Math.max(w, h)), v = new Int32Array(Math.max(w, h)), zz = new Float64Array(Math.max(w, h) + 1);
    const sq = new Float64Array(n);
    for (let i = 0; i < n; i++) sq[i] = op[i] ? INF : 0;
    const edt1 = (len: number): void => {
      let k = 0; v[0] = 0; zz[0] = -INF; zz[1] = INF;
      for (let q = 1; q < len; q++) {
        let s = 0;
        for (;;) { const p = v[k]; s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p); if (s <= zz[k] && k > 0) k--; else break; }
        k++; v[k] = q; zz[k] = s; zz[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < len; q++) { while (zz[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p]; }
    };
    for (let i = 0; i < w; i++) { for (let j = 0; j < h; j++) f[j] = sq[j * w + i]; edt1(h); for (let j = 0; j < h; j++) sq[j * w + i] = d[j]; }
    for (let j = 0; j < h; j++) { for (let i = 0; i < w; i++) f[i] = sq[j * w + i]; edt1(w); for (let i = 0; i < w; i++) sq[j * w + i] = d[i]; }
    this.dist = new Float32Array(n);
    for (let i = 0; i < n; i++) this.dist[i] = op[i] ? Math.sqrt(sq[i]) * this.cell - this.cell * 0.5 : -this.cell * 0.5;
    // path grid at half resolution
    this.cw = w >> 1; this.ch = h >> 1;
    const cn = this.cw * this.ch;
    this.open = new Uint8Array(cn); this.g = new Float32Array(cn); this.from = new Int32Array(cn); this.stamp = new Uint32Array(cn);
    for (let j = 0; j < this.ch; j++) for (let i = 0; i < this.cw; i++) {
      const x = this.x0 + (i + 0.5) * this.cell * 2, z = this.z0 + (j + 0.5) * this.cell * 2;
      this.open[j * this.cw + i] = this.sdf(x, z) >= 0.46 ? 1 : 0;
    }
    this.baked = true;
  }
  private sample(a: Float32Array, x: number, z: number): number {
    const fx = clamp((x - this.x0) / this.cell - 0.5, 0, this.w - 1.001), fz = clamp((z - this.z0) / this.cell - 0.5, 0, this.h - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * this.w + i;
    return (a[k] * (1 - tx) + a[k + 1] * tx) * (1 - tz) + (a[k + this.w] * (1 - tx) + a[k + this.w + 1] * tx) * tz;
  }
  /** Distance from (x, z) to the nearest place the knight cannot stand (negative inside it). */
  sdf(x: number, z: number): number { return this.sample(this.dist, x, z); }
  /** Ground height. */
  height(x: number, z: number): number { return this.sample(this.hgt, x, z); }
  /** Raw walkability of the authored ground (ignores obstacles): used to place things only where there is floor. */
  isGround(x: number, z: number): boolean {
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    return i >= 0 && j >= 0 && i < this.w && j < this.h && this.walk[j * this.w + i] === 1;
  }
  /** Is this spot inside something that stands on the ground (a rock, a trunk: what was blocked out of the floor)? */
  solid(x: number, z: number): boolean {
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return false;
    const k = j * this.w + i;
    return !!this.walk[k] && !!this.blk[k];
  }
  /** Authored ground height at a point (valid before bake(), where isGround). */
  rawHeight(x: number, z: number): number {
    const i = clamp(Math.floor((x - this.x0) / this.cell), 0, this.w - 1), j = clamp(Math.floor((z - this.z0) / this.cell), 0, this.h - 1);
    return this.hgt[j * this.w + i];
  }
  /** Is a disc of radius r around (x, z) all open floor at one height? (Valid before bake(): used to scatter clutter.) */
  free(x: number, z: number, r: number): boolean {
    if (!this.isGround(x, z)) return false;
    const y = this.rawHeight(x, z);
    let ok = true;
    this.each(x - r, z - r, x + r, z + r, (i) => { if (!this.walk[i] || this.blk[i] || Math.abs(this.hgt[i] - y) > this.tol) ok = false; });
    return ok;
  }
  /** Push a circular body out of walls. Returns true if it touched something. */
  collide(e: { x: number; z: number; r: number; okX?: number; okZ?: number }): boolean {
    if (!this.baked) return false;
    let hit = false;
    for (let it = 0; it < 4; it++) {
      const d = this.sdf(e.x, e.z);
      if (d >= e.r) break;
      hit = true;
      const eps = this.cell, gx = this.sdf(e.x + eps, e.z) - this.sdf(e.x - eps, e.z), gz = this.sdf(e.x, e.z + eps) - this.sdf(e.x, e.z - eps), gl = Math.hypot(gx, gz);
      if (gl < 1e-5) { if (e.okX !== undefined) { e.x = e.okX; e.z = e.okZ!; } break; }
      const push = Math.min(e.r - d, 0.6);
      e.x += (gx / gl) * push; e.z += (gz / gl) * push;
    }
    if (this.sdf(e.x, e.z) >= e.r * 0.9) { e.okX = e.x; e.okZ = e.z; }
    else if (this.sdf(e.x, e.z) < 0.02 && e.okX !== undefined) { e.x = e.okX; e.z = e.okZ!; }
    return hit;
  }
  /** Move a point that lies in something closed (a rock, the void past a rim) out onto the open ground beside it. */
  onto(p: [number, number], pad = 0.1): void {
    if (!this.baked) return;
    for (let it = 0; it < 3; it++) {
      const d = this.sdf(p[0], p[1]);
      if (d >= pad) return;
      const eps = this.cell, gx = this.sdf(p[0] + eps, p[1]) - this.sdf(p[0] - eps, p[1]), gz = this.sdf(p[0], p[1] + eps) - this.sdf(p[0], p[1] - eps), gl = Math.hypot(gx, gz);
      if (gl < 1e-5) return;
      const push = Math.min(pad - d, 0.7);
      p[0] += (gx / gl) * push; p[1] += (gz / gl) * push;
    }
  }
  /** Can a body walk the straight line between two points? */
  clear(xa: number, za: number, xb: number, zb: number, r = 0.42): boolean {
    const len = Math.hypot(xb - xa, zb - za), n = Math.max(1, Math.ceil(len / 0.3));
    for (let i = 0; i <= n; i++) { const t = i / n; if (this.sdf(xa + (xb - xa) * t, za + (zb - za) * t) < r) return false; }
    return true;
  }
  private cellOf(x: number, z: number): number {
    const i = clamp(Math.floor((x - this.x0) / (this.cell * 2)), 0, this.cw - 1), j = clamp(Math.floor((z - this.z0) / (this.cell * 2)), 0, this.ch - 1);
    return j * this.cw + i;
  }
  private nearestOpen(c: number): number {
    if (this.open[c]) return c;
    const cx = c % this.cw, cz = (c / this.cw) | 0;
    for (let r = 1; r < 14; r++) {
      let best = -1, bd = 1e9;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = cx + dx, z = cz + dz; if (x < 0 || z < 0 || x >= this.cw || z >= this.ch) continue;
        const k = z * this.cw + x; if (!this.open[k]) continue;
        const dd = dx * dx + dz * dz; if (dd < bd) { bd = dd; best = k; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }
  /**
   * A* over the half-resolution grid, then pulled taut. Returns world points ending at (or beside) the target, or null.
   * `wide`: the body is this wide (its radius, m). It keeps to ground that has room for it wherever there is any, and
   * goes through what is too tight for it only when there is no other way (it will be stopped there, and should be).
   */
  path(sx: number, sz: number, tx: number, tz: number, wide = 0.42): Array<[number, number]> | null {
    if (!this.baked) return null;
    const cs = this.cell * 2, tight = wide > 0.5;
    const s = this.nearestOpen(this.cellOf(sx, sz)), t = this.nearestOpen(this.cellOf(tx, tz));
    if (s < 0 || t < 0) return null;
    const cw = this.cw, st = ++this.st, g = this.g, from = this.from, stamp = this.stamp, heap = new MinHeap();
    const txc = t % cw, tzc = (t / cw) | 0;
    g[s] = 0; from[s] = -1; stamp[s] = st; heap.push(s, 0);
    let found = false, guard = 0;
    while (heap.size && guard++ < 60000) {
      const c = heap.pop();
      if (c === t) { found = true; break; }
      const x = c % cw, z = (c / cw) | 0, gc = g[c];
      for (let k = 0; k < 8; k++) {
        const dx = NBX[k], dz = NBZ[k], nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= cw || nz >= this.ch) continue;
        const nn = nz * cw + nx; if (!this.open[nn]) continue;
        if (dx && dz && (!this.open[c + dx] || !this.open[c + dz * cw])) continue;
        const ng = gc + (dx && dz ? 1.414 : 1) * (tight && this.sdf(this.x0 + (nx + 0.5) * cs, this.z0 + (nz + 0.5) * cs) < wide ? 7 : 1);
        if (stamp[nn] === st && g[nn] <= ng) continue;
        g[nn] = ng; from[nn] = c; stamp[nn] = st;
        const hx = Math.abs(nx - txc), hz = Math.abs(nz - tzc);
        heap.push(nn, ng + Math.max(hx, hz) + 0.414 * Math.min(hx, hz));
      }
    }
    if (!found) return null;
    const raw: Array<[number, number]> = [];
    for (let c = t; c >= 0; c = from[c]) raw.push([this.x0 + ((c % cw) + 0.5) * cs, this.z0 + (((c / cw) | 0) + 0.5) * cs]);
    raw.reverse();
    if (this.sdf(tx, tz) >= 0.42 && this.clear(raw[raw.length - 1][0], raw[raw.length - 1][1], tx, tz)) raw.push([tx, tz]);
    // string pulling: skip every point that can be reached in a straight line
    const out: Array<[number, number]> = [];
    let ax = sx, az = sz, i = 0;
    while (i < raw.length) {
      let j = Math.min(raw.length - 1, i + 60);
      while (j > i && !this.clear(ax, az, raw[j][0], raw[j][1], wide)) j--;
      out.push(raw[j]); ax = raw[j][0]; az = raw[j][1]; i = j + 1;
    }
    return out;
  }
}
const NBX = [1, 0, -1, 0, 1, 1, -1, -1], NBZ = [0, 1, 0, -1, 1, -1, 1, -1];

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size(): number { return this.k.length; }
  push(v: number, key: number): void {
    const K = this.k, V = this.v; let i = K.length; K.push(key); V.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= K[i]) break; [K[p], K[i]] = [K[i], K[p]]; [V[p], V[i]] = [V[i], V[p]]; i = p; }
  }
  pop(): number {
    const K = this.k, V = this.v, top = V[0], lk = K.pop()!, lv = V.pop()!;
    if (K.length) {
      K[0] = lk; V[0] = lv; let i = 0;
      for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < K.length && K[l] < K[m]) m = l; if (r < K.length && K[r] < K[m]) m = r; if (m === i) break; [K[m], K[i]] = [K[i], K[m]]; [V[m], V[i]] = [V[i], V[m]]; i = m; }
    }
    return top;
  }
}
function bounds(pts: readonly P2[]): [number, number, number, number] {
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  for (const p of pts) { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); }
  return [a, b, c, d];
}
function inPoly(pts: readonly P2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
