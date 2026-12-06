// The rain itself. Three things, all drawn from the same few facts (where the eye is, which way the rain is falling, what
// lights are near, and a map of where rain can reach):
//   the fall      every drop within a few strides of the eye, drawn as the streak a shutter makes of it. A drop is
//                 nearly nothing in the dark and blazes where a light stands behind it; out of focus it is not a line
//                 but a soft upright oval, as a wide lens draws it
//   the crowns    where a drop lands it throws up a cup of water that opens and falls back in a third of a second
//   the glints    and beads, thousands of them, each catching whatever light there is for an instant: a carpet of
//                 sparks lying on everything the rain can reach
// The map is the scene's own depth, seen from where the rain comes from: a drop under a ledge is not drawn, and a crown
// stands on whatever the rain first meets there (the ground, a rock, the back of something walking).
import {
  BufferAttribute, BufferGeometry, CanvasTexture, DepthTexture, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Matrix4, Mesh, MeshBasicMaterial,
  NearestFilter, OrthographicCamera, PlaneGeometry, Points, ShaderMaterial, UnsignedIntType, Vector3, WebGLRenderTarget, type IUniform,
} from 'three';
import { additive } from '../engine/materials';
import { Post, rainScene, renderer, scene } from '../engine/post/pipeline';
import { CAMU, POOL_N, VOLU } from '../engine/post/shaders';
import { LENS, STORM, uPx, uRes, uTime } from '../engine/uniforms';
import { CAM, RAIN_LAYER } from '../engine/view';

/** Half the side of the square the map covers (m), and its side in texels. */
const MAP_HALF = 30, MAP_N = 1024, MAP_FAR = 150;
const mapCam = new OrthographicCamera(-MAP_HALF, MAP_HALF, MAP_HALF, -MAP_HALF, 1, MAP_FAR);
mapCam.layers.set(RAIN_LAYER);
const mapMat = new MeshBasicMaterial({ colorWrite: false });
let mapRT: WebGLRenderTarget | null = null;

/** What all three share. */
export const RU = {
  uTime, uPx, uRes,
  uRain: STORM.uRain, uFall: STORM.uFall, uKeyDir: STORM.uKeyDir, uKeyCol: STORM.uKeyCol, uFogCol: STORM.uFogCol, uFlash: STORM.uFlash, uFlashDir: STORM.uFlashDir,
  uPL: VOLU.uPL, uPLc: VOLU.uPLc,
  uFocus: LENS.uFocus, uApert: LENS.uApert, uMaxR: LENS.uMaxR, uSqueeze: LENS.uSqueeze,
  tDepth: CAMU.tDepth, uNear: CAMU.uNear, uFar: CAMU.uFar,
  tRainMap: { value: null } as IUniform, uRainMat: { value: new Matrix4() }, uRainInv: { value: new Matrix4() },
  /** how far the fall has come since the start, wrapped (m): what every drop's place is reckoned from */
  uOff: { value: new Vector3() },
  /** how bright a drop is for the light it stands in: the fall, the crowns, the glints */
  uGain: { value: new Vector3(1, 6, 6) },
};

// What light a drop sends the eye's way. Water throws most of what strikes it onward, a little to every side: so a
// drop between the eye and a lamp burns, and the same drop with the lamp behind the eye is a grey thread.
export const RAIN_GLSL = /* glsl */ `
uniform float uTime, uPx, uRain, uFocus, uApert, uMaxR, uSqueeze; uniform vec2 uRes; uniform vec3 uFall, uKeyDir, uKeyCol, uFogCol, uFlashDir, uOff, uGain; uniform vec4 uFlash;
uniform vec4 uPL[${POOL_N}]; uniform vec3 uPLc[${POOL_N}];
uniform highp sampler2D tRainMap; uniform mat4 uRainMat, uRainInv;
uniform highp sampler2D tDepth; uniform float uNear, uFar;
/* is a point with this clip position hidden behind the scene? (the rain is drawn apart from it, after the lens: see post/pipeline.ts) */
bool hidden(vec4 c, float slack){ vec2 s = c.xy/c.w*.5 + .5; if (s.x < 0. || s.x > 1. || s.y < 0. || s.y > 1.) return false;
  float d = texture2D(tDepth, s).x; return c.w > uNear*uFar/(uFar - d*(uFar - uNear)) + slack; }
float rph(float c, float g){ float g2 = g*g; return (1. - g2)/pow(1. + g2 - 2.*g*c, 1.5); }
float rh(vec2 p){ vec3 q = fract(vec3(p.xyx)*vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
/* P: where the drop is. V: the way from the eye to it (unit). */
vec3 rainLight(vec3 P, vec3 V){
  vec3 L = uFogCol*2.2 + uKeyCol*(rph(dot(V, uKeyDir), .78)*2.1 + .55) + uFlash.rgb*(rph(dot(V, uFlashDir), .55)*.5 + .32);
  for (int i = 0; i < ${POOL_N}; i++){ vec3 lc = uPLc[i]; if (lc.r + lc.g + lc.b < .02) continue;
    vec3 d = uPL[i].xyz - P; float d2 = dot(d, d), R = max(uPL[i].w*2.4, 5.); if (d2 > R*R) continue;
    float w = 1. - d2/(R*R); L += lc*(w*w/(1. + d2*.8))*(rph(dot(V, d*inversesqrt(d2 + 1e-4)), .64)*.07 + .022); }
  return L;
}
/* how blurred a point this far off is drawn: its radius in pixels (up and down; across it is narrower by the lens's squeeze) */
float cocPx(float z){ return min(uApert*uRes.y*abs(1./uFocus - 1./max(z, .05)), uMaxR*uRes.y*1.9); }
/* is this place open to the rain, or under something? */
float open(vec3 p){ vec4 c = uRainMat*vec4(p, 1.); vec3 s = c.xyz*.5 + .5; if (s.x < 0. || s.x > 1. || s.y < 0. || s.y > 1.) return 1.; return step(s.z, texture2D(tRainMap, s.xy).x + .004); }
/* where the rain that would pass through p first lands (w: 0 if it lands nowhere the map can see) */
vec4 landing(vec3 p){ vec4 c = uRainMat*vec4(p, 1.); vec2 s = c.xy*.5 + .5; if (s.x < .01 || s.x > .99 || s.y < .01 || s.y > .99) return vec4(0.);
  float d = texture2D(tRainMap, s).x; if (d > .9995) return vec4(0.); vec4 w = uRainInv*vec4(c.xy, d*2. - 1., 1.); return vec4(w.xyz, 1.); }
`;

// ------------------------------------------------------------------------------------------------ the fall
// uBox: the box of air a sheet of drops fills (it goes with the eye; the drops in it stay where they are in the world).
// uShutter: how long the shutter stands open, s.
const FALL_VS = /* glsl */ `attribute vec4 aSeed; uniform vec3 uBox; uniform float uShutter;
varying vec3 vCol; varying vec4 vQ; varying vec3 vK;
${RAIN_GLSL}
void main(){
  vCol = vec3(0.); vQ = vec4(0.); vK = vec3(0.); gl_Position = vec4(2., 2., 2., 1.);
  // (it rains less: the drops are there, most of them not drawn)
  if (aSeed.w > uRain*.72 + .03) return;
  float h1 = fract(aSeed.w*57.31 + aSeed.x*13.7), h2 = fract(aSeed.w*91.7 + aSeed.z*7.3), sp = .78 + .5*h1;
  // a bigger drop falls faster
  vec3 vel = vec3(uFall.x, uFall.y*sp, uFall.z), c = cameraPosition;
  vec3 p = aSeed.xyz*uBox + uOff; p.y += -9.5*(sp - 1.)*uTime;
  p = mod(p - c + uBox*.5, uBox) - uBox*.5 + c;
  float edge = smoothstep(uBox.x*.5, uBox.x*.36, length(p.xz - c.xz))*smoothstep(uBox.y*.5, uBox.y*.4, abs(p.y - c.y));
  if (edge <= 0. || open(p) < .5) return;
  vec3 q = p - vel*uShutter*(.75 + .5*h2);
  vec4 hc = projectionMatrix*viewMatrix*vec4(p, 1.), tc = projectionMatrix*viewMatrix*vec4(q, 1.);
  if (hc.w < .14 || tc.w < .14) return;
  if (hidden(hc, .05) && hidden(tc, .05)) return;
  vec2 hs = hc.xy/hc.w, ts = tc.xy/tc.w, d = (hs - ts)*uRes*.5; float len = length(d), z = .5*(hc.w + tc.w); vec2 dir = len > .01 ? d/len : vec2(0., -1.);
  // its true width is a hair; it is drawn no thinner than a pixel, and dimmed by what it lacks
  float wT = (.0011 + .0017*h1)*uPx/z, wD = max(wT, .6);
  float r = cocPx(z), rc = r*uSqueeze;
  float hx = wD + rc + 1., hy = len*.5 + wD + r + 1.;
  // (across is to the right of along: the quad keeps its face to the eye)
  vec2 mid = (hs + ts)*.5 + (vec2(dir.y, -dir.x)*position.x*hx + dir*position.y*hy)/(uRes*.5);
  gl_Position = vec4(mid*z, .5*(hc.z/hc.w + tc.z/tc.w)*z, z);
  vQ = vec4(position.x*hx, position.y*hy, len*.5, wD);
  // the same light, spread over however much of the picture the lens smears it across
  vK = vec3(rc, r, (wT/wD)*(wD*(len + 2.*wD))/((wD + rc)*(len + 2.*(wD + r))));
  // (a drop right against the glass is let go: blurred that wide it is a grey pane across the picture and nothing of a drop.
  // In a thin rain they are let go from further off: a few wide bars across the lens are most of what a drizzle would show)
  vCol = rainLight(p, normalize(p - c))*edge*uGain.x*(.7 + .6*h2)*smoothstep(.35, mix(4.6, 2.2, clamp(uRain*1.4, 0., 1.)), z);
}`;
const FALL_FS = /* glsl */ `varying vec3 vCol; varying vec4 vQ; varying vec3 vK;
void main(){
  float rx = vQ.w + vK.x, ry = vQ.w + vK.y, blur = clamp(vK.y*.28, 0., 1.);
  float e = length(vec2(vQ.x/rx, max(abs(vQ.y) - vQ.z, 0.)/ry));
  // in focus its edge is soft all the way in; out of focus it is a disc with an edge, a little brighter at the rim
  float a = smoothstep(1., mix(0., .84, blur), e)*(1. + .3*blur*smoothstep(.55, .95, e));
  if (a <= .002) discard;
  // a falling drop is not round: it flattens and springs back as it comes, and its streak is beaded along its length
  float bead = 1. + .34*(1. - blur)*sin(vQ.y*.55 + vCol.g*140.);
  // and it parts the colours a little, warm to one side and cold to the other
  float sx = vQ.x/rx; vec3 fringe = 1. + .3*vec3(sx, -.12*abs(sx), -sx);
  gl_FragColor = vec4(vCol*fringe*(a*bead*vK.z), 1.);
}`;

// ------------------------------------------------------------------------------------------------ the crowns
// Sixteen pictures of a drop landing, side on, as a lens open for a moment sees them: nothing in them has an edge.
// The spray thrown low over the water, the cup standing up and opening (brightest where the eye looks along its wall,
// its two sides), beads leaving its rim, the cup falling back as a column comes up out of its middle and lets a bead
// go. Each is laid down as soft light; a line drawn round any of it would be a drawing of a splash, not a splash.
function crownAtlas(): CanvasTexture {
  const N = 4, S = 128, cv = document.createElement('canvas'); cv.width = cv.height = N * S;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, N * S, N * S); g.globalCompositeOperation = 'lighter';
  let seed = 7; const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const beads = Array.from({ length: 9 }, () => ({ a: rnd() * 6.283, v: 0.6 + rnd() * 0.7, up: 0.8 + rnd() * 1, t0: 0.1 + rnd() * 0.25, s: 0.5 + rnd() * 0.9 }));
  const lobes = Array.from({ length: 9 }, () => 0.7 + rnd() * 0.6);
  /** soft light: brightest in its middle, gone by its edge */
  const soft = (x: number, y: number, rx: number, ry: number, a: number): void => {
    if (a <= 0.003) return;
    g.save(); g.translate(x, y); g.scale(rx, ry);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    gr.addColorStop(0, `rgba(255,255,255,${Math.min(1, a).toFixed(3)})`); gr.addColorStop(0.45, `rgba(255,255,255,${(Math.min(1, a) * 0.38).toFixed(3)})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, 6.283); g.fill(); g.restore();
  };
  for (let f = 0; f < N * N; f++) {
    const t = f / (N * N - 1), ox = (f % N) * S + S / 2, oy = Math.floor(f / N) * S + S * 0.88;
    g.save(); g.beginPath(); g.rect((f % N) * S, Math.floor(f / N) * S, S, S); g.clip();
    const grow = 1 - Math.exp(-t * 5.5), R = S * (0.05 + 0.19 * grow), life = Math.max(0, 1 - t * 1.05);
    const H = S * 0.36 * Math.sin(Math.min(1, t / 0.58) * Math.PI) ** 0.8 * (t < 0.58 ? 1 : Math.max(0, 1 - (t - 0.58) / 0.3));
    const lip = R * (1.15 + 0.25 * grow), fl = 0.24;
    // the first instant: a flat burst of light where it struck, and the mist that hangs low after it
    if (t < 0.2) { const k = 1 - t / 0.2; soft(ox, oy - 3, S * 0.09 + R * 0.7, S * 0.045, 0.95 * k); soft(ox, oy - 4, S * 0.045, S * 0.05, 0.8 * k * k); }
    soft(ox, oy - 3 - H * 0.25, R * 1.8 + S * 0.05, S * 0.04 + H * 0.4, 0.26 * life);
    if (H > 1) {
      // the cup's wall: thin water, so it is light only where there is much of it along the eye's line
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * 6.283 + 0.12, ca = Math.cos(a), sa = Math.sin(a), lob = lobes[i % 9], top = H * (0.75 + 0.35 * lob), along = Math.abs(ca) ** 2.5, front = sa > 0 ? 1 : 0.55;
        for (let u = 0.2; u < 1.01; u += 0.27) {
          const x = ox + ca * (R + (lip - R) * u), y = oy + sa * (R + (lip - R) * u) * fl - top * u;
          soft(x, y, 2.6 + 1.6 * along + 1.4 * u, 3.4 + top * 0.22, (0.03 + 0.1 * along) * (0.35 + 0.65 * life) * front * (0.6 + 0.5 * u));
        }
      }
      // what has run up the wall gathers at its rim, in points
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * 6.283 + 0.3, x = ox + Math.cos(a) * lip, y = oy + Math.sin(a) * lip * fl - H * (0.78 + 0.34 * lobes[i]);
        soft(x, y - 1, 2.1 + lobes[i], 2.8 + lobes[i] * 1.6, (i % 3 ? 0.16 : 0.5) * (0.35 + 0.65 * life));
      }
    }
    // beads that have left the rim (each a little drawn out along the way it is going)
    for (const b of beads) {
      const bt = t - b.t0; if (bt <= 0) continue;
      const x = ox + Math.cos(b.a) * (lip * 0.9 + S * 0.4 * b.v * bt), y = oy + Math.sin(b.a) * lip * fl - S * (0.3 + 1.4 * b.up * bt - 2.5 * bt * bt);
      if (y > oy + 2) continue;
      soft(x, y, 1.7 + b.s * 0.8, 2.6 + b.s * 1.5, 0.85 * Math.max(0, 1 - bt * 1.5));
    }
    // the column that comes up out of the middle as the cup falls, and the bead it lets go of
    if (t > 0.38) {
      const jt = (t - 0.38) / 0.62, jh = S * 0.46 * Math.sin(Math.min(1, jt * 1.25) * Math.PI) ** 0.7, k = Math.max(0, 1 - jt * 0.9);
      soft(ox, oy - jh * 0.5, 3.4 - 1.4 * jt, jh * 0.58 + 2, 0.6 * k); soft(ox, oy - 2, 5, 3, 0.35 * k);
      soft(ox, oy - jh - 3 - jt * S * 0.12, 3, 3.8, 0.9 * k);
    }
    g.restore();
  }
  const tex = new CanvasTexture(cv);
  tex.minFilter = tex.magFilter = LinearFilter; tex.generateMipmaps = false;
  return tex;
}

// A crown belongs to a place in a lattice that stays where it is in the world; every third of a second it comes up
// somewhere new in its own square. uArea: the side of the ground the lattice covers round the eye.
const SITE_GLSL = /* glsl */ `
uniform vec2 uArea; uniform vec3 uAim;
/* this site's landing for cycle k: xyz the place, w whether there is one */
vec4 siteAt(vec2 seed, float k, float cell){
  vec2 j = vec2(rh(seed*91.7 + k*1.31), rh(seed*57.3 + k*2.17 + 9.));
  vec2 xz = seed*uArea + (j - .5)*cell; xz = mod(xz - uAim.xz + uArea*.5, uArea) - uArea*.5 + uAim.xz;
  return landing(vec3(xz.x, uAim.y, xz.y));
}`;
const CROWN_VS = /* glsl */ `attribute vec4 aSeed; varying vec3 vCol; varying vec3 vUvF;
${RAIN_GLSL}${SITE_GLSL}
void main(){
  vCol = vec3(0.); vUvF = vec3(0.); gl_Position = vec4(2., 2., 2., 1.);
  float tt = uTime*(2.6 + aSeed.w*1.3) + aSeed.z*7., k = floor(tt), f = fract(tt);
  if (rh(aSeed.xy*33. + k) > uRain*.8) return;
  vec4 L = siteAt(aSeed.xy, k, uArea.x*.03);
  if (L.w < .5) return;
  vec3 P = L.xyz, c = cameraPosition, V = P - c; float dist = length(V);
  if (dist > uArea.x*.5 || dist < .25) return;
  // it stands up from where it landed and turns to face the eye
  float s = (.055 + .075*rh(aSeed.xy*17. + k*3.))*(1. + dist*.03);
  vec3 side = normalize(vec3(-V.z, 0., V.x));
  float hk = rh(aSeed.xy*41. + k*7.);
  vec3 W = P + side*position.x*s*(hk > .5 ? 1. : -1.)*(.85 + .5*fract(hk*7.)) + vec3(0., (position.y + .4)*s*(.75 + .7*fract(hk*13.)), 0.);
  gl_Position = projectionMatrix*viewMatrix*vec4(W, 1.);
  { vec4 pc = projectionMatrix*viewMatrix*vec4(P + vec3(0., s*.5, 0.), 1.); if (pc.w < .2 || hidden(pc, .2 + pc.w*.02)){ gl_Position = vec4(2., 2., 2., 1.); return; } }
  float r = cocPx(gl_Position.w), px = s*uPx/max(gl_Position.w, .1);
  float fr = min(floor(f*16.), 15.);
  vUvF = vec3((vec2(mod(fr, 4.), 3. - floor(fr/4.)) + uv)/4., 1./(1. + r*r/(px*px + 1.)*.8));
  // (one that lands against the lens is not a splash on the ground any more: it is let go)
  vCol = rainLight(P + vec3(0., .05, 0.), V/dist)*uGain.y*smoothstep(uArea.x*.5, uArea.x*.36, dist)*smoothstep(.9, 2.4, dist)*(.6 + .8*rh(aSeed.xy*5. + k));
}`;
const CROWN_FS = /* glsl */ `uniform sampler2D tCrown; varying vec3 vCol; varying vec3 vUvF;
void main(){ float a = texture2D(tCrown, vUvF.xy).r; if (a < .004) discard; gl_FragColor = vec4(vCol*a*vUvF.z, 1.); }`;

// ------------------------------------------------------------------------------------------------ the glints
// A bead thrown up where a drop lands: up and out, and back down, in a fifth of a second. Most are dim; one in a few
// has the light exactly behind it for an instant.
const GLINT_VS = /* glsl */ `attribute vec4 aSeed; varying vec3 vCol; varying vec3 vK;
${RAIN_GLSL}${SITE_GLSL}
void main(){
  vCol = vec3(0.); vK = vec3(1., 0., 1.); gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.;
  float tt = uTime*(3.6 + aSeed.w*2.4) + aSeed.z*11., k = floor(tt), f = fract(tt);
  if (rh(aSeed.xy*29. + k) > uRain*.85) return;
  vec4 L = siteAt(aSeed.xy, k, uArea.x*.02);
  if (L.w < .5) return;
  vec3 c = cameraPosition; float h1 = rh(aSeed.xy*71. + k*1.7), h2 = rh(aSeed.xy*13. + k*2.9), an = h1*6.2832, life = .16 + .2*h2, t = f*life/(.26);
  if (t > life) return;
  vec3 v0 = vec3(cos(an)*(.25 + 1.1*h2), .8 + 1.9*rh(aSeed.xy*7. + k), sin(an)*(.25 + 1.1*h2));
  vec3 P = L.xyz + v0*t + vec3(0., .012 - 4.9*t*t*2.2, 0.);
  vec3 V = P - c; float dist = length(V);
  if (dist > uArea.x*.5) return;
  gl_Position = projectionMatrix*viewMatrix*vec4(P, 1.);
  if (gl_Position.w < .2 || hidden(gl_Position, .15 + gl_Position.w*.02)){ gl_Position = vec4(2., 2., 2., 1.); return; }
  float r = cocPx(gl_Position.w), wT = .004*uPx/max(gl_Position.w, .1), wD = max(wT, .75), sz = (wD + r)*2. + 1.;
  gl_PointSize = min(sz, 96.);
  // one in a few flashes
  float spark = .35 + 9.*pow(rh(aSeed.xy*3. + k*5.3), 7.);
  vK = vec3(wD + r*uSqueeze, wD + r, sz*.5);
  vCol = rainLight(P, V/dist)*uGain.z*spark*(wT*wT)/((wD + r*uSqueeze)*(wD + r))*smoothstep(uArea.x*.5, uArea.x*.34, dist)*(1. - t/life*.6);
}`;
const GLINT_FS = /* glsl */ `varying vec3 vCol; varying vec3 vK;
void main(){ vec2 q = (gl_PointCoord - .5)*2.*vK.z; float e = length(q/vK.xy), blur = clamp((vK.y - 1.)*.3, 0., 1.);
  float a = smoothstep(1., mix(0., .84, blur), e)*(1. + .3*blur*smoothstep(.55, .95, e)); if (a <= .002) discard;
  gl_FragColor = vec4(vCol*a, 1.); }`;

function seeds(n: number): InstancedBufferAttribute {
  const a = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) a[i] = Math.random();
  return new InstancedBufferAttribute(a, 4);
}

/** How many of each there are at the fullest: near sheet, wide sheet, crowns, glints. */
const N_NEAR = 16000, N_WIDE = 30000, N_CROWN = 3600, N_GLINT = 14000;
interface Sheet { mesh: Mesh; geo: InstancedBufferGeometry; n: number }

export const Rain = {
  sheets: [] as Sheet[],
  crowns: null as unknown as Mesh,
  glints: null as unknown as Points,
  uCrown: { uArea: { value: [30, 30] }, uAim: { value: new Vector3() }, tCrown: { value: null as CanvasTexture | null } },
  uGlint: { uArea: { value: [24, 24] }, uAim: { value: new Vector3() } },
  gain: RU.uGain,
  /** 0..1: how much of it is drawn (the picture's quality sets it) */
  amount: -1,
  on: true,

  init(): void {
    mapRT = new WebGLRenderTarget(MAP_N, MAP_N, { depthBuffer: true, depthTexture: new DepthTexture(MAP_N, MAP_N, UnsignedIntType) });
    mapRT.depthTexture!.minFilter = mapRT.depthTexture!.magFilter = NearestFilter; mapRT.texture.generateMipmaps = false;
    RU.tRainMap.value = mapRT.depthTexture;
    const quad = new PlaneGeometry(2, 2);
    const sheet = (n: number, box: [number, number, number], shutter: number): void => {
      const geo = new InstancedBufferGeometry();
      geo.setAttribute('position', quad.attributes.position); geo.setIndex(quad.index); geo.setAttribute('aSeed', seeds(n)); geo.instanceCount = n;
      const m = additive(new ShaderMaterial({ uniforms: { ...RU, uBox: { value: new Vector3(...box) }, uShutter: { value: shutter } }, vertexShader: FALL_VS, fragmentShader: FALL_FS }));
      const mesh = new Mesh(geo, m); mesh.frustumCulled = false; mesh.renderOrder = 30;
      rainScene.add(mesh); this.sheets.push({ mesh, geo, n });
    };
    // close about the eye, where a drop is a long bright line or a soft oval; and wide, where they are a fine hatching
    sheet(N_NEAR, [13, 11, 13], 1 / 42); sheet(N_WIDE, [40, 26, 40], 1 / 34);

    this.uCrown.tCrown.value = crownAtlas();
    const cg = new InstancedBufferGeometry(), cq = new PlaneGeometry(1, 1);
    cg.setAttribute('position', cq.attributes.position); cg.setAttribute('uv', cq.attributes.uv); cg.setIndex(cq.index); cg.setAttribute('aSeed', seeds(N_CROWN)); cg.instanceCount = N_CROWN;
    this.crowns = new Mesh(cg, additive(new ShaderMaterial({ uniforms: { ...RU, ...this.uCrown }, vertexShader: CROWN_VS, fragmentShader: CROWN_FS })));
    this.crowns.frustumCulled = false; this.crowns.renderOrder = 28; rainScene.add(this.crowns);

    const gg = new BufferGeometry(), gs = new Float32Array(N_GLINT * 4), gp = new Float32Array(N_GLINT * 3);
    for (let i = 0; i < gs.length; i++) gs[i] = Math.random();
    gg.setAttribute('position', new BufferAttribute(gp, 3)); gg.setAttribute('aSeed', new BufferAttribute(gs, 4));
    this.glints = new Points(gg, additive(new ShaderMaterial({ uniforms: { ...RU, ...this.uGlint }, vertexShader: GLINT_VS, fragmentShader: GLINT_FS })));
    this.glints.frustumCulled = false; this.glints.renderOrder = 29; rainScene.add(this.glints);

    Post.before.push(() => this.drawMap());
  },
  /** How much of the rain there is to draw, 0..1 (a slower machine draws fewer drops, not a different rain). */
  setAmount(k: number): void {
    const [a, b] = this.sheets;
    if (!a || k === this.amount) return;
    this.amount = k;
    a.geo.instanceCount = Math.round(a.n * (0.45 + 0.55 * k)); b.geo.instanceCount = Math.round(b.n * (0.3 + 0.7 * k));
    (this.crowns.geometry as InstancedBufferGeometry).instanceCount = Math.round(N_CROWN * (0.4 + 0.6 * k));
    this.glints.geometry.setDrawRange(0, Math.round(N_GLINT * (0.35 + 0.65 * k)));
  },
  /** Every frame: carry the fall on, and say where the crowns and glints are to gather (ahead of the eye, on the ground). */
  update(dt: number, groundY: number): void {
    const o = RU.uOff.value, f = STORM.uFall.value;
    // (wrapped by a length every sheet's box divides: nothing is seen of it, and the numbers stay small)
    const W = 5720;
    o.x = (o.x + f.x * dt) % W; o.y = (o.y + f.y * dt) % W; o.z = (o.z + f.z * dt) % W;
    const ax = CAM.pos.x + CAM.fx * 7, az = CAM.pos.z + CAM.fz * 7;
    this.uCrown.uAim.value.set(ax, groundY + 6, az); this.uGlint.uAim.value.set(CAM.pos.x + CAM.fx * 5.5, groundY + 6, CAM.pos.z + CAM.fz * 5.5);
    for (const s of this.sheets) s.mesh.visible = this.on;
    this.crowns.visible = this.glints.visible = this.on;
  },
  /** The scene's depth as the rain meets it: drawn from above, along the fall, over the ground round the eye. */
  drawMap(): void {
    if (!mapRT || !this.on) return;
    const f = STORM.uFall.value, l = Math.hypot(f.x, f.y, f.z) || 1, dx = f.x / l, dy = f.y / l, dz = f.z / l;
    // (it moves in whole texels, so the edge of a dry patch does not crawl as the eye moves)
    const tx = (2 * MAP_HALF) / MAP_N, cx = Math.round((CAM.pos.x + CAM.fx * 9) / tx) * tx, cz = Math.round((CAM.pos.z + CAM.fz * 9) / tx) * tx, cy = CAM.y;
    mapCam.position.set(cx - dx * 70, cy - dy * 70, cz - dz * 70); mapCam.up.set(0, 0, -1); mapCam.lookAt(cx, cy, cz);
    mapCam.updateMatrixWorld(true); mapCam.updateProjectionMatrix();
    RU.uRainMat.value.multiplyMatrices(mapCam.projectionMatrix, mapCam.matrixWorldInverse); RU.uRainInv.value.copy(RU.uRainMat.value).invert();
    // (three would draw every shadow again for this view: it is told they are done)
    const sm = renderer.shadowMap, auto = sm.autoUpdate, need = sm.needsUpdate;
    sm.autoUpdate = false; sm.needsUpdate = false;
    const bg = scene.overrideMaterial;
    scene.overrideMaterial = mapMat;
    renderer.setRenderTarget(mapRT); renderer.clear(); renderer.render(scene, mapCam);
    scene.overrideMaterial = bg; renderer.setRenderTarget(null);
    sm.autoUpdate = auto; sm.needsUpdate = need;
  },
};
