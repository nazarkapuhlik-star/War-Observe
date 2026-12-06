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
  await new Promise(r => setTimeout(r, 2500));
  const sc = g.battleScene, a = sc.army;
  const R = () => sc.renderer.render(sc.scene, sc.camera);
  const time = (fn, n = 2) => { const t = performance.now(); for (let i = 0; i < n; i++) fn(); return Math.round((performance.now() - t) / n); };
  R();
  const out = { units: a.units.length, base: time(R) };
  a.group.visible = false;
  out.noArmy = time(R);
  a.group.visible = true;
  // hide the soldiers' shadow casters only
  const casters = [];
  sc.scene.traverse((o) => { if (o.castShadow) casters.push(o); });
  out.casters = casters.length;
  casters.forEach((c) => (c.castShadow = false));
  out.noCasters = time(R);
  casters.forEach((c) => (c.castShadow = true));
  // resolution check
  out.cw = sc.canvas.width;
  out.ch = sc.canvas.height;
  return out;
});
console.log(JSON.stringify(r));
await page.close(); process.exit(0);
