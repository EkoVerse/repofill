// Fills every example template with difficult answers and then really runs the result.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { builtinValues, checkTemplate, findPlaceholders, makePlan, parseConfig, resolveAnswers } from '../src/core/index.js';
import { file } from './helpers.js';

const root = path.join(import.meta.dirname, '../examples');
const SETUP = ['.repofill.yml', '.github/workflows/repofill.yml'];
const hard = 'It\'s "great" & <fast> \\o/ $5 #1';

async function build(name, answers) {
  const dir = path.join(root, name);
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.parentPath.includes('__pycache__'))
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replace(/\\/g, '/'))
    .map((p) => file(p, readFileSync(path.join(dir, p))));
  const config = parseConfig(readFileSync(path.join(dir, '.repofill.yml'), 'utf8'));
  const { values } = resolveAnswers(config, answers, builtinValues({ owner: 'asha', repo: 'my-first-project' }));
  assert.deepEqual((await checkTemplate({ files, config, values, remove: SETUP })).notes, [], 'the template has no warnings');
  const plan = await makePlan({ files, config, values, remove: SETUP });
  const out = Object.fromEntries(files.map((f) => [f.path, null]));
  for (const f of files) out[f.path] = Buffer.from(await f.read()).toString();
  for (const p of plan.removed) delete out[p];
  for (const c of plan.changes) delete out[c.from];
  for (const c of plan.changes) out[c.to] = c.content ?? readFileSync(path.join(dir, c.from), 'utf8');
  const tmp = mkdtempSync(path.join(tmpdir(), 'repofill-ex-'));
  for (const [p, text] of Object.entries(out)) {
    assert.deepEqual(findPlaceholders(text), [], `${p} has nothing left to fill`);
    assert.ok(!/repofill|my_tool|my-tool|my-node-app|My Tool/.test(text + p), `${p} has no template words left`);
    mkdirSync(path.dirname(path.join(tmp, p)), { recursive: true });
    writeFileSync(path.join(tmp, p), text);
  }
  return { out, tmp, done: () => rmSync(tmp, { recursive: true, force: true }) };
}

for (const [label, name, desc] of [['normal', 'Quick Notes', 'Keeps my notes.'], ['difficult', `3D ${hard}`, hard], ['Hindi', 'मेरा नोट्स', 'नमस्ते']]) {
  test(`python example, ${label} answers: installs, runs and passes its tests`, async () => {
    const { tmp, out, done } = await build('python', { project_name: name, description: desc, author: hard });
    const py = (...a) => execFileSync('python3', a, { cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    py('-m', 'unittest', 'discover', 'tests');
    const toml = JSON.parse(py('-c', 'import tomllib,json;print(json.dumps(tomllib.load(open("pyproject.toml","rb"))))'));
    assert.equal(toml.project.description, desc);
    assert.equal(toml.project.authors[0].name, hard);
    const pkg = Object.values(toml.project.scripts)[0].split('.')[0];
    assert.ok(out[`src/${pkg}/main.py`]);
    assert.equal(execFileSync('python3', ['-m', `${pkg}.main`], { cwd: path.join(tmp, 'src'), encoding: 'utf8' }).trim(), `Hello world, this is ${name}!`);
    done();
  });
  test(`node example, ${label} answers: runs and passes its tests`, async () => {
    const { tmp, out, done } = await build('node', { project_name: name, description: desc, docker: label === 'normal' ? 'no' : 'yes', license: label === 'normal' ? 'None' : 'MIT' });
    execFileSync('node', ['--test'], { cwd: tmp, env: { PATH: process.env.PATH }, stdio: 'pipe' });
    const pkg = JSON.parse(out['package.json']);
    assert.equal(pkg.description, desc);
    assert.match(pkg.name, /^[a-z0-9][a-z0-9-]*$/);
    assert.equal('Dockerfile' in out, label !== 'normal');
    assert.equal('LICENSE' in out, label !== 'normal');
    done();
  });
}
test('website example: right color theme, answers are safe in the page', async () => {
  const { out, done } = await build('website', { site_name: hard, tagline: hard, about: `one\ntwo ${hard}`, email: 'a@b.co', color: 'green' });
  assert.match(out['theme.css'], /#0b7a4b/);
  assert.ok(!Object.keys(out).some((p) => p.startsWith('themes')));
  assert.ok(!out['index.html'].includes('<fast>'));
  done();
});
