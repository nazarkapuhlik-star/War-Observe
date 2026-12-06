import { chromium } from 'playwright';
const url = process.argv[2] || 'http://127.0.0.1:4173/index.html';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(1500);
await page.evaluate(() => { const b = document.querySelector('#btnStart'); if (b) b.click(); });
await page.waitForTimeout(1200);
// pick a huge ww2 scenario
const info = await page.evaluate(async () => {
  const g = window.game;
  const before = { scenario: g.state.scenarioId, peaceful: g.state.peaceful, cities: g.state.cities.length, rail: g.state.rail.length, div: g.state.divisions.length };
  g.startScenario('barbarossa1941');
  return { before, after: { scenario: g.state.scenarioId, era: g.state.era, fronts: g.state.fronts.length, cities: g.state.cities.length, rail: g.state.rail.length, div: g.state.divisions.length, battles: g.state.battles.length, max: g.state.maxPerSide } };
});
await page.waitForTimeout(800);
await page.screenshot({ path: 'shots/v2-map.png' });
// peace scenario
const peace = await page.evaluate(() => {
  window.game.startScenario('meridian');
  return { peaceful: window.game.state.peaceful, fronts: window.game.state.fronts.length };
});
await page.waitForTimeout(1000);
await page.screenshot({ path: 'shots/v2-peace.png' });
// start the war via API and open the biggest battle
const war = await page.evaluate(() => {
  const g = window.game;
  g.state = window.game.state;
  // declare war through the real path
  g.openWarDeclaration();
  return true;
});
await page.waitForTimeout(400);
await page.screenshot({ path: 'shots/v2-wardecl.png' });
const goOk = await page.evaluate(() => {
  const btn = document.querySelector('#warGo');
  if (!btn) return false;
  btn.click();
  return { peaceful: window.game.state.peaceful, battles: window.game.state.battles.length };
});
await page.waitForTimeout(1500);
await page.screenshot({ path: 'shots/v2-war.png' });
console.log(JSON.stringify({ info, peace, war, goOk, errs: errs.slice(0, 6) }, null, 1));
await page.close();
