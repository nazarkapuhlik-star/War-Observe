import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
await page.setViewport({ width: 800, height: 500 });
await page.goto('http://localhost:4173/', { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => localStorage.setItem('wo_help','1'));
await new Promise((r) => setTimeout(r, 1500));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 2200));
await page.evaluate(() => document.querySelector('.modal__close')?.click());
await page.evaluate(() => {
  const b = window.game.state.battles[0];
  window.game.launchBattle(b, false);
  window.game.battleScene.showFpChoice();
});
await new Promise((r) => setTimeout(r, 2000));
await page.evaluate(() => document.querySelector('.bat-choose [data-side="A"]')?.click());
await new Promise((r) => setTimeout(r, 3500));
console.log('lock', await page.evaluate(() => { const p = window.game.battleScene?.player; return p ? { lock: p.pointerLocked, unavail: p.lockUnavailable } : 'no player'; }));
for (let i = 0; i < 12; i++) { await page.mouse.click(450, 260); await new Promise((r) => setTimeout(r, 250)); }
await new Promise((r) => setTimeout(r, 1000));
console.log('after fire', await page.evaluate(() => { const p = window.game.battleScene.player; return { ammo: p.ammo, kills: p.kills, unavail: p.lockUnavailable }; }));
await page.screenshot({ path: 'shots/h1-fp-fire.png' });
await browser.disconnect();
process.exit(0);
