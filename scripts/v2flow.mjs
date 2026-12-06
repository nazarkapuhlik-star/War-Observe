import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.setViewportSize({ width: 1440, height: 820 });
const errs = [];
page.on('pageerror', (e) => errs.push('ERR ' + e.message.slice(0, 160)));
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(1000);
await page.screenshot({ path: 'shots/v2-intro.png' });
await page.click('#btnStart');
await page.waitForTimeout(800);
// 1) peace scenario via picker
await page.evaluate(() => { window.game.startScenario('meridian'); });
await page.waitForTimeout(1800);
await page.screenshot({ path: 'shots/v2-peace-decl.png' });
const peaceState = await page.evaluate(() => ({ peaceful: window.game.state.peaceful, ribbon: !!document.querySelector('#peaceRibbon'), modal: !!document.querySelector('#warGo') }));
// 2) declare war and jump into battle
await page.evaluate(() => { const s = window.game.state; window.game.state.peaceful = true; });
await page.evaluate(() => { window.game.state.peaceful = true; document.querySelector('#warGo')?.click(); });
await page.waitForTimeout(700);
const warState = await page.evaluate(() => ({ peaceful: window.game.state.peaceful, battles: window.game.state.battles.length }));
await page.evaluate(() => { document.querySelector('#warGo')?.click(); });
await page.waitForTimeout(900);
const afterWar = await page.evaluate(() => ({ peaceful: window.game.state.peaceful, battles: window.game.state.battles.length, fronts: window.game.state.fronts.filter(f => f.intensity > 0.3).length }));
await page.screenshot({ path: 'shots/v2-afterwar.png' });
console.log(JSON.stringify({ peaceState, warState, afterWar, errs }));
await page.close(); process.exit(0);
