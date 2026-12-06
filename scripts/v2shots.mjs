import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.setViewportSize({ width: 1400, height: 800 });
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(900);
await page.evaluate(() => { document.querySelector('#btnStart')?.click(); });
await page.waitForTimeout(600);
await page.evaluate(() => {
  const g = window.game;
  g.startScenario('kursk1943');
  const b = g.state.battles[0];
  b.displayCount = 6000;
  b.fieldWidth = 523;
  b.terrainKind = 'bocage';
  g.launchBattle(b);
});
await page.waitForTimeout(5000);
// orbit wide
await page.evaluate(() => {
  const sc = window.game.battleScene;
  sc.applyCameraMode('orbit');
  sc.orbit.dist = 330; sc.orbit.phi = 0.72; sc.orbit.theta = -1.1;
});
await page.waitForTimeout(1600);
await page.screenshot({ path: 'shots/v2-6000-wide.png' });
// low angle near the line
await page.evaluate(() => {
  const sc = window.game.battleScene;
  sc.orbit.dist = 120; sc.orbit.phi = 1.12; sc.orbit.theta = -0.4;
});
await page.waitForTimeout(1400);
await page.screenshot({ path: 'shots/v2-6000-low.png' });
// vehicles close-up: zoom to rear area of team A (tanks)
await page.evaluate(() => {
  const sc = window.game.battleScene;
  sc.orbit.dist = 60; sc.orbit.phi = 1.05; sc.orbit.theta = Math.PI; sc.orbit.target.set(0, 2, -80);
});
await page.waitForTimeout(1400);
await page.screenshot({ path: 'shots/v2-vehicles.png' });
await page.evaluate(() => { const sc = window.game.battleScene; sc.applyCameraMode('cinematic'); });
await page.waitForTimeout(3000);
await page.screenshot({ path: 'shots/v2-6000-cine.png' });
await page.close(); process.exit(0);
