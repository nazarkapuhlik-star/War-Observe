import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('P:' + e.message.slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_CONNECTION_CLOSED')) errors.push('C:' + m.text().slice(0, 160)); });
await page.setViewport({ width: 1200, height: 760 });
// simulate the embedded preview origin
await page.goto('http://localhost:4173/', { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => localStorage.setItem('wo_help','1'));
await new Promise((r) => setTimeout(r, 1400));
console.log('boot:', await page.evaluate(() => ({
  title: document.title,
  intro: !!document.querySelector('#btnStart'),
  canvas: !!document.querySelector('canvas'),
  game: !!window.game,
})));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 2600));
console.log('map:', await page.evaluate(() => ({
  fronts: document.querySelectorAll('.front-row').length,
  battles: document.querySelectorAll('.battle-row').length,
  ticks: window.game.state.hours.toFixed(2),
})));
// camera zoom via wheel
await page.mouse.move(700, 400);
await page.mouse.wheel({ deltaY: -600 });
await new Promise((r) => setTimeout(r, 1200));
console.log('zoom:', await page.evaluate(() => +window.game.map.view.zoom.toFixed(2)));
// 3D battle
await page.evaluate(() => window.game.launchBattle(window.game.state.battles[0], false));
await new Promise((r) => setTimeout(r, 6000));
console.log('3d:', await page.evaluate(() => {
  const s = window.game.battleScene;
  return s ? { fps: +s.fps.toFixed(1), units: s.army.units.length, err: s.lastError.slice(0, 200) } : 'no scene';
}));
await page.screenshot({ path: 'shots/05-battle3d.png' });
await page.evaluate(() => window.game.exitBattle());
await new Promise((r) => setTimeout(r, 2000));
console.log('back:', await page.evaluate(() => !window.game.inBattle));
console.log('errors:', errors.slice(0, 5));
await browser.disconnect();
process.exit(0);
