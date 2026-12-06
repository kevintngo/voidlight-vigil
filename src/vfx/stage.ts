// The effects stage: everything the knight's abilities put in the air and on the ground. Effects are boxes drawn into
// their own layer after the scene (see FXU in post/shaders.ts); a shader fills each box, either by marching a volume
// through it or by laying a mark on the ground inside it. The stage keeps a small pool of each kind, compiled once at
// boot, and the lights, heat haze and camera blows that go with them.
import {
  AddEquation, BackSide, BoxGeometry, CustomBlending, Matrix4, Mesh, OneFactor, PlaneGeometry, Quaternion, ShaderMaterial, SrcAlphaFactor, Vector3, Vector4, ZeroFactor,
  type IUniform,
} from 'three';
import { clamp, R } from '../core/math';
import { Lights, type LightSrc } from '../engine/lights';
import { Post, fxScene, renderer, type Haze } from '../engine/post/pipeline';
import { FXU } from '../engine/post/shaders';
import { CAM, PUNCH, camera } from '../engine/view';
import { blueNoise } from './blue-noise';
import { FX_VS, decalFS, volumeFS } from './shared-glsl';

export interface FxUniforms {
  uInv: { value: Matrix4 }; uAge: { value: number }; uLife: { value: number }; uSeed: { value: number };
  uK: { value: Vector4 }; uK2: { value: Vector4 }; uCa: { value: Vector3 }; uCb: { value: Vector3 };
}
/** One effect on the stage. */
export interface Fx {
  mesh: Mesh; u: FxUniforms;
  age: number; life: number; live: boolean;
  /** runs every frame while it lives: to follow a hand, to grow, to drive its uniforms */
  tick: ((fx: Fx, dt: number) => void) | null;
}
interface Kind { pool: Fx[]; next: number }
/** A spell's light: one of the pinned pool lights, with an envelope. */
export interface Flash { src: LightSrc; age: number; life: number; i: number; rise: number; pow: number; live: boolean; tick: ((f: Flash, dt: number) => void) | null }
interface HazeFx { h: Haze; age: number; life: number; s: number }
/** The instant a blow lands: a card of light that faces the eye. */
interface Flare { mesh: Mesh; uCol: { value: Vector3 }; uK: { value: Vector4 }; age: number; life: number; live: boolean }

// A hard point of light with a long thin streak through it (the way the edge was going), a shorter one across, and a
// few uneven rays: what a lens makes of a spark too bright for it. uK = (age 0..1, seed, the streak's angle, brightness)
const FLARE_VS = 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.); }';
const FLARE_FS = /* glsl */ `varying vec2 vP; uniform vec3 uCol; uniform vec4 uK;
void main(){
  float t = uK.x, r = length(vP), grow = 1. - exp(-t*14.), fade = (1. - t)*(1. - t), c = cos(uK.z), s = sin(uK.z);
  vec2 q = vec2(c*vP.x + s*vP.y, c*vP.y - s*vP.x);
  float core = exp(-r*r*(260. - 150.*grow)), halo = exp(-r*7.)*.12;
  float along = exp(-abs(q.y)*(70. + 90.*t))*exp(-q.x*q.x*2.6/(grow*grow + .02));
  float across = exp(-abs(q.x)*(110. + 90.*t))*exp(-q.y*q.y*22./(grow*grow + .02))*.55;
  float a = atan(vP.y, vP.x), rays = pow(.5 + .5*sin(a*5. + uK.y*6.283), 14.) + .6*pow(.5 + .5*sin(a*9. - uK.y*17.), 20.);
  rays *= exp(-r*(7. - 3.*grow))*smoothstep(0., .08, r)*.5;
  float l = (core*2. + halo + along*1.1 + across*.8 + rays)*fade*smoothstep(1., .72, r)*uK.w;
  gl_FragColor = vec4(mix(uCol, vec3(1.), .6*core)*l, 1.);
}`;

const FLASH_N = 6, FLARE_N = 12;
const box = new BoxGeometry(2, 2, 2), card = new PlaneGeometry(2, 2);
const BLUE = { value: blueNoise() };
const _q = new Quaternion(), _p = new Vector3(), _s = new Vector3(), _up = new Vector3(0, 1, 0);
const _x = new Vector3(), _y = new Vector3(), _z = new Vector3(), _fwd = new Vector3(0, 0, 1);

export const VFX = {
  kinds: {} as Record<string, Kind>,
  live: [] as Fx[],
  flashes: [] as Flash[],
  hazes: [] as HazeFx[],
  flares: [] as Flare[],
  flareAt: 0,

  /** A kind of volume. `medium` is its GLSL field (see volumeFS); `order` draws it over lower orders. */
  volume(name: string, medium: string, o: { steps?: number; unit?: number; pool?: number; order?: number } = {}): void {
    this.make(name, volumeFS(medium, o.steps ?? 28, o.unit ?? 1), o.pool ?? 3, o.order ?? 10);
  },
  /** A kind of ground mark. `mark` is its GLSL pattern (see decalFS). */
  decal(name: string, mark: string, o: { pool?: number; order?: number } = {}): void {
    this.make(name, decalFS(mark), o.pool ?? 4, o.order ?? 0);
  },
  /** A kind with a fragment shader of its own. */
  make(name: string, fragmentShader: string, pool: number, order: number): void {
    const k: Kind = { pool: [], next: 0 };
    for (let i = 0; i < pool; i++) {
      const u: FxUniforms = {
        uInv: { value: new Matrix4() }, uAge: { value: 0 }, uLife: { value: 1 }, uSeed: { value: 0 },
        uK: { value: new Vector4() }, uK2: { value: new Vector4() }, uCa: { value: new Vector3(1, 1, 1) }, uCb: { value: new Vector3(1, 1, 1) },
      };
      // rgb: what is already there, dimmed by what this lets through, plus its own light. alpha: what gets through both.
      const m = new ShaderMaterial({
        // (the far faces of the box are what is drawn: they are there to be drawn whether the eye stands outside it or in it)
        uniforms: Object.assign(u as unknown as Record<string, IUniform>, FXU, { tBlue: BLUE }), vertexShader: FX_VS, fragmentShader, depthTest: false, depthWrite: false, transparent: true, side: BackSide,
        blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: SrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: SrcAlphaFactor,
      });
      const mesh = new Mesh(box, m);
      mesh.name = name; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.visible = false; mesh.renderOrder = order;
      fxScene.add(mesh);
      k.pool.push({ mesh, u, age: 0, life: 1, live: false, tick: null });
    }
    this.kinds[name] = k;
  },
  init(): void {
    for (let i = 0; i < FLASH_N; i++) {
      const src = Lights.add(0, -50, 0, 1, 1, 1, 0, 8, 0);
      src.pin = true; src.glow = 0.01;
      this.flashes.push({ src, age: 0, life: 1, i: 0, rise: 0, pow: 2, live: false, tick: null });
    }
    for (let i = 0; i < FLARE_N; i++) {
      const uCol = { value: new Vector3(1, 1, 1) }, uK = { value: new Vector4() };
      const mesh = new Mesh(card, new ShaderMaterial({
        uniforms: { uCol, uK }, vertexShader: FLARE_VS, fragmentShader: FLARE_FS, depthTest: false, depthWrite: false, transparent: true,
        blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: SrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: SrcAlphaFactor,
      }));
      mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 40; mesh.quaternion.copy(camera.quaternion);
      fxScene.add(mesh);
      this.flares.push({ mesh, uCol, uK, age: 0, life: 1, live: false });
    }
  },
  /** Draw every kind once, so its shader is built during the loading screen and not at the first cast. */
  warm(): void {
    for (const n in this.kinds) for (const f of this.kinds[n].pool) { f.mesh.visible = true; this.place(f, camera.position.x, -400, camera.position.z, 0, 1, 1, 1); }
    renderer.setRenderTarget(Post.rt.fx); renderer.render(fxScene, camera); renderer.setRenderTarget(null);
    for (const n in this.kinds) for (const f of this.kinds[n].pool) f.mesh.visible = false;
  },
  /** Put an effect's box in the world: centre, yaw, and half its size along its own x, y, z. */
  place(fx: Fx, x: number, y: number, z: number, yaw: number, hx: number, hy: number, hz: number): Fx {
    const m = fx.mesh.matrix.compose(_p.set(x, y, z), _q.setFromAxisAngle(_up, yaw), _s.set(hx, hy, hz));
    fx.mesh.matrixWorld.copy(m); fx.u.uInv.value.copy(m).invert();
    return fx;
  },
  /**
   * Put an effect's box along a line from a to b (any direction: a beam out of the sky, a bolt): its own z runs from a
   * to b, hx and hy are half its size across. Its y is kept as near to world up as the line allows.
   */
  span(fx: Fx, ax: number, ay: number, az: number, bx: number, by: number, bz: number, hx: number, hy: number): Fx {
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz) || 1e-4;
    _z.set(dx / len, dy / len, dz / len);
    _x.crossVectors(Math.abs(_z.y) > 0.999 ? _fwd : _up, _z).normalize(); _y.crossVectors(_z, _x);
    const m = fx.mesh.matrix.makeBasis(_x, _y, _z).scale(_s.set(hx, hy, len / 2)).setPosition((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    fx.mesh.matrixWorld.copy(m); fx.u.uInv.value.copy(m).invert();
    return fx;
  },
  /** Start an effect of a kind. The caller sets its uniforms and `tick`. The oldest of a kind gives way to the newest. */
  spawn(name: string, x: number, y: number, z: number, yaw: number, hx: number, hy: number, hz: number, life: number): Fx {
    const k = this.kinds[name];
    if (!k) throw new Error('unknown effect: ' + name);
    let fx = k.pool.find((f) => !f.live);
    if (!fx) { fx = k.pool[k.next]; k.next = (k.next + 1) % k.pool.length; }
    if (!fx.live) this.live.push(fx);
    fx.live = true; fx.age = 0; fx.life = life; fx.tick = null; fx.mesh.visible = true;
    fx.u.uAge.value = 0; fx.u.uLife.value = life; fx.u.uSeed.value = R(100); fx.u.uK.value.set(0, 0, 0, 0); fx.u.uK2.value.set(0, 0, 0, 0);
    return this.place(fx, x, y, z, yaw, hx, hy, hz);
  },
  kill(fx: Fx): void { fx.age = fx.life; },
  /**
   * A light that flares and dies: `i` at its height, reached after `rise` seconds, gone after `life`; `pow` shapes the
   * fall (1 straight, 2 quick at first). `glow` is how far it shows in the air. Returns it, so it can be moved.
   */
  flash(x: number, y: number, z: number, r: number, g: number, b: number, i: number, range: number, life: number, o: { rise?: number; pow?: number; glow?: number } = {}): Flash {
    let f = this.flashes.find((q) => !q.live);
    if (!f) { f = this.flashes[0]; for (const q of this.flashes) if (q.src.i < f.src.i) f = q; }
    const s = f.src;
    s.x = x; s.y = y; s.z = z; s.r = r; s.g = g; s.b = b; s.range = range; s.glow = o.glow ?? Math.min(range * 0.45, 4); s.i = 0;
    f.age = 0; f.life = life; f.i = i; f.rise = o.rise ?? 0; f.pow = o.pow ?? 2; f.live = true; f.tick = null;
    return f;
  },
  /**
   * The flare of a blow landing at (x, y, z): `size` metres across, gone in `life` seconds. Its long streak lies along
   * (tx, tz) on the ground, the way the edge was travelling.
   */
  flare(x: number, y: number, z: number, size: number, r: number, g: number, b: number, life: number, tx = 1, tz = 0, k = 1): void {
    const f = this.flares[this.flareAt]; this.flareAt = (this.flareAt + 1) % FLARE_N;
    f.mesh.position.set(x, y, z); f.mesh.scale.setScalar(size * 0.5); f.mesh.visible = true;
    // (its streak lies the way the edge went, as the eye sees that way)
    f.uCol.value.set(r, g, b); f.uK.value.set(0, R(1), Math.atan2(tx * CAM.up.x + tz * CAM.up.z, tx * CAM.right.x + tz * CAM.right.z), k);
    f.age = 0; f.life = life; f.live = true;
  },
  /** Heat over a spot for a while: the air above it wavers (the resolve pass's haze, which the town's fires also use). */
  haze(x: number, y: number, z: number, r: number, s: number, life: number): void {
    const h: Haze = { x, y, z, r, s };
    Post.hazes.unshift(h); this.hazes.push({ h, age: 0, life, s });
  },
  /** A blow to the camera, toward (dx, dz). */
  punch(dx: number, dz: number, v: number): void { PUNCH.hit(dx, dz, v); },

  update(dt: number): void {
    const L = this.live;
    for (let i = L.length - 1; i >= 0; i--) {
      const f = L[i];
      f.age += dt;
      if (f.age >= f.life) { f.live = false; f.mesh.visible = false; f.tick = null; L[i] = L[L.length - 1]; L.pop(); continue; }
      f.u.uAge.value = f.age;
      if (f.tick) f.tick(f, dt);
    }
    for (const f of this.flashes) {
      if (!f.live) continue;
      f.age += dt;
      if (f.age >= f.life) { f.live = false; f.src.i = 0; f.src.glow = 0.01; f.tick = null; continue; }
      f.src.i = f.i * (f.rise > 0 ? clamp(f.age / f.rise, 0, 1) : 1) * Math.pow(1 - f.age / f.life, f.pow);
      if (f.tick) f.tick(f, dt);
    }
    for (const f of this.flares) {
      if (!f.live) continue;
      f.age += dt;
      if (f.age >= f.life) { f.live = false; f.mesh.visible = false; continue; }
      f.uK.value.x = f.age / f.life; f.mesh.quaternion.copy(camera.quaternion);
    }
    for (let i = this.hazes.length - 1; i >= 0; i--) {
      const z = this.hazes[i];
      z.age += dt; z.h.s = z.s * Math.max(0, 1 - z.age / z.life);
      if (z.age >= z.life) { Post.hazes.splice(Post.hazes.indexOf(z.h), 1); this.hazes.splice(i, 1); }
    }
  },
};
