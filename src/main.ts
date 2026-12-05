import './styles.css';
import {
  GameState, Front, Battle, createInitialState, simStep, pushNews,
  FACTION_BLUE, FACTION_RED, FRONT_DEFS, sideColor, BattleResult, Side,
} from './data/game';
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
            <div class="brand-sub">ГЛОБАЛЬНАЯ СИСТЕМА НАБЛЮДЕНИЯ · ОПЕРАЦИЯ «МЕРИДИАН»</div>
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
          <div class="legend-item"><i class="lg-line lg-adv"></i>Наступление «Атлас»</div>
          <div class="legend-item"><i class="lg-line lg-ret"></i>Наступление «Меридиан»</div>
          <div class="legend-item"><i class="lg-line lg-crit"></i>Критический участок</div>
          <div class="legend-item"><i class="lg-battle"></i>Битва (клик — 3D)</div>
        </div>
        <div class="map-hint">${icon('crosshair', 13)} НАЖМИТЕ НА БИТВУ, ЧТОБЫ НАБЛЮДАТЬ СРАЖЕНИЕ В 3D</div>
      </div>

      <div class="hover-tooltip" id="hoverTip"></div>
      <div class="toasts" id="toasts"></div>

      <div class="intro-overlay" id="intro">
        <div class="intro-box">
          <div class="intro-kicker">СИМУЛЯЦИЯ БОЕВЫХ ДЕЙСТВИЙ</div>
          <h1>WAR<span>OBSERVE</span></h1>
          <div class="intro-sub">ОПЕРАЦИЯ «МЕРИДИАН»</div>
          <p>Мир расколот. Коалиция «Атлас» и Союз «Меридиан» сошлись на двенадцати фронтах.
          Наблюдайте за линиями фронта по реальной карте мира, следите за личным составом,
          выбирайте битвы и смотрите их в 3D — или становитесь солдатом и воюйте от первого лица.</p>
          <div class="intro-feats">
            <div>${icon('globe', 18)}<b>Реальная карта</b><span>12 фронтов в Европе, Азии и Африке</span></div>
            <div>${icon('users', 18)}<b>Личный состав</b><span>Живой пересчёт сил и потерь</span></div>
            <div>${icon('swords', 18)}<b>3D-сражения</b><span>До 2000 солдат в реальном времени</span></div>
            <div>${icon('crosshair', 18)}<b>Режим солдата</b><span>Сражайтесь от первого лица</span></div>
          </div>
          <button class="intro-start" id="btnStart">${icon('play', 18)} НАЧАТЬ НАБЛЮДЕНИЕ</button>
          <div class="intro-note">Вымышленный конфликт в реальных географических координатах. Демонстрационный сценарный симулятор.</div>
        </div>
      </div>
    </div>`;
  }

  startIntros() {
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
        <div class="help-card"><h4>${icon('map', 16)} Карта и фронты</h4><p>Колесо мыши — зум, зажать ЛКМ — панорама. Клик по фронту в списке или на карте — его сектора, личный состав и потери. Режимы карты «Контроль» и «Силы» показывают принадлежность стран.</p></div>
        <div class="help-card"><h4>${icon('swords', 16)} Битвы</h4><p>Оранжевые звёзды — активные сражения. Клик по звезде открывает 3D-сцену: до 2000 солдат, окопы, артиллерия, ландшафт. Исходы просчитываются автоматически по силам сторон.</p></div>
        <div class="help-card"><h4>${icon('camera', 16)} Камеры боя</h4><p>«Кино» — режиссёрская камера сама выходит на лучшие ракурсы. «Орбита» — свободный облёт, управление мышью. «От 1-го лица» — стать солдатом.</p></div>
        <div class="help-card"><h4>${icon('crosshair', 16)} Режим солдата</h4><p>WASD — движение, Shift — бег, ЛКМ — огонь, R — перезарядка, F — артиллерия. Убивайте врагов — счёт идёт вам в статистику. Гибель: возрождение или выход в наблюдателя.</p></div>
      </div>
      <div class="help-note">${icon('info', 16)} Все названия коалиций и ход событий — вымышленные. Страны, границы и примерные параметры армий — реальные.</div>`;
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

  newGame() {
    Sound.select();
    const body = el('div', 'newgame-body');
    body.innerHTML = `<p>Начать новый сценарий? Текущий прогресс войны будет сброшен, фронты и битвы пересозданы.</p>`;
    const foot = el('div', 'modal__foot');
    const ok = el('button', 'batbtn primary', 'Начать заново');
    const cancel = el('button', 'batbtn', 'Отмена');
    foot.append(cancel, ok);
    const m = modal('Новый сценарий', body, { footer: foot });
    cancel.addEventListener('click', () => (m as any).close());
    ok.addEventListener('click', () => {
      (m as any).close();
      this.state = createInitialState(Math.floor(Math.random() * 100000));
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
      toast('Новый сценарий запущен. Фронты пересозданы.', 'info');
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
      <div class="brief-note">${icon('info', 13)} В 3D-сцене до 2000 солдат. Камера «Кино» показывает сражение как в кинохронике.</div>`;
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
    setText($('#hudDate'), fmtDate(s.hours, '2026-05-14'));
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
            <div class="intel-hero__title">Конфликт «Меридиан»</div>
            <div class="intel-hero__sub">Выберите фронт на карте для деталей</div>
          </div>
          <div class="intel-grid">
            <div><span>Активных фронтов</span><b>${active} / ${s.fronts.length}</b></div>
            <div><span>Битв в реальном времени</span><b>${s.battles.filter((b) => b.status !== 'resolved').length}</b></div>
            <div><span>Силы «Атлас»</span><b class="c-a">${fmtShort(totalA)}</b></div>
            <div><span>Силы «Меридиан»</span><b class="c-b">${fmtShort(totalB)}</b></div>
          </div>
          <div class="intel-sides">
            <div class="intel-faction intel-faction--a">
              <div class="intel-faction__emblem">A</div>
              <div><b>${FACTION_BLUE.name}</b><span>${FACTION_BLUE.countries.length} государств</span></div>
            </div>
            <div class="intel-faction intel-faction--b">
              <div class="intel-faction__emblem">M</div>
              <div><b>${FACTION_RED.name}</b><span>${FACTION_RED.countries.length} государств</span></div>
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
