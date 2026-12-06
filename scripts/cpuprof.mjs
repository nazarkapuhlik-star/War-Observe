import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(900);
await page.evaluate(() => { document.querySelector('#btnStart')?.click(); });
await page.waitForTimeout(600);
const r = await page.evaluate(async () => {
  const g = window.game;
  g.startScenario('kursk1943');
  const s = g.state;
  const best = s.battles.filter(b => b.status !== 'resolved').sort((a, b) => (b.displayCount||0) - (a.displayCount||0))[0];
  g.launchBattle(best);
  await new Promise(r => setTimeout(r, 2500));
  const sc = g.battleScene;
  const a = sc.army;
  // isolate CPU: time army.update and a bare render
  const t0 = performance.now();
  for (let i = 0; i < 3; i++) a.update(0.033, sc.time);
  const armyMs = (performance.now() - t0) / 3;
  const t1 = performance.now();
  sc.renderer.render(sc.scene, sc.camera);
  const renderMs = performance.now() - t1;
  // hide army and render again
  a.group.visible = false;
  const t2 = performance.now();
  sc.renderer.render(sc.scene, sc.camera);
  const renderNoArmyMs = performance.now() - t2;
  a.group.visible = true;
  // how much of army.update is applyVisuals?
  const t3 = performance.now();
  void 0;
  for (let i = 0; i < 3; i++) a.applyVisuals?.();
  const visMs = (performance.now() - t3) / 3;
  return { units: a.units.length, armyMs: +armyMs.toFixed(2), renderMs: +renderMs.toFixed(1), renderNoArmyMs: +renderNoArmyMs.toFixed(1), visMs: +visMs.toFixed(2), pixelRatio: sc.renderer.getPixelRatio(), w: sc.canvas.width, h: sc.canvas.height };
});
console.log(JSON.stringify(r));
await page.close(); process.exit(0);
