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
  g.startScenario('kursk1943');
  const b = g.state.battles[0];
  b.displayCount = 6000;
  b.fieldWidth = 523;
  g.launchBattle(b);
  const out = [];
  for (let k = 0; k < 4; k++) {
    await new Promise(r => setTimeout(r, 4000));
    const sc = g.battleScene;
    out.push({ t: (k + 1) * 4, fps: +sc.fps.toFixed(1), lq: sc.lowQuality, pr: sc.renderer.getPixelRatio(), units: sc.army.units.length, W: sc.terrain.W, D: sc.terrain.D, kind: b.terrainKind });
  }
  return out;
});
console.log(JSON.stringify(r));
await page.close(); process.exit(0);
