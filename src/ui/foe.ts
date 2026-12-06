// Whoever the fight is with, if they are someone whose name and health go up on the screen (ui/hud.ts draws it).
// A place sets this when its keeper stands up, and clears it when the keeper is gone.
export const FoeBar = { foe: null as { name: string; hp: number; hpMax: number } | null };
