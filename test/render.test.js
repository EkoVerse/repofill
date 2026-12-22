import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { execFileSync } from 'node:child_process';
import { fill, Q } from './helpers.js';

const one = async (path, text, answers) => (await fill(Q, { [path]: text }, { project_name: 'My App', ...answers })).out[path];

test('fills placeholders, with and without spaces, many times', async () => {
  assert.equal(await one('README.md', '# {{ project_name }} by {{author}}\n{{project_name}}'), '# My App by Aman\nMy App');
});
test('fills built-in values', async () => {
  assert.equal(await one('a.txt', '{{ repo_name }} {{ repo_owner }} {{ repo_url }} {{ year }} {{ date }}'), 'my-new-app aman https://github.com/aman/my-new-app 2026 2026-12-22');
});
test('leaves unknown placeholders and GitHub ${{ }} alone', async () => {
  const text = '{{ user.name }} {{ other }} ${{ secrets.X }} ${{ project_name }} {% if x %} {{#each}} {{}}';
  assert.equal(await one('a.txt', text), text);
});
test('filters', async () => {
  const t = (f, name) => one('a.txt', `{{ project_name | ${f} }}`, { project_name: name });
  assert.equal(await t('slug', "Aman's Cool App 2!"), 'amans-cool-app-2');
  assert.equal(await t('snake', 'My CoolApp'), 'my_cool_app');
  assert.equal(await t('camel', 'my cool app'), 'myCoolApp');
  assert.equal(await t('pascal', 'my cool app'), 'MyCoolApp');
  assert.equal(await t('constant', 'my cool app'), 'MY_COOL_APP');
  assert.equal(await t('title', 'my-cool_app'), 'My Cool App');
  assert.equal(await t('upper', 'é b'), 'É B');
  assert.equal(await t('snake', '3D viewer'), '_3d_viewer');
  assert.equal(await t('slug', 'Café Zürich Straße Łódź'), 'cafe-zurich-strasse-lodz');
  assert.equal(await t('slug|upper', 'a b'), 'A-B');
});
test('a name fully in Hindi or emoji falls back to the repository name where a computer name is needed', async () => {
  assert.equal(await one('a.txt', '{{ project_name }} {{ project_name | slug }}', { project_name: 'मेरा ऐप 🚀' }), 'मेरा ऐप 🚀 my-new-app');
});
test('an answer that contains a placeholder is never filled again', async () => {
  assert.equal(await one('a.txt', '{{ project_name }}', { project_name: '{{ author }}' }), '{{ author }}');
});
test('answers with $&, $1 and backslashes are kept exactly', async () => {
  assert.equal(await one('a.txt', '[{{ project_name }}]', { project_name: "$& $1 $' \\n \\" }), "[$& $1 $' \\n \\]");
});
test('keeps Windows line endings and BOM', async () => {
  assert.equal(await one('a.txt', '\uFEFF{{ author }}\r\nx\r\n'), '\uFEFFAman\r\nx\r\n');
});
test('own brackets', async () => {
  const { out } = await fill(`brackets: ["[[", "]]"]\n${Q}`, { 'a.txt': '[[ author ]] {{ author }}' }, { project_name: 'x' });
  assert.equal(out['a.txt'], 'Aman {{ author }}');
});

const nasty = 'The "best" app\\tool & <b>it\'s</b> $HOME `x` ${y} #1: ok';
test('JSON stays valid', async () => {
  const out = await one('package.json', '{"name":"{{ project_name | slug }}","description":"{{ description }}"}', { description: `${nasty}\nline 2` });
  assert.equal(JSON.parse(out).description, `${nasty}\nline 2`);
});
test('HTML is escaped, also inside attributes; scripts use script rules', async () => {
  const out = await one('i.html', '<p title="{{ description }}">{{ description }}</p><script>const a = "{{ description }}";</script>', { description: '"><script>alert(1)</script>' });
  assert.ok(out.startsWith('<p title="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;">&quot;&gt;&lt;script&gt;'));
  assert.ok(out.endsWith('const a = "\\"><script>alert(1)<\\/script>";</script>'));
});
test('Python strings stay valid (checked with real Python)', async () => {
  const src = 'a = "{{ description }}"\nb = \'{{ description }}\'\n# {{ description }}\nprint(a == b, len(a))\n';
  const out = await one('a.py', src, { description: `${nasty}\nsecond` });
  assert.equal(execFileSync('python3', ['-c', out]).toString().trim(), `True ${`${nasty}\nsecond`.length}`);
});
test('JavaScript strings of all three kinds stay valid', async () => {
  const out = await one('a.js', 'const r = ["{{ description }}", \'{{ description }}\', `{{ description }}`]; // {{ description }}\nr', { description: nasty });
  assert.deepEqual([...(0, eval)(out)], [nasty, nasty, nasty]);
});
test('shell strings cannot run commands (checked with real bash)', async () => {
  const d = '$(echo HACK) `echo HACK` "q" \'s\' $HOME \\';
  const out = await one('a.sh', 'A="{{ description }}"\nB=\'{{ description }}\'\nprintf "%s\\n%s" "$A" "$B"', { description: d });
  assert.equal(execFileSync('bash', ['-c', out]).toString(), `${d}\n${d}`);
});
test('YAML stays valid in every position', async () => {
  const src = 'a: {{ description }}\nb: "{{ description }}"\nc: \'{{ description }}\'\nd:\n  - {{ description }}\nn: {{ project_name }} # note\n';
  for (const d of [nasty, 'simple words', 'key: value', '- dash', '#hash', 'null', "it's", '@x', '']) {
    const v = parse(await one('a.yml', src, { description: d }));
    assert.equal(v.a ?? '', d);
    assert.equal(v.b, d);
    assert.equal(v.c, d);
    assert.equal(v.d[0] ?? '', d);
    assert.equal(v.n, 'My App');
  }
});
test('TOML stays valid (checked with real Python)', async () => {
  const out = await one('pyproject.toml', '[project]\nd = "{{ description }}"\n', { description: nasty });
  const got = execFileSync('python3', ['-c', 'import sys,tomllib;print(tomllib.loads(sys.stdin.read())["project"]["d"],end="")'], { input: out }).toString();
  assert.equal(got, nasty);
});
test('Markdown is not escaped, but its front matter is', async () => {
  const out = await one('p.md', '---\ntitle: {{ description }}\n---\n{{ description }}', { description: 'a: "b" & c' });
  assert.equal(out, '---\ntitle: "a: \\"b\\" & c"\n---\na: "b" & c');
});
test('raw, json and html filters override the automatic choice', async () => {
  assert.equal(await one('a.html', '{{ description | raw }}', { description: '<b>' }), '<b>');
  assert.equal(await one('a.txt', '{{ description | html }}|{{ description | json }}', { description: '<"' }), '&lt;&quot;|<\\"');
});
test('replace swaps ordinary words, but not parts of longer words', async () => {
  const yaml = `replace:\n  - find: my_app\n    with: "{{ project_name | snake }}"\n  - find: My App Name\n    with: "{{ project_name }}"\n${Q}`;
  const { out } = await fill(yaml, { 'a.py': 'import my_app\nmy_apple = 1\nt = "My App Name"\nx.my_app.y' }, { project_name: 'Say "hi"' });
  assert.equal(out['a.py'], 'import say_hi\nmy_apple = 1\nt = "Say \\"hi\\""\nx.say_hi.y');
});
test('removes marked blocks in any comment style', async () => {
  const md = '<!-- repofill:remove-start -->\nHow to use this template\n<!-- repofill:remove-end -->\n\n# {{ project_name }}\n';
  assert.equal(await one('README.md', md), '# My App\n');
  assert.equal(await one('a.py', 'x\n# repofill:remove-start\ny\n# repofill:remove-end\nz\n'), 'x\nz\n');
});
test('a block that is never closed is a clear error', async () => {
  await assert.rejects(one('README.md', 'a\n<!-- repofill:remove-start -->\nb'), /README\.md, line 2: .* is never closed/);
});
test('a wrong filter is a clear error', async () => {
  await assert.rejects(one('a.txt', '{{ project_name | slgu }}'), /a\.txt: .*slgu.*not a filter\. Did you mean "slug"\?/);
});
