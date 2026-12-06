// The snow that lies on the Vigil: two maps of it.
//
// The field: over the road and all beside it, a hand's span to the texel, how deep the snow lies; how near something
// stands in it (snow banks against whatever stands, and lies in its shade); and what is under it (paving, ice). Made
// once, when everything has been placed. A fire melts the snow round it to the ground.
//
// The lattice: the ground's own mesh, a point a metre: its height, so that whatever stands on the ground can ask where
// the ground is against it (snow gathers at the foot of things).
//
// The snow is a surface, not a layer: nothing sinks in it or treads it down. What walks throws a little powder up.
import { ClampToEdgeWrapping, DataTexture, FloatType, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RGBAFormat, UnsignedByteType, Vector4, type Texture } from 'three';
import { R, RS, TAU, clamp } from '../../core/math';
import { FX } from '../../engine/particles';
import type { Hero } from '../../hero/hero';
import type { NavField } from '../nav';
import { floorY, snowDepth, snowOut, stairY } from './plan';

/** What the field covers (m), and its texels. */
export const FIELD = { x0: -64, z0: -156, w: 128, h: 256, nx: 512, nz: 1024 };
/** The lattice of the ground's fine mesh: where it starts, and how many points each way (a metre apart). */
export const LAT = { x0: -58, z0: -126, nx: 121, nz: 227 };
/** The deepest snow the field can say (m). */
const DMAX = 0.8;
/** How far below an ankle the sole of the boot is, and how low a foot must come to have trodden (m). */
const SOLE = 0.09, PLANT = 0.045;

export const packU = {
  tVgField: { value: null as Texture | null }, uVgField: { value: new Vector4(FIELD.x0, FIELD.z0, 1 / FIELD.w, 1 / FIELD.h) },
  tVgLat: { value: null as Texture | null }, uVgLat: { value: new Vector4(LAT.x0, LAT.z0, LAT.nx, LAT.nz) },
};

/** What both the ground's shaders ask of the field (vertex and fragment alike). */
export const PACK_GLSL = /* glsl */ `
#ifndef VG_FIELD
#define VG_FIELD
uniform sampler2D tVgField; uniform vec4 uVgField;
/* the field at g: r how deep the snow lies (of ${DMAX.toFixed(1)} m), g how near something stands in it, b paving, a ice */
vec4 vgField(vec2 g){ return textureLod(tVgField, clamp((g - uVgField.xy)*uVgField.zw, .001, .999), 0.); }
#endif
`;

export const Pack = {
  /** how deep the snow lies, as the field has it (m), for whoever asks from the game's side */
  D: null as Float32Array | null,
  /** the hero's legs: x, y, z each (two ankles, two knees, the hips); which feet are down */
  legs: [] as number[], down: [false, false],

  /**
   * Make the field, now that everything stands where it will: `nav` knows what stands, `fires` where the snow is
   * melted (x, z, how far out). A part at a time.
   */
  *bake(nav: NavField, fires: ReadonlyArray<readonly [number, number, number]>): Generator<number, void> {
    const { nx, nz, x0, z0 } = FIELD, st = FIELD.w / nx, n = nx * nz;
    // the mountain's own snow, and what is under it, at half the field's fineness (it changes slowly)
    const hx = nx / 2 + 1, hz = nz / 2 + 1, h = new Float32Array(hx * hz * 3);
    for (let j = 0; j < hz; j++) {
      for (let i = 0; i < hx; i++) { const o = (j * hx + i) * 3; h[o] = snowDepth(x0 + i * st * 2, z0 + j * st * 2); h[o + 1] = snowOut.p; h[o + 2] = snowOut.ice; }
      if (j % 48 === 47) yield (0.6 * j) / hz;
    }
    // what a fire has melted
    const melt = new Float32Array(n);
    for (const [fx, fz, fr] of fires) {
      const i0 = Math.max(0, Math.floor((fx - fr - x0) / st)), i1 = Math.min(nx - 1, Math.ceil((fx + fr - x0) / st)), j0 = Math.max(0, Math.floor((fz - fr - z0) / st)), j1 = Math.min(nz - 1, Math.ceil((fz + fr - z0) / st));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(x0 + (i + 0.5) * st - fx, z0 + (j + 0.5) * st - fz) / fr, m = d < 0.45 ? 1 : d > 1 ? 0 : 1 - ((d - 0.45) / 0.55) ** 1.5;
        if (m > melt[j * nx + i]) melt[j * nx + i] = m;
      }
    }
    const dist = nav.blockDist(), nw = nav.w, ni = Math.round((x0 - nav.x0) / nav.cell), nj = Math.round((z0 - nav.z0) / nav.cell), per = st / nav.cell;
    const D = new Float32Array(n), data = new Uint8Array(n * 4);
    for (let j = 0; j < nz; j++) {
      const v = (j + 0.5) / 2, jb = Math.min(hz - 2, Math.floor(v)), tv = v - jb;
      for (let i = 0; i < nx; i++) {
        const u = (i + 0.5) / 2, ib = Math.min(hx - 2, Math.floor(u)), tu = u - ib, a = (jb * hx + ib) * 3, b = a + hx * 3;
        const tap = (c: number): number => (h[a + c] * (1 - tu) + h[a + 3 + c] * tu) * (1 - tv) + (h[b + c] * (1 - tu) + h[b + 3 + c] * tu) * tv;
        const d0 = tap(0), o = j * nx + i;
        const near = clamp(1 - dist[Math.floor(nj + (j + 0.5) * per) * nw + Math.floor(ni + (i + 0.5) * per)] / 1.6, 0, 1), m = melt[o];
        // snow banks against whatever stands in it (most where there is snow to bank, a little even on swept ground), and a fire leaves none
        const d1 = Math.min(DMAX, (d0 + 0.17 * near * near * (3 - 2 * near) * (0.4 + 0.6 * clamp(d0 / 0.12, 0, 1))) * (1 - m));
        D[o] = d1;
        data[o * 4] = Math.round((d1 / DMAX) * 255); data[o * 4 + 1] = Math.round(near * 255); data[o * 4 + 2] = Math.round(tap(1) * 255); data[o * 4 + 3] = Math.round(tap(2) * 255);
      }
      if (j % 96 === 95) yield 0.6 + (0.4 * j) / nz;
    }
    this.D = D;
    const t = new DataTexture(data, nx, nz, RGBAFormat, UnsignedByteType);
    t.wrapS = t.wrapT = ClampToEdgeWrapping; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
    packU.tVgField.value?.dispose(); packU.tVgField.value = t;
  },
  /** The lattice, as ground.ts has laid it: four numbers a point (the ground's height, and three to spare). */
  lattice(data: Float32Array): void {
    const t = new DataTexture(data, LAT.nx, LAT.nz, RGBAFormat, FloatType);
    t.wrapS = t.wrapT = ClampToEdgeWrapping; t.minFilter = t.magFilter = NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
    packU.tVgLat.value?.dispose(); packU.tVgLat.value = t;
  },
  /** How deep the snow lies at (x, z), m (none off the field, and none before it is made). */
  depth(x: number, z: number): number {
    const i = Math.floor(((x - FIELD.x0) / FIELD.w) * FIELD.nx), j = Math.floor(((z - FIELD.z0) / FIELD.h) * FIELD.nz);
    return this.D && i >= 0 && j >= 0 && i < FIELD.nx && j < FIELD.nz ? this.D[j * FIELD.nx + i] : 0;
  },

  /** Every frame: the powder the hero's feet throw up. */
  update(_dt: number, hero: Hero): void {
    const L = this.legs;
    hero.legs(L);
    if (!L.length) return;
    for (let f = 0; f < 2; f++) {
      const ax = L[f * 3], az = L[f * 3 + 2];
      if (floorY(ax, az) !== null || stairY(ax, az) !== null) { this.down[f] = true; continue; }
      const hgt = L[f * 3 + 1] - SOLE - hero.y, down = this.down[f] ? hgt < PLANT + 0.05 : hgt < PLANT, d = this.depth(ax, az);
      if (down && !this.down[f] && d > 0.05 && hero.lift < 0.3 && hero.speedNow > 1) this.powder(ax, hero.y + 0.03, az, clamp(d * 3, 0.25, 0.8) * clamp(0.3 + hero.speedNow / 7, 0.3, 1.1), hero.vx, hero.vz);
      this.down[f] = down;
    }
  },
  /** Snow thrown up at (x, y, z): a breath of powder that hangs, and grains flung out to fall back. `w` its weight; (vx, vz) the way the thing that threw it was going. */
  powder(x: number, y: number, z: number, w: number, vx = 0, vz = 0): void {
    const S = FX.soft, c = SNOW_DUST;
    for (let i = FX.n(2 + 3 * w); i > 0; i--) {
      const a = R(TAU), v = R(0.3, 1.1), k = R(0.8, 1.15);
      S.spawn(x + Math.cos(a) * 0.08, y + R(0.02, 0.1), z + Math.sin(a) * 0.08, Math.cos(a) * v + vx * 0.22, R(0.15, 0.6), Math.sin(a) * v + vz * 0.22, R(0.5, 1.1), R(0.16, 0.36) * Math.sqrt(w), c[0] * k, c[1] * k, c[2] * k, -0.05, 3, -1000, R(0.5, 0.72));
    }
    for (let i = FX.n(4 + 7 * w); i > 0; i--) {
      const a = R(TAU), v = R(0.3, 1.6), k = R(0.9, 1.4);
      S.spawn(x + RS(0.07), y, z + RS(0.07), Math.cos(a) * v + vx * R(0.15, 0.5), R(0.8, 2.6) * Math.sqrt(w), Math.sin(a) * v + vz * R(0.15, 0.5), R(0.35, 0.7), R(0.022, 0.05), c[0] * k, c[1] * k, c[2] * k, 12, 0.3, y - 0.1);
    }
  },
};
/** What snow thrown into the air looks like by moonlight (a puff carries its own colour). */
export const SNOW_DUST = [0.2, 0.235, 0.31] as const;
