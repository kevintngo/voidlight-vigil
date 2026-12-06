// What a spell is to the hero: the motion the body plays, how the hero moves through it, and the beats at which its
// effects are let go. The effects themselves live in src/vfx and src/spells. Three spells are known (ABILITIES), and all
// three are carried (loadout.ts).
import { aegisCall, aegisRaise } from '../vfx/aegis';
import { chainCall, chainLoose } from '../spells/chain';
import { PYRE, pyreCleave, pyreDraw } from '../spells/pyre';
import { BLOW, CLIPS } from './clips';
import type { Hero } from './hero';
import type { Clip } from './pose';

/**
 * Captured motion played through a cast (a clip of the hero's moves file). A spell may give one, or several in the
 * order they are played: each takes over at its `from`, cross-faded from the one before. Where the spell has a keyed
 * clip as well, the clip plays throughout and a capture takes the body over while it is on; a cue with no `move`
 * ('') hands the body back to the keys.
 */
export interface Mocap {
  /** the capture's name in the moves file */
  move: string;
  /** cast time at which this capture takes over (a sequence only; the first should start at 0), and seconds to fade it in */
  from?: number; fade?: number;
  /** a cycle (fall, fly): it wraps instead of holding its last frame */
  loop?: boolean;
  /** seconds into the capture at cast time t: retime it (hold the wind-up, snap the blow). Default: t - from. */
  at?: (t: number) => number;
  /** how much of the capture's hip travel to keep, sideways/forward and up (default 0 and 1): the cast's own `move` and `tick` carry the hero */
  rootXZ?: number; rootY?: number;
  /** the blade's pitch out of the fist at cast time t, radians (0: square to the forearm, pi/2: in line with it) */
  blade?: (t: number) => number;
  /** both hands are on the hilt in this capture: the off hand is held to it */
  two?: boolean;
  /** it takes the trunk, the head and the arms only: the legs go on walking under it (a guard held on the move) */
  upper?: boolean;
}

export interface Ability {
  id: string;
  /** shown on the HUD */
  name: string; blurb: string;
  /** HUD accent, a CSS colour */
  hue: string;
  /** the keyed pose track. Under a capture it still points the blade (blX, blY), unless the capture gives its own `blade`. */
  clip?: Clip;
  mocap?: Mocap | Mocap[];
  /** seconds the cast holds the hero, and seconds before it can be cast again */
  dur: number; cd: number;
  /** from this time on a dash, a blow or a step ends the cast early */
  cancel: number;
  /** speed along the facing at time t (a lunge, a recoil) */
  move?: (t: number) => number;
  /** how fast the facing follows the aim (default 22; 0 keeps the facing the cast began with, or leaves it to `tick`) */
  turn?: number;
  start?: (h: Hero) => void;
  /**
   * Every frame of the cast, after the hero has moved: the place to drive what a clip cannot. A spell may set
   * h.lift (metres off the ground), h.pitch / h.roll / h.spin (the whole body turned about its hips: a somersault, a
   * barrel roll, a pirouette), h.fade (0 seen .. 1 gone), h.zoom (camera pulls back: 1 none), h.safe (cannot be hit),
   * and may move the hero outright with h.warp(x, z). All of these ease back by themselves once the cast ends.
   */
  tick?: (h: Hero, t: number, dt: number) => void;
  beats: Array<{ t: number; fn: (h: Hero) => void }>;
  /** the cast is over; `cut` if it was ended early. Anything still in the air is the spell's own to finish. */
  end?: (h: Hero, cut: boolean) => void;
}

const aegis: Ability = {
  id: 'aegis', name: 'Aegis', blurb: 'A honeycomb ward that turns every blow while it stands.', hue: '#ffd27a',
  clip: CLIPS.aegis, dur: 0.7, cd: 7, cancel: 0.42, start: aegisCall, beats: [{ t: 0.2, fn: aegisRaise }],
};

// The great round cut, with fire in it: the capture of the heavy blow, held a breath longer drawn back while the blade
// takes light, and let go as the edge comes through.
const CUT = BLOW[2];
const pyre: Ability = {
  id: 'pyre', name: 'Pyre Cleave', blurb: 'The great cut with fire in it: a wall of flame runs out along the ground from the edge and burns what it passes.', hue: '#ff7a2a',
  mocap: { move: CUT.move, fade: 0.1, two: true, at: (t) => (t < PYRE.wind ? CUT.c0 + (CUT.hit - CUT.c0) * Math.pow(t / PYRE.wind, 1.5) : CUT.hit + (CUT.c1 - CUT.hit) * Math.min(1, (t - PYRE.wind) / 0.6) * (1.5 - 0.5 * Math.min(1, (t - PYRE.wind) / 0.6))) },
  dur: PYRE.wind + 0.6, cd: 5, cancel: PYRE.wind + 0.3,
  // carried into it as the heavy blow is, and stopped by it
  move: (t) => (t < PYRE.wind * 0.45 ? 1.1 : t < PYRE.wind + 0.04 ? 3.6 : 0),
  start: pyreDraw, beats: [{ t: PYRE.wind - 0.012, fn: pyreCleave }],
};

const chain: Ability = {
  id: 'chain', name: 'Chain Lightning', blurb: 'Current thrown from the open hand: it strikes the nearest, and leaps from each to the next within reach.', hue: '#9fd0ff',
  clip: CLIPS.chain, dur: 0.86, cd: 3.5, cancel: 0.5,
  move: (t) => (t > 0.25 && t < 0.34 ? -1.4 : 0),
  start: chainCall, beats: [{ t: 0.275, fn: chainLoose }],
};

/** Every spell there is, in the order of their keys. */
export const ALL: Ability[] = [pyre, chain, aegis];
export const ABILITIES: Record<string, Ability> = Object.fromEntries(ALL.map((a) => [a.id, a]));
