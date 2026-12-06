// The Vigil: a temple on a mountain, under a pale moon and thin cloud. Snow, and a thin wind; the road up to it past two
// terraces where things wait; the temple's face; its nave; and under a dome open at the crown, the round hall where
// whatever the temple was built to keep is kept. Far below to the east, a valley. Overhead, open space.
// (What is measured is in plan.ts; this file builds it, in order, and says what the light and the air are.)
import { ClampToEdgeWrapping, DataTexture, DataUtils, Frustum, HalfFloatType, LinearFilter, Matrix4, RedFormat, SRGBColorSpace, TextureLoader, Vector2, Vector3, Vector4, type MeshStandardMaterial, type Texture } from 'three';
import { damp, vnoise } from '../../core/math';
import { fetchAsset } from '../../core/device';
import { makeEnvironment } from '../../engine/environment';
import { ASSETS } from '../../engine/assets';
import { Contact, OCC_PARS, OCC_U } from '../../engine/contact';
import { Lights } from '../../engine/lights';
import { World, patch, type Patch } from '../../engine/materials';
import { Mirror } from '../../engine/mirror';
import { FX } from '../../engine/particles';
import { renderer, scene } from '../../engine/post/pipeline';
import { GRADEU, OUTU, RESU, VOLU } from '../../engine/post/shaders';
import { GLSL_ROOF, LENS, ROOF, STORM, uBlight, uRes, uTime } from '../../engine/uniforms';
import { camera } from '../../engine/view';
import { Foes, type SpawnTable } from '../../foes/foes';
import { Keeper } from '../../boss/boss';
import { keeperReady, loadKeeper } from '../../boss/rig';
import { Music } from '../../audio/music';
import { Sound } from '../../audio/sound';
import { chill, keeperBroken, keeperUnmade, keeperWakes } from '../../boss/scenes';
import { Cine } from '../../cine/cine';
import { RESCUE, Rescue, rescue, rescueIdle, rescueWarm } from '../../cine/rescue';
import { FoeBar } from '../../ui/foe';
import { BLADE, type Hero } from '../../hero/hero';
import { B } from '../builder';
import { Land } from '../land';
import type { LevelResult } from '../level';
import { NavField } from '../nav';
import { Rain } from '../rain';
import { Storm } from '../storm';
import { Air, WIND } from './air';
import { Fire, uFireHall } from './fire';
import { buildGround } from './ground';
import { PACK_GLSL, Pack, SNOW_DUST, packU } from './pack';
import { BOUNDS, FACE, FLOOR, GATE, HALL, KEY, NAVE, STAIR, START, floorY, groundY, inside, standY, walkable } from './plan';
import { FIRES, GLOW, HALLFIRE, HALLSKY, VISTA, placeProps } from './props';
import { Show } from './show';
import { buildShell, shellGround, shellWalls, updateHeld } from './shell';
import { Snow } from './snow';
import { Still } from './still';

/**
 * Who keeps the Vigil, and where each stands until the knight comes near (they face down the road, the way he comes).
 * Out of doors only, and nothing in the temple: what is under the dome is not theirs to keep.
 *   the lower terrace: the small ones first, and one tall one at the road out of it
 *   the head of the road up: one that runs, and comes down the slope at him
 *   the upper terrace: three kinds together, one of them standing off with its bow at the stair's foot
 *   the forecourt: the shield before the door, and small ones about its feet
 * (None of them goes over an edge: the mountain's drops are walled with stone or lie beyond where a body may be.)
 */
export const VIGIL_WARDENS: SpawnTable = {
  packs: [], small: ['skitter'], big: 'bulwark', edges: false,
  posts: [
    ['skitter', -9, 12, 0], ['lancer', -3, -1, 0],
    ['hound', 8, -28, 0],
    ['lancer', 2, -42, 0], ['hound', 19, -49, -0.5], ['arbalest', 5, -61, 0],
    ['bulwark', 0, -105, 0], ['skitter', -13, -99, 0.4],
  ],
};

/** What the camera must keep above. */
export const vigilFloor = (x: number, z: number): number => floorY(x, z) ?? (inside(x, z) ? HALL.y : groundY(x, z));

const uDepth = { value: new Vector2(1, 0) }, uSnowLay = { value: 1 }, uBounce = { value: new Vector3(0.3, 0.36, 0.5) };
/** The great stair, for whatever is drawn on it: its foot and head (z), the height of its foot and of one step; and half its width, and how many steps. */
const uStair = { value: new Vector4(STAIR.z0, STAIR.z1, STAIR.y0, (STAIR.y1 - STAIR.y0) / STAIR.n) }, uStairB = { value: new Vector2(STAIR.hw, STAIR.n) };
/**
 * What every surface in the place is told. Under a roof it has little of the sky's light. Out of doors, snow lies on
 * whatever of it faces up (but nothing that burns), and banks against the foot of whatever stands in it: it knows
 * where the ground is under it (the lattice) and how deep the snow lies there (the field), so a thing set down on the
 * mountain is in the mountain's snow and not on top of a picture of it. Its foot is in its own shade, and the snow
 * gives the moon's light back up under it. And what is too far for the picture's depth to hold is drawn nearer than it
 * is, further things still behind nearer ones: the far range is six kilometres off, and the depth buffer ends at one
 * and a half.
 */
const vigilWorld: Patch = {
  key: 'vigil',
  uniforms: { ...ROOF, ...packU, ...OCC_U, uVgDepth: uDepth, uVgLay: uSnowLay, uVgBounce: uBounce, uVgStair: uStair, uVgStairB: uStairB, uVgClip: Mirror.uClip },
  vsPars: 'uniform vec2 uVgDepth;',
  vsEnd: /* glsl */ `{ float vgW = gl_Position.w; if (vgW > 300.){ float vgL = 300. + 1080.*(1. - exp(-(vgW - 300.)/1080.)); gl_Position.z = (uVgDepth.x - uVgDepth.y/vgL)*vgW; } }`,
  fsPars: GLSL_ROOF + PACK_GLSL + OCC_PARS + /* glsl */ `uniform vec3 uRoofAmb, uVgBounce; uniform float uVgLay, uVgClip; uniform sampler2D tVgLat; uniform vec4 uVgLat, uVgStair; uniform vec2 uVgStairB;
float vgLay = 0., vgRoof = 0., vgH = 1e3, vgDp = 0., vgRime = 0., vgBank = 0.;
/* the ground's height under g, from the lattice its own mesh was laid on (a point a metre); a long way down where the lattice does not reach */
float vgGround(vec2 g){
  vec2 q = g - uVgLat.xy; if (q.x < 0. || q.y < 0. || q.x > uVgLat.z - 1.001 || q.y > uVgLat.w - 1.001) return -1e4;
  ivec2 i = ivec2(q); vec2 f = fract(q);
  return mix(mix(texelFetch(tVgLat, i, 0).r, texelFetch(tVgLat, i + ivec2(1, 0), 0).r, f.x), mix(texelFetch(tVgLat, i + ivec2(0, 1), 0).r, texelFetch(tVgLat, i + ivec2(1, 1), 0).r, f.x), f.y); }
`,
  fsAlbedo: /* glsl */ `{
    // (a mirror floor's own eye is under the floor: it is shown nothing that is)
    if (vWPos.y < uVgClip) discard;
    // (snow blows in at a door as far as the wind takes it, which is not a ruled line across the floor)
    vgRoof = roofed(vWPos + vec3(0., 0., (fn(vWPos.xz*.8 + 3.) - .4)*2.6));
  #if !defined(VD_BODY) && !defined(VD_OWN)
    if (vgRoof < 1.){
      float vgG = vgGround(vWPos.xz), vgSwept = 0.;
      if (vgG > -9e3){ vgH = vWPos.y - vgG; vgDp = vgField(vWPos.xz).r*.8; }
      // the great stair is its own ground, a step at a time: it is walked down its middle and swept there, and keeps its
      // snow toward its sides and in the angle of every step
      if (vWPos.z < uVgStair.x + .3 && vWPos.z > uVgStair.y - .3 && abs(vWPos.x) < uVgStairB.x + .2){
        float vgK = clamp(floor((uVgStair.x - vWPos.z - .03)/(uVgStair.x - uVgStair.y)*uVgStairB.y) + 1., 0., uVgStairB.y);
        // (how far out from the middle, with a ragged edge to it; and the back of a tread, under the next riser, counts as further out)
        float vgRun = (uVgStair.x - uVgStair.y)/uVgStairB.y, vgBack = clamp((uVgStair.x - vWPos.z)/vgRun - vgK + 1., 0., 1.);
        float vgSide = abs(vWPos.x)/uVgStairB.x + (fn(vWPos.xz*.45 + 3.) - .5)*.2 + (fn(vWPos.xz*2.9) - .5)*.07 + .3*smoothstep(.5, 1., vgBack);
        vgH = vWPos.y - (uVgStair.z + vgK*uVgStair.w); vgDp = .015 + .2*smoothstep(.35, .95, vgSide); vgSwept = 1. - smoothstep(.3, .62, vgSide); }
      float vgUp = 0.;
    #ifndef FLAT_SHADED
      vgUp = inverseTransformDirection(normalize(vNormal), viewMatrix).y;
      vgLay = smoothstep(.58, .82, vgUp + (fn(vWPos.xz*.9 + vWPos.y*.7) - .5)*.34)*(1. - vgSwept*.92);
    #endif
      // What was painted under a warm lamp stands here under a cold moon, beside snow. Out of doors the paint gives up
      // near half its colour to the stone under it, and rime has taken the upper side and the weather side of
      // everything, in patches: the same frost on every made thing, whoever made it.
    #ifndef VG_ICE
      { float vgO = 1. - vgRoof, vgL = dot(diffuseColor.rgb, vec3(.3, .55, .15));
        diffuseColor.rgb = mix(diffuseColor.rgb, vgL*vec3(.93, .98, 1.1), .42*vgO);
        vgRime = smoothstep(.5, .86, fn(vWPos.xz*.55 + vWPos.y*.8 + 11.)*.75 + fn(vWPos.xz*2.7 - vWPos.y*2.1)*.25 + .22*vgUp)*vgO;
      #ifdef VG_FIRE
        // (a torch keeps its own fire's reach clear: no rime above its knee)
        vgRime *= 1. - smoothstep(.8, 1.5, vgH);
      #endif
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.47, .53, .64), vgRime*.34); }
    #endif
      // snow banked against the foot of it: as high as the snow is deep there, and never to a line
      float vgBk = (.05 + vgDp*.62)*(.45 + 1.1*fn(vWPos.xz*1.3 + 7.))*smoothstep(.02, .07, vgDp);
      // (where no snow lies there is no bank, and no edge of one to draw)
      float vgB2 = max(vgBk, .004);
      vgBank = (1. - smoothstep(vgB2*.5, vgB2, vgH + (fn(vWPos.xz*7. + vWPos.y*5.) - .5)*.06))*smoothstep(.004, .03, vgBk)*uVgLay*(1. - vgRoof);
      vgLay = max(vgLay, vgBank);
      vgLay *= uVgLay*(1. - vgRoof);
    #ifdef VG_FIRE
      // (nor snow: none lies on coals, nor on the can they burn in)
      vgLay *= 1. - smoothstep(.8, 1.5, vgH);
    #endif
    #ifdef USE_EMISSIVEMAP
      vec3 vgE = texture2D(emissiveMap, vEmissiveMapUv).rgb; vgLay *= 1. - smoothstep(.03, .2, max(vgE.r, max(vgE.g, vgE.b)));
    #endif
    #ifdef VG_ICE
      vgLay *= 1. - vgIce*.8;
    #endif
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.8, .84, .92)*(.9 + .2*fn(vWPos.xz*7.)), vgLay); }
    // (the temple's stone is nearly black as it was made: it is given enough of a face to take the light)
    // (and what is pale already is left as it is, or a fire beside it burns it out)
    float vgPale = max(vgLay, smoothstep(.3, .7, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b))));
    #ifdef VG_ICE
      vgPale = max(vgPale, vgIce);
    #endif
    // (but a torch's black iron is left black: it stands a hand from its own fire, and wants no help taking the light)
    #ifndef VG_FIRE
    diffuseColor.rgb *= mix(1.7, 1., vgPale);
    #endif
  #endif
  }`,
  fsSurface: 'roughnessFactor = mix(mix(roughnessFactor, .8, vgRime*.6), .86, vgLay); metalnessFactor *= (1. - vgLay)*(1. - .45*(1. - vgRoof))*(1. - .5*vgRime);',
  // (snow is soft: it has none of the chisel marks of what it lies on)
  fsNormal: /* glsl */ `#if !defined(VD_BODY) && !defined(VD_OWN) && !defined(FLAT_SHADED)
    normal = normalize(mix(normal, nonPerturbedNormal, vgLay*.75));
    // (and the bank at a thing's foot is the ground's own snow, lying as the ground lies: it takes the light as the ground beside it does)
    normal = normalize(mix(normal, (viewMatrix*vec4(0., 1., 0., 0.)).xyz, vgBank*.6));
  #endif`,
  fsLight: /* glsl */ `reflectedLight.indirectDiffuse *= mix(vec3(1.), uRoofAmb, vgRoof); reflectedLight.indirectSpecular *= mix(1., .3, vgRoof);
  #if !defined(VD_BODY) && !defined(VD_OWN)
  if (vgH < 6.){
    // the foot of whatever stands on the ground is in its own shade, and sees little of the sky
    float vgF = 1. - smoothstep(0., .85, vgH); vgF *= vgF*(1. - vgLay);
    reflectedLight.indirectDiffuse *= 1. - .55*vgF; reflectedLight.indirectSpecular *= 1. - .7*vgF; reflectedLight.directDiffuse *= 1. - .25*vgF;
    // and the snow gives the moon back, up under whatever stands over it
    float vgDn = .5 - .5*inverseTransformDirection(normal, viewMatrix).y;
    reflectedLight.indirectDiffuse += uVgBounce*material.diffuseContribution*(RECIPROCAL_PI*exp(-max(vgH, 0.)/1.5)*smoothstep(.03, .14, vgDp)*(.2 + .8*vgDn)*(1. - .6*vgF));
  }
  // whoever stands on it keeps the light off it: the fires here throw no shadows of their own, and the moon's does not
  // come indoors or into another thing's shade, so without this nobody had a shadow on a floor or a stair. Where the
  // moon does reach, its own shadow is the shadow, and this is next to nothing: one body does not have two
  { vec2 vgO = occAt(vWPos, inverseTransformDirection(normal, viewMatrix)); float vgOk = mix(1., vgO.x*vgO.y, .8*(1. - .85*vdKey));
    reflectedLight.directDiffuse *= vgOk; reflectedLight.directSpecular *= vgOk; reflectedLight.indirectDiffuse *= vgOk; reflectedLight.indirectSpecular *= vgOk;
    vdRefl *= vgOk; }
  // the eye is opened wide indoors, for the fires' sake (updateVigil): by that, what the moon lays on a floor in there
  // would burn white. It is held to what the same moon is on the snow outside, and cold
  { float vgIn = vdKey*vgRoof; reflectedLight.directDiffuse *= mix(vec3(1.), vec3(.4, .48, .62), vgIn); reflectedLight.directSpecular *= mix(1., .45, vgIn); }
  #endif`,
};

// ---------------------------------------------------------------------------------------------------------- ice
/**
 * Ice that is ice. What a model has painted the blue of ice is made so: it has next to no colour on its face (frost
 * where there is frost), it is smooth, and what is seen in it is what is behind it, bent on the way through and gone
 * blue-green with the thickness of it (red is the first thing ice takes out of light). The picture behind it is last
 * frame's, which nothing can tell. The moon behind a crystal lights it through, and so does a fire near it; and inside
 * it, at two depths, the cracks and the white of old breaks stand where they are while the eye goes round them.
 *
 * Ice that is carried (VG_CARRIED: the keeper's sword and her wings, boss/rig.ts) is the same ice, drawn so that it
 * holds still while it moves. (Kevin, 2026-12-06: "there is still a lot of flickering issues on the wing and sword.")
 * Measured on film, two things were wrong with it. Standing in her hand, her sword had four times the one-frame
 * flashes of the same sword held frozen: the moon and the fires caught in relief finer than the pixels on ice as
 * smooth as glass, last frame's picture looked up through every facet of that relief, and specks of white paint read
 * as frost one frame and as clear ice the next. And with the eye turning half a pixel a frame, nine pixels in ten of
 * a wing were not what their neighbours said they should be, where the same wing drawn sixteen times as fine and
 * shrunk had one in six: nearly all of that was the last pass, which sharpens, doubling relief that was already as
 * hard as pixels can show. So for what is carried: the frost is read from the paint gone a little soft; what the
 * pixels cannot hold of the relief is taken out of the way the surface faces (boss/rig.ts: soften) and put into how
 * rough it is; the ice is a little less smooth; what shows through it is the picture behind gone very soft (its
 * colour, not its shapes, which lagged a frame behind the blade and trailed after it); and it is not sharpened
 * (vgCalm, and engine/materials.ts: vdCalm).
 */
const icePatch: Patch = {
  key: 'vgice', wet: 0,
  uniforms: { tVgBack: GRADEU.tD0, uVgRes: uRes },
  fsPars: /* glsl */ `
#define VG_ICE
uniform sampler2D tVgBack; uniform vec2 uVgRes;
float vgIce = 0., vgFrost = 0.; vec3 vgAt;
float vgCrack(vec3 p){ float a = fn(p.xy*2.1 + p.z*1.3), b = fn(p.zy*2.7 + p.x*1.9 + 5.); return pow(1. - abs(a + b - 1.), 9.); }
`,
  fsAlbedo: /* glsl */ `{
    vec3 c = diffuseColor.rgb;
    #if defined(VG_CARRIED) && defined(USE_MAP)
    c = texture2D(map, vMapUv, 1.5).rgb*diffuse;
    #endif
    float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
    // what of this is ice: whatever was painted the blue of it (the rock it stands in and the snow on it are grey)
    vgIce = smoothstep(.1, .3, (mx - mn)/max(mx, .02))*smoothstep(.0, .05, min(c.b, c.g) - c.r)*smoothstep(.06, .2, mx);
    // (its frost and its old breaks are where they are in the world; in ice that is carried they are where they are in
    // the ice, or they would stand still as it went through them: VG_CARRIED, and vgOwn is the place in it, in metres)
    #ifdef VG_CARRIED
    vgAt = vgOwn;
    #else
    vgAt = vWPos;
    #endif
    float fr = fn(vgAt.xz*2.3 + vgAt.y*1.7)*.55 + fn(vgAt.xy*8.7 + vgAt.z*4.1)*.45;
    // frost keeps to the edges and the tops, and lies in patches on the faces
    vgFrost = smoothstep(.5, .78, fr + (mx - .55)*.5);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.04, .065, .085), vec3(.5, .56, .63), vgFrost), vgIce);
  }`,
  fsSurface: /* glsl */ `
    #ifdef VG_CARRIED
    roughnessFactor = mix(roughnessFactor, mix(.15, .5, vgFrost), vgIce);
    #else
    roughnessFactor = mix(roughnessFactor, mix(.07, .5, vgFrost), vgIce);
    #endif
    metalnessFactor *= 1. - vgIce;`,
  // (how fast the way the surface faces changes from one pixel to the next is how much of its relief the pixels are
  // missing: that much of it is smoothed away, and the light it would have thrown in points is spread instead)
  fsNormal: /* glsl */ `
    #ifdef VG_CARRIED
    // (her ice from far off: once a pixel covers more of a blade than its ridges are apart, it is lit by the way the
    // blade faces with those ridges smoothed out of it, and from further still with its larger relief gone too:
    // boss/rig.ts, soften. What the painted relief adds to that goes by half. vgPix: how much of the ice a pixel
    // covers, in metres; vgCalm: from how near the last pass leaves it unsharpened, all but the closest looks at it)
    { float vgPix = length(fwidth(vgOwn)), vgK1 = smoothstep(.0035, .009, vgPix), vgK2 = smoothstep(.015, .036, vgPix);
      vgCalm = smoothstep(.0016, .005, vgPix);
      if (vgK1 > 0. && dot(vgS1, vgS1) > .01){
        vec3 vgBase = normalize(mix(mix(nonPerturbedNormal, normalize(vgS1), vgK1), normalize(vgS2), vgK2));
        normal = normalize(vgBase + (normal - nonPerturbedNormal)*(1. - .5*vgK1));
        nonPerturbedNormal = vgBase; } }
    { vec3 vgDx = dFdx(normal), vgDy = dFdy(normal); float vgVar = dot(vgDx, vgDx) + dot(vgDy, vgDy);
      normal = normalize(mix(normal, nonPerturbedNormal, .65*smoothstep(.03, .5, vgVar)));
      float vgA = roughnessFactor*roughnessFactor; roughnessFactor = sqrt(sqrt(min(vgA*vgA + min(vgVar*.5, .18), 1.))); }
    #endif`,
  fsEmissive: 'totalEmissiveRadiance *= 1. - .7*vgIce;',
  fsLight: /* glsl */ `if (vgIce > .01){
    vec3 vgN = normal, vgV = geometryViewDir; float vgNv = saturate(dot(vgN, vgV)), vgDist = length(vViewPosition);
    // ---- light through it: the moon behind it, a fire beside it
    vec3 vgThru = vec3(0.);
    #if NUM_DIR_LIGHTS > 0
    { vec3 vgL = directionalLights[0].direction; vgThru += directionalLights[0].color*(pow(saturate(dot(vgV, -normalize(vgL + vgN*.5))), 3.)*.8 + .1*saturate(.4 - dot(vgN, vgL)*.6)); }
    #endif
    #if NUM_POINT_LIGHTS > 0
    for (int vgI = 0; vgI < NUM_POINT_LIGHTS; vgI++){ IncidentLight vgD; getPointLightInfo(pointLights[vgI], geometryPosition, vgD); if (!vgD.visible) continue;
      vgThru += vgD.color*(pow(saturate(dot(vgV, -normalize(vgD.direction + vgN*.5))), 3.)*.7 + .16*saturate(.5 - .5*dot(vgN, vgD.direction))); }
    #endif
    // ---- what is behind it, bent: thicker through the middle of a crystal than at its edge
    float vgTh = .3 + .7*vgNv;
    vec3 vgAb = exp(-vec3(1.7, .72, .52)*vgTh*1.5);
    vec2 vgUv = gl_FragCoord.xy/uVgRes;
    #ifdef VG_CARRIED
    vec2 vgOff = -normalize(mix(nonPerturbedNormal, vgN, .35)).xy*vec2(uVgRes.y/uVgRes.x, 1.)*(.26/max(vgDist, 1.6))*(.4 + .6*vgNv);
    vec3 vgBack = texture2D(tVgSoft, clamp(vgUv + vgOff, .003, .997)).rgb;
    // ---- and what is in it: cracks and old breaks, a hand and a forearm down (the eye's place in the ice's own frame)
    vec3 vgW = normalize(vgOwn - vgEye);
    #else
    vec2 vgOff = -vgN.xy*vec2(uVgRes.y/uVgRes.x, 1.)*(.26/max(vgDist, 1.6))*(.4 + .6*vgNv);
    vec3 vgBack = vec3(texture2D(tVgBack, clamp(vgUv + vgOff*.92, .003, .997)).r, texture2D(tVgBack, clamp(vgUv + vgOff, .003, .997)).g, texture2D(tVgBack, clamp(vgUv + vgOff*1.09, .003, .997)).b);
    // ---- and what is in it: cracks and old breaks, a hand and a forearm down
    vec3 vgW = normalize(vWPos - cameraPosition);
    #endif
    float vgIn = vgCrack(vgAt + vgW*.16)*.7 + vgCrack(vgAt*.6 + vgW*.34 + 9.)*.5;
    vec3 vgAmb = reflectedLight.indirectDiffuse/max(material.diffuseContribution, vec3(.02));
    vec3 vgBody = vgBack*vgAb + (vgThru*vec3(.46, .72, .86) + vgAmb*vec3(.035, .055, .07))*(.22 + vgIn*.9)*(.4 + .6*vgTh);
    float vgT = vgIce*(1. - .82*vgFrost)*(1. - pow(1. - vgNv, 4.)*.8);
    reflectedLight.directDiffuse *= 1. - vgT; reflectedLight.indirectDiffuse *= 1. - vgT;
    totalEmissiveRadiance += vgBody*vgT;
  }`,
};
/**
 * A banner in what wind there is. The cloth hangs from its bar to the right of the pole (the model's own measure: x to
 * the right, y up, each a share of half its height): it moves more the further it hangs below the bar, a wave running
 * down it and the whole length swinging; the pennants on the stay move a little; and it all comes and goes with the gusts.
 */
const bannerPatch: Patch = {
  key: 'vgbanner',
  vsMove: /* glsl */ `{ float vgPh = fract(sin(dot(modelMatrix[3].xz, vec2(12.9898, 78.233)))*43758.5453)*6.2832, vgLean = position.x - .22*position.y;
    float vgC = smoothstep(.09, .2, vgLean)*smoothstep(.74, 0., position.y), vgP = smoothstep(-.13, -.24, vgLean)*smoothstep(-.15, .05, position.y)*smoothstep(.55, .4, position.y)*.5;
    float vgK = (vgC*vgC + vgP)*(.55 + .45*sin(uTime*.37 + vgPh)*sin(uTime*.23 + vgPh*1.7));
    transformed.z += vgK*(sin(position.y*7. - uTime*2.3 + vgPh)*.016 + sin(position.y*3.1 + position.x*5. - uTime*1.25 + vgPh*2.)*.03 + sin(uTime*.8 + vgPh)*.024*(.74 - position.y));
    transformed.x += vgK*sin(position.y*4.3 - uTime*1.7 + vgPh)*.01; }`,
};
/**
 * The ice out of doors holds a light of its own (Kevin, 2026-12-06: "For the crystals outside the temple, let's make
 * them glow a bit in a color"): a glacier's blue, deepest where a crystal is thickest and along its old breaks, and
 * breathing slowly, each stand of it in its own time. `GLEAM` is the colour, and how much of it.
 */
const GLEAM = [0.016, 0.105, 0.34] as const;
const iceGlow: Patch = {
  key: 'vgglow',
  uniforms: { uVgGleam: { value: new Vector3(GLEAM[0], GLEAM[1], GLEAM[2]) } },
  fsPars: 'uniform vec3 uVgGleam;',
  fsLight: /* glsl */ `if (vgIce > .01){
    float ggNv = saturate(dot(normal, geometryViewDir)), ggTh = .3 + .7*ggNv;
    vec3 ggW = normalize(vWPos - cameraPosition);
    float ggIn = vgCrack(vWPos + ggW*.16)*.7 + vgCrack(vWPos*.6 + ggW*.34 + 9.)*.5;
    float ggBreath = .8 + .2*sin(uTime*.55 + vWPos.x*.21 + vWPos.z*.17);
    totalEmissiveRadiance += uVgGleam*vgIce*(1. - .8*vgFrost)*(.15 + .85*ggTh*ggTh)*(.6 + 1.25*ggIn)*ggBreath;
  }`,
};
/** The ice that stands out of doors (the keeper's own, her sword and her wings, is not lit from within). */
const OUTICE = ['ice_spikes', 'ice_spire', 'frozen_fall', 'ice_block_a', 'ice_shards'];
/** The models that have ice in them. */
/**
 * What was painted to glow in colours of its own glows as the moon does instead: one cold light, by how bright the
 * paint was. (The nave's windows were made teal and violet. There is no violet in this place.)
 */
const moonGlow: Patch = { key: 'vgmoon', fsEmissive: 'totalEmissiveRadiance = vec3(dot(totalEmissiveRadiance, vec3(.3, .55, .15)))*vec3(.5, .72, 1.);' };
const MOONLIT = ['nave_window'];
/**
 * A torch is the nearest thing to its own fire. By the square of the distance its can takes a hundred times the light
 * the floor does, and comes out a bright cut-out pasted on the picture. But a flame is not a point: nothing is lit by
 * it as if it were nearer than the flame is wide. So what a torch's own stuff is given by the lamps is bent over
 * toward a ceiling, no brighter than the pool the fire makes on the ground.
 */
const ownFire: Patch = {
  key: 'ownfire',
  // (and the place's own shading is told what it is: vigilWorld keeps snow and rime off what the fire keeps warm)
  fsPars: '\n#define VG_FIRE\n',
  fsLight: /* glsl */ `{ float ofD = dot(reflectedLight.directDiffuse, vec3(.3, .5, .2)), ofS = dot(reflectedLight.directSpecular, vec3(.3, .5, .2));
    reflectedLight.directDiffuse /= 1. + ofD*4.; reflectedLight.directSpecular /= 1. + ofS*5.; }`,
};
const OWNFIRE = ['torch_post', 'torch_stand'];
const ICY = ['ice_spikes', 'ice_spire', 'frozen_fall', 'ice_block_a', 'ice_shards', 'keeper_sword', 'keeper_plume'];

/**
 * How open the eye stands out of doors, and the air there. It is a night of fine snow in the air: `FOG` is how much
 * haze there is to a metre of it (indoors, `FOG_IN`), thick enough that the far end of a terrace stands in it and the
 * mountains across the valley are shapes; it lies to `FOG_TOP` metres over the hero's head and thins above that
 * (by `FOG_THIN` to the metre), so the sky is seen through it and the horizon is not; `AIR` is how many times over it shows the moon it holds; and
 * `LOW` is how much snow the wind carries along the ground, to a metre.
 * (Kevin, 2026-12-06: "the snow haze outside is too much. it causes the outside to be too bright and white"; and
 * then, of a first cut that took nearly half of it away: "we still want some of the snow haze, just do a reduction".
 * Out of doors there is three quarters of the haze there was, it shows the moon a little less, and three quarters of
 * the snow blows along the ground: FOG was 0.0105, AIR 1.42, LOW 0.12.)
 */
const EXPO = 1.3, FOG = 0.0082, FOG_IN = 0.0132, FOG_TOP = 5, FOG_THIN = 0.045, AIR = 1.25, LOW = 0.09;
let indoors = 0;
const _fr = new Frustum(), _pm = new Matrix4();
/** Every frame while the Vigil is played. */
/** What the round hall keeps (null where its files did not come). */
export let KEPT: Keeper | null = null;
/** Its scenes are played (?cine=0: they are not, and what each would leave is simply so). */
/** How much of the moon shows in the hall's air (shaders.ts, uShaftB). */
const SHAFT_HALL = 1.7;
const SCENES = new URLSearchParams(location.search).get('cine') !== '0';
let keptNav: NavField | null = null, keptFor: Hero | null = null;
/** She has been broken open once already (that scene is played once). */
let brokenOnce = false;
/** The hall's keeper: it sleeps until the knight is well into the hall, and its three scenes are played as they fall due. */
function keep(dt: number, hero: Hero): void {
  const b = KEPT, nav = keptNav;
  if (!b || !nav) return;
  if (!keptFor) {
    keptFor = hero;
    b.onHalf = () => { if (SCENES && !brokenOnce) { brokenOnce = true; Cine.play(keeperBroken(b, hero, nav, HALL)); } else { b.star = b.starTo = 1.7; b.fight(); chill(); } };
    b.onEnd = () => { if (SCENES) Cine.play(keeperUnmade(b, hero, nav, HALL)); else { b.plant(); b.finish(); FoeBar.foe = null; Show.rest(); } };
  }
  b.step(dt, hero);
  if (b.state !== 'asleep' || Cine.on || hero.absent || hero.dead) return;
  // (he has come down the steps and through the arch: the scene has him walk in from there)
  if (hero.z > HALL.z + HALL.r - 2.5 || Math.hypot(hero.x - HALL.x, hero.z - HALL.z) > HALL.r) return;
  if (SCENES) Cine.play(keeperWakes(b, hero, nav, HALL));
  else { b.star = b.starTo = 1; b.fight(); FoeBar.foe = b; }
}
/**
 * The knight has fallen: they cannot lose. The fall is left in the play camera a moment, and then they are given back
 * where they lie (cine/rescue.ts: the lamp, the voice, the carton), whole, with the fight where it was: what felled
 * them has kept what they had taken from it.
 */
let rescues = 0;
function fallen(hero: Hero): void {
  if (!hero.souls || !hero.dead || Cine.on || hero.deadFor < RESCUE.wait) return;
  const b = KEPT;
  if (!keptNav) return;
  Cine.play(rescue(hero, keptNav, b && b.alive && b.state !== 'asleep' && b.state !== 'scene' ? b : null, rescues++));
}
/**
 * The score follows the knight (audio/music.ts plays it). The mountain's sixteen bars are a cold air with its tune on
 * the road, the air thinner over low strings under the roof, a pulse under it while something that is awake is within
 * call, and drums while it is within reach; the keeper has its own two sets, the second once it is broken open, and
 * the mountain's tune comes back when the keeper is gone. A scene asks for its own cue, and is left alone.
 * Seconds a fight's music outlasts the fight; how near is within reach (m).
 */
const SCORE = { heat: 5, wary: 4, reach: 11 };
let heat = 0, wary = 0, bossSets = false;
function score(dt: number, hero: Hero): void {
  Music.tick();
  // (the wind is the valley's: under the roof there is less of it)
  Sound.share(1 - 0.65 * indoors);
  if (!bossSets && Music.man && hero.z < NAVE.z1 + 8) { bossSets = true; Music.need('boss1', 'wake', 'boss2', 'broken', 'unmade'); }
  if (Cine.on) return;
  if (hero.dead) { heat = wary = 0; Music.follow('vigil', { air: 0.5 }, 3); return; }
  const b = KEPT;
  if (b && b.state !== 'asleep' && b.state !== 'scene' && b.state !== 'dying' && b.state !== 'dead') {
    if (b.phase > 1) Music.follow('boss2', { low: 1, top: 1 }, 1.5);
    else Music.follow('boss1', { low: 1, top: b.hp < b.hpMax * 0.86 ? 1 : 0 }, 1.5);
    return;
  }
  if (b && b.state === 'dead') { Music.follow('vigil', { air: 1, tune: 1, nave: 0.5 }, 3); return; }
  // (a Warden that has seen the knight, or is at them: one that only stands at its post is no fight)
  let near = false, roused = false;
  for (const f of Foes.list as readonly { alive: boolean; awake: boolean; hold: boolean; state: string; x: number; z: number }[]) {
    if ((f as unknown) === b || !f.alive || !f.awake || f.hold || f.state === 'idle' || f.state === 'dying' || f.state === 'dead') continue;
    roused = true;
    if (Math.hypot(f.x - hero.x, f.z - hero.z) < SCORE.reach) { near = true; break; }
  }
  heat = near ? SCORE.heat : heat - dt; wary = roused ? SCORE.wary : wary - dt;
  if (heat > 0) Music.follow('vigil', { air: 0.5, tense: 1, fight: 1 }, 1.2);
  else if (wary > 0) Music.follow('vigil', { air: 1, tense: 1 }, 2);
  else if (hero.z < NAVE.z1) Music.follow('vigil', { air: 0.6, nave: 1 }, 3);
  else Music.follow('vigil', { air: 1, tune: 1 }, 3);
}
export function updateVigil(dt: number, hero: Hero): void {
  Snow.update(dt);
  keep(dt, hero);
  rescueIdle(); fallen(hero);
  score(dt, hero);
  Show.update(dt);
  // what stands in the valley and the sky is drawn only while it is in view (the far end of the eye's box is no bound on it)
  _fr.setFromProjectionMatrix(_pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const t = uTime.value;
  for (const v of VISTA) {
    let see = true; for (let k = 0; k < 6 && see; k++) if (k !== 4 && _fr.planes[k].normal.x * v.x + _fr.planes[k].normal.y * v.y + _fr.planes[k].normal.z * v.z + _fr.planes[k].constant < -v.r) see = false;
    v.me.visible = see;
    if (!see || !v.mv) continue;
    // what hangs in the sky rides, turns and wanders, each in its own time
    const mv = v.mv, ph = v.ph!, bob = Math.sin((t * 6.2832) / mv[1] + ph) * mv[0], wan = Math.sin((t * 6.2832) / mv[4] + ph * 1.7) * mv[3];
    _pm.makeTranslation(-v.px!, -v.py!, -v.pz!); v.me.matrix.multiplyMatrices(_pm, v.m0!);
    if (mv[2]) v.me.matrix.premultiply(_pm.makeRotationY(mv[2] * t));
    v.me.matrix.premultiply(_pm.makeTranslation(v.px! + wan * 0.5, v.py! + bob, v.pz! + wan)); v.me.matrixWorld.copy(v.me.matrix);
  }
  Pack.update(dt, hero);
  updateHeld(t, Show.now.stir);
  // what a scene has asked of the hall: its fires (a fire burning low gutters), and the moon in its air
  const sf = Show.now.fire, burn = sf < 1 ? sf * (1 - 0.45 * (1 - sf) * (0.5 + 0.5 * Math.sin(t * 27) * Math.sin(t * 6.1))) : sf;
  uFireHall.value.set(HALL.x, HALL.z, HALL.r, burn);
  for (const l of HALLFIRE) l.on = burn;
  if (HALLSKY) HALLSKY.on = Show.now.moon;
  VOLU.uShaftB.value.w = SHAFT_HALL * Show.now.moon;
  // the eye opens as it goes in out of the moonlight, and the air indoors holds what light comes through the windows
  const inn = hero.z < FACE.z1 - 2 ? 1 : hero.z < FACE.z1 + 10 ? (FACE.z1 + 10 - hero.z) / 12 : 0;
  indoors = damp(indoors, inn, 1.6, dt);
  // (the rescue darkens the place, out of doors by more: there is more light there to lose; and its lamp is told how
  // much less the eye is taking in than it would in the hall)
  const eye = EXPO + 0.95 * indoors + Show.now.open, dim = Rescue.dim < 1 ? Math.pow(Rescue.dim, 1.5 - 0.5 * indoors) : 1;
  GRADEU.uExposure.value = eye * dim; Rescue.gain = (EXPO + 0.95) * Rescue.dim / (eye * dim);
  // (out of doors the haze comes up the valley in banks and thins again, and the wind takes more snow off the ground in its gusts)
  const out = 1 - indoors, gust = Math.max(Show.now.gust, Math.min(1, Math.max(0, (Storm.gust - 0.7) / 0.8)));
  VOLU.uFog.value = FOG * (0.8 + 0.4 * vnoise(t * 0.05, 5.1)) * out + FOG_IN * indoors; VOLU.uFogY.value = hero.y + FOG_TOP * out + 80 * indoors;
  VOLU.uFogH.value = FOG_THIN * out + 0.055 * indoors; VOLU.uAir.value = 1 + (AIR - 1) * out; VOLU.uDensity.value = 0.03 + 0.03 * out;
  // (a shaft's edge is soft in the open air; under the roof the shafts are narrow, and are left as they fall)
  VOLU.uShadowSoft.value = 1.3 * out;
  VOLU.uLow.value.x = LOW * out * (0.5 + 0.9 * gust); VOLU.uLowW.value.z += dt * (2.6 + 3.4 * gust);
  VOLU.uPool.value.set(0, 1 / 0.75, 0);
  FX.moteU.uAmb.value.setRGB(0.02 + 0.04 * indoors, 0.03 + 0.03 * indoors, 0.05);
  // the blade's own pool of light: on moonlit snow the whole of it is a lamp held to the ground, and it puts out the
  // hero's shadow where the shadow starts, at her feet. Indoors, in the dark, more of it is wanted
  BLADE.pool = 0.34 + 0.4 * indoors;
  // The fires throw no shadows of their own. The dark the hero keeps on a floor (engine/contact.ts) leans away from
  // where most of the light about her comes from: the fires near her, and out of doors the moon.
  let lx = 0, ly = 0, lz = 0;
  for (const s of Lights.sources) {
    if (!s.on || s.prio || s.pin || s.i <= 0) continue;   // (not her own lights, nor a spell's)
    const dx = s.x - hero.x, dy = s.y - hero.y - 0.9, dz = s.z - hero.z, d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > s.range * s.range || d2 > 400) continue;
    const w = s.i / ((d2 + 3) * Math.sqrt(d2 + 0.01)); lx += dx * w; ly += dy * w; lz += dz * w;
  }
  const ll = Math.hypot(lx, ly, lz), fk = ll > 1e-5 ? (Math.min(1, ll / 1.2) * (0.25 + 0.75 * indoors)) / ll : 0, mk = 0.5 * (1 - indoors);
  _lean.set(lx * fk + KEY[0] * mk, Math.max(0, ly * fk) + KEY[1] * mk, lz * fk + KEY[2] * mk); Contact.lean = _lean;
}
const _lean = new Vector3();

export function* buildVigil(): Generator<{ p: number }, LevelResult> {
  const nav = new NavField(BOUNDS.x0, BOUNDS.z0, BOUNDS.x1, BOUNDS.z1);
  B.begin(nav); B.exact = true;
  // ---- the sky and its light: the moon, low in the north-north-west, and the gas behind it. Under it the snow is
  // lit from ahead and to the left all the way up the road, and every shadow comes down the road toward the eye.
  Storm.key.set(KEY[0], KEY[1], KEY[2]).normalize(); Storm.keyCol.setRGB(0.62, 0.73, 1); Storm.keyI = 2.5;
  Storm.airKey.setRGB(0.055, 0.08, 0.135); Storm.fog.setRGB(0.007, 0.0108, 0.0195); Storm.glow.setRGB(0.28, 0.4, 0.62);
  Storm.hemiI = 0.5; Storm.env = 0.6; Storm.hemiSky.setRGB(0.25, 0.36, 0.57); Storm.hemiGround.setRGB(0.14, 0.17, 0.24);
  Storm.wet = 0; Storm.snow = true; Storm.base = 0; Storm.calm = true; Storm.bearing = 0.6; Rain.on = false;
  STORM.uKeyDir.value.copy(Storm.key); STORM.uKeyCol.value.copy(Storm.airKey); STORM.uFogCol.value.copy(Storm.fog); STORM.uSkyGlow.value.copy(Storm.glow);
  STORM.uWet.value = 0; STORM.uRain.value = 0;
  // (no rain falls here, so no water stands on the lens: not even what the picture starts with before the weather has had its say)
  GRADEU.uLens.value = 0;
  const loader = new TextureLoader();
  let sky = 0;
  const pic = (file: string, into: { value: Texture | null }): void => {
    fetchAsset('sky', file, (url) => loader.loadAsync(url)).then((t) => { t.colorSpace = SRGBColorSpace; t.anisotropy = 4; into.value = t; sky++; }, (e) => { console.error(e); sky++; });
  };
  pic('nebula.webp', STORM.tNeb);
  while (sky < 1) yield { p: 0.02 };
  STORM.uSky.value = 1;
  makeEnvironment(renderer, scene);

  GRADEU.uExposure.value = EXPO; GRADEU.uBloom.value = 0.04; GRADEU.uAccent.value.setRGB(0.5, 0.7, 1);
  // (its tones are left as they come: set harder, or with the corners let fall away, it was too dark a place to see. It keeps
  // nine tenths of its colour; and what glows shows half as much in the air round it)
  GRADEU.uLook.value.set(0.9, 1); GRADEU.uVig.value = 0.5; B.glowK = 0.5;
  // snow is all fine grain, and a soft lens loses it: the lens stands nearly shut here, nothing fringes, and the picture is drawn crisp
  LENS.gain = 0.22; LENS.uMaxR.value = 0.007; GRADEU.uCA.value = 0.003; OUTU.uSharp.value = 0.72; GRADEU.uStreak.value = 0.1;
  GRADEU.uShade.value.set(-0.004, 0.001, 0.008);
  RESU.uAbyss.value.set(-4000, -8000, 0); RESU.uAbyssCol.value.setRGB(0.003, 0.006, 0.014);
  VOLU.uGround.value = 0; VOLU.uDensity.value = 0.03; VOLU.uMist.value = 0; VOLU.uFog.value = FOG; VOLU.uFogY.value = FOG_TOP;
  VOLU.uFogH.value = FOG_THIN; VOLU.uAir.value = AIR; VOLU.uShadowSoft.value = 1.3;
  // the ground's height, a metre to the texel: what the snow the wind carries along the ground lies on
  {
    const nx = BOUNDS.x1 - BOUNDS.x0, nz = BOUNDS.z1 - BOUNDS.z0, data = new Uint16Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) data[j * nx + i] = DataUtils.toHalfFloat(standY(BOUNDS.x0 + i + 0.5, BOUNDS.z0 + j + 0.5));
    const th = new DataTexture(data, nx, nz, RedFormat, HalfFloatType);
    th.wrapS = th.wrapT = ClampToEdgeWrapping; th.minFilter = th.magFilter = LinearFilter; th.generateMipmaps = false; th.needsUpdate = true;
    (VOLU.tLowH.value as Texture | null)?.dispose(); VOLU.tLowH.value = th; VOLU.uLowRect.value.set(BOUNDS.x0, BOUNDS.z0, 1 / nx, 1 / nz);
    VOLU.uLow.value.set(LOW, 1 / 0.9, 130, 0); VOLU.uLowW.value.set(WIND[0], WIND[1], 0, 0);
  }
  FX.ambient = null; FX.moteU.uAmb.value.setRGB(0.02, 0.03, 0.05);
  uBlight.value.set(0, 0, 0, 0);
  // ---- where there is a roof
  ROOF.uRoofA.value.set(NAVE.x0 - 1, GATE.z0 - 1, NAVE.x1 + 1, FACE.z1 - 0.4); ROOF.uRoofB.value.set(HALL.x, HALL.z, HALL.r + 1, 1);
  // under the roof: more of the sky's light than a shut room has (the vault is broken, the hall's crown is open), and
  // the moon in the still air there, where it comes in, shows as shafts
  ROOF.uRoofAmb.value.setRGB(0.68, 0.7, 0.8); VOLU.uShaft.value.set(6.5, FLOOR + 21); VOLU.uShaftB.value.set(HALL.y + HALL.spring, HALL.rise, HALL.r, SHAFT_HALL);
  uDepth.value.set((camera.far + camera.near) / (camera.far - camera.near), (2 * camera.far * camera.near) / (camera.far - camera.near));
  World.set(vigilWorld);
  yield { p: 0.05 };

  // ---- the mountain
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // (what the hall keeps is fetched while the mountain is built)
  let kept = false;
  loadKeeper(aniso).then(() => { kept = true; }, (e) => { console.error(e); kept = true; });
  const gen = buildGround(B.group, aniso);
  let step = gen.next();
  while (!step.done) { yield { p: 0.05 + 0.5 * step.value }; step = gen.next(); }
  Snow.init();
  shellGround(nav);
  nav.field(walkable, standY, 0.9);
  const shell = buildShell(B.group);
  shellWalls(nav);
  yield { p: 0.6 };
  // ---- what glows here glows less than it was painted to (it is a dark place), and ice is made ice
  for (const id in GLOW) for (const p of ASSETS[id]?.parts ?? []) { const m = p.mat as MeshStandardMaterial; m.userData.glow0 ??= m.emissiveIntensity; m.emissiveIntensity = (m.userData.glow0 as number) * GLOW[id]; }
  for (const id of ICY) for (const p of ASSETS[id]?.parts ?? []) if (!(p.mat.userData.patches as Patch[]).includes(icePatch)) patch(p.mat, icePatch);
  for (const id of OUTICE) for (const p of ASSETS[id]?.parts ?? []) if (!(p.mat.userData.patches as Patch[]).includes(iceGlow)) patch(p.mat, iceGlow);
  for (const id of MOONLIT) for (const p of ASSETS[id]?.parts ?? []) if (!(p.mat.userData.patches as Patch[]).includes(moonGlow)) patch(p.mat, moonGlow);
  for (const id of OWNFIRE) for (const p of ASSETS[id]?.parts ?? []) if (!(p.mat.userData.patches as Patch[]).includes(ownFire)) patch(p.mat, ownFire);
  for (const p of ASSETS.banner_pole?.parts ?? []) if (!(p.mat.userData.patches as Patch[]).includes(bannerPatch)) patch(p.mat, bannerPatch);
  const props = placeProps(nav);
  yield { p: 0.88 };
  // ---- the snow, now that everything stands on it: gathered against what stands, melted round what burns
  const bake = Pack.bake(nav, FIRES.map((f) => [f[0], f[2], f[4] === 1 ? 3.6 : 1.6] as const));
  let lay = bake.next();
  while (!lay.done) { yield { p: 0.88 + 0.1 * lay.value }; lay = bake.next(); }

  Fire.init(FIRES); Air.init(); Still.init();

  Land.cover(-176, BOUNDS.z0, 352, () => 'crystal');
  // (what a blow throws up off this ground is snow, where snow lies)
  const STONE_DUST = [0.1, 0.105, 0.125] as const;
  FX.tintAt = (x, z) => (Pack.depth(x, z) > 0.04 ? SNOW_DUST : STONE_DUST);
  nav.bake();
  const batch = B.end();
  // ---- and what kneels in the middle of the hall, facing the way in
  while (!kept) yield { p: 0.99 };
  keptNav = nav; rescueWarm();
  if (keeperReady() && ASSETS.keeper_sword && ASSETS.keeper_plume && ASSETS.ice_spikes) { KEPT = new Keeper(HALL.x, HALL.z, 0, nav); if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__boss = KEPT; }
  console.info(`[vigil] ground ${step.value} tris, masonry ${shell} tris, ${props} models, batch ${batch} tris`);
  yield { p: 1 };
  return { nav, start: { x: START.x, z: START.z, yaw: Math.PI } };
}
