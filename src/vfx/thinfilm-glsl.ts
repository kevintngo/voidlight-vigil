// Generated from the GLSL studies (github.com/gokayfem/glsl-studies): do not edit by hand.
//   FILM      materials/lib/06_thinfilm.glsl: the exact two-beam reflectance of a soap film, sixteen wavelengths to linear RGB
//   SCHILLER  minerals/lib/14_labradorite.glsl: the lamellar flash of labradorite, packet by packet (names prefixed lab-)
export const FILM = /* glsl */ `
const float SOAP_PI = 3.14159265359;
const vec3 SOAPFILM_CMF[16] = vec3[16](
    vec3(0.00132, -0.00186, 0.01901),
    vec3(0.01853, -0.02039, 0.15551),
    vec3(0.03544, -0.04363, 0.37076),
    vec3(-0.00027, -0.01816, 0.35372),
    vec3(-0.04653, 0.03976, 0.17730),
    vec3(-0.09800, 0.12515, 0.04801),
    vec3(-0.13581, 0.24424, -0.00879),
    vec3(-0.08298, 0.29474, -0.03159),
    vec3(0.06853, 0.24865, -0.03356),
    vec3(0.25305, 0.14616, -0.02584),
    vec3(0.37343, 0.03560, -0.01467),
    vec3(0.33653, -0.02203, -0.00614),
    vec3(0.18977, -0.02158, -0.00226),
    vec3(0.06870, -0.00701, -0.00092),
    vec3(0.01588, -0.00035, -0.00038),
    vec3(0.00239, 0.00071, -0.00016));
float soapFilmSinc(float x) { return abs(x) < 1e-3 ? 1. - x * x / 6. : sin(x) / x; }
vec3 soapFilmReflectance(float nm, float cosi, float ior) {
    float ci = clamp(abs(cosi), 1e-4, 1.);
    float n = max(ior, 1.);
    float ct = sqrt(max(1. - (1. - ci * ci) / (n * n), 0.));
    float rs = (ci - n * ct) / (ci + n * ct), rp = (n * ci - ct) / (n * ci + ct);
    float s2 = rs * rs, p2 = rp * rp;
    float opd = 4. * SOAP_PI * n * max(nm, 0.) * ct;           // δ·λ
    vec3 R = vec3(0);
    for (int k = 0; k < 16; k++) {
        float lam = 400. + 20. * float(k);
        float delta = opd / lam;
        float c = cos(delta) * soapFilmSinc(.5 * delta * 20. / lam);
        float Rs = 2. * s2 * (1. - c) / max(1. + s2 * s2 - 2. * s2 * c, 1e-6);
        float Rp = 2. * p2 * (1. - c) / max(1. + p2 * p2 - 2. * p2 * c, 1e-6);
        R += SOAPFILM_CMF[k] * .5 * (Rs + Rp);
    }
    return clamp(R, 0., 1.);
}
`;
export const SCHILLER = /* glsl */ `
float labHash(vec2 cell) {
    uvec2 v = uvec2(ivec2(floor(cell)));
    uint n = (v.x * 1597334677u) ^ (v.y * 3812015801u);
    n = (n ^ (n >> 16u)) * 2246822519u;
    return float(n ^ (n >> 13u)) / 4294967296.;
}
float labNoise(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(labHash(cell),labHash(cell+vec2(1,0)),f.x),
               mix(labHash(cell+vec2(0,1)),labHash(cell+1.),f.x), f.y);
}
float labCloud(vec2 p) {
    return .52*labNoise(p)+.27*labNoise(p*2.13+5.)+.14*labNoise(p*4.37-9.)+.07*labNoise(p*9.17);
}
mat2 labRot(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }
vec3 labSpectral(float nm){
    vec3 delta=(nm-vec3(607.,532.,457.))/vec3(43.,35.,33.);
    return .026+exp(-.5*delta*delta);
}
vec3 labDomain(vec2 uv,vec3 halfV,float depth){
    vec2 st=labRot(.81)*uv;
    // Fault-bounded packets have a distinct mean orientation and layer spacing.
    float fault=st.x+.14*st.y+.041*(labCloud(st*10.)-.5);
    float j=floor((fault+.24)*4.1);
    float twin=labHash(vec2(j,13.));
    float layer=st.y+.12*st.x+.095*twin+.024*labCloud(st*11.);
    float fine=floor(layer*47.);
    float zoning=labCloud(vec2(st.x*1.4,st.y*4.2));
    vec2 unit=st*vec2(2.1,7.6),cell=floor(unit),fraction=fract(unit);
    float best=20.,nextBest=20.,packet=0.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
        vec2 off=vec2(x,y),key=cell+off;
        vec2 site=off+.16+.68*vec2(labHash(key+10.),labHash(key+31.));
        float dist=dot(site-fraction,site-fraction);
        if(dist<best){nextBest=best;best=dist;packet=labHash(key+73.);}
        else nextBest=min(nextBest,dist);
    }
    float spacing=142.+50.*smoothstep(-.57,.53,layer)+7.*twin+5.*zoning+13.*(packet-.48);
    vec3 g=normalize(vec3(.12*(twin-.5)+.16*st.x+.10,-.05+.16*st.y,1.).xzy);
    // The illuminated face is polished near the plane of the lamellar flash.
    float delta=halfV.x-g.x+.48*st.x+.09*sin(st.y*6.)+.16*twin-.02;
    delta+=.14*(packet-.5);
    float flash=exp(-delta*delta/.045)*(.39+.54*zoning+.19*labHash(vec2(fine,j)));
    float wavelength=2.*1.55*spacing*clamp(dot(g,halfV),.70,1.);
    vec3 spectralRGB=labSpectral(wavelength);
    float seam=abs(fract((fault+.24)*4.1)-.5);
    float split=.5-abs(fract(layer*47.)-.5);
    float lines=.81+.19*smoothstep(.008,.08,split);
    float window=.58+.42*smoothstep(.07,.43,packet);
    float boundary=smoothstep(.005,.113,nextBest-best);
    float feldspar=.63+.49*smoothstep(.27,.73,labNoise(vec2(layer*289.,st.x*15.)+packet));
    return spectralRGB*flash*lines*window*(.60+.4*boundary)*feldspar*(.73+.27*smoothstep(.012,.04,seam))*
           (1.-.28*depth);
}
`;
