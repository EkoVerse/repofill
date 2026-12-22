import { applyFilter, closest, escapeRegExp, ESCAPE_FILTERS, FILTERS } from './text.js';
import { escapeFor, languageOf } from './escape.js';

const cache = new Map();
function placeholderSource([open, close]) {
  // An id, then optional "| filter" parts. "${{ }}" belongs to GitHub, so it is skipped.
  const guard = open === '{{' ? '(?<!\\$)' : '';
  return `${guard}${escapeRegExp(open)}[ \\t]*([A-Za-z_][A-Za-z0-9_]*)[ \\t]*((?:\\|[ \\t]*[A-Za-z_]+[ \\t]*)*)${escapeRegExp(close)}`;
}
const filterList = (raw) => raw.split('|').map((f) => f.trim()).filter(Boolean);

/** Every placeholder-shaped piece of text, known or not. */
export function findPlaceholders(text, brackets = ['{{', '}}']) {
  const key = brackets.join(' ');
  if (!cache.has(key)) cache.set(key, placeholderSource(brackets));
  return [...String(text).matchAll(new RegExp(cache.get(key), 'g'))].map((m) => {
    const filters = filterList(m[2]);
    return {
      id: m[1],
      filters,
      badFilters: filters.filter((f) => !FILTERS.includes(f)).map((name) => ({ name, hint: closest(name, FILTERS) })),
      index: m.index,
      raw: m[0],
    };
  });
}

const valueOf = (id, filters, values) =>
  filters.reduce((v, f) => applyFilter(f, v, values.repo_name), values[id]);

/** Fill placeholders with no escaping. For defaults, messages and file names. */
export function renderPlain(text, values, brackets) {
  let out = '';
  let last = 0;
  for (const p of findPlaceholders(text, brackets)) {
    if (!(p.id in values)) continue;
    out += text.slice(last, p.index) + valueOf(p.id, p.filters, values);
    last = p.index + p.raw.length;
  }
  return out + text.slice(last);
}

/**
 * Builds a function that fills one file's text.
 * Placeholders and "replace" words are handled in ONE pass, so an answer
 * that itself contains {{ something }} is never filled again.
 */
export function createRenderer(config, values) {
  const words = [...(config.replace || [])].sort((a, b) => b.find.length - a.find.length);
  const edge = '[\\p{L}\\p{N}]';
  const parts = [placeholderSource(config.brackets)];
  if (words.length) {
    parts.push(`(${words.map((w) => {
      const pre = /^[\p{L}\p{N}]/u.test(w.find) ? `(?<!${edge})` : '';
      const post = /[\p{L}\p{N}]$/u.test(w.find) ? `(?!${edge})` : '';
      return `${pre}${escapeRegExpU(w.find)}${post}`;
    }).join('|')})`);
  }
  const re = new RegExp(parts.join('|'), 'gu');
  const byWord = new Map(words.map((w) => [w.find, w.with]));

  return function render(text, path) {
    const lang = languageOf(path);
    const problems = [];
    let count = 0;
    const out = text.replace(re, (match, id, rawFilters, word, ...rest) => {
      const offset = rest.find((x) => typeof x === 'number') ?? word;
      let value;
      let filters = [];
      if (id !== undefined) {
        if (!Object.hasOwn(values, id)) return match; // not ours, leave it alone
        filters = filterList(rawFilters || '');
        const wrong = filters.find((f) => !FILTERS.includes(f));
        if (wrong) {
          const hint = closest(wrong, FILTERS);
          problems.push(`${path}: "${match}" uses "${wrong}", which is not a filter.${hint ? ` Did you mean "${hint}"?` : ''}`);
          return match;
        }
        value = valueOf(id, filters, values);
      } else {
        const w = byWord.get(match);
        value = renderPlain(w, values, config.brackets);
        filters = findPlaceholders(w, config.brackets).flatMap((p) => p.filters);
      }
      count++;
      const force = ESCAPE_FILTERS.find((f) => filters.includes(f));
      return escapeFor(value, { lang, force, text, start: offset, end: offset + match.length });
    });
    return { text: out, count, problems };
  };
}

// With the "u" flag only real syntax characters may be escaped.
const escapeRegExpU = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

const START = 'repofill:remove-start';
const END = 'repofill:remove-end';

/** Removes the lines between "repofill:remove-start" and "repofill:remove-end". */
export function removeBlocks(text, path) {
  if (!text.includes(START) && !text.includes(END)) return { text, removed: 0 };
  const lines = text.split(/(?<=\n)/);
  const keep = [];
  let open = 0;
  let removed = 0;
  let error = null;
  lines.forEach((line, i) => {
    const s = line.includes(START);
    const e = line.includes(END);
    if (s && open) error ??= `${path}, line ${i + 1}: "${START}" appears again before the first one was closed.`;
    if (e && !open && !s) error ??= `${path}, line ${i + 1}: "${END}" has no "${START}" above it.`;
    if (s) open = i + 1;
    if (!open) keep.push(line);
    if (e) {
      open = 0;
      removed++;
    }
  });
  if (open) error ??= `${path}, line ${open}: "${START}" is never closed. Add a line with "${END}".`;
  if (error) return { text, removed: 0, error };
  // Avoid a double gap where the block was.
  return { text: keep.join('').replace(/^(\uFEFF?)(\r?\n)+/, '$1'), removed };
}
