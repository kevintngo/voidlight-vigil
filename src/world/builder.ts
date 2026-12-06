// The build context every district writes into (Voidlight's B object): the static batch and its Kit, the navigation
// field, the stain map, and registries for lights, emitters, heat haze and anything that moves.
import { BufferAttribute, BufferGeometry, Group, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, PlaneGeometry, ShaderMaterial, Vector3, type Object3D } from 'three';
import { STAIN } from '../content/surfaces';
import { RNG, TAU } from '../core/math';
import { ASSETS, instance, outline } from '../engine/assets';
import { Batcher, G, Kit, buildPart, partObj } from '../engine/geometry';
import { Lights, type LightSrc } from '../engine/lights';
import { FX, type Emitter, type EmitterType } from '../engine/particles';
import { additive } from '../engine/materials';
import { Post, scene } from '../engine/post/pipeline';
import { STORM } from '../engine/uniforms';
import { CAM } from '../engine/view';
import { NavField } from './nav';

export interface Anim { obj: Object3D; fn: (dt: number, t: number, obj: Object3D) => void }
export interface PutOpts {
  /** the knight may walk through it (ground clutter, things overhead) */
  walk?: boolean;
  /** grow the blocked outline by this much */
  pad?: number;
  /** close the ground under everything of it below this height (m), not only where it meets the ground */
  body?: number;
  /** vertical scale, when it differs from the rest */
  sy?: number;
  /** scales its lights (0: it is dead and dark) */
  lit?: number;
  /** no dirt under it */
  clean?: boolean;
  /** leaned over: about x, then about z (rad), before it is turned */
  tilt?: readonly [number, number];
}

type RGB = readonly [number, number, number];
/** The colour and temper of each kind of painted light. */
const GLOWS: Record<string, { c: RGB; gain: number; flick: number }> = {
  amber: { c: [1, 0.55, 0.23], gain: 1, flick: 0.14 }, teal: { c: [0.2, 1, 0.85], gain: 0.4, flick: 0.05 }, cold: { c: [0.5, 0.72, 1], gain: 0.3, flick: 0.35 },
  violet: { c: [0.66, 0.26, 1], gain: 0.55, flick: 0.25 }, red: { c: [1, 0.13, 0.07], gain: 0.45, flick: 0.04 },
};
/** What a model does beyond standing there: how its lights behave, what rises from it, what it leaves on the ground. */
interface Habit {
  gain?: number; flick?: number; emit?: [EmitterType, number, number]; moths?: boolean; blink?: number; haze?: number; stain?: 0 | 1 | 2 | 3; reach?: number;
  /** where its light sits when the model's own glow is too faint to find: height as a share of the model's, and whether it is out in front */
  at?: number; fwd?: boolean;
  /** how strong that one light is (as a painted light's strength: 0.0065 a glimmer, 0.16 a fire) */
  pow?: number;
}
const HABITS: Record<string, Habit> = {
  lantern_post: { gain: 1.25, moths: true, flick: 0.1 },
  // (a torch's light is its flame's, which stands over the can: hung in the coals it would be a hand from the can's own
  // rim, and by the square of the distance the torch would be a hundred times as bright as the floor it lights)
  torch_post: { gain: 1.3, flick: 0.4, emit: ['ember', 8, 0.2], haze: 0.5, stain: 1, at: 1.2, pow: 0.16 }, torch_stand: { gain: 1.2, flick: 0.4, emit: ['ember', 5, 0.13], haze: 0.35, stain: 1, at: 1.3, pow: 0.11 }, great_brazier: { gain: 1.2, flick: 0.4, emit: ['ember', 26, 1.9], haze: 1.5, stain: 1, at: 1.03, pow: 0.3 }, cooking_fire: { gain: 1.2, flick: 0.4, emit: ['ember', 7, 0.2], haze: 0.5, stain: 1 },
  forge: { gain: 1.4, flick: 0.35, emit: ['ember', 10, 0.3], haze: 1, stain: 1 }, candles: { flick: 0.3, gain: 0.5, at: 0.9 }, shrine: { flick: 0.3, gain: 0.8 }, memorial_wall: { flick: 0.3, gain: 0.7, stain: 1, at: 0.2, fwd: true },
  tomb: { flick: 0.4 }, cryopod_row: { flick: 0.5, at: 0.45, fwd: true }, barnacle_hut: { at: 0.45, fwd: true }, workbench: { gain: 0.5, at: 0.95 }, planter: { gain: 0.5, at: 0.9, stain: 0 }, table_set: { flick: 0.25, gain: 0.7 }, tarp_shelter: { flick: 0.2, gain: 0.7 }, tent: { flick: 0.2, gain: 0.8 },
  fungus_cluster: { emit: ['mote', 2.2, 1.1], stain: 0, reach: 1.6 }, fungus_shelf: { emit: ['mote', 1.5, 0.8], stain: 0, reach: 1.4 }, fungus_small: { emit: ['mote', 0.8, 0.5], stain: 0, reach: 1.5 },
  glasshouse: { emit: ['mote', 4, 4], stain: 0, gain: 1.6, at: 0.5 }, root_mass: { stain: 0 }, dead_tree_a: { stain: 0 }, dead_tree_b: { stain: 0 },
  void_crystal_a: { emit: ['rise', 5, 1.2], stain: 3, reach: 1.5 }, void_crystal_b: { emit: ['rise', 2, 0.6], stain: 3, reach: 1.6 },
  beacon_buoy: { blink: 1.6 }, ward_pylon: { blink: 2.3 }, antenna: { blink: 1.1, at: 0.96 }, gate: { blink: 3.1, gain: 0.8 },
  generator: { blink: 0.7, gain: 0.5, at: 0.8 }, cistern: { gain: 1.4 }, pump_house: { gain: 1.2 }, rubble: { stain: 1, reach: 0.8 }, scrap_heap: {}, grave_markers: { stain: 1 }, helmet_cairn: { stain: 1 },
};

const _m = new Matrix4(), _id = new Matrix4(), _p = new Vector3();

// The glow round a light in wet air: a card that turns to face the eye wherever the eye goes. It swells and dims a
// little as the rain thickens (more of the light is thrown about before it gets here).
const HALO_VS = /* glsl */ `attribute vec4 aAt, aCol; uniform float uRain; varying vec2 vP; varying vec3 vCol;
void main(){ vP = position.xy*2.; vCol = aCol.rgb; vec4 mv = viewMatrix*vec4(aAt.xyz, 1.); mv.xy += position.xy*vec2(aAt.w, aCol.a)*(1.25 + .35*uRain); gl_Position = projectionMatrix*mv; }`;
const HALO_FS = /* glsl */ `varying vec2 vP; varying vec3 vCol;
void main(){ float d = length(vP); if (d >= 1.) discard; float a = 1. - d; gl_FragColor = vec4(vCol*(a*a*a*.8 + exp(-d*d*26.)*.5), 1.); }`;
const HALO_MAX = 1024;

export const B = {
  batch: null as unknown as Batcher,
  k: null as unknown as Kit,
  nav: null as unknown as NavField,
  rng: new RNG(20261128),
  group: new Group(),
  anim: [] as Anim[],
  halos: null as Mesh | null,
  haloN: 0,

  /** how much of a light's glow in the air round it a place lets show (1: as made) */
  glowK: 1,

  /** a placed model closes the ground under its own shape (nav.blockMesh) and not under its outline: for a place whose ground is laid as a field of heights */
  exact: false,

  begin(nav: NavField): void {
    this.batch = new Batcher(16); this.k = new Kit(this.batch); this.nav = nav; this.exact = false; this.glowK = 1;
    scene.add(this.group);
  },
  /** Commit the static batch. */
  end(): number {
    const meshes = this.batch.build(this.group);
    let tris = 0;
    for (const m of meshes) tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;
    return tris;
  },
  /** Soak something into the ground: 0 moss, 1 ash, 2 oil and wet, 3 the void's glass. */
  stain(ch: 0 | 1 | 2 | 3, x: number, z: number, r: number, amount = 1): void { STAIN.blob(ch, x, z, r, amount); },
  /**
   * Stand a model in the world (world position, yaw, scale). It closes the ground under it to the knight (unless
   * `walk`), hangs a real light on each of its painted ones, starts whatever rises from it, and dirties the floor.
   */
  put(id: string, x: number, y: number, z: number, rot = 0, s = 1, o: PutOpts = {}): Object3D {
    const a = ASSETS[id];
    if (!a) throw new Error('unknown model: ' + id);
    const sy = o.sy ?? s, obj = instance(id, x, y, z, rot, s, sy, s, o.tilt), info = a.info, hb = HABITS[id] ?? {}, c = Math.cos(rot), sn = Math.sin(rot);
    this.group.add(obj);
    if (!o.walk && this.exact) {
      // (the model's own shape, from its plain copy where it has one: what is seen is what stops a body)
      const kids = (obj as Group).isGroup ? obj.children : [obj];
      for (const k of a.far ? kids.slice(a.parts.length) : kids) { const g = (k as Mesh).geometry; this.nav.blockMesh(g.attributes.position, g.index, k.matrix.elements); }
    } else if (!o.walk) {
      const f = o.body ? outline(id, o.body / sy) : info.foot, pad = o.pad ?? 0, pts: [number, number][] = [];
      for (let i = 0; i < f.length; i += 2) {
        const l = Math.hypot(f[i], f[i + 1]) || 1, px = f[i] * s * (1 + pad / (l * s)), pz = f[i + 1] * s * (1 + pad / (l * s));
        pts.push([x + px * c + pz * sn, z - px * sn + pz * c]);
      }
      if (pts.length >= 3) this.nav.blockPoly(pts);
    }
    const half = Math.max(info.size[0], info.size[2]) * s * 0.5;
    if (!o.clean) this.stain(hb.stain ?? 2, x, z, half * (hb.reach ?? 1.15) + 0.5, hb.stain === undefined ? 0.35 : 0.9);
    const lit = o.lit ?? 1, kind = GLOWS[info.glow.split('+')[0]];
    if (kind && lit > 0) {
      // a model whose painted glow was too faint to find still gets the one light it was drawn with
      const L = info.lights.length ? info.lights : [0, info.size[1] * (hb.at ?? 0.6), hb.fwd ? info.size[2] * 0.5 + 0.3 : 0, hb.pow ?? 0.0065];
      const col = kind.c, gain = kind.gain * (hb.gain ?? 1) * lit, made: LightSrc[] = [];
      let top = 0;
      for (let i = 0; i < L.length; i += 4) {
        const wx = x + (L[i] * c + L[i + 2] * sn) * s, wy = y + L[i + 1] * sy, wz = z + (-L[i] * sn + L[i + 2] * c) * s, w = Math.sqrt(L[i + 3]) * s;
        const hs = 0.7 + w * 5;
        this.haloW(wx, wy, wz, hs, hs, col[0] * 0.16 * gain * this.glowK, col[1] * 0.16 * gain * this.glowK, col[2] * 0.16 * gain * this.glowK);
        if (L[i + 3] < 0.006) continue;
        const src = Lights.add(wx, wy, wz, col[0], col[1], col[2], gain * Math.min(30, 5 + 55 * w), Math.min(11, 3.5 + 15 * w), hb.flick ?? kind.flick);
        // (what has been turned down glows that much less in the air round it, too)
        src.glow = Math.min(5, 1.2 + w * 9) * Math.min(1, lit) * this.glowK;
        // the strongest light that hangs overhead throws the shadows
        if (wy - y > 2.3 && L[i + 3] > top && info.glow.startsWith('amber')) { top = L[i + 3]; for (const m of made) m.cast = false; src.cast = true; }
        made.push(src);
        if (i === 0) {
          if (hb.emit) { const e = hb.emit; FX.emitter(e[0], wx, e[0] === 'mote' ? y + 0.3 : wy, wz, e[1], col[0] * 4, col[1] * 4, col[2] * 4, e[2] * s); }
          if (hb.moths) FX.emitter('moth', wx, wy, wz, 12, 2.6, 2, 1.3, 0.5);
          if (hb.haze) Post.hazes.push({ x: wx, y: wy + 0.6, z: wz, r: 1.4 * hb.haze, s: 0.5 * hb.haze });
        }
      }
      if (hb.blink) { const per = hb.blink, ph = this.rng.range(0, per); this.anim.push({ obj, fn: (_dt, t) => { const on = (t + ph) % per < per * 0.35 ? 1 : 0.08; for (const m of made) m.on = on; } }); }
    } else if (hb.emit && lit > 0) FX.emitter(hb.emit[0], x, y + 0.3, z, hb.emit[1], 0.8, 4, 3.4, hb.emit[2] * s);
    return obj;
  },
  /**
   * Strew `n` copies of the given models over a disc, each turned and sized at random, only where the floor is open.
   * `block`: they stop the knight (default: small things under 0.7 m do not).
   */
  scatter(ids: readonly string[], cx: number, cz: number, r: number, n: number, o: { scale?: [number, number]; block?: boolean; lit?: number; gap?: number } = {}): void {
    const rng = this.rng, sc = o.scale ?? [0.85, 1.15];
    for (let i = 0, tries = 0; i < n && tries < n * 12; tries++) {
      const a = rng.range(0, TAU), d = Math.sqrt(rng.next()) * r, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      const id = ids[Math.floor(rng.next() * ids.length) % ids.length], info = ASSETS[id]?.info;
      if (!info) throw new Error('unknown model: ' + id);
      const s = rng.range(sc[0], sc[1]), half = Math.max(info.size[0], info.size[2]) * s * 0.5;
      if (!this.nav.free(x, z, half + (o.gap ?? 0.5)) || this.strewn.some((q) => Math.hypot(q[0] - x, q[1] - z) < q[2] + half)) continue;
      const block = o.block ?? info.size[1] * s > 0.7;
      this.put(id, x, this.nav.rawHeight(x, z), z, rng.range(0, TAU), s, { walk: !block, lit: o.lit });
      // what can be walked through leaves the floor open, so remember it here to keep the next thing off it
      if (!block) this.strewn.push([x, z, half * 0.7]);
      i++;
    }
  },
  strewn: [] as [number, number, number][],
  /** Let a placed model ride the swell: it rises and falls by `amp` and rocks with it. */
  bob(obj: Object3D, amp = 0.08, per = 5): void {
    const base = obj.matrix.clone(), solo = !(obj as Group).isGroup, ph = this.rng.range(0, 6);
    this.anim.push({ obj, fn: (_dt, t) => {
      _m.makeTranslation(0, Math.sin((t * TAU) / per + ph) * amp, 0);
      if (solo) obj.matrix.multiplyMatrices(_m, base); else obj.matrix.copy(_m);
      obj.updateMatrixWorld(true);
    } });
  },
  /** A light source at a point of the Kit's working frame. Returns the source so props can animate it. */
  light(x: number, y: number, z: number, r: number, g: number, b: number, i: number, range = 9, flick = 0.25): LightSrc {
    const w = this.k.wp(x, y, z);
    return Lights.add(w[0], w[1], w[2], r, g, b, i, range, flick);
  },
  /** As light(), but at a world position, whatever the Kit's frame is. */
  lightW(x: number, y: number, z: number, r: number, g: number, b: number, i: number, range = 9, flick = 0.25): LightSrc {
    return Lights.add(x, y, z, r, g, b, i, range, flick);
  },
  emit(type: EmitterType, x: number, y: number, z: number, rate: number, r = 5, g = 1.8, b = 0.4, rad = 1): Emitter {
    const w = this.k.wp(x, y, z);
    return FX.emitter(type, w[0], w[1], w[2], rate, r, g, b, rad);
  },
  /** Additive pool of light on the ground (working frame; lies flat, `size` across). */
  pool(x: number, y: number, z: number, size: number, r: number, g: number, b: number): void {
    const k = this.k, c = k.col;
    k.col = [r, g, b]; k.geo(G.planeUp, 'pool', x, y + 0.035, z, size, 1, size); k.col = c;
  },
  /** A camera-facing glow sprite at a world position (w x h world units). */
  haloW(x: number, y: number, z: number, w: number, h: number, r: number, gr: number, b: number): void {
    if (!this.halos) {
      const g = new InstancedBufferGeometry(), q = new PlaneGeometry(1, 1);
      g.setAttribute('position', q.attributes.position); g.setIndex(q.index);
      g.setAttribute('aAt', new InstancedBufferAttribute(new Float32Array(HALO_MAX * 4), 4)); g.setAttribute('aCol', new InstancedBufferAttribute(new Float32Array(HALO_MAX * 4), 4));
      g.instanceCount = 0;
      this.halos = new Mesh(g, additive(new ShaderMaterial({ uniforms: { uRain: STORM.uRain }, vertexShader: HALO_VS, fragmentShader: HALO_FS })));
      this.halos.frustumCulled = false; this.halos.renderOrder = 9; this.haloN = 0;
      this.group.add(this.halos);
    }
    if (this.haloN >= HALO_MAX) return;
    const g = this.halos.geometry as InstancedBufferGeometry, at = g.attributes.aAt as InstancedBufferAttribute, col = g.attributes.aCol as InstancedBufferAttribute, i = this.haloN++;
    at.setXYZW(i, x, y, z, w); col.setXYZW(i, r, gr, b, h); at.needsUpdate = col.needsUpdate = true; g.instanceCount = this.haloN;
  },
  /**
   * A camera-facing ribbon through world points (threads of light, beams). uv.x runs along it, uv.y across.
   * `w0`, `w1` are its width at the start and the end.
   */
  ribbon(mat: string, pts: ReadonlyArray<readonly [number, number, number]>, w0: number, w1: number, r: number, g: number, b: number): void {
    const F = CAM.fwd, n = pts.length, p: number[] = [], nn: number[] = [], u: number[] = [], ix: number[] = [];
    let total = 0; const acc = [0];
    for (let i = 1; i < n; i++) { total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]); acc.push(total); }
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], c = pts[Math.min(n - 1, i + 1)], tx = c[0] - a[0], ty = c[1] - a[1], tz = c[2] - a[2];
      let sx = ty * F.z - tz * F.y, sy = tz * F.x - tx * F.z, sz = tx * F.y - ty * F.x; const sl = Math.hypot(sx, sy, sz) || 1, t = acc[i] / (total || 1), hw = (w0 + (w1 - w0) * t) / 2;
      sx = (sx / sl) * hw; sy = (sy / sl) * hw; sz = (sz / sl) * hw;
      p.push(pts[i][0] - sx, pts[i][1] - sy, pts[i][2] - sz, pts[i][0] + sx, pts[i][1] + sy, pts[i][2] + sz);
      nn.push(-F.x, -F.y, -F.z, -F.x, -F.y, -F.z); u.push(acc[i] / 6, 0, acc[i] / 6, 1);
      if (i < n - 1) { const o = i * 2; ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(p), 3)); geo.setAttribute('normal', new BufferAttribute(new Float32Array(nn), 3));
    geo.setAttribute('uv', new BufferAttribute(new Float32Array(u), 2)); geo.setIndex(ix);
    this.batch.add(geo, mat, _id, r, g, b);
  },
  /** Build a moving part at a world position; `fn` animates it every frame. */
  dyn(build: (k: Kit) => void, x: number, y: number, z: number, fn?: Anim['fn']): Group {
    const o = partObj(buildPart(build));
    o.position.copy(_p.set(x, y, z));
    this.group.add(o);
    if (fn) this.anim.push({ obj: o, fn });
    return o;
  },
  update(dt: number, t: number): void { for (const a of this.anim) a.fn(dt, t, a.obj); },
};
