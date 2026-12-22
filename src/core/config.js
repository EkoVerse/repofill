import { parseDocument, LineCounter, isMap, isPair } from 'yaml';
import { RepofillError } from './errors.js';
import { closest } from './text.js';
import { cleanPath } from './glob.js';
import { findPlaceholders } from './render.js';

export const CONFIG_NAMES = ['.repofill.yml', '.repofill.yaml', '.github/repofill.yml'];
export const BUILTINS = ['repo_name', 'repo_owner', 'repo_url', 'year', 'date'];
export const TYPES = ['text', 'long', 'choice', 'yesno'];
const MAX_QUESTIONS = 30;

const TOP_KEYS = ['template', 'title', 'description', 'questions', 'replace', 'rename', 'delete', 'ignore', 'brackets'];
const QUESTION_KEYS = ['id', 'label', 'help', 'type', 'options', 'default', 'required'];

/**
 * Read and check a .repofill.yml file.
 * Throws a RepofillError that lists every problem at once.
 */
export function parseConfig(text) {
  const problems = [];
  const lines = new LineCounter();
  // "failsafe" keeps every value as the text the author typed (1.10 stays "1.10", yes stays "yes").
  const doc = parseDocument(text, { schema: 'failsafe', lineCounter: lines, prettyErrors: false, logLevel: 'error' });
  if (doc.errors.length) {
    throw new RepofillError(
      doc.errors.slice(0, 5).map((e) => {
        const { line } = lines.linePos(e.pos[0]);
        return `Line ${line}: this is not valid YAML. ${explainYaml(e)}`;
      }),
      'config',
    );
  }
  const root = doc.contents;
  if (!root || !isMap(root)) {
    throw new RepofillError('The file is empty or is not a list of settings. It needs at least a "questions:" section.', 'config');
  }

  const lineOf = (path) => {
    for (let p = path; p.length; p = p.slice(0, -1)) {
      const node = doc.getIn(p, true);
      const parent = p.length > 1 ? doc.getIn(p.slice(0, -1), true) : root;
      if (isMap(parent)) {
        const pair = parent.items.find((i) => isPair(i) && String(i.key?.value ?? i.key) === String(p.at(-1)));
        if (pair?.key?.range) return lines.linePos(pair.key.range[0]).line;
      }
      if (node?.range) return lines.linePos(node.range[0]).line;
    }
    return 1;
  };
  const bad = (path, message) => problems.push(`Line ${lineOf(path)}: ${message}`);
  const data = doc.toJS({ maxAliasCount: 50 });

  const checkKeys = (obj, allowed, path, where) => {
    for (const key of Object.keys(obj)) {
      if (!allowed.includes(key)) {
        const hint = closest(key, allowed);
        bad([...path, key], `"${key}" is not a setting ${where}.${hint ? ` Did you mean "${hint}"?` : ` Allowed: ${allowed.join(', ')}.`}`);
      }
    }
  };
  const str = (v) => (typeof v === 'string' ? v : v == null ? '' : null);

  checkKeys(data, TOP_KEYS, [], 'Repofill knows');

  // brackets
  let brackets = ['{{', '}}'];
  if (data.brackets !== undefined) {
    const b = data.brackets;
    if (!Array.isArray(b) || b.length !== 2 || b.some((x) => typeof x !== 'string' || x.trim().length < 2)) {
      bad(['brackets'], '"brackets" must be two short texts of 2 or more characters, like ["[[", "]]"].');
    } else brackets = b.map((x) => x.trim());
  }

  // questions
  const questions = [];
  const ids = new Set();
  if (!Array.isArray(data.questions) || !data.questions.length) {
    bad(['questions'], '"questions" must be a list with at least one question.');
  } else {
    if (data.questions.length > MAX_QUESTIONS) bad(['questions'], `There are ${data.questions.length} questions. The most allowed is ${MAX_QUESTIONS}.`);
    data.questions.forEach((q, i) => {
      const path = ['questions', i];
      if (typeof q === 'string') q = { id: q };
      if (!q || typeof q !== 'object' || Array.isArray(q)) return bad(path, `Question ${i + 1} is not written correctly. It should start with "- id: something".`);
      checkKeys(q, QUESTION_KEYS, path, 'for a question');
      const id = str(q.id);
      if (!id) return bad(path, `Question ${i + 1} has no "id".`);
      if (!/^[a-z][a-z0-9_]*$/.test(id)) return bad([...path, 'id'], `The id "${id}" can only use small letters, numbers and _ and must start with a letter. Example: project_name.`);
      if (BUILTINS.includes(id)) return bad([...path, 'id'], `The id "${id}" is already filled in by Repofill, so you don't need to ask for it. Pick another id or remove this question.`);
      if (ids.has(id)) return bad([...path, 'id'], `The id "${id}" is used twice. Each question needs its own id.`);
      ids.add(id);

      let options;
      if (q.options !== undefined) {
        if (!Array.isArray(q.options) || !q.options.length || q.options.some((o) => typeof o !== 'string' || !o.trim())) {
          bad([...path, 'options'], `"options" for "${id}" must be a list of texts.`);
        } else options = q.options.map((o) => o.trim());
      }
      const type = str(q.type) || (options ? 'choice' : 'text');
      if (!TYPES.includes(type)) {
        const hint = closest(type, TYPES);
        return bad([...path, 'type'], `"${type}" is not a question type.${hint ? ` Did you mean "${hint}"?` : ''} Allowed: ${TYPES.join(', ')}.`);
      }
      if (type === 'choice' && !options && q.options === undefined) bad(path, `Question "${id}" is a choice, so it needs a list of "options".`);
      if (type !== 'choice' && options) bad([...path, 'options'], `Question "${id}" has "options" but its type is "${type}". Use type: choice.`);

      let def = str(q.default);
      if (def === null) {
        bad([...path, 'default'], `The default for "${id}" must be plain text. If it contains {{ }}, put "quotes" around it.`);
        def = '';
      }
      if (type === 'yesno') {
        const yn = def === '' ? 'no' : toYesNo(def);
        if (!yn) bad([...path, 'default'], `The default for "${id}" must be yes or no.`);
        def = yn || 'no';
      }
      if (type === 'choice' && options) {
        if (def === '') def = options[0];
        const match = options.find((o) => o.toLowerCase() === def.toLowerCase());
        if (!match) bad([...path, 'default'], `The default "${def}" for "${id}" is not one of its options.`);
        else def = match;
      }
      let required = true;
      if (q.required !== undefined) {
        const yn = toYesNo(q.required);
        if (!yn) bad([...path, 'required'], `"required" for "${id}" must be true or false.`);
        required = yn !== 'no';
      }
      const label = str(q.label) || nice(id);
      questions.push({ id, label, help: str(q.help) || '', type, options, default: def, required });
    });
  }

  const known = [...ids, ...BUILTINS];
  const checkText = (text, path, what) => {
    for (const p of findPlaceholders(text, brackets)) {
      if (!known.includes(p.id)) {
        const hint = closest(p.id, known);
        bad(path, `${what} uses "${p.id}", but there is no question with that id.${hint ? ` Did you mean "${hint}"?` : ''}`);
      }
      for (const f of p.badFilters) bad(path, `${what} uses "${f.name}", which is not a filter.${f.hint ? ` Did you mean "${f.hint}"?` : ''}`);
    }
  };
  questions.forEach((q, i) => {
    checkText(q.default, ['questions', i, 'default'], `The default for "${q.id}"`);
    for (const p of findPlaceholders(q.default, brackets)) {
      if (questions.findIndex((x) => x.id === p.id) >= i) {
        bad(['questions', i, 'default'], `The default for "${q.id}" uses "${p.id}", which is asked later. Move "${p.id}" above "${q.id}".`);
      }
    }
  });

  const when = (raw, path) => {
    if (raw === undefined) return null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      bad(path, '"when" must look like this: when: { license: MIT }');
      return null;
    }
    const out = {};
    for (const [id, want] of Object.entries(raw)) {
      const q = questions.find((x) => x.id === id);
      if (!q) {
        const hint = closest(id, [...ids]);
        bad(path, `"when" uses "${id}", but there is no question with that id.${hint ? ` Did you mean "${hint}"?` : ''}`);
        continue;
      }
      const list = (Array.isArray(want) ? want : [want]).map((v) => String(v ?? ''));
      out[id] = list.map((v) => {
        if (q.type === 'yesno') {
          const yn = toYesNo(v);
          if (!yn) bad(path, `"when" for "${id}" must be yes or no.`);
          return yn || v;
        }
        if (q.type === 'choice' && q.options && !q.options.some((o) => o.toLowerCase() === v.toLowerCase())) {
          bad(path, `"when" checks for "${v}", but that is not an option of "${id}".`);
        }
        return v;
      });
    }
    return out;
  };

  const list = (key) => {
    const v = data[key];
    if (v === undefined || v === '') return [];
    if (Array.isArray(v)) return v;
    bad([key], `"${key}" must be a list. Start each line with a dash (-).`);
    return [];
  };
  const safe = (p, path, what) => {
    const c = cleanPath(p);
    if (!c || c.startsWith('/') || /^[A-Za-z]:/.test(c) || c.split('/').some((s) => s === '..' || s.toLowerCase() === '.git')) {
      bad(path, `${what} "${p}" is not allowed. Use a path inside the project, like src/my_app.`);
      return null;
    }
    return c;
  };

  // replace: ordinary words in the template that should be swapped
  const replace = [];
  list('replace').forEach((r, i) => {
    const path = ['replace', i];
    if (!r || typeof r !== 'object' || Array.isArray(r) || !str(r.find) || typeof r.with !== 'string') {
      return bad(path, `Item ${i + 1} in "replace" needs "find" and "with". If "with" contains {{ }}, put "quotes" around it.`);
    }
    checkKeys(r, ['find', 'with'], path, 'in "replace"');
    if (r.find.trim().length < 3) return bad(path, `"${r.find}" is too short to find safely. Use a word of 3 or more letters.`);
    if (replace.some((x) => x.find === r.find)) return bad(path, `"${r.find}" is in "replace" twice.`);
    checkText(r.with, path, `"with" for "${r.find}"`);
    replace.push({ find: r.find, with: r.with });
  });

  const rename = [];
  list('rename').forEach((r, i) => {
    const path = ['rename', i];
    if (!r || typeof r !== 'object' || Array.isArray(r) || !str(r.from) || !str(r.to)) {
      return bad(path, `Item ${i + 1} in "rename" needs "from" and "to". If "to" contains {{ }}, put "quotes" around it.`);
    }
    checkKeys(r, ['from', 'to', 'when'], path, 'in "rename"');
    const from = safe(r.from, path, 'The path');
    const to = safe(r.to, path, 'The path');
    if (!from || !to) return;
    if (/[*?]/.test(from)) return bad(path, `"from" must be one exact file or folder, without * or ?.`);
    if (isWorkflow(from) || isWorkflow(to) || from === '.github') return bad(path, 'Files in .github/workflows cannot be renamed. GitHub does not let Actions change them.');
    checkText(to, path, `"to" for "${from}"`);
    const w = when(r.when, [...path, 'when']);
    if (!r.when && rename.some((x) => x.from === from && !x.when)) return bad(path, `"${from}" is in "rename" twice.`);
    rename.push({ from, to, when: w });
  });

  const del = [];
  list('delete').forEach((r, i) => {
    const path = ['delete', i];
    const item = typeof r === 'string' ? { path: r } : r;
    if (!item || typeof item !== 'object' || Array.isArray(item) || !str(item.path)) return bad(path, `Item ${i + 1} in "delete" needs a path.`);
    checkKeys(item, ['path', 'when'], path, 'in "delete"');
    const p = safe(item.path, path, 'The path');
    if (!p) return;
    if (/^[*/]+$/.test(p)) return bad(path, `"${item.path}" would delete the whole project.`);
    del.push({ path: p, when: when(item.when, [...path, 'when']) });
  });

  const ignore = [];
  list('ignore').forEach((r, i) => {
    const p = typeof r === 'string' && r ? safe(r, ['ignore', i], 'The path') : bad(['ignore', i], 'Each line in "ignore" must be a path.');
    if (p) ignore.push(p);
  });

  let template = str(data.template) || '';
  if (template) {
    const t = parseRepoLink(template);
    if (!t) bad(['template'], `"template" must be your template's name, like my-name/my-template.`);
    else template = `${t.owner}/${t.repo}`;
  }

  if (problems.length) throw new RepofillError(problems, 'config');
  return { template, title: str(data.title) || '', description: str(data.description) || '', questions, replace, rename, delete: del, ignore, brackets };
}

export const isWorkflow = (p) => /^\.github\/workflows(\/|$)/i.test(p);

export function toYesNo(v) {
  const s = String(v).trim().toLowerCase();
  if (['yes', 'true', 'y', 'on', '1'].includes(s)) return 'yes';
  if (['no', 'false', 'n', 'off', '0'].includes(s)) return 'no';
  return null;
}

const nice = (id) => {
  const s = id.replace(/_/g, ' ');
  return s[0].toUpperCase() + s.slice(1);
};

/** Accepts "owner/repo", a github.com link, or a git address. */
export function parseRepoLink(input) {
  const s = String(input).trim().replace(/^git@github\.com:/i, '').replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').split(/[?#]/)[0];
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/.*)?$/.exec(s);
  return m && !/^\.+$/.test(m[2]) ? { owner: m[1], repo: m[2] } : null;
}

function explainYaml(e) {
  const m = e.message;
  if (/tab/i.test(m)) return 'Use spaces, not tabs, at the start of lines.';
  if (/quote/i.test(m)) return 'A "quote" was opened but not closed.';
  if (/Map keys must be unique/i.test(m)) return 'The same setting is written twice.';
  if (/indent|column/i.test(m)) return 'The spaces at the start of this line do not match the lines around it.';
  if (/Nested mappings|implicit|flow|Unexpected/i.test(m)) return 'If the text contains : or {{ }}, put "quotes" around all of it.';
  return m.split('\n')[0];
}
