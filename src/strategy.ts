import {
  GameState, Front, Battle, Side, FACTION_BLUE, FACTION_RED, FRONT_DEFS,
  CityState, Division,
} from './data/game';
import { COUNTRY_BY_CODE, country } from './data/world';
import { GEO_COUNTRIES } from './data/geo';
import { clamp, lerp, damp, fmt, fmtShort, TAU, easeInOutCubic, mixHex, hexToRgb, rgbToHex } from './util';
import { Sound } from './audio';

const W = 1000;
const H = 500;

function proj(lon: number, lat: number): [number, number] {
  return [((lon + 180) / 360) * W, ((90 - lat) / 180) * H];
}

type MapMode = 'fronts' | 'control' | 'forces';
type Hit = { type: 'battle' | 'front'; id: string; x: number; y: number; r: number };

const COUNTRY_CODE_BY_NAME: Record<string, string> = {
  Ukraine: 'UA', 'United States of America': 'US', 'United Kingdom': 'GB', Poland: 'PL', Romania: 'RO', Moldova: 'MD',
  Georgia: 'GE', Armenia: 'AM', Azerbaijan: 'AZ', Kazakhstan: 'KZ', Turkey: 'TR', Lithuania: 'LT', Latvia: 'LV', Estonia: 'EE',
  Finland: 'FI', Hungary: 'HU', Slovakia: 'SK', Bulgaria: 'BG', Iran: 'IR', Germany: 'DE', France: 'FR', China: 'CN', Israel: 'IL',
  Syria: 'SY', Iraq: 'IQ', 'Saudi Arabia': 'SA', India: 'IN', Pakistan: 'PK', Taiwan: 'TW', Japan: 'JP', 'South Korea': 'KR',
  'North Korea': 'KP', Egypt: 'EG', Libya: 'LY', Serbia: 'RS', Czechia: 'CZ', Austria: 'AT', Sweden: 'SE', Norway: 'NO',
  Denmark: 'DK', Netherlands: 'NL', Belgium: 'BE', Italy: 'IT', Spain: 'ES', Portugal: 'PT', Greece: 'GR', Albania: 'AL',
  Macedonia: 'MK', Montenegro: 'ME', 'Bosnia and Herz.': 'BA', Croatia: 'HR', Slovenia: 'SI', Switzerland: 'CH',
  Mexico: 'MX', Canada: 'CA', Brazil: 'BR', Argentina: 'AR', Australia: 'AU', 'South Africa': 'ZA', Nigeria: 'NG',
  Ethiopia: 'ET', Sudan: 'SD', Algeria: 'DZ', Morocco: 'MA', Yemen: 'YE', Jordan: 'JO', Lebanon: 'LB', Kuwait: 'KW',
  'United Arab Emirates': 'AE', Qatar: 'QA', Oman: 'OM', Afghanistan: 'AF', Tajikistan: 'TJ', Uzbekistan: 'UZ',
  Turkmenistan: 'TM', Kyrgyzstan: 'KG', Mongolia: 'MN', Vietnam: 'VN', Thailand: 'TH', Myanmar: 'MM', Bangladesh: 'BD',
  'Sri Lanka': 'LK', Nepal: 'NP', Cambodia: 'KH', Laos: 'LA', Malaysia: 'MY', Indonesia: 'ID', Philippines: 'PH', Cuba: 'CU',
  Venezuela: 'VE', Colombia: 'CO', Peru: 'PE', Chile: 'CL', Bolivia: 'BO', Ecuador: 'EC', Paraguay: 'PY', Uruguay: 'UY',
  'New Zealand': 'NZ', Ireland: 'IE', Iceland: 'IS', Russia: 'RU', Belarus: 'BY', Kosovo: 'XK', Palestine: 'PS', Eritrea: 'ER',
  Uganda: 'UG', Kenya: 'KE', Tanzania: 'TZ', Somalia: 'SO', Chad: 'TD', Niger: 'NE', Mali: 'ML', Mauritania: 'MR',
  Senegal: 'SN', Ghana: 'GH', Cameroon: 'CM', Angola: 'AO', Zambia: 'ZM', Zimbabwe: 'ZW', Mozambique: 'MZ', Namibia: 'NA',
  Botswana: 'BW', Madagascar: 'MG', Tunisia: 'TN', 'S. Sudan': 'SS', 'Dem. Rep. Congo': 'CD', Congo: 'CG', Gabon: 'GA',
  'Central African Rep.': 'CF', 'Côte d\'Ivoire': 'CI', 'Burkina Faso': 'BF', Guinea: 'GN', Benin: 'BJ', Togo: 'TG',
  Liberia: 'LR', 'Sierra Leone': 'SL', Gambia: 'GM', 'Guinea-Bissau': 'GW', Bhutan: 'BT', Brunei: 'BN', 'Timor-Leste': 'TL',
  'Papua New Guinea': 'PG', 'New Caledonia': 'NC', 'Solomon Is.': 'SB', Vanuatu: 'VU', Fiji: 'FJ',
};

const STATIC_PATHS: Map<string, Path2D[]> = new Map();
export class StrategyMap {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  state: GameState;
  view = { x: W * 0.5, y: H * 0.3, zoom: 1.6 };
  target = { x: W * 0.5, y: H * 0.3, zoom: 1.6 };
  mouse = { x: 0, y: 0, down: false, dragged: false, downX: 0, downY: 0 };
  hitFront: Hit[] = [];
  hitBattle: Hit[] = [];
  hover: { type: string; id: string } | null = null;
  mode: MapMode = 'fronts';
  time = 0;
  lastT = 0;
  onSelectBattle?: (b: Battle) => void;
  onSelectFront?: (f: Front) => void;
  onHoverBattle?: (b: Battle | null) => void;
  onHoverFront?: (f: Front | null) => void;
  focusAnim: { from: any; to: any; t: number } | null = null;
  paths: Map<string, Path2D[]> = new Map();
  frontRuntimes: Record<string, { waves: { x: number; y: number; life: number; size: number }[] }> = {};
  selectedFrontId: string | null = null;
  selectedBattleId: string | null = null;
  showLabels = true;
  private _lastDrag: [number, number] | null = null;


  constructor(canvas: HTMLCanvasElement, state: GameState) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.state = state;
    this.buildPaths();
    this.bind();
    this.resize();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  buildPaths() {
    if (STATIC_PATHS.size) {
      this.paths = STATIC_PATHS;
      return;
    }
    for (const c of GEO_COUNTRIES) {
      const key = c.id ?? c.name;
      const list: Path2D[] = [];
      for (const [, pts] of c.r) {
        const p = new Path2D();
        let started = false;
        for (const [lon, lat] of pts) {
          const [x, y] = proj(lon, lat);
          if (!started) {
            p.moveTo(x, y);
            started = true;
          } else p.lineTo(x, y);
        }
        p.closePath();
        list.push(p);
      }
      this.paths.set(key, list);
    }
    // reuse cache across instances
  }

  countryCodeByName(name: string): string | null {
    return COUNTRY_CODE_BY_NAME[name] || null;
  }

  /* ===================== VIEW MATH ===================== */
  // `view` is the world point displayed at the center of the canvas.
  // At zoom 1 the whole world exactly covers the canvas (cover fit).
  private viewParams() {
    const c = this.canvas;
    const cw = c.clientWidth || 1;
    const ch = c.clientHeight || 1;
    const base = Math.max(cw / W, ch / H);
    const scale = base * this.view.zoom;
    return { cw, ch, scale, cx: cw / 2, cy: ch / 2 };
  }
  screenToMap(sx: number, sy: number): [number, number] {
    const { scale, cx, cy } = this.viewParams();
    return [this.view.x + (sx - cx) / scale, this.view.y + (sy - cy) / scale];
  }
  mapToScreen(mx: number, my: number): [number, number] {
    const { scale, cx, cy } = this.viewParams();
    return [(mx - this.view.x) * scale + cx, (my - this.view.y) * scale + cy];
  }
  screenPxToMap(px: number): number {
    return px / this.viewParams().scale;
  }
  private clampView(v: { x: number; y: number }) {
    const { cw, ch, scale } = this.viewParams();
    const halfW = cw / 2 / scale;
    const halfH = ch / 2 / scale;
    // allow a little overscroll but keep the map on screen
    v.x = clamp(v.x, Math.min(halfW, W / 2) - 120, Math.max(W - halfW, W / 2) + 120);
    v.y = clamp(v.y, Math.min(halfH, H / 2) - 120, Math.max(H - halfH, H / 2) + 120);
  }

  flyTo(lon: number, lat: number, zoom: number, instant = false) {
    const [x, y] = proj(lon, lat);
    this.flyToMap(x, y, zoom, instant);
  }
  flyToPct(x: number, y: number, zoom: number, instant = false) {
    this.flyToMap((x / 100) * W, (y / 100) * H, zoom, instant);
  }
  flyToMap(x: number, y: number, zoom: number, instant = false) {
    this.target = { x, y, zoom };
    this.clampView(this.target);
    if (instant) {
      this.view = { ...this.target };
      this.clampView(this.view);
    } else this.focusAnim = { from: { ...this.view }, to: { ...this.target }, t: 0 };
  }
  resetView() {
    this.flyTo(22, 44, 1.9);
  }
  zoomBy(f: number) {
    this.target.zoom = clamp(this.target.zoom * f, 1.05, 26);
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  /* ===================== INPUT ===================== */
  bind() {
    const c = this.canvas;
    const pt = (e: PointerEvent | WheelEvent) => {
      const r = c.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    c.addEventListener('pointerdown', (e) => {
      const p = pt(e);
      this.mouse.down = true;
      this.mouse.dragged = false;
      this.mouse.downX = p.x;
      this.mouse.downY = p.y;
      this.mouse.x = p.x;
      this.mouse.y = p.y;
      this._lastDrag = this.screenToMap(p.x, p.y);
      c.setPointerCapture(e.pointerId);
      c.style.cursor = 'grabbing';
    });
    c.addEventListener('pointermove', (e) => {
      const p = pt(e);
      this.mouse.x = p.x;
      this.mouse.y = p.y;
      if (this.mouse.down && this._lastDrag) {
        if (Math.hypot(p.x - this.mouse.downX, p.y - this.mouse.downY) > 4) this.mouse.dragged = true;
        const cur = this.screenToMap(p.x, p.y);
        this.view.x -= cur[0] - this._lastDrag[0];
        this.view.y -= cur[1] - this._lastDrag[1];
        this.clampView(this.view);
        this.target.x = this.view.x;
        this.target.y = this.view.y;
        this.focusAnim = null;
        this._lastDrag = this.screenToMap(p.x, p.y);
      } else {
        this.updateHover();
      }
    });
    c.addEventListener('pointerup', (e) => {
      const p = pt(e);
      const wasDrag = this.mouse.dragged;
      this.mouse.down = false;
      this._lastDrag = null;
      c.style.cursor = this.hover ? 'pointer' : 'grab';
      if (!wasDrag) this.click(p.x, p.y);
    });
    c.addEventListener('pointerleave', () => {
      this.mouse.down = false;
      this._lastDrag = null;
      this.hover = null;
      this.onHoverBattle?.(null);
      this.onHoverFront?.(null);
      c.style.cursor = 'grab';
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = pt(e);
      const before = this.screenToMap(p.x, p.y);
      const factor = Math.exp(-e.deltaY * 0.0016);
      this.target.zoom = clamp(this.target.zoom * factor, 1.02, 26);
      this.view.zoom = this.target.zoom;
      const after = this.screenToMap(p.x, p.y);
      this.view.x += before[0] - after[0];
      this.view.y += before[1] - after[1];
      this.clampView(this.view);
      this.target.x = this.view.x;
      this.target.y = this.view.y;
      this.focusAnim = null;
      this.updateHover();
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.style.cursor = 'grab';
  }

  click(sx: number, sy: number) {
    const h = this.hitTest(sx, sy);
    if (!h) return;
    if (h.type === 'battle') {
      const b = this.state.battles.find((x) => x.id === h.id);
      if (b) this.onSelectBattle?.(b);
    } else {
      const f = this.state.fronts.find((x) => x.id === h.id);
      if (f) this.onSelectFront?.(f);
    }
  }

  private frontScreenPoints(f: Front): [number, number][] {
    const out: [number, number][] = [];
    for (const seg of f.segments) {
      out.push(this.mapToScreen((seg.a[0] / 100) * W, (seg.a[1] / 100) * H));
      out.push(this.mapToScreen((seg.b[0] / 100) * W, (seg.b[1] / 100) * H));
    }
    return out;
  }

  hitTest(sx: number, sy: number): Hit | null {
    let best: Hit | null = null;
    let bestD = Infinity;
    for (const h of this.hitBattle) {
      const d = Math.hypot(h.x - sx, h.y - sy);
      if (d < h.r && d < bestD) {
        best = h;
        bestD = d;
      }
    }
    if (best) return best;
    // front lines: distance to polyline
    for (const f of this.state.fronts) {
      const pts = this.frontScreenPoints(f);
      for (let i = 0; i < pts.length - 2; i += 2) {
        const d = distToSeg(sx, sy, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        if (d < 7 && d < bestD) {
          bestD = d;
          best = { type: 'front', id: f.id, x: sx, y: sy, r: 7 };
        }
      }
    }
    return best;
  }

  updateHover() {
    const h = this.hitTest(this.mouse.x, this.mouse.y);
    const nh = h ? { type: h.type, id: h.id } : null;
    if (nh?.type === this.hover?.type && nh?.id === this.hover?.id) return;
    this.hover = nh;
    this.canvas.style.cursor = h ? 'pointer' : this.mouse.down ? 'grabbing' : 'grab';
    if (h?.type === 'battle') {
      this.onHoverBattle?.(this.state.battles.find((x) => x.id === h.id) || null);
      this.onHoverFront?.(null);
    } else if (h?.type === 'front') {
      this.onHoverFront?.(this.state.fronts.find((x) => x.id === h.id) || null);
      this.onHoverBattle?.(null);
    } else {
      this.onHoverBattle?.(null);
      this.onHoverFront?.(null);
    }
  }

  /* ===================== LOOP ===================== */
  loop(t: number) {
    const dt = Math.min(0.05, (t - this.lastT) / 1000 || 0.016);
    this.lastT = t;
    this.time += dt;
    this.update(dt);
    this.render();
    requestAnimationFrame(this.loop);
  }

  update(dt: number) {
    if (this.focusAnim) {
      this.focusAnim.t += dt * 1.7;
      const tt = easeInOutCubic(clamp(this.focusAnim.t, 0, 1));
      this.view.x = lerp(this.focusAnim.from.x, this.focusAnim.to.x, tt);
      this.view.y = lerp(this.focusAnim.from.y, this.focusAnim.to.y, tt);
      this.view.zoom = lerp(this.focusAnim.from.zoom, this.focusAnim.to.zoom, tt);
      this.target = { ...this.view };
      if (this.focusAnim.t >= 1) this.focusAnim = null;
    } else if (!this.mouse.down) {
      this.view.x = damp(this.view.x, this.target.x, 9, dt);
      this.view.y = damp(this.view.y, this.target.y, 9, dt);
      this.view.zoom = damp(this.view.zoom, this.target.zoom, 9, dt);
    }
    this.view.zoom = clamp(this.view.zoom, 1.02, 26);
    this.clampView(this.view);
    for (const f of this.state.fronts) {
      if (!this.frontRuntimes[f.id]) this.frontRuntimes[f.id] = { waves: [] };
      const rt = this.frontRuntimes[f.id];
      if (Math.random() < 0.15 + f.intensity * 0.45) {
        const seg = f.segments[Math.floor(Math.random() * f.segments.length)];
        if (seg && seg.active) {
          const [x1, y1] = seg.a;
          const [x2, y2] = seg.b;
          const u = Math.random();
          rt.waves.push({
            x: lerp((x1 / 100) * W, (x2 / 100) * W, u),
            y: lerp((y1 / 100) * H, (y2 / 100) * H, u),
            life: 1,
            size: 2 + Math.random() * 3,
          });
        }
      }
      for (const w of rt.waves) w.life -= dt * 0.85;
      rt.waves = rt.waves.filter((w) => w.life > 0);
    }
  }

  selectFront(id: string | null) {
    this.selectedFrontId = id;
    if (id) {
      const f = this.state.fronts.find((x) => x.id === id);
      if (f) {
        const mx = (f.anchorA[0] + f.anchorB[0]) / 2;
        const my = (f.anchorA[1] + f.anchorB[1]) / 2;
        this.flyToPct(mx, my, clamp(Math.max(this.target.zoom, 3.4), 3.4, 9));
      }
    }
  }
  focusBattle(b: Battle) {
    this.flyTo(b.location[1], b.location[0], Math.max(this.target.zoom, 5));
  }
  setMode(m: MapMode) {
    this.mode = m;
  }

  /* ===================== RENDER ===================== */
  render() {
    const ctx = this.ctx;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.canvas.width === 0 || this.canvas.height === 0) this.resize();
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    if (!cw || !ch) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.scale(dpr, dpr);
    const cssW = cw / dpr;
    const cssH = ch / dpr;
    this.drawBackground(ctx, cssW, cssH);
    const { scale, cx, cy } = this.viewParams();
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-this.view.x, -this.view.y);
    this.drawGrid(ctx, scale);
    this.drawCountries(ctx, scale);
    this.drawRailways(ctx, scale);
    this.drawFronts(ctx, scale);
    this.drawCities(ctx, scale);
    this.drawDivisions(ctx, scale);
    this.drawBattles(ctx, scale);
    ctx.restore();
    this.drawScreenLabels(ctx);
    this.drawVignette(ctx, cssW, cssH);
    // recording dot
    ctx.restore();
  }

  drawBackground(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#050a10');
    g.addColorStop(0.5, '#071019');
    g.addColorStop(1, '#04080c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const t = this.time * 0.015;
    for (let i = 0; i < 3; i++) {
      const rg = ctx.createRadialGradient(
        w * (0.35 + 0.25 * Math.sin(t + i * 2.1)), h * (0.45 + 0.2 * Math.cos(t * 1.3 + i)), 0,
        w * 0.5, h * 0.5, Math.max(w, h) * 0.8
      );
      rg.addColorStop(0, 'rgba(18,58,86,0.09)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = '#000';
    for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
    ctx.globalAlpha = 1;
  }

  drawGrid(ctx: CanvasRenderingContext2D, scale: number) {
    ctx.save();
    ctx.strokeStyle = 'rgba(110,168,205,0.055)';
    ctx.lineWidth = 1 / scale;
    for (let lon = -180; lon <= 180; lon += 15) {
      const [x] = proj(lon, 0);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let lat = -75; lat <= 75; lat += 15) {
      const [, y] = proj(0, lat);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  factionOf(code: string | null): 'A' | 'B' | null {
    if (!code) return null;
    if (FACTION_BLUE.countries.includes(code)) return 'A';
    if (FACTION_RED.countries.includes(code)) return 'B';
    return null;
  }

  drawCountries(ctx: CanvasRenderingContext2D, scale: number) {
    const lw = 0.55 / scale;
    for (const c of GEO_COUNTRIES) {
      const paths = this.paths.get(c.id ?? c.name);
      if (!paths) continue;
      const code = this.countryCodeByName(c.name);
      const fac = this.factionOf(code);
      let fill = '#18222b';
      if (this.mode === 'fronts') {
        fill = fac === 'A' ? '#172733' : fac === 'B' ? '#291e23' : '#18222b';
      } else if (this.mode === 'control') {
        fill = fac === 'A' ? '#1b4261' : fac === 'B' ? '#5c232b' : '#18222b';
      } else {
        fill = fac === 'A' ? '#1d3d59' : fac === 'B' ? '#47202b' : '#18222b';
      }
      let stroke = 'rgba(120,160,190,0.28)';
      if (fac === 'A') stroke = 'rgba(100,185,240,0.5)';
      if (fac === 'B') stroke = 'rgba(240,120,120,0.45)';
      for (const p of paths) {
        ctx.fillStyle = fill;
        ctx.fill(p);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.stroke(p);
      }
    }
  }

  drawFronts(ctx: CanvasRenderingContext2D, scale: number) {
    const t = this.time;
    const px = 1 / scale;
    this.hitFront = [];
    for (const f of this.state.fronts) {
      const isSel = this.selectedFrontId === f.id;
      const isHover = this.hover?.type === 'front' && this.hover.id === f.id;
      ctx.save();
      ctx.lineCap = 'round';
      // under-glow across whole front
      for (const seg of f.segments) {
        const x1 = (seg.a[0] / 100) * W, y1 = (seg.a[1] / 100) * H;
        const x2 = (seg.b[0] / 100) * W, y2 = (seg.b[1] / 100) * H;
        ctx.strokeStyle = isSel ? 'rgba(255,205,120,0.20)' : isHover ? 'rgba(170,210,235,0.14)' : 'rgba(150,190,220,0.06)';
        ctx.lineWidth = (isSel ? 10 : 6) * px;
        ctx.shadowColor = isSel ? 'rgba(255,190,90,0.5)' : 'rgba(120,180,230,0.2)';
        ctx.shadowBlur = isSel ? 12 : 4;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      // actual colored status line
      ctx.shadowBlur = 0;
      for (const seg of f.segments) {
        const x1 = (seg.a[0] / 100) * W, y1 = (seg.a[1] / 100) * H;
        const x2 = (seg.b[0] / 100) * W, y2 = (seg.b[1] / 100) * H;
        let color = '#8ea3b5';
        if (seg.status === 'advancing') color = seg.push > 0 ? '#4ea3ff' : '#ff6b6b';
        else if (seg.status === 'retreating') color = seg.push > 0 ? '#4ea3ff' : '#ff6b6b';
        else if (seg.status === 'critical') color = '#ffb84e';
        if (!seg.active) color = '#5d7385';
        ctx.strokeStyle = color;
        ctx.lineWidth = (seg.active ? 2.8 : 1.9) * px;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        if (seg.active) {
          const pulse = Math.sin(t * 2.6 + seg.a[0] * 3) * 0.5 + 0.5;
          ctx.globalAlpha = pulse * 0.45;
          ctx.strokeStyle = seg.push > 0 ? '#6fc0ff' : '#ff8a8a';
          ctx.lineWidth = 6 * px;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.globalAlpha = 1;
          // advance arrows
          const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
          const dx = x2 - x1, dy = y2 - y1;
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len, ny = dx / len;
          const dir = seg.push >= 0 ? 1 : -1;
          const off = clamp(Math.abs(seg.push), 0.1, 1) * 7 * px * 3;
          ctx.save();
          ctx.translate(mx + nx * off * dir, my + ny * off * dir);
          ctx.rotate(Math.atan2(dy, dx));
          ctx.fillStyle = seg.push >= 0 ? 'rgba(110,190,255,0.95)' : 'rgba(255,120,120,0.95)';
          const s = 4 * px * 2;
          ctx.beginPath();
          ctx.moveTo(s, 0);
          ctx.lineTo(-s * 0.7, -s * 0.7);
          ctx.lineTo(-s * 0.7, s * 0.7);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
      // personnel markers
      if (this.view.zoom > 1.9) {
        for (const seg of f.segments) {
          if (!seg.active) continue;
          const mx = ((seg.a[0] + seg.b[0]) / 2 / 100) * W;
          const my = ((seg.a[1] + seg.b[1]) / 2 / 100) * H;
          const dx = ((seg.b[0] - seg.a[0]) / 100) * W, dy = ((seg.b[1] - seg.a[1]) / 100) * H;
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len, ny = dx / len;
          const rA = clamp(Math.sqrt(seg.forces.A) * 0.115, 1.3, 5.0) * px * 2;
          const rB = clamp(Math.sqrt(seg.forces.B) * 0.115, 1.3, 5.0) * px * 2;
          ctx.globalAlpha = 0.38;
          ctx.beginPath();
          ctx.arc(mx + nx * (rA + 2 * px), my + ny * (rA + 2 * px), rA, 0, TAU);
          ctx.fillStyle = 'rgba(70,160,230,0.20)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(90,180,245,0.5)';
          ctx.lineWidth = 0.8 * px;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(mx - nx * (rB + 2 * px), my - ny * (rB + 2 * px), rB, 0, TAU);
          ctx.fillStyle = 'rgba(235,80,80,0.18)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,110,110,0.45)';
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
      // end diamonds
      const ax = (f.anchorA[0] / 100) * W, ay = (f.anchorA[1] / 100) * H;
      const bx = (f.anchorB[0] / 100) * W, by = (f.anchorB[1] / 100) * H;
      for (const [ex, ey, col] of [[ax, ay, '#46b8ff'], [bx, by, '#ff5a5a']] as [number, number, string][]) {
        const ds = 4.5 * px;
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = col;
        ctx.shadowColor = col;
        ctx.shadowBlur = 10;
        ctx.fillRect(-ds, -ds, ds * 2, ds * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.lineWidth = px;
        ctx.strokeRect(-ds, -ds, ds * 2, ds * 2);
        ctx.restore();
      }
      // flames/fire particles
      const rt = this.frontRuntimes[f.id];
      if (rt) {
        for (const w of rt.waves) {
          const a = Math.min(1, w.life * 1.5);
          const r = w.size * px * (1.1 + (1 - w.life) * 2.6);
          const grad = ctx.createRadialGradient(w.x, w.y, 0, w.x, w.y, r);
          grad.addColorStop(0, `rgba(255,205,135,${a * 0.55})`);
          grad.addColorStop(0.35, `rgba(255,130,70,${a * 0.26})`);
          grad.addColorStop(1, 'rgba(255,80,40,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(w.x, w.y, r, 0, TAU);
          ctx.fill();
        }
      }
      ctx.restore();
      // register front hit at midpoint (screen-space computed later)
      const pts = this.frontScreenPoints(f);
      let cx = 0, cy = 0;
      for (const p of pts) {
        cx += p[0];
        cy += p[1];
      }
      this.hitFront.push({ type: 'front', id: f.id, x: cx / Math.max(1, pts.length), y: cy / Math.max(1, pts.length), r: 30 });
    }
  }

  /** Rail corridors between cities, drawn as dashed steel-blue lines. */
  drawRailways(ctx: CanvasRenderingContext2D, scale: number) {
    const px = 1 / scale;
    const t = this.time;
    ctx.save();
    for (const r of this.state.rail) {
      const [x1, y1] = proj(r.a[1], r.a[0]);
      const [x2, y2] = proj(r.b[1], r.b[0]);
      ctx.strokeStyle = 'rgba(120,150,170,0.34)';
      ctx.lineWidth = 1.1 * px;
      ctx.setLineDash([3 * px, 3 * px]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
      // control marker: a small diamond sliding along the line
      const u = clamp(r.control + Math.sin(t * 0.6 + x1) * 0.03, 0, 1);
      const mx = lerp(x1, x2, u), my = lerp(y1, y2, u);
      ctx.fillStyle = u >= 0.5 ? 'rgba(120,190,255,0.55)' : 'rgba(255,160,110,0.55)';
      ctx.beginPath();
      ctx.arc(mx, my, 1.6 * px, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Cities with population tiers, flags of the controlling side. */
  drawCities(ctx: CanvasRenderingContext2D, scale: number) {
    const px = 1 / scale;
    const zoomFac = clamp(Math.sqrt(this.view.zoom) * 0.6, 0.5, 1.4);
    ctx.save();
    for (const c of this.state.cities) {
      const [x, y] = proj(c.at[1], c.at[0]);
      const r = (c.level === 3 ? 4.2 : c.level === 2 ? 3 : 2.1) * px * zoomFac;
      const col = c.owner === 'A' ? 'rgba(130,190,255,0.95)' : 'rgba(255,170,120,0.95)';
      // outer ring
      ctx.strokeStyle = col;
      ctx.lineWidth = 0.9 * px;
      ctx.beginPath();
      ctx.arc(x, y, r * 1.55, 0, TAU);
      ctx.stroke();
      // core
      ctx.fillStyle = 'rgba(8,14,20,0.9)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, r * 0.45, 0, TAU);
      ctx.fill();
      if (c.level >= 2 && this.view.zoom > 2.1) {
        const [sx, sy] = this.mapToScreen(x, y);
        if (sx > -40 && sy > -20 && sx < this.canvas.clientWidth + 40 && sy < this.canvas.clientHeight + 20) {
          ctx.save();
          ctx.textAlign = 'center';
          ctx.font = `600 8px "Inter Tight", system-ui, sans-serif`;
          ctx.fillStyle = 'rgba(190,215,235,0.8)';
          ctx.fillText(c.name.toUpperCase(), sx + 2, sy - r - 8);
          ctx.restore();
        }
      }
    }
    ctx.restore();
  }

  /** Division counters — NATO-style boxes with strength bars. */
  drawDivisions(ctx: CanvasRenderingContext2D, scale: number) {
    if (this.view.zoom < 1.9) return;
    const px = 1 / scale;
    const zoomFac = clamp(Math.sqrt(this.view.zoom) * 0.5, 0.55, 1.2);
    ctx.save();
    for (const d of this.state.divisions) {
      const [x, y] = proj(d.y, d.x);
      const [sx, sy] = this.mapToScreen(x, y);
      if (sx < -30 || sy < -20 || sx > this.canvas.clientWidth + 30 || sy > this.canvas.clientHeight + 20) continue;
      const w = 8 * zoomFac, h = 5.2 * zoomFac;
      const col = d.side === 'A' ? 'rgba(140,195,255,1)' : 'rgba(255,175,120,1)';
      ctx.fillStyle = 'rgba(8,14,20,0.78)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 0.9 * px * 2;
      ctx.beginPath();
      ctx.rect(sx - w / 2, sy - h / 2, w, h);
      ctx.fill();
      ctx.stroke();
      // unit type symbol
      ctx.strokeStyle = col;
      if (d.type === 'armor') {
        ctx.beginPath();
        ctx.ellipse(sx, sy, w * 0.26, h * 0.26, 0, 0, TAU);
        ctx.stroke();
      } else if (d.type === 'artillery') {
        ctx.beginPath();
        ctx.arc(sx, sy, h * 0.2, 0, TAU);
        ctx.fillStyle = col;
        ctx.fill();
      } else if (d.type === 'motorized') {
        ctx.beginPath();
        ctx.moveTo(sx - w * 0.26, sy + h * 0.18);
        ctx.lineTo(sx, sy - h * 0.2);
        ctx.lineTo(sx + w * 0.26, sy + h * 0.18);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(sx - w * 0.3, sy - h * 0.2);
        ctx.lineTo(sx + w * 0.3, sy + h * 0.2);
        ctx.moveTo(sx + w * 0.3, sy - h * 0.2);
        ctx.lineTo(sx - w * 0.3, sy + h * 0.2);
        ctx.stroke();
      }
      // strength bar
      const frac = clamp(d.strength / d.maxStrength, 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(sx - w / 2, sy + h / 2 + 1.2 * px * 2, w, 1.4 * px * 2);
      ctx.fillStyle = frac > 0.6 ? 'rgba(130,220,140,0.9)' : frac > 0.3 ? 'rgba(240,200,110,0.9)' : 'rgba(240,110,90,0.9)';
      ctx.fillRect(sx - w / 2, sy + h / 2 + 1.2 * px * 2, w * frac, 1.4 * px * 2);
    }
    ctx.restore();
  }

  drawBattles(ctx: CanvasRenderingContext2D, scale: number) {
    const px = 1 / scale;
    const t = this.time;
    this.hitBattle = [];
    for (const b of this.state.battles) {
      if (b.status === 'resolved') continue;
      const [x, y] = proj(b.location[1], b.location[0]);
      const isHover = this.hover?.type === 'battle' && this.hover.id === b.id;
      const isSel = this.selectedBattleId === b.id;
      const pulse = (Math.sin(t * 2.2 + (b.seed % 100)) * 0.5 + 0.5);
      const zoomFac = clamp(Math.sqrt(this.view.zoom) * 0.55, 0.55, 1.35);
      const r = clamp(3.4 + Math.min(2.6, (b.forces.A + b.forces.B) / 40000), 3.4, 6) * px * 2 * zoomFac * 0.8;
      // soft pulsing halo
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.8);
      g.addColorStop(0, `rgba(255,190,110,${0.16 + pulse * 0.1})`);
      g.addColorStop(0.4, 'rgba(255,150,80,0.07)');
      g.addColorStop(1, 'rgba(255,110,60,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r * 2.6, 0, TAU);
      ctx.fill();
      // ring
      ctx.strokeStyle = `rgba(255,178,92,${0.35 + pulse * 0.35})`;
      ctx.lineWidth = 0.9 * px * 2;
      ctx.beginPath();
      ctx.arc(x, y, r * 1.9, 0, TAU);
      ctx.stroke();
      // diamond marker
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      const ds = r * 0.95;
      ctx.fillStyle = isHover || isSel ? '#ffe1a6' : '#ffb257';
      ctx.shadowColor = 'rgba(255,150,60,0.9)';
      ctx.shadowBlur = (isHover || isSel ? 24 : 12) * px * 2;
      ctx.fillRect(-ds, -ds, ds * 2, ds * 2);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(40,20,6,0.9)';
      ctx.lineWidth = 1.15 * px * 2;
      ctx.strokeRect(-ds, -ds, ds * 2, ds * 2);
      // inner diamond
      ctx.fillStyle = isHover || isSel ? '#fff6e0' : '#7a3412';
      const ds2 = ds * 0.42;
      ctx.fillRect(-ds2, -ds2, ds2 * 2, ds2 * 2);
      ctx.restore();
      // crossed swords glyph on hover
      if (isHover || isSel) {
        ctx.save();
        ctx.strokeStyle = 'rgba(28,14,4,0.85)';
        ctx.lineWidth = 1.3 * px * 2;
        const s2 = r * 0.5;
        ctx.beginPath();
        ctx.moveTo(x - s2, y - s2);
        ctx.lineTo(x + s2, y + s2);
        ctx.moveTo(x + s2, y - s2);
        ctx.lineTo(x - s2, y + s2);
        ctx.stroke();
        ctx.restore();
      }
      if (isSel) {
        ctx.strokeStyle = '#ffd27a';
        ctx.lineWidth = 1.2 * px * 2;
        ctx.setLineDash([4 * px * 2, 4 * px * 2]);
        ctx.lineDashOffset = -t * 16;
        ctx.beginPath();
        ctx.arc(x, y, r * 3.2, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const [sx, sy] = this.mapToScreen(x, y);
      this.hitBattle.push({ type: 'battle', id: b.id, x: sx, y: sy, r: Math.max(13, r * 2.6) });
    }
  }

  drawScreenLabels(ctx: CanvasRenderingContext2D) {
    const focusHoverBattle = this.hover?.type === 'battle' ? this.hover.id : null;
    const focusHoverFront = this.hover?.type === 'front' ? this.hover.id : null;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // front labels
    for (const f of this.state.fronts) {
      const pts = this.frontScreenPoints(f);
      let cx = 0, cy = 0;
      for (const p of pts) {
        cx += p[0];
        cy += p[1];
      }
      cx /= Math.max(1, pts.length);
      cy /= Math.max(1, pts.length);
      if (cx < -100 || cy < -30 || cx > this.canvas.clientWidth + 100 || cy > this.canvas.clientHeight + 30) continue;
      const isSel = this.selectedFrontId === f.id;
      const isHover = focusHoverFront === f.id;
      if (!isSel && !isHover && this.view.zoom < 1.35) continue;
      const label = f.name.replace(' фронт', '');
      ctx.font = `700 8.5px "Inter Tight", system-ui, sans-serif`;
      const tw = ctx.measureText(label).width;
      const bw = tw + 14;
      const by = cy - 24;
      ctx.save();
      ctx.fillStyle = isSel ? 'rgba(30,24,8,0.9)' : 'rgba(6,12,19,0.78)';
      roundRect(ctx, cx - bw / 2, by - 7, bw, 13, 2.5);
      ctx.fill();
      ctx.strokeStyle = isSel ? 'rgba(255,210,120,0.85)' : isHover ? 'rgba(160,205,235,0.6)' : 'rgba(110,165,200,0.32)';
      ctx.lineWidth = 1;
      ctx.stroke();
      // connector
      ctx.strokeStyle = 'rgba(110,165,200,0.25)';
      ctx.beginPath();
      ctx.moveTo(cx, by + 6);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.fillStyle = isSel ? '#ffd27a' : '#c6dcea';
      ctx.font = `700 8.5px "Inter Tight", system-ui, sans-serif`;
      ctx.fillText(label.toUpperCase(), cx, by + 0.2);
      ctx.restore();
    }
    // battle labels
    for (const b of this.state.battles) {
      if (b.status === 'resolved') continue;
      const [x, y] = proj(b.location[1], b.location[0]);
      const [sx, sy] = this.mapToScreen(x, y);
      const isHover = focusHoverBattle === b.id || this.selectedBattleId === b.id;
      if (this.view.zoom < 2.9 && !isHover) continue;
      if (sx < -80 || sy < -20 || sx > this.canvas.clientWidth + 80 || sy > this.canvas.clientHeight + 20) continue;
      const name = (b.name.split('· ')[1] || b.name).toUpperCase();
      ctx.save();
      ctx.font = `700 8.5px "Inter Tight", system-ui, sans-serif`;
      const tw = ctx.measureText(name).width;
      const bw = tw + 14;
      const by = sy + 14;
      ctx.fillStyle = isHover ? 'rgba(255,196,120,0.96)' : 'rgba(10,16,23,0.78)';
      roundRect(ctx, sx - bw / 2, by, bw, 14, 2.5);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,165,85,0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = isHover ? '#1c0e02' : '#ffcf9a';
      ctx.fillText(name, sx, by + 7.2);
      ctx.restore();
    }
    // country labels for main countries at low zoom
    if (this.view.zoom < 3.2) {
      ctx.save();
      ctx.font = `600 8px "Inter Tight", system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(150,190,215,0.22)';
      for (const code of ['RU', 'UA', 'BY', 'PL', 'DE', 'FR', 'GB', 'RO', 'TR', 'US', 'CN', 'IN', 'KZ', 'IR', 'SA', 'EG', 'ZA', 'AU', 'BR', 'MX', 'JP']) {
        const c = COUNTRY_BY_CODE[code];
        if (!c) continue;
        const [x, y] = proj(c.lon, c.lat);
        const [sx, sy] = this.mapToScreen(x, y);
        if (sx < 0 || sy < 0 || sx > this.canvas.clientWidth || sy > this.canvas.clientHeight) continue;
        ctx.fillText(c.name.toUpperCase(), sx, sy);
      }
      ctx.restore();
    }
  }

  drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.38, w / 2, h / 2, Math.max(w, h) * 0.78);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}

function distToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
