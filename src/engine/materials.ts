// Material registry and the shader patches layered on three's standard material.
// Every surface is named, and the modelling kit refers to it by key (Voidlight's MATS table).
// Every surface is also out in the rain: what a patched material draws is soaked, sheeted with water and rippled by
// the same few lines here, and it writes its normal and roughness to the scene's second buffer, for the reflections
// and the occlusion drawn from them afterwards.
import {
  AddEquation,
  CustomBlending,
  type IUniform,
  Material,
  MeshStandardMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderChunk,
  ShaderMaterial,
  SrcAlphaFactor,
  type Texture,
  ZeroFactor,
} from 'three';
import { GLSL_NOISE_TEX, STORM, uBlight, uNoise, uPx, uTime } from './uniforms';

export interface TexSet {
  map: Texture;
  normalMap: Texture;
  orm: Texture;
  emissiveMap: Texture | null;
}
export interface MatDef {
  m: Material;
  /** world units per texture repeat; 0 keeps the mesh's own uv */
  uvS: number;
  cast: boolean;
  recv: boolean;
  order: number;
}
export const MATS: Record<string, MatDef> = {};
export const TEX: Record<string, TexSet> = {};

export function regMat<T extends Material>(key: string, m: T, uvS = 2, cast = true, recv = true, order = 0): T {
  m.name = key;
  MATS[key] = { m, uvS, cast, recv, order };
  return m;
}
export const mat = (key: string): MatDef => {
  const d = MATS[key];
  if (!d) throw new Error('unknown material: ' + key);
  return d;
};

// ---- blending. All three keep the destination alpha, which holds how much a surface mirrors, for the reflection pass.
type Blendable = Material;
/** src + dst */
export function additive<T extends Blendable>(m: T): T {
  m.blending = CustomBlending; m.blendEquation = AddEquation; m.blendSrc = OneFactor; m.blendDst = OneFactor;
  m.blendSrcAlpha = ZeroFactor; m.blendDstAlpha = OneFactor; m.depthWrite = false; m.transparent = true;
  return m;
}
/** ordinary alpha blending */
export function softBlend<T extends Blendable>(m: T): T {
  m.blending = CustomBlending; m.blendEquation = AddEquation; m.blendSrc = SrcAlphaFactor; m.blendDst = OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = ZeroFactor; m.blendDstAlpha = OneFactor; m.depthWrite = false; m.transparent = true;
  return m;
}
/** src * alpha + dst */
export function alphaAdd<T extends Blendable>(m: T): T {
  m.blending = CustomBlending; m.blendEquation = AddEquation; m.blendSrc = SrcAlphaFactor; m.blendDst = OneFactor;
  m.blendSrcAlpha = ZeroFactor; m.blendDstAlpha = OneFactor; m.depthWrite = false; m.transparent = true;
  return m;
}
/** src + dst * (1 - alpha): light added over what it dims (rain, spray) */
export function veilBlend<T extends Blendable>(m: T): T {
  m.blending = CustomBlending; m.blendEquation = AddEquation; m.blendSrc = OneFactor; m.blendDst = OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = ZeroFactor; m.blendDstAlpha = OneFactor; m.depthWrite = false; m.transparent = true;
  return m;
}

// ---- the light loop. Two dozen lights hang in the pool and any one spot of ground stands within reach of two or three:
// three.js works every one of them out in full for every pixel all the same. Here a light that does not reach is passed over.
{
  const RE = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
  if (!ShaderChunk.lights_fragment_begin.includes(RE)) throw new Error('three.js has changed its light loop: see materials.ts');
  ShaderChunk.lights_fragment_begin = ShaderChunk.lights_fragment_begin.replace(RE, 'if ( directLight.visible ) { ' + RE + ' }');
  // three.js takes five taps of a shadow and turns them by a noise that differs from pixel to pixel. On anything half in
  // shade the noise is seen, as a weave lying over the surface; and under a low moon every rough thing is half in shade
  // all over. Nine taps that stay where they are instead, a texel apart and weighted to the middle: each is the card's
  // own two-by-two compare, so between them they leave no step and no grain.
  const sp = ShaderChunk.shadowmap_pars_fragment, s0 = sp.indexOf('float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;'), s1 = sp.indexOf(') * 0.2;', s0);
  if (s0 < 0 || s1 < 0) throw new Error('three.js has changed its shadow filter: see materials.ts');
  ShaderChunk.shadowmap_pars_fragment = sp.slice(0, s0) + /* glsl */ `vec2 vdS = radius/2.6; shadow = 0.;
				for (int vy = -1; vy <= 1; vy++) for (int vx = -1; vx <= 1; vx++)
					shadow += texture( shadowMap, vec3( shadowCoord.xy + vec2( float( vx ), float( vy ) )*vdS, shadowCoord.z ) )*float( ( 2 - abs( vx ) )*( 2 - abs( vy ) ) );
				shadow *= .0625;` + sp.slice(s1 + ') * 0.2;'.length);
}

// ---- the scene's second colour buffer (see post/pipeline.ts)
const G_OUT = 'layout(location = 1) out highp vec4 gNorm;\nfloat vdCalm = 0.;\n';
/**
 * Whatever is drawn without a patch (sprites, effects, three's own passes) writes nothing there: a zero, which every
 * way of blending used here adds as nothing.
 */
(Material.prototype as unknown as { onBeforeCompile: (s: { fragmentShader: string }) => void }).onBeforeCompile = function (shader): void {
  if (shader.fragmentShader.includes('gNorm')) return;
  shader.fragmentShader = shader.fragmentShader.replace(/void\s+main\s*\(\s*\)\s*\{/, (m) => G_OUT + m + ' gNorm = vec4(0.);');
};

// ---- standard PBR surface from a texture set (occlusion, roughness and metalness share one map)
/**
 * A standard material over one of the tiling sets. Occlusion, roughness and metalness share one texture and are read
 * with one sample (see patch()): with five shadow maps and the ground's stain layers, texture units are scarce.
 */
export function std(tex: TexSet, opts: Record<string, unknown> = {}): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ map: tex.map, normalMap: tex.normalMap, roughnessMap: tex.orm, roughness: 1, metalness: 1, vertexColors: true, envMapIntensity: 0.5 });
  if (tex.emissiveMap) m.emissiveMap = tex.emissiveMap;
  m.setValues(opts as never);
  return patch(m);
}
// ---- shader patches for the standard material
export interface Patch {
  key: string;
  /** read the surface's own maps this many mip levels down: takes out detail too fine for the view to hold still */
  lod?: number;
  /** this surface's own share of the rain's wetting, 0..1 (default 1): the ground wets itself, what glows from within shows through */
  wet?: number;
  /** a body, not the ground: rain is a sheen on it and a pale rim against the storm, and nothing dearer (no sparks, no rings, no runs) */
  body?: boolean;
  uniforms?: Record<string, IUniform>;
  /** declarations */
  vsPars?: string;
  /** after begin_vertex: may move `transformed` (object space) */
  vsMove?: string;
  fsPars?: string;
  /** after color_fragment: may change diffuseColor; vWPos is the world position */
  fsAlbedo?: string;
  /** after metalnessmap_fragment: may change roughnessFactor / metalnessFactor */
  fsSurface?: string;
  /** after normal_fragment_maps: may change `normal` */
  fsNormal?: string;
  /** after emissivemap_fragment: may change totalEmissiveRadiance */
  fsEmissive?: string;
  /**
   * last: may change gl_FragColor.rgb. And may set `vdCalm` (0..1): how much of the last pass's sharpening this
   * surface is spared. (It is carried to that pass as the length of the normal written beside the colour, which
   * everything that reads that normal makes a unit of first: post/shaders.ts, RESOLVE and OUT.)
   */
  fsEnd?: string;
  /** after the lights are summed: may scale reflectedLight.*, and vdRefl (the share of the sky's mirror left to the reflection pass). vdKey is how much of the key reached here (1 lit, 0 in its shadow) */
  fsLight?: string;
  /** after the vertex is projected: may change gl_Position (what is too far for the depth buffer puts itself behind everything here) */
  vsEnd?: string;
  /** this surface does its own weather: the place's patch leaves its snow off it (VD_OWN is defined) */
  own?: boolean;
  /**
   * the way the surface faces is read inside each triangle, never past its edge. (With the multisampling on, a
   * triangle that covers part of a pixel but not its middle is shaded as if it reached the middle: what it carries is
   * run on past its edge to there. On a mesh whose triangles are a pixel or two across and turn sharply from one to
   * the next, that is most of them, and the direction arrived at can be anything: sparks that change with every
   * hair's breadth of movement. Only for such meshes: slopes taken of it across a pixel are rough at the edges.)
   */
  centroid?: boolean;
}

/**
 * The place's own patch: laid last over every patched surface, whatever else is on it. A place that has a roof, or
 * snow, says so once here and every wall, prop and body in it knows. In the shader VD_BODY is defined on a body and
 * VD_OWN on a surface that does its own weather.
 */
export const World = {
  patch: null as Patch | null,
  /** every patched material there is (they are few, and none is ever let go) */
  all: new Set<Material>(),
  set(p: Patch | null): void { if (p === this.patch) return; this.patch = p; for (const m of this.all) m.needsUpdate = true; },
};

const BAYER = /* glsl */ `
float vdBayer2(vec2 a){ a = floor(a); return fract(a.x/2. + a.y*a.y*.75); }
float vdBayer4(vec2 a){ return vdBayer2(.5*a)*.25 + vdBayer2(a); }
float vdBayer8(vec2 a){ return vdBayer4(.5*a)*.25 + vdBayer2(a); }
`;

/**
 * Rings spreading where drops land on standing water, at world xz `g`: xy is the slope they give the surface, z how
 * much ring there is. Each cell of three grids holds one drop at a time; a ring never leaves its cell.
 */
export const GLSL_RIPPLE = /* glsl */ `
vec3 rainRipple(vec2 g, float rain){
  vec3 acc = vec3(0.);
  for (int L = 0; L < 3; L++){ float fl = float(L); vec2 q = g*(2.3 + fl*1.7) + fl*vec2(7.3, 3.1), id = floor(q), f = fract(q) - .5;
    float h = fract(sin(dot(id + fl*13., vec2(127.1, 311.7)))*43758.5453), tt = uTime*(1.25 + h*.9) + h*17., k = floor(tt), ph = fract(tt);
    float h2 = fract(sin(dot(id + k*1.37 + fl*5., vec2(269.5, 183.3)))*43758.5453);
    if (h2 > rain*.8) continue;
    vec2 dv = f - (vec2(h2, fract(h2*57.3))*1.25 - .5)*.5; float dist = length(dv), w = dist - ph*.25, e = 1. - ph;
    float ring = sin(w*88.)*exp(-w*w*820.)*e*e*smoothstep(0., .035, dist);
    acc.xy += dv/max(dist, 1e-3)*ring; acc.z += abs(ring); }
  return acc;
}
`;

// A roughness map with no metalness map beside it is a packed occlusion / roughness / metalness texture: the sample
// three.js has already taken for roughness (texelRoughness) supplies the other two channels as well.
const ORM = 'defined(USE_ROUGHNESSMAP) && !defined(USE_METALNESSMAP)';
const ORM_METAL = `#if ${ORM}\n metalnessFactor *= texelRoughness.b;\n#endif\n`;
const ORM_AO = /* glsl */ `#if ${ORM}
  { float vdAo = texelRoughness.r; reflectedLight.indirectDiffuse *= vdAo;
    reflectedLight.indirectSpecular *= saturate(pow(saturate(dot(geometryNormal, geometryViewDir)) + vdAo, exp2(-16.*material.roughness - 1.)) - 1. + vdAo); }
#endif
`;

// Rain on a surface. What is porous soaks and goes dark; water lies on it as a film that takes the roughness out of it,
// thickest on what faces the sky; down what is steep it runs in threads; and what faces up is rippled where drops land.
const WET_PARS = 'uniform float uWet, uRain; uniform vec4 uStormFlash; vec3 vdGN; float vdFilm, vdRefl, vdKey = 1.;\n';
// The key's shadow, as the lights work it out, kept: the renderer multiplies it into the key's colour and forgets it.
const KEY_FROM = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]';
const LIGHTS_KEY = ShaderChunk.lights_fragment_begin.replace(KEY_FROM, KEY_FROM.replace('*= (', '*= vdKey = ('));
/** A patch that says only: this is a body out in the rain. */
export const BODY: Patch = { key: 'body', body: true };
const wetSurface = (k: number, body: boolean): string => body ? /* glsl */ `{
  vdGN = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
  float vdW = uWet*${k.toFixed(3)}*mix(.55, 1., smoothstep(-.5, .55, vdGN.y));
  vdFilm = vdW*.85;
  diffuseColor.rgb *= mix(1., .62, vdW*(1. - metalnessFactor)*smoothstep(.25, .75, roughnessFactor));
  roughnessFactor = mix(roughnessFactor, roughnessFactor*.4 + .05, vdFilm);
}` : /* glsl */ `{
  vdGN = normalize(cross(dFdx(vWPos), dFdy(vWPos))); vdFilm = 0.;
  float vdW = uWet*${k.toFixed(3)}*mix(.4, 1., smoothstep(-.5, .55, vdGN.y));
  if (vdW > .001){
    float vdSteep = 1. - abs(vdGN.y), vdP = fn(vWPos.xz*1.9 + vWPos.y*2.7);
    // threads of water finding their way down a face
    float vdRun = vdSteep > .25 ? smoothstep(.55, .8, fn(vec2(dot(vWPos.xz, vec2(.71, .71))*11., vWPos.y*1.3 + uTime*1.1))*.6 + fn(vec2(dot(vWPos.xz, vec2(.71, -.71))*4., vWPos.y*.4 + uTime*.3))*.6)*vdSteep : 0.;
    vdFilm = vdW*clamp(.45 + .55*vdP + vdRun*.6, 0., 1.);
    diffuseColor.rgb *= mix(1., .56, vdW*(1. - metalnessFactor)*smoothstep(.25, .75, roughnessFactor));
    roughnessFactor = mix(roughnessFactor, roughnessFactor*.34 + .045, vdFilm); }
}`;
const WET_NORMAL = /* glsl */ `if (vdFilm > .05 && vdGN.y > .55){
    float vdD = length(vViewPosition); if (vdD < 34.){ vec3 vdR = rainRipple(vWPos.xz, uRain);
      normal = normalize(normal + (viewMatrix*vec4(vdR.x, 0., vdR.y, 0.)).xyz*(.22*vdFilm*smoothstep(.55, .9, vdGN.y)*smoothstep(34., 20., vdD))); } }
`;
// Where drops land. Every one throws up a bead or two of water that catches the light for a tenth of a second: on
// anything out in heavy rain that is a carpet of sparks, brightest where a light lies on the wet and along the path
// its reflection takes toward the eye. Four grids of cells, fine ones for what is near and coarse for what is far (a
// spark must cover a pixel to be seen at all): each cell holds one landing at a time.
/** How bright the sparks are for the light they stand in (x), and the sheen they leave where they are too small to tell apart (y). */
export const uSpark = { value: [9, 1] as [number, number] };
const GLINT_PARS = /* glsl */ `uniform float uPx; uniform vec2 uSpark;
float vdH3(vec3 p){ p = fract(p*vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y)*p.z); }
float vdGlintL(vec3 p, float c, float px, float rain){
  float w = smoothstep(.8, 2.1, px)*(1. - smoothstep(9., 22., px)); if (w <= 0.) return 0.;
  vec3 q = p*c, id = floor(q), f = fract(q) - .5; float h = vdH3(id);
  float tt = uTime*(5.5 + 5.*h) + h*31., k = floor(tt), ph = fract(tt), h2 = vdH3(id + k*1.37 + 7.);
  if (h2 > rain*.3) return 0.;
  vec3 j = vec3(fract(h2*17.3), fract(h2*71.7), fract(h2*313.1)) - .5; float d = length(f - j*.5);
  return w*smoothstep(.26, .06, d)*(1. - ph)*(1. - ph)*(.35 + 6.*pow(fract(h2*931.7), 5.));
}
`;
// A body in the rain is edged with what light the storm has: the wet on it turns toward the eye at its outline, and for
// the length of a stroke of lightning the whole outline is lit.
const RIM = /* glsl */ `#ifdef STANDARD
  { float vdF = 1. - saturate(dot(normal, geometryViewDir)); vdF *= vdF*vdF;
    outgoingLight += (vec3(.3, .39, .58)*.55 + uStormFlash.rgb*1.6)*vdF*uWet*(.35 + .65*smoothstep(-.4, .5, vdGN.y)); }
#endif
`;
const GLINT = /* glsl */ `#ifdef STANDARD
  if (uRain > .02){
    float vdUp = smoothstep(-.2, .5, vdGN.y), vdD = length(vViewPosition), vdPx = uPx/max(vdD, .3);
    if (vdUp > 0. && vdD < 90.){
      float vdG = vdGlintL(vWPos, 56., vdPx/56., uRain) + vdGlintL(vWPos + 3.7, 23., vdPx/23., uRain) + vdGlintL(vWPos + 9.1, 9.4, vdPx/9.4, uRain) + vdGlintL(vWPos + 17.3, 3.9, vdPx/3.9, uRain)*.8;
      // the light that falls here, whatever the surface would make of it; and what it mirrors of a light is sparks too
      vec3 vdK = max(material.diffuseContribution, vec3(.03));
      vec3 vdLi = reflectedLight.directDiffuse/vdK*.7 + reflectedLight.directSpecular*2.6 + reflectedLight.indirectDiffuse/vdK*.16;
      outgoingLight += vdLi*vdUp*(vdG*uSpark.x + .05*uRain*uSpark.y*smoothstep(4., 26., vdD))*smoothstep(90., 60., vdD);
    }
  }
#endif
`;
// How much of what a smooth wet surface mirrors is left to the reflection pass: that share of the sky's light is taken
// out here, and the pass puts back what is truly there to be mirrored (the sky itself, or whatever stands in its way).
const REFL = /* glsl */ `#ifdef STANDARD
  { float vdShare = smoothstep(.5, .86, 1. - material.roughness);
    vdRefl = vdShare*dot(EnvironmentBRDF(normal, geometryViewDir, material.specularColor, material.specularF90, material.roughness), vec3(.3333));
    reflectedLight.indirectSpecular *= 1. - vdShare; }
#endif
`;
const G_WRITE = /* glsl */ `
#ifdef STANDARD
  gNorm = vec4(inverseTransformDirection(normal, viewMatrix)*(1. + 3.*vdCalm), material.roughness + .02); gl_FragColor.a = 1. - clamp(vdRefl, 0., .98);
#else
  gNorm = vec4(0.);
#endif
`;

/** Layer patches onto a standard (or basic) material. Patches compose in order. */
export function patch<T extends Material>(m: T, ...patches: Patch[]): T {
  const prev = (m.userData.patches as Patch[] | undefined) ?? [];
  const own = prev.concat(patches);
  m.userData.patches = own;
  World.all.add(m);
  m.customProgramCacheKey = () => own.map((p) => p.key).join('+') + (World.patch ? '+' + World.patch.key : '') + (m.transparent ? '|t' : '|o');
  m.onBeforeCompile = (shader) => {
    const all = World.patch ? own.concat(World.patch) : own;
    for (const p of all) if (p.uniforms) Object.assign(shader.uniforms, p.uniforms);
    shader.uniforms.uTime = uTime; shader.uniforms.uWet = STORM.uWet; shader.uniforms.uRain = STORM.uRain; shader.uniforms.uPx = uPx; shader.uniforms.uSpark = uSpark; shader.uniforms.tNoise = uNoise; shader.uniforms.uStormFlash = STORM.uFlash;
    const join = (f: (p: Patch) => string | undefined): string => all.map(f).filter(Boolean).join('\n');
    const wet = all.reduce((a, p) => Math.min(a, p.wet ?? 1), 1), solid = !m.transparent, body = all.some((p) => p.body);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; uniform float uTime;\n' + join((p) => p.vsPars))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + join((p) => p.vsMove))
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        { vec4 vdW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          vdW = instanceMatrix*vdW;
        #endif
          vWPos = (modelMatrix*vdW).xyz; }\n` + join((p) => p.vsEnd),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + (body ? '#define VD_BODY\n' : '') + (all.some((p) => p.own) ? '#define VD_OWN\n' : '') + G_OUT + 'varying vec3 vWPos; uniform float uTime;\n' + GLSL_NOISE_TEX + BAYER + WET_PARS + GLINT_PARS + GLSL_RIPPLE + join((p) => p.fsPars))
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + join((p) => p.fsAlbedo))
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + ORM_METAL + join((p) => p.fsSurface) + '\n' + wetSurface(wet, body))
      .replace('#include <lights_fragment_begin>', LIGHTS_KEY)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + ORM_AO + (solid ? REFL : '') + join((p) => p.fsLight))
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + join((p) => p.fsNormal) + '\n' + (body ? '' : WET_NORMAL))
      .replace('#include <opaque_fragment>', (solid ? (body ? RIM : GLINT) : '') + '#include <opaque_fragment>')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + join((p) => p.fsEmissive))
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + join((p) => p.fsEnd) + (solid ? G_WRITE : '\ngNorm = vec4(0.);\n'));
    if (all.some((p) => p.centroid)) {
      const inside = (c: string): string => c.replace('varying vec3 vNormal;', 'centroid varying vec3 vNormal;');
      shader.vertexShader = shader.vertexShader.replace('#include <normal_pars_vertex>', inside(ShaderChunk.normal_pars_vertex));
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_pars_fragment>', inside(ShaderChunk.normal_pars_fragment));
    }
    const lod = all.reduce((a, p) => Math.max(a, p.lod ?? 0), 0);
    if (lod > 0) {
      const b = lod.toFixed(2);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_fragment>', ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )', `texture2D( map, vMapUv, ${b} )`))
        .replace('#include <normal_fragment_maps>', ShaderChunk.normal_fragment_maps.replace(/texture2D\( normalMap, vNormalMapUv \)/g, `texture2D( normalMap, vNormalMapUv, ${b} )`))
        .replace('#include <roughnessmap_fragment>', ShaderChunk.roughnessmap_fragment.replace('texture2D( roughnessMap, vRoughnessMapUv )', `texture2D( roughnessMap, vRoughnessMapUv, ${b} )`));
    }
  };
  m.needsUpdate = true;
  return m;
}

/**
 * Placed models. No two copies of a thing are quite alike: each takes a slightly different cast from where it stands.
 * And what stands near the blight (the Rent) goes the colour of ash, so wear has a cause and a direction.
 */
export const modelPatch: Patch = {
  key: 'model',
  uniforms: { uBlight },
  vsPars: 'varying vec3 vdCast;',
  vsMove: /* glsl */ `{ float h = fract(sin(dot(modelMatrix[3].xz, vec2(12.9898, 78.233)))*43758.5453), h2 = fract(h*61.7);
    vdCast = mix(vec3(.84, .86, .9), vec3(1.1, 1.05, .98), h)*(.92 + .16*h2); }`,
  fsPars: 'varying vec3 vdCast; uniform vec4 uBlight;',
  fsAlbedo: /* glsl */ `{ diffuseColor.rgb *= vdCast;
    float vdB = uBlight.w > 0. ? smoothstep(uBlight.w, uBlight.z, distance(vWPos.xz, uBlight.xy)) : 0.;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(.3, .5, .2)))*vec3(.8, .78, .94), vdB*.65); }`,
};

/** A ShaderMaterial in Voidlight's idiom: shared time uniform, vertex colours on. */
export function fxMat(o: {
  vertexShader: string; fragmentShader: string; uniforms?: Record<string, IUniform>; side?: number; vertexColors?: boolean;
}): ShaderMaterial {
  const m = new ShaderMaterial({
    uniforms: Object.assign({ uTime }, o.uniforms ?? {}), vertexShader: o.vertexShader, fragmentShader: o.fragmentShader,
    vertexColors: o.vertexColors !== false,
  });
  if (o.side !== undefined) m.side = o.side as never;
  return m;
}
