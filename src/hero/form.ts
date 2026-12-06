// The knight arriving. They do not walk into a place: they are made there, out of a column of light, a small block at
// a time from the feet up. Every surface of the knight (and the blade) carries this: while the making is not done, what
// has not been made yet is not drawn, and what is being made this instant burns pale blue at its edge.
import { Vector4, type IUniform } from 'three';
import type { Patch } from '../engine/materials';

/** x: how much of the knight is there (0 none .. 1 all of them); y: where their feet are (world y); z: how tall they stand (m). */
export const uForm = { value: new Vector4(1, 0, 2, 0) };

export const formPatch: Patch = {
  key: 'form',
  uniforms: { uForm } as Record<string, IUniform>,
  fsPars: /* glsl */ `uniform vec4 uForm; float vdForm = 0.;
float formCell(vec3 p){ p = fract(p*.3183099 + .1); p *= 17.; return fract(p.x*p.y*p.z*(p.x + p.y + p.z)); }`,
  // every small cube of them has its own moment, the lower the sooner; and each cube is made of smaller ones, which
  // gives the edge of the making a grain finer than its blocks
  fsAlbedo: /* glsl */ `if (uForm.x < 1.){
    float fh = (vWPos.y - uForm.y)/uForm.z;
    float fc = .7*formCell(floor(vWPos*22.)) + .3*formCell(floor(vWPos*88.) + 7.);
    float fe = uForm.x*1.42 - .04 - fh - fc*.34;
    if (fe < 0.) discard;
    vdForm = 1. - smoothstep(0., .075, fe);
  }`,
  fsEmissive: /* glsl */ `totalEmissiveRadiance += vec3(.5, .86, 1.)*vdForm*vdForm*6.;`,
};
