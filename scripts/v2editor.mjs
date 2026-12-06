import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.setViewportSize({ width: 1440, height: 820 });
const errs = [];
page.on('pageerror', (e) => errs.push('ERR ' + e.message.slice(0, 200)));
await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
await page.waitForTimeout(900);
await page.click('#btnStart');
await page.waitForTimeout(500);
// open the picker, then the editor
await page.click('#btnScenario');
await page.waitForTimeout(500);
await page.click('#scEditor');
await page.waitForTimeout(600);
const opened = await page.evaluate(() => ({ bar: !!document.querySelector('#editorBar'), open: window.game.editorOpen }));
// draw a front with 3 clicks on the map
const box = await page.evaluate(() => {
  const c = document.querySelector('#mapCanvas').getBoundingClientRect();
  return { x: c.x, y: c.y, w: c.width, h: c.height };
});
for (const [fx, fy] of [[0.42, 0.5], [0.5, 0.44], [0.58, 0.5]]) {
  await page.mouse.click(box.x + box.w * fx, box.y + box.h * fy);
  await page.waitForTimeout(250);
}
await page.evaluate(() => { window.game.finishEditorFront(); });
await page.waitForTimeout(400);
// city tool
const answers = ['Новоград', 'Старополь', 'Моя тестовая война'];
page.on('dialog', async (d) => { await d.accept(answers.shift() || 'OK'); });
await page.click('[data-tool="city"]');
await page.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.56);
await page.waitForTimeout(400);
await page.mouse.click(box.x + box.w * 0.44, box.y + box.h * 0.42);
await page.waitForTimeout(400);
const state1 = await page.evaluate(() => ({ fronts: window.game.editorFronts.length, cities: window.game.editorCities.length }));
await page.screenshot({ path: 'shots/v2-editor.png' });
// save
await page.click('[data-act="save"]');
await page.waitForTimeout(800);
const saved = await page.evaluate(() => {
  const raw = localStorage.getItem('warobserve.custom.scenarios');
  const arr = raw ? JSON.parse(raw) : [];
  const custom = arr[0];
  let started = null;
  if (custom) { window.game.startScenario(custom.id); const s = window.game.state; started = { id: s.scenarioId, fronts: s.fronts.length, cities: s.cities.length, battles: s.battles.length }; }
  return { count: arr.length, name: custom?.name, started };
});
await page.waitForTimeout(900);
await page.screenshot({ path: 'shots/v2-custom-map.png' });
console.log(JSON.stringify({ opened, state1, saved, errs }));
await page.close(); process.exit(0);
