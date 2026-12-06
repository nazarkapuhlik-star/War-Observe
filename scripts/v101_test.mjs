import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR: ' + e.message.slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('CONNECTION_CLOSED')) errs.push('ERR: ' + m.text().slice(0, 150)); });
await page.setViewport({ width: 1440, height: 900 });
// exactly the user flow: unzipped folder → double click WAR-OBSERVE.html
await page.goto('file:///tmp/v101/WAR-OBSERVE.html', { waitUntil: 'load', timeout: 45000 });
await new Promise((r) => setTimeout(r, 2200));
console.log('1. file:// intro:', JSON.stringify(await page.evaluate(() => ({
  start: !!document.querySelector('#btnStart'),
  bootError: document.querySelector('.boot')?.textContent?.includes('Не удалось') || false,
}))));
await page.screenshot({ path: 'shots/v101-intro.png' });
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 3000));
console.log('2. map + help modal:', JSON.stringify(await page.evaluate(() => ({
  modal: !!document.querySelector('.modal-back'),
  fronts: document.querySelectorAll('.front-row').length,
}))));
await page.evaluate(() => document.querySelector('.modal__close')?.click());
await new Promise((r) => setTimeout(r, 2500));
await page.screenshot({ path: 'shots/v101-map.png' });
// click a battle → brief → 3D
await page.evaluate(() => window.game.openBattle(window.game.state.battles[0]));
await new Promise((r) => setTimeout(r, 1200));
await page.screenshot({ path: 'shots/v101-brief.png' });
await page.evaluate(() => document.querySelector('[data-act="3d"]')?.click());
await new Promise((r) => setTimeout(r, 8000));
console.log('3. 3D battle:', JSON.stringify(await page.evaluate(() => {
  const s = window.game.battleScene;
  return s ? { units: s.army.units.length, fps: +s.fps.toFixed(0), err: s.lastError.slice(0, 120) } : 'FAILED';
})));
await page.screenshot({ path: 'shots/v101-battle.png' });
console.log('errors:', errs.slice(0, 4));
await browser.disconnect();
process.exit(0);
