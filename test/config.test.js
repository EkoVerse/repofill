import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig, parseRepoLink, resolveAnswers, matcher } from '../src/core/index.js';
import { builtins, Q } from './helpers.js';

const problems = (yaml) => {
  try {
    parseConfig(yaml);
  } catch (e) {
    assert.equal(e.name, 'RepofillError', e.stack);
    return e.problems.join('\n');
  }
  return 'no problems';
};

test('a full config is read', () => {
  const c = parseConfig(`
template: https://github.com/aman/starter
title: Starter
questions:
  - id: project_name
    label: What is it called?
    help: Any name
    default: "{{ repo_name | title }}"
  - id: license
    options: [MIT, None]
  - id: docker
    type: yesno
    default: true
  - version
rename:
  - from: ./src/my_app/
    to: "src/{{ project_name | snake }}"
delete:
  - docs/template
  - path: Dockerfile
    when: { docker: false }
ignore: ["*.lock"]
`);
  assert.equal(c.template, 'aman/starter');
  assert.deepEqual(c.questions.map((q) => [q.id, q.type, q.default, q.label]), [
    ['project_name', 'text', '{{ repo_name | title }}', 'What is it called?'],
    ['license', 'choice', 'MIT', 'License'],
    ['docker', 'yesno', 'yes', 'Docker'],
    ['version', 'text', '', 'Version'],
  ]);
  assert.equal(c.rename[0].from, 'src/my_app');
  assert.deepEqual(c.delete[1].when, { docker: ['no'] });
});
test('numbers stay as typed', () => {
  assert.equal(parseConfig('questions:\n  - id: v\n    default: 1.10\n').questions[0].default, '1.10');
});

const cases = [
  ['empty file', '', /empty/],
  ['only text', 'hello', /empty or is not a list/],
  ['no questions', 'title: x\n', /"questions" must be a list/],
  ['tabs', 'questions:\n\t- id: a\n', /Line 2: .*tabs/],
  ['unquoted {{ }}', 'questions:\n  - id: a\n    default: {{ repo_name }}\n', /quotes/],
  ['misspelled top setting', `${Q}renmae: []\n`, /Line \d+: "renmae" .* Did you mean "rename"\?/],
  ['misspelled question setting', 'questions:\n  - id: a\n    labl: x\n', /Line 3: "labl" .*"label"/],
  ['bad id', 'questions:\n  - id: Project Name\n', /small letters/],
  ['repeated id', 'questions:\n  - id: a\n  - id: a\n', /used twice/],
  ['built-in id', 'questions:\n  - id: year\n', /already filled in/],
  ['bad type', 'questions:\n  - id: a\n    type: chioce\n', /Did you mean "choice"/],
  ['choice with no options', 'questions:\n  - id: a\n    type: choice\n', /needs a list of "options"/],
  ['default not in options', 'questions:\n  - id: a\n    options: [x, z]\n    default: q\n', /not one of its options/],
  ['default uses a later question', 'questions:\n  - id: a\n    default: "{{ b }}"\n  - id: b\n', /asked later/],
  ['unknown id in rename', `${Q}rename:\n  - from: a\n    to: "{{ projct_name }}"\n`, /Did you mean "project_name"/],
  ['unknown filter in rename', `${Q}rename:\n  - from: a\n    to: "{{ project_name | snek }}"\n`, /Did you mean "snake"/],
  ['escape from the project', `${Q}rename:\n  - from: a\n    to: ../../etc/passwd\n`, /not allowed/],
  ['touch .git', `${Q}delete: [.git/config]\n`, /not allowed/],
  ['absolute path', `${Q}delete: [/etc]\n`, /not allowed/],
  ['delete everything', `${Q}delete: ["**"]\n`, /whole project/],
  ['rename a workflow', `${Q}rename:\n  - from: .github/workflows/a.yml\n    to: b.yml\n`, /cannot be renamed/],
  ['when with a wrong option', 'questions:\n  - id: l\n    options: [MIT]\ndelete:\n  - path: a\n    when: { l: GPL }\n', /not an option/],
  ['same key twice', 'questions:\n  - id: a\nquestions:\n  - id: b\n', /written twice/],
  ['short find word', `${Q}replace:\n  - find: ab\n    with: x\n`, /too short/],
];
for (const [name, yaml, re] of cases) test(`wrong config: ${name}`, () => assert.match(problems(yaml), re));

test('all problems are listed at once', () => {
  assert.equal(problems('questions:\n  - id: A B\n  - id: year\nfoo: 1\n').split('\n').length, 3);
});

const resolve = (yaml, a) => resolveAnswers(parseConfig(yaml), a, builtins);
test('missing required answers are listed by name', () => {
  assert.throws(() => resolve(Q, {}), /"Project name" \(project_name\) is empty/);
});
test('empty answers use the default, which can use other answers', () => {
  const y = 'questions:\n  - id: name\n    default: "{{ repo_name | title }}"\n  - id: pkg\n    default: "{{ name | snake }}"\n';
  const { values } = resolve(y, { name: '  ' });
  assert.equal(values.name, 'My New App');
  assert.equal(values.pkg, 'my_new_app');
});
test('answers are cleaned and checked', () => {
  const y = 'questions:\n  - id: a\n  - id: l\n    options: [MIT, None]\n  - id: y\n    type: yesno\n';
  assert.equal(resolve(y, { a: ' x\ny\u0000\u202E ', l: 'mit', y: 'TRUE' }).values.a, 'x y');
  assert.throws(() => resolve(y, { a: 'x', l: 'GPL' }), /must be one of: MIT, None/);
  assert.throws(() => resolve(y, { a: 'x', y: 'maybe' }), /yes or no/);
  assert.throws(() => resolve(y, { a: 'x'.repeat(301) }), /301 characters/);
  assert.match(resolve(y, { a: 'x', aa: 'z' }).warnings[0], /"aa" was ignored/);
});
test('odd ids and answers cannot reach built-in object features', () => {
  const { values } = resolve(Q, JSON.parse('{"project_name":"x","__proto__":{"author":"bad"},"constructor":"y"}'));
  assert.equal(values.author, 'Aman');
});
test('template links in many shapes', () => {
  for (const s of ['aman/x', 'https://github.com/aman/x', 'github.com/aman/x.git', 'git@github.com:aman/x.git', 'https://www.github.com/aman/x/tree/main/src?a=1#b', ' http://github.com/aman/x/ ']) {
    assert.deepEqual(parseRepoLink(s), { owner: 'aman', repo: 'x' }, s);
  }
  for (const s of ['', 'aman', 'https://gitlab.com/a/b', 'a b/c', 'javascript:alert(1)', 'aman/..']) assert.equal(parseRepoLink(s), null, s);
});
test('path patterns', () => {
  assert.ok(matcher('docs')('docs/a/b.md'));
  assert.ok(!matcher('docs')('docs2/a'));
  assert.ok(matcher('*.png')('a/b/c.png'));
  assert.ok(matcher('src/*.js')('src/a.js') && !matcher('src/*.js')('src/a/b.js'));
  assert.ok(matcher('src/**/*.js')('src/a/b.js') && matcher('src/**/*.js')('src/b.js'));
});
