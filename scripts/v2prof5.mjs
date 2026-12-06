import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(900);
await page.evaluate(() => { document.querySelector('#btnStart')?.click(); });
await page.waitForTimeout(400);
const r = await page.evaluate(async () => {
  const g = window.game;
  g.startScenario('napoleon1812');
  const best = g.state.battles.filter(b => b.status !== 'resolved').sort((a, b) => (b.displayCount||0) - (a.displayCount||0))[0];
  g.launchBattle(best);
  await new Promise(r => setTimeout(r, 2200));
  const a = g.battleScene.army;
  // CPU profile of update() with the browser profiler
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) a.update(0.033, i * 0.033);
  const total = (performance.now() - t0) / 5;
  // instrument internals by timing sub-phases approximately: count alive & targets
  let withTarget = 0, fighting = 0, advancing = 0;
  for (const u of a.units) {
    if (u.dead) continue;
    if (u.targetEnemy >= 0) withTarget++;
    if (u.state === 'fight') fighting++;
    if (u.state === 'advance') advancing++;
  }
  return { updateMs: +total.toFixed(1), n: a.units.length, withTarget, fighting, advancing, heavy: a.heavy };
});
console.log(JSON.stringify(r));
await page.close(); process.exit(0);
