// Ondine's moves: the table Evensong fought with, kept as it was written there (the same captures, the same seconds,
// the same harm), and the little code some of them need. boss.ts plays them.
//
// A move is a list of PARTS played one after another. A part is a stretch of a capture (seconds into it, at the
// capture's own speed 1) played at `speed`, or a `hold` (the capture all but frozen for so many seconds). The captures
// are a man's: at three and a half times his size the same frames last far too short a time, so every part says how
// fast it runs. That is where her weight is: a blow is gathered slowly, held, let go all at once, and paid for on her
// knees.
//
//   part = {
//     clip, at        start this capture `at` seconds in (cross-fade `fade`); without `clip` the one in front carries on
//     to              the part ends when the capture reaches this time      | hold: seconds (a number, or what she chose)
//     speed           how fast this part runs (1 = the capture's own)
//     stage           'windup' | 'active' | 'recover'
//     track           how fast she may turn toward the knight in this part, radians a second (0: committed)
//     travel, back    how much of the capture's own forward / backward travel she takes; side: the same for its drift
//     arm             { damage, poise, heavy, knockdown }: the blade can hurt for the length of this part; parts that
//                     follow one another with the same `arm` are one blow
//     aim             from this part on she turns her whole body to put him at this bearing in her own frame (radians,
//                     + is her left) instead of the move's `aim`
//     stoop, lower    radians: she bows her whole body the way the blade points / lowers the sword arm from the shoulder
//     up              0..1: both arms are turned from the shoulders until the blade stands upright
//     touch           { r, power, line, on }: the first time the blade's point comes down to the floor while this blow
//                     is live is the slam, at that very place; then on(her)
//     arms            { clip, t0, t1 }: both arms are taken from another capture while this part plays, running from
//                     its t0 to its t1 across the part (the leap: a leaper's body, a swordswoman's arms)
//     wings           how far her wings flare (the tell: they open before what can hurt)
//     on, each        (her) at the part's start / (her, dt) every step of it
//     when            (her) => bool, asked once when the move begins: leave this part out
//   }
//   move = { phase (the first that has it), range [min, max] metres, arc (how far off her line he may stand, radians),
//            fits (false: the stroke would not reach him where he stands), aim (the bearing, in her own frame, where
//            the stroke lands: she turns so that he stands there; minus is to her right), weight, cool (seconds before
//            she may choose it again; times coolPressed while he presses her from at her feet), w (extra weight from
//            where he is), begin, end, parts }
//
// What was light and water in Evensong is ice and snow here: the leap's ring is the snow the floor throws off, the
// Chorale's rings are the wind off her wings (the Gale), the Hymn's blades are blades of her wings (the Volley), and
// the Tide's wave is ice that runs out over the floor from her sweep (the Rime). Their seconds and their harm are the
// same.

/** What a blow of hers costs the knight (who has a hundred). */
export const DAMAGE = { cut: 30, cut2: 24, cleave: 48, thrust: 42, spin: 34, stomp: 30, rime: 34, crest: 28, gale: 21, leapRing: 20, volley: 14 };
export interface Arm { damage: number; poise: number; heavy: boolean; knockdown?: boolean }
export interface Touch { r: number; power: number; line?: boolean; on?: (b: Mind) => void }
export interface Part {
  clip?: string; at?: number; fade?: number; to?: number; hold?: number | ((b: Mind) => number);
  speed?: number; stage?: 'windup' | 'active' | 'recover'; beat?: boolean; track?: number;
  travel?: number | ((b: Mind) => number); back?: number; side?: number;
  arm?: Arm; aim?: number; stoop?: number; lower?: number; up?: number; snap?: boolean;
  touch?: Touch; arms?: { clip: string; t0: number; t1: number }; wings?: number;
  on?: (b: Mind) => void; each?: (b: Mind, dt: number) => void; when?: (b: Mind) => boolean;
}
/** Where the knight is, seen from her: metres, and the bearing in her own frame (+ is her left). */
export interface Seen { dist: number; bearing: number; face: number }
export interface Move {
  name: string; phase: number; range: [number, number]; arc: number; aim: number; weight: number; cool: number; coolPressed?: number;
  w?: (b: Mind, s: Seen) => number; fits?: (b: Mind, s: Seen) => boolean; begin?: (b: Mind) => void; end?: (b: Mind) => void; parts: Part[];
}
/** What the table asks of her. */
export interface Mind {
  phase: number; hp: number; hpMax: number; punish: number; hugged: number; pressed: number;
  /** what she has chosen for the move under way (how long a hold, how many cuts) */
  var: Record<string, number>;
  rand(): number;
  lungeAim(): void; leapStart(): void; leapFly(): void; leapLand(): void; leapRing(): void; stompLand(): void;
  beat(strength: number): void; galeRing(): void; volleyCast(): void; volleyLoose(): void; rimeLoose(): void;
}

const CUT: Arm = { damage: DAMAGE.cut, poise: 20, heavy: false };          // a cut of the sweep
const CUT2: Arm = { damage: DAMAGE.cut2, poise: 20, heavy: false };        // a cut of the Descant (five of them: each a little lighter)
const CLEAVE: Arm = { damage: DAMAGE.cleave, poise: 60, heavy: true, knockdown: true };        // the overhead cleave, the leap's blade: it throws him down
const THRUST: Arm = { damage: DAMAGE.thrust, poise: 50, heavy: true };
const SPIN: Arm = { damage: DAMAGE.spin, poise: 40, heavy: true };
/** (radius: round HER, not her heel, so the knight behind her feet is in it as well as the one before them) */
export const STOMP = { damage: DAMAGE.stomp, poise: 50, heavy: true, radius: 3.4 };
const GUARD = { clip: 'idle', t0: 0.2, t1: 0.2 };       // both arms as she stands on guard, the blade upright in both fists
const RIME: Arm = { damage: DAMAGE.rime, poise: 40, heavy: true };

// THE BLADE. Every great-sword capture carries the blade as it was swung, both fists on the grip. No stroke aims the
// blade by turning her wrist: each move uses a capture whose OWN stroke comes down to a man, and she turns her whole
// body (`aim`) so that he stands where that stroke lands. A right-handed cut lands low and to her LEFT front, at the
// end of the stroke: that is where she puts him. Where the point would go under the floor it rides on it. Where each
// lands, on a standing man, in her own frame (measured in Evensong on the same captures at the same height):
//   slash_combo 0.92-1.07   30..75 deg left, 2.3-6.8 m     the forehand: over her right shoulder, down across her front
//   heavy_swing 2.68-2.87   15..120 deg left, 1.5-6.8 m    the chop after a full circle behind her; then 3.05-3.95 the
//                                                          blade comes back round low: her front left, and all behind her
//   slash_low   0.83-0.90   90..30 deg left, 3.8-7.5 m     a level sweep 0.7 m over the floor (the Rime)
//   cast        2.37-2.45   straight ahead, a line 2.3-7.5 m   the overhead cleave, she on her knees behind it
const SIDE = 0.87;        // where the forehand and the chop both land (50 degrees to her left): she turns to put him there
const REAP = 0.42;        // the round stroke: how far she bows over the blade (radians)
const TOUCH_CUT: Touch = { r: 2.4, power: 0.4 };

// The cleave, shared by the move of that name, the leap and the Descant: both fists on the grip from first frame to
// last. 0.3-0.68 the blade goes up over her head; there it is held (0.68-1.3); 1.35-1.85 it tips over and drops behind
// her back; 1.85-2.25 she heaves it up again and starts to fall with it; 2.25-2.45 over the top and down: it lies on
// the floor straight ahead of her and she is on her knees. She stays down until 3.7.
const RAISE = (speed: number, track: number, more?: Part): Part => ({ clip: 'cast', at: 0.3, fade: 0.35, to: 0.68, speed, stage: 'windup', track, wings: 0.5, travel: 0, ...more });
const HEAVE: Part[] = [
  { clip: 'cast', at: 1.35, fade: 0.12, to: 1.85, speed: 2.3, track: 0.5, wings: 0.7, travel: 0 },      // the blade drops behind her back: the last moment she still turns with him
  { to: 2.25, speed: 2.0, track: 0, wings: 0.7, travel: 0 },
];
const FALL = (touch: Touch): Part[] => [
  { to: 2.47, speed: 1.05, stage: 'active', arm: CLEAVE, track: 0, wings: 0.7, travel: 0, touch },
  { to: 3.7, speed: 0.7, stage: 'recover', travel: 0 },          // on her knees, the blade on the floor: the longest opening she gives
  { to: 4.35, speed: 1, travel: 0 },
];
const CLEAVE_TOUCH: Touch = { r: 5, power: 1, line: true };

// The two cuts her combos are made of.
// A, the forehand: slash_combo's first cut. The blade comes over from behind her right shoulder and down across her
//    front; its point meets the floor on her left and rides on.
// B, the chop: heavy_swing. From where A ended the blade is drawn back round her left side, behind her and over the
//    top (a full circle: the great sword never stops), and comes down again on her left front.
const cutA = (arm: Arm, wind: number, cut: number, first: boolean): Part[] => [
  { clip: 'slash_combo', at: first ? 0.3 : 0.5, fade: first ? 0.3 : 0.25, to: 0.74, speed: wind, stage: 'windup', track: first ? 1.8 : 1.2, wings: 0.3, travel: 0.45, aim: SIDE },
  { to: 1.08, speed: cut, stage: 'active', arm, travel: 0.45, touch: TOUCH_CUT },
];
const cutB = (arm: Arm, wind: number, cut: number): Part[] => [
  { clip: 'heavy_swing', at: 2.08, fade: 0.25, to: 2.47, speed: wind, stage: 'windup', track: 1.2, travel: 0, aim: SIDE },
  { to: 2.93, speed: cut, stage: 'active', arm, travel: 0, touch: TOUCH_CUT },
];

const TABLE: Record<string, Omit<Move, 'name'>> = {
  // 1. Sweep combo: two or three wide cuts. The forehand comes over her right shoulder and down to her left; the chop
  //    follows out of a full circle behind her; the third, when it comes, is the forehand again, late.
  sweep: {
    phase: 1, range: [2.6, 6.6], arc: 1.5, aim: SIDE, weight: 3, cool: 4,
    begin(b) { b.var.cuts = b.phase === 2 || b.rand() < 0.45 ? 3 : 2; },
    parts: [
      ...cutA(CUT, 0.5, 0.75, true),
      ...cutB(CUT, 0.58, 1.25),
      { when: (b) => b.var.cuts === 2, to: 3.0, speed: 0.1, stage: 'recover', travel: 0 },      // the blade rests where it fell
      ...cutA(CUT, 0.26, 0.75, false).map((p) => ({ when: (b: Mind) => b.var.cuts === 3, ...p })),      // the third is late: it waits for the roll that came too soon
      { when: (b) => b.var.cuts === 3, to: 1.3, speed: 0.4, stage: 'recover', travel: 0.2 },
    ],
  },

  // 2. Overhead cleave: a slow raise, a held pause (short or long: she chooses), the blade drops behind her back and
  //    comes over in a full arc: it lies on the floor in a line straight ahead of her.
  cleave: {
    phase: 1, range: [3.0, 7.0], arc: 1.3, aim: 0, weight: 2.4, cool: 7,      // nearer than that he stands under her hands: she does not choose it then
    begin(b) { b.var.hold = b.rand() < 0.5 ? 0.45 : 0.95; },
    parts: [
      RAISE(0.36, 1.5),
      { hold: (b) => b.var.hold - 0.2, speed: 0.04, track: 0.7, wings: 0.7 },
      ...HEAVE,
      ...FALL(CLEAVE_TOUCH),
    ],
  },

  // 3. Thrust lunge from range: the blade comes up and levels down at him along a line; she holds; then the point
  //    comes a long way very fast down that line. Her whole body leans into it and the sword arm comes down from the
  //    shoulder (a man is a third her size: the capture's thrust goes up and over his head). One-handed, as the long
  //    thrust of the longsword is: the left hand lets go for reach. Sidestep.
  lunge: {
    phase: 1, range: [6.8, 15.5], arc: 1.1, aim: -0.08, weight: 2, cool: 7,      // the point runs down her own centre line, a hand to its right
    w: (b) => (b.punish > 0 ? 4 : 1),
    begin(b) { b.var.hold = 0.05 + b.rand() * 0.4; },
    parts: [
      { clip: 'upward_thrust', at: 0, fade: 0.4, to: 0.44, speed: 0.36, stage: 'windup', track: 2.2, travel: 0, wings: 0.4 },
      { to: 0.62, speed: 0.5, track: 1.6, travel: 0, wings: 0.5, stoop: 0.55, lower: 0.42 },
      { hold: (b) => b.var.hold, speed: 0.03, track: 1.3, wings: 0.5, stoop: 0.55, lower: 0.42 },                       // levelled, still following him: how long, she chooses
      { hold: 0.3, speed: 0.03, track: 0, wings: 0.5, stoop: 0.55, lower: 0.42, on: (b) => b.lungeAim() },         // the line is fixed three tenths before she goes
      { to: 0.92, speed: 0.7, stage: 'active', arm: THRUST, track: 0, travel: (b) => b.var.reach, side: 0, stoop: 0.55, lower: 0.42 },
      { to: 1.0, speed: 0.6, arm: THRUST, travel: 0, back: 0, stoop: 0.55, lower: 0.42 },
      { to: 1.3, speed: 0.4, stage: 'recover', travel: 0, back: 0, stoop: 0.55, lower: 0.42 },
      { to: 1.7, speed: 0.75, travel: 0, back: 0.15 },
      { to: 2.25, speed: 0.6, travel: 0, back: 0.15 },
    ],
  },

  // 4. The round stroke (still called `spin`): the blade swings out behind her, she chops it down on her left, and
  //    without stopping it comes back round low: across her front, and all the way round behind her. For the knight who
  //    stands behind her or circles her. She bows over the blade as it goes round (REAP), so it reaps the ground at her
  //    feet, behind her too.
  spin: {
    phase: 1, range: [1.5, 5.6], arc: 1.9, aim: SIDE, weight: 1.5, cool: 8, coolPressed: 0.6,
    w: (b, s) => (Math.abs(s.bearing) > 1.4 ? 3.5 : 1) * (b.hugged > 1.5 ? 1.5 : 1) * (b.pressed > 30 ? 1.5 : 1),
    fits: (_b, s) => !(Math.abs(s.bearing) > 2.5 && s.dist < 2.9),      // the one place it still passes over: a knight within a metre of her heels, straight behind her (the stomp is for them)
    parts: [
      { clip: 'heavy_swing', at: 1.95, fade: 0.35, to: 2.47, speed: 0.46, stage: 'windup', track: 1, travel: 0, wings: 0.5 },
      { to: 2.93, speed: 1.15, stage: 'active', arm: SPIN, track: 0, travel: 0, wings: 0.6, touch: TOUCH_CUT, stoop: REAP },
      { to: 3.95, speed: 1.3, arm: SPIN, travel: 0, wings: 0.6, stoop: REAP },
      { to: 4.4, speed: 0.6, stage: 'recover', travel: 0 },
      { to: 5.2, speed: 0.9, travel: 0 },
    ],
  },

  // 5. Leap: a deep crouch with the blade going up over her head, then she goes up and comes down blade first where he
  //    stood when she left the floor; the floor throws off its snow in a ring from the blow. From close by she goes up
  //    and back (it is also how she gets away from a knight who will not leave her feet). The body is a leaper's; its
  //    two fists hold nothing, so both arms are the cleave's, and she lands into the cleave's own fall.
  leap: {
    phase: 1, range: [0, 18], arc: 1.3, aim: 0, weight: 1.6, cool: 12,
    w: (b, s) => (b.punish > 0 ? 3 : 1) * (s.dist >= 9 ? 1 : b.hugged > 2.5 ? 1.8 : 0.7),      // he will not leave her feet: she leaves him, upward
    parts: [
      { clip: 'jump_mutant', at: 0.05, fade: 0.35, to: 0.5, speed: 0.42, stage: 'windup', track: 2.2, travel: 0, wings: 0.8, arms: { clip: 'cast', t0: 0.3, t1: 0.7 } },
      { to: 1.47, speed: 0.72, track: 0, travel: 0, wings: 1, arms: { clip: 'cast', t0: 0.7, t1: 1.3 }, on: (b) => b.leapStart(), each: (b) => b.leapFly() },
      { clip: 'cast', at: 2.24, fade: 0.1, to: 2.47, speed: 1.05, stage: 'active', arm: CLEAVE, track: 0, travel: 0, wings: 0.8, on: (b) => b.leapLand(), touch: { r: 6, power: 1.3, line: true, on: (b) => b.leapRing() } },
      { to: 3.7, speed: 0.7, stage: 'recover', travel: 0 },
      { to: 4.35, speed: 1, travel: 0 },
    ],
  },

  // 6. When he hugs her feet, wherever he stands (before her, beside her, behind her): the leg goes up (a man's side
  //    kick: at her size it passes four metres over his head, and reads as the leg being raised), hangs, and the heel
  //    comes down. The floor bursts round her: whoever is within a blade's reach of her body is thrown back.
  stomp: {
    phase: 1, range: [0, 3.7], arc: Math.PI, aim: -0.25, weight: 1.8, cool: 5, coolPressed: 0.7,
    w: (b) => (b.hugged > 1.2 ? 2 : 1),
    parts: [
      { clip: 'kick_side', at: 0.33, fade: 0.3, to: 0.58, speed: 0.5, stage: 'windup', track: 1.6, travel: 0.25, wings: 0.4, arms: GUARD, up: 1 },
      { to: 0.95, speed: 1.5, track: 0.6, travel: 0.25, wings: 0.5, arms: GUARD, up: 1 },          // the kick itself goes by quickly: what is read is the knee held high
      { hold: 0.3, speed: 0.03, track: 0, wings: 0.5, arms: GUARD, up: 1 },
      { to: 1.1, speed: 1, track: 0, travel: 0.25, arms: GUARD, up: 1 },
      { to: 1.16, speed: 1, stage: 'active', track: 0, travel: 0.25, arms: GUARD, up: 1 },      // 'active' as the heel lands (the blow is a circle round her, not the leg)
      { to: 1.73, speed: 0.6, stage: 'recover', travel: 0.25, arms: GUARD, up: 1, on: (b) => b.stompLand() },
    ],
  },

  // 7. The Gale (phase two; Evensong's Chorale): her wings beat, and each beat drives a wall of snow out over the floor,
  //    one after another. Both fists hold the blade raised over her head through it (the cleave's own raise, as a layer
  //    on her arms): the roar's own arms lowered a blade that could not hurt across the ground in front of her.
  gale: {
    phase: 2, range: [0, 40], arc: Math.PI, aim: 0, weight: 1.8, cool: 14,
    w: (_b, s) => (s.dist > 9 ? 1.6 : 1),
    begin(b) { b.var.rings = b.hp < b.hpMax * 0.25 ? 4 : 3; },
    parts: [
      { clip: 'roar', at: 0.35, fade: 0.4, to: 1.5, speed: 0.85, stage: 'windup', track: 1, wings: 1, arms: { clip: 'cast', t0: 0.3, t1: 0.68 }, on: (b) => b.beat(0.35) },
      { to: 2.05, speed: 0.5, stage: 'active', beat: true, wings: 1, arms: { clip: 'cast', t0: 0.68, t1: 0.76 }, on: (b) => b.galeRing() },       // 1.1 s between them: a roll through one is over before the next arrives
      { to: 2.6, speed: 0.5, stage: 'active', beat: true, wings: 1, arms: { clip: 'cast', t0: 0.76, t1: 0.84 }, on: (b) => b.galeRing() },
      { to: 3.15, speed: 0.5, stage: 'active', beat: true, wings: 1, arms: { clip: 'cast', t0: 0.84, t1: 0.92 }, on: (b) => b.galeRing() },
      { when: (b) => b.var.rings > 3, to: 3.7, speed: 0.5, stage: 'active', beat: true, wings: 1, arms: { clip: 'cast', t0: 0.92, t1: 1.0 }, on: (b) => b.galeRing() },
      { to: 4.1, speed: 0.8, stage: 'recover', arms: { clip: 'cast', t0: 0.95, t1: 0.32 } },        // she lowers the blade the way it went up: the opening for whoever came through the snow
    ],
  },

  // 8. The Volley (phase two; Evensong's Hymn): blades break off her wings and hang in the air round her, then fly at
  //    him one after another. The sword stands UPRIGHT in her right fist while the left hand casts.
  volley: {
    phase: 2, range: [0, 40], arc: Math.PI, aim: 0, weight: 1.8, cool: 14,
    w: (_b, s) => (s.dist > 10 ? 1.8 : 1),
    parts: [
      { clip: 'cast_sustain', at: 0.05, fade: 0.4, to: 1.05, speed: 0.75, stage: 'windup', track: 1.2, wings: 1, up: 1, on: (b) => b.volleyCast() },
      { to: 2.5, speed: 0.4, stage: 'active', track: 0.8, wings: 1, up: 1, on: (b) => b.volleyLoose() },
      { to: 3.3, speed: 0.9, stage: 'recover', up: 0.6 },
    ],
  },

  // 9. Descant (phase two): five hits, quick: the sweep's two cuts twice over, and out of the last one the blade goes
  //    up for the cleave.
  descant: {
    phase: 2, range: [2.6, 6.4], arc: 1.5, aim: SIDE, weight: 2.4, cool: 10,
    parts: [
      ...cutA(CUT2, 0.62, 0.9, true),
      ...cutB(CUT2, 0.7, 1.4),
      ...cutA(CUT2, 0.4, 0.9, false),
      ...cutB(CUT2, 0.7, 1.4),
      RAISE(0.9, 1.5, { aim: 0, fade: 0.3 }),
      { hold: 0.35, speed: 0.04, track: 0.7, wings: 0.7 },
      ...HEAVE,
      ...FALL(CLEAVE_TOUCH),
    ],
  },

  // 10. The Rime (phase two; Evensong's Tide): a level sweep just over the floor (she leans into it until the point
  //     cuts the stone), and from where the blade's reach ends a crest of ice runs out across the hall. Roll through it.
  rime: {
    phase: 2, range: [2.4, 40], arc: 1.4, aim: 1.05, weight: 1.8, cool: 12,
    w: (_b, s) => (s.dist > 9 ? 1.6 : 1),
    parts: [
      { clip: 'slash_low', at: 0.22, fade: 0.4, to: 0.72, speed: 0.4, stage: 'windup', track: 1.5, wings: 1, travel: 0 },
      { to: 0.97, speed: 0.9, stage: 'active', arm: RIME, track: 0, travel: 0, stoop: 0.14, snap: true, touch: { r: 4, power: 0.8, on: (b) => b.rimeLoose() } },
      { to: 1.12, speed: 0.9, travel: 0, on: (b) => b.rimeLoose() },      // (if the point never met the floor the crest still leaves)
      { to: 1.83, speed: 0.55, stage: 'recover', travel: 0 },
    ],
  },
};

/** The order she weighs them in. */
export const ORDER = ['sweep', 'cleave', 'lunge', 'spin', 'leap', 'stomp', 'gale', 'volley', 'descant', 'rime'] as const;
export const MOVES = Object.fromEntries(ORDER.map((name) => [name, { name, ...TABLE[name] }])) as Record<(typeof ORDER)[number], Move>;
