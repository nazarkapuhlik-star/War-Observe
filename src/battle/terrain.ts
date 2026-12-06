import * as THREE from 'three';
import { makeNoise, clamp, lerp, smoothstep, RNG } from '../util';

// Battlefield size is computed per battle from the number of soldiers:
// ~260x170 for 2000 men, up to ~600x220 for 6000. Side A spawns near -Z, B near +Z.
export const DEFAULT_FIELD_W = 260;
export const DEFAULT_FIELD_D = 170;

export interface TerrainCfg {
  seed: number;
  variant: number; // 0 fields, 1 forest, 2 urban, 3 steppe, 4 mountains
  /** 0 open fields, 1 forest, 2 urban, 3 steppe, 4 mountains, 5 marsh, 6 hills */
  features?: number;
  /** battlefield width in world units (frontage) */
  width?: number;
  /** battlefield depth */
  depth?: number;
  /** ero style, affects props only */
  era?: string;
  /** density of hedgerows / bocage (Normandy) */
  bocage?: boolean;
  /** river across the field */
  river?: boolean;
}

export interface TrenchPath {
  pts: THREE.Vector2[]; // x,z
  side: 'A' | 'B';
  depth: number;
}

export class Terrain {
  cfg: TerrainCfg;
  noise = makeNoise(0);
  rng: RNG;
  heights: Float32Array;
  res = 128; // grid resolution
  mesh!: THREE.Mesh;
  group = new THREE.Group();
  trenchPaths: TrenchPath[] = [];
  craters: { x: number; z: number; r: number }[] = [];
  villageZ = 0;
  W: number;
  D: number;
  /** flat copy of the height grid for cache-friendly sampling */
  heightsFlat = new Float32Array(0);
  trenchZ = 26;
  /** extra scenic features requested by the scenario */
  roadZ = 0;
  // spatial helpers
  getHeight(x: number, z: number): number {
    // bilinear sample
    const gx = ((x + this.W / 2) / this.W) * (this.res - 1);
    const gz = ((z + this.D / 2) / this.D) * (this.res - 1);
    const h = this.heights;
    void h;
    const x0 = clamp(Math.floor(gx), 0, this.res - 1);
    const z0 = clamp(Math.floor(gz), 0, this.res - 1);
    const x1 = clamp(x0 + 1, 0, this.res - 1);
    const z1 = clamp(z0 + 1, 0, this.res - 1);
    const fx = gx - x0;
    const fz = gz - z0;
    const hs = this.heightsFlat;
    const r = this.res;
    const h00 = hs[z0 * r + x0];
    const h10 = hs[z0 * r + x1];
    const h01 = hs[z1 * r + x0];
    const h11 = hs[z1 * r + x1];
    return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
  }

  constructor(cfg: TerrainCfg) {
    this.cfg = cfg;
    this.W = cfg.width ?? DEFAULT_FIELD_W;
    this.D = cfg.depth ?? DEFAULT_FIELD_D;
    this.trenchZ = Math.round(this.D * 0.152);
    this.rng = new RNG(cfg.seed ^ 0x51ab);
    this.noise = makeNoise(cfg.seed);
    this.heights = new Float32Array(this.res * this.res);
    this.generateHeight();
    this.heightsFlat = this.heights.slice();
    this.makeCraters();
    this.buildMesh();
    this.buildTrenches();
    this.buildDetails();
    this.buildRoadsAndRivers();
  }

  /** Roads, railway embankment, river — map-scale landscape features. */
  buildRoadsAndRivers() {
    const rng = this.rng;
    const W = this.W, D = this.D;
    // ---- dirt road along the valley (A rear -> village -> B rear)
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x4a4133, roughness: 1, transparent: true, opacity: 0.85 });
    const roadPts: THREE.Vector3[] = [];
    const N = 40;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const z = -D / 2 + 4 + t * (D - 8);
      const x = Math.sin(t * 3.1) * 14 + (t - 0.5) * 6;
      roadPts.push(new THREE.Vector3(x, this.getHeight(x, z) + 0.05, z));
    }
    this.addRibbon(roadPts, 2.6, roadMat);

    // ---- railway embankment with sleepers, along one flank
    if (this.cfg.features !== 5) {
      const railX = W * 0.34;
      const railPts: THREE.Vector3[] = [];
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const z = -D / 2 + 5 + t * (D - 10);
        const x = railX + Math.sin(t * 2.2) * 7;
        railPts.push(new THREE.Vector3(x, this.getHeight(x, z) + 0.35, z));
      }
      const embankMat = new THREE.MeshStandardMaterial({ color: 0x3d3a31, roughness: 1 });
      this.addRibbon(railPts, 3.2, embankMat, 0.0);
      // rails
      const railSteel = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.4, metalness: 0.8 });
      for (const off of [-0.72, 0.72]) {
        const pts = railPts.map((p, i) => {
          const prev = railPts[Math.max(0, i - 1)], next = railPts[Math.min(railPts.length - 1, i + 1)];
          const dx = next.x - prev.x, dz = next.z - prev.z;
          const l = Math.hypot(dx, dz) || 1;
          return new THREE.Vector3(p.x - (dz / l) * off, p.y + 0.12, p.z + (dx / l) * off);
        });
        this.addRibbon(pts, 0.14, railSteel, 0.02);
      }
      // sleepers
      const sleeperGeo = new THREE.BoxGeometry(2.0, 0.14, 0.34);
      const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x3a2c1e, roughness: 1 });
      const sleepers = new THREE.InstancedMesh(sleeperGeo, sleeperMat, 220);
      const mtx = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      let si = 0;
      for (let i = 0; i < railPts.length - 1 && si < 220; i++) {
        const a = railPts[i], b = railPts[i + 1];
        const steps = 3;
        for (let k = 0; k < steps && si < 220; k++) {
          const t = k / steps;
          const x = lerp(a.x, b.x, t), z = lerp(a.z, b.z, t);
          q.setFromEuler(new THREE.Euler(0, Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2, 0));
          mtx.compose(new THREE.Vector3(x, this.getHeight(x, z) + 0.4, z), q, new THREE.Vector3(1, 1, 1));
          sleepers.setMatrixAt(si++, mtx);
        }
      }
      sleepers.count = si;
      sleepers.instanceMatrix.needsUpdate = true;
      this.group.add(sleepers);
      // telegraph poles along the railway
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x2e2419, roughness: 1 });
      for (let i = 4; i < railPts.length; i += 8) {
        const p = railPts[i];
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 6.4, 5), poleMat);
        pole.position.set(p.x + 2.6, p.y + 2.6, p.z);
        pole.castShadow = true;
        this.group.add(pole);
        const cross = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.12, 0.12), poleMat);
        cross.position.set(p.x + 2.6, p.y + 5.5, p.z);
        this.group.add(cross);
      }
    }

    // ---- river with a crossing (canal / ford) when requested
    if (this.cfg.river) {
      const waterMat = new THREE.MeshStandardMaterial({
        color: 0x2b4256, roughness: 0.25, metalness: 0.35, transparent: true, opacity: 0.88,
      });
      const riverPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 30; i++) {
        const t = i / 30;
        const x = -W / 2 + 4 + t * (W - 8);
        const z = Math.sin(t * 3.4) * 9 + 2;
        riverPts.push(new THREE.Vector3(x, this.getHeight(x, z) - 0.5, z));
      }
      this.addRibbon(riverPts, 7.5, waterMat, 0.0);
      // wooden bridge in the middle
      const bridgeMat = new THREE.MeshStandardMaterial({ color: 0x4a3a26, roughness: 0.95 });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(9, 0.5, 5.4), bridgeMat);
      deck.position.set(0, this.getHeight(0, 2) + 1.4, 2);
      deck.castShadow = true;
      this.group.add(deck);
      for (const sx of [-3.4, 3.4]) {
        for (const sz of [-1.8, 1.8]) {
          const pile = new THREE.Mesh(new THREE.BoxGeometry(0.4, 4.2, 0.4), bridgeMat);
          pile.position.set(sx, this.getHeight(0, 2) - 0.4, 2 + sz);
          this.group.add(pile);
        }
      }
    }

    // ---- hedgerows (bocage, Normandy): dense earthen banks with bushes
    if (this.cfg.bocage) {
      const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x27351c, roughness: 1 });
      const bankGeo = new THREE.BoxGeometry(1, 0.9, 0.9);
      const count = 130;
      const banks = new THREE.InstancedMesh(bankGeo, hedgeMat, count);
      banks.castShadow = true;
      const mtx = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      let bi = 0;
      for (let i = 0; i < count; i++) {
        const horizontal = rng.chance(0.5);
        const x = rng.range(-W / 2 + 12, W / 2 - 12);
        const z = rng.range(-D / 2 + 10, D / 2 - 10);
        if (Math.abs(z) < this.trenchZ + 6) continue;
        const len = rng.range(14, 40);
        e.set(0, horizontal ? 0 : Math.PI / 2, 0);
        q.setFromEuler(e);
        mtx.compose(new THREE.Vector3(x, this.getHeight(x, z) + 0.45, z), q, new THREE.Vector3(len, 1, 1));
        banks.setMatrixAt(bi++, mtx);
      }
      banks.count = bi;
      banks.instanceMatrix.needsUpdate = true;
      this.group.add(banks);
      void mtx;
    }
  }

  /** Build a flat ribbon mesh along a polyline (roads, rivers, rails). */
  addRibbon(points: THREE.Vector3[], width: number, mat: THREE.Material, lift = 0) {
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      const dx = next.x - prev.x, dz = next.z - prev.z;
      const l = Math.hypot(dx, dz) || 1;
      const nx = -dz / l, nz = dx / l;
      for (const sgn of [-1, 1]) {
        positions.push(p.x + nx * sgn * width * 0.5, p.y + lift, p.z + nz * sgn * width * 0.5);
      }
    }
    for (let i = 0; i < points.length - 1; i++) {
      const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
      indices.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  sampleTerrain(x: number, z: number): number {
    const n = this.noise;
    const variant = this.cfg.variant;
    // valley between two ridges (sides A and B)
    const ridgeA = 7 * Math.exp(-Math.pow((z + 72) / 34, 2));
    const ridgeB = 6 * Math.exp(-Math.pow((z - 66) / 36, 2));
    let h = ridgeA + ridgeB;
    h += n.fbm(x * 0.012 + 10, z * 0.012 + 10, 4) * 5.2;
    // gentle center knoll near village
    const knoll = 2.4 * Math.exp(-(Math.pow((x - 8) / 30, 2) + Math.pow((z - 4) / 22, 2)));
    h += knoll;
    if (variant === 4) {
      // mountains at flanks
      h += Math.max(0, Math.abs(x) - 82) * 0.42 * n.fbm(z * 0.02, x * 0.02, 3);
      h += 4 * n.fbm(x * 0.03, z * 0.03, 3);
    } else if (variant === 2) {
      h += 1.3 * n.fbm(x * 0.03, z * 0.03, 3);
    } else {
      h += 1.6 * n.fbm(x * 0.04 + 4, z * 0.04, 3);
    }
    // flatten battle lines: no crazy slopes near the center strip
    const centerMask = smoothstep(20 - Math.abs(x) * 0.15);
    // keep flat-ish center but with undulation
    void centerMask;
    // outer ring rises, creating natural border
    const edge = Math.max(0, Math.abs(x) / (this.W / 2) - 0.72) * 16 + Math.max(0, Math.abs(z) / (this.D / 2) - 0.72) * 16;
    h += edge;
    return h;
  }

  makeCraters() {
    const rng = new RNG(this.cfg.seed ^ 0x3b1d);
    const out: { x: number; z: number; r: number }[] = [];
    const n = 130;
    for (let i = 0; i < n; i++) {
      let x = rng.range(-112, 112);
      let z = rng.range(-72, 72);
      if (rng.chance(0.7)) z = rng.range(-30, 30);
      out.push({ x, z, r: rng.range(1.6, 4.6) });
    }
    this.craters = out;
  }

  /** 0..1 darkening factor at a world position, from proximity to a crater */
  craterShade(x: number, z: number): number {
    let d = 0;
    for (const c of this.craters) {
      const dx = x - c.x, dz = z - c.z;
      const dist2 = dx * dx + dz * dz;
      const rr = c.r * c.r;
      if (dist2 < rr) {
        const t = 1 - Math.sqrt(dist2) / c.r;
        d = Math.max(d, t);
      }
    }
    return d;
  }

  generateHeight() {
    for (let z = 0; z < this.res; z++) {
      for (let x = 0; x < this.res; x++) {
        const wx = (x / (this.res - 1)) * this.W - this.W / 2;
        const wz = (z / (this.res - 1)) * this.D - this.D / 2;
        this.heights[z * this.res + x] = this.sampleTerrain(wx, wz);
      }
    }
  }

  buildMesh() {
    const geo = new THREE.PlaneGeometry(this.W, this.D, this.res - 1, this.res - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + this.W / 2;
      const z = pos.getZ(i) + this.D / 2;
      const gx = Math.round((x / this.W) * (this.res - 1));
      const gz = Math.round((z / this.D) * (this.res - 1));
      pos.setY(i, this.heights[gz * this.res + gx]);
    }
    geo.computeVertexNormals();
    // vertex colors by slope/height/noise
    const colors = new Float32Array(pos.count * 3);
    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    const palette = this.palette();
    const n = this.noise;
    const rng = new RNG(this.cfg.seed ^ 0x91);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const ny = nrm.getY(i);
      const px = pos.getX(i), pz = pos.getZ(i);
      const macro = n.fbm(px * 0.014 + 3.1, pz * 0.014 - 1.7, 3) * 0.5 + 0.5;
      // farmland patchwork: irregular strips of ploughed earth vs grass
      let strips = 0;
      if (this.cfg.variant === 0 || this.cfg.variant === 3) {
        const ang = 0.42 + n.fbm(px * 0.004, pz * 0.004, 2) * 1.4;
        const u = px * Math.cos(ang) + pz * Math.sin(ang);
        const band = Math.sin(u * 0.055 + n.fbm(px * 0.01, pz * 0.01, 2) * 2.4);
        strips = smoothstep(Math.abs(band) - 0.55);
        strips *= smoothstep(0.35 + n.fbm(px * 0.006 + 9, pz * 0.006, 2) * 0.9);
      }
      const t = clamp(n.fbm(px * 0.055, pz * 0.055, 3) * 0.25 + macro * 0.6 + strips * 0.35, 0, 1);
      const dirt = clamp(1 - ny * 2.2, 0, 1) * 0.9;
      let r = lerp(palette[0].x, palette[1].x, t);
      let g = lerp(palette[0].y, palette[1].y, t);
      let b = lerp(palette[0].z, palette[1].z, t);
      // height tint
      const ht = smoothstep((y - 1) / 16);
      r = lerp(r, palette[2].x, ht * 0.5);
      g = lerp(g, palette[2].y, ht * 0.5);
      b = lerp(b, palette[2].z, ht * 0.5);
      // dirt patches
      r = lerp(r, palette[3].x, dirt);
      g = lerp(g, palette[3].y, dirt);
      b = lerp(b, palette[3].z, dirt);
      // mud near center and craters
      const mudZone = clamp(1 - Math.abs(pz) / 40, 0, 1) * 0.5;
      const sparkle = (rng.next() - 0.5) * 0.02;
      r = r * (1 - mudZone) + palette[4].x * mudZone;
      g = g * (1 - mudZone) + palette[4].y * mudZone;
      b = b * (1 - mudZone) + palette[4].z * mudZone;
      const cs = this.craterShade(px, pz);
      if (cs > 0) {
        const k = 1 - cs * 0.62;
        r *= k; g *= k; b *= k;
      }
      colors[i * 3] = clamp(r + sparkle, 0, 1);
      colors[i * 3 + 1] = clamp(g + sparkle, 0, 1);
      colors[i * 3 + 2] = clamp(b + sparkle, 0, 1);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.makeGroundTexture(),
      roughness: 0.97,
      metalness: 0.02,
      flatShading: false,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.group.add(this.mesh);
  }

  makeGroundTexture(): THREE.Texture | null {
    if (typeof document === 'undefined') return null;
    const size = 256;
    const cv = document.createElement('canvas');
    cv.width = size; cv.height = size;
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(size, size);
    const rng = new RNG(this.cfg.seed ^ 0x77ab);
    // value noise blobs for macro variation
    const gridN = 8;
    const grid = new Float32Array((gridN + 1) * (gridN + 1));
    for (let i = 0; i < grid.length; i++) grid[i] = rng.range(0, 1);
    const at = (gx: number, gy: number) => grid[(gy % gridN) * (gridN + 1) + (gx % gridN)];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x / size) * gridN, v = (y / size) * gridN;
        const x0 = Math.floor(u), y0 = Math.floor(v);
        const fx = u - x0, fy = v - y0;
        const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
        const n00 = at(x0, y0), n10 = at(x0 + 1, y0), n01 = at(x0, y0 + 1), n11 = at(x0 + 1, y0 + 1);
        const n = (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
        const val = 0.90 + n * 0.12;
        const i = (y * size + x) * 4;
        img.data[i] = Math.min(255, val * 245);
        img.data[i + 1] = Math.min(255, val * 242);
        img.data[i + 2] = Math.min(255, val * 232);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // sparse soft patches (low contrast so distant ground doesn't sparkle)
    for (let i = 0; i < 260; i++) {
      const x = rng.range(0, size), y = rng.range(0, size);
      const r = rng.range(3, 11);
      const g2 = ctx.createRadialGradient(x, y, 0, x, y, r);
      g2.addColorStop(0, rng.chance(0.5) ? 'rgba(84,78,50,0.10)' : 'rgba(168,160,120,0.08)');
      g2.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g2;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(30, 20);
    tex.anisotropy = 4;
    return tex;
  }

  palette(): THREE.Vector3[] {
    switch (this.cfg.variant) {
      case 1: // forest
        return [
          new THREE.Vector3(0.085, 0.115, 0.055),
          new THREE.Vector3(0.115, 0.14, 0.062),
          new THREE.Vector3(0.15, 0.16, 0.10),
          new THREE.Vector3(0.125, 0.098, 0.062),
          new THREE.Vector3(0.095, 0.075, 0.048),
        ];
      case 2: // urban
        return [
          new THREE.Vector3(0.13, 0.125, 0.115),
          new THREE.Vector3(0.165, 0.155, 0.13),
          new THREE.Vector3(0.205, 0.195, 0.165),
          new THREE.Vector3(0.145, 0.125, 0.10),
          new THREE.Vector3(0.11, 0.10, 0.082),
        ];
      case 3: // steppe
        return [
          new THREE.Vector3(0.155, 0.14, 0.072),
          new THREE.Vector3(0.19, 0.165, 0.088),
          new THREE.Vector3(0.225, 0.195, 0.11),
          new THREE.Vector3(0.165, 0.13, 0.078),
          new THREE.Vector3(0.13, 0.105, 0.062),
        ];
      case 4: // mountains
        return [
          new THREE.Vector3(0.12, 0.115, 0.105),
          new THREE.Vector3(0.16, 0.15, 0.135),
          new THREE.Vector3(0.30, 0.30, 0.29),
          new THREE.Vector3(0.145, 0.125, 0.10),
          new THREE.Vector3(0.115, 0.10, 0.08),
        ];
      case 5: // marsh
        return [
          new THREE.Vector3(0.085, 0.105, 0.075),
          new THREE.Vector3(0.105, 0.12, 0.082),
          new THREE.Vector3(0.135, 0.14, 0.10),
          new THREE.Vector3(0.105, 0.098, 0.072),
          new THREE.Vector3(0.08, 0.085, 0.06),
        ];
      case 6: // hills
        return [
          new THREE.Vector3(0.115, 0.13, 0.07),
          new THREE.Vector3(0.15, 0.16, 0.085),
          new THREE.Vector3(0.20, 0.20, 0.13),
          new THREE.Vector3(0.14, 0.115, 0.075),
          new THREE.Vector3(0.105, 0.09, 0.062),
        ];
      default: // fields
        return [
          new THREE.Vector3(0.125, 0.155, 0.072),
          new THREE.Vector3(0.165, 0.185, 0.09),
          new THREE.Vector3(0.205, 0.205, 0.125),
          new THREE.Vector3(0.175, 0.138, 0.09),
          new THREE.Vector3(0.13, 0.104, 0.068),
        ];
    }
  }

  // Build trench networks on both sides, with zig-zag front-line trenches.
  buildTrenches() {
    const rng = this.rng;
    // Frontline trench lines at z ≈ -20 (A) +22 (B), with zigzag and a gap in the center (no man's land)
    const makeLine = (baseZ: number, side: 'A' | 'B', depth: number): THREE.Vector2[] => {
      const pts: THREE.Vector2[] = [];
      const N = 26;
      for (let i = 0; i <= N; i++) {
        const u = i / N;
        const x = -this.W / 2 + 6 + u * (this.W - 12);
        // zigzag offset + front bulge near center
        const zig = (i % 2 === 0 ? 1 : -1) * 2.6;
        const bulge = Math.exp(-Math.pow((x + 4) / 42, 2)) * 10 * (side === 'A' ? 1 : -1);
        const z = baseZ - bulge * (side === 'A' ? 1 : -1) * 0 + zig * 0.9 + Math.sin(u * 9) * 1.4 + (side === 'A' ? bulge : -bulge);
        pts.push(new THREE.Vector2(x, z));
      }
      return pts;
    };
    // side A frontline at z=-26, but bulges toward center near village
    const lineA = makeLine(-this.trenchZ, 'A', 1.8);
    const lineB = makeLine(this.trenchZ - 2, 'B', 1.8);
    this.trenchPaths.push({ pts: lineA, side: 'A', depth: 1.7 });
    this.trenchPaths.push({ pts: lineB, side: 'B', depth: 1.7 });
    // support trenches
    const supA = makeLine(-this.D * 0.44, 'A', 1.5).map((p) => new THREE.Vector2(p.x, p.y - 4));
    const supB = makeLine(this.D * 0.43, 'B', 1.5).map((p) => new THREE.Vector2(p.x, p.y + 4));
    this.trenchPaths.push({ pts: supA, side: 'A', depth: 1.3 });
    this.trenchPaths.push({ pts: supB, side: 'B', depth: 1.3 });
    // communication trenches (perpendicular)
    for (let k = -3; k <= 3; k++) {
      if (Math.abs(k) === 2) continue;
      const x = (k / 3) * (this.W * 0.42) + rng.range(-8, 8);
      const zNear = sideZA(-this.trenchZ, x) - 2, zFar = -this.D * 0.43;
      this.trenchPaths.push({ pts: [new THREE.Vector2(x, zNear), new THREE.Vector2(x + rng.range(-4, 4), (zNear + zFar) / 2), new THREE.Vector2(x, zFar)], side: 'A', depth: 1.2 });
      const zNearB = this.trenchZ + 2, zFarB = this.D * 0.43;
      this.trenchPaths.push({ pts: [new THREE.Vector2(x + 8, zNearB), new THREE.Vector2(x + 8 + rng.range(-4, 4), (zNearB + zFarB) / 2), new THREE.Vector2(x + 8, zFarB)], side: 'B', depth: 1.2 });
    }
    // Geometry for trenches: dark ribbon on terrain + sandbag walls as instanced boxes later.
    this.buildTrenchVisuals();
  }

  buildTrenchVisuals() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x241b12, roughness: 1, metalness: 0 });
    const sandMat = new THREE.MeshStandardMaterial({ color: 0x8a7a55, roughness: 0.95 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x4a3722, roughness: 0.9 });
    for (const tr of this.trenchPaths) {
      const pts = tr.pts;
      // ribbon geometry along path, offset to terrain
      const positions: number[] = [];
      const indices: number[] = [];
      const w = tr.depth * 0.9;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        const dir = new THREE.Vector2(next.x - prev.x, next.y - prev.y).normalize();
        const nrm = new THREE.Vector2(-dir.y, dir.x).multiplyScalar(w);
        for (const s of [-1, 1]) {
          const x = p.x + nrm.x * s * 0.5;
          const z = p.y + nrm.y * s * 0.5;
          const y = this.getHeight(x, z) + 0.12;
          positions.push(x, y, z);
        }
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
        indices.push(a, c, b, b, c, d);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setIndex(indices);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      this.group.add(m);
      // sandbag parapet on the enemy-facing side
      const facing = tr.side === 'A' ? 1 : -1;
      const bagGeo = new THREE.BoxGeometry(1.5, 0.55, 0.75);
      const count = Math.floor(pts.length * 1.6);
      const inst = new THREE.InstancedMesh(bagGeo, sandMat, count);
      inst.castShadow = true;
      inst.receiveShadow = true;
      const mtx = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      let ci = 0;
      for (let i = 0; i < pts.length - 1 && ci < count; i++) {
        const p = pts[i];
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        const dir = new THREE.Vector2(next.x - prev.x, next.y - prev.y).normalize();
        const nrm = new THREE.Vector2(-dir.y, dir.x).multiplyScalar(w * 0.62 * facing);
        for (let k = 0; k < 2 && ci < count; k++) {
          const t = k / 2;
          const x = lerp(p.x, pts[i + 1].x, t) + nrm.x;
          const z = lerp(p.y, pts[i + 1].y, t) + nrm.y;
          const y = this.getHeight(x, z);
          e.set(0, Math.atan2(dir.x, dir.y) + (Math.random() - 0.5) * 0.1, 0);
          q.setFromEuler(e);
          mtx.compose(new THREE.Vector3(x, y + 0.28 + (k ? 0.4 : 0), z), q, new THREE.Vector3(1, 1, 1));
          inst.setMatrixAt(ci++, mtx);
        }
      }
      inst.count = ci;
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
      // wooden posts along trench
      if (tr.side === 'A') {
        for (let i = 4; i < pts.length; i += 9) {
          const p = pts[i];
          const y = this.getHeight(p.x, p.y);
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.6, 0.18), woodMat);
          post.position.set(p.x - 0.8, y + 0.7, p.y);
          post.castShadow = true;
          this.group.add(post);
        }
      }
    }
  }

  buildDetails() {
    const rng = this.rng;
    const variant = this.cfg.variant;
    // Rocks / bushes / debris via instancing
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x6b665c, roughness: 1, flatShading: true });
    const rockCount = variant === 4 ? 220 : 70;
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    rocks.castShadow = true;
    rocks.receiveShadow = true;
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (let i = 0; i < rockCount; i++) {
      const x = rng.range(-this.W / 2 + 6, this.W / 2 - 6);
      const z = rng.range(-this.D / 2 + 6, this.D / 2 - 6);
      const s = rng.range(0.3, variant === 4 ? 2.4 : 1.1);
      const y = this.getHeight(x, z);
      q.setFromEuler(new THREE.Euler(rng.range(0, 3), rng.range(0, 3), rng.range(0, 3)));
      mtx.compose(new THREE.Vector3(x, y + s * 0.25, z), q, new THREE.Vector3(s, s * 0.7, s));
      rocks.setMatrixAt(i, mtx);
    }
    rocks.instanceMatrix.needsUpdate = true;
    this.group.add(rocks);

    // Trees (forest variant denser)
    this.buildTrees(variant === 1 ? 260 : variant === 4 ? 40 : 70, variant === 1 ? 1.3 : 1);

    // Grass tufts via billboard-ish crossed planes — cheap instanced planes
    if (variant !== 2) this.buildGrassTufts(variant === 3 ? 900 : 1600);

    // broken vehicles
    this.buildWrecks();
    // village
    if (variant !== 4) this.buildVillage(variant === 2 ? 7 : 4);
    // fences / telegraph poles
    this.buildPoles();
  }

  buildTrees(count: number, scale: number) {
    const rng = this.rng;
    let crownsGeoRef: THREE.BufferGeometry;
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.3, 3.2, 5);
    trunkGeo.translate(0, 1.6, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3826, roughness: 1 });
    const crownGeo = new THREE.ConeGeometry(1.9, 4.2, 7);
    crownGeo.translate(0, 4.6, 0);
    const crown2Geo = new THREE.ConeGeometry(1.25, 3.2, 7);
    crown2Geo.translate(0, 7.0, 0);
    // merge the two cones into a single geometry (cheap conifer silhouette)
    {
      const g1 = crownGeo.toNonIndexed();
      const g2 = crown2Geo.toNonIndexed();
      const p1 = g1.getAttribute('position').array as Float32Array;
      const p2 = g2.getAttribute('position').array as Float32Array;
      const merged = new Float32Array(p1.length + p2.length);
      merged.set(p1, 0);
      merged.set(p2, p1.length);
      const gm = new THREE.BufferGeometry();
      gm.setAttribute('position', new THREE.BufferAttribute(merged, 3));
      gm.computeVertexNormals();
      crownGeo.dispose();
      crown2Geo.dispose();
      crownsGeoRef = gm;
    }
    const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98, flatShading: true });
    const crownGeometry = crownsGeoRef;
    // broken trees: lean randomly
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const crowns = new THREE.InstancedMesh(crownGeometry, crownMat, Math.floor(count * 0.75));
    trunks.castShadow = true;
    crowns.castShadow = true;
    crowns.receiveShadow = false;
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const color = new THREE.Color();
    let crownI = 0;
    for (let i = 0; i < count; i++) {
      let x = rng.range(-this.W / 2 + 4, this.W / 2 - 4);
      let z = rng.range(-this.D / 2 + 4, this.D / 2 - 4);
      // keep center strip more open but not empty
      if (Math.abs(z) < 16 && rng.chance(0.75)) z = Math.sign(z || 1) * rng.range(16, this.D / 2 - 4);
      // avoid trenches/village
      if (Math.abs(x) < 20 && Math.abs(z) < 14) continue;
      const s = rng.range(0.7, 1.3) * scale;
      const y = this.getHeight(x, z);
      const lean = rng.chance(0.35) ? rng.range(-0.5, 0.5) : rng.range(-0.06, 0.06);
      q.setFromEuler(new THREE.Euler(lean, rng.range(0, 6.28), rng.range(-0.08, 0.08)));
      mtx.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s, s));
      trunks.setMatrixAt(i, mtx);
      if (crownI < crowns.count && rng.chance(0.75)) {
        crowns.setMatrixAt(crownI, mtx);
        color.setHSL(0.26 + rng.range(-0.04, 0.05), 0.36 + rng.range(-0.1, 0.12), 0.17 + rng.range(-0.05, 0.09));
        crowns.setColorAt(crownI, color);
        crownI++;
      }
    }
    crowns.count = crownI;
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    this.group.add(trunks, crowns);
  }

  buildGrassTufts(count: number) {
    const geo = new THREE.PlaneGeometry(0.8, 0.5);
    geo.translate(0, 0.25, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x4a5230, roughness: 1, side: THREE.DoubleSide, transparent: false });
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const x = this.rng.range(-this.W / 2 + 2, this.W / 2 - 2);
      const z = this.rng.range(-this.D / 2 + 2, this.D / 2 - 2);
      const y = this.getHeight(x, z);
      q.setFromEuler(new THREE.Euler(0, this.rng.range(0, 6.28), 0));
      mtx.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(this.rng.range(0.6, 1.6), this.rng.range(0.6, 1.4), 1));
      inst.setMatrixAt(i, mtx);
      color.setHSL(0.2 + this.rng.range(-0.03, 0.03), 0.25, this.rng.range(0.16, 0.28));
      inst.setColorAt(i, color);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.receiveShadow = true;
    this.group.add(inst);
  }

  buildWrecks() {
    const rng = this.rng;
    const mat = new THREE.MeshStandardMaterial({ color: 0x2f2a22, roughness: 0.85, metalness: 0.35 });
    const burnt = new THREE.MeshStandardMaterial({ color: 0x151210, roughness: 1, metalness: 0.2 });
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.4, 2.8), mat);
      body.position.y = 1.0;
      const turret = new THREE.Mesh(new THREE.BoxGeometry(3, 1.0, 2.2), mat);
      turret.position.set(0.4, 2.0, 0);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 4, 6), mat);
      barrel.rotation.z = Math.PI / 2 - rng.range(-0.15, 0.5);
      barrel.position.set(2.6, 2.1, 0);
      const track1 = new THREE.Mesh(new THREE.BoxGeometry(6, 0.8, 0.7), burnt);
      track1.position.set(0, 0.45, 1.35);
      const track2 = track1.clone();
      track2.position.z = -1.35;
      g.add(body, turret, barrel, track1, track2);
      g.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      let x = rng.range(-100, 100);
      let z = rng.range(-45, 45);
      if (rng.chance(0.6)) z = rng.range(-18, 18);
      const y = this.getHeight(x, z);
      g.position.set(x, y - 0.2, z);
      g.rotation.y = rng.range(0, 6.28);
      g.rotation.z = rng.range(-0.15, 0.15);
      this.group.add(g);
    }
  }

  buildVillage(n: number) {
    const rng = this.rng;
    const wallMats = [
      new THREE.MeshStandardMaterial({ color: 0x9a8c74, roughness: 0.9 }),
      new THREE.MeshStandardMaterial({ color: 0x7e7364, roughness: 0.9 }),
      new THREE.MeshStandardMaterial({ color: 0x61584c, roughness: 0.95 }),
    ];
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2c, roughness: 0.85 });
    const burntMat = new THREE.MeshStandardMaterial({ color: 0x3a3229, roughness: 1 });
    const cx = rng.range(-30, 30);
    const cz = rng.range(-8, 8);
    this.villageZ = cz;
    for (let i = 0; i < n; i++) {
      const x = cx + rng.range(-22, 22);
      const z = cz + rng.range(-14, 14);
      if (Math.abs(Math.abs(z) - 27) < 6) continue;
      const y = this.getHeight(x, z);
      const w = rng.range(5, 10);
      const d = rng.range(5, 9);
      const h = rng.range(3, 5.5);
      const g = new THREE.Group();
      const ruined = rng.chance(0.45);
      if (ruined) {
        // ruined walls
        for (let k = 0; k < 3; k++) {
          const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h * rng.range(0.3, 0.8), 0.4), burntMat);
          wall.position.set((k - 1) * w * 0.3, wall.geometry.parameters.height / 2, (k % 2 ? -1 : 1) * d * 0.4);
          wall.rotation.y = rng.range(-0.1, 0.1);
          wall.castShadow = true;
          wall.receiveShadow = true;
          g.add(wall);
        }
        // rubble
        for (let k = 0; k < 4; k++) {
          const r = new THREE.Mesh(new THREE.BoxGeometry(rng.range(0.4, 1.4), rng.range(0.2, 0.6), rng.range(0.4, 1)), wallMats[2]);
          r.position.set(rng.range(-w / 2, w / 2), 0.2, rng.range(-d / 2, d / 2));
          r.rotation.y = rng.range(0, 3);
          r.castShadow = true;
          g.add(r);
        }
      } else {
        const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), rng.pick(wallMats));
        walls.position.y = h / 2;
        walls.castShadow = true;
        walls.receiveShadow = true;
        g.add(walls);
        const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.72, 2.2, 4), roofMat);
        roof.position.y = h + 1.0;
        roof.rotation.y = Math.PI / 4;
        roof.castShadow = true;
        g.add(roof);
        // windows (emissive-ish)
        const winMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.4 });
        for (let k = 0; k < 2; k++) {
          const win = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.1), winMat);
          win.position.set(-w * 0.22 + k * w * 0.44, h * 0.55, d / 2 + 0.02);
          g.add(win);
        }
      }
      g.position.set(x, y, z);
      g.rotation.y = rng.range(-0.4, 0.4);
      this.group.add(g);
    }
    // rubble stones around the village
    const debrisMat = new THREE.MeshStandardMaterial({ color: 0x6a6153, roughness: 1 });
    const debris = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.3, 0.7), debrisMat, 60);
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (let i = 0; i < 60; i++) {
      const x = cx + rng.range(-26, 26);
      const z = cz + rng.range(-18, 18);
      const y = this.getHeight(x, z);
      q.setFromEuler(new THREE.Euler(0, rng.range(0, 6), 0));
      mtx.compose(new THREE.Vector3(x, y + 0.15, z), q, new THREE.Vector3(1, 1, 1));
      debris.setMatrixAt(i, mtx);
    }
    debris.instanceMatrix.needsUpdate = true;
    debris.castShadow = true;
    this.group.add(debris);
  }

  buildPoles() {
    const rng = this.rng;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3d2f22, roughness: 1 });
    for (let i = -4; i <= 4; i++) {
      const x = i * 26 + rng.range(-3, 3);
      const z = 52;
      const y = this.getHeight(x, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 8, 5), poleMat);
      pole.position.set(x, y + 3.6, z);
      pole.rotation.z = rng.range(-0.2, 0.2);
      pole.castShadow = true;
      this.group.add(pole);
      const cross = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.15, 0.15), poleMat);
      cross.position.set(x, y + 7.0, z);
      cross.rotation.z = pole.rotation.z;
      this.group.add(cross);
    }
  }

  // Find nearest trench point on a side to a position (used for spawning)
  nearestTrench(x: number, z: number, side: 'A' | 'B'): THREE.Vector2 {
    let best: THREE.Vector2 | null = null;
    let bd = Infinity;
    for (const tr of this.trenchPaths) {
      if (tr.side !== side) continue;
      for (const p of tr.pts) {
        const d = (p.x - x) ** 2 + (p.y - z) ** 2;
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
    }
    return best ? (best as THREE.Vector2).clone() : new THREE.Vector2(0, side === 'A' ? -28 : 28);
  }
}

// helper used above
function sideZA(base: number, x: number): number {
  void x;
  return base;
}
