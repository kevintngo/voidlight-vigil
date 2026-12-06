// Contact shade: the dark a body keeps on the ground it stands on. The key light's shadow map says where a body
// stands between the ground and the key; it says nothing of the sky's light or the lamps', which have no shadows, so
// a creature in fill light alone seemed to float. Here each body near the knight is a few spheres, and the ground
// works out for itself how much of what is above it each one covers: a tight dark under a foot, a wide faint one under
// what hovers.
//
// That is two things. Close to: a body covers the sky from the ground right under it, whichever way the light comes
// (x). And further off: most of the light there is comes from above and from the key's side of the sky, so what
// stands in the way of that lays a soft dark on the ground away from it, wider and fainter the higher it stands (y).
// The ground takes both out of the light it is given, its mirrored light too (a wet floor is lit by little else), and
// not out of its own colour: paint a wet floor darker and nothing changes.
import { Vector3, Vector4, type IUniform } from 'three';
import { Lights } from './lights';

export const OCC_N = 24;
/** uOcc: (x, y, z, r squared) of each sphere; unused ones lie far below with no size. */
/** uOccDir: the way most of the light comes from (up, leaning toward the key). */
export const OCC_U: { uOcc: IUniform<Vector4[]>; uOccDir: IUniform<Vector3> } = {
  uOcc: { value: Array.from({ length: OCC_N }, () => new Vector4(0, -1000, 0, 0)) }, uOccDir: { value: new Vector3(0, 1, 0) },
};

/** occAt(p, n): the share of light left at p (world), on a surface facing n (world): x of all of it, y of what the sky gives. */
export const OCC_PARS = /* glsl */ `
#ifndef VD_OCC
#define VD_OCC
uniform vec4 uOcc[${OCC_N}]; uniform vec3 uOccDir;
vec2 occAt(vec3 p, vec3 n){
  float k = 1., s = 1.;
  for (int i = 0; i < ${OCC_N}; i++){
    vec3 d = uOcc[i].xyz - p; float r2 = uOcc[i].w, l2 = dot(d, d) + 1e-4;
    if (l2 > r2*90.) continue;
    k *= 1. - min(r2*max(dot(n, d), 0.)/(l2*sqrt(l2)), .8);
    /* how far up the light's way the sphere stands, how far off that line this point is, and how wide its dark has grown by here */
    float t = dot(d, uOccDir), q2 = max(l2 - t*t, 0.), w2 = r2 + t*t*.12;
    s *= 1. - .62*step(0., t)*(1. - smoothstep(.15*w2, w2, q2))*r2/(r2 + .35*t*t);
  }
  return vec2(k, s);
}
#endif
`;

let used = 0;
export const Contact = {
  /**
   * Which way the light that matters comes from, where the key is not it (under a roof, the fires): a place sets it,
   * of any length up to one (how far the dark leans that way); null, and it is the key's side of the sky.
   */
  lean: null as Vector3 | null,
  begin(): void { used = 0; },
  /** A sphere of radius r at (x, y, z). The nearest to the knight are put first; what does not fit is left out. */
  put(x: number, y: number, z: number, r: number): void {
    if (used < OCC_N) OCC_U.uOcc.value[used++].set(x, y, z, r * r);
  },
  end(): void {
    for (let i = used; i < OCC_N; i++) OCC_U.uOcc.value[i].set(0, -1000, 0, 0);
    const d = OCC_U.uOccDir.value; if (this.lean) d.copy(this.lean); else d.copy(Lights.keyDir).multiplyScalar(0.5); d.y += 1; d.normalize();
  },
};
