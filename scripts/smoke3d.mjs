// Smoke test battle scene construction + FP mode with heavy stubs.
import { JSDOM } from 'jsdom';
import fs from 'fs';

const dom = new JSDOM(`<!doctype html><html><body><div id="app"></div></body></html>`, {
  url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only',
});
const { window } = dom;
function make2D() {
  const grad = { addColorStop() {} };
  const noop = () => {};
  return new Proxy({ createLinearGradient: () => grad, createRadialGradient: () => grad, measureText: () => ({ width: 40 }) }, {
    get(t, k) { if (k in t) return t[k]; return typeof k === 'string' ? noop : undefined; },
    set(t, k, v) { t[k] = v; return true; },
  });
}
window.HTMLCanvasElement.prototype.getContext = function (type) { if (type === '2d') return make2D(); return null; };
window.HTMLCanvasElement.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, width: 1280, height: 720 }; };
Object.defineProperty(window.HTMLCanvasElement.prototype, 'clientWidth', { get() { return 1280; } });
Object.defineProperty(window.HTMLCanvasElement.prototype, 'clientHeight', { get() { return 720; } });
window.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
window.ResizeObserver = class { observe() {} disconnect() {} };
window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
window.devicePixelRatio = 1;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
window.AudioContext = class {
  constructor() { this.sampleRate = 44100; this.currentTime = 0; this.destination = {}; this.state = 'running'; }
  createGain() { return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; }, disconnect() {} }; }
  createBiquadFilter() { return { type: '', frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, Q: { value: 1 }, connect() { return this; }, disconnect() {} }; }
  createBufferSource() { return { buffer: null, loop: false, playbackRate: { value: 1 }, connect() { return this; }, start() {}, stop() {}, disconnect() {} }; }
  createBuffer(ch, len) { return { getChannelData() { return new Float32Array(len); } }; }
  createOscillator() { return { type: '', frequency: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, detune: { value: 0 }, connect() { return this; }, start() {}, stop() {}, disconnect() {} }; }
  resume() { return Promise.resolve(); }
};
const logs = [];
window.console.error = (...a) => logs.push('ERR ' + a.map(String).join(' '));
window.console.warn = (...a) => logs.push('WARN ' + a.map(String).join(' '));

// NOTE: three.js needs real WebGL. We stub WebGLRenderer to avoid failing.
window.eval(fs.readFileSync('/tmp/bundle.js', 'utf8'));
const g = window.game;
const battle = g.state.battles[0];
console.log('battle:', battle.name, battle.forces);

// Simulate battle launch; WebGL renderer cannot be created in jsdom -> expect graceful toast
g.launchBattle(battle, false);
await new Promise((r) => setTimeout(r, 800));
console.log('inBattle:', g.inBattle);
console.log('overlay present:', !!window.document.querySelector('.battle-wrap'));
const toasts = [...window.document.querySelectorAll('.toast')].map(t => t.textContent.slice(0, 80));
console.log('toasts:', toasts);
console.log(logs.filter(l=>l.startsWith('ERR')).slice(0,5));
process.exit(0);
