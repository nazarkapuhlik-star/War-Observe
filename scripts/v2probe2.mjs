import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(900);
await page.evaluate(() => { document.querySelector('#btnStart')?.click(); });
await page.waitForTimeout(500);
const r = await page.evaluate(async () => {
  const g = window.game;
  g.startScenario('napoleon1812');
  const best = g.state.battles.filter(b => b.status !== 'resolved').sort((a, b) => (b.displayCount||0) - (a.displayCount||0))[0];
  g.launchBattle(best);
  await new Promise(r => setTimeout(r, 2500));
  const sc = g.battleScene, a = sc.army;
  const measure = async (label) => {
    const t0 = performance.now(); let f = 0;
    await new Promise((res) => { const tick = () => { f++; if (performance.now() - t0 < 3000) requestAnimationFrame(tick); else res(0); }; requestAnimationFrame(tick); });
    return { label, fps: +(f / ((performance.now() - t0) / 1000)).toFixed(1) };
  };
  const out = [];
  out.push(await measure('baseline'));
  a.levelOfDetail = 2; // force simple
  out.push(await measure('lod2'));
  sc.autoQuality = false;
  a.group.visible = false;
  out.push(await measure('no-army'));
  a.group.visible = true;
  return { out, lod: a.levelOfDetail, lq: sc.lowQuality, fpsField: sc.fps };
});
console.log(JSON.stringify(r));
await page.close(); process.exit(0);
