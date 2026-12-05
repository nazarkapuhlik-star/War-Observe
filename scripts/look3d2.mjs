import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
await page.setViewport({ width: 1000, height: 620 });
await page.goto('http://localhost:4173/', { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => localStorage.setItem('wo_help','1'));
await new Promise((r) => setTimeout(r, 1500));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 2200));
await page.evaluate(() => document.querySelector('.modal__close')?.click());
// pick a battle whose terrain variant is fields/forest
await page.evaluate(() => {
  const b = window.game.state.battles.find(x => x.frontId === 'baltic') || window.game.state.battles[0];
  window.game.launchBattle(b, false);
  const s = window.game.battleScene;
  s.applyCameraMode('orbit');
  s.orbitAnim = null;
  s.orbit.theta = 0.4; s.orbit.phi = 0.30; s.orbit.dist = 62; s.orbit.target.set(0, 2, 0);
});
await new Promise((r) => setTimeout(r, 6000));
await page.screenshot({ path: 'shots/r1-newterrain.png' });
await page.evaluate(() => { const s = window.game.battleScene; s.orbit.phi = 0.12; s.orbit.dist = 40; s.orbit.target.set(0, 1, -10); });
await new Promise((r) => setTimeout(r, 4000));
await page.screenshot({ path: 'shots/r2-low.png' });
await browser.disconnect();
process.exit(0);
