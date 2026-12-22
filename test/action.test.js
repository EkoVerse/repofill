// Runs the finished action (dist/index.js) the way GitHub does: as its own
// program, with real git repositories and a pretend GitHub server.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { issueBody, parseConfig, unpack } from '../src/core/index.js';

const root = path.resolve(import.meta.dirname, '..');
let server;
let api;
let gh; // the pretend GitHub's memory
const calls = [];
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }, stdio: ['ignore', 'pipe', 'pipe'] });

before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    body = body ? JSON.parse(body) : null;
    calls.push(`${req.method} ${req.url}`);
    const send = (code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    const url = req.url.replace('/repos/aman/my-app', '');
    if (gh.flaky-- > 0) return send(502, { message: 'try later' });
    if (gh.denied && req.method !== 'GET') return send(403, { message: 'Resource not accessible by integration' });
    if (url === '') return send(200, { default_branch: 'main', is_template: false, fork: false, ...gh.repo });
    if (url.startsWith('/issues?')) return gh.issuesOff ? send(410, { message: 'Issues are disabled' }) : send(200, gh.issues.filter((i) => i.state === 'open'));
    if (url === '/issues') {
      const issue = { number: gh.issues.length + 1, state: 'open', user: { login: 'github-actions[bot]' }, ...body };
      gh.issues.push(issue);
      return send(201, issue);
    }
    let m;
    if ((m = /^\/issues\/(\d+)\/comments$/.exec(url))) { gh.comments.push({ issue: +m[1], body: body.body }); return send(201, {}); }
    if ((m = /^\/issues\/(\d+)$/.exec(url))) { Object.assign(gh.issues[m[1] - 1], body); return send(200, {}); }
    if ((m = /^\/collaborators\/(.+)\/permission$/.exec(url))) return send(200, { permission: gh.writers.includes(m[1]) ? 'write' : 'read' });
    send(404, { message: 'Not Found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const CONFIG = `template: aman/starter
questions:
  - id: project_name
  - id: description
    required: false
  - id: license
    options: [MIT, None]
rename:
  - from: src/pkg
    to: "src/{{ project_name | snake }}"
delete:
  - path: LICENSE
    when: { license: None }
`;
const WORKFLOW = 'name: Repofill\n';
const FILES = {
  '.repofill.yml': CONFIG,
  '.github/workflows/repofill.yml': WORKFLOW,
  'README.md': '# {{ project_name }}\n{{ description }}\n',
  'src/pkg/main.py': 'NAME = "{{ project_name }}"\n',
  'run.sh': '#!/bin/sh\necho "{{ project_name }}"\n',
  'नमस्ते file.txt': '{{ project_name }}',
  LICENSE: 'MIT {{ year }}',
  '.gitignore': 'my_*\n',
};

function setup(files = FILES, hook) {
  gh = { issues: [], comments: [], writers: [], flaky: 0, repo: {} };
  const dir = mkdtempSync(path.join(tmpdir(), 'repofill-'));
  const remote = path.join(dir, 'remote.git');
  const work = path.join(dir, 'work');
  g(dir, 'init', '-q', '--bare', '-b', 'main', remote);
  g(dir, 'clone', '-q', remote, work);
  g(work, 'checkout', '-q', '-B', 'main');
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(work, p)), { recursive: true });
    writeFileSync(path.join(work, p), c);
  }
  if (existsSync(path.join(work, 'run.sh'))) chmodSync(path.join(work, 'run.sh'), 0o755);
  symlinkSync('README.md', path.join(work, 'link.md'));
  g(work, 'add', '-A', '-f');
  g(work, 'commit', '-qm', 'Initial commit');
  g(work, 'push', '-q', 'origin', 'main');
  if (hook) {
    writeFileSync(path.join(remote, 'hooks', 'pre-receive'), hook);
    chmodSync(path.join(remote, 'hooks', 'pre-receive'), 0o755);
  }
  return { dir, remote, work };
}

async function act(box, eventName, event = {}, extra = {}) {
  const eventPath = path.join(box.dir, 'event.json');
  const outPath = path.join(box.dir, 'out.txt');
  writeFileSync(eventPath, JSON.stringify(event));
  writeFileSync(outPath, '');
  const env = {
    PATH: process.env.PATH, HOME: box.dir, INPUT_TOKEN: 'fake', 'INPUT_WAIT-SECONDS': '0', GITHUB_WORKSPACE: box.work, GITHUB_REPOSITORY: 'aman/my-app',
    GITHUB_API_URL: api, GITHUB_SERVER_URL: 'https://github.com', GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outPath,
    GITHUB_REF: 'refs/heads/main', GITHUB_WORKFLOW_REF: 'aman/my-app/.github/workflows/repofill.yml@refs/heads/main', ...extra,
  };
  const child = spawn(process.execPath, [path.join(root, 'dist/index.js')], { env });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const code = await new Promise((r) => child.on('close', r));
  return { code, log, status: /status=(.+)/.exec(readFileSync(outPath, 'utf8'))?.[1] };
}
/** What is really saved on the "server" after the push. */
function saved(box) {
  const out = {};
  for (const p of g(box.remote, 'ls-tree', '-r', '-z', '--name-only', 'main').split('\0').filter(Boolean)) out[p] = g(box.remote, 'show', `main:${p}`);
  return out;
}
const answer = (raw, over = {}) => {
  const issue = { number: gh.issues.length + 1, state: 'open', title: 'x', user: { login: 'aman' }, body: issueBody(parseConfig(CONFIG), raw) };
  gh.issues.push(issue);
  return { action: 'opened', issue, sender: { login: 'aman' }, ...over };
};
const tidy = (box) => rmSync(box.dir, { recursive: true, force: true });

test('full run: new project, message with form, answers, everything filled in', async () => {
  const box = setup();
  const first = await act(box, 'push');
  assert.equal(first.status, 'waiting', first.log);
  assert.equal(gh.issues.length, 1);
  const link = /\[Open the form\]\((.+?)\)/.exec(gh.issues[0].body)[1];
  const hash = new URLSearchParams(new URL(link).hash.slice(1));
  assert.equal(hash.get('repo'), 'aman/my-app');
  assert.equal(await unpack(hash.get('c')), CONFIG);

  const res = await act(box, 'issues', answer({ project_name: 'Say "Hi" App', description: 'Fun & <easy>', license: 'MIT' }));
  assert.equal(res.status, 'done', res.log);
  assert.equal(res.code, 0);
  assert.deepEqual(saved(box), {
    '.gitignore': 'my_*\n',
    'README.md': '# Say "Hi" App\nFun & <easy>\n',
    'src/say_hi_app/main.py': 'NAME = "Say \\"Hi\\" App"\n',
    'run.sh': '#!/bin/sh\necho "Say \\"Hi\\" App"\n',
    'नमस्ते file.txt': 'Say "Hi" App',
    LICENSE: `MIT ${new Date().getUTCFullYear()}`,
    'link.md': 'README.md',
  });
  assert.equal(g(box.remote, 'log', '-1', '--format=%an|%s', 'main').trim(), 'github-actions[bot]|Set up project with Repofill');
  assert.equal(g(box.remote, 'rev-list', '--count', 'main').trim(), '2');
  assert.match(g(box.remote, 'ls-tree', 'main', 'run.sh'), /^100755/);
  assert.match(gh.comments[0].body, /Your project is ready/);
  assert.ok(gh.issues.every((i) => i.state === 'closed'));
  assert.equal(g(box.work, 'status', '--porcelain').trim(), '');
  tidy(box);
});

test('a renamed file is saved even when .gitignore matches its new name', async () => {
  const box = setup();
  await act(box, 'issues', answer({ project_name: 'My Tool' }));
  assert.ok(saved(box)['src/my_tool/main.py']);
  tidy(box);
});

test('answers can be typed straight into the welcome message', async () => {
  const box = setup();
  await act(box, 'push');
  const issue = gh.issues[0];
  issue.body = issue.body.replace('project_name: ""', 'project_name: "Typed Here"');
  const res = await act(box, 'issues', { action: 'edited', changes: { body: { from: 'x' } }, issue, sender: { login: 'aman' } });
  assert.equal(res.status, 'done', res.log);
  assert.match(saved(box)['README.md'], /Typed Here/);
  tidy(box);
});

test('missing answers: nothing changes, a kind message explains, and trying again works', async () => {
  const box = setup();
  const ev = answer({ project_name: '', license: 'GPL' });
  const before = saved(box);
  const res = await act(box, 'issues', ev);
  assert.equal(res.status, 'answers-invalid');
  assert.equal(res.code, 1);
  assert.deepEqual(saved(box), before);
  assert.match(gh.comments[0].body, /Nothing in your project was changed[\s\S]*"Project name"[\s\S]*is empty[\s\S]*must be one of: MIT, None[\s\S]*What to do/);
  ev.issue.body = issueBody(parseConfig(CONFIG), { project_name: 'Now ok', license: 'None' });
  const again = await act(box, 'issues', { ...ev, action: 'edited', changes: { body: {} } });
  assert.equal(again.status, 'done', again.log);
  assert.equal(saved(box).LICENSE, undefined);
  tidy(box);
});

test('strangers cannot fill in somebody else\'s project', async () => {
  const box = setup();
  const before = saved(box);
  const res = await act(box, 'issues', answer({ project_name: 'Hacked' }, { sender: { login: 'stranger' } }));
  assert.equal(res.status, 'not-allowed');
  assert.deepEqual(saved(box), before);
  assert.equal(gh.comments.length, 0);
  gh.writers.push('helper');
  assert.equal((await act(box, 'issues', answer({ project_name: 'Team' }, { sender: { login: 'helper' } }))).status, 'done');
  tidy(box);
});

test('normal issues, title edits and the bot itself are ignored', async () => {
  const box = setup();
  const ev = answer({ project_name: 'x' });
  for (const e of [
    { action: 'opened', issue: { number: 9, state: 'open', body: 'A bug' }, sender: { login: 'aman' } },
    { ...ev, action: 'edited', changes: { title: {} } },
    { ...ev, sender: { login: 'github-actions[bot]' } },
    { ...ev, issue: { ...ev.issue, state: 'closed' } },
  ]) assert.equal((await act(box, 'issues', e)).status, 'nothing-to-do');
  tidy(box);
});

test('no second welcome message, and none when the answers already came', async () => {
  const box = setup();
  await act(box, 'push');
  await act(box, 'push');
  assert.equal(gh.issues.length, 1);
  gh.issues = [];
  answer({ project_name: 'x' });
  assert.equal((await act(box, 'push')).status, 'answers-received');
  assert.equal(gh.issues.length, 1);
  tidy(box);
});

test('inside the template: checks it, changes nothing, asks nothing', async () => {
  const box = setup();
  gh.repo = { is_template: true };
  const before = saved(box);
  const res = await act(box, 'push');
  assert.equal(res.status, 'template-ok', res.log);
  assert.equal(gh.issues.length, 0);
  assert.deepEqual(saved(box), before);
  gh.repo = {};
  assert.equal((await act(box, 'push', {}, { GITHUB_REPOSITORY: 'aman/my-app', X: '1' })).status, 'waiting');
  tidy(box);
});
test('inside the template: works even if the author forgot to tick "Template repository"', async () => {
  const box = setup({ ...FILES, '.repofill.yml': CONFIG.replace('aman/starter', 'Aman/My-App') });
  assert.equal((await act(box, 'push')).status, 'template-ok');
  tidy(box);
});
test('inside the template: a wrong config fails with line numbers', async () => {
  const box = setup({ ...FILES, '.repofill.yml': 'questions:\n  - id: a\n    defualt: x\n' });
  gh.repo = { is_template: true };
  const res = await act(box, 'push');
  assert.equal(res.code, 1);
  assert.match(res.log, /::error::\.repofill\.yml: Line 3: "defualt".*Did you mean "default"/);
  tidy(box);
});
test('a new project from a broken template: the user is told it is not their fault', async () => {
  const box = setup({ ...FILES, '.repofill.yml': 'template: aman/starter\nquestions: 5\n' });
  const res = await act(box, 'push');
  assert.equal(res.status, 'config-invalid');
  assert.match(gh.issues[0].body, /not your fault[\s\S]*aman\/starter/);
  tidy(box);
});

test('forks, other branches and finished projects are left alone', async () => {
  const box = setup();
  gh.repo = { fork: true };
  assert.equal((await act(box, 'push')).status, 'nothing-to-do');
  gh.repo = {};
  assert.equal((await act(box, 'push', {}, { GITHUB_REF: 'refs/heads/dev' })).status, 'nothing-to-do');
  rmSync(path.join(box.work, '.repofill.yml'));
  assert.equal((await act(box, 'push')).status, 'nothing-to-do');
  assert.equal(gh.issues.length, 0);
  tidy(box);
});

test('GitHub refuses workflow changes: everything else is still saved', async () => {
  const hook = `#!/bin/sh
while read old new ref; do
  if git diff --name-only $old $new | grep -q '^.github/workflows/'; then
    echo "refusing to allow a GitHub App to create or update workflow without workflows permission" >&2; exit 1
  fi
done`;
  const box = setup(FILES, hook);
  const res = await act(box, 'issues', answer({ project_name: 'Ok' }));
  assert.equal(res.status, 'done', res.log);
  const s = saved(box);
  assert.match(s['README.md'], /# Ok/);
  assert.equal(s['.repofill.yml'], undefined);
  assert.ok(s['.github/workflows/repofill.yml']);
  assert.match(gh.comments[0].body, /delete\/main\/\.github\/workflows\/repofill\.yml/);
  tidy(box);
});

test('somebody pushes at the same moment: both changes are kept', async () => {
  const box = setup();
  const other = path.join(box.dir, 'other');
  g(box.dir, 'clone', '-q', box.remote, other);
  writeFileSync(path.join(other, 'new.txt'), '{{ project_name }}');
  g(other, 'add', '-A');
  g(other, 'commit', '-qm', 'other');
  g(other, 'push', '-q', 'origin', 'main');
  const res = await act(box, 'issues', answer({ project_name: 'Race' }));
  assert.equal(res.status, 'done', res.log);
  assert.equal(saved(box)['new.txt'], 'Race');
  tidy(box);
});
test('two runs at once: the second one stops quietly', async () => {
  const box = setup();
  const second = path.join(box.dir, 'second');
  g(box.dir, 'clone', '-q', box.remote, second);
  await act(box, 'issues', answer({ project_name: 'First' }));
  const res = await act({ ...box, work: second }, 'issues', answer({ project_name: 'Second' }));
  assert.equal(res.status, 'nothing-to-do', res.log);
  assert.match(saved(box)['README.md'], /First/);
  tidy(box);
});

test('protected branch and missing permission give clear instructions', async () => {
  let box = setup(FILES, '#!/bin/sh\necho "GH006: Protected branch update failed" >&2; exit 1');
  await act(box, 'issues', answer({ project_name: 'x' }));
  assert.match(gh.comments[0].body, /protection rules/);
  tidy(box);
  box = setup(FILES, '#!/bin/sh\necho "remote: Permission to aman/my-app.git denied to github-actions[bot]. 403" >&2; exit 1');
  await act(box, 'issues', answer({ project_name: 'x' }));
  assert.match(gh.comments[0].body, /Read and write permissions/);
  gh.denied = true;
  const res = await act(box, 'push', {});
  tidy(box);
  assert.equal(res.code, 0); // answers issue is open, so nothing to post
});
test('issues turned off, missing checkout and a shaky connection', async () => {
  const box = setup();
  gh.issuesOff = true;
  assert.match((await act(box, 'push')).log, /Issues are turned off/);
  gh.issuesOff = false;
  gh.flaky = 2;
  assert.equal((await act(box, 'push')).status, 'waiting');
  const empty = path.join(box.dir, 'empty');
  mkdirSync(empty);
  assert.match((await act({ ...box, work: empty }, 'push')).log, /actions\/checkout/);
  tidy(box);
});
test('the built file is up to date with the source', () => {
  const now = readFileSync(path.join(root, 'dist/index.js'), 'utf8');
  execFileSync(process.execPath, ['scripts/build.js'], { cwd: root });
  assert.equal(readFileSync(path.join(root, 'dist/index.js'), 'utf8'), now, 'Run "npm run build" and commit dist/');
  assert.ok(statSync(path.join(root, 'dist/index.js')).size < 1_000_000);
});
