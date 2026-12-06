// What the game finds itself running on. A phone or a tablet (no hover, a finger for a pointer) is given a lighter game
// than a desk is: only the place that was picked is fetched, from the half-size set tools/lite.mjs makes; fewer lights
// cast shadows; and the picture is drawn smaller. A desk gets none of this and is as it was.
//   ?lite=1 asks for the lighter game anywhere (to look at it on a desk), ?lite=0 refuses it on a phone.
const ask = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lite');

/** held in the hand: no hover, a finger for a pointer */
export const HAND = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;
/** the lighter game */
export const LITE = ask === null ? HAND : ask !== '0';
/** what a link to another place or hero carries along, so that what was asked for here is asked for there */
export const LITE_ASK = ask === null ? '' : `&lite=${ask === '0' ? 0 : 1}`;

/**
 * Fetch `file` of assets/`dir` with `load`: from the lighter set (assets/`dir`-lite) where the lighter game is on, and
 * whole where that set does not have it (something made since tools/lite.mjs was last run must not keep a phone out).
 */
export function fetchAsset<T>(dir: string, file: string, load: (url: string) => Promise<T>): Promise<T> {
  const base = import.meta.env.BASE_URL + 'assets/' + dir, whole = `${base}/${file}`;
  return LITE ? load(`${base}-lite/${file}`).catch(() => load(whole)) : load(whole);
}
