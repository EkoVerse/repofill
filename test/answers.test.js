import test from 'node:test';
import assert from 'node:assert/strict';
import { answersBlock, issueBody, newIssueUrl, newRepoUrl, pack, parseConfig, readAnswers, unpack } from '../src/core/index.js';
import { Q } from './helpers.js';

const config = parseConfig(Q);
test('answers survive the trip through a GitHub issue exactly', () => {
  for (const v of ['simple', 'He said "hi" \\ bye', '```\ncode\n```\n````', "it's: #1 - {a} [b] & <c>", 'मेरा ऐप 🚀', '<!-- repofill:answers -->', '---\n...', ' yes', '007', 'null', 'tab\there', '\u2028x']) {
    const raw = { project_name: v, author: v, description: `${v}\n\n${v}` };
    assert.deepEqual({ ...readAnswers(issueBody(config, raw)) }, raw);
    assert.deepEqual({ ...readAnswers(issueBody(config, raw).replace(/\n/g, '\r\n')) }, raw);
  }
});
test('other issues are ignored', () => {
  for (const b of [null, '', 'hello', '```yaml\na: b\n```']) assert.equal(readAnswers(b), null);
});
test('broken answers give a helpful message', () => {
  const block = answersBlock(config, { project_name: 'x' });
  assert.throws(() => readAnswers(block.replace(/```/g, '')), /Keep the ``` lines/);
  assert.throws(() => readAnswers(block.replace('"x"', '"x')), /Line \d+ of your answers|could not be read/);
  assert.throws(() => readAnswers('<!-- repofill:answers -->\n```\njust text\n```'), /should look like this/);
});
test('hand-typed answers without quotes work', () => {
  assert.equal(readAnswers('<!-- repofill:answers -->\n```yaml\nproject_name: My App\n```').project_name, 'My App');
});
test('links to GitHub are correct', () => {
  const u = new URL(newRepoUrl({ template: { owner: 'a', repo: 'b' }, name: 'n&m', owner: 'me', description: 'x & y', isPrivate: true }));
  assert.equal(u.origin + u.pathname, 'https://github.com/new');
  assert.deepEqual(Object.fromEntries(u.searchParams), { template_owner: 'a', template_name: 'b', name: 'n&m', visibility: 'private', owner: 'me', description: 'x & y' });
  assert.equal(new URL(newIssueUrl({ owner: 'me', repo: 'r', body: 'a\n&b' })).searchParams.get('body'), 'a\n&b');
});
test('the config fits in a link and comes back the same', async () => {
  const text = `${Q}# मेरा 🚀\n`.repeat(20);
  const packed = await pack(text);
  assert.match(packed, /^[\w-]+$/);
  assert.equal(await unpack(packed), text);
  await assert.rejects(unpack('not valid!'));
  await assert.rejects(unpack(await pack('a'.repeat(300000))), /too big/);
});
