// Uniform objects shared by every shader that needs them: one write per frame reaches all materials.
import { Color, DataTexture, LinearFilter, RedFormat, RepeatWrapping, UnsignedByteType, Vector2, Vector3, Vector4, type Texture } from 'three';

/** Scene time in seconds (pauses with the simulation). */
export const uTime = { value: 0 };
/** Scene render resolution in pixels. */
export const uRes = { value: new Vector2(640, 360) };
/** Scene pixels a world unit covers one unit in front of the eye (a point sprite's size is this over its distance). */
export const uPx = { value: 700 };
/** World units of height the view shows at the knight. */
export const uViewH = { value: 9 };
/** The knight on screen: xy in 0..1, z = distance along the view direction. */
export const uHero = { value: new Vector4(0.5, 0.5, 100, 0) };

/** Where the world is blighted: xz = the centre, z = the radius inside which the blight is whole, w = where it ends (0 turns it off). */
export const uBlight = { value: new Vector4(0, 0, 0, 0) };

/**
 * The weather, for every shader that answers it: the sky, the air, the rain itself, and every surface the rain lands
 * on. Written once a frame by world/storm.ts.
 */
export const STORM = {
  /** how wet everything is, 0 dry .. 1 running with water */
  uWet: { value: 1 },
  /** how hard it is raining now, 0 .. 1.4 (it comes in squalls) */
  uRain: { value: 1 },
  /** xyz: the way the wind blows (unit, level); w: how hard, now (1 a steady blow, 2 a gust) */
  uWind: { value: new Vector4(0.82, 0, 0.57, 1) },
  /** how far the wind has carried the air since the start (metres, xz): what drifts, drifts by this */
  uDrift: { value: new Vector2() },
  /** the velocity rain falls with, m/s */
  uFall: { value: new Vector3(2.4, -9.5, 1.7) },
  /** lightning: rgb is its light now (0 between strokes); w says which stroke shows in the sky (0: none does) */
  uFlash: { value: new Vector4(0, 0, 0, 0) },
  /** the way to the stroke (unit) */
  uFlashDir: { value: new Vector3(0.35, 0.5, -0.79).normalize() },
  /** the way to the break in the cloud the key light comes through (unit) */
  uKeyDir: { value: new Vector3(-0.42, 0.5, -0.76).normalize() },
  /** the key's colour and strength as the air and the rain see it */
  uKeyCol: { value: new Color(0.03, 0.04, 0.064) },
  /** what the cloud glows with round that break */
  uSkyGlow: { value: new Color(0.3, 0.38, 0.6) },
  /** the colour of the air far off: what rain and distance make of everything */
  uFogCol: { value: new Color(0.0105, 0.0145, 0.023) },
  /** where the clouds are in their drift */
  uCloud: { value: new Vector2() },
  /** which sky this is: 0 the storm, 1 open space (a level says: see spaceSky below) */
  uSky: { value: 0 },
  /** open space's two pictures: the moon that lights the place (it stands where uKeyDir points), and the gas behind it */
  tMoon: { value: null as Texture | null }, tNeb: { value: null as Texture | null },
};

/**
 * Where there is a roof overhead: one hall (a box on the map) and one round hall. What is under it takes little of the
 * sky's light, mirrors none of the sky, and has no snow lying on it. A level sets them (0 radius: there is no roof).
 */
export const ROOF = {
  /** the hall: x0, z0, x1, z1 */
  uRoofA: { value: new Vector4(0, 0, 0, 0) },
  /** the round hall: its centre x, z and its radius; w: 1 when there is any roof at all */
  uRoofB: { value: new Vector4(0, 0, 0, 0) },
  /** what the sky's light is multiplied by under a roof, and what a mirror shows there where it finds nothing */
  uRoofAmb: { value: new Color(0.62, 0.6, 0.64) }, uRoofCol: { value: new Color(0.004, 0.004, 0.006) },
};
export const GLSL_ROOF = /* glsl */ `
uniform vec4 uRoofA, uRoofB;
/* 1 under a roof, 0 under the sky (it goes over a stride at a doorway) */
float roofed(vec3 p){ if (uRoofB.w < .5) return 0.;
  vec2 d = max(uRoofA.xy - p.xz, p.xz - uRoofA.zw);
  return max(smoothstep(.6, -1.6, max(d.x, d.y)), smoothstep(uRoofB.z + .6, uRoofB.z - 1.6, distance(p.xz, uRoofB.xy))); }
`;

/**
 * What a spell asks of the weather (the Tempest): rain coming down harder round a spot, and the light of a bolt it has
 * thrown there. The storm takes both in and lets them die away.
 */
export const SQUALL = { rain: 0, x: 0, z: 0, flash: 0, fx: 0, fz: 0 };

/**
 * The lens: what the eye is focused on and how wide it stands open. The depth-of-field pass reads it, and so does
 * every sprite that draws its own blur (a raindrop near the glass is a soft oval, not a hairline).
 */
export const LENS = {
  /** how far off the eye is focused, m */
  uFocus: { value: 6 },
  /** a point's blur: its radius as a share of the picture's height, per unit of |1/focus - 1/distance| */
  uApert: { value: 0.02 },
  /** the largest blur drawn, as a share of the picture's height */
  uMaxR: { value: 0.018 },
  /** how much narrower than tall a blurred point is (an anamorphic lens squeezes it: 0.5) */
  uSqueeze: { value: 0.56 },
  /**
   * A portrait's allowances (a cutscene's close shot of a face sets them, main.ts): how far either side of the focus
   * is left quite sharp, in 1/m (a face and its shoulders are not all at one distance, and none of it may go soft);
   * and how much of the largest blur what stands nearer than the focus may have (a thing held before a face is
   * softened, not lost).
   */
  uBand: { value: 0 }, uFore: { value: 1 },
  /** how far the place lets the lens stand open, of the game's own measure (snow is all fine grain: it asks for a small share) */
  gain: 1,
};

/** Value noise shared by surface and effect shaders (same functions as Voidlight). */
export const GLSL_NOISE = /* glsl */ `
float fh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float fn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(fh(i),fh(i+vec2(1.,0.)),f.x), mix(fh(i+vec2(0.,1.)),fh(i+vec2(1.,1.)),f.x), f.y); }
float ffbm(vec2 p){ return fn(p)*.5 + fn(p*2.13+7.)*.3 + fn(p*4.7+19.)*.2; }
`;

/**
 * The same noise read from a picture of it: one sample where GLSL_NOISE works out four sines. The ground asks for noise
 * some fifty times a pixel and the air thirty times a step, so it is what they use. (It repeats every 256 cells, which
 * nothing here is wide enough to show.) Needs the tNoise uniform: `uNoise`.
 */
export const uNoise = { value: ((): DataTexture => {
  const n = 256, d = new Uint8Array(n * n);
  let s = 0x2f6e2b1;
  for (let i = 0; i < d.length; i++) { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d); s = Math.imul(s ^ (s >>> 12), 0x297a2d39); s ^= s >>> 15; d[i] = s & 255; }
  const t = new DataTexture(d, n, n, RedFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping; t.minFilter = t.magFilter = LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
})() };
export const GLSL_NOISE_TEX = /* glsl */ `
uniform sampler2D tNoise;
float fh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float fn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return textureLod(tNoise, (i + f + .5)*.00390625, 0.).r; }
float ffbm(vec2 p){ return fn(p)*.5 + fn(p*2.13+7.)*.3 + fn(p*4.7+19.)*.2; }
`;

/**
 * The storm overhead, by the way one looks: a torn deck of cloud lit from a break in it, the nebula showing through
 * the rifts, lightning inside it, rain haze along the horizon, and under the horizon the gulf the land hangs over.
 * Whoever draws the sky uses it (the sky itself, the reflections in standing water, the light that metal catches).
 * Needs: uTime, uCloud, uKeyDir, uSkyGlow, uFogCol, uFlash, uFlashDir, and uSky, tMoon, tNeb (SKY_U in post/shaders.ts).
 *
 * A place under no cloud has the other sky (uSky 1): open space. Stars at three depths, each drawn no smaller than a
 * pixel so none of them crawls; gas, painted, with finer threads worked into it than the painting holds; and the moon
 * that lights the place, standing exactly where the key light comes from. None of it is still: the stars turn, the
 * gas creeps, and thin cloud passes over all of it and over the moon's face, barely.
 */
export const GLSL_SKY = /* glsl */ `
uniform vec2 uCloud; uniform vec3 uKeyDir, uSkyGlow, uFogCol, uFlashDir; uniform vec4 uFlash; uniform float uSky; uniform sampler2D tMoon, tNeb;
float skH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
float skN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f); return mix(mix(skH(i), skH(i + vec2(1., 0.)), f.x), mix(skH(i + vec2(0., 1.)), skH(i + vec2(1., 1.)), f.x), f.y); }
float skF(vec2 p, int n){ float a = .5, s = 0.; for (int i = 0; i < n; i++){ s += a*skN(p); p = mat2(1.62, 1.18, -1.18, 1.62)*p + vec2(13.1, 7.7); a *= .5; } return s; }
// gas a long way off: cold teal running into violet, a thread or two the colour of embers, and stars
vec3 skNebula(vec2 p){
  vec2 w = vec2(skF(p*1.15, 4), skF(p*1.15 + vec2(5.2, 1.3), 4)), q = p + (w - .5)*1.7;
  float n1 = skF(q*1.05, 5), n2 = skF(q*2.2 + 7.1 + n1*.8, 4), n3 = skF(q*.5 + 21., 3);
  float body = smoothstep(.44, .84, n1 + n3*.4 - .1);
  vec3 col = vec3(.0008, .0012, .003) + vec3(.0014, .003, .007)*n3;
  col += mix(vec3(.004, .011, .036), mix(vec3(.014, .11, .12), vec3(.1, .03, .19), smoothstep(.36, .66, n3 + (n2 - .5)*.3)), body)*body*.5;
  col += vec3(.03, .17, .18)*pow(clamp(n1*n2*2.5, 0., 1.), 4.)*.5 + vec3(.16, .045, .26)*pow(n2, 5.)*body*.5;
  float rdg = 1. - abs(skF(q*.8 + 31., 4)*2. - 1.);
  col += vec3(.62, .16, .035)*pow(rdg, 16.)*.2*smoothstep(.34, .62, skF(p*.45 + 44., 3));
  for (int L = 0; L < 2; L++){ float fl = float(L), sc = L == 0 ? 70. : 150.; vec2 g = p*sc + fl*37., id = floor(g), f = fract(g) - .5; float h = skH(id + fl*17.);
    if (h > .965){ vec2 o = vec2(skH(id + 1.3), skH(id + 2.7)) - .5; float d = length(f - o*.7), m = (h - .965)/.035;
      col += mix(vec3(.6, .76, 1.), vec3(1., .8, .62), skH(id + 5.))*(.3 + 3.*m*m*m)*(smoothstep(.16, .03, d) + smoothstep(.5, 0., d)*.04*m)*(.8 + .2*sin(uTime*(.5 + h*3.) + h*50.)); } }
  return col;
}
// the stroke itself, where the sky has one: a crooked thread from the cloud to the ground, and a branch that gives out
// on the way (uFlash.a: which stroke it is, and nothing when the light is all inside the cloud)
vec3 skBolt(vec3 rd){
  if (uFlash.a <= 0.) return vec3(0.);
  float seed = floor(uFlash.a), top = uFlashDir.y + .1, el = rd.y;
  if (el > top || el < -.03) return vec3(0.);
  float az = atan(rd.x, rd.z) - atan(uFlashDir.x, uFlashDir.z); az = mod(az + 3.14159265, 6.2831853) - 3.14159265;
  if (abs(az) > .6) return vec3(0.);
  float y = top - el, lv = length(rd.xz);
  float off = (skF(vec2(y*5.5, seed*3.7), 4) - .47)*.3*smoothstep(0., .25, y) + (skN(vec2(y*46., seed*1.3)) - .5)*.022;
  float d = abs(az - off)*lv, core = .0011/(d + .0011);
  float c = core*core*26. + .012/(d + .03);
  float y2 = y - (.1 + .12*skH(vec2(seed, 2.)));
  if (y2 > 0.){ float sd = skH(vec2(seed, 5.)) > .5 ? 1. : -1., off2 = off + sd*y2*(.45 + .5*skF(vec2(y2*9., seed), 3)), c2 = .0008/(abs(az - off2)*lv + .0008);
    c += c2*c2*10.*smoothstep(.24, 0., y2); }
  return uFlash.rgb*c*smoothstep(-.03, .02, el);
}
float spH(vec3 p){ p = fract(p*vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y)*p.z); }
// one depth of stars: a lattice in the air, and a star wherever the lattice's own star lies close to the shell the eye looks along
vec3 spStars(vec3 rd, float sc, float cut){
  vec3 q = rd*sc; float px = length(fwidth(q));
  vec3 id = floor(q), f = fract(q) - .5; float h = spH(id);
  if (h < cut) return vec3(0.);
  vec3 o = (vec3(spH(id + 11.3), spH(id + 27.1), spH(id + 41.7)) - .5)*.7;
  float r0 = .05 + .08*fract(h*91.7), r = max(r0, px*1.25), d = length(f - o);
  if (d > r*2.4) return vec3(0.);
  float m = (h - cut)/(1. - cut), tw = .84 + .16*sin(uTime*(1.1 + 3.*fract(h*57.)) + h*40.);
  // (the same light, however wide it has to be drawn)
  return mix(vec3(.6, .75, 1.), vec3(1., .8, .62), fract(h*313.7))*(exp(-d*d/(r*r)*3.2)*(.2 + 3.2*m*m*m)*(r0*r0)/(r*r)*tw);
}
/* the sky turns, so slowly that it is only ever seen to have turned: k times round in an hour and a quarter */
vec3 spTurn(vec3 rd, float k){ float a = uTime*.0014*k, c = cos(a), s = sin(a); vec3 ax = vec3(.3105, .8414, -.4422);
  return rd*c + cross(ax, rd)*s + ax*(dot(ax, rd)*(1. - c)); }
vec3 spNebula(vec3 rd){
  vec3 n0 = normalize(vec3(.26, .56, -.79)), t = normalize(vec3(-n0.z, 0., n0.x)), b = cross(t, n0);
  float c = dot(rd, n0);
  // gas everywhere, faintly, and never quite still: deep blue, a little green in it
  vec2 g = rd.xz/(abs(rd.y) + .4) + uTime*vec2(.0011, -.0007);
  float n1 = skF(g*1.2 + 3.1, 4), n2 = skF(g*2.7 + n1*1.7 + 9.4 + uTime*.0023, 4);
  vec3 col = mix(vec3(.0022, .0056, .0155), vec3(.0036, .012, .0225), n2)*smoothstep(.36, .8, n1);
  if (c > .1){
    vec2 p = vec2(dot(rd, t), dot(rd, b))/c, uv = p*vec2(.33, .59) + .5;
    if (uv.x > 0. && uv.x < 1. && uv.y > 0. && uv.y < 1.){
      // (the painting is worked from inside, slowly: its threads creep)
      vec2 w = (vec2(skF(p*5. + 2. + uTime*.006, 3), skF(p*5. + 7.7 - uTime*.005, 3)) - .5)*.02;
      vec3 tx = texture2D(tNeb, uv + w).rgb; float fine = .7 + .6*skF(p*13. + tx.rg*3. + uTime*.004, 4);
      vec2 e = smoothstep(vec2(0.), vec2(.2), uv)*smoothstep(vec2(1.), vec2(.8), uv);
      // (what is painted violet is brought round to a cold blue-green: red is let stand no higher than green, and is then halved)
      tx.r = min(tx.r, mix(tx.g, tx.r, .15)); tx = mix(vec3(dot(tx, vec3(.25, .5, .25))), tx, .6)*vec3(.4, .86, 1.02); col += tx*(tx + .25)*fine*(e.x*e.y*smoothstep(.1, .45, c)*.14); } }
  return col;
}
// The moon that lights the place: full, and no great size. It is drawn as a moon is seen from the ground, which is not
// as a ball: a full moon is as bright at its edge as at its middle, and nothing on it throws a shadow. A flat bright
// disc, then; its seas a little greyer than the rest, broad and joined and mostly to one side; a few young craters the
// brightest of it, with their rays. xyz its light, w how much of the sky behind it it hides.
vec4 spMoon(vec3 rd){
  float c = dot(rd, uKeyDir); if (c < .9975) return vec4(0.);
  vec3 r = normalize(vec3(-uKeyDir.z, 0., uKeyDir.x)), u = cross(r, uKeyDir);
  vec2 p = vec2(dot(rd, r), dot(rd, u))/(c*.056); float d = length(p);
  if (d >= 1.) return vec4(0.);
  float z = sqrt(1. - d*d);
  vec2 s = mat2(.94, .34, -.34, .94)*p/(.76 + .24*z);
  float sea = smoothstep(.46, .62, skF(s*1.15 + 4.2, 4) + .1*skF(s*4.1 + 1.1, 3) + .17*dot(s, vec2(-.55, .45)) - .12*d*d);
  vec3 col = mix(vec3(1., .985, .96), vec3(.47, .51, .59), sea*.9)*(.9 + .2*skF(s*6.5 + 7., 3));
  for (int i = 0; i < 2; i++){ float sc = i == 0 ? 2.1 : 5.3; vec2 g = s*sc + float(i)*5.7, id = floor(g), f = fract(g) - .5; float h = skH(id + 3.3);
    if (h > .7){ vec2 o = (vec2(skH(id + 1.1), skH(id + 2.9)) - .5)*.5, e = f - o; float dd = length(e)/(.045 + .08*fract(h*17.));
      col += vec3(.22)*exp(-dd*dd*.55)*(1. - .4*sea);
      if (h > .9) col += vec3(.09)*pow(max(1. - dd*.12, 0.), 2.)*(.5 + .5*sin(atan(e.y, e.x)*11. + h*40.))*smoothstep(1., 2.6, dd); } }
  col *= (.95 + .05*z)*.94;
  float a = smoothstep(1., .93, d);
  return vec4(col*a, a);
}
vec3 spaceSky(vec3 rd){
  float up = rd.y, c = max(dot(rd, uKeyDir), 0.);
  vec3 haze = uFogCol*(1. + 1.4*c*c*c);
  if (up < -.03) return haze*mix(1., .5, smoothstep(-.03, -.45, up));
  // (the three depths are worked out here, not inside a branch: each needs how fast the view turns across a pixel)
  vec3 rs = spTurn(rd, 1.), rn = spTurn(rd, .3);
  vec3 st = spStars(rs, 90., .88) + spStars(rs.yzx, 200., .8)*.6 + spStars(rs.zxy, 340., .78)*.34;
  vec3 col = vec3(.0006, .0011, .003) + vec3(.0013, .0028, .0072)*pow(1. - max(up, 0.), 4.);
  col += spNebula(rn);
  // (no star is seen close by the moon: the air is too bright there)
  col += st*(1.25 - .5*smoothstep(.0, .05, dot(col, vec3(4.))))*(1. - .9*pow(c, 260.));
  vec4 m = spMoon(rd); col = col*(1. - m.a) + m.rgb;
  // thin cloud a long way up, going over on a wind of its own: it takes the stars out as it passes, and goes over the
  // moon's face too, lit from behind where it does. The moon is in this sky, not on it.
  vec2 cp = rd.xz/(max(up, 0.) + .3) + uTime*vec2(.0052, -.0031);
  float veil = smoothstep(.44, .8, skF(cp*1.25 + 4.7, 4) + .12*skN(cp*5.3 - uTime*.004))*smoothstep(.0, .2, up);
  col = mix(col, uSkyGlow*(.006 + .05*pow(c, 5.) + .2*pow(c, 60.) + .9*pow(c, 900.)), veil*mix(.72, .5, m.a));
  // its light in the air round it: wide and cold, a ring of it close in, and more of both where cloud is passing
  col += (uSkyGlow*(pow(c, 9.)*.045 + pow(c, 90.)*.16) + vec3(.2, .34, .6)*(pow(c, 420.)*.22 + pow(c, 2600.)*.3))*(1. + .8*veil)*(1. - m.a*.35);
  return mix(haze, col, smoothstep(-.03, .12, up));
}
vec3 stormSky(vec3 rd){
  if (uSky > .5) return spaceSky(rd);
  float up = rd.y, kd = max(dot(rd, uKeyDir), 0.), fd = max(dot(rd, uFlashDir), 0.);
  vec3 haze = uFogCol*(1. + .5*pow(kd, 3.)) + uFlash.rgb*(.05 + .22*pow(fd, 3.));
  if (up < 0.){
    // the gulf: the same gas far below, and the land's own mist pouring off its edges into it
    vec2 p = rd.xz/(.34 - up);
    vec3 c = skNebula(p*.9 + 3.3)*.75 + uFogCol*.5*skF(p*1.3 + uCloud*.2, 3)*smoothstep(-.8, 0., up);
    return mix(haze, c, smoothstep(0., -.3, up));
  }
  // the cloud deck, bent down to meet the horizon
  vec2 p = rd.xz/(up + .17), w = uCloud;
  float base = skF(p*.4 + w*.3, 5);
  vec2 warp = vec2(skF(p*.9 + w*.8 + 4., 3), skF(p*.9 - w*.6 + 9., 3)) - .5;
  float det = skF(p*1.6 + warp*1.4 + w*1.3, 5), mass = base*.66 + det*.44;
  // the break the light comes through
  float gap = smoothstep(.86, .99, kd);
  float dens = smoothstep(.36, .7, mass - gap*.3);
  // toward the light the cloud thins or thickens: its near side takes the glow, its far side is the dark of its own bulk
  vec2 lp = p + uKeyDir.xz*.3;
  float toward = skF(lp*.4 + w*.3, 4)*.66 + skF(lp*1.6 + warp*1.4 + w*1.3, 3)*.44;
  float lit = clamp(.5 + (mass - toward)*3., 0., 1.);
  vec3 cl = mix(vec3(.008, .011, .018), vec3(.034, .044, .066), lit*(1. - dens*.55))*(.7 + .6*det);
  cl += uSkyGlow*(pow(kd, 5.)*.1 + pow(kd, 28.)*.5)*(1.15 - dens)*(.5 + lit);
  vec3 c = cl;
  if (dens < .98){ vec3 neb = skNebula(p*.5 + 1.7)*(1. + 5.*gap) + uSkyGlow*gap*.55; c = mix(neb, cl, clamp(dens*1.5, 0., 1.)); }
  // lightning inside it: the stroke's own neighbourhood blazes, and the whole deck answers faintly
  c += uFlash.rgb*(pow(fd, 3.)*.9 + pow(fd, 22.)*3.4 + .12)*(.3 + dens)*(.45 + 1.1*det*det);
  return mix(haze, c, smoothstep(0., .16, up)) + skBolt(rd);
}
`;
