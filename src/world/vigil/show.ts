// What a scene asks of the place it is played in. A scene says how a thing is to stand (the hall's fires low, the moon
// in the air brighter, the eye opened a stop) and the place comes to it in its own time, and goes back the same way
// when the scene lets go: so a scene skipped half way through leaves nothing standing wrong.
//   fire   the hall's two great fires: 1 as they burn, under it they gutter, over it they stand up
//   moon   the moon in the hall's air, and the sky's light with it: 1 as it falls
//   open   how far the eye is opened over what the place has it at (added to the exposure)
//   stir   what hangs in the hall's air: 0 as it hangs, 1 shaken
//   gust   out of doors, the wind along the ground: 0 leaves it to the weather, 1 is as hard as it blows
import { damp } from '../../core/math';

const REST = { fire: 1, moon: 1, open: 0, stir: 0, gust: 0 };
const RATE = { fire: 5, moon: 2, open: 3, stir: 1.6, gust: 1.2 };
export type Knob = keyof typeof REST;
const KNOBS = Object.keys(REST) as Knob[];

export const Show = {
  /** as asked, and as it stands */
  to: { ...REST }, now: { ...REST },
  /** how fast each comes to what is asked (per second) */
  rate: { ...RATE },
  set(k: Knob, v: number, rate = RATE[k]): void { this.to[k] = v; this.rate[k] = rate; },
  /** Everything as the place has it. */
  rest(): void { Object.assign(this.to, REST); Object.assign(this.rate, RATE); },
  update(dt: number): void { for (const k of KNOBS) this.now[k] = damp(this.now[k], this.to[k], this.rate[k], dt); },
};
