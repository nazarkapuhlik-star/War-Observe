import * as THREE from 'three';
import { Terrain } from './terrain';
import { RNG, clamp, lerp, TAU, easeOutCubic } from '../util';

export type Team = 0 | 1; // 0 = A (blue), 1 = B (red)

export type UnitState = 'advance' | 'fight' | 'retreat' | 'down' | 'hold' | 'flee' | 'dead';

const MAX_UNITS = 1000;
const ACTIVE_PER_TEAM = 1000;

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

  constructor(cfg: ArmyConfig) {
    this.cfg = cfg;
    this.terrain = cfg.terrain;
    this.rng = new RNG(cfg.seed ^ 0xabc);
    this.buildInstances();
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
    // instanced meshes must only draw the number of live slots we use
    const used = this.units.length;
    for (const m of [this.bodies, this.heads, this.helmets, this.legsL, this.legsR, this.armsL, this.armsR, this.rifles]) {
      m.count = used;
    }
    this.applyVisuals();
  }

  spawnSide(team: Team, n: number, dir: number) {
    const rng = this.rng;
    const rows = Math.ceil(n / 34);
    const cols = Math.ceil(n / Math.max(1, rows));
    let placed = 0;
    for (let r = 0; r < rows && placed < n; r++) {
      for (let c = 0; c < cols && placed < n; c++) {
        // Formation: wide line with some random jitter, closer to center for advanced
        const x = (c - (cols - 1) / 2) * 2.7 + rng.range(-0.9, 0.9);
        const z = dir * (26 + r * 3.4) + rng.range(-1.6, 1.6);
        const xi = clamp(x, -125, 125);
        const zi = clamp(z, -82, 82);
        const y = this.terrain.getHeight(xi, zi);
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
    const A = this.uniformColor(0);
    const B = this.uniformColor(1);
    const c = new THREE.Color();
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const pal = u.team === 0 ? A : B;
      c.copy(pal.body).offsetHSL(0, 0, u.tint);
      this.bodies.setColorAt(i, c);
      this.helmets.setColorAt(i, c.copy(pal.helm).offsetHSL(0, 0, u.tint * 0.5));
      this.legsL.setColorAt(i, c.copy(pal.legs).offsetHSL(0, 0, u.tint));
      this.legsR.setColorAt(i, c.copy(pal.legs).offsetHSL(0, 0, u.tint));
      this.armsL.setColorAt(i, c.copy(pal.body).offsetHSL(0, 0, u.tint));
      this.armsR.setColorAt(i, c.copy(pal.body).offsetHSL(0, 0, u.tint));
    }
    for (const m of [this.bodies, this.helmets, this.legsL, this.legsR, this.armsL, this.armsR]) {
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  /* ---------------- SIMULATION ---------------- */
  update(dt: number, time: number) {
    if (this.paused) return;
    const units = this.units;
    const n = units.length;
    // spatial grid for target finding
    const cell = 12;
    const gw = Math.ceil(280 / cell);
    const gh = Math.ceil(200 / cell);
    const grid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const u = units[i];
      if (u.dead) continue;
      const gx = Math.floor((u.x + 140) / cell);
      const gz = Math.floor((u.z + 100) / cell);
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
    // Update teams
    for (let i = 0; i < n; i++) {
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
      let target = units[u.targetEnemy];
      if (!target || target.dead || Math.hypot(target.x - u.x, target.z - u.z) > 70) {
        target = undefined as any;
        u.targetEnemy = -1;
        const gx = Math.floor((u.x + 140) / cell);
        const gz = Math.floor((u.z + 100) / cell);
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
      const distToTarget = target ? Math.hypot(target.x - u.x, target.z - u.z) : 999;

      // STATE MACHINE
      switch (u.state) {
        case 'advance': {
          // move toward center (enemy side) with slight lateral drift
          const dirZ = u.team === 0 ? 1 : -1;
          let tx = u.x, tz = u.z + dirZ * 8;
          if (target) {
            const ang = Math.atan2(target.x - u.x, target.z - u.z);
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
            const side = Math.sin(time * 0.7 + u.seedOff) > 0 ? 1 : -1;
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
            if (this.tracers.length < 200) {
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
            if (this.tracers.length < 200) {
              this.tracers.push({
                from: new THREE.Vector3(u.x, u.y + 1.45, u.z),
                to: new THREE.Vector3(target.x, target.y + 1.1, target.z),
                t: 0,
                team: u.team,
              });
            }
          }
          if (u.stateT > 6 && morale > 0.5) {
            u.state = 'advance';
            u.stateT = 0;
          }
          break;
        }
      }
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
    this.updateInstances(time);
    this.updateFX(dt);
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

  updateInstances(time: number) {
    const units = this.units;
    const n = units.length;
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
      // arms / rifle when alive
      const shoulderY = bodyY + 1.22;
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
    this.bodies.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
    this.helmets.instanceMatrix.needsUpdate = true;
    this.legsL.instanceMatrix.needsUpdate = true;
    this.legsR.instanceMatrix.needsUpdate = true;
    this.armsL.instanceMatrix.needsUpdate = true;
    this.armsR.instanceMatrix.needsUpdate = true;
    this.rifles.instanceMatrix.needsUpdate = true;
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
