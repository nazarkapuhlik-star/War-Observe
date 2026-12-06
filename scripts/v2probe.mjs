import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(900);
await page.evaluate(() => { document.querySelector('#btnStart')?.click(); });
await page.waitForTimeout(500);
const probe = async (scenario) => {
  const r = await page.evaluate(async (id) => {
    const g = window.game;
    g.startScenario(id);
    const best = g.state.battles.filter(b => b.status !== 'resolved').sort((a, b) => (b.displayCount||0) - (a.displayCount||0))[0];
    g.launchBattle(best);
    await new Promise(r => setTimeout(r, 2200));
    const sc = g.battleScene, a = sc.army;
    const t = performance.now(); sc.renderer.render(sc.scene, sc.camera); const ms = performance.now() - t;
    const info = sc.renderer.info.render;
    const prog = sc.renderer.info.programs?.length;
    document.querySelector('.battle-wrap')?.remove(); g.inBattle = false; document.body.classList.remove('in-battle');
    return { id, units: a.units.length, ms: +ms.toFixed(0), calls: info.calls, tris: info.triangles, programs: prog, lq: sc.lowQuality };
  }, scenario);
  console.log(JSON.stringify(r));
};
await probe('napoleon1812');
await probe('meridian');

await page.close(); process.exit(0);
