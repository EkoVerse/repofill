// Makes docs/images/demo.gif and site/public/social.png from the real website.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dist = path.resolve('site/dist');
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };
const server = http.createServer((q, r) => {
  const p = q.url === '/' ? '/index.html' : q.url.split('?')[0];
  r.writeHead(200, { 'content-type': types[p.split('.').pop()] || 'text/plain' });
  r.end(readFileSync(dist + p));
}).listen(0);
const url = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });

const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(url);
await page.addStyleTag({ content: '.top{display:none}.hero .wrap{width:1040px;padding-block:60px;align-items:center;min-height:630px}.opener{display:none}.go,.only{display:none}.hero .lead{margin-bottom:0}.hero .lead::after{content:"Repofill";display:block;margin-top:36px;font-weight:750;font-size:30px}' });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: 'site/public/social.png' });

const tmp = mkdtempSync(path.join(tmpdir(), 'gif-'));
const p2 = await browser.newPage({ viewport: { width: 760, height: 560 }, deviceScaleFactor: 1.25 });
await p2.goto(url);
await p2.addStyleTag({ content: '.top,.hero .wrap>div:first-child,.part,footer{display:none!important}.hero .wrap{display:block;width:640px;padding-block:36px 60px}.hero{min-height:560px}input{caret-color:transparent}:focus-visible{outline:none!important}' });
await p2.evaluate(() => document.fonts.ready);
let n = 0;
const shot = async (times = 1) => { for (let i = 0; i < times; i++) await p2.screenshot({ path: path.join(tmp, `${String(n++).padStart(4, '0')}.png`) }); };
const box = p2.locator('#demo-name');
for (const name of ['Chai Timer', 'Jaipur Photo Walk']) {
  await box.fill('');
  await shot(4);
  for (let i = 1; i <= name.length; i++) { await box.fill(name.slice(0, i)); await shot(); }
  await shot(16);
}
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '9', '-i', path.join(tmp, '%04d.png'), '-vf', 'split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none', '-loop', '0', 'docs/images/demo.gif']);
rmSync(tmp, { recursive: true });
await browser.close();
server.close();
