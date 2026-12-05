import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
page.on('pageerror', (e) => console.log('P:', e.message.slice(0, 300)));
await page.setViewport({ width: 1000, height: 620 });
await page.goto('http://localhost:4173/', { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => localStorage.setItem('wo_help','1'));
await new Promise((r) => setTimeout(r, 1500));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 2200));
await page.evaluate(() => document.querySelector('.modal__close')?.click());
const before = await page.evaluate(() => ({ battles: window.game.state.battles.map(b => b.name), losses: { ...window.game.state.totalLosses } }));
await page.evaluate(() => window.game.launchBattle(window.game.state.battles[0], false));
await new Promise((r) => setTimeout(r, 3500));
// force end
await page.evaluate(() => { const s = window.game.battleScene; s.elapsed = 500; });
await new Promise((r) => setTimeout(r, 4000));
await page.screenshot({ path: 'shots/e1-end.png' });
console.log('end panel:', await page.evaluate(() => {
  const p = document.querySelector('.bat-end');
  return p ? p.innerText.replace(/\n+/g, ' | ').slice(0, 400) : 'none';
}));
console.log('state after:', await page.evaluate(() => ({
  battleStatus: window.game.state.battles[0].status,
  result: window.game.state.battles[0].result ? { w: window.game.state.battles[0].result.winner, la: window.game.state.battles[0].result.lossA, lb: window.game.state.battles[0].result.lossB } : null,
  losses: window.game.state.totalLosses,
})));
await page.evaluate(() => document.querySelector('.bat-end [data-end="map"]')?.click());
await new Promise((r) => setTimeout(r, 3500));
await page.screenshot({ path: 'shots/e2-backmap.png' });
console.log('back on map:', await page.evaluate(() => ({ inBattle: window.game.inBattle, scene: !!window.game.battleScene, wrap: !!document.querySelector('.battle-wrap') })));
await browser.disconnect();
process.exit(0);
