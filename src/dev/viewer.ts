// Development only: a bare deck with chosen models stood on it, to look at them in the game's own light and camera.
// Open the game with ?view=id,id,... (or ?view=all).
import { ASSETS } from '../engine/assets';
import { Lights } from '../engine/lights';
import { GRADEU, VOLU } from '../engine/post/shaders';
import { B } from '../world/builder';
import { NavField } from '../world/nav';
import { T } from '../world/terrain';
import type { LevelResult } from '../world/level';

export function* buildViewer(want: string): Generator<{ p: number }, LevelResult> {
  const ids = want === 'all' ? Object.keys(ASSETS) : want.split(',').filter((id) => ASSETS[id]);
  const nav = new NavField(-60, -60, 60, 60);
  B.begin(nav);
  Lights.setAmbient([0.1, 0.15, 0.3], [0.03, 0.03, 0.05], 0.3, [0.42, 0.56, 1], 0.2);
  GRADEU.uExposure.value = 1.15; GRADEU.uBloom.value = 0.075; VOLU.uDensity.value = 0.04; VOLU.uMist.value = 0.1;
  T.slab([[-55, -55], [55, -55], [55, 55], [-55, 55]], 0, { top: 'paving' });
  // rows run along screen-right (+x, -z); each row sits further toward the camera (+x, +z)
  let row = 0, along = 0, depth = 0;
  for (const id of ids) {
    const s = ASSETS[id].info.size, w = Math.max(s[0], s[2]) + 2.5;
    if (along + w > 46) { row += depth + 2; along = 0; depth = 0; }
    const u = along + w / 2 - 23, v = row - 12, x = (u + v) * Math.SQRT1_2, z = (-u + v) * Math.SQRT1_2;
    B.put(id, x, 0, z, 0, 1, { walk: true });
    const l = Lights.add(x + 2.5, 3.2, z + 2.5, 1, 0.62, 0.3, 26, 11, 0.05); l.glow = 3;
    along += w; depth = Math.max(depth, w);
  }
  nav.bake();
  B.end();
  yield { p: 1 };
  return { nav, start: { x: 14, z: 14, yaw: Math.PI } };
}
