// The Vigil's ground: one skin over the whole mountain, from the snow under the hero's feet out to the far range, kilometres
// off. A stride's mesh along the road, coarser and coarser away from it. Its material is snow before it is
// anything: wind-packed, rippled along the wind, blue where the moon does not reach, and full of crystals that each
// catch the moon for one step of the eye. Where it is too steep for snow to lie it is bare rock; down the middle of
// everything runs the paved road with snow in its joints; and across the upper terrace a tongue of glacier ice.
// How much snow lies where, what stands in it and where a fire has melted it are read from the field (pack.ts).
import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial,
  RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType, Vector4,
  type Group, type IUniform, type Texture,
} from 'three';
import { OCC_PARS, OCC_U } from '../../engine/contact';
import { TEX, patch, type Patch } from '../../engine/materials';
import { STORM } from '../../engine/uniforms';
import { Land } from '../land';
import { LAT, PACK_GLSL, Pack, packU } from './pack';
import { KEY, groundY, hard, iced, inside, padDist, sunk } from './plan';

const LAYERS = ['snow', 'frostslate', 'flagstone', 'glacier'] as const;
const LS = 1024;
const tC: IUniform<DataArrayTexture | null> = { value: null }, tN: IUniform<DataArrayTexture | null> = { value: null };

/** The four tiling sets in two stacked textures: colour with a height in alpha, and normal.xy with roughness and occlusion. */
function pack(aniso: number): void {
  const cv = document.createElement('canvas'); cv.width = cv.height = LS;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const px = (t: Texture): Uint8ClampedArray => { g.clearRect(0, 0, LS, LS); g.drawImage(t.image as CanvasImageSource, 0, 0, LS, LS); return g.getImageData(0, 0, LS, LS).data; };
  const n = LS * LS * 4, C = new Uint8Array(n * LAYERS.length), N = new Uint8Array(n * LAYERS.length);
  LAYERS.forEach((name, li) => {
    const set = TEX[name];
    if (!set) throw new Error('missing tiling set: ' + name);
    const c = px(set.map).slice(), nn = px(set.normalMap).slice(), orm = px(set.orm);
    const h = new Float32Array(LS * LS); let lo = 1e9, hi = -1e9;
    for (let i = 0; i < LS * LS; i++) { const v = orm[i * 4] * 0.7 + (c[i * 4] * 0.3 + c[i * 4 + 1] * 0.5 + c[i * 4 + 2] * 0.2) * 0.3; h[i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
    for (let y = 0; y < LS; y++) for (let x = 0; x < LS; x++) {
      // rows go in bottom first, as a loaded texture's do, so normals keep their sense
      const s = (y * LS + x) * 4, d = li * n + ((LS - 1 - y) * LS + x) * 4;
      C[d] = c[s]; C[d + 1] = c[s + 1]; C[d + 2] = c[s + 2]; C[d + 3] = Math.round(((h[y * LS + x] - lo) / (hi - lo || 1)) * 255);
      N[d] = nn[s]; N[d + 1] = nn[s + 1]; N[d + 2] = orm[s + 1]; N[d + 3] = orm[s];
    }
  });
  const make = (data: Uint8Array, srgb: boolean): DataArrayTexture => {
    const t = new DataArrayTexture(data, LS, LS, LAYERS.length);
    t.format = RGBAFormat; t.type = UnsignedByteType; t.wrapS = t.wrapT = RepeatWrapping; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter;
    t.generateMipmaps = true; t.anisotropy = aniso; if (srgb) t.colorSpace = SRGBColorSpace; t.needsUpdate = true;
    return t;
  };
  tC.value = make(C, true); tN.value = make(N, false);
}

// ------------------------------------------------------------------------------------------------ the far field
// Away from the road the mesh is coarse, and a mountain lit by its mesh alone is a paper one. So the mountain is
// measured once more, finely, into two pictures (one of the two and a half kilometres round the road, one of
// everything out to the far range): which way the ground faces, whether the moon reaches it over the ridges, and how
// deep in a fold it lies. The ground's material reads them wherever it is far from anything made.
const FAR = [{ x: 0, z: -40, s: 1280, n: 1024 }, { x: 0, z: -40, s: 5632, n: 1536 }] as const;
const farU = {
  tVgFa: { value: null as Texture | null }, tVgFb: { value: null as Texture | null },
  uVgFa: { value: new Vector4(FAR[0].x, FAR[0].z, 0.5 / FAR[0].s, 0) }, uVgFb: { value: new Vector4(FAR[1].x, FAR[1].z, 0.5 / FAR[1].s, 0) },
};
const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const REACH = [8, 14, 22, 34, 50, 72, 104, 150, 215, 310, 440, 630, 900, 1280, 1800, 2500];
const RING8 = [[1, 0], [0.7, 0.7], [0, 1], [-0.7, 0.7], [-1, 0], [-0.7, -0.7], [0, -1], [0.7, -0.7]];

function* bakeFar(aniso: number): Generator<number, void> {
  const H = FAR.map((f) => new Float32Array(f.n * f.n));
  const rows = FAR.reduce((a, f) => a + f.n, 0) * 2;
  let done = 0;
  for (let l = FAR.length - 1; l >= 0; l--) {
    const f = FAR[l], h = H[l], st = (2 * f.s) / f.n;
    for (let j = 0; j < f.n; j++) {
      const z = f.z - f.s + (j + 0.5) * st;
      for (let i = 0; i < f.n; i++) h[j * f.n + i] = groundY(f.x - f.s + (i + 0.5) * st, z, st);
      if (++done % 40 === 0) yield done / rows;
    }
  }
  const tap = (l: number, x: number, z: number): number => {
    const f = FAR[l], h = H[l], n = f.n, u = Math.max(0, Math.min(n - 1.001, ((x - f.x + f.s) / (2 * f.s)) * n - 0.5)), v = Math.max(0, Math.min(n - 1.001, ((z - f.z + f.s) / (2 * f.s)) * n - 0.5));
    const i = u | 0, j = v | 0, a = u - i, b = v - j, o = j * n + i;
    return (h[o] * (1 - a) + h[o + 1] * a) * (1 - b) + (h[o + n] * (1 - a) + h[o + n + 1] * a) * b;
  };
  const A = FAR[0], edge = A.s - 6;
  const hAt = (x: number, z: number): number => tap(Math.abs(x - A.x) < edge && Math.abs(z - A.z) < edge ? 0 : 1, x, z);
  const kl = Math.hypot(KEY[0], KEY[2]);
  for (let l = 0; l < FAR.length; l++) {
    const f = FAR[l], h = H[l], n = f.n, st = (2 * f.s) / n, data = new Uint8Array(n * n * 4), bias = 1 + st * 0.5;
    const at = (i: number, j: number): number => h[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))];
    for (let j = 0; j < n; j++) {
      const z = f.z - f.s + (j + 0.5) * st;
      for (let i = 0; i < n; i++) {
        const x = f.x - f.s + (i + 0.5) * st, y = h[j * n + i];
        const hx = (at(i + 1, j) - at(i - 1, j)) / (2 * st), hz = (at(i, j + 1) - at(i, j - 1)) / (2 * st), il = 1 / Math.hypot(hx, 1, hz);
        // does the mountain stand between here and the moon?
        let lit = 1;
        for (const t of REACH) {
          if (t < st * 2.2) continue;
          lit = Math.min(lit, (y + KEY[1] * t + bias - hAt(x + KEY[0] * t, z + KEY[2] * t)) / (t * kl * 0.07));
          if (lit <= 0) break;
        }
        // and how much of the sky a fold of it has lost: by how far its neighbours stand above it, near and far
        let m1 = 0, m2 = 0;
        for (const d of RING8) { m1 += at(Math.round(i + d[0] * 4), Math.round(j + d[1] * 4)); m2 += at(Math.round(i + d[0] * 15), Math.round(j + d[1] * 15)); }
        const ao = 1 - Math.min(0.62, Math.max(0, m1 / 8 - y) / (4 * st) * 0.75 + Math.max(0, m2 / 8 - y) / (15 * st) * 1.25);
        const o = (j * n + i) * 4;
        data[o] = Math.round((-hx * il * 0.5 + 0.5) * 255); data[o + 1] = Math.round((-hz * il * 0.5 + 0.5) * 255);
        data[o + 2] = Math.round(Math.max(0, Math.min(1, lit)) * 255); data[o + 3] = Math.round(ao * 255);
      }
      if (++done % 40 === 0) yield done / rows;
    }
    const t = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType);
    t.wrapS = t.wrapT = ClampToEdgeWrapping; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true;
    (l === 0 ? farU.tVgFa : farU.tVgFb).value?.dispose();
    (l === 0 ? farU.tVgFa : farU.tVgFb).value = t;
  }
}

// ------------------------------------------------------------------------------------------------ the material
const PARS = /* glsl */ `
uniform highp sampler2DArray tVgC, tVgN; uniform sampler2D tVgFa, tVgFb; uniform vec4 uVgFa, uVgFb; uniform vec3 uVgKey, uVgFog;
${PACK_GLSL}
varying vec3 vVgN; varying vec4 vVgM;
float vgLit, vgAo;
/* the far field's two pictures (bakeFar): the nearer and finer where it reaches, the wider beyond */
vec4 vgFar(vec2 g){
  vec2 a = (g - uVgFa.xy)*uVgFa.z, b = (g - uVgFb.xy)*uVgFb.z;
  return mix(texture2D(tVgFb, b + .5), texture2D(tVgFa, a + .5), smoothstep(.495, .455, max(abs(a.x), abs(a.y)))); }
struct VgL { vec3 c; float h; vec2 n; float r; float ao; };
vec2 vgDx, vgDy; vec3 vgEm, vgNw; float vgRough, vgSnow, vgDist;
/* one tiling set, laid at its own angle and size; vgDx, vgDy are the screen derivatives of the plane it lies in */
VgL vgTap(float layer, vec2 g, float size, float ang){
  float c = cos(ang), s = sin(ang); mat2 m = mat2(c, s, -s, c)/size; vec3 uv = vec3(m*g, layer);
  vec4 a = textureGrad(tVgC, uv, m*vgDx, m*vgDy), b = textureGrad(tVgN, uv, m*vgDx, m*vgDy);
  vec2 n = b.xy*2. - 1.; return VgL(a.rgb, a.a, vec2(c*n.x + s*n.y, c*n.y - s*n.x), b.z, b.a); }
VgL vgMix(VgL a, VgL b, float k){ return VgL(mix(a.c, b.c, k), mix(a.h, b.h, k), mix(a.n, b.n, k), mix(a.r, b.r, k), mix(a.ao, b.ao, k)); }
/* crystals: each cell of the air holds one, turned its own way; it answers only when it stands between eye and moon just so */
float vgGlint(vec3 p, float c, float px, vec3 hv){
  float w = smoothstep(.7, 1.7, px)*(1. - smoothstep(9., 24., px)); if (w <= 0.) return 0.;
  vec3 q = p*c, id = floor(q), f = fract(q) - .5; float h = vdH3(id);
  if (h < .82) return 0.;
  vec3 fa = normalize(vec3(vdH3(id + 3.1), vdH3(id + 7.7), vdH3(id + 13.3)) - .5 + vec3(0., .55, 0.));
  return w*pow(max(dot(fa, hv), 0.), 190.)*smoothstep(.36, .08, length(f - (vec3(fract(h*37.), fract(h*91.), fract(h*53.)) - .5)*.5));
}
`;

const groundPatch: Patch = {
  key: 'vigilground', own: true,
  uniforms: { tVgC: tC, tVgN: tN, ...packU, ...farU, ...OCC_U, uVgKey: STORM.uKeyDir, uVgFog: STORM.uFogCol },
  vsPars: 'attribute vec4 aMask; varying vec3 vVgN; varying vec4 vVgM;',
  vsMove: 'vVgN = normal; vVgM = aMask;',
  fsPars: PARS + OCC_PARS,
  fsAlbedo: /* glsl */ `{
    vec2 g = vWPos.xz; vgDx = dFdx(g); vgDy = dFdy(g);
    // how deep the snow lies here and what is under it: from the field where it reaches, from the mesh beyond
    vec2 fu = (g - uVgField.xy)*uVgField.zw; float inF = step(0., fu.x)*step(fu.x, 1.)*step(0., fu.y)*step(fu.y, 1.);
    vec4 F = vgField(g); float dep = mix(.5, F.r*.8, inF);
    vec3 N0 = normalize(vVgN); vgDist = length(vViewPosition);
    // far from anything made, the slope, the moon's shadow and the folds are read from the far field's pictures
    vec4 fq = vgFar(g); vec2 fxz = fq.xy*2. - 1.; float fk = vVgM.w;
    N0 = normalize(mix(N0, vec3(fxz.x, sqrt(max(1. - dot(fxz, fxz), .02)), fxz.y), fk));
    vgLit = mix(vVgM.z, fq.b, fk); vgAo = mix(1., fq.a, fk);
    float near = 1. - smoothstep(70., 190., vgDist), steep = 1. - N0.y;
    // (a bank is shaded by a slope smoothed over its corners, and its own face is steeper than that: what is laid on
    // the ground from above is laid by the face, or it runs down a bank in streaks)
    vec3 Ng = normalize(cross(dFdx(vWPos), dFdy(vWPos))); float steepG = max(steep, (1. - abs(Ng.y))*near), lie = 1. - smoothstep(.14, .36, steepG);
    float n1 = ffbm(g*.043 + 3.), n2 = fn(g*.37 + 11.), n3 = fn(g*2.3 + 5.), nF = ffbm(g*.0041 + 1.7);
    float pave = mix(vVgM.x, F.b, inF), ice = mix(vVgM.y, F.a, inF);
    // ---- snow: two sizes of it, so it never falls into step with itself
    VgL S = VgL(vec3(.86, .88, .9), .5, vec2(0.), .85, 1.);
    // (the picture of it is its crust, fine and even, with no ripple of its own: a ripple in the picture, laid at two
    // sizes, is corduroy. Its shape is the wind's, broad and soft, worked out here)
    if (near > 0.){ VgL a = vgTap(0., g, 2.9, .4), b = vgTap(0., g + 7.7, 9.7, 1.9); VgL ab = vgMix(a, b, .5); ab.c = mix(vec3(.86, .88, .9), ab.c, .45); ab.n *= .6*lie; S = vgMix(S, ab, near);
      vec2 gd = g*.19 + 2.3; float d0 = ffbm(gd), dx = ffbm(gd + vec2(.12, 0.)), dz = ffbm(gd + vec2(0., .12)); S.n += vec2(d0 - dx, d0 - dz)*2.6*near; S.c *= .93 + .14*d0; }
    S.c = mix(vec3(dot(S.c, vec3(.3333))), S.c, .7)*vec3(.9, .94, 1.03);
    // the wind's ripples across it, lying square to the wind
    // (the wind never runs quite straight: its lines wander, or they are ruled)
    vec2 gw = g + (vec2(fn(g*.083 + 9.), fn(g*.083 + 31.)) - .5)*7. + (vec2(fn(g*.31 + 4.), fn(g*.31 + 57.)) - .5)*1.3;
    vec2 wd = vec2(.82, .57), q = vec2(dot(gw, wd), dot(gw, vec2(-wd.y, wd.x)))*vec2(.3, 1.7);
    float r0 = fn(q), rx = fn(q + vec2(.05, 0.)), ry = fn(q + vec2(0., .05));
    // (they lie in fields, where the wind has a run at the snow, and die out between: and a second, slower set crosses them)
    vec2 q2 = vec2(dot(gw, vec2(.94, .34)), dot(gw, vec2(-.34, .94)))*vec2(.11, .52) + 7.3; float s0 = fn(q2), sx = fn(q2 + vec2(.05, 0.)), sy = fn(q2 + vec2(0., .05));
    vec2 rip = (wd*(rx - r0)*.3 + vec2(-wd.y, wd.x)*(ry - r0)*1.7)*5.5*smoothstep(.5, .74, n1 + (n2 - .5)*.3)*(1. - smoothstep(18., 90., vgDist))
      + (vec2(.94, .34)*(sx - s0)*.11 + vec2(-.34, .94)*(sy - s0)*.52)*13.*smoothstep(.3, .62, fn(g*.027 + 17.) + (n2 - .5)*.2)*(1. - smoothstep(30., 120., vgDist));
    rip *= lie;
    vec2 nrm = S.n*.55 - rip*.05, nfar = vec2(0.);
    // far off, where no stone or drift can be told apart, the mountain still has a grain to it
    if (near < 1.){ vec2 gq = g*.034; float f0 = ffbm(gq), fx = ffbm(gq + vec2(.3, 0.)), fz = ffbm(gq + vec2(0., .3)); nfar = vec2(f0 - fx, f0 - fz)*1.5; }
    VgL L = S; float snow = 1.;

    // ---- the made ground: old flags, laid at two sizes so no flag is seen twice; where they have gone, the frozen
    // ground they were laid on; all of it darker where it is damp and paler where the rime has it, black ice where
    // water stood; and snow in the joints, and in drifts where the wind has left it
    if (pave > .01 && near > 0.){
      float formal = smoothstep(.6, .9, pave), hardK = smoothstep(0., .4, pave);
      float mac = fn(g*.071 + 1.3)*.6 + fn(g*.23 + 7.)*.4, m2 = fn(g*.19 + 8.)*.6 + fn(g*.61 + 2.)*.4;
      VgL P = vgTap(2., g, 3.3, .35), P2 = vgTap(2., g + 11.3, 4.7, 1.3);
      P = vgMix(P, P2, smoothstep(-.12, .12, (fn(g*.13 + 4.) - .5)*2. + (P2.h - P.h)*.5));
      P.c *= vec3(.6, .66, .82);
      VgL E = vgTap(1., g + 5.1, 2.3, 2.2); E.c = mix(vec3(dot(E.c, vec3(.3333))), E.c, .6)*vec3(.4, .39, .42); E.r = mix(.62, .98, E.r);
      // (the laid paving has lost a flag here and there; the yards have kept theirs only in patches)
      float gone = smoothstep(mix(.4, .66, formal), mix(.56, .8, formal), m2 + (1. - P.h)*.2 - (E.h - .5)*.16);
      P = vgMix(P, E, gone);
      P.c *= .66 + .62*mac;
      float rime = smoothstep(.5, .82, fn(g*.9 + 3.)*.45 + mac*.55 + (1. - P.h)*.3);
      P.c = mix(P.c, P.c*1.45 + vec3(.05, .058, .07), rime*.5); P.r = mix(P.r, .95, rime*.6);
      float glaze = smoothstep(.6, .72, fn(g*.16 + 21.)*.7 + fn(g*.5 + 4.)*.3 - P.h*.22)*(1. - rime);
      P.c *= mix(1., .62, glaze); P.r = mix(P.r, .1, glaze); P.n *= 1. - glaze*.85;
      // (a finger of snow fills the joints and leaves the flags' faces; two fingers hide the lot; its edge is never a line)
      float cover = smoothstep(.03, .078, dep + (1. - P.h)*.046 + (n3 - .5)*.024 + (n2 - .5)*.03 + (fn(g*.83 + 2.) - .5)*.035 + (1. - hardK)*.2);
      L = vgMix(P, S, cover); nrm = mix(P.n*1.1, nrm, cover); snow = cover; }

    // ---- the glacier: polished by the wind, with the same ice again a hand down inside it, and snow lying on it in rags
    if (ice > .01 && near > 0.){
      vec3 vw = normalize(cameraPosition - vWPos); vec2 par = vw.xz/max(vw.y, .3);
      VgL I = vgTap(3., g, 6.7, .8), D = vgTap(3., g - par*.5, 3.9, 2.1);
      float crack = pow(1. - abs(fn(g*.55 + 3.)*2. - 1.), 14.) + .6*pow(1. - abs(fn(g*1.7 + 9.)*2. - 1.), 20.);
      I.c = mix(vec3(dot(I.c, vec3(.3333))), I.c, .55)*vec3(.5, .6, .69) + D.c*D.c*vec3(.04, .12, .17) + vec3(.6, .76, .86)*crack*.14;
      I.r = mix(.1, .34, I.r);
      vgEm = vec3(.003, .011, .014)*(D.h*D.h*.5 + crack*.6)*ice;
      float dust = smoothstep(.5, .72, n2*.7 + n1*.5 + (1. - I.h)*.25 - ice*.22);
      L = vgMix(L, vgMix(I, S, dust), ice); nrm = mix(nrm, mix(I.n*.5, nrm, dust), ice); snow = mix(snow, dust, ice); }

    // ---- bare rock where it is too steep for snow to lie; a face is laid from the side so it does not smear
    // (far off, where the slope is the mountain's own and not a mesh's, snow lies on all but its walls)
    float rock = smoothstep(.3 + fk*.1, .47 + fk*.13, steep + (n1 - .5)*.22 + (n2 - .5)*.1 + (nF - .5)*.16*(1. - near));
    // (and a bank's own face is bare whatever the slope round it: its edge is broken by a grain that runs with the face)
    rock = max(rock, smoothstep(.44, .62, steepG + (fn(vec2(g.x*.31 + vWPos.y*.83, g.y*.31 + vWPos.y*.47)) - .5)*.18));
    if (rock > .01){
      // (far off the rock is beds of it, one on another, each its own grey)
      VgL R = VgL(vec3(.21, .23, .28)*(.74 + .5*fn(vec2(vWPos.y*.045 + nF*5., n1*3.))), .5, vec2(0.), .8, 1.);
      if (near > 0.){
        // (from above where it slopes; from the side, the two sides blended, where it stands)
        float side = smoothstep(.3, .5, steepG);
        VgL a = vgTap(1., g, 5.7, .3);
        if (side > 0.){
          float wx = Ng.x*Ng.x, wz = Ng.z*Ng.z, kx = smoothstep(.3, .7, wx/max(wx + wz, 1e-4));
          vec2 gs = vWPos.xy; vgDx = dFdx(gs); vgDy = dFdy(gs); VgL b = vgTap(1., gs, 5.7, .3);
          if (kx > 0.){ gs = vWPos.zy + 3.1; vgDx = dFdx(gs); vgDy = dFdy(gs); b = vgMix(b, vgTap(1., gs, 5.7, .3), kx); }
          b.n = vec2(0.); a = vgMix(a, b, side); vgDx = dFdx(g); vgDy = dFdy(g); }
        a.c *= vec3(.62, .68, .84);
        R = vgMix(R, a, near); }
      // snow keeps to the rock's ledges
      float keep = smoothstep(.75, .45, rock + (R.h - .5)*.5);
      rock *= 1. - keep*.8;
      L = vgMix(L, R, rock); nrm = mix(nrm, R.n*1.3, rock); snow *= 1. - rock; }

    // ---- where a fire has melted it to the ground: wet stone and black earth, and the snow's edge round it grey with water
    if (near > 0. && inF > .5 && dep < .1){
      float bare = (1. - smoothstep(.01, .034, dep + (n3 - .5)*.014))*(1. - pave)*(1. - ice);
      if (bare > .01){ VgL Bq = vgTap(1., g + 3.3, 3.1, 1.1); Bq.c *= vec3(.34, .34, .38); Bq.r = mix(.28, .6, Bq.r);
        L = vgMix(L, Bq, bare); nrm = mix(nrm, Bq.n*1.2, bare); snow *= 1. - bare; }
      float slush = smoothstep(.1, .03, dep)*(1. - pave)*(1. - ice)*snow; L.c *= mix(vec3(1.), vec3(.66, .7, .78), slush); L.r = mix(L.r, .5, slush*.6); }

    // snow lies in the shade of whatever stands in it
    vgAo *= 1. - .42*F.g*F.g*inF*snow;

    diffuseColor.rgb = L.c*mix(1., L.ao, .6);
    // the layers' own relief, laid on the ground as it tilts
    vec3 tX = normalize(vec3(1., 0., 0.) - N0*N0.x), tZ = normalize(vec3(0., 0., 1.) - N0*N0.z);
    vgNw = normalize(N0 + (tX*nrm.x + tZ*nrm.y)*near + (tX*nfar.x + tZ*nfar.y)*(1. - near));
    vgRough = L.r; vgSnow = snow*(1. - smoothstep(60., 150., vgDist));
  }`,
  fsSurface: 'roughnessFactor = clamp(vgRough, .05, 1.); metalnessFactor = 0.;',
  fsNormal: 'normal = normalize((viewMatrix*vec4(vgNw, 0.)).xyz);',
  fsEmissive: 'totalEmissiveRadiance += vgEm;',
  fsLight: /* glsl */ `{
    // far off, a mountain's own shadow is on it (worked out when the ground was made: see buildGround)
    reflectedLight.directDiffuse *= vgLit*mix(1., vgAo, .4); reflectedLight.directSpecular *= vgLit;
    // a fire close by would burn snow out to white: what it adds past the moon's own measure is given less and less
    { vec3 vgD = reflectedLight.directDiffuse; float vgM = max(vgD.r, max(vgD.g, vgD.b)); if (vgM > .8) reflectedLight.directDiffuse = vgD*((.8 + .55*(1. - exp(-(vgM - .8)/.55)))/vgM); }
    float lit = vdKey*vgLit;
    // whoever stands on it keeps the light off it, the fires' light too (which throws no shadow of its own): out of the
    // moon's light, where there is no other shadow to have. In it, the moon's shadow is the shadow, and this is next to nothing
    { vec2 vgO = occAt(vWPos, vgNw); float vgOk = mix(1., vgO.x*vgO.y, .55*(1. - .85*lit));
      reflectedLight.directDiffuse *= vgOk; reflectedLight.directSpecular *= vgOk; reflectedLight.indirectDiffuse *= vgOk; reflectedLight.indirectSpecular *= vgOk; }
    // snow out of the moon's light is lit by the sky, and is blue; and a fold sees less of the sky
    reflectedLight.indirectDiffuse *= mix(vec3(.82, .96, 1.24), vec3(1.), lit)*vgAo;
  #if NUM_DIR_LIGHTS > 0
    if (vgSnow > .01){
      vec3 vw = normalize(cameraPosition - vWPos), hv = normalize(vw + uVgKey);
      float px = uPx/max(vgDist, .3);
      float sp = vgGlint(vWPos, 61., px/61., hv) + vgGlint(vWPos + 3.7, 23., px/23., hv) + vgGlint(vWPos + 9.1, 8.3, px/8.3, hv) + vgGlint(vWPos + 17.3, 2.9, px/2.9, hv);
      reflectedLight.directSpecular += directionalLights[0].color*(sp*lit*vgSnow*26.);
      // and light goes a little way into it: there is no hard edge to a shadow on snow
      reflectedLight.directDiffuse += directionalLights[0].color*diffuseColor.rgb*(.05*lit*vgSnow);
    }
  #endif
  }`,
  // the air between here and the far range
  fsEnd: /* glsl */ `{ float vgA = 1. - exp(-max(vgDist - 400., 0.)*.00027); gl_FragColor.rgb = mix(gl_FragColor.rgb, uVgFog*vec3(1.7, 2., 2.6), vgA*.82); }`,
};

// ------------------------------------------------------------------------------------------------ the mesh
/** Where the mesh is a stride fine: the road and what lies either side of it. */
const FINE = { x0: LAT.x0, x1: LAT.x0 + LAT.nx - 1, z0: LAT.z0, z1: LAT.z0 + LAT.nz - 1 };
/** How many rings of coarser mesh lie round that, each of cells twice the size of the last, and how many cells wide each is. */
const RINGS = 6, RING_W = 40;

/**
 * Build the ground under `group`, a part at a time (it is most of a second's work). A stride's mesh along the road;
 * round it ring on ring of squares each twice the size of the last, out to the far range, the mountain's height taken
 * as coarsely as the mesh is (plan.ts). Where two rings meet, every other vertex of the finer lies on an edge of the
 * coarser and is put exactly on it. Returns the triangle count.
 */
export function* buildGround(group: Group, aniso: number): Generator<number, number> {
  pack(aniso);
  for (const p of bakeFar(aniso)) yield p * 0.5;
  const mat = patch(new MeshStandardMaterial({ roughness: 1, metalness: 0, envMapIntensity: 0.6 }), groundPatch, Land.patch);
  const pos: number[] = [], nor: number[] = [], mask: number[] = [], idx: number[] = [];
  const ids = new Map<number, number>(), kl = Math.hypot(KEY[0], KEY[2]);
  const key = (x: number, z: number): number => (x + 16384) * 32768 + (z + 16384);
  const vert = (x: number, z: number, c: number): number => {
    const k = key(x, z);
    let v = ids.get(k);
    if (v !== undefined) return v;
    v = pos.length / 3; ids.set(k, v);
    // (under the great stair, which is masonry, the skin is put well out of sight)
    const pd = padDist(x, z), far = pd > 40;
    const cell = c > 1 ? c : 0, y = groundY(x, z, cell) - (sunk(x, z) ? 3 : 0), e = Math.max(0.5, c * 0.5);
    const hx = (groundY(x + e, z, cell) - groundY(x - e, z, cell)) / (2 * e), hz = (groundY(x, z + e, cell) - groundY(x, z - e, cell)) / (2 * e), l = Math.hypot(hx, 1, hz);
    pos.push(x, y, z); nor.push(-hx / l, 1 / l, -hz / l);
    // (past a hundred strides from anything made, the far field's pictures say what the moon reaches: see bakeFar)
    // does the mountain stand between here and the moon?
    let lit = 1;
    if (far && pd < 112) for (const t of [30, 70, 130, 220, 360, 560, 850, 1300]) lit = Math.min(lit, (y + KEY[1] * t + 3 - groundY(x + KEY[0] * t, z + KEY[2] * t, Math.max(cell, t * 0.1))) / (t * kl * 0.07));
    mask.push(far ? 0 : hard(x, z), far ? 0 : iced(x, z), Math.max(0, Math.min(1, lit)), smooth(40, 110, pd));
    return v;
  };
  let r = { ...FINE };
  const rects = [r];
  for (let k = 0, c = 1; k <= RINGS; k++, c *= 2) {
    const inner = k > 0 ? rects[k - 1] : null;
    if (inner) {
      // (its bounds lie on the next ring's lattice, so that ring's corners are corners of this one)
      const s = c * 2;
      r = { x0: Math.floor((inner.x0 - RING_W * c) / s) * s, x1: Math.ceil((inner.x1 + RING_W * c) / s) * s, z0: Math.floor((inner.z0 - RING_W * c) / s) * s, z1: Math.ceil((inner.z1 + RING_W * c) / s) * s };
      rects.push(r);
    }
    for (let z = r.z0; z < r.z1; z += c) {
      for (let x = r.x0; x < r.x1; x += c) {
        if (inner && x >= inner.x0 && x + c <= inner.x1 && z >= inner.z0 && z + c <= inner.z1) continue;
        // (none of it is drawn under the temple)
        if (inside(x, z) && inside(x + c, z) && inside(x, z + c) && inside(x + c, z + c)) continue;
        const a = vert(x, z, c), b = vert(x + c, z, c), cc = vert(x, z + c, c), d = vert(x + c, z + c, c);
        idx.push(a, cc, b, b, cc, d);
      }
      if (((z - r.z0) / c) % 24 === 23) yield 0.5 + (0.5 * (k + (z - r.z0) / (r.z1 - r.z0))) / (RINGS + 1);
    }
  }
  // ---- the seams: a finer ring's odd vertices along its rim go onto the coarser ring's edges
  const seam = (x: number, z: number, dx: number, dz: number): void => {
    const v = ids.get(key(x, z)), a = ids.get(key(x - dx, z - dz)), b = ids.get(key(x + dx, z + dz));
    if (v === undefined || a === undefined || b === undefined) return;
    pos[v * 3 + 1] = (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2;
    for (let i = 0; i < 3; i++) nor[v * 3 + i] = (nor[a * 3 + i] + nor[b * 3 + i]) / 2;
    mask[v * 4 + 2] = (mask[a * 4 + 2] + mask[b * 4 + 2]) / 2; mask[v * 4 + 3] = (mask[a * 4 + 3] + mask[b * 4 + 3]) / 2;
  };
  for (let k = 0, c = 1; k < RINGS; k++, c *= 2) {
    const q = rects[k];
    for (let x = q.x0 + c; x < q.x1; x += 2 * c) { seam(x, q.z0, c, 0); seam(x, q.z1, c, 0); }
    for (let z = q.z0 + c; z < q.z1; z += 2 * c) { seam(q.x0, z, 0, c); seam(q.x1, z, 0, c); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3)); g.setAttribute('aMask', new BufferAttribute(new Float32Array(mask), 4));
  g.setIndex(new BufferAttribute(new Uint32Array(idx), 1));
  const mesh = new Mesh(g, mat);
  mesh.receiveShadow = true; mesh.castShadow = false; mesh.matrixAutoUpdate = false; mesh.frustumCulled = false; mesh.renderOrder = 4;
  group.add(mesh);
  // ---- the lattice: the fine mesh's heights, a point a metre, for whatever stands on the ground to know where the ground is
  const ld = new Float32Array(LAT.nx * LAT.nz * 4);
  for (let j = 0; j < LAT.nz; j++) for (let i = 0; i < LAT.nx; i++) { const x = LAT.x0 + i, z = LAT.z0 + j, v = ids.get(key(x, z)); ld[(j * LAT.nx + i) * 4] = v !== undefined ? pos[v * 3 + 1] : groundY(x, z); }
  Pack.lattice(ld);
  return idx.length / 3;
}
