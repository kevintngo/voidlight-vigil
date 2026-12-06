// The place there is to play: what builds it, and what lives there.
import type { SpawnTable } from '../foes/foes';
import type { Hero } from '../hero/hero';
import type { NavField } from './nav';
import type { Piece } from '../cine/cine';
import { vigilOpening } from './vigil/opening';
import { VIGIL_MODELS } from './vigil/props';
import { VIGIL_WARDENS, buildVigil, updateVigil, vigilFloor } from './vigil/vigil';

export interface LevelResult { nav: NavField; start: { x: number; z: number; yaw: number } }
export interface Level {
  id: string; name: string;
  /** how the place opens: a piece played before the knight is the player's */
  intro?: (h: Hero) => Piece;
  /** one line for the title screen */
  blurb: string;
  build: () => Generator<{ p: number }, LevelResult>;
  spawns: SpawnTable;
  /** the loop that lies under it, and how much of the hall's echo it has (1: inside the hull; default) */
  bed?: string; room?: number;
  /**
   * Soulslike play: the mouse is the eye's, and the hands have a roll, a guard, a lock, a light and a heavy blow, and
   * stamina to pay for them (hero.ts, SOULS; core/input.ts, SOULMAP). No spells but the place's own (`spells`).
   */
  souls?: boolean;
  /** the spells carried here and no others, in the order of their keys (ids of hero/abilities.ts); left out, the six that were chosen */
  spells?: string[];
  /** the Wardens keep it: their files are fetched for it (foes/wardens.ts) */
  wardens?: boolean;
  /** every frame while the level is played: whatever of it is alive */
  update?: (dt: number, hero: Hero) => void;
  /** the height of whatever the camera must keep above at a spot (far below where there is nothing) */
  floor?: (x: number, z: number) => number;
  /**
   * Every model the place is built from (the hero's blade apart). A phone fetches these and no others (core/device.ts),
   * so one that is missing here is missing there; in development main.ts says when the list and the place disagree.
   */
  models: string[];
}

export const LEVELS: Record<string, Level> = {
  vigil: { id: 'vigil', name: 'The Vigil', blurb: 'A temple on a mountain, under a full moon. Snow on the road up to it; inside, a nave, a gate, and the round hall where the road ends.', build: buildVigil, intro: vigilOpening, souls: true, spells: ['pyre', 'chain', 'aegis'], wardens: true, spawns: VIGIL_WARDENS, update: updateVigil, floor: vigilFloor, bed: 'vigil_ambience', room: 0.5, models: VIGIL_MODELS },
};
