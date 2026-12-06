// Cloth that hangs from the belt and swings: the strips the rig found hanging free of the legs (rig-knight.py --cloth).
// Each strip is two columns of joints. Here it is a small net of points: the top row pinned to the hips, the rest free
// to fall, held to their lengths, kept off the legs, and blown about a little. Every joint is then laid along its piece
// of the net, so the mesh follows. The net lives in the world, so a turn, a jump or a stop is felt in it for nothing.
import { Matrix4, Quaternion, Vector3, type Object3D } from 'three';

type V3 = [number, number, number];
export interface ClothMeta { panels: { name: string; cols: string[][]; tips: V3[]; half: number }[]; caps: [string, string, number][] }

/** The air the cloth hangs in, m/s (a place may set it: a pass under snow blows harder than a square under rain). */
export const WIND = new Vector3(0.6, 0, 0.25);

const STEP = 1 / 120, GRAVITY = 9.8, THICK = 0.028;
const _p = new Vector3(), _a = new Vector3(), _b = new Vector3(), _d = new Vector3(), _x = new Vector3(), _y = new Vector3(), _z = new Vector3();
const _m = new Matrix4(), _inv = new Matrix4(), _q = new Quaternion(), _hq = new Quaternion();

interface Link { i: number; j: number; len: number; k: number }
interface Strip {
  /** points, row by row down each column: [col][row]; row 0 is pinned */
  n: number; rows: number;
  pos: Float32Array; old: Float32Array;
  /** where each point rests, in the hips' own frame */
  rest: Float32Array;
  links: Link[];
  bones: (Object3D | null)[];
  /** each joint's frame at rest, turned back: what takes the model's axes to the joint's piece of cloth */
  back: Quaternion[];
  /** which side of the body it hangs on: +1 in front, -1 behind */
  side: number;
}

export class Cloth {
  private strips: Strip[] = [];
  private caps: { a: Object3D; b: Object3D; r: number }[] = [];
  private hips: Object3D;
  private acc = 0; private fresh = true; private t = 0;
  constructor(b: Record<string, Object3D>, meta: { joints: Record<string, V3>; cloth: ClothMeta }) {
    const J = meta.joints, h0 = J.hips; this.hips = b.hips;
    for (const pn of meta.cloth.panels) {
      const rows = pn.cols[0].length + 1, n = rows * 2, rest = new Float32Array(n * 3);
      const at = (c: number, r: number): V3 => (r < rows - 1 ? J[pn.cols[c][r]] : pn.tips[c]);
      for (let c = 0; c < 2; c++) for (let r = 0; r < rows; r++) { const p = at(c, r); rest.set([p[0] - h0[0], p[1] - h0[1], p[2] - h0[2]], (c * rows + r) * 3); }
      const links: Link[] = [];
      const link = (i: number, j: number, k: number): void => { links.push({ i, j, k, len: Math.hypot(rest[i * 3] - rest[j * 3], rest[i * 3 + 1] - rest[j * 3 + 1], rest[i * 3 + 2] - rest[j * 3 + 2]) }); };
      for (let r = 0; r < rows; r++) {
        if (r > 0) { link(r - 1, r, 1); link(rows + r - 1, rows + r, 1); link(r - 1, rows + r, 0.5); link(rows + r - 1, r, 0.5); }
        if (r > 0) link(r, rows + r, 0.9);
        // (a strip does not fold flat on itself: every other row is held apart too)
        if (r > 1) { link(r - 2, r, 0.12); link(rows + r - 2, rows + r, 0.12); }
      }
      const s: Strip = { n, rows, pos: new Float32Array(n * 3), old: new Float32Array(n * 3), rest, links, bones: [], back: [], side: Math.sign(rest[2]) || 1 };
      for (let c = 0; c < 2; c++) for (let r = 0; r < rows - 1; r++) {
        s.bones.push(b[pn.cols[c][r]] ?? null);
        frame(rest, c * rows + r, c * rows + r + 1, (1 - c) * rows + r, c === 0 ? 1 : -1); s.back.push(_q.clone().invert());
      }
      this.strips.push(s);
    }
    for (const [a, bn, r] of meta.cloth.caps) if (b[a] && b[bn]) this.caps.push({ a: b[a], b: b[bn], r });
  }
  /** After the hero has been moved outright: the cloth is hung afresh where the hero now stands. */
  reset(): void { this.fresh = true; }
  /** Once a frame, after the body is posed and its matrices are current. */
  update(dt: number): void {
    const hips = this.hips, hw = hips.matrixWorld;
    if (this.fresh) {
      for (const s of this.strips) for (let i = 0; i < s.n; i++) { _p.fromArray(s.rest, i * 3).applyMatrix4(hw); _p.toArray(s.pos, i * 3); _p.toArray(s.old, i * 3); }
      this.fresh = false; this.acc = 0;
    }
    this.acc = Math.min(this.acc + dt, STEP * 6);
    _inv.copy(hw).invert();
    while (this.acc >= STEP) { this.acc -= STEP; this.t += STEP; this.step(hw); }
    // the joints, each laid along its piece of the net
    hips.getWorldQuaternion(_hq).invert();
    for (const s of this.strips) {
      const rows = s.rows;
      for (let c = 0, k = 0; c < 2; c++) for (let r = 0; r < rows - 1; r++, k++) {
        const bone = s.bones[k]; if (!bone) continue;
        const i = c * rows + r;
        frame(s.pos, i, i + 1, (1 - c) * rows + r, c === 0 ? 1 : -1);
        bone.quaternion.copy(_hq).multiply(_q).multiply(s.back[k]);
        bone.position.fromArray(s.pos, i * 3).applyMatrix4(_inv);
        bone.updateMatrixWorld(true);
      }
    }
  }
  private step(hw: Matrix4): void {
    const t = this.t, gust = 0.55 + 0.45 * Math.sin(t * 0.9) * Math.sin(t * 0.37 + 1.3);
    for (const s of this.strips) {
      const { pos, old, rest, rows, n } = s;
      for (let i = 0; i < n; i++) {
        const o = i * 3, r = i % rows;
        _p.fromArray(rest, o).applyMatrix4(hw);
        if (r === 0) { old[o] = pos[o]; old[o + 1] = pos[o + 1]; old[o + 2] = pos[o + 2]; _p.toArray(pos, o); continue; }
        // carried on by what it was doing, less what the air takes; then its weight, and the wind on it
        const flutter = Math.sin(t * 5.1 + i * 1.7) * 0.5 + Math.sin(t * 8.3 + i * 0.9) * 0.3;
        for (let k = 0; k < 3; k++) {
          const v = (pos[o + k] - old[o + k]) * 0.975, wind = k === 1 ? 0 : (k === 0 ? WIND.x : WIND.z) * gust;
          const push = (k === 1 ? -GRAVITY : wind * (2.4 + flutter)) * STEP * STEP;
          old[o + k] = pos[o + k]; pos[o + k] += v + push;
        }
        // and drawn, faintly, to where it hangs when nothing moves it: the cut of the cloth
        const keep = 0.012 * (1 + (rows - 1 - r) * 0.6);
        pos[o] += (_p.x - pos[o]) * keep; pos[o + 1] += (_p.y - pos[o + 1]) * keep; pos[o + 2] += (_p.z - pos[o + 2]) * keep;
      }
      for (let it = 0; it < 4; it++) {
        for (const l of s.links) {
          const a = l.i * 3, b = l.j * 3, dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2], d = Math.hypot(dx, dy, dz) || 1e-6;
          const fa = l.i % rows === 0 ? 0 : 1, fb = l.j % rows === 0 ? 0 : 1; if (fa + fb === 0) continue;
          const f = ((d - l.len) / d) * l.k / (fa + fb);
          pos[a] += dx * f * fa; pos[a + 1] += dy * f * fa; pos[a + 2] += dz * f * fa;
          pos[b] -= dx * f * fb; pos[b + 1] -= dy * f * fb; pos[b + 2] -= dz * f * fb;
        }
        this.clear(s);
      }
    }
  }
  /** Keep a strip out of the legs, and on its own side of the body. */
  private clear(s: Strip): void {
    const { pos, rest, rows, n } = s;
    for (let i = 0; i < n; i++) {
      if (i % rows === 0) continue;
      const o = i * 3;
      _p.fromArray(pos, o);
      for (const c of this.caps) {
        _a.setFromMatrixPosition(c.a.matrixWorld); _b.setFromMatrixPosition(c.b.matrixWorld).sub(_a);
        const u = Math.min(1, Math.max(0, _d.subVectors(_p, _a).dot(_b) / _b.lengthSq()));
        _d.addScaledVector(_b, -u);
        const d = _d.length(), min = c.r + THICK;
        if (d < min && d > 1e-5) _p.addScaledVector(_d, (min - d) / d);
      }
      // (in the hips' own frame: never further in toward the body than it hangs at rest)
      _p.applyMatrix4(_inv);
      const lim = rest[o + 2] - s.side * 0.012;
      if ((_p.z - lim) * s.side < 0) _p.z = lim;
      _p.applyMatrix4(this.hips.matrixWorld).toArray(pos, o);
    }
  }
}

/** The frame of one piece of cloth, into _q: from point `i` down to `j`, with `k` the point beside `i` (on the side `sx` says). */
function frame(p: Float32Array | number[], i: number, j: number, k: number, sx: number): void {
  _y.set(p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]).normalize();
  _x.set(p[i * 3] - p[k * 3], p[i * 3 + 1] - p[k * 3 + 1], p[i * 3 + 2] - p[k * 3 + 2]).multiplyScalar(sx);
  _x.addScaledVector(_y, -_x.dot(_y)).normalize();
  _z.crossVectors(_x, _y);
  _q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}
