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
  const acc = {};
  const wrap = (obj, name, label) => {
    const orig = obj[name].bind(obj);
    obj[name] = (...args) => { const t = performance.now(); const out = orig(...args); acc[label] = (acc[label] || 0) + performance.now() - t; return out; };
  };
  wrap(a, 'update', 'army.update');
  wrap(a, 'updateInstances', 'army.instances');
  wrap(sc, 'updateCamera', 'cam');
  wrap(sc, 'updateHUD', 'hud');
  wrap(sc, 'checkEnd', 'checkEnd');
  wrap(sc, 'updateShells', 'shells');
  let frames = 0;
  const t0 = performance.now();
  // count frames via rAF for 6 seconds
  await new Promise((res) => { const tick = () => { frames++; if (performance.now() - t0 < 6000) requestAnimationFrame(tick); else res(0); }; requestAnimationFrame(tick); });
  const total = (performance.now() - t0);
  const out = { frames, fps: +(frames / (total / 1000)).toFixed(2), perFrame: {} };
  for (const k of Object.keys(acc)) out.perFrame[k] = +(acc[k] / Math.max(1, frames)).toFixed(2);
  return out;
});
console.log(JSON.stringify(r, null, 1));
await page.close(); process.exit(0);
