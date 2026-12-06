// Surfaces: the tiling texture sets made by tools/tiles.mjs, the stain map that dirties the town, and every material
// the terrain and the effects are built from. Keys are what the modelling kit refers to; the number after a material
// is the world size of one texture repeat (0 = the mesh keeps its own uv).
import { fetchAsset } from '../core/device';
import { vnoise } from '../core/math';
import {
  CanvasTexture, Color, DataArrayTexture, DataTexture, DoubleSide, LinearFilter, MeshBasicMaterial, MeshStandardMaterial, RepeatWrapping, RGBAFormat, SRGBColorSpace,
  TextureLoader, UnsignedByteType, type Texture,
} from 'three';
import { TEX, additive, alphaAdd, fxMat, patch, regMat, std, type Patch, type TexSet } from '../engine/materials';
import { GLSL_NOISE } from '../engine/uniforms';
import { Land } from '../world/land';

const SETS = ['deckplate', 'hullplate', 'ceramic', 'cobble', 'flagstone', 'planks', 'rust', 'concrete', 'moss', 'ash', 'fused', 'mosaic', 'basalt', 'lavacrust', 'regolith', 'frostslate',
  'snow', 'glacier', 'starfloor', 'ashlar', 'ribplate', 'bluecloth'] as const;
const C = (r: number, g: number, b: number): Color => new Color(r, g, b);

export async function loadSurfaces(aniso: number, onProgress: (p: number) => void): Promise<void> {
  const loader = new TextureLoader();
  let done = 0;
  const one = async (name: string, kind: 'c' | 'n' | 'orm'): Promise<Texture> => {
    const t = await fetchAsset('tex', `${name}_${kind}.webp`, (url) => loader.loadAsync(url));
    t.wrapS = t.wrapT = RepeatWrapping; t.anisotropy = aniso;
    if (kind === 'c') t.colorSpace = SRGBColorSpace;
    onProgress(++done / (SETS.length * 3));
    return t;
  };
  await Promise.all(SETS.map(async (name) => {
    const [map, normalMap, orm] = await Promise.all([one(name, 'c'), one(name, 'n'), one(name, 'orm')]);
    TEX[name] = { map, normalMap, orm, emissiveMap: null } satisfies TexSet;
  }));
}

// ------------------------------------------------------------------------------------------ the stain map
// One texel is about a third of a metre. Each channel is how much of something has got into the ground there:
// r moss, g ash, b oil and wet, a the void's glassy black. Districts paint it with B.stain().
const SN = 512;
export const STAIN = {
  x0: -64, z0: -64, size: 152,
  px: new Uint8Array(SN * SN * 4),
  tex: null as unknown as DataTexture,
  /** A ragged patch of `amount` (0..1) of one channel, about r across, centred on (x, z). */
  blob(ch: 0 | 1 | 2 | 3, x: number, z: number, r: number, amount = 1): void {
    const k = SN / this.size, cx = (x - this.x0) * k, cz = (z - this.z0) * k, pr = r * k * 1.3;
    for (let j = Math.max(0, Math.floor(cz - pr)); j <= Math.min(SN - 1, Math.ceil(cz + pr)); j++) for (let i = Math.max(0, Math.floor(cx - pr)); i <= Math.min(SN - 1, Math.ceil(cx + pr)); i++) {
      // the edge wanders, and the patch thins and thickens inside it: nothing soaks in as a disc
      const d = Math.hypot(i - cx, j - cz) / (pr * (0.5 + 0.5 * vnoise(i * 0.09, j * 0.09, 11 + ch))); if (d >= 1) continue;
      const f = (1 - d * d * (3 - 2 * d)) * (0.55 + 0.7 * vnoise(i * 0.31, j * 0.31, 5 + ch)), o = (j * SN + i) * 4 + ch;
      this.px[o] = Math.min(255, this.px[o] + f * amount * 255);
    }
    if (this.tex) this.tex.needsUpdate = true;
  },
};
const uStain = { value: null as unknown as Texture }, uStainRect = { value: [STAIN.x0, STAIN.z0, 1 / STAIN.size, 1 / STAIN.size] };
const OVER = { tMossC: { value: null as Texture | null }, tMossN: { value: null as Texture | null }, tAshC: { value: null as Texture | null }, tAshN: { value: null as Texture | null }, tFusedC: { value: null as Texture | null } };

// A floor has few texture units to spare once its own maps, the lights' shadow maps and the land's marks are counted,
// so it reads the same soils from two stacked textures: colour (moss, ash, fused) and normal (moss, ash).
const OVER_A = { tOverC: { value: null as DataArrayTexture | null }, tOverN: { value: null as DataArrayTexture | null } };
export function stack(texs: Texture[], srgb: boolean): DataArrayTexture {
  const img = (t: Texture): HTMLImageElement => t.image as HTMLImageElement;
  const w = Math.max(...texs.map((t) => img(t).width)), h = Math.max(...texs.map((t) => img(t).height)), row = w * 4;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true })!, data = new Uint8Array(row * h * texs.length);
  texs.forEach((t, li) => {
    g.clearRect(0, 0, w, h); g.drawImage(img(t), 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    // rows go in bottom first, as a loaded texture's do
    for (let y = 0; y < h; y++) data.set(px.subarray(y * row, (y + 1) * row), li * row * h + (h - 1 - y) * row);
  });
  const a = new DataArrayTexture(data, w, h, texs.length), src = texs[0];
  a.format = RGBAFormat; a.type = UnsignedByteType; a.wrapS = a.wrapT = RepeatWrapping; a.minFilter = src.minFilter; a.magFilter = src.magFilter;
  a.generateMipmaps = true; a.anisotropy = src.anisotropy; if (srgb) a.colorSpace = SRGBColorSpace; a.needsUpdate = true;
  return a;
}
const GROUND_PARS = /* glsl */ `uniform sampler2D uStain; uniform highp sampler2DArray tOverC, tOverN; uniform vec4 uStainRect;
  float vdMoss, vdAsh, vdVoid, vdPud, vdUp;`;
const STAIN_PARS = /* glsl */ `uniform sampler2D uStain, tMossC, tMossN, tAshC, tAshN, tFusedC; uniform vec4 uStainRect;
  float vdMoss, vdAsh, vdVoid, vdPud, vdUp;`;

/**
 * Walkable ground. The base texture is broken up at a second scale so its repeat does not show, then the stain map
 * lays moss, ash, oil and fused slag over it; standing water gathers in the low spots, and reflectivity goes to
 * alpha for the reflection pass.
 */
function groundPatch(o: { puddle?: number; refl?: number; wet?: [number, number, number] } = {}): Patch {
  const wet = o.wet ?? [0.012, 0.018, 0.026];
  return {
    key: 'ground',
    uniforms: { uStain, uStainRect, ...OVER_A, uPuddle: { value: o.puddle ?? 0.2 }, uBaseRefl: { value: o.refl ?? 0.08 }, uPudCol: { value: new Color(wet[0], wet[1], wet[2]) } },
    fsPars: GROUND_PARS + 'uniform float uPuddle, uBaseRefl; uniform vec3 uPudCol;',
    fsAlbedo: /* glsl */ `{
      vdUp = smoothstep(.55, .9, abs(normalize(cross(dFdx(vWPos), dFdy(vWPos))).y));
      vec2 g = vWPos.xz; vec4 st = texture2D(uStain, (g - uStainRect.xy)*uStainRect.zw);
      float n1 = ffbm(g*.55 + 3.), n2 = ffbm(g*.11 + 17.), n3 = fn(g*2.7 + 5.);
      float far = dot(texture2D(map, vMapUv*.29 + .37).rgb, vec3(.3, .5, .2));
      diffuseColor.rgb *= (.5 + far*1.9)*(.66 + .62*n2);
      diffuseColor.rgb *= 1. - .42*clamp(st.b*1.6*(.45 + n1), 0., 1.);
      float br = (n1 - .5)*.6 + (n3 - .5)*.3 - .1;
      vdMoss = smoothstep(.34, .62, st.r*1.5 + br)*vdUp; vdAsh = smoothstep(.34, .62, st.g*1.5 + br)*vdUp; vdVoid = smoothstep(.3, .6, st.a*1.5 + br);
      diffuseColor.rgb = mix(diffuseColor.rgb, texture(tOverC, vec3(g*.31, 0.)).rgb*.75, vdMoss);
      diffuseColor.rgb = mix(diffuseColor.rgb, texture(tOverC, vec3(g*.27, 1.)).rgb*.5, vdAsh);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(texture(tOverC, vec3(g*.21, 2.)).rgb, vec3(.3, .45, .25)))*vec3(.3, .27, .4), vdVoid);
      vdPud = uPuddle <= .001 ? 0. : vdUp*smoothstep(.8 - uPuddle*.6, .85 - uPuddle*.6, ffbm(g*.34 + 3.7)*.8 + n2*.2 + st.b*.22)*(1. - max(vdMoss, vdAsh));
      diffuseColor.rgb = mix(diffuseColor.rgb, uPudCol, vdPud*.85); }`,
    fsSurface: /* glsl */ `roughnessFactor = mix(roughnessFactor, .94, max(vdMoss, vdAsh)); metalnessFactor *= 1. - max(vdMoss, vdAsh);
      roughnessFactor = mix(roughnessFactor, .22, vdVoid*.8); metalnessFactor = mix(metalnessFactor, .35, vdVoid);
      roughnessFactor = mix(roughnessFactor, .035, vdPud); metalnessFactor = mix(metalnessFactor, 0., vdPud*.7);`,
    fsNormal: /* glsl */ `{ float w = max(vdMoss, vdAsh);
      vec3 on = mix(texture(tOverN, vec3(vWPos.xz*.27, 1.)).xyz, texture(tOverN, vec3(vWPos.xz*.31, 0.)).xyz, vdMoss/(vdMoss + vdAsh + 1e-4))*2. - 1.;
      normal = normalize(mix(normal, normalize((viewMatrix*vec4(on.x, on.z, on.y, 0.)).xyz), w));
      normal = normalize(mix(normal, nonPerturbedNormal, vdPud)); }`,
    fsEmissive: 'totalEmissiveRadiance += vec3(.3, .07, .75)*vdVoid*pow(1. - abs((fn(vWPos.xz*.55 + 31.)*.7 + fn(vWPos.xz*1.3 + 9.)*.3)*2. - 1.), 30.)*smoothstep(.45, .7, ffbm(vWPos.xz*.16 + 71.))*(.8 + .5*sin(uTime*1.3 + vWPos.x*.4 + vWPos.z*.3));',
    fsEnd: 'gl_FragColor.a = 1. - clamp(max(vdPud*.85, uBaseRefl*(1. - roughnessFactor)), 0., .95);',
  };
}

/** Standing walls: blotches, long runs of grime down the face, and whatever the stain map has soaked into the ground at their foot. */
function wallPatch(streak = 0.5): Patch {
  return {
    key: 'wall' + streak,
    uniforms: { uStain, uStainRect, ...OVER },
    fsPars: STAIN_PARS,
    fsAlbedo: /* glsl */ `{
      vec4 st = texture2D(uStain, (vWPos.xz - uStainRect.xy)*uStainRect.zw); float u = vWPos.x + vWPos.z;
      float run = ffbm(vec2(u*1.7, vWPos.y*.16) + 5.), blot = ffbm(vec2(u, vWPos.y*1.7)*.17 + 9.);
      diffuseColor.rgb *= (.58 + .6*blot)*(1. - ${streak.toFixed(2)}*smoothstep(.42, .8, run));
      vdMoss = smoothstep(.34, .62, st.r*1.5 + (blot - .5)*.8 - .12); vdAsh = smoothstep(.34, .62, st.g*1.4 + (run - .5)*.6 - .15); vdVoid = smoothstep(.3, .6, st.a*1.5 + (blot - .5)*.6 - .1);
      diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(tMossC, vMapUv*1.3).rgb*.7, vdMoss*.85);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.085, .08, .078)*(.6 + .7*blot), vdAsh*.65);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012, .009, .02), vdVoid*.85); }`,
    fsSurface: 'roughnessFactor = mix(roughnessFactor, .95, max(vdMoss, vdAsh)*.85); metalnessFactor *= 1. - max(vdMoss, vdAsh)*.85; roughnessFactor = mix(roughnessFactor, .25, vdVoid*.7);',
    fsEmissive: 'totalEmissiveRadiance += vec3(.3, .07, .75)*vdVoid*pow(1. - abs((fn(vec2(vWPos.x + vWPos.z, vWPos.y)*.6 + 31.)*.7 + fn(vec2(vWPos.x + vWPos.z, vWPos.y)*1.4 + 9.)*.3)*2. - 1.), 30.)*smoothstep(.4, .7, ffbm(vec2(vWPos.x + vWPos.z, vWPos.y)*.2 + 71.))*(.8 + .5*sin(uTime*1.3 + vWPos.y));',
  };
}

function sprite(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new CanvasTexture(c); t.minFilter = t.magFilter = LinearFilter; t.generateMipmaps = false;
  return t;
}

const SOFT = (lod: number): Patch => ({ key: 'soft' + lod, lod });

export function initMaterials(): void {
  STAIN.tex = new DataTexture(STAIN.px, SN, SN, RGBAFormat, UnsignedByteType);
  STAIN.tex.minFilter = STAIN.tex.magFilter = LinearFilter; STAIN.tex.needsUpdate = true;
  uStain.value = STAIN.tex;
  OVER.tMossC.value = TEX.moss.map; OVER.tMossN.value = TEX.moss.normalMap; OVER.tAshC.value = TEX.ash.map; OVER.tAshN.value = TEX.ash.normalMap; OVER.tFusedC.value = TEX.fused.map;
  OVER_A.tOverC.value = stack([TEX.moss.map, TEX.ash.map, TEX.fused.map], true); OVER_A.tOverN.value = stack([TEX.moss.normalMap, TEX.ash.normalMap], false);

  // ---- ground (not shadow casters: they are the lowest thing there is). Each also shows what has been done to it (the
  // land's marks), laid over its own layers.
  const ground = (key: string, set: string, size: number, o: Parameters<typeof groundPatch>[0], tint: [number, number, number] = [1, 1, 1], lod = 0): void => {
    regMat(key, patch(std(TEX[set], { color: C(tint[0], tint[1], tint[2]) }), groundPatch(o), Land.patch, ...(lod ? [SOFT(lod)] : [])), size, false);
  };
  // deck plate's tread is finer than this camera can hold still: its rows run with the screen and read as scan lines
  ground('deck', 'deckplate', 4.4, { puddle: 0.3, refl: 0.14 }, [0.8, 0.8, 0.82], 1.5);
  ground('paving', 'cobble', 3.6, { puddle: 0.22, refl: 0.06 });
  ground('flag', 'flagstone', 6.5, { puddle: 0.12, refl: 0.05 }, [0.5, 0.5, 0.54]);
  ground('court', 'mosaic', 4.2, { puddle: 0.16, refl: 0.2 }, [0.55, 0.55, 0.55]);
  ground('plank', 'planks', 3, { puddle: 0.06, refl: 0.03, wet: [0.02, 0.016, 0.012] });
  ground('slag', 'fused', 5, { puddle: 0.28, refl: 0.3 }, [0.6, 0.56, 0.72]);
  ground('screed', 'concrete', 5, { puddle: 0.2, refl: 0.06 }, [0.62, 0.62, 0.64]);
  // ---- walls and structure
  regMat('hull', patch(std(TEX.hullplate, { color: C(0.8, 0.82, 0.88) }), wallPatch(0.5)), 5);
  regMat('tile', patch(std(TEX.ceramic, { color: C(0.72, 0.72, 0.74) }), wallPatch(0.6)), 3.4);
  regMat('rust', patch(std(TEX.rust, { color: C(0.62, 0.6, 0.6) }), wallPatch(0.4)), 3);
  regMat('concrete', patch(std(TEX.concrete, { color: C(0.6, 0.6, 0.62) }), wallPatch(0.6)), 4.5);
  regMat('plate', patch(std(TEX.deckplate, { color: C(0.7, 0.7, 0.72) }), wallPatch(0.4), SOFT(1.5)), 3);
  regMat('timber', std(TEX.planks, { color: C(0.8, 0.76, 0.7) }), 2.2);
  // small dark metalwork: rails, pipes, braces, grates
  regMat('iron', std(TEX.hullplate, { color: C(0.42, 0.42, 0.46) }), 1.6);
  regMat('pipe', std(TEX.rust, { color: C(0.5, 0.44, 0.4) }), 1.2);
  regMat('brass', std(TEX.hullplate, { color: C(1.5, 1.05, 0.5), envMapIntensity: 0.9 }), 1.6);
  regMat('rubber', new MeshStandardMaterial({ color: C(0.02, 0.02, 0.022), roughness: 0.75, metalness: 0, vertexColors: true }), 0);
  // ---- unlit HDR colour, tinted per vertex
  regMat('glow', new MeshBasicMaterial({ vertexColors: true }), 0, false, false);
  regMat('black', new MeshBasicMaterial({ color: C(0, 0, 0), vertexColors: true }), 0, false, false);
  // ---- sprites
  const soft = sprite(64, (g, s) => { const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.45)'); gr.addColorStop(0.7, 'rgba(255,255,255,.1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, s, s); });
  regMat('pool', alphaAdd(new MeshBasicMaterial({ map: soft, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })), 0, false, false, 3);
  regMat('halo', alphaAdd(new MeshBasicMaterial({ map: soft, vertexColors: true })), 0, false, false, 9);

  // ---- effect shaders
  const vsCommon = 'varying vec2 vUv; varying vec3 vCol; varying vec3 vWPos; uniform float uTime;';
  const vsPlain = vsCommon + 'void main(){ vUv = uv; vCol = color; vec4 w = modelMatrix*vec4(position,1.0); vWPos = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }';
  regMat('flame', additive(fxMat({
    side: DoubleSide,
    vertexShader: vsCommon + `void main(){ vUv = uv; vCol = color; vec3 p = position; vec4 w = modelMatrix*vec4(p,1.0);
      w.x += sin(uTime*7.0 + w.z*3.0 + w.y*2.0)*0.05*uv.y; w.z += cos(uTime*6.0 + w.x*3.0)*0.05*uv.y; vWPos = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: vsCommon + GLSL_NOISE + `float c01(float x){ return clamp(x,0.,1.); }
      void main(){ vec2 p = vUv; p.x = (p.x - .5)*2.; float sd = floor(vWPos.x*2.0) + floor(vWPos.z*2.0)*7.0;
      float n = fn(vec2(p.x*2.5 + sd, p.y*3. - uTime*3.4)); float n2 = fn(vec2(p.x*5. - sd, p.y*6. - uTime*5.5));
      float w = (1. - p.y)*(0.72 + 0.4*n); float d = abs(p.x + (n2 - .5)*0.55*p.y)/max(w, 0.001);
      float a = smoothstep(1., .15, d)*smoothstep(0., .1, p.y)*smoothstep(1., .5, p.y + (1. - n)*.32);
      vec3 col = vCol*.34*mix(vec3(1.7,1.5,1.2), vec3(1.), c01(d))*(1. + (1. - p.y)*1.4);
      gl_FragColor = vec4(col*a, 1.); }`,
  })), 0, false, false, 8);
  // glim: still, dark and mirror-bright until it is stirred, then it lights. Alpha carries reflectivity.
  regMat('water', fxMat({
    vertexShader: vsPlain,
    fragmentShader: vsCommon + GLSL_NOISE + `void main(){ vec2 q = vWPos.xz; float t = uTime;
      float r1 = fn(q*1.4 + vec2(t*.35, t*.2)), r2 = fn(q*3.1 - vec2(t*.4, -t*.3));
      float n = ffbm(q*.55 + vec2(t*.05, -t*.04) + r1*.7); float vein = pow(1. - abs(n*2. - 1.), 7.);
      float spark = step(.988, fh(floor(q*11.) + floor(t*1.3)))*r2;
      vec3 col = vCol*(.015 + vein*.2 + spark*.9 + pow(r1*r2, 3.)*.2);
      gl_FragColor = vec4(col, .2); }`,
  }), 0, false, false);
  // falling glim: a streaked veil
  regMat('fall', additive(fxMat({
    side: DoubleSide, vertexShader: vsPlain,
    fragmentShader: vsCommon + GLSL_NOISE + `void main(){ float t = uTime; float y = vWPos.y;
      float u = vUv.x*7. + vWPos.x*3. + vWPos.z*3.;
      float s = fn(vec2(u, y*.5 + t*2.4)), s2 = fn(vec2(u*3.3 + 7., y*1.3 + t*4.6)), s3 = fn(vec2(u*9., y*3. + t*7.));
      float a = (.04 + pow(s, 3.)*1.1 + pow(s2, 4.)*1.3 + pow(s3, 7.)*2.)*smoothstep(0., .3, vUv.x)*smoothstep(1., .7, vUv.x);
      gl_FragColor = vec4(vCol*a*.3, 1.); }`,
  })), 0, false, false, 7);
  // a thread of light: a pulse runs along uv.x
  regMat('thread', additive(fxMat({
    side: DoubleSide, vertexShader: vsPlain,
    fragmentShader: vsCommon + `void main(){ float p = pow(.5 + .5*sin(vUv.x*26. - uTime*3.2 + vWPos.y*.5), 10.);
      float e = sin(vUv.y*3.14159); gl_FragColor = vec4(vCol*(.07 + p*.9)*e, 1.); }`,
  })), 0, false, false, 9);
  // a beam of light in haze: uv.x runs along it, uv.y across
  regMat('beam', additive(fxMat({
    side: DoubleSide, vertexShader: vsPlain,
    fragmentShader: vsCommon + GLSL_NOISE + `void main(){ float e = sin(vUv.y*3.14159); e *= e;
      float n = .5 + .5*fn(vec2(vWPos.x*.8 + vWPos.z*.6 + uTime*.15, vWPos.y*.8 - uTime*.1));
      gl_FragColor = vec4(vCol*e*n*.5, 1.); }`,
  })), 0, false, false, 7);
}
