import * as THREE from 'three';
import { Terrain } from './terrain';
import { RNG, clamp, lerp, TAU, easeOutCubic } from '../util';
import { ERA_PALETTE, Era } from '../data/scenarios';

export type Team = 0 | 1; // 0 = A (blue), 1 = B (red)

export type UnitState = 'advance' | 'fight' | 'retreat' | 'down' | 'hold' | 'flee' | 'dead';

const MAX_UNITS = 3000;
const ACTIVE_PER_TEAM = 3000;

// Soldier AI state
export interface Soldier {
  team: Team;
  x: number; z: number; y: number;
  vx: number; vz: number;
  heading: number;
  hp: number;
  maxHp: number;
  state: UnitState;
  stateT: number; // time in state
  targetEnemy: number; // index in global array
  fireCd: number;
  aim: number;
  speed: number;
  walkPhase: number;
  anim: number; // walk blend
  dead: boolean;
  deadT: number;
  fallDir: number;
  rank: number; // 0 front line, 1 support
  squad: number;
  tint: number;
  muzzleT: number;
  alive: boolean;
  seedOff: number;
  // record of kills for MVP
  kills: number;
  morale: number;
}

export interface ArmyConfig {
  countA: number;
  countB: number;
  terrain: Terrain;
  seed: number;
  /** uniform era — changes helmets/rifle colours and tank props */
  era?: string;
  /** number of tanks per team (0 disables) */
  tanks?: number;
  /** number of trucks per team (motorisation) */
  trucks?: number;
  /** number of field guns per team */
  guns?: number;
}

interface Flash {
  x: number; y: number; z: number; t: number; life: number;
}

export class Army {
  units: Soldier[] = [];
  terrain: Terrain;
  group = new THREE.Group();
  cfg: ArmyConfig;
  rng: RNG;
  // instanced meshes parts
  bodies!: THREE.InstancedMesh;
  heads!: THREE.InstancedMesh;
  helmets!: THREE.InstancedMesh;
  legsL!: THREE.InstancedMesh;
  legsR!: THREE.InstancedMesh;
  armsL!: THREE.InstancedMesh;
  armsR!: THREE.InstancedMesh;
  rifles!: THREE.InstancedMesh;
  // global instance capacity and mapping
  cap = ACTIVE_PER_TEAM * 2;
  flashMesh: THREE.InstancedMesh;
  flashes: Flash[] = [];
  bloodMesh: THREE.InstancedMesh;
  bloodPool: { x: number; y: number; z: number; life: number }[] = [];
  maxAliveA = 0;
  maxAliveB = 0;
  tracers: { from: THREE.Vector3; to: THREE.Vector3; t: number; team: Team }[] = [];
  tracerMesh: THREE.InstancedMesh;
  onKill?: (killer: Soldier, victim: Soldier) => void;
  onShot?: (x: number, z: number) => void;
  playerOverride: Soldier | null = null;
  paused = false;
  moraleA = 0.85;
  moraleB = 0.85;
  casualtiesA = 0;
  casualtiesB = 0;
  retreatThreshold = 0.42;
  /** spatial grid sizing, recomputed when the field/army size changes */
  gridCell = 12;
  gridW = 24;
  gridH = 17;
  /** per-unit cached palette (no Color churn in the hot loop) */
  cachedPal: { body: THREE.Color; helm: THREE.Color; legs: THREE.Color }[] = [];
  palA!: { body: THREE.Color; helm: THREE.Color; legs: THREE.Color };
  palB!: { body: THREE.Color; helm: THREE.Color; legs: THREE.Color };
  /** visual refresh cadence for big armies (every N update ticks) */
  visualEvery = 1;
  visualTick = 0;
  updateTick = 0;

  /** Scale-dependent tuning: grid size, visual refresh, shadow budget. */
  tuneForScale() {
    const W = this.terrain.W, D = this.terrain.D;
    this.gridCell = 12;
    this.gridW = Math.ceil(W / this.gridCell) + 2;
    this.gridH = Math.ceil(D / this.gridCell) + 2;
    const n = this.cfg.countA + this.cfg.countB;
    // above ~3000 men, refresh instance colours less often and drop shadow casting
    this.visualEvery = n > 4200 ? 3 : n > 2400 ? 2 : 1;
    // only bodies cast shadows; limbs/heads/helmets/rifles all stay off (big win)
    for (const m of [this.bodies, this.heads, this.helmets, this.legsL, this.legsR, this.armsL, this.armsR, this.rifles]) {
      m.castShadow = false;
    }
    if (n <= 2400) {
      this.bodies.castShadow = true;
    }
    this.heavy = n > 3000;
  }

  /** 6000-man battles: cheap particle streams and coarser targeting */
  heavy = false;
  launchParity = 0;
  /** last simulation time, for stateless animations */
  timeRef = 0;

  constructor(cfg: ArmyConfig) {
    this.cfg = cfg;
    this.terrain = cfg.terrain;
    this.rng = new RNG(cfg.seed ^ 0xabc);
    this.buildInstances();
    this.tuneForScale();
    this.spawn(cfg.countA, cfg.countB);
    // flash / blood / tracer meshes
    const flashGeo = new THREE.PlaneGeometry(1.1, 1.1);
    const flashMat = new THREE.MeshBasicMaterial({ color: 0xffc55e, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.flashMesh = new THREE.InstancedMesh(flashGeo, flashMat, 256);
    this.flashMesh.frustumCulled = false;
    this.flashMesh.count = 0;
    this.group.add(this.flashMesh);
    const bloodGeo = new THREE.CircleGeometry(0.55, 10);
    bloodGeo.rotateX(-Math.PI / 2);
    const bloodMat = new THREE.MeshBasicMaterial({ color: 0x5a0f0f, transparent: true, opacity: 0.6, depthWrite: false });
    this.bloodMesh = new THREE.InstancedMesh(bloodGeo, bloodMat, 512);
    this.bloodMesh.count = 0;
    this.bloodMesh.frustumCulled = false;
    this.group.add(this.bloodMesh);
    const tg = new THREE.CylinderGeometry(0.012, 0.012, 1, 3);
    tg.translate(0, 0.5, 0);
    tg.rotateZ(Math.PI / 2);
    const tm = new THREE.MeshBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    this.tracerMesh = new THREE.InstancedMesh(tg, tm, 256);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.count = 0;
    this.group.add(this.tracerMesh);
    this.buildVehicles();
  }

  /** Tanks, trucks and field guns parked behind each line. */
  buildVehicles() {
    const cfg = this.cfg;
    const tanks = cfg.tanks ?? 0;
    const trucks = cfg.trucks ?? 0;
    const guns = cfg.guns ?? 0;
    if (!tanks && !trucks && !guns) return;
    const rng = this.rng;
    const W = this.terrain.W;
    const D = this.terrain.D;
    const forTeam = (team: Team) => {
      const dir = team === 0 ? -1 : 1;
      const color = team === 0 ? 0x47523c : 0x6b5a3c;
      const dark = 0x2b2b25;
      const hullMat = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.3 });
      const trackMat = new THREE.MeshStandardMaterial({ color: dark, roughness: 1 });
      const place = (i: number, count: number, zBack: number) => {
        const span = W * 0.72;
        const x = -span / 2 + (span * (i + 0.5)) / count + rng.range(-2, 2);
        const z = dir * zBack + rng.range(-1.5, 1.5);
        return { x: clamp(x, -W / 2 + 8, W / 2 - 8), z: clamp(z, -D / 2 + 6, D / 2 - 6) };
      };
      for (let i = 0; i < tanks; i++) {
        const p = place(i, tanks, D * 0.34);
        const g = new THREE.Group();
        const hull = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.0, 7.2), hullMat);
        hull.position.y = 1.15;
        hull.castShadow = true;
        g.add(hull);
        const turret = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.5, 1.0, 8), hullMat);
        turret.position.set(0, 1.95, -0.4);
        turret.castShadow = true;
        g.add(turret);
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 5.6, 6), trackMat);
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(0, 2.05, -3.2);
        g.add(barrel);
        for (const sx of [-2.1, 2.1]) {
          const tr = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.25, 7.6), trackMat);
          tr.position.set(sx, 0.62, 0);
          tr.castShadow = true;
          g.add(tr);
        }
        g.position.set(p.x, this.terrain.getHeight(p.x, p.z), p.z);
        g.rotation.y = dir > 0 ? Math.PI : 0;
        g.rotation.y += rng.range(-0.18, 0.18);
        g.userData.isVehicle = true;
        g.userData.team = team;
        this.group.add(g);
      }
      for (let i = 0; i < trucks; i++) {
        const p = place(i, Math.max(trucks, 1) + 1, D * 0.42);
        const g = new THREE.Group();
        const bed = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.5, 6.4), hullMat);
        bed.position.y = 1.4;
        bed.castShadow = true;
        g.add(bed);
        const cab = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.2, 1.8), trackMat);
        cab.position.set(0, 1.35, -3.0);
        g.add(cab);
        const canvasTop = new THREE.Mesh(
          new THREE.CylinderGeometry(1.15, 1.15, 5.0, 10, 1, true, 0, Math.PI),
          new THREE.MeshStandardMaterial({ color: 0x6a6a55, roughness: 1, side: THREE.DoubleSide })
        );
        canvasTop.rotation.z = Math.PI / 2;
        canvasTop.rotation.y = Math.PI / 2;
        canvasTop.position.set(0, 2.35, 0.2);
        g.add(canvasTop);
        for (const sz of [-2.3, 2.0]) {
          for (const sx of [-1.2, 1.2]) {
            const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.35, 10), trackMat);
            wheel.rotation.z = Math.PI / 2;
            wheel.position.set(sx, 0.55, sz);
            g.add(wheel);
          }
        }
        g.position.set(p.x, this.terrain.getHeight(p.x, p.z), p.z);
        g.rotation.y = dir > 0 ? Math.PI : 0;
        this.group.add(g);
      }
      for (let i = 0; i < guns; i++) {
        const p = place(i, Math.max(guns, 1), D * 0.28);
        const g = new THREE.Group();
        const shield = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.1, 0.18), hullMat);
        shield.position.y = 1.0;
        g.add(shield);
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 3.4, 6), trackMat);
        barrel.rotation.x = Math.PI / 2 - 0.18;
        barrel.position.set(0, 1.25, -1.5);
        g.add(barrel);
        for (const sx of [-0.8, 0.8]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.22, 12), trackMat);
          wheel.rotation.z = Math.PI / 2;
          wheel.position.set(sx, 0.65, 0.2);
          g.add(wheel);
        }
        g.position.set(p.x, this.terrain.getHeight(p.x, p.z), p.z);
        g.rotation.y = (dir > 0 ? Math.PI : 0) + rng.range(-0.3, 0.3);
        this.group.add(g);
      }
    };
    forTeam(0);
    forTeam(1);
  }

  buildInstances() {
    const bodyGeo = new THREE.CapsuleGeometry(0.29, 0.6, 2, 6);
    bodyGeo.translate(0, 0.95, 0);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.05, vertexColors: false });
    this.bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, this.cap);
    this.bodies.castShadow = true;
    this.bodies.receiveShadow = true;
    this.bodies.frustumCulled = false;

    const headGeo = new THREE.SphereGeometry(0.17, 6, 5);
    headGeo.translate(0, 1.55, 0);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xc9a184, roughness: 0.85 });
    this.heads = new THREE.InstancedMesh(headGeo, headMat, this.cap);
    this.heads.castShadow = true;
    this.heads.frustumCulled = false;

    const helmGeo = new THREE.SphereGeometry(0.21, 7, 5, 0, TAU, 0, Math.PI * 0.62);
    helmGeo.translate(0, 1.58, 0);
    const helmMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.25 });
    this.helmets = new THREE.InstancedMesh(helmGeo, helmMat, this.cap);
    this.helmets.castShadow = true;
    this.helmets.frustumCulled = false;

    const legGeo = new THREE.BoxGeometry(0.16, 0.62, 0.18);
    legGeo.translate(0, -0.31, 0);
    const legMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
    this.legsL = new THREE.InstancedMesh(legGeo, legMat, this.cap);
    this.legsR = new THREE.InstancedMesh(legGeo, legMat.clone(), this.cap);
    this.legsL.castShadow = true;
    this.legsR.castShadow = true;
    this.legsL.frustumCulled = false;
    this.legsR.frustumCulled = false;

    const armGeo = new THREE.BoxGeometry(0.11, 0.5, 0.12);
    armGeo.translate(0, -0.25, 0);
    const armMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
    this.armsL = new THREE.InstancedMesh(armGeo, armMat, this.cap);
    this.armsR = new THREE.InstancedMesh(armGeo, armMat.clone(), this.cap);
    this.armsL.frustumCulled = false;
    this.armsR.frustumCulled = false;

    const rifleGeo = new THREE.BoxGeometry(0.06, 0.07, 0.95);
    rifleGeo.translate(0, 0, 0.32);
    const rifleMat = new THREE.MeshStandardMaterial({ color: 0x1e1e1e, roughness: 0.5, metalness: 0.6 });
    this.rifles = new THREE.InstancedMesh(rifleGeo, rifleMat, this.cap);
    this.rifles.frustumCulled = false;

    this.group.add(this.bodies, this.heads, this.helmets, this.legsL, this.legsR, this.armsL, this.armsR, this.rifles);
    // instance colors for bodies/helmets/legs
    this.initColors();
  }

  initColors() {
    for (const m of [this.bodies, this.helmets, this.legsL, this.legsR, this.armsL, this.armsR]) {
      const arr = new Float32Array(this.cap * 3);
      m.instanceColor = new THREE.InstancedBufferAttribute(arr, 3);
    }
  }

  uniformColor(team: Team): { body: THREE.Color; helm: THREE.Color; legs: THREE.Color } {
    // scenario era overrides the default kit colours (napoleonic blue/red etc.)
    const era = this.cfg.era as Era | undefined;
    if (era && ERA_PALETTE[era]) {
      const pal = team === 0 ? ERA_PALETTE[era].a : ERA_PALETTE[era].b;
      return {
        body: new THREE.Color(pal.body),
        helm: new THREE.Color(pal.helm),
        legs: new THREE.Color(pal.legs),
      };
    }
    if (team === 0) {
      // BLUE — Atlas: modern NATO-ish olive with blue accents
      return {
        body: new THREE.Color(0x5c7f5e),
        helm: new THREE.Color(0x3d5872),
        legs: new THREE.Color(0x4a5c42),
      };
    }
    return {
      body: new THREE.Color(0x8a7757),
      helm: new THREE.Color(0x6f5741),
      legs: new THREE.Color(0x6a5f45),
    };
  }

  spawn(countA: number, countB: number) {
    this.units = [];
    const nA = clamp(Math.round(countA), 1, MAX_UNITS);
    const nB = clamp(Math.round(countB), 1, MAX_UNITS);
    this.maxAliveA = nA;
    this.maxAliveB = nB;
    // Side A in rows near z=-40..-70
    this.spawnSide(0, nA, -1);
    this.spawnSide(1, nB, 1);
    this.groundCache = null;
    // instanced meshes must only draw the number of live slots we use
    const used = this.units.length;
    for (const m of [this.bodies, this.heads, this.helmets, this.legsL, this.legsR, this.armsL, this.armsR, this.rifles]) {
      m.count = used;
    }
    this.applyVisuals();
  }

  /** cheap ground lookup during mass spawning */
  groundCache: Map<number, number> | null = null;
  groundAt(x: number, z: number): number {
    // quantise to 2u cells; soldiers stand on the same ground anyway
    const key = ((Math.round(x / 2) + 400) << 12) | (Math.round(z / 2) + 400);
    const cache = this.groundCache;
    if (!cache) return this.terrain.getHeight(x, z);
    let h = cache.get(key);
    if (h === undefined) {
      h = this.terrain.getHeight(Math.round(x / 2) * 2, Math.round(z / 2) * 2);
      cache.set(key, h);
    }
    return h;
  }

  spawnSide(team: Team, n: number, dir: number) {
    const rng = this.rng;
    const fieldW = this.terrain.W;
    const fieldD = this.terrain.D;
    this.groundCache = new Map();
    // formation frontage grows with the field width; extra men go into depth
    const perRank = clamp(Math.round(fieldW / 2.6), 40, 120);
    const rows = Math.ceil(n / perRank);
    const cols = Math.ceil(n / Math.max(1, rows));
    const xStep = 2.6;
    let placed = 0;
    for (let r = 0; r < rows && placed < n; r++) {
      for (let c = 0; c < cols && placed < n; c++) {
        // Formation: wide line with some random jitter, closer to center for advanced
        const x = (c - (cols - 1) / 2) * xStep + rng.range(-0.9, 0.9);
        const rowDepth = 3.1 * (fieldD / 170);
        const z = dir * (this.terrain.trenchZ + r * rowDepth) + rng.range(-1.6, 1.6);
        const xi = clamp(x, -fieldW / 2 + 6, fieldW / 2 - 6);
        const zi = clamp(z, -fieldD / 2 + 5, fieldD / 2 - 5);
        const y = this.groundAt(xi, zi);
        const u: Soldier = {
          team,
          x: xi,
          z: zi,
          y,
          vx: 0,
          vz: 0,
          heading: dir > 0 ? Math.PI : 0,
          hp: 130,
          maxHp: 130,
          state: 'advance',
          stateT: 0,
          targetEnemy: -1,
          fireCd: rng.range(0.5, 6),
          aim: rng.range(0.1, 0.9),
          speed: rng.range(1.5, 2.3),
          walkPhase: rng.range(0, TAU),
          anim: 0,
          dead: false,
          deadT: 0,
          fallDir: rng.range(0, TAU),
          rank: r,
          squad: Math.floor(placed / 20),
          tint: rng.range(-0.08, 0.08),
          muzzleT: 0,
          alive: true,
          seedOff: rng.range(0, 1000),
          kills: 0,
          morale: 1,
        };
        this.units.push(u);
        placed++;
      }
    }
  }

  applyVisuals() {
    this.bodies.instanceMatrix.needsUpdate = true;
    this.palA = this.uniformColor(0);
    this.palB = this.uniformColor(1);
    const c = new THREE.Color();
    const cached = this.cachedPal;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const pal = u.team === 0 ? this.palA : this.palB;
      c.copy(pal.body).offsetHSL(0, 0, u.tint);
      this.bodies.setColorAt(i, c);
      this.helmets.setColorAt(i, c.copy(pal.helm).offsetHSL(0, 0, u.tint * 0.5));
      this.legsL.setColorAt(i, c.copy(pal.legs).offsetHSL(0, 0, u.tint));
      this.legsR.setColorAt(i, c.copy(pal.legs).offsetHSL(0, 0, u.tint));
      this.armsL.setColorAt(i, c.copy(pal.body).offsetHSL(0, 0, u.tint));
      this.armsR.setColorAt(i, c.copy(pal.body).offsetHSL(0, 0, u.tint));
      cached[i] = {
        body: new THREE.Color().copy(pal.body).offsetHSL(0, 0, u.tint),
        helm: new THREE.Color().copy(pal.helm).offsetHSL(0, 0, u.tint * 0.5),
        legs: new THREE.Color().copy(pal.legs).offsetHSL(0, 0, u.tint),
      };
    }
    for (const m of [this.bodies, this.helmets, this.legsL, this.legsR, this.armsL, this.armsR]) {
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  /* ---------------- SIMULATION ---------------- */
  update(dt: number, time: number) {
    if (this.paused) return;
    this.timeRef = time;
    const units = this.units;
    const n = units.length;
    // spatial grid for target finding (bucketed rect covers the whole field)
    const cell = this.gridCell;
    const gw = this.gridW;
    const gh = this.gridH;
    const halfW = gw * cell / 2;
    const halfH = gh * cell / 2;
    const grid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const u = units[i];
      if (u.dead) continue;
      const gx = clamp(Math.floor((u.x + halfW) / cell), 0, gw - 1);
      const gz = clamp(Math.floor((u.z + halfH) / cell), 0, gh - 1);
      const key = gz * gw + gx;
      let arr = grid.get(key);
      if (!arr) {
        arr = [];
        grid.set(key, arr);
      }
      arr.push(i);
    }
    let aliveA = 0, aliveB = 0;
    for (const u of units) {
      if (!u.dead) {
        if (u.team === 0) aliveA++;
        else aliveB++;
      }
    }
    this.moraleA = aliveA / Math.max(1, this.maxAliveA);
    this.moraleB = aliveB / Math.max(1, this.maxAliveB);
    // Update teams — heavy battles simulate half the soldiers per launch, alternating.
    // At 30+ launches/sec every man still gets several decisions a second; CPU halves.
    const parity = this.launchParity;
    this.launchParity ^= 1;
    for (let i = this.heavy ? parity : 0; i < n; i += this.heavy ? 2 : 1) {
      const u = units[i];
      if (u === this.playerOverride) continue;
      if (u.dead) {
        u.deadT += dt;
        continue;
      }
      u.stateT += dt;
      u.fireCd -= dt;
      if (u.muzzleT > 0) u.muzzleT -= dt;
      const morale = u.team === 0 ? this.moraleA : this.moraleB;
      // morale collapse -> retreat
      if (morale < this.retreatThreshold && u.state !== 'retreat' && u.state !== 'flee') {
        if (this.rng.chance(dt * 2.2)) u.state = this.rng.chance(0.5) ? 'retreat' : 'flee';
        u.stateT = 0;
      }
      // find target (search nearby grid)
      if (this.heavy && u.targetEnemy >= 0) {
        const t = units[u.targetEnemy];
        if (t && !t.dead && (u.seedOff % 2 === 0 ? true : true)) {
          // heavy: never rescan while the current target is alive and close enough
          const ddx = t.x - u.x, ddz = t.z - u.z;
          if (ddx * ddx + ddz * ddz <= 4900) {
            this.updateUnitAction(u, t, dt);
            continue;
          }
        }
      }
      let target = units[u.targetEnemy];
      if (!target || target.dead || Math.hypot(target.x - u.x, target.z - u.z) > 70) {
        target = undefined as any;
        u.targetEnemy = -1;
        const gx = clamp(Math.floor((u.x + halfW) / cell), 0, gw - 1);
        const gz = clamp(Math.floor((u.z + halfH) / cell), 0, gh - 1);
        let bestD = 999;
        let bestI = -1;
        for (let oz = -2; oz <= 2; oz++) {
          for (let ox = -2; ox <= 2; ox++) {
            const arr = grid.get((gz + oz) * gw + (gx + ox));
            if (!arr) continue;
            for (const j of arr) {
              const v = units[j];
              if (v.dead || v.team === u.team) continue;
              const d = (v.x - u.x) ** 2 + (v.z - u.z) ** 2;
              // prefer targets slightly ahead (toward the enemy), so units keep pushing
              const dd = d - (v.z * (u.team === 0 ? 1 : -1)) * 6;
              if (dd < bestD) {
                bestD = dd;
                bestI = j;
              }
            }
          }
        }
        if (bestI >= 0) {
          u.targetEnemy = bestI;
          target = units[bestI];
          if (u.state === 'advance' && bestD < 400) u.state = 'fight';
        }
      }
      this.updateUnitAction(u, target, dt);
      // clamp bounds & terrain follow
      u.x = clamp(u.x, -126, 126);
      u.z = clamp(u.z, -83, 83);
      u.y = this.terrain.getHeight(u.x, u.z);
      // animation blending
      const moving = Math.abs(u.vx) + Math.abs(u.vz) > 0.2;
      u.anim = lerp(u.anim, moving ? 1 : 0, dt * 8);
      u.walkPhase += (Math.abs(u.vx) + Math.abs(u.vz)) * dt * 4.2;
    }

    // remove dead bodies after a while (leave some)
    this.updateTick++;
    this.updateInstances(time);
    this.updateFX(dt);
  }

  /** One soldier's state machine — kept out of update() so the heavy fast-path can reuse it. */
  updateUnitAction(u: Soldier, target: Soldier | undefined, dt: number) {
      const dxT = target ? target.x - u.x : 0, dzT = target ? target.z - u.z : 0;
      const distToTarget = target ? Math.sqrt(dxT * dxT + dzT * dzT) : 999;

      // STATE MACHINE
      switch (u.state) {
        case 'advance': {
          // move toward center (enemy side) with slight lateral drift
          const dirZ = u.team === 0 ? 1 : -1;
          let tx = u.x, tz = u.z + dirZ * 8;
          if (target) {
            const ang = Math.atan2(dxT, dzT);
            tx = u.x + Math.sin(ang) * 6;
            tz = u.z + Math.cos(ang) * 6;
          }
          this.moveUnit(u, tx, tz, u.speed * dt, dt);
          if (distToTarget < 26) {
            u.state = 'fight';
            u.stateT = 0;
          }
          break;
        }
        case 'fight': {
          // strafe a bit, aim and shoot
          const dirZ = u.team === 0 ? 1 : -1;
          const want = target ? Math.atan2(target.x - u.x, target.z - u.z) : (dirZ > 0 ? 0 : Math.PI);
          u.heading = angleLerp(u.heading, want, dt * 6);
          // find cover: small step movement
          if (target) {
            const side = Math.sin(this.timeRef * 0.7 + u.seedOff) > 0 ? 1 : -1;
            const strafe = Math.cos(want) * side;
            const strafeZ = -Math.sin(want) * side;
            const keep = distToTarget > 34 ? 1 : distToTarget < 18 ? -1 : 0;
            const mvx = strafe * 0.6 + Math.sin(want) * keep * 0.8;
            const mvz = strafeZ * 0.6 + Math.cos(want) * keep * 0.8;
            this.moveUnit(u, u.x + mvx * 2, u.z + mvz * 2, u.speed * 0.35 * dt, dt);
          }
          // shooting
          if (u.fireCd <= 0 && target) {
            const acc = clamp(0.4 - distToTarget / 140 + ((u.team === 0 ? this.moraleA : this.moraleB) - 0.5) * 0.25, 0.035, 0.42);
            u.fireCd = this.rng.range(1.6, 3.6);
            u.muzzleT = 0.09;
            if (this.rng.chance(acc)) {
              target.hp -= this.rng.range(30, 62);
              if (target.hp <= 0 && !target.dead) {
                this.kill(target, u);
              }
            }
            // tracer + flash
            if (this.tracers.length < (this.heavy ? 40 : 200)) {
              this.tracers.push({
                from: new THREE.Vector3(u.x, u.y + 1.45, u.z),
                to: new THREE.Vector3(target.x + this.rng.range(-0.5, 0.5), target.y + 1.1, target.z + this.rng.range(-0.5, 0.5)),
                t: 0,
                team: u.team,
              });
            }
            this.addFlash(u);
            this.onShot?.(u.x, u.z);
          }
          if (distToTarget > 44) {
            u.state = 'advance';
            u.stateT = 0;
          }
          break;
        }
        case 'retreat': {
          const dirZ = u.team === 0 ? -1 : 1;
          const tx = u.x + this.rng.range(-1, 1);
          const tz = u.z + dirZ * 10;
          this.moveUnit(u, tx, tz, u.speed * 1.35 * dt, dt);
          if (Math.abs(u.z) > 72 || u.stateT > 9) {
            if (this.rng.chance(0.25 * dt * 60)) u.state = 'hold';
          }
          break;
        }
        case 'flee': {
          const dirZ = u.team === 0 ? -1 : 1;
          const away = Math.atan2(u.x, u.z * dirZ);
          const tx = u.x + Math.sin(away) * 6;
          const tz = u.z + dirZ * 8;
          this.moveUnit(u, tx, tz, u.speed * 1.8 * dt, dt);
          u.heading = angleLerp(u.heading, Math.atan2(tx - u.x, tz - u.z), dt * 4);
          if (u.stateT > 6) u.state = 'hold';
          break;
        }
        case 'hold': {
          if (target && distToTarget < 50 && u.fireCd <= 0) {
            const acc = clamp(0.4 - distToTarget / 160, 0.02, 0.3);
            u.fireCd = this.rng.range(1.5, 3.5);
            u.muzzleT = 0.09;
            if (this.rng.chance(acc)) {
              target.hp -= this.rng.range(20, 45);
              if (target.hp <= 0 && !target.dead) this.kill(target, u);
            }
            this.addFlash(u);
            if (this.tracers.length < (this.heavy ? 40 : 200)) {
              this.tracers.push({
                from: new THREE.Vector3(u.x, u.y + 1.45, u.z),
                to: new THREE.Vector3(target.x, target.y + 1.1, target.z),
                t: 0,
                team: u.team,
              });
            }
          }
          if (u.stateT > 6 && (u.team === 0 ? this.moraleA : this.moraleB) > 0.5) {
            u.state = 'advance';
            u.stateT = 0;
          }
          break;
        }
      }
  }

  moveUnit(u: Soldier, tx: number, tz: number, speed: number, dt: number) {
    const dx = tx - u.x;
    const dz = tz - u.z;
    const len = Math.hypot(dx, dz);
    if (len > 0.001) {
      const nx = (dx / len) * Math.min(speed, len);
      const nz = (dz / len) * Math.min(speed, len);
      u.vx = nx / Math.max(dt, 0.001);
      u.vz = nz / Math.max(dt, 0.001);
      u.x += nx;
      u.z += nz;
      u.heading = angleLerp(u.heading, Math.atan2(nx, nz), dt * 5);
    } else {
      u.vx = 0;
      u.vz = 0;
    }
  }

  kill(victim: Soldier, killer: Soldier) {
    victim.dead = true;
    victim.alive = false;
    victim.state = 'dead';
    victim.hp = 0;
    victim.deadT = 0;
    victim.fallDir = this.rng.range(-0.6, 1.8);
    killer.kills++;
    if (this.bloodPool.length < 400) {
      this.bloodPool.push({ x: victim.x, y: victim.y + 0.03, z: victim.z, life: 1 });
    }
    if (victim.team === 0) this.casualtiesA++;
    else this.casualtiesB++;
    this.onKill?.(killer, victim);
  }

  addFlash(u: Soldier) {
    if (this.flashes.length > 240) this.flashes.shift();
    this.flashes.push({
      x: u.x + Math.sin(u.heading) * 0.9,
      y: u.y + 1.38,
      z: u.z + Math.cos(u.heading) * 0.9,
      t: 0,
      life: 0.07,
    });
  }

  /** heavy battles draw fewer separate parts: rifles are skipped entirely */
  updateInstances(time: number) {
    const units = this.units;
    const n = units.length;
    // large armies: limb detail (legs/arms/rifle) refreshes every 2nd visual pass
    const detail = this.visualEvery <= 1 || (this.updateTick % this.visualEvery) === 0;
    const bodyOnly = this.visualEvery > 2;
    void bodyOnly;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const u = units[i];
      const alive = !u.dead;
      let bodyY = u.y;
      let lean = 0;
      let pitch = 0;
      const walk = u.anim;
      const phase = u.walkPhase;
      if (u.dead) {
        const t = Math.min(1, u.deadT / 0.8);
        lean = easeOutCubic(t) * Math.PI * 0.48 * (u.fallDir > 0 ? 1 : -1);
        bodyY = u.y + 0.06;
      } else {
        pitch = u.state === 'fight' ? -0.08 : 0;
        lean = Math.sin(phase * 2) * 0.045 * walk;
      }
      // body
      e.set(lean + pitch, u.heading, u.dead ? (u.fallDir > 0 ? 0.1 : -0.1) : 0);
      q.setFromEuler(e);
      pos.set(u.x, bodyY, u.z);
      scl.setScalar(1);
      m.compose(pos, q, scl);
      this.bodies.setMatrixAt(i, m);
      if (!detail) {
        // far LOD: limbs reuse the body transform, no extra matrix math
        this.legsL.setMatrixAt(i, m);
        this.legsR.setMatrixAt(i, m);
        this.armsL.setMatrixAt(i, m);
        this.armsR.setMatrixAt(i, m);
        this.rifles.setMatrixAt(i, m);
      }
      // head/helmet share transform with slight bob
      const bob = alive ? Math.abs(Math.sin(phase)) * 0.04 * walk : 0;
      pos.set(u.x + Math.sin(u.heading) * 0.02, bodyY + bob, u.z + Math.cos(u.heading) * 0.02);
      m.compose(pos, q, scl);
      this.heads.setMatrixAt(i, m);
      this.helmets.setMatrixAt(i, m);
      // legs: attach at hip (y ~0.62)
      const hipY = bodyY + 0.6;
      const step = alive ? Math.sin(phase) * 0.7 * walk : 0;
      // left leg
      const lx = u.x + Math.cos(u.heading) * 0.1;
      const lz = u.z - Math.sin(u.heading) * 0.1;
      const rx = u.x - Math.cos(u.heading) * 0.1;
      const rz = u.z + Math.sin(u.heading) * 0.1;
      if (detail) {
      if (alive) {
        e.set(lean + step * 0.6, u.heading, 0);
        q.setFromEuler(e);
        pos.set(lx, hipY, lz);
        m.compose(pos, q, scl);
        this.legsL.setMatrixAt(i, m);
        e.set(lean - step * 0.6, u.heading, 0);
        q.setFromEuler(e);
        pos.set(rx, hipY, rz);
        m.compose(pos, q, scl);
        this.legsR.setMatrixAt(i, m);
      } else {
        e.set(lean * 1.3, u.heading, u.fallDir > 0 ? 0.2 : -0.2);
        q.setFromEuler(e);
        pos.set(lx, hipY - 0.15, lz);
        m.compose(pos, q, scl);
        this.legsL.setMatrixAt(i, m);
        this.legsR.setMatrixAt(i, m);
      }
      }
      // arms / rifle when alive
      const shoulderY = bodyY + 1.22;
      if (detail && !this.heavy) {
      if (alive) {
        const aimPitch = u.state === 'fight' ? -0.16 : u.state === 'advance' ? -0.24 : -0.1;
        // arms holding rifle toward heading
        e.set(lean + aimPitch, u.heading, -0.18);
        q.setFromEuler(e);
        pos.set(u.x + Math.sin(u.heading) * 0.24 + Math.cos(u.heading) * 0.24, shoulderY - 0.08, u.z + Math.cos(u.heading) * 0.24 - Math.sin(u.heading) * 0.24);
        m.compose(pos, q, scl);
        this.armsL.setMatrixAt(i, m);
        e.set(lean + aimPitch * 1.1, u.heading, 0.12);
        q.setFromEuler(e);
        pos.set(u.x + Math.sin(u.heading) * 0.24 - Math.cos(u.heading) * 0.2, shoulderY - 0.1, u.z + Math.cos(u.heading) * 0.24 + Math.sin(u.heading) * 0.2);
        m.compose(pos, q, scl);
        this.armsR.setMatrixAt(i, m);
        // rifle
        e.set(aimPitch, u.heading, 0);
        q.setFromEuler(e);
        pos.set(u.x + Math.sin(u.heading) * 0.34, shoulderY - 0.12, u.z + Math.cos(u.heading) * 0.34);
        m.compose(pos, q, scl);
        this.rifles.setMatrixAt(i, m);
      } else {
        e.set(0.4, u.heading, 0);
        q.setFromEuler(e);
        pos.set(u.x, bodyY + 0.75, u.z);
        m.compose(pos, q, scl);
        this.armsL.setMatrixAt(i, m);
        this.armsR.setMatrixAt(i, m);
        // rifle dropped on ground beside body
        e.set(0, u.heading + 0.8, 0);
        q.setFromEuler(e);
        pos.set(u.x + 0.5, u.y + 0.08, u.z + 0.3);
        m.compose(pos, q, scl);
        this.rifles.setMatrixAt(i, m);
      }
      }
    }
    this.bodies.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
    this.helmets.instanceMatrix.needsUpdate = true;
    this.legsL.instanceMatrix.needsUpdate = true;
    this.legsR.instanceMatrix.needsUpdate = true;
    this.armsL.instanceMatrix.needsUpdate = true;
    this.armsR.instanceMatrix.needsUpdate = true;
    this.rifles.instanceMatrix.needsUpdate = true;
    this.visualTick++;
  }

  updateFX(dt: number) {
    // flashes
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    let ci = 0;
    for (const f of this.flashes) {
      f.t += dt;
      if (f.t > f.life) continue;
      pos.set(f.x, f.y, f.z);
      q.identity();
      scl.setScalar(1 + Math.random() * 0.3);
      m.compose(pos, q, scl);
      this.flashMesh.setMatrixAt(ci++, m);
    }
    this.flashes = this.flashes.filter((f) => f.t <= f.life);
    this.flashMesh.count = ci;
    this.flashMesh.instanceMatrix.needsUpdate = true;
    // blood pools
    let bi = 0;
    for (const b of this.bloodPool) {
      b.life = Math.min(1, b.life + dt * 0.15);
      pos.set(b.x, b.y, b.z);
      q.identity();
      scl.setScalar(0.7 + b.life * 0.8);
      m.compose(pos, q, scl);
      this.bloodMesh.setMatrixAt(bi++, m);
    }
    this.bloodMesh.count = bi;
    this.bloodMesh.instanceMatrix.needsUpdate = true;
    // tracers
    let ti = 0;
    for (const tr of this.tracers) {
      tr.t += dt * 7;
      if (tr.t > 1) continue;
      pos.copy(tr.from).lerp(tr.to, tr.t);
      const dir = tr.to.clone().sub(tr.from);
      const len = dir.length();
      q.setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.normalize());
      scl.set(len * 0.5, 1, 1);
      m.compose(pos, q, scl);
      this.tracerMesh.setMatrixAt(ti++, m);
    }
    const tmp = new THREE.Color(trC(0xffd28a));
    this.tracers = this.tracers.filter((t) => t.t <= 1);
    this.tracerMesh.count = ti;
    this.tracerMesh.instanceMatrix.needsUpdate = true;
  }

  aliveCount(team: Team): number {
    let c = 0;
    for (const u of this.units) if (!u.dead && u.team === team) c++;
    return c;
  }
  totalCount(team: Team): number {
    let c = 0;
    for (const u of this.units) if (u.team === team) c++;
    return c;
  }
  nearestUnit(x: number, z: number, teamFilter?: Team): Soldier | null {
    let best: Soldier | null = null;
    let bd = Infinity;
    for (const u of this.units) {
      if (u.dead) continue;
      if (teamFilter !== undefined && u.team !== teamFilter) continue;
      const d = (u.x - x) ** 2 + (u.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = u;
      }
    }
    return best;
  }

  setPaused(p: boolean) {
    this.paused = p;
  }
}

function angleLerp(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return a + d * Math.min(1, t);
}
function trC(c: number) {
  return c;
}
