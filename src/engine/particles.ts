// GPU particles and world emitters, ported from Voidlight Depths (05_fx.js). Particles are simulated in the vertex
// shader from a birth record; the CPU only writes new ones. New emitter kinds give the town its air: falling
// blossom, moths at the lamps, spray under the falls.
import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Points, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import { dist2, R, RS, TAU } from '../core/math';
import { additive, softBlend } from './materials';
import { scene } from './post/pipeline';
import { uPx, uRes, uTime } from './uniforms';

// aX = (the ground it skips on, or below -500 for none; how far it cools as it dies). uStreak: seconds of its flight one frame
// shows, so that what flies fast is drawn as the streak the eye would see.
const PART_VS = /* glsl */ `attribute vec3 aVel; attribute vec4 aT; attribute vec4 aC; attribute vec2 aX; uniform float uTime, uPx, uStreak, uSoft; uniform vec2 uRes, uGrow; uniform vec3 uLamp; uniform vec4 uLampAt; varying vec2 vDep;
varying vec4 vCol; varying vec4 vLine;
vec3 partAt(float age){
  vec3 p;
  if (aX.x > -500.){
    // a spark: it falls, strikes the ground, skips twice and lies there
    float g = max(aC.a, .01), vy = aVel.y, t0 = (vy + sqrt(vy*vy + 2.*g*max(position.y - aX.x, 0.)))/g;
    if (age < t0){ p = position + aVel*age; p.y -= g*age*age*.5; return p; }
    float a1 = age - t0, v1 = (g*t0 - vy)*.36, t1 = 2.*v1/g; vec2 vh = aVel.xz*.62;
    p = vec3(position.x + aVel.x*t0, aX.x, position.z + aVel.z*t0);
    if (a1 < t1){ p.xz += vh*a1; p.y += v1*a1 - g*a1*a1*.5; return p; }
    float a2 = min(a1 - t1, 2.*v1*.36/g); p.xz += vh*t1 + vh*.6*a2; p.y += v1*.36*a2 - g*a2*a2*.5; return p;
  }
  float dr = aT.w, tt = dr > .001 ? (1. - exp(-dr*age))/dr : age;
  p = position + aVel*tt; p.y -= aC.a*age*age*.5;
  p.xz += sin(vec2(age*3.1 + position.x*7., age*2.7 + position.z*5.))*.07*age;
  return p;
}
void main(){ float age = uTime - aT.x; float k = age/aT.y;
  if (age < 0. || k >= 1.){ gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.; vCol = vec4(0.); vLine = vec4(0.); return; }
  vec4 head = projectionMatrix*viewMatrix*vec4(partAt(age), 1.), tail = projectionMatrix*viewMatrix*vec4(partAt(max(age - uStreak, 0.)), 1.);
  vec2 d = (head.xy/head.w - tail.xy/tail.w)*uRes*.5; float len = min(length(d), 160.)*step(.0001, uStreak), w = clamp(aT.z*uPx/max(head.w, .2)*(uGrow.x + uGrow.y*k), 1., 380.);
  gl_Position = mix(head, tail, .5); gl_PointSize = w + len;
  vLine = vec4(len > .5 ? d/length(d) : vec2(1., 0.), len, w);
  // a spark's second number is how far it cools toward red; a puff's is how thin it hangs (0 a solid billow, .8 a haze)
  vec3 at = partAt(age), lamp = uLampAt.xyz - at;
  // A sprite faces the camera, and the ground would cut every puff near it off along a level line. So a puff is given
  // the depth of a sheet lying level at its own height (a little above it): what stands in front still hides it, and
  // the ground it hangs over never does.
  vec3 fw = normalize(vec3(-viewMatrix[0][2], 0., -viewMatrix[2][2])); vec4 c0 = projectionMatrix*viewMatrix*vec4(at + vec3(0., .3, 0.), 1.), c1 = projectionMatrix*viewMatrix*vec4(at + vec3(0., .3, 0.) + fw, 1.);
  vDep = vec2(c0.z/c0.w*.5 + .5, (c1.z/c1.w - c0.z/c0.w)/max(c1.y/c1.w - c0.y/c0.w, 1e-4)*gl_PointSize/uRes.y);
  vCol = uSoft > .5
    ? vec4(aC.rgb*(1. + uLamp*uLampAt.w/(1. + dot(lamp, lamp)*.55)), smoothstep(0., .1, k)*(1. - k)*(1. - k*.5)*(1. - aX.y))
    : vec4(aC.rgb*mix(vec3(1.), vec3(1., .3, .05), aX.y*smoothstep(.08, .8, k))*pow(w/(w + len), .3), smoothstep(0., .08, k)*(1. - k*k)); }`;
// the sprite is as long as the streak; inside it, the streak is a capsule along the way it flew
const PART_LINE = /* glsl */ `varying vec4 vCol; varying vec4 vLine; varying vec2 vDep;
float partD(){ vec2 q = (gl_PointCoord - .5)*vec2(1., -1.)*(vLine.z + vLine.w); float al = dot(q, vLine.xy), ac = dot(q, vec2(-vLine.y, vLine.x));
  // thinner and fainter toward where it was: a head with a tail, not a dash
  float back = clamp(.5 - al/max(vLine.z, 1e-3), 0., 1.)*step(.5, vLine.z);
  return length(vec2(max(abs(al) - vLine.z*.5, 0.), ac))/(vLine.w*(1. - .55*back)) + .22*back; }`;

/** The one light that smoke and dust answer (the hero's blade): where it is and how strong (w), and its colour. */
export const LAMP = { at: { value: new Vector4(0, -100, 0, 0) }, col: { value: new Color(1, 0.6, 0.3) } };

export class GPUParticles {
  private head = 0;
  private dirty = false;
  private aP: Float32Array; private aV: Float32Array; private aT: Float32Array; private aC: Float32Array; private aX: Float32Array;
  private attrs: BufferAttribute[];
  points: Points;
  constructor(private cap: number, soft: boolean) {
    const g = new BufferGeometry();
    this.aP = new Float32Array(cap * 3); this.aV = new Float32Array(cap * 3); this.aT = new Float32Array(cap * 4); this.aC = new Float32Array(cap * 4); this.aX = new Float32Array(cap * 2);
    for (let i = 0; i < cap; i++) { this.aT[i * 4] = -1000; this.aT[i * 4 + 1] = 1; this.aX[i * 2] = -1000; }
    this.attrs = [new BufferAttribute(this.aP, 3), new BufferAttribute(this.aV, 3), new BufferAttribute(this.aT, 4), new BufferAttribute(this.aC, 4), new BufferAttribute(this.aX, 2)];
    for (const a of this.attrs) a.setUsage(DynamicDrawUsage);
    g.setAttribute('position', this.attrs[0]); g.setAttribute('aVel', this.attrs[1]); g.setAttribute('aT', this.attrs[2]); g.setAttribute('aC', this.attrs[3]); g.setAttribute('aX', this.attrs[4]);
    const m = new ShaderMaterial({
      // a spark shrinks as it dies; smoke and dust spread
      uniforms: { uTime, uPx, uRes, uStreak: { value: soft ? 0 : 0.034 }, uGrow: { value: soft ? new Vector2(0.72, 0.85) : new Vector2(1, -0.45) }, uSoft: { value: soft ? 1 : 0 }, uLamp: LAMP.col, uLampAt: LAMP.at }, vertexShader: PART_VS,
      fragmentShader: PART_LINE + (soft
        // no puff is a disc: its edge is eaten and its body mottled, each its own way (its colour is its seed)
        ? `float sh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
          float sn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f); return mix(mix(sh(i), sh(i + vec2(1., 0.)), f.x), mix(sh(i + vec2(0., 1.)), sh(i + 1.), f.x), f.y); }
          void main(){ vec2 q = gl_PointCoord*2.7 + vCol.rg*41.; float w = sn(q)*.6 + sn(q*2.3 + 7.)*.4;
            float big = step(6., vLine.w), d = partD() + (w - .5)*.3*big, a = mix(smoothstep(.5, .12, d), smoothstep(.5, .0, d)*(.55 + .6*w), big)*vCol.a; gl_FragColor = vec4(vCol.rgb*(.8 + .4*w), a*.55); gl_FragDepth = clamp(vDep.x + vDep.y*(.5 - gl_PointCoord.y), 0., 1.); }`
        : 'void main(){ float a = smoothstep(.5, .05, partD())*vCol.a; gl_FragColor = vec4(vCol.rgb*a*.38, 1.); }'),
    });
    if (soft) softBlend(m); else additive(m);
    this.points = new Points(g, m);
    this.points.frustumCulled = false; this.points.renderOrder = soft ? 11 : 12;
    scene.add(this.points);
  }
  /**
   * life in seconds, size in world units, colour HDR, grav pulls down, drag slows. Given a `ground` height it is a spark:
   * no drag, and it skips where it lands. `cool` 0..1: how far its colour falls toward red as it dies.
   */
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, r: number, g: number, b: number, grav = 0, drag = 0, ground = -1000, cool = 0): void {
    const i = this.head; this.head = (i + 1) % this.cap;
    const i3 = i * 3, i4 = i * 4;
    this.aP[i3] = x; this.aP[i3 + 1] = y; this.aP[i3 + 2] = z; this.aV[i3] = vx; this.aV[i3 + 1] = vy; this.aV[i3 + 2] = vz;
    this.aT[i4] = uTime.value; this.aT[i4 + 1] = life; this.aT[i4 + 2] = size; this.aT[i4 + 3] = drag;
    this.aC[i4] = r; this.aC[i4 + 1] = g; this.aC[i4 + 2] = b; this.aC[i4 + 3] = grav; this.aX[i * 2] = ground; this.aX[i * 2 + 1] = cool;
    this.dirty = true;
  }
  flush(): void { if (this.dirty) { for (const a of this.attrs) a.needsUpdate = true; this.dirty = false; } }
}

export type EmitterType = 'ember' | 'drip' | 'mote' | 'moth' | 'spray' | 'rise';
export interface Emitter {
  type: EmitterType; x: number; y: number; z: number; rate: number; r: number; g: number; b: number; acc: number; t: number; off?: boolean;
  /** spread radius (meaning depends on the type) */
  rad: number;
}
/** Thin weather that follows the camera. */
export interface Ambient { rate: number; y0: number; yr: number; vx: number; vy: number; vz: number; j: number; s0: number; s1: number; r: number; g: number; b: number; grav: number }

const STEEL = [11, 7.6, 3.8] as const, DUST = [0.11, 0.107, 0.115] as const;

export const FX = {
  add: null as unknown as GPUParticles,
  soft: null as unknown as GPUParticles,
  motes: null as unknown as Points,
  moteU: { uTime, uPx, uCenter: { value: new Vector3() }, uLPos: { value: new Vector3(0, 3, 0) }, uLCol: { value: new Color(0, 0, 0) }, uAmb: { value: new Color(0.3, 0.4, 0.6) } },
  emitters: [] as Emitter[],
  ambient: null as Ambient | null,
  ambAcc: 0,
  /** the colour of the dust a spot of ground gives up (set by whoever knows the ground: the land) */
  tintAt: null as ((x: number, z: number) => readonly [number, number, number]) | null,
  /** particle budget scale (quality) */
  part: 1,

  init(): void {
    this.add = new GPUParticles(9000, false); this.soft = new GPUParticles(4000, true);
    // dust that only shows where a great light catches it (the lantern in Voidlight; the Loom here)
    const n = 1600, seed = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) seed[i] = Math.random();
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(seed, 3));
    const m = additive(new ShaderMaterial({
      uniforms: this.moteU,
      vertexShader: /* glsl */ `uniform vec3 uCenter, uLPos, uLCol, uAmb; uniform float uTime, uPx; varying vec3 vCol;
        void main(){ vec3 box = vec3(44., 6., 44.); vec3 s = position;
          vec3 p = s*box + vec3(sin(uTime*.21 + s.y*40.)*.5 + uTime*.12*(s.z - .5), 0., cos(uTime*.17 + s.x*30.)*.5 + uTime*.1*(s.x - .5));
          p.xz = mod(p.xz - uCenter.xz + box.xz*.5, box.xz) - box.xz*.5 + uCenter.xz; p.y = mod(s.y*box.y + uTime*(.03 + s.x*.09), box.y) + .12 + uCenter.y;
          float d = length(p - uLPos); float lit = 1./(1. + d*d*.3)*smoothstep(16., 5., d);
          gl_Position = projectionMatrix*viewMatrix*vec4(p, 1.); float sz = (.03 + s.z*.05)*uPx/max(gl_Position.w, .3);
          // (smaller than a pixel, it is drawn as one and dimmed by what it lacks)
          vCol = (uLCol*lit*.05 + uAmb*.012)*min(1., sz*sz); gl_PointSize = clamp(sz, 1., 48.); }`,
      fragmentShader: 'varying vec3 vCol; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vCol*smoothstep(.5, .1, d), 1.); }',
    }));
    this.motes = new Points(g, m);
    this.motes.frustumCulled = false; this.motes.renderOrder = 10;
    scene.add(this.motes);
  },
  n(c: number): number { return Math.max(1, Math.round(c * this.part)); },
  glow(x: number, y: number, z: number, size: number, r: number, g: number, b: number, life = 0.25): void { this.add.spawn(x, y, z, 0, 0, 0, life, size, r, g, b, 0, 0); },
  /**
   * Hot sparks off a blow at (x, y, z): thrown mostly along (dx, dy, dz) at up to `speed` m/s, within `cone` (0 a jet,
   * 1 every way), falling to skip on the ground at `ground`. `k` brightens them; `tint` is what they are sparks of
   * (white-hot steel if left out). They cool as they go.
   */
  sparks(x: number, y: number, z: number, dx: number, dy: number, dz: number, n: number, speed: number, cone: number, ground: number, k = 1, tint: readonly [number, number, number] = STEEL): void {
    n = this.n(n);
    for (let i = 0; i < n; i++) {
      const a = R(TAU), u = RS(1), q = Math.sqrt(1 - u * u), v = speed * (0.25 + 0.75 * R() * R()), b = k * R(0.7, 1.5);
      this.add.spawn(x + RS(0.08), y + RS(0.08), z + RS(0.08), (dx + Math.cos(a) * q * cone) * v, (dy + u * cone + 0.25) * v, (dz + Math.sin(a) * q * cone) * v, R(0.3, 1.15), R(0.028, 0.06), tint[0] * b, tint[1] * b, tint[2] * b, 15, 0, ground, 1);
    }
  },
  /** Standing water thrown up at (x, y, z) by what comes down in it: the spray off the ground, and drops flung out to fall back. `w` as for dust. */
  splash(x: number, y: number, z: number, w = 1): void {
    this.dust(x, y, z, 0.35 * w);
    const q = Math.sqrt(w);
    for (let i = this.n(10 * w); i > 0; i--) {
      const a = R(TAU), v = R(0.6, 2.6) * q, b = R(0.5, 1.2);
      this.add.spawn(x + Math.cos(a) * 0.12 * q, y + 0.05, z + Math.sin(a) * 0.12 * q, Math.cos(a) * v, R(1.4, 3.8) * q, Math.sin(a) * v, R(0.3, 0.6), R(0.02, 0.04), 0.5 * b, 0.62 * b, 0.86 * b, 14, 0.4, y);
    }
  },
  puff(x: number, y: number, z: number, n: number, sh = 0.2, speed = 2.5, size = 0.7, life = 0.6): void {
    n = this.n(n);
    for (let i = 0; i < n; i++) { const a = R(TAU); this.soft.spawn(x, y, z, Math.cos(a) * speed * R(0.4, 1), R(0.2, 0.9), Math.sin(a) * speed * R(0.4, 1), life * R(0.6, 1.2), size * R(0.6, 1.2), sh, sh, sh * 1.1, 0, 3); }
  },
  /**
   * Ground thrown up by something landing on it or driven across it at (x, y, z), the colour of that ground: a low roll
   * that runs out along the ground and stalls, billows that stand and drift after it, and grit flung up to fall back.
   * `w` is the weight of it (0.5 a scuffed heel, 1 a heavy footfall, 2.5 a slam); (dx, dz), if given, the way the
   * blow was going, and most of the dust goes with it.
   */
  dust(x: number, y: number, z: number, w = 1, dx = 0, dz = 0): void {
    const c = this.tintAt ? this.tintAt(x, z) : DUST, q = Math.sqrt(w), dl = Math.hypot(dx, dz), ux = dl > 1e-3 ? dx / dl : 0, uz = dl > 1e-3 ? dz / dl : 0, S = this.soft;
    for (let i = this.n(8 + 12 * w); i > 0; i--) {
      const a = R(TAU), v = R(1.6, 4.6) * q, k = R(0.7, 1.15), bias = dl > 1e-3 ? R(0.5, 2.6) * q : 0;
      S.spawn(x + Math.cos(a) * 0.15 * q, y + R(0.04, 0.16), z + Math.sin(a) * 0.15 * q, Math.cos(a) * v + ux * bias, R(0.05, 0.5), Math.sin(a) * v + uz * bias, R(0.5, 1.1), R(0.3, 0.6) * q, c[0] * k, c[1] * k, c[2] * k, -0.1, 3.6, -1000, R(0.35, 0.6));
    }
    for (let i = this.n(3 + 5 * w); i > 0; i--) {
      const k = R(0.75, 1.2);
      S.spawn(x + RS(0.3) * q, y + R(0.1, 0.4), z + RS(0.3) * q, RS(0.7) + ux * R(0.2, 1.3), R(0.5, 1.5), RS(0.7) + uz * R(0.2, 1.3), R(1, 2.1), R(0.45, 0.85) * q, c[0] * k, c[1] * k, c[2] * k, -0.18, 1.9, -1000, R(0.5, 0.72));
    }
    for (let i = this.n(5 + 9 * w); i > 0; i--) {
      const a = R(TAU), v = R(0.6, 3.4) * q, k = R(0.45, 0.9);
      S.spawn(x + RS(0.12), y + 0.06, z + RS(0.12), Math.cos(a) * v + ux * R(0, 3) * q, R(1.6, 5.2) * q, Math.sin(a) * v + uz * R(0, 3) * q, R(0.45, 0.95), R(0.035, 0.085), c[0] * k, c[1] * k, c[2] * k, 15, 0, y);
    }
  },
  /** The same thrown out all round a great blow: n lots of it r metres out, each rolling away from the middle. */
  dustRing(x: number, y: number, z: number, r: number, n: number, w = 1): void {
    for (let i = 0; i < n; i++) { const a = ((i + R(1)) / n) * TAU, c = Math.cos(a), s = Math.sin(a); this.dust(x + c * r, y, z + s * r, w, c, s); }
  },
  /** Continuous emitter registered by a prop. */
  emitter(type: EmitterType, x: number, y: number, z: number, rate: number, r = 5, g = 1.8, b = 0.4, rad = 1): Emitter {
    const e: Emitter = { type, x, y, z, rate, r, g, b, acc: R(), t: R(3), rad };
    this.emitters.push(e);
    return e;
  },
  update(dt: number, cx: number, cy: number, cz: number): void {
    const A = this.add, S = this.soft, t = uTime.value;
    for (const e of this.emitters) {
      if (e.off || dist2(e.x, e.z, cx, cz) > 34 * 34) continue;
      switch (e.type) {
        // sparks off a fire: most go up a little way and out; one in five is carried high, and cools to red as it goes
        case 'ember': e.acc += e.rate * dt * this.part; while (e.acc > 1) { e.acc--; const hi = R() < 0.2, sp = Math.max(0.12, e.rad * 0.55), k = R(0.5, 1.3);
          A.spawn(e.x + RS(sp), e.y + R(-0.15, 0.1), e.z + RS(sp), RS(0.45), hi ? R(1.6, 3.4) : R(0.5, 1.7), RS(0.45), hi ? R(2.2, 4.2) : R(0.8, 2.2), hi ? R(0.03, 0.055) : R(0.035, 0.085), e.r * k, e.g * k, e.b * k, hi ? -0.7 : -0.4, hi ? 0.35 : 0.6, -1000, 0.85); } break;
        case 'drip': e.t -= dt; if (e.t <= 0) { e.t = R(0.5, 2.5); A.spawn(e.x, e.y, e.z, 0, 0, 0, 0.7, 0.07, e.r, e.g, e.b, 16, 0); } break;
        case 'mote': e.acc += e.rate * dt * this.part; while (e.acc > 1) { e.acc--; A.spawn(e.x + RS(e.rad), e.y + R(1.6), e.z + RS(e.rad), RS(0.15), R(0.1, 0.5), RS(0.15), R(1.5, 3.5), R(0.04, 0.08), e.r, e.g, e.b, 0, 0.3); } break;
        // moths circling a lamp: short-lived points re-drawn along slow orbits
        case 'moth': e.acc += e.rate * dt * this.part; while (e.acc > 1) { e.acc--; const k = Math.floor(R(3)), a = t * (1.1 + k * 0.37) + k * 2.1 + e.x, rr = e.rad * (0.55 + 0.3 * Math.sin(t * 0.7 + k)); A.spawn(e.x + Math.cos(a) * rr, e.y + Math.sin(a * 1.7 + k) * 0.35, e.z + Math.sin(a) * rr, 0, 0, 0, 0.12, 0.05, e.r, e.g, e.b, 0, 0); } break;
        // spray where falling glim strikes
        case 'spray': e.acc += e.rate * dt * this.part; while (e.acc > 1) { e.acc--; const a = R(TAU); if (R() < 0.5) S.spawn(e.x + RS(e.rad), e.y, e.z + RS(e.rad), Math.cos(a) * 0.5, R(0.3, 1), Math.sin(a) * 0.5, R(0.8, 1.6), R(0.5, 1), e.r * 0.03, e.g * 0.03, e.b * 0.03, 0, 1.4); else A.spawn(e.x + RS(e.rad), e.y, e.z + RS(e.rad), Math.cos(a) * R(0.4, 1.4), R(0.8, 2.4), Math.sin(a) * R(0.4, 1.4), R(0.4, 0.9), R(0.04, 0.07), e.r, e.g, e.b, 6, 0.6); } break;
        // slow points rising straight up (threads of the Loom, seep at the Rent)
        case 'rise': e.acc += e.rate * dt * this.part; while (e.acc > 1) { e.acc--; const a = R(TAU), d = Math.sqrt(R()) * e.rad; A.spawn(e.x + Math.cos(a) * d, e.y + R(0.4), e.z + Math.sin(a) * d, RS(0.08), R(0.5, 1.5), RS(0.08), R(1.6, 3.6), R(0.035, 0.075), e.r, e.g, e.b, 0, 0.25); } break;
      }
    }
    const am = this.ambient;
    if (am) {
      this.ambAcc += am.rate * dt * this.part;
      while (this.ambAcc > 1) { this.ambAcc--; const x = cx + RS(22), z = cz + RS(22); A.spawn(x, cy + am.y0 + R(am.yr), z, am.vx + RS(am.j), am.vy + RS(am.j * 0.5), am.vz + RS(am.j), R(2, 4.5), R(am.s0, am.s1), am.r, am.g, am.b, am.grav, 0.2); }
    }
    this.moteU.uCenter.value.set(cx, cy, cz);
    A.flush(); S.flush();
  },
};
