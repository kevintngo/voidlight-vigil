// The kinds of machine there are, and what every one of them shares in how a blow is read off its clock.
// (The Wardens' bodies are fetched, not forged: wardens.ts has their blueprints.)
import { damp, sat } from '../core/math';
import type { Motion } from './mech';

/** The Vigil's machines: their bodies are fetched, not forged (wardens.ts). */
export type WardenKind = 'lancer' | 'hound' | 'bulwark' | 'arbalest' | 'skitter';
export type Kind = WardenKind;

// How far through its blow it is: `up` rises through the wind-up and is let go as the blow falls, `down` is the blow
// itself and what is left of it while it recovers.
export function blow(m: Motion): { up: number; down: number; hit: number } {
  if (m.state !== 'attack') return { up: 0, down: 0, hit: 0 };
  const a = sat(m.st / m.wind), hit = sat((m.st - m.wind) / 0.07), rec = sat((m.st - m.wind - 0.07) / Math.max(m.after - 0.07, 0.01));
  const up = (1 - (1 - a) * (1 - a)) * (1 - hit), down = hit * (1 - rec * rec * (3 - 2 * rec));
  return { up, down, hit };
}
export const ease = (o: { rotation: { x: number; y: number; z: number } }, x: number, y: number, z: number, k: number, dt: number): void => {
  o.rotation.x = damp(o.rotation.x, x, k, dt); o.rotation.y = damp(o.rotation.y, y, k, dt); o.rotation.z = damp(o.rotation.z, z, k, dt);
};
