import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(900);
await page.evaluate(() => { document.querySelector('#btnStart')?.click(); });
await page.waitForTimeout(600);
const res = await page.evaluate(async () => {
  const g = window.game;
  g.startScenario('kursk1943');
  const s = g.state;
  const best = s.battles.filter(b => b.status !== 'resolved').sort((a, b) => (b.displayCount||0) - (a.displayCount||0))[0];
  g.launchBattle(best);
  await new Promise(r => setTimeout(r, 2500));
  const sc = g.battleScene;
  const measure = async (label) => {
    const t0 = performance.now(); let f = 0;
    await new Promise((res) => { const tick = () => { f++; if (performance.now() - t0 < 2000) requestAnimationFrame(tick); else res(0); }; requestAnimationFrame(tick); });
    return { label, fps: +(f / ((performance.now() - t0) / 1000)).toFixed(1) };
  };
  const out = [];
  out.push(await measure('baseline'));
  sc.renderer.shadowMap.enabled = false;
  out.push(await measure('no-shadows'));
  sc.composer = null;
  out.push(await measure('no-composer'));
  sc.army.group.visible = false;
  out.push(await measure('no-army'));
  sc.terrain.group.visible = false;
  out.push(await measure('no-terrain'));
  // count shadow casters
  let casters = 0;
  sc.scene.traverse((o) => { if (o.castShadow) casters++; });
  return { out, casters, units: sc.army.units.length, drawCalls: sc.renderer.info.render.calls, tris: sc.renderer.info.render.triangles };
});
console.log(JSON.stringify(res, null, 1));
await page.close();
process.exit(0);
