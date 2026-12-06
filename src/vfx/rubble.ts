// Broken ground as things: chunks of rock thrown up by a blow, and slabs of crust levered out of a fissure. Chunks fly,
// spin, bounce, topple onto a face, lie for a while and sink away; slabs heave up on a hinge, stand, and slump back.
// All of it is a few instanced meshes sharing one material (see rubble-rock.ts), and costs nothing while none is about.
import { DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, R, RS, TAU } from '../core/math';
import { FX } from '../engine/particles';
import { scene } from '../engine/post/pipeline';
import { type Biome, Land } from '../world/land';
import { rockMaterial, rockShapes, type RockShape } from './rubble-rock';

export interface RubbleOpts {
  /** launch speed (m/s) and how much of it is upward (0 flat .. 1 straight up) */
  speed?: number; up?: number;
  /** chunk size in metres (each chunk varies around it) */
  size?: number;
  /** 0..1: how hot the chunks are (they glow and cool) */
  heat?: number;
  /** throw mostly this way (unit vector), within `spread` radians either side; without it, all round */
  dirX?: number; dirZ?: number; spread?: number;
  /** seconds a chunk lies before it sinks away */
  life?: number;
}
export interface SlabOpts {
  /** seconds it takes to heave up, seconds before it starts (a fissure staggers its slabs), seconds it stands */
  rise?: number; delay?: number; life?: number;
  /** 0..1: molten light on its broken underside */
  heat?: number;
  /** a fang and not a plate: it narrows from the hinge to a point (stood near upright, a spike of rock) */
  spike?: boolean;
}

/** Most chunks and slabs alive at once: past that, the oldest make way. */
const MAX_CHUNKS = 320, MAX_SLABS = 48;
const GRAVITY = 24;
/** Seconds a chunk takes to topple onto a face once it has stopped bouncing, a slab to slump back into the ground. */
const TOPPLE = 0.22, SLUMP = 1.9;
/** Dust and sparks allowed in one frame, however much lands in it. */
const PUFFS = 10;

const KIND: Record<Biome, number> = { stone: 0, meadow: 1, cinder: 2, crystal: 3, bone: 4 };
/** The dust each kind of ground gives off. */
const DUST: ReadonlyArray<readonly [number, number, number]> = [[0.15, 0.15, 0.165], [0.085, 0.095, 0.09], [0.07, 0.06, 0.058], [0.13, 0.09, 0.2], [0.22, 0.2, 0.17]];

const FLY = 0, REST = 1, SINK = 2;
interface Chunk {
  on: boolean; shape: number; state: number; t: number; life: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number; wx: number; wy: number; wz: number;
  q: Quaternion; qa: Quaternion; qb: Quaternion; sx: number; sy: number; sz: number;
  /** how near the ground its middle may come in flight; where it lay when it stopped, and where it comes to rest */
  rad: number; from: number; lie: number; depth: number;
  /** the ground under it when nobody has said what the ground is */
  floor: number; bounce: number; heat: number; kind: number; seed: number; val: number; hit: boolean; big: boolean;
}
interface Slab {
  on: boolean; shape: number; stage: number; t: number;
  x: number; y: number; z: number; yaw: number; len: number; wid: number; thick: number; tilt: number;
  rise: number; life: number; heat: number; kind: number; seed: number; val: number;
  /** no two lie quite alike: a little twist about the way it faces */
  roll: number;
}
/** One shape's instances. */
interface Batch { mesh: InstancedMesh; rk: InstancedBufferAttribute; shape: RockShape; n: number }

const chunks: Chunk[] = [], slabs: Slab[] = [];
let chunkBatches: Batch[] = [], slabBatches: Batch[] = [];
let liveChunks = 0, liveSlabs = 0, puffs = 0, lastY = 0;
let groundAt: ((x: number, z: number) => number) | null = null;

const tm = new Matrix4(), tp = new Vector3(), ts = new Vector3(), tv = new Vector3(), tq = new Quaternion(), tq2 = new Quaternion();
const UP = new Vector3(0, 1, 0), X = new Vector3(1, 0, 0), Z = new Vector3(0, 0, 1);

function batch(shape: RockShape, cap: number): Batch {
  const geom = shape.geom, rk = new InstancedBufferAttribute(new Float32Array(cap * 4), 4);
  rk.setUsage(DynamicDrawUsage); geom.setAttribute('aRk', rk);
  const mesh = new InstancedMesh(geom, rockMaterial(), cap);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false;
  scene.add(mesh);
  return { mesh, rk, shape, n: 0 };
}
function put(b: Batch, kind: number, seed: number, heat: number, val: number): void {
  tm.toArray(b.mesh.instanceMatrix.array, b.n * 16);
  const a = b.rk.array as Float32Array, i = b.n * 4;
  a[i] = kind; a[i + 1] = seed; a[i + 2] = heat; a[i + 3] = val;
  b.n++;
}
function show(batches: Batch[]): void {
  for (const b of batches) {
    b.mesh.count = b.n; b.mesh.visible = b.n > 0;
    if (b.n > 0) { b.mesh.instanceMatrix.needsUpdate = true; b.rk.needsUpdate = true; }
    b.n = 0;
  }
}

const easeIn = (t: number): number => t * t;
const easeOut = (t: number): number => 1 - (1 - t) * (1 - t);
/** Out past the mark and back: something heavy thrown up against its own hinge. */
const backOut = (t: number): number => { const u = t - 1; return 1 + 2.4 * u * u * u + 1.4 * u * u; };

function dust(x: number, y: number, z: number, kind: number, size: number, n: number, speed = 1): void {
  if (puffs >= PUFFS) return;
  puffs++;
  const c = DUST[kind];
  for (let i = FX.n(n); i > 0; i--) {
    const a = R(TAU), s = speed * R(0.3, 1), k = R(0.75, 1.15);
    FX.soft.spawn(x + RS(size * 0.3), y + R(size * 0.25), z + RS(size * 0.3), Math.cos(a) * s, R(0.15, 0.7) * speed, Math.sin(a) * s, R(0.5, 1.1), size * R(0.7, 1.3), c[0] * k, c[1] * k, c[2] * k, -0.15, 2.4);
  }
}
function sparks(x: number, y: number, z: number, heat: number, n: number): void {
  for (let i = FX.n(n); i > 0; i--) {
    const a = R(TAU), s = R(0.8, 3.2);
    FX.add.spawn(x, y, z, Math.cos(a) * s, R(1.2, 4), Math.sin(a) * s, R(0.3, 0.7), R(0.03, 0.055), 3.2 * heat, 1.1 * heat, 0.22 * heat, 9, 0.6);
  }
}

/** A free chunk, or the one that has been about longest. */
function freeChunk(): Chunk {
  let old: Chunk | null = null;
  for (const c of chunks) {
    if (!c.on) return c;
    if (!old || c.state > old.state || (c.state === old.state && c.t > old.t)) old = c;
  }
  liveChunks--;
  return old!;
}

function throwChunk(x: number, y: number, z: number, floor: number, kind: number, size: number, heat: number, life: number, vx: number, vy: number, vz: number): void {
  const c = freeChunk(), pick = R();
  c.shape = pick < 0.3 ? 0 : pick < 0.58 ? 1 : pick < 0.84 ? 2 : 3;
  const sh = chunkBatches[c.shape].shape, pick2 = R(), base = size * 0.5 * (0.42 + 0.95 * pick2 * pick2);
  c.on = true; c.state = FLY; c.t = 0; c.life = life * R(0.8, 1.2); c.hit = false;
  c.x = x; c.y = y; c.z = z; c.vx = vx; c.vy = vy; c.vz = vz;
  // small things spin faster than big ones
  const spin = R(4, 13) * clamp(0.16 / Math.max(base, 0.02), 0.5, 2.2), a = R(TAU), e = RS(1), r = Math.sqrt(1 - e * e);
  c.wx = Math.cos(a) * r * spin; c.wy = e * spin; c.wz = Math.sin(a) * r * spin;
  c.q.setFromAxisAngle(tv.set(Math.cos(a * 3.1) * r, e, Math.sin(a * 3.1) * r).normalize(), R(TAU));
  c.sx = base * R(0.75, 1.25); c.sy = base * R(0.7, 1.2); c.sz = base * R(0.75, 1.25);
  c.rad = (sh.hx * c.sx + sh.hy * c.sy + sh.hz * c.sz) * 0.24;
  c.floor = floor; c.bounce = (sh.flat ? 0.2 : 0.34) + RS(0.08); c.big = base > 0.07;
  c.heat = heat * R(0.7, 1); c.kind = kind; c.seed = R(); c.val = R(0.78, 1.18);
  liveChunks++;
}

/** The chunk has stopped bouncing: it tips onto whichever of its faces is nearest the ground. */
function settle(c: Chunk, ground: number): void {
  const sh = chunkBatches[c.shape].shape;
  let ext = sh.hy * c.sy, best = -1;
  tv.set(0, 1, 0).applyQuaternion(c.q);
  let ax = tv.x, ay = tv.y, az = tv.z;
  if (!sh.flat) {
    best = Math.abs(ay);
    tv.set(1, 0, 0).applyQuaternion(c.q);
    if (Math.abs(tv.y) > best) { best = Math.abs(tv.y); ax = tv.x; ay = tv.y; az = tv.z; ext = sh.hx * c.sx; }
    tv.set(0, 0, 1).applyQuaternion(c.q);
    if (Math.abs(tv.y) > best) { ax = tv.x; ay = tv.y; az = tv.z; ext = sh.hz * c.sz; }
  }
  if (ay < 0) { ax = -ax; ay = -ay; az = -az; }
  c.qa.copy(c.q); c.qb.copy(c.q).premultiply(tq.setFromUnitVectors(tv.set(ax, ay, az).normalize(), UP));
  c.state = REST; c.t = 0; c.from = c.y; c.lie = ground + ext * 0.72; c.depth = ext * 2 + 0.05;
}

function freeSlab(): Slab {
  let old: Slab | null = null;
  for (const s of slabs) { if (!s.on) return s; if (!old || s.t > old.t) old = s; }
  liveSlabs--;
  return old!;
}

/** A slab starts to lift: the ground it came out of is left broken, and its edges shed dust and crumbs. */
function heave(s: Slab): void {
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), rx = fz, rz = -fx;
  const mx = s.x - fx * s.wid * 0.55, mz = s.z - fz * s.wid * 0.55;
  Land.scar(mx - rx * s.len * 0.28, mz - rz * s.len * 0.28, mx + rx * s.len * 0.28, mz + rz * s.len * 0.28, s.wid * 0.85, 0.8, s.heat * 0.8);
  for (let i = 0; i < 3; i++) {
    const u = RS(0.45) * s.len, d = s.wid * R(0.7, 1.05);
    dust(s.x - fx * d + rx * u, s.y + 0.1, s.z - fz * d + rz * u, s.kind, 0.5 + s.wid * 0.5, 2, 1.6);
  }
  shed(s, 3, 0.1);
  if (s.heat > 0.3) sparks(s.x - fx * s.wid, s.y + 0.15, s.z - fz * s.wid, s.heat, 5);
}
/** Crumbs off a slab's lifted edge, which stands at angle `a`. */
function shed(s: Slab, n: number, a: number): void {
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), rx = fz, rz = -fx, reach = s.wid * Math.cos(a), top = s.wid * Math.sin(a);
  for (let i = 0; i < n; i++) {
    const u = RS(0.42) * s.len, k = R(0.55, 1), dir = Math.atan2(-fz, -fx) + RS(1.3), sp = R(1.4, 3.6);
    throwChunk(s.x - fx * reach * k + rx * u, s.y + top * k + 0.12, s.z - fz * reach * k + rz * u, s.y, s.kind, clamp(s.thick * 0.55, 0.08, 0.2), s.heat * 0.7, R(4, 7),
      Math.cos(dir) * sp, R(1.5, 4), Math.sin(dir) * sp);
  }
}

export const Rubble = {
  init(): void {
    if (chunkBatches.length) return;
    const shapes = rockShapes();
    chunkBatches = shapes.chunks.map((s) => batch(s, MAX_CHUNKS));
    slabBatches = shapes.slabs.map((s) => batch(s, MAX_SLABS));
    for (let i = 0; i < MAX_CHUNKS; i++) chunks.push({ on: false, shape: 0, state: FLY, t: 0, life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
      q: new Quaternion(), qa: new Quaternion(), qb: new Quaternion(), sx: 1, sy: 1, sz: 1, rad: 0.1, from: 0, lie: 0, depth: 0, floor: 0, bounce: 0.3, heat: 0, kind: 0, seed: 0, val: 1, hit: false, big: false });
    for (let i = 0; i < MAX_SLABS; i++) slabs.push({ on: false, shape: 0, stage: 0, t: 0, x: 0, y: 0, z: 0, yaw: 0, len: 1, wid: 1, thick: 0.3, tilt: 0.6, rise: 0.3, life: 8, heat: 0, kind: 0, seed: 0, val: 1, roll: 0 });
  },
  /** How high the ground stands at (x, z): what chunks land on and slabs lift out of. A level says so as it is built; until one does, chunks come down to the height they were thrown from. */
  ground(fn: ((x: number, z: number) => number) | null): void { groundAt = fn; },
  /** Throw `n` chunks of the ground out of a spot. */
  burst(x: number, y: number, z: number, n: number, o: RubbleOpts = {}): void {
    if (!chunkBatches.length) return;
    const speed = o.speed ?? 6, up = o.up ?? 0.6, size = o.size ?? 0.2, aimed = o.dirX !== undefined && o.dirZ !== undefined;
    const aim = aimed ? Math.atan2(o.dirZ!, o.dirX!) : 0, spread = aimed ? o.spread ?? 0.8 : Math.PI;
    const kind = KIND[Land.biome(x, z)], floor = groundAt ? groundAt(x, z) : y - 0.05;
    lastY = floor;
    for (let i = Math.min(n, MAX_CHUNKS); i > 0; i--) {
      const a = aim + RS(spread), s = speed * R(0.4, 1.1), u = clamp(up + RS(0.2), 0.05, 0.98), h = s * Math.sqrt(1 - u * u), off = R(size * 1.6);
      throwChunk(x + Math.cos(a) * off, Math.max(y, floor) + 0.04 + R(size), z + Math.sin(a) * off, floor, kind, size, o.heat ?? 0, o.life ?? 6, Math.cos(a) * h, s * u, Math.sin(a) * h);
    }
  },
  /**
   * A plate of ground `len` by `wid` by `thick`, hinged along one long edge at (x, z) and levered up to `tilt` radians.
   * When it stands, its top faces `yaw`: it lies back from the hinge the other way, and that far edge is the one that
   * lifts, showing its broken underside.
   */
  slab(x: number, z: number, yaw: number, len: number, wid: number, thick: number, tilt: number, o: SlabOpts = {}): void {
    if (!slabBatches.length) return;
    const s = freeSlab();
    s.on = true; s.shape = (o.spike ? 2 : 0) + (R() < 0.5 ? 0 : 1); s.stage = 0; s.t = -(o.delay ?? 0);
    s.x = x; s.z = z; s.y = groundAt ? groundAt(x, z) : lastY; s.yaw = yaw; s.len = len; s.wid = wid; s.thick = thick; s.tilt = tilt;
    s.rise = Math.max(0.05, o.rise ?? 0.35); s.life = o.life ?? 8; s.heat = o.heat ?? 0;
    s.kind = KIND[Land.biome(x, z)]; s.seed = R(); s.val = R(0.85, 1.12); s.roll = RS(0.16);
    liveSlabs++;
  },
  /** Everything gone at once (a level ends). */
  clear(): void {
    for (const c of chunks) c.on = false;
    for (const s of slabs) s.on = false;
    liveChunks = liveSlabs = 0;
    show(chunkBatches); show(slabBatches);
  },
  update(dt: number): void {
    if (liveChunks + liveSlabs === 0) return;
    puffs = 0;
    // slabs first: what they shed this frame flies this frame
    for (const s of slabs) {
      if (!s.on) continue;
      s.t += dt;
      if (s.t < 0) continue;
      if (s.stage === 0) { s.stage = 1; heave(s); }
      let a: number, sink = 0;
      const u = s.t - s.rise, end = u - s.life;
      if (u < 0) a = s.tilt * backOut(s.t / s.rise);
      else if (end < 0) a = s.tilt * (1 + 0.05 * Math.exp(-7 * u) * Math.sin(27 * u));
      else {
        const k = easeIn(Math.min(1, end / SLUMP));
        a = s.tilt * (1 - 0.8 * k); sink = (s.thick * 1.3 + Math.sin(s.tilt) * s.wid * 0.2 + 0.1) * k;
        if (s.stage === 2) { s.stage = 3; dust(s.x - Math.sin(s.yaw) * s.wid * 0.5, s.y + 0.1, s.z - Math.cos(s.yaw) * s.wid * 0.5, s.kind, 0.6 + s.wid * 0.4, 3, 1.2); }
        if (end >= SLUMP) { s.on = false; liveSlabs--; continue; }
      }
      if (s.stage === 1 && s.t > s.rise * 0.6) {
        // thrown past where it will stand, it jars against the hinge and lets go of what was loose
        s.stage = 2; shed(s, 2, a);
        dust(s.x, s.y + 0.08, s.z, s.kind, 0.45 + s.len * 0.2, 2, 1.3);
      }
      s.heat *= Math.exp(-dt * 0.1);
      tq.setFromAxisAngle(UP, s.yaw + Math.PI).multiply(tq2.setFromAxisAngle(X, -a)).multiply(tq2.setFromAxisAngle(Z, s.roll * Math.min(1, a / Math.max(s.tilt, 0.01))));
      tm.compose(tp.set(s.x, s.y + 0.012 - sink, s.z), tq, ts.set(s.len, s.thick, s.wid));
      put(slabBatches[s.shape], s.kind, s.seed, s.heat, s.val);
    }
    for (const c of chunks) {
      if (!c.on) continue;
      if (c.state === FLY) {
        c.vy -= GRAVITY * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
        const w = Math.hypot(c.wx, c.wy, c.wz);
        if (w > 1e-3) c.q.premultiply(tq.setFromAxisAngle(tv.set(c.wx / w, c.wy / w, c.wz / w), w * dt));
        const ground = groundAt ? groundAt(c.x, c.z) : c.floor;
        if (c.y < ground + c.rad && c.vy < 0) {
          c.y = ground + c.rad;
          if (!c.hit) {
            c.hit = true;
            if (c.big && c.vy < -3) dust(c.x, ground + 0.05, c.z, c.kind, 0.3 + c.rad * 4, 2, 0.5 + c.rad * 5);
            if (c.heat > 0.3 && puffs < PUFFS) sparks(c.x, ground + 0.05, c.z, c.heat, 3);
          }
          c.vy = -c.vy * c.bounce; c.vx *= 0.58; c.vz *= 0.58;
          // off the ground it rolls the way it is going
          const k = 0.55 / Math.max(c.rad, 0.03);
          c.wx = c.vz * k + c.wx * 0.15; c.wz = -c.vx * k + c.wz * 0.15; c.wy *= 0.3;
          if (c.vy < 1.3) settle(c, ground);
        } else if (c.heat > 0.3 && R() < dt * 9 * c.heat) {
          FX.add.spawn(c.x, c.y, c.z, RS(0.3), R(0.2, 0.9), RS(0.3), R(0.25, 0.5), R(0.03, 0.05), 2.6 * c.heat, 0.85 * c.heat, 0.16 * c.heat, 4, 1);
        }
        c.t += dt;
        if (c.t > 8) { c.on = false; liveChunks--; continue; }      // thrown off the edge of the world
      } else if (c.state === REST) {
        c.t += dt;
        if (c.t < TOPPLE) {
          const k = easeOut(c.t / TOPPLE);
          c.q.slerpQuaternions(c.qa, c.qb, k); c.y = c.from + (c.lie - c.from) * k;
          c.x += c.vx * dt * (1 - k); c.z += c.vz * dt * (1 - k);
        } else if (c.t - dt < TOPPLE) { c.q.copy(c.qb); c.y = c.lie; }
        if (c.t > c.life) { c.state = SINK; c.t = 0; }
      } else {
        c.t += dt; c.y -= dt * (0.05 + 0.12 * c.t);
        if (c.y < c.lie - c.depth) { c.on = false; liveChunks--; continue; }
      }
      c.heat *= Math.exp(-dt * 0.55);
      tm.compose(tp.set(c.x, c.y, c.z), c.q, ts.set(c.sx, c.sy, c.sz));
      put(chunkBatches[c.shape], c.kind, c.seed, c.heat, c.val);
    }
    show(chunkBatches); show(slabBatches);
  },
};
