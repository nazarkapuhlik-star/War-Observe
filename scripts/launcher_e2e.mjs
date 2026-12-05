import puppeteer from 'puppeteer-core';
const URL = 'http://127.0.0.1:33161/index.html';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('P:' + e.message.slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_CONNECTION_CLOSED')) errors.push('C:' + m.text().slice(0, 160)); });
await page.setViewport({ width: 1280, height: 780 });
await page.goto(URL, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => localStorage.setItem('wo_help','1'));
await new Promise((r) => setTimeout(r, 1500));
console.log('intro:', await page.evaluate(() => !!document.querySelector('#btnStart')));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 2600));
console.log('map:', await page.evaluate(() => ({
  fronts: document.querySelectorAll('.front-row').length,
  battles: document.querySelectorAll('.battle-row').length,
  countries: window.game ? 'ok' : 'no game',
})));
await page.evaluate(() => window.game.launchBattle(window.game.state.battles[0], false));
await new Promise((r) => setTimeout(r, 6500));
console.log('3D:', await page.evaluate(() => {
  const s = window.game.battleScene;
  return s ? { units: s.army.units.length, fps: +s.fps.toFixed(0), err: s.lastError.slice(0, 150) } : 'FAILED';
}));
await page.screenshot({ path: 'shots/launcher-battle.jpg', type: 'jpeg', quality: 82 });
await page.evaluate(() => window.game.exitBattle());
await new Promise((r) => setTimeout(r, 1800));
console.log('back:', await page.evaluate(() => !window.game.inBattle));
console.log('errors:', errors.slice(0, 4));
await browser.disconnect();
process.exit(0);
