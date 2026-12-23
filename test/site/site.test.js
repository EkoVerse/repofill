// Opens the real website in a real browser and uses it like a person would.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { builtinValues, makePlan, pack, parseConfig, readAnswers } from '../../src/core/index.js';

const root = path.resolve(import.meta.dirname, '../..');
const dist = path.join(root, 'site/dist');
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png' };
const csp = /Content-Security-Policy: (.+)/.exec(readFileSync(path.join(root, 'site/public/_headers'), 'utf8'))[1];
const example = readFileSync(path.join(root, 'examples/website/.repofill.yml'), 'utf8');
let server;
let base;
let browser;

const findBrowser = () => {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const dir = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const hit = dir && existsSync(dir) && readdirSync(dir).filter((d) => /^chromium-\d+$/.test(d)).map((d) => path.join(dir, d, 'chrome-linux64/chrome')).find(existsSync);
  return hit || undefined;
};
before(async () => {
  execFileSync(process.execPath, ['scripts/build.js'], { cwd: root });
  server = http.createServer((q, r) => {
    const url = q.url.split('?')[0];
    if (!url.startsWith('/repofill/')) return r.writeHead(404).end(); // GitHub hosts it in this folder
    const p = path.join(dist, url === '/repofill/' ? 'index.html' : url.slice(9));
    if (!existsSync(p)) return r.writeHead(404).end();
    r.writeHead(200, { 'content-type': TYPES[p.split('.').pop()] || 'text/plain', 'content-security-policy': csp });
    r.end(readFileSync(p));
  });
  await new Promise((ok) => server.listen(0, ok));
  base = `http://localhost:${server.address().port}/repofill`;
  browser = await chromium.launch({ executablePath: findBrowser() });
});
after(async () => { await browser?.close(); server?.close(); });

/** files: what the pretend raw.githubusercontent.com has. */
async function open(url, { files = { 'aman/starter/HEAD/.repofill.yml': example }, info = { is_template: true, default_branch: 'main' }, offline = false, busy = false, width = 1280, bypassCSP = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 850 }, bypassCSP });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 40[34]|ERR_/.test(m.text())) page.errors.push(m.text()); });
  await page.route('https://raw.githubusercontent.com/**', (r) => {
    if (offline) return r.abort();
    const f = files[r.request().url().split('.com/')[1]];
    return f === undefined ? r.fulfill({ status: 404, body: '404', headers: { 'access-control-allow-origin': '*' } }) : r.fulfill({ body: f, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.route('https://api.github.com/**', (r) => (busy ? r.fulfill({ status: 403, json: {}, headers: { 'access-control-allow-origin': '*' } }) : info ? r.fulfill({ json: info, headers: { 'access-control-allow-origin': '*' } }) : r.fulfill({ status: 404, json: {}, headers: { 'access-control-allow-origin': '*' } })));
  await page.goto(base + url);
  return page;
}
const finish = async (page) => { assert.deepEqual(page.errors, []); await page.context().close(); };
const linkOf = async (page, name) => new URL(await page.getByRole('link', { name }).getAttribute('href'));

test('the whole journey: paste a link, fill the form, get two correct GitHub links', async () => {
  const page = await open('/');
  await page.getByLabel('Paste its link').fill('https://github.com/aman/starter');
  await page.getByRole('button', { name: 'Open the form' }).click();
  await page.getByRole('heading', { name: 'Simple website' }).waitFor();
  await page.getByLabel('Your GitHub username').fill('@asha');
  await page.getByLabel('Short name for the project').fill("Asha's Shop!");
  assert.equal(await page.getByLabel('What is your website called?').inputValue(), 'Ashas Shop');
  assert.equal(await page.getByLabel('Your name or company').inputValue(), 'asha');
  await page.getByLabel('What is your website called?').fill('The "Best" & only <shop>');
  await page.getByLabel('Tell visitors more').fill('Line 1\nLine 2 ```');
  await page.getByLabel('Main color').selectOption('pink');
  await page.getByRole('button', { name: 'Continue' }).click();

  const make = await linkOf(page, 'Make the project');
  assert.equal(make.origin + make.pathname, 'https://github.com/new');
  assert.deepEqual(Object.fromEntries(make.searchParams), { template_owner: 'aman', template_name: 'starter', name: 'Ashas-Shop', visibility: 'public', owner: 'asha', description: 'Something good is coming.' });
  const send = await linkOf(page, 'Send my answers');
  assert.equal(send.origin + send.pathname, 'https://github.com/asha/Ashas-Shop/issues/new');
  assert.deepEqual({ ...readAnswers(send.searchParams.get('body')) }, {
    site_name: 'The "Best" & only <shop>', tagline: 'Something good is coming.', about: 'Line 1\nLine 2 ```', author: 'asha', email: '', color: 'pink',
  });
  await finish(page);
});

test('missing answers are shown next to the question and stop the next step', async () => {
  const page = await open('/#t=aman/starter', { files: { 'aman/starter/HEAD/.repofill.yml': 'questions:\n  - id: city\n' } });
  await page.getByRole('button', { name: 'Continue' }).click();
  assert.equal(await page.getByText('Type your GitHub username.').isVisible(), true);
  assert.equal(await page.getByText('Give your project a short name.').isVisible(), true);
  assert.equal(await page.getByText('Please answer this question.').isVisible(), true);
  assert.equal(await page.getByRole('link', { name: 'Make the project' }).count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gh-owner');
  await finish(page);
});

test('private project option', async () => {
  const page = await open('/#t=aman/starter');
  await page.getByLabel('Your GitHub username').fill('asha');
  await page.getByLabel('Short name').fill('x');
  await page.getByLabel('Keep it private').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  assert.equal((await linkOf(page, 'Make the project')).searchParams.get('visibility'), 'private');
  await finish(page);
});

test('the link from inside a new project opens the form without asking GitHub anything', async () => {
  const page = await open(`/#repo=asha/secret-app&c=${await pack(example)}`, { offline: true });
  await page.getByRole('heading', { name: 'Simple website' }).waitFor();
  assert.equal(await page.getByLabel('Your GitHub username').count(), 0);
  assert.equal(await page.getByLabel('What is your website called?').inputValue(), 'Secret App');
  await page.getByRole('button', { name: 'Continue' }).click();
  assert.equal((await linkOf(page, 'Send my answers')).pathname, '/asha/secret-app/issues/new');
  await finish(page);
});

for (const [name, url, opts, re] of [
  ['template without Repofill', '/#t=aman/plain', { files: {} }, /plain is a template, but it isn’t set up for Repofill/],
  ['template without Repofill, GitHub too busy to say more', '/#t=aman/plain', { files: {}, busy: true }, /plain isn’t set up for Repofill/],
  ['template that does not exist', '/#t=aman/nope', { files: {}, info: null }, /was not found/],
  ['no internet', '/#t=aman/starter', { offline: true }, /could not be reached/],
  ['template with a mistake in its settings', '/#t=aman/starter', { files: { 'aman/starter/HEAD/.repofill.yml': 'questions:\n  - id: A B\n' } }, /has a mistake/],
  ['damaged link', '/#repo=a/b&c=%%%', {}, /link is broken/],
  ['link to another website', '/#t=https://evil.example/a/b', {}, /link is broken/],
]) {
  test(`clear message: ${name}`, async () => {
    const page = await open(url, opts);
    await page.locator('.problem h1').waitFor();
    assert.match(await page.locator('.problem h1').textContent(), re);
    await finish(page);
  });
}
test('wrong text in the first box', async () => {
  const page = await open('/');
  await page.getByRole('button', { name: 'Open the form' }).click();
  assert.match(await page.locator('#template-error').textContent(), /Paste the link/);
  await page.getByLabel('Paste its link').fill('hello');
  await page.getByRole('button', { name: 'Open the form' }).click();
  assert.match(await page.locator('#template-error').textContent(), /not a GitHub link/);
  await finish(page);
});
test('a warning when the author forgot "Template repository"', async () => {
  const page = await open('/#t=aman/starter', { info: { is_template: false } });
  await page.getByText('has not turned on').waitFor();
  await finish(page);
});
test('a bad template cannot run code on the website', async () => {
  const evil = 'title: "<img src=x onerror=alert(1)>"\nquestions:\n  - id: a\n    label: "<script>alert(1)</script>"\n    help: "<b>x</b>"\n    options: ["<i>1</i>"]\n';
  const page = await open('/#t=aman/starter', { files: { 'aman/starter/HEAD/.repofill.yml': evil } });
  await page.locator('form.sheet').waitFor();
  assert.equal(await page.locator('#work img, #work script, #work b, #work i').count(), 0);
  assert.equal(await page.locator('#work h1').textContent(), '<img src=x onerror=alert(1)>');
  await finish(page);
});
test('answers that are too long get a clear message', async () => {
  const page = await open('/#t=aman/starter');
  await page.getByLabel('Your GitHub username').fill('asha');
  await page.getByLabel('Short name').fill('x');
  await page.getByLabel('Tell visitors more').fill('न'.repeat(3000));
  await page.getByRole('button', { name: 'Continue' }).click();
  assert.match(await page.locator('.form > .error').textContent(), /too long/);
  await finish(page);
});
test('the demo on the front page updates while typing', async () => {
  const page = await open('/');
  await page.getByLabel('What is your project called?').fill('Say "Hi"');
  assert.match(await page.locator('[data-sheet="README.md"]').textContent(), /# Say "Hi"/);
  assert.match(await page.locator('[data-sheet="package.json"]').textContent(), /"name": "say-hi"/);
  assert.match(await page.locator('[data-sheet="names.txt"]').textContent(), /src\/say_hi\/main\.py/);
  await finish(page);
});

test('design and code files get a new address when they change', () => {
  for (const page of ['index.html', 'make.html']) {
    const html = readFileSync(path.join(dist, page), 'utf8');
    assert.match(html, /href="style\.css\?v=[0-9a-f]{8}"/);
    assert.match(html, /src="(app|make)\.js\?v=[0-9a-f]{8}"/);
  }
});
test('the demo boxes never need a scrollbar', async () => {
  for (const width of [1280, 760, 375]) {
    const page = await open('/', { width });
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(await page.locator('[data-sheet]').evaluateAll((all) => all.map((e) => getComputedStyle(e).overflowY)), ['visible', 'visible', 'visible']);
    await finish(page);
    for (const url of ['/', '/make.html']) {
      const p = await open(url, { width });
      assert.deepEqual(await p.locator('.swap pre').evaluateAll((all) => all.map((e) => getComputedStyle(e).overflowY)), ['visible', 'visible']);
      await finish(p);
    }
  }
});

test('a normal project gets a clear answer and something to try', async () => {
  const page = await open('/', { files: { 'EkoVerse/repofill-example-website/HEAD/.repofill.yml': example }, info: { is_template: false } });
  await page.getByLabel('Paste its link').fill('https://github.com/puneesh-here/IP_Project_test1');
  await page.getByRole('button', { name: 'Open the form' }).click();
  await page.getByRole('heading', { name: 'IP_Project_test1 is a normal project, not a template.' }).waitFor();
  assert.match(await page.locator('.problem').textContent(), /can’t change a project that already exists/);
  assert.equal(await page.locator('.problem .try .button').count(), 3);
  assert.equal(await page.getByRole('link', { name: 'Set it up as a template' }).getAttribute('href'), 'make.html#t=puneesh-here/IP_Project_test1');
  await page.getByRole('link', { name: 'Make a website' }).click();
  await page.getByLabel('Your GitHub username').waitFor();
  await page.getByRole('link', { name: 'Free templates' }).click();
  await page.getByRole('heading', { name: 'Pick a free template' }).waitFor();
  await page.waitForTimeout(100);
  assert.ok(await page.locator('#try').evaluate((e) => Math.abs(e.getBoundingClientRect().top) < 200), 'scrolled to the templates');
  await finish(page);
});

test('set up a template: the settings file it writes is correct', async () => {
  const page = await open('/make.html');
  assert.equal(await page.locator('#yaml-problems li').count(), 0, 'no red text before anything is typed');
  assert.match(await page.locator('#add-links').textContent(), /Paste your link in step 1/);
  await page.getByLabel('Link of your template').fill('github.com/aman/starter');
  await page.getByLabel('What it does').check();
  await page.getByLabel('Their name').check();
  await page.getByText('More options').click();
  await page.getByLabel('Name of the form').fill('My: "starter"');
  await page.getByRole('button', { name: 'Add a license question' }).click();
  await page.getByRole('button', { name: 'Add a question' }).click();
  await page.keyboard.type('Favourite colour?');
  await page.getByRole('button', { name: 'Add a file or folder' }).click();
  await page.keyboard.type('src/my_app');
  const add = await linkOf(page, 'Add the settings file');
  assert.equal(add.pathname, '/aman/starter/new/main');
  assert.equal(add.searchParams.get('filename'), '.repofill.yml');
  const c = parseConfig(add.searchParams.get('value'));
  assert.equal(c.template, 'aman/starter');
  assert.equal(c.title, 'My: "starter"');
  assert.deepEqual(c.questions.map((q) => q.id), ['project_name', 'description', 'author', 'license', 'favourite_colour']);
  assert.deepEqual(c.questions[3].options, ['MIT', 'None']);
  assert.deepEqual(c.rename[0], { from: 'src/my_app', to: '{{ project_name | slug }}', when: null });
  const wf = await linkOf(page, 'Add the Repofill file');
  assert.equal(wf.searchParams.get('value'), readFileSync(path.join(root, 'examples/website/.github/workflows/repofill.yml'), 'utf8'), 'website and examples use the same workflow');
  await finish(page);
});
test('set up a template: typing the names in use today is enough, no placeholders needed', async () => {
  const page = await open('/make.html#t=aman/my-app');
  await page.getByLabel('Your project’s name in the files today').fill('My App');
  assert.match(await page.locator('#hint-project_name').textContent(), /My App, my-app, my_app and MyApp will turn into/);
  await page.getByLabel('Their name').check();
  await page.getByLabel('Your name in the files today').fill('Aman Choudhary');
  const config = parseConfig((await linkOf(page, 'Add the settings file')).searchParams.get('value'));
  const files = { 'README.md': '# My App\nBy Aman Choudhary. Run my-app or import my_app.', 'package.json': '{ "name": "my-app", "author": "Aman Choudhary" }', 'a.js': 'class MyApp {} // my-apple, MyApps' };
  const plan = await makePlan({
    config, values: { ...builtinValues({ owner: 'riya', repo: 'x' }), project_name: 'Photo Walk', author: 'Riya "R" Shah' },
    files: Object.entries(files).map(([p, t]) => ({ path: p, kind: 'file', size: t.length, read: async () => new TextEncoder().encode(t) })),
  });
  assert.deepEqual(Object.fromEntries(plan.changes.map((c) => [c.to, c.content])), {
    'README.md': '# Photo Walk\nBy Riya "R" Shah. Run photo-walk or import photo_walk.',
    'package.json': '{ "name": "photo-walk", "author": "Riya \\"R\\" Shah" }',
    'a.js': 'class PhotoWalk {} // my-apple, MyApps',
  });
  await finish(page);
});
test('set up a template: the last question cannot be removed, and mistakes are in plain words', async () => {
  const page = await open('/make.html#t=aman/starter');
  const first = page.getByRole('checkbox', { name: 'Project name' });
  await first.click();
  assert.equal(await first.isChecked(), true);
  assert.equal(await page.getByText('Keep at least one').isVisible(), true);
  await page.getByLabel('Their name').check();
  await first.uncheck();
  assert.equal(await page.getByText('Keep at least one').isVisible(), false);
  await page.getByText('More options').click();
  await page.getByRole('button', { name: 'Remove question 1' }).click();
  assert.equal(await page.getByText('Keep at least one').isVisible(), true);
  assert.equal(await page.getByRole('link', { name: 'Add the settings file' }).count(), 1);
  const problems = () => page.locator('#yaml-problems').textContent();
  await page.getByLabel('Your name in the files today').fill('Al');
  assert.match(await problems(), /"Al" is too short/);
  await first.check();
  await page.getByLabel('Your name in the files today').fill('Chai');
  await page.getByLabel('Your project’s name in the files today').fill('Chai');
  assert.match(await problems(), /"Chai" is in two boxes/);
  await page.getByLabel('Your project’s name in the files today').fill('');
  await page.getByRole('button', { name: 'Add a question' }).click();
  assert.match(await problems(), /One question is empty/);
  await page.getByLabel('Link of your template').fill('hello');
  await page.keyboard.press('Tab');
  assert.match(await page.locator('#own-link-error').textContent(), /not a GitHub link/);
  await finish(page);
});
test('set up a template: the result box fits small screens, even with a long name', async () => {
  const slug = 'a-rather-long-account-name/a-very-long-template-name-that-goes-on-and-on';
  const files = { [`${slug}/HEAD/.repofill.yml`]: example, [`${slug}/HEAD/.github/workflows/repofill.yml`]: 'x' };
  for (const width of [1280, 780, 375]) {
    const page = await open('/make.html', { files, width });
    await page.getByLabel('Link of your template').fill(slug);
    await page.getByText('See the settings file').click();
    await page.getByRole('button', { name: 'Check my template' }).click();
    await page.getByText('Your template is ready').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `too wide at ${width}`);
    await finish(page);
  }
});
test('set up a template: the check finds what is missing', async () => {
  const wf = 'aman/starter/HEAD/.github/workflows/repofill.yml';
  for (const [files, info, re] of [
    [{}, {}, /Not ready yet.*settings file is not in aman\/starter/],
    [{ 'aman/starter/HEAD/.repofill.yml': example }, { is_template: false }, /Repofill file is missing.*not ticked/],
    [{ 'aman/starter/HEAD/.repofill.yml': example, [wf]: 'x' }, { is_template: true }, /ready.*#t=aman\/starter/],
  ]) {
    const page = await open('/make.html', { files, info });
    await page.getByLabel('Link of your template').fill('aman/starter');
    await page.getByRole('button', { name: 'Check my template' }).click();
    await page.locator('#check-result h3').waitFor();
    assert.match((await page.locator('#check-result').textContent()).replace(/\s+/g, ' '), re);
    await finish(page);
  }
});

for (const width of [1280, 375]) {
  test(`every page fits the screen and is accessible at ${width}px`, async () => {
    const axe = readFileSync(path.join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');
    for (const url of ['/', '/make.html', '/#t=aman/starter', '/#t=aman/plain']) {
      const page = await open(url, { width, bypassCSP: true });
      await page.waitForTimeout(400);
      if (url === '/make.html') await page.getByText('More options').click();
      if (url.endsWith('starter')) {
        await page.getByLabel('Your GitHub username').fill('asha');
        await page.getByLabel('Short name').fill('x');
        await page.getByRole('button', { name: 'Continue' }).click();
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${url} is too wide`);
      await page.addScriptTag({ content: axe });
      const { violations } = await page.evaluate(() => window.axe.run());
      assert.deepEqual(violations.map((v) => `${url} ${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`), []);
      await finish(page);
    }
  });
}
