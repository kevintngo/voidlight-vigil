// The interface's pictures (painted icons, the places' key art, the heroes' portraits: public/assets/ui) and the few
// glyphs it draws itself.
import type { Harm } from '../foes/foes';

const BASE = import.meta.env.BASE_URL + 'assets/ui/';

/** A spell's icon (or 'attack', 'jump'): the small one for slots and cards, the large one for the preview. */
export const iconUrl = (id: string, large = false): string => `${BASE}ic-${id}${large ? '-lg' : ''}.webp`;
export const levelArt = (id: string): string => `${BASE}level-${id}.jpg`;
export const heroArt = (id: string): string => `${BASE}hero-${id}.webp`;

const glyph = (body: string): string => `<svg class="glyph" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;

/** Line glyphs in a 16-unit box, stroked in the colour of the text around them. */
export const GLYPH = {
  /** two spells changing places */
  loadout: glyph('<path d="M2.5 5.2h10M9.8 2.5l2.7 2.7-2.7 2.7M13.5 10.8h-10M6.2 8.1l-2.7 2.7 2.7 2.7"/>'),
  menu: glyph('<path d="M5.6 3.2v9.6M10.4 3.2v9.6"/>'),
  clock: glyph('<circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.2 1.5"/>'),
};

/** What a spell harms with: its name on the panel, its mark and its colour. */
export const HARMS: Record<Harm, { name: string; hue: string; glyph: string }> = {
  steel: { name: 'Steel', hue: '#c5cedd', glyph: glyph('<path d="M2.8 13.2L12 4M9.6 2.8h3.6v3.6M4.2 9.4l2.4 2.4"/>') },
  fire: { name: 'Fire', hue: '#ff8a3c', glyph: glyph('<path d="M8.3 1.8c.4 2.6 3.7 4 3.7 7.6a4 4 0 0 1-8 0c0-1.9 1.3-2.6 1.7-4.4.9.5 1.4 1.2 1.6 2.2.7-1.5 1.2-3.2 1-5.4z"/>') },
  void: { name: 'Void', hue: '#a47bff', glyph: glyph('<circle cx="8" cy="8" r="2.6"/><ellipse cx="8" cy="8" rx="6.6" ry="2.5" transform="rotate(-24 8 8)"/>') },
  frost: { name: 'Frost', hue: '#8fe3ff', glyph: glyph('<path d="M8 1.8v12.4M2.6 4.9l10.8 6.2M13.4 4.9L2.6 11.1M6.4 2.8L8 4.4l1.6-1.6M6.4 13.2L8 11.6l1.6 1.6"/>') },
  force: { name: 'Force', hue: '#6fe8c8', glyph: glyph('<path d="M8 1.8l5.4 3.1v6.2L8 14.2l-5.4-3.1V4.9zM8 5.2l2.4 1.4v2.8L8 10.8 5.6 9.4V6.6z"/>') },
  shock: { name: 'Shock', hue: '#7fd0ff', glyph: glyph('<path d="M9.4 1.6L3.8 9h3.6l-1 5.4L12.2 7H8.6z"/>') },
};
