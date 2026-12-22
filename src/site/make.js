import { stringify } from 'yaml';
import { RepofillError, newFileUrl, parseConfig, parseRepoLink } from '../core/index.js';
import { ACTION_REPO, SITE_URL } from '../site-url.js';
import { $, copy, h, out } from './dom.js';
import { Problem, loadTemplate, readConfig, repoInfo } from './load.js';

export const WORKFLOW_PATH = '.github/workflows/repofill.yml';
export const WORKFLOW = `# Fills in this project once, then removes itself.
name: Repofill
on:
  push:
  issues:
    types: [opened, edited]
  workflow_dispatch:
permissions:
  contents: write # save the filled-in files
  issues: write # write the message with the form
jobs:
  fill:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: ${ACTION_REPO}@v1
`;

const READY = {
  name: { id: 'project_name', label: 'What is your project called?', type: 'text', default: '{{ repo_name | title }}' },
  about: { id: 'description', label: 'What does it do?', type: 'text', default: '' },
  author: { id: 'author', label: 'Your name', type: 'text', default: '{{ repo_owner }}' },
  license: { id: 'license', label: 'Can other people use your code?', type: 'choice', options: 'MIT, None', default: '' },
};
const state = {
  questions: [{ ...READY.name }, { ...READY.about }, { ...READY.author }],
  replace: [],
  rename: [],
};
let branch = 'main';

const toId = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'q_$1').slice(0, 30);
const template = () => parseRepoLink($('#own-link').value);

function buildYaml() {
  const t = template();
  const data = {};
  if (t) data.template = `${t.owner}/${t.repo}`;
  if ($('#own-title').value.trim()) data.title = $('#own-title').value.trim();
  data.questions = state.questions.map((q) => ({
    id: q.id,
    label: q.label,
    ...(q.type === 'text' ? {} : { type: q.type }),
    ...(q.type === 'choice' ? { options: q.options.split(',').map((o) => o.trim()).filter(Boolean) } : {}),
    ...(q.default ? { default: q.default } : {}),
    ...(q.optional ? { required: false } : {}),
  }));
  for (const key of ['replace', 'rename']) {
    const rows = state[key].filter((r) => r.a.trim() && r.b.trim());
    if (rows.length) data[key] = rows.map((r) => (key === 'replace' ? { find: r.a, with: r.b } : { from: r.a, to: r.b }));
  }
  return stringify(data, { lineWidth: 0 });
}

const text = (label, value, oninput, props = {}) => {
  const input = h('input', { value: value || '', autocomplete: 'off', ...props, oninput: (e) => { oninput(e.target.value); update(); } });
  return h('label', { class: 'mini' }, h('span', {}, label), input);
};

function drawQuestions() {
  $('#questions').replaceChildren(...state.questions.map((q, i) => {
    const idInput = h('input', { value: q.id, spellcheck: 'false', oninput: (e) => { q.id = e.target.value; q.ownId = true; update(); } });
    const label = text('Question', q.label, (v) => {
      q.label = v;
      if (!q.ownId && q.fresh) { q.id = toId(v); idInput.value = q.id; }
    });
    const type = h('select', { onchange: (e) => { q.type = e.target.value; if (q.type === 'choice') q.options ||= 'Yes please, No thanks'; drawQuestions(); update(); } },
      [['text', 'Short text'], ['long', 'Long text'], ['choice', 'Pick from a list'], ['yesno', 'Yes or no']].map(([v, t]) => h('option', { value: v, selected: q.type === v }, t)));
    return h('div', { class: 'card', role: 'group', 'aria-label': `Question ${i + 1}` },
      label,
      h('label', { class: 'mini' }, h('span', {}, 'Answer type'), type),
      h('label', { class: 'mini' }, h('span', {}, 'Placeholder name'), idInput),
      q.type === 'choice' && text('Choices, with commas between them', q.options, (v) => { q.options = v; }),
      q.type !== 'choice' && text(q.type === 'yesno' ? 'Suggested answer (yes or no)' : 'Suggested answer', q.default, (v) => { q.default = v; }),
      h('div', { class: 'card-end' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: Boolean(q.optional), onchange: (e) => { q.optional = e.target.checked; update(); } }), ' Can be left empty'),
        h('button', { type: 'button', class: 'plain', 'aria-label': `Remove question ${i + 1}`, onclick: () => { state.questions.splice(i, 1); drawQuestions(); update(); } }, 'Remove')));
  }));
}

function drawRows(key, a, b) {
  $(`#${key}`).replaceChildren(...state[key].map((r, i) => h('div', { class: 'pair' },
    text(a, r.a, (v) => { r.a = v; }, { spellcheck: 'false' }), text(b, r.b, (v) => { r.b = v; }, { spellcheck: 'false' }),
    h('button', { type: 'button', class: 'plain', 'aria-label': 'Remove this line', onclick: () => { state[key].splice(i, 1); drawRows(key, a, b); update(); } }, 'Remove'))));
}
const LABELS = { replace: ['Word in your files', 'Swap it for'], rename: ['File or folder now', 'New name'] };

function update() {
  const yaml = buildYaml();
  $('#yaml').textContent = yaml;
  let problems = [];
  try {
    parseConfig(yaml);
  } catch (e) {
    if (!(e instanceof RepofillError)) throw e;
    problems = e.problems.map((p) => p.replace(/^Line \d+: /, ''));
  }
  const t = template();
  if (!t) problems.unshift('Paste the link of your template at the top.');
  $('#yaml-problems').replaceChildren(...problems.map((p) => h('li', {}, p)));
  $('#marks').replaceChildren(...state.questions.filter((q) => /^[a-z]\w*$/.test(q.id)).map((q) => h('li', {}, h('code', {}, `{{ ${q.id} }}`), ` ${q.label}`)));
  const add = $('#add-links');
  if (problems.length) {
    add.replaceChildren(h('p', { class: 'help' }, 'The buttons appear here when everything above is filled in.'));
    return;
  }
  const url = newFileUrl({ ...t, branch, path: '.repofill.yml', content: yaml });
  add.replaceChildren(
    h('p', {}, 'Each button opens GitHub with the file already written. Press the green ', h('b', {}, 'Commit changes'), ' button there.'),
    h('p', { class: 'row' },
      url.length < 7500 ? out(url, 'Add the settings file', 'button') : h('span', { class: 'help' }, 'Your settings are too long for a button. Copy them and make a file called .repofill.yml.'),
      out(newFileUrl({ ...t, branch, path: WORKFLOW_PATH, content: WORKFLOW }), 'Add the Repofill file', 'button')),
    h('p', {}, 'Then open ', out(`https://github.com/${t.owner}/${t.repo}/settings`, 'your template’s settings'), ' and tick ', h('b', {}, 'Template repository'), '.'));
}

$('#own-link').addEventListener('input', update);
$('#own-link').addEventListener('change', async () => {
  const t = template();
  if (!t) return;
  const info = await repoInfo(t);
  if (info?.default_branch) { branch = info.default_branch; update(); }
});
$('#own-title').addEventListener('input', update);
$('#add-question').addEventListener('click', () => {
  state.questions.push({ id: '', label: '', type: 'text', default: '', fresh: true });
  drawQuestions();
  update();
  $('#questions .card:last-child input').focus();
});
$('#add-license').addEventListener('click', () => {
  if (!state.questions.some((q) => q.id === 'license')) state.questions.push({ ...READY.license });
  drawQuestions();
  update();
});
for (const key of ['replace', 'rename']) {
  $(`#add-${key}`).addEventListener('click', () => {
    state[key].push({ a: '', b: '{{ project_name | slug }}' });
    drawRows(key, ...LABELS[key]);
    update();
    $(`#${key} .pair:last-child input`).focus();
  });
}
$('#copy-yaml').addEventListener('click', (e) => copy($('#yaml').textContent, e.target));
$('#workflow').textContent = WORKFLOW;
$('#copy-workflow').addEventListener('click', (e) => copy(WORKFLOW, e.target));

$('#check').addEventListener('click', async () => {
  const box = $('#check-result');
  const t = template();
  const show = (cls, title, ...rest) => box.replaceChildren(h('div', { class: cls }, h('h3', {}, title), ...rest));
  if (!t) return show('note', 'Paste the link of your template at the top first.');
  box.replaceChildren(h('p', {}, 'Checking…'));
  const slug = `${t.owner}/${t.repo}`;
  try {
    const { text: yaml } = await loadTemplate(t);
    readConfig(yaml, slug);
    const [info, wf] = await Promise.all([repoInfo(t), fetch(`https://raw.githubusercontent.com/${slug}/HEAD/${WORKFLOW_PATH}`).catch(() => null)]);
    const missing = [];
    if (wf?.status === 404) missing.push('The Repofill file is missing. Press "Add the Repofill file" above.');
    if (info?.is_template === false) missing.push('"Template repository" is not ticked in the settings of your template.');
    if (missing.length) return show('note', 'Almost there', h('ul', {}, missing.map((m) => h('li', {}, m))));
    const link = `${SITE_URL}/#t=${slug}`;
    const md = `[![Make my project](${SITE_URL}/button.svg)](${link})`;
    show('ok', 'Your template is ready',
      h('p', {}, 'Share this link: ', out(link, link)),
      h('p', {}, 'Or put this button at the top of your README:'), h('img', { src: 'button.svg', alt: 'Make my project', width: 190, height: 40 }), h('pre', {}, md),
      h('button', { type: 'button', class: 'plain', onclick: (e) => copy(md, e.target) }, 'Copy the button'));
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    show('note', e.message, h('ul', {}, e.lines.filter((l) => !l.startsWith('Is this your own')).map((l) => h('li', {}, l))), h('p', { class: 'help' }, 'Did you add the files just now? GitHub can need up to 5 minutes. Try again soon.'));
  }
});

drawQuestions();
update();
