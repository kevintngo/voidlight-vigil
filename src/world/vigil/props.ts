// What stands in the Vigil: every piece of it a model made for it. The road's waymark swords and guard rails; the two
// terraces' wreckage, ice and graves round an open middle; the stair's kneeling knights, the forecourt's colossi and
// fires; the temple's face; the nave's columns, windows, alcoves and tombs; the gate; the hall's piers and bays round
// a floor left clear, a knight of stone kneeling at its head, and over it what the breach broke out, hanging. And what
// is not on the mountain at all: the wrecks in the valley, the islands, standing stones and the ark adrift in the sky.
import { Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { clamp, vnoise } from '../../core/math';
import { ASSETS } from '../../engine/assets';
import { Lights, type LightSrc } from '../../engine/lights';
import { B } from '../builder';
import type { NavField } from '../nav';
import { COURT, FLOOR, HALL, ROUTE, TERRACE, groundY, iced, inside, padDist } from './plan';
import { PIER, hold } from './shell';

const D = Math.PI / 180;
interface Opt { clean: boolean; walk?: boolean; sy?: number; lit?: number; tilt?: readonly [number, number] }
/** How much brighter than painted the fires burn: they are most of the light there is in the temple's shadow and under its roof. */
const FIRE: Record<string, number> = {
  torch_post: 2.2, torch_stand: 1, great_brazier: 3, nave_column: 2.4, sanctum_pillar_drum: 1.5, star_chandelier: 2.6, knight_alcove: 2, wayside_shrine: 2, road_arch: 2, waymark_sword: 1.6,
  // (the galleries round the hall are rooms long shut: an ember of light in their glass, and no more)
  sanctum_bay_gallery: 0.2,
  // (the door's two window slits are windows, as the gable's are, and not lamps)
  vigil_portal: 0.6,
  ice_spikes: 0, ice_spire: 0, ice_block_a: 0, frozen_fall: 0, star_obelisk: 0.14, frost_tree_a: 0.08, astrolabe: 0.5, nave_window: 0,
};
/**
 * How much of its painted glow each thing keeps (vigil.ts turns the paint down; the lights above follow). The cold
 * green light that ice, glass and old machines were made with is next to gone: this is a dark place, lit by a moon
 * and by fire.
 */
export const GLOW: Record<string, number> = {
  ice_spikes: 0.05, ice_spire: 0.05, ice_block_a: 0.05, frozen_fall: 0.06, ice_shards: 0.05, star_obelisk: 0.2, frost_tree_a: 0.1,
  waymark_sword: 0.55, road_arch: 0.6, wayside_shrine: 0.6, nave_column: 0.8, sanctum_pillar_drum: 0.6, star_chandelier: 0.8, knight_alcove: 0.8,
  nave_window: 0.5, sanctum_bay_gallery: 0.16, ring_gate: 0.35, sky_monolith: 0.3, vigil_portal: 0.6,
};
/** Every model the Vigil is built from (level.ts hands this to whoever fetches them). */
export const VIGIL_MODELS = (
  'vigil_portal vigil_door vigil_colossus vigil_kneeler vigil_wall vigil_buttress vigil_spire road_arch banner_pole torch_post torch_stand balustrade balustrade_pier '
  + 'star_obelisk wayside_shrine sword_grave frozen_knight chain_run frost_rock_a frost_rock_b frost_rock_c frost_cliff ice_spikes ice_spire '
  + 'frozen_fall nave_column knight_alcove tomb_effigy nave_window sanctum_gate great_brazier '
  + 'sanctum_pillar_foot sanctum_pillar_drum sanctum_pillar_niche sanctum_pillar_crown sanctum_bay_door sanctum_bay_gallery sanctum_portal starship_wreck fallen_titan ring_gate watchtower sky_island_a sky_island_b sky_monolith waymark_sword votive_cairn hull_bow hull_rib '
  + 'star_chandelier astrolabe sky_ark frost_tree_a frost_tree_b dead_tree '
  + 'frost_rock_d frost_rock_e snow_boulder scree_stones snow_pine_a snow_pine_b fallen_log frost_shrub snow_tussock ice_block_a ice_shards sword_grave_b spear_stand shield_cairn fallen_colossus keeper_sword keeper_plume'
).split(' ');

/** Every fire: where its foot stands (x, y, z), its size, and which kind it is (fire.ts: 0 a torch indoors, 1 a great bowl, 2 a torch out of doors). */
export const FIRES: Array<[number, number, number, number, number]> = [];
/** The light of the hall's two great fires, and the sky's light in its dome: a scene may ask more or less of them (show.ts). */
export const HALLFIRE: LightSrc[] = [];
export let HALLSKY: LightSrc | null = null;

/**
 * Everything out of reach, with the ball each lies in: shown only while that ball is in the eye's view (vigil.ts).
 * What hangs in the sky is not nailed there: `mv` is how it moves (how far it rides up and down, m, and how long that
 * takes, s; how fast it turns about its own middle, rad/s; how far it wanders sideways, m, and how long that takes),
 * `m0` where it was put, (px, py, pz) the middle it turns about, `ph` its place in its own time.
 */
export interface Afar { me: Mesh; x: number; y: number; z: number; r: number; mv?: Drift; m0?: Matrix4; px?: number; py?: number; pz?: number; ph?: number }
export type Drift = readonly [number, number, number, number, number];
export const VISTA: Afar[] = [];

/** A model out of reach: placed anyhow (turned, tipped, any size), never walked into, lit by nothing but the moon. */
const _q = new Quaternion(), _p = new Vector3(), _s = new Vector3(), _m = new Matrix4(), _e = new Vector3();
function far(id: string, x: number, y: number, z: number, yaw = 0, s = 1, pitch = 0, roll = 0, fine = false, mv?: Drift): void {
  const a = ASSETS[id];
  _e.set(pitch, yaw, roll); _q.setFromAxisAngle(_p.set(0, 1, 0), yaw);
  if (pitch || roll) { const q2 = new Quaternion().setFromAxisAngle(_p.set(1, 0, 0), pitch), q3 = new Quaternion().setFromAxisAngle(_p.set(0, 0, 1), roll); _q.multiply(q2).multiply(q3); }
  _m.compose(_p.set(x, y, z), _q, _s.set(s, s, s));
  // (from this far the plain copy is the model, but for the few great things the view is of: those are themselves)
  for (const p of fine ? a.parts : a.far ?? a.parts) {
    const me = new Mesh(p.geo, p.mat);
    me.matrixAutoUpdate = false; me.matrix.multiplyMatrices(_m, p.at); me.matrixWorld.copy(me.matrix); me.frustumCulled = false; me.castShadow = false; me.receiveShadow = false;
    B.group.add(me);
    // (it lies past the far end of the eye's own box, so the renderer cannot be left to say whether it is in view: vigil.ts does)
    if (!p.geo.boundingSphere) p.geo.computeBoundingSphere();
    const bs = p.geo.boundingSphere!.clone().applyMatrix4(me.matrix);
    VISTA.push(mv ? { me, x: bs.center.x, y: bs.center.y, z: bs.center.z, r: bs.radius + mv[0] + mv[3], mv, m0: me.matrix.clone(), px: x, py: y, pz: z, ph: (x * 0.37 + z * 0.11) % 6.28 } : { me, x: bs.center.x, y: bs.center.y, z: bs.center.z, r: bs.radius });
  }
}

/**
 * A model hanging in the air indoors, where the breach left it: placed anyhow, its plain copy (none of them hangs
 * within reach), throwing its shadow, and never quite still (shell.ts: hold). (x, y, z) is where its own foot is.
 */
function held(id: string, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, s: number, loose: number): void {
  const a = ASSETS[id], sz = a.info.size;
  _q.setFromAxisAngle(_p.set(0, 1, 0), yaw).multiply(new Quaternion().setFromAxisAngle(_p.set(1, 0, 0), pitch)).multiply(new Quaternion().setFromAxisAngle(_p.set(0, 0, 1), roll));
  _m.compose(_p.set(x, y, z), _q, _s.set(s, s, s));
  // (what it sways about: its own middle)
  _e.set(0, sz[1] * 0.5 * s, 0).applyQuaternion(_q).add(_p.set(x, y, z));
  let k = 0;
  for (const p of a.far ?? a.parts) {
    const me = new Mesh(p.geo, p.mat);
    me.matrixAutoUpdate = false; me.matrix.multiplyMatrices(_m, p.at); me.matrixWorld.copy(me.matrix); me.castShadow = me.receiveShadow = true;
    B.group.add(me); hold(me, _e.x, _e.y, _e.z, loose, x * 0.37 + z * 0.11 + y); k++;
  }
}

/** The wrecked hull on the upper terrace, along its own length (z): its bow, then its ribs, each smaller than the last. [model, x, z, turn, size, sunk] */
const HULL: ReadonlyArray<readonly [string, number, number, number, number, number]> = [
  ['hull_bow', 0, 11, 0, 1, -0.6], ['hull_rib', 0, -4.5, 0, 1.04, -0.5], ['hull_rib', 0.3, -11, 4, 0.95, -0.7], ['hull_rib', -0.2, -17, -5, 0.86, -0.6], ['hull_rib', 0.2, -22.5, 3, 0.77, -0.8],
];
/** Where the middle of a hall pillar's foot is from the pillar's own middle, along its depth (m); and where its shaft's axis is. */
const PILLAR_FOOT_Z = -2.35, PILLAR_AXIS_Z = -2.5;
/**
 * A hall pillar above its foot, in storeys: the drum with its bowl of embers, the niche with its knight, the crown that
 * spreads to meet its neighbours'. Each: how high it begins above the hall's floor; where the shaft's axis stands in
 * the model's own box (x, z), none of them being a plain round thing with its middle in the middle; and how far it is
 * turned about that axis (the drum's bowl was made a third of the way round its side, and belongs under the knight).
 */
const PILLAR_SHAFT: ReadonlyArray<readonly [string, number, number, number, number]> = [
  ['sanctum_pillar_drum', 7.9, -0.26, -0.58, -35], ['sanctum_pillar_niche', 17.8, -0.02, 0.06, 0], ['sanctum_pillar_crown', 26, -0.3, 0.58, 0],
];

/**
 * The great pieces hanging in the hall: [model, x, y, z from the hall's middle and floor (where the piece's own foot
 * is), turned (degrees), tipped forward and to the side (rad), how loose it hangs]. shell.ts keeps its own broken
 * stones out of them (it has their places as balls: GREAT).
 */
const HUNG: ReadonlyArray<readonly [string, number, number, number, number, number, number, number]> = [
  ['sanctum_pillar_niche', -9.6, 23.5, -25.5, 36, 0.2, -0.16, 0.5],
  ['sanctum_pillar_crown', -6.5, 27, -13, 62, 0.34, 0.2, 0.7],
  ['sanctum_bay_gallery', -18.5, 12, -18.5, 250, -0.3, 0.38, 0.8],
];

export function placeProps(nav: NavField): number {
  let n = 0;
  VISTA.length = 0; FIRES.length = 0;
  const KIND: Record<string, number> = { torch_stand: 0, great_brazier: 1, torch_post: 2 };
  const fire = (id: string, x: number, y: number, z: number, s: number): void => { if (id in KIND) FIRES.push([x, y, z, s, KIND[id]]); };
  const C = { clean: true } as const;
  /** what stands where already (x, z, how far it reaches): nothing is strewn into it */
  const taken: Array<[number, number, number, string]> = [];
  /** on the ground out of doors: bedded at the lowest of the ground under it, so no foot of it hangs in the air on a slope */
  // (a torch out on the snow is turned down: snow gives back nearly all of what falls on it)
  const g = (id: string, x: number, z: number, rot = 0, s = 1, dy = 0, o: Opt = C): void => {
    const sz = ASSETS[id].info.size, r = Math.min(2.5, 0.3 * Math.max(sz[0], sz[2]) * s);
    const y = Math.min(groundY(x, z), groundY(x + r, z), groundY(x - r, z), groundY(x, z + r), groundY(x, z - r));
    B.put(id, x, y + dy, z, rot * D, s, { lit: id === 'torch_post' ? 0.6 : FIRE[id] ?? 1, ...o }); n++; fire(id, x, y + dy, z, s);
    taken.push([x, z, 0.42 * Math.max(sz[0], sz[2]) * s * (o.walk ? 0.5 : 1), id]);
  };
  /** at a height of its own */
  const at = (id: string, x: number, y: number, z: number, rot = 0, s = 1, o: Opt = C): void => { B.put(id, x, y, z, rot * D, s, { lit: FIRE[id] ?? 1, ...o }); n++; fire(id, x, y, z, s); const sz = ASSETS[id].info.size; taken.push([x, z, 0.42 * Math.max(sz[0], sz[2]) * s, id]); };

  // ---- a guard rail along the downhill side of everything, in five-metre lengths
  const rail = (pts: ReadonlyArray<readonly [number, number]>): void => {
    let carry = 2.5;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
      for (; carry < len; carry += 5) { const x = ax + dx * carry, z = az + dz * carry; if (iced(x, z) < 0.25) g('balustrade', x, z, Math.atan2(-dz, dx) / D, 1, -0.12); }
      carry -= len;
    }
  };
  const arc = (c: { x: number; z: number; r: number }, a0: number, a1: number, inset: number): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (let k = 0; k <= 24; k++) { const a = (a0 + ((a1 - a0) * k) / 24) * D; out.push([c.x + Math.cos(a) * (c.r - inset), c.z + Math.sin(a) * (c.r - inset)]); }
    return out;
  };
  const east = (i0: number, i1: number): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (let i = i0; i <= i1; i++) {
      const a = ROUTE[Math.max(i - 1, 0)], b = ROUTE[Math.min(i + 1, ROUTE.length - 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      // (the downhill side is on the right hand going up: east)
      out.push([ROUTE[i][0] + (-(b[1] - a[1]) / l) * (ROUTE[i][3] - 0.5), ROUTE[i][1] + ((b[0] - a[0]) / l) * (ROUTE[i][3] - 0.5)]);
    }
    return out;
  };
  rail(east(0, 2)); rail(arc(TERRACE[0], -62, 52, 0.7)); rail(east(6, 8)); rail(arc(TERRACE[1], -58, 60, 0.7));

  // ---- the foot of the road (it is behind whoever comes in: they begin where it opens on the first terrace): two swords
  // for a gate (the only two), and what the last ones up the road left
  g('waymark_sword', 2.6, 58.5, 20); g('waymark_sword', 15.4, 58.5, -25); g('frozen_knight', 11.2, 63, 200); g('votive_cairn', 5.6, 62.6);
  g('wayside_shrine', -0.8, 54, 90); g('torch_post', 7.8, 61); g('spear_stand', -6.6, 41, 70); g('banner_pole', 14.6, 54.5, -40);
  // ---- the lower terrace: an open yard, with what the last ones to hold it left round its rim
  const t0 = TERRACE[0];
  g('torch_post', -10.6, 32.5); g('torch_post', 0.6, 31.8); g('banner_pole', -13.5, 30, 20); g('banner_pole', 4.4, 29, -20);
  g('star_obelisk', t0.x - 16.5, t0.z + 9, 60); g('frost_tree_a', t0.x - 18, t0.z - 6, 100); g('frost_cliff', t0.x - 27, t0.z + 1, 90);
  // (the fallen knight sits slumped, its back leaning on nothing of its own: it is set where the bank comes up behind
  // it and turned to lie back against that, its plinth bedded in the terrace's edge)
  at('fallen_colossus', t0.x - 15.5, 5.3, t0.z - 18, 75); g('sword_grave', t0.x - 15, t0.z + 1.5, 80); g('sword_grave_b', t0.x + 12, t0.z + 13.5, -40); g('frozen_knight', t0.x + 14.5, t0.z - 9, -110);
  g('votive_cairn', t0.x + 9.5, t0.z - 15.5); g('ice_spikes', t0.x - 19, t0.z + 15.5, 30);
  // ---- the gate arch, at the terrace's north rim where the upper road leaves it: it is wider than the road is, and the
  // road climbs, so it stands here, on the terrace's own level ground, both its piers on it
  g('road_arch', -3.2, 0, Math.atan2(2, -8) / D, 1.1, -0.15);
  // (no fire stands on the climbing road: a bowl is level, and the road is not. One where it comes out on the upper terrace, clear of the ice that stands there)
  g('torch_post', 14.5, -30.5);
  // ---- the upper terrace: the glacier's tongue across it, an old hull's ribs on its uphill side, ice standing out of the ice
  const t1 = TERRACE[1];
  // (the old hull was one model forty-four metres long, and at arm's length next to nothing: it is its bow and four of
  // its ribs now, each a model of its own, standing along the line the one lay on)
  { const r = 12 * D, c = Math.cos(r), s = Math.sin(r), X = t1.x - 19.5, Z = t1.z + 4;
    for (const [id, lx, lz, turn, sc, dy] of HULL) g(id, X + c * lx + s * lz, Z - s * lx + c * lz, 12 + turn, sc, dy); }
  g('frost_cliff', t1.x - 28, t1.z - 15, 80); g('frost_tree_a', t1.x - 15, t1.z - 17.5, 200); g('frost_tree_b', t1.x + 19, t1.z + 15, 300);
  g('ice_spire', t1.x + 15.5, t1.z + 4.5, 40); g('ice_spire', t1.x - 9.5, t1.z + 15.6, 200, 0.8); g('ice_spikes', t1.x + 9, t1.z + 1.5, 0); g('ice_spikes', t1.x - 3.5, t1.z + 9, 90, 0.8);
  g('ice_spikes', t1.x + 19.5, t1.z - 3.5, 200, 1.2); g('frozen_fall', t1.x + 27.5, t1.z + 0.5, 90, 1, -11); g('astrolabe', t1.x + 13, t1.z + 17, -30); g('star_obelisk', t1.x + 17.5, t1.z - 13.5, -60);
  // (a frozen knight knelt at t1 + (6.5, 12.5) until 2026-12-06: from behind it was a boulder under a cap of snow, and Kevin had it taken away)
  g('shield_cairn', t1.x - 9, t1.z - 12, 40); g('spear_stand', t1.x + 12.5, t1.z - 17, -30); g('votive_cairn', t1.x - 6, t1.z + 19.5);
  g('torch_post', 10.4, -60.5); g('torch_post', -10.2, -60.8);
  // ---- the great stair and the forecourt
  g('vigil_kneeler', -14.8, -64.5, 25); g('vigil_kneeler', 14.8, -64.5, -25);
  for (const s of [-1, 1]) {
    at('torch_post', s * PIER.x, PIER.y, PIER.z);
    at('vigil_colossus', s * 16.5, FLOOR, -94, s * -8); at('great_brazier', s * 10.5, FLOOR, -104.5); at('banner_pole', s * 21.5, FLOOR, -99, s * 90); at('banner_pole', s * 21.5, FLOOR, -109.5, s * 90);
    at('balustrade_pier', s * 10.6, FLOOR, -88.6); at('balustrade_pier', s * (COURT.x1 - 0.4), FLOOR, -88.6);
    // a flying arch along each side of the court: the east one frames the valley
    at('vigil_buttress', s * (COURT.x1 + 1.2), FLOOR - 1, -101.5, 90, 1);
    // ---- the temple's face
    at('vigil_wall', s * 22.2, FLOOR - 0.6, -118.5, 0); at('vigil_spire', s * 37, Math.min(FLOOR, groundY(s * 37, -117)) - 1.5, -117, 0, 1.25);
    at('vigil_door', s * 9.1, FLOOR, -119.5, s > 0 ? 180 : 0, 0.92);
  }
  at('vigil_portal', 0, FLOOR - 0.15, -114.4, 0, 1);
  // over the gable, on the nave's own roof, the great spire: the temple's height, and what is seen of it from the road's first step
  at('vigil_spire', 0, FLOOR + 28.3, -123.6, 0, 0.85);

  // ---- the nave. Its floor stands a finger deep in still water, and what stands in it is doubled: so there is little.
  // The columns, the knights in their alcoves, the tombs; fire at the far end only, by the gate, so that the near end
  // is the moon's, which comes in by the lancets and by the hole in the vault
  for (const s of [-1, 1]) {
    for (let k = 0; k < 5; k++) at('nave_column', s * 7.4, FLOOR, -123 - k * 10, s > 0 ? 180 : 0, 0.52, { clean: true, sy: 0.9 });
    for (const z of [-128, -148]) { at('nave_window', s * 12.25, FLOOR + 2.6, z, s * -90, 1); at('tomb_effigy', s * 10.3, FLOOR, z, 0); }
    for (const z of [-138, -158]) at('knight_alcove', s * 11.25, FLOOR, z, s * -90);
    for (const z of [-148, -158]) at('torch_stand', s * 3.4, FLOOR, z, 0, 1, { clean: true, lit: 1 });
  }
  at('star_chandelier', 0, FLOOR + 11.4, -133, 0, 1); at('star_chandelier', 0, FLOOR + 11.4, -153, 30, 1);
  // the chandeliers burn low: what hangs under a vault is what shows the vault, and the columns' heads, and itself in the water
  Lights.add(0, FLOOR + 10.4, -133, 1, 0.62, 0.3, 9, 22, 0.12).glow = 2; Lights.add(0, FLOOR + 10.4, -153, 1, 0.62, 0.3, 20, 24, 0.12).glow = 2;
  // the gate is a ring, and the way goes through it: it stands deep enough in the floor that the floor is as wide as the
  // passage where it crosses the ring's lower arc (its inner round is 4.45 m in radius, 2.7 m above its own foot)
  at('sanctum_gate', 0, FLOOR - 5.1, -168.9, 0, 1.25);

  // ---- the hall: piers and bays round the wall, the floor left clear and under water, the knight at the north
  const hy = HALL.y, hx = HALL.x, hz = HALL.z;
  // What one model holds of detail is thin when it is spread over thirty metres, and thinnest where the eye is nearest
  // it. So the great things of the hall are built in storeys, each a model of its own made in finer detail: a pillar's
  // foot under the three storeys of its shaft, a bay's door under its gallery.
  // The breach (shell.ts) took the upper storeys of the pillar that stood in it, and the gallery behind: the pillar is
  // a stump with its bowl of embers, and what it lost hangs over the floor.
  const BROKEN = 4;
  for (let k = 0; k < 8; k++) {
    const deg = 22.5 + k * 45, a = deg * D, px = hx + Math.sin(a) * 31.5, pz = hz + Math.cos(a) * 31.5, rot = deg + 180;
    const c = Math.cos(rot * D), s = Math.sin(rot * D);
    at('sanctum_pillar_foot', px + s * PILLAR_FOOT_Z, hy, pz + c * PILLAR_FOOT_Z, rot, 1);
    for (const [id, y, ax, az, turn] of PILLAR_SHAFT) {
      if (k === BROKEN && id !== 'sanctum_pillar_drum') continue;
      const cm = Math.cos((rot + turn) * D), sm = Math.sin((rot + turn) * D);
      at(id, px + s * PILLAR_AXIS_Z - (cm * ax + sm * az), hy + y, pz + c * PILLAR_AXIS_Z - (-sm * ax + cm * az), rot + turn, 1);
    }
  }
  for (let k = 1; k < 16; k++) {
    const a = k * 22.5 * D, bx = hx + Math.sin(a) * 36.3, bz = hz + Math.cos(a) * 36.3;
    at('sanctum_bay_door', bx, hy, bz, k * 22.5 + 180, 1);
    if (k !== 9) at('sanctum_bay_gallery', bx, hy + ASSETS.sanctum_bay_door.info.size[1], bz, k * 22.5 + 180, 1);
  }
  // the way in from the nave was a bare hole in the wall: an open archway of the bays' own make stands in it
  at('sanctum_portal', hx, hy, hz + 36.3, 180, 1);
  // At the hall's head a knight of stone kneels in the water, as the two on the great stair kneel, and near twice their
  // size: what the vigil is kept by, or for. The moon comes over the breach's lip onto its helm and shoulders; its
  // knees are in the light of the two great fires either side of it, which are the only fires on the floor.
  at('vigil_kneeler', hx, hy - 0.05, hz - 21, 0, 1.8);
  HALLFIRE.length = 0;
  for (const sg of [-1, 1]) { at('great_brazier', hx + sg * 12.6, hy, hz - 15.5); const l = Lights.add(hx + sg * 12.6, hy + 7, hz - 15.5, 1, 0.5, 0.18, 60, 24, 0.5); l.glow = 0.01; HALLFIRE.push(l); }
  // what the pillar lost, and the gallery: over the floor between the stump and the knight, out of reach, turning as slowly as the stones do
  for (const [id, x, y, z, yaw, pitch, roll, loose] of HUNG) held(id, hx + x, hy + y, hz + z, yaw * D, pitch, roll, 1, loose);
  // what the open crown and the breach let in besides the moon's own beam: the sky's light, cold and from above, and little of it
  // (it is hung high, in the dome: what hangs in the hall is lit from over it, as the sky would light it, and is dark underneath)
  HALLSKY = Lights.add(hx, hy + 40, hz, 0.42, 0.56, 1, 1150, 90, 0); HALLSKY.glow = 0.01; Lights.add(0, FLOOR + 6, -174, 0.45, 0.55, 0.9, 30, 14, 0).glow = 0.01;
  for (const sg of [-1, 1]) Lights.add(sg * 10.5, FLOOR + 7, -104.5, 1, 0.5, 0.18, 80, 28, 0.5).glow = 0.01;
  // the forecourt's fires on the temple's face, up to its gable
  Lights.add(0, FLOOR + 25, -107, 1, 0.54, 0.22, 85, 30, 0.3).glow = 0.01;
  // and where the moon comes in by the lancets and lies on the floor (shell.ts), the floor gives a little of it back
  for (const z of [-138.4, -127.6, -120.4]) Lights.add(-1.3, FLOOR + 1.4, z, 0.42, 0.56, 1, 9, 9, 0).glow = 0.01;

  // ---- what the mountain has on it, by rule. A point every few metres, each a little off its place; what goes there
  // (if anything) is the ground's own doing. Where it is too steep for snow, nothing: the bare face. Beside the
  // glacier, blocks and splinters the ice has dropped. Low on the mountain, in the folds, stands of pine, with scrub
  // and deadfall under them; none by the temple, which is above where trees grow. Where the mountain is stony, boulders
  // with the scree they have shed downhill of them. And the open snow between has next to nothing on it: a tussock, a
  // bush, one dead tree. All of it thins away from where anyone walks, and none of it stands on the road or the terraces.
  const hash = (a: number, b: number, k: number): number => { const v = Math.sin(a * 127.1 + b * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
  const smooth = (e0: number, e1: number, v: number): number => { const t = clamp((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const slope = (x: number, z: number): [number, number] => [(groundY(x + 0.9, z) - groundY(x - 0.9, z)) / 1.8, (groundY(x, z + 0.9) - groundY(x, z - 0.9)) / 1.8];
  /** `sink`: how much of its height is in the ground; `lean`: how far it lies over with the slope (0 it grows upright) */
  const lay = (id: string, x: number, z: number, s: number, sink: number, lean: number, walk = false): boolean => {
    const sz = ASSETS[id].info.size, r = 0.42 * Math.max(sz[0], sz[2]) * s * (walk ? 0.5 : 1);
    if (inside(x, z) || padDist(x, z) < (walk ? 0.3 : 1.2) + (walk ? 0 : r * 0.6) || taken.some((q) => Math.hypot(q[0] - x, q[1] - z) < q[2] + r)) return false;
    const [hx, hz] = slope(x, z);
    // (nothing with any size to it stands on a steep face: there it is a stone stuck to a wall)
    if (!walk && Math.hypot(hx, hz) > 0.5) return false;
    g(id, x, z, hash(x, z, 7) * 360, s, -sink * sz[1] * s, { clean: true, walk, tilt: lean ? [-hz * lean + (hash(x, z, 8) - 0.5) * 0.14, hx * lean + (hash(x, z, 9) - 0.5) * 0.14] : undefined });
    return true;
  };
  const pick = <T>(h: number, of: readonly T[]): T => of[Math.min(of.length - 1, Math.floor(h * of.length))];
  const ROCKS = ['frost_rock_a', 'frost_rock_d', 'frost_rock_b', 'snow_boulder', 'frost_rock_e', 'frost_rock_c'] as const;
  const CELL = 4.4;
  for (let j = 0; j * CELL < 208; j++) for (let i = 0; i * CELL < 118; i++) {
    const x = -57 + (i + hash(i, j, 1)) * CELL, z = -110 + (j + hash(i, j, 2)) * CELL, d = padDist(x, z);
    if (d < 1.4 || d > 30) continue;
    const [hx, hz] = slope(x, z), sl = Math.hypot(hx, hz), h = hash(i, j, 3), h2 = hash(i, j, 4), h3 = hash(i, j, 5), near = 1 - smooth(9, 28, d);
    const alt = clamp((86 - z) / 170, 0, 1), wood = smooth(0.48, 0.64, vnoise(x / 19 + 3.1, z / 19 + 9.2, 51)) * (1 - smooth(0.4, 0.66, alt)), stone = smooth(0.46, 0.64, vnoise(x / 13 + 7.7, z / 13 + 1.4, 52));
    const ic = Math.max(iced(x, z), iced(x + 2.5, z + 1.5), iced(x - 2.5, z - 1.5));
    // downhill of here, a step or two
    const dl = Math.max(sl, 0.05), ux = -hx / dl, uz = -hz / dl;
    // (too steep for snow, and for anything else: the bare face is left bare)
    if (sl > 0.6) continue;
    if (ic > 0.25) {
      if (h < 0.34) {
        if (h2 < 0.45) lay('ice_block_a', x, z, 0.55 + h3 * 0.75, 0.14, 0.4);
        else if (h2 < 0.93) { lay('ice_shards', x, z, 0.9 + h3, 0.06, 0.6, true); lay('ice_shards', x + 1.2 + h3, z - 0.8, 0.7 + h2 * 0.6, 0.06, 0.6, true); }
        else lay('ice_spikes', x, z, 0.45 + h3 * 0.35, 0.1, 0);
      }
      continue;
    }
    if (wood > 0.25 && sl < 0.5) {
      if (h < wood * 0.6 * (0.5 + 0.5 * near) && d > 3.2) {
        if (lay(h2 < 0.58 ? 'snow_pine_a' : 'snow_pine_b', x, z, 0.78 + h3 * 0.55, 0.035, 0)) {
          if (h3 > 0.35) lay('frost_shrub', x + 1.6 + h2 * 1.5, z + (h3 - 0.5) * 3.4, 0.8 + h2 * 0.7, 0.1, 0.5, true);
          if (h2 > 0.5 && near > 0.5) lay('snow_tussock', x - 1.4 - h3 * 1.3, z + (h2 - 0.5) * 3, 0.9 + h3 * 0.8, 0.12, 0.6, true);
        }
      } else if (h > 0.93) lay('fallen_log', x, z, 0.8 + h3 * 0.5, 0.2, 0.9);
      else if (h > 0.88) lay('dead_tree', x, z, 0.8 + h3 * 0.5, 0.03, 0);
      continue;
    }
    if (stone > 0.3) {
      if (h < stone * 0.42 * (0.45 + 0.55 * near)) {
        const sc = 0.55 + h3 * h3 * 1.1;
        if (lay(pick(h2, ROCKS), x, z, sc, 0.2, 0.5) && near > 0.3) {
          lay('scree_stones', x + ux * (1.6 + sc) + uz * 0.8, z + uz * (1.6 + sc) - ux * 0.8, 0.8 + h2 * 0.9, 0.12, 0.8, true);
          if (h3 > 0.5) lay('scree_stones', x + ux * (2.6 + sc) - uz * 1.1, z + uz * (2.6 + sc) + ux * 1.1, 0.6 + h3 * 0.7, 0.12, 0.8, true);
        }
      }
      continue;
    }
    if (h < 0.05 * near) { lay('snow_tussock', x, z, 0.9 + h3 * 0.9, 0.12, 0.6, true); if (h2 > 0.4) lay('snow_tussock', x + 0.9, z + 0.6, 0.7 + h2 * 0.6, 0.12, 0.6, true); }
    else if (h < 0.075) lay('frost_shrub', x, z, 0.8 + h3 * 0.8, 0.1, 0.5, true);
    else if (h < 0.092) lay(h2 < 0.6 ? 'dead_tree' : 'frost_tree_b', x, z, 0.8 + h3 * 0.5, 0.03, 0);
    else if (h < 0.115) lay(h2 < 0.5 ? 'frost_rock_e' : 'frost_rock_c', x, z, 0.45 + h3 * 0.5, 0.25, 0.5);
  }

  // ---- out of reach: the valley, and the sky
  const fg = (id: string, x: number, z: number, yaw: number, s: number, dy = 0, pitch = 0, roll = 0): void => far(id, x, groundY(x, z, 16) + dy, z, yaw * D, s, pitch * D, roll * D, id !== 'frost_cliff');
  fg('watchtower', 132, -196, 30, 1.5, -8); fg('starship_wreck', 560, -120, 62, 13, -30, -9, 6); fg('fallen_titan', 330, 190, 140, 6.5, -8, 0, -4);
  fg('ring_gate', 760, -620, -70, 6, -12); fg('watchtower', 1480, 380, 0, 7, -30); fg('frost_cliff', 96, -52, 20, 3, -22); fg('frost_cliff', -74, 30, 200, 2.6, -8); fg('frost_cliff', -88, -70, 140, 3, -9);
  // (none of what hangs in the sky hangs still: each rides up and down in its own time, the stones turn, the ark is under way.
  // The nearest island is on its chains, and only breathes)
  far('sky_island_a', -250, 150, -360, 40 * D, 2.3, 0, 0, true, [0.5, 46, 0, 0, 1]); far('sky_island_b', 250, 96, -30, 200 * D, 1.5, 0, 0, true, [2.4, 58, 0.0016, 0, 1]);
  far('sky_island_b', 640, 250, -640, 80 * D, 3.2, 0, 0, false, [5, 71, -0.0012, 0, 1]); far('sky_island_a', 980, 330, 420, 150 * D, 4, 0, 4 * D, false, [7, 83, 0.0009, 0, 1]);
  far('sky_monolith', -118, 92, 66, 30 * D, 1.1, 0, 6 * D, false, [1.3, 37, 0.011, 0, 1]); far('sky_monolith', 170, 150, -280, 100 * D, 1.9, 0, -5 * D, false, [2.2, 49, -0.007, 0, 1]); far('sky_monolith', 80, 300, -760, 0, 3.4, 4 * D, 0, false, [4, 63, 0.004, 0, 1]);
  far('sky_ark', 1050, 330, -980, -70 * D, 13, 0, 3 * D, true, [9, 97, 0, 130, 640]);
  // the nearest island is held to the mountain by chains
  for (let c = 0; c < 2; c++) {
    const ax = -205 + c * 26, ay = 150, az = -340 + c * 40, bx = -72 + c * 14, bz = -150 + c * 60, by = groundY(bx, bz, 8) - 2;
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz), yaw = Math.atan2(dx, dz), pitch = -Math.asin(dy / len), sc = 2.4, m = Math.ceil(len / (9.96 * sc));
    for (let i = 0; i < m; i++) { const t = (i + 0.5) / m, sag = -Math.sin(t * Math.PI) * 14; far('chain_run', ax + dx * t, ay + dy * t + sag - 1.3 * sc, az + dz * t, yaw, sc, pitch + Math.cos(t * Math.PI) * 0.12); }
  }
  // (a fire set down by hand has stood inside an ice spire before now: say so while the place is being made)
  if (import.meta.env.DEV) for (const f of taken) {
    if (f[3] !== 'torch_post' || inside(f[0], f[1])) continue;
    // (a tree's reach is its crown's, and a fire may well stand under that)
    for (const q of taken) if (q !== f && !inside(q[0], q[1]) && !q[3].startsWith('frost_tree') && Math.hypot(q[0] - f[0], q[1] - f[1]) < q[2] * 0.8 + 0.7) console.warn(`vigil: the fire at ${f[0].toFixed(1)}, ${f[1].toFixed(1)} stands in a ${q[3]} (${q[0].toFixed(1)}, ${q[1].toFixed(1)})`);
  }
  return n;
}
