import * as THREE from 'three';
import type { BattleScene } from '../battle/scene';
import type { Soldier } from '../battle/army';
import { clamp, damp, lerp, TAU } from '../util';
import { Sound } from '../audio';

// Weapon model view (procedural low-poly rifle rendered in a separate overlay scene-less approach:
// parented to the camera)
export class FirstPersonPlayer {
  scene: BattleScene;
  side: 'A' | 'B' = 'A';
  camera: THREE.PerspectiveCamera;
  soldier: Soldier | null = null;
  yaw = 0;
  pitch = 0;
  height = 1.68;
  vel = new THREE.Vector3();
  sprinting = false;
  hp = 100;
  maxHp = 100;
  ammo = 30;
  reserve = 210;
  reloading = 0;
  fireCd = 0;
  lastShotMs = 0;
  recoil = 0;
  bobT = 0;
  weapon: THREE.Group | null = null;
  muzzle: THREE.PointLight | null = null;
  muzzleFlash: THREE.Sprite | null = null;
  muzzleT = 0;
  damageFlash = 0;
  deathT = 0;
  dead = false;
  kills = 0;
  lastHitDir = 0;
  hitMarkerT = 0;
  keys: Record<string, boolean> = {};
  mouseDown = false;
  pointerLocked = false;
  // when pointer lock is unavailable (e.g. embedded iframe), degrade to
  // click-to-shoot + arrow keys / mouse drag aiming
  lockUnavailable = false;
  artCd = 20;
  artReady = true;
  hitOverlay: HTMLElement | null = null;
  dmgOverlay: HTMLElement | null = null;
  weaponKick = 0;
  swayX = 0;
  swayY = 0;
  moveSpeed = 0;
  jumpV = 0;
  y = 0;
  groundY = 0;
  playerName = '';
  deadScreenT = 0;
  killsThisLife = 0;
  deathOverlay: HTMLElement | null = null;
  onKeyDown = (e: KeyboardEvent) => this.keyDown(e);
  onKeyUp = (e: KeyboardEvent) => this.keyUp(e);
  onMouseMove = (e: MouseEvent) => this.mouseMove(e);
  onMouseDown = (e: MouseEvent) => this.mouseDown_(e);
  onMouseUp = (e: MouseEvent) => this.mouseUp_(e);
  onPointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.scene.canvas;
    if (this.pointerLocked) this.lockUnavailable = false;
    if (!this.pointerLocked && !this.dead && this.scene.hudRoot) {
      this.showResumeHint();
    }
  };
  onReloadKey = (e: KeyboardEvent) => {
    if (e.code === 'KeyR') this.reload();
  };

  constructor(scene: BattleScene) {
    this.scene = scene;
    this.camera = scene.camera;
  }

  start(side: 'A' | 'B') {
    this.side = side;
    const ch = this.scene.hudRoot?.querySelector('[data-hud="crosshair"]') as HTMLElement | null;
    if (ch) ch.style.display = 'block';
    this.camera.rotation.z = 0;
    this.camera.fov = 74;
    this.camera.updateProjectionMatrix();
    // choose a soldier near the frontline for our team, take over its body
    const team = side === 'A' ? 0 : 1;
    const army = this.scene.army;
    const candidates = army.units.filter((u) => u.team === team && !u.dead);
    const frontlineZ = side === 'A' ? -24 : 24;
    candidates.sort((a, b) => Math.abs(a.z - frontlineZ) - Math.abs(b.z - frontlineZ));
    const soldier = candidates[0];
    this.yaw = side === 'A' ? 0 : Math.PI;
    this.pitch = 0;
    if (soldier) {
      this.soldier = soldier;
      army.playerOverride = soldier;
      soldier.hp = this.hp = this.maxHp;
      this.y = soldier.y;
      this.camera.position.set(soldier.x, soldier.y + this.height, soldier.z);
    } else {
      const z = side === 'A' ? -20 : 20;
      this.y = this.scene.terrain.getHeight(0, z);
      this.camera.position.set(0, this.y + this.height, z);
    }
    this.camera.quaternion.setFromEuler(new THREE.Euler(0, this.yaw, 0, 'YXZ'));
    this.scene.army.playerOverride = this.soldier;
    this.showName(team);
    this.buildWeapon(side);
    this.buildOverlays();
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('keydown', this.onReloadKey);
    document.addEventListener('mousemove', this.onMouseMove);
    this.scene.canvas.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.requestLock();
    Sound.alarm();
    setTimeout(() => {
      if (this.scene.hudRoot) {
        const tip = this.scene.hudRoot.querySelector('[data-hud="hint"]') as HTMLElement;
        if (tip) {
          tip.textContent = 'Кликните для захвата мыши · WASD — движение · ЛКМ — огонь · R — перезарядка · F — артиллерия';
          tip.classList.remove('hide');
          setTimeout(() => tip.classList.add('hide'), 7000);
        }
      }
    }, 600);
  }

  showName(team: number) {
    const names = team === 0
      ? ['Алексей Волков', 'Дмитрий Соколов', 'Иван Морозов', 'Сергей Лебедев']
      : ['Джеймс Смит', 'Мартин Браун', 'Томас Хьюз', 'Дэниел Уорд'];
    this.playerName = names[Math.floor(Math.random() * names.length)];
    this.scene.playerName = this.playerName;
    if (this.scene.hudRoot) {
      const tip = this.scene.hudRoot.querySelector('[data-hud="hint"]') as HTMLElement;
      if (tip) {
        tip.textContent = `Вы — ${team === 0 ? 'рядовой' : 'рядовой'} ${this.playerName}. Удержите позицию!`;
        tip.classList.remove('hide');
      }
    }
  }

  buildWeapon(side: 'A' | 'B') {
    const g = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x23252a, roughness: 0.45, metalness: 0.6 });
    const wood = new THREE.MeshStandardMaterial({ color: side === 'A' ? 0x3f4f38 : 0x5a4030, roughness: 0.8 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.35, metalness: 0.8 });
    // receiver
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.42), dark);
    receiver.position.set(0, -0.02, -0.2);
    // barrel
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.46, 8), metal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.01, -0.55);
    // handguard
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.24), wood);
    hand.position.set(0, 0.0, -0.36);
    // stock
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.085, 0.3), wood);
    stock.position.set(0, -0.03, 0.1);
    stock.rotation.x = -0.06;
    // grip
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.14, 0.06), dark);
    grip.position.set(0, -0.11, -0.02);
    grip.rotation.x = 0.32;
    // magazine
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.12, 0.06), dark);
    mag.position.set(0, -0.1, -0.15);
    mag.rotation.x = -0.22;
    // sight
    const sight = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 0.06), metal);
    sight.position.set(0, 0.065, -0.08);
    // front sight
    const fsight = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.05, 0.02), metal);
    fsight.position.set(0, 0.06, -0.5);
    // sling
    g.add(receiver, barrel, hand, stock, grip, mag, sight, fsight);
    // muzzle flash sprite
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,220,1)');
    grad.addColorStop(0.25, 'rgba(255,220,120,0.95)');
    grad.addColorStop(0.6, 'rgba(255,140,40,0.4)');
    grad.addColorStop(1, 'rgba(255,80,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    flash.position.set(0, 0.01, -0.82);
    flash.scale.setScalar(0.22);
    flash.visible = false;
    g.add(flash);
    this.muzzleFlash = flash;
    const light = new THREE.PointLight(0xffb060, 0, 8, 2);
    light.position.set(0, 0, -0.7);
    g.add(light);
    this.muzzle = light;
    g.traverse((o) => {
      o.renderOrder = 1000;
      const m = o as THREE.Mesh;
      if (m.material) (m.material as THREE.Material).depthTest = true;
    });
    // attach to camera
    g.position.set(0.13, -0.155, -0.24);
    g.rotation.set(0.015, 0.02, 0);
    g.scale.setScalar(0.62);
    this.weapon = g;
    this.camera.add(g);
    this.scene.scene.add(this.camera);
  }

  buildOverlays() {
    const root = this.scene.hudRoot;
    // hitmarker
    const hm = document.createElement('div');
    hm.className = 'fp-hitmarker';
    hm.innerHTML = '<i></i><i></i><i></i><i></i>';
    hm.style.display = 'none';
    root.appendChild(hm);
    this.hitOverlay = hm;
    // damage overlay
    const dmg = document.createElement('div');
    dmg.className = 'fp-damage';
    root.appendChild(dmg);
    this.dmgOverlay = dmg;
    // enemy hp bars handled by scene? keep minimal
  }

  requestLock() {
    const c = this.scene.canvas;
    if (!c.requestPointerLock) {
      this.enableNoLock();
      return;
    }
    if (document.pointerLockElement !== c) {
      try {
        const r: any = c.requestPointerLock?.();
        if (r && typeof r.catch === 'function') r.catch(() => this.enableNoLock());
      } catch (e) {
        this.enableNoLock();
      }
      setTimeout(() => {
        if (!this.pointerLocked && !this.dead) this.enableNoLock();
      }, 450);
    }
  }

  enableNoLock() {
    if (this.lockUnavailable) return;
    this.lockUnavailable = true;
    this.scene.hudRoot.querySelector('.fp-resume')?.remove();
    const hint = this.scene.hudRoot.querySelector('[data-hud="hint"]') as HTMLElement;
    if (hint) {
      hint.textContent = 'Клик — огонь. Зажмите ЛКМ и ведите мышью для обзора. WASD — движение.';
      hint.classList.remove('hide');
      setTimeout(() => hint.classList.add('hide'), 6000);
    }
  }

  showResumeHint() {
    if (this.scene.hudRoot.querySelector('.fp-resume')) return;
    const d = document.createElement('div');
    d.className = 'fp-resume';
    d.innerHTML = '<div>Кликните, чтобы продолжить бой</div>';
    d.addEventListener('click', () => {
      this.requestLock();
      d.remove();
    });
    this.scene.hudRoot.appendChild(d);
  }

  keyDown(e: KeyboardEvent) {
    if (e.code === 'KeyF') this.callArtillery();
    this.keys[e.code] = true;
  }
  keyUp(e: KeyboardEvent) {
    this.keys[e.code] = false;
  }
  arrowLook(dt: number) {
    if (this.pointerLocked || this.dead) return;
    const k = this.keys;
    const sp = 1.6 * dt;
    if (k['ArrowLeft']) this.yaw += sp;
    if (k['ArrowRight']) this.yaw -= sp;
    if (k['ArrowUp']) this.pitch = clamp(this.pitch + sp * 0.7, -1.35, 1.25);
    if (k['ArrowDown']) this.pitch = clamp(this.pitch - sp * 0.7, -1.35, 1.25);
  }
  mouseMove(e: MouseEvent) {
    if (this.dead) return;
    if (!this.pointerLocked) {
      if (!this.lockUnavailable || e.buttons !== 1) return;
    }
    const sens = 0.0022;
    this.yaw -= e.movementX * sens;
    this.pitch = clamp(this.pitch - e.movementY * sens, -1.35, 1.25);
    this.swayX = damp(this.swayX, clamp(e.movementX * 0.0004, -0.03, 0.03), 8, 0.016);
    this.swayY = damp(this.swayY, clamp(e.movementY * 0.0004, -0.03, 0.03), 8, 0.016);
  }
  mouseDown_(e: MouseEvent) {
    if (document.pointerLockElement !== this.scene.canvas && !this.lockUnavailable) {
      this.requestLock();
      return;
    }
    if (e.button === 0) {
      this.mouseDown = true;
      // fire on press as well: instant response regardless of framerate
      const now = performance.now();
      if (now - this.lastShotMs > 110 && this.reloading <= 0) {
        this.lastShotMs = now;
        this.tryFire();
      }
    }
    if (e.button === 2) this.scene.hudRoot.querySelector('.fp-resume')?.remove();
  }
  mouseUp_(e: MouseEvent) {
    if (e.button === 0) this.mouseDown = false;
  }

  reload() {
    if (this.reloading > 0 || this.ammo >= 30 || this.reserve <= 0 || this.dead) return;
    this.reloading = 1.6;
    Sound.reload();
    if (this.scene.hudRoot) {
      const tip = this.scene.hudRoot.querySelector('[data-hud="hint"]') as HTMLElement;
      if (tip) {
        tip.textContent = 'Перезарядка…';
        tip.classList.remove('hide');
      }
    }
  }

  callArtillery() {
    if (!this.artReady || this.dead) return;
    this.artReady = false;
    this.artCd = 24;
    Sound.whistle();
    const dir = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const tx = this.camera.position.x + dir.x * 32;
    const tz = this.camera.position.z + dir.z * 32;
    for (let i = 0; i < 6; i++) {
      setTimeout(() => {
        if (this.scene.disposed) return;
        const ox = (Math.random() - 0.5) * 22;
        const oz = (Math.random() - 0.5) * 22;
        this.scene.spawnArtillery(true, clamp(tx + ox, -120, 120), clamp(tz + oz, -75, 75));
      }, i * 260);
    }
    if (this.scene.hudRoot) {
      const tip = this.scene.hudRoot.querySelector('[data-hud="hint"]') as HTMLElement;
      if (tip) {
        tip.textContent = '🔥 Запрошен артиллерийский удар!';
        tip.classList.remove('hide');
        setTimeout(() => tip.classList.add('hide'), 2500);
      }
    }
  }

  tryFire() {
    if (this.dead || this.reloading > 0) return;
    if (this.ammo <= 0) {
      this.reload();
      return;
    }
    this.ammo--;
    this.fireCd = 0.105;
    this.recoil = Math.min(1, this.recoil + 0.32);
    this.weaponKick = 1;
    Sound.rifle();
    if (this.muzzleFlash) {
      this.muzzleFlash.visible = true;
      this.muzzleFlash.material.rotation = Math.random() * TAU;
      const s = 0.16 + Math.random() * 0.14;
      this.muzzleFlash.scale.setScalar(s);
      this.muzzleT = 0.05;
    }
    if (this.muzzle) this.muzzle.intensity = 22;
    // camera recoil
    this.pitch = clamp(this.pitch + 0.012 + Math.random() * 0.008, -1.35, 1.25);
    this.yaw += (Math.random() - 0.5) * 0.006;
    // hitscan
    const cam = this.camera;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    const origin = cam.position.clone();
    const army = this.scene.army;
    const team = this.side === 'A' ? 0 : 1;
    let best: Soldier | null = null;
    let bestT = 160;
    const o2 = new THREE.Vector2(origin.x, origin.z);
    const d2 = new THREE.Vector2(dir.x, dir.z).normalize();
    for (const u of army.units) {
      if (u.dead || u.team === team) continue;
      const p2 = new THREE.Vector2(u.x, u.z);
      const to = p2.clone().sub(o2);
      const t = to.dot(d2);
      if (t < 0 || t > 160) continue;
      const perp = Math.abs(to.x * d2.y - to.y * d2.x);
      const spread = 0.9 + t * 0.035;
      if (perp < spread && t < bestT) {
        // vertical angle check
        const dy = u.y + 1.2 - origin.y;
        const ang = Math.atan2(dy, t);
        if (Math.abs(ang - this.pitch) < 0.1 + t * 0.0012) {
          bestT = t;
          best = u;
        }
      }
    }
    if (best) {
      // headshot-ish bonus when aiming center
      const dmg = 55 + Math.random() * 55;
      best.hp -= dmg;
      if (best.hp <= 0 && !best.dead && this.soldier) {
        army.kill(best, this.soldier);
        this.kills++;
        this.killsThisLife++;
        this.scene.playerKills = this.kills;
        this.showHitmarker(true);
        Sound.hit();
      } else {
        this.showHitmarker(false);
        Sound.hit();
      }
    }
  }

  showHitmarker(kill: boolean) {
    if (!this.hitOverlay) return;
    this.hitOverlay.style.display = 'block';
    this.hitOverlay.classList.toggle('kill', kill);
    this.hitMarkerT = kill ? 0.32 : 0.16;
  }

  takeDamage(amount: number, fromX: number, fromZ: number) {
    if (this.dead) return;
    this.hp -= amount;
    this.damageFlash = Math.min(1, this.damageFlash + amount / 40);
    Sound.hit();
    if (this.dmgOverlay) {
      this.dmgOverlay.style.opacity = '1';
    }
    if (this.hp <= 0) {
      this.die();
    }
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    this.hp = 0;
    Sound.defeat();
    document.exitPointerLock?.();
    if (this.soldier) {
      this.soldier.dead = true;
      this.soldier.alive = false;
      this.soldier.deadT = 0;
      this.soldier.state = 'dead';
      this.scene.army.casualtiesA += this.side === 'A' ? 1 : 0;
      this.scene.army.casualtiesB += this.side === 'B' ? 1 : 0;
    }
    const d = document.createElement('div');
    d.className = 'fp-dead';
    d.innerHTML = `
      <div class="fp-dead__box">
        <div class="fp-dead__skull">${'☠'}</div>
        <h2>ВЫ ПОГИБЛИ</h2>
        <p>${this.playerName} · уничтожено противников: <b>${this.kills}</b></p>
        <div class="fp-dead__actions">
          <button class="batbtn primary" data-dead="respawn">Возродиться</button>
          <button class="batbtn" data-dead="observer">Выйти в наблюдателя</button>
        </div>
      </div>`;
    this.scene.hudRoot.appendChild(d);
    this.deathOverlay = d;
    d.querySelector('[data-dead="respawn"]')!.addEventListener('click', () => {
      d.remove();
      this.respawn();
    });
    d.querySelector('[data-dead="observer"]')!.addEventListener('click', () => {
      d.remove();
      this.scene.exitFP();
    });
  }

  respawn() {
    const team = this.side === 'A' ? 0 : 1;
    const army = this.scene.army;
    // find a living soldier far from action
    const backZ = this.side === 'A' ? -60 : 60;
    const candidates = army.units.filter((u) => u.team === team && !u.dead && Math.sign(u.z) === Math.sign(backZ));
    const s = candidates[Math.floor(Math.random() * candidates.length)] || army.units.find((u) => u.team === team && !u.dead);
    if (s) {
      if (this.soldier) army.playerOverride = null;
      this.soldier = s;
      army.playerOverride = s;
      this.dead = false;
      this.hp = this.maxHp = 100;
      this.ammo = 30;
      this.reserve = 210;
      this.y = s.y;
      this.damageFlash = 0;
      this.yaw = this.side === 'A' ? 0 : Math.PI;
      this.pitch = 0;
      this.requestLock();
      if (this.weapon) this.weapon.visible = true;
      Sound.victory();
    }
  }

  update(dt: number, simSpeed: number) {
    if (!this.weapon) return;
    const army = this.scene.army;
    // take enemy fire
    if (!this.dead) {
      this.updateThreats(dt * simSpeed);
    }
    this.artCd -= dt;
    if (this.artCd <= 0) this.artReady = true;
    if (this.muzzleT > 0) {
      this.muzzleT -= dt;
      if (this.muzzleT <= 0) {
        if (this.muzzleFlash) this.muzzleFlash.visible = false;
        if (this.muzzle) this.muzzle.intensity = 0;
      }
    }
    this.fireCd -= dt;
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        const need = 30 - this.ammo;
        const take = Math.min(need, this.reserve);
        this.ammo += take;
        this.reserve -= take;
      }
    }
    if (this.mouseDown && this.fireCd <= 0 && (this.pointerLocked || this.lockUnavailable)) this.tryFire();
    this.arrowLook(dt);
    if (this.posture(dt)) return;
    // movement
    if (!this.dead) {
      const forward = (this.keys['KeyW'] ? 1 : 0) - (this.keys['KeyS'] ? 1 : 0);
      const strafe = (this.keys['KeyD'] ? 1 : 0) - (this.keys['KeyA'] ? 1 : 0);
      this.sprinting = !!this.keys['ShiftLeft'] && forward > 0;
      const speed = this.sprinting ? 7.4 : 4.6;
      const dirX = Math.sin(this.yaw), dirZ = Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw), rightZ = -Math.sin(this.yaw);
      let mx = (dirX * forward + rightX * strafe);
      let mz = (dirZ * forward + rightZ * strafe);
      const len = Math.hypot(mx, mz);
      if (len > 0.01) {
        mx /= len;
        mz /= len;
        this.moveSpeed = damp(this.moveSpeed, speed, 10, dt);
      } else {
        this.moveSpeed = damp(this.moveSpeed, 0, 12, dt);
      }
      const px = this.camera.position.x + mx * this.moveSpeed * dt;
      const pz = this.camera.position.z + mz * this.moveSpeed * dt;
      this.camera.position.x = clamp(px, -122, 122);
      this.camera.position.z = clamp(pz, -80, 80);
      // head bob
      this.bobT += dt * this.moveSpeed * 1.7;
      const bob = Math.sin(this.bobT) * 0.03 * (this.moveSpeed / 4.6);
      const bobS = Math.cos(this.bobT * 0.5) * 0.02 * (this.moveSpeed / 4.6);
      const ground = this.scene.terrain.getHeight(this.camera.position.x, this.camera.position.z);
      this.groundY = ground;
      this.camera.position.y = damp(this.camera.position.y, ground + this.height + bob, 14, dt);
      // camera rotation
      const targetQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
      this.camera.quaternion.slerp(targetQ, 1 - Math.exp(-22 * dt));
      // weapon sway/bob/kick
      this.weaponKick = damp(this.weaponKick, 0, 14, dt);
      this.recoil = damp(this.recoil, 0, 6, dt);
      const w = this.weapon;
      w.position.set(0.16 + bobS * 0.3 + this.swayX, -0.19 + bob * 0.4 + this.swayY, -0.28 + this.recoil * 0.06);
      w.rotation.set(this.recoil * 0.09, 0.03 + this.swayX * 0.4, this.recoil * 0.05);
      // sync soldier position
      if (this.soldier) {
        this.soldier.x = this.camera.position.x;
        this.soldier.z = this.camera.position.z;
        this.soldier.y = ground;
        this.soldier.heading = this.yaw;
        this.soldier.dead = this.dead;
        this.soldier.hp = this.hp;
      }
      // damage flash decay
      this.damageFlash = damp(this.damageFlash, 0, 4, dt);
      if (this.dmgOverlay) this.dmgOverlay.style.opacity = String(Math.min(1, this.damageFlash));
      // hitmarker
      if (this.hitMarkerT > 0) {
        this.hitMarkerT -= dt;
        if (this.hitMarkerT <= 0 && this.hitOverlay) this.hitOverlay.style.display = 'none';
      }
    }
  }

  posture(dt: number): boolean {
    // returns true if movement should be skipped (dead)
    if (this.dead) {
      this.deathT += dt;
      // camera falls
      this.camera.position.y = damp(this.camera.position.y, this.groundY + 0.35, 2.4, dt);
      this.camera.rotation.z = damp(this.camera.rotation.z, 0.5, 2, dt);
      if (this.weapon) this.weapon.visible = false;
      return true;
    }
    return false;
  }

  updateThreats(dt: number) {
    const army = this.scene.army;
    const team = this.side === 'A' ? 0 : 1;
    const px = this.camera.position.x;
    const pz = this.camera.position.z;
    // count nearby enemies
    let threat = 0;
    let nearest: Soldier | null = null;
    let nd = 40;
    for (const u of army.units) {
      if (u.dead || u.team === team) continue;
      const d = Math.hypot(u.x - px, u.z - pz);
      if (d < 42) {
        threat += Math.max(0, 1 - d / 42) * (u.state === 'fight' ? 1.4 : 0.5);
        if (d < nd) {
          nd = d;
          nearest = u;
        }
      }
    }
    // probability of being hit scales with threat
    const p = 1 - Math.exp(-threat * 0.035 * dt);
    if (Math.random() < p && nearest) {
      this.takeDamage(4 + Math.random() * 12, nearest.x, nearest.z);
      if (this.dmgOverlay && this.damageFlash > 0.4) Sound.gunshot(nd * 0.6);
    }
  }

  updateHUD() {
    const hud = this.scene.hudRoot;
    if (!hud) return;
    const hp = hud.querySelector('[data-hud="hp"]') as HTMLElement;
    const hpnum = hud.querySelector('[data-hud="hpnum"]') as HTMLElement;
    const ammo = hud.querySelector('[data-hud="ammo"]') as HTMLElement;
    if (hp) hp.style.width = clamp(this.hp, 0, 100) + '%';
    if (hp) hp.style.background = this.hp > 55 ? 'linear-gradient(90deg,#3fbf7f,#8ee6b0)' : this.hp > 25 ? 'linear-gradient(90deg,#d8a13a,#f2d080)' : 'linear-gradient(90deg,#c33,#ff7777)';
    if (hpnum) hpnum.textContent = Math.max(0, Math.round(this.hp)) + '';
    if (ammo) ammo.textContent = this.reloading > 0 ? '—' : String(this.ammo);
    const art = hud.querySelector('[data-ab="art"]') as HTMLElement;
    if (art) {
      art.classList.toggle('ready', this.artReady);
      art.innerHTML = `<kbd>F</kbd> Арт. удар ${this.artReady ? '· ГОТОВ' : '· ' + Math.ceil(this.artCd) + 'с'}`;
    }
  }

  dispose() {
    this.dead = true;
    document.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('keydown', this.onReloadKey);
    document.removeEventListener('mousemove', this.onMouseMove);
    this.scene.canvas.removeEventListener('mousedown', this.onMouseDown);
    document.removeEventListener('mouseup', this.onMouseUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    if (document.pointerLockElement) document.exitPointerLock?.();
    if (this.weapon) {
      this.camera.remove(this.weapon);
      this.weapon.traverse((o) => {
        const m = o as any;
        m.geometry?.dispose?.();
        m.material?.dispose?.();
      });
      this.weapon = null;
    }
    this.hitOverlay?.remove();
    this.dmgOverlay?.remove();
    this.deathOverlay?.remove();
    this.scene.hudRoot?.querySelector('.fp-resume')?.remove();
    this.scene.army.playerOverride = null;
    this.camera.rotation.z = 0;
    this.camera.fov = 55;
    this.camera.updateProjectionMatrix();
  }
}
