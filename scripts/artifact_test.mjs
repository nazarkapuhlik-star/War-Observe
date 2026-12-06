import puppeteer from 'puppeteer-core';
const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null, protocolTimeout: 240000 });
const page = (await browser.pages())[0] || await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message.slice(0, 200)));
await page.setViewport({ width: 1280, height: 800 });
// 1) standalone file from the WEB zip
await page.goto('file:///tmp/webzip/WAR-OBSERVE.html', { waitUntil: 'load', timeout: 45000 });
await new Promise((r) => setTimeout(r, 1800));
const web = await page.evaluate(() => ({ start: !!document.querySelector('#btnStart'), err: document.querySelector('.boot')?.textContent?.slice(0, 50) || null }));
console.log('web zip standalone:', JSON.stringify(web));
// 2) app/ build served by python (the deb/launcher path)
const { execFileSync } = await import('node:child_process');
const srv = execFileSync('bash', ['-c', 'cd /tmp/webzip/app && (python3 -m http.server 8123 --bind 127.0.0.1 >/dev/null 2>&1 &) ; sleep 1; echo started'], { encoding: 'utf8' });
await page.goto('http://127.0.0.1:8123/index.html', { waitUntil: 'load', timeout: 30000 });
await new Promise((r) => setTimeout(r, 1800));
console.log('served app/:', JSON.stringify(await page.evaluate(() => ({ start: !!document.querySelector('#btnStart') }))));
console.log('errors:', errs.slice(0, 3));
await browser.disconnect();
process.exit(0);
