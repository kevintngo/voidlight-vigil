// Ondine's wings: two fans of long blades of ice behind her shoulders. In Evensong they were organ pipes; here each is
// a feather of clear ice (one model, built by Tripo: art/gen/keeper_plume), hung by its root on an arch behind her
// upper back. How they fold and open is as it was there:
//   open 0   folded: every blade hangs down her back, swept a little away from her, like a closed fan
//   open 1   the fan: the tallest blades rise beside her head, the rest spread out and round, cupped toward whoever
//            faces her; about five metres to each side of her and ten high
// Each blade's far end is a small weight on a spring that follows where the blade should be, in the world: so the fan
// lags behind her turns, overshoots a little and settles, and the blades open one after another. Their points cannot
// go under the floor: when she kneels the folded blades trail out behind her on it.
//
// A blade can be taken out of the fan (she looses it at the knight: boss.ts), and grows back.
import { Group, Matrix4, Mesh, Vector3 } from 'three';
import { ASSETS } from '../engine/assets';
import { patch, type Patch } from '../engine/materials';
import { scene } from '../engine/post/pipeline';
import type { Rig } from './rig';

const DEG = Math.PI / 180;
const _m = new Matrix4();
const smoother = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));

/** The carrier: a frame fixed to her trunk, given by where its origin is from the trunk's joint (the model's own units: up, and behind her back). */
const CARRIER = [0, 0.315, -0.118] as const;
/**
 * Per side: the long blades, and a row of short ones before their roots. No two blades of a side hang at one depth. A
 * blade as it was cast is a third as thick as it is wide, and the fan lays each over its neighbours for most of its
 * length: hung in three rows a hand apart they stood inside one another, and where two faces lie that nearly in one
 * plane the picture cannot keep to one of them (it flickered between the two as they moved). So every long blade hangs
 * one `STEP` behind the next, the outermost foremost: the same way round as the fan is cupped and as it folds, so the
 * order holds from the roots to the points, shut, open and between. And a blade is drawn `THIN` of its cast thickness,
 * so that one step clears it. The short ones stand before the long (`SMALL`: the hindmost of them; `STEP_SMALL` apart).
 */
const N_MAIN = 10, N_SMALL = 4, STEP = 0.025, STEP_SMALL = 0.015, SMALL = -0.042, BACK = 0.06, THIN = 0.32;
/** How long a blade takes to grow back once it has been loosed (s), and how long it is gone before it starts. */
const REGROW = 2.6, GONE = 3.2;
/**
 * A blade drawn thin is still lit as it was cast. A flattened thing's own faces all turn nearly one way, and ice lit so
 * goes smooth as glass; so each face answers the light as the casting's did, before it was drawn thin. (How thin an
 * object is drawn is read off its own frame: across its width against through its thickness.)
 */
const asCast: Patch = {
  key: 'ascast',
  vsMove: /* glsl */ `#ifndef FLAT_SHADED
  { float vdThin = length(modelMatrix[2].xyz)/max(length(modelMatrix[0].xyz), 1e-6);
    if (vdThin < .98) vNormal = normalize(normalMatrix*(objectNormal*vec3(1., 1., vdThin))); }
#endif`,
};
function arch(side: number, u: number, out: number[]): number[] { const a = u * 1.45; out[0] = side * (0.105 + 0.25 * Math.sin(a)); out[1] = 0.03 - 0.17 * (1 - Math.cos(a)); return out; }

interface Plume {
  side: number; u: number; x: number; y: number; z: number; len: number; wide: number;
  open: number; fold: number; tiltOpen: number; tiltFold: number; order: number; delay: number; soft: number;
}
/** The list of blades: where each hangs, how long it is, and where it points folded and open. */
function layout(): Plume[] {
  const out: Plume[] = [], p = [0, 0];
  for (const side of [-1, 1]) {
    for (let i = 0; i < N_MAIN; i++) {
      const u = i / (N_MAIN - 1); arch(side, u, p);
      const len = 1.44 * (1 - 0.4 * Math.pow(u, 1.25)) * (1 + 0.045 * Math.cos(i * Math.PI));
      out.push({ side, u, x: p[0], y: p[1], z: -BACK - (N_MAIN - 1 - i) * STEP, len, wide: 0.82 + 0.2 * u,
        open: (5 + 95 * Math.pow(u, 0.92)) * DEG, fold: (178 - 13 * u) * DEG, tiltOpen: (-7 + 21 * u) * DEG, tiltFold: (-21 + 3 * u) * DEG,
        order: u, delay: 1 - u, soft: 0.75 + 0.5 * (len / 1.44) });
    }
    for (let j = 0; j < N_SMALL; j++) {
      const u = 0.08 + 0.8 * j / (N_SMALL - 1); arch(side, u, p);
      const len = 0.7 - 0.27 * u + 0.03 * Math.cos(j * Math.PI);
      out.push({ side, u, x: p[0], y: p[1] - 0.004, z: SMALL + j * STEP_SMALL, len, wide: 0.95,
        open: (5 + 95 * Math.pow(u, 0.92) + 4.5) * DEG, fold: (176 - 13 * u) * DEG, tiltOpen: (-2 + 21 * u) * DEG, tiltFold: (-17 + 3 * u) * DEG,
        order: u, delay: 1 - u * 0.9, soft: 1.25 });
    }
  }
  return out;
}

export class Wings {
  /** how far open they are asked to be (0 folded .. 1 the whole fan); how fast they go there (a second) */
  open = 0; speed = 0.55;
  /** how upright the blades stay whatever her spine does: folded (they hang), open (the fan keeps its composure) */
  hang = 0.72; poise = 0.5;
  readonly plumes = layout(); readonly n: number;
  /** how far the fan reaches from her middle now, sideways (m) */
  span = 0;
  private now = 0; private time = 0; private fresh = true;
  private meshes: Mesh[][] = []; private group = new Group();
  private tip: Float32Array; private vel: Float32Array; private kick: Float32Array; private gone: Float32Array;
  private pulses = [{ at: 9, s: 0 }, { at: 9, s: 0 }, { at: 9, s: 0 }]; private nextPulse = 0;
  private high: number;

  constructor(private rig: Rig) {
    const a = ASSETS.keeper_plume, n = this.n = this.plumes.length;
    this.high = a.info.size[1];
    for (const p of a.parts) if (!((p.mat.userData.patches as Patch[] | undefined) ?? []).includes(asCast)) patch(p.mat, asCast);
    this.group.matrixAutoUpdate = false; scene.add(this.group);
    for (let k = 0; k < n; k++) {
      const row: Mesh[] = [];
      for (const p of a.parts) { const m = new Mesh(p.geo, p.mat); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.matrixAutoUpdate = false; m.userData.at = p.at; this.group.add(m); row.push(m); }
      this.meshes.push(row);
    }
    this.tip = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.kick = new Float32Array(n); this.gone = new Float32Array(n);
  }
  get visible(): boolean { return this.group.visible; } set visible(v: boolean) { this.group.visible = v; }
  /** How far open they are this moment. */
  get spread(): number { return this.now; }
  /** A beat: a wave from the middle blades outward (each is thrown forward and comes back). */
  beat(strength = 1): void { const p = this.pulses[this.nextPulse]; this.nextPulse = (this.nextPulse + 1) % this.pulses.length; p.at = -0.25; p.s = Math.max(0, strength); }
  /** She has been put somewhere else: nothing swings to catch up. */
  teleport(): void { this.fresh = true; }
  /** Set at once, with no easing (a cut in a scene). */
  snap(open = this.open): void { this.open = open; this.now = open; this.fresh = true; }
  /** Take a blade out of the fan: where its root is and where its point (the world), into `root` and `point`. It grows back. False if it is out already. */
  take(k: number, root: Vector3, point: Vector3): boolean {
    if (this.gone[k] > 0) return false;
    const m = this.meshes[k][0].matrix.elements;
    root.set(m[12], m[13], m[14]); point.set(this.tip[k * 3], this.tip[k * 3 + 1], this.tip[k * 3 + 2]);
    this.gone[k] = GONE + REGROW; return true;
  }
  /** Every blade back in its place. */
  whole(): void { this.gone.fill(0); }
  dispose(): void { scene.remove(this.group); }

  /** After her pose (her joints' places in the world current). `floor`: the world y their points rest on. */
  update(dt: number, floor: number): void {
    const { plumes, n, tip, vel, kick, rig } = this, s = rig.K, t = (this.time += dt);
    if (!this.group.visible) { this.fresh = true; return; }
    // the fan eases toward what was asked for
    const d = this.open - this.now, step = this.speed * dt; this.now += Math.abs(d) <= step ? d : Math.sign(d) * step;
    const now = this.now, SPREAD = 0.55, fresh = this.fresh; this.fresh = false;
    for (const p of this.pulses) { if (p.s > 0.001) { p.at += dt * 1.9; p.s *= Math.exp(-dt * (p.at > 1 ? 4 : 0.9)); } else { p.s = 0; p.at = 9; } }
    // the carrier: her trunk's frame, moved to between her shoulder blades
    const T = rig.b.torso.matrixWorld.elements;
    const ox = T[0] * CARRIER[0] + T[4] * CARRIER[1] + T[8] * CARRIER[2] + T[12], oy = T[1] * CARRIER[0] + T[5] * CARRIER[1] + T[9] * CARRIER[2] + T[13], oz = T[2] * CARRIER[0] + T[6] * CARRIER[1] + T[10] * CARRIER[2] + T[14];
    const ax = T[0] / s, ay = T[1] / s, az = T[2] / s, bx = T[4] / s, by = T[5] / s, bz = T[6] / s, cx = T[8] / s, cy = T[9] / s, cz = T[10] / s;
    // an upright frame facing the way her chest faces: the fan keeps its composure when she bends (it leans with her
    // only in part), and the folded blades hang
    const R = rig.root.matrixWorld.elements, rl = Math.hypot(R[8], R[10]) || 1, hl0 = Math.hypot(cx, cz);
    let hx = cx * hl0 + (R[8] / rl) * (1 - hl0), hz = cz * hl0 + (R[10] / rl) * (1 - hl0); const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;   // forward, level
    const ux = hz, uz = -hx;                                                                                                                 // her left, level
    const hx0 = R[12], hz0 = R[14];
    let span = 0;
    for (let k = 0; k < n; k++) {
      const p = plumes[k], q = k * 3;
      // where the blade should point, in the carrier's frame
      const pr = smoother(now * (1 + SPREAD) - p.delay * SPREAD);
      let kk = kick[k]; for (const w of this.pulses) if (w.s > 0) { const dd = (p.order - w.at) * 5; kk = Math.max(kk, w.s * Math.exp(-dd * dd)); }
      kick[k] = kk * Math.exp(-dt * 5);
      const breathe = Math.sin(t * 0.8 + p.u * 2.6 + (p.side > 0 ? 0.9 : 0)) * 0.014 * pr;
      // (a beat throws the blade forward and a little shut: a wing coming down)
      const th = p.fold + (p.open - p.fold) * pr + breathe + kk * 0.16 * pr, ti = p.tiltFold + (p.tiltOpen - p.tiltFold) * pr + kk * 0.5 * pr;
      const ct = Math.cos(ti), lx = p.side * Math.sin(th) * ct, ly = Math.cos(th) * ct, lz = Math.sin(ti);
      const L = p.len * s, up = this.hang + (this.poise - this.hang) * pr, own = 1 - up;
      // pivot and wanted point, in the world: the direction is part her spine's, part upright
      const px = ox + (ax * p.x + bx * p.y + cx * p.z) * s, py = oy + (ay * p.x + by * p.y + cy * p.z) * s, pz = oz + (az * p.x + bz * p.y + cz * p.z) * s;
      let tx = (ax * lx + bx * ly + cx * lz) * own + (ux * lx + hx * lz) * up, ty = (ay * lx + by * ly + cy * lz) * own + ly * up, tz = (az * lx + bz * ly + cz * lz) * own + (uz * lx + hz * lz) * up;
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      const wx = px + tx * L, wy = py + ty * L, wz = pz + tz * L;
      let x: number, y: number, z: number;
      if (fresh) { x = wx; y = wy; z = wz; vel[q] = vel[q + 1] = vel[q + 2] = 0; }
      else {
        // a weight on a spring toward where it should be: lag, a little overshoot, settle
        const kS = 150 / p.soft, cS = 15 / Math.sqrt(p.soft), h = Math.min(dt, 1 / 30);
        vel[q] += ((wx - tip[q]) * kS - vel[q] * cS) * h; vel[q + 1] += ((wy - tip[q + 1]) * kS - vel[q + 1] * cS) * h; vel[q + 2] += ((wz - tip[q + 2]) * kS - vel[q + 2] * cS) * h;
        x = tip[q] + vel[q] * h; y = tip[q + 1] + vel[q + 1] * h; z = tip[q + 2] + vel[q + 2] * h;
        // never further from its place than a third of its length (a leap, a blow)
        const ex = x - wx, ey = y - wy, ez = z - wz, e2 = ex * ex + ey * ey + ez * ez, lim = L * 0.34;
        if (e2 > lim * lim) { const f = lim / Math.sqrt(e2); x = wx + ex * f; y = wy + ey * f; z = wz + ez * f; const vd = (vel[q] * ex + vel[q + 1] * ey + vel[q + 2] * ez) / e2; if (vd > 0) { vel[q] -= ex * vd; vel[q + 1] -= ey * vd; vel[q + 2] -= ez * vd; } }
      }
      // rigid: exactly its length from the pivot; and never under the floor (it slides out along it instead)
      let dx = x - px, dy = y - py, dz = z - pz; const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= len; dy /= len; dz /= len;
      if (py + dy * L < floor && py > floor) {
        const down = (py - floor) / L, flat = Math.sqrt(Math.max(0, 1 - down * down)); let fx = dx, fz = dz, fl = Math.hypot(fx, fz);
        if (fl < 0.05) { fx = -cx; fz = -cz; fl = Math.hypot(fx, fz) || 1; }                 // straight down: slide out behind her
        dx = fx / fl * flat; dz = fz / fl * flat; dy = -down;
        if (vel[q + 1] < 0) vel[q + 1] = 0;
      }
      x = px + dx * L; y = py + dy * L; z = pz + dz * L; tip[q] = x; tip[q + 1] = y; tip[q + 2] = z;
      { const sx = (x - hx0) * ux + (z - hz0) * uz; if (sx > span) span = sx; else if (-sx > span) span = -sx; }
      // the blade's frame: +y along it, its face (+z) toward her front
      const dc = cx * dx + cy * dy + cz * dz;
      let zx = cx - dx * dc, zy = cy - dy * dc, zz = cz - dz * dc, zl = Math.sqrt(zx * zx + zy * zy + zz * zz);
      if (zl < 1e-4) { zx = bx; zy = by; zz = bz; zl = 1; } zx /= zl; zy /= zl; zz /= zl;
      const xx = dy * zz - dz * zy, xy = dz * zx - dx * zz, xz = dx * zy - dy * zx;
      // (one that was loosed is not there, and then grows back from its root)
      let g = 1;
      if (this.gone[k] > 0) { this.gone[k] = Math.max(0, this.gone[k] - dt); g = this.gone[k] > REGROW ? 0 : smoother(1 - this.gone[k] / REGROW); }
      const sy = (L / this.high) * g, sw = sy * p.wide, st = sw * THIN, e = _m.elements;
      e[0] = xx * sw; e[1] = xy * sw; e[2] = xz * sw; e[3] = 0; e[4] = dx * sy; e[5] = dy * sy; e[6] = dz * sy; e[7] = 0; e[8] = zx * st; e[9] = zy * st; e[10] = zz * st; e[11] = 0; e[12] = px; e[13] = py; e[14] = pz; e[15] = 1;
      for (const m of this.meshes[k]) { m.visible = g > 0.01; m.matrix.multiplyMatrices(_m, m.userData.at as Matrix4); m.matrixWorld.copy(m.matrix); }
    }
    this.span = span;
  }
}
