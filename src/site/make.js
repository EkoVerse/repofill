import { stringify } from 'yaml';
import { RepofillError, applyFilter, newFileUrl, parseConfig, parseRepoLink } from '../core/index.js';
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

// The questions most templates need. "now" is how it is written in the template today.
const READY = [
  { id: 'project_name', label: 'What is your project called?', type: 'text', default: '{{ repo_name | title }}', short: 'Project name', today: 'Your project’s name in the files today', example: 'My App', now: '' },
  { id: 'description', label: 'What does it do?', type: 'text', default: '', short: 'What it does', today: 'The description in the files today', example: 'A simple tea timer', now: '' },
  { id: 'author', label: 'Your name', type: 'text', default: '{{ repo_owner }}', short: 'Their name', today: 'Your name in the files today', example: 'Aman Choudhary', now: '' },
];
const LICENSE = { id: 'license', label: 'Can other people use your code?', type: 'choice', options: 'MIT, None', default: '' };
const state = { questions: [READY[0]], replace: [], rename: [] };
let branch = 'main';

const toId = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'q_$1').slice(0, 30);
const template = () => parseRepoLink($('#own-link').value);

/** "My App" is often also written my-app, my_app or MyApp in code. One-word names are not, so only the exact word is swapped. */
function spellings(q) {
  const now = q.now?.trim();
  if (!now) return [];
  const all = [{ find: now, with: `{{ ${q.id} }}` }];
  if (q === READY[0] && /[\s_-]/.test(now)) {
    for (const f of ['slug', 'snake', 'pascal']) all.push({ find: applyFilter(f, now), with: `{{ ${q.id} | ${f} }}` });
  }
  return all.filter((r, i) => r.find.length > 2 && all.findIndex((x) => x.find === r.find) === i);
}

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
  const swaps = state.questions.flatMap(spellings);
  if (swaps.length) data.replace = swaps;
  for (const key of ['replace', 'rename']) {
    const rows = state[key].filter((r) => r.a.trim() && r.b.trim());
    if (rows.length) data[key] = [...(data[key] || []), ...rows.map((r) => (key === 'replace' ? { find: r.a, with: r.b } : { from: r.a, to: r.b }))];
  }
  return stringify(data, { lineWidth: 0 });
}

const text = (label, value, oninput, props = {}) => {
  const input = h('input', { value: value || '', autocomplete: 'off', ...props, oninput: (e) => { oninput(e.target.value); update(); } });
  return h('label', { class: 'mini' }, h('span', {}, label), input);
};

const list = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
function drawReady() {
  $('#ready').replaceChildren(...READY.map((q) => {
    const on = state.questions.includes(q);
    const hint = h('p', { class: 'help', id: `hint-${q.id}` });
    const explain = () => {
      const words = spellings(q).map((r) => r.find);
      hint.replaceChildren(...(words.length
        ? [`In each copy, ${list(words)} will turn into their answer.`]
        : ['Not in your files yet? Leave this empty and write ', h('code', {}, `{{ ${q.id} }}`), ' where the answer should go.']));
    };
    explain();
    return h('div', { class: 'ask' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => {
        if (e.target.checked) state.questions = [...READY.filter((x) => x === q || state.questions.includes(x)), ...state.questions.filter((x) => !READY.includes(x))];
        else if (!remove(q)) { e.target.checked = true; return; }
        drawAll();
        $(`#ready [data-id="${q.id}"]`).focus();
      }, 'data-id': q.id }), h('b', {}, q.short)),
      on && h('div', {}, h('label', { class: 'mini' }, h('span', {}, q.today),
        h('input', { value: q.now, autocomplete: 'off', spellcheck: 'false', placeholder: q.example, 'aria-describedby': hint.id, oninput: (e) => { q.now = e.target.value; explain(); update(); } })), hint));
  }));
}
/** The last question always stays, because without one there is nothing to fill in. */
function remove(q) {
  const last = state.questions.length === 1;
  $('#keep-one').hidden = !last;
  if (!last) state.questions = state.questions.filter((x) => x !== q);
  return !last;
}
function drawAll() {
  drawReady();
  drawQuestions();
  update();
}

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
        h('button', { type: 'button', class: 'plain', 'aria-label': `Remove question ${i + 1}`, onclick: () => { if (remove(q)) drawAll(); else $('#keep-one').scrollIntoView({ block: 'center' }); } }, 'Remove')));
  }));
}

function drawRows(key, a, b) {
  $(`#${key}`).replaceChildren(...state[key].map((r, i) => h('div', { class: 'pair' },
    text(a, r.a, (v) => { r.a = v; }, { spellcheck: 'false' }), text(b, r.b, (v) => { r.b = v; }, { spellcheck: 'false' }),
    h('button', { type: 'button', class: 'plain', 'aria-label': 'Remove this line', onclick: () => { state[key].splice(i, 1); drawRows(key, a, b); update(); } }, 'Remove'))));
}
const LABELS = { replace: ['Word in your files', 'Swap it for'], rename: ['File or folder now', 'New name'] };

/** Mistakes in plain words, with where to fix them. */
function findProblems(yaml) {
  const problems = [];
  const seen = new Set();
  for (const q of state.questions) {
    if (!q.label.trim()) problems.push('One question is empty. Write it or remove it under "More options" in step 2.');
    else if (!q.id) problems.push(`Give "${q.label}" a placeholder name under "More options" in step 2.`);
    if (q.type === 'choice' && !q.options.replace(/[\s,]/g, '')) problems.push(`"${q.label}" needs at least one choice.`);
    const now = q.now?.trim();
    if (!now) continue;
    if (now.length < 3) problems.push(`"${now}" is too short to swap safely, because it can be part of other text. Leave that box empty.`);
    if (seen.has(now)) problems.push(`"${now}" is in two boxes in step 2. It can only turn into one answer.`);
    seen.add(now);
  }
  if (problems.length) return [...new Set(problems)];
  try {
    parseConfig(yaml);
    return [];
  } catch (e) {
    if (!(e instanceof RepofillError)) throw e;
    return e.problems.map((p) => p.replace(/^Line \d+: /, '').replace(/\bid\b/g, 'placeholder name'));
  }
}

function update() {
  const yaml = buildYaml();
  $('#yaml').textContent = yaml;
  const problems = findProblems(yaml);
  const t = template();
  $('#yaml-problems').replaceChildren(...problems.map((p) => h('li', {}, p)));
  $('#marks').replaceChildren(...state.questions.filter((q) => /^[a-z]\w*$/.test(q.id)).map((q) => h('li', {}, h('code', {}, `{{ ${q.id} }}`), ` ${q.label}`)));
  const add = $('#add-links');
  if (problems.length || !t) {
    add.replaceChildren(h('p', {}, problems.length ? 'Fix this and two buttons will appear here.' : 'Paste your link in step 1 and two buttons will appear here.'));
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

async function linkChanged() {
  const t = template();
  const typed = $('#own-link').value.trim();
  $('#own-link-error').textContent = typed && !t ? 'This is not a GitHub link. It should look like github.com/name/template.' : '';
  if (!t) return;
  const info = await repoInfo(t);
  if (info?.default_branch) { branch = info.default_branch; update(); }
}
$('#own-link').addEventListener('input', () => { if (template()) $('#own-link-error').textContent = ''; update(); });
$('#own-link').addEventListener('change', linkChanged);
$('#own-title').addEventListener('input', update);
$('#add-question').addEventListener('click', () => {
  state.questions.push({ id: '', label: '', type: 'text', default: '', fresh: true });
  drawQuestions();
  update();
  $('#questions .card:last-child input').focus();
});
$('#add-license').addEventListener('click', () => {
  if (!state.questions.some((q) => q.id === 'license')) state.questions.push({ ...LICENSE });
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
  if (!t) return show('note', 'Paste your link in step 1 first.');
  box.replaceChildren(h('p', {}, 'Checking…'));
  const slug = `${t.owner}/${t.repo}`;
  try {
    const { text: yaml } = await loadTemplate(t);
    readConfig(yaml, slug);
    const [info, wf] = await Promise.all([repoInfo(t), fetch(`https://raw.githubusercontent.com/${slug}/HEAD/${WORKFLOW_PATH}`).catch(() => null)]);
    const missing = [];
    if (wf?.status === 404) missing.push('The Repofill file is missing. Press "Add the Repofill file" in step 3.');
    if (info?.is_template === false) missing.push('"Template repository" is not ticked. The link to that setting is in step 3.');
    if (missing.length) return show('note', 'Almost there', h('ul', {}, missing.map((m) => h('li', {}, m))));
    const link = `${SITE_URL}/#t=${slug}`;
    const md = `[![Make my project](${SITE_URL}/button.svg)](${link})`;
    show('ok', 'Your template is ready',
      h('p', {}, 'Share this link: ', out(link, link)),
      h('p', {}, 'Or put this button at the top of your README:'), h('img', { src: 'button.svg', alt: 'Make my project', width: 190, height: 40 }), h('pre', {}, md),
      h('button', { type: 'button', class: 'plain', onclick: (e) => copy(md, e.target) }, 'Copy the button'));
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    if (e.kind === 'not-set-up') return show('note', 'Not ready yet', h('p', {}, `The settings file is not in ${slug}. Press "Add the settings file" in step 3.`), h('p', { class: 'help' }, 'Did you add it just now? GitHub can need up to 5 minutes. Try again soon.'));
    show('note', e.message, h('ul', {}, e.lines.map((l) => h('li', {}, l))), h('p', { class: 'help' }, 'Did you add the files just now? GitHub can need up to 5 minutes. Try again soon.'));
  }
});

$('#own-link').value = new URLSearchParams(location.hash.slice(1)).get('t') || '';
drawAll();
linkChanged();
