// The pause menu: the short list of ways on from here. Esc opens it and Esc closes it.
import { Sound } from '../audio/sound';
import { el, key } from './dom';
import { makeVeil, type Panel, type PanelHost } from './panel';

export function makePauseMenu(host: PanelHost): Panel {
  const rows: Array<{ root: HTMLElement; act: () => void }> = [];
  let at = 0;
  const list = el('ul');
  const mark = (i: number): void => { rows[at].root.classList.remove('on'); at = i; rows[at].root.classList.add('on'); };
  const row = (label: string, hint: Node | string, act: () => void): void => {
    const i = rows.length, root = el('button', 'row', label, el('small', '', hint));
    root.addEventListener('pointerenter', () => { if (i !== at) { mark(i); Sound.play('ui_hover', 0.5); } });
    root.addEventListener('click', () => { Sound.play('ui_pick', 1); act(); });
    rows.push({ root, act });
    list.append(el('li', '', root));
  };
  row('Resume', key('Esc'), () => host.open('play'));
  if (!host.souls) row('Loadout', key('Tab'), () => host.open('loadout'));
  list.append(el('li', 'gap stitch'));
  row('Start again', '', () => host.go('again'));
  row('Title', '', () => host.go('title'));

  const panel = el('section', 'plate pause',
    el('h2', '', 'Paused'),
    el('div', 'who cap', el('b', '', host.hero.kind.name), ' · ', host.level.name),
    el('div', 'stitch'), list);
  const veil = makeVeil(host, 'center', panel);

  return {
    show(on) { veil.classList.toggle('on', on); if (on) mark(0); },
    key(e) {
      const step = e.code === 'ArrowUp' || e.code === 'KeyW' ? -1 : e.code === 'ArrowDown' || e.code === 'KeyS' ? 1 : 0;
      if (step) { mark((at + step + rows.length) % rows.length); Sound.play('ui_hover', 0.5); return true; }
      if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') { if (!e.repeat) { Sound.play('ui_pick', 1); rows[at].act(); } return true; }
      return false;
    },
  };
}
