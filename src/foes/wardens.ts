// The Wardens: what keeps the Vigil. Machines of the order that built the temple, left standing their watch in the
// snow. Each is two things put together. Its body is sculpture: one ornate casting, drawn and then built by Tripo (a
// helm and cuirass, a hound's head and ribs, a tower of shields, a ship's hull, a ribbed dome), cut along a few planes
// so that it can come apart. Everything of it that moves was made in Blender (tools/blender/wardens.py): plain forged
// iron on brass joints, like the legs of a pair of dividers. Both arrive in one file a kind (public/assets/foes),
// packed by tools/wardens.mjs. Here they are given their joints, their gaits and their blows; mech.ts moves them,
// and foes.ts says how they take a blade and how they end.
//
//   lancer    a knight's bust on two stilts, a spear in one clamp and a blade for the other arm. The line soldier
//   hound     a hounskull and a ribbed hull on four needles, a toothed jaw. Fast, and it does not wait
//   bulwark   a tower with a great helm, on two pistons; a mace, and a shield as tall as a man
//   arbalest  a siege crossbow that walks: a hull with a helmeted figurehead, and a bow across its bows
//   skitter   a ribbed dome on six needles. Small, and there are always more
import { BufferAttribute, BufferGeometry, Matrix3, Mesh, MeshStandardMaterial, Vector3, type Matrix4 } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Sound } from '../audio/sound';
import { fetchAsset } from '../core/device';
import { R, RS, angDiff, clamp, damp, lerp, sat } from '../core/math';
import { compressMaps } from '../engine/compress';
import { FX } from '../engine/particles';
import { renderer, scene } from '../engine/post/pipeline';
import { SHAKE } from '../engine/view';
import { Trail } from '../hero/trail';
import { COLD, streak } from '../vfx/clash';
import { VFX } from '../vfx/stage';
import type { NavField } from '../world/nav';
import type { Foe, KindDef, Target } from './foes';
import { hide, newU, type Blueprint, type Body, type LegDef, type LinkDef, type MechU, type Motion } from './mech';
import { blow, ease, type WardenKind } from './mech-kinds';
import type { Move } from './moves';

type V3 = readonly [number, number, number];
type Skin = (U: MechU) => MeshStandardMaterial;
/** A kind's file, opened: its pieces by name, the pictures each wears, where its limbs hang and how long they are. */
interface Kit { geo: Record<string, BufferGeometry>; skin: Record<string, Skin>; at: Record<string, V3>; len: Record<string, number> }

/** The light in a Warden's eye: cold, and white. */
const EYE: V3 = [3.6, 4.4, 5.4];
/** What its edges burn as it goes to nothing, and what a blow knocks off it besides sparks: the frost it stood in. */
export const RIME: V3 = [0.55, 0.8, 1];
/** (The same, as an edge wants it given: an edge is drawn many times as bright as it is asked for.) */
export const DIM: V3 = [0.15, 0.29, 0.44];
const _v = new Vector3(), _q1 = new Vector3(), _down = new Vector3(0, -1, 0);
const HPI = Math.PI / 2;

/**
 * A piece as the file holds it is packed small (whole numbers, scaled back up by where it is placed). Here it is in
 * metres about its own pivot, as the body that carries it needs it.
 */
function plain(g: BufferGeometry, m: Matrix4): BufferGeometry {
  const out = new BufferGeometry(), pos = g.getAttribute('position'), nor = g.getAttribute('normal'), n = pos.count, P = new Float32Array(n * 3), N = new Float32Array(n * 3), nm = new Matrix3().getNormalMatrix(m);
  for (let i = 0; i < n; i++) {
    _v.fromBufferAttribute(pos, i).applyMatrix4(m); P[i * 3] = _v.x; P[i * 3 + 1] = _v.y; P[i * 3 + 2] = _v.z;
    _v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); N[i * 3] = _v.x; N[i * 3 + 1] = _v.y; N[i * 3 + 2] = _v.z;
  }
  out.setIndex(g.index); out.setAttribute('position', new BufferAttribute(P, 3)); out.setAttribute('normal', new BufferAttribute(N, 3));
  for (const k of ['uv', 'color']) if (g.hasAttribute(k)) out.setAttribute(k, g.getAttribute(k));
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
async function open(kind: WardenKind, aniso: number): Promise<Kit> {
  const gltf = await fetchAsset('foes', kind + '.glb', (url) => loader.loadAsync(url));
  const info = gltf.scene.userData as { sockets: Record<string, V3>; lens: Record<string, number> };
  const K: Kit = { geo: {}, skin: {}, at: info.sockets, len: info.lens }, made = new Map<MeshStandardMaterial, Skin>();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    const me = o as Mesh;
    if (!me.isMesh) return;
    const mat = me.material as MeshStandardMaterial;
    let skin = made.get(mat);
    if (!skin) {
      // what Tripo made carries the dark of its cut faces in its vertices, and is let be less metal than it was painted
      // (as every generated model is: assets.ts); what Blender made is as it was baked
      const cast = mat.name.startsWith('src_'), t = new MeshStandardMaterial({ map: mat.map, normalMap: mat.normalMap, roughnessMap: mat.roughnessMap, aoMap: mat.roughnessMap, emissiveMap: mat.emissiveMap });
      for (const x of [t.map, t.normalMap, t.roughnessMap, t.emissiveMap]) if (x) { x.anisotropy = aniso; x.needsUpdate = true; }
      compressMaps(renderer, t);
      made.set(mat, skin = hide({ map: t.map, normalMap: t.normalMap, orm: t.roughnessMap, emissiveMap: t.emissiveMap, metal: cast ? 0.6 : 0.9, env: cast ? 0.5 : 0.65, glow: EYE, tint: cast }));
    }
    K.geo[me.name] = plain(me.geometry, me.matrixWorld); K.skin[me.name] = skin;
  });
  return K;
}
/** A link that is one of the kit's pieces (`part`), under the name the pose knows it by. */
const link = (K: Kit, name: string, part: string, parent: string | null, at: V3 = [0, 0, 0], o: Partial<LinkDef> = {}): LinkDef => {
  if (!K.geo[part]) throw new Error(`warden: no piece called ${part}`);
  return { name, parent, geo: K.geo[part], at, skin: K.skin[part], ...o };
};
/**
 * The body's own pieces: its core first (it is the hull), and whatever was cut from it, hung on that. A piece is
 * [name, mass, and (where it is one that can be knocked off) the share of its health below which it comes away].
 */
const cast = (K: Kit, pieces: Array<[string, number, number?]>, mass: number): LinkDef[] => [link(K, 'hull', 'core', null, [0, 0, 0], { mass }), ...pieces.map(([p, m, sheds]) => link(K, p, p, 'hull', [0, 0, 0], sheds === undefined ? { mass: m } : { mass: m, sheds }))];
/** Have a piece turn about a point of its own (where it joins what carries it), and not about the middle of the machine. Returns that point. */
const hung = (K: Kit, part: string, at: V3): V3 => { K.geo[part].translate(-at[0], -at[1], -at[2]); return at; };
/** Legs of two pieces each: [a name, the kit's piece for its upper and its lower length, its hip, where its foot rests, the way its knee goes, which feet it steps with]. */
type LegSpec = [id: string, up: string, low: string, hip: V3, home: readonly [number, number], pole: V3, group: number];
function walkers(K: Kit, links: LinkDef[], specs: LegSpec[], mass: number): LegDef[] {
  return specs.map(([id, up, low, hip, home, pole, group]) => {
    links.push(link(K, 'up_' + id, up, null, [0, 0, 0], { mass }), link(K, 'low_' + id, low, null, [0, 0, 0], { mass }));
    return { up: 'up_' + id, low: 'low_' + id, hip, l1: K.len[up], l2: K.len[low], home, pole, group };
  });
}
/** Lay a piece that is a metre long down its own -y from a to b (in what carries it), drawn out to that length: a cord. */
function span(o: Mesh, ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
  _q1.set(bx - ax, by - ay, bz - az); const l = _q1.length() || 1e-4;
  o.position.set(ax, ay, az); o.quaternion.setFromUnitVectors(_down, _q1.multiplyScalar(1 / l)); o.scale.set(1, l, 1);
}
const gap = (f: Foe, h: Target): number => Math.hypot(h.x - f.x, h.z - f.z);
const off = (f: Foe, h: Target): number => Math.abs(angDiff(f.yaw, Math.atan2(h.x - f.x, h.z - f.z)));
const guard = (h: Target): number => Math.max(h.r, h.ward ?? 0);
/** Struck: for a third of a second everything it carries is thrown the way the blow went (1 at the blow, falling to 0). */
const reel = (m: Motion): number => Math.max(m.state === 'hit' ? 1 - sat(m.st / 0.32) : 0, Math.min(1, (m.jolt ?? 0) * 0.85));
/** A blow goes through its hull: it is rocked and shoved the way the blow went, and sits down under it. `k`: how much of it this kind shows. */
function rocked(b: Body, m: Motion, k: number): void {
  const j = (m.jolt ?? 0) * k, jx = m.jx ?? 0, jz = m.jz ?? 0;
  if (j <= 0) return;
  b.pitch += 0.3 * j * jz; b.roll -= 0.26 * j * jx; b.hx += 0.13 * j * jx; b.hz += 0.17 * j * jz; b.hy -= 0.06 * j; b.twist += 0.22 * j * jx;
}

// what an edge leaves in the air (the knight's own ribbon, hero/trail.ts): a few, lent to whichever Warden is swinging
const ribbons: Array<{ t: Trail; of: object | null; clock: number; last: number }> = [];
const _e0 = new Vector3(), _e1 = new Vector3();
/** This frame its edge lies from `a` to `b` on the piece `on` (that piece's own metres). */
function edge(body: object, on: Mesh, a: V3, b: V3): void {
  let r = ribbons.find((q) => q.of === body);
  if (!r) {
    r = ribbons.find((q) => !q.of || q.clock - q.last > 0.4);
    if (!r) { if (ribbons.length >= 6) return; r = { t: new Trail(), of: null, clock: 0, last: -9 }; ribbons.push(r); }
    r.t.clear(); r.of = body;
  }
  r.last = r.clock;
  r.t.push(on.localToWorld(_e0.set(a[0], a[1], a[2])), on.localToWorld(_e1.set(b[0], b[1], b[2])), r.clock);
}
/** A glint on the point of a weapon: it has chosen its line, and comes now. */
function glint(on: Mesh, at: V3, size = 1): void {
  on.localToWorld(_e0.set(at[0], at[1], at[2]));
  VFX.flare(_e0.x, _e0.y, _e0.z, 0.9 * size, COLD[0], COLD[1], COLD[2], 0.18, 1, 0, 1);
  Sound.at('mech_attack', _e0.x, _e0.z, 0.5, R(1.5, 1.7));
}
/** A Warden's blow has gone home on its quarry: what the knight's own plate does is the knight's (hero.ts); this is the weapon's. */
export function smite(h: Target, dx: number, dz: number, dmg: number): void {
  const w = clamp(dmg / 18, 0.5, 1.6);
  // (frost off the weapon, and the weight of it in the eye: the sparks and the flare are the knight's own plate's)
  const x = h.x - dx * 0.34, y = h.y + 1.15, z = h.z - dz * 0.34;
  FX.sparks(x, y, z, dx * 0.6, 0.35, dz * 0.6, 12 * w, 6, 0.9, h.y, 0.7, [COLD[0] * 2.4, COLD[1] * 2.4, COLD[2] * 2.4]);
  for (let i = FX.n(3); i > 0; i--) FX.soft.spawn(x + RS(0.12), y + RS(0.12), z + RS(0.12), dx * R(0.5, 1.6) + RS(0.5), R(0.1, 0.7), dz * R(0.5, 1.6) + RS(0.5), R(0.5, 0.9), R(0.28, 0.5) * w, 0.17, 0.2, 0.26, 0, 1.7);
  SHAKE.add(0.025 * w);
}
/** Every frame: what the Wardens have in the air (the ribbons their edges leave, and whatever they have loosed). */
export const Wardens = {
  update(dt: number, h: Target, nav: NavField): void {
    for (const r of ribbons) { r.clock += dt; r.t.update(r.clock, 0.9); if (r.of && r.clock - r.last > 0.4) r.of = null; }
    for (const s of shots) if (s.live) fly(s, dt, h, nav);
  },
};

// what an Arbalest has loosed: a bolt is a thing in the world from the moment it leaves the cord, and can be stepped
// out of the way of. It flies nearly flat; it goes into whatever it meets, and stands there a moment before it goes
interface Shot { mesh: Mesh; U: MechU; live: boolean; x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; stuck: number; dmg: number }
const shots: Shot[] = [];
let quiver: { geo: BufferGeometry; skin: Skin } | null = null;
/** How fast a bolt flies (m/s), how long it is (m), and how it falls (m/s2). */
const BOLT_V = 30, BOLT_L = 0.9, BOLT_G = 3;
function shoot(f: Foe, h: Target, dmg: number): void {
  if (!quiver) return;
  let s = shots.find((q) => !q.live);
  if (!s) {
    if (shots.length >= 8) return;
    const U = newU(1 / 1.35), mesh = new Mesh(quiver.geo, quiver.skin(U));
    mesh.frustumCulled = false; mesh.castShadow = true; U.uEdge.value.setRGB(DIM[0], DIM[1], DIM[2]); scene.add(mesh);
    shots.push(s = { mesh, U, live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, stuck: -1, dmg });
  }
  // (it looses along its own line: at him only if he is still on it)
  const p = f.body.L.bolt.getWorldPosition(_v), dx = h.x - p.x, dy = h.y + 1.05 - p.y, dz = h.z - p.z, d = Math.hypot(dx, dy, dz) || 1;
  const a = f.yaw + clamp(angDiff(f.yaw, Math.atan2(dx, dz)), -0.14, 0.14), el = clamp(dy / d, -0.3, 0.3), ch = Math.sqrt(1 - el * el);
  s.vx = Math.sin(a) * ch * BOLT_V; s.vz = Math.cos(a) * ch * BOLT_V; s.vy = el * BOLT_V + 0.5 * BOLT_G * (d / BOLT_V);
  s.x = p.x + (s.vx / BOLT_V) * BOLT_L; s.y = p.y + (s.vy / BOLT_V) * BOLT_L; s.z = p.z + (s.vz / BOLT_V) * BOLT_L;
  s.live = true; s.age = 0; s.stuck = -1; s.dmg = dmg; s.U.uFx.value.set(0, 0, 0, 0); s.U.uLamp.value = 0; s.mesh.visible = true;
  set(s);
}
/** A bolt is known by where its point is: the rest of it lies behind that, along its way. */
function set(s: Shot): void {
  const v = Math.hypot(s.vx, s.vy, s.vz) || 1, ux = s.vx / v, uy = s.vy / v, uz = s.vz / v;
  s.mesh.position.set(s.x - ux * BOLT_L, s.y - uy * BOLT_L, s.z - uz * BOLT_L); s.mesh.lookAt(s.x, s.y, s.z);
}
function fly(s: Shot, dt: number, h: Target, nav: NavField): void {
  if (s.stuck >= 0) {
    // spent: it stands where it struck, and then goes as everything of theirs goes
    s.stuck += dt;
    const gone = sat((s.stuck - 2.4) / 1.3); s.U.uFx.value.x = gone;
    if (gone >= 1) { s.live = false; s.mesh.visible = false; }
    return;
  }
  const x0 = s.x, y0 = s.y, z0 = s.z, v = Math.hypot(s.vx, s.vz) || 1, ux = s.vx / v, uz = s.vz / v;
  s.vy -= BOLT_G * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.age += dt;
  // the knight: the nearest its point came to him in this step
  const ex = s.x - x0, ez = s.z - z0, t = clamp(((h.x - x0) * ex + (h.z - z0) * ez) / (ex * ex + ez * ez || 1e-6), 0, 1), cx = x0 + ex * t, cz = z0 + ez * t, cy = y0 + (s.y - y0) * t;
  if (Math.hypot(h.x - cx, h.z - cz) < h.r + 0.16 && cy > h.y + 0.1 && cy < h.y + 1.95 && h.hurt(s.dmg, ux, uz)) { if (h.missed) return; smite(h, ux, uz, s.dmg); s.live = false; s.mesh.visible = false; return; }
  const g = nav.height(s.x, s.z), floor = nav.isGround(s.x, s.z);
  if (floor && s.y <= g + 0.03) {
    // into the ground: it stands in it
    s.y = g + 0.03; s.stuck = 0; set(s);
    FX.sparks(s.x, s.y + 0.03, s.z, -ux * 0.4, 0.8, -uz * 0.4, 7, 5, 0.7, g, 0.6, [COLD[0] * 2.2, COLD[1] * 2.2, COLD[2] * 2.2]); FX.dust(s.x, g, s.z, 0.3, ux, uz);
    Sound.at('mech_hit', s.x, s.z, 0.45, R(1.5, 1.7));
    return;
  }
  if ((floor && nav.sdf(s.x, s.z) < -0.3 && s.y < g + 2.6) || s.age > 1.5) {
    // against stone (a pillar, a wall), or gone out over the edge of the world: it is lost
    if (s.age <= 1.5) { FX.sparks(s.x, s.y, s.z, -ux, 0.3, -uz, 9, 6, 0.6, g, 0.8); Sound.at('mech_hit', s.x, s.z, 0.5, R(1.3, 1.5)); }
    s.live = false; s.mesh.visible = false; return;
  }
  set(s);
  edge(s, s.mesh, [0, 0.04, 0.2], [0, -0.04, 0.2]);
}

// ------------------------------------------------------------------ lancer
/** How far ahead of it the point of its spear comes at the end of a thrust (m). */
const SPEAR = 2.75;
/** The Lancer's thrust: the spear comes down level and is drawn back; a glint on its point; then it steps in behind it. */
export const thrust: Move = {
  id: 'thrust', from: 1.5, to: 3.5, arc: 0.4, wind: 0.8, go: 0.13, after: 0.8, rest: 1.4, dmg: 18, track: 5, lock: 0.72,
  begin(f) { f.mark = 0; },
  tell(f, u) { if (u > 0.66 && !f.mark) { f.mark = 1; glint(f.body.L.spear, [0, 1.6, 0]); } },
  drive() { return 6; },
  land(f, h) {
    const sx = Math.sin(f.yaw), cz = Math.cos(f.yaw), on = gap(f, h) < SPEAR + guard(h) && off(f, h) < 0.36;
    Sound.at('swing', f.x, f.z, 0.9, R(0.7, 0.8));
    // what the point leaves behind it in the air, the length of the thrust
    const p = f.body.L.spear.localToWorld(_v.set(0, 1.7, 0));
    streak(p.x - sx * 2.1, p.y + 0.03, p.z - cz * 2.1, p.x + sx * 0.3, p.y - 0.02, p.z + cz * 0.3, 0.14, 0.16, COLD, 0.7);
    if (!on) FX.sparks(f.x + sx * SPEAR, f.y + 1.1, f.z + cz * SPEAR, sx, 0.1, cz, 5, 6, 0.3, f.y, 0.6, RIME);
    f.bite(h, thrust.dmg, on);
  },
};
/** Its nearer blow, for whoever has got inside the spear: the blade arm, across. */
export const slash: Move = {
  id: 'slash', from: -99, to: 1.5, arc: 0.9, wind: 0.5, go: 0, after: 0.6, rest: 1, dmg: 12, track: 6, lock: 0.85,
  land(f, h) { Sound.at('swing', f.x, f.z, 0.8, R(1, 1.15)); f.bite(h, slash.dmg, gap(f, h) < 1.75 + guard(h) && off(f, h) < 1.1); },
};
function lancer(K: Kit): Blueprint {
  const L = K.len, S = K.at;
  const links: LinkDef[] = [
    ...cast(K, [['helm', 1.2], ['shoulder_l', 1, 0.66], ['shoulder_r', 1, 0.33], ['skirt', 1.4]], 2.2),
    link(K, 'upper_r', 'upper', 'hull', S.arm_r, { mass: 0.5 }), link(K, 'fore_r', 'fore_r', 'upper_r', [0, -L.upper, 0], { mass: 0.5 }), link(K, 'spear', 'spear', 'fore_r', [0, -0.435, 0.012], { mass: 0.6 }),
    link(K, 'upper_l', 'upper', 'hull', S.arm_l, { mass: 0.5 }), link(K, 'fore_l', 'fore_l', 'upper_l', [0, -L.upper, 0], { mass: 0.6 }),
  ];
  const legs: LegDef[] = [];
  for (let i = 0; i < 2; i++) {
    const h = S[i ? 'leg_r' : 'leg_l'];
    links.push(link(K, 'thigh' + i, 'thigh', null, [0, 0, 0], { mass: 0.6 }), link(K, 'shin' + i, 'shin', null, [0, 0, 0], { mass: 0.6 }));
    // (it stands like a bird: the knee behind it, the needle coming forward again to the ground)
    legs.push({ up: 'thigh' + i, low: 'shin' + i, hip: h, l1: L.thigh, l2: L.shin, home: [h[0] * 1.2, 0.02], pole: [0, 0.3, -1], group: i });
  }
  return {
    links, legs, ride: 1.08, height: 2.3, stride: 0.5, stepH: 0.26, pace: [0.13, 0.3], weight: 0.22, give: 0.5, heft: 1.2,
    pose(b: Body, m: Motion, dt: number): void {
      const { up, down } = blow(m), run = sat(b.speed / 3.6), th = m.move === 'thrust' ? 1 : 0, sl = 1 - th, hit = reel(m), wake = b.alert;
      // it carries itself upright and still; it leans into a run, draws back behind its spear and goes in after it
      b.hy = Math.sin(b.gait * 5) * 0.03 * (0.3 + run) + Math.sin(b.t * 1.5) * 0.01 - (0.1 * th + 0.03 * sl) * up - 0.07 * down * th;
      b.pitch = 0.1 * run - (0.14 * th + 0.2 * sl) * up + (0.3 * th + 0.24 * sl) * down - 0.2 * hit;
      b.hz = -(0.2 * th + 0.06 * sl) * up + (0.4 * th + 0.16 * sl) * down;
      b.roll = Math.sin(b.gait * 2.5) * 0.03 * (0.4 + run) - clamp(b.spin, -3, 3) * 0.025;
      b.twist = (-0.3 * th + 0.55 * sl) * up + (0.22 * th - 0.5 * sl) * down;
      rocked(b, m, 1);
      ease(b.L.helm, 0.05 * up - 0.12 * hit, clamp(m.look, -0.7, 0.7) * wake, 0, 9, dt);
      // the spear arm. At its watch the spear stands upright; roused, it is carried forward at the slope; for a thrust
      // it comes down level, the elbow drawn right back, and is put out to the arm's whole length
      const ur = 0.28 + 0.1 * wake + 0.75 * up * th - 1.5 * down * th + 0.5 * hit, fr = -1.45 - 0.2 * wake - 0.35 * up * th + 1.3 * down * th;
      const tilt = 0.08 + (0.55 + 0.25 * run) * wake * (1 - Math.max(up, down) * th) + (1.5 * th + 0.2 * sl) * Math.max(up, down) - 0.5 * hit;
      ease(b.L.upper_r, ur, 0, -0.14 - 0.1 * up * th, 14, dt); ease(b.L.fore_r, fr, 0, 0, 14, dt);
      b.L.spear.rotation.x = damp(b.L.spear.rotation.x, tilt - b.L.upper_r.rotation.x - b.L.fore_r.rotation.x - b.pitch, 16, dt);
      // the blade arm: held low and a little out; raised across its body and brought back through whatever stands near
      ease(b.L.upper_l, 0.2 - 0.25 * wake + 0.6 * up * th - (1.9 * up - 1.3 * down) * sl + 0.5 * hit, 0, 0.16 + 0.1 * wake + (0.5 * up - 0.75 * down) * sl, 14, dt);
      ease(b.L.fore_l, -0.45 - 0.3 * wake - (0.5 * up - 0.4 * down) * sl, (0.5 * up - 0.4 * down) * sl, 0, 14, dt);
      if (m.state === 'attack' && sl && m.st > m.wind - 0.12 && m.st < m.wind + 0.16) edge(b, b.L.fore_l, [0, -0.3, 0], [0, -0.93, 0]);
    },
  };
}

// ------------------------------------------------------------------ hound
/** Its bite: it is on him already. A snap of the jaw, a step with it. */
export const snap: Move = {
  id: 'snap', from: -99, to: 1.2, arc: 0.8, wind: 0.36, go: 0.1, after: 0.5, rest: 0.9, dmg: 10, track: 8, lock: 0.8,
  drive() { return 3.4; },
  land(f, h) { Sound.at('mech_hit', f.x, f.z, 0.5, R(1.6, 1.8)); f.bite(h, snap.dmg, gap(f, h) < f.r + 0.75 + guard(h) && off(f, h) < 0.9); },
};
/** Its spring: it sinks on its haunches, and then it is in the air and coming down where he stood. */
export const spring: Move = {
  id: 'spring', from: 2.2, to: 6.2, arc: 0.4, wind: 0.6, go: 0.34, after: 0.75, rest: 1.7, own: 3, dmg: 16, track: 7, lock: 0.75,
  begin(f, h) { f.aim = clamp(gap(f, h) - guard(h) - 0.7, 1.6, 5.6); },
  drive(f, u) { f.lift = 2.3 * u * (1 - u); return f.aim / spring.go; },
  land(f, h) {
    f.lift = 0;
    FX.dust(f.x, f.y, f.z, 0.7, Math.sin(f.yaw), Math.cos(f.yaw)); Sound.at('mech_hit', f.x, f.z, 0.6, R(0.8, 0.9));
    f.bite(h, spring.dmg, gap(f, h) < f.r + 0.9 + guard(h) && off(f, h) < 1);
  },
};
/** Where the hound's head is hung from the rest of it, and how its jaw lies when it is shut (level is -pi/2). */
const NECK: V3 = [0, 0.56, 0.37], SHUT = -1.6;
function hound(K: Kit): Blueprint {
  const S = K.at, neck = hung(K, 'head', NECK);
  const links: LinkDef[] = [
    link(K, 'hull', 'core', null, [0, 0, 0], { mass: 2 }),
    link(K, 'head', 'head', 'hull', neck, { mass: 1.3 }), link(K, 'rump', 'rump', 'hull', [0, 0, 0], { mass: 1.2 }), link(K, 'back', 'back', 'hull', [0, 0, 0], { mass: 1 }),
    link(K, 'jaw', 'jaw', 'head', [S.jaw[0] - neck[0], S.jaw[1] - neck[1], S.jaw[2] - neck[2]], { mass: 0.4 }),
  ];
  // (its knees are behind it, fore and hind: it stands like a thing about to go)
  const legs = walkers(K, links, [
    ['fl', 'thigh_f', 'shin_f', S.fore_l, [0.3, 0.42], [0.25, 0.3, -1], 0], ['fr', 'thigh_f', 'shin_f', S.fore_r, [-0.3, 0.42], [-0.25, 0.3, -1], 1],
    ['hl', 'thigh_h', 'shin_h', S.hind_l, [0.28, -0.5], [0.25, 0.3, -1], 1], ['hr', 'thigh_h', 'shin_h', S.hind_r, [-0.28, -0.5], [-0.25, 0.3, -1], 0],
  ], 0.5);
  return {
    links, legs, ride: 0.5, height: 1.47, stride: 0.46, stepH: 0.2, pace: [0.07, 0.2], walk: { order: [0, 3, 1, 2], below: 2.2 }, weight: 0.12, give: 0.7, heft: 0.8,
    pose(b: Body, m: Motion, dt: number): void {
      const { up, down } = blow(m), run = sat(b.speed / 5), sp = m.move === 'spring' ? 1 : 0, sn = 1 - sp, hit = reel(m), wake = b.alert;
      const air = m.state === 'attack' && sp && m.st > m.wind && m.hit < 0 ? 1 : 0;
      // level and low; before a spring it sinks behind and its head comes down; in the air it is stretched out; it lands on its forelegs
      b.hy = Math.sin(b.gait * 7) * 0.035 * run + Math.sin(b.t * 2.2) * 0.008 - (0.15 * sp + 0.05 * sn) * up + 0.06 * air - 0.05 * down;
      b.pitch = 0.04 + 0.08 * run - (0.2 * sp - 0.1 * sn) * up - 0.2 * air + (0.26 * sn + 0.3 * sp) * down - 0.22 * hit;
      b.hz = -(0.2 * sp + 0.08 * sn) * up + 0.2 * air + (0.2 * sn + 0.12 * sp) * down;
      b.roll = Math.sin(b.gait * 3.5) * 0.04 * (0.3 + run) - clamp(b.spin, -4, 4) * 0.035;
      b.twist = clamp(m.look, -0.5, 0.5) * 0.2 * wake;
      rocked(b, m, 1.1);
      // its head: carried low, turned to him; thrown up when it is struck
      ease(b.L.head, 0.1 * (1 - wake) + 0.14 * up * sp - 0.1 * air - 0.22 * hit, clamp(m.look, -0.9, 0.9) * 0.16 * wake, 0, 10, dt);
      // its jaw: shut on its watch, a little open as it hunts and working; wide before it bites, and shut on him
      const gape = 0.05 + 0.16 * wake + 0.05 * wake * Math.max(0, Math.sin(b.t * 3.3)) + 0.7 * up + 0.5 * air - 0.2 * down + 0.3 * hit;
      b.L.jaw.rotation.x = damp(b.L.jaw.rotation.x, SHUT + Math.max(0, gape), m.hit >= 0 && m.hit < 0.12 ? 40 : 14, dt);
    },
  };
}

// ------------------------------------------------------------------ bulwark
/** How far ahead of it, and how far to its right, the head of its mace comes down (its blueprint's metres). */
const MACE: readonly [number, number] = [1.3, 0.42];
/** The Bulwark's blow: its shield goes aside, the mace goes up over it for most of a second, and comes down on the place before it. */
export const slam: Move = {
  id: 'slam', from: -99, to: 1.9, arc: 0.55, wind: 0.95, go: 0, after: 1.15, rest: 1.4, own: 2, dmg: 26, track: 3.2, lock: 0.6,
  begin(f) { f.mark = 0; },
  tell(f, u) { if (u > 0.7 && !f.mark) { f.mark = 1; glint(f.body.L.fore_r, [0, -0.8, 0], 1.1); } },
  land(f, h, nav) {
    const S = f.def.size ?? 1, s = Math.sin(f.yaw), c = Math.cos(f.yaw), px = f.x + (s * MACE[0] - c * MACE[1]) * S, pz = f.z + (c * MACE[0] + s * MACE[1]) * S, py = nav.height(px, pz);
    const near = sat(1 - Math.hypot(px - h.x, pz - h.z) / 9);
    FX.dust(px, py, pz, 1.2, s, c); FX.sparks(px, py + 0.1, pz, s * 0.3, 0.9, c * 0.3, 14, 7, 0.9, py, 0.8);
    Sound.at('brute_slam', px, pz, 0.7, R(1.15, 1.3)); SHAKE.add(0.16 * near);
    f.bite(h, slam.dmg, Math.hypot(h.x - px, h.z - pz) < 0.9 * S + guard(h));
  },
};
/** For what stands right against its shield: it puts the shield into him. */
export const bash: Move = {
  id: 'bash', from: -99, to: 1.5, arc: 0.7, wind: 0.42, go: 0.14, after: 0.6, rest: 1.1, dmg: 10, track: 5, lock: 0.8,
  drive() { return 4.6; },
  land(f, h) { const on = gap(f, h) < f.r + 0.9 + guard(h) && off(f, h) < 0.8; Sound.at(on ? 'mech_hit_heavy' : 'swing', f.x, f.z, 0.8, R(0.7, 0.8)); f.bite(h, bash.dmg, on); },
};
function bulwark(K: Kit): Blueprint {
  const L = K.len, S = K.at;
  const links: LinkDef[] = [
    ...cast(K, [['helm', 1.6], ['shoulder_l', 1.3, 0.62], ['shoulder_r', 1.3, 0.32], ['skirt', 1.8]], 3),
    link(K, 'upper_r', 'upper', 'hull', S.arm_r, { mass: 0.8 }), link(K, 'fore_r', 'fore_r', 'upper_r', [0, -L.upper, 0], { mass: 1.2 }),
    link(K, 'upper_l', 'upper', 'hull', S.arm_l, { mass: 0.8 }), link(K, 'fore_l', 'fore_l', 'upper_l', [0, -L.upper, 0], { mass: 0.8 }),
    // (its shield is held off the middle of its back, so that it stands before the body and not out beside it)
    link(K, 'shield', 'shield', 'fore_l', [-0.2, -L.fore, -0.12], { mass: 2.4 }),
  ];
  const legs: LegDef[] = [];
  for (let i = 0; i < 2; i++) {
    const h = S[i ? 'leg_r' : 'leg_l'];
    links.push(link(K, 'thigh' + i, 'thigh', null, [0, 0, 0], { mass: 1 }), link(K, 'shin' + i, 'shin', null, [0, 0, 0], { mass: 1 }), link(K, 'foot' + i, 'foot', null, [0, 0, 0], { mass: 0.8 }));
    legs.push({ up: 'thigh' + i, low: 'shin' + i, foot: 'foot' + i, hip: h, l1: L.thigh, l2: L.shin, home: [h[0] * 1.5, 0.14], pole: [h[0] * 0.6, 0.1, 1], group: i, ankle: L.foot });
  }
  return {
    links, legs, ride: 0.74, height: 2.04, stride: 0.4, stepH: 0.15, pace: [0.24, 0.44], weight: 0.5, give: 0.22, heft: 2.4, stomp: 2.2,
    pose(b: Body, m: Motion, dt: number): void {
      const B = blow(m), run = sat(b.speed / 1.8), sl = m.move === 'slam' ? 1 : 0, ba = 1 - sl, hit = reel(m), wake = b.alert;
      // (a mace is not put where it is going in an instant: it has begun to come down a tenth of a second before it lands, and is down when it does)
      const pre = sl && m.state === 'attack' ? sat((m.st - m.wind + 0.1) / 0.1) : 0, sw = pre * pre, up = B.up * (1 - sw), down = Math.max(B.down, m.state === 'attack' && m.st < m.wind + 0.07 ? sw : 0), U = Math.max(up, down);
      // it goes like a tower being moved; it rises under its mace and comes down with it; behind its shield it leans in
      b.hy = Math.sin(b.gait * 3.4) * 0.02 * (0.4 + run) + Math.sin(b.t * 1.1) * 0.006 + 0.07 * up * sl - 0.13 * down * sl - 0.04 * up * ba;
      b.pitch = 0.04 * wake + 0.05 * run - 0.16 * up * sl + 0.36 * down * sl - 0.08 * up * ba + 0.18 * down * ba - 0.14 * hit;
      b.hz = -0.08 * up * sl + 0.2 * down * sl - 0.12 * up * ba + 0.3 * down * ba;
      b.roll = Math.sin(b.gait * 1.7) * 0.035 * (0.4 + run) - clamp(b.spin, -2, 2) * 0.02;
      b.twist = (0.34 * up - 0.3 * down) * sl - (0.3 * up - 0.2 * down) * ba;
      rocked(b, m, 0.6);
      ease(b.L.helm, 0, clamp(m.look, -0.5, 0.5) * 0.45 * wake, 0, 5, dt);
      // the mace arm. On its watch the mace hangs, its head by the ground; roused, it is carried up before the shoulder;
      // for the blow it goes right up and over, and comes down at the arm's whole length
      ease(b.L.upper_r, -0.05 - 0.3 * wake * (1 - U) - (2.15 * up + 0.9 * down) * sl - 0.2 * up * ba + 0.4 * hit, 0, -0.12 - 0.1 * wake, sl && down > 0 ? 40 : 9, dt);
      ease(b.L.fore_r, -0.12 - 2.2 * wake * (1 - U) - (1.15 * up + 0.12 * down) * sl - 1.7 * U * ba + 0.5 * hit, 0, 0, sl && down > 0 ? 40 : 9, dt);
      // the shield arm: the shield stands before it, upright whatever the body does; for the mace it is swung out of the way;
      // for a shove the whole arm is put out behind it
      const ux = -0.5 - 0.1 * wake - 0.55 * down * ba + 0.25 * up * ba, uy = -0.16 + (0.75 * up + 0.6 * down) * sl + 0.5 * hit;
      ease(b.L.upper_l, ux, uy, 0.06, 10, dt);
      b.L.fore_l.rotation.x = damp(b.L.fore_l.rotation.x, -HPI - b.L.upper_l.rotation.x - b.pitch * 0.85 - b.rock, 18, dt);
    },
  };
}

// ------------------------------------------------------------------ arbalest
/** How long it is winding its cord back and laying a bolt, once it has loosed (s). */
const RELOAD = 1.9;
/** Its shot. It settles, sights along its bolt (a glint on the point) and looses; the bolt can be stepped out of. */
export const loose: Move = {
  id: 'loose', from: 3.2, to: 21, arc: 0.16, wind: 1.1, go: 0, after: 0.7, rest: 2.6, dmg: 20, track: 3.6, lock: 0.82,
  can(f) { return ((f.body.L.bolt.userData.draw as number | undefined) ?? 1) >= 1; },
  begin(f) { f.mark = 0; },
  tell(f, u) { if (u > 0.74 && !f.mark) { f.mark = 1; glint(f.body.L.bolt, [0, 0, 0.9], 0.9); } },
  land(f, h) { Sound.at('swing', f.x, f.z, 1, R(1.5, 1.7)); Sound.at('mech_hit', f.x, f.z, 0.55, R(0.6, 0.7)); shoot(f, h, loose.dmg); },
};
/** For what has come in under its bow: it butts with its prow. */
export const ram: Move = {
  id: 'ram', from: -99, to: 1.6, arc: 0.7, wind: 0.5, go: 0.14, after: 0.7, rest: 1.3, dmg: 11, track: 5, lock: 0.8,
  drive() { return 4.4; },
  land(f, h) { Sound.at('swing', f.x, f.z, 0.8, R(0.7, 0.8)); f.bite(h, ram.dmg, gap(f, h) < f.r + 0.85 + guard(h) && off(f, h) < 0.8); },
};
/** How far its bow is swept back strung, and drawn (rad). */
const STRUNG = 0.24, DRAWN = 0.6;
function arbalest(K: Kit): Blueprint {
  const S = K.at, L = K.len, Lb = L.bow - 0.02;
  quiver = { geo: K.geo.bolt, skin: K.skin.bolt };
  const links: LinkDef[] = [
    ...cast(K, [['prow', 1.3], ['helm', 1], ['drum', 1.4]], 2.4),
    link(K, 'rack', 'rack', 'hull', [0, 0, 0], { mass: 0.8 }),
    link(K, 'bow_l', 'bow', 'hull', S.bow_l, { mass: 0.5 }), link(K, 'bow_r', 'bow', 'hull', S.bow_r, { mass: 0.5 }),
    link(K, 'cord_l', 'cord', 'hull', S.bow_l, { mass: 0.2, slight: true }), link(K, 'cord_r', 'cord', 'hull', S.bow_r, { mass: 0.2, slight: true }),
    link(K, 'bolt', 'bolt', 'hull', S.bolt, { mass: 0.4 }),
  ];
  // (it stands like a trestle: each leg up and out from the hull, and down)
  const legs = walkers(K, links, [
    ['fl', 'thigh', 'shin', S.fore_l, [0.86, 0.42], [0.8, 1, 0.1], 0], ['fr', 'thigh', 'shin', S.fore_r, [-0.86, 0.42], [-0.8, 1, 0.1], 1],
    ['hl', 'thigh', 'shin', S.hind_l, [0.82, -0.8], [0.8, 1, -0.2], 1], ['hr', 'thigh', 'shin', S.hind_r, [-0.82, -0.8], [-0.8, 1, -0.2], 0],
  ], 0.6);
  return {
    links, legs, ride: 0.55, height: 1.35, stride: 0.5, stepH: 0.22, pace: [0.13, 0.3], walk: { order: [0, 3, 1, 2], below: 1.3 }, weight: 0.2, give: 0.4, heft: 1.6,
    pose(b: Body, m: Motion, dt: number): void {
      const { up, down } = blow(m), run = sat(b.speed / 2.4), sh = m.move === 'loose' ? 1 : 0, rm = 1 - sh, hit = reel(m), wake = b.alert;
      // its engine: drawn and a bolt laid, until it looses; then it is wound back, and another is laid
      const st = b.L.bolt.userData as { draw?: number };
      let draw = st.draw ?? 1;
      if (m.state === 'attack' && sh && m.hit >= 0) draw = 0; else if (draw < 1 && !m.death) draw = Math.min(1, draw + dt / RELOAD);
      st.draw = draw;
      const dr = sat(draw / 0.8), drawn = dr * dr * (3 - 2 * dr), twang = m.state === 'attack' && sh && m.hit >= 0 ? Math.sin(m.hit * 80) * 0.07 * Math.exp(-m.hit * 8) : 0;
      const phi = lerp(STRUNG, DRAWN, drawn) + twang, cx = Math.cos(phi) * Lb, sz = Math.sin(phi) * Lb;
      b.L.bow_l.rotation.set(0, phi, HPI); b.L.bow_r.rotation.set(0, -phi, -HPI);
      const tz = S.bow_l[2] - sz, nz = lerp(tz, S.nock[2], drawn) + twang * 0.5, ny = lerp(S.bow_l[1], S.nock[1], drawn);
      span(b.L.cord_l, S.bow_l[0] + cx, S.bow_l[1], tz, 0, ny, nz); span(b.L.cord_r, S.bow_r[0] - cx, S.bow_r[1], S.bow_r[2] - sz, 0, ny, nz);
      const laid = sat((draw - 0.82) / 0.18);
      b.L.bolt.visible = laid > 0; b.L.bolt.position.set(S.bolt[0], S.bolt[1], S.bolt[2] - 0.22 * (1 - laid));
      // it settles on its legs to shoot, and is thrown back on them as it looses; it draws back and butts
      b.hy = Math.sin(b.gait * 4.4) * 0.03 * (0.3 + run) + Math.sin(b.t * 1.3) * 0.008 - 0.09 * up * sh - 0.05 * up * rm + 0.03 * down;
      b.pitch = 0.03 * run + 0.03 * up * sh - 0.13 * down * sh - 0.1 * up * rm + 0.16 * down * rm - 0.16 * hit;
      b.hz = -0.24 * down * sh - 0.2 * up * rm + 0.42 * down * rm;
      b.roll = Math.sin(b.gait * 2.2) * 0.03 * (0.4 + run) - clamp(b.spin, -3, 3) * 0.025;
      rocked(b, m, 0.9);
      ease(b.L.helm, 0, clamp(m.look, -0.7, 0.7) * wake * (1 - up * sh), 0, 7, dt);
    },
  };
}

// ------------------------------------------------------------------ skitter
/** Its stab: it rears on its hind legs, pincers drawn back, and puts them into him. */
export const stab: Move = {
  id: 'stab', from: -99, to: 1.05, arc: 0.9, wind: 0.34, go: 0.08, after: 0.45, rest: 0.9, dmg: 7, track: 9, lock: 0.85,
  drive() { return 3; },
  land(f, h) { Sound.at('swing', f.x, f.z, 0.5, R(1.7, 1.9)); f.bite(h, stab.dmg, gap(f, h) < f.r + 0.6 + guard(h) && off(f, h) < 1); },
};
/** And from a little way off it hops at him. */
export const hop: Move = {
  id: 'hop', from: 1.5, to: 3.8, arc: 0.5, wind: 0.36, go: 0.26, after: 0.5, rest: 1.3, own: 2.6, dmg: 9, track: 9, lock: 0.8,
  begin(f, h) { f.aim = clamp(gap(f, h) - guard(h) - 0.5, 1, 3.4); },
  drive(f, u) { f.lift = 2 * u * (1 - u); return f.aim / hop.go; },
  land(f, h) { f.lift = 0; FX.dust(f.x, f.y, f.z, 0.35, Math.sin(f.yaw), Math.cos(f.yaw)); f.bite(h, hop.dmg, gap(f, h) < f.r + 0.65 + guard(h) && off(f, h) < 1.1); },
};
function skitter(K: Kit): Blueprint {
  const S = K.at, L = K.len;
  const links: LinkDef[] = [
    ...cast(K, [['crown', 1], ['rim_l', 0.9]], 0.9),
    link(K, 'arm_l', 'arm', 'hull', S.arm_l, { mass: 0.3 }), link(K, 'claw_l', 'claw', 'arm_l', [0, -L.arm, 0], { mass: 0.3 }),
    link(K, 'arm_r', 'arm', 'hull', S.arm_r, { mass: 0.3 }), link(K, 'claw_r', 'claw', 'arm_r', [0, -L.arm, 0], { mass: 0.3 }),
    // (its eye: a strip of lit glass in the slot under its brim)
    link(K, 'lamp', 'lamp', 'hull', [0, 0, 0], { mass: 0.2, slight: true }),
  ];
  // six, hung under the lip of its brim: each goes up and out, and comes down to a point. They step three and three
  const specs: LegSpec[] = [];
  for (let i = 0; i < 3; i++) for (const sd of ['l', 'r']) {
    const h = S[`leg${i}${sd}`], r = Math.hypot(h[0], h[2]), k = 0.86 / r;
    specs.push([`${i}${sd}`, 'thigh', 'shin', h, [h[0] * k, h[2] * k], [(h[0] / r) * 0.6, 1, (h[2] / r) * 0.6], (i + (sd === 'l' ? 0 : 1)) % 2]);
  }
  const legs = walkers(K, links, specs, 0.3);
  return {
    links, legs, ride: 0.32, height: 0.85, stride: 0.34, stepH: 0.16, pace: [0.05, 0.13], weight: 0.05, give: 0.9, heft: 0.6,
    pose(b: Body, m: Motion, dt: number): void {
      const { up, down } = blow(m), run = sat(b.speed / 4), hit = reel(m), wake = b.alert, air = m.state === 'attack' && m.move === 'hop' && m.st > m.wind && m.hit < 0 ? 1 : 0;
      // low, and never quite still; it rears before it stabs and goes in behind its pincers
      b.hy = Math.sin(b.gait * 9) * 0.015 * (0.3 + run) + Math.sin(b.t * 2.6) * 0.006 + 0.04 * wake - 0.08 * up + 0.05 * air;
      b.pitch = -0.08 * wake - 0.3 * up - 0.2 * air + 0.4 * down - 0.3 * hit;
      b.hz = -0.1 * up + 0.2 * down;
      b.roll = Math.sin(b.gait * 4.5) * 0.04 * run - clamp(b.spin, -5, 5) * 0.03;
      b.twist = clamp(m.look, -0.6, 0.6) * 0.4 * wake + Math.sin(b.t * 1.7) * 0.05 * (1 - wake);
      rocked(b, m, 1.3);
      // its pincers: folded under on its watch; out before it and working when it has seen him; drawn back, and driven in
      for (let i = 0; i < 2; i++) {
        const sx = i ? -1 : 1, work = wake * (1 - up) * Math.sin(b.t * 7 + i * 1.9) * 0.14;
        ease(b.L[i ? 'arm_r' : 'arm_l'], -0.55 - 0.7 * wake + 0.5 * up - 0.5 * down + work + 0.4 * hit, sx * (0.25 + 0.2 * up - 0.3 * down), 0, 18, dt);
        ease(b.L[i ? 'claw_r' : 'claw_l'], -1.75 + 1.45 * wake - 0.95 * up + 1.2 * down - work, 0, 0, 18, dt);
      }
    },
  };
}

// ------------------------------------------------------------------ the kinds
const MACHINE = { mass: 1.5, voice: 'mech' as const, cold: true, turns: true, cry: ['mech_attack', 0.7] as const };
export const WARDENS: Record<WardenKind, KindDef> = {
  lancer: { ...MACHINE, height: 2.3, hp: 180, r: 0.5, walk: 1.5, run: 3.4, chargeAt: 7, reach: 2.6, dmg: 18, aggro: 15, poise: 40, wind: 0.8, after: 0.8, rest: 1.4, way: 'loom', keep: 2.3, turn: 5, notice: 0.7, moves: [slash, thrust] },
  hound: { ...MACHINE, mass: 1.2, height: 1.47, hp: 110, r: 0.55, walk: 2.6, run: 6, chargeAt: 0, reach: 1.5, dmg: 16, aggro: 16, poise: 22, wind: 0.6, after: 0.75, rest: 1.7, way: 'dart', keep: 4.2, turn: 9, notice: 0.5, cry: ['mech_attack', 1.3], moves: [snap, spring] },
  bulwark: { ...MACHINE, size: 1.1, mass: 3.2, height: 2.25, hp: 320, r: 0.8, walk: 1.1, run: 1.9, chargeAt: 9, reach: 2, dmg: 26, aggro: 14, poise: 70, wind: 0.95, after: 1.15, rest: 1.4, way: 'pace', turn: 2.4, notice: 0.9, shield: 1, cry: ['mech_attack', 0.5], moves: [slam, bash] },
  arbalest: { ...MACHINE, mass: 2, height: 1.35, hp: 110, r: 0.7, walk: 1.5, run: 2.4, chargeAt: 15, reach: 2, dmg: 20, aggro: 21, poise: 45, wind: 1.1, after: 0.7, rest: 2.6, way: 'loom', keep: 9.5, turn: 3.4, notice: 0.8, moves: [ram, loose] },
  skitter: { ...MACHINE, mass: 0.8, height: 0.85, hp: 40, r: 0.48, walk: 2.4, run: 5, chargeAt: 0, reach: 1.1, dmg: 9, aggro: 13, poise: 10, wind: 0.34, after: 0.45, rest: 0.9, way: 'dart', keep: 2.6, turn: 10, notice: 0.35, brood: 3, cry: ['mech_attack', 1.9], moves: [stab, hop] },
};
const BUILD: Record<WardenKind, (K: Kit) => Blueprint> = { lancer, hound, bulwark, arbalest, skitter };

/** Fetch the Wardens and put them together: a blueprint for each kind there is a file for. */
export async function loadWardens(aniso: number): Promise<Partial<Record<WardenKind, Blueprint>>> {
  const out: Partial<Record<WardenKind, Blueprint>> = {};
  await Promise.all((Object.keys(BUILD) as WardenKind[]).map(async (k) => { out[k] = BUILD[k](await open(k, aniso)); }));
  return out;
}

/** A Warden comes to pieces: the light it had goes out of it in a ring of cold. */
export function knell(x: number, y: number, z: number, big: boolean): void {
  VFX.flash(x, y, z, 0.6, 0.8, 1, big ? 13 : 8, 5, 0.26, { pow: 2, glow: 1.2 });
  VFX.flare(x, y, z, big ? 2.6 : 1.9, 0.7, 0.86, 1, 0.14, 1, 0, 0.8);
  for (let i = 0; i < FX.n(big ? 9 : 5); i++) FX.soft.spawn(x + RS(0.4), y + RS(0.5), z + RS(0.4), RS(1.6), R(0.2, 1.2), RS(1.6), R(0.8, 1.5), R(0.5, 0.9) * (big ? 1.5 : 1), 0.2, 0.24, 0.3, 0, 1.4);
}
