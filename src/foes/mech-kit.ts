// The bench the machines are built on. A machine is rigid pieces, each forged here out of plain solids: bevelled
// blocks, turned stock, cut plate, hose. A piece carries its paint in its vertices (the hull-plate texture gives it
// its panel lines), and four more numbers a vertex: whether it is a lamp (an eye, a furnace mouth), whether it is
// painted or bare metal, how shut in that corner of the piece is by the rest of it (where the wet sits: grime
// gathers there and rust starts there), and whether it is on the open edge of a plate (where paint goes first; see
// the wear in mech.ts).
//
// What lives in the Fray is grown as much as made, and the bench has the solids for that too: horns and hooks drawn
// along a curve, shells turned on a lathe (whole, or a slice of one, ribbed, with a thickness to their rim), sinew in
// bundles, combs of teeth. Those pieces carry three numbers more a vertex: whether it is shell (chitin, and not
// plate), whether it is an organ (a sac lit from inside), and how strongly an organ's veins run through it there.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CatmullRomCurve3, CylinderGeometry, Euler, ExtrudeGeometry, Matrix3, Matrix4, Quaternion, Shape, SphereGeometry,
  TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type RGB = readonly [number, number, number];

const _m = new Matrix4(), _n = new Matrix3(), _q = new Quaternion(), _e = new Euler(), _p = new Vector3(), _s = new Vector3(), _v = new Vector3(), _a = new Vector3(), _b = new Vector3();
const _t = new Vector3(), _c = new Vector3(), _r = new Vector3(), _q2 = new Quaternion(), _e2 = new Euler(), _up = new Vector3(0, 1, 0);
const cache = new Map<string, BufferGeometry>();
const keep = (key: string, make: () => BufferGeometry): BufferGeometry => { let g = cache.get(key); if (!g) { g = make(); cache.set(key, g); } return g; };

/** A block with its top face drawn in (tx, tz: the top's size as a share of the bottom's) and pushed along z by `lean`. */
function taperBox(w: number, h: number, d: number, tx: number, tz: number, lean: number, bevel: number): BufferGeometry {
  const g = new RoundedBoxGeometry(w, h, d, 1, bevel), P = g.attributes.position as BufferAttribute, N = g.attributes.normal as BufferAttribute;
  const f = (p: Vector3): Vector3 => { const k = p.y / h + 0.5; return p.set(p.x * (1 + (tx - 1) * k), p.y, p.z * (1 + (tz - 1) * k) + lean * k); };
  for (let i = 0; i < P.count; i++) {
    // the normal goes with the surface: push two tangents through the same bend and cross them
    _p.fromBufferAttribute(P, i); _v.fromBufferAttribute(N, i);
    _a.set(Math.abs(_v.y) < 0.9 ? 0 : 1, Math.abs(_v.y) < 0.9 ? 1 : 0, 0).cross(_v).normalize(); _b.crossVectors(_v, _a);
    const e = 1e-3, o = f(_s.copy(_p)).clone(), ta = f(_s.copy(_p).addScaledVector(_a, e)).clone().sub(o), tb = f(_s.copy(_p).addScaledVector(_b, e)).clone().sub(o);
    _v.crossVectors(ta, tb).normalize();
    P.setXYZ(i, o.x, o.y, o.z); N.setXYZ(i, _v.x, _v.y, _v.z);
  }
  return g;
}

/** Read a list of numbers as a curve over 0..1 (one number: flat). */
const along = (v: number | readonly number[], u: number): number => {
  if (typeof v === 'number') return v;
  const f = Math.min(Math.max(u, 0), 1) * (v.length - 1), i = Math.min(Math.floor(f), v.length - 2);
  return v.length === 1 ? v[0] : v[i] + (v[i + 1] - v[i]) * (f - i);
};
/** A round limb along a curve through `pts`, as wide along its length as `radii` says; closed at both ends. */
function limbGeo(pts: ReadonlyArray<readonly [number, number, number]>, radii: number | readonly number[], seg: number, steps: number): BufferGeometry {
  const curve = new CatmullRomCurve3(pts.map((p) => new Vector3(p[0], p[1], p[2]))), n = steps || (pts.length - 1) * 4, fr = curve.computeFrenetFrames(n, false);
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, r = along(radii, u), slope = (along(radii, u + 0.5 / n) - along(radii, u - 0.5 / n)) * n / Math.max(curve.getLength(), 1e-4);
    curve.getPointAt(u, _c);
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      _r.copy(fr.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(fr.binormals[i], Math.sin(a));
      pos.push(_c.x + _r.x * r, _c.y + _r.y * r, _c.z + _r.z * r);
      _r.addScaledVector(fr.tangents[i], -slope).normalize(); nor.push(_r.x, _r.y, _r.z);
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) { const a = i * seg + j, b = i * seg + (j + 1) % seg, c = a + seg, d = b + seg; idx.push(a, b, c, b, d, c); }
  // the ends: a point where it comes to nothing, a flat cap where it was cut
  for (const end of [0, 1]) {
    const i = end * n, at = pos.length / 3, t = fr.tangents[i]; curve.getPointAt(end, _c);
    pos.push(_c.x, _c.y, _c.z); nor.push(end ? t.x : -t.x, end ? t.y : -t.y, end ? t.z : -t.z);
    for (let j = 0; j < seg; j++) { const a = i * seg + j, b = i * seg + (j + 1) % seg; if (end) idx.push(a, b, at); else idx.push(b, a, at); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3)); g.setIndex(idx);
  return g;
}
/**
 * A shell turned about y: `profile` is its outline as [radius, height], from the top down for a face that looks out.
 * `arc` is how much of the turn there is (centred on +z), `rib` = [how many, how proud] raises ridges down it, and
 * `thick` gives it an inside and a rim.
 */
function latheGeo(profile: ReadonlyArray<readonly [number, number]>, seg: number, arc: number, thick: number, rib: readonly [number, number] | null, rows: number): BufferGeometry {
  const whole = arc >= Math.PI * 2 - 1e-3, line = new CatmullRomCurve3(profile.map((p) => new Vector3(p[0], p[1], 0)), false, 'centripetal', 0.5);
  const R = rows || profile.length, W = seg + 1, P: Vector3[] = [], N: Vector3[] = [];
  for (let i = 0; i < R; i++) {
    const q = rows ? line.getPoint(i / (R - 1)) : _c.set(profile[i][0], profile[i][1], 0);
    const pr = q.x, py = q.y;
    for (let j = 0; j < W; j++) {
      const a = (j / seg - 0.5) * arc, k = rib ? 1 + rib[1] * Math.pow(0.5 + 0.5 * Math.cos(rib[0] * a), 3) : 1;
      P.push(new Vector3(Math.sin(a) * pr * k, py, Math.cos(a) * pr * k));
    }
  }
  const at = (i: number, j: number): Vector3 => P[Math.min(Math.max(i, 0), R - 1) * W + (whole ? (j + seg) % seg : Math.min(Math.max(j, 0), seg))];
  for (let i = 0; i < R; i++) for (let j = 0; j < W; j++) {
    _a.copy(at(i + 1, j)).sub(at(i - 1, j)); _b.copy(at(i, j + 1)).sub(at(i, j - 1));
    const n = new Vector3().crossVectors(_a, _b);
    if (n.lengthSq() < 1e-12) n.set(0, _a.y <= 0 ? 1 : -1, 0);
    N.push(n.normalize());
  }
  const pos: number[] = [], nor: number[] = [], idx: number[] = [], edge: number[] = [];
  // (the open edges of a turned plate are where its paint goes first: marked, for the wear)
  const rim = (k: number): number => { const i = Math.floor(k / W), j = k % W; return i === R - 1 || (i === 0 && profile[0][0] > 1e-3) || (!whole && (j === 0 || j === seg)) ? 1 : 0; };
  for (let k = 0; k < R * W; k++) { pos.push(P[k].x, P[k].y, P[k].z); nor.push(N[k].x, N[k].y, N[k].z); edge.push(rim(k)); }
  for (let i = 0; i < R - 1; i++) for (let j = 0; j < seg; j++) { const a = i * W + j, b = a + W, c = a + 1, d = b + 1; idx.push(a, b, c, b, d, c); }
  if (thick > 0) {
    const o = R * W;
    for (let k = 0; k < R * W; k++) { pos.push(P[k].x - N[k].x * thick, P[k].y - N[k].y * thick, P[k].z - N[k].z * thick); nor.push(-N[k].x, -N[k].y, -N[k].z); edge.push(rim(k)); }
    for (let i = 0; i < R - 1; i++) for (let j = 0; j < seg; j++) { const a = o + i * W + j, b = a + W, c = a + 1, d = b + 1; idx.push(a, c, b, b, c, d); }
    // the rim: a strip from the outside to the inside along every open edge, facing the way the edge faces
    const strip = (list: number[], face: (v: number) => Vector3): void => {
      for (let k = 0; k < list.length - 1; k++) {
        const base = pos.length / 3;
        for (const v of [list[k], list[k + 1]]) { const out = face(v); for (const inner of [0, 1]) { const s = (v + inner * o) * 3; pos.push(pos[s], pos[s + 1], pos[s + 2]); nor.push(out.x, out.y, out.z); edge.push(1); } }
        const q = base * 3; _a.set(pos[q + 3] - pos[q], pos[q + 4] - pos[q + 1], pos[q + 5] - pos[q + 2]); _b.set(pos[q + 6] - pos[q], pos[q + 7] - pos[q + 1], pos[q + 8] - pos[q + 2]);
        if (_a.cross(_b).dot(face(list[k])) >= 0) idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2); else idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      }
    };
    const row = (i: number): number[] => Array.from({ length: W }, (_, j) => i * W + j), col = (j: number): number[] => Array.from({ length: R }, (_, i) => i * W + j), h = arc / 2;
    strip(row(R - 1), (v) => _t.copy(P[v]).sub(P[v - W]).normalize());
    if (profile[0][0] > 1e-3) strip(row(0), (v) => _t.copy(P[v]).sub(P[v + W]).normalize());
    if (!whole) { strip(col(0), () => _t.set(-Math.cos(h), 0, -Math.sin(h))); strip(col(seg), () => _t.set(Math.cos(h), 0, -Math.sin(h))); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3)); g.setIndex(idx);
  g.setAttribute('edge', new BufferAttribute(new Float32Array(edge), 1));
  return g;
}
/** The outline of a dome for the lathe: an arc of radius `r` from `a0` to `a1` off the pole, flattened by `sy`. */
export function dome(r: number, a0: number, a1: number, n = 6, sy = 1, y = 0): Array<[number, number]> {
  return Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * (i / n); return [Math.sin(a) * r, y + Math.cos(a) * r * sy] as [number, number]; });
}

/** One rigid piece being put together. Everything is in the piece's own frame: its pivot is the origin. */
export class Forge {
  private pos: number[] = []; private nor: number[] = []; private col: number[] = []; private fx: number[] = []; private idx: number[] = [];
  private bio: number[] = []; private rim: number[] = []; private grown = false;
  private tint: RGB = [1, 1, 1]; private lamp = 0; private enamel = 0; private shell = 0; private sac = 0;
  /** What follows is this colour: bare metal, or (`enamel`) painted. */
  paint(c: RGB, enamel = 0): this { this.tint = c; this.lamp = 0; this.enamel = enamel; this.shell = this.sac = 0; return this; }
  /** What follows gives light of this colour. */
  glow(c: RGB, k = 1): this { this.tint = c; this.lamp = k; this.enamel = 0; this.shell = this.sac = 0; return this; }
  /** What follows is shell: chitin of this cast, grown and not made. */
  chitin(c: RGB): this { this.tint = c; this.lamp = 0; this.enamel = 0; this.shell = 1; this.sac = 0; this.grown = true; return this; }
  /** What follows is an organ: a sac of this colour, lit from inside (`k` less than 1: a skin the light only shows through). */
  organ(c: RGB, k = 1): this { this.tint = c; this.lamp = 0; this.enamel = 0; this.shell = 0; this.sac = k; this.grown = true; return this; }
  /** What follows is membrane: shell thin enough that the organs behind it show through (`k`: how much). */
  skin(c: RGB, k = 0.3): this { this.tint = c; this.lamp = 0; this.enamel = 0; this.shell = 1; this.sac = k; this.grown = true; return this; }
  /** Veins run out through the shell forged so far from an organ at this point, as far as `reach`. */
  veins(x: number, y: number, z: number, reach: number, k = 1): this {
    for (let i = 0; i < this.bio.length / 3; i++) {
      if (this.bio[i * 3] <= 0) continue;
      const d = Math.hypot(this.pos[i * 3] - x, this.pos[i * 3 + 1] - y, this.pos[i * 3 + 2] - z);
      this.bio[i * 3 + 2] = Math.max(this.bio[i * 3 + 2], k * Math.max(0, 1 - d / reach));
    }
    return this;
  }

  /** Add a solid at a place, turned (x, then y, then z) and scaled. */
  put(g: BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): this {
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'ZYX')), _s.set(sx, sy, sz)); _n.getNormalMatrix(_m);
    const P = g.attributes.position as BufferAttribute, N = g.attributes.normal as BufferAttribute, E = g.attributes.edge as BufferAttribute | undefined, base = this.pos.length / 3, flip = sx * sy * sz < 0;
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i).applyMatrix4(_m); this.pos.push(_v.x, _v.y, _v.z);
      _v.fromBufferAttribute(N, i).applyMatrix3(_n).normalize(); this.nor.push(_v.x, _v.y, _v.z);
      this.col.push(this.tint[0], this.tint[1], this.tint[2]); this.fx.push(this.lamp, this.enamel); this.bio.push(this.shell, this.sac, 0); this.rim.push(E ? E.getX(i) : 0);
    }
    const I = g.index, n = I ? I.count : P.count;
    for (let i = 0; i < n; i += 3) { const a = I ? I.getX(i) : i, b = I ? I.getX(i + 1) : i + 1, c = I ? I.getX(i + 2) : i + 2; if (flip) this.idx.push(base + a, base + c, base + b); else this.idx.push(base + a, base + b, base + c); }
    return this;
  }
  /** A bevelled block, centred. */
  box(w: number, h: number, d: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, bevel = 0.02): this {
    const r = Math.min(bevel, Math.min(w, h, d) * 0.45);
    return this.put(keep(`b${w},${h},${d},${r}`, () => new RoundedBoxGeometry(w, h, d, 1, r)), x, y, z, rx, ry, rz);
  }
  /** A block whose top is `tx` by `tz` of its base, leaning `lean` along z. */
  taper(w: number, h: number, d: number, tx: number, tz: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, lean = 0, bevel = 0.025): this {
    const r = Math.min(bevel, Math.min(w, h, d) * 0.45);
    return this.put(keep(`t${w},${h},${d},${tx},${tz},${lean},${r}`, () => taperBox(w, h, d, tx, tz, lean, r)), x, y, z, rx, ry, rz);
  }
  /** Turned stock standing on y, centred: radius `r1` at the top, `r0` at the bottom. */
  cyl(r0: number, r1: number, h: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 14): this {
    return this.put(keep(`c${r0},${r1},${h},${seg}`, () => new CylinderGeometry(r1, r0, h, seg, 1, false)), x, y, z, rx, ry, rz);
  }
  /** A ring lying flat (its axis is y) unless turned; `sx`, `sz` draw it out into an oval. */
  ring(R: number, r: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 20, sx = 1, sz = 1): this {
    return this.put(keep(`r${R},${r},${seg}`, () => new TorusGeometry(R, r, 6, seg).rotateX(Math.PI / 2)), x, y, z, rx, ry, rz, sx, 1, sz);
  }
  ball(r: number, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0): this {
    return this.put(keep('s', () => new SphereGeometry(1, 14, 10)), x, y, z, rx, ry, rz, r * sx, r * sy, r * sz);
  }
  /** A small ball, coarsely turned: for an eye, a knuckle, a bead of light (things seen a few pixels across). */
  bead(r: number, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1): this {
    return this.put(keep('sb', () => new SphereGeometry(1, 7, 5)), x, y, z, 0, 0, 0, r * sx, r * sy, r * sz);
  }
  /** Plate cut to an outline (drawn in x, y), `t` thick along z, centred on its thickness. */
  plate(pts: ReadonlyArray<readonly [number, number]>, t: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, bevel = 0.008): this {
    const key = 'p' + pts.map((p) => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(';') + '|' + t + '|' + bevel;
    return this.put(keep(key, () => {
      const s = new Shape(); pts.forEach((p, i) => (i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1]))); s.closePath();
      const g = new ExtrudeGeometry(s, { depth: Math.max(t - 2 * bevel, 1e-3), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, steps: 1, curveSegments: 4 });
      g.translate(0, 0, -Math.max(t - 2 * bevel, 1e-3) / 2);
      return g;
    }), x, y, z, rx, ry, rz);
  }
  /** Hose or cable through points. */
  hose(pts: ReadonlyArray<readonly [number, number, number]>, r: number): this {
    const g = new TubeGeometry(new CatmullRomCurve3(pts.map((p) => new Vector3(p[0], p[1], p[2]))), pts.length * 5, r, 5, false);
    this.put(g); g.dispose();
    return this;
  }
  /** A horn, a hook, a strand: round, drawn along a curve, `radii` wide from root to tip (a list is spread evenly along it). */
  horn(pts: ReadonlyArray<readonly [number, number, number]>, radii: number | readonly number[], seg = 6, steps = 0, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    const g = limbGeo(pts, radii, seg, steps);
    this.put(g, x, y, z, rx, ry, rz); g.dispose();
    return this;
  }
  /** A shell turned on the lathe about y (see latheGeo); `rows` more than the outline has smooths it through its points. */
  lathe(profile: ReadonlyArray<readonly [number, number]>, seg = 14, arc = Math.PI * 2, thick = 0, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, rib: readonly [number, number] | null = null, rows = 0, sx = 1, sy = 1, sz = 1): this {
    const g = latheGeo(profile, seg, arc, thick, rib, rows);
    this.put(g, x, y, z, rx, ry, rz, sx, sy, sz); g.dispose();
    return this;
  }
  /** Sinew: `n` strands from a to b, standing `r` off the line between them and bowed out at the middle. */
  sinew(a: readonly [number, number, number], b: readonly [number, number, number], n: number, r: number, thick: number, bow = 0.5): this {
    _a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(); _b.set(Math.abs(_a.y) < 0.9 ? 0 : 1, Math.abs(_a.y) < 0.9 ? 1 : 0, 0).cross(_a).normalize(); _t.crossVectors(_a, _b);
    for (let i = 0; i < n; i++) {
      const an = (i / n) * Math.PI * 2 + 0.4, ox = (_b.x * Math.cos(an) + _t.x * Math.sin(an)) * r, oy = (_b.y * Math.cos(an) + _t.y * Math.sin(an)) * r, oz = (_b.z * Math.cos(an) + _t.z * Math.sin(an)) * r, k = 1 + bow;
      this.horn([[a[0] + ox * 0.6, a[1] + oy * 0.6, a[2] + oz * 0.6], [(a[0] + b[0]) / 2 + ox * k, (a[1] + b[1]) / 2 + oy * k, (a[2] + b[2]) / 2 + oz * k], [b[0] + ox * 0.6, b[1] + oy * 0.6, b[2] + oz * 0.6]], [thick * 0.6, thick, thick * 0.6], 5, 4);
    }
    return this;
  }
  /** A comb: `n` teeth `len` long in a row `w` wide along x, pointing down and hooked toward +z by `curl`. */
  comb(w: number, n: number, len: number, r: number, curl = 0.3, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    const g = keep(`k${w},${n},${len},${r},${curl}`, () => {
      const f = new Forge();
      for (let i = 0; i < n; i++) { const tx = (i / (n - 1) - 0.5) * w, l = len * (0.82 + 0.18 * Math.cos(i * 2.4)); f.horn([[tx, 0, 0], [tx, -l * 0.55, curl * l * 0.12], [tx, -l, curl * l]], [r, r * 0.7, r * 0.08], 5, 3); }
      return f.done();
    });
    return this.put(g, x, y, z, rx, ry, rz);
  }
  /** Turned stock from a to b: `r0` at a, `r1` at b. */
  rod(a: readonly [number, number, number], b: readonly [number, number, number], r0: number, r1 = r0, seg = 8): this {
    _a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const l = _a.length();
    _e2.setFromQuaternion(_q2.setFromUnitVectors(_up, _a.divideScalar(l || 1)), 'ZYX');
    return this.cyl(r0, r1, l, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, _e2.x, _e2.y, _e2.z, seg);
  }
  /** A ram: a barrel from a over `share` of the way to b, a thinner rod the rest of the way, and a gland where they meet. */
  ram(a: readonly [number, number, number], b: readonly [number, number, number], r: number, share = 0.56, seg = 7): this {
    const at = (t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    return this.rod(a, at(share), r, r, seg).rod(at(share - 0.07), at(share), r * 1.25, r * 1.25, seg).rod(at(share), b, r * 0.5, r * 0.5, 5);
  }
  /**
   * Bolt heads: `n` of them round a circle `R` in radius about y (turn it as you would a ring or a lathe), each `r`
   * across. `arc` less than a whole turn spreads them over that much of it, centred as a lathe's arc is. They stand
   * straight out from the circle unless tilted (`tilt`: how far their heads are raised toward the axis; a quarter turn
   * sits them on a flange). `rib` is the lathe's own, so they ride its ribs; `sx`, `sz` stretch the circle with it.
   */
  bolts(n: number, R: number, r: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, arc = Math.PI * 2, o: { tilt?: number; rib?: readonly [number, number]; sx?: number; sz?: number } = {}): this {
    const tilt = o.tilt ?? 0, rib = o.rib;
    const g = keep(`o${n},${R},${r},${arc},${tilt},${rib ? rib[0] + '/' + rib[1] : ''}`, () => {
      const f = new Forge(), head = new CylinderGeometry(r * 0.72, r, r * 0.9, 6, 1, false), whole = arc >= Math.PI * 2 - 1e-3;
      for (let i = 0; i < n; i++) {
        const a = whole ? (i / n) * arc : ((n > 1 ? i / (n - 1) : 0.5) - 0.5) * arc, k = R * (rib ? 1 + rib[1] * Math.pow(0.5 + 0.5 * Math.cos(rib[0] * a), 3) : 1);
        f.put(head, Math.sin(a) * k, 0, Math.cos(a) * k, Math.PI / 2 - tilt, a, 0);
      }
      head.dispose();
      return f.done();
    });
    return this.put(g, x, y, z, rx, ry, rz, o.sx ?? 1, 1, o.sz ?? 1);
  }
  /** A louvred vent: `n` slats across a frame `w` by `h`, lying in x, y and facing +z unless turned. */
  vent(w: number, h: number, n: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    const g = keep(`v${w},${h},${n}`, () => {
      const f = new Forge(), t = Math.min(w, h) * 0.09, bar = new BoxGeometry(1, 1, 1);
      f.put(bar, 0, h / 2, 0, 0, 0, 0, w + t, t, t * 1.6).put(bar, 0, -h / 2, 0, 0, 0, 0, w + t, t, t * 1.6).put(bar, w / 2, 0, 0, 0, 0, 0, t, h, t * 1.6).put(bar, -w / 2, 0, 0, 0, 0, 0, t, h, t * 1.6);
      for (let i = 0; i < n; i++) f.put(bar, 0, ((i + 0.5) / n - 0.5) * (h - t), t * 0.2, 0.6, 0, 0, w - t, (h / n) * 0.5, t * 0.5);
      bar.dispose();
      return f.done();
    });
    return this.put(g, x, y, z, rx, ry, rz);
  }
  /** Everything forged so far, again on the other side of the piece (x -> -x). */
  mirror(): this {
    const n = this.pos.length / 3, t = this.idx.length;
    for (let i = 0; i < n; i++) {
      this.pos.push(-this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]); this.nor.push(-this.nor[i * 3], this.nor[i * 3 + 1], this.nor[i * 3 + 2]);
      this.col.push(this.col[i * 3], this.col[i * 3 + 1], this.col[i * 3 + 2]); this.fx.push(this.fx[i * 2], this.fx[i * 2 + 1]); this.bio.push(this.bio[i * 3], this.bio[i * 3 + 1], this.bio[i * 3 + 2]); this.rim.push(this.rim[i]);
    }
    for (let i = 0; i < t; i += 3) this.idx.push(n + this.idx[i], n + this.idx[i + 2], n + this.idx[i + 1]);
    return this;
  }

  /**
   * How shut in each corner of the piece is by the rest of it, 0 (open) to 1 (buried): the corners of everything else
   * forged into the piece that stand near it and in front of it, the nearer and the more squarely in front the more.
   */
  private cavity(): Float32Array {
    const P = this.pos, N = this.nor, n = P.length / 3, out = new Float32Array(n);
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const v = P[i * 3 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    const reach = Math.min(Math.max(Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.14, 0.025), 0.22), inv = 1 / reach;
    const cells = new Map<number, number[]>(), at = (i: number, j: number, k: number): number => ((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) | 0;
    for (let i = 0; i < n; i++) { const key = at(Math.floor(P[i * 3] * inv), Math.floor(P[i * 3 + 1] * inv), Math.floor(P[i * 3 + 2] * inv)); let c = cells.get(key); if (!c) { c = []; cells.set(key, c); } c.push(i); }
    for (let i = 0; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2], ci = Math.floor(x * inv), cj = Math.floor(y * inv), ck = Math.floor(z * inv);
      let acc = 0, w = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        const cell = cells.get(at(ci + a, cj + b, ck + c)); if (!cell) continue;
        for (const j of cell) {
          const dx = P[j * 3] - x, dy = P[j * 3 + 1] - y, dz = P[j * 3 + 2] - z, d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > reach * reach || d2 < 1e-8) continue;
          const d = Math.sqrt(d2), f = (dx * nx + dy * ny + dz * nz) / d, k = 1 - d * inv;
          w += k; if (f > 0.12) acc += k * f;
        }
      }
      out[i] = w > 0 ? Math.min(1, (acc / (w + 1.5)) * 3.2) : 0;
    }
    return out;
  }

  /** The finished piece. The texture is laid on by the box: each face takes it from the side it faces. */
  done(uvS = 0.55): BufferGeometry {
    const g = new BufferGeometry(), n = this.pos.length / 3, uv = new Float32Array(n * 2), P = this.pos, N = this.nor, shut = this.cavity(), fx = new Float32Array(n * 4);
    const ox = (n * 0.37) % 1, oy = (n * 0.61) % 1;
    for (let i = 0; i < n; i++) { fx[i * 4] = this.fx[i * 2]; fx[i * 4 + 1] = this.fx[i * 2 + 1]; fx[i * 4 + 2] = shut[i]; fx[i * 4 + 3] = this.rim[i]; }
    for (let i = 0; i < n; i++) {
      const ax = Math.abs(N[i * 3]), ay = Math.abs(N[i * 3 + 1]), az = Math.abs(N[i * 3 + 2]);
      let u: number, v: number;
      if (ay >= ax && ay >= az) { u = P[i * 3]; v = P[i * 3 + 2]; } else if (ax >= az) { u = P[i * 3 + 2]; v = P[i * 3 + 1]; } else { u = P[i * 3]; v = P[i * 3 + 1]; }
      uv[i * 2] = u * uvS + ox; uv[i * 2 + 1] = v * uvS + oy;
      // what is grown has no use for the plate's texture: it reads one clean spot of it (no seam, nothing in shadow)
      if (this.bio[i * 3] + this.bio[i * 3 + 1] > 0) { uv[i * 2] = 0.9609; uv[i * 2 + 1] = 0.9453; }
    }
    g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(N), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3)); g.setAttribute('aFx', new BufferAttribute(fx, 4));
    if (this.grown) g.setAttribute('aBio', new BufferAttribute(new Float32Array(this.bio), 3));
    g.setAttribute('uv', new BufferAttribute(uv, 2)); g.setIndex(this.idx);
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}

export const forge = (): Forge => new Forge();
