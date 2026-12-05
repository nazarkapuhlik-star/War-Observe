import { el, $, clamp } from './util';
import { flagUrl } from './data/flags';
import { country, type CountryData } from './data/world';

export type IconName =
  | 'crosshair' | 'flag' | 'users' | 'skull' | 'swords' | 'globe' | 'play' | 'pause' | 'fast' | 'slow'
  | 'zoom-in' | 'zoom-out' | 'arrow-left' | 'x' | 'map' | 'camera' | 'eye' | 'helmet' | 'volume' | 'target'
  | 'trophy' | 'clock' | 'warn' | 'list' | 'tower' | 'shell' | 'shield' | 'plane' | 'tank' | 'scope' | 'info';

const ICON_PATHS: Record<IconName, string> = {
  crosshair: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  flag: '<path d="M5 21V4h11l-1.5 4L16 12H5"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.3"/><path d="M16 14.2c2.7.4 5 2.7 5 5.8"/>',
  skull: '<path d="M12 3a8 8 0 0 0-8 8c0 2.8 1.4 5 3.5 6.3V21h9v-3.7C19.6 16 21 13.8 21 11a8 8 0 0 0-9-8z"/><circle cx="9" cy="11" r="1.3"/><circle cx="15" cy="11" r="1.3"/>',
  swords: '<path d="M4 4l10 10M4 4v4M4 4h4M20 4L10 14M20 4v4M20 4h-4"/><path d="M6 20l4-4M14 16l4 4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4" height="16" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" fill="currentColor" stroke="none"/>',
  fast: '<path d="M3 5l8 7-8 7zM12 5l8 7-8 7z" fill="currentColor" stroke="none"/>',
  slow: '<path d="M8 5l-6 7 6 7zM17 5l6 7-6 7z" fill="currentColor" stroke="none"/>',
  'zoom-in': '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6M10 7v6M7 10h6"/>',
  'zoom-out': '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6M7 10h6"/>',
  'arrow-left': '<path d="M20 12H4M10 6l-6 6 6 6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  camera: '<path d="M4 7h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="3.5"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  helmet: '<path d="M3 17a9 9 0 0 1 18 0"/><path d="M2 17h20v2H2zM8 8.5V5h8v3.5"/>',
  volume: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 21h8M10 21v-3h4v3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  warn: '<path d="M12 3L2 21h20z"/><path d="M12 10v5M12 18v.5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5"/>',
  tower: '<path d="M6 21l2-12h8l2 12M8 9V6M12 9V4M16 9V6"/><circle cx="12" cy="13" r="1.4"/>',
  shell: '<path d="M8 21l1-9a3 3 0 0 1 6 0l1 9z"/><path d="M9 16h6"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.5 8-8 9-4.5-1-8-4.5-8-9V6z"/>',
  plane: '<path d="M10 21l2-7 7 3 1-2-6-4 2-6-1.5-1L10 8 4 5l-1 2 5 4-3 6 2 1 4-4"/>',
  tank: '<rect x="3" y="12" width="16" height="6" rx="1"/><circle cx="7" cy="18" r="2"/><circle cx="15" cy="18" r="2"/><path d="M14 12V8h6M20 8h3"/>',
  scope: '<circle cx="12" cy="12" r="9"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
};

export function icon(name: IconName, size = 18, cls = ''): string {
  return `<svg class="icon ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[name] || ''}</svg>`;
}

export function flagImg(code: string, size = 22, cls = ''): string {
  return `<img class="flag ${cls}" src="${flagUrl(code)}" width="${Math.round(size * 1.5)}" height="${size}" alt="${code}" draggable="false"/>`;
}

export function countryTag(code: string, opts: { side?: 'A' | 'B'; size?: number } = {}): string {
  const c = country(code);
  const side = opts.side;
  const color = side === 'A' ? 'var(--blue)' : side === 'B' ? 'var(--red)' : 'var(--line)';
  return `<span class="ctag" style="--tagc:${color}">${flagImg(code, opts.size ?? 14)}<span>${c.name}</span></span>`;
}

// ------------------- TOASTS -------------------
let toastRoot: HTMLElement | null = null;
export function toast(html: string, kind: 'info' | 'battle' | 'alert' | 'success' = 'info', ms = 3600) {
  if (!toastRoot) {
    toastRoot = $('#toasts');
    if (!toastRoot) {
      toastRoot = el('div', 'toasts');
      toastRoot.id = 'toasts';
      document.body.appendChild(toastRoot);
    }
  }
  const t = el('div', `toast toast--${kind}`);
  t.innerHTML = html;
  toastRoot.prepend(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => {
    t.classList.remove('in');
    setTimeout(() => t.remove(), 400);
  }, ms);
}

// ------------------- MODAL -------------------
export function modal(title: string, body: HTMLElement, opts: { wide?: boolean; onClose?: () => void; footer?: HTMLElement } = {}): HTMLElement {
  const back = el('div', 'modal-back');
  const box = el('div', 'modal' + (opts.wide ? ' modal--wide' : ''));
  const head = el('div', 'modal__head');
  head.innerHTML = `<div class="modal__title">${title}</div>`;
  const close = el('button', 'iconbtn modal__close', icon('x', 20));
  head.appendChild(close);
  const content = el('div', 'modal__body');
  content.appendChild(body);
  box.appendChild(head);
  box.appendChild(content);
  if (opts.footer) box.appendChild(opts.footer);
  back.appendChild(box);
  document.body.appendChild(back);
  requestAnimationFrame(() => back.classList.add('in'));
  const shut = () => {
    back.classList.remove('in');
    setTimeout(() => back.remove(), 250);
    opts.onClose?.();
  };
  close.addEventListener('click', shut);
  back.addEventListener('click', (e) => {
    if (e.target === back) shut();
  });
  (back as any).close = shut;
  return back;
}

export function closeModal(m: HTMLElement) {
  (m as any).close?.();
}

// ------------------- COUNTRY CARD -------------------
export function countryCard(code: string): HTMLElement {
  const c = country(code);
  const div = el('div', 'ccard');
  const pop = c.pop >= 100 ? c.pop.toFixed(0) : c.pop.toFixed(1);
  div.innerHTML = `
    <div class="ccard__flag">${flagImg(code, 52)}</div>
    <div class="ccard__name">${c.name}</div>
    <div class="ccard__cap">${c.capital || ''}</div>
    <div class="ccard__grid">
      <div><span>Население</span><b>${pop} млн</b></div>
      <div><span>ВС (актив)</span><b>${c.army.toLocaleString('ru-RU')}</b></div>
      <div><span>Резерв</span><b>${c.reserves.toLocaleString('ru-RU')}</b></div>
      <div><span>ВВП / чел</span><b>$${c.gdp.toLocaleString('ru-RU')}</b></div>
    </div>`;
  return div;
}

// ------------------- SMALL HELPERS -------------------
export function bar(pct: number, color: string, cls = ''): string {
  return `<div class="bar ${cls}"><i style="width:${clamp(pct, 0, 100)}%;background:${color}"></i></div>`;
}

export function factionBadge(side: 'A' | 'B'): string {
  if (side === 'A') return `<span class="fbadge fbadge--a">АТЛАС</span>`;
  return `<span class="fbadge fbadge--b">МЕРИДИАН</span>`;
}

export function setText(elm: HTMLElement | null, text: string) {
  if (elm && elm.textContent !== text) elm.textContent = text;
}

export function initials(name: string): string {
  return name
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export function hexAlpha(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function countryOfSide(code: string, sides: [string, string]): 'A' | 'B' {
  return code === sides[0] ? 'A' : 'B';
}

export { country };
export type { CountryData };
