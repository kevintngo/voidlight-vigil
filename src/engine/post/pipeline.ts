// Renderer, render targets and the frame.
import {
  BufferAttribute, BufferGeometry, DataTexture, DepthTexture, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, Mesh, NearestFilter, NoToneMapping,
  OrthographicCamera, PCFShadowMap, RedFormat, RepeatWrapping, RGBAFormat, Scene, ShaderChunk, ShaderMaterial, UnsignedByteType, UnsignedIntType, Vector3, WebGLRenderer, WebGLRenderTarget,
  type IUniform,
} from 'three';
import { HAND, LITE } from '../../core/device';
import { clamp, lerp } from '../../core/math';
import { Lights } from '../lights';
import { LENS, uPx, uRes, uViewH } from '../uniforms';
import { CAM, VIEW, camera, worldToScreen } from '../view';
import {
  AOU, AO_FS, BLURU, BLUR_FS, CAMU, DOFINU, DOFIN_FS, DOFU, DOF_FS, FXU, GRADEU, GRADE_FS, HAZE_N, OUTU, OUT_FS, PASS_VS, PYRU, PYR_DOWN_FS, PYR_UP_FS, RESOLVE_FS, RESU, SKYU, SKY_FS, SKY_VS,
  SOFT_BACK, SSRU, SSR_FS, STREAKU, STREAK_FS, VOLU, VOL_FS,
} from './shaders';

// A lamp out of reach of a pixel lights nothing there: skip its shading rather than multiply it by zero.
ShaderChunk.lights_fragment_begin = ShaderChunk.lights_fragment_begin.replaceAll('RE_Direct( directLight,', 'if ( directLight.visible ) RE_Direct( directLight,');

export const scene = new Scene();
/** The effects layer: drawn after the scene, into its own target (see FXU). */
export const fxScene = new Scene();
/** The rain: drawn last, into its own target, and laid over the picture after the lens has blurred it (a drop draws its own blur). */
export const rainScene = new Scene();
export let renderer: WebGLRenderer;

/** A heat-haze source: world position, radius, strength. */
export interface Haze { x: number; y: number; z: number; r: number; s: number }

const fsGeom = new BufferGeometry();
fsGeom.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
fsGeom.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
const fsScene = new Scene(), fsCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
const fsMesh = new Mesh(fsGeom, undefined as unknown as ShaderMaterial);
fsMesh.frustumCulled = false;
fsScene.add(fsMesh);
const fsMat = (frag: string, uniforms: Record<string, IUniform>): ShaderMaterial =>
  new ShaderMaterial({ vertexShader: PASS_VS, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });

const matAO = fsMat(AO_FS, AOU), matBlur = fsMat(BLUR_FS, BLURU), matSSR = fsMat(SSR_FS, SSRU), matVol = fsMat(VOL_FS, VOLU), matResolve = fsMat(RESOLVE_FS, RESU);
const matDown = fsMat(PYR_DOWN_FS, PYRU), matUp = fsMat(PYR_UP_FS, PYRU), matGrade = fsMat(GRADE_FS, GRADEU), matOut = fsMat(OUT_FS, OUTU);
const matDofIn = fsMat(DOFIN_FS, DOFINU), matDof = fsMat(DOF_FS, DOFU), matStreak = fsMat(STREAK_FS, STREAKU);

// the storm behind everything: one triangle at the far plane, drawn with the scene
const skyQuad = new Mesh(fsGeom, new ShaderMaterial({ uniforms: SKYU, depthWrite: false, vertexShader: SKY_VS, fragmentShader: SKY_FS }));
skyQuad.frustumCulled = false;
skyQuad.renderOrder = -999;
scene.add(skyQuad);

function rt(w: number, h: number, hdr: boolean, o: { depth?: boolean; samples?: number; count?: number } = {}): WebGLRenderTarget {
  const t = new WebGLRenderTarget(w, h, {
    type: hdr ? HalfFloatType : UnsignedByteType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter,
    depthBuffer: !!o.depth, stencilBuffer: false, generateMipmaps: false, colorSpace: LinearSRGBColorSpace, samples: o.samples ?? 0, count: o.count ?? 1,
  });
  if (o.depth) { t.depthTexture = new DepthTexture(w, h, UnsignedIntType); t.depthTexture.minFilter = t.depthTexture.magFilter = NearestFilter; }
  return t;
}

/**
 * Falling rain as a far sheet of it looks: thin bright threads of different lengths, tiling both ways. Drawn once.
 */
function streakTexture(): DataTexture {
  const S = 512, a = new Float32Array(S * S);
  let seed = 7;
  const rnd = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 3400; i++) {
    const x = Math.floor(rnd() * S), y0 = Math.floor(rnd() * S), len = 10 + Math.floor(rnd() * rnd() * 90), b = 0.25 + 0.75 * rnd() * rnd();
    for (let k = 0; k < len; k++) {
      // each thread is brightest at its head and thins away behind
      const y = (y0 + k) % S, v = b * Math.sin((Math.PI * (k + 0.5)) / len) * (0.55 + (0.45 * k) / len);
      a[y * S + x] = Math.max(a[y * S + x], v);
      a[y * S + ((x + 1) % S)] = Math.max(a[y * S + ((x + 1) % S)], v * 0.28); a[y * S + ((x + S - 1) % S)] = Math.max(a[y * S + ((x + S - 1) % S)], v * 0.28);
    }
  }
  const d = new Uint8Array(S * S);
  for (let i = 0; i < S * S; i++) d[i] = Math.min(255, Math.round(a[i] * 255));
  const t = new DataTexture(d, S, S, RedFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

// quality ladder: `mp` is how many million pixels the scene is rendered at, the rest are sample counts and sizes
const QLEVELS = LITE ? [
  { mp: 0.5, ao: 4, ssr: 8, vol: 10, dof: 24, shadow: 1024, msaa: 2 },
  { mp: 0.8, ao: 6, ssr: 10, vol: 12, dof: 32, shadow: 2048, msaa: 2 },
  { mp: 1.1, ao: 6, ssr: 12, vol: 14, dof: 32, shadow: 2048, msaa: 2 },
  { mp: 1.7, ao: 8, ssr: 16, vol: 16, dof: 40, shadow: 2048, msaa: 4 },
] : [
  { mp: 1.1, ao: 6, ssr: 12, vol: 12, dof: 28, shadow: 2048, msaa: 2 },
  { mp: 1.7, ao: 8, ssr: 16, vol: 14, dof: 36, shadow: 4096, msaa: 4 },
  { mp: 2.5, ao: 10, ssr: 20, vol: 16, dof: 44, shadow: 4096, msaa: 4 },
  { mp: 3.4, ao: 12, ssr: 24, vol: 18, dof: 56, shadow: 4096, msaa: 4 },
  { mp: 4.8, ao: 12, ssr: 26, vol: 22, dof: 64, shadow: 4096, msaa: 4 },
];
const PYR_N = 6;
// A phone or a tablet (no hover, a finger for a pointer) starts lower on the ladder and climbs if it has the frames to
// spare, where a desk starts in the middle; and its screen is drawn at twice its points at most, however dense it is.
const SMALL = Math.min(screen.width, screen.height) < 700;
const START = LITE ? (SMALL ? 1 : 2) : !HAND ? 2 : SMALL ? 0 : 1;
const DPR_MAX = HAND ? 2 : 3;
/** level: rung of the ladder. late: share of recent frames that missed their beat. */
export const Q = { level: START, late: 0, lowT: 0, highT: 0, cool: 2, wait: 90, blockLevel: 99, blockUntil: 0, lastRaise: -99, lock: false, slower: false };

const _v = new Vector3();

export const Post = {
  canvas: null as unknown as HTMLCanvasElement,
  rt: {} as Record<string, WebGLRenderTarget>,
  down: [] as WebGLRenderTarget[],
  up: [] as WebGLRenderTarget[],
  /** how far off the eye is focused */
  focusZ: 6,
  hazes: [] as Haze[],
  /** run at the head of every frame, before the scene is drawn (the rain draws its map of where it can fall here) */
  before: [] as Array<() => void>,

  init(canvas: HTMLCanvasElement): boolean {
    this.canvas = canvas;
    try {
      renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    } catch { return false; }
    if (!renderer.capabilities.isWebGL2) return false;
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = LinearSRGBColorSpace;     // the grade pass does its own tonemap and gamma
    renderer.toneMapping = NoToneMapping;
    // what is solid is drawn nearest first, whatever it is made of: a pixel hidden behind something already drawn costs
    // nothing, and every pixel here is dear (the ground, which lies under everything, goes last: its renderOrder)
    renderer.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.setClearColor(0x000000, 1);
    renderer.info.autoReset = false;
    RESU.tStreak.value = streakTexture();
    this.applyQuality();
    return true;
  },
  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_MAX);
    let cw = Math.max(320, window.innerWidth) * dpr, ch = Math.max(200, window.innerHeight) * dpr;
    const cap = Math.min(1, Math.sqrt(8.4e6 / (cw * ch)));
    cw = Math.round(cw * cap); ch = Math.round(ch * cap);
    const L = QLEVELS[Q.level], s = Math.min(1, Math.sqrt((L.mp * 1e6) / (cw * ch)));
    const iw = (VIEW.iw = Math.max(320, Math.round(cw * s))), ih = (VIEW.ih = Math.max(200, Math.round(ch * s)));
    const hw = Math.ceil(iw / 2), hh = Math.ceil(ih / 2);
    VIEW.fit = cw < ch ? 1 + (ch / cw - 1) * 0.55 : 1;
    VIEW.aspect = cw / ch;
    renderer.setSize(cw, ch, false);
    for (const k in this.rt) { this.rt[k].depthTexture?.dispose(); this.rt[k].dispose(); }
    for (const b of this.down) b.dispose();
    for (const b of this.up) b.dispose();
    const R = this.rt;
    // the scene writes two colour buffers: what it looks like (with how much it mirrors in alpha), and its normals
    R.scene = rt(iw, ih, true, { depth: true, samples: L.msaa, count: 2 });
    R.ao0 = rt(hw, hh, false); R.ao = rt(hw, hh, false); R.ssr0 = rt(hw, hh, true); R.ssr = rt(hw, hh, true); R.vol0 = rt(hw, hh, true); R.vol = rt(hw, hh, true);
    R.hdr = rt(iw, ih, true); R.ldr = rt(iw, ih, false); R.fx = rt(iw, ih, true); R.rain = rt(iw, ih, true); R.dof0 = rt(hw, hh, true); R.dof = rt(hw, hh, true);
    this.down = []; this.up = [];
    let bw = iw, bh = ih;
    for (let i = 0; i < PYR_N; i++) { bw = Math.max(4, Math.ceil(bw / 2)); bh = Math.max(4, Math.ceil(bh / 2)); this.down.push(rt(bw, bh, true)); if (i < PYR_N - 1) this.up.push(rt(bw, bh, true)); }
    uRes.value.set(iw, ih);
    CAMU.tDepth.value = R.scene.depthTexture;
    const norm = R.scene.textures[1];
    norm.minFilter = norm.magFilter = NearestFilter;
    AOU.tNorm.value = SSRU.tNorm.value = RESU.tGn.value = norm;
    SSRU.tScene.value = RESU.tScene.value = FXU.tScene.value = R.scene.textures[0]; SSRU.tFx.value = RESU.tFx.value = R.fx.texture; RESU.tAO.value = R.ao.texture; RESU.tSSR.value = R.ssr.texture; RESU.tVol.value = R.vol.texture;
    BLURU.uInPx.value.set(1 / hw, 1 / hh);
    R.streak = rt(this.down[2].width, this.down[2].height, true);
    GRADEU.tColor.value = DOFINU.tColor.value = R.hdr.texture; GRADEU.tD0.value = this.down[0].texture; GRADEU.tD1.value = this.down[1].texture; SOFT_BACK.value = this.down[3].texture; GRADEU.tBloom.value = this.up[0].texture;
    GRADEU.tDof.value = R.dof.texture; GRADEU.tRain.value = R.rain.texture; GRADEU.tStreak.value = R.streak.texture; DOFU.tIn.value = R.dof0.texture; DOFU.uInPx.value.set(1 / hw, 1 / hh);
    STREAKU.tColor.value = this.down[2].texture; STREAKU.uPx.value.set(1 / this.down[2].width, 1 / this.down[2].height);
    OUTU.tColor.value = R.ldr.texture; OUTU.uSrcPx.value.set(1 / iw, 1 / ih);
  },
  applyQuality(): void {
    const L = QLEVELS[Q.level];
    AOU.uN.value = L.ao; SSRU.uSSR.value = L.ssr; VOLU.uVolN.value = L.vol; DOFU.uTaps.value = L.dof;
    Lights.setShadowSize(L.shadow);
  },
  setLevel(n: number): void {
    n = clamp(n, 0, QLEVELS.length - 1);
    if (n === Q.level) return;
    Q.level = n; this.applyQuality(); this.resize();
  },
  /**
   * Keep every frame inside the time it is given. `el`: seconds since the last frame was drawn; `target`: seconds each
   * frame is given; `beat`: the display's refresh interval. Steps down as soon as frames start missing their beat, and
   * tries the next rung only after a long clean run, waiting twice as long each time that try fails.
   */
  tickQuality(el: number, target: number, beat: number): void {
    if (el > 0.25 || document.hidden || Q.lock) return;
    Q.late = lerp(Q.late, el > target + beat * 0.5 ? 1 : 0, 0.04); Q.cool -= el;
    Q.lowT = Q.late > 0.12 ? Q.lowT + el : Math.max(0, Q.lowT - el * 2);
    Q.highT = Q.late < 0.02 ? Q.highT + el : 0;
    if (Q.cool > 0) return;
    const now = performance.now() / 1000;
    if (Q.lowT > 0.8) {
      if (now - Q.lastRaise < 12) { Q.blockLevel = Q.level; Q.blockUntil = now + Q.wait; Q.wait = Math.min(1800, Q.wait * 2); }
      if (Q.level > 0) this.setLevel(Q.level - 1); else Q.slower = true;
      Q.lowT = 0; Q.highT = 0; Q.cool = 2.5; Q.late = 0;
    } else if (Q.highT > 8 && Q.level < QLEVELS.length - 1 && !(Q.level + 1 >= Q.blockLevel && now < Q.blockUntil)) {
      this.setLevel(Q.level + 1); Q.highT = 0; Q.cool = 3; Q.lastRaise = now;
    }
  },
  pass(m: ShaderMaterial, target: WebGLRenderTarget | null): void {
    fsMesh.material = m;
    renderer.setRenderTarget(target);
    renderer.render(fsScene, fsCam);
  },
  render(): void {
    const R = this.rt;
    renderer.info.reset();
    uPx.value = VIEW.ih / (2 * CAM.ty); uViewH.value = CAM.h;
    (CAMU.uTan.value as { set(x: number, y: number): void }).set(CAM.tx, CAM.ty);
    CAMU.uFrustum.value.set(CAM.h * VIEW.aspect, CAM.h);
    for (const f of this.before) f();
    renderer.setRenderTarget(R.scene);
    renderer.clear();
    renderer.render(scene, camera);
    // effects: cleared to "no light, everything shows through", then each one lays its own light and shade over that
    FXU.uFrame.value = (FXU.uFrame.value + 1) % 64;
    renderer.setRenderTarget(R.fx);
    renderer.render(fxScene, camera);
    // half-size passes, each followed by the filter that takes its jitter out
    this.pass(matAO, R.ao0); BLURU.tIn.value = R.ao0.texture; this.pass(matBlur, R.ao);
    this.pass(matSSR, R.ssr0); BLURU.tIn.value = R.ssr0.texture; this.pass(matBlur, R.ssr);
    const sm = Lights.moon.shadow.map;
    VOLU.tShadow.value = sm ? sm.depthTexture : null; VOLU.uShadowOn.value = sm && sm.depthTexture ? 1 : 0; VOLU.uShadowMat.value = Lights.moon.shadow.matrix;
    this.pass(matVol, R.vol0); BLURU.tIn.value = R.vol0.texture; this.pass(matBlur, R.vol);
    const hz = RESU.uHaze.value;
    let hn = 0;
    for (const h of this.hazes) {
      if (hn >= HAZE_N) break;
      worldToScreen(h.x, h.y, h.z, _v);
      if (_v.z < 0.5 || _v.x < -0.2 || _v.x > 1.2 || _v.y < -0.3 || _v.y > 1.1) continue;
      hz[hn++].set(_v.x, _v.y, h.r / (2 * CAM.ty * _v.z), h.s * Math.min(1, 14 / _v.z));
    }
    for (; hn < HAZE_N; hn++) hz[hn].set(0, 0, 0, 0);
    this.pass(matResolve, R.hdr);
    // one pyramid of ever smaller, ever softer copies: its top is the bloom, its first steps are the out-of-focus blur
    const D = this.down, U = this.up;
    for (let i = 0; i < PYR_N; i++) {
      const src = i ? D[i - 1] : R.hdr;
      PYRU.tColor.value = src.texture; PYRU.uPx.value.set(1 / src.width, 1 / src.height); PYRU.uKaris.value = i ? 0 : 1;
      this.pass(matDown, D[i]);
    }
    let low = D[PYR_N - 1];
    for (let i = PYR_N - 2; i >= 0; i--) { PYRU.tColor.value = D[i].texture; PYRU.tLow.value = low.texture; PYRU.uPx.value.set(1 / low.width, 1 / low.height); this.pass(matUp, U[i]); low = U[i]; }
    // what the lens leaves out of focus, and the streak it draws through anything bright
    LENS.uFocus.value = this.focusZ;
    // (a blur drawn large wants more samples than the quality level gives a small one, or it is grain)
    DOFU.uTaps.value = Math.max(QLEVELS[Q.level].dof, LENS.uMaxR.value > 0.019 ? 72 : 0);
    this.pass(matDofIn, R.dof0); this.pass(matDof, R.dof);
    this.pass(matStreak, R.streak);
    renderer.setRenderTarget(R.rain);
    renderer.render(rainScene, camera);
    this.pass(matGrade, R.ldr);
    this.pass(matOut, null);
  },
};
