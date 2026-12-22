import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { checkTemplate, makePlan, parseConfig, resolveAnswers } from '../src/core/index.js';
import { builtins, file, fill, Q } from './helpers.js';

const A = { project_name: 'Cool App' };

test('renames files and folders from the list, most exact rule wins', async () => {
  const y = `${Q}rename:\n  - from: src/pkg\n    to: "src/{{ project_name | snake }}"\n  - from: src/pkg/pkg.py\n    to: "src/{{ project_name | snake }}/{{ project_name | snake }}.py"\n`;
  const { out } = await fill(y, { 'src/pkg/pkg.py': 'a', 'src/pkg/sub/b.py': 'b', 'src/pkg2/c.py': 'c' }, A);
  assert.deepEqual(Object.keys(out).sort(), ['src/cool_app/cool_app.py', 'src/cool_app/sub/b.py', 'src/pkg2/c.py']);
});
test('renames files and folders that have placeholders in their names', async () => {
  const { out } = await fill(Q, { '{{ project_name }}/{{author}}.txt': '{{ author }}' }, { project_name: 'a/b: c?' });
  assert.deepEqual(out, { 'a-b- c/Aman.txt': 'Aman' });
});
test('answers can never move a file outside the project', async () => {
  for (const bad of ['../../etc', '..', '.git', '/', '///', '.']) {
    let names;
    try {
      names = Object.keys((await fill(Q, { '{{ project_name }}/x': 'a' }, { project_name: bad })).out);
    } catch (e) {
      assert.match(e.message, /not a valid file name/);
      continue;
    }
    for (const n of names) assert.ok(!n.split('/').some((s) => s === '..' || s === '' || s.toLowerCase() === '.git'), `${bad} -> ${n}`);
  }
});
test('Windows reserved names are made safe', async () => {
  assert.deepEqual(Object.keys((await fill(Q, { '{{ project_name }}.txt': 'a' }, { project_name: 'CON' })).out), ['_CON.txt']);
});
test('binary files, broken text and ignored files are left alone', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]), Buffer.from('{{ project_name }}'), randomBytes(500)]);
  const latin1 = Buffer.concat([Buffer.from('{{ project_name }} caf'), Buffer.from([0xe9])]);
  const { out, plan } = await fill(`${Q}ignore: [vendor]\n`, { 'a.png': png, 'old.txt': latin1, 'vendor/x.js': '{{ project_name }}' }, A);
  assert.ok(png.equals(out['a.png']) && latin1.equals(out['old.txt']));
  assert.equal(out['vendor/x.js'], '{{ project_name }}');
  assert.equal(plan.changes.length, 0);
  assert.equal(plan.stats.binary, 2);
});
test('binary files are still moved with their folder, unchanged', async () => {
  const png = Buffer.from([1, 0, 2, 0, 255]);
  const { out } = await fill(`${Q}rename:\n  - from: pkg\n    to: "{{ project_name | slug }}"\n`, { 'pkg/a.png': png }, A);
  assert.ok(png.equals(out['cool-app/a.png']));
});
test('workflow files are not touched and the user is told', async () => {
  const { out, plan } = await fill(Q, { '.github/workflows/ci.yml': 'name: {{ project_name }}' }, A);
  assert.equal(out['.github/workflows/ci.yml'], 'name: {{ project_name }}');
  assert.match(plan.warnings[0], /ci\.yml.*by hand/);
});
test('delete with and without "when"', async () => {
  const y = `questions:\n  - id: license\n    options: [MIT, Apache, None]\nrename:\n  - from: licenses/MIT.txt\n    to: LICENSE\n    when: { license: MIT }\n  - from: licenses/Apache.txt\n    to: LICENSE\n    when: { license: Apache }\ndelete: [licenses, "*.tmp"]\n`;
  const files = { 'licenses/MIT.txt': 'mit {{ year }}', 'licenses/Apache.txt': 'apache', 'a/x.tmp': '', 'keep.txt': 'k' };
  assert.deepEqual((await fill(y, files, { license: 'Apache' })).out, { LICENSE: 'apache', 'keep.txt': 'k' });
  assert.deepEqual((await fill(y, files, { license: 'MIT' })).out, { LICENSE: 'mit 2026', 'keep.txt': 'k' });
  assert.deepEqual((await fill(y, files, { license: 'None' })).out, { 'keep.txt': 'k' });
});
test('two files with the same final name is a clear error', async () => {
  await assert.rejects(fill(`${Q}rename:\n  - from: a.txt\n    to: README.md\n`, { 'a.txt': '', 'readme.md': '' }, A), /Two files cannot have the same name/);
  await assert.rejects(fill(`${Q}rename:\n  - from: a.txt\n    to: src\n`, { 'a.txt': '', 'src/b': '' }, A), /both a file and a folder/);
});
test('a rename that finds nothing gives a warning', async () => {
  const { plan } = await fill(`${Q}rename:\n  - from: nope\n    to: x\n`, { a: '' }, A);
  assert.match(plan.warnings[0], /"nope" was not found/);
});
test('links are not followed', async () => {
  const config = parseConfig(Q);
  const { values } = resolveAnswers(config, A, builtins);
  const link = { path: 'link', kind: 'link', size: 5, read: () => { throw new Error('must not be read'); } };
  assert.equal((await makePlan({ files: [link], config, values })).changes.length, 0);
});
test('big project: 20,000 files and a 9 MB file, quickly', async () => {
  const files = {};
  for (let i = 0; i < 20000; i++) files[`src/d${i % 200}/f${i}.js`] = i % 10 ? `const n = ${i};\n` : `// {{ project_name }} ${i}\n`;
  files['big.txt'] = 'some words { and more }\n'.repeat(380000) + '{{ author }}';
  const t = Date.now();
  const { plan, out } = await fill(Q, files, A);
  const ms = Date.now() - t;
  assert.equal(plan.stats.filled, 2001);
  assert.ok(out['big.txt'].endsWith('Aman'));
  assert.ok(ms < 20000, `took ${ms} ms`);
});
test('a file that is too big is skipped with a warning', async () => {
  const config = parseConfig(Q);
  const { values } = resolveAnswers(config, A, builtins);
  const plan = await makePlan({ files: [file('x.sql', 'a', { size: 50e6 })], config, values });
  assert.match(plan.warnings[0], /very big/);
});
test('the template check finds typos and unused questions', async () => {
  const config = parseConfig(Q);
  const { values } = resolveAnswers(config, A, builtins);
  const { notes } = await checkTemplate({ files: [file('a.txt', '{{ projct_name }} {{ project_name }} {{ zzz }}')], config, values });
  assert.deepEqual(notes.length, 3);
  assert.match(notes[0], /Did you mean "project_name"/);
  assert.match(notes[1], /"author" is asked but/);
});
