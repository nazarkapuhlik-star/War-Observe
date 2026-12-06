import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9335');
const ctx = browser.contexts()[0];
for (const w of [1366, 1600]) {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: w, height: 800 });
  await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.querySelector('#btnStart')?.click());
  await page.waitForTimeout(800);
  const metrics = await page.evaluate(() => {
    const top = document.querySelector('.hud-top');
    const chip = document.querySelector('#btnScenario');
    const brand = document.querySelector('.brand-block');
    const time = document.querySelector('.top-time');
    return {
      overflow: top.scrollWidth > top.clientWidth + 1,
      chipText: chip?.textContent?.trim().slice(0, 60),
      chipW: chip?.getBoundingClientRect().width,
      brandW: brand?.getBoundingClientRect().width,
      timeW: time?.getBoundingClientRect().width,
      topW: top.clientWidth,
    };
  });
  console.log(w, JSON.stringify(metrics));
  await page.screenshot({ path: `shots/v2-top-${w}.png`, clip: { x: 0, y: 0, width: w, height: 90 } });
  await page.close();
}
process.exit(0);
