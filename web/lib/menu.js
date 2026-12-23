// Menu do botão direito: [{ label, icon, onclick, danger, disabled }].
import { h, icon } from './dom.js';

let close = null;
export function openMenu(x, y, entries, origin) {
  close?.();
  const items = entries.filter(Boolean).map((e) => h('button', {
    class: 'menu-item' + (e.danger ? ' menu-danger' : ''), type: 'button', role: 'menuitem', tabindex: '-1', disabled: !!e.disabled, title: e.why || null,
    onclick: () => { close(); e.onclick(); },
  }, icon(e.icon), e.label));
  const el = h('div', { class: 'menu', role: 'menu' }, items);
  document.body.append(el);
  const r = el.getBoundingClientRect();
  el.style.setProperty('left', Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px');
  el.style.setProperty('top', Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px');
  const away = (e) => { if (!el.contains(e.target)) close(); };
  const keys = (e) => {
    const on = items.filter((i) => !i.disabled);
    const at = on.indexOf(document.activeElement);
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); } else if (e.key === 'ArrowDown') { e.preventDefault(); on[(at + 1) % on.length]?.focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); on[(at - 1 + on.length) % on.length]?.focus(); }
    e.stopPropagation();
  };
  close = () => {
    close = null;
    el.remove();
    document.removeEventListener('pointerdown', away, true);
    window.removeEventListener('blur', shut);
    window.removeEventListener('scroll', shut, true);
    if (origin?.isConnected) origin.focus({ preventScroll: true });
  };
  const shut = () => close?.();
  el.addEventListener('keydown', keys);
  document.addEventListener('pointerdown', away, true);
  window.addEventListener('blur', shut);
  window.addEventListener('scroll', shut, true);
  items.find((i) => !i.disabled)?.focus();
}
