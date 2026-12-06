import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 200000 });
const page = (await browser.pages())[0] || await browser.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message.slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('CONNECTION_CLOSED')) logs.push('ERR: ' + m.text().slice(0, 140)); });
await page.setViewport({ width: 1366, height: 800 });
await page.goto('file:///tmp/pkgtest/WAR-OBSERVE.html', { waitUntil: 'load', timeout: 40000 });
await new Promise((r) => setTimeout(r, 1500));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 1500));
const st = await page.evaluate(() => ({
  scenario: window.game.state.scenarioId, fronts: window.game.state.fronts.length,
  cities: window.game.state.cities.length, rail: window.game.state.rail.length,
  divisions: window.game.state.divisions.length, intro: !!document.querySelector('#intro'),
}));
await page.evaluate(() => { window.game.startScenario('ww1_west'); });
await new Promise((r) => setTimeout(r, 1800));
const ww1 = await page.evaluate(() => ({ sc: window.game.state.scenarioId, era: window.game.state.era, fronts: window.game.state.fronts.length, cities: window.game.state.cities.length, divs: window.game.state.divisions.length, battles: window.game.state.battles.length }));
// 3D battle from the packaged double-click build
const b3d = await page.evaluate(async () => {
  const g = window.game;
  const b = g.state.battles.filter(x => x.status !== 'resolved')[0];
  g.launchBattle(b);
  await new Promise(r => setTimeout(r, 5000));
  const sc = g.battleScene;
  return { units: sc.army.units.length, fps: +sc.fps.toFixed(0), W: sc.terrain.W, era: b.era };
});
await page.screenshot({ path: '/home/user/War-Observe/shots/v2-ww1-battle.png' });
console.log(JSON.stringify({ st, ww1, b3d, logs: logs.slice(0, 4) }, null, 1));
await page.close(); process.exit(0);
