import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('P:' + e.message.slice(0, 300)));
await page.setViewport({ width: 1000, height: 620 });
await page.goto('http://localhost:4173/', { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => localStorage.setItem('wo_help','1'));
await new Promise((r) => setTimeout(r, 1500));
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 2200));
await page.evaluate(() => document.querySelector('.modal__close')?.click());
// 1. click a battle on the map (real UI path)
await page.evaluate(() => {
  const b = window.game.state.battles[0];
  window.game.openBattle(b);
});
await new Promise((r) => setTimeout(r, 800));
await page.evaluate(() => document.querySelector('[data-act="fp"]')?.click());
await new Promise((r) => setTimeout(r, 3000));
console.log('1-choose:', await page.evaluate(() => !!document.querySelector('.bat-choose')));
await page.evaluate(() => document.querySelector('.bat-choose [data-side="B"]')?.click());
await new Promise((r) => setTimeout(r, 4000));
console.log('2-fp:', await page.evaluate(() => { const s = window.game.battleScene; return { mode: s?.mode, side: s?.player?.side, name: s?.playerName }; }));
// fire 20 shots
for (let i = 0; i < 20; i++) { await page.mouse.click(500, 300); await new Promise((r) => setTimeout(r, 120)); }
await new Promise((r) => setTimeout(r, 2000));
console.log('3-combat:', await page.evaluate(() => { const p = window.game.battleScene.player; return { ammo: p.ammo, kills: p.kills, hp: p.hp, dead: p.dead }; }));
await page.screenshot({ path: 'shots/g1-fp-b.png' });
// artillery
await page.keyboard.press('KeyF');
await new Promise((r) => setTimeout(r, 3000));
await page.screenshot({ path: 'shots/g2-fp-art.png' });
// exit fp
await page.evaluate(() => window.game.battleScene.exitFP());
await new Promise((r) => setTimeout(r, 2000));
console.log('4-exitfp:', await page.evaluate(() => ({ mode: window.game.battleScene.mode })));
// end battle -> become soldier from end panel
await page.evaluate(() => { const s = window.game.battleScene; s.elapsed = 500; });
await new Promise((r) => setTimeout(r, 3500));
await page.evaluate(() => document.querySelector('.bat-end [data-end="fight"]')?.click());
await new Promise((r) => setTimeout(r, 1500));
console.log('5-endfight:', await page.evaluate(() => !!document.querySelector('.bat-choose')));
await page.evaluate(() => document.querySelector('.bat-choose [data-side="A"]')?.click());
await new Promise((r) => setTimeout(r, 3000));
console.log('6-fp-after-end:', await page.evaluate(() => ({ mode: window.game.battleScene?.mode, side: window.game.battleScene?.player?.side })));
await page.evaluate(() => window.game.exitBattle());
await new Promise((r) => setTimeout(r, 2500));
console.log('7-map:', await page.evaluate(() => ({ inBattle: window.game.inBattle, scene: !!window.game.battleScene })));
await page.screenshot({ path: 'shots/g3-map.png' });
console.log('errors', errors.slice(0, 5));
await browser.disconnect();
process.exit(0);
