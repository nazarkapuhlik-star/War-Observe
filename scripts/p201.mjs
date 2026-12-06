import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 200000 });
const page = (await browser.pages())[0] || await browser.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message.slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('CONNECTION_CLOSED')) logs.push(m.text().slice(0, 120)); });
await page.setViewport({ width: 1366, height: 800 });
await page.goto('file:///tmp/p201/WAR-OBSERVE.html', { waitUntil: 'load', timeout: 40000 });
await new Promise(r => setTimeout(r, 1500));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise(r => setTimeout(r, 1200));
const top = await page.evaluate(() => {
  const b = document.querySelector('#btnScenario')?.textContent?.trim();
  const over = document.querySelector('.hud-top').scrollWidth > document.querySelector('.hud-top').clientWidth + 1;
  return { chip: b, overflow: over };
});
// scenario switch + battle at max size
const r = await page.evaluate(async () => {
  const g = window.game;
  g.startScenario('bagration1944');
  const b = g.state.battles.filter(x => x.status !== 'resolved').sort((a, c) => (c.displayCount||0) - (a.displayCount||0))[0];
  g.launchBattle(b);
  await new Promise(r => setTimeout(r, 6000));
  const sc = g.battleScene;
  return { units: sc.army.units.length, fps: +sc.fps.toFixed(0), W: sc.terrain.W };
});
await page.screenshot({ path: 'shots/v2-201-map.png' });
console.log(JSON.stringify({ top, r, logs: logs.slice(0, 3) }));
await page.close(); process.exit(0);
