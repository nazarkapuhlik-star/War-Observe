import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
await page.setViewport({ width: 1200, height: 760 });
await page.goto('http://localhost:4173/', { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => localStorage.setItem('wo_help','1'));
await new Promise((r) => setTimeout(r, 1400));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 2200));
await page.evaluate(() => document.querySelector('.modal__close')?.click());
await page.evaluate(() => window.game.launchBattle(window.game.state.battles[0], false));
await new Promise((r) => setTimeout(r, 7000));
await page.screenshot({ path: 'shots/05-battle3d.png' });
await page.evaluate(() => {
  const s = window.game.battleScene;
  s.applyCameraMode('orbit'); s.orbitAnim = null;
  s.orbit.theta = 2.6; s.orbit.phi = 0.62; s.orbit.dist = 95; s.orbit.target.set(0, 3, 0);
});
await new Promise((r) => setTimeout(r, 5000));
await page.screenshot({ path: 'shots/06-battle3d-wide.png' });
await page.evaluate(() => {
  const s = window.game.battleScene;
  s.orbit.theta = -1.25; s.orbit.phi = 0.09; s.orbit.dist = 13; s.orbit.target.set(-6, 1.2, -20);
});
await new Promise((r) => setTimeout(r, 4500));
await page.screenshot({ path: 'shots/07-battle3d-low.png' });
await browser.disconnect();
process.exit(0);
