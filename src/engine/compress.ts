// Model textures, held on the graphics card in its own block formats.
//
// A model's pictures arrive as WebP and would be held as plain RGBA: four bytes a texel, some 190 MB for one model with
// 4096-texel pictures. Every desktop graphics card can hold a texture in blocks of 4 x 4 texels instead, one byte a
// texel (BC7 for colour, BC5 for normals): a quarter of that, and it draws from them as fast.
//
// The blocks are worked out here, as each model loads, on the card itself. A picture is put up once as it is (three.js
// does that, and makes its smaller copies, exactly as it did when the picture was drawn from directly); a pass over
// it then writes every block as four whole numbers, 128 bits, into a target a quarter the size each way; what is read
// back from that is handed to three.js as a compressed texture, and the plain one is let go. The download stays WebP:
// files of ready-made blocks would be several times its size for the same picture.
//
// Colour is BC7 in its sixth mode only: two ends of a line through the block's colours, eight bits a channel, and
// sixteen steps between them for each texel. Normals are BC5, x and y each as its own eight steps between the block's
// least and greatest: three.js rebuilds z (USE_PACKED_NORMALMAP).
import {
  BufferAttribute, BufferGeometry, Camera, CompressedTexture, GLSL3, Mesh, NearestFilter, NoBlending, NoColorSpace, RED_GREEN_RGTC2_Format, RGBAFormat, RGBAIntegerFormat,
  RGBA_BPTC_Format, RawShaderMaterial, SRGBColorSpace, Scene, TangentSpaceNormalMap, UnsignedByteType, UnsignedIntType, WebGLRenderTarget,
  type Mapping, type MeshStandardMaterial, type Texture, type WebGLRenderer,
} from 'three';

/**
 * What a picture holds: `color` is seen as it is (base colour, what glows); `data` is roughness in green and metalness
 * in blue, its red not read; `normal` is a tangent-space normal map.
 */
export type TexKind = 'color' | 'data' | 'normal';

const VS = /* glsl */ `in vec3 position; void main(){ gl_Position = vec4(position.xy, 0., 1.); }`;
const SRGB = /* glsl */ `vec3 toSrgb(vec3 c){ return mix(c*12.92, 1.055*pow(max(c, vec3(0.)), vec3(.41666667)) - .055, step(vec3(.0031308), c)); }`;
/**
 * One fragment is one block: the sixteen texels under it are read (as the bytes they were, colour brought back from
 * linear light), and the block that best stands for them is written out as four 32-bit words, lowest first.
 */
const FS = /* glsl */ `precision highp float; precision highp int;
uniform highp sampler2D tSrc; uniform int uLod, uKind, uSrgb; uniform ivec2 uOrg;
layout(location = 0) out highp uvec4 oBlk;
${SRGB}
/* how far along from one end to the other each of BC7's sixteen steps stands, in 64ths */
const float WT[16] = float[16](0., 4., 9., 13., 17., 21., 26., 30., 34., 38., 43., 47., 51., 55., 60., 64.);
/* BC4, one channel: its greatest and least, and for each texel which of the eight steps between them (0 the greatest, 1 the least, 2 to 7 the six between) */
uvec2 bc4(vec3 c[16], int ch){
  float hi = 0., lo = 255.;
  for (int k = 0; k < 16; k++){ hi = max(hi, c[k][ch]); lo = min(lo, c[k][ch]); }
  uint w0 = uint(hi) | (uint(lo) << 8), w1 = 0u;
  if (hi > lo){ float inv = 7./(hi - lo);
    for (int k = 0; k < 16; k++){ int L = int((hi - c[k][ch])*inv + .5), bp = 16 + 3*k; uint ix = uint(L == 0 ? 0 : L == 7 ? 1 : L + 1);
      if (bp < 32){ w0 |= ix << bp; if (bp > 29) w1 |= ix >> (32 - bp); } else w1 |= ix << (bp - 32); } }
  return uvec2(w0, w1);
}
/*
 * An end of the line as BC7's sixth mode can hold it: seven bits a channel and one more bit that all its channels share,
 * so every channel of it is odd or every one even. Whichever lies nearer is taken (black stays black: a picture of what
 * glows is mostly that). The block's opacity shares the bit: 255 or 254, and nothing here is seen through.
 */
vec3 snap(vec3 e, out uint p){
  vec3 o = clamp(floor(e*.5), 0., 127.)*2. + 1., v = clamp(floor(e*.5 + .5), 0., 127.)*2., a = o - e, b = v - e;
  if (dot(b, b) < dot(a, a)){ p = 0u; return v; }
  p = 1u; return o;
}
void main(){
  ivec2 sz = textureSize(tSrc, uLod), b = (ivec2(gl_FragCoord.xy) - uOrg)*4;
  vec3 c[16];
  for (int k = 0; k < 16; k++){ vec3 t = texelFetch(tSrc, min(b + ivec2(k & 3, k >> 2), sz - 1), uLod).rgb; if (uSrgb == 1) t = toSrgb(t);
    c[k] = floor(clamp(t, 0., 1.)*255. + .5); if (uKind == 1) c[k].r = 0.; }
  if (uKind == 2){ oBlk = uvec4(bc4(c, 0), bc4(c, 1)); return; }
  // the line the block's colours lie along: through their mean, the way they vary most
  vec3 mean = vec3(0.); for (int k = 0; k < 16; k++) mean += c[k]; mean *= .0625;
  float xx = 0., xy = 0., xz = 0., yy = 0., yz = 0., zz = 0.;
  for (int k = 0; k < 16; k++){ vec3 d = c[k] - mean; xx += d.x*d.x; xy += d.x*d.y; xz += d.x*d.z; yy += d.y*d.y; yz += d.y*d.z; zz += d.z*d.z; }
  vec3 v = xx >= yy && xx >= zz ? vec3(xx, xy, xz) : yy >= zz ? vec3(xy, yy, yz) : vec3(xz, yz, zz);
  for (int i = 0; i < 6; i++){ v = vec3(xx*v.x + xy*v.y + xz*v.z, xy*v.x + yy*v.y + yz*v.z, xz*v.x + yz*v.y + zz*v.z); float l = length(v); v = l > 1e-6 ? v/l : vec3(.57735); }
  float lo = 1e9, hi = -1e9;
  for (int k = 0; k < 16; k++){ float t = dot(c[k] - mean, v); lo = min(lo, t); hi = max(hi, t); }
  uint p0, p1; vec3 e0 = snap(mean + v*lo, p0), e1 = snap(mean + v*hi, p1);
  // each texel takes the step nearest it; the ends are then moved to where those steps fit the texels best, and the steps are taken again
  int ix[16];
  for (int r = 0; r < 3; r++){
    vec3 d = e1 - e0; float dd = dot(d, d), inv = dd > 0. ? 64./dd : 0.;
    for (int k = 0; k < 16; k++){ float sw = clamp(dot(c[k] - e0, d)*inv, 0., 64.); int i = int(sw*.234375 + .5);
      if (i < 15 && abs(WT[i + 1] - sw) < abs(WT[i] - sw)) i++; else if (i > 0 && abs(WT[i - 1] - sw) < abs(WT[i] - sw)) i--;
      ix[k] = i; }
    if (r == 2) break;
    float aa = 0., ab = 0., bb = 0.; vec3 ac = vec3(0.), bc = vec3(0.);
    for (int k = 0; k < 16; k++){ float w = WT[ix[k]]*.015625, a = 1. - w; aa += a*a; ab += a*w; bb += w*w; ac += a*c[k]; bc += w*c[k]; }
    float det = aa*bb - ab*ab; if (det < 1e-4) break;
    e0 = snap((bb*ac - ab*bc)/det, p0); e1 = snap((aa*bc - ab*ac)/det, p1);
  }
  // (the first texel's step is written a bit short: its top bit must be 0, so if it is not the line is turned end for end)
  if (ix[0] > 7){ vec3 t = e0; e0 = e1; e1 = t; uint p = p0; p0 = p1; p1 = p; for (int k = 0; k < 16; k++) ix[k] = 15 - ix[k]; }
  uvec3 q0 = uvec3(e0) >> 1, q1 = uvec3(e1) >> 1;
  uint w0 = 0x40u | (q0.r << 7) | (q1.r << 14) | (q0.g << 21) | ((q1.g & 15u) << 28);
  uint w1 = (q1.g >> 4) | (q0.b << 3) | (q1.b << 10) | (127u << 17) | (127u << 24) | (p0 << 31);
  uint w2 = p1 | (uint(ix[0]) << 1), w3 = 0u;
  for (int k = 1; k < 8; k++) w2 |= uint(ix[k]) << (4*k);
  for (int k = 8; k < 16; k++) w3 |= uint(ix[k]) << (4*k - 32);
  oBlk = uvec4(w0, w1, w2, w3);
}`;

interface Rig { scene: Scene; cam: Camera; mesh: Mesh; mat: RawShaderMaterial; org: Int32Array }
let rig: Rig | null = null;
const targets = new Map<string, WebGLRenderTarget>();
let idle: ReturnType<typeof setTimeout> | null = null;
/** What is read back comes by way of a buffer on the card: a quarter of the wait of reading the target straight into the page. */
let pack: { gl: WebGL2RenderingContext; buf: WebGLBuffer; size: number } | null = null;
/** The target now bound, its lowest `w` x `h` blocks, into `into`. */
function readBlocks(gl: WebGL2RenderingContext, w: number, h: number, into: Uint32Array): void {
  if (pack && pack.gl !== gl) { pack.gl.deleteBuffer(pack.buf); pack = null; }
  pack ??= { gl, buf: gl.createBuffer(), size: 0 };
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack.buf);
  if (pack.size < into.byteLength) { gl.bufferData(gl.PIXEL_PACK_BUFFER, into.byteLength, gl.STREAM_READ); pack.size = into.byteLength; }
  gl.readPixels(0, 0, w, h, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0);
  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, into);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
}

function pass(fs: string, uniforms: RawShaderMaterial['uniforms']): RawShaderMaterial {
  return new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, blending: NoBlending });
}
function getRig(): Rig {
  if (rig) return rig;
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const org = new Int32Array(2);
  const mat = pass(FS, { tSrc: { value: null }, uLod: { value: 0 }, uKind: { value: 0 }, uSrgb: { value: 0 }, uOrg: { value: org } });
  const mesh = new Mesh(g, mat); mesh.frustumCulled = false;
  const scene = new Scene(); scene.add(mesh);
  return (rig = { scene, cam: new Camera(), mesh, mat, org });
}
/** A target of whole numbers, four to a block; kept by size while models are loading, and let go a few seconds after the last. */
function target(w: number, h: number, bytes = false): WebGLRenderTarget {
  const key = `${w}x${h}${bytes ? 'b' : ''}`;
  let t = targets.get(key);
  if (!t) {
    t = bytes
      ? new WebGLRenderTarget(w, h, { format: RGBAFormat, type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false })
      : new WebGLRenderTarget(w, h, { format: RGBAIntegerFormat, type: UnsignedIntType, internalFormat: 'RGBA32UI', minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
    targets.set(key, t);
  }
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => { for (const x of targets.values()) x.dispose(); targets.clear(); if (pack) { pack.gl.deleteBuffer(pack.buf); pack = null; } idle = null; }, 5000);
  return t;
}
const pow2 = (n: number): boolean => n > 0 && (n & (n - 1)) === 0;

/** development: ?blocks=0 keeps every picture plain, to set the two side by side */
const PLAIN = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).get('blocks') === '0';
/** Whether this graphics card takes the block formats used here (BC7 and BC5). Every desktop one does; a phone's does not. */
export function canCompress(renderer: WebGLRenderer): boolean {
  return !PLAIN && renderer.capabilities.isWebGL2 !== false && renderer.extensions.has('EXT_texture_compression_bptc') && renderer.extensions.has('EXT_texture_compression_rgtc');
}

/** `tex` in blocks, with all its smaller copies, or null where that cannot be made of it. `tex` itself is left as it was. */
function encode(renderer: WebGLRenderer, tex: Texture, kind: TexKind): CompressedTexture | null {
  const im = tex.image as { width?: number; height?: number } | null;
  const W = im?.width ?? 0, H = im?.height ?? 0;
  if (!canCompress(renderer) || (tex as { isCompressedTexture?: boolean }).isCompressedTexture || tex.flipY || !pow2(W) || !pow2(H) || W < 4 || H < 4) return null;
  // (its smaller copies are read here too: it must have them)
  if (!tex.generateMipmaps || tex.version === 0) { tex.generateMipmaps = true; tex.needsUpdate = true; }
  const srgb = kind === 'color' && tex.colorSpace === SRGBColorSpace;
  const levels = Math.floor(Math.log2(Math.max(W, H))) + 1;
  const bw = (l: number): number => Math.max(1, (Math.max(1, W >> l) + 3) >> 2), bh = (l: number): number => Math.max(1, (Math.max(1, H >> l) + 3) >> 2);
  const R = getRig(), u = R.mat.uniforms, gl = renderer.getContext() as WebGL2RenderingContext;
  const prev = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel(), auto = renderer.autoClear;
  renderer.autoClear = false;
  u.tSrc.value = tex; u.uKind.value = kind === 'color' ? 0 : kind === 'data' ? 1 : 2; u.uSrgb.value = srgb ? 1 : 0;
  const draw = (t: WebGLRenderTarget, l: number, y: number): void => {
    t.viewport.set(0, y, bw(l), bh(l)); t.scissor.set(0, y, bw(l), bh(l)); t.scissorTest = true;
    R.org[0] = 0; R.org[1] = y; u.uLod.value = l;
    renderer.setRenderTarget(t); renderer.render(R.scene, R.cam);
  };
  const mips: Array<{ data: Uint8Array; width: number; height: number }> = [];
  // the picture at its full size: one target, read back whole
  const w0 = bw(0), h0 = bh(0), ta = target(w0, h0), a = new Uint32Array(w0 * h0 * 4);
  draw(ta, 0, 0);
  readBlocks(gl, w0, h0, a);
  mips.push({ data: new Uint8Array(a.buffer), width: W, height: H });
  // its smaller copies: one above another in a second target, read back together
  if (levels > 1) {
    const w1 = bw(1); let rows = 0; const at: number[] = [];
    for (let l = 1; l < levels; l++) { at[l] = rows; rows += bh(l); }
    const tb = target(w1, rows), b = new Uint32Array(w1 * rows * 4);
    for (let l = 1; l < levels; l++) draw(tb, l, at[l]);
    readBlocks(gl, w1, rows, b);
    const all = new Uint8Array(b.buffer);
    for (let l = 1; l < levels; l++) {
      const w = bw(l), h = bh(l), data = new Uint8Array(w * h * 16);
      for (let y = 0; y < h; y++) { const o = ((at[l] + y) * w1) * 16; data.set(all.subarray(o, o + w * 16), y * w * 16); }
      mips.push({ data, width: Math.max(1, W >> l), height: Math.max(1, H >> l) });
    }
  }
  u.tSrc.value = null;
  renderer.setRenderTarget(prev, face, mip); renderer.autoClear = auto;
  const out = new CompressedTexture(mips as unknown as CompressedTexture['mipmaps'], W, H, kind === 'normal' ? RED_GREEN_RGTC2_Format : RGBA_BPTC_Format, UnsignedByteType,
    tex.mapping as Mapping, tex.wrapS, tex.wrapT, tex.magFilter, tex.minFilter, tex.anisotropy, srgb ? SRGBColorSpace : NoColorSpace);
  out.name = tex.name; out.channel = tex.channel; out.userData = tex.userData;
  out.offset.copy(tex.offset); out.repeat.copy(tex.repeat); out.center.copy(tex.center); out.rotation = tex.rotation; out.matrixAutoUpdate = tex.matrixAutoUpdate; out.matrix.copy(tex.matrix);
  out.needsUpdate = true;
  return out;
}

const made = new WeakMap<Texture, Texture>();
/**
 * `tex` held in blocks: a new texture to use in its place, with the same wrapping, filtering and smaller copies. The
 * plain one is let go, and its picture with it (so is the new one's own copy of its blocks, once the card has them:
 * it is not to be sent up a second time). Where it cannot be done (a card without the formats, a picture that is not
 * a power of two across, one that is flipped) `tex` comes back as it was. Asked twice for the same texture, it gives
 * the same answer: a model's roughness and metalness are one picture.
 */
export function compress(renderer: WebGLRenderer, tex: Texture, kind: TexKind): Texture {
  const had = made.get(tex);
  if (had) return had;
  const out = encode(renderer, tex, kind);
  if (!out) { made.set(tex, tex); return tex; }
  out.onUpdate = () => { for (const m of out.mipmaps as unknown as Array<{ data: Uint8Array | null }>) m.data = null; out.onUpdate = null as unknown as Texture['onUpdate']; };
  made.set(tex, out); made.set(out, out);
  const im = tex.image as Partial<ImageBitmap> | null;
  tex.dispose(); im?.close?.();
  // sent up now, while the model loads, and not in the first frame it is seen in: nothing of it is then kept here
  renderer.initTexture(out);
  return out;
}

/**
 * A model's material, each of its pictures held in blocks where it can be: base colour, normals, roughness and
 * metalness (one picture), what glows. Their filtering is to be settled first: the blocks take it as it stands. Called
 * again for the same material, or for another that wears the same pictures, it changes nothing.
 */
export function compressMaps(renderer: WebGLRenderer, m: MeshStandardMaterial): void {
  if (!canCompress(renderer)) return;
  // (the blocks made here hold no opacity: a base colour that is seen through, or cut out, stays as it is)
  if (m.map && !m.transparent && !m.alphaTest && !m.alphaMap) m.map = compress(renderer, m.map, 'color');
  if (m.normalMap && m.normalMapType === TangentSpaceNormalMap) m.normalMap = compress(renderer, m.normalMap, 'normal');
  // (where a model shades its own crevices, that is the red of the roughness picture: then all three channels are kept)
  const kind: TexKind = m.aoMap ? 'color' : 'data';
  if (m.roughnessMap) m.roughnessMap = compress(renderer, m.roughnessMap, kind);
  if (m.metalnessMap) m.metalnessMap = compress(renderer, m.metalnessMap, kind);
  if (m.aoMap) m.aoMap = compress(renderer, m.aoMap, 'color');
  if (m.emissiveMap) m.emissiveMap = compress(renderer, m.emissiveMap, 'color');
}

// ------------------------------------------------------------------ development: how true the blocks are to the picture
const SHOW_FS = /* glsl */ `precision highp float; precision highp int;
uniform highp sampler2D tSrc; uniform int uLod, uSrgb; layout(location = 0) out highp vec4 o;
${SRGB}
void main(){ vec4 t = texelFetch(tSrc, ivec2(gl_FragCoord.xy), uLod); if (uSrgb == 1) t.rgb = toSrgb(t.rgb); o = t; }`;
let show: RawShaderMaterial | null = null;
/** A texture's texels at one of its sizes, as bytes (colour as it is seen, not in linear light). */
function texels(renderer: WebGLRenderer, tex: Texture, level: number, srgb: boolean): Uint8Array {
  const im = tex.image as { width: number; height: number }, w = Math.max(1, im.width >> level), h = Math.max(1, im.height >> level);
  const R = getRig(), t = target(w, h, true), gl = renderer.getContext() as WebGL2RenderingContext;
  show ??= pass(SHOW_FS, { tSrc: { value: null }, uLod: { value: 0 }, uSrgb: { value: 0 } });
  const prev = renderer.getRenderTarget(), auto = renderer.autoClear, was = R.mesh.material;
  renderer.autoClear = false; R.mesh.material = show;
  show.uniforms.tSrc.value = tex; show.uniforms.uLod.value = level; show.uniforms.uSrgb.value = srgb ? 1 : 0;
  t.viewport.set(0, 0, w, h); t.scissorTest = false;
  renderer.setRenderTarget(t); renderer.render(R.scene, R.cam);
  const out = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
  show.uniforms.tSrc.value = null; R.mesh.material = was;
  renderer.setRenderTarget(prev); renderer.autoClear = auto;
  return out;
}
export interface Fidelity {
  /** signal to noise, dB: over red, green and blue for colour, green and blue for data, red and green for normals */
  psnr: number;
  /**
   * normals only: how far the normal read from the blocks (z rebuilt) stands from the picture's own, degrees: on the
   * whole, for all but one texel in a thousand, and at worst (the worst are texels no face is painted from, where the
   * picture holds no true normal)
   */
  mean?: number; most?: number; worst?: number;
  /** how long the blocks took to make and read back, ms */
  ms: number;
  /** the compressed texture (the caller's to dispose of) */
  out: Texture;
}
/**
 * Development only (the game does not call it): `tex` made into blocks, and how the blocks read back at mip `level`
 * compare with the picture at that level. `tex` is left alive.
 */
export function fidelity(renderer: WebGLRenderer, tex: Texture, kind: TexKind, level = 0): Fidelity | null {
  renderer.getContext().finish();
  const t0 = performance.now(), out = encode(renderer, tex, kind), ms = performance.now() - t0;
  if (!out) return null;
  const srgb = kind === 'color' && tex.colorSpace === SRGBColorSpace;
  const a = texels(renderer, tex, level, srgb), b = texels(renderer, out, level, srgb), n = a.length / 4;
  const ch = kind === 'color' ? [0, 1, 2] : kind === 'data' ? [1, 2] : [0, 1];
  let se = 0, sum = 0, worst = 0; const hist = new Uint32Array(18001);
  for (let i = 0; i < n; i++) {
    for (const c of ch) { const d = a[i * 4 + c] - b[i * 4 + c]; se += d * d; }
    if (kind === 'normal') {
      let x = a[i * 4] / 127.5 - 1, y = a[i * 4 + 1] / 127.5 - 1, z = a[i * 4 + 2] / 127.5 - 1; const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
      const p = b[i * 4] / 127.5 - 1, q = b[i * 4 + 1] / 127.5 - 1, r = Math.sqrt(Math.max(0, 1 - p * p - q * q)), m = Math.hypot(p, q, r) || 1;
      const ang = (Math.acos(Math.min(1, (x * p + y * q + z * r) / m)) * 180) / Math.PI;
      sum += ang; if (ang > worst) worst = ang; hist[Math.min(18000, Math.round(ang * 100))]++;
    }
  }
  const mse = se / (n * ch.length), psnr = mse > 0 ? 10 * Math.log10((255 * 255) / mse) : 99;
  let most = 0; for (let k = 0, seen = 0; k < hist.length; k++) { seen += hist[k]; if (seen >= n * 0.999) { most = k / 100; break; } }
  return kind === 'normal' ? { psnr, mean: sum / n, most, worst, ms, out } : { psnr, ms, out };
}
