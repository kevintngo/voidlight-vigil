// A machine's body: rigid pieces on joints, moved by rule and not by recorded motion. Its feet find their own
// footing (each is planted until the body has left it too far behind, then it steps), its legs are solved from hip to
// foot, and what a blow does to it is a spring. Because it is pieces, it can come to pieces: any of them can be let go
// to the world (see Debris), singly as armour is beaten off it or all at once when it dies.
//
// What lives in the Fray has the same body with more to it: shell and organ over the metal (a second material, below),
// and chains: tendrils and things that hang, each a string of rigid segments that follows where its root is carried.
import { Color, Group, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3, Vector4, type BufferGeometry, type IUniform, type Texture } from 'three';
import { R, RS, angDiff, clamp, damp, sat } from '../core/math';
import { TEX, patch, std, type Patch } from '../engine/materials';
import { FX } from '../engine/particles';
import { scene } from '../engine/post/pipeline';
import { FXU } from '../engine/post/shaders';
import { FILM } from '../vfx/thinfilm-glsl';
import type { NavField } from '../world/nav';
import { forge, type RGB } from './mech-kit';

// ------------------------------------------------------------------ the look of plate, and of what is done to it
// uFx = (how much of it is gone, the flash of a blow, rime, heat). A lamp (aFx.x) gives its paint as light; enamel
// (aFx.y) is paint and not metal. Heat blackens, then the metal itself gives light from its thin places inward.
//
// Nothing here is new. uWear = (how far its paint has gone, how much rust it carries, how dirty it is, a number of its
// own so no two pieces wear alike). The paint goes first along every edge and in flakes where it was struck, down to
// bright steel with a dark lip of lifted paint round it; bare stock is dull with oxide on its faces and burnished
// where it rubs (aFx.w marks a plate's open edge). Rust starts where the wet sits (aFx.z: the shut-in corners of the piece, forged in by the bench),
// creeps out of there in blotches and bleeds down the piece in runs. Oil and dirt lie in the same corners, dust on
// whatever faces up. All of it is worked out from where the point is on the piece, so it holds still as the piece
// moves, at a grain that goes with the size of the thing.
export interface MechU {
  uFx: { value: Vector4 }; uEdge: { value: Color }; uHit: { value: Color }; uLamp: { value: number }; uGrain: { value: number }; uSize: { value: number }; uWear: { value: Vector4 };
  /** grown things only: the colour of its organs; (where its pulse is, in beats; how far its organs have gone white; the film on its shell, nm; how far its sacs are swollen, m) */
  uOrgan: { value: Color }; uBio: { value: Vector4 };
  /** where a blade has just met it (the world's metres) and how hot the mark still is; the way the edge went */
  uScar: { value: Vector4 }; uScarDir: { value: Vector3 }; uScarUp: { value: Vector3 };
  /** where the knight is (everyone's: the picture's own) */
  uKnightAt: { value: Vector4 };
}
/** How used a kind of machine is: its paint gone, its rust, its dirt (each 0..1). */
export type Wear = readonly [chip: number, rust: number, grime: number];
const WEAR: Wear = [0.5, 0.3, 0.5];
const MECH_PARS = /* glsl */ `
varying vec4 vFx; varying vec3 vOp, vOn; uniform vec4 uFx, uWear, uKnightAt; uniform vec3 uEdge, uHit; uniform float uLamp, uGrain;
// A body that walks between the lens and the knight is opened like a window: a screen of holes round the line from the
// eye to him, a little wider in the picture than he is, so that something five metres tall cannot hide the one who is played.
void foeWindow(){
  vec3 ax = uKnightAt.xyz + vec3(0., 1.1, 0.) - cameraPosition, rel = vWPos - cameraPosition; float al = length(ax); ax /= al;
  float along = dot(rel, ax);
  if (along > al - .6 || along < 0.) return;
  float rad = 2.7*max(along/al, .12), off = length(rel - ax*along);
  if (smoothstep(rad, rad*.45, off)*smoothstep(al - .6, al - 1.7, along)*.97 > vdBayer8(gl_FragCoord.xy) + .02) discard;
}
float foeH(vec3 p){ p = fract(p*vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y)*p.z); }
float foeN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  return mix(mix(mix(foeH(i), foeH(i + vec3(1, 0, 0)), f.x), mix(foeH(i + vec3(0, 1, 0)), foeH(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(foeH(i + vec3(0, 0, 1)), foeH(i + vec3(1, 0, 1)), f.x), mix(foeH(i + vec3(0, 1, 1)), foeH(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
float foeF(vec3 p){ return .55*foeN(p) + .3*foeN(p*2.3 + 7.1) + .15*foeN(p*5.3 + 2.4); }
// what hot metal gives off, by how hot: a dull red, then orange, and only the hottest of it yellow going white
vec3 foeBB(float t){ return vec3(1., .12, .012)*smoothstep(.12, .6, t)*1.25 + vec3(1., .4, .05)*smoothstep(.55, 1.1, t)*2.1 + vec3(1., .82, .5)*smoothstep(1.1, 1.8, t)*3.6; }
// heat does not lie evenly: it holds in the thick of a piece, and soot and scale hide it in patches
float foeTemp(float hot, vec3 p){ return hot*(.4 + 1.05*foeN(p*9. + 5.3))*(.55 + .45*smoothstep(.3, .6, foeN(p*23. + 1.7))); }
// what wear has made of this point of plate: (bright metal laid bare, rust, dirt, dust), its relief (m), and how the surface turns there (edges, thin stock)
vec4 wr = vec4(0.); float wrH = 0., wrEdge = 0., wrMetal = 0.;
// how sharply the surface bulges here (1/m): from how its normal turns across the pixel (a macro: the normal is declared after this)
#define foeCurv() (-(dot(dFdx(vNormal), dFdx(vViewPosition)) + dot(dFdy(vNormal), dFdy(vViewPosition)))/(dot(dFdx(vViewPosition), dFdx(vViewPosition)) + dot(dFdy(vViewPosition), dFdy(vViewPosition)) + 1e-9))
`;
/** The wear on plate (see above). `on`: how much of this point is plate at all. Leaves `wr`, `wrH`, `wrEdge`, `wrMetal` for the stages after. */
const wearAlbedo = (on: string): string => /* glsl */ `
    wrMetal = (1. - step(.01, vFx.x))*(${on});
    if (wrMetal > .01){
      float gs = sqrt(uGrain*1.5), paint = vFx.y, pit = vFx.z;
      vec3 q = vOp/uGrain*gs + uWear.w*vec3(3.1, 1.7, 2.3), on = normalize(vOn);
      wrEdge = max(smoothstep(9., 40., foeCurv()/gs), smoothstep(.5, 1., vFx.w));
      float n1 = foeF(q*5.), n2 = foeN(q*23. + 4.), n3 = foeN(q*61. + 9.), low = foeF(q*2.3 + 11.);
      // paint: gone along the edges first, and in flakes
      float cx = n2*.6 + n3*.4 + wrEdge*.36 + (n1 - .5)*.34 - (1.04 - uWear.x*.36), chip = smoothstep(0., .05, cx), lip = smoothstep(-.1, 0., cx)*(1. - chip);
      // rust: seated in the shut-in corners and a little on what faces down, out from there in blotches, and down from there in runs
      float seat = pit*.85 + smoothstep(.1, -.7, on.y)*.1;
      float blot = smoothstep(0., .13, low*.7 + n2*.3 + seat*.6 - (1.03 - uWear.y*.44));
      float runs = smoothstep(.56, .78, foeN(vec3(q.x*44., q.y*2.6, q.z*44.) + 3.))*smoothstep(.5, .66, foeF((q + vec3(0., .1, 0.))*2.3 + 11.)*.7 + seat*.4 + uWear.y*.28)*(1. - abs(on.y));
      float rust = saturate(max(blot, runs*.75*step(.02, uWear.y)) + chip*paint*smoothstep(.5, .7, low + uWear.y*.25)*.8)*smoothstep(0., .08, uWear.y);
      // oil and dirt where rust seats too; dust on whatever faces up
      float grime = saturate((pit*1.5 + smoothstep(.56, .8, low)*.3)*(.5 + n1))*uWear.z;
      float dust = smoothstep(.45, .95, on.y)*(.35 + .65*n1)*uWear.z*.7;
      // scores: fine bright lines through paint and oxide, lying two ways across the piece, let go where the view is too far off to hold them
      float fine = smoothstep(.012, .003, length(fwidth(q))), score = 0.;
      if (fine > 0.) score = max(smoothstep(.8, .92, foeN(vec3(dot(q, vec3(.8, .25, .55))*190., dot(q, vec3(-.5, .3, .8))*7., dot(q, vec3(.2, -.9, .3))*7.))),
                                 smoothstep(.83, .93, foeN(vec3(dot(q, vec3(-.3, .9, .3))*230., dot(q, vec3(.9, .3, -.2))*9., dot(q, vec3(.2, -.2, .95))*9.) + 5.)))*fine*(.35 + .65*uWear.x);
      vec3 base = diffuseColor.rgb, bare = vec3(.4, .4, .42)*(.7 + .5*n2);
      // bare stock: oxide on its faces, burnished where it rubs
      float rub = wrEdge*(.45 + .55*n2);
      base = mix(base*mix(.62 + .3*n1, 1.45, rub), base, paint);
      // paint: uneven with age, lifted and dark at the lip of each chip, gone inside it
      base = mix(base, base*(.78 + .4*n1), paint);
      base = mix(base, base*.4 + vec3(.022, .02, .018), lip*paint*.8);
      base = mix(base, bare, max(chip, score*.55)*paint); base *= 1. + score*.5*(1. - paint);
      base = mix(base, base*vec3(.34, .31, .28), grime*.85);
      base = mix(base, base*vec3(1., .68, .46), saturate(blot*2. + runs)*.35*step(.02, uWear.y));
      vec3 rustC = mix(vec3(.085, .032, .014), vec3(.36, .135, .04), smoothstep(.3, .78, n3*.55 + n2*.45));
      rustC = mix(rustC, vec3(.5, .27, .09), smoothstep(.7, .95, n3)*.5);
      base = mix(base, rustC, rust);
      base = mix(base, vec3(.15, .14, .125), dust*.45);
      diffuseColor.rgb = mix(diffuseColor.rgb, base, wrMetal);
      wr = vec4(max(max(chip, score*.5)*paint, max(rub, score*.6)*(1. - paint))*(1. - rust), rust, grime, dust)*wrMetal;
      wrH = (rust*(.4 + n3)*.0011 - chip*paint*.0005*(1. - rust) + (n3 - .5)*.0003 + lip*paint*.0004)*wrMetal;
    }`;
const WEAR_SURFACE = /* glsl */ `
    // (bright metal is metal whatever was painted over it; rust and dirt are not, and are dull; dust is duller)
    metalnessFactor = mix(metalnessFactor, .75, wr.x*.9); roughnessFactor = mix(roughnessFactor, .32 + .2*wrEdge, wr.x*.8);
    roughnessFactor = mix(roughnessFactor*mix(.8, 1.15, foeN(vOp*17. + 2.)), roughnessFactor, 1. - wrMetal);
    roughnessFactor = mix(roughnessFactor, .5, wr.z*.5); metalnessFactor *= 1. - wr.z*.6;
    roughnessFactor = mix(roughnessFactor, .94, wr.y); metalnessFactor *= 1. - wr.y;
    roughnessFactor = mix(roughnessFactor, .9, wr.w*.6); metalnessFactor *= 1. - wr.w*.5;`;
const WEAR_NORMAL = /* glsl */ `
    if (wrMetal > .01){
      vec3 wrSx = dFdx(vViewPosition), wrSy = dFdy(vViewPosition), wrR1 = cross(wrSy, normal), wrR2 = cross(normal, wrSx);
      float wrDet = dot(wrSx, wrR1);
      normal = normalize(abs(wrDet)*normal - sign(wrDet)*(dFdx(wrH)*wrR1 + dFdy(wrH)*wrR2));
    }`;
const mechPatch = (U: MechU): Patch => ({
  key: 'mech',
  body: true,
  uniforms: U as unknown as Record<string, IUniform>,
  vsPars: 'attribute vec4 aFx; varying vec4 vFx; varying vec3 vOp, vOn; uniform float uGrain, uSize;',
  vsMove: 'vFx = aFx; vOp = position*uGrain*uSize; vOn = objectNormal;',
  fsPars: MECH_PARS,
  fsAlbedo: /* glsl */ `
    foeWindow();
    float foeZ = foeF(vOp*6.5), foeCut = uFx.x*1.12 - .06, foeEdge = 0.;
    if (uFx.x > 0.){ if (foeZ < foeCut) discard; foeEdge = 1. - smoothstep(foeCut, foeCut + .09, foeZ); }
    if (vFx.x > .01) diffuseColor.rgb = vec3(.012);
    ${wearAlbedo('1.')}
    float foeHot = smoothstep(.72, .22, foeF(vOp*4.3 + 9.1) - uFx.w*.3)*uFx.w;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .026, .024), saturate(uFx.w)*.6);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.3, .46, .62)*(.6 + .6*foeN(vOp*38.)), uFx.z*.85);`,
  fsSurface: /* glsl */ `
    metalnessFactor *= 1. - .85*vFx.y; roughnessFactor = mix(roughnessFactor, clamp(roughnessFactor, .38, .7), vFx.y);
    ${WEAR_SURFACE}
    roughnessFactor = mix(roughnessFactor, .2, uFx.z);`,
  fsNormal: WEAR_NORMAL,
  fsEmissive: /* glsl */ `
    totalEmissiveRadiance += vColor.rgb*vFx.x*uLamp*3.4*(1. - uFx.z*.8);
    totalEmissiveRadiance += uEdge*foeEdge*11.;
    totalEmissiveRadiance += foeBB(foeTemp(foeHot, vOp));
    float foeRim = pow(1. - abs(dot(normal, normalize(vViewPosition))), 2.2);
    totalEmissiveRadiance += uHit*uFx.y*uFx.y*(.1 + foeRim);
    totalEmissiveRadiance += (vec3(.25, .55, 1.)*foeRim*.55 + vec3(.012, .03, .05))*uFx.z;`,
});
export const newU = (grain: number, bio?: Bio, wear: Wear = WEAR, size = 1): MechU => ({
  uFx: { value: new Vector4(0, 0, 0, 0) }, uEdge: { value: new Color() }, uHit: { value: new Color(0.36, 0.25, 0.15) }, uLamp: { value: 1 }, uGrain: { value: grain }, uSize: { value: size },
  // (no two pieces are as far gone as each other)
  uWear: { value: new Vector4(sat(wear[0] * R(0.8, 1.2)), sat(wear[1] * R(0.45, 1.5)), sat(wear[2] * R(0.7, 1.25)), R(40)) },
  uOrgan: { value: bio ? new Color(bio.organ[0], bio.organ[1], bio.organ[2]) : new Color() }, uBio: { value: new Vector4(0, 0, bio?.film ?? 260, 0) },
  uScar: { value: new Vector4(0, 0, 0, 0) }, uScarDir: { value: new Vector3(1, 0, 0) }, uScarUp: { value: new Vector3(0, 1, 0) },
  uKnightAt: FXU.uKnight as { value: Vector4 },
});
function mechMaterial(U: MechU): MeshStandardMaterial {
  return patch(std(TEX.hullplate, { envMapIntensity: 0.75 }), mechPatch(U));
}

// ------------------------------------------------------------------ the look of what was made elsewhere
// A piece that comes with pictures of its own (the Wardens: wardens.ts) wears those, and none of the wear above: what
// it is made of and how old it is are already painted on it. It answers a blow, burns, rimes and goes to nothing as
// plate does. Its light is its own picture's (an eye, lit), and uLamp dims and gutters that as it does any lamp.
const hidePatch = (U: MechU): Patch => ({
  key: 'hide',
  body: true,
  uniforms: U as unknown as Record<string, IUniform>,
  vsPars: 'varying vec4 vFx; varying vec3 vOp, vOn, vWp; uniform float uGrain, uSize;',
  vsMove: 'vFx = vec4(0.); vOp = position*uGrain*uSize; vOn = objectNormal; vWp = (modelMatrix*vec4(position, 1.)).xyz;',
  fsPars: MECH_PARS + 'uniform vec4 uScar; uniform vec3 uScarDir, uScarUp; varying vec3 vWp;',
  fsAlbedo: /* glsl */ `
    foeWindow();
    float foeZ = foeF(vOp*6.5), foeCut = uFx.x*1.12 - .06, foeEdge = 0.;
    if (uFx.x > 0.){ if (foeZ < foeCut) discard; foeEdge = 1. - smoothstep(foeCut, foeCut + .09, foeZ); }
    float foeHot = smoothstep(.72, .22, foeF(vOp*4.3 + 9.1) - uFx.w*.3)*uFx.w;
    // where an edge has just crossed it: a line of the plate struck bright, wide at first and drawing in as it cools
    float foeScar = 0.;
    if (uScar.w > 0.){
      // (the edge's path is a plane through the thing: the mark is where its surface meets that, on the side that was struck)
      vec3 sd = vWp - uScar.xyz; float sa = dot(sd, uScarDir), sn = dot(sd, uScarUp); vec3 sr = sd - uScarDir*sa - uScarUp*sn;
      float ragged = foeF(vOp*21. + 4.), heat = uScar.w;
      foeScar = exp(-sn*sn/(.0005 + .008*heat*heat))*exp(-sa*sa*4.5)*exp(-dot(sr, sr)*7.)*(.5 + ragged)*heat;
      foeScar += exp(-dot(sd, sd)*9.)*.2*heat*heat;
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .026, .024), saturate(uFx.w)*.6);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.3, .46, .62)*(.6 + .6*foeN(vOp*38.)), uFx.z*.85);`,
  fsSurface: /* glsl */ `roughnessFactor = mix(roughnessFactor, .2, uFx.z);`,
  fsEmissive: /* glsl */ `
    totalEmissiveRadiance *= uLamp*(1. - uFx.z*.8);
    totalEmissiveRadiance += uEdge*foeEdge*11.;
    totalEmissiveRadiance += foeBB(foeTemp(foeHot, vOp));
    totalEmissiveRadiance += mix(vec3(1., .2, .03), vec3(1.3, 1.05, .8), saturate(foeScar*1.4 - .25))*foeScar*foeScar*7.;
    float foeRim = pow(1. - abs(dot(normal, normalize(vViewPosition))), 2.2);
    totalEmissiveRadiance += uHit*uFx.y*uFx.y*(.1 + foeRim);
    totalEmissiveRadiance += (vec3(.25, .55, 1.)*foeRim*.55 + vec3(.012, .03, .05))*uFx.z;`,
});
/** The pictures a made piece wears: colour, relief, and occlusion / roughness / metal as one; what of it is lit, and what colour that light is. */
export interface Hide {
  map: Texture | null; normalMap: Texture | null; orm: Texture | null; emissiveMap?: Texture | null;
  /** how much of its painted metal it is let be (generated models come out more metal than they look), and how much sky it mirrors */
  metal?: number; env?: number;
  glow?: readonly [number, number, number];
  /** its vertices carry a tint (the dark of a cut face) */
  tint?: boolean;
}
/** A maker of materials for pieces that wear `h` (one material a piece: each is struck, and goes, on its own). */
export function hide(h: Hide): (U: MechU) => MeshStandardMaterial {
  return (U) => {
    const m = new MeshStandardMaterial({ map: h.map, normalMap: h.normalMap, roughnessMap: h.orm, roughness: 1, metalness: h.metal ?? 1, envMapIntensity: h.env ?? 0.5, vertexColors: !!h.tint });
    if (h.emissiveMap && h.glow) { m.emissiveMap = h.emissiveMap; m.emissive.setRGB(h.glow[0], h.glow[1], h.glow[2]); }
    return patch(m, hidePatch(U));
  };
}

// ------------------------------------------------------------------ the look of what has grown
// The same piece may be three things at once, by its vertices (aBio): plate (as above), shell, organ.
//   shell   dark chitin. It has no texture: its relief (growth ridges, a grain across them, pores) and its mottling
//           are worked out from where the point is on the piece. It is old: scuffed pale along its edges and the
//           tops of its ridges, dirt in the grooves between them. A film lies on it as oil lies on water, and what
//           the shell throws back of the sky and the lamps is the film's colour, a little, where it turns away.
//   organ   a sac with a light in it, seen through its skin: brightest where the eye looks through most of it and
//           dark at the rim where the skin is thick, churning slowly, vessels standing dark across it, and it beats.
//           Veins of the same light run out from it through the shell, and the beat travels down them.
// The same uFx as plate, read as flesh takes it: heat chars the shell and boils the sacs, rime whitens the one and
// puts the other out, a blow lights its edges. uBio.y drives every organ white (it is about to burst).
const BIO_PARS = /* glsl */ `${MECH_PARS}
varying vec3 vBio; uniform vec3 uOrgan; uniform vec4 uBio;
${FILM}
// the shell's relief, by where on the body it is (m): growth ridges that wander, a grain over them, and fine pores
float bioRelief(vec3 p){
  float w = foeF(p*4.5 + 1.7), r = abs(fract(p.z*8.5 + p.y*3.5 + p.x*2. + w*1.7) - .5)*2.;
  return smoothstep(0., .5, r)*.6 + foeN(p*28.)*.3 - smoothstep(.72, .88, foeN(p*90.))*.1;
}`;
const bioPatch = (U: MechU): Patch => ({
  key: 'bio',
  body: true,
  uniforms: U as unknown as Record<string, IUniform>,
  vsPars: 'attribute vec4 aFx; attribute vec3 aBio; varying vec4 vFx; varying vec3 vOp, vOn, vBio; uniform float uGrain, uSize; uniform vec4 uBio;',
  vsMove: 'vFx = aFx; vBio = aBio; vOp = position*uGrain*uSize; vOn = objectNormal; transformed += objectNormal*(aBio.y*uBio.w);',
  fsPars: BIO_PARS,
  fsAlbedo: /* glsl */ `
    foeWindow();
    float foeZ = foeF(vOp*6.5), foeCut = uFx.x*1.12 - .06, foeEdge = 0.;
    if (uFx.x > 0.){ if (foeZ < foeCut) discard; foeEdge = 1. - smoothstep(foeCut, foeCut + .09, foeZ); }
    if (vFx.x > .01) diffuseColor.rgb = vec3(.012);
    float bioShell = vBio.x, bioSac = saturate(vBio.y*4.)*(1. - vBio.x), bioH = bioRelief(vOp/uGrain), bioNV = 1., bioCrust = max(bioShell, vFx.y), bioChar = saturate(uFx.w*1.3)*bioCrust;
    vec3 bioFilm = vec3(0.);
    ${wearAlbedo('1. - saturate(vBio.x + vBio.y*4.)')}
    // shell: mottled at two sizes, its ridges scuffed pale and its edges more so, dirt down in the grooves and the shut-in corners
    float bioMot = foeF(vOp*4.7 + 3.), bioScuff = 0., bioDirt = 0.;
    if (bioShell > 0.){
      bioScuff = saturate(smoothstep(8., 36., foeCurv()/sqrt(uGrain*1.5))*.8 + smoothstep(.55, .9, bioH)*.35)*smoothstep(.3, .62, foeN(vOp/uGrain*19. + uWear.w) + uWear.x*.3);
      bioDirt = saturate(vFx.z*1.3 + smoothstep(.4, .05, bioH)*.4)*(.4 + .6*bioMot)*uWear.z;
      vec3 sh = vColor.rgb*(.6 + .65*bioMot)*(.55 + .45*bioH)*mix(vec3(1.06, 1., .92), vec3(.92, 1., 1.1), foeN(vOp*1.9 + 7.));
      sh = mix(sh, sh*2.1 + vec3(.035, .032, .028), bioScuff*.6);
      sh = mix(sh, sh*.35 + vec3(.012, .01, .008), bioDirt*.8);
      diffuseColor.rgb = mix(diffuseColor.rgb, sh, bioShell);
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, vColor.rgb*.03, bioSac);
    float foeHot = smoothstep(.72, .22, foeF(vOp*4.3 + 9.1) - uFx.w*.3)*uFx.w;
    // shell and paint do not glow as metal does: they char, and the fire shows in the cracks
    foeHot = mix(foeHot, (1. - smoothstep(0., .024, abs(foeF(vOp/uGrain*6.5 + 3.) - .5)))*smoothstep(.3, .62, foeN(vOp/uGrain*1.9 + vec3(0., uTime*.25, 0.)))*saturate(uFx.w*1.3)*.6 + foeHot*.06, bioCrust)*(1. - .7*bioSac);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .026, .024), saturate(uFx.w)*.6);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.011, .01, .01), bioChar);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.3, .46, .62)*(.6 + .6*foeN(vOp*38.)), uFx.z*.85);`,
  fsSurface: /* glsl */ `
    metalnessFactor *= 1. - .85*vFx.y; roughnessFactor = mix(roughnessFactor, clamp(roughnessFactor, .38, .7), vFx.y);
    ${WEAR_SURFACE}
    roughnessFactor = mix(roughnessFactor, mix(.3 + .2*foeN(vOp*23.) + .24*(1. - bioH), .82, max(bioScuff*.7, bioDirt)), bioShell); metalnessFactor = mix(metalnessFactor, .25, bioShell);
    roughnessFactor = mix(roughnessFactor, .16, bioSac); metalnessFactor = mix(metalnessFactor, 0., bioSac);
    roughnessFactor = mix(roughnessFactor, .92, bioChar); metalnessFactor *= 1. - bioChar;
    roughnessFactor = mix(roughnessFactor, .2, uFx.z);`,
  fsNormal: /* glsl */ `
    ${WEAR_NORMAL}
    if (bioShell + bioSac > 0.){
      normal = normalize(mix(normal, nonPerturbedNormal, saturate(bioShell + bioSac)));
      float bioHgt = bioH*bioShell*.007 + foeN(vOp*31.)*bioSac*.003/uGrain;
      vec3 bioSx = dFdx(vViewPosition), bioSy = dFdy(vViewPosition), bioR1 = cross(bioSy, normal), bioR2 = cross(normal, bioSx);
      float bioDet = dot(bioSx, bioR1);
      normal = normalize(abs(bioDet)*normal - sign(bioDet)*(dFdx(bioHgt)*bioR1 + dFdy(bioHgt)*bioR2));
      bioNV = saturate(abs(dot(normal, normalize(vViewPosition))));
      // the film lies on dark shell: square on, the shell is its own colour; turned away, a little of the oil shows (none where it is scuffed or dirty)
      bioFilm = soapFilmReflectance(uBio.z + 50.*(foeF(vOp*2.1 + 5.) - .5) - 18.*bioH, bioNV, 1.56);
      bioFilm /= max(bioFilm.r, max(bioFilm.g, bioFilm.b)) + .25;
      float bioWet = bioShell*(1. - bioChar)*(1. - uFx.z*.85)*(1. - max(bioScuff, bioDirt)*.8);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*.75 + bioFilm*(.02 + .34*pow(1. - bioNV, 2.6)), bioWet);
    }`,
  fsEmissive: /* glsl */ `
    totalEmissiveRadiance += vColor.rgb*vFx.x*uLamp*3.4*(1. - uFx.z*.8);
    totalEmissiveRadiance += uEdge*foeEdge*11.;
    totalEmissiveRadiance += foeBB(foeTemp(foeHot, vOp));
    float foeRim = pow(1. - abs(dot(normal, normalize(vViewPosition))), 2.2);
    totalEmissiveRadiance += uHit*uFx.y*uFx.y*(.1 + foeRim);
    totalEmissiveRadiance += (vec3(.25, .55, 1.)*foeRim*.55 + vec3(.012, .03, .05))*uFx.z;
    float bioBeat = pow(.5 + .5*sin(6.2832*uBio.x), 2.) + .6*pow(.5 + .5*sin(6.2832*(uBio.x - .2)), 6.);
    if (vBio.y > 0.){
      // what is inside shifts as the eye goes round it: clots that drift, a core that is nearly white. The skin over it
      // is thick at the rim (dark there) and carries vessels, a few broad and many fine, that stand dark against the light
      vec3 bioQ = vOp*7. + normal*.5;
      float depth = bioNV*bioNV*bioNV, churn = foeF(bioQ + vec3(0., uTime*.22, uTime*.1)), clot = smoothstep(.38, .7, foeF(bioQ*1.9 - vec3(uTime*.15, 0., 0.) + 4.));
      float trunk = smoothstep(0., .05, abs(foeN(vOp*6.5 + 2.) - .5)), twig = smoothstep(0., .04, abs(foeN(vOp*17. + 7.) - .5));
      float vessel = trunk*(.45 + .55*twig), skin = smoothstep(.02, .55, bioNV)*(.6 + .4*foeN(vOp*33. + 1.));
      float boil = smoothstep(.55, .9, foeN(vOp*26. + vec3(0., -uTime*5., 0.)))*saturate(uFx.w);
      // (a skin over an organ is lit by the organ's colour, not its own)
      vec3 hue = mix(vColor.rgb, uOrgan, vBio.x), deep = hue*hue*(.6 + .4*hue);
      vec3 g = mix(deep, hue, depth)*(.05 + 1.6*depth)*(.35 + .9*churn)*(1. - .65*clot)*(.5 + .7*bioBeat)*mix(.1, 1., vessel)*skin;
      g += (hue*.7 + .3*(1. - vBio.x))*pow(depth, 2.4)*(.4 + .6*churn)*(.35 + .85*bioBeat)*1.5*mix(.45, 1., vessel);
      g += vec3(1., .75, .4)*boil*2.5 + hue*saturate(uFx.w)*.8;
      g = mix(g, (vec3(.5)*(1. - vBio.x) + hue*1.3)*(1.2 + 1.7*bioNV), saturate(uBio.y));
      totalEmissiveRadiance += g*vBio.y*uLamp*(1. - uFx.z*.92);
    }
    if (vBio.z > 0.){
      float vein = 1. - smoothstep(0., .012 + .03*vBio.z, abs(foeF(vOp/uGrain*8. + 11.) - .5));
      float run = pow(.5 + .5*sin(6.2832*(uBio.x - (1. - vBio.z)*.9)), 3.);
      totalEmissiveRadiance += (uOrgan*(.4 + .6*uOrgan) + vec3(1.)*saturate(uBio.y))*vein*vBio.z*vBio.x*(.1 + .9*run)*min(uLamp, 1.6)*(1. - uFx.z)*(1. - bioChar);
    }
    totalEmissiveRadiance += bioFilm*pow(1. - bioNV, 2.6)*.06*bioShell*(1. - bioChar)*(1. - uFx.z);`,
});
function bioMaterial(U: MechU): MeshStandardMaterial {
  return patch(std(TEX.hullplate, { envMapIntensity: 1.15 }), bioPatch(U));
}

// ------------------------------------------------------------------ what a machine is made of
/** What marks a blueprint as grown: the colour its organs give, and how thick the film on its shell lies (nm: its hue). */
export interface Bio { organ: RGB; film: number }
export interface LinkDef {
  name: string; parent: string | null; geo: BufferGeometry;
  /** where its pivot sits in its parent (or, with no parent, in the machine) */
  at: readonly [number, number, number];
  /** how hard it is to throw */
  mass?: number;
  /** armour: it is beaten off when the machine's health falls below this share */
  sheds?: number;
  /** a sac: when it goes it bursts, and is not thrown */
  organ?: boolean;
  /** a limb: cut off, it lies twitching */
  limb?: boolean;
  /** too slight to throw a shadow worth drawing */
  slight?: boolean;
  /** it wears pictures of its own, and not plate (see hide) */
  skin?: (U: MechU) => MeshStandardMaterial;
}
export interface LegDef {
  up: string; low: string; foot?: string;
  /** the hip, in the hull's frame */
  hip: readonly [number, number, number]; l1: number; l2: number;
  /** where the foot rests (x, z from the machine's centre), which way the knee goes, which feet it steps with */
  home: readonly [number, number]; pole: readonly [number, number, number]; group: number;
  /** how far above the ground the leg ends (the height of the foot's ankle) */
  ankle?: number;
  /** an arm: it never steps, and goes only where its pose reaches it (Body.reach, every frame) */
  arm?: boolean;
}
/** Something that trails or hangs: segments end to end, the first held at a point on one of the links. */
export interface ChainDef {
  links: string[]; from: string; at: readonly [number, number, number];
  /** a segment's length; how hard they fall (m/s2: little, for what floats); how much of their speed they keep each second */
  len: number; grav: number; keep: number;
  /** the way it leaves its root, in the root's frame; how firmly it holds to that, at the root and at the tip (0..1 a frame) */
  out: readonly [number, number, number]; firm: readonly [number, number];
}
/** How the body is moving and what it is doing, as its owner knows it. */
export interface Motion {
  x: number; y: number; z: number; yaw: number; lift: number; vx: number; vz: number;
  state: string; st: number; wind: number; after: number;
  /** where its quarry is, as an angle off its own heading */
  look: number;
  frozen: boolean;
  /** 0..1: current is running through it (it spasms) */
  shock: number;
  /** which of its attacks this is; how long its going (a leap, a rush) lasts; seconds since the blow fell, or -1 */
  move: string; go: number; hit: number;
  /** how far its quarry is (m) */
  dist: number;
  /** 0..1: how much of its health is left; how cold it still is (stiff); how hard it burns */
  hp: number; stiff: number; burn: number;
  /** dying: of what, how long the dying takes, and the way the blow that did it was going */
  death: string; dur: number; dx: number; dz: number;
  /** struck this instant past: how hard it still feels it (1 at the blow, 0 a third of a second on), and the way the blow went, in its own frame (x to its left, z ahead) */
  jolt?: number; jx?: number; jz?: number;
}
export interface Blueprint {
  links: LinkDef[]; legs: LegDef[];
  /** height of the hull over the ground; of the whole machine */
  ride: number; height: number; hover?: boolean;
  /** how far a foot is left behind before it steps, and how high it lifts */
  stride: number; stepH: number;
  /** the least and the most a step takes (s); a machine's are quick */
  pace?: readonly [number, number];
  /** below this speed its feet go one at a time, in this order (a walk); above, by their groups */
  walk?: { order: number[]; below: number };
  /** how far the hull sinks under each footfall (it springs back), and how far a blow shoves it bodily */
  weight?: number; give?: number;
  /**
   * How heavy it is to itself (1, a machine, if left out). More, and its hull is slower to come back from a footfall or
   * a blow, and hangs back from its own feet as it gathers way and runs on over them as it stops.
   */
  heft?: number;
  /** how a foot comes down: as it went up (1, if left out); more, and it is lifted slowly and set down hard */
  stomp?: number;
  bio?: Bio; chains?: ChainDef[];
  /** how used it is (its paint gone, its rust, its dirt): left out, middling */
  wear?: Wear;
  pose(b: Body, m: Motion, dt: number): void;
}
export interface Piece { def: LinkDef; mesh: Mesh; mat: MeshStandardMaterial; U: MechU; on: boolean; ctr: Vector3; half: Vector3 }
export interface Leg {
  def: LegDef; up: Mesh; low: Mesh; foot: Mesh | null; x: number; y: number; z: number; air: boolean; u: number; dur: number; fx: number; fy: number; fz: number; ox: number; oy: number; oz: number; ok: number; off: boolean;
  /** limp (the body is dying): where its end was a step ago, and how far its knee has fallen over (0..1) */
  px: number; py: number; pz: number; flop: number;
}
/**
 * How a body is given to the ground when it dies, in its blueprint's own metres and its own frame (z is ahead). Its
 * hull falls as fast as what is left of its legs lets it, tips over the way it was sent, and lands; its limbs are
 * weights on the ends of themselves from the first moment (see Body.fall).
 */
export interface Slump {
  /** seconds its legs hold before they begin to go, and how long they take going */
  wait: number; give: number;
  /** thrown: how fast its hull leaves the ground (m/s), and how fast it turns about while it is in the air (rad/s) */
  up?: number; turn?: number;
  /** how it comes to lie: tipped this far forward and this far over (rad), its hull's middle this far off the ground */
  pitch: number; roll: number; lie: number;
  /** how hard it tips (rad/s2), and how much of the speed it lands with it keeps */
  tip: number; bounce: number;
  /** what held it up was never legs: the air lets it down slowly (1/s) */
  drag?: number;
  /** its limbs do not fall flat once it is down (its pose draws them in) */
  curl?: boolean;
}
export interface Chain {
  def: ChainDef; seg: Mesh[];
  /** its joints in the world, root first (x, y, z each), and where they were a step ago */
  p: Float32Array; q: Float32Array; live: boolean;
  /** asked of it this frame: its tip drawn to a point in the machine's frame (k 0..1), its hold on its own line scaled, and that line itself */
  tx: number; ty: number; tz: number; tk: number; firm: number; ox: number; oy: number; oz: number;
  /** and how many times harder than its own way it falls (1: something that floated has stopped floating) */
  g: number;
}

const _h = new Vector3(), _d = new Vector3(), _w = new Vector3(), _u = new Vector3(), _o = new Vector3(), _k = new Vector3(), _f = new Vector3();
const _to: [number, number] = [0, 0];
const _x = new Vector3(), _y = new Vector3(), _z = new Vector3(), _m = new Matrix4(), _q = new Quaternion(), _s = new Vector3(), _p = new Vector3();
/** Lay a limb from `p` along `u`: its own -y runs down it, its +z is the side the joint bends to. */
function aim(o: Mesh, p: Vector3, u: Vector3, w: Vector3): void {
  _y.copy(u).negate(); _x.crossVectors(_y, w).normalize(); _z.crossVectors(_x, _y);
  o.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z)); o.position.copy(p);
}

export class Body {
  readonly root = new Group(); readonly hull: Mesh; readonly L: Record<string, Mesh> = {}; readonly pieces: Piece[] = []; readonly legs: Leg[] = []; readonly chains: Chain[] = [];
  t = R(20); gait = 0; speed = 0; alert = 0; blink = 0; lamp = 1;
  /** what the kind's pose asks of the hull this frame: offsets (m) and turns (rad) */
  hx = 0; hy = 0; hz = 0; pitch = 0; roll = 0; twist = 0;
  /** a foot has come down: (x, y, z, which leg) */
  onStep: ((x: number, y: number, z: number, leg: number) => void) | null = null;
  /** how it has been turning (rad/s) and gathering or losing way (m/s2, along its heading), smoothed: a pose leans by these */
  spin = 0; surge = 0;
  /** what a blow has done to it and not yet let go: its rock and its tilt, the same a moment late (for what trails), its sink under its own feet */
  rock = 0; tilt = 0; rock2 = 0; tilt2 = 0; sink = 0;
  /** grown things: where the pulse of its organs is (beats), how fast it runs (a second), how bright they are, how far gone white, how far swollen */
  beat = R(1); pulse = 0.5; glow = 1; flare = 0; swell = 0;
  private kp = 0; private kr = 0; private vp = 0; private vr = 0; private vs = 0; private gx = 0; private gz = 0; private vgx = 0; private vgz = 0;
  private yaw0 = NaN; private fwd0 = 0; private side0 = 0; private turn = 0;
  /** how it has been gathering or losing way sideways (m/s2), smoothed */
  sway = 0;
  /**
   * Dying (see fall): how its hull is being given to the ground; seconds since that began; seconds since its hull came
   * down (-1 till it does); and whether it has come to rest.
   */
  slump: Slump | null = null; ft = 0; down = -1; still = false;
  /** what a landing has done to it and not yet let go (below 0: pressed flat; a pose squashes by it); what a pose asks of a falling hull besides (rad) */
  wob = 0; lp = 0; lr = 0;
  /** nothing is under it at all (it has gone over the edge of the world): neither hull nor limb finds ground */
  loose = false;
  /** its hull has met the ground: how hard (m/s), and whether for the first time */
  onLand: ((hard: number, first: boolean) => void) | null = null;
  /** how far its falling hull has tipped, forward and over (rad): for what hangs from it */
  fp = 0; fr = 0;
  private fy = 0; private fvy = 0; private fwp = 0; private fwr = 0; private ftw = 0; private vwob = 0; private calm = 0;

  /**
   * `size`: how many times larger than its blueprint it is drawn. Everything a blueprint and its pose say is in the
   * blueprint's own metres, and the pose is told of the world in those too (how fast it goes, how far its quarry is);
   * where its feet stand and where its chains hang are kept in the world's.
   */
  constructor(readonly bp: Blueprint, readonly size = 1) {
    this.root.scale.setScalar(size);
    const by: Record<string, Piece> = {};
    for (const d of bp.links) {
      const U = newU(1 / bp.height, bp.bio, bp.wear, size), mat = d.skin ? d.skin(U) : bp.bio ? bioMaterial(U) : mechMaterial(U), mesh = new Mesh(d.geo, mat), bb = d.geo.boundingBox!;
      mesh.castShadow = !d.slight; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.position.set(d.at[0], d.at[1], d.at[2]);
      const p: Piece = { def: d, mesh, mat, U, on: true, ctr: bb.getCenter(new Vector3()), half: bb.getSize(new Vector3()).multiplyScalar(0.5) };
      this.pieces.push(p); by[d.name] = p; this.L[d.name] = mesh;
      (d.parent ? by[d.parent].mesh : this.root).add(mesh);
    }
    this.hull = this.pieces[0].mesh;
    for (const d of bp.legs) this.legs.push({ def: d, up: this.L[d.up], low: this.L[d.low], foot: d.foot ? this.L[d.foot] : null, x: 0, y: 0, z: 0, air: false, u: 0, dur: 0.2, fx: 0, fy: 0, fz: 0, ox: 0, oy: 0, oz: 0, ok: 0, off: false, px: 0, py: 0, pz: 0, flop: 0 });
    for (const d of bp.chains ?? []) { const n = d.links.length + 1; this.chains.push({ def: d, seg: d.links.map((k) => this.L[k]), p: new Float32Array(n * 3), q: new Float32Array(n * 3), live: false, tx: 0, ty: 0, tz: 0, tk: 0, firm: 1, ox: d.out[0], oy: d.out[1], oz: d.out[2], g: 1 }); }
  }
  /** Stand it somewhere, feet under it. */
  plant(m: Motion, nav: NavField): void {
    const c = Math.cos(m.yaw) * this.size, s = Math.sin(m.yaw) * this.size;
    for (const l of this.legs) { const d = l.def; _to[0] = m.x + c * d.home[0] + s * d.home[1]; _to[1] = m.z - s * d.home[0] + c * d.home[1]; nav.onto(_to); l.x = _to[0]; l.z = _to[1]; l.y = nav.height(l.x, l.z); l.air = false; }
    for (const ch of this.chains) ch.live = false;
  }
  /** The body gives with a blow that throws it along (dx, dz). */
  recoil(dx: number, dz: number, yaw: number, k: number): void {
    const c = Math.cos(yaw), s = Math.sin(yaw), lx = dx * c - dz * s, lz = dx * s + dz * c, g = this.bp.give ?? 0;
    this.vp += lz * k * 9; this.vr -= lx * k * 9; this.blink = 0.22;
    this.vgx += lx * k * g * 14; this.vgz += lz * k * g * 14;
  }
  /**
   * Have a leg reach for a point (in the machine's own frame) instead of standing on it: k 0..1. Of a body that is
   * dying it is no more than a pull on a limb that is otherwise the ground's (k: how hard).
   */
  reach(i: number, x: number, y: number, z: number, k: number): void { const l = this.legs[i]; l.ox = x; l.oy = y; l.oz = z; l.ok = k; }
  /**
   * It dies, and from here its body is the ground's (it stands at x, y, z, facing yaw). Nothing poses its hull any
   * more: it falls, tips and lands (update). And nothing places its feet: the end of every limb, the arms too, is a
   * weight where it is now, held only by the limb's own length, so that feet stay where they stand until the hull
   * pushes them out or drags them after it, trail behind a body that is thrown, and lie where they come down.
   */
  fall(F: Slump, x: number, y: number, z: number, yaw: number): void {
    const c = Math.cos(yaw), s = Math.sin(yaw), S = this.size;
    this.slump = F; this.ft = 0; this.down = -1; this.still = false; this.calm = 0;
    this.fy = 0; this.fvy = F.up ?? 0; this.fp = this.fr = this.fwp = this.fwr = 0; this.ftw = this.hull.rotation.y;
    for (const l of this.legs) {
      if (l.def.arm) { l.x = x + (c * l.ox + s * l.oz) * S; l.y = y + l.oy * S; l.z = z + (c * l.oz - s * l.ox) * S; }
      l.px = l.x; l.py = l.y; l.pz = l.z; l.air = false; l.flop = 0;
    }
  }
  /** One of the two ways a falling hull tips: toward T, faster the further over it is; where it lies it knocks once and is still. */
  private tip(pitch: boolean, T: number, a: number, h: number, grounded: boolean): void {
    let th = pitch ? this.fp : this.fr, w = pitch ? this.fwp : this.fwr;
    if (T !== 0) {
      const sg = T < 0 ? -1 : 1, lim = Math.abs(T), push = sg * a * (0.25 + sat((th * sg) / lim)) * h;
      w += push; th += w * h;
      // (it knocks only if it came there with some speed of its own: what one frame's push gave it is not that)
      if (th * sg >= lim) { th = T; w = grounded && Math.abs(w - push) > 1.1 ? -w * 0.22 : 0; }
    } else w = 0;
    if (pitch) { this.fp = th; this.fwp = w; } else { this.fr = th; this.fwr = w; }
  }
  /**
   * The limbs of a body that is dying. Each end keeps the way it was going, falls, drags on the ground it lies on, and
   * is kept within what its limb can span from the hip: pulled along when the hull leaves it behind, pushed out along
   * the ground when the hull comes down on top of it. Legs that stood under a weight they no longer hold do not fold
   * up neatly beneath it: their feet go out from under it as it comes down, each a different way. Once the hull is
   * down the knees go over, one after another.
   */
  private limp(dt: number, m: Motion, nav: NavField, by: number): void {
    const F = this.slump!, S = this.size, iS = 1 / S, c = Math.cos(m.yaw), s = Math.sin(m.yaw), h = Math.min(dt, 1 / 30), keep = Math.pow(0.3, h), drag = Math.exp(-12 * h), jit = m.shock;
    const s0 = F.curl ? 0 : sat(-this.fy / Math.max(this.bp.ride - F.lie, 1e-3)), sunk = s0 * s0 * (3 - 2 * s0);
    for (let i = 0; i < this.legs.length; i++) {
      const l = this.legs[i], d = l.def;
      if (l.off) continue;
      const H = _h.set(d.hip[0], d.hip[1], d.hip[2]).applyMatrix4(this.hull.matrix), hx = m.x + (c * H.x + s * H.z) * S, hy = by + H.y * S, hz = m.z + (c * H.z - s * H.x) * S;
      let x = l.x + (l.x - l.px) * keep, y = l.y + (l.y - l.py) * keep - 24 * h * h, z = l.z + (l.z - l.pz) * keep;
      l.px = l.x; l.py = l.y; l.pz = l.z;
      if (l.ok > 0) { const a = 1 - Math.exp(-l.ok * 16 * h); x += (m.x + (c * l.ox + s * l.oz) * S - x) * a; y += (by + l.oy * S - y) * a; z += (m.z + (c * l.oz - s * l.ox) * S - z) * a; }
      let g = this.loose ? -1e9 : nav.height(x, z);
      if (y <= g) { y = g; x = l.px + (x - l.px) * drag; z = l.pz + (z - l.pz) * drag; }
      const far = (d.l1 + d.l2 - 0.004) * S, near = (Math.abs(d.l1 - d.l2) + 0.02) * S;
      let ex = x - hx, ez = z - hz;
      if (sunk > 0 && !d.arm && y <= g + 0.03 * S) {
        const eh = Math.hypot(ex, ez), want = far * (0.64 + 0.2 * (((i * 7 + 3) % 5) / 4)) * sunk;
        if (eh > 1e-3 && eh < want) { const k = Math.min(want, eh + 10 * S * h) / eh; x = hx + ex * k; z = hz + ez * k; ex = x - hx; ez = z - hz; }
      }
      const ey = y - hy, len = Math.hypot(ex, ey, ez);
      if (len > far) { const k = far / len; x = hx + ex * k; y = hy + ey * k; z = hz + ez * k; }
      else if (len < near) {
        // folded as far as it folds: its end is pushed out over the ground
        let eh = Math.hypot(ex, ez);
        if (eh < 1e-3) { ex = c * d.home[0] + s * d.home[1]; ez = c * d.home[1] - s * d.home[0]; eh = Math.hypot(ex, ez) || 1; }
        const need = Math.sqrt(Math.max(near * near - ey * ey, 0));
        if (need > eh) { x = hx + (ex / eh) * need; z = hz + (ez / eh) * need; }
      }
      if (!this.loose) { g = nav.height(x, z); if (y < g) y = g; }
      l.x = x; l.y = y; l.z = z;
      if (this.down > 0.07 * i && !F.curl) l.flop = Math.min(1, l.flop + dt / (0.42 + 0.12 * i));
      // (current still in it shakes the limb where it lies, and moves nothing)
      this.solve(l, ((x - m.x) * c - (z - m.z) * s) * iS + RS(0.05) * jit, (y - by) * iS + (d.ankle ?? 0) + R(0.06) * jit, ((x - m.x) * s + (z - m.z) * c) * iS + RS(0.05) * jit);
    }
  }
  /** Have a chain's tip go for a point (in the machine's own frame): k 0..1 a frame. */
  whip(i: number, x: number, y: number, z: number, k: number): void { const c = this.chains[i]; c.tx = x; c.ty = y; c.tz = z; c.tk = k; }

  update(dt: number, m: Motion, nav: NavField): void {
    const bp = this.bp, root = this.root, by = m.y + m.lift, S = this.size, iS = 1 / S;
    root.position.set(m.x, by, m.z); root.rotation.y = m.yaw;
    if (m.frozen) { this.lamp = damp(this.lamp, 0.1, 12, dt); return; }
    const sp = Math.hypot(m.vx, m.vz), c = Math.cos(m.yaw), s = Math.sin(m.yaw), slow = 1 - 0.55 * m.stiff;
    this.t += dt * slow; this.speed = damp(this.speed, sp * iS, 10, dt); this.gait += sp * iS * dt;
    this.alert = damp(this.alert, m.state === 'idle' ? 0 : 1, 5, dt); this.blink = Math.max(0, this.blink - dt);
    // what is heavy answers slowly: the same blow, the same footfall, and it is longer going over and longer coming back
    const heft = bp.heft ?? 1, hk = 1 / heft, hc = 1 / Math.sqrt(heft), F = this.slump;
    this.vp += (-150 * hk * this.kp - 13 * hc * this.vp) * dt; this.kp = clamp(this.kp + this.vp * dt, -0.9, 0.9);
    this.vr += (-150 * hk * this.kr - 13 * hc * this.vr) * dt; this.kr = clamp(this.kr + this.vr * dt, -0.9, 0.9);
    this.rock = this.kp; this.tilt = this.kr; this.rock2 = damp(this.rock2, this.kp, 9, dt); this.tilt2 = damp(this.tilt2, this.kr, 9, dt);
    // (and its hull is carried by its feet, not fixed to them: it hangs back as they gather way, and runs on as they stop)
    const lag = F ? 0 : (heft - 1) * 2.6;
    this.vgx += (-120 * this.gx - 15 * this.vgx - clamp(this.sway, -5, 5) * lag) * dt; this.gx += this.vgx * dt; this.vgz += (-120 * this.gz - 15 * this.vgz - clamp(this.surge, -5, 5) * lag) * dt; this.gz += this.vgz * dt;
    this.vs += (-110 * hk * this.sink - 12 * hc * this.vs) * dt; this.sink = clamp(this.sink + this.vs * dt, -0.5, 0.5);
    this.vwob += (-160 * this.wob - 10 * this.vwob) * dt; this.wob = clamp(this.wob + this.vwob * dt, -0.8, 0.8);
    if (dt > 1e-5) {
      const fwd = (m.vx * s + m.vz * c) * iS, side = (m.vx * c - m.vz * s) * iS;
      if (this.yaw0 === this.yaw0) {
        this.spin = damp(this.spin, clamp(angDiff(this.yaw0, m.yaw) / dt, -8, 8), 7, dt);
        this.surge = damp(this.surge, clamp((fwd - this.fwd0) / dt, -40, 40), 7, dt); this.sway = damp(this.sway, clamp((side - this.side0) / dt, -40, 40), 7, dt);
      }
      this.yaw0 = m.yaw; this.fwd0 = fwd; this.side0 = side;
    }
    this.hx = this.hy = this.hz = this.pitch = this.roll = this.twist = this.lp = this.lr = 0;
    for (const l of this.legs) l.ok = 0;
    for (const ch of this.chains) { ch.tk = 0; ch.firm = 1; ch.g = 1; ch.ox = ch.def.out[0]; ch.oy = ch.def.out[1]; ch.oz = ch.def.out[2]; }
    { const vx = m.vx, vz = m.vz, far = m.dist, up = m.lift; m.vx *= iS; m.vz *= iS; m.dist *= iS; m.lift *= iS; bp.pose(this, m, dt); m.vx = vx; m.vz = vz; m.dist = far; m.lift = up; }
    if (F) {
      // dying: what its pose asked of its hull while it lived leaves it, and the hull is the ground's
      const h = Math.min(dt, 1 / 30), live = 1 - sat(this.ft / 0.25), floor = this.loose ? -1e9 : F.lie - bp.ride;
      this.ft += dt;
      // (how much of its weight its legs have let go of)
      const gone = this.ft < F.wait ? 0 : F.give > 0 ? sat((this.ft - F.wait) / F.give) : 1, free = gone * gone * (3 - 2 * gone);
      this.hx *= live; this.hy *= live; this.hz *= live; this.pitch *= live; this.roll *= live; this.twist = this.ftw;
      if (!this.still) {
        // (over the lip of the world it is the whole creature that falls: its hull does not fall a second time within it)
        if (this.loose) this.fvy = 0; else { this.fvy -= 24 * iS * free * h; if (F.drag) this.fvy *= Math.exp(-F.drag * h); }
        this.fy += this.fvy * h;
        const on = this.fy <= floor;
        if (on) {
          const hard = -this.fvy * S;
          this.fy = floor;
          if (hard > 2.2) { this.fvy *= -F.bounce; this.vwob -= Math.min(hard, 14) * 0.9; this.fwp *= 0.5; this.fwr *= 0.5; this.onLand?.(hard, this.down < 0); }
          else this.fvy = 0;
          if (this.down < 0) this.down = 0;
        } else if (F.turn && this.down < 0) this.ftw += F.turn * h;
        const a = F.tip * (0.15 + 0.85 * free);
        this.tip(true, F.pitch, a, h, on); this.tip(false, F.roll, a, h, on);
        // (it is at rest when it lies where it was going to lie and nothing in it is still moving)
        this.calm = on && this.fvy === 0 && this.fwp === 0 && this.fwr === 0 && this.fp === F.pitch && this.fr === F.roll ? this.calm + dt : 0;
        if (this.calm > 0.25 || this.down > 4) this.still = true;
      }
      if (this.down >= 0) this.down += dt;
      this.hy += this.fy; this.pitch += this.fp + this.lp; this.roll += this.fr + this.lr;
    }
    // current through it: every joint jumps
    const jit = m.shock;
    const hull = this.hull;
    hull.position.set(this.hx + this.gx + RS(0.03) * jit, bp.ride + this.hy + this.sink + RS(0.03) * jit, this.hz + this.gz);
    hull.rotation.set(this.pitch + this.kp + RS(0.12) * jit, this.twist + RS(0.1) * jit, this.roll + this.kr + RS(0.12) * jit, 'YXZ');
    hull.updateMatrix();

    // feet
    const still = sp < 0.25, hang = sat(m.lift / (0.3 * S)), pace = bp.pace ?? PACE, slower = Math.sqrt(S), stride = bp.stride * S, single = bp.walk && sp < bp.walk.below ? bp.walk.order : null;
    let flying = 0;
    const inAir = [0, 0, 0, 0];
    for (const l of this.legs) if (l.air && !l.off) { inAir[l.def.group]++; flying++; }
    if (F) this.limp(dt, m, nav, by);
    else for (let i = 0; i < this.legs.length; i++) {
      const l = this.legs[i], d = l.def;
      if (l.off) continue;
      if (d.arm) { this.solve(l, l.ox + RS(0.09) * jit, l.oy + RS(0.09) * jit, l.oz + RS(0.09) * jit); continue; }
      const wx = m.x + (c * d.home[0] + s * d.home[1]) * S, wz = m.z + (c * d.home[1] - s * d.home[0]) * S;
      if (hang > 0.5) { l.x = wx; l.z = wz; l.y = m.y; l.air = false; }
      else if (l.air) {
        l.u += dt / l.dur;
        // (what is heavy has its foot over the place before it lets it down, and lets it down all at once)
        const lead = sp > 0.25 ? Math.min(stride * 0.85, sp * 0.24 * slower) / sp : 0, ue = bp.stomp ? Math.min(l.u / 0.86, 1) : l.u, e = ue >= 1 ? 1 : ue * ue * (3 - 2 * ue);
        // (it comes down on open ground: never in a rock it is walking past, nor past a rim)
        _to[0] = wx + m.vx * lead; _to[1] = wz + m.vz * lead; nav.onto(_to);
        l.x = l.fx + (_to[0] - l.fx) * e; l.z = l.fz + (_to[1] - l.fz) * e;
        const gy = nav.height(l.x, l.z);
        l.y = l.fy + (gy - l.fy) * e + Math.sin(Math.PI * (bp.stomp ? Math.pow(Math.min(l.u, 1), bp.stomp) : Math.min(l.u, 1))) * bp.stepH * S * (1 - 0.5 * m.stiff);
        if (l.u >= 1) {
          l.air = false; l.y = gy; inAir[d.group]--; flying--;
          // its weight comes onto that foot: the hull sinks, and dips toward it
          const w = bp.weight ?? 0;
          if (w > 0) { const fx = (l.x - m.x) * c - (l.z - m.z) * s, fz = (l.x - m.x) * s + (l.z - m.z) * c, fl = Math.hypot(fx, fz) || 1; this.vs -= w; this.vp += (fz / fl) * w * 1.6; this.vr -= (fx / fl) * w * 1.6; }
          this.onStep?.(l.x, l.y, l.z, i);
        }
      } else {
        const err = Math.hypot(l.x - wx, l.z - wz), lim = still ? stride * 0.3 : stride;
        const free = single ? flying === 0 && single[this.turn % single.length] === i : flying - inAir[d.group] === 0;
        if (err > lim && (free || err > lim * 2.2)) {
          l.air = true; l.u = 0; l.fx = l.x; l.fy = l.y; l.fz = l.z; l.dur = clamp((stride * 1.15) / (sp + 0.6), pace[0] * slower, pace[1] * slower) / slow; inAir[d.group]++; flying++;
          if (single) this.turn = (single.indexOf(i) + 1) % single.length;
        }
      }
      let lx = ((l.x - m.x) * c - (l.z - m.z) * s) * iS, lz = ((l.x - m.x) * s + (l.z - m.z) * c) * iS, ly = (l.y - by) * iS + (d.ankle ?? 0);
      if (hang > 0) {
        // nothing under it: the legs hang, and work at the air
        const dx = d.home[0] * 0.75 + Math.sin(this.t * 11 + i * 2.1) * 0.09, dz = d.home[1] * 0.75 + Math.cos(this.t * 9 + i * 1.3) * 0.09, dy = bp.ride * 0.22 + Math.sin(this.t * 13 + i) * 0.07;
        lx += (dx - lx) * hang; ly += (dy - ly) * hang; lz += (dz - lz) * hang;
      }
      if (l.ok > 0) { lx += (l.ox - lx) * l.ok; ly += (l.oy - ly) * l.ok; lz += (l.oz - lz) * l.ok; }
      if (jit > 0) { lx += RS(0.07) * jit; ly += R(0.1) * jit; lz += RS(0.07) * jit; }
      this.solve(l, lx, ly, lz);
    }
    if (this.chains.length) this.trail(dt, m, by);
    const bl = this.blink > 0 ? (Math.sin(this.blink * 80) > 0 ? 2.6 : 0.12) : 1, live = jit > 0 ? (R() < 0.5 ? 3 : 0.1) : 1;
    this.lamp = (0.22 + 0.78 * this.alert) * bl * live * (0.92 + 0.08 * Math.sin(this.t * 9));
    if (bp.bio) {
      // its organs: dim and slow at rest, quick when it has seen something, guttering as it is beaten down
      this.beat += this.pulse * dt * slow;
      const low = 1 - m.hp, gutter = low > 0.45 ? 1 - (low - 0.45) * 1.1 * (0.5 + 0.5 * Math.sin(this.t * 23) * Math.sin(this.t * 7.3 + 2)) : 1;
      this.lamp = (0.5 + 0.5 * this.alert) * this.glow * gutter * (this.blink > 0 ? 1.7 : 1) * (jit > 0 ? (R() < 0.5 ? 2.4 : 0.15) : 1);
    }
  }
  private solve(l: Leg, fx: number, fy: number, fz: number): void {
    const d = l.def, H = _h.set(d.hip[0], d.hip[1], d.hip[2]).applyMatrix4(this.hull.matrix);
    _d.set(fx - H.x, fy - H.y, fz - H.z);
    let len = _d.length() || 1e-4; _d.multiplyScalar(1 / len);
    len = clamp(len, Math.abs(d.l1 - d.l2) + 0.02, d.l1 + d.l2 - 0.004);
    const ca = clamp((d.l1 * d.l1 + len * len - d.l2 * d.l2) / (2 * d.l1 * len), -1, 1), sa = Math.sqrt(1 - ca * ca);
    _w.set(d.pole[0], d.pole[1], d.pole[2]);
    if (l.flop > 0) {
      // limp: its knee no longer stands up from the line of the leg. It goes over to whichever side it leaned, faster as it goes
      _w.normalize(); _x.set(-_d.z, 0, _d.x); if (_x.lengthSq() < 1e-4) _x.set(_w.x, 0, _w.z); _x.normalize(); if (_x.dot(_w) < 0) _x.negate();
      _w.lerp(_x, l.flop * l.flop);
    }
    _w.addScaledVector(_d, -_w.dot(_d)); if (_w.lengthSq() < 1e-6) _w.set(0, 1, 0); _w.normalize();
    _u.copy(_d).multiplyScalar(ca).addScaledVector(_w, sa); _o.copy(_d).multiplyScalar(-sa).addScaledVector(_w, ca);
    aim(l.up, H, _u, _o);
    _k.copy(H).addScaledVector(_u, d.l1);
    _f.copy(H).addScaledVector(_d, len); _u.copy(_f).sub(_k).normalize();
    const cu = _u.dot(_d), su = _u.dot(_w); _o.copy(_d).multiplyScalar(-su).addScaledVector(_w, cu);
    aim(l.low, _k, _u, _o);
    if (l.foot) { l.foot.position.copy(_f); l.foot.rotation.set(l.air ? Math.sin(Math.PI * Math.min(l.u, 1)) * 0.5 : 0, 0, 0); }
  }
  /**
   * What trails: each joint keeps the way it was going, falls a little, is drawn toward the line the chain would lie
   * along if it were stiff, and is then put back at a segment's length from the joint before it (follow the leader:
   * the root is carried, and the rest comes after). The joints live in the world, so a body that turns or darts
   * leaves them behind and they swing in after it.
   */
  private trail(dt: number, m: Motion, by: number): void {
    const c = Math.cos(m.yaw), s = Math.sin(m.yaw), h = Math.min(dt, 1 / 30), jit = m.shock, S = this.size, iS = 1 / S;
    this.root.updateMatrixWorld(true);
    for (const ch of this.chains) {
      const d = ch.def, p = ch.p, q = ch.q, len = d.len * S;
      let n = 0;
      while (n < ch.seg.length && ch.seg[n].parent === this.root) n++;
      if (!n) continue;
      const from = this.L[d.from];
      _h.set(d.at[0], d.at[1], d.at[2]).applyMatrix4(from.matrixWorld);
      _o.set(ch.ox, ch.oy, ch.oz).transformDirection(from.matrixWorld);
      if (!ch.live || Math.hypot(_h.x - p[0], _h.y - p[1], _h.z - p[2]) > 4 * S) { for (let i = 0; i <= n; i++) { p[i * 3] = q[i * 3] = _h.x + _o.x * len * i; p[i * 3 + 1] = q[i * 3 + 1] = _h.y + _o.y * len * i; p[i * 3 + 2] = q[i * 3 + 2] = _h.z + _o.z * len * i; } ch.live = true; }
      p[0] = _h.x; p[1] = _h.y; p[2] = _h.z;
      const keep = Math.pow(d.keep, h), tx = m.x + (c * ch.tx + s * ch.tz) * S, ty = by + ch.ty * S, tz = m.z + (c * ch.tz - s * ch.tx) * S;
      for (let i = 1; i <= n; i++) {
        const k = i * 3, u = i / ch.seg.length, firm = sat((d.firm[0] + (d.firm[1] - d.firm[0]) * u) * ch.firm);
        let x = p[k] + (p[k] - q[k]) * keep, y = p[k + 1] + (p[k + 1] - q[k + 1]) * keep - d.grav * ch.g * S * h * h, z = p[k + 2] + (p[k + 2] - q[k + 2]) * keep;
        q[k] = p[k]; q[k + 1] = p[k + 1]; q[k + 2] = p[k + 2];
        x += (p[k - 3] + _o.x * len - x) * firm; y += (p[k - 2] + _o.y * len - y) * firm; z += (p[k - 1] + _o.z * len - z) * firm;
        if (ch.tk > 0) { const t = ch.tk * u * u; x += (tx - x) * t; y += (ty - y) * t; z += (tz - z) * t; }
        if (jit > 0) { x += RS(0.05) * S * jit; y += RS(0.05) * S * jit; z += RS(0.05) * S * jit; }
        y = Math.max(y, m.y + 0.04 * S);
        const ex = x - p[k - 3], ey = y - p[k - 2], ez = z - p[k - 1], l = len / (Math.hypot(ex, ey, ez) || 1e-4);
        p[k] = p[k - 3] + ex * l; p[k + 1] = p[k - 2] + ey * l; p[k + 2] = p[k - 1] + ez * l;
      }
      // lay each segment from its joint to the next, in the machine's frame
      for (let i = 0; i < n; i++) {
        const k = i * 3, ax = p[k] - m.x, az = p[k + 2] - m.z, ex = p[k + 3] - p[k], ez = p[k + 5] - p[k + 2];
        _p.set((ax * c - az * s) * iS, (p[k + 1] - by) * iS, (ax * s + az * c) * iS); _u.set(ex * c - ez * s, p[k + 4] - p[k + 1], ex * s + ez * c).normalize();
        _w.set(_p.x, 0, _p.z); if (_w.lengthSq() < 1e-4) _w.set(0, 0, 1);
        aim(ch.seg[i], _p, _u, _w);
      }
    }
  }
  /** A joint of a chain (0 is its root), in the world. */
  joint(chain: number, i: number, out: Vector3): Vector3 { const p = this.chains[chain].p; return out.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); }
  /** Throw a chain about: every joint past the root is kicked by up to `v` (m/s). */
  flail(chain: number, v: number, dt: number): void { const ch = this.chains[chain]; for (let i = 3; i < ch.q.length; i++) ch.q[i] -= RS(v * this.size) * dt * (i / ch.q.length); }

  /** The uniforms every piece still on it shares. */
  paint(gone: number, flash: number, rime: number, heat: number): void {
    for (const p of this.pieces) if (p.on) { p.U.uFx.value.set(gone, flash, rime, heat); p.U.uLamp.value = this.lamp; const b = p.U.uBio.value; b.x = this.beat; b.y = this.flare; b.w = this.swell; }
  }
  hitColour(r: number, g: number, b: number): void { for (const p of this.pieces) if (p.on) p.U.uHit.value.setRGB(r, g, b); }
  /** The mark an edge has left on it: where (the world's), the way the edge went and the plane's own normal (unit, square to each other), and how hot it still is (0: none). */
  scar(x: number, y: number, z: number, e: Vector3, n: Vector3, heat: number): void {
    for (const p of this.pieces) if (p.on) { p.U.uScar.value.set(x, y, z, heat); p.U.uScarDir.value.copy(e); p.U.uScarUp.value.copy(n); }
  }
  /** The colour its edges burn as it goes to nothing (paint's `gone`). */
  edge(c: readonly [number, number, number]): void { for (const p of this.pieces) if (p.on) p.U.uEdge.value.setRGB(c[0], c[1], c[2]); }
  /** Somewhere on it, in the world. */
  point(out: Vector3): Vector3 {
    for (let i = 0; i < 6; i++) { const p = this.pieces[Math.floor(R(this.pieces.length))]; if (p.on) return out.copy(p.ctr).applyMatrix4(p.mesh.matrixWorld); }
    return this.hull.getWorldPosition(out);
  }
  /** A named piece's middle, in the world. */
  where(name: string, out: Vector3): Vector3 { const p = this.pieces.find((q) => q.def.name === name) ?? this.pieces[0]; return out.copy(p.ctr).applyMatrix4(p.mesh.matrixWorld); }
  /**
   * Let pieces go. `pick` chooses which (all of them when it dies); `how` says, for each, what the world is to do
   * with it, given where its middle is.
   */
  release(pick: (p: Piece) => boolean, how: (p: Piece, at: Vector3) => Throw): number {
    this.root.updateMatrixWorld(true);
    const going = this.pieces.filter((p) => p.on && pick(p));
    // whatever hangs from a piece that goes, goes with it
    for (const p of this.pieces) if (p.on && !going.includes(p)) { let q = p.mesh.parent; while (q && q !== this.root) { if (going.some((g) => g.mesh === q)) { going.push(p); break; } q = q.parent; } }
    // (a piece keeps whatever shape its pose had pressed it into: a bell that has sagged stays sagged)
    for (const p of going) { p.mesh.matrixWorld.decompose(_p, _q, _s); const even = Math.abs(_s.x - 1) + Math.abs(_s.y - 1) + Math.abs(_s.z - 1) < 0.01; p.mesh.userData.w = [_p.x, _p.y, _p.z, _q.x, _q.y, _q.z, _q.w, even ? 1 : _s.x, even ? 1 : _s.y, even ? 1 : _s.z]; }
    for (const p of going) {
      const w = p.mesh.userData.w as number[];
      p.on = false; scene.add(p.mesh); p.mesh.position.set(w[0], w[1], w[2]); p.mesh.quaternion.set(w[3], w[4], w[5], w[6]); p.mesh.scale.set(w[7], w[8], w[9]);
      _p.copy(p.ctr).multiplyScalar(p.mesh.scale.x).applyQuaternion(p.mesh.quaternion).add(p.mesh.position);
      Debris.add(p, how(p, _p));
    }
    // a leg that has lost a part of itself is no leg
    for (const l of this.legs) if (!l.off && (l.up.parent !== this.root || l.low.parent !== this.root)) l.off = true;
    return going.length;
  }
  /** A piece is simply gone (a sac that has burst). Returns where its middle was, in the world. */
  drop(p: Piece, out: Vector3): Vector3 {
    this.root.updateMatrixWorld(true); out.copy(p.ctr).applyMatrix4(p.mesh.matrixWorld);
    p.on = false; p.mesh.removeFromParent(); p.mat.dispose();
    return out;
  }
  get left(): number { let n = 0; for (const p of this.pieces) if (p.on) n++; return n; }
  dispose(): void { scene.remove(this.root); for (const p of this.pieces) if (p.on) p.mat.dispose(); }
}
const PACE = [0.085, 0.26] as const;

// ------------------------------------------------------------------ pieces the world has
/** What to do with a piece let go: thrown and left to fall, drawn into a point, or cast as ice. */
export interface Throw {
  vx: number; vy: number; vz: number;
  /** how fast it tumbles (rad/s) */
  spin: number;
  /** seconds before it goes to nothing; the colour its edge burns as it goes */
  life: number; edge: readonly [number, number, number];
  /** red hot: how hot (1 glows, 1.6 is white at the edges), and it trails fire while it flies */
  heat?: number;
  /** rimed: it slides like ice */
  ice?: boolean;
  /** drawn to a point after `wait` seconds, shrinking as it goes */
  to?: readonly [number, number, number]; wait?: number;
  /** its lamps and organs stay lit this long (s) before they die; it rolls where it lands and does not settle on a flat */
  lit?: number; roll?: boolean;
  /** it jerks where it lies for this long (a limb cut off); it smokes for this long */
  twitch?: number; smoke?: number;
  /** it bleeds light of this colour while it flies */
  bleed?: readonly [number, number, number];
  /** how long its going takes (s; 0.7 if left out), and what goes up from it meanwhile: sparks of this colour (as what lies dead in the Fray goes) */
  fade?: number; motes?: readonly [number, number, number];
}
interface Chunk {
  mesh: Mesh; mat: MeshStandardMaterial | null; U: MechU | null; ctr: Vector3; half: Vector3; flat: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number; wx: number; wy: number; wz: number;
  age: number; life: number; heat: number; ice: boolean; lamp: number; acc: number; size: number; base: number;
  to: readonly [number, number, number] | null; wait: number; pooled: boolean;
  lit: number; roll: boolean; twitch: number; smoke: number; bleed: readonly [number, number, number] | null;
  fade: number; motes: readonly [number, number, number] | null;
}
const SCRAP_N = 40, CHIP_N = 28;
const _dq = new Quaternion(), _ax = new Vector3(), _c = new Vector3();
const blank = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, age: 0, life: 0, heat: 0, ice: false, lamp: 0, acc: 0, size: 1, base: 1, to: null, wait: 0, lit: 0, roll: false, twitch: 0, smoke: 0, bleed: null, fade: 0.7, motes: null };

export const Debris = {
  list: [] as Chunk[],
  scrapPool: [] as Chunk[], scrapNext: 0, chipPool: [] as Chunk[], chipNext: 0, rimePool: [] as Chunk[], rimeNext: 0,

  add(p: Piece, t: Throw): void {
    this.push({ ...blank, mesh: p.mesh, mat: p.mat, U: p.U, ctr: p.ctr, half: p.half, flat: p.half.x <= p.half.y && p.half.x <= p.half.z ? 0 : p.half.y <= p.half.z ? 1 : 2, lamp: p.U.uLamp.value, pooled: false }, t);
    if (this.list.length > 260) this.drop(0);
  },
  push(c: Chunk, t: Throw): void {
    _c.copy(c.ctr).multiplyScalar(c.mesh.scale.x).applyQuaternion(c.mesh.quaternion).add(c.mesh.position);
    c.x = _c.x; c.y = _c.y; c.z = _c.z; c.vx = t.vx; c.vy = t.vy; c.vz = t.vz;
    _ax.set(RS(1), RS(1), RS(1)).normalize().multiplyScalar(t.spin); c.wx = _ax.x; c.wy = _ax.y; c.wz = _ax.z;
    c.age = 0; c.life = t.life; c.heat = t.heat ?? 0; c.ice = !!t.ice; c.to = t.to ?? null; c.wait = t.wait ?? 0; c.size = 1; c.base = c.mesh.scale.x; c.acc = 0;
    c.lit = t.lit ?? 0; c.roll = !!t.roll; c.twitch = t.twitch ?? 0; c.smoke = t.smoke ?? 0; c.bleed = t.bleed ?? null; c.fade = t.fade ?? 0.7; c.motes = t.motes ?? null;
    if (c.U) { c.U.uEdge.value.setRGB(t.edge[0], t.edge[1], t.edge[2]); c.U.uFx.value.set(0, 0, c.ice ? 1 : 0, c.heat); c.U.uBio.value.y = 0; c.U.uBio.value.w = 0; c.U.uScar.value.w = 0; }
    this.list.push(c);
  },
  pool(geos: BufferGeometry[], n: number, bio?: Bio): Chunk[] {
    return Array.from({ length: n }, (_, i) => {
      const U = newU(4, bio), mat = bio ? bioMaterial(U) : mechMaterial(U), mesh = new Mesh(geos[i % geos.length], mat), bb = mesh.geometry.boundingBox!;
      mesh.castShadow = true; mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh);
      return { ...blank, mesh, mat, U, ctr: bb.getCenter(new Vector3()), half: bb.getSize(new Vector3()).multiplyScalar(0.5), flat: 1, pooled: true };
    });
  },
  /** Small stuff knocked out of a machine: bolts, bits of plate. */
  scrap(x: number, y: number, z: number, n: number, vx: number, vy: number, vz: number, spread: number, heat = 0): void {
    if (!this.scrapPool.length) this.scrapPool = this.pool([
      forge().paint([1.1, 1.1, 1.15]).box(0.13, 0.016, 0.09, 0, 0, 0, 0, 0, 0, 0.006).done(), forge().paint([2.2, 1.5, 0.6]).cyl(0.022, 0.022, 0.08, 0, 0, 0, 0, 0, 0, 6).cyl(0.036, 0.036, 0.02, 0, 0.04, 0, 0, 0, 0, 6).done(),
      forge().paint([0.6, 0.6, 0.66]).ring(0.05, 0.016, 0, 0, 0, 0, 0, 0, 10).done(), forge().paint([2.1, 0.5, 0.3], 1).box(0.09, 0.02, 0.16, 0, 0, 0, 0, 0, 0, 0.006).done(),
    ], SCRAP_N);
    for (let i = 0; i < n; i++) this.fling(this.scrapPool[this.scrapNext++ % SCRAP_N], x, y, z, vx, vy, vz, spread, heat);
  },
  /** The same, off a thing of bare iron and brass that stood in the frost: nothing painted, nothing hot, and it goes cold (`edge`). */
  rivets(x: number, y: number, z: number, n: number, vx: number, vy: number, vz: number, spread: number, edge: readonly [number, number, number]): void {
    if (!this.rimePool.length) this.rimePool = this.pool([
      forge().paint([0.5, 0.52, 0.58]).box(0.11, 0.014, 0.08, 0, 0, 0, 0, 0, 0, 0.006).done(), forge().paint([2.2, 1.5, 0.6]).cyl(0.02, 0.02, 0.07, 0, 0, 0, 0, 0, 0, 6).cyl(0.032, 0.032, 0.018, 0, 0.035, 0, 0, 0, 0, 6).done(),
      forge().paint([1.9, 1.3, 0.55]).ring(0.045, 0.014, 0, 0, 0, 0, 0, 0, 10).done(), forge().paint([0.42, 0.44, 0.5]).box(0.07, 0.018, 0.13, 0, 0, 0, 0, 0, 0, 0.006).done(),
    ], SCRAP_N);
    for (let i = 0; i < n; i++) this.fling(this.rimePool[this.rimeNext++ % SCRAP_N], x, y, z, vx, vy, vz, spread, 0, edge);
  },
  /** Small stuff broken off something grown: flakes of shell, a spine. */
  chips(x: number, y: number, z: number, n: number, vx: number, vy: number, vz: number, spread: number, heat = 0): void {
    if (!this.chipPool.length) this.chipPool = this.pool([
      forge().chitin([0.07, 0.08, 0.1]).lathe([[0.02, 0.03], [0.08, 0.012], [0.12, 0]], 5, 2.2, 0.012).done(), forge().chitin([0.06, 0.07, 0.08]).horn([[0, 0, 0], [0.02, 0.07, 0], [0.01, 0.16, 0]], [0.022, 0.014, 0.002], 5).done(),
      forge().chitin([0.08, 0.07, 0.09]).lathe([[0.03, 0.02], [0.07, 0]], 4, 1.6, 0.01).done(),
    ], CHIP_N, { organ: [0, 0, 0], film: 260 });
    for (let i = 0; i < n; i++) this.fling(this.chipPool[this.chipNext++ % CHIP_N], x, y, z, vx, vy, vz, spread, heat);
  },
  fling(c: Chunk, x: number, y: number, z: number, vx: number, vy: number, vz: number, spread: number, heat: number, edge: readonly [number, number, number] = [1, 0.4, 0.08]): void {
    const at = this.list.indexOf(c);
    if (at >= 0) this.list.splice(at, 1);
    c.mesh.visible = true; c.mesh.position.set(x + RS(0.15), y + RS(0.15), z + RS(0.15)); c.mesh.quaternion.set(RS(1), RS(1), RS(1), RS(1)).normalize(); c.mesh.scale.setScalar(R(0.8, 1.5));
    this.push(c, { vx: vx * R(0.4, 1) + RS(spread), vy: vy * R(0.5, 1.2) + R(spread * 0.6), vz: vz * R(0.4, 1) + RS(spread), spin: R(8, 24), life: R(1.6, 2.6), edge, heat: heat * R(0.6, 1) });
  },
  drop(i: number): void {
    const c = this.list[i];
    if (c.pooled) c.mesh.visible = false; else { scene.remove(c.mesh); c.mat?.dispose(); }
    this.list.splice(i, 1);
  },
  clear(): void { while (this.list.length) this.drop(this.list.length - 1); },

  update(dt: number, nav: NavField): void {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const c = L[i], q = c.mesh.quaternion;
      c.age += dt;
      let gone = 0;
      if (c.to) {
        // the star takes it: it hangs a moment where it was, shaking, then goes in along a curve, and is small when it arrives
        const k = c.age - c.wait, dx = c.to[0] - c.x, dy = c.to[1] - c.y, dz = c.to[2] - c.z, d = Math.hypot(dx, dy, dz) || 1e-3;
        if (k < 0) { c.x += RS(0.012); c.y += RS(0.012) + dt * 0.5; c.z += RS(0.012); }
        else {
          const pull = (16 + 60 * k) * dt;
          c.vx += (dx / d) * pull - (dz / d) * 9 * dt; c.vy += (dy / d) * pull; c.vz += (dz / d) * pull + (dx / d) * 9 * dt;
          const drag = Math.exp(-3.2 * dt); c.vx *= drag; c.vy *= drag; c.vz *= drag;
          c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
          c.size = clamp(d / 1.6, 0.12, 1) * (1 - 0.5 * sat(k / 0.7)); gone = sat(k / 0.75) * 0.9;
          if (R() < 0.6) FX.add.spawn(c.x, c.y, c.z, dx * 2 + RS(0.4), dy * 2 + RS(0.4), dz * 2 + RS(0.4), R(0.15, 0.35), R(0.03, 0.07), 3.2, 1.1, 6, 0, 0.5);
          if (d < 0.3 || k > 0.8) { this.drop(i); continue; }
        }
      } else {
        c.vy -= 24 * dt;
        c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
        // how far its lowest corner is under its middle, as it lies now
        const e = _m.makeRotationFromQuaternion(q).elements, s = c.mesh.scale.x, ext = (Math.abs(e[1]) * c.half.x + Math.abs(e[5]) * c.half.y + Math.abs(e[9]) * c.half.z) * s;
        const g = nav.height(c.x, c.z);
        if (c.y - ext < g) {
          c.y = g + ext;
          if (c.vy < -2) {
            const hard = -c.vy;
            c.vy = hard * (c.ice ? 0.22 : 0.3); const f = c.ice ? 0.92 : 0.6; c.vx *= f; c.vz *= f; c.wx *= 0.6; c.wy *= 0.6; c.wz *= 0.6;
            if (hard > 4 && !c.pooled) { for (let j = 0; j < 4; j++) FX.add.spawn(c.x, g + 0.05, c.z, RS(2.5), R(0.8, 2.6), RS(2.5), R(0.15, 0.35), R(0.025, 0.05), c.ice ? 1.6 : 6, c.ice ? 3 : 2.4, c.ice ? 5 : 0.6, 9, 1); if (!c.ice) FX.puff(c.x, g + 0.1, c.z, 1, 0.16, 1.2, 0.5, 0.5); }
          } else if (c.roll && Math.hypot(c.vx, c.vz) > 0.35) {
            // a round thing: it goes on over the ground, turning as it goes (and when it has stopped it lies down like anything else)
            c.vy = 0;
            const f = Math.exp(-0.9 * dt), r = Math.max(ext, 0.05); c.vx *= f; c.vz *= f; c.wx = c.vz / r; c.wz = -c.vx / r; c.wy *= f;
          } else {
            c.vy = 0;
            const f = Math.exp(-(c.ice ? 1.1 : 7) * dt), wd = Math.exp(-9 * dt); c.vx *= f; c.vz *= f; c.wx *= wd; c.wy *= wd; c.wz *= wd;
            // it does not stand on a corner: it falls onto its flat
            // (and the longer it is the slower it goes over: a stilt comes down like a pole, a flake of shell at once)
            const a = c.flat * 4, ax = e[a], ay = e[a + 1], az = e[a + 2], sg = ay >= 0 ? 1 : -1, over = (34 / (1 + Math.max(c.half.x, c.half.y, c.half.z) * s * 0.55)) * dt;
            c.wx += -az * sg * over; c.wz += ax * sg * over;
            // cut off, it has not yet heard that it is dead: it flexes where it lies, less each time, and is still
            if (c.age < c.twitch && R() < dt * 5) { const k = 1 - c.age / c.twitch; c.wy += RS(7) * k; c.wx += RS(4) * k; c.wz += RS(4) * k; }
          }
        }
        if (c.heat > 0) {
          c.heat = Math.max(0, c.heat - dt * (c.pooled ? 1.1 : 0.55));
          const sp = Math.hypot(c.vx, c.vy, c.vz);
          if (!c.pooled && c.heat > 0.35) {
            c.acc += dt * (sp > 2 ? 60 : 9) * c.heat;
            while (c.acc > 1) { c.acc--; FX.add.spawn(c.x + RS(0.08), c.y + RS(0.08), c.z + RS(0.08), RS(0.4), R(0.6, 2), RS(0.4), R(0.25, 0.6), R(0.05, 0.11), 6, 2.1, 0.45, -1.4, 0.8); if (R() < 0.22) FX.soft.spawn(c.x, c.y + 0.1, c.z, RS(0.3), R(0.5, 1.2), RS(0.3), R(0.6, 1.1), R(0.35, 0.7), 0.05, 0.045, 0.045, 0, 1.2); }
          }
        }
        if (c.age < c.smoke && R() < dt * 5) FX.soft.spawn(c.x + RS(0.1), c.y + 0.1, c.z + RS(0.1), RS(0.25), R(0.5, 1.1), RS(0.25), R(0.7, 1.3), R(0.3, 0.6), 0.06, 0.06, 0.07, 0, 1);
        if (c.bleed && c.age < 1.2 && Math.hypot(c.vx, c.vy, c.vz) > 1.5 && R() < dt * 40) FX.add.spawn(c.x, c.y, c.z, c.vx * 0.3 + RS(0.5), c.vy * 0.3 + RS(0.5), c.vz * 0.3 + RS(0.5), R(0.3, 0.6), R(0.04, 0.08), c.bleed[0] * 4, c.bleed[1] * 4, c.bleed[2] * 4, 9, 0.6);
        gone = sat((c.age - (c.life - c.fade)) / c.fade);
        // it goes from its edges inward, and what it was goes up from it as sparks of its own colour
        if (c.motes && gone > 0 && gone < 1) {
          const big = Math.max(c.half.x, c.half.y, c.half.z) * c.mesh.scale.x, m = c.motes;
          if (R() < dt * (5 + 22 * Math.min(1, big * 2)) * (1 - gone)) FX.add.spawn(c.x + RS(big * 0.6), c.y + RS(0.08), c.z + RS(big * 0.6), RS(0.3), R(0.5, 1.7), RS(0.3), R(0.45, 1), R(0.03, 0.065), m[0] * 5 + 0.4, m[1] * 5 + 0.4, m[2] * 5 + 0.4, -1.3, 0.6);
        }
        if (c.age >= c.life || c.y < g - 30) { this.drop(i); continue; }
      }
      const w = Math.hypot(c.wx, c.wy, c.wz);
      if (w > 1e-3) { q.premultiply(_dq.setFromAxisAngle(_ax.set(c.wx / w, c.wy / w, c.wz / w), w * dt)); }
      if (c.to) c.mesh.scale.setScalar(c.size * c.base);
      else if (c.pooled && gone > 0) c.mesh.scale.multiplyScalar(Math.exp(-dt * 3));
      _c.copy(c.ctr).multiplyScalar(c.mesh.scale.x).applyQuaternion(q);
      c.mesh.position.set(c.x - _c.x, c.y - _c.y, c.z - _c.z);
      if (c.U) {
        // what light it had goes out of it, stuttering (unless it is something that keeps its light a while)
        if (c.age > c.lit) c.lamp = c.lamp > 0.02 ? c.lamp * Math.exp(-dt * 5) * (R() < 0.12 ? 0.3 : 1) : 0;
        c.U.uFx.value.set(c.pooled ? 0 : gone, 0, c.ice ? 1 : 0, c.heat); c.U.uLamp.value = c.age > c.lit ? c.lamp : c.lamp * (R() < 0.05 ? 0.5 : 1); c.U.uBio.value.x += dt * 0.8;
      }
    }
  },
};
