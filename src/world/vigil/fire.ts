// Fire in the bowls and in the torches' cans. A flame is a few sheets standing in the coals, turned to face the eye about their own height:
// each is a sheet of noise going up, strongest over the coals and in the fire's middle, so that it breaks into tongues
// that tear off as they rise, leaning and coming back; coloured by how hot it is, and bright enough for the lens to bloom.
// The sheets stand a little before and behind one another and no two keep time, so the fire has a middle. (The light
// it throws, its sparks and the shimmer over it are the bowl's own: builder.ts.)
import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector4 } from 'three';
import { additive } from '../../engine/materials';
import { GLSL_NOISE_TEX, uNoise, uTime } from '../../engine/uniforms';
import { B } from '../builder';

const VS = /* glsl */ `attribute vec4 aAt, aSz; uniform vec4 uHall; varying vec2 vUv, vK;
void main(){
  vec3 c = aAt.xyz; vec2 e = cameraPosition.xz - c.xz, f = e/max(length(e), 1e-3);
  // (the fires of one place can be asked to burn low, or to stand up: they are shorter and dimmer, or taller and brighter)
  float g = distance(c.xz, uHall.xy) < uHall.z ? uHall.w : 1.;
  vec3 wp = c + vec3(f.x, 0., f.y)*aSz.z + vec3(f.y, 0., -f.x)*(position.x*aSz.x) + vec3(0., position.y*aSz.y*(.4 + .6*min(g, 1.) + .35*max(g - 1., 0.)), 0.);
  vUv = position.xy; vK = vec2(aAt.w, aSz.w*g);
  gl_Position = projectionMatrix*viewMatrix*vec4(wp, 1.);
}`;
const FS = /* glsl */ `uniform float uTime; varying vec2 vUv, vK;
${GLSL_NOISE_TEX}
void main(){
  float sd = vK.x, t = uTime*(1.2 + .5*fract(sd*7.3)) + sd*31., y = vUv.y, x = vUv.x*2.;
  // the whole flame leans and comes back, more the higher up; and it is licked sideways as it goes
  x += (fn(vec2(t*.85, sd*11.)) - .5)*.6*y*y + (fn(vec2(y*2.6 - t*2.1, sd*5.)) - .5)*.44*y;
  float n1 = fn(vec2(x*1.7 + sd*9., y*2.4 - t*2.5)), n2 = fn(vec2(x*4.1 + 3., y*5.2 - t*4.3)), n3 = fn(vec2(x*8.7 - 5., y*10. - t*6.8));
  float n = n1*.55 + n2*.3 + n3*.15;
  // what burns is the noise itself, strongest over the coals and in the fire's middle: so it breaks into tongues that
  // tear off and go up, and has no edge that is not its own
  float field = n*1.15 + (1. - y)*.95 - .62 - x*x*(1.05 + 2.7*y) - y*y*.5;
  float f = smoothstep(0., .55, field)*smoothstep(0., .06, y);
  if (f <= .004) discard;
  // by its heat: red where it is thin, orange, and the yellow of its root
  vec3 col = mix(vec3(.8, .06, 0.), vec3(1., .3, .03), smoothstep(.04, .45, f));
  col = mix(col, vec3(1., .62, .2), smoothstep(.55, 1., f*(1.12 - y*.6)));
  gl_FragColor = vec4(col*(f*(.25 + f)*vK.y), 1.);
}`;

/** One sheet of a fire: where it stands off the fire's middle (x, z), its width and height, how far toward the eye it stands. */
type Sheet = readonly [number, number, number, number, number];
// (a torch's fire is out of a can no wider than a helmet: it stands taller for its width than a bowl's does)
const TORCH: Sheet[] = [[0, 0, 1, 1.95, 0], [-0.15, 0.08, 0.8, 1.45, 0.12], [0.14, -0.1, 0.75, 1.3, -0.12], [0.02, 0.12, 0.6, 1, 0.2]];
const GREAT: Sheet[] = [[0, 0, 4.6, 4.6, 0], [0.3, 0.2, 3.4, 3.5, 0.6], [-0.3, -0.2, 3.4, 3.2, -0.6]];
for (let k = 0; k < 6; k++) { const a = k * 1.047 + 0.4; GREAT.push([Math.cos(a) * 1.3, Math.sin(a) * 1.3, 2.7, 2.5 + (k % 3) * 0.45, (k % 2 ? 0.5 : -0.5)]); }
for (let k = 0; k < 5; k++) { const a = k * 1.257 + 1.1; GREAT.push([Math.cos(a) * 1.95, Math.sin(a) * 1.95, 1.7, 1.5, (k % 2 ? 0.8 : -0.8)]); }

/**
 * The kinds of fire (props.ts says which each is): how far over its foot the coals lie (m, at size 1), its sheets, how
 * large they are drawn, and how bright. 0: a torch indoors, a can of coals chest-high on its stand (1.65 m); 1: a great
 * bowl (5.5 m); 2: a torch out of doors, its can on a post (2.6 m).
 */
export const FIRE_KINDS: ReadonlyArray<{ top: number; sheets: Sheet[]; k: number; gain: number }> = [
  { top: 1.65 * 0.95, sheets: TORCH, k: 0.44, gain: 2.3 },
  { top: 5.5 * 0.885, sheets: GREAT, k: 1, gain: 1.5 },
  { top: 2.6 * 0.95, sheets: TORCH, k: 0.66, gain: 2.3 },
];

/** The fires of one place, burning as that place asks: its middle (x, z), how far out it reaches (m), and how they burn (1 as they are). */
export const uFireHall = { value: new Vector4(0, 0, 0, 1) };

export const Fire = {
  mesh: null as Mesh | null,
  /** A flame in every one of `fires` (the foot of each: x, y, z; its size; which kind it is). */
  init(fires: ReadonlyArray<readonly [number, number, number, number, number]>): void {
    const at: number[] = [], sz: number[] = [];
    let i = 0;
    for (const [x, y, z, s, kind] of fires) {
      const K = FIRE_KINDS[kind], top = y + K.top * s, q = s * K.k;
      for (const [dx, dz, w, h, fw] of K.sheets) { at.push(x + dx * q, top, z + dz * q, (i++ * 0.6180339) % 1); sz.push(w * q, h * q * (0.9 + 0.2 * ((i * 0.37) % 1)), fw * q * 0.5, K.gain); }
    }
    this.mesh?.removeFromParent();
    if (!i) { this.mesh = null; return; }
    const quad = new PlaneGeometry(1, 1); quad.translate(0, 0.5, 0);
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', quad.attributes.position); g.setIndex(quad.index);
    g.setAttribute('aAt', new InstancedBufferAttribute(new Float32Array(at), 4)); g.setAttribute('aSz', new InstancedBufferAttribute(new Float32Array(sz), 4)); g.instanceCount = i;
    const m = additive(new ShaderMaterial({ uniforms: { uTime, tNoise: uNoise, uHall: uFireHall }, vertexShader: VS, fragmentShader: FS }));
    this.mesh = new Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 12;
    B.group.add(this.mesh);
  },
};
