// The interface is built by hand out of DOM: these are the few helpers that keeps short.

/** An element with a class and children. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: Array<Node | string>): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (kids.length) e.append(...kids);
  return e;
}

/** Markup as nodes: for the small fixed pieces (an inline SVG, a row of keys) that read better written out. */
export function html(markup: string): DocumentFragment {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content;
}

/** A key cap. */
export function key(label: string): HTMLElement { return el('kbd', '', label); }

/** The outline of a slot, in the 100-unit box its SVG overlays are drawn in; `out` pushes it outward. */
export function gemPath(out = 0, fromTop = false): string {
  const a = -out, b = 100 + out, c = 15 - out * 0.41, d = 85 + out * 0.41;
  const body = `H${d}L${b} ${c}V${d}L${d} ${b}H${c}L${a} ${d}V${c}L${c} ${a}`;
  return fromTop ? `M50 ${a}${body}Z` : `M${c} ${a}${body}Z`;
}

/** Leave the level for another page of the game: the picture goes dark first. */
export function leaveTo(url: string): void {
  const d = el('div', 'leave');
  document.body.append(d);
  requestAnimationFrame(() => d.classList.add('on'));
  setTimeout(() => location.assign(url), 240);
}
