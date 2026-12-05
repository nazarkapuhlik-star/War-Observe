// Headless logic checks: game simulation, army AI balance, battle resolution.
import { createInitialState, simStep, spawnBattle } from '../src/data/game';
import { RNG } from '../src/util';

const state = createInitialState(4242);
let minA = Infinity, maxA = 0;
for (let i = 0; i < 400; i++) {
  simStep(state, 0.5);
  const totalBattles = state.battles.length;
  if (i % 50 === 0) {
    console.log(`t=${state.hours.toFixed(0)}h day=${state.day} fronts=${state.fronts.length} battles=${totalBattles} unresolved=${state.battles.filter(b=>b.status!=='resolved').length} lossesA=${Math.round(state.totalLosses.A/1000)}k lossesB=${Math.round(state.totalLosses.B/1000)}k score=${state.scored.A}:${state.scored.B}`);
  }
}
const totalA = state.fronts.reduce((t,f)=>t+f.personnel.A,0);
const totalB = state.fronts.reduce((t,f)=>t+f.personnel.B,0);
console.log('final personnel A/B', Math.round(totalA/1000)+'k', Math.round(totalB/1000)+'k');
console.log('news items', state.news.length, 'sample:', state.news[0]?.text?.slice(0,120));
// sanity
let errors = 0;
for (const f of state.fronts) {
  if (!isFinite(f.personnel.A) || !isFinite(f.personnel.B) || f.personnel.A < 0) { console.error('bad front', f.id, f.personnel); errors++; }
  for (const s of f.segments) if (!isFinite(s.a[0]) || !isFinite(s.b[1])) { console.error('bad seg', f.id); errors++; }
}
for (const b of state.battles) if (!isFinite(b.location[0]) || !isFinite(b.location[1])) { console.error('bad battle loc', b.name); errors++; }
// spawn battle check
const before = state.battles.length;
spawnBattle(state, state.fronts[0], new RNG(7));
console.log('spawn works', state.battles.length === before + 1);
console.log(errors === 0 ? 'SIM OK' : 'SIM ERRORS ' + errors);
