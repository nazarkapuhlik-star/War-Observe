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
  const sc = g.battleScene, a = sc.army;
  const R = () => sc.renderer.render(sc.scene, sc.camera);
  const time = (fn, n = 2) => { const t = performance.now(); for (let i = 0; i < n; i++) fn(); return Math.round((performance.now() - t) / n); };
  R();
  const out = { base: time(R) };
  sc.composer = null;
  out.noComposer = time(R);
  const g0 = a.group.children.filter(c => c.isInstancedMesh);
  // hide by name tags? instanced meshes inside army group: bodies heads helmets limbs rifles flash blood tracer
  // find by geometry type/size heuristics: hide all but bodies
  g0.forEach((m, i) => { if (m !== a.bodies) m.visible = false; });
  out.bodyOnly = time(R);
  a.bodies.visible = false;
  out.noArmy = time(R);
  a.bodies.visible = true;
  g0.forEach((m) => (m.visible = true));
  // disable shadows
  sc.renderer.shadowMap.enabled = false;
  out.noShadow = time(R);
  sc.renderer.shadowMap.enabled = true;
  // sky / clouds / post
  sc.skyDome.visible = false;
  out.noSky = time(R);
  sc.skyDome.visible = true;
  return out;
});
console.log(JSON.stringify(r));
await page.close(); process.exit(0);
