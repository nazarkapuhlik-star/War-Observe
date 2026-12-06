import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message.slice(0, 250)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('CONNECTION_CLOSED')) logs.push('ERR: ' + m.text().slice(0, 180)); });
await page.setViewport({ width: 1440, height: 900 });
// exactly what a user does: double-click the HTML file
await page.goto('file:///tmp/usertest/WAR-OBSERVE.html', { waitUntil: 'load', timeout: 45000 });
await new Promise((r) => setTimeout(r, 2200));
console.log('1. intro:', JSON.stringify(await page.evaluate(() => ({
  startButton: !!document.querySelector('#btnStart'),
  errorShown: document.querySelector('.boot')?.textContent?.includes('Не удалось') || false,
}))));
await page.screenshot({ path: 'shots/install-intro.png' });
// start
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 3200));
await page.evaluate(() => document.querySelector('.modal__close')?.click());
await new Promise((r) => setTimeout(r, 2600));
console.log('2. map:', JSON.stringify(await page.evaluate(() => ({
  fronts: document.querySelectorAll('.front-row').length,
  battles: document.querySelectorAll('.battle-row').length,
  day: document.querySelector('#hudClock')?.textContent,
}))));
await page.screenshot({ path: 'shots/install-map.png' });
// click a battle and watch 3D
await page.evaluate(() => {
  const b = window.game.state.battles[0];
  window.game.openBattle(b);
});
await new Promise((r) => setTimeout(r, 1200));
await page.screenshot({ path: 'shots/install-brief.png' });
await page.evaluate(() => document.querySelector('[data-act="3d"]')?.click());
await new Promise((r) => setTimeout(r, 8000));
console.log('3. 3D:', JSON.stringify(await page.evaluate(() => {
  const s = window.game.battleScene;
  return s ? { units: s.army.units.length, aliveA: s.army.aliveCount(0), aliveB: s.army.aliveCount(1), fps: +s.fps.toFixed(0), err: s.lastError.slice(0, 100) } : 'FAILED';
})));
await page.screenshot({ path: 'shots/install-battle.png' });
console.log('errors:', logs.slice(0, 5));
await browser.disconnect();
process.exit(0);
