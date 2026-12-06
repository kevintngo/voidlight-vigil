// Shader text shared by the knight's effects. The fields and patterns in this folder are ported from the GLSL studies
// (github.com/gokayfem/glsl-studies): there each one is a full-screen still with its own camera and lights; here only
// the function that says "what is at this point" is kept, and the game's own camera marches through it.
import { GLSL_CAM } from '../engine/post/shaders';
import { BLUE_N } from './blue-noise';

/** Every effect's uniforms: the stage's (camera, scene depth and colour) and its own. */
export const FX_PARS = /* glsl */ `${GLSL_CAM}
uniform sampler2D tScene, tBlue; uniform int uFrame; uniform vec4 uKnight;
uniform mat4 uInv; uniform float uAge, uLife, uSeed; uniform vec4 uK, uK2; uniform vec3 uCa, uCb;
`;

export const FX_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.); }';

/** Lattice noise of the volume studies (volumes/lib/00_common.glsl), and the profile helpers their fields use. */
export const NOISE3 = /* glsl */ `
float lattice(vec3 cell){ uvec3 c = uvec3(ivec3(cell)); uint h = c.x*1597334677u + c.y*3812015801u + c.z*2798796415u; h = (h ^ (h >> 16u))*2246822519u; return float((h ^ (h >> 13u)) >> 8u)/16777216.; }
float grain(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  vec4 a = vec4(lattice(i), lattice(i + vec3(0, 1, 0)), lattice(i + vec3(0, 0, 1)), lattice(i + vec3(0, 1, 1))); i.x += 1.;
  vec4 b = vec4(lattice(i), lattice(i + vec3(0, 1, 0)), lattice(i + vec3(0, 0, 1)), lattice(i + vec3(0, 1, 1)));
  vec4 v = mix(a, b, f.x); return mix(mix(v.x, v.y, f.y), mix(v.z, v.w, f.y), f.z); }
float billow(vec3 p){ return .56*grain(p) + .29*grain(p*2.07 + 3.1) + .15*grain(p*4.19 - 2.8); }
float gauss(float v){ return exp(-v*v); }
float bell(float x, float w){ x /= w; return exp(-x*x); }
float sq(float x){ return x*x; }
`;

/** Hash and noise of the surface studies (wear, liquids: Hoskins' hash without sine, four rotated octaves). */
export const NOISE2 = /* glsl */ `
float hash(vec2 v){ vec3 p = fract(v.xyx*vec3(.1031, .1030, .0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y)*p.z); }
vec2 hash2(vec2 p){ return vec2(hash(p), hash(p + vec2(52.4, 17.8))); }
float noise2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float fbm(vec2 p){ mat2 octave = mat2(1.73, 1.12, -1.12, 1.73); float value = 0., weight = .53; for (int i = 0; i < 4; i++){ value += weight*noise2(p); p = octave*p + vec2(9.4, 17.1); weight *= .5; } return value; }
mat2 rot(float a){ return mat2(cos(a), sin(a), -sin(a), cos(a)); }
`;

/**
 * A volume: the view ray is carried into the effect's box and marched through `medium()`, which gives what the stuff
 * at a point emits, scatters toward the eye and takes away, per unit length (the studies' equation of transfer, with
 * their exact weight for a constant segment). The march ends at whatever the scene has standing in the way.
 * `unit` is how many of the field's own units of length there are to one of the world's.
 */
export function volumeFS(medium: string, steps: number, unit: number): string {
  return /* glsl */ `${FX_PARS}${NOISE3}
${medium}
vec3 segW(vec3 sigma, float ds){ vec3 x = sigma*ds; return mix((1. - exp(-x))/max(sigma, vec3(1e-20)), ds*(1. - .5*x + x*x/6.), lessThan(x, vec3(.002))); }
void main(){
  vec2 uv = gl_FragCoord.xy/uRes;
  vec3 ro = (uInv*vec4(planeAt(uv), 1.)).xyz, rd = (uInv*vec4(uCamFwd, 0.)).xyz;
  rd = mix(rd, vec3(1e-5), lessThan(abs(rd), vec3(1e-5)));
  vec3 ia = 1./rd, t0 = (-1. - ro)*ia, t1 = (1. - ro)*ia, lo = min(t0, t1), hi = max(t0, t1);
  // (the eye may stand inside the box: the march starts where it is)
  float tn = max(max(max(lo.x, lo.y), lo.z), 0.), tf = min(min(min(hi.x, hi.y), hi.z), viewZ(uv));
  if (tf <= tn) discard;
  // the start of each ray is jittered by blue noise, and the jitter moves every frame: what is left of the steps is
  // an even stipple, finer than anything in the cloud
  float ds = (tf - tn)/${steps}., dl = ds*${unit.toFixed(3)}, j = fract(texture2D(tBlue, gl_FragCoord.xy/${BLUE_N}.).r + .61803399*float(uFrame));
  vec3 L = vec3(0.), T = vec3(1.);
  for (int i = 0; i < ${steps}; i++){
    vec3 em, sc, ex; medium(ro + rd*(tn + (float(i) + j)*ds), em, sc, ex);
    if (ex.x + ex.y + ex.z + em.x + em.y + em.z <= 0.) continue;
    L += T*segW(ex, dl)*(em + sc); T *= exp(-ex*dl);
    if (max(T.x, max(T.y, T.z)) < .012) break;
  }
  gl_FragColor = vec4(L, dot(T, vec3(.3333)));
}`;
}

/**
 * A mark on the ground. There is no geometry to it: each pixel finds where the scene already is (from its depth),
 * and `mark()` says what lies on that spot. So a mark runs down stairs and stops at walls by itself. `mark()` gets the
 * point in the box (xz in -1..1), the point in the world, and the scene's colour there, and returns the light it adds
 * (rgb) and what it lets through of the scene (a).
 */
export function decalFS(mark: string): string {
  return /* glsl */ `${FX_PARS}${NOISE2}
${mark}
void main(){
  vec2 uv = gl_FragCoord.xy/uRes; float d = texture2D(tDepth, uv).x; if (d > .9999) discard;
  vec3 P = worldAt(uv), q = (uInv*vec4(P, 1.)).xyz;
  if (abs(q.x) > 1. || abs(q.z) > 1. || abs(q.y) > 1.) discard;
  // only what faces up takes the mark, and not the knight standing in it
  vec3 n = normalize(cross(dFdx(P), dFdy(P)));
  float m = smoothstep(.5, .8, abs(n.y))*smoothstep(1., .55, abs(q.y));
  m *= 1. - smoothstep(.75, .5, distance(P.xz, uKnight.xz))*smoothstep(.1, .22, P.y - uKnight.y);
  if (m <= .001) discard;
  vec4 c = mark(q, P, texture2D(tScene, uv).rgb);
  gl_FragColor = vec4(c.rgb*m, mix(1., c.a, m));
}`;
}
