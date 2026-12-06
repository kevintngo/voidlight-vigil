// The Vigil, measured out. A road climbs a mountainside from a spur in the south: two terraces of open snow where
// things wait, a great stair, a forecourt under the temple's face, a nave, a gate, and under a dome with its crown
// open to the sky the round hall where the road ends. North is -z. The mountain rises to the west and falls away to
// the east, a long way, into a valley; everything here (the ground's mesh, where a body may walk, where a prop stands,
// what lies in the distance) reads the one height written in this file.
import { clamp, lerp, vnoise } from '../../core/math';

/** The way to the moon that lights the place: north-north-west, a third of the way up the sky. */
export const KEY: [number, number, number] = [-0.452, 0.559, -0.695];

/** The road, south to north: x, z, height, half its width there. */
export const ROUTE: ReadonlyArray<readonly [number, number, number, number]> = [
  [9, 60, 1.2, 4.6], [4, 47, 3.6, 4.6], [-2, 37, 5.6, 5.2], [-5, 29, 6, 11],
  [-6, 16, 6, 21], [-4, 3, 6, 13], [-2, -5, 6.4, 5.2], [6, -15, 9.6, 5.2], [8, -25, 12.5, 5.6], [7, -31, 13, 11],
  [6, -46, 13, 24], [3, -61, 13, 14], [0, -69, 13, 9], [0, -88, 20, 9],
];
/** Where the hero comes in (the head of the lower road, where it opens on the first terrace: the gate arch is in sight), and the two terraces. */
export const START = { x: -5, z: 27.5 }, TERRACE = [{ x: -6, z: 16, y: 6, r: 21 }, { x: 6, z: -46, y: 13, r: 24 }] as const;
/** The great stair: its foot and head (z), its two heights, half its width, how many steps. */
export const STAIR = { z0: -69, z1: -88, y0: 13, y1: 20, hw: 9, n: 28 };
/** The steps down through the gate's wall: where the first falls (z), how many, how long each is. */
export const DESCENT = { z: -170, n: 5, run: 1.3 };
/** The floor of the forecourt and the nave; the forecourt's bounds. */
export const FLOOR = 20;
export const COURT = { x0: -27, x1: 27, z0: -116, z1: -88 };
/** The temple's face: the wall's two faces (z), the way through it (half its width, its height). */
export const FACE = { z0: -118, z1: -116, door: 4.6, doorH: 15, top: 30 };
/** The nave: inside its walls. `spring`: where the vault leaves the walls, `top` its crown (above the floor). `bay`: the length of one bay; windows in each, between sill and head. */
export const NAVE = { x0: -12, x1: 12, z0: -168, z1: -118, wall: 1, spring: 21, top: 28.5, bay: 10, col: 7.2, sill: 9.5, head: 18.5, win: 3.4 };
/** The gate wall between nave and hall, and the passage down through it. */
export const GATE = { z0: -178, z1: -168, hw: 4.2, h: 12 };
/** The round hall: its floor, its wall, where the dome leaves the wall and how far it rises, the opening in its crown. */
export const HALL = { x: 0, z: -216, r: 38, y: 18.5, spring: 34, rise: 23, eye: 10 };
/** The height of the open crown above the hall's floor. */
export const EYE_Y = HALL.spring + HALL.rise * Math.sqrt(1 - (HALL.eye / HALL.r) ** 2);
/** Where a body may be: the square the level's map of the ground covers. */
export const BOUNDS = { x0: -80, z0: -264, x1: 80, z1: 100 };
/** The glacier's tongue: it comes down off the mountain across the upper terrace and goes over the edge. Its middle line, and half its width. */
const ICE: ReadonlyArray<readonly [number, number]> = [[-90, -22], [-40, -38], [-8, -47], [24, -45], [60, -52]];
const ICE_HW = 9;

const smooth = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** How far (x, z) is from the line through `pts`. */
function lineDist(pts: ReadonlyArray<readonly number[]>, x: number, z: number): number {
  let best = 1e9;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
    best = Math.min(best, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
  }
  return best;
}
const box = (x: number, z: number, x0: number, z0: number, x1: number, z1: number): number => {
  const dx = Math.max(x0 - x, x - x1), dz = Math.max(z0 - z, z - z1);
  return dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz);
};

const pad = { d: 0, y: 0 };
/**
 * The made ground: the road, the terraces, the stair, the forecourt, and the shelf the temple stands on. Leaves in
 * `pad` how far (x, z) is outside it (negative inside) and the height it has there. Where two parts of it meet at
 * different heights they are run into one another over a stride.
 */
function made(x: number, z: number): void {
  let sw = 0, sy = 0, best = 1e9;
  // (what is far off has no say in the height here, but how far off it is is still wanted)
  const add = (d: number, y: number): void => { if (d < best) best = d; if (d > 30) return; const w = Math.exp(-1.3 * Math.max(d, -3)); sw += w; sy += w * y; };
  for (let i = 0; i + 1 < ROUTE.length; i++) {
    const a = ROUTE[i], b = ROUTE[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
    const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) - lerp(a[3], b[3], t);
    add(d, lerp(a[2], b[2], t));
  }
  const dc = box(x, z, COURT.x0, COURT.z0 - 1, COURT.x1, COURT.z1);
  add(dc, FLOOR);
  // (under the temple the ground lies below every floor: none of it shows, and none of it is drawn: see inside())
  const dt = Math.min(box(x, z, NAVE.x0 - 8, GATE.z0 - 2, NAVE.x1 + 8, FACE.z0 + 1), Math.hypot(x - HALL.x, z - HALL.z) - HALL.r - 8);
  add(dt, HALL.y - 2.5);
  pad.d = best; pad.y = sw > 0 ? sy / sw : 0;
}
/** How far (x, z) is outside the made ground (negative: on it). */
export function padDist(x: number, z: number): number { made(x, z); return pad.d; }

// ---- the road's line as the mountain knows it: where it runs and how high, by how far north
const rAt = (z: number, k: 0 | 2): number => {
  if (z >= ROUTE[0][1]) return ROUTE[0][k];
  for (let i = 0; i + 1 < ROUTE.length; i++) { const a = ROUTE[i], b = ROUTE[i + 1]; if (z >= b[1]) return lerp(a[k], b[k], (a[1] - z) / (a[1] - b[1])); }
  return k === 0 ? lerp(0, ROUTE[ROUTE.length - 1][0], Math.exp((z + 88) / 40)) : FLOOR;
};
const soft = (z: number, k: 0 | 2): number => (rAt(z - 14, k) + rAt(z - 7, k) + 2 * rAt(z, k) + rAt(z + 7, k) + rAt(z + 14, k)) / 6;
const ridge = (x: number, z: number, s: number): number => { const v = 1 - Math.abs(vnoise(x, z, s) * 2 - 1); return v * v; };

/**
 * The mountain with nothing made on it. Up to the west, in a long shoulder; down to the east, over an edge and then
 * a kilometre of slope to the valley floor, and beyond that the far range. `near`: how close the road is (m): the
 * great shapes are quiet by the road and grow with distance from it. `cell`: how far apart the heights are being
 * taken (m): what is finer than that is left out, so a coarse mesh of it is smooth and not a row of teeth.
 */
function mountain(x: number, z: number, near: number, cell: number): number {
  const xr = x - soft(z, 0), u = Math.abs(xr);
  // by the road the slope keeps step with it; away from it the mountain has one long fall to the south
  let h = lerp(soft(z, 2), 20 * smooth(120, -120, z), smooth(16, 110, u));
  if (xr < 0) h += 330 * (1 - Math.exp(-u / 720));
  else h += -(60 * (1 - Math.exp(-u / 45)) + 360 * (1 - Math.exp(-u / 380))) + 760 * Math.pow(smooth(900, 2900, u), 1.25);
  // the spur ends to the south; northward the mountain goes on up
  h -= 230 * (1 - Math.exp(-Math.max(z - 98, 0) / 170));
  h += 260 * (1 - Math.exp(-Math.max(-z - 262, 0) / 420));
  const far = smooth(40, 600, near), mid = smooth(14, 160, near);
  const oct = (len: number): number => (cell > 0 ? smooth(1.3, 3.2, len / cell) : 1);
  // the range across the valley is all teeth; this side is one great slope with spurs on it
  const teeth = smooth(700, 1800, xr);
  // (its great masses first, peak and pass; then no fold of it steeper than snow will lie on, but for the last)
  h += (ridge(x / 1500 + 7.3, z / 1500 + 2.9, 10) - 0.3) * 430 * teeth * oct(1500);
  h += (ridge(x / 520 + 3.1, z / 520 + 1.7, 11) - 0.35) * (110 + 150 * teeth) * far * oct(520);
  h += (ridge(x / 210 + 9.4, z / 210 + 5.2, 12) - 0.4) * (46 + 40 * teeth) * far * oct(210);
  h += (ridge(x / 86 + 2.2, z / 86 + 7.9, 13) - 0.4) * (21 + 9 * teeth) * mid * oct(86);
  h += (ridge(x / 33 + 5.5, z / 33 + 0.6, 14) - 0.4) * 7.5 * smooth(5, 50, near) * oct(33);
  h += (vnoise(x / 12.5 + 1.3, z / 12.5 + 8.1, 15) - 0.5) * 2.6 * smooth(1.5, 16, near) * oct(12.5);
  return h;
}

/** The ground's height anywhere (`cell`: see mountain()). */
export function groundY(x: number, z: number, cell = 0): number {
  made(x, z);
  const d = pad.d, py = pad.y;
  // drifted snow: low swells everywhere, lying a little deeper off the road's own line
  const drift = cell > 1.5 ? 0 : (vnoise(x / 4.3 + 4.4, z / 4.3 + 2.9, 16) - 0.5) * 0.22 + (vnoise(x / 1.6 + 9.9, z / 1.6 + 6.1, 17) - 0.5) * 0.07;
  if (d < -1) return py + drift * smooth(-1, -4, d) * (1 - paved(x, z));
  const k = smooth(-1, 13, d);
  return lerp(py, mountain(x, z, Math.max(d, 0), cell), k * k) + drift * smooth(-1, 3, d);
}

/** How much of the ground is the road's paving, 0..1: a causeway down the middle of everything, the stair, the forecourt. */
export function paved(x: number, z: number): number {
  const c = lineDist(ROUTE, x, z);
  const road = 1 - smooth(2.6, 3.6, c);
  const stair = z < STAIR.z0 + 2 && z > STAIR.z1 - 1 ? 1 - smooth(STAIR.hw - 1, STAIR.hw, Math.abs(x)) : 0;
  const court = 1 - smooth(-1.2, 0.2, box(x, z, COURT.x0, COURT.z0 - 2, COURT.x1, COURT.z1));
  return Math.max(road, stair, court);
}
/** How much of the ground is the glacier's ice, 0..1. */
export function iced(x: number, z: number): number {
  return (1 - smooth(ICE_HW - 3.5, ICE_HW, lineDist(ICE, x, z) + (vnoise(x / 6 + 3, z / 6 + 7, 21) - 0.5) * 5)) * (1 - paved(x, z));
}

/** Under the temple's roof (so the ground is not drawn there, and no snow falls). */
export function inside(x: number, z: number): boolean {
  return (x > NAVE.x0 - 1 && x < NAVE.x1 + 1 && z > GATE.z0 - 1 && z < FACE.z1 - 0.5) || Math.hypot(x - HALL.x, z - HALL.z) < HALL.r + 1.5;
}
/** A floor of the temple's at (x, z), or null where there is none: the nave, the steps down through the gate's wall, the hall. */
export function floorY(x: number, z: number): number | null {
  if (Math.hypot(x - HALL.x, z - HALL.z) < HALL.r) return HALL.y;
  if (z <= GATE.z1 && z >= GATE.z0 && Math.abs(x) < GATE.hw) return FLOOR - clamp(Math.floor((DESCENT.z - z) / DESCENT.run) + 1, 0, DESCENT.n) * ((FLOOR - HALL.y) / DESCENT.n);
  if (x > NAVE.x0 && x < NAVE.x1 && z > NAVE.z0 && z < FACE.z1) return FLOOR;
  return null;
}
/** The tread of the great stair under (x, z), or null off it. A step is a step: a body goes up it a tread at a time. */
export function stairY(x: number, z: number): number | null {
  if (z >= STAIR.z0 || z <= STAIR.z1 || Math.abs(x) >= STAIR.hw) return null;
  return STAIR.y0 + clamp(Math.floor(((STAIR.z0 - z) / (STAIR.z0 - STAIR.z1)) * STAIR.n) + 1, 1, STAIR.n) * ((STAIR.y1 - STAIR.y0) / STAIR.n);
}
/** Where the ground's own skin is put out of sight: under the great stair and its cheeks, which are masonry. */
export const sunk = (x: number, z: number): boolean => Math.abs(x) < 10.5 && z < STAIR.z0 - 0.5 && z > STAIR.z1 + 0.5;
/** How far off the made ground a body may go, where the mountain is not too steep for it (m), and how steep that is (rise over run). */
const REACH = 9, STEEP = 0.66;
/** Where a body can stand: the floors within; out of doors the made ground, and the open snow beside it as far as it can be walked. */
export function walkable(x: number, z: number): boolean {
  if (floorY(x, z) !== null) return true;
  if (inside(x, z) || z < FACE.z1 - 0.2) return false;
  made(x, z);
  if (pad.d < -0.5) return true;
  if (pad.d > REACH) return false;
  const e = 0.6, hx = groundY(x + e, z) - groundY(x - e, z), hz = groundY(x, z + e) - groundY(x, z - e);
  return hx * hx + hz * hz < STEEP * STEEP * 4 * e * e;
}
/** The height a body stands at. */
export const standY = (x: number, z: number): number => floorY(x, z) ?? stairY(x, z) ?? groundY(x, z);

/** What snowDepth() found under the snow where it was last asked: how hard the ground is (see hard()), how much of it is ice. */
export const snowOut = { p: 0, ice: 0 };
/**
 * How much of the ground is hard under foot, 0..1: the made ground. 1 is laid paving (the causeway, the stair, the
 * forecourt); the rest of the road's width and the terraces are a half: old flags, and where they have gone the frozen
 * ground they were laid on.
 */
export function hard(x: number, z: number): number { made(x, z); return Math.max(paved(x, z), 0.5 * (1 - smooth(-2.4, -0.7, pad.d))); }
/**
 * How deep the snow lies at (x, z), in metres, before anything has stood in it: to the knee and past it away from what
 * was built, and banked along its edges. The made ground itself is walked and the wind has the run of it: it keeps its
 * snow in rags of drift, a third of it, with the stone and the frozen ground bare between, and least down the middle
 * of the road. Next to nothing on the glacier, which the wind keeps bare, and none under a roof. (What stands in it
 * gathers a drift of its own, and a fire melts it: pack.ts.)
 */
export function snowDepth(x: number, z: number): number {
  snowOut.p = snowOut.ice = 0;
  if (inside(x, z)) return 0;
  made(x, z);
  const d = pad.d, p = paved(x, z), hd = Math.max(p, 0.5 * (1 - smooth(-2.4, -0.7, d)));
  const ice = d > 40 ? 0 : (1 - smooth(ICE_HW - 3.5, ICE_HW, lineDist(ICE, x, z) + (vnoise(x / 6 + 3, z / 6 + 7, 21) - 0.5) * 5)) * (1 - p);
  snowOut.p = hd; snowOut.ice = ice;
  const dune = (vnoise(x / 9.1 + 2.2, z / 9.1 + 7.4, 23) - 0.5) * 0.2 + (vnoise(x / 2.9 + 8.1, z / 2.9 + 1.3, 24) - 0.5) * 0.07;
  let D = 0.2 + 0.3 * smooth(-4, 8, d) + dune * (0.6 + 0.4 * smooth(-4, 6, d));
  const rag = vnoise(x / 7.9 + 5.7, z / 7.9 + 3.1, 25) * 0.62 + vnoise(x / 2.7 + 1.1, z / 2.7 + 8.3, 26) * 0.38 - 0.1 * (1 - smooth(1.5, 4, lineDist(ROUTE, x, z)));
  D = lerp(D, 0.012 + 0.17 * smooth(0.52, 0.74, rag), Math.min(1, hd * 2));
  D = lerp(D, 0.05, ice * 0.9);
  // nothing lies in the temple's doorway
  D *= smooth(FACE.z1 + 0.5, FACE.z1 + 5, z) * 0.85 + 0.15;
  return Math.max(0.012, D);
}
