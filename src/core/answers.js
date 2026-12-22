import { parse, stringify } from 'yaml';
import { RepofillError } from './errors.js';
import { renderPlain } from './render.js';
import { closest } from './text.js';
import { toYesNo } from './config.js';

const MAX = { text: 300, long: 4000 };

/** Values that are always available without asking. */
export function builtinValues({ owner, repo, now = new Date(), server = 'https://github.com' }) {
  const date = now.toISOString().slice(0, 10);
  return { repo_name: repo, repo_owner: owner, repo_url: `${server}/${owner}/${repo}`, year: date.slice(0, 4), date };
}

/**
 * Turn raw answers into final values for every question.
 * Empty answers use the default. Problems are listed together.
 */
export function resolveAnswers(config, raw, builtins) {
  const values = { ...builtins };
  const problems = [];
  const warnings = [];
  const ids = config.questions.map((q) => q.id);
  for (const key of Object.keys(raw || {})) {
    if (!ids.includes(key)) {
      const hint = closest(key, ids);
      warnings.push(`The answer "${key}" was ignored because the template does not ask for it.${hint ? ` Did you mean "${hint}"?` : ''}`);
    }
  }
  for (const q of config.questions) {
    let v = Object.hasOwn(raw || {}, q.id) ? raw[q.id] : '';
    v = v == null ? '' : typeof v === 'object' ? null : String(v);
    if (v === null) {
      problems.push(`"${q.label}" (${q.id}) must be plain text.`);
      v = '';
    }
    // Remove invisible control characters, keep tabs and new lines.
    v = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '').trim();
    if (q.type !== 'long') v = v.replace(/\s*\n\s*/g, ' ');
    if (!v) v = renderPlain(q.default, values, config.brackets).trim();
    if (!v && q.required) problems.push(`"${q.label}" (${q.id}) is empty. Please give an answer.`);
    if (v && q.type === 'choice') {
      const match = q.options.find((o) => o.toLowerCase() === v.toLowerCase());
      if (!match) problems.push(`"${q.label}" (${q.id}) is "${v}", but it must be one of: ${q.options.join(', ')}.`);
      else v = match;
    }
    if (q.type === 'yesno') {
      const yn = toYesNo(v || 'no');
      if (!yn) problems.push(`"${q.label}" (${q.id}) must be yes or no.`);
      else v = yn;
    }
    const max = MAX[q.type];
    if (max && v.length > max) problems.push(`"${q.label}" (${q.id}) is ${v.length} characters long. The most allowed is ${max}.`);
    values[q.id] = v;
  }
  if (problems.length) throw new RepofillError(problems, 'answers');
  return { values, warnings };
}

// ---- Answers travel inside a GitHub issue ----

export const ANSWERS_MARK = '<!-- repofill:answers -->';
export const WELCOME_MARK = '<!-- repofill:welcome -->';
export const ISSUE_TITLE = 'My answers for Repofill';
export const WELCOME_TITLE = '👋 One step left: open the form'; // different, so GitHub does not call the answers a duplicate

/** The code block that holds the answers. */
export function answersBlock(config, raw) {
  const lines = config.questions.map((q) => {
    const v = raw[q.id] ?? '';
    const s = stringify({ [q.id]: String(v) }, { defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN', lineWidth: 0, doubleQuotedAsJSON: true }).trimEnd();
    return s;
  });
  const body = lines.join('\n');
  const longest = Math.max(2, ...(body.match(/`+/g) || []).map((t) => t.length));
  const fence = '`'.repeat(longest + 1);
  return `${ANSWERS_MARK}\n${fence}yaml\n${body}\n${fence}`;
}

export function issueBody(config, raw) {
  return `These are my answers. Repofill will read them and set up this project.\n\n${answersBlock(config, raw)}\n\nRepofill starts when you press the green Create button.\n`;
}

/** Returns the raw answers from an issue, or null when the issue is not ours. */
export function readAnswers(body) {
  const text = String(body || '').replace(/\r\n/g, '\n');
  const at = text.indexOf(ANSWERS_MARK);
  if (at < 0) return null;
  const m = /(`{3,})[^\n]*\n([\s\S]*?)\n?\1`*(?=\n|$)/.exec(text.slice(at + ANSWERS_MARK.length));
  if (!m) throw new RepofillError('The box with your answers is missing or broken. Keep the ``` lines above and below the answers.', 'answers');
  let data;
  try {
    data = parse(m[2], { schema: 'failsafe', prettyErrors: false, logLevel: 'error' });
  } catch (e) {
    const line = e.pos ? m[2].slice(0, e.pos[0]).split('\n').length : 1;
    throw new RepofillError(`Line ${line} of your answers could not be read. Each line should look like this: project_name: "My project". If your answer contains a " put a \\ before it.`, 'answers');
  }
  if (data == null || data === '') return {};
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw new RepofillError('Your answers could not be read. Each line should look like this: project_name: "My project"', 'answers');
  }
  return data;
}

// ---- Links ----

export const MAX_URL = 7500; // GitHub refuses links longer than about 8,000 characters

export function newRepoUrl({ template, name, description = '', owner = '', isPrivate = false }) {
  const { owner: tOwner, repo: tRepo } = template;
  const q = new URLSearchParams({ template_owner: tOwner, template_name: tRepo, name, visibility: isPrivate ? 'private' : 'public' });
  if (owner) q.set('owner', owner);
  if (description) q.set('description', description.slice(0, 340));
  return `https://github.com/new?${q}`;
}

export function newIssueUrl({ owner, repo, body }) {
  return `https://github.com/${owner}/${repo}/issues/new?${new URLSearchParams({ title: ISSUE_TITLE, body })}`;
}

export const newFileUrl = ({ owner, repo, branch = 'HEAD', path, content }) =>
  `https://github.com/${owner}/${repo}/new/${branch}?${new URLSearchParams({ filename: path, value: content })}`;
