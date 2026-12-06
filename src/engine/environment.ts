// Image-based lighting: the storm itself, as it stands overhead when the place is built, rendered once into a
// prefiltered cube. It is what wet rock and metal have to catch when nothing nearer is there to be mirrored (the
// reflection pass draws the sky as it is this moment; this is the steady share of it).
import { BackSide, Mesh, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, Vector4, type WebGLRenderer } from 'three';
import { GLSL_SKY, STORM, uTime } from './uniforms';

export function makeEnvironment(renderer: WebGLRenderer, scene: Scene): void {
  // (a place with its own sky asks again once it has set it: the old one is let go)
  scene.environment?.dispose();
  const env = new Scene();
  env.add(new Mesh(new SphereGeometry(10, 32, 16), new ShaderMaterial({
    side: BackSide,
    uniforms: { uTime, uCloud: STORM.uCloud, uKeyDir: STORM.uKeyDir, uSkyGlow: STORM.uSkyGlow, uFogCol: STORM.uFogCol, uFlash: { value: new Vector4() }, uFlashDir: STORM.uFlashDir, uSky: STORM.uSky, tMoon: STORM.tMoon, tNeb: STORM.tNeb },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.); }',
    fragmentShader: /* glsl */ `uniform float uTime; varying vec3 vD;
      ${GLSL_SKY}
      void main(){ vec3 d = normalize(vD);
        // (under the horizon it is the land that is there to be mirrored, not the gulf: dark, and a little of the sky's own colour)
        vec3 c = d.y > 0. ? stormSky(d) : mix(stormSky(vec3(d.x, 0., d.z)), uFogCol*.6, smoothstep(0., -.25, d.y));
        gl_FragColor = vec4(min(c, vec3(4.)), 1.); }`,
  })));
  const pm = new PMREMGenerator(renderer);
  scene.environment = pm.fromScene(env, 0.02, 0.1, 50).texture;
  pm.dispose();
}
