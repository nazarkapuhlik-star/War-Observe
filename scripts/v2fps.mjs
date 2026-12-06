import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(900);
await page.evaluate(() => { document.querySelector('#btnStart')?.click(); });
await page.waitForTimeout(400);
for (const sc of ['meridian']) {
  const r = await page.evaluate(async (id) => {
    const g = window.game;
    g.startScenario(id);
    const best = g.state.battles.filter(b => b.status !== 'resolved').sort((a, b) => (b.displayCount||0) - (a.displayCount||0))[0];
    g.launchBattle(best);
    await new Promise(r => setTimeout(r, 7000));
    const sc2 = g.battleScene;
    const t0 = performance.now(); let f = 0;
    await new Promise((res) => { const tick = () => { f++; if (performance.now() - t0 < 5000) requestAnimationFrame(tick); else res(0); }; requestAnimationFrame(tick); });
    const fps = f / ((performance.now() - t0) / 1000);
    const res = { id, units: sc2.army.units.length, fps: +fps.toFixed(1), lq: sc2.lowQuality, pr: sc2.renderer.getPixelRatio() };
    document.querySelector('.battle-wrap')?.remove();
    g.inBattle = false;
    document.body.classList.remove('in-battle');
    return res;
  }, sc);
  console.log(JSON.stringify(r));
}
await page.close(); process.exit(0);
