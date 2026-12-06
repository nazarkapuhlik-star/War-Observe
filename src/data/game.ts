import { RNG, clamp, lerp, weightedPick } from '../util';
import { COUNTRY_BY_CODE, country } from './world';
import {
  Scenario, ScenarioCity, ScenarioFaction, SCENARIOS, scenarioById, Era,
  ERA_PALETTE, battlefieldWidth, battleDisplayCount,
} from './scenarios';

export type Side = 'A' | 'B';
export type FrontStatus = 'stable' | 'advancing' | 'retreating' | 'critical';

export interface Faction {
  id: string; // e.g. COA
  name: string; // Коалиция «Атлас»
  short: string; // «Атлас»
  color: string; // side A color
  colorB: string; // side B color
  countries: string[]; // country codes (players of this faction)
  align: 'blue' | 'red';
  emblem: string; // simple icon letter
}

export interface FrontSegment {
  id: string;
  a: [number, number];
  b: [number, number];
  owner: Side;
  // per side personnel committed to this sector (game numbers)
  forces: { A: number; B: number };
  losses: { A: number; B: number };
  status: FrontStatus;
  push: number; // -1..1 how strongly side A advances along this segment
  active: boolean;
  battleId?: string;
}

export interface Front {
  id: string;
  name: string;
  countries: [string, string]; // attackers, defenders
  factionA: string;
  factionB: string;
  segments: FrontSegment[];
  anchorA: [number, number]; // map percent coords of first control point
  anchorB: [number, number];
  personnel: { A: number; B: number };
  intensity: number; // 0..1
  startedHours: number;
  fronts: string[]; // names of the directions (sectors) for display
  frontLine: string; // geographic description e.g. "Северный сектор"
  namegen: [string, string];
}

export interface Battle {
  id: string;
  name: string;
  frontId: string;
  frontName: string;
  sectorName: string;
  attackers: string; // ISO
  defenders: string; // ISO
  attackerSide: Side;
  forces: { A: number; B: number };
  expectedLoss: { A: number; B: number };
  outcome: BattleOutcome;
  location: [number, number]; // lon/lat
  seed: number;
  startedHours: number;
  status: 'pending' | 'resolving' | 'resolved';
  result?: BattleResult;
  isPlayer?: boolean;
  /* ----- v2 battle presentation ----- */
  era?: Era;
  displayCount?: number;
  fieldWidth?: number;
  terrainKind?: 'open' | 'forest' | 'urban' | 'steppe' | 'mountains' | 'marsh' | 'hills' | 'bocage' | 'river';
}

export interface BattleOutcome {
  winProbA: number; // probability that side A wins
  expectedLossA: number; // 0..1 fraction
  expectedLossB: number;
  durationHours: number;
  decisive: boolean;
}

export interface BattleResult {
  winner: Side;
  lossA: number;
  lossB: number;
  durationHours: number;
  resolvedHours: number;
  mvpName: string;
  playerKills?: number;
  playerName?: string;
}

export interface CityState {
  id: string;
  name: string;
  at: [number, number];
  level: 1 | 2 | 3;
  owner: Side;
  /** 0..1 share controlled by side A (front line can pass through a city) */
  control: number;
}

export interface RailLine {
  a: [number, number];
  b: [number, number];
  from: string;
  to: string;
  /** 0..1 — how much is under side A control */
  control: number;
}

export interface Division {
  id: string;
  name: string;
  side: Side;
  country: string;
  /** map position (% coords) */
  x: number;
  y: number;
  strength: number;
  maxStrength: number;
  frontId: string;
  type: 'infantry' | 'armor' | 'motorized' | 'artillery';
  /** interpolation target for movement drawing */
  tx: number;
  ty: number;
}

export interface GameState {
  seed: number;
  hours: number; // elapsed game hours
  factions: Faction[];
  fronts: Front[];
  battles: Battle[];
  selectedFrontId?: string;
  selectedBattleId?: string;
  paused: boolean;
  speed: number; // 0.25, 1, 2, 4
  news: NewsItem[];
  totalLosses: { A: number; B: number };
  casualtiesByCode: Record<string, number>;
  day: number;
  scored: { A: number; B: number };
  /* ----- v2 ----- */
  scenarioId: string;
  scenarioName: string;
  scenarioYear: number;
  era: Era;
  cities: CityState[];
  rail: RailLine[];
  divisions: Division[];
  /** world war not started yet — the player picks the aggressor */
  peaceful: boolean;
  maxPerSide: number;
  battleScale: number;
  /** ISO date the scenario starts on (for the HUD clock) */
  startDate: string;
}

export interface NewsItem {
  id: string;
  hours: number;
  text: string;
  kind: 'info' | 'battle' | 'advance' | 'alert' | 'result';
  frontId?: string;
  battleId?: string;
}

let idCounter = 0;
const nid = (p: string) => `${p}${(++idCounter).toString(36)}${Math.floor(Math.random() * 999).toString(36)}`;

/* ---------------------- THE CONFLICT ---------------------- */
// A fictional conflict between two coalitions over the "Meridian corridor".
export const FACTION_BLUE: Faction = {
  id: 'ATL',
  name: 'Коалиция «Атлас»',
  short: 'Атлас',
  color: '#46b8ff',
  colorB: '#1d6fa8',
  countries: ['DE', 'FR', 'GB', 'PL', 'NL', 'BE', 'CZ', 'RO', 'US', 'CA', 'LT', 'LV', 'EE', 'SE', 'FI', 'DK'],
  align: 'blue',
  emblem: 'A',
};
export const FACTION_RED: Faction = {
  id: 'MER',
  name: 'Союз «Меридиан»',
  short: 'Меридиан',
  color: '#ff5a5a',
  colorB: '#a32222',
  countries: ['RU', 'BY', 'KZ', 'AM', 'IR', 'KP', 'CN', 'SY', 'VE', 'CU'],
  align: 'red',
  emblem: 'M',
};

export const FACTION_BLUE_ID = FACTION_BLUE.id;
export const FACTION_RED_ID = FACTION_RED.id;

export function sideColor(side: Side): string {
  return side === 'A' ? FACTION_BLUE.color : FACTION_RED.color;
}

/* ---------------------- GEOGRAPHY ---------------------- */
// Geo coordinate helpers
export function geoToPct(lat: number, lon: number): [number, number] {
  const x = ((lon + 180) / 360) * 100;
  const y = ((90 - lat) / 180) * 100;
  return [x, y];
}
export function pctToGeo(x: number, y: number): [number, number] {
  const lon = (x / 100) * 360 - 180;
  const lat = 90 - (y / 100) * 180;
  return [lon, lat];
}

// Fronts: each front is defined near a border area of real countries.
interface FrontDef {
  id: string;
  name: string;
  area: string;
  sides: [string, string]; // [A, B] countries
  lines: [number, number][]; // geo path, left->right-ish (side A left, B right)
  battles: { name: string; at: [number, number]; w?: number }[];
}

export const FRONT_DEFS: FrontDef[] = [
  {
    id: 'east',
    name: 'Восточный фронт',
    area: 'Восточная Европа',
    sides: ['UA', 'RU'],
    lines: [
      [51.6, 31.0], [51.3, 32.5], [50.9, 34.3], [50.4, 36.0], [49.6, 37.4], [48.9, 38.4], [48.2, 39.3], [47.6, 39.8],
    ],
    battles: [
      { name: 'Купянск', at: [49.7, 37.6], w: 1.2 },
      { name: 'Лиман', at: [49.0, 37.8], w: 0.9 },
      { name: 'Бахмут', at: [48.6, 38.0], w: 1.4 },
      { name: 'Авдеевка', at: [48.1, 37.8], w: 1.1 },
      { name: 'Угледар', at: [47.8, 37.3], w: 0.8 },
      { name: 'Запорожье', at: [47.5, 35.8], w: 1.0 },
      { name: 'Херсон', at: [46.9, 33.4], w: 0.9 },
      { name: 'Харьков', at: [50.1, 36.4], w: 1.2 },
      { name: 'Соледар', at: [48.8, 38.1], w: 0.7 },
    ],
  },
  {
    id: 'baltic',
    name: 'Балтийский фронт',
    area: 'Прибалтика',
    sides: ['PL', 'BY'],
    lines: [
      [54.4, 22.7], [54.6, 24.1], [55.0, 25.4], [55.4, 26.6], [55.9, 27.7], [56.3, 28.4],
    ],
    battles: [
      { name: 'Сувалки', at: [54.1, 22.9], w: 1.2 },
      { name: 'Гродно', at: [53.7, 23.8], w: 1.0 },
      { name: 'Вильнюс', at: [54.7, 25.3], w: 1.3 },
      { name: 'Даугавпилс', at: [55.9, 26.5], w: 0.9 },
      { name: 'Полоцк', at: [55.5, 28.8], w: 0.7 },
    ],
  },
  {
    id: 'black',
    name: 'Черноморский фронт',
    area: 'Северное Причерноморье',
    sides: ['RO', 'MD'],
    lines: [
      [46.8, 29.4], [46.4, 30.2], [45.9, 30.6], [45.4, 30.9], [44.9, 31.1],
    ],
    battles: [
      { name: 'Одесса', at: [46.5, 30.7], w: 1.4 },
      { name: 'Измаил', at: [45.35, 28.84], w: 0.8 },
      { name: 'Тирасполь', at: [46.84, 29.63], w: 0.7 },
      { name: 'Николаев', at: [46.97, 31.99], w: 0.9 },
    ],
  },
  {
    id: 'caucasus',
    name: 'Кавказский фронт',
    area: 'Большой Кавказ',
    sides: ['GE', 'AZ'],
    lines: [
      [42.1, 43.4], [41.8, 44.6], [41.4, 45.6], [41.0, 46.6], [40.7, 47.4],
    ],
    battles: [
      { name: 'Гори', at: [41.98, 44.11], w: 1.0 },
      { name: 'Тбилиси', at: [41.7, 44.8], w: 1.3 },
      { name: 'Гянджа', at: [40.68, 46.36], w: 0.9 },
      { name: 'Баку', at: [40.4, 49.87], w: 1.1 },
    ],
  },
  {
    id: 'anatolia',
    name: 'Анатолийский фронт',
    area: 'Закавказье — Анатолия',
    sides: ['TR', 'AM'],
    lines: [
      [40.2, 42.6], [40.0, 43.4], [39.7, 44.2], [39.4, 44.9], [39.0, 45.6],
    ],
    battles: [
      { name: 'Карс', at: [40.6, 43.1], w: 1.0 },
      { name: 'Ереван', at: [40.2, 44.5], w: 1.2 },
      { name: 'Ван', at: [38.5, 43.4], w: 0.8 },
    ],
  },
  {
    id: 'levant',
    name: 'Левантский фронт',
    area: 'Восточное Средиземноморье',
    sides: ['IL', 'SY'],
    lines: [
      [33.4, 35.6], [33.2, 36.2], [32.9, 36.8], [32.6, 37.3],
    ],
    battles: [
      { name: 'Дамаск', at: [33.5, 36.3], w: 1.3 },
      { name: 'Кунейтра', at: [33.13, 35.82], w: 0.9 },
      { name: 'Хомс', at: [34.73, 36.72], w: 0.8 },
    ],
  },
  {
    id: 'meso',
    name: 'Месопотамский фронт',
    area: 'Двуречье',
    sides: ['SA', 'IR'],
    lines: [
      [30.0, 47.9], [30.6, 48.2], [31.2, 48.3], [31.8, 48.4], [32.4, 48.5],
    ],
    battles: [
      { name: 'Басра', at: [30.5, 47.8], w: 1.2 },
      { name: 'Багdad', at: [33.3, 44.4], w: 0.7 },
      { name: 'Эль-Кувейт', at: [29.4, 48.0], w: 0.9 },
    ],
  },
  {
    id: 'asia',
    name: 'Азиатский фронт',
    area: 'Гималаи',
    sides: ['IN', 'PK'],
    lines: [
      [34.4, 75.0], [33.6, 75.4], [32.8, 75.6], [31.9, 75.3], [31.0, 74.8], [30.0, 74.2],
    ],
    battles: [
      { name: 'Кашмир', at: [34.1, 74.8], w: 1.3 },
      { name: 'Лахор', at: [31.55, 74.34], w: 1.1 },
      { name: 'Амритсар', at: [31.63, 74.87], w: 0.9 },
    ],
  },
  {
    id: 'korea',
    name: 'Корейский фронт',
    area: 'Корейский полуостров',
    sides: ['KR', 'KP'],
    lines: [
      [38.3, 126.6], [38.2, 127.0], [38.1, 127.4], [38.0, 127.8], [37.9, 128.2],
    ],
    battles: [
      { name: 'Кэсон', at: [37.97, 126.55], w: 1.1 },
      { name: 'Сеул', at: [37.57, 126.98], w: 1.5 },
      { name: 'Вонсан', at: [39.15, 127.44], w: 0.8 },
    ],
  },
  {
    id: 'taiwan',
    name: 'Тайваньский фронт',
    area: 'Тайваньский пролив',
    sides: ['JP', 'CN'],
    lines: [
      [26.4, 122.0], [25.8, 122.6], [25.2, 123.2], [24.6, 123.9],
    ],
    battles: [
      { name: 'Тайбэй', at: [25.03, 121.57], w: 1.5 },
      { name: 'Килунг', at: [25.13, 121.74], w: 0.9 },
      { name: 'Окинава', at: [26.33, 127.8], w: 0.7 },
    ],
  },
  {
    id: 'horn',
    name: 'Африканский фронт',
    area: 'Африканский Рог',
    sides: ['ET', 'ER'],
    lines: [
      [15.2, 37.6], [14.9, 38.3], [14.5, 39.0], [14.0, 39.7], [13.5, 40.4],
    ],
    battles: [
      { name: 'Асмара', at: [15.34, 38.93], w: 1.2 },
      { name: 'Батия', at: [13.9, 39.6], w: 0.8 },
      { name: 'Джибути', at: [11.6, 43.15], w: 0.7 },
    ],
  },
  {
    id: 'sahel',
    name: 'Сахельский фронт',
    area: 'Северная Африка',
    sides: ['DZ', 'LY'],
    lines: [
      [30.5, 8.4], [30.9, 9.3], [31.3, 10.2], [31.6, 11.2], [31.9, 12.2],
    ],
    battles: [
      { name: 'Гадамес', at: [30.13, 9.5], w: 0.9 },
      { name: 'Триполи', at: [32.89, 13.19], w: 1.1 },
      { name: 'Себха', at: [27.04, 14.43], w: 0.7 },
    ],
  },
];

/* ---------------------- INITIALIZATION ---------------------- */

/** Resolve scenario fronts; the fictional one reuses the classic FRONT_DEFS. */
function scenarioFronts(sc: Scenario): ScenarioFrontLike[] {
  if (sc.fronts.length) return sc.fronts;
  // "meridian" — map the original FRONT_DEFS into scenario shape
  return FRONT_DEFS.map((d) => ({
    id: d.id,
    name: d.name,
    area: d.area,
    sides: d.sides,
    lines: d.lines,
    battles: d.battles,
  }));
}

interface ScenarioFrontLike {
  id: string;
  name: string;
  area: string;
  sides: [string, string];
  lines: [number, number][];
  battles: { name: string; at: [number, number]; w?: number }[];
}

export function createInitialState(seed = 2027, scenarioId = 'meridian'): GameState {
  const sc = scenarioById(scenarioId);
  const rng = new RNG(seed ^ (sc.year * 31));
  const hours = 0;
  const fronts: Front[] = [];
  const battles: Battle[] = [];
  const defs = scenarioFronts(sc);

  const factions: Faction[] = [
    {
      ...FACTION_BLUE,
      name: sc.factions.A.name,
      short: sc.factions.A.short,
      countries: sc.factions.A.countries,
      color: sc.factions.A.color,
    },
    {
      ...FACTION_RED,
      name: sc.factions.B.name,
      short: sc.factions.B.short,
      countries: sc.factions.B.countries,
      color: sc.factions.B.color,
    },
  ];

  for (const def of defs) {
    const a = geoToPct(...def.lines[0]);
    const b = geoToPct(...def.lines[def.lines.length - 1]);
    const segments: FrontSegment[] = [];
    const N = 26;
    for (let i = 0; i < N; i++) {
      const u0 = i / N, u1 = (i + 1) / N;
      const p0 = sampleLine(def.lines, u0);
      const p1 = sampleLine(def.lines, u1);
      segments.push({
        id: `${def.id}_s${i}`,
        a: geoToPct(...p0),
        b: geoToPct(...p1),
        owner: rng.next() < 0.5 ? 'A' : 'B',
        forces: {
          A: Math.round(rng.range(900, 2600)),
          B: Math.round(rng.range(900, 2600)),
        },
        losses: { A: 0, B: 0 },
        status: rng.next() < 0.25 ? 'advancing' : rng.next() < 0.25 ? 'critical' : 'stable',
        push: rng.range(-0.2, 0.2),
        // peaceful start: nobody is fighting yet
        active: sc.peaceful ? false : rng.next() < 0.55,
      });
    }
    const totalA = segments.reduce((s2, x) => s2 + x.forces.A, 0);
    const totalB = segments.reduce((s2, x) => s2 + x.forces.B, 0);
    const f: Front = {
      id: def.id,
      name: def.name,
      countries: def.sides as [string, string],
      factionA: FACTION_BLUE.id,
      factionB: FACTION_RED.id,
      segments,
      anchorA: a,
      anchorB: b,
      personnel: { A: Math.round(totalA * 2.4), B: Math.round(totalB * 2.4) },
      intensity: sc.peaceful ? 0.05 : rng.range(0.3, 0.9),
      startedHours: 0,
      fronts: def.battles.map((bd) => bd.name),
      frontLine: def.area,
      namegen: [def.battles[0]?.name || def.area, def.battles[1]?.name || def.area],
    };
    fronts.push(f);

    if (sc.peaceful) continue; // no battles until the player starts the war

    const count = rng.int(1, 2);
    const picked = rng.shuffle([...def.battles]).slice(0, count);
    for (const bd of picked) {
      const forces = {
        A: Math.round(rng.range(9000, 28000) * (bd.w ?? 1)),
        B: Math.round(rng.range(9000, 28000) * (bd.w ?? 1)),
      };
      const attackerIsA = rng.next() < 0.5;
      const attacker = attackerIsA ? def.sides[0] : def.sides[1];
      const defender = attackerIsA ? def.sides[1] : def.sides[0];
      const outcome = computeOutcomeCharacter(forces, rng);
      battles.push({
        id: nid('b'),
        name: `${def.name.split(' ')[0]} · ${bd.name}`,
        frontId: def.id,
        frontName: def.name,
        sectorName: def.area,
        attackers: attacker,
        defenders: defender,
        attackerSide: attackerIsA ? 'A' : 'B',
        forces,
        expectedLoss: {
          A: Math.round(forces.A * outcome.expectedLossA),
          B: Math.round(forces.B * outcome.expectedLossB),
        },
        outcome,
        location: bd.at,
        seed: Math.floor(rng.next() * 1e9),
        startedHours: -rng.range(2, 20),
        status: 'pending',
        ...battlePresentation(sc, forces),
      });
    }
  }

  /* ---------- cities ---------- */
  const cities: CityState[] = sc.cities.map((c, i) => {
    // a city sits on one side of the front line depending on the nearest sector push
    const control = 0.5 + rng.range(-0.35, 0.35);
    return {
      id: `c${i}`,
      name: c.name,
      at: c.at,
      level: (c.level ?? 2) as 1 | 2 | 3,
      owner: control > 0.5 ? 'A' : 'B',
      control: clamp(control, 0, 1),
    };
  });

  /* ---------- railways ---------- */
  const rail: RailLine[] = (sc.rail || [])
    .map(([i, j]) => {
      const from = cities[i], to = cities[j];
      if (!from || !to) return null;
      return {
        from: from.name,
        to: to.name,
        a: from.at,
        b: to.at,
        control: clamp((from.control + to.control) / 2, 0, 1),
      };
    })
    .filter(Boolean) as RailLine[];

  /* ---------- divisions on the map ---------- */
  const divisions: Division[] = [];
  const types: Division['type'][] = ['infantry', 'infantry', 'infantry', 'armor', 'motorized', 'artillery'];
  for (const f of fronts) {
    const nDiv = sc.peaceful ? 2 : 3;
    for (let k = 0; k < nDiv; k++) {
      for (const side of ['A', 'B'] as Side[]) {
        const seg = f.segments[Math.floor(rng.next() * f.segments.length)];
        const off = (side === 'A' ? -1 : 1) * rng.range(1.4, 3.2);
        const dx = seg.b[0] - seg.a[0], dy = seg.b[1] - seg.a[1];
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const cx = (seg.a[0] + seg.b[0]) / 2 + nx * off + rng.range(-0.4, 0.4);
        const cy = (seg.a[1] + seg.b[1]) / 2 + ny * off + rng.range(-0.4, 0.4);
        const type = rng.pick(types);
        const strength = Math.round(rng.range(6000, 18000) * (type === 'armor' ? 1.2 : type === 'artillery' ? 0.5 : 1));
        const country = side === 'A' ? factions[0].countries[0] : factions[1].countries[0];
        divisions.push({
          id: nid('d'),
          name: `${side === 'A' ? 'A' : 'B'}-${divisions.length + 1}`,
          side,
          country,
          x: cx, y: cy, tx: cx, ty: cy,
          strength,
          maxStrength: strength,
          frontId: f.id,
          type,
        });
      }
    }
  }

  const state: GameState = {
    seed,
    hours,
    factions,
    fronts,
    battles,
    paused: false,
    speed: 1,
    news: [],
    totalLosses: { A: 0, B: 0 },
    casualtiesByCode: {},
    day: 1,
    scored: { A: 0, B: 0 },
    scenarioId: sc.id,
    scenarioName: sc.name,
    scenarioYear: sc.year,
    era: sc.era,
    cities,
    rail,
    divisions,
    peaceful: !!sc.peaceful,
    maxPerSide: sc.maxPerSide ?? 3000,
    battleScale: sc.battleScale ?? 1,
    startDate: `${sc.year}-05-14`,
  };
  pushNews(
    state,
    'alert',
    sc.peaceful
      ? `🕊 МИР: ${sc.date} — стороны ещё не вступили в войну. Нажмите «Начать войну» и выберите, кто атакует первым.`
      : `🔴 ${sc.date}: ${sc.name}. ${sc.subtitle}. Фронты активны на ${fronts.length} направлениях.`
  );
  return state;
}

/** Start the war in a peaceful scenario: pick the aggressor and the fronts. */
export function startWar(state: GameState, aggressor: Side, frontIds: string[]) {
  state.peaceful = false;
  const rng = new RNG(state.seed ^ 0x9e37);
  for (const f of state.fronts) {
    const chosen = frontIds.length === 0 || frontIds.includes(f.id);
    for (const seg of f.segments) seg.active = chosen;
    if (chosen) {
      f.intensity = rng.range(0.5, 0.9);
      f.startedHours = state.hours;
      const def = FRONT_DEFS.find((d) => d.id === f.id);
      if (def) spawnBattle(state, f, rng);
    } else {
      f.intensity = 0.02;
    }
  }
  const name = aggressor === 'A' ? state.factions[0].short : state.factions[1].short;
  pushNews(state, 'alert', `⚔️ ${name} начинает наступление. Война объявлена.`, undefined, undefined);
}

/** Era-aware presentation data: how many men we draw, how wide the field is, terrain kind. */
export function battlePresentation(sc: Scenario, forces: { A: number; B: number }) {
  const total = forces.A + forces.B;
  const perSide = Math.max(forces.A, forces.B);
  const displayCount = battleDisplayCount(sc, perSide) * 2;
  const width = battlefieldWidth(displayCount);
  const kinds = ERA_TERRAIN[sc.era] ?? ['open'];
  const terrainKind = kinds[Math.floor(Math.random() * kinds.length)];
  return { era: sc.era, displayCount, fieldWidth: width, terrainKind };
}

/** Which landscape features a 3D battle of this era can show. */
export const ERA_TERRAIN: Record<Era, Battle['terrainKind'][]> = {
  napoleonic: ['open', 'hills', 'river'],
  crimea: ['hills', 'open', 'river'],
  acw: ['forest', 'open', 'river'],
  rusjap: ['hills', 'forest', 'open'],
  ww1: ['open', 'marsh', 'hills', 'forest'],
  interwar: ['open', 'hills', 'forest'],
  ww2: ['bocage', 'forest', 'open', 'urban', 'river', 'steppe'],
  cold: ['open', 'steppe', 'hills', 'forest'],
  modern: ['urban', 'open', 'steppe', 'hills'],
};

export function sampleLine(line: [number, number][], t: number): [number, number] {
  const segs: number[] = [];
  let total = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const d = Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
    segs.push(d);
    total += d;
  }
  let target = t * total;
  for (let i = 0; i < segs.length; i++) {
    if (target <= segs[i] || i === segs.length - 1) {
      const u = clamp(target / segs[i], 0, 1);
      return [lerp(line[i][0], line[i + 1][0], u), lerp(line[i][1], line[i + 1][1], u)];
    }
    target -= segs[i];
  }
  return line[line.length - 1];
}

export function pushNews(state: GameState, kind: NewsItem['kind'], text: string, frontId?: string, battleId?: string) {
  state.news.unshift({ id: nid('n'), hours: state.hours, text, kind, frontId, battleId });
  if (state.news.length > 120) state.news.length = 120;
}

/* ---------------------- BATTLE MATH ---------------------- */
export function computeOutcomeCharacter(forces: { A: number; B: number }, rng: RNG): BattleOutcome {
  const ratio = forces.A / (forces.A + forces.B);
  let p = clamp(0.5 + (ratio - 0.5) * 0.9, 0.08, 0.92);
  p += rng.range(-0.08, 0.08);
  p = clamp(p, 0.06, 0.94);
  const decisive = Math.abs(p - 0.5) > 0.2 || rng.chance(0.18);
  return {
    winProbA: p,
    expectedLossA: clamp(0.13 + Math.abs(p - 0.5) * 0.4 + rng.range(0, 0.12), 0.06, 0.42),
    expectedLossB: clamp(0.13 + (1 - Math.abs(p - 0.5)) * 0.18 + rng.range(0, 0.12), 0.06, 0.42),
    durationHours: decisive ? rng.range(14, 60) : rng.range(4, 22),
    decisive,
  };
}

export function resolveBattle(battle: Battle, rng: RNG): BattleResult {
  const o = battle.outcome;
  const aWins = rng.next() < o.winProbA;
  const winner: Side = aWins ? 'A' : 'B';
  const lossFracA = o.expectedLossA * rng.range(0.55, 1.35);
  const lossFracB = o.expectedLossB * rng.range(0.55, 1.35);
  return {
    winner,
    lossA: Math.round(battle.forces.A * lossFracA),
    lossB: Math.round(battle.forces.B * lossFracB),
    durationHours: o.durationHours * rng.range(0.75, 1.3),
    resolvedHours: 0,
    mvpName: '',
  };
}

/* ---------------------- SIM STEP ---------------------- */
let simAccum = 0;

export function simStep(state: GameState, dtHours: number) {
  const rng = new RNG(Math.floor(state.hours * 7919) ^ state.seed);
  state.hours += dtHours;
  state.day = Math.floor(state.hours / 24) + 1;

  /* ---------- divisions creep toward the front and lose strength ---------- */
  for (const d of state.divisions) {
    const target = state.fronts.find((f) => f.id === d.frontId);
    if (target) {
      const mid = target.segments[Math.floor(target.segments.length / 2)];
      if (mid) {
        const mx = (mid.a[0] + mid.b[0]) / 2, my = (mid.a[1] + mid.b[1]) / 2;
        d.tx = mx + (d.x - mx) * 0.7;
        d.ty = my + (d.y - my) * 0.7;
      }
    }
    d.x += (d.tx - d.x) * 0.02 * dtHours;
    d.y += (d.ty - d.y) * 0.02 * dtHours;
    if (!state.peaceful && target && target.intensity > 0.35) {
      d.strength = Math.max(200, d.strength - Math.round(d.strength * 0.0004 * dtHours * rng.range(0.5, 1.6)));
    }
  }

  /* ---------- cities change hands with the front line ---------- */
  for (const c of state.cities) {
    // find nearest front segment and use its push
    let best: FrontSegment | null = null, bestD = Infinity;
    const [cx, cy] = geoToPct(c.at[0], c.at[1]);
    for (const f of state.fronts) {
      for (const seg of f.segments) {
        const sx = (seg.a[0] + seg.b[0]) / 2, sy = (seg.a[1] + seg.b[1]) / 2;
        const dd = Math.hypot(sx - cx, sy - cy);
        if (dd < bestD) { bestD = dd; best = seg; }
      }
    }
    if (best && bestD < 6) {
      c.control = clamp(c.control + (best.push - 0.1) * 0.06 * dtHours + rng.range(-0.01, 0.01), 0, 1);
      c.owner = c.control > 0.5 ? 'A' : 'B';
    }
  }

  for (const r of state.rail) {
    r.control = clamp(r.control + rng.range(-0.02, 0.02) * dtHours, 0, 1);
  }

  for (const front of state.fronts) {
    if (state.peaceful) break;
    // intensity drifts
    front.intensity = clamp(front.intensity + rng.range(-0.03, 0.03), 0.15, 1);

    // dynamic personnel: reinforcements & attrition
    front.personnel.A = Math.round(front.personnel.A * (1 + rng.range(-0.0016, 0.0006) * dtHours));
    front.personnel.B = Math.round(front.personnel.B * (1 + rng.range(-0.0016, 0.0005) * dtHours));

    for (const seg of front.segments) {
      // sector push dynamics
      const bias = (seg.forces.A - seg.forces.B) / (seg.forces.A + seg.forces.B + 1) * 0.5;
      seg.push = clamp(seg.push + (bias + rng.range(-0.3, 0.3)) * 0.12 * dtHours, -1, 1);
      if (Math.abs(seg.push) > 0.55) {
        const newOwner: Side = seg.push > 0 ? 'A' : 'B';
        if (newOwner !== seg.owner) seg.owner = newOwner;
      }
      const pushStatus: FrontStatus = seg.push > 0.45 ? 'advancing' : seg.push < -0.45 ? 'retreating' : seg.push < -0.25 ? 'critical' : 'stable';
      seg.status = pushStatus;
      // attrition per sector (only whilst active)
      if (seg.active) {
        const rateA = 0.0024 * (front.intensity + 0.4) * dtHours;
        const rateB = 0.0024 * (front.intensity + 0.5) * dtHours;
        const la = Math.round(seg.forces.A * rateA * rng.range(0.4, 1.4));
        const lb = Math.round(seg.forces.B * rateB * rng.range(0.4, 1.4));
        seg.forces.A = Math.max(1200, seg.forces.A - la);
        seg.forces.B = Math.max(1200, seg.forces.B - lb);
        seg.losses.A += la;
        seg.losses.B += lb;
        front.personnel.A = Math.max(1000, front.personnel.A - la);
        front.personnel.B = Math.max(1000, front.personnel.B - lb);
        state.totalLosses.A += la;
        state.totalLosses.B += lb;
        const ca = front.countries[0], cb = front.countries[1];
        state.casualtiesByCode[ca] = (state.casualtiesByCode[ca] || 0) + la;
        state.casualtiesByCode[cb] = (state.casualtiesByCode[cb] || 0) + lb;
      }
    }

    // resolve battles that are old enough
    for (const battle of state.battles) {
      if (battle.status !== 'pending' || battle.frontId !== front.id) continue;
      if (state.hours - battle.startedHours > battle.outcome.durationHours) {
        battle.status = 'resolved';
        const res = resolveBattle(battle, new RNG(battle.seed ^ Math.floor(state.hours)));
        res.resolvedHours = state.hours;
        battle.result = res;
        state.totalLosses.A += res.lossA;
        state.totalLosses.B += res.lossB;
        const winnerAttacker = res.winner === battle.attackerSide;
        if (winnerAttacker) {
          state.scored[res.winner] += 1;
          if (front.personnel[res.winner === 'A' ? 'A' : 'B'] !== undefined) {
            // shift front a bit
            for (const seg of front.segments) if (seg.owner === battle.attackerSide) seg.push = clamp(seg.push + 0.15, -1, 1);
          }
        }
        // personnel adjustments
        front.personnel.A = Math.max(2000, front.personnel.A - res.lossA);
        front.personnel.B = Math.max(2000, front.personnel.B - res.lossB);
        pushNews(
          state,
          'result',
          `⚔️ Битва за ${battle.name.split('· ')[1] || battle.name} завершена. Победа: ${res.winner === 'A' ? '«Атлас»' : '«Меридиан»'}. Потери: ${res.lossA + res.lossB} чел.`,
          front.id,
          battle.id
        );
        // remove resolved battle after some time, spawn new
        if (state.battles.filter((b) => b.status !== 'resolved').length < 14) {
          spawnBattle(state, front, rng);
        }
      }
    }

    // clear old resolved battles
  }

  // occasionally spawn new battles
  if (rng.chance(0.03 * dtHours)) {
    const activeFronts = state.fronts.filter((f) => f.countries[0] && f.countries[1]);
    if (activeFronts.length) spawnBattle(state, rng.pick(activeFronts), rng);
  }

  // trim resolved battles
  const resolved = state.battles.filter((b) => b.status === 'resolved');
  if (resolved.length > 40) {
    state.battles = state.battles.filter((b) => b.status !== 'resolved' || resolved.indexOf(b) > 15);
  }
}

export function spawnBattle(state: GameState, front: Front, rng: RNG, attackerSide?: Side) {
  const def = FRONT_DEFS.find((d) => d.id === front.id);
  const sc = scenarioById(state.scenarioId);
  const sdef = sc.fronts.find((f) => f.id === front.id);
  const pool = def?.battles ?? sdef?.battles ?? [{ name: front.frontLine, at: [45, 30] as [number, number], w: 1 }];
  const sides = def?.sides ?? sdef?.sides ?? front.countries;
  const bd = rng.pick(pool);
  const side: Side = attackerSide ?? (rng.next() < 0.5 ? 'A' : 'B');
  const attacker = side === 'A' ? sides[0] : sides[1];
  const defender = side === 'A' ? sides[1] : sides[0];
  const scale = state.battleScale || 1;
  // varied battle sizes: from skirmishes (~3k) to huge set-pieces (~120k)
  const sizeRoll = rng.next();
  const base = sizeRoll < 0.3 ? rng.range(1500, 6000) : sizeRoll < 0.75 ? rng.range(6000, 24000) : rng.range(24000, 60000);
  const forces = {
    A: Math.round(base * scale * (bd.w ?? 1) * rng.range(0.8, 1.2)),
    B: Math.round(base * scale * (bd.w ?? 1) * rng.range(0.8, 1.2)),
  };
  const attackerIsA = side === 'A';
  const outcome = computeOutcomeCharacter(forces, rng);
  const battle: Battle = {
    id: nid('b'),
    name: `${front.name.split(' ')[0]} · ${bd.name}`,
    frontId: front.id,
    frontName: front.name,
    sectorName: front.frontLine,
    attackers: attacker,
    defenders: defender,
    attackerSide: attackerIsA ? 'A' : 'B',
    forces,
    expectedLoss: {
      A: Math.round(forces.A * outcome.expectedLossA),
      B: Math.round(forces.B * outcome.expectedLossB),
    },
    outcome,
    location: bd.at,
    seed: Math.floor(rng.next() * 1e9),
    startedHours: state.hours,
    status: 'pending',
  };
  state.battles.push(battle);
  if (rng.chance(0.5))
    pushNews(state, 'battle', `⚡ Началось сражение за ${bd.name} (${front.frontLine}). Задействовано ${(forces.A + forces.B) / 1000 | 0} тыс. чел.`, front.id, battle.id);
  return battle;
}
