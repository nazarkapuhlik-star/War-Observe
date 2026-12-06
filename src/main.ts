import './styles.css';
import {
  GameState, Front, Battle, createInitialState, simStep, pushNews, startWar,
  FACTION_BLUE, FACTION_RED, FRONT_DEFS, sideColor, BattleResult, Side,
} from './data/game';
import { SCENARIOS, Scenario, ERA_LABEL, Era, allScenarios, saveCustomScenario, deleteCustomScenario, loadCustomScenarios } from './data/scenarios';
import { COUNTRY_BY_CODE, country } from './data/world';
import { StrategyMap } from './strategy';
import { BattleScene } from './battle/scene';
import {
  el, $, $$, clamp, fmt, fmtShort, fmtClock, fmtDate, fmtHour, fmtPct, signed, RNG, lerp,
} from './util';
import { icon, flagImg, countryTag, toast, modal, bar, factionBadge, countryCard, setText, hexAlpha } from './ui';
import { Sound } from './audio';

const app = document.getElementById('app')!;

class Game {
  state: GameState;
  map: StrategyMap;
  raf = 0;
  lastT = 0;
  simAccum = 0;
  battleScene: BattleScene | null = null;
  inBattle = false;
  selectedFront: Front | null = null;
  selectedBattle: Battle | null = null;
  hoverBattle: Battle | null = null;
  hoverFront: Front | null = null;
  newsSeen = 0;
  dayNight = 0;
  frontScroll = 0;
  defeated: Record<string, boolean> = {};
  uiHidden = false;
  started = false;

  constructor() {
    this.state = createInitialState(Math.floor(Date.now() / 1000) % 100000);
    app.innerHTML = this.template();
    this.map = new StrategyMap($('#mapCanvas') as HTMLCanvasElement, this.state);
    this.bindMap();
    this.bindUI();
    this.renderFrontList();
    this.renderBattleList();
    this.renderFactions();
    this.updateTopBar(true);
    this.startIntros();
    this.tick = this.tick.bind(this);
    requestAnimationFrame(this.tick);
    // day/night cycle follows game hours
    this.dayNight = 0.5;
    $$('.boot').forEach((b) => b.remove());
  }

  template(): string {
    const s = this.state;
    return `
    <div class="app-shell">
      <canvas id="mapCanvas" class="map-canvas"></canvas>
      <div class="map-overlays">
        <div class="map-noise"></div>
        <div class="map-scan"></div>
      </div>
      <div class="hud hud-top">
        <div class="brand-block">
          <div class="brand-logo">${icon('globe', 26)}</div>
          <div class="brand-text">
            <div class="brand-title">WAR<span>OBSERVE</span></div>
            <div class="brand-sub">ГЛОБАЛЬНАЯ СИСТЕМА НАБЛЮДЕНИЯ · <span id="hudMode" class="brand-mode">МИР</span> · <span id="hudScenarioTop">${s.scenarioName.toUpperCase()}</span></div>
          </div>
        </div>
        <div class="top-stat top-stat--clock">
          <span class="top-stat__label">${icon('clock', 13)} ИГРОВОЕ ВРЕМЯ</span>
          <b id="hudClock">—</b>
          <span id="hudDate" class="top-stat__sub">—</span>
        </div>
        <div class="top-stat top-stat--score">
          <span class="top-stat__label">${icon('trophy', 13)} СЧЁТ ПОБЕД</span>
          <div class="score-line">
            <span class="score-a" id="hudScoreA">0</span>
            <span class="score-sep">:</span>
            <span class="score-b" id="hudScoreB">0</span>
          </div>
        </div>
        <div class="top-stat top-stat--losses">
          <span class="top-stat__label">${icon('skull', 13)} ОБЩИЕ ПОТЕРИ</span>
          <div class="loss-line">
            <span class="loss-a" id="hudLossA">0</span>
            <span class="loss-slash">/</span>
            <span class="loss-b" id="hudLossB">0</span>
          </div>
        </div>
        <div class="top-time">
          <div class="time-speed">
            <button class="tbtn" data-speed="0" title="Пауза">${icon('pause', 14)}</button>
            <button class="tbtn" data-speed="0.5" title="×0.5">0.5</button>
            <button class="tbtn active" data-speed="1" title="×1">1</button>
            <button class="tbtn" data-speed="2" title="×2">2</button>
            <button class="tbtn" data-speed="4" title="×4">4</button>
          </div>
          <button class="tbtn tbtn--scenario" id="btnScenario" title="Сценарий и сеттинг">${icon('flag', 14)} <span id="hudScenario">${s.scenarioName.toUpperCase()}</span> · <span id="hudScenarioYear">${s.scenarioYear}</span> <i class="chip-mode ${s.peaceful ? 'is-peace' : 'is-war'}" id="chipMode">${s.peaceful ? 'МИР' : 'ВОЙНА'}</i></button>
          <button class="tbtn tbtn--wide" id="btnNewGame" title="Новая война">${icon('flag', 14)} Новый сценарий</button>
        </div>
      </div>

      <div class="hud hud-left">
        <div class="panel panel--fronts">
          <div class="panel__head">
            <span>${icon('map', 14)} ФРОНТЫ <b id="frontCount">0</b></span>
            <div class="panel__tabs">
              <button class="tab active" data-mode="fronts">Фронты</button>
              <button class="tab" data-mode="control">Контроль</button>
              <button class="tab" data-mode="forces">Силы</button>
            </div>
          </div>
          <div class="front-list" id="frontList"></div>
        </div>
        <div class="panel panel--news">
          <div class="panel__head"><span>${icon('list', 14)} СВОДКИ С ФРОНТОВ</span><button class="mini-btn" id="btnNews">Архив</button></div>
          <div class="news-list" id="newsList"></div>
        </div>
      </div>

      <div class="hud hud-right">
        <div class="panel panel--intel" id="intelPanel"></div>
        <div class="panel panel--battles">
          <div class="panel__head"><span>${icon('swords', 14)} АКТИВНЫЕ БИТВЫ <b id="battleCount">0</b></span><span class="live-dot">LIVE</span></div>
          <div class="battle-list" id="battleList"></div>
        </div>
      </div>

      <div class="hud hud-bottom">
        <div class="map-controls">
          <button class="mbtn" id="zoomIn" title="Приблизить">${icon('zoom-in', 16)}</button>
          <button class="mbtn" id="zoomOut" title="Отдалить">${icon('zoom-out', 16)}</button>
          <button class="mbtn" id="resetView" title="Обзор мира">${icon('globe', 16)}</button>
          <button class="mbtn" id="btnHelp" title="Как играть">${icon('info', 16)}</button>
          <button class="mbtn" id="btnMute" title="Звук">${icon('volume', 16)}</button>
        </div>
        <div class="map-legend">
          <div class="legend-item"><i class="lg-line lg-adv"></i>Наступление ${s.factions[0].short}</div>
          <div class="legend-item"><i class="lg-line lg-ret"></i>Наступление ${s.factions[1].short}</div>
          <div class="legend-item"><i class="lg-line lg-crit"></i>Критический участок</div>
          <div class="legend-item"><i class="lg-battle"></i>Битва (клик — 3D)</div>
          <div class="legend-item"><i class="lg-rail"></i>Ж/д · город · дивизия</div>
        </div>
        <div class="map-hint">${s.peaceful ? `${icon('globe', 13)} МИР — ОБЪЯВИТЕ ВОЙНУ ИЛИ ВЫБЕРИТЕ ДРУГОЙ СЦЕНАРИЙ` : `${icon('crosshair', 13)} НАЖМИТЕ НА БИТВУ, ЧТОБЫ НАБЛЮДАТЬ СРАЖЕНИЕ В 3D · ДО ${fmt(s.maxPerSide * 2)} СОЛДАТ В БОЮ`}</div>
      </div>

      ${s.peaceful ? `<div class="peace-ribbon" id="peaceRibbon">${icon('globe', 14)} МИР · ${s.scenarioName.toUpperCase()} · ${s.scenarioYear} — война ещё не началась <button class="peace-ribbon__btn" id="btnDeclareWar">ОБЪЯВИТЬ ВОЙНУ</button></div>` : ''}
      <div class="hover-tooltip" id="hoverTip"></div>
      <div class="toasts" id="toasts"></div>

      <div class="intro-overlay" id="intro">
        <div class="intro-box">
          <div class="intro-kicker">СИМУЛЯЦИЯ БОЕВЫХ ДЕЙСТВИЙ</div>
          <h1>WAR<span>OBSERVE</span></h1>
          <div class="intro-sub">ОТ НАПОЛЕОНА ДО НАШИХ ДНЕЙ</div>
          <p>Семнадцать войн — от Бородина 1812 года до вымышленной операции «Меридиан».
          Выберите сценарий, разожгите собственный конфликт или запустите мирный мир и решите,
          кто начнёт войну. Наблюдайте битвы на реальной карте и смотрите их в 3D —
          до 3000 солдат с каждой стороны.</p>
          <div class="intro-feats">
            <div>${icon('globe', 18)}<b>17 сценариев</b><span>1812 · две мировые · Корея · 2026</span></div>
            <div>${icon('users', 18)}<b>Личный состав</b><span>Живой пересчёт сил и потерь</span></div>
            <div>${icon('swords', 18)}<b>3D-сражения</b><span>До 3000 солдат на сторону</span></div>
            <div>${icon('crosshair', 18)}<b>Режим солдата</b><span>Сражайтесь от первого лица</span></div>
          </div>
          <div class="intro-actions">
            <button class="intro-start" id="btnStart">${icon('play', 18)} НАЧАТЬ НАБЛЮДЕНИЕ</button>
            <button class="intro-start intro-start--alt" id="btnPickScenario">${icon('flag', 18)} ВЫБРАТЬ СЦЕНАРИЙ</button>
          </div>
          <div class="intro-note">Сценарии воспроизводят реальные войны в реальных координатах; ход войны моделируется. Демонстрационный симулятор.</div>
        </div>
      </div>
    </div>`;
  }

  startIntros() {
    $('#btnPickScenario')?.addEventListener('click', () => {
      Sound.init();
      Sound.click();
      this.openScenarioPicker();
    });
    $('#btnStart')?.addEventListener('click', () => {
      Sound.init();
      Sound.click();
      Sound.startMusic();
      $('#intro')?.classList.add('hide');
      setTimeout(() => $('#intro')?.remove(), 700);
      this.started = true;
      this.map.flyTo(30, 47, 3.6);
      Sound.startAmbient('strategy');
      this.showHelpOnce();
    });
  }

  showHelpOnce() {
    if (localStorage.getItem('wo_help')) return;
    this.showHelp();
    localStorage.setItem('wo_help', '1');
  }

  showHelp() {
    const body = el('div', 'help-body');
    body.innerHTML = `
      <div class="help-grid">
        <div class="help-card"><h4>${icon('flag', 16)} Сценарии</h4><p>Кнопка со сценарием в верхней панели открывает список 17 войн — от Бородина 1812 до 2026 года. У каждого свои страны, фронты, города, ж/д и эпоха формы. Мирный сценарий «Меридиан» позволяет самому объявить войну и выбрать фронты.</p></div>
        <div class="help-card"><h4>${icon('map', 16)} Карта и фронты</h4><p>Колесо мыши — зум, зажать ЛКМ — панорама. Клик по фронту — его сектора, люди и потери. На карте видны города, железные дороги и счётчики дивизий (при приближении).</p></div>
        <div class="help-card"><h4>${icon('swords', 16)} Битвы</h4><p>Оранжевые звёзды — активные сражения. Клик открывает 3D-сцену: до 3000 солдат на сторону, окопы, танки, грузовики, батареи и ландшафт по эпохе.</p></div>
        <div class="help-card"><h4>${icon('crosshair', 16)} Редактор карт</h4><p>В списке сценариев есть «Редактор карт»: кликами нарисуйте линию фронта, поставьте города и соедините их железной дорогой — и сценарий сохранится в «Мои сценарии».</p></div>
        <div class="help-card"><h4>${icon('camera', 16)} Камеры боя</h4><p>«Кино» — режиссёрская камера сама выходит на лучшие ракурсы. «Орбита» — свободный облёт, управление мышью. «От 1-го лица» — стать солдатом.</p></div>
        <div class="help-card"><h4>${icon('crosshair', 16)} Режим солдата</h4><p>WASD — движение, Shift — бег, ЛКМ — огонь, R — перезарядка, F — артиллерия. Убивайте врагов — счёт идёт вам в статистику. Гибель: возрождение или выход в наблюдателя.</p></div>
      </div>
      <div class="help-note">${icon('info', 16)} Исторические сценарии воспроизводят реальные войны в реальных координатах; вымышленная операция «Меридиан» — демонстрационный конфликт.</div>`;
    modal(`${icon('info', 20)} Как играть`, body, { wide: true });
  }

  bindUI() {
    $$('.time-speed .tbtn').forEach((b) => {
      b.addEventListener('click', () => {
        const v = parseFloat((b as HTMLElement).dataset.speed!);
        this.state.speed = v;
        this.state.paused = v === 0;
        $$('.time-speed .tbtn').forEach((x) => x.classList.toggle('active', x === b));
        Sound.click();
      });
    });
    $('#btnNewGame')?.addEventListener('click', () => this.newGame());
    $('#btnScenario')?.addEventListener('click', () => { Sound.click(); this.openScenarioPicker(); });
    $('#btnDeclareWar')?.addEventListener('click', () => { Sound.click(); this.openWarDeclaration(); });
    $('#btnHelp')?.addEventListener('click', () => { Sound.click(); this.showHelp(); });
    $('#btnMute')?.addEventListener('click', (e) => {
      Sound.enabled = !Sound.enabled;
      if (Sound.enabled) Sound.init();
      else Sound.stopMusic();
      if (Sound.enabled) Sound.startMusic();
      $('#btnMute')?.classList.toggle('off', !Sound.enabled);
      Sound.click();
    });
    $$('.panel__tabs .tab').forEach((t) => {
      t.addEventListener('click', () => {
        $$('.panel__tabs .tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        const mode = (t as HTMLElement).dataset.mode as any;
        this.map.setMode(mode);
        Sound.click();
        this.updateTopBar();
        this.renderFrontList();
      });
    });
    $('#zoomIn')?.addEventListener('click', () => this.map.zoomBy(1.35));
    $('#zoomOut')?.addEventListener('click', () => this.map.zoomBy(1 / 1.35));
    $('#resetView')?.addEventListener('click', () => { this.map.resetView(); Sound.click(); });
    $('#btnNews')?.addEventListener('click', () => this.showNewsArchive());
    $('#btnMute')?.classList.toggle('off', !Sound.enabled);
    // keyboard
    document.addEventListener('keydown', (e) => {
      if (this.inBattle) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.state.paused = !this.state.paused;
        $$('.time-speed .tbtn').forEach((x) => x.classList.remove('active'));
        Sound.click();
      }
      if (e.code === 'KeyH') this.showHelp();
      if (e.code === 'KeyU') {
        this.uiHidden = !this.uiHidden;
        document.body.classList.toggle('ui-hidden', this.uiHidden);
      }
    });
  }

  bindMap() {
    this.map.onSelectBattle = (b) => this.openBattle(b);
    this.map.onSelectFront = (f) => this.selectFront(f);
    this.map.onHoverBattle = (b) => {
      this.hoverBattle = b;
      const tip = $('#hoverTip')!;
      if (b) {
        const ca = country(b.attackers), cb = country(b.defenders);
        tip.innerHTML = `
          <div class="tip-battle">
            <div class="tip-battle__head">${icon('swords', 14)} ${b.name}</div>
            <div class="tip-battle__row">${flagImg(b.attackers, 12)} ${ca.name} <b>${fmtShort(b.forces.A)}</b> <span>против</span> ${flagImg(b.defenders, 12)} ${cb.name} <b>${fmtShort(b.forces.B)}</b></div>
            <div class="tip-battle__row muted">Идёт ${Math.round((this.state.hours - b.startedHours + 20))} ч · клик — наблюдать в 3D</div>
          </div>`;
        tip.classList.add('show');
        if (!this.hoverFront) Sound.hover();
      } else tip.classList.remove('show');
    };
    this.map.onHoverFront = (f) => {
      this.hoverFront = f;
      if (f && !this.hoverBattle) {
        const tip = $('#hoverTip')!;
        const a = country(f.countries[0]), b = country(f.countries[1]);
        tip.innerHTML = `
          <div class="tip-battle">
            <div class="tip-battle__head">${icon('map', 14)} ${f.name}</div>
            <div class="tip-battle__row">${flagImg(f.countries[0], 12)} ${a.name} <b>${fmtShort(f.personnel.A)}</b> <span>против</span> ${flagImg(f.countries[1], 12)} ${b.name} <b>${fmtShort(f.personnel.B)}</b></div>
            <div class="tip-battle__row muted">Интенсивность ${fmtPct(f.intensity)} · клик — детали фронта</div>
          </div>`;
        tip.classList.add('show');
      }
    };
    let mx = 0, my = 0;
    window.addEventListener('mousemove', (e) => {
      mx = e.clientX; my = e.clientY;
      const tip = $('#hoverTip')!;
      const w = tip.offsetWidth || 260;
      const h = tip.offsetHeight || 90;
      tip.style.transform = `translate(${Math.min(window.innerWidth - w - 16, mx + 18)}px, ${Math.min(window.innerHeight - h - 16, my + 16)}px)`;
    });
  }


  /* ======================= MAP EDITOR (v2) ======================= */
  editorOpen = false;
  editorTool: 'front' | 'city' | 'rail' = 'front';
  editorFronts: { id: string; name: string; lines: [number, number][]; sides: [string, string]; battles: { name: string; at: [number, number] }[] }[] = [];
  editorCities: { name: string; at: [number, number]; level: 1 | 2 | 3 }[] = [];
  editorRail: [number, number][] = [];
  editorDraft: [number, number][] = [];
  editorSeed = 1;

  openMapEditor() {
    if (this.editorOpen) return;
    this.editorOpen = true;
    this.editorFronts = [];
    this.editorCities = [];
    this.editorRail = [];
    this.editorDraft = [];
    this.editorSeed = 1850 + Math.floor(Math.random() * 200);
    this.editorTool = 'front';
    const bar = document.createElement('div');
    bar.className = 'editor-bar';
    bar.id = 'editorBar';
    bar.innerHTML = `
      <div class="editor-bar__title">${icon('crosshair', 16)} РЕДАКТОР КАРТ <span>клик по карте — поставить точку</span></div>
      <div class="editor-bar__tools">
        <button class="ebtn active" data-tool="front">Фронт</button>
        <button class="ebtn" data-tool="city">Город</button>
        <button class="ebtn" data-tool="rail">Ж/д</button>
        <button class="ebtn" data-tool="undo">Отмена точки</button>
      </div>
      <div class="editor-bar__actions">
        <button class="ebtn ebtn--ok" data-act="save">Сохранить</button>
        <button class="ebtn ebtn--close" data-act="close">Закрыть</button>
      </div>
      <div class="editor-bar__status" id="editorStatus">Выберите инструмент и кликайте по карте. Фронт: 2–6 точек, затем «Сохранить фронт».</div>
      <div class="editor-bar__list" id="editorList"></div>
    `;
    document.body.appendChild(bar);
    // editor click routing on the map
    this.editorClickHandler = (e: MouseEvent) => this.editorOnClick(e);
    document.getElementById('mapCanvas')!.addEventListener('click', this.editorClickHandler, true);
    bar.querySelectorAll('[data-tool]').forEach((b) => {
      b.addEventListener('click', () => {
        const t = (b as HTMLElement).dataset.tool!;
        if (t === 'undo') {
          if (this.editorTool === 'front') this.editorDraft.pop();
          else this.editorCities.pop();
          this.renderEditorList();
          return;
        }
        this.editorTool = t as any;
        bar.querySelectorAll('[data-tool]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        this.setEditorStatus(t === 'front' ? 'Кликайте по карте, чтобы задать линию фронта (минимум 2 точки).' : t === 'city' ? 'Клик — поставить город.' : 'Кликните город, затем второй город — между ними пройдёт ж/д.');
      });
    });
    bar.querySelector('[data-act="close"]')!.addEventListener('click', () => this.closeMapEditor());
    bar.querySelector('[data-act="save"]')!.addEventListener('click', () => this.saveEditorScenario());
    const finish = document.createElement('button');
    finish.className = 'ebtn ebtn--ok';
    finish.textContent = 'Сохранить фронт';
    finish.id = 'editorFinishFront';
    finish.addEventListener('click', () => this.finishEditorFront());
    bar.querySelector('.editor-bar__tools')!.appendChild(finish);
  }

  editorClickHandler: ((e: MouseEvent) => void) | null = null;

  editorOnClick(e: MouseEvent) {
    if (!this.editorOpen) return;
    // convert screen px -> world % (uses the strategy map's own projection)
    const canvas = document.getElementById('mapCanvas') as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const [mx, my] = (this.map as any).screenToMap(sx, sy) as [number, number];
    const lon = (mx / 1000) * 360 - 180;
    const lat = 90 - (my / 500) * 180;
    if (Math.abs(lat) > 70) return;
    if (this.editorTool === 'front') {
      this.editorDraft.push([lon, lat]);
      this.setEditorStatus(`Точек фронта: ${this.editorDraft.length}. Нажмите «Сохранить фронт», когда линия готова.`);
    } else if (this.editorTool === 'city') {
      const name = prompt('Название города:', `Город ${this.editorCities.length + 1}`);
      if (!name) return;
      this.editorCities.push({ name, at: [lon, lat], level: (this.editorCities.length === 0 ? 3 : 2) as 1 | 2 | 3 });
      this.setEditorStatus(`Городов: ${this.editorCities.length}.`);
    } else {
      // rail: nearest city to the click
      let best = -1, bd = Infinity;
      this.editorCities.forEach((c, i) => {
        const d = (c.at[0] - lon) ** 2 + (c.at[1] - lat) ** 2;
        if (d < bd) { bd = d; best = i; }
      });
      if (best < 0) { this.setEditorStatus('Сначала поставьте города, затем соединяйте их ж/д.'); return; }
      const pending = (this as any)._railFrom;
      if (pending === undefined || pending === null) {
        (this as any)._railFrom = best;
        this.setEditorStatus(`Ж/д: ${this.editorCities[best].name} → выберите второй город.`);
      } else if (pending !== best) {
        this.editorRail.push([pending, best] as [number, number]);
        (this as any)._railFrom = null;
        this.setEditorStatus(`Ж/д линий: ${this.editorRail.length}.`);
      }
    }
    this.renderEditorList();
  }

  finishEditorFront() {
    if (this.editorDraft.length < 2) {
      this.setEditorStatus('Нужно минимум 2 точки для линии фронта.');
      return;
    }
    const n = this.editorFronts.length + 1;
    const battle = prompt('Название ключевой битвы на фронте:', `Битва ${n}`);
    const mid = this.editorDraft[Math.floor(this.editorDraft.length / 2)];
    this.editorFronts.push({
      id: `ef${n}`,
      name: `Фронт ${n}`,
      lines: [...this.editorDraft],
      sides: ['RU', 'DE'],
      battles: [{ name: battle || `Битва ${n}`, at: [mid[0], mid[1]] }],
    });
    this.editorDraft = [];
    this.renderEditorList();
    this.setEditorStatus(`Фронтов: ${this.editorFronts.length}.`);
  }

  renderEditorList() {
    const list = document.getElementById('editorList');
    if (!list) return;
    const rows: string[] = [];
    this.editorFronts.forEach((f, i) => rows.push(`<span class="ed-chip ed-chip--front">${f.name} · ${f.battles[0]?.name ?? ''} <b data-rmf="${i}">×</b></span>`));
    if (this.editorDraft.length) rows.push(`<span class="ed-chip ed-chip--draft">черновик · ${this.editorDraft.length} т.</span>`);
    this.editorCities.forEach((c, i) => rows.push(`<span class="ed-chip ed-chip--city">${c.name} <b data-rmc="${i}">×</b></span>`));
    this.editorRail.forEach(([, b], i) => rows.push(`<span class="ed-chip ed-chip--rail">ж/д → ${this.editorCities[b]?.name ?? '?'} <b data-rmr="${i}">×</b></span>`));
    list.innerHTML = rows.join('') + (rows.length ? '' : '<span class="ed-chip ed-chip--empty">пока пусто</span>');
    list.querySelectorAll('[data-rmf]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      this.editorFronts.splice(Number((b as HTMLElement).dataset.rmf), 1);
      this.renderEditorList();
    }));
    list.querySelectorAll('[data-rmc]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      this.editorCities.splice(Number((b as HTMLElement).dataset.rmc), 1);
      this.renderEditorList();
    }));
    list.querySelectorAll('[data-rmr]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      this.editorRail.splice(Number((b as HTMLElement).dataset.rmr), 1);
      this.renderEditorList();
    }));
  }

  setEditorStatus(txt: string) {
    const el2 = document.getElementById('editorStatus');
    if (el2) el2.textContent = txt;
  }

  saveEditorScenario() {
    if (!this.editorFronts.length) {
      this.setEditorStatus('Добавьте хотя бы один фронт перед сохранением.');
      return;
    }
    const name = prompt('Название сценария:', `Моя война ${this.state.scenarioYear + 1}`);
    if (!name) return;
    const id = `custom_${Date.now().toString(36)}`;
    const sc: Scenario = {
      id,
      year: this.editorSeed,
      date: `${this.editorSeed}`,
      name,
      subtitle: 'Пользовательский сценарий из редактора карт',
      era: this.state.era,
      description: 'Сценарий, созданный в редакторе: собственные линии фронтов, города и железные дороги.',
      factions: this.state.factions
        ? { A: { ...this.state.factions[0], countries: this.state.factions[0].countries }, B: { ...this.state.factions[1], countries: this.state.factions[1].countries } }
        : { A: { name: 'Коалиция «Атлас»', short: 'Атлас', color: '#5b9bff', countries: ['RU'] }, B: { name: 'Союз «Меридиан»', short: 'Меридиан', color: '#ff7a5b', countries: ['DE'] } },
      fronts: this.editorFronts.map((f) => ({
        id: f.id,
        name: f.name,
        area: f.name,
        sides: f.sides,
        lines: f.lines,
        battles: f.battles,
      })),
      cities: this.editorCities.map((c) => ({ name: c.name, at: c.at, level: c.level })),
      rail: this.editorRail,
      battleScale: 1,
      maxPerSide: 3000,
    } as Scenario;
    saveCustomScenario(sc);
    this.closeMapEditor();
    toast(`Сценарий «${name}» сохранён в «Мои сценарии».`, 'info');
    this.openScenarioPicker();
  }

  closeMapEditor() {
    this.editorOpen = false;
    if (this.editorClickHandler) {
      document.getElementById('mapCanvas')?.removeEventListener('click', this.editorClickHandler, true);
      this.editorClickHandler = null;
    }
    document.getElementById('editorBar')?.remove();
    this.editorDraft = [];
  }

  newGame() {
    Sound.select();
    this.openScenarioPicker();
  }

  /** Scenario browser: 17 wars, grouped by era. */
  openScenarioPicker() {
    const body = el('div', 'scenario-picker');
    const groups = new Map<Era, Scenario[]>();
    for (const sc of SCENARIOS) {
      const g = sc.peaceful ? 'modern' : sc.era;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(sc);
    }
    let html = `<div class="scenario-picker__bar">
      <p class="scenario-picker__lead">Выберите войну и сеттинг. У каждого сценария свои страны, фронты, города и размер сражений — от набегов на 1 500 человек до 3 000 солдат на сторону в одном бою.</p>
      <button class="batbtn" id="scEditor">${icon('crosshair', 14)} Редактор карт</button>
    </div>`;
    for (const sc of SCENARIOS) {
      const isCurrent = sc.id === this.state.scenarioId;
      html += `
        <button class="sc-card${isCurrent ? ' is-current' : ''}" data-sc="${sc.id}">
          <div class="sc-card__era">${ERA_LABEL[sc.era]} · ${sc.year}</div>
          <div class="sc-card__name">${sc.name}</div>
          <div class="sc-card__sub">${sc.subtitle}</div>
          <div class="sc-card__meta">
            <span>${sc.factions.A.short} vs ${sc.factions.B.short}</span>
            <span>${sc.fronts.length} фронт(ов)</span>
            <span>до ${fmt(sc.maxPerSide ?? 3000)} / сторона</span>
            ${sc.peaceful ? '<span class="sc-card__peace">мирный старт</span>' : ''}
          </div>
        </button>`;
    }
    const custom = loadCustomScenarios();
    if (custom.length) {
      html += `<div class="scenario-picker__divider">МОИ СЦЕНАРИИ</div>`;
      for (const sc of custom) {
        html += `
          <div class="sc-card sc-card--custom" data-sc="${sc.id}">
            <button class="sc-card__del" data-del="${sc.id}" title="Удалить">×</button>
            <div class="sc-card__era">СВОЙ СЦЕНАРИЙ · ${sc.year}</div>
            <div class="sc-card__name">${sc.name}</div>
            <div class="sc-card__sub">${sc.subtitle}</div>
            <div class="sc-card__meta"><span>${sc.factions.A.short} vs ${sc.factions.B.short}</span><span>${sc.fronts.length} фронт(ов)</span><span>${sc.cities.length} городов</span></div>
          </div>`;
      }
    }
    body.innerHTML = html;
    const m = modal(`${icon('flag', 18)} Сценарии — 1812…2026`, body, { wide: true });
    body.querySelector('#scEditor')?.addEventListener('click', () => { (m as any).close(); this.openMapEditor(); });
    body.querySelectorAll('[data-del]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteCustomScenario((b as HTMLElement).dataset.del!);
        (m as any).close();
        this.openScenarioPicker();
      });
    });
    body.querySelectorAll('[data-sc]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = (b as HTMLElement).dataset.sc!;
        (m as any).close();
        this.startScenario(id);
      });
    });
    void groups;
  }

  startScenario(id: string) {
    const sc = allScenarios().find((x) => x.id === id);
    if (!sc) return;
    this.state = createInitialState(Math.floor(Math.random() * 100000), id);
    (this.map as any).state = this.state;
    this.map.selectFront(null);
    if (this.map.selectedFrontId) this.map.selectedFrontId = null;
    this.renderFrontList();
    this.renderBattleList();
    this.renderFactions();
    this.selectedFront = null;
    this.selectedBattle = null;
    this.updateTopBar(true);
    this.hudIntel();
    this.map.flyTo(sc.cities[0]?.at[1] ?? 40, sc.cities[0]?.at[0] ?? 20, 2.6);
    toast(`Сценарий «${sc.name}» (${sc.year}) запущен.`, 'info');
    if (sc.peaceful) setTimeout(() => this.openWarDeclaration(), 900);
  }

  /** Peaceful start: the player picks the aggressor and the fronts to ignite. */
  openWarDeclaration() {
    if (!this.state.peaceful) return;
    const st = this.state;
    const body = el('div', 'war-decl');
    body.innerHTML = `
      <p class="war-decl__lead">Мир ещё держится. Выберите, кто начнёт войну и на каких направлениях —
      или оставьте всё как есть и наблюдайте за дипломатией.</p>
      <div class="war-decl__sides">
        <button class="war-decl__side" data-side="A">
          <b>${st.factions[0].name}</b><span>${st.factions[0].short}</span>
        </button>
        <button class="war-decl__side" data-side="B">
          <b>${st.factions[1].name}</b><span>${st.factions[1].short}</span>
        </button>
      </div>
      <div class="war-decl__fronts">
        ${st.fronts.map((f) => `<label class="war-decl__front"><input type="checkbox" value="${f.id}" checked/> ${f.name}</label>`).join('')}
      </div>
      <div class="war-decl__actions">
        <button class="batbtn primary big" id="warGo">${icon('swords', 16)} Начать войну</button>
        <button class="batbtn big" id="warBattle">${icon('eye', 16)} Сразу в бой (3D)</button>
        <button class="batbtn" id="warPeace">Остаться в мире</button>
      </div>`;
    const m = modal(`${icon('flag', 18)} Объявление войны`, body, { wide: true });
    let side: 'A' | 'B' = 'A';
    body.querySelectorAll('[data-side]').forEach((b) => {
      b.addEventListener('click', () => {
        side = ((b as HTMLElement).dataset.side as 'A' | 'B');
        body.querySelectorAll('[data-side]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        Sound.click();
      });
    });
    (body.querySelector('[data-side="A"]') as HTMLElement).classList.add('active');
    body.querySelector('#warPeace')!.addEventListener('click', () => (m as any).close());
    body.querySelector('#warBattle')!.addEventListener('click', () => {
      const ids = Array.from(body.querySelectorAll<HTMLInputElement>('input[type=checkbox]:checked')).map((i) => i.value);
      startWar(this.state, side, ids);
      (m as any).close();
      this.renderFrontList();
      this.renderBattleList();
      this.updateTopBar();
      this.hudIntel();
      const b = this.state.battles.find((x) => x.status !== 'resolved');
      if (b) setTimeout(() => this.launchBattle(b), 300);
      else toast('Битвы ещё не сформированы — ускорьте время.', 'info');
    });
    body.querySelector('#warGo')!.addEventListener('click', () => {
      const ids = Array.from(body.querySelectorAll<HTMLInputElement>('input[type=checkbox]:checked')).map((i) => i.value);
      startWar(this.state, side, ids);
      (m as any).close();
      this.renderFrontList();
      this.renderBattleList();
      this.updateTopBar();
      this.hudIntel();
      toast('Война объявлена. Фронты активированы.', 'alert');
    });
  }

  showNewsArchive() {
    const body = el('div', 'news-archive');
    body.innerHTML = this.state.news.length
      ? this.state.news.map((n) => `<div class="news-archive__item kind-${n.kind}"><span>${fmtClock(n.hours)}</span><p>${n.text}</p></div>`).join('')
      : '<p class="muted">Пока нет сводок.</p>';
    modal(`${icon('list', 18)} Архив сводок`, body, { wide: true });
  }

  selectFront(f: Front) {
    this.selectedFront = f;
    this.map.selectedFrontId = f.id;
    this.map.selectFront(f.id);
    Sound.select();
    this.renderFrontList();
    this.hudIntel();
  }

  openBattle(b: Battle) {
    if (this.inBattle) return;
    Sound.select();
    Sound.whoosh();
    this.selectedBattle = b;
    const body = el('div', 'battle-brief');
    const ca = country(b.attackers), cb = country(b.defenders);
    const pA = b.outcome.winProbA;
    body.innerHTML = `
      <div class="brief-hero">
        <div class="brief-hero__glow"></div>
        <div class="brief-kicker">${icon('swords', 14)} БИТВА · ${b.sectorName}</div>
        <h2>${b.name}</h2>
        <div class="brief-sub">${b.frontName} · ${fmt(b.forces.A + b.forces.B)} чел. задействовано</div>
      </div>
      <div class="brief-versus">
        <div class="brief-side brief-side--a">
          <div class="brief-side__flag">${flagImg(b.attackers, 36)}</div>
          <div class="brief-side__name">${ca.name}</div>
          <div class="brief-side__role">${b.attackerSide === 'A' ? 'Атака' : 'Оборона'} · Атлас</div>
          <div class="brief-side__num">${fmt(b.forces.A)}</div>
          <div class="brief-side__label">личный состав</div>
        </div>
        <div class="brief-mid">
          <div class="brief-prob">
            <div class="brief-prob__a" style="width:${pA * 100}%"></div>
            <div class="brief-prob__b" style="width:${(1 - pA) * 100}%"></div>
          </div>
          <div class="brief-prob__labels"><span>${fmtPct(pA)}</span><span>${fmtPct(1 - pA)}</span></div>
          <div class="brief-prob__cap">ПРОГНОЗ ИСХОДА</div>
          <div class="brief-facts">
            <div>${icon('clock', 13)} ${Math.round(b.outcome.durationHours)} ч</div>
            <div>${icon('skull', 13)} ~${fmt(b.expectedLoss.A)} / ${fmt(b.expectedLoss.B)}</div>
            <div>${icon('target', 13)} ${b.outcome.decisive ? 'Решительное сражение' : 'Позиционный бой'}</div>
          </div>
        </div>
        <div class="brief-side brief-side--b">
          <div class="brief-side__flag">${flagImg(b.defenders, 36)}</div>
          <div class="brief-side__name">${cb.name}</div>
          <div class="brief-side__role">${b.attackerSide === 'B' ? 'Атака' : 'Оборона'} · Меридиан</div>
          <div class="brief-side__num">${fmt(b.forces.B)}</div>
          <div class="brief-side__label">личный состав</div>
        </div>
      </div>
      <div class="brief-actions">
        <button class="batbtn primary big" data-act="3d">${icon('eye', 18)} НАБЛЮДАТЬ В 3D</button>
        <button class="batbtn big" data-act="fp">${icon('crosshair', 18)} СТАТЬ СОЛДАТОМ</button>
      </div>
      <div class="brief-note">${icon('info', 13)} В 3D-сцене до ${fmt(Math.min(6000, b.displayCount ?? 2000))} солдат (${fmt(Math.min(3000, Math.round((b.displayCount ?? 2000) / 2)))} на сторону). Эпоха: ${ERA_LABEL[b.era ?? 'modern'] ?? 'современность'}. Камера «Кино» показывает сражение как в кинохронике.</div>`;
    const m = modal('Оперативная сводка', body, { wide: true });
    body.querySelector('[data-act="3d"]')!.addEventListener('click', () => {
      (m as any).close();
      this.launchBattle(b);
    });
    body.querySelector('[data-act="fp"]')!.addEventListener('click', () => {
      (m as any).close();
      this.launchBattle(b, true);
    });
  }

  launchBattle(b: Battle, fp = false) {
    this.inBattle = true;
    Sound.stopAmbient();
    const wrap = document.createElement('div');
    wrap.className = 'battle-wrap';
    wrap.innerHTML = '<canvas class="battle-canvas"></canvas>';
    document.body.appendChild(wrap);
    // hide main hud
    document.body.classList.add('in-battle');
    const canvas = wrap.querySelector('canvas') as HTMLCanvasElement;
    let scene: BattleScene;
    try {
      scene = new BattleScene({
        battle: b,
        canvas,
        promptFP: fp,
        onExit: () => this.exitBattle(),
        onFinished: (res) => this.onBattleFinished(b, res),
      });
      if (fp) setTimeout(() => scene.showFpChoice(), 600);
    } catch (err) {
      console.error(err);
      wrap.remove();
      document.body.classList.remove('in-battle');
      this.inBattle = false;
      toast('Не удалось запустить 3D-сцену (WebGL). Проверьте поддержку графики.', 'alert');
      return;
    }
    this.battleScene = scene;
    // give the player a proper screen call sign (FP participants only)
    scene.onPlayerKills = (n) => { this.playerKillsTotal = n; };
  }
  playerKillsTotal = 0;

  ensureWarStarted() {
    if (!this.state.peaceful) return;
    this.state.peaceful = false;
    this.renderFrontList();
    $('#peaceRibbon')?.remove();
  }

  onBattleFinished(b: Battle, res: BattleResult) {
    // apply result back into the strategic state
    b.status = 'resolved';
    b.result = { ...res, resolvedHours: this.state.hours };
    const front = this.state.fronts.find((f) => f.id === b.frontId);
    if (front) {
      front.personnel.A = Math.max(500, front.personnel.A - Math.round(res.lossA * 1.4));
      front.personnel.B = Math.max(500, front.personnel.B - Math.round(res.lossB * 1.4));
      const sideWonAttacker = res.winner === b.attackerSide;
      if (sideWonAttacker) {
        for (const seg of front.segments) {
          if (seg.owner === b.attackerSide) seg.push = clamp(seg.push + 0.25, -1, 1);
          else seg.push = clamp(seg.push * 0.6, -1, 1);
        }
      }
    }
    this.state.totalLosses.A += res.lossA;
    this.state.totalLosses.B += res.lossB;
    this.state.scored[res.winner] += 1;
    const ca = b.attackers, cb = b.defenders;
    this.state.casualtiesByCode[ca] = (this.state.casualtiesByCode[ca] || 0) + res.lossA;
    this.state.casualtiesByCode[cb] = (this.state.casualtiesByCode[cb] || 0) + res.lossB;
    const winName = res.winner === 'A' ? '«Атлас»' : '«Меридиан»';
    pushNews(this.state, 'result', `⚔️ ${b.name}: победа ${winName}${res.playerKills ? ` · ваши уничтожения: ${res.playerKills}` : ''}. Потери ${fmt(res.lossA + res.lossB)}.`, b.frontId, b.id);
    this.updateTopBar();
    this.renderBattleList();
    this.renderFrontList();
  }

  exitBattle() {
    if (this.battleScene) {
      this.battleScene.dispose();
      this.battleScene = null;
    }
    document.querySelector('.battle-wrap')?.remove();
    document.body.classList.remove('in-battle');
    this.inBattle = false;
    Sound.stopAmbient();
    Sound.startAmbient('strategy');
    if (Sound.enabled) Sound.startMusic();
    // refresh map
    this.updateTopBar(true);
    this.renderBattleList();
    this.renderFrontList();
    this.hudIntel();
    Sound.click();
  }

  // --------- live UI renderers ---------
  updateTopBar(force = false) {
    const s = this.state;
    setText($('#hudClock'), fmtClock(s.hours));

    setText($('#hudDate'), fmtDate(s.hours, s.startDate ?? '2026-05-14'));
    setText($('#hudScenario'), s.scenarioName.toUpperCase());
    setText($('#hudScenarioTop'), s.scenarioName.toUpperCase());
    const chipMode = $('#chipMode');
    if (chipMode) {
      chipMode.textContent = s.peaceful ? 'МИР' : 'ВОЙНА';
      chipMode.className = 'chip-mode ' + (s.peaceful ? 'is-peace' : 'is-war');
    }
    const modeEl = $('#hudMode');
    if (modeEl) {
      modeEl.textContent = s.peaceful ? 'МИР' : 'ВОЙНА';
      modeEl.className = 'brand-mode ' + (s.peaceful ? 'is-peace' : 'is-war');
    }
    setText($('#hudScenarioYear'), `${s.scenarioYear}`);
    const chip = $('#btnScenario');
    if (chip) chip.innerHTML = `${icon('flag', 14)} <b>${s.scenarioName.toUpperCase()}</b> · ${s.scenarioYear}`;
    document.title = `WAR OBSERVE — ${s.scenarioName}`;
    setText($('#hudScoreA'), String(s.scored.A));
    setText($('#hudScoreB'), String(s.scored.B));
    setText($('#hudLossA'), fmtShort(s.totalLosses.A));
    setText($('#hudLossB'), fmtShort(s.totalLosses.B));
  }

  renderFrontList() {
    const root = $('#frontList');
    if (!root) return;
    const f = this.state.fronts;
    setText($('#frontCount'), String(f.length));
    const rows = f
      .slice()
      .sort((a, b) => b.intensity - a.intensity)
      .map((fr) => {
        const a = country(fr.countries[0]);
        const b = country(fr.countries[1]);
        const active = this.selectedFront?.id === fr.id;
        const statuses = fr.segments.reduce((acc, s) => {
          acc[s.status] = (acc[s.status] || 0) + 1;
          return acc;
        }, {} as Record<string, number>);
        const dom = (statuses.advancing || 0) > (statuses.critical || 0) ? 'adv' : (statuses.critical || 0) > 2 ? 'crit' : 'stable';
        return `<div class="front-row ${active ? 'sel' : ''} ${dom}" data-front="${fr.id}">
          <div class="front-row__top">
            <div class="front-row__name">${fr.name}</div>
            <div class="front-row__int">${icon('crosshair', 11)}${fmtPct(fr.intensity)}</div>
          </div>
          <div class="front-row__mid">
            <span class="fr-side fr-side--a">${flagImg(fr.countries[0], 11)} ${a.name}</span>
            <span class="fr-vs">×</span>
            <span class="fr-side fr-side--b">${b.name} ${flagImg(fr.countries[1], 11)}</span>
          </div>
          <div class="front-row__bar">
            <i class="fr-bar-a" style="width:${(fr.personnel.A / (fr.personnel.A + fr.personnel.B)) * 100}%"></i>
          </div>
          <div class="front-row__stats">
            <span class="c-a">${fmtShort(fr.personnel.A)}</span>
            <span class="fr-sec">${fr.frontLine}</span>
            <span class="c-b">${fmtShort(fr.personnel.B)}</span>
          </div>
        </div>`;
      })
      .join('');
    root.innerHTML = rows;
    root.querySelectorAll('[data-front]').forEach((row) => {
      row.addEventListener('click', () => {
        const fr = this.state.fronts.find((x) => x.id === (row as HTMLElement).dataset.front);
        if (fr) this.selectFront(fr);
      });
    });
    this.hudIntel();
  }

  hudIntel() {
    const panel = $('#intelPanel');
    if (!panel) return;
    const fr = this.selectedFront;
    if (!fr) {
      const s = this.state;
      const active = s.fronts.filter((f) => f.intensity > 0.5).length;
      const totalA = s.fronts.reduce((t, f) => t + f.personnel.A, 0);
      const totalB = s.fronts.reduce((t, f) => t + f.personnel.B, 0);
      panel.innerHTML = `
        <div class="panel__head"><span>${icon('tower', 14)} ОПЕРАТИВНАЯ ОБСТАНОВКА</span><span class="live-dot">LIVE</span></div>
        <div class="intel-overview">
          <div class="intel-hero">
            <div class="intel-hero__title">${s.scenarioName}</div>
            <div class="intel-hero__sub">${ERA_LABEL[s.era] ?? ''} · ${s.scenarioYear} · ${s.peaceful ? 'мир' : 'война'} · выберите фронт на карте</div>
          </div>
          <div class="intel-grid">
            <div><span>Активных фронтов</span><b>${active} / ${s.fronts.length}</b></div>
            <div><span>Битв в реальном времени</span><b>${s.battles.filter((b) => b.status !== 'resolved').length}</b></div>
            <div><span>Силы ${s.factions[0].short}</span><b class="c-a">${fmtShort(totalA)}</b></div>
            <div><span>Силы ${s.factions[1].short}</span><b class="c-b">${fmtShort(totalB)}</b></div>
            <div><span>Дивизий на карте</span><b>${s.divisions.length}</b></div>
            <div><span>Городов / ж-д линий</span><b>${s.cities.length} / ${s.rail.length}</b></div>
            <div><span>Господство ${s.factions[0].short}</span><b>${Math.round((s.cities.filter((c) => c.owner === 'A').length / Math.max(1, s.cities.length)) * 100)}%</b></div>
          </div>
          <div class="intel-sides">
            <div class="intel-faction intel-faction--a">
              <div class="intel-faction__emblem">A</div>
              <div><b>${s.factions[0].name}</b><span>${s.factions[0].countries.length} государств</span></div>
            </div>
            <div class="intel-faction intel-faction--b">
              <div class="intel-faction__emblem">M</div>
              <div><b>${s.factions[1].name}</b><span>${s.factions[1].countries.length} государств</span></div>
            </div>
          </div>
          <div class="intel-top">
            ${this.topCountries(4).map(([code, n]) => `<div class="intel-top__row">${flagImg(code, 11)}<span>${country(code).name}</span><b>${fmtShort(n)}</b></div>`).join('')}
          </div>
          <div class="intel-hint">${icon('info', 12)} Клик по фронту — сектора и потери. Клик по ★ — 3D-битва.</div>
        </div>`;
      return;
    }
    const a = country(fr.countries[0]);
    const b = country(fr.countries[1]);
    const totalA = fr.personnel.A, totalB = fr.personnel.B;
    const ratio = totalA / (totalA + totalB);
    const lossesA = fr.segments.reduce((t, s) => t + s.losses.A, 0);
    const lossesB = fr.segments.reduce((t, s) => t + s.losses.B, 0);
    const battlesHere = this.state.battles.filter((x) => x.frontId === fr.id && x.status !== 'resolved');
    const adv = fr.segments.filter((s) => s.status === 'advancing').length;
    const crit = fr.segments.filter((s) => s.status === 'critical' || s.status === 'retreating').length;
    const def = FRONT_DEFS.find((d) => d.id === fr.id);
    const locationNames = def?.battles.map((x) => x.name).join(' · ') || '';
    panel.innerHTML = `
      <div class="panel__head"><span>${icon('tower', 14)} ${fr.name.toUpperCase()}</span><button class="mini-btn" data-intel="close">✕</button></div>
      <div class="intel">
        <div class="intel-loc">${icon('map', 12)} ${fr.frontLine}</div>
        <div class="intel-vs">
          <div class="intel-vs__side intel-vs__side--a">
            <div class="intel-vs__flag">${flagImg(fr.countries[0], 26)}</div>
            <div class="intel-vs__name">${a.name}</div>
            <div class="intel-vs__num">${fmt(totalA)}</div>
            <div class="intel-vs__sub">личный состав</div>
            <div class="intel-vs__loss">${icon('skull', 11)} ${fmtShort(lossesA)}</div>
          </div>
          <div class="intel-vs__mid">
            <div class="intel-ratio">
              <div style="width:${ratio * 100}%;background:var(--blue)"></div>
              <div style="width:${(1 - ratio) * 100}%;background:var(--red)"></div>
            </div>
            <div class="intel-ratio__label">СИЛЫ</div>
            <div class="intel-ratio__v">${Math.round(ratio * 100)} : ${100 - Math.round(ratio * 100)}</div>
          </div>
          <div class="intel-vs__side intel-vs__side--b">
            <div class="intel-vs__flag">${flagImg(fr.countries[1], 26)}</div>
            <div class="intel-vs__name">${b.name}</div>
            <div class="intel-vs__num">${fmt(totalB)}</div>
            <div class="intel-vs__sub">личный состав</div>
            <div class="intel-vs__loss">${icon('skull', 11)} ${fmtShort(lossesB)}</div>
          </div>
        </div>
        <div class="intel-meta">
          <div>${icon('crosshair', 12)} Интенсивность <b>${fmtPct(fr.intensity)}</b></div>
          <div>${icon('swords', 12)} Битв сейчас <b>${battlesHere.length}</b></div>
          <div>${icon('fast', 12)} Наступлений <b>${adv}</b></div>
          <div>${icon('warn', 12)} Кризисных участков <b>${crit}</b></div>
        </div>
        <div class="intel-sector-title">СЕКТОРА ФРОНТА</div>
        <div class="intel-sectors">
          ${fr.segments
            .filter((_, i) => i % 3 === 0)
            .map((seg, i) => {
              const st = seg.status;
              const cls = st === 'advancing' ? 'adv' : st === 'retreating' ? 'ret' : st === 'critical' ? 'crit' : 'stable';
              const ra = seg.forces.A / (seg.forces.A + seg.forces.B);
              return `<div class="sector ${cls}">
                <div class="sector__top"><span>Сектор ${i + 1}</span><b>${seg.active ? '● АКТИВЕН' : '○ спокойно'}</b></div>
                <div class="sector__bar"><i style="width:${ra * 100}%;background:var(--blue)"></i><i style="width:${(1 - ra) * 100}%;background:var(--red)"></i></div>
                <div class="sector__num"><span class="c-a">${fmtShort(seg.forces.A)}</span><span class="c-b">${fmtShort(seg.forces.B)}</span></div>
              </div>`;
            })
            .join('')}
        </div>
        ${battlesHere.length ? `<div class="intel-battles">
          <div class="intel-sector-title">БИТВЫ НА ФРОНТЕ</div>
          ${battlesHere.map((bt) => `<button class="intel-battle-btn" data-battle="${bt.id}">${icon('swords', 12)} ${bt.name} <span>${fmtShort(bt.forces.A + bt.forces.B)}</span></button>`).join('')}
        </div>` : ''}
        <div class="intel-locations">${icon('flag', 11)} ${locationNames}</div>
      </div>`;
    panel.querySelector('[data-intel="close"]')?.addEventListener('click', () => {
      this.selectedFront = null;
      this.map.selectFront(null);
      if (this.map.selectedFrontId) this.map.selectedFrontId = null;
      this.hudIntel();
    });
    panel.querySelectorAll('[data-battle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = this.state.battles.find((x) => x.id === (btn as HTMLElement).dataset.battle);
        if (b) this.openBattle(b);
      });
    });
  }

  topCountries(n: number): [string, number][] {
    return Object.entries(this.state.casualtiesByCode)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n);
  }

  renderBattleList() {
    const root = $('#battleList');
    if (!root) return;
    const battles = this.state.battles
      .filter((b) => b.status !== 'resolved')
      .sort((a, b) => (b.forces.A + b.forces.B) - (a.forces.A + a.forces.B));
    setText($('#battleCount'), String(battles.length));
    if (!battles.length) {
      root.innerHTML = `<div class="empty">Затишье на линии фронта…</div>`;
      return;
    }
    root.innerHTML = battles
      .slice(0, 12)
      .map((b) => {
        const ca = country(b.attackers), cb = country(b.defenders);
        const ra = b.forces.A / (b.forces.A + b.forces.B);
        const elapsed = Math.round(this.state.hours - b.startedHours);
        const progress = clamp(elapsed / b.outcome.durationHours, 0.02, 1);
        return `<div class="battle-row" data-battle="${b.id}">
          <div class="battle-row__live"><i></i>LIVE</div>
          <div class="battle-row__main">
            <div class="battle-row__name">${b.name}</div>
            <div class="battle-row__tags">${flagImg(b.attackers, 10)} ${ca.name} <span>×</span> ${cb.name} ${flagImg(b.defenders, 10)}</div>
            <div class="battle-row__bar"><i style="width:${ra * 100}%;background:var(--blue)"></i><i style="width:${(1 - ra) * 100}%;background:var(--red)"></i></div>
            <div class="battle-row__nums"><span class="c-a">${fmtShort(b.forces.A)}</span><span class="battle-row__time">${elapsed} ч · ${Math.round(progress * 100)}%</span><span class="c-b">${fmtShort(b.forces.B)}</span></div>
          </div>
          <button class="battle-row__go" title="Смотреть в 3D">${icon('eye', 14)}</button>
        </div>`;
      })
      .join('');
    root.querySelectorAll('[data-battle]').forEach((row) => {
      row.addEventListener('click', () => {
        const b = this.state.battles.find((x) => x.id === (row as HTMLElement).dataset.battle);
        if (b) this.openBattle(b);
      });
    });
  }

  renderFactions() {
    // static, drawn in intel overview
  }

  renderNews() {
    const root = $('#newsList');
    if (!root) return;
    const news = this.state.news.slice(0, 9);
    if (news.length === this.newsSeen && root.childElementCount) return;
    this.newsSeen = news.length + Math.random() * 0.0001;
    root.innerHTML = news
      .map((n) => `<div class="news-item kind-${n.kind}">
        <span class="news-item__time">${fmtHour(n.hours)}</span>
        <span class="news-item__text">${n.text}</span>
      </div>`)
      .join('');
  }

  tick(t: number) {
    requestAnimationFrame(this.tick);
    const dt = Math.min(0.1, (t - this.lastT) / 1000 || 0.016);
    this.lastT = t;
    if (this.inBattle) {
      // skip strategic sim while in battle (battle result is applied on finish)
      return;
    }
    if (!this.state.paused) {
      // sim speed: 1 game-hour per 4 real seconds at 1x
      this.simAccum += dt * this.state.speed * 0.25;
      if (this.simAccum >= 0.2) {
        const step = Math.min(0.5, this.simAccum);
        simStep(this.state, step);
        this.simAccum = 0;
        this.renderNews();
        this.updateTopBar();
        this.renderBattleList();
        this.renderFrontListThrottled();
        this.checkNewBattles();
      }
    }
  }

  newsTick = 0;
  frontTick = 0;
  checkNewBattles() {
    this.newsTick = (this.newsTick || 0) + 1;
    if (this.newsTick % 4 === 0) this.hudIntel();
  }

  renderFrontListThrottled() {
    this.frontTick = (this.frontTick || 0) + 1;
    if (this.frontTick % 5 === 0) this.renderFrontList();
  }
}

// boot
if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", () => {
  try {
    (window as any).game = new Game();
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="fatal">Ошибка запуска: ${e instanceof Error ? e.message : e}</div>`;
  }
});
if (document.readyState !== 'loading') {
  try {
    (window as any).game = new Game();
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="fatal">Ошибка запуска: ${e instanceof Error ? e.message : e}</div>`;
  }
}
