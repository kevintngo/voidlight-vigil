// The HDR post chain, for an eye that stands in the world: the storm sky, ambient occlusion and reflections from a
// buffer of normals, the air itself marched for mist, shafts of light and lightning, rain far off laid in as sheets,
// then depth of field, bloom, water on the lens and a filmic grade. The noisy passes run at half size and are filtered;
// a last pass sharpens the picture up to the size of the screen.
import { Color, Matrix4, Vector2, Vector3, Vector4, type IUniform, type Texture } from 'three';
import { GLSL_NOISE_TEX, GLSL_ROOF, GLSL_SKY, LENS, ROOF, STORM, uNoise, uRes, uTime } from '../uniforms';
import { CAM, VIEW, VIEW_PROJ } from '../view';

/** Real lights in the pool. The last few are held by the knight's spells (see `pin` in lights.ts). */
export const POOL_N = 24;
export const HAZE_N = 6;

type U = Record<string, IUniform>;

export const PASS_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

/** Camera uniforms shared by every depth-aware pass. */
export const CAMU: U = {
  uRes, uNear: { value: VIEW.near }, uFar: { value: VIEW.far }, uTime, tDepth: { value: null },
  uCamPos: { value: CAM.pos }, uCamRight: { value: CAM.right }, uCamUp: { value: CAM.up }, uCamDir: { value: CAM.fwd },
  /** tan of half the field of view, across and up */
  uTan: { value: new Vector2(1, 0.5) },
  /** world units the view spans at the knight's distance: what the effects written for a flat view size themselves by */
  uFrustum: { value: new Vector2(16, 9) },
  uViewProj: { value: VIEW_PROJ },
};
/**
 * The effects (src/vfx, src/spells) were written for a view whose rays all ran one way: `planeAt(uv) + uCamFwd*viewZ(uv)`
 * was the point a pixel shows. The same words still say it here: every ray starts at the eye, `uCamFwd` is this pixel's
 * own ray, and `viewZ` is how far along it the scene stands.
 */
export const GLSL_CAM = /* glsl */ `
uniform vec2 uRes; uniform float uNear, uFar, uTime; uniform vec3 uCamPos, uCamRight, uCamUp, uCamDir; uniform vec2 uTan, uFrustum; uniform mat4 uViewProj; uniform sampler2D tDepth; varying vec2 vUv;
// Depth is read at the centre of the texel a point falls in. The half-size passes stand exactly on the corners between
// four depth texels, where 'nearest' is decided by rounding error: neighbouring reads then disagree about which texel
// they mean, and the occlusion drawn from it shows as faint lines across every floor.
vec2 texel(vec2 uv){ return (floor(uv*uRes + .25) + .5)/uRes; }
/* depth along the way the eye looks */
float linZ(float d){ return uNear*uFar/(uFar - d*(uFar - uNear)); }
float eyeZ(vec2 uv){ return linZ(texture2D(tDepth, texel(uv)).x); }
vec3 rayDir(vec2 uv){ vec2 n = (uv*2. - 1.)*uTan; return normalize(uCamDir + uCamRight*n.x + uCamUp*n.y); }
/* how much longer a pixel's ray is than its depth */
float rayK(vec2 uv){ vec2 n = (uv*2. - 1.)*uTan; return sqrt(1. + dot(n, n)); }
/* how far along its own ray a pixel's scene stands */
float viewZ(vec2 uv){ return eyeZ(uv)*rayK(uv); }
vec3 planeAt(vec2 uv){ return uCamPos; }
vec3 worldAt(vec2 uv){ return uCamPos + rayDir(uv)*viewZ(uv); }
/* a point in the eye's own frame (x right, y up, z ahead), and back to the screen */
vec3 eyeAt(vec2 uv, float z){ return vec3((uv*2. - 1.)*uTan*z, z); }
vec2 eyeUv(vec3 p){ return p.xy/(p.z*uTan)*.5 + .5; }
/* a world point on the screen: xy in 0..1, z its depth ahead of the eye */
vec3 toScreen(vec3 p){ vec3 d = p - uCamPos; float z = dot(d, uCamDir); return vec3(vec2(dot(d, uCamRight), dot(d, uCamUp))/(max(z, 1e-3)*uTan)*.5 + .5, z); }
float sat(float x){ return clamp(x, 0., 1.); }
// a 4x4 ordered pattern: the half-size passes jitter with it and a 4x4 filter then removes it exactly
float b16(vec2 p){ vec2 a = floor(mod(p, 4.)); float x = a.x, y = a.y; float v = mod(x, 2.)*8. + mod(y, 2.)*4. + mod(x + y, 2.)*2.; v += floor(x/2.)*2. + floor(y/2.)*1. + mod(floor(x/2.) + floor(y/2.), 2.)*.5; return fract(v/16. + .03125); }
/*
 * A line in the world as the picture shows it, measured in metres at its own distance: where this pixel is (s) and
 * where the line's two ends are (a, b). False when all of it is behind the eye.
 */
bool segPlane(vec3 A, vec3 B, vec2 uv, out vec2 s, out vec2 a, out vec2 b){
  vec3 da = A - uCamPos, db = B - uCamPos; float za = dot(da, uCamDir), zb = dot(db, uCamDir);
  s = a = b = vec2(0.);
  if (max(za, zb) < .3) return false;
  if (za < .3){ da = mix(da, db, (.3 - za)/(zb - za)); za = .3; } else if (zb < .3){ db = mix(db, da, (.3 - zb)/(za - zb)); zb = .3; }
  float zr = .5*(za + zb);
  a = vec2(dot(da, uCamRight), dot(da, uCamUp))/za*zr; b = vec2(dot(db, uCamRight), dot(db, uCamUp))/zb*zr; s = (uv*2. - 1.)*uTan*zr;
  return true;
}
/* how far a pixel is from a point of the world across the picture, in metres at that point's distance */
vec2 offPlane(vec3 A, vec2 uv){ vec3 d = A - uCamPos; float z = max(dot(d, uCamDir), .3); return (uv*2. - 1.)*uTan*z - vec2(dot(d, uCamRight), dot(d, uCamUp)); }
#define uCamFwd rayDir(gl_FragCoord.xy/uRes)
`;

// ------------------------------------------------------------------ the effects layer (spells, and the marks they leave)
/**
 * Shared by every effect shader (src/vfx). The layer is drawn after the scene into its own target, so an effect can
 * read the scene's depth (to end behind walls and to lie on the ground) and its colour (to refract or stain it).
 */
export const FXU: U = Object.assign({ tScene: { value: null }, uFrame: { value: 0 }, uKnight: { value: new Vector4(0, -99, 0, 0) } }, CAMU);

// ------------------------------------------------------------------ sky: the storm the land hangs under
export const SKY_U: U = { uCloud: STORM.uCloud, uKeyDir: STORM.uKeyDir, uSkyGlow: STORM.uSkyGlow, uFogCol: STORM.uFogCol, uFlash: STORM.uFlash, uFlashDir: STORM.uFlashDir, uSky: STORM.uSky, tMoon: STORM.tMoon, tNeb: STORM.tNeb };
export const SKYU: U = Object.assign({ uTime, uRes, uGain: { value: 1 }, uCamRight: CAMU.uCamRight, uCamUp: CAMU.uCamUp, uCamDir: CAMU.uCamDir, uTan: CAMU.uTan }, SKY_U);
export const SKY_VS = 'void main(){ gl_Position = vec4(position.xy, 1., 1.); }';
export const SKY_FS = /* glsl */ `
uniform float uTime, uGain; uniform vec2 uRes, uTan; uniform vec3 uCamRight, uCamUp, uCamDir;
${GLSL_SKY}
void main(){
  vec2 n = (gl_FragCoord.xy/uRes*2. - 1.)*uTan;
  gl_FragColor = vec4(stormSky(normalize(uCamDir + uCamRight*n.x + uCamUp*n.y))*uGain, 1.);
}`;

/** The second colour buffer the scene writes: xyz the surface's normal in the world, w its roughness (+0.02; 0 where nothing wrote one). */
const GLSL_GBUF = /* glsl */ `
uniform sampler2D tNorm;
/* a pixel's normal in the eye's frame: the one its surface wrote, or failing that the one its depth implies */
vec3 eyeNormal(vec2 uv, vec3 P, float z0, out float rough){
  vec4 g = texture2D(tNorm, uv);
  if (g.w > .001){ vec3 n = normalize(g.xyz); rough = g.w - .02; return vec3(dot(n, uCamRight), dot(n, uCamUp), dot(n, uCamDir)); }
  rough = .6; vec2 px = 1./uRes;
  vec3 l = eyeAt(uv - vec2(px.x, 0.), eyeZ(uv - vec2(px.x, 0.))), r = eyeAt(uv + vec2(px.x, 0.), eyeZ(uv + vec2(px.x, 0.)));
  vec3 d = eyeAt(uv - vec2(0., px.y), eyeZ(uv - vec2(0., px.y))), u = eyeAt(uv + vec2(0., px.y), eyeZ(uv + vec2(0., px.y)));
  vec3 dx = abs(r.z - z0) < abs(z0 - l.z) ? r - P : P - l, dy = abs(u.z - z0) < abs(z0 - d.z) ? u - P : P - d;
  vec3 n = normalize(cross(dy, dx)); return n.z > 0. ? -n : n;
}
`;

// ------------------------------------------------------------------ ambient occlusion (half size)
export const AOU: U = Object.assign({ tNorm: { value: null }, uN: { value: 10 }, uRad: { value: 0.9 }, uStr: { value: 1.25 } }, CAMU);
export const AO_FS = /* glsl */ `${GLSL_CAM}${GLSL_GBUF}
uniform int uN; uniform float uRad, uStr;
void main(){
  float d0 = texture2D(tDepth, texel(vUv)).x; if (d0 > .99999){ gl_FragColor = vec4(1.); return; }
  float z0 = linZ(d0), rough; vec3 P = eyeAt(vUv, z0), n = eyeNormal(vUv, P, z0, rough);
  // the reach is a length in the world, so far off it covers few pixels and close to the eye it is held to a share of the screen
  float ppm = uRes.y/(2.*uTan.y*z0), rpx = clamp(uRad*ppm, 2.5, uRes.y*.11), rw = rpx/ppm;
  float b = b16(gl_FragCoord.xy), ang = b*6.2831853, occ = 0., bias = .012*rw + z0*.0016;
  for (int i = 0; i < uN; i++){ float fi = float(i) + fract(b*5. + .31), a = ang + fi*2.39996; vec2 uv = vUv + vec2(cos(a), sin(a))*sqrt(fi/float(uN))*rpx/uRes;
    float zs = eyeZ(uv); vec3 v = eyeAt(uv, zs) - P; float dd = dot(v, v);
    occ += max(0., dot(n, v) - bias)*rw/(dd + .012*rw*rw)*smoothstep(rw*2., rw*.7, abs(zs - z0)); }
  gl_FragColor = vec4(clamp(1. - uStr*occ/float(uN), 0., 1.));
}`;

// ------------------------------------------------------------------ 4x4 depth-aware filter for the half-size passes
export const BLURU: U = Object.assign({ tIn: { value: null }, uInPx: { value: new Vector2() }, uSharp: { value: 14 } }, CAMU);
export const BLUR_FS = /* glsl */ `${GLSL_CAM}
uniform sampler2D tIn; uniform vec2 uInPx; uniform float uSharp;
void main(){
  // Neighbours count by how far they are from this pixel's own surface, not from its depth: a floor gets deeper row by
  // row, and weighing by depth alone leans the average toward some rows of the 4x4 dither it is meant to cancel.
  float z0 = eyeZ(vUv), k = uSharp/z0; vec2 slope = clamp(vec2(dFdx(z0), dFdy(z0)), -.2*z0, .2*z0); vec4 acc = vec4(0.); float ws = 0.;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++){ vec2 o = vec2(float(x), float(y)) - 1.5, uv = vUv + o*uInPx; float w = 1./(1. + abs(eyeZ(uv) - z0 - dot(slope, o))*k); acc += texture2D(tIn, uv)*w; ws += w; }
  gl_FragColor = acc/ws;
}`;

// ------------------------------------------------------------------ reflections: wet rock, standing water (half size)
export const SSRU: U = Object.assign({ tScene: { value: null }, tFx: { value: null }, tNorm: { value: null }, uSSR: { value: 20 }, uRoofA: ROOF.uRoofA, uRoofB: ROOF.uRoofB, uRoofCol: ROOF.uRoofCol }, CAMU, SKY_U);
export const SSR_FS = /* glsl */ `${GLSL_CAM}${GLSL_GBUF}
uniform sampler2D tScene, tFx; uniform int uSSR; uniform vec3 uRoofCol;
${GLSL_SKY}${GLSL_ROOF}
void main(){
  float refl = sat(1. - texture2D(tScene, vUv).a), d = texture2D(tDepth, texel(vUv)).x;
  if (refl < .012 || d > .99999){ gl_FragColor = vec4(0.); return; }
  float z0 = linZ(d), rough; vec3 P = eyeAt(vUv, z0), V = normalize(P), N = eyeNormal(vUv, P, z0, rough);
  // no wet surface is a mirror: each ray leaves a little off the true way, the more the rougher it is, and the filter
  // that follows gathers sixteen of them
  float jit = b16(gl_FragCoord.xy), ja = fract(jit*7.31 + .37)*6.2831853, jr = min(rough*rough*sqrt(jit)*1.6, .12);
  vec3 T1 = normalize(cross(N, abs(N.y) < .9 ? vec3(0., 1., 0.) : vec3(1., 0., 0.))), T2 = cross(N, T1);
  vec3 R = reflect(V, normalize(N + (T1*cos(ja) + T2*sin(ja))*jr)); if (dot(R, N) < .02) R = normalize(R + N*(.04 - dot(R, N)));
  float tmax = min(70., z0*3. + 10.), t0 = 0., hit = 0., behind = 0.; vec2 huv = vUv;
  for (int i = 1; i <= uSSR; i++){
    float t = tmax*pow((float(i) - jit*.85)/float(uSSR), 2.1); vec3 Q = P + R*t;
    if (Q.z < uNear*3.) break;
    vec2 suv = eyeUv(Q); if (suv.x < 0. || suv.x > 1. || suv.y < 0. || suv.y > 1.) break;
    float zs = eyeZ(suv), bias = .03 + Q.z*.004;
    if (Q.z > zs + bias){
      if (Q.z - zs < .35 + t*.16 + Q.z*.03){
        float a = t0, b = t;
        for (int k = 0; k < 5; k++){ float m = (a + b)*.5; vec3 M = P + R*m; if (M.z > eyeZ(eyeUv(M)) + bias) b = m; else a = m; }
        huv = eyeUv(P + R*b); hit = 1.; break; }
      behind = 1.; }
    else behind = 0.;
    t0 = t; }
  // what no ray found on the screen is the sky's to give: the storm itself lies in every pool
  vec3 rc = stormSky(uCamRight*R.x + uCamUp*R.y + uCamDir*R.z)*(1. - .7*behind);
  // (under a roof there is no sky to give: what a ray does not find there is the dark of the hall)
  rc = mix(rc, uRoofCol, roofed(uCamPos + uCamRight*P.x + uCamUp*P.y + uCamDir*P.z));
  if (hit > 0.){ vec4 fx = texture2D(tFx, huv); vec3 hc = max(texture2D(tScene, huv).rgb*fx.a + fx.rgb, 0.);
    // (one ray in sixteen that finds a flame is a spark on the floor, not the flame's reflection: the rougher the floor,
    // the less of a bright thing any one ray may bring back)
    float hl = max(hc.r, max(hc.g, hc.b)); hc *= min(1., mix(14., 1.4, smoothstep(.05, .32, rough))/max(hl, 1e-4));
    vec2 e = smoothstep(vec2(0.), vec2(.07), huv)*smoothstep(vec2(1.), vec2(.93), huv); rc = mix(rc, hc, e.x*e.y); }
  gl_FragColor = vec4(rc, 1.);
}`;

// ------------------------------------------------------------------ the air: rain haze, mist, shafts, lightning (half size)
export const VOLU: U = Object.assign({
  /** how strongly a lamp's glow shows in the air */
  uDensity: { value: 0.055 },
  /** how much of the rain's haze there is per metre, and how fast it thins with height above uFogY */
  uFog: { value: 0.0075 }, uFogY: { value: 4 },
  /** how fast that haze thins with height (per metre), and how many times over the air shows the light it holds */
  uFogH: { value: 0.055 }, uAir: { value: 1 },
  /**
   * Snow the wind carries along the ground, where a place has it: a low drift that lies on the ground whatever its
   * height, torn into streamers along the wind. uLow: how much of it there is to a metre (0: none), one over the
   * height it reaches (m), how far from the eye it is drawn (m). uLowW: the way the wind goes (x, z) and how far it has
   * carried the drift (m). tLowH: the ground's height in metres over uLowRect (x0, z0, 1 / width, 1 / depth).
   */
  uLow: { value: new Vector4(0, 1, 120, 0) }, uLowW: { value: new Vector4(1, 0, 0, 0) }, tLowH: { value: null }, uLowRect: { value: new Vector4(0, 0, 1, 1) },
  uMist: { value: 0.2 }, uMistCol: { value: new Color(0.3, 0.4, 0.6) },
  uPL: { value: Array.from({ length: POOL_N }, () => new Vector4()) }, uPLc: { value: Array.from({ length: POOL_N }, () => new Vector3()) },
  /**
   * 1: mist lies on natural ground. tFieldA holds what the ground is (four weights, one colour of mist each: uMistB),
   * tFieldB its height and the distance to the edge of the land, over uFieldRect (x0, z0, 1 / size). See
   * src/world/fray/field.ts for the encodings.
   */
  uGround: { value: 0 }, tFieldA: { value: null }, tFieldB: { value: null }, uFieldRect: { value: new Vector4(0, 0, 1, 1) },
  uMistB: { value: [new Color(0, 0, 0), new Color(0, 0, 0), new Color(0, 0, 0), new Color(0, 0, 0)] },
  /** the key light's shadow map, and what carries a world point into it */
  tShadow: { value: null }, uShadowMat: { value: new Matrix4() }, uShadowOn: { value: 0 },
  /** how far to either side (m) the air looks for the key's shadow: in thick air a shaft's edge is soft, and one drawn hard is a pane of glass */
  uShadowSoft: { value: 0 },
  /**
   * Under a roof the air is still and holds its dust: what of the key's light comes in through a breach or a door
   * shows in it as a shaft. x: how many times over the key lights the air there (0: as anywhere); y: the height by which
   * that has died away (the roof's own height: over it the air is the night's again).
   */
  uShaft: { value: new Vector2(0, 0) }, uRoofA: ROOF.uRoofA, uRoofB: ROOF.uRoofB,
  /** the round hall's roof is a dome, and higher than the other: where it springs from (y), how far it rises, the hall's radius (0: it has none), and how many times over the key lights the air under it */
  uShaftB: { value: new Vector4(0, 0, 0, 0) },
  /**
   * Mist lying on a floor under a roof, where there is standing water: still, thin and in rags. x: how much of it to a
   * metre (0: none); y: one over the height it lies to (m); z: how far it has crept (it hardly moves).
   */
  uPool: { value: new Vector3(0, 1, 0) },
  uVolN: { value: 20 }, tNoise: uNoise,
  uKeyDir: STORM.uKeyDir, uKeyCol: STORM.uKeyCol, uFogCol: STORM.uFogCol, uFlash: STORM.uFlash, uFlashDir: STORM.uFlashDir, uDrift: STORM.uDrift, uRain: STORM.uRain,
}, CAMU);
export const VOL_FS = /* glsl */ `${GLSL_CAM}
uniform vec3 uMistCol, uKeyDir, uKeyCol, uFogCol, uFlashDir; uniform float uDensity, uMist, uFog, uFogY, uFogH, uAir, uShadowOn, uShadowSoft, uRain; uniform vec4 uFlash; uniform vec2 uDrift; uniform int uVolN;
uniform vec4 uLow, uLowW, uLowRect; uniform sampler2D tLowH;
uniform vec4 uPL[${POOL_N}]; uniform vec3 uPLc[${POOL_N}];
uniform float uGround; uniform sampler2D tFieldA, tFieldB; uniform vec4 uFieldRect; uniform vec3 uMistB[4]; uniform vec2 uShaft; uniform vec4 uShaftB; uniform vec3 uPool;
${GLSL_ROOF}
uniform highp sampler2DShadow tShadow; uniform mat4 uShadowMat;
${GLSL_NOISE_TEX}
/* how much of what a drop or a bead of mist scatters goes this way (1 on the whole) */
float phase(float c, float g){ float g2 = g*g; return (1. - g2)/pow(1. + g2 - 2.*g*c, 1.5); }
void main(){
  float d = texture2D(tDepth, texel(vUv)).x; vec3 rd = rayDir(vUv), O = uCamPos; float tScene = d > .99999 ? 1e5 : linZ(d)*rayK(vUv);
  // a lamp's glow in the air, in closed form
  vec3 glow = vec3(0.);
  for (int i = 0; i < ${POOL_N}; i++){ vec3 lc = uPLc[i]; if (lc.r + lc.g + lc.b < .0005) continue;
    vec3 o2 = uPL[i].xyz - O; float bb = dot(o2, rd), hh = max(0., dot(o2, o2) - bb*bb), rg = uPL[i].w; if (hh > rg*rg) continue;
    float q = sqrt(hh + .4), tE = min(tScene, bb + rg), tS = max(bb - rg, 0.); if (tE <= tS) continue;
    float f = 1. - sqrt(hh)/rg; glow += lc*(atan((tE - bb)/q) - atan((tS - bb)/q))/q*uDensity*.0075*f*f; }
  // the air itself, walked from the eye to whatever stands in the way: the steps lengthen as they go
  float cK = dot(rd, uKeyDir), phK = phase(cK, .62)*.55 + phase(cK, -.2)*.45, phF = phase(dot(rd, uFlashDir), .45);
  float tEnd = min(tScene, 260.), j = b16(gl_FragCoord.xy), tp = 0., T = 1., fog = uFog*(.55 + .6*uRain); vec3 S = vec3(0.);
  for (int i = 0; i < uVolN; i++){
    float t1 = tEnd*pow((float(i) + 1.)/float(uVolN), 1.8), dt = t1 - tp, t = tp + dt*j; tp = t1;
    vec3 p = O + rd*t;
    // rain comes in sheets that the wind walks across the land, and all of it thins with height
    float dens = fog*(.5 + 1.05*fn((p.xz - uDrift)*.03 + p.y*.018))*exp(-max(p.y - uFogY, 0.)*uFogH);
    vec3 own = vec3(0.);
    if (uLow.x > 0. && t < uLow.z){
      // snow going along the ground on the wind: it keeps to the ground, lifts in tongues, and comes in streamers
      // many times longer than they are wide, which go by faster than the eye walks
      float dy = p.y - texture2D(tLowH, (p.xz - uLowRect.xy)*uLowRect.zw).r;
      if (dy < 7.){ vec2 lw = vec2(dot(p.xz, uLowW.xy) - uLowW.z, dot(p.xz, vec2(-uLowW.y, uLowW.x)));
        float n = fn(lw*vec2(.05, .3))*.62 + fn(lw*vec2(.16, .85) + vec2(uLowW.z*.35, p.y*.7))*.38, lift = .55 + 1.1*fn(lw*vec2(.03, .11) + 7.3);
        dens += uLow.x*smoothstep(.34, .72, n)*exp(-max(dy, 0.)*uLow.y/lift)*smoothstep(uLow.z, uLow.z*.55, t)*(1. - roofed(p)); } }
    if (uPool.x > 0. && t < 120.){ float rf = roofed(p);
      if (rf > 0.){ float dy = p.y - texture2D(tLowH, (p.xz - uLowRect.xy)*uLowRect.zw).r;
        if (dy < 6.){ vec2 q = p.xz*.09 + vec2(uPool.z, -uPool.z*.6);
          dens += uPool.x*smoothstep(.28, .74, fn(q)*.62 + fn(q*2.6 + vec2(-uPool.z*1.7, p.y*.6))*.38)*exp(-max(dy, 0.)*uPool.y)*rf; } } }
    if (uGround > .5){ vec2 fu = (p.xz - uFieldRect.xy)*uFieldRect.z;
      if (fu.x > 0. && fu.x < 1. && fu.y > 0. && fu.y < 1. && p.y > -9. && p.y < 14.){ vec4 A = texture2D(tFieldA, fu), F = texture2D(tFieldB, fu);
        // mist lies thickest in the hollows and on standing water, takes its colour from what it lies on, and where the
        // land ends it pours over the lip and thins to nothing a few metres out
        float past = max((.5 - F.g)*16., 0.), dy = p.y - (F.r*12. - 6. - past*(.4 + past*.3));
        float md = exp(-max(dy, 0.)*1.25 + min(dy, 0.)*1.1)*exp(-past*1.3)*smoothstep(5., 2., past)*(.5 + F.b*1.3)*smoothstep(.3, .82, ffbm((p.xz - uDrift*.35)*.13 + p.y*.2));
        float wS = max(0., 1. - A.r - A.g - A.b - A.a);
        own = (uMistCol*wS + uMistB[0]*A.r + uMistB[1]*A.g + uMistB[2]*A.b + uMistB[3]*A.a)*md*uMist*.055; dens += md*uMist*.035; } }
    float sh = 1.;
    if (uShadowOn > .5 && t < 110.){ float fi = float(i);
      // (the same 4x4 pattern the walk is jittered with, a different turn of it for each step and each way: the 4x4 filter takes it out again, as noise it would not)
      vec3 ps = uShadowSoft > 0. ? p + (vec3(b16(gl_FragCoord.xy + vec2(fi, 2.*fi + 1.)), b16(gl_FragCoord.xy + vec2(3.*fi + 2., fi)), b16(gl_FragCoord.xy + vec2(2.*fi + 3., 3.*fi + 2.))) - .5)*uShadowSoft*2. : p;
      vec4 sc = uShadowMat*vec4(ps, 1.); vec3 s3 = sc.xyz/sc.w;
      if (s3.x > 0. && s3.x < 1. && s3.y > 0. && s3.y < 1. && s3.z < 1.) sh = texture(tShadow, vec3(s3.xy, s3.z - .0015)); }
    float a = 1. - exp(-dens*dt);
    if (uShaft.x > 0. && sh > 0.){ float top = uShaft.y, much = uShaft.x;
      if (uShaftB.z > 0.){ float rr = distance(p.xz, uRoofB.xy)/uShaftB.z; if (rr < 1.){ top = uShaftB.x + uShaftB.y*sqrt(1. - rr*rr); much = uShaftB.w; } }
      if (p.y < top) sh *= 1. + much*roofed(p)*smoothstep(top, top - 6., p.y); }
    S += T*(((uFogCol + uKeyCol*phK*sh)*uAir + uFlash.rgb*phF*.45)*a + own*dt); T *= 1. - a;
  }
  // and past where the walk ends, the rest is one even haze
  if (tScene > tEnd){ float a = 1. - exp(-fog*.45*exp(-max(O.y + rd.y*300. - uFogY, 0.)*.03)*(min(tScene, 900.) - tEnd)); S += T*((uFogCol + uKeyCol*phK*.5)*uAir + uFlash.rgb*phF*.45)*a; T *= 1. - a; }
  gl_FragColor = vec4(S + glow, T);
}`;

// ------------------------------------------------------------------ resolve: occlusion, reflections, the air, far rain, heat haze
export const RESU: U = Object.assign({
  tScene: { value: null }, tAO: { value: null }, tSSR: { value: null }, tVol: { value: null }, tFx: { value: null },
  uHaze: { value: Array.from({ length: HAZE_N }, () => new Vector4()) }, uAOk: { value: 1 },
  /** world heights between which geometry sinks into the dark below the land, and how far */
  uAbyss: { value: new Vector3(-7, -46, 0.96) }, uAbyssCol: { value: new Color(0.004, 0.006, 0.014) },
  /** streaks of falling rain, tiling: what the far sheets of it are drawn from */
  tStreak: { value: null }, tGn: { value: null }, tNoise: uNoise,
  uRain: STORM.uRain, uWind: STORM.uWind, uFall: STORM.uFall, uKeyDir: STORM.uKeyDir, uKeyCol: STORM.uKeyCol, uFogCol: STORM.uFogCol, uFlash: STORM.uFlash,
}, CAMU);
export const RESOLVE_FS = /* glsl */ `${GLSL_CAM}
uniform sampler2D tScene, tAO, tSSR, tVol, tFx, tStreak, tGn; uniform vec4 uHaze[${HAZE_N}]; uniform float uAOk, uRain; uniform vec3 uAbyss, uAbyssCol, uFall, uKeyDir, uKeyCol, uFogCol; uniform vec4 uWind, uFlash;
${GLSL_NOISE_TEX}
void main(){
  vec2 uv = vUv; vec2 hz = vec2(0.); float asp = uRes.x/uRes.y;
  for (int i = 0; i < ${HAZE_N}; i++){ vec4 h = uHaze[i]; if (h.w <= 0.) continue; vec2 dd = uv - h.xy; dd.x *= asp; if (dd.y < -.01 || dd.y > h.z*4.) continue;
    float f = exp(-dd.x*dd.x/(h.z*h.z))*smoothstep(-.01, .02, dd.y)*(1. - dd.y/(h.z*4.)); hz += f*h.w*(vec2(fn(uv*vec2(70., 45.) + vec2(0., -uTime*2.2)), fn(uv*vec2(55., 60.) + vec2(3., -uTime*1.7))) - .5); }
  uv += hz*.014;
  vec4 sc = texture2D(tScene, uv); vec3 col = sc.rgb; float d = texture2D(tDepth, uv).x; vec3 rd = rayDir(uv); float dist = d > .99999 ? 1e5 : linZ(d)*rayK(uv);
  float lum = dot(col, vec3(.3, .5, .2)); col *= mix(1., texture2D(tAO, uv).r, uAOk*(1. - sat(lum*.25)));
  col += texture2D(tSSR, uv).rgb*sat(1. - sc.a);
  if (d < .99999){ vec3 P = uCamPos + rd*dist; col = mix(col, uAbyssCol, smoothstep(uAbyss.x, uAbyss.y, P.y)*uAbyss.z); }
  // the air between: what it takes away, and the light it holds
  vec4 air = texture2D(tVol, uv); col = col*air.a + air.rgb;
  // Rain far off is no longer drops: it is sheets of fine streaks, each sheet standing at its own distance round the
  // eye and hidden by whatever is nearer. They lean with the wind, as seen from here: across the view, not along it.
  float level = length(rd.xz), el = rd.y/max(level, 1e-3), az = atan(rd.x, rd.z);
  if (uRain > .01 && level > .2){
    float lean = dot(uWind.xz, vec2(cos(az), -sin(az)))*length(uFall.xz)/max(-uFall.y, 1.), cK = max(dot(rd, uKeyDir), 0.);
    vec3 lit = uFogCol*2.6 + uKeyCol*(.25 + 2.2*cK*cK*cK*cK) + uFlash.rgb*1.3; float veil = 0.;
    for (int L = 0; L < 4; L++){ float fl = float(L), ld = 7.*pow(2.6, fl), reps = 5. + fl*4.;
      vec2 q = vec2((az + el*lean)*reps*.159155 + fl*.37, el*ld*(.03 + .012*fl) + uTime*(.9 - .13*fl) + fl*.21);
      float s = texture2D(tStreak, q).r;
      veil += s*smoothstep(ld*.8, ld*1.25, dist)*exp(-ld*.004)*(1. - .15*fl); }
    col += lit*veil*uRain*.055*smoothstep(.2, .5, level)*air.a;
  }
  // the knight's spells and the marks they leave: rgb is their light, alpha what they let through of the scene
  vec4 fx = texture2D(tFx, uv); col = max(col*fx.a + fx.rgb, 0.);
  // (alpha: how much of the last pass's sharpening this pixel is spared, which its surface wrote as the length of its normal)
  gl_FragColor = vec4(col, sat((length(texture2D(tGn, uv).xyz) - 1.03)*3.));
}`;

// ------------------------------------------------------------------ the image pyramid (bloom and the depth-of-field blur)
export const PYRU: U = { tColor: { value: null }, tLow: { value: null }, uPx: { value: new Vector2() }, uKaris: { value: 0 }, uSpread: { value: 0.62 } };
export const PYR_DOWN_FS = /* glsl */ `uniform sampler2D tColor; uniform vec2 uPx; uniform float uKaris; varying vec2 vUv;
vec3 T(float x, float y){ return texture2D(tColor, vUv + uPx*vec2(x, y)).rgb; }
float kw(vec3 c){ return 1./(1. + max(c.r, max(c.g, c.b))); }
void main(){
  vec3 a = T(-2., -2.), b = T(0., -2.), c = T(2., -2.), d = T(-2., 0.), e = T(0., 0.), f = T(2., 0.), g = T(-2., 2.), h = T(0., 2.), i = T(2., 2.);
  vec3 j = T(-1., -1.), k = T(1., -1.), l = T(-1., 1.), m = T(1., 1.);
  vec3 g0 = (j + k + l + m)*.25, g1 = (a + b + d + e)*.25, g2 = (b + c + e + f)*.25, g3 = (d + e + g + h)*.25, g4 = (e + f + h + i)*.25, o;
  if (uKaris > .5){ float w0 = kw(g0)*.5, w1 = kw(g1)*.125, w2 = kw(g2)*.125, w3 = kw(g3)*.125, w4 = kw(g4)*.125; o = (g0*w0 + g1*w1 + g2*w2 + g3*w3 + g4*w4)/(w0 + w1 + w2 + w3 + w4); }
  else o = g0*.5 + (g1 + g2 + g3 + g4)*.125;
  gl_FragColor = vec4(o, 1.);
}`;
export const PYR_UP_FS = /* glsl */ `uniform sampler2D tColor, tLow; uniform vec2 uPx; uniform float uSpread; varying vec2 vUv;
vec3 T(float x, float y){ return texture2D(tLow, vUv + uPx*vec2(x, y)).rgb; }
void main(){
  vec3 lo = (T(-1., -1.) + T(1., -1.) + T(-1., 1.) + T(1., 1.))*.0625 + (T(0., -1.) + T(-1., 0.) + T(1., 0.) + T(0., 1.))*.125 + T(0., 0.)*.25;
  gl_FragColor = vec4(mix(texture2D(tColor, vUv).rgb, lo, uSpread), 1.);
}`;

// ------------------------------------------------------------------ the lens: what is out of focus, as a lens draws it
/**
 * Depth of field as a wide lens makes it: every point out of focus becomes a disc of even light, not a smear, so a
 * bright point far off or close to the glass stands as a clean disc, and an anamorphic squeeze makes each disc an
 * upright oval. Two passes at half size: the picture with each pixel's blur radius beside it, then the gathering.
 */
export const DOFINU: U = Object.assign({ tColor: { value: null }, uFocus: LENS.uFocus, uApert: LENS.uApert, uMaxR: LENS.uMaxR, uBand: LENS.uBand, uFore: LENS.uFore }, CAMU);
export const DOFIN_FS = /* glsl */ `${GLSL_CAM}
uniform sampler2D tColor; uniform float uFocus, uApert, uMaxR, uBand, uFore;
void main(){
  vec2 o = .5/uRes;
  vec3 c = (texture2D(tColor, vUv + vec2(-o.x, -o.y)).rgb + texture2D(tColor, vUv + vec2(o.x, -o.y)).rgb + texture2D(tColor, vUv + vec2(-o.x, o.y)).rgb + texture2D(tColor, vUv + vec2(o.x, o.y)).rgb)*.25;
  // of the four it covers, the nearest surface decides: an edge in front keeps its own focus
  float z = min(min(eyeZ(vUv + vec2(-o.x, -o.y)), eyeZ(vUv + vec2(o.x, -o.y))), min(eyeZ(vUv + vec2(-o.x, o.y)), eyeZ(vUv + vec2(o.x, o.y))));
  float h = uRes.y*.5;
  // radius in this pass's own pixels: behind the focus it is positive, in front of it negative
  // (a portrait leaves a band either side of the focus sharp, and lets what is nearer than that have less blur)
  float d = 1./uFocus - 1./z; d = sign(d)*max(abs(d) - uBand, 0.);
  gl_FragColor = vec4(min(c, vec3(60.)), clamp(uApert*h*d, -uMaxR*h*uFore, uMaxR*h));
}`;
export const DOFU: U = { tIn: { value: null }, uInPx: { value: new Vector2() }, uTaps: { value: 56 }, uMaxR: LENS.uMaxR, uSqueeze: LENS.uSqueeze, uRes };
export const DOF_FS = /* glsl */ `uniform sampler2D tIn; uniform vec2 uInPx, uRes; uniform int uTaps; uniform float uMaxR, uSqueeze; varying vec2 vUv;
void main(){
  vec4 c0 = texture2D(tIn, vUv); float r0 = abs(c0.a), R = uMaxR*uRes.y*.5;
  // each pixel turns the ring of samples its own way, so the gaps between samples never line up into a pattern
  float rot = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))))*6.2831853;
  vec3 acc = c0.rgb; float tot = 1., got = 0.;
  for (int i = 0; i < uTaps; i++){ float fi = float(i) + .5, rr = sqrt(fi/float(uTaps))*R, a = fi*2.39996323 + rot;
    vec4 s = texture2D(tIn, vUv + vec2(cos(a)*uSqueeze, sin(a))*rr*uInPx); float rs = abs(s.a);
    // what lies behind this pixel's own surface cannot spill over it further than that surface is itself blurred
    if (s.a > c0.a) rs = min(rs, r0*2.);
    float m = smoothstep(rr - .8, rr + .8, rs);
    acc += mix(acc/tot, s.rgb, m); tot += 1.; got += m; }
  gl_FragColor = vec4(acc/tot, clamp(max(smoothstep(.35, 1.4, r0), got/float(uTaps)*4.), 0., 1.));
}`;

// ------------------------------------------------------------------ the streak an anamorphic lens draws through a bright light
export const STREAKU: U = { tColor: { value: null }, uPx: { value: new Vector2() } };
export const STREAK_FS = /* glsl */ `uniform sampler2D tColor; uniform vec2 uPx; varying vec2 vUv;
void main(){
  vec3 acc = vec3(0.); float ws = 0.;
  for (int i = -18; i <= 18; i++){ float fi = float(i), w = exp(-fi*fi*.011); vec3 s = texture2D(tColor, vUv + vec2(fi*1.6*uPx.x, 0.)).rgb;
    acc += s*smoothstep(.9, 3.5, max(s.r, max(s.g, s.b)))*w; ws += w; }
  gl_FragColor = vec4(acc/ws, 1.);
}`;

// ------------------------------------------------------------------ grade: water on the lens, focus, bloom, filmic tonemap, colour, vignette
/** The picture of a frame ago gone very soft (a sixteenth of its size, the bloom's fourth step down): what moving ice shows through itself. */
export const SOFT_BACK: { value: Texture | null } = { value: null };
export const GRADEU: U = Object.assign({
  tColor: { value: null }, tBloom: { value: null }, tD0: { value: null }, tD1: { value: null }, tDof: { value: null }, tStreak: { value: null }, tRain: { value: null },
  uExposure: { value: 1 }, uBloom: { value: 0.07 }, uVig: { value: 0.5 }, uFade: { value: 1 }, uAccent: { value: new Color(1, 0.62, 0.25) },
  /** a blow the hero has just taken, 1 falling to 0: the picture answers it */
  uHurt: { value: 0 },
  /** what is added to the darkest tones */
  uShade: { value: new Vector3(-0.010, -0.001, 0.020) },
  /** how much water stands on the lens (0 none .. 1 a face turned up into the rain) */
  uLens: { value: 0.3 },
  /** how strongly bright lights streak across the picture, and how far the colours part toward its edge */
  uStreak: { value: 0.35 }, uCA: { value: 0.012 },
  /** a place's own look: how much of its colour the picture keeps (1 all of it), and how hard its tones are set against one another (1 as they come) */
  uLook: { value: new Vector2(1, 1) },
}, CAMU);
export const GRADE_FS = /* glsl */ `${GLSL_CAM}
uniform sampler2D tColor, tBloom, tD0, tD1, tDof, tStreak, tRain; uniform float uExposure, uBloom, uVig, uFade, uHurt, uLens, uStreak, uCA; uniform vec3 uAccent, uShade; uniform vec2 uLook;
vec3 aces(vec3 x){ return clamp((x*(2.51*x + .03))/(x*(2.43*x + .59) + .14), 0., 1.); }
float lh(vec2 p){ vec3 q = fract(vec3(p.xyx)*vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
// Water on the glass: beads that swell where they land and dry off, and heavier ones that crawl down in fits, each
// leaving a thread behind it. xy: which way a bead bends what is seen through it; z: how much of a bead is here.
vec3 lensDrops(vec2 uv, float amt){
  vec3 acc = vec3(0.); float asp = uRes.x/uRes.y;
  for (int L = 0; L < 2; L++){ float fl = float(L); vec2 g = uv*vec2(asp, 1.)*(15. + fl*11.) + fl*7.3, id = floor(g); float h = lh(id + fl*3.1);
    if (h > 1. - amt*.55){ float life = fract(h*37. + uTime*(.035 + .05*lh(id + 9.))); vec2 f = fract(g) - .5 - (vec2(lh(id + 1.7), lh(id + 5.3)) - .5)*.55;
      float r = (.1 + .22*lh(id + 2.9))*smoothstep(0., .08, life), m = smoothstep(r, r*.35, length(f))*smoothstep(1., .75, life); acc += vec3(f/max(r, 1e-3)*m, m); } }
  for (int L = 0; L < 2; L++){ float fl = float(L); vec2 g = vec2(uv.x*asp*(5.5 + fl*3.5) + fl*.37, uv.y*(1.6 + fl*.7)); float cx = floor(g.x), h = lh(vec2(cx, fl*5. + 2.));
    if (h > 1. - amt*.5){ float sp = .05 + .13*lh(vec2(cx, 7.)), tt = uTime*sp + h*11.; g.y += tt + .1*sin(tt*9. + h*30.)/(1. + sp*20.);
      float cy = floor(g.y); vec2 f = vec2(fract(g.x) - .5 - (lh(vec2(cx, cy)) - .5)*.5 - .04*sin(g.y*7. + h*20.), fract(g.y) - .28);
      float r = .09 + .08*lh(vec2(cx, cy + 3.)); vec2 e = f*vec2(1., (1.6 + fl*.7)/((5.5 + fl*3.5)*asp)*1.25)/vec2(1., .32);
      float m = smoothstep(r, r*.4, length(e)); acc += vec3(e/r*m, m);
      // the thread it leaves above it, thinning
      float trail = smoothstep(r*.32, 0., abs(f.x))*smoothstep(.28, .36, fract(g.y))*smoothstep(1., .45, fract(g.y))*.35; acc += vec3(sign(f.x)*trail*.6, 0., trail); } }
  return acc;
}
void main(){
  vec2 uv = vUv; vec3 drop = uLens > .003 ? lensDrops(vUv, uLens) : vec3(0.); uv -= drop.xy*.035;
  vec2 q = vUv - .5;
  // a lens parts the colours a little toward its edge; struck, for a few frames it parts them wide
  vec2 ca = q*dot(q, q)*(uCA + uHurt*.11);
  vec4 mid = texture2D(tColor, uv); vec3 col = vec3(texture2D(tColor, uv + ca).r, mid.g, texture2D(tColor, uv - ca).b);
  vec4 dof = texture2D(tDof, uv); col = mix(col, dof.rgb, dof.a);
  // the rain is laid over what the lens has made of the scene: every drop draws its own blur (world/rain.ts)
  col += texture2D(tRain, uv).rgb;
  // seen through a bead of water everything is soft
  float c = sat(drop.z)*1.6;
  if (c > .01){ vec3 b0 = texture2D(tD0, uv).rgb; col = c < 1. ? mix(col, b0, c) : mix(b0, texture2D(tD1, uv).rgb, c - 1.); }
  col = mix(col, texture2D(tBloom, vUv).rgb, uBloom);
  col += texture2D(tStreak, vUv).rgb*vec3(.34, .52, 1.)*uStreak;
  // a bead gathers a little of the light around it along its lower rim
  col += texture2D(tD1, vUv).rgb*sat(drop.z)*sat(-drop.y*.8 + .15)*.5;
  col = aces(col*uExposure);
  float l = dot(col, vec3(.2126, .7152, .0722));
  col = mix(vec3(l), col, mix(.72, 1.06, smoothstep(.03, .5, l)));                 // the dark loses its colour
  col += uShade*(1. - smoothstep(0., .3, l));                    // and leans cold
  col *= mix(vec3(1.), vec3(1.05, 1., .94), smoothstep(.35, 1., l));               // the lit leans warm
  col += uAccent*.01*smoothstep(.02, .2, l)*(1. - smoothstep(.2, .6, l));
  // the place's own look (its tones are set apart about a middle grey, and nothing is crushed to black for it)
  { float l2 = dot(col, vec3(.2126, .7152, .0722)); col = mix(vec3(l2), col, uLook.x); col = .18*pow(max(col, 0.)/.18, vec3(uLook.y)); }
  float rim = length(q*vec2(1., 1.18)); col *= mix(1. - uVig, 1., smoothstep(.95, .25, rim));
  // and its edge closes in red while the rest of it loses a little of its colour
  col = mix(col, vec3(l)*vec3(1.06, .9, .88), uHurt*.3); col = mix(col, col*vec3(1.25, .22, .16) + vec3(.05, 0., 0.), smoothstep(.3, .82, rim)*uHurt*.85);
  col = pow(max(col*uFade, 0.), vec3(1./2.2));
  gl_FragColor = vec4(col, mid.a);
}`;

// ------------------------------------------------------------------ present: sharpen up to the size of the screen, grain
export const OUTU: U = { tColor: { value: null }, uSrcPx: { value: new Vector2() }, uSharp: { value: 0.55 }, uCalm: { value: 1 }, uGrain: { value: 0.022 }, uTime };
export const OUT_FS = /* glsl */ `uniform sampler2D tColor; uniform vec2 uSrcPx; uniform float uSharp, uCalm, uGrain, uTime; varying vec2 vUv;
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x*p.y); }
void main(){
  vec4 c0 = texture2D(tColor, vUv); vec3 c = c0.rgb;
  vec3 n = texture2D(tColor, vUv + vec2(0., uSrcPx.y)).rgb, s = texture2D(tColor, vUv - vec2(0., uSrcPx.y)).rgb, e = texture2D(tColor, vUv + vec2(uSrcPx.x, 0.)).rgb, w = texture2D(tColor, vUv - vec2(uSrcPx.x, 0.)).rgb;
  // contrast-adaptive sharpening: strong where the neighbourhood is flat, gentle on edges that are already hard
  vec3 mn = min(c, min(min(n, s), min(e, w))), mx = max(c, max(max(n, s), max(e, w)));
  vec3 amp = sqrt(clamp(min(mn, 1. - mx)/max(mx, vec3(1e-4)), 0., 1.)); vec3 k = amp*(-1./mix(8., 5., uSharp));
  // (but not what asked to be spared it, which the grade hands on in its alpha: her ice is all relief the size of a
  // pixel, bright against dark, and sharpened it was a different picture for every hair's breadth it moved. Left as
  // the lens made it, it holds still: materials.ts, vdCalm)
  k *= 1. - c0.a*uCalm;
  c = clamp((c + (n + s + e + w)*k)/(1. + 4.*k), 0., 1.);
  // fine grain, stronger in the dark, which also keeps the gradients from banding
  float g1 = h21(gl_FragCoord.xy + fract(uTime*3.7)*91.), g2 = h21(gl_FragCoord.xy*1.31 + fract(uTime*5.3)*57.);
  float l = dot(c, vec3(.3, .5, .2));
  c += (g1 + g2 - 1.)*(uGrain*(1. - .6*l) + 1./255.);
  gl_FragColor = vec4(c, 1.);
}`;
