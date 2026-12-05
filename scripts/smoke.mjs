// JSDOM smoke test of the full UI boot path with stubbed canvas/WebGL.
import { JSDOM } from 'jsdom';
import fs from 'fs';

const html = '';

const bundle = fs.readFileSync('/tmp/bundle.js', 'utf8');

const dom = new JSDOM(`<!doctype html><html><body><div id="app"><div class="boot">boot</div></div></body></html>`, {
  url: 'http://localhost/',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
});
const { window } = dom;

// ---- stubs ----
function make2D() {
  const grad = { addColorStop() {} };
  const noop = () => {};
  return new Proxy({
    canvas: null, createLinearGradient: () => grad, createRadialGradient: () => grad,
    measureText: () => ({ width: 40 }), getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    createPattern: () => null, createImageData: () => ({ data: new Uint8ClampedArray(4) }),
  }, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'string') return noop;
      return undefined;
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}
window.HTMLCanvasElement.prototype.getContext = function (type) {
  if (type === '2d') { const c = make2D(); c.canvas = this; return c; }
  return null;
};
window.HTMLCanvasElement.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720 }; };
Object.defineProperty(window.HTMLCanvasElement.prototype, 'clientWidth', { get() { return 1280; } });
Object.defineProperty(window.HTMLCanvasElement.prototype, 'clientHeight', { get() { return 720; } });
window.Path2D = class { moveTo() {} lineTo() {} closePath() {} arc() {} arcTo() {} rect() {} };
window.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
window.AudioContext = class {
  constructor() { this.sampleRate = 44100; this.currentTime = 0; this.destination = {}; this.state = 'running'; }
  createGain() { return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; }, disconnect() {} }; }
  createBiquadFilter() { return { type: '', frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, Q: { value: 1 }, connect() { return this; }, disconnect() {} }; }
  createBufferSource() { return { buffer: null, loop: false, playbackRate: { value: 1 }, connect() { return this; }, start() {}, stop() {}, disconnect() {} }; }
  createBuffer(ch, len) { return { getChannelData() { return new Float32Array(len); } }; }
  createOscillator() { return { type: '', frequency: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, detune: { value: 0 }, connect() { return this; }, start() {}, stop() {}, disconnect() {} }; }
  createStereoPanner() { return { pan: { value: 0 }, connect() { return this; } }; }
  resume() { return Promise.resolve(); }
};
window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
window.cancelAnimationFrame = (id) => clearTimeout(id);
window.devicePixelRatio = 1;
window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });

const errors = [];
window.addEventListener('error', (e) => errors.push(e.message + ' @ ' + e.filename + ':' + e.lineno));
const origError = console.error;

// add an events/console capturing
let logs = [];
dom.window.console.error = (...args) => { logs.push('ERR ' + args.map(String).join(' ')); };
dom.window.console.warn = (...args) => { logs.push('WARN ' + args.map(String).join(' ')); };
dom.window.console.log = (...args) => { logs.push('LOG ' + args.map(String).join(' ')); };

try {
  dom.window.eval(bundle);
} catch (e) {
  console.error('Bundle eval threw:', e.stack);
  process.exit(1);
}

await new Promise((r) => setTimeout(r, 1200));
const g = dom.window.game;
console.log('game object:', !!g);
if (!g) { console.log(logs.join('\n')); process.exit(2); }
console.log('fronts:', g.state.fronts.length, 'battles:', g.state.battles.length);
// simulate clicking start
const btn = dom.window.document.getElementById('btnStart');
console.log('start button exists:', !!btn);
btn?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 2500));
console.log('state hours after 2.5s:', g.state.hours.toFixed(2));
console.log('front rows rendered:', dom.window.document.querySelectorAll('.front-row').length);
console.log('battle rows rendered:', dom.window.document.querySelectorAll('.battle-row').length);
// click a front
const row = dom.window.document.querySelector('.front-row');
row?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 300));
console.log('intel panel has sectors:', dom.window.document.querySelectorAll('.sector').length);
// click battle from list
const brow = dom.window.document.querySelector('.battle-row');
brow?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 300));
const modal = dom.window.document.querySelector('.modal-back');
console.log('battle brief modal:', !!modal, modal ? modal.querySelector('h2')?.textContent : '');
// open help
console.log('errors:', errors.length ? errors : 'none');
const errs = logs.filter((l) => l.startsWith('ERR'));
console.log('console errors:', errs.length ? errs.slice(0, 10) : 'none');
console.log('logs sample:', logs.filter(l=>l.startsWith('LOG')).slice(0,6));
process.exit(0);
