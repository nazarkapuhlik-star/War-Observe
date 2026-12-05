import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
await page.setViewport({ width: 1400, height: 860 });
await page.goto('http://localhost:4173/', { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => localStorage.setItem('wo_help','1'));
await new Promise((r) => setTimeout(r, 1600));
await page.screenshot({ path: 'shots/01-intro.png' });
await page.evaluate(() => document.querySelector('#btnStart')?.click());
await new Promise((r) => setTimeout(r, 3200));
await page.screenshot({ path: 'shots/02-map.png' });
// zoom to Europe
await page.evaluate(() => window.game.map.flyTo?.(28, 47, 3.2));
await new Promise((r) => setTimeout(r, 2200));
await page.screenshot({ path: 'shots/03-europe.png' });
// select front
await page.evaluate(() => { const f = window.game.state.fronts.find(x => x.id === 'east'); if (f) window.game.selectFront(f); });
await new Promise((r) => setTimeout(r, 2000));
await page.screenshot({ path: 'shots/04-front.png' });
await browser.disconnect();
process.exit(0);
