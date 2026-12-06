import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message.slice(0, 250)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('CONNECTION_CLOSED')) logs.push('ERR: ' + m.text().slice(0, 180)); });
await page.setViewport({ width: 1400, height: 860 });
await page.goto('file:///home/user/War-Observe/dist-single/index.html', { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => localStorage.setItem('wo_help','1'));
await new Promise((r) => setTimeout(r, 1500));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 3200));
// audio state + interactions
const audio = await page.evaluate(async () => {
  const S = window.game && window.game.sound;
  try { (window.game).sound?.init?.(); } catch (e) {}
  // find the singleton through a click
  document.querySelector('.front-row')?.click();
  await new Promise(r => setTimeout(r, 300));
  const AC = window.AudioContext || window.webkitAudioContext;
  return { hasAudioContext: !!AC, state: window.__audioState || 'unknown' };
});
console.log('audio:', JSON.stringify(audio));
// FP mode from file://
await page.evaluate(() => {
  window.game.launchBattle(window.game.state.battles[0], false);
  window.game.battleScene.showFpChoice();
});
await new Promise((r) => setTimeout(r, 2000));
await page.evaluate(() => document.querySelector('.bat-choose [data-side="A"]')?.click());
await new Promise((r) => setTimeout(r, 5000));
console.log('FP:', JSON.stringify(await page.evaluate(() => {
  const s = window.game.battleScene;
  const p = s?.player;
  return p ? { mode: s.mode, side: p.side, lock: p.pointerLocked, noLock: p.lockUnavailable } : 'no player';
})));
await page.screenshot({ path: '/tmp/single-fp.png' });
// exit and check map again
await page.evaluate(() => window.game.exitBattle());
await new Promise((r) => setTimeout(r, 2000));
console.log('back to map:', await page.evaluate(() => !window.game.inBattle && !!document.querySelector('.front-row')));
console.log('errors:', logs.slice(0, 5));
await browser.disconnect();
process.exit(0);
