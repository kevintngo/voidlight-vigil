// The land's memory of what has been done to it. Spells mark the ground (scorched, cracked, frozen, fused, charged)
// and shove what grows on it; the ground and the flora read those marks, and the level's own things listen for them.
//
// The marks are kept in maps laid over the level's square and drawn into from above with brushes: soft discs and
// capsules whose rims are torn by noise, so nothing is ever marked in a clean circle. What cools (heat, frost, a
// strike's charge) is taken down a step at a time by a pass over just the part of the map that holds any; what is
// done to the ground for good (char, breakage and what it threw out, glass, a strike's scar) is simply left. How
// marked ground looks is land-patch.ts.
import {
  AddEquation, BufferAttribute, Camera, CustomBlending, DataTexture, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter,
  LinearMipmapLinearFilter, Mesh, NoBlending, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, RedFormat, ReverseSubtractEquation, RGBAFormat, Scene,
  ShaderMaterial, SrcAlphaFactor, UnsignedByteType, Vector4, WebGLRenderTarget, type IUniform, type Texture,
} from 'three';
import { R, RNG, TAU, angDiff } from '../core/math';
import { OCC_U } from '../engine/contact';
import { FX } from '../engine/particles';
import { renderer } from '../engine/post/pipeline';
import { GLSL_NOISE, uRes, uViewH } from '../engine/uniforms';
import { landPatch } from './land-patch';

export type Biome = 'stone' | 'meadow' | 'cinder' | 'crystal' | 'bone';
/** What each ground gives up when it is struck: grit, damp earth, ash, frost, bone meal. */
const DUST: Record<Biome, readonly [number, number, number]> = { stone: [0.11, 0.107, 0.115], meadow: [0.065, 0.078, 0.058], cinder: [0.125, 0.095, 0.075], crystal: [0.15, 0.165, 0.23], bone: [0.18, 0.16, 0.13] };
export type LandMark = 'burn' | 'heat' | 'frost' | 'shatter' | 'rend' | 'glass' | 'shock' | 'push';
/** Something done to the ground at (x, z) over radius r. `amount` is 0..1 (for a push: its strength, negative inward). */
export interface LandEvent { kind: LandMark; x: number; z: number; r: number; amount: number }

const blank = (): Texture => { const t = new DataTexture(new Uint8Array(4), 1, 1); t.needsUpdate = true; return t; };
/**
 * What a material needs to read the marks. Read them through landAt / land2At / bendAt (LAND_PARS), never from the
 * samplers directly: a ground material has one texture unit to spare, so both mark maps lie side by side in tLand
 * (tLand2 is kept only so that old uniform lists still resolve). tBend: the shove on what grows, world x and z,
 * stored as 0.5 + 0.5 * v. uLandRect: x0, z0, 1 / size, size (until a level says what it covers, a square 160 m
 * across about the origin).
 */
export const LAND_U: { tLand: IUniform<Texture>; tLand2: IUniform<Texture>; tBend: IUniform<Texture>; uLandRect: IUniform<Vector4> } = {
  tLand: { value: blank() }, tLand2: { value: blank() }, tBend: { value: blank() }, uLandRect: { value: new Vector4(-80, -80, 1 / 160, 160) },
};
/** GLSL for any shader (vertex or fragment) that reads the marks at a world position. */
export const LAND_PARS = /* glsl */ `
uniform sampler2D tLand, tLand2, tBend; uniform vec4 uLandRect;
vec2 landUv(vec2 xz){ return (xz - uLandRect.xy)*uLandRect.z; }
/* char, broken, heat, frost: each 0..1 */
vec4 landAt(vec2 xz){ vec2 u = landUv(xz); return texture2D(tLand, vec2(clamp(u.x, 0., 1.)*.5, u.y)); }
/* glass, shock (a strike's charge, which fades), scar (the figure it burns in, which stays), debris */
vec4 land2At(vec2 xz){ vec2 u = landUv(xz); return texture2D(tLand, vec2(clamp(u.x, 0., 1.)*.5 + .5, u.y)); }
/* which way, and how hard, what grows here is being shoved (world x, z; about -1..1) */
vec2 bendAt(vec2 xz){ return texture2D(tBend, landUv(xz)).xy*2. - 1.; }
`;

/** Texels across one mark map (the level's square: 6 to 8 cm each), and across the bend map. */
const N = 2048, BEND_N = 512;
/** Seconds for the hottest ground to go dark, the thickest rime to thaw, a strike's charge to drain. */
const HEAT_S = 8.5, FROST_S = 26, SHOCK_S = 3.2;
/** How fast a shove dies away (per second), and how long after the last one the bend map is still worth a pass. */
const BEND_K = 6, BEND_S = 1.4;
/** Brushes drawn in one call. */
const CAP = 128;

// A brush is sixteen numbers: a(x, z), b(x, z) | radius, softness, raggedness, seed | what it adds to each channel |
// which map (0 or 1), shape (0 disc or capsule, 1 a strike's figure), how many lobes its rim has, how fine its tatter.
const BRUSH_VS = /* glsl */ `
attribute vec4 aA, aR, aW, aK; uniform vec4 uLandRect; uniform vec2 uHalf; varying vec2 vW; varying vec4 vA, vR, vWt, vK;
void main(){
  vec2 ax = aA.zw - aA.xy; float len = length(ax); ax = len > 1e-4 ? ax/len : vec2(1., 0.);
  vW = (aA.xy + aA.zw)*.5 + ax*position.x*(len*.5 + aR.x) + vec2(-ax.y, ax.x)*position.y*aR.x;
  vA = aA; vR = aR; vWt = aW; vK = aK;
  vec2 uv = (vW - uLandRect.xy)*uLandRect.z;
  gl_Position = vec4((uv.x*uHalf.x + aK.x*uHalf.y)*2. - 1., uv.y*2. - 1., 0., 1.);
}`;
// The outermost texels of each map are never written, so that reading past the edge of the level finds nothing.
const BRUSH_FS = /* glsl */ `
uniform vec4 uLandRect; uniform sampler2D tFig; varying vec2 vW; varying vec4 vA, vR, vWt, vK;
${GLSL_NOISE}
void main(){
  vec2 uv = (vW - uLandRect.xy)*uLandRect.z; if (min(uv.x, uv.y) < .0015 || max(uv.x, uv.y) > .9985) discard;
  vec2 pa = vW - vA.xy, ba = vA.zw - vA.xy; float bl = dot(ba, ba), h = bl > 1e-6 ? clamp(dot(pa, ba)/bl, 0., 1.) : 0.;
  vec2 dv = pa - ba*h; float d = length(dv), r = vR.x, v;
  if (vK.y > .5){
    float c = cos(vR.w*6.2832), s = sin(vR.w*6.2832), t = d/r;
    v = (texture2D(tFig, mat2(c, s, -s, c)*dv/r*.5 + .5).r*vR.y + vR.z*(1. - t)*(1. - t))*smoothstep(1., .86, t);
  } else {
    // the rim wanders with direction (and along a fissure's length), and is tattered finer than that
    vec2 dir = d > 1e-4 ? dv/d : vec2(1., 0.);
    float lob = fn(dir*vK.z + vec2(h*sqrt(bl)*.45, 0.) + vR.w*17.), tat = ffbm(vW*vK.w + vR.w*31.);
    v = 1. - smoothstep(1. - vR.y, 1., d/max(r*(1. - vR.z*(.62*lob + .38*tat)), 1e-4));
  }
  gl_FragColor = vWt*v;
}`;
// A shove: (radial, swirl, how firmly it replaces what was there) ride in the channel weights.
const PUSH_FS = /* glsl */ `
uniform vec4 uLandRect; varying vec2 vW; varying vec4 vA, vR, vWt, vK;
void main(){
  vec2 uv = (vW - uLandRect.xy)*uLandRect.z; if (min(uv.x, uv.y) < .006 || max(uv.x, uv.y) > .994) discard;
  vec2 dv = vW - vA.xy; float d = length(dv), t = d/vR.x; if (t >= 1.) discard;
  vec2 dir = d > 1e-4 ? dv/d : vec2(0.);
  vec2 v = (dir*vWt.x + vec2(dir.y, -dir.x)*vWt.y)*smoothstep(0., .18, t)*(1. - .35*t);
  gl_FragColor = vec4(.5 + .5*clamp(v, -1., 1.), .5, smoothstep(1., .55, t)*vWt.z);
}`;
const FILL_VS = 'uniform vec4 uRect; void main(){ gl_Position = vec4(mix(uRect.xy, uRect.zw, position.xy + .5), 0., 1.); }';
const FILL_FS = 'uniform vec4 uCol; void main(){ gl_FragColor = uCol; }';

/** A pass over part of a target: `rect` in clip space, `col` what it writes (or takes away, or blends toward). */
interface Fill { scene: Scene; rect: Vector4; col: Vector4 }
/** A queue of brushes and what draws them. */
interface Brush { scene: Scene; geom: InstancedBufferGeometry; attrs: InstancedBufferAttribute[]; pend: number[] }
/** Something that cools: how many of a byte's 255 steps it loses a second, and the part of the map it may be in. */
interface Fade { rate: number; life: number; acc: number; ttl: number; x0: number; z0: number; x1: number; z1: number; half: number; ch: number }

const cam = new Camera();
const subtract = { blending: CustomBlending, blendEquation: ReverseSubtractEquation, blendSrc: OneFactor, blendDst: OneFactor, blendEquationAlpha: ReverseSubtractEquation, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor } as const;
const add = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor } as const;
const over = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor } as const;
const uHalfMarks = { value: [0.5, 0.5] }, uHalfBend = { value: [1, 0] }, uFig = { value: null as Texture | null };

function brush(fragmentShader: string, blend: object, uHalf: IUniform): Brush {
  const geom = new InstancedBufferGeometry();
  geom.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  const attrs = ['aA', 'aR', 'aW', 'aK'].map((name) => { const a = new InstancedBufferAttribute(new Float32Array(CAP * 4), 4); geom.setAttribute(name, a); return a; });
  const mesh = new Mesh(geom, new ShaderMaterial({ uniforms: { uLandRect: LAND_U.uLandRect, uHalf, tFig: uFig }, vertexShader: BRUSH_VS, fragmentShader, depthTest: false, depthWrite: false, transparent: true, ...blend }));
  mesh.frustumCulled = false;
  const scene = new Scene(); scene.add(mesh);
  return { scene, geom, attrs, pend: [] };
}
function fill(blend: object): Fill {
  const rect = new Vector4(-1, -1, 1, 1), col = new Vector4();
  const mesh = new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({ uniforms: { uRect: { value: rect }, uCol: { value: col } }, vertexShader: FILL_VS, fragmentShader: FILL_FS, depthTest: false, depthWrite: false, transparent: true, ...blend }));
  mesh.frustumCulled = false;
  const scene = new Scene(); scene.add(mesh);
  return { scene, rect, col };
}
const fade = (seconds: number, half: number, ch: number): Fade => ({ rate: 255 / seconds, life: seconds + 0.4, acc: 0, ttl: 0, x0: 0, z0: 0, x1: 0, z1: 0, half, ch });

/**
 * The figure lightning burns into what it strikes: channels that leave the strike, wander, fork and thin. Each is
 * drawn as a ridge that falls away to either side, so that the ground shader can cut a line of any fineness out of it
 * however coarsely the map holds it.
 */
function figure(): DataTexture {
  const S = 128, g = new Float32Array(S * S), rng = new RNG(7719), mid = S / 2;
  const dab = (x: number, y: number, w: number, peak: number): void => {
    const r = w + 1.7;
    for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(S - 1, Math.ceil(y + r)); j++) for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(S - 1, Math.ceil(x + r)); i++) {
      const v = peak * Math.min(1, Math.max(0, 1.25 * (1 - Math.hypot(i + 0.5 - x, j + 0.5 - y) / r)));
      if (v > g[j * S + i]) g[j * S + i] = v;
    }
  };
  const walk = (x: number, y: number, a: number, w: number, len: number, gen: number): void => {
    while (len > 0) {
      // a channel keeps heading out from the strike, but never straight
      a += rng.range(-0.5, 0.5) + angDiff(a, Math.atan2(y - mid, x - mid)) * 0.1;
      x += Math.cos(a) * 1.1; y += Math.sin(a) * 1.1; len -= 1.1; w = Math.max(0.2, w - 0.014);
      if (Math.hypot(x - mid, y - mid) > mid - 4) return;
      dab(x, y, w, 0.62 + 0.38 * Math.min(1, w / 1.5));
      if (gen < 3 && rng.chance(gen === 0 ? 0.095 : 0.07)) walk(x, y, a + rng.sign() * rng.range(0.5, 1.15), w * 0.62, len * rng.range(0.35, 0.7), gen + 1);
    }
  };
  for (let i = 0; i < 6; i++) walk(mid, mid, (i / 6) * TAU + rng.range(-0.35, 0.35), 1.8, mid * rng.range(0.7, 1), 0);
  dab(mid, mid, 3.4, 1);
  const px = new Uint8Array(S * S);
  for (let i = 0; i < px.length; i++) px[i] = Math.round(g[i] * 255);
  const t = new DataTexture(px, S, S, RedFormat, UnsignedByteType);
  t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

let marks: WebGLRenderTarget | null = null, bend: WebGLRenderTarget | null = null;
let stamps: Brush, erasers: Brush, shoves: Brush, lower: Fill, ease: Fill, wipe: Fill;
const cooling = { heat: fade(HEAT_S, 0, 2), frost: fade(FROST_S, 0, 3), shock: fade(SHOCK_S, 1, 1) };
let bendTtl = 0;
const uLandPx = { value: 0.015 };

const listeners: Array<(e: LandEvent) => void> = [];
const tell = (kind: LandMark, x: number, z: number, r: number, amount: number): void => { const e = { kind, x, z, r, amount }; for (const fn of listeners) fn(e); };
let biomes: (x: number, z: number) => Biome = () => 'stone';

function draw(scene: Scene, target: WebGLRenderTarget): void {
  const was = renderer.getRenderTarget(), clear = renderer.autoClear;
  renderer.autoClear = false; renderer.setRenderTarget(target); renderer.render(scene, cam);
  renderer.setRenderTarget(was); renderer.autoClear = clear;
}
function flush(b: Brush, target: WebGLRenderTarget): void {
  for (let at = 0; at < b.pend.length; at += CAP * 16) {
    const n = Math.min(CAP, (b.pend.length - at) / 16);
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) for (let c = 0; c < 4; c++) (b.attrs[k].array as Float32Array)[i * 4 + c] = b.pend[at + i * 16 + k * 4 + c];
    for (const a of b.attrs) a.needsUpdate = true;
    b.geom.instanceCount = n;
    draw(b.scene, target);
  }
  b.pend.length = 0;
}
/** Queue a brush on a mark map. `w`: what it adds to the map's four channels at its heart. */
function stamp(b: Brush, half: number, ax: number, az: number, bx: number, bz: number, r: number, soft: number, ragged: number, w: readonly [number, number, number, number], lobes = 2.4, tatter = 1.7, shape = 0, seed = R()): void {
  b.pend.push(ax, az, bx, bz, r, soft, ragged, seed, w[0], w[1], w[2], w[3], half, shape, lobes, tatter);
}
/** Note that a fading channel now holds something inside this box (so only that part of the map is cooled). */
function warm(f: Fade, x0: number, z0: number, x1: number, z1: number): void {
  if (f.ttl <= 0) { f.x0 = x0; f.z0 = z0; f.x1 = x1; f.z1 = z1; f.acc = 0; } else { f.x0 = Math.min(f.x0, x0); f.z0 = Math.min(f.z0, z0); f.x1 = Math.max(f.x1, x1); f.z1 = Math.max(f.z1, z1); }
  f.ttl = f.life;
}
function clearMaps(): void {
  stamps.pend.length = erasers.pend.length = shoves.pend.length = 0;
  cooling.heat.ttl = cooling.frost.ttl = cooling.shock.ttl = 0; bendTtl = 0;
  wipe.rect.set(-1, -1, 1, 1);
  wipe.col.set(0, 0, 0, 0); draw(wipe.scene, marks!);
  wipe.col.set(0.5, 0.5, 0.5, 1); draw(wipe.scene, bend!);
}
// the brushes themselves, shared by the calls below and by the unannounced ones Rubble makes
function heatAt(x: number, z: number, r: number, amount: number): void {
  stamp(stamps, 0, x, z, x, z, r, 0.85, 0.3, [0, 0, amount, 0]);
  stamp(erasers, 0, x, z, x, z, r * 0.9, 0.6, 0.3, [0, 0, 0, amount]);      // heat melts rime
  warm(cooling.heat, x - r, z - r, x + r, z + r);
}
function rendAt(ax: number, az: number, bx: number, bz: number, width: number, depth: number, heat: number): void {
  const r = width * 0.56, x0 = Math.min(ax, bx) - r, z0 = Math.min(az, bz) - r, x1 = Math.max(ax, bx) + r, z1 = Math.max(az, bz) + r;
  // broken widely and shallowly, then deeply along the spine, where the ground drops into the rift
  stamp(stamps, 0, ax, az, bx, bz, r, 0.9, 0.5, [0, 0.55 * depth, 0, 0], 3.2, 1.3);
  stamp(stamps, 0, ax, az, bx, bz, r * 0.5, 0.75, 0.55, [0, 0.6 * depth, 0, 0], 3.2, 2.1);
  stamp(stamps, 1, ax, az, bx, bz, r * 1.7, 0.85, 0.7, [0, 0, 0, 0.7 * depth], 6, 2.6);
  if (heat > 0) {
    stamp(stamps, 0, ax, az, bx, bz, r * 0.62, 0.8, 0.45, [0.25 * heat, 0, heat, 0], 3.2, 1.9);
    stamp(erasers, 0, ax, az, bx, bz, r * 0.7, 0.6, 0.3, [0, 0, 0, heat]);
    warm(cooling.heat, x0, z0, x1, z1);
  }
}

export const Land = {
  /** Once, after the renderer exists. */
  init(): void {
    if (marks) return;
    const opts = { format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false } as const;
    marks = new WebGLRenderTarget(N * 2, N, { ...opts, type: UnsignedByteType });
    bend = new WebGLRenderTarget(BEND_N, BEND_N, { ...opts, type: HalfFloatType });
    uFig.value = figure();
    stamps = brush(BRUSH_FS, add, uHalfMarks); erasers = brush(BRUSH_FS, subtract, uHalfMarks); shoves = brush(PUSH_FS, over, uHalfBend);
    lower = fill(subtract); ease = fill(over); wipe = fill({ blending: NoBlending });
    clearMaps();
    LAND_U.tLand.value = LAND_U.tLand2.value = marks.texture; LAND_U.tBend.value = bend.texture;
  },
  /** The square of the world the marks cover (a level calls this as it is built), and what the ground is there. */
  cover(x0: number, z0: number, size: number, biomeAt?: (x: number, z: number) => Biome): void {
    LAND_U.uLandRect.value.set(x0, z0, 1 / size, size);
    biomes = biomeAt ?? (() => 'stone'); listeners.length = 0;
    FX.tintAt = (x, z) => DUST[biomes(x, z)];
    if (marks) clearMaps();
  },
  /** Take every mark off the ground (the listeners stay). */
  reset(): void { if (marks) clearMaps(); },
  /** What the ground is made of at a spot: spells take their colour from it. */
  biome(x: number, z: number): Biome { return biomes(x, z); },
  /** Scorch: the ground chars (and stays charred), what grows there burns, and `heat` of it glows until it cools. */
  burn(x: number, z: number, r: number, amount = 1, heat = 1): void {
    stamp(stamps, 0, x, z, x, z, r, 0.55, 0.4, [amount, 0, 0, 0]);
    tell('burn', x, z, r, amount);
    if (heat > 0) { heatAt(x, z, r * 0.9, heat); tell('heat', x, z, r, heat); }
  },
  /** Heat alone: a glow in the ground that cools over some seconds. */
  heat(x: number, z: number, r: number, amount = 1): void { heatAt(x, z, r, amount); tell('heat', x, z, r, amount); },
  /** Rime over the ground and what grows on it; it thaws slowly. */
  frost(x: number, z: number, r: number, amount = 1): void {
    stamp(stamps, 0, x, z, x, z, r, 0.5, 0.32, [0, 0, 0, amount]);
    stamp(erasers, 0, x, z, x, z, r * 0.9, 0.6, 0.3, [0, 0, amount, 0]);    // and rime quenches what was glowing
    warm(cooling.frost, x - r, z - r, x + r, z + r);
    tell('frost', x, z, r, amount);
  },
  /** Break the ground: cracked plates, deepest at the centre. Stays. */
  shatter(x: number, z: number, r: number, depth = 1): void {
    // a wide field of cracks that deepens steadily to the middle, where the plates drop
    stamp(stamps, 0, x, z, x, z, r * 1.08, 0.45, 0.36, [0, 0.55 * depth, 0, 0], 3.6, 1.2);
    stamp(stamps, 0, x, z, x, z, r * 0.72, 1, 0.4, [0, 0.45 * depth, 0, 0], 3.6, 1.6);
    // and what it threw out lies round it in rays
    stamp(stamps, 1, x, z, x, z, r * 1.55, 0.85, 0.72, [0, 0, 0, 0.85 * depth], 7, 2.6);
    tell('shatter', x, z, r, depth);
  },
  /** A fissure from a to b, `width` across; `heat` fills it with something molten that cools. Stays. */
  rend(ax: number, az: number, bx: number, bz: number, width: number, depth = 1, heat = 0): void {
    rendAt(ax, az, bx, bz, width, depth, heat);
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / Math.max(width, 0.5)));
    for (let i = 0; i <= n; i++) { const u = i / n; tell('rend', ax + (bx - ax) * u, az + (bz - az) * u, width, depth); if (heat > 0) tell('heat', ax + (bx - ax) * u, az + (bz - az) * u, width, heat); }
  },
  /** A fissure nobody is told of: the bed a slab of rubble lifts out of (the spell that raised it has made its own marks). */
  scar(ax: number, az: number, bx: number, bz: number, width: number, depth = 1, heat = 0): void { rendAt(ax, az, bx, bz, width, depth, heat); },
  /** Fuse the ground to dark glass. Stays. */
  glass(x: number, z: number, r: number, amount = 1): void {
    stamp(stamps, 1, x, z, x, z, r, 0.4, 0.34, [amount, 0, 0, 0], 2.8, 1.5);
    tell('glass', x, z, r, amount);
  },
  /** A lightning strike's figure burnt into the ground, glowing at first. */
  shock(x: number, z: number, r: number, amount = 1): void {
    // the charge (with a bloom of it round the strike) drains away; the figure it travelled stays, burnt in
    const turn = R();
    stamp(stamps, 1, x, z, x, z, r, amount, 0.3 * amount, [0, 1, 0, 0], 0, 0, 1, turn);
    stamp(stamps, 1, x, z, x, z, r, amount, 0, [0, 0, 1, 0], 0, 0, 1, turn);
    stamp(stamps, 0, x, z, x, z, r * 0.2, 0.9, 0.3, [0.7 * amount, 0, 0.5 * amount, 0]);
    warm(cooling.shock, x - r, z - r, x + r, z + r); warm(cooling.heat, x - r * 0.2, z - r * 0.2, x + r * 0.2, z + r * 0.2);
    tell('shock', x, z, r, amount);
  },
  /** Shove what grows and what lies loose: `radial` > 0 outward, < 0 inward; `swirl` turns it (counter-clockwise from above). Fades in under a second. */
  push(x: number, z: number, r: number, radial: number, swirl = 0): void {
    shoves.pend.push(x, z, x, z, r, 0, 0, 0, radial, swirl, 1, 0, 0, 0, 0, 0);
    bendTtl = BEND_S;
    tell('push', x, z, r, radial);
  },
  /** Hear of every mark made (the level's reactive things). Cleared when a level is built. */
  on(fn: (e: LandEvent) => void): void { listeners.push(fn); },
  update(dt: number): void {
    if (!marks || !bend) return;
    uLandPx.value = uViewH.value / Math.max(1, uRes.value.y);
    if (stamps.pend.length) flush(stamps, marks);
    if (erasers.pend.length) flush(erasers, marks);
    // cooling: whole steps of a byte, taken off only the box that holds anything
    const R4 = LAND_U.uLandRect.value;
    for (const f of [cooling.heat, cooling.frost, cooling.shock]) {
      if (f.ttl <= 0) continue;
      f.ttl -= dt; f.acc += f.rate * dt;
      const steps = Math.floor(f.acc); if (steps < 1) continue;
      f.acc -= steps;
      const u0 = Math.max(0, (f.x0 - R4.x) * R4.z), u1 = Math.min(1, (f.x1 - R4.x) * R4.z), v0 = Math.max(0, (f.z0 - R4.y) * R4.z), v1 = Math.min(1, (f.z1 - R4.y) * R4.z);
      if (u1 <= u0 || v1 <= v0) continue;
      lower.rect.set(u0 + f.half - 1, v0 * 2 - 1, u1 + f.half - 1, v1 * 2 - 1);
      lower.col.set(0, 0, 0, 0).setComponent(f.ch, steps / 255);
      draw(lower.scene, marks);
    }
    // the shove on what grows eases back to nothing
    if (shoves.pend.length || bendTtl > 0) {
      bendTtl -= dt;
      if (bendTtl > 0) { ease.col.set(0.5, 0.5, 0.5, 1 - Math.exp(-BEND_K * dt)); draw(ease.scene, bend); } else { wipe.rect.set(-1, -1, 1, 1); wipe.col.set(0.5, 0.5, 0.5, 1); draw(wipe.scene, bend); }
      if (shoves.pend.length) { flush(shoves, bend); bendTtl = Math.max(bendTtl, BEND_S); }
    }
  },
  /** Ground materials take this patch to show the marks. It needs one free texture unit, and goes on after the ground's own patch. */
  patch: landPatch(LAND_PARS, { ...LAND_U, ...OCC_U, uLandPx }),
};
