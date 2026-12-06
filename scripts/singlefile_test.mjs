import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message.slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('CONNECTION_CLOSED')) logs.push('ERR: ' + m.text().slice(0, 200)); });
await page.setViewport({ width: 1400, height: 860 });
await page.goto('file:///home/user/War-Observe/dist-single/index.html', { waitUntil: 'load', timeout: 45000 });
await new Promise((r) => setTimeout(r, 2500));
console.log('boot from file://:', JSON.stringify(await page.evaluate(() => ({
  start: !!document.querySelector('#btnStart'),
  canvas: !!document.querySelector('canvas'),
  bootPlaceholder: document.querySelector('.boot')?.textContent?.slice(0, 40) || null,
  stylesApplied: getComputedStyle(document.body).backgroundColor,
}))));
await page.screenshot({ path: '/tmp/single-intro.png' });
// start the game
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 3500));
console.log('map:', JSON.stringify(await page.evaluate(() => ({
  fronts: document.querySelectorAll('.front-row').length,
  battles: document.querySelectorAll('.battle-row').length,
}))));
// 3D battle
await page.evaluate(() => window.game.launchBattle(window.game.state.battles[0], false));
await new Promise((r) => setTimeout(r, 7000));
console.log('3D:', JSON.stringify(await page.evaluate(() => {
  const s = window.game.battleScene;
  return s ? { units: s.army.units.length, fps: +s.fps.toFixed(0), err: s.lastError.slice(0, 120) } : 'FAILED';
})));
await page.screenshot({ path: '/tmp/single-battle.png' });
console.log('errors:', logs.slice(0, 4));
await browser.disconnect();
process.exit(0);
