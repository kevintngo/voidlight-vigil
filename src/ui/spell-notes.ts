// What the bar says about the two things the hero can always do.
/** The two things the hero can always do, for the fixed slots at the end of the bar. */
export const FIXED = {
  attack: { id: 'attack', name: 'Great Sword', blurb: 'Both hands on the hilt: a cut down, a cut back across, then the whole weight of it round and wide. Out of a jump, one blow brought down with the fall.', keys: ['LMB', 'J'] },
  jump: { id: 'jump', name: 'Jump', blurb: 'Off the ground and over what is swung at your feet. Let go early for a short hop; strike in the air to come down blade first.', keys: ['Space'] },
} as const;
