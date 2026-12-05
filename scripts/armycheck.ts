import { Terrain } from '../src/battle/terrain';
import { Army } from '../src/battle/army';

const t0 = performance.now();
const terrain = new Terrain({ seed: 12345, variant: 1 });
const t1 = performance.now();
console.log('terrain build ms', (t1 - t0).toFixed(1));
const army = new Army({ countA: 1000, countB: 1000, terrain, seed: 999 });
const t2 = performance.now();
console.log('army spawn ms', (t2 - t1).toFixed(1), 'units', army.units.length);
let kills = 0;
army.onKill = () => kills++;
const steps = 3600; // 3 min at 60fps
const t3 = performance.now();
for (let i = 0; i < steps; i++) army.update(1 / 60, i / 60);
const t4 = performance.now();
console.log('sim ms total', (t4 - t3).toFixed(0), 'per step', ((t4 - t3) / steps).toFixed(3), 'fps-equivalent', (1000 / ((t4 - t3) / steps)).toFixed(0));
console.log('alive A/B', army.aliveCount(0), army.aliveCount(1), 'casualties', army.casualtiesA, army.casualtiesB, 'kills cb', kills);
const states: Record<string, number> = {};
for (const u of army.units) if (!u.dead) states[u.state] = (states[u.state] || 0) + 1;
console.log('states', states);
// check for NaN
let nan = 0;
for (const u of army.units) if (!isFinite(u.x) || !isFinite(u.z) || !isFinite(u.y)) nan++;
console.log('NaN units', nan);
// morale
console.log('morale A/B', army.moraleA.toFixed(2), army.moraleB.toFixed(2));
