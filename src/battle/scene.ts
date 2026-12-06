import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Terrain, DEFAULT_FIELD_W, DEFAULT_FIELD_D } from './terrain';
import { Army, Soldier, Team } from './army';
import { RNG, clamp, lerp, damp, fmt, fmtShort, TAU, makeNoise, easeOutCubic } from '../util';
import { Battle, BattleResult, Side } from '../data/game';
import { country } from '../data/world';
import { flagImg, icon, hexAlpha } from '../ui';
import { ERA_PALETTE, Era, battlefieldWidth } from '../data/scenarios';
import { Sound } from '../audio';

export type CameraMode = 'orbit' | 'cinematic' | 'fp';

export interface SceneOptions {
  battle: Battle;
  canvas: HTMLCanvasElement;
  onExit: () => void;
  onFinished: (res: BattleResult) => void;
  startInFP?: 'A' | 'B';
  promptFP?: boolean;
}

interface Shell {
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
  team: Team;
}
interface Boom {
  x: number; y: number; z: number; t: number; dur: number; size: number;
}

export class BattleScene {
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer | null = null;
  bloom: UnrealBloomPass | null = null;
  gradePass: ShaderPass | null = null;
  battle: Battle;
  terrain: Terrain;
  army: Army;
  opts: SceneOptions;
  clock = new THREE.Clock();
  time = 0;
  elapsed = 0;
  paused = false;
  speed = 1;
  mode: CameraMode = 'cinematic';
  autoCamT = 0;
  camShot = 0;
  shake = 0;
  // orbit camera state
  orbit = { theta: -0.9, phi: 0.9, dist: 85, target: new THREE.Vector3(0, 4, 0) };
  orbitAnim: { from: any; to: any; t: number } | null = null;
  sun: THREE.DirectionalLight;
  skyDome!: THREE.Mesh;
  clouds: THREE.Group = new THREE.Group();
  shells: Shell[] = [];
  shellMeshes: THREE.Mesh[] = [];
  booms: Boom[] = [];
  explosionGroup!: THREE.Group;
  boomPool: THREE.Mesh[] = [];
  smokeTex!: THREE.Texture;
  smokeGroup = new THREE.Group();
  particles: THREE.Points | null = null;
  particleData: any = null;
  ended = false;
  resultShown = false;
  hudRoot!: HTMLElement;
  killFeed!: HTMLElement;
  centerTip!: HTMLElement;
  endPanel: HTMLElement | null = null;
  fpsAccum = 0;
  fpsFrames = 0;
  fps = 60;
  lowQuality = false;
  rng: RNG;
  player: any = null;
  fpSide: 'A' | 'B' | null = null;
  onPlayerKills?: (n: number) => void;
  playerKills = 0;
  perSoldierA = 1;
  perSoldierB = 1;
  playerName = '';
  callArtilleryCd = 20;
  ambientGunTimer = 2;
  nightFactor = 0.35;
  aircraft: { mesh: THREE.Group; from: THREE.Vector3; to: THREE.Vector3; t: number; dur: number }[] = [];
  cameraShakeBase = 0;
  resizeObs: ResizeObserver;
  disposed = false;
  firstFrame = true;
  deathOverlay: HTMLElement | null = null;
  playerDead = false;
  cinematicDrift = 0;

  constructor(opts: SceneOptions) {
    this.opts = opts;
    this.canvas = opts.canvas;
    this.battle = opts.battle;
    this.rng = new RNG(opts.battle.seed);
    // renderer
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.32;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xa6aeb0, 0.00155);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.25, 1400);
    this.camera.position.set(0, 60, 90);
    // lighting
    const hemi = new THREE.HemisphereLight(0xbcd6ec, 0x7a6e52, 1.55);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.15);
    this.sun.position.set(-90, 120, 55);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = 130;
    this.sun.shadow.camera.left = -sc;
    this.sun.shadow.camera.right = sc;
    this.sun.shadow.camera.top = sc;
    this.sun.shadow.camera.bottom = -sc;
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 420;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.06;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    const rim = new THREE.DirectionalLight(0x8fb4d8, 0.55);
    rim.position.set(80, 40, -90);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0xd8c8a8, 0.35);
    fill.position.set(60, 30, 110);
    this.scene.add(fill);

    // terrain variant determined by battle location, landscape features by era/place
    const variant = ((this.battle.seed >>> 13) % 7 + 7) % 7;
    const era: Era = this.battle.era ?? 'modern';
    const eraInfo = ERA_PALETTE[era];
    const shown = Math.min(6000, this.battle.displayCount ?? 2000);
    const width = this.battle.fieldWidth ?? battlefieldWidth(shown);
    const depth = clamp(Math.round(width * 0.66), 150, 230);
    const isBocage = this.battle.terrainKind === 'bocage';
    const riverSide = this.battle.terrainKind === 'river';
    this.terrain = new Terrain({
      seed: this.battle.seed,
      variant,
      width,
      depth,
      era,
      features: variant,
      bocage: isBocage,
      river: riverSide,
    });
    this.scene.add(this.terrain.group);
    this.orbit.dist = Math.max(70, width * 0.46);
    this.camera.position.set(0, width * 0.30, width * 0.42);
    const strengthA = Math.max(1, this.battle.forces.A);
    const strengthB = Math.max(1, this.battle.forces.B);
    const capPerSide = clamp(shown / 2, 160, 3000);
    const cA = clamp(Math.round((strengthA / (strengthA + strengthB)) * shown), 160, Math.round(capPerSide));
    const cB = clamp(shown - cA, 160, Math.round(capPerSide));
    const totalShown = this.battle.forces.A + this.battle.forces.B;
    this.perSoldierA = this.battle.forces.A / cA;
    this.perSoldierB = this.battle.forces.B / cB;
    void totalShown;
    const armoredEra = era === 'ww2' || era === 'modern' || era === 'cold';
    const motorEra = armoredEra || era === 'interwar';
    const gunEra = era !== 'napoleonic' ? 1 : 1;
    void gunEra;
    void eraInfo;
    this.army = new Army({
      countA: clamp(cA, 200, 3000),
      countB: clamp(cB, 200, 3000),
      terrain: this.terrain,
      seed: this.battle.seed,
      era,
      tanks: armoredEra ? Math.round(clamp(shown / 340, 0, 16)) : 0,
      trucks: motorEra ? Math.round(clamp(shown / 420, 0, 12)) : 0,
      guns: era === 'napoleonic' ? 14 : era === 'acw' || era === 'crimea' ? 10 : 8,
    });
    this.scene.add(this.army.group);
    this.army.onKill = (killer, victim) => this.onKill(killer, victim);
    this.army.onShot = () => {};
    // pooled cannon-shell tracers
    const shellGeo = new THREE.SphereGeometry(0.35, 6, 5);
    const shellMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(shellGeo, shellMat);
      m.visible = false;
      this.shellMeshes.push(m);
      this.scene.add(m);
    }

    this.explosionGroup = new THREE.Group();
    this.scene.add(this.explosionGroup);
    this.buildSky();
    this.buildPost();
    this.buildHUD();
    this.setupInput();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.canvas.parentElement || this.canvas);
    this.resize();
    this.applyCameraMode(this.mode, true);
    if (opts.startInFP) {
      this.startFirstPerson(opts.startInFP);
    } else {
      // begin at the trench line for immediate immersion
      this.orbit.theta = -1.15;
      this.orbit.phi = 0.17;
      this.orbit.dist = 24;
      this.orbit.target.set(0, 2, -6);
      this.autoCamT = 0;
      this.camShot = 0;
    }
    Sound.startAmbient('battle');
    Sound.startMusic();
    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);
  }

  // ------------------------- SKY & ATMOSPHERE -------------------------
  buildSky() {
    const sunDir = this.sun.position.clone().normalize();
    const geo = new THREE.SphereGeometry(700, 32, 20);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        top: { value: new THREE.Color(0x2e4a66) },
        horizon: { value: new THREE.Color(0xb9c1c0) },
        ground: { value: new THREE.Color(0x565040) },
        sunDir: { value: sunDir },
        time: { value: 0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 top; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sunDir; uniform float time;
        float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
        float vnoise(vec2 p){
          vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(hash(i), hash(i+vec2(1.0,0.0)), f.x), mix(hash(i+vec2(0.0,1.0)), hash(i+vec2(1.0,1.0)), f.x), f.y);
        }
        float fbm(vec2 p){
          float v = 0.0, a = 0.5;
          for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + vec2(17.0, 9.0); a *= 0.5; }
          return v;
        }
        void main(){
          float h = clamp(vDir.y, -1.0, 1.0);
          vec3 col = mix(horizon, top, smoothstep(0.0, 0.62, h));
          col = mix(ground, col, smoothstep(-0.22, 0.03, h));
          float sd = max(dot(vDir, normalize(sunDir)), 0.0);
          col += vec3(1.0, 0.78, 0.5) * pow(sd, 240.0) * 2.2;
          col += vec3(1.0, 0.68, 0.42) * pow(sd, 9.0) * 0.2;
          // soft procedural cloud layer
          vec2 uv = vDir.xz / (abs(vDir.y) + 0.32);
          float n = fbm(uv * 1.1 + vec2(time * 0.006, time * 0.002));
          float n2 = fbm(uv * 2.6 - vec2(time * 0.004, 0.0));
          float cl = smoothstep(0.48, 0.82, n * 0.72 + n2 * 0.28);
          cl *= smoothstep(0.03, 0.35, h) * 0.5;
          col = mix(col, vec3(0.93, 0.93, 0.92), cl);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.skyDome = new THREE.Mesh(geo, mat);
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);

    // soft cloud sprites high up
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const c = canvas.getContext('2d')!;
    const g = c.createRadialGradient(64, 64, 4, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.5, 'rgba(230,235,240,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(canvas);
    this.smokeTex = tex;
    for (let i = 0; i < 22; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, opacity: 0.25 + Math.random() * 0.25, color: 0xdfe6ea, depthWrite: false, transparent: true });
      const s = new THREE.Sprite(mat);
      s.position.set((Math.random() - 0.5) * 900, 140 + Math.random() * 90, (Math.random() - 0.5) * 900);
      const sc = 120 + Math.random() * 220;
      s.scale.set(sc * 1.8, sc * 0.55, 1);
      this.clouds.add(s);
    }
    this.scene.add(this.clouds);

    // distant hills: two rings for parallax
    const makeRidge = (radius: number, height: number, color: number, segs: number) => {
      const g = new THREE.CylinderGeometry(radius, radius + 14, height, segs, 4, true);
      const p = g.attributes.position as THREE.BufferAttribute;
      const nz = makeNoise(radius | 0);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const a = Math.atan2(z, x);
        const top = y > 0;
        // silhouette: variable ridge heights
        const hmod = nz.fbm(Math.cos(a) * 2.2 + 7, Math.sin(a) * 2.2 - 3, 3) * 0.5 + 0.5;
        if (top) p.setY(i, y * (0.35 + hmod * 1.15));
      }
      g.computeVertexNormals();
      const m = new THREE.MeshStandardMaterial({ color, side: THREE.BackSide, roughness: 1, fog: true });
      const mesh = new THREE.Mesh(g, m);
      this.scene.add(mesh);
      return mesh;
    };
    const far = makeRidge(455, 88, 0x6f7d7c, 96);
    far.position.y = -16;
    const near = makeRidge(330, 44, 0x566252, 80);
    near.position.y = -9;

    // smoke columns in the distance
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0x2a2a2c, opacity: 0.35, transparent: true, depthWrite: false }));
      sp.position.set((Math.random() - 0.5) * 300, 40 + Math.random() * 20, (Math.random() - 0.5) * 200);
      sp.scale.set(40, 130, 1);
      this.scene.add(sp);
    }
  }

  buildPost() {
    try {
      const size = new THREE.Vector2(this.canvas.clientWidth || 800, this.canvas.clientHeight || 600);
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(size, 0.32, 0.7, 0.85);
      this.composer.addPass(this.bloom);
      const gradeShader = {
        uniforms: {
          tDiffuse: { value: null },
          vignette: { value: 0.85 },
          grain: { value: 0.028 },
          time: { value: 0 },
          contrast: { value: 1.06 },
          saturation: { value: 0.92 },
        },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);}`,
        fragmentShader: `
          uniform sampler2D tDiffuse; uniform float vignette; uniform float grain; uniform float time; uniform float contrast; uniform float saturation;
          varying vec2 vUv;
          float rand(vec2 co){ return fract(sin(dot(co, vec2(12.9898,78.233))) * 43758.5453); }
          void main(){
            vec4 col = texture2D(tDiffuse, vUv);
            // saturation
            float l = dot(col.rgb, vec3(0.299,0.587,0.114));
            col.rgb = mix(vec3(l), col.rgb, saturation);
            // contrast
            col.rgb = (col.rgb - 0.5) * contrast + 0.5;
            // vignette
            vec2 d = vUv - 0.5;
            col.rgb *= 1.0 - dot(d,d) * vignette * 0.85;
            // grain
            col.rgb += (rand(vUv*vec2(1920.0,1080.0) + time) - 0.5) * grain;
            gl_FragColor = col;
          }`,
      };
      this.gradePass = new ShaderPass(gradeShader);
      this.composer.addPass(this.gradePass);
      this.composer.addPass(new OutputPass());
    } catch (e) {
      console.warn('postprocessing unavailable', e);
      this.composer = null;
    }
  }

  // ------------------------- HUD -------------------------
  buildHUD() {
    const parent = this.canvas.parentElement!;
    this.hudRoot = document.createElement('div');
    this.hudRoot.className = 'bat-hud';
    const b = this.battle;
    const ca = country(b.attackers);
    const cb = country(b.defenders);
    const total = b.forces.A + b.forces.B;
    const scaleNote = `МАСШТАБ 1:${Math.max(1, Math.round((b.forces.A + b.forces.B) / 2000))}`;
    this.hudRoot.innerHTML = `
      <div class="bat-top">
        <button class="bat-back" title="Вернуться к карте">${icon('arrow-left', 18)}<span>Карта</span></button>
        <div class="bat-title">
          <div class="bat-title__name">${b.name}</div>
          <div class="bat-title__sub">${b.sectorName} · ${b.frontName}</div>
        </div>
        <div class="bat-versus">
          <div class="bat-side bat-side--a">
            ${flagImg(b.attackers, 18)}<span class="bat-side__name">${ca.name}</span>
            <b data-hud="aliveA">—</b><span class="bat-side__of">из ${fmt(b.forces.A)}</span>
            <div class="bat-side__bar"><i data-hud="barA" style="width:100%"></i></div>
          </div>
          <div class="bat-vs">VS</div>
          <div class="bat-side bat-side--b">
            <div class="bat-side__bar"><i data-hud="barB" style="width:100%"></i></div>
            <b data-hud="aliveB">—</b><span class="bat-side__of">из ${fmt(b.forces.B)}</span>
            ${flagImg(b.defenders, 18)}<span class="bat-side__name">${cb.name}</span>
          </div>
        </div>
        <div class="bat-clock">
          <div class="bat-clock__t" data-hud="time">00:00</div>
          <div class="bat-clock__l">ХОД БОЯ · ${scaleNote}</div>
        </div>
      </div>
      <div class="bat-tip" data-hud="tip"></div>
      <div class="bat-kills" data-hud="kills"></div>
      <div class="bat-orders">
        <div class="bat-order" data-hud="objective"><span>ЗАДАЧА</span><b>—</b></div>
        <div class="bat-ratio"><span>СООТНОШЕНИЕ СИЛ</span><div class="bat-ratio__bar"><i data-hud="ratioA"></i><i data-hud="ratioB"></i></div><b data-hud="ratio"></b></div>
      </div>
      <div class="bat-bottom">
        <div class="bat-cams">
          <button data-cam="orbit" class="batbtn">${icon('camera', 16)}<span>Орбита</span></button>
          <button data-cam="cinematic" class="batbtn active">${icon('eye', 16)}<span>Кино</span></button>
          <button data-cam="fp" class="batbtn">${icon('crosshair', 16)}<span>От 1-го лица</span></button>
        </div>
        <div class="bat-speed">
          <button data-speed="0" class="batbtn">${icon('pause', 15)}</button>
          <button data-speed="0.5" class="batbtn">×0.5</button>
          <button data-speed="1" class="batbtn active">×1</button>
          <button data-speed="2" class="batbtn">×2</button>
          <button data-speed="4" class="batbtn">×4</button>
        </div>
        <div class="bat-utils">
          <button data-act="mute" class="batbtn" title="Звук">${icon('volume', 16)}</button>
          <button data-act="quality" class="batbtn" title="Качество">HQ</button>
          <button data-act="help" class="batbtn" title="Управление">?</button>
        </div>
      </div>
      <div class="bat-crosshair" data-hud="crosshair"><i></i><i></i><i></i><i></i><b></b></div>
      <div class="bat-hint" data-hud="hint"></div>
      <div class="bat-fp-ui" data-hud="fpui" style="display:none">
        <div class="fp-hp"><span>ЗДОРОВЬЕ</span><div class="fp-hp__bar"><i data-hud="hp"></i></div><b data-hud="hpnum"></b></div>
        <div class="fp-weapon">
          <div class="fp-weapon__name">АКМ «ВЕТЕРАН»</div>
          <div class="fp-weapon__ammo"><b data-hud="ammo">30</b>/90</div>
        </div>
        <div class="fp-abilities">
          <div class="fp-ab" data-ab="sprint"><kbd>SHIFT</kbd> Бег</div>
          <div class="fp-ab" data-ab="art"><kbd>F</kbd> Арт. удар</div>
          <div class="fp-ab" data-ab="exit"><kbd>ESC</kbd> Выход</div>
        </div>
      </div>
    `;
    parent.appendChild(this.hudRoot);
    this.killFeed = this.hudRoot.querySelector('[data-hud="kills"]') as HTMLElement;
    this.centerTip = this.hudRoot.querySelector('[data-hud="tip"]') as HTMLElement;
    const tip = this.hudRoot.querySelector('[data-hud="tip"]') as HTMLElement;
    tip.textContent = 'Нажмите на карте на любую битву — и смотрите её в 3D. Здесь вы наблюдаете за сражением в реальном времени.';
    setTimeout(() => {
      if (tip) tip.classList.add('hide');
    }, 6000);
    this.hudRoot.querySelector('.bat-back')!.addEventListener('click', () => {
      Sound.click();
      this.opts.onExit();
    });
    this.hudRoot.querySelectorAll('[data-cam]').forEach((btn) => {
      btn.addEventListener('click', () => {
        Sound.click();
        const m = (btn as HTMLElement).dataset.cam as CameraMode;
        if (m === 'fp') {
          this.showFpChoice();
          return;
        }
        this.applyCameraMode(m);
      });
    });
    this.hudRoot.querySelectorAll('[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        Sound.click();
        const v = parseFloat((btn as HTMLElement).dataset.speed!);
        this.setSpeed(v);
      });
    });
    this.hudRoot.querySelector('[data-act="mute"]')!.addEventListener('click', () => {
      Sound.enabled = !Sound.enabled;
      Sound.click();
      (this.hudRoot.querySelector('[data-act="mute"]') as HTMLElement).classList.toggle('off', !Sound.enabled);
    });
    this.hudRoot.querySelector('[data-act="quality"]')!.addEventListener('click', () => {
      Sound.click();
      this.lowQuality = !this.lowQuality;
      this.renderer.setPixelRatio(this.lowQuality ? Math.min(1, window.devicePixelRatio || 1) : Math.min(window.devicePixelRatio || 1, 1.75));
      this.renderer.shadowMap.enabled = !this.lowQuality;
      this.scene.traverse((o) => {
        const m = o as any;
        if (m.isMesh) m.castShadow = m.castShadow && !this.lowQuality;
      });
      this.resize();
      (this.hudRoot.querySelector('[data-act="quality"]') as HTMLElement).textContent = this.lowQuality ? 'LQ' : 'HQ';
    });
    this.hudRoot.querySelector('[data-act="help"]')!.addEventListener('click', () => this.showHelp());
  }

  showHelp() {
    const d = document.createElement('div');
    d.className = 'bat-help';
    d.innerHTML = `
      <div class="bat-help__box">
        <h3>Управление</h3>
        <div class="bat-help__grid">
          <div><kbd>ЛКМ + мышь</kbd><span>Вращение камеры</span></div>
          <div><kbd>Колесо</kbd><span>Приближение</span></div>
          <div><kbd>ПКМ + мышь</kbd><span>Перемещение цели</span></div>
          <div><kbd>C</kbd><span>Сменить камеру</span></div>
          <div><kbd>Space</kbd><span>Пауза / продолжить</span></div>
          <div><kbd>Tab</kbd><span>Режим «от первого лица»</span></div>
          <div><kbd>F (в FP)</kbd><span>Вызвать артиллерию</span></div>
          <div><kbd>Esc</kbd><span>Выход из боя</span></div>
        </div>
        <button class="batbtn bat-help__ok">Понятно</button>
      </div>`;
    this.hudRoot.appendChild(d);
    d.addEventListener('click', (e) => {
      if (e.target === d || (e.target as HTMLElement).classList.contains('bat-help__ok')) d.remove();
    });
  }

  showFpChoice() {
    if (this.fpSide) {
      this.exitFP();
      return;
    }
    const d = document.createElement('div');
    d.className = 'bat-help';
    const b = this.battle;
    d.innerHTML = `
      <div class="bat-help__box bat-choose">
        <h3>За какую сторону воевать?</h3>
        <p>Вы станете солдатом в окопах и будете сражаться от первого лица.</p>
        <div class="bat-choose__sides">
          <button data-side="A">${flagImg(b.attackers, 26)}<b>${country(b.attackers).name}</b><span>Атлас</span></button>
          <button data-side="B">${flagImg(b.defenders, 26)}<b>${country(b.defenders).name}</b><span>Меридиан</span></button>
        </div>
        <button class="batbtn bat-help__ok">Отмена</button>
      </div>`;
    this.hudRoot.appendChild(d);
    d.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === d || t.classList.contains('bat-help__ok')) d.remove();
      const side = t.closest('[data-side]') as HTMLElement;
      if (side) {
        d.remove();
        this.startFirstPerson(side.dataset.side as 'A' | 'B');
      }
    });
  }

  setSpeed(v: number) {
    this.speed = v;
    this.paused = v === 0;
    this.hudRoot.querySelectorAll('[data-speed]').forEach((b) => b.classList.toggle('active', parseFloat((b as HTMLElement).dataset.speed!) === v));
  }

  applyCameraMode(m: CameraMode, initial = false) {
    if (this.fpSide && m !== 'fp') this.exitFP();
    this.mode = m;
    this.hudRoot.querySelectorAll('[data-cam]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.cam === m));
    this.hudRoot.classList.toggle('fp', m === 'fp');
    const fpui = this.hudRoot.querySelector('[data-hud="fpui"]') as HTMLElement;
    if (fpui) fpui.style.display = m === 'fp' ? 'flex' : 'none';
    const ch = this.hudRoot.querySelector('[data-hud="crosshair"]') as HTMLElement;
    if (ch) ch.style.display = m === 'fp' ? 'block' : 'none';
    if (m === 'cinematic') {
      this.autoCamT = 999;
      this.camShot = -1;
    }
    if (m === 'orbit' && !this.fpSide) {
      this.camera.fov = 55;
      this.camera.updateProjectionMatrix();
    }
    if (m === 'orbit' && !initial) {
      this.orbitAnim = {
        from: { theta: this.orbit.theta, phi: this.orbit.phi, dist: this.orbit.dist },
        to: { theta: this.orbit.theta + 0.4, phi: 0.82, dist: 78 },
        t: 0,
      };
    }
  }

  startFirstPerson(side: 'A' | 'B') {
    this.fpSide = side;
    this.mode = 'fp';
    this.orbitAnim = null;
    this.hudRoot.querySelectorAll('[data-cam]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.cam === 'fp'));
    this.hudRoot.classList.add('fp');
    const fpui = this.hudRoot.querySelector('[data-hud="fpui"]') as HTMLElement;
    if (fpui) fpui.style.display = 'flex';
    // dynamic import to keep main bundle lighter
    import('../fp/player').then(({ FirstPersonPlayer }) => {
      this.player = new FirstPersonPlayer(this);
      this.player.start(side);
    });
    Sound.alarm();
  }

  exitFP() {
    this.player?.dispose();
    this.player = null;
    this.fpSide = null;
    this.hudRoot.classList.remove('fp');
    const fpui = this.hudRoot.querySelector('[data-hud="fpui"]') as HTMLElement;
    if (fpui) fpui.style.display = 'none';
    const ch = this.hudRoot.querySelector('[data-hud="crosshair"]') as HTMLElement;
    if (ch) ch.style.display = 'none';
    this.deathOverlay?.remove();
    this.deathOverlay = null;
    this.playerDead = false;
    this.applyCameraMode('cinematic');
  }

  onKill(killer: Soldier, victim: Soldier) {
    // kill feed limited
    if (Math.random() < 0.35 && this.killFeed) {
      const isA = killer.team === 0;
      const kName = killer === this.army.playerOverride ? (this.playerName || 'ВЫ') : isA ? this.randName(killer, 0) : this.randName(killer, 1);
      const vName = isA ? this.randName(victim, 1) : this.randName(victim, 0);
      const entry = document.createElement('div');
      entry.className = 'killfeed__item ' + (isA ? 'a' : 'b');
      entry.innerHTML = `<b>${kName}</b> <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4l10 10M4 4v4M4 4h4M20 4L10 14M20 4v4M20 4h-4M6 20l4-4M14 16l4 4"/></svg> <b>${vName}</b>`;
      this.killFeed.prepend(entry);
      while (this.killFeed.children.length > 5) this.killFeed.lastChild?.remove();
      setTimeout(() => entry.classList.add('fade'), 5000);
      setTimeout(() => entry.remove(), 6000);
    }
    if (killer === this.army.playerOverride) {
      this.playerKills++;
      this.onPlayerKills?.(this.playerKills);
    }
  }

  nameCache: Record<string, string> = {};
  randName(u: Soldier, team: number): string {
    const seedOff = typeof u?.seedOff === 'number' && isFinite(u.seedOff) ? u.seedOff : Math.random() * 1000;
    const key = seedOff.toFixed(0) + '_' + team;
    if (!this.nameCache[key]) {
      const f = ['Коваль', 'Мельник', 'Шевченко', 'Громов', 'Соколов', 'Лебедь', 'Орлов', 'Ткач', 'Краус', 'Беккер', 'Новак', 'Фишер', 'Смит', 'Уолкер', 'Рид', 'Хант', 'Кинг', 'Янг'];
      const r = ['ряд.', 'ефр.', 'серж.', 'ст. серж.', 'лейт.', 'кап.', 'майор'];
      this.nameCache[key] = `${r[Math.floor(seedOff) % r.length]} ${f[Math.floor(seedOff * 1.7) % f.length]}`;
    }
    return this.nameCache[key];
  }

  setupInput() {
    const c = this.canvas;
    let down = false;
    let btn = 0;
    let lx = 0, ly = 0;
    c.addEventListener('pointerdown', (e) => {
      if (this.mode === 'fp') return;
      down = true;
      btn = e.button;
      lx = e.clientX;
      ly = e.clientY;
      try { c.setPointerCapture(e.pointerId); } catch (err) {}
      if (this.mode === 'cinematic') {
        // keep the current shot as a starting point for a free orbit camera
        this.orbit.theta = this.orbitThetaFromCamera();
        this.orbit.phi = this.orbitPhiFromCamera();
        this.orbit.dist = Math.max(18, this.camera.position.distanceTo(this.orbit.target));
        this.applyCameraMode('orbit');
      }
    });
    c.addEventListener('pointermove', (e) => {
      if (!down || this.mode === 'fp') return;
      const dx = e.clientX - lx;
      const dy = e.clientY - ly;
      lx = e.clientX;
      ly = e.clientY;
      if (btn === 0) {
        this.orbit.theta -= dx * 0.005;
        this.orbit.phi = clamp(this.orbit.phi + dy * 0.004, 0.12, 1.42);
        this.orbitAnim = null;
      } else if (btn === 2) {
        const s = this.orbit.dist * 0.0016;
        const fwd = new THREE.Vector3(Math.sin(this.orbit.theta), 0, Math.cos(this.orbit.theta));
        const right = new THREE.Vector3(fwd.z, 0, -fwd.x);
        this.orbit.target.addScaledVector(right, -dx * s);
        this.orbit.target.addScaledVector(fwd, dy * s);
        this.orbit.target.x = clamp(this.orbit.target.x, -this.terrain.W / 2 + 10, this.terrain.W / 2 - 10);
        this.orbit.target.z = clamp(this.orbit.target.z, -this.terrain.D / 2 + 10, this.terrain.D / 2 - 10);
        this.orbit.target.y = clamp(this.orbit.target.y, 0, 20);
        this.orbitAnim = null;
      }
    });
    c.addEventListener('pointerup', () => (down = false));
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => {
      if (this.mode === 'fp') return;
      e.preventDefault();
      this.orbit.dist = clamp(this.orbit.dist * Math.exp(e.deltaY * 0.0012), 6, Math.max(260, this.terrain.W * 0.9));
      this.orbitAnim = null;
      if (this.mode === 'cinematic') {
        this.applyCameraMode('orbit');
        this.orbit.theta = this.orbitThetaFromCamera();
        this.orbit.phi = this.orbitPhiFromCamera();
      }
    }, { passive: false });
    window.addEventListener('keydown', this.keyHandler = this.keyHandler.bind(this));
  }

  keyHandler = (e: KeyboardEvent) => {
    if (e.code === 'Escape') {
      if (this.player) {
        this.exitFP();
        return;
      }
      this.opts.onExit();
    }
    if (e.code === 'Space' && !this.player) {
      e.preventDefault();
      this.setSpeed(this.paused ? 1 : 0);
    }
    if (e.code === 'KeyC') {
      if (this.mode === 'orbit') this.applyCameraMode('cinematic');
      else if (this.mode === 'cinematic') {
        this.applyCameraMode('orbit');
      } else this.exitFP();
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      if (this.mode === 'fp') this.exitFP();
      else this.showFpChoice();
    }
  };

  orbitThetaFromCamera(): number {
    const p = this.camera.position;
    return Math.atan2(p.x - this.orbit.target.x, p.z - this.orbit.target.z);
  }
  orbitPhiFromCamera(): number {
    const p = this.camera.position;
    const d = p.distanceTo(this.orbit.target);
    return Math.acos(clamp((p.y - this.orbit.target.y) / d, -1, 1));
  }

  // ------------------------- ARTILLERY -------------------------
  spawnArtillery(manual = false, targetX?: number, targetZ?: number) {
    const fromX = (this.rng.next() - 0.5) * 160;
    const fromZ = this.rng.chance(0.5) ? 150 : -150;
    const tx = targetX ?? (this.rng.next() - 0.5) * 120;
    const tz = targetZ ?? clamp((this.rng.next() - 0.5) * 40 + (this.rng.chance(0.5) ? 10 : -10), -40, 40);
    const y0 = this.terrain.getHeight(fromX, fromZ) + 2;
    const y1 = this.terrain.getHeight(tx, tz);
    this.shells.push({
      from: new THREE.Vector3(fromX, y0, fromZ),
      to: new THREE.Vector3(tx, y1, tz),
      t: 0,
      dur: 2.4 + this.rng.range(0, 1.4),
      team: this.rng.chance(0.5) ? 0 : 1,
    });
    // muzzle flash at origin
    Sound.boom(0.35);
  }

  explodeAt(x: number, z: number, size: number) {
    const y = this.terrain.getHeight(x, z);
    this.booms.push({ x, y, z, t: 0, dur: 1.6, size });
    // camera shake based on distance
    const camPos = this.camera.position;
    const dist = Math.hypot(camPos.x - x, camPos.z - z);
    this.shake = Math.max(this.shake, clamp(1 - dist / 90, 0, 1) * (size * 0.35));
    Sound.explosion(size * 0.9);
    // kill/damage soldiers in radius
    const r = 7 + size * 3.5;
    for (const u of this.army.units) {
      if (u.dead) continue;
      const d = Math.hypot(u.x - x, u.z - z);
      if (d < r) {
        const dmg = (1 - d / r) * 260;
        u.hp -= dmg;
        if (u.hp <= 0 && !u.dead) {
          const killer = { team: u.team === 0 ? 1 : 0, kills: 0, seedOff: Math.random() * 1000, team0: true } as any;
          this.army.kill(u, killer);
        }
      }
    }
  }

  updateShells(dt: number) {
    // shells are simulated with a simple parabolic arc
    this.shells = this.shells.filter((s) => {
      s.t += dt / s.dur;
      if (s.t >= 1) {
        this.explodeAt(s.to.x, s.to.z, s.team === 0 ? 1.0 : 0.9);
        return false;
      }
      return true;
    });
    // draw shells
    for (let i = 0; i < this.shellMeshes.length; i++) {
      const mesh = this.shellMeshes[i];
      const sh = this.shells[i];
      if (!sh) {
        mesh.visible = false;
        continue;
      }
      const t = sh.t;
      const arc = Math.sin(Math.min(1, t) * Math.PI) * 60;
      mesh.position.lerpVectors(sh.from, sh.to, t);
      mesh.position.y += arc;
      mesh.visible = true;
    }
    // ambient artillery
    this.ambientGunTimer -= dt;
    if (this.ambientGunTimer <= 0 && !this.ended) {
      this.ambientGunTimer = this.rng.range(4, 11);
      this.spawnArtillery();
      if (this.rng.chance(0.3)) setTimeout(() => this.spawnArtillery(), 300);
    }
  }

  updateBooms(dt: number) {
    const now = performance.now();
    for (const b of this.booms) {
      if (b.t === 0) this.spawnBoomVisual(b);
      b.t += dt;
    }
    // update boom sprites via their userData
    this.explosionGroup.children.forEach((c) => {
      const ud = c.userData;
      if (!ud.boom) return;
      const b: Boom = ud.boom;
      const t = clamp(b.t / b.dur, 0, 1);
      if (t >= 1) {
        c.visible = false;
        return;
      }
      if (ud.type === 'sphere') {
        const s = 1 + easeOutCubic(t) * 9 * b.size;
        c.scale.setScalar(s);
        const smat = (c as THREE.Mesh).material as THREE.MeshBasicMaterial;
        smat.opacity = (1 - t) * 0.9;
        (c as THREE.Mesh).position.set(b.x, b.y + 1.5 + t * 2, b.z);
        smat.color.setHSL(lerp(0.09, 0.0, t), 1, lerp(0.75, 0.1, t));
      } else if (ud.type === 'smoke') {
        const s = 1 + easeOutCubic(t) * 5 * b.size;
        (c as THREE.Sprite).scale.set(s * 3, s * 4, 1);
        (c as THREE.Sprite).material.opacity = (1 - t) * 0.35;
        c.position.set(b.x, b.y + 2 + t * 12, b.z);
      } else if (ud.type === 'ring') {
        const s = 1 + easeOutCubic(t) * 10 * b.size;
        c.scale.set(s, s, s);
        (c as THREE.Mesh).rotation.x = -Math.PI / 2;
        c.position.set(b.x, b.y + 0.3, b.z);
        ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.5;
      } else if (ud.type === 'flash') {
        (c as THREE.PointLight).intensity = (1 - t) * 120 * b.size;
        c.position.set(b.x, b.y + 4, b.z);
      }
    });
    this.booms = this.booms.filter((b) => b.t < b.dur);
    void now;
  }

  spawnBoomVisual(b: Boom) {
    // find free objects of each type
    const types = ['sphere', 'smoke', 'ring', 'flash'];
    for (const type of types) {
      let obj = this.explosionGroup.children.find((c) => !c.visible && c.userData.type === type) as THREE.Object3D | undefined;
      if (!obj) {
        if (type === 'sphere') {
          const mm = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffaa33, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
          obj = mm;
        } else if (type === 'smoke') {
          obj = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.smokeTex, color: 0x2c2a28, transparent: true, opacity: 0.35, depthWrite: false }));
        } else if (type === 'ring') {
          const mm = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.1, 32), new THREE.MeshBasicMaterial({ color: 0xffcf9a, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
          mm.rotation.x = -Math.PI / 2;
          obj = mm;
        } else {
          const l = new THREE.PointLight(0xffb070, 0, 80, 2);
          obj = l;
        }
        obj.userData.type = type;
        this.explosionGroup.add(obj);
      }
      obj.visible = true;
      obj.userData.boom = b;
      if (type === 'sphere') {
        (obj as THREE.Mesh).position.set(b.x, b.y + 1.5, b.z);
      } else if (type === 'ring') {
        (obj as THREE.Mesh).position.set(b.x, b.y + 0.3, b.z);
      } else if (type === 'flash') {
        (obj as THREE.PointLight).position.set(b.x, b.y + 4, b.z);
      } else {
        (obj as THREE.Sprite).position.set(b.x, b.y + 2, b.z);
      }
    }
    // debris particles - simple points burst
    this.spawnDebris(b.x, b.y, b.z, b.size);
  }

  spawnDebris(x: number, y: number, z: number, size: number) {
    const n = Math.min(40, Math.floor(18 * size));
    const positions = new Float32Array(n * 3);
    const vels: number[] = [];
    for (let i = 0; i < n; i++) {
      positions[i * 3] = x;
      positions[i * 3 + 1] = y + 1;
      positions[i * 3 + 2] = z;
      const ang = Math.random() * TAU;
      const sp = 3 + Math.random() * 8 * size;
      vels.push(Math.cos(ang) * sp, 4 + Math.random() * 9, Math.sin(ang) * sp);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({ color: 0x7a5a3a, size: 0.35, transparent: true, opacity: 1, depthWrite: false });
    const pts = new THREE.Points(geo, mat);
    this.scene.add(pts);
    const start = this.time;
    const dur = 2.4;
    const upd = () => {
      const t = this.time - start;
      if (t > dur || this.disposed) {
        this.scene.remove(pts);
        geo.dispose();
        mat.dispose();
        return;
      }
      const arr = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < n; i++) {
        const vx = vels[i * 3], vy = vels[i * 3 + 1], vz = vels[i * 3 + 2];
        arr.setX(i, arr.getX(i) + vx * 0.016);
        arr.setY(i, arr.getY(i) + (vy - t * 9.8) * 0.016);
        arr.setZ(i, arr.getZ(i) + vz * 0.016);
      }
      arr.needsUpdate = true;
      mat.opacity = 1 - t / dur;
      requestAnimationFrame(upd);
    };
    requestAnimationFrame(upd);
  }

  // ------------------------- CAMERA -------------------------
  updateCamera(dt: number) {
    if (this.mode === 'fp' && this.player) return;
    if (this.mode === 'cinematic') {
      this.updateCinematic(dt);
    } else {
      this.orbitAnimUpdate(dt);
      const o = this.orbit;
      const x = o.target.x + o.dist * Math.cos(o.phi) * Math.sin(o.theta);
      const y = o.target.y + o.dist * Math.sin(o.phi);
      const z = o.target.z + o.dist * Math.cos(o.phi) * Math.cos(o.theta);
      this.camera.position.lerp(new THREE.Vector3(x, y, z), 0.15);
      this.camera.lookAt(o.target);
    }
    // shake
    if (this.shake > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.camera.position.z += (Math.random() - 0.5) * this.shake;
      this.shake = damp(this.shake, 0, 6, dt);
    }
  }

  orbitAnimUpdate(dt: number) {
    if (!this.orbitAnim) return;
    this.orbitAnim.t += dt * 1.4;
    const t = easeOutCubic(clamp(this.orbitAnim.t, 0, 1));
    this.orbit.theta = lerp(this.orbitAnim.from.theta, this.orbitAnim.to.theta, t);
    this.orbit.phi = lerp(this.orbitAnim.from.phi, this.orbitAnim.to.phi, t);
    this.orbit.dist = lerp(this.orbitAnim.from.dist, this.orbitAnim.to.dist, t);
    if (this.orbitAnim.t >= 1) this.orbitAnim = null;
  }

  updateCinematic(dt: number) {
    this.autoCamT += dt;
    this.cinematicDrift += dt;
    // drift target slowly over the battlefield
    const t = this.cinematicDrift * 0.02;
    this.orbit.target.x = Math.sin(t) * 28;
    this.orbit.target.z = Math.cos(t * 0.7) * 10;
    this.orbit.target.y = 2;
    if (this.autoCamT > 11) {
      this.autoCamT = 0;
      this.camShot = (this.camShot + 1) % 5;
      const shots = [
        { theta: -1.15, phi: 0.17, dist: 24 }, // низкий взгляд вдоль линии окопов
        { theta: 0.55, phi: 0.95, dist: 95 },  // обзор сверху
        { theta: -0.35, phi: 0.42, dist: 46 }, // фланговый
        { theta: 2.35, phi: 0.14, dist: 17 },  // у самой земли
        { theta: -1.6, phi: 0.72, dist: 70 },  // обратный
      ];
      const s = shots[this.camShot];
      this.orbitAnim = {
        from: { theta: this.orbit.theta, phi: this.orbit.phi, dist: this.orbit.dist },
        to: { theta: s.theta, phi: s.phi, dist: s.dist },
        t: 0,
      };
    }
    this.orbitAnimUpdate(dt * 0.5);
    // slow orbit drift
    this.orbit.theta += dt * 0.012;
    const o = this.orbit;
    const x = o.target.x + o.dist * Math.cos(o.phi) * Math.sin(o.theta);
    const y = o.target.y + o.dist * Math.sin(o.phi);
    const z = o.target.z + o.dist * Math.cos(o.phi) * Math.cos(o.theta);
    this.camera.position.lerp(new THREE.Vector3(x, y, z), 1 - Math.exp(-3 * dt));
    this.camera.lookAt(o.target);
  }

  // ------------------------- MAIN LOOP -------------------------
  lastError = '';
  frameCount = 0;
  animate() {
    if (this.disposed) return;
    requestAnimationFrame(this.animate);
    this.frameCount++;
    try {
      this.frame();
    } catch (e: any) {
      this.lastError = String(e && e.stack || e).slice(0, 900);
      if (this.frameCount < 3) console.error('battle frame error', e);
    }
  }

  frame() {
    {
    const dtReal = Math.min(0.05, this.clock.getDelta());
    this.time += dtReal;
    const simDt = this.paused ? 0 : dtReal * this.speed;
    this.elapsed += simDt;
    // FPS
    this.fpsAccum += dtReal;
    this.fpsFrames++;
    if (this.fpsAccum > 1) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      if (this.fps < 38 && !this.lowQuality && !this.firstFrame && this.fpsAccum > 0) this.degradeQuality();
    }
    this.firstFrame = false;

    if (this.army) this.army.update(simDt, this.time);
    if (!this.paused) {
      this.updateShells(simDt);
      this.updateBooms(simDt);
    }
    this.updateCamera(dtReal);
    if (this.mode !== 'fp') {
      this.camera.position.y = Math.max(this.camera.position.y, this.terrain.getHeight(this.camera.position.x, this.camera.position.z) + 1.4);
    }
    // sun follows target for shadows
    this.sun.position.set(this.orbit.target.x - 90, 130, this.orbit.target.z + 55);
    this.sun.target.position.set(this.orbit.target.x, 0, this.orbit.target.z);
    // clouds drift
    this.clouds.position.x = Math.sin(this.time * 0.005) * 30;
    // sky
    (this.skyDome.material as THREE.ShaderMaterial).uniforms.time.value = this.time;
    this.skyDome.position.copy(this.camera.position);
    // grade
    if (this.gradePass) {
      this.gradePass.uniforms.time.value = this.time;
      const dmg = this.player?.damageFlash ?? 0;
      this.gradePass.uniforms.vignette.value = 1.0 + dmg * 2.2;
    }
    if (this.player) this.player.update(dtReal, 1);
    this.updateHUD(dtReal);
    this.checkEnd();
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    }
  }

  degradeQuality() {
    this.lowQuality = true;
    // software / weak GPUs: half resolution and no bloom — the single biggest render win
    this.renderer.setPixelRatio(0.75);
    this.renderer.shadowMap.enabled = false;
    this.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = false;
    });
    if (this.bloom) this.bloom.enabled = false;
    const q = this.hudRoot.querySelector('[data-act="quality"]') as HTMLElement;
    if (q) q.textContent = 'LQ';
    // notified in HUD button
  }

  updateHUD(dt: number) {
    const aA = this.army.aliveCount(0);
    const aB = this.army.aliveCount(1);
    const tA = this.army.totalCount(0);
    const tB = this.army.totalCount(1);
    const q = (s: string) => this.hudRoot.querySelector(`[data-hud="${s}"]`) as HTMLElement;
    const set = (s: string, v: string) => { const e = q(s); if (e) e.textContent = v; };
    // live personnel in strategic scale (л/с), matching the mission brief
    const pA = Math.round((aA / Math.max(1, tA)) * this.battle.forces.A);
    const pB = Math.round((aB / Math.max(1, tB)) * this.battle.forces.B);
    set('aliveA', fmt(pA));
    set('aliveB', fmt(pB));
    const barA = q('barA'), barB = q('barB');
    if (barA) barA.style.width = `${clamp((aA / tA) * 100, 0, 100)}%`;
    if (barB) barB.style.width = `${clamp((aB / tB) * 100, 0, 100)}%`;

    const simMins = Math.floor(this.elapsed / 30);
    set('time', `${String(Math.floor(simMins / 60)).padStart(2, '0')}:${String(simMins % 60).padStart(2, '0')}`);
    const ratioA = q('ratioA'), ratioB = q('ratioB');
    if (ratioA && ratioB) {
      const total = aA + aB || 1;
      ratioA.style.width = `${(aA / total) * 100}%`;
      ratioB.style.width = `${(aB / total) * 100}%`;
    }
    set('ratio', `${fmtShort(aA)} : ${fmtShort(aB)}`);
    const obj = q('objective');
    if (obj) {
      const b = obj.querySelector('b');
      if (b) b.textContent = this.ended ? (this.army.aliveCount(0) > this.army.aliveCount(1) ? 'ПОБЕДА «АТЛАС»' : 'ПОБЕДА «МЕРИДИАН»') : this.ended ? 'БОЙ ЗАВЕРШЁН' : 'УДЕРЖАТЬ ПОЗИЦИИ · ВЫБИТЬ ПРОТИВНИКА';
    }
    void pA; void pB;
    if (this.player) this.player.updateHUD();
    // ambient gunfire audio occasionally
    this.ambientGunTimer -= dt * (this.paused ? 0 : this.speed);
  }

  checkEnd() {
    if (this.ended) {
      if (!this.resultShown && this.ended) this.showEnd();
      return;
    }
    if (!this.army) return;
    const aA = this.army.aliveCount(0);
    const aB = this.army.aliveCount(1);
    const tA = this.army.totalCount(0);
    const tB = this.army.totalCount(1);
    const ended = aA <= Math.max(6, tA * 0.06) || aB <= Math.max(6, tB * 0.06) || this.elapsed > 420;
    if (ended) {
      this.ended = true;
      this.computeResult();
    }
  }

  result: BattleResult | null = null;
  computeResult() {
    // The battle outcome follows the strategic model (units that survive the
    // RTS give a small bonus to their side), casualties come from expected values.
    const liveA = this.army.aliveCount(0) / Math.max(1, this.army.totalCount(0));
    const liveB = this.army.aliveCount(1) / Math.max(1, this.army.totalCount(1));
    const pA = clamp(this.battle.outcome.winProbA + (liveA - liveB) * 0.3, 0.03, 0.97);
    const aWins = this.rng.next() < pA;
    const winner: Side = aWins ? 'A' : 'B';
    const winFac = aWins ? clamp(0.82 + Math.abs(pA - 0.5) * 0.24, 0.82, 1.02) : clamp(1.04 + (0.5 - pA) * 0.22, 1.04, 1.2);
    const loseFac = aWins ? clamp(1.1 + (0.5 - pA) * 0.2, 1.08, 1.22) : clamp(0.88 + Math.abs(pA - 0.5) * 0.2, 0.88, 1.02);
    const lossA = Math.round(this.battle.expectedLoss.A * (aWins ? loseFac : winFac));
    const lossB = Math.round(this.battle.expectedLoss.B * (aWins ? winFac : loseFac));
    const mvp = this.army.units.reduce((best, u) => (u.kills > best.kills ? u : best), this.army.units[0]);
    this.result = {
      winner,
      lossA,
      lossB,
      durationHours: Math.max(1, Math.round(this.elapsed / 60) + Math.round(this.battle.outcome.durationHours * 0.45)),
      resolvedHours: 0,
      mvpName: mvp ? `${this.randName(mvp, mvp.team)} — ${mvp.kills} уничт.` : '—',
      playerKills: this.playerKills,
    };
    if (this.player) this.result.playerName = this.playerName;
    this.opts.onFinished(this.result);
    Sound[winner === 'A' ? 'victory' : 'defeat']();
  }

  showEnd() {
    if (this.resultShown || !this.result) return;
    this.resultShown = true;
    const r = this.result;
    const b = this.battle;
    const panel = document.createElement('div');
    panel.className = 'bat-end';
    const winA = r.winner === 'A';
    panel.innerHTML = `
      <div class="bat-end__box">
        <div class="bat-end__tag">${icon('trophy', 16)} БОЙ ЗАВЕРШЁН</div>
        <h2>${b.name}</h2>
        <div class="bat-end__winner ${winA ? 'a' : 'b'}">
          ${flagImg(winA ? b.attackers : b.defenders, 34)}
          <div><span>ПОБЕДА</span><b>${country(winA ? b.attackers : b.defenders).name}</b></div>
        </div>
        <div class="bat-end__stats">
          <div><span>Потери «Атлас»</span><b>${fmt(r.lossA)}</b></div>
          <div><span>Потери «Меридиан»</span><b>${fmt(r.lossB)}</b></div>
          <div><span>Длительность</span><b>${r.durationHours} ч</b></div>
          <div><span>Лучший боец</span><b>${r.mvpName}</b></div>
          ${this.playerKills ? `<div><span>Ваши уничтожения</span><b class="hl">${this.playerKills}</b></div>` : ''}
        </div>
        <div class="bat-end__actions">
          <button class="batbtn primary" data-end="map">${icon('map', 16)} К карте</button>
          <button class="batbtn" data-end="watch">${icon('eye', 16)} Наблюдать дальше</button>
          <button class="batbtn" data-end="fight">${icon('crosshair', 16)} Стать солдатом</button>
        </div>
      </div>`;
    this.hudRoot.appendChild(panel);
    this.endPanel = panel;
    setTimeout(() => {
      if (panel.isConnected && this.resultShown) {
        panel.style.transition = 'opacity .6s';
        panel.style.opacity = '0';
        setTimeout(() => panel.remove(), 700);
      }
    }, 45000);
    panel.querySelector('[data-end="map"]')!.addEventListener('click', () => this.opts.onExit());
    panel.querySelector('[data-end="watch"]')!.addEventListener('click', () => {
      panel.remove();
      this.ended = true;
      this.resultShown = true;
      this.setSpeed(2);
    });
    panel.querySelector('[data-end="fight"]')!.addEventListener('click', () => {
      panel.remove();
      this.showFpChoice();
    });
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = parent?.clientWidth || window.innerWidth;
    const h = parent?.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) this.composer.setSize(w, h);
    if (this.bloom) this.bloom.resolution.set(w, h);
  }

  dispose() {
    this.disposed = true;
    if (document.pointerLockElement === this.canvas) document.exitPointerLock?.();
    this.resizeObs.disconnect();
    window.removeEventListener('keydown', this.keyHandler);
    this.player?.dispose();
    Sound.stopAmbient();
    this.scene.traverse((o) => {
      const m = o as any;
      if (m.geometry) m.geometry.dispose?.();
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((x: any) => x.dispose?.());
        else m.material.dispose?.();
      }
    });
    this.renderer.dispose();
    this.hudRoot.remove();
  }
}
