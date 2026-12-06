// The ground the town stands on: terraces cut from the dreadnought's decks, the stairs and walls between them, rails
// along every drop, and the channels that carry glim down through the town.
import { G, prismGeoms, roundBox, type Pt } from '../engine/geometry';
import { B } from './builder';

export type RGB = readonly [number, number, number];
export const Y_QUAY = -3, Y_COURT = 0, Y_HIGH = 3, Y_RENT = 6;
/** Light colours. */
export const LC = {
  amber: [1, 0.56, 0.24], teal: [0.2, 1, 0.85], violet: [0.66, 0.26, 1], red: [1, 0.13, 0.07], cold: [0.5, 0.72, 1], gold: [1, 0.76, 0.34],
} as const satisfies Record<string, RGB>;

export const T = {
  /** A terrace: a plate of deck with its sectioned edge. */
  slab(outline: readonly Pt[], yTop: number, o: { thick?: number; top?: string; side?: string; walk?: boolean; ribs?: boolean } = {}): void {
    const k = B.k, thick = o.thick ?? 3;
    const g = prismGeoms(outline, yTop - thick, yTop, { bevel: 0.06, shade: [0.3, 1] });
    k.at(0, 0, 0).tint(1).raw(g.top, o.top ?? 'paving').raw(g.walls, o.side ?? 'hull');
    if (o.ribs) T.ribs(outline, yTop - thick);
    if (o.walk !== false) B.nav.poly(outline, yTop);
  },
  /** Structure under a slab edge: ribs dropping away into the dark, a beam along them, the odd hanging cable. */
  ribs(outline: readonly Pt[], y: number, depth = 3.6, every = 3.4): void {
    const k = B.k, r = B.rng, n = outline.length; k.at(0, 0, 0);
    for (let i = 0; i < n; i++) {
      const a = outline[i], b = outline[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 2) continue;
      const m = Math.max(1, Math.round(len / every)), nx = dz / len, nz = -dx / len, ry = Math.atan2(-dz, dx);
      for (let j = 0; j < m; j++) {
        const t = (j + 0.5) / m, px = a[0] + dx * t + nx * 0.35, pz = a[1] + dz * t + nz * 0.35, dd = depth * r.range(0.6, 1.4);
        k.tint(0.6).geo(G.boxB, 'hull', px, y - dd, pz, 0.34, dd, 0.9, 0, ry, 0, 1).tint(1);
        if (r.chance(0.35)) k.beam('rubber', px - nx * 0.5, y, pz - nz * 0.5, px - nx * 0.5 + r.range(-0.4, 0.4), y - r.range(1.5, 5), pz - nz * 0.5 + r.range(-0.4, 0.4), 0.03, 4);
      }
      k.tint(0.7).geo(G.boxB, 'iron', (a[0] + b[0]) / 2 + nx * 0.5, y - 0.5, (a[1] + b[1]) / 2 + nz * 0.5, len, 0.5, 0.5, 0, ry, 0, 1).tint(1);
    }
  },
  /**
   * Stairs climbing from (x, z) at height y0 toward `dir` (yaw: 0 climbs toward +z, HPI toward +x, PI toward -z,
   * -HPI toward -x) up to y1, `w` wide, over a horizontal `run`.
   */
  stairs(x: number, z: number, dir: number, w: number, y0: number, y1: number, run: number, o: { mat?: string; cheeks?: boolean } = {}): void {
    const k = B.k, rise = y1 - y0, n = Math.max(2, Math.round(rise / 0.25)), tread = run / n, sh = rise / n, mat = o.mat ?? 'screed';
    k.at(x, y0, z, dir);
    for (let i = 0; i < n; i++) {
      // every step is a block from the ground up, so the flight reads solid from the side
      k.boxB(mat, 0, 0, (i * tread + run) / 2, w, (i + 1) * sh, run - i * tread);
      k.tint(0.55).box('iron', 0, (i + 1) * sh + 0.004, i * tread + 0.05, w, 0.014, 0.08).tint(1);
    }
    if (o.cheeks !== false) for (const sx of [-1, 1]) {
      const cx = sx * (w / 2 + 0.2);
      for (let i = 0; i < 3; i++) { const t0 = i / 3, t1 = (i + 1) / 3; k.boxB('hull', cx, 0, (t0 + t1) / 2 * run, 0.4, t1 * rise + 0.5, run / 3).tint(0.6).boxB('iron', cx, t1 * rise + 0.5, (t0 + t1) / 2 * run, 0.48, 0.07, run / 3 + 0.04).tint(1); }
      const p = k.wp(cx, 0, 0), q = k.wp(cx, 0, run); B.nav.blockSeg(p[0], p[2], q[0], q[2], 0.42);
    }
    const a = k.wp(0, 0, 0), b = k.wp(0, 0, run);
    B.nav.ramp(a[0], a[2], b[0], b[2], w / 2 + (o.cheeks !== false ? 0.45 : 0), y0, y1);
  },
  /**
   * The face of a terrace above another: old hull on a footing, braced with ribs, hung with pipes that weep.
   * Runs from (x0, z0) to (x1, z1); its face looks toward (dz, -dx): to face +z run it toward -x, to face +x run it toward +z.
   */
  retain(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, o: { mat?: string; rib?: number; pipes?: number } = {}): void {
    const k = B.k, r = B.rng, dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len, nx = uz, nz = -ux, h = y1 - y0;
    k.at(0, 0, 0).tint(1);
    const off = 0.14, ax = x0 + nx * off, az = z0 + nz * off, bx = x1 + nx * off, bz = z1 + nz * off;
    k.wall(o.mat ?? 'hull', ax, az, bx, bz, y0 + 0.4, h - 0.5, 0.3).wall('concrete', ax + nx * 0.06, az + nz * 0.06, bx + nx * 0.06, bz + nz * 0.06, y0, 0.42, 0.46);
    k.tint(0.6).wall('iron', ax + nx * 0.04, az + nz * 0.04, bx + nx * 0.04, bz + nz * 0.04, y1 - 0.16, 0.16, 0.42).tint(1);
    const ry = Math.atan2(-dz, dx), every = o.rib ?? 5.5;
    if (every > 0) {
      const m = Math.max(1, Math.round(len / every));
      for (let j = 0; j <= m; j++) {
        const s = j / m, px = x0 + dx * s + nx * 0.34, pz = z0 + dz * s + nz * 0.34;
        k.geo(G.boxB, 'plate', px, y0, pz, 0.5, h - 0.14, 0.42, 0, ry, 0, 1).geo(G.boxB, 'concrete', px + nx * 0.1, y0, pz + nz * 0.1, 0.7, 0.6, 0.62, 0, ry, 0, 1);
      }
    }
    // pipework: a conduit along the face, and risers that leak
    const pipes = o.pipes ?? 0.5;
    if (pipes > 0 && len > 4) {
      const py = y0 + h * r.range(0.45, 0.75), e = 0.45;
      k.beam('pipe', x0 + ux * e + nx * 0.42, py, z0 + uz * e + nz * 0.42, x1 - ux * e + nx * 0.42, py, z1 - uz * e + nz * 0.42, 0.075, 6);
      const m = Math.round((len / 6) * pipes * 2);
      for (let j = 0; j < m; j++) {
        const s = r.range(0.1, 0.9), px = x0 + dx * s + nx * 0.46, pz = z0 + dz * s + nz * 0.46, top = y1 - r.range(0.2, 0.5);
        k.beam('pipe', px, y0 + 0.4, pz, px, top, pz, r.range(0.05, 0.1), 6);
        if (r.chance(0.4)) B.emit('drip', px + nx * 0.1, y0 + h * 0.5, pz + nz * 0.1, 1, 0.5, 0.8, 1);
        B.stain(2, px + nx * 0.7, pz + nz * 0.7, r.range(0.9, 1.7), 0.8);
      }
    }
    B.stain(2, (x0 + x1) / 2 + nx, (z0 + z1) / 2 + nz, Math.min(3, len / 3), 0.35);
  },
  /**
   * Guard along a drop. 'pipe': posts and two bars, patched here and there with plate. 'wall': a low parapet.
   * `lamps` sets the spacing of the small red marker lights (0 for none).
   */
  rail(pts: ReadonlyArray<readonly [number, number]>, y: number, kind: 'pipe' | 'wall' = 'pipe', o: { lamps?: number; walk?: boolean; col?: RGB } = {}): void {
    const k = B.k, r = B.rng; k.at(0, 0, 0).tint(1);
    const n = pts.length - 1, col = o.col ?? LC.red;
    let run = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const ux = dx / len, uz = dz / len;
      if (kind === 'pipe') {
        const m = Math.max(1, Math.round(len / 1.7));
        for (let j = 0; j < m; j++) {
          const t0 = j / m, t1 = (j + 1) / m, px = a[0] + dx * t0, pz = a[1] + dz * t0, qx = a[0] + dx * t1, qz = a[1] + dz * t1;
          k.cyl('iron', px, y, pz, 0.045, 1.05, 5, r.range(-0.04, 0.04), r.range(-0.04, 0.04));
          // a bay now and then has lost its top bar, or been patched with a sheet of plate
          const lost = r.chance(0.07), plate = !lost && r.chance(0.12);
          if (!lost) k.beam('iron', px, y + 1.0, pz, qx, y + 1.0, qz, 0.035, 5);
          k.beam('iron', px, y + 0.52, pz, qx, y + 0.52 - (lost ? r.range(0, 0.3) : 0), qz, 0.025, 4);
          if (plate) k.tint(r.range(0.5, 0.9)).wall('rust', px + ux * 0.1, pz + uz * 0.1, qx - ux * 0.1, qz - uz * 0.1, y + 0.12, 0.8, 0.03).tint(1);
        }
        if (i === n - 1) k.cyl('iron', b[0], y, b[1], 0.045, 1.05, 5);
      } else {
        k.wall('concrete', a[0], a[1], b[0], b[1], y, 0.8, 0.32).tint(0.6).wall('iron', a[0], a[1], b[0], b[1], y + 0.8, 0.06, 0.4).tint(1);
      }
      const every = o.lamps ?? 0;
      if (every > 0) {
        let d = every - (run % every);
        while (d < len - 0.5) {
          if (d > 0.5) {
            const px = a[0] + ux * d, pz = a[1] + uz * d;
            k.cyl('iron', px, y, pz, 0.06, 1.2, 5).tint(col[0] * 5, col[1] * 5, col[2] * 5).sph('glow', px, y + 1.26, pz, 0.06).tint(1);
            B.haloW(px, y + 1.26, pz, 0.9, 0.9, col[0] * 0.3, col[1] * 0.3, col[2] * 0.3);
            const s = B.lightW(px, y + 1.4, pz, col[0], col[1], col[2], 2.2, 4, 0.5); s.glow = 0.8;
          }
          d += every;
        }
      }
      run += len;
      if (o.walk !== false) B.nav.blockSeg(a[0], a[1], b[0], b[1], 0.5);
    }
  },

  // ------------------------------------------------------------------------------------------ glim
  /** An open channel between two points at ground height y: kerbs, a strip of glim between them. */
  rill(x0: number, z0: number, x1: number, z1: number, y: number, col: RGB): void {
    const k = B.k; k.at(0, 0, 0).tint(1);
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz), nx = dz / len, nz = -dx / len, ry = Math.atan2(-dz, dx);
    for (const s of [-1, 1]) k.wall('concrete', x0 + nx * 0.43 * s, z0 + nz * 0.43 * s, x1 + nx * 0.43 * s, z1 + nz * 0.43 * s, y, 0.24, 0.24);
    k.tint(col[0], col[1], col[2]).geo(G.planeUp, 'water', (x0 + x1) / 2, y + 0.14, (z0 + z1) / 2, len, 1, 0.62, 0, ry, 0).tint(1);
    for (const [px, pz] of [[x0, z0], [x1, z1]]) k.geo(G.boxB, 'concrete', px, y, pz, 0.24, 0.24, 1.1, 0, ry, 0, 1);
    const m = Math.max(1, Math.round(len / 5));
    for (let i = 0; i < m; i++) { const t = (i + 0.5) / m; B.pool(x0 + dx * t, y, z0 + dz * t, 3.4, col[0] * 0.022, col[1] * 0.022, col[2] * 0.022); }
    const s = B.lightW((x0 + x1) / 2, y + 0.6, (z0 + z1) / 2, col[0], col[1], col[2], 2.6, 4.5, 0.08); s.glow = 1.1;
    B.nav.blockSeg(x0, z0, x1, z1, 1.15);
    B.stain(2, (x0 + x1) / 2, (z0 + z1) / 2, Math.max(1.6, len / 2), 0.4);
  },
  /** Where a rill runs under a walkway (along z): a grate with the glow coming up through it. */
  cover(x: number, z: number, y: number, len: number, col: RGB): void {
    const k = B.k; k.at(x, y, z).tint(0.7);
    for (let i = 0; i < 9; i++) k.box('iron', -0.48 + i * 0.12, 0.014, 0, 0.05, 0.028, len);
    k.box('iron', -0.6, 0.016, 0, 0.08, 0.032, len).box('iron', 0.6, 0.016, 0, 0.08, 0.032, len).tint(1);
    k.tint(col[0] * 0.16, col[1] * 0.16, col[2] * 0.16).box('glow', 0, 0.004, 0, 1.0, 0.004, len - 0.1).tint(1);
    B.pool(0, 0, 0, 3, col[0] * 0.025, col[1] * 0.025, col[2] * 0.025);
  },
  /** Glim falling down the face of a terrace. (x, z) is a point on the terrace edge; the face looks toward local +z after `rot`. */
  cascade(x: number, z: number, rot: number, yTop: number, yBot: number, col: RGB, w = 1): void {
    const k = B.k; k.at(x, 0, z, rot).tint(1);
    const h = yTop - yBot;
    k.tint(0.6).box('iron', 0, yTop - 0.02, 0.3, w + 0.5, 0.16, 0.9).tint(1);
    k.tint(col[0] * 1.5, col[1] * 1.5, col[2] * 1.5).geo(G.planeB, 'fall', 0, yBot + 0.3, 0.74, w, h - 0.4, 1).tint(col[0] * 1.6 + 0.2, col[1] * 1.6 + 0.2, col[2] * 1.6 + 0.2).geo(G.planeB, 'fall', 0, yBot + 0.3, 0.78, w * 0.45, h - 0.4, 1).tint(1);
    const rb = roundBox(w + 1.1, 0.46, 1.5, 0.18, 0.06, [0.6, 1]);
    k.raw(rb.walls, 'concrete', 0, yBot, 1.15).raw(rb.top, 'concrete', 0, yBot, 1.15);
    k.tint(col[0] * 1.4, col[1] * 1.4, col[2] * 1.4).geo(G.planeUp, 'water', 0, yBot + 0.47, 1.15, w + 0.7, 1, 1.1).tint(1);
    B.emit('spray', 0, yBot + 0.5, 0.95, 12, col[0] * 2.4, col[1] * 2.4, col[2] * 2.4, w * 0.35);
    const s = B.light(0, yBot + 1.1, 1.4, col[0], col[1], col[2], 8, 7, 0.12); s.glow = 2.2;
    B.pool(0, yBot, 2.1, 5, col[0] * 0.035, col[1] * 0.035, col[2] * 0.035);
    const p = k.wp(0, 0, 1.15); B.nav.blockBox(p[0], p[2], w + 1.2, 1.6, -rot); B.stain(2, p[0], p[2], 2.6, 0.9);
  },
  /** A still sheet of glim (w along local x, d along z) at height y. */
  sheet(x: number, y: number, z: number, rot: number, w: number, d: number, col: RGB, power = 1.6): void {
    B.k.at(x, y, z, rot).tint(col[0] * power, col[1] * power, col[2] * power).geo(G.planeUp, 'water', 0, 0, 0, w, 1, d).tint(1);
  },
};
