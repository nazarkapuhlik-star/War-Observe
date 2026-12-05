// ---------- MATH / RNG / NOISE ----------
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number) => (v - a) / (b - a || 1);
export const smoothstep = (t: number) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
export const damp = (a: number, b: number, lambda: number, dt: number) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const TAU = Math.PI * 2;

export function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class RNG {
  private s: number;
  constructor(seed: number | string) {
    this.s = typeof seed === 'string' ? hashStr(seed) : seed >>> 0;
    if (this.s === 0) this.s = 0x9e3779b9;
  }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.min(arr.length - 1, Math.floor(this.next() * arr.length))];
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  gauss(mean = 0, dev = 1): number {
    let u = 0, v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return mean + dev * Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}

export function makeNoise(seed: number | string) {
  const rng = new RNG(seed);
  const perm = new Uint8Array(512);
  const p: number[] = [];
  for (let i = 0; i < 256; i++) p.push(i);
  rng.shuffle(p);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const grad = (h: number, x: number, y: number) => {
    const g = h & 7;
    const u = g < 4 ? x : y;
    const v = g < 4 ? y : x;
    return ((g & 1) ? -u : u) + ((g & 2) ? -2 * v : 2 * v);
  };
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const noise2 = (x: number, y: number): number => {
    const X = Math.floor(x) & 255, Y = Math.floor(y) & 255;
    x -= Math.floor(x);
    y -= Math.floor(y);
    const u = fade(x), v = fade(y);
    const aa = perm[perm[X] + Y], ab = perm[perm[X] + Y + 1];
    const ba = perm[perm[X + 1] + Y], bb = perm[perm[X + 1] + Y + 1];
    const r = lerp(
      lerp(grad(aa, x, y), grad(ba, x - 1, y), u),
      lerp(grad(ab, x, y - 1), grad(bb, x - 1, y - 1), u),
      v
    );
    return r * 0.5; // approx -1..1
  };
  const fbm = (x: number, y: number, oct = 4, lac = 2.03, gain = 0.5): number => {
    let amp = 0.5, freq = 1, sum = 0, norm = 0;
    for (let i = 0; i < oct; i++) {
      sum += amp * noise2(x * freq, y * freq);
      norm += amp;
      amp *= gain;
      freq *= lac;
    }
    return sum / norm;
  };
  return { noise2, fbm };
}

// ---------- FORMAT ----------
const nf = new Intl.NumberFormat('ru-RU');
export const fmt = (n: number) => nf.format(Math.round(n));
export function fmtShort(n: number): string {
  n = Math.round(n);
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2).replace('.', ',') + ' млн';
  if (Math.abs(n) >= 10_000) return (n / 1000).toFixed(1).replace('.', ',') + ' тыс';
  return nf.format(n);
}
export const pad2 = (n: number) => (n < 10 ? '0' : '') + n;
export function fmtClock(hours: number): string {
  const day = Math.floor(hours / 24) + 1;
  const h = Math.floor(hours % 24);
  const m = Math.floor((hours * 60) % 60);
  return `ДЕНЬ ${day} · ${pad2(h)}:${pad2(m)}`;
}
export function fmtHour(hours: number): string {
  return `${pad2(Math.floor(hours % 24))}:${pad2(Math.floor((hours * 60) % 60))}`;
}
export function fmtDate(hours: number, startISO: string): string {
  const d = new Date(startISO);
  d.setUTCHours(d.getUTCHours() + Math.floor(hours));
  const months = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  return `${pad2(d.getUTCDate())} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
export function fmtPct(v: number): string {
  return Math.round(v * 100) + '%';
}
export function signed(n: number): string {
  const v = Math.round(n);
  return (v > 0 ? '+' : '') + fmt(v);
}

// ---------- DOM ----------
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}
export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T | null =>
  root.querySelector(sel) as T | null;
export const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] =>
  Array.from(root.querySelectorAll(sel)) as T[];

export function clampEl(e: HTMLElement) {
  return e;
}

// ---------- NAMES ----------
const RANKS_A = ['мл. сержант', 'сержант', 'ст. сержант', 'прапорщик', 'лейтенант', 'ст. лейтенант', 'капитан', 'майор', 'подполковник', 'полковник', 'рядовой', 'ефрейтор'];
const RANKS_B = ['капрал', 'сержант', 'штаб-сержант', 'второй лейтенант', 'первый лейтенант', 'капитан', 'майор', 'подполковник', 'полковник', 'рядовой', 'специалист'];
const FIRST_A = ['Алексей', 'Дмитрий', 'Иван', 'Сергей', 'Максим', 'Андрей', 'Николай', 'Артём', 'Павел', 'Роман', 'Егор', 'Тимур', 'Виктор', 'Глеб', 'Олег', 'Кирилл', 'Даниил', 'Марк', 'Богдан', 'Юрий'];
const LAST_A = ['Волков', 'Соколов', 'Морозов', 'Лебедев', 'Кузнецов', 'Орлов', 'Зайцев', 'Тихонов', 'Ермаков', 'Громов', 'Белов', 'Ковалёв', 'Панов', 'Руднев', 'Мельник', 'Шевчук', 'Литвин', 'Бондарь', 'Кравченко', 'Гончар'];
const FIRST_B = ['Джеймс', 'Каyle', 'Мартин', 'Томас', 'Дэниел', 'Лукас', 'Генри', 'Оуэн', 'Нейтан', 'Райан', 'Джек', 'Мэтью', 'Пол', 'Шон', 'Колин', 'Эдвард', 'Финн', 'Адам', 'Виктор', 'Лео', 'Марк', 'Саймон', 'Джордж', 'Эндрю'];
const LAST_B = ['Смит', 'Джонсон', 'Браун', 'Тейлор', 'Уилсон', 'Дэвис', 'Кларк', 'Харрис', 'Митчелл', 'Картер', 'Беннет', 'Хьюз', 'Райт', 'Тёрнер', 'Морган', 'Фостер', 'Рид', 'Купер', 'Блэк', 'Уорд', 'Грант', 'Холл', 'Форбс', 'Уоллес'];
const CALLSIGNS = ['Сокол', 'Барс', 'Шмель', 'Тайфун', 'Кедр', 'Гром', 'Искра', 'Феникс', 'Ворон', 'Скала', 'Волна', 'Дым', 'Кобальт', 'Скат', 'Пилот', 'Маяк', 'Клинок', 'Кабан', 'Сойка', 'Кремень'];
const CALLSIGNS_B = ['Хаунд', 'Вайпер', 'Рейвен', 'Гост', 'Хаммер', 'Спектр', 'Боунс', 'Флэш', 'Койот', 'Дизель', 'Тауэр', 'Эхо', 'Стоун', 'Спарк', 'Рипер', 'Блэйз', 'Номад', 'Кэп', 'Скаут', 'Флинт'];

export interface PersonName {
  full: string;
  short: string;
  rank: string;
  callsign: string;
}

export function makePersonName(rng: RNG, side: 'A' | 'B'): PersonName {
  if (side === 'A') {
    const f = rng.pick(FIRST_A), l = rng.pick(LAST_A), r = rng.pick(RANKS_A), c = rng.pick(CALLSIGNS);
    return { full: `${f} ${l}`, short: f, rank: r, callsign: c };
  }
  const f = rng.pick(FIRST_B), l = rng.pick(LAST_B), r = rng.pick(RANKS_B), c = rng.pick(CALLSIGNS_B);
  return { full: `${f} ${l}`, short: f, rank: r, callsign: c };
}

export function roman(n: number): string {
  const map: [number, string][] = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let out = '';
  for (const [v, s] of map) while (n >= v) { out += s; n -= v; }
  return out;
}

export function uid(prefix: string): string {
  return prefix + '_' + Math.random().toString(36).slice(2, 8);
}

export function weightedPick<T>(rng: RNG, items: T[], weight: (t: T) => number): T {
  let total = 0;
  for (const it of items) total += Math.max(0, weight(it));
  let r = rng.next() * total;
  for (const it of items) {
    r -= Math.max(0, weight(it));
    if (r <= 0) return it;
  }
  return items[items.length - 1];
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}
export function mixHex(a: string, b: string, t: number): string {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(lerp(A[0], B[0], t), lerp(A[1], B[1], t), lerp(A[2], B[2], t));
}
