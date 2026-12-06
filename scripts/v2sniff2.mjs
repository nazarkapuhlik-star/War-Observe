import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 120000 });
const page = (await browser.pages())[0] || await browser.newPage();
await page.goto('file:///home/user/War-Observe/dist-single/index.html', { waitUntil: 'load', timeout: 45000 });
await new Promise((r) => setTimeout(r, 2000));
const st = await page.evaluate(() => {
  const s = window.game.state;
  return { keys: Object.keys(s), cities: s.cities ?? null, divs: s.divisions ?? null, sc: s.scenarioId };
});
console.log(JSON.stringify(st).slice(0, 500));
await page.close(); process.exit(0);
