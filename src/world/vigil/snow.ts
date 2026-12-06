// Snow coming down. Three sheets of flakes that go with the eye and stay where they are in the world: one close about
// it, where a flake is a soft disc and one right by the lens a wide pale ring; one further out; one wide, where they
// are a fine grain in the air. Each wanders as it falls, goes with the wind, turns in the eddies and shows now broad, now edge on. They are lit as the rain is (the moon through them, and any fire they pass), are
// hidden behind what stands in front of them, and fall under no roof, but for those that come down through the open
// crown of the hall.
import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector3, Vector4 } from 'three';
import { additive } from '../../engine/materials';
import { Q, rainScene } from '../../engine/post/pipeline';
import { GLSL_ROOF, ROOF, SQUALL } from '../../engine/uniforms';
import { RAIN_GLSL, RU } from '../rain';
import { EYE_Y, HALL } from './plan';

const VS = /* glsl */ `attribute vec4 aSeed; uniform vec3 uBox; uniform float uSize, uSnow, uGainS; uniform vec4 uEye;
varying vec3 vCol; varying vec2 vQ; varying float vBlur;
${RAIN_GLSL}${GLSL_ROOF}
void main(){
  vCol = vec3(0.); vQ = vec2(0.); vBlur = 0.; gl_Position = vec4(2., 2., 2., 1.);
  if (aSeed.w > uSnow) return;
  float h1 = fract(aSeed.w*57.31 + aSeed.x*13.7), h2 = fract(aSeed.w*91.7 + aSeed.z*7.3);
  vec3 c = cameraPosition, p = aSeed.xyz*uBox + uOff;
  // a heavy flake comes down faster, and every one wanders on its way
  p.y -= .5*(h1 - .5)*uTime;
  float ph = uTime*(.5 + .9*h2) + h1*40.;
  p.xz += vec2(sin(ph), cos(ph*.83 + h2*9.))*(.1 + .24*h1);
  // and the air it falls through is never still: a thin wind carries it, the lighter flakes further, and it turns in
  // eddies a few metres across that go with the wind
  p.xz += vec2(.82, .57)*uTime*(.28 + .3*h2);
  vec2 ed = aSeed.xz*uBox.xz*.19 + aSeed.y*uBox.y*.12 + uTime*vec2(.085, -.066);
  p.xz += vec2(sin(ed.x*1.7 + ed.y), cos(ed.y*1.3 - ed.x))*.6; p.y += sin(ed.x + ed.y*1.9)*.18;
  p = mod(p - c + uBox*.5, uBox) - uBox*.5 + c;
  float edge = smoothstep(uBox.x*.5, uBox.x*.38, length(p.xz - c.xz))*smoothstep(uBox.y*.5, uBox.y*.4, abs(p.y - c.y));
  if (edge <= 0.) return;
  float rf = roofed(p);
  if (rf > 0.){
    // the open crown: a column of it, widening a little as it falls
    float d = distance(p.xz, uEye.xy), r = uEye.z + max(uEye.w - p.y, 0.)*.1;
    edge *= max(1. - rf, p.y < uEye.w ? smoothstep(r, r*.7, d) : 0.);
    if (edge <= .003) return; }
  vec4 hc = projectionMatrix*viewMatrix*vec4(p, 1.);
  if (hc.w < .3 || hidden(hc, .05)) return;
  // its true size is a few millimetres; it is drawn no smaller than a pixel, and dimmed by what it lacks
  float z = hc.w, rT = uSize*(.55 + .9*h1)*uPx/z, r0 = max(rT, .7), coc = cocPx(z), hx = r0 + coc*uSqueeze, hy = r0 + coc;
  gl_Position = vec4(hc.xy + position.xy*vec2(hx, hy)*2./uRes*hc.w, hc.z, hc.w);
  vQ = position.xy; vBlur = clamp(coc*.3, 0., 1.);
  // (a flake against the glass is let go: that wide it is a grey pane and nothing of a flake)
  // (a flake is a plate, and turns as it falls: it shows broad, then edge on, and now and then flashes)
  float tb = sin(uTime*(2.2 + 5.5*h1) + h2*80.), turn = .64 + .36*tb + 1.4*pow(max(tb, 0.), 22.);
  vCol = rainLight(p, normalize(p - c))*(edge*uGainS*(.7 + .6*h2)*turn*min(1., rT*rT/(hx*hy))*smoothstep(.35, 1.5, z));
}`;
const FS = /* glsl */ `varying vec3 vCol; varying vec2 vQ; varying float vBlur;
void main(){
  float e = length(vQ), a = smoothstep(1., mix(0., .82, vBlur), e)*(1. + .3*vBlur*smoothstep(.5, .95, e));
  if (a <= .003) discard;
  gl_FragColor = vec4(vCol*a, 1.);
}`;

interface Sheet { mesh: Mesh; geo: InstancedBufferGeometry; n: number }
export const Snow = {
  sheets: [] as Sheet[],
  u: { uSnow: { value: 0.7 }, uEye: { value: new Vector4(HALL.x, HALL.z, HALL.eye, HALL.y + EYE_Y) }, uRoofA: ROOF.uRoofA, uRoofB: ROOF.uRoofB },
  /** how hard it snows, 0..1 */
  amount: 0.76,
  init(): void {
    if (this.sheets.length) return;
    const quad = new PlaneGeometry(2, 2);
    const sheet = (n: number, box: [number, number, number], size: number, gain: number): void => {
      const seeds = new Float32Array(n * 4);
      for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
      const geo = new InstancedBufferGeometry();
      geo.setAttribute('position', quad.attributes.position); geo.setIndex(quad.index);
      geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4)); geo.instanceCount = n;
      const m = additive(new ShaderMaterial({ uniforms: { ...RU, ...this.u, uBox: { value: new Vector3(...box) }, uSize: { value: size }, uGainS: { value: gain } }, vertexShader: VS, fragmentShader: FS }));
      const mesh = new Mesh(geo, m); mesh.frustumCulled = false; mesh.renderOrder = 31;
      rainScene.add(mesh); this.sheets.push({ mesh, geo, n });
    };
    sheet(16000, [34, 22, 34], 0.0042, 5.2); sheet(9000, [64, 34, 64], 0.005, 4.6); sheet(13000, [110, 64, 110], 0.0062, 4.2);
  },
  update(dt: number): void {
    // a squall the hero calls is a flurry here
    this.u.uSnow.value += ((this.amount + 0.4 * Math.min(1, SQUALL.rain)) - this.u.uSnow.value) * Math.min(1, dt * 1.5);
    const k = [0.4, 0.6, 0.8, 1, 1][Math.min(Q.level, 4)];
    for (const s of this.sheets) s.geo.instanceCount = Math.round(s.n * k);
  },
};
