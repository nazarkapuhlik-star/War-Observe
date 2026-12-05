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
await page.evaluate(() => {
  window.game.launchBattle(window.game.state.battles[0], false);
  window.game.battleScene.showFpChoice();
});
await new Promise((r) => setTimeout(r, 2200));
await page.evaluate(() => document.querySelector('.bat-choose [data-side="A"]')?.click());
await new Promise((r) => setTimeout(r, 6000));
await page.screenshot({ path: 'shots/08-fp.png' });
// look toward enemy
await page.evaluate(() => { const p = window.game.battleScene.player; p.pitch = 0.02; p.yaw = 0.15; });
await new Promise((r) => setTimeout(r, 2500));
await page.screenshot({ path: 'shots/09-fp-aim.png' });
// wide shot brighter
await page.evaluate(() => {
  const s = window.game.battleScene; s.exitFP(); s.applyCameraMode('orbit'); s.orbitAnim = null;
  s.orbit.theta = 2.6; s.orbit.phi = 0.6; s.orbit.dist = 90; s.orbit.target.set(0, 3, 0);
});
await new Promise((r) => setTimeout(r, 5000));
await page.screenshot({ path: 'shots/06-battle3d-wide.png' });
await browser.disconnect();
process.exit(0);
