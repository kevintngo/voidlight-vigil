// The light rig. As in Voidlight (04_gx.js), the world registers any number of light sources and a small pool of
// real lights is dealt to the ones that matter most near the camera, fading in and out as it moves.
// The town adds a faint shadow-casting key (what leaks in through the breach) and a few shadow-casting spots that
// are dealt to the nearest lamps and fires, so the knight and the street throw long shadows away from them.
import { Color, DirectionalLight, HemisphereLight, PointLight, SpotLight, Vector3, type Scene } from 'three';
import { LITE } from '../core/device';
import { damp, dist2, R, vnoise } from '../core/math';
import { POOL_N, VOLU } from './post/shaders';
import { uTime } from './uniforms';
import { SELF_LAYER, SHADOW_LAYER } from './view';

export interface LightSrc {
  x: number; y: number; z: number;
  r: number; g: number; b: number;
  /** intensity (candela, as three's PointLight) and reach */
  i: number; range: number;
  /** 0..1 share of the intensity that flickers */
  flick: number;
  ph: number;
  /** 0 switches the source off without removing it */
  on: number;
  /** a lamp or fire that shines down on the street: may take a shadow-casting spot when near */
  cast?: boolean;
  /** shines all round and throws shadows (the Loom; the knight's blade): takes the one shadow-casting point light when near. The one that reaches furthest has it */
  key?: boolean;
  /** how far its glow reaches in the air (volumetrics); default min(range, 7) */
  glow?: number;
  /** multiplies its claim on a pool light (the knight's blade always gets one) */
  prio?: number;
  /** holds a pool light always, lit or not: a spell's flash cannot wait a fifth of a second to be dealt one */
  pin?: boolean;
  _sc?: number; _has?: boolean;
  /** 0..1: how far a shadow-casting spot has taken this source over */
  _spot?: number;
}
interface Slot { light: PointLight; src: LightSrc | null; k: number; keep: boolean }
interface ShadowSlot { light: SpotLight | PointLight; src: LightSrc | null; k: number; keep: boolean }
// (Every light that casts shadows has the place drawn again from where it stands, and one that shines all round has it
// drawn six times: that one light was half of every frame. The lighter game (core/device.ts) keeps the key light's
// shadows and those of the nearest lamp; the light that shines all round still shines there, and casts none.)
// (Out in the open the key is the light that matters, and it is the only one that throws shadows here: no lamp's spot,
// and no light that shines all round. The lamps and the glowing things still light what is near them.)
const SPOT_N = 0;
/** Whether the one light that shines all round throws shadows. */
const CUBE = false;
/** Share of a source's light that its spot carries (the rest stays an unshadowed glow around it). */
const SPOT_SHARE = 0.7;

const SHADOW_HALF = 58;

export const Lights = {
  hemi: new HemisphereLight(new Color(0.42, 0.5, 0.85), new Color(0.12, 0.09, 0.1), 1),
  moon: new DirectionalLight(new Color(0.62, 0.72, 0.95), 1),
  /** the way to the key light (unit): the break in the cloud, or for an instant the stroke of lightning that outshines it */
  keyDir: new Vector3(-0.55, 1, 0.5).normalize(),
  sources: [] as LightSrc[],
  slots: [] as Slot[],
  /** the shadow casters: SPOT_N spots, then one point light (which the lighter game goes without) */
  shadowed: [] as ShadowSlot[],
  timer: 0,
  frame: 0,

  init(scene: Scene): void {
    scene.add(this.hemi);
    const m = this.moon;
    m.castShadow = true;                 // (how fine its shadows are drawn is the picture's to say: setShadowSize)
    const c = m.shadow.camera;
    c.left = -SHADOW_HALF; c.right = SHADOW_HALF; c.top = SHADOW_HALF; c.bottom = -SHADOW_HALF; c.near = 1; c.far = 340;
    m.shadow.bias = -0.0004; m.shadow.normalBias = 0.06; m.shadow.radius = 3.2;
    // (a light with any layer but the first set draws its shadows by its own layers and not the eye's)
    c.layers.enable(SELF_LAYER); c.layers.enable(SHADOW_LAYER);
    scene.add(m, m.target);
    for (let i = 0; i < POOL_N; i++) {
      const l = new PointLight(0xffffff, 0, 10, 2);
      scene.add(l);
      this.slots.push({ light: l, src: null, k: 0, keep: false });
    }
    for (let i = 0; i < SPOT_N; i++) {
      const l = new SpotLight(0xffffff, 0, 14, 1.05, 0.55, 2);
      l.castShadow = true; l.shadow.mapSize.set(1024, 1024); l.shadow.camera.near = 0.25; l.shadow.camera.far = 16;
      l.shadow.bias = -0.0015; l.shadow.normalBias = 0.04; l.shadow.radius = 3;
      l.shadow.camera.layers.enable(SELF_LAYER); l.shadow.camera.layers.enable(SHADOW_LAYER);
      scene.add(l, l.target);
      this.shadowed.push({ light: l, src: null, k: 0, keep: false });
    }
    if (LITE || !CUBE) return;
    const k = new PointLight(0xffffff, 0, 20, 2);
    k.castShadow = true; k.shadow.mapSize.set(1024, 1024); k.shadow.camera.near = 0.08; k.shadow.camera.far = 40;
    k.shadow.bias = -0.002; k.shadow.normalBias = 0.05; k.shadow.radius = 2.5;
    k.shadow.camera.layers.enable(SHADOW_LAYER);   // (and not SELF_LAYER: what carries this light throws no shadow in it)
    scene.add(k);
    this.shadowed.push({ light: k, src: null, k: 0, keep: false });
  },
  /** Register a light source. Colour is linear rgb, i its intensity, range its reach in world units. */
  add(x: number, y: number, z: number, r: number, g: number, b: number, i: number, range = 9, flick = 0.25): LightSrc {
    const s: LightSrc = { x, y, z, r, g, b, i, range, flick, ph: R(100), on: 1 };
    this.sources.push(s);
    return s;
  },
  setShadowSize(n: number): void {
    const sh = this.moon.shadow;
    if (sh.mapSize.x === n) return;
    sh.mapSize.set(n, n);
    if (sh.map) { sh.map.dispose(); sh.map = null; }
  },
  setAmbient(sky: [number, number, number], gnd: [number, number, number], hemiI: number, moonCol: [number, number, number], moonI: number): void {
    this.hemi.color.setRGB(sky[0], sky[1], sky[2]); this.hemi.groundColor.setRGB(gnd[0], gnd[1], gnd[2]); this.hemi.intensity = hemiI;
    this.moon.color.setRGB(moonCol[0], moonCol[1], moonCol[2]); this.moon.intensity = moonI;
  },

  update(dt: number, cx: number, cy: number, cz: number): void {
    // the key light's shadow box follows the camera in whole shadow texels, so shadow edges do not crawl
    const texel = (SHADOW_HALF * 2) / this.moon.shadow.mapSize.x;
    _z.copy(this.keyDir); _x.crossVectors(_up, _z).normalize(); _y.crossVectors(_z, _x);
    _t.set(cx, cy, cz);
    const a = Math.round(_t.dot(_x) / texel) * texel, b = Math.round(_t.dot(_y) / texel) * texel, c = _t.dot(_z);
    _t.set(_x.x * a + _y.x * b + _z.x * c, _x.y * a + _y.y * b + _z.y * c, _x.z * a + _y.z * b + _z.z * c);
    this.moon.target.position.copy(_t);
    this.moon.position.copy(_t).addScaledVector(this.keyDir, 170);
    this.moon.target.updateMatrixWorld();

    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.2;
      const best: LightSrc[] = [], cast: LightSrc[] = [], key: LightSrc[] = [];
      for (const s of this.sources) {
        if (s.pin) { s._sc = 1e30; best.push(s); continue; }
        if (!s.on) continue;
        const d2 = dist2(s.x, s.z, cx, cz);
        if (d2 > 1500) continue;
        s._sc = ((s.prio ?? 1) * s.i * s.range) / (1 + d2 / 110);
        best.push(s);
        if (s.cast && d2 < 700) cast.push(s); else if (s.key && d2 < 1000) key.push(s);
      }
      best.sort((p, q) => q._sc! - p._sc!);
      if (best.length > POOL_N) best.length = POOL_N;
      deal(this.slots, best);
      // shadows matter most right beside the knight: nearest first
      cast.sort((p, q) => dist2(p.x, p.z, cx, cz) - dist2(q.x, q.z, cx, cz));
      if (cast.length > SPOT_N) cast.length = SPOT_N;
      deal(this.shadowed.slice(0, SPOT_N), cast);
      key.sort((p, q) => q.range - p.range || dist2(p.x, p.z, cx, cz) - dist2(q.x, q.z, cx, cz));
      if (key.length > 1) key.length = 1;
      deal(this.shadowed.slice(SPOT_N), key);
    }
    const t = uTime.value, pl = VOLU.uPL.value, pc = VOLU.uPLc.value;
    const flicker = (s: LightSrc): number => 1 - s.flick + s.flick * (vnoise(t * 7 + s.ph, s.ph) * 1.3 + 0.15 * Math.sin(t * 31 + s.ph));
    for (const s of this.sources) s._spot = 0;
    this.frame++;
    let n = 0;
    for (const sl of this.shadowed) {
      const s = sl.src, l = sl.light, spot = (l as SpotLight).isSpotLight; n++;
      sl.k = damp(sl.k, sl.keep && s ? 1 : 0, 5, dt);
      if (!s || sl.k < 0.005) { l.intensity = 0; l.shadow.autoUpdate = false; continue; }
      s._spot = sl.k;
      l.position.set(s.x, s.y, s.z);
      if (spot) { const t = (l as SpotLight).target; t.position.set(s.x, s.y - 4, s.z); t.updateMatrixWorld(); }
      // a spot gathers its share into a cone, so it is the brighter for it
      l.color.setRGB(s.r, s.g, s.b); l.intensity = s.i * sl.k * flicker(s) * s.on * SPOT_SHARE * (spot ? 1.5 : 1); l.distance = s.range * (spot ? 1.3 : 1);
      // the lamps do not move and little under them does: each shadow map is redrawn on alternate frames, half of them at a time
      l.shadow.camera.far = l.distance; l.shadow.autoUpdate = false; l.shadow.needsUpdate = ((this.frame + n) & 1) === 0 || sl.k < 0.99;
    }
    for (let n = 0; n < this.slots.length; n++) {
      const sl = this.slots[n], s = sl.src, l = sl.light;
      sl.k = damp(sl.k, sl.keep && s ? 1 : 0, 6, dt);
      if (!s || sl.k < 0.005) { l.intensity = 0; pc[n].set(0, 0, 0); continue; }
      const iv = s.i * sl.k * flicker(s) * s.on;
      l.position.set(s.x, s.y, s.z); l.color.setRGB(s.r, s.g, s.b); l.intensity = iv * (1 - SPOT_SHARE * (s._spot ?? 0)); l.distance = s.range;
      pl[n].set(s.x, s.y, s.z, s.glow ?? Math.min(s.range, 7)); pc[n].set(s.r * iv, s.g * iv, s.b * iv);
    }
  },
};
/** Keep the slots whose source is still wanted, and hand the idle ones (once faded out) to wanted sources that have none. */
function deal<S extends { src: LightSrc | null; k: number; keep: boolean }>(slots: S[], want: LightSrc[]): void {
  for (const sl of slots) sl.keep = !!sl.src && want.indexOf(sl.src) >= 0;
  for (const s of want) s._has = false;
  for (const sl of slots) if (sl.keep) sl.src!._has = true;
  for (const sl of slots) {
    if (!sl.keep && sl.k <= 0.02) {
      sl.src = null;
      for (const s of want) if (!s._has) { sl.src = s; s._has = true; sl.keep = true; break; }
    }
  }
}
const _x = new Vector3(), _y = new Vector3(), _z = new Vector3(), _t = new Vector3(), _up = new Vector3(0, 1, 0);
