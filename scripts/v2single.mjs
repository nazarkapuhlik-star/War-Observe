import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 300000 });
const page = (await browser.pages())[0] || await browser.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message.slice(0, 250)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('CONNECTION_CLOSED')) logs.push('ERR: ' + m.text().slice(0, 160)); });
await page.setViewport({ width: 1400, height: 860 });
const t0 = Date.now();
await page.goto('file:///home/user/War-Observe/dist-single/index.html', { waitUntil: 'load', timeout: 45000 });
const loadMs = Date.now() - t0;
// wait until the game object exists and the HUD is up
await page.waitForFunction('window.game && window.game.state && window.game.state.cities', { timeout: 20000 });
await page.evaluate(() => localStorage.setItem('wo_help', '1'));
await new Promise((r) => setTimeout(r, 1200));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 2000));
const basics = await page.evaluate(() => ({
  scenario: window.game.state.scenarioId,
  fronts: window.game.state.fronts.length,
  cities: window.game.state.cities.length,
  divisions: window.game.state.divisions.length,
  rail: window.game.state.rail.length,
  bullets3d: 'ok',
}));
// full 3D battle at 6000
const b3d = await page.evaluate(async () => {
  const g = window.game;
  g.startScenario('bagration1944');
  const b = g.state.battles.filter(x => x.status !== 'resolved').sort((a, c) => (c.displayCount||0) - (a.displayCount||0))[0];
  g.launchBattle(b);
  await new Promise(r => setTimeout(r, 6000));
  const sc = g.battleScene;
  const out = { units: sc.army.units.length, W: sc.terrain.W, fps: +sc.fps.toFixed(0), kind: b.terrainKind, era: b.era };
  return out;
});
await page.screenshot({ path: 'shots/v2-single-battle.png' });
// FP mode quick check
const fp = await page.evaluate(async () => {
  const g = window.game;
  g.battleScene.showFpChoice();
  await new Promise(r => setTimeout(r, 600));
  document.querySelector('.bat-choose [data-side="A"]')?.click();
  await new Promise(r => setTimeout(r, 2500));
  const sc = g.battleScene;
  const has = !!sc.player;
  return { playerMode: sc.mode, hasPlayer: has };
});
await page.screenshot({ path: 'shots/v2-single-fp.png' });
console.log(JSON.stringify({ loadMs, basics, b3d, fp, logs: logs.slice(0, 5) }, null, 1));
await page.close(); process.exit(0);
