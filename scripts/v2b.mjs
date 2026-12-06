import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
page.on('pageerror', (e) => errs.push('PAGEERR ' + e.message.slice(0, 160)));
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(1000);
await page.evaluate(() => { document.querySelector('#btnStart')?.click(); });
await page.waitForTimeout(700);
// load the biggest ww2 scenario and launch the largest battle directly in 3D
const launch = await page.evaluate(() => {
  const g = window.game;
  g.startScenario('kursk1943');
  const s = g.state;
  let best = s.battles.filter(b => b.status !== 'resolved').sort((a, b) => (b.displayCount||0) - (a.displayCount||0))[0] || s.battles[0];
  window.__b = best;
  g.launchBattle(best);
  return { name: best.name, dc: best.displayCount, w: best.fieldWidth, kind: best.terrainKind, era: best.era };
});
console.log('launch:', JSON.stringify(launch));
await page.waitForTimeout(4000);
// sample fps + army stats
const stats = await page.evaluate(async () => {
  const g = window.game;
  const sc = g.battleScene;
  const a = sc.army;
  const t0 = performance.now();
  let frames = 0;
  await new Promise((res) => {
    const tick = () => { frames++; if (performance.now() - t0 < 3000) requestAnimationFrame(tick); else res(0); };
    requestAnimationFrame(tick);
  });
  const fps = frames / ((performance.now() - t0) / 1000);
  return { fps: Math.round(fps), units: a.units.length, W: sc.terrain.W, D: sc.terrain.D, mode: sc.mode, alive: a.units.filter(u=>u.alive).length };
});
console.log('stats:', JSON.stringify(stats));
// camera views: orbit zoomed out for a wide shot
await page.evaluate(() => { window.game.battleScene.applyCameraMode('orbit'); window.game.battleScene.orbit.dist = 260; window.game.battleScene.orbit.phi = 0.62; });
await page.waitForTimeout(900);
await page.screenshot({ path: 'shots/v2-battle-wide.png' });
await page.evaluate(() => { const s = window.game.battleScene; s.mode = 'cinematic'; s.applyCameraMode('cinematic'); });
await page.waitForTimeout(2500);
await page.screenshot({ path: 'shots/v2-battle-cine.png' });
console.log('errs:', JSON.stringify(errs.slice(0, 6)));
await page.close();
process.exit(0);
