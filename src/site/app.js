import {
  MAX_URL, RepofillError, builtinValues, issueBody, newIssueUrl, newRepoUrl, parseConfig, parseRepoLink,
  renderPlain, resolveAnswers, unpack, createRenderer,
} from '../core/index.js';
import { $, h, out, store } from './dom.js';
import { Problem, loadTemplate, readConfig, repoInfo } from './load.js';

const home = $('#home');
const work = $('#work');
const HOME_TITLE = document.title;

// ---------- Front page ----------
$('#open-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#template-link');
  const t = parseRepoLink(input.value);
  const error = $('#template-error');
  if (!t) {
    error.textContent = input.value.trim() ? 'This is not a GitHub link. It should look like github.com/name/template.' : 'Paste the link of a template first.';
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  error.textContent = '';
  input.removeAttribute('aria-invalid');
  location.hash = `t=${t.owner}/${t.repo}`;
});

// The demo runs the same code that fills real projects.
const demo = $('#demo-name');
const demoConfig = parseConfig('questions:\n  - id: project_name\n  - id: author\n');
const sheets = [...document.querySelectorAll('[data-sheet]')].map((el) => ({ el, path: el.dataset.sheet, text: el.textContent }));
function drawDemo() {
  const name = demo.value.trim() || 'Your project';
  const values = { ...builtinValues({ owner: 'asha', repo: 'demo' }), project_name: name, author: 'Asha' };
  const render = createRenderer(demoConfig, values);
  for (const s of sheets) {
    // Show filled words in blue ink: fill each placeholder on its own.
    const parts = s.text.split(/(\{\{[^}]+\}\})/);
    let before = '';
    s.el.replaceChildren(...parts.map((p) => {
      const full = render(before + p, s.path).text;
      const prefix = render(before, s.path).text;
      before += p;
      const text = full.slice(prefix.length);
      return p.startsWith('{{') ? h('mark', {}, text) : text;
    }));
  }
}
demo.addEventListener('input', drawDemo);
drawDemo();

// ---------- Form page ----------
let run = 0;
async function route() {
  const id = ++run;
  const q = new URLSearchParams(location.hash.slice(1));
  const isForm = q.has('t') || q.has('repo');
  home.hidden = isForm;
  work.hidden = !isForm;
  if (!isForm) {
    document.title = HOME_TITLE;
    if (location.hash === '#try') $('#try').scrollIntoView(); // it was hidden when the browser tried
    return;
  }
  scrollTo(0, 0);
  work.replaceChildren(h('p', { class: 'loading', role: 'status' }, 'Opening the form…'));
  try {
    const repo = q.has('repo') ? parseRepoLink(q.get('repo')) : null;
    if (q.has('repo') && !repo) throw new Problem('This link is broken.', ['Go back to your project on GitHub and press the link again.']);
    let text;
    let template = parseRepoLink(q.get('t') || '');
    if (q.has('c')) {
      try {
        text = await unpack(q.get('c'));
      } catch {
        throw new Problem('This link is broken.', ['Part of it may be missing. Go back to your project on GitHub and press the link again.']);
      }
    } else {
      if (!template) throw new Problem('This link is broken.', ['It should end with the name of a template, like name/template.']);
      ({ text } = await loadTemplate(template));
    }
    const config = readConfig(text, template ? `${template.owner}/${template.repo}` : 'this template');
    if (id !== run) return;
    showForm({ config, template, repo });
  } catch (e) {
    if (id !== run) return;
    if (!(e instanceof Problem)) console.error(e);
    showProblem(e instanceof Problem ? e : new Problem('Something went wrong on this page.', ['Reload the page and try again.']), q.get('t'));
  }
}

function showProblem(p, slug) {
  document.title = 'Repofill';
  const lines = p.lines.length > 1 ? h('ul', {}, p.lines.map((l) => h('li', {}, l))) : h('p', {}, p.lines);
  const box = h('section', { class: 'problem', tabindex: '-1' }, h('h1', {}, p.message), lines,
    p.kind === 'not-set-up'
      ? [h('h2', {}, 'Try one of these instead'), $('#try .tries').cloneNode(true),
        h('p', { class: 'help' }, 'Is this yours, and do other people copy it? ', h('a', { href: `make.html#t=${slug}` }, 'Set it up as a template'), '.')]
      : h('p', {}, h('a', { class: 'button', href: '#try' }, 'Pick a free template')));
  work.replaceChildren(box);
  box.focus();
}

function showForm({ config, template, repo }) {
  const title = config.title || (template ? template.repo : repo.repo);
  document.title = `${title} | Repofill`;
  const fields = new Map();
  const edited = new Set();
  const target = { owner: repo?.owner || store.get('repofill-owner'), name: repo?.repo || '' };

  const current = () => {
    const values = builtinValues({ owner: target.owner || 'your-name', repo: target.name || 'my-project' });
    for (const q of config.questions) {
      const f = fields.get(q.id);
      if (!edited.has(q.id)) f.set(renderPlain(q.default, values, config.brackets));
      values[q.id] = f.get();
    }
    return values;
  };

  const field = (id, label, help, control, optional) => {
    const err = h('p', { class: 'error', id: `${id}-error` });
    const row = h('div', { class: 'field' },
      h('label', { for: id }, label, optional && h('span', { class: 'optional' }, ' (optional)')),
      help && h('p', { class: 'help', id: `${id}-help` }, help), control, err);
    const input = control.matches('input,select,textarea') ? control : $('input', control);
    input.setAttribute('aria-describedby', [help && `${id}-help`, `${id}-error`].filter(Boolean).join(' '));
    return {
      row, input,
      fail(msg) {
        err.textContent = msg || '';
        if (msg) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      },
    };
  };

  // Where the project will live
  let owner;
  let name;
  let isPrivate;
  let where = null;
  if (!repo) {
    owner = field('gh-owner', 'Your GitHub username', 'The project will be made in this account. A company name works too.', h('input', { id: 'gh-owner', value: target.owner, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: 39 }));
    name = field('gh-name', 'Short name for the project', 'Used in the web address. Letters, numbers and dashes.', h('input', { id: 'gh-name', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off', maxlength: 100 }));
    isPrivate = h('input', { type: 'checkbox', id: 'gh-private' });
    owner.input.addEventListener('input', () => { target.owner = owner.input.value.trim().replace(/^@/, ''); current(); });
    name.input.addEventListener('input', () => { target.name = repoName(name.input.value); current(); });
    where = h('fieldset', {}, h('legend', {}, 'Where should it go?'), owner.row, name.row,
      h('div', { class: 'field' }, h('label', { class: 'check' }, isPrivate, ' Keep it private, only I can see it')));
  }

  const questions = config.questions.map((q) => {
    const id = `q-${q.id}`;
    let control;
    let get;
    let set;
    if (q.type === 'choice') {
      control = h('select', { id }, q.options.map((o) => h('option', { value: o }, o)));
    } else if (q.type === 'yesno') {
      control = h('select', { id }, h('option', { value: 'yes' }, 'Yes'), h('option', { value: 'no' }, 'No'));
    } else if (q.type === 'long') {
      control = h('textarea', { id, rows: 4, maxlength: 4000 });
    } else control = h('input', { id, maxlength: 300, autocomplete: 'off' });
    get = () => control.value;
    set = (v) => { if (control.value !== v) control.value = v; };
    control.addEventListener('input', () => {
      edited.add(q.id);
      current();
    });
    control.addEventListener('blur', () => { // an emptied answer gets its suggestion back
      if (!control.value.trim() && q.default) { edited.delete(q.id); current(); }
    });
    const f = field(id, q.label, q.help, control, !q.required);
    fields.set(q.id, { ...f, get, set });
    return f.row;
  });

  const submit = h('button', { class: 'button', type: 'submit' }, 'Continue');
  const summary = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { class: 'sheet form', novalidate: true, onsubmit: onSubmit },
    where, h('fieldset', {}, h('legend', {}, repo ? 'Your answers' : 'About the project'), questions), summary, submit);
  const next = h('section', { class: 'next', hidden: true, tabindex: '-1' });

  work.replaceChildren(
    h('div', { class: 'form-head' },
      h('h1', {}, title),
      config.description && h('p', { class: 'lead' }, config.description),
      h('p', {}, repo ? 'For your project ' : 'Template: ', out(`https://github.com/${repo ? `${repo.owner}/${repo.repo}` : `${template.owner}/${template.repo}`}`, repo ? `${repo.owner}/${repo.repo}` : `${template.owner}/${template.repo}`))),
    form, next);
  current();
  (owner && !target.owner ? owner : name || [...fields.values()][0]).input.focus({ preventScroll: true });

  // GitHub ignores the template when its author forgot one setting. Say so early.
  if (template && !repo) {
    repoInfo(template).then((info) => {
      if (info && info.is_template === false && form.isConnected) {
        form.before(h('p', { class: 'note', role: 'status' }, 'The owner of this template has not turned on "Template repository" in its GitHub settings, so making a project from it will not work yet.'));
      }
    });
  }

  form.addEventListener('input', () => { next.hidden = true; });

  function onSubmit(e) {
    e.preventDefault();
    const bad = [];
    const mark = (f, msg) => { f.fail(msg); if (msg) bad.push(f); };
    if (!repo) {
      mark(owner, /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(target.owner) ? '' : target.owner ? 'A GitHub username has only letters, numbers and dashes.' : 'Type your GitHub username.');
      mark(name, target.name && !/^\.+$/.test(target.name) ? '' : 'Give your project a short name.');
      if (target.name) name.input.value = target.name;
    }
    const raw = {};
    for (const q of config.questions) raw[q.id] = fields.get(q.id).get();
    for (const q of config.questions) {
      let msg = '';
      try {
        resolveAnswers({ ...config, questions: [q] }, { [q.id]: raw[q.id] }, { ...current() });
      } catch (err) {
        if (!(err instanceof RepofillError)) throw err;
        msg = /is empty/.test(err.message) ? 'Please answer this question.' : err.problems[0].replace(/^".*?" \([\w]+\) /, 'This answer ').replace('This answer is "', 'You typed "');
      }
      mark(fields.get(q.id), msg);
    }
    summary.textContent = bad.length ? `${bad.length === 1 ? 'One answer needs' : `${bad.length} answers need`} fixing before you continue.` : '';
    if (bad.length) {
      next.hidden = true;
      bad[0].input.focus();
      return;
    }
    if (!repo) store.set('repofill-owner', target.owner);
    showNext(raw);
  }

  function showNext(raw) {
    const to = { owner: target.owner, repo: target.name };
    const issue = newIssueUrl({ ...to, body: issueBody(config, raw) });
    if (issue.length > MAX_URL) {
      summary.textContent = 'Your answers are too long to send in one go. Shorten the longest one. You can add more text on GitHub later.';
      next.hidden = true;
      return;
    }
    const full = `${to.owner}/${to.repo}`;
    const send = out(issue, 'Send my answers', 'button');
    const open = repo ? 'If your project is public, anybody can read your answers there.' : isPrivate.checked ? '' : 'Your project will be public, so anybody can read your answers there.';
    const last = h('p', {}, open ? `${open} ` : '', 'After about a minute, your finished project is at ', out(`https://github.com/${full}`, `github.com/${full}`), '.');
    if (repo) {
      next.replaceChildren(h('h2', {}, 'Last step'),
        h('p', {}, 'GitHub opens in a new tab with your answers already written. Press the green ', h('b', {}, 'Create'), ' button there. If GitHub mentions a "Potential duplicate", you can ignore it.'), send, last);
    } else {
      const about = config.questions.find((q) => ['description', 'tagline', 'about'].includes(q.id));
      const make = out(newRepoUrl({ template, name: to.repo, owner: to.owner, description: about ? raw[about.id].replace(/\s+/g, ' ') : '', isPrivate: isPrivate.checked }), 'Make the project', 'button');
      const second = h('li', { class: 'later' }, h('h3', {}, 'Send your answers'),
        h('p', {}, 'Come back to this tab after step 1. GitHub opens again with your answers already written. Press the green ', h('b', {}, 'Create'), ' button.'), send,
        h('p', { class: 'help' }, 'If GitHub shows "404", the project is not made yet, you are signed in to another account, or you changed its name. Fix the name in the form above and press Continue.'));
      make.addEventListener('click', () => second.classList.remove('later'));
      next.replaceChildren(h('h2', {}, 'Two clicks on GitHub'),
        h('ol', {}, h('li', {}, h('h3', {}, 'Make the project'),
          h('p', {}, 'GitHub opens in a new tab with everything filled in. Press the green ', h('b', {}, 'Create repository'), ' button at the bottom.'), make), second), last);
    }
    next.hidden = false;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
}

/** The same clean-up GitHub does: "My App!" -> "My-App". */
const repoName = (v) => v.trim().replace(/['’]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);

addEventListener('hashchange', route);
route();
