// How marked ground looks. The mark maps (see land.ts) say only where and how much, a texel being several centimetres
// across; everything finer is made here, in the world's own coordinates, so it holds still as the camera moves:
// broken ground is plates that sink, tip and slide as rigid pieces (each carrying its own piece of the ground's
// pattern with it) with the cracks between them seen in depth and crumbs thrown round about, heat is light under a
// crust, char is soot and ash, frost is rime that creeps out along crystals, glass is fused and rippled, and a
// lightning strike is its figure burnt in.
import type { IUniform } from 'three';
import { OCC_PARS } from '../engine/contact';
import type { Patch } from '../engine/materials';

/** What hot ground gives off at t (about 0..1.15): nothing, deep red, orange, then yellow-white. HDR: the game blooms. */
export const LAND_BB = /* glsl */ `
vec3 landBB(float t){ t = clamp(t, 0., 1.15); float q = t*t; return vec3(1., .09 + .62*q, .01 + .27*q*q)*(4.6*q*smoothstep(0., .16, t)); }
`;

// The camera never turns, so the ground a pixel shows is known without tracing anything: its ray comes down at 42
// degrees heading toward (-x, -z). LD_V is that heading on the ground, LD_TAN the fall per metre travelled.
const PARS = /* glsl */ `
uniform float uLandPx;
float ldOn, ldNflat, ldNrepK, ldR, ldRT, ldM, ldMT, ldA, ldAT; vec3 ldNadd, ldNrep, ldEmit; vec2 ldOcc;
#define LD_PLATE .95
#define LD_FRAG 3.4
#define LD_OVER(acc, tr, val, a) { float ldk = clamp(a, 0., 1.); acc = acc*(1. - ldk) + (val)*ldk; tr *= 1. - ldk; }
const vec2 LD_V = vec2(-.70711, -.70711);
const float LD_TAN = .9004;
const vec3 LD_DUST = vec3(.2, .19, .18), LD_SECT = vec3(.3, .285, .265);
/* the two maps lie side by side in one texture: a ground material has a single texture unit to spare */
vec2 ldUvA(vec2 u){ return vec2(clamp(u.x, 0., 1.)*.5, u.y); }
vec2 ldUvB(vec2 u){ return vec2(clamp(u.x, 0., 1.)*.5 + .5, u.y); }
vec2 ldH2(vec2 p){ vec3 q = fract(vec3(p.xyx)*vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz)*q.zy); }
float ldH1(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
mat2 ldRot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

/* Cells: d is the distance to the nearest border, n points across that border to the neighbour, i1 and i2 name the
   cell and that neighbour, r reaches from the point to the cell's own seed. */
struct LdCell { float d; vec2 n, i1, i2, r; };
LdCell ldVoro(vec2 x){
  vec2 ip = floor(x), fp = x - ip, r1 = vec2(0.), r2 = vec2(0.), i1 = vec2(0.), i2 = vec2(0.); float d1 = 8., d2 = 8.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
    vec2 g = vec2(float(i), float(j)), r = g + .14 + .72*ldH2(ip + g) - fp; float d = dot(r, r);
    if (d < d1){ d2 = d1; r2 = r1; i2 = i1; d1 = d; r1 = r; i1 = ip + g; } else if (d < d2){ d2 = d; r2 = r; i2 = ip + g; } }
  vec2 e = r2 - r1; float el = max(length(e), 1e-4);
  return LdCell(dot(.5*(r1 + r2), e)/el, e/el, i1, i2, r1);
}

/* A plate of broken ground is rigid: it takes the damage done where it lies, and sinks and tips as one piece (toward
   the middle of the damage, and a little its own way). xy: its slope, z: its height at p, w: the damage at its middle. */
vec4 ldPlate(vec2 id, vec2 p){
  vec2 c = (id + .5)/LD_PLATE, cu = landUv(c); float e = .4*uLandRect.z;
  float b0 = textureLod(tLand, ldUvA(cu), 0.).g, bx = textureLod(tLand, ldUvA(cu + vec2(e, 0.)), 0.).g, bz = textureLod(tLand, ldUvA(cu + vec2(0., e)), 0.).g;
  vec2 r = ldH2(id + 7.3), r2 = ldH2(id + 31.7);
  vec2 s = -2.2*b0*(vec2(bx, bz) - b0) + b0*(r - .5)*.36;
  /* a rim heaved up round the damage, and a dish inside it */
  float h = .09*smoothstep(.1, .32, b0)*(1. - smoothstep(.36, .66, b0)) - .42*b0*b0 + b0*(r2.y - .6)*.15;
  return vec4(s, h + dot(s, p - c), b0);
}

/* What the camera sees at a crack between two plates standing at different heights. d: distance to the crack's middle,
   n: across it to the neighbour, w: half its width, h1 and h2: the heights of this plate and the neighbour, zf: the
   height of the crack's floor. The pixel is shared out between this plate's top (own), the neighbour's (oth), the far
   wall and the floor; dz is how far down the far wall the ray lands, rise how far that is above the floor, ins how far
   below the near plate's top (how far into the crack, out of the light), wn the way the wall faces. */
void ldRelief(float d, vec2 n, float w, float h1, float h2, float zf, float px, out float own, out float oth, out float wall, out float flr, out float dz, out float rise, out float ins, out vec2 wn){
  float vn = dot(LD_V, n), sg = vn < 0. ? -1. : 1., avn = max(abs(vn), .1);
  float sb = sg*d/avn, hN = sg > 0. ? h1 : h2, hF = sg > 0. ? h2 : h1;
  float lipN = sb - w/avn, lipF = sb + w/avn;
  float seeN = smoothstep(-px, px, lipN + hN/LD_TAN);          /* the ray lands on the near plate before its edge */
  float zW = -lipF*LD_TAN;                                      /* its height where it reaches the far wall */
  float seeF = smoothstep(-px, px, (zW - hF)/LD_TAN);           /* it clears the far lip and lands on that plate */
  float seeB = smoothstep(-px, px, (zf - zW)/LD_TAN);           /* it reaches the floor first */
  float rest = 1. - seeN, topF = rest*seeF; rest -= topF;
  flr = rest*seeB; wall = rest - flr;
  own = sg > 0. ? seeN : topF; oth = sg > 0. ? topF : seeN;
  dz = max(hF - zW, 0.); rise = max(zW - zf, 0.); ins = max(hN - zW, 0.); wn = -sg*n;
}

/* A six-armed ice crystal, arms one unit long: the distance to its arms and their side branches. */
float ldStar(vec2 q){
  float r = length(q), a = atan(q.y, q.x); a = abs(mod(a + .5236, 1.0472) - .5236);
  vec2 p = r*vec2(cos(a), sin(a));
  float arm = max(p.y - .035*(1. - p.x), p.x - 1.);
  float m = clamp(floor(p.x/.2 + .5), 1., 4.)*.2; vec2 b = vec2(p.x - m, p.y), dir = vec2(.5, .866);
  float t = clamp(dot(b, dir), 0., .42*(1.05 - m));
  return min(arm, length(b - t*dir) - .016);
}
`;

const ALBEDO = /* glsl */ `{
  ldOn = 0.; ldEmit = vec3(0.);
  vec2 lp = vWPos.xz, lu = landUv(lp);
  vec4 L1 = textureLod(tLand, ldUvA(lu), 0.), L2 = textureLod(tLand, ldUvB(lu), 0.);
  if (L1.r + L1.g + L1.b + L1.a + L2.r + L2.g + L2.b + L2.a > .01){
    /* only what faces up is marked: the map knows nothing of walls */
    float up = smoothstep(.55, .9, dot(normalize(vNormal), viewMatrix[1].xyz));
    L1 *= up; L2 *= up; ldOn = up;
    ldNflat = 0.; ldNrepK = 0.; ldR = 0.; ldRT = 1.; ldM = 0.; ldMT = 1.; ldA = 0.; ldAT = 1.; ldNadd = vec3(0.); ldNrep = vec3(0., 1., 0.);
    float px = uLandPx, heat = L1.b, bk = L1.g;
    vec3 alb = diffuseColor.rgb;
    float n1 = fn(lp*1.7 + 9.3), n2 = fn(lp*6.1 + 2.7), n3 = fn(lp*19. + 5.1);
    float turb = fn(lp*1.1 + vec2(uTime*.13, -uTime*.1))*.6 + fn(lp*3.3 - vec2(uTime*.21, uTime*.17))*.4;
    /* the small scale: the crust a burn leaves, and the pieces a plate breaks into */
    LdCell F = LdCell(1., vec2(1., 0.), vec2(0.), vec2(0.), vec2(0.));
    if (bk > .012 || heat > .01 || L1.r > .01) F = ldVoro((lp + (vec2(n1, n2) - .5)*.12)*LD_FRAG);
    float fD = F.d/LD_FRAG;
    /* deep: the share of this pixel that looks down to where anything molten would stand; wallG: the share that is a
       crack's wall, by how near the floor it is; solid: the share that is still a top */
    float deep = 0., wallG = 0., solid = 1., spill = 0.;

    if (bk > .012){
      vec2 pw = lp + (vec2(fn(lp*.8 + 3.1), fn(lp*.8 + 17.7)) - .5)*.55;
      LdCell A = ldVoro(pw*LD_PLATE);
      vec4 P1 = ldPlate(A.i1, pw), P2 = ldPlate(A.i2, pw);
      /* each border has its own nerve: the weak ones open at the first blow, the rest as the damage rises */
      float er = ldH1(A.i1 + A.i2), open = smoothstep(.22*er*er, .09 + .4*er*er, bk);
      float w = open*(.014 + .085*bk*(.3 + er));
      float dA = max(A.d/LD_PLATE + ((n2 - .5)*.04 + (n3 - .5)*.014)*open, 0.);
      float own, oth, wall, flr, dz, rise, ins; vec2 wn;
      ldRelief(dA, A.n, w, P1.z, P2.z, min(P1.z, P2.z) - .1 - 4.*w, px, own, oth, wall, flr, dz, rise, ins, wn);
      float tw = own + oth, m = oth/max(tw, 1e-3);
      vec4 P = mix(P1, P2, m); vec2 pid = m > .5 ? A.i2 : A.i1; float pr = ldH1(pid + 3.7);
      /* the top of a plate: a cast of its own, pale where its edge has chipped, dust lying on it, dark where it has dropped */
      float chip = (1. - smoothstep(0., .012 + .05*n2*n3, max(dA - w, 0.)))*open*smoothstep(.3, .6, n3*.6 + n2*.4);
      float dust = clamp(bk*(.22 + 1.3*n1*n2) + chip*.85, 0., 1.);
      vec2 slope = P.xy; float tone = mix(1., mix(.6, 1.4, pr), smoothstep(0., .3, P.w));
      /* A plate that has been turned, shoved or dropped shows a different part of the ground than lay here before:
         moved is how far away, in the world, the bit this pixel now shows used to be. It is what makes paving read
         as broken rather than drawn on. */
      float jk = smoothstep(.04, .3, P.w); vec2 pc = pw - (pid + .5)/LD_PLATE;
      vec2 moved = (ldRot((pr - .5)*.24*jk)*pc - pc) + (ldH2(pid + 5.7) - .5)*.16*jk - LD_V*P.z/LD_TAN;
      /* a badly hit plate is itself in pieces, and where the damage is worst the pieces have dropped away: a pit at
         the heart of a crater, a rift down the spine of a fissure */
      float fr = smoothstep(.3, .62, P.w + (pr - .5)*.45), fwall = 0., fflr = 0., flit = 0., fz = 0., frise = 0.; vec2 fwn = vec2(0.), gone = vec2(0.);
      if (bk > .5){
        gone = vec2(textureLod(tLand, ldUvA(landUv((F.i1 + .5)/LD_FRAG)), 0.).g, textureLod(tLand, ldUvA(landUv((F.i2 + .5)/LD_FRAG)), 0.).g);
        gone = smoothstep(.8, .86, gone + (vec2(ldH1(F.i1 + 8.1), ldH1(F.i2 + 8.1)) - .5)*.16); fr = max(fr, max(gone.x, gone.y));
      }
      if (fr > .01){
        vec2 q1 = ldH2(F.i1 + 1.7), q2 = ldH2(F.i2 + 1.7); float fo, fot, fdz, fins;
        float fw = fr*(.003 + .016*ldH1(F.i1 + F.i2)), g1 = (q1.x - .5)*.08*fr - (.4 + .25*q1.y)*gone.x, g2 = (q2.x - .5)*.08*fr - (.4 + .25*q2.y)*gone.y;
        ldRelief(max(fD + (n3 - .5)*.008, 0.), F.n, fw, g1, g2, min(g1, g2) - .03 - 3.*fw, px, fo, fot, fwall, fflr, fdz, frise, fins, fwn);
        float fm = step(fo, fot); vec2 q = mix(q1, q2, fm); fz = mix(g1, g2, fm);
        slope += (q - .5)*.4*fr; tone *= mix(1., mix(.7, 1.22, q.y), fr); dust = max(dust, fr*(.15 + .3*n3));
        flit = exp(-fins/(2.2*fw + .003) - fdz*3.)*(1. + 1.5*exp(-fdz*45.));
        vec2 fc = lp + (vec2(n1, n2) - .5)*.12 - (mix(F.i1, F.i2, fm) + .5)/LD_FRAG;
        moved += ((ldRot((q.x - .5)*.8*fr)*fc - fc) + (q - .5)*.07*fr) - LD_V*fz/LD_TAN;
      }
#ifdef USE_MAP
      if (jk + fr > .01){
        vec2 wx = dFdx(lp), wy = dFdy(lp), ux = dFdx(vMapUv), uy = dFdy(vMapUv);
        float det = wx.x*wy.y - wy.x*wx.y; det = abs(det) < 1e-12 ? 1e-12 : det;
        vec2 st = vec2(moved.x*wy.y - moved.y*wy.x, wx.x*moved.y - wx.y*moved.x)/det;
        alb *= clamp(textureGrad(map, vMapUv + ux*st.x + uy*st.y, ux, uy).rgb/max(sampledDiffuseColor.rgb, vec3(.03)), 0., 3.);
      }
#endif
      vec3 top = alb*tone*clamp(1. + 2.2*dot(slope, vec2(.55, -.5)), .4, 1.9);
      float ao = exp(min(P.z, 0.)*1.2), aoT = ao*exp(min(fz, 0.)*4.5);
      vec3 dustC = mix(alb*1.4, LD_DUST, .45);
      top = mix(top, dustC*(.6 + .7*n3), dust*.7)*aoT;
      /* grit: crumbs of the break lying on the plates, thickest where the damage is worst */
      float grit = smoothstep(.69, .77, fn(lp*27. + 3.)*.6 + fn(lp*61. + 1.)*.4 + (dust - .5)*.12)*smoothstep(.1, .5, bk);
      top = mix(top, mix(alb*1.6, LD_SECT, .4)*(.7 + .8*n3)*aoT, grit*.7);
      float wAll = wall + tw*fwall, fAll = flr + tw*fflr; solid = max(tw*(1. - fwall - fflr), 0.);
      vec2 wnA = wn*wall + fwn*tw*fwall;
      /* the broken section is the ground's own stuff, palest at the fresh lip. Light only gets as far into a crack as
         the crack is wide: a hairline is a black line, a raised edge shows its whole section. */
      vec3 sect = mix(alb*1.5, LD_SECT, .45)*(.35 + 1.1*fn(vec2((dz + fz)*52., dot(lp, vec2(3.1, 2.3))))*fn(lp*27. + 1.3));
      alb = top*solid + sect*(wall*exp(-ins/(2.2*w + .004) - dz*3.)*(1. + 1.5*exp(-dz*45.)) + tw*fwall*flit*ao) + vec3(.008)*fAll;
      ldNadd = vec3(-slope.x, 0., -slope.y)*solid;
      ldNrep = normalize(vec3(wnA.x, .0001, wnA.y) + vec3(0., .55*wAll + fAll, 0.)); ldNrepK = clamp(wAll + fAll, 0., 1.);
      LD_OVER(ldR, ldRT, .94, dust*.7 + wAll + fAll)
      LD_OVER(ldM, ldMT, 0., dust*.5 + wAll + fAll)
      LD_OVER(ldA, ldAT, 1., bk*1.6 + dust + wAll + fAll)
      /* whatever has dropped far enough is under the surface of anything molten */
      float pit = smoothstep(-.2, -.32, P.z + fz)*solid;
      deep = fAll + pit; wallG = wall*exp(-rise*9.) + tw*fwall*exp(-frise*7.); solid -= pit;
      /* and its light spills over the lips of the cracks it stands in */
      spill = (1. - smoothstep(0., .1, max(dA - w, 0.)))*open*solid;
    }

    /* ---- char: soot over everything; pale ash where the burn thins out, in the crazing of the crust, and in flecks */
    float ch = L1.r;
    if (ch > .01){
      float cs = smoothstep(.1, .5, ch + (n1 - .5)*.3 + (n2 - .5)*.15);
      float craze = (1. - smoothstep(0., .016, fD))*smoothstep(.3, .6, n1*.5 + ldH1(F.i1 + F.i2)*.6);
      float ash = smoothstep(.72, .25, ch)*smoothstep(.06, .25, ch)*smoothstep(.3, .62, n2*.6 + n1*.4) + craze*cs*.6 + step(.93, fn(lp*31. + 3.))*cs*.5;
      alb = mix(alb, vec3(.016, .014, .013)*(.55 + .9*n3), cs*.96);
      alb = mix(alb, vec3(.2, .195, .19)*(.5 + .8*n3), clamp(ash, 0., 1.)*.55*(1. - deep));
      LD_OVER(ldR, ldRT, .96, cs*.92)
      LD_OVER(ldM, ldMT, 0., cs*.92)
      LD_OVER(ldA, ldAT, 1., cs)
      ldNflat = max(ldNflat, cs*.35);
      /* embers: specks that wink while the ground is still hot */
      float eh = fh(floor(lp*23.));
      ldEmit += landBB(.8)*step(.968, eh)*cs*smoothstep(.06, .4, heat)*(.5 + .5*sin(uTime*(2. + eh*5.) + eh*90.));
    }

    /* ---- what a blow throws out: pale dust thinning away from it, and crumbs of the ground lying where they fell */
    if (L2.a > .01){
      float db = L2.a*(1. - deep);
      vec3 crumbC = mix(diffuseColor.rgb*1.6, LD_SECT, .55);
      alb = mix(alb, mix(diffuseColor.rgb*1.3, LD_DUST, .6)*(.7 + .6*n3), smoothstep(.15, .9, db + (n1*.5 + n2*.5 - .5)*.7)*.62*(1. - .7*bk));
      vec2 ci = floor(lp*8.), cf = lp*8. - ci - .5, ch = ldH2(ci + 21.), co = (ldH2(ci + 3.) - .5)*.5;
      float cr = .13 + .27*ch.y, on = step(1. - db*.6, ch.x);
      float crumb = on*(1. - smoothstep(cr*.6, cr, length((cf - co)*vec2(1., 1.2 + ch.x)) + (n3 - .5)*.2));
      alb *= 1. - .55*on*(1. - crumb)*(1. - smoothstep(cr*.9, cr*1.7, length(cf - co - vec2(.1, .16))));
      alb = mix(alb, crumbC*(.35 + .75*ch.y), crumb);
      ci = floor(lp*2.9 + 7.); cf = lp*2.9 + 7. - ci - .5; ch = ldH2(ci + 41.); co = (ldH2(ci + 13.) - .5)*.6;
      cr = .1 + .2*ch.y; on = step(1. - db*db*.5, ch.x);
      crumb = on*(1. - smoothstep(cr*.7, cr, length((cf - co)*vec2(1., 1.3 + ch.x)) + (n2 - .5)*.1 + (n3 - .5)*.04));
      alb *= 1. - .6*on*(1. - crumb)*(1. - smoothstep(cr*.9, cr*1.8, length(cf - co - vec2(.08, .13))));
      alb = mix(alb, crumbC*(.45 + .8*ch.y)*(.8 + .4*n3), crumb);
      LD_OVER(ldR, ldRT, .95, db*.6 + crumb)
      LD_OVER(ldA, ldAT, 1., db*.5 + crumb)
    }

    /* ---- glass: fused black and smooth, broken into shells whose ripples catch the sky, with a faint film of colour.
       The town's own light is too dim to show a mirror for what it is, so the shine is partly painted: the camera
       never turns, and a highlight that keeps its place is the right one. */
    float gs = 0.;
    if (L2.r > .01){
      float ge = L2.r + (n1 - .5)*.25; gs = smoothstep(.22, .5, ge)*(1. - deep);
      LdCell G = ldVoro(lp*1.5 + 11.);
      /* each shell lies at its own tilt; its ripples run out from where it broke, only part of the way round, and
         mostly near its edge */
      float gl = length(G.r), ga = ldH1(G.i1)*6.28, gp = gl*(15. + 9.*ldH1(G.i1 + 2.)) + ga; vec2 gd = G.r/max(gl, 1e-3);
      float arc = smoothstep(.1, .8, dot(gd, vec2(cos(ga), sin(ga))))*smoothstep(.12, .3, gl);
      vec2 gsl = gd*cos(gp)*.2*arc + (ldH2(G.i1 + 4.) - .5)*.36 + (vec2(n1, fn(lp*1.7 + 40.)) - .5)*.2;
      float gh = max(dot(normalize(vec3(-gsl.x, 1., -gsl.y)), vec3(.1168, .9731, -.1946)), 0.);
      vec3 film = .5 + .5*cos(6.2832*(n1*.9 + fn(lp*.5 + 5.)*1.3 + gl*.6 + vec3(0., .33, .67)));
      float seam = 1. - smoothstep(0., .012, G.d);
      /* soot where the heat fell short of melting */
      alb = mix(alb, alb*.3, smoothstep(.06, .24, ge)*(1. - gs)*.8);
      alb = mix(alb, vec3(.012, .013, .017)*(1. - .5*seam) + vec3(.07)*seam*n3, gs);
      LD_OVER(ldR, ldRT, .06 + .1*n3 + .5*seam, gs)
      LD_OVER(ldM, ldMT, .5, gs)
      LD_OVER(ldA, ldAT, .5, gs)
      ldNflat = max(ldNflat, gs*.94);
      ldNadd += vec3(-gsl.x, 0., -gsl.y)*gs;
      ldEmit += mix(vec3(.16, .2, .3), film*.34, .3)*(pow(gh, 420.)*.55 + pow(gh, 40.)*.07 + .008)*gs*(1. - seam);
    }

    /* ---- frost: rime, creeping out at its edge along the arms of crystals */
    float rime = L1.a*(1. - smoothstep(.12, .45, heat));
    if (rime > .01){
      vec2 sc = lp*3.7 + (vec2(n1, n2) - .5)*.5, si = floor(sc), sh = ldH2(si + 13.1);
      float arms = (1. - smoothstep(0., .07, ldStar(ldRot(sh.x*6.28)*(sc - si - .5 - (sh - .5)*.3)/(.3 + .22*sh.y))))*step(.25, sh.y);
      float fs = smoothstep(.3, .46, rime + arms*.17 + (n2 - .5)*.16 + (n1 - .5)*.1);
      float cells = fn(lp*9. + 4.), glaze = smoothstep(.42, .72, n1*.6 + cells*.4);
      vec2 gi = floor(lp*36.); float gh = fh(gi + 3.);
      alb = mix(alb, vec3(.5, .6, .74)*(.55 + .5*cells + .3*arms), fs*(.5 + .42*n1)*(1. - .7*deep));
      LD_OVER(ldR, ldRT, mix(.6, .15, glaze), fs*.9)
      LD_OVER(ldM, ldMT, 0., fs*.7)
      LD_OVER(ldA, ldAT, mix(1., .72, glaze), fs)
      ldNadd += vec3(ldH2(gi).x - .5, 0., ldH2(gi + 9.).x - .5)*.55*fs*(1. - glaze);
      ldEmit += vec3(.5, .72, 1.)*step(.984, gh)*fs*(.25 + .75*pow(.5 + .5*sin(uTime*1.7 + gh*80.), 4.))*.5;
    }

    /* ---- a lightning strike's figure: burnt channels, lit while the charge is fresh. The map holds each channel as
       a ridge; cutting it high up leaves a line much finer than a texel. */
    if (L2.g + L2.b > .01){
      vec4 S = textureLod(tLand, ldUvB(lu + (vec2(n2, n3) - .5)*.07*uLandRect.z), 0.)*up;
      float line = smoothstep(.57, .69, S.b + (n3 - .5)*.08), halo = smoothstep(.2, .55, S.b)*(1. - line);
      alb = mix(alb, vec3(.01), line*.94); alb = mix(alb, alb*.45 + vec3(.03, .028, .026), halo*.7);
      LD_OVER(ldR, ldRT, .96, line + halo*.4)
      LD_OVER(ldA, ldAT, 1., line + halo*.5)
      float fl = .72 + .28*sin(uTime*41. + lp.x*5.)*sin(uTime*27. + lp.y*7.);
      /* the charge itself is gone in half a second; what it leaves is a channel of ground hot enough to glow, which
         cools through orange and red like anything else that has been burnt */
      float live = smoothstep(.72, 1., S.g);
      ldEmit += (vec3(.45, .7, 1.5)*3.6*line + vec3(.08, .18, .8)*S.g*S.g*.3 + vec3(.2, .4, 1.2)*halo*S.g*.4)*fl*live
        + landBB(S.g*1.2 - .16)*line*(1. - .75*live);
    }

    /* ---- heat: light under a crust. It shows first and last in the cracks, pools where the ground has dropped, and
       wavers slowly as it cools. */
    if (heat > .01){
      /* the crust's cracks do not all glow alike: some are wide, some shut, and whole patches go dark early */
      float vein = (1. - smoothstep(0., (.012 + .04*heat)*(.4 + 1.2*ldH1(F.i1 + F.i2 + 4.)), fD))*smoothstep(.2, .55, fn(lp*1.3 + 7.)*.6 + turb*.4 + (heat - .5)*.8), cT = ldH1(F.i1 + 5.3);
      float Ts = heat*(1.3 + .3*(turb - .5)) - .3 - (1. - vein)*(.34 + .26*cT);
      /* what stands in the cracks and the pit stays hot longest: a skin of dark crust rides on it, split and shifting */
      float Td = min(heat*1.4 - .08 + .3*(turb - .5), 1.04), skin = (1. - vein)*smoothstep(.2, .55, cT + .5*(turb - .5) + .55*(1. - heat));
      Ts = mix(Ts, heat*1.25 - .12 + .15*(turb - .5), gs);
      ldEmit += landBB(Ts)*max(solid, 0.) + landBB(Td - skin*(.3 + .25*n2))*deep + landBB(Td*.9)*wallG*.6 + landBB(Td*.7)*spill*.35;
      alb *= 1. - .6*deep*smoothstep(0., .3, heat);
    }
    diffuseColor.rgb = alb;
  }
  /* what stands on it keeps the light off it (taken out of the light itself, below) */
  ldOcc = occAt(vWPos, normalize((vec4(normalize(vNormal), 0.)*viewMatrix).xyz));
}`;
// A body's dark on the ground. Wet ground is lit by the sky it mirrors far more than by the key, so a shadow that only
// took the key's light away could hardly be seen: here what stands on the ground takes its share out of everything
// that reaches it, and where the key itself is cut off (vdKey) some of the sky's light goes with it, since the bright
// part of the sky is the part about the key. What the ground gives off by itself (heat, a strike's channel) is left.
const LIGHT = /* glsl */ `{
  float ldK = ldOcc.x*ldOcc.y*mix(1., vdKey, .42);
  reflectedLight.directDiffuse *= ldOcc.x; reflectedLight.directSpecular *= ldOcc.x;
  reflectedLight.indirectDiffuse *= ldK; reflectedLight.indirectSpecular *= ldK;
  vdRefl *= mix(1., ldK, .6);
}`;

/** The patch: `pars` is LAND_PARS (so the declarations match everything else that reads the maps). */
export function landPatch(pars: string, uniforms: Record<string, IUniform>): Patch {
  return {
    key: 'land',
    uniforms,
    fsPars: pars + LAND_BB + OCC_PARS + PARS,
    fsAlbedo: ALBEDO,
    fsSurface: 'if (ldOn > 0.){ roughnessFactor = roughnessFactor*ldRT + ldR; metalnessFactor = metalnessFactor*ldMT + ldM; }',
    fsNormal: /* glsl */ `if (ldOn > 0.){ vec3 ldn = normalize(mix(normal, nonPerturbedNormal, ldNflat) + (viewMatrix*vec4(ldNadd, 0.)).xyz);
      normal = normalize(mix(ldn, normalize((viewMatrix*vec4(ldNrep, 0.)).xyz), ldNrepK)); }`,
    fsEmissive: 'totalEmissiveRadiance += ldEmit;',
    fsLight: LIGHT,
    fsEnd: 'if (ldOn > 0.) gl_FragColor.a = gl_FragColor.a*ldAT + ldA;',
  };
}
