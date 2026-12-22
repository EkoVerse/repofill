import { RepofillError } from './errors.js';
import { createRenderer, findPlaceholders, removeBlocks } from './render.js';
import { applyFilter, closest } from './text.js';
import { matcher } from './glob.js';
import { BUILTINS, isWorkflow } from './config.js';

export const MAX_TEXT_BYTES = 10 * 1024 * 1024;

/** Text or not? Anything that is not clean UTF-8 is treated as binary and left alone. */
export function decodeText(bytes) {
  if (bytes.subarray(0, 8000).includes(0)) return null;
  try {
    // ignoreBOM keeps the BOM in the text, so it is written back unchanged.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
/** An answer made safe for use as part of a file name. */
export function pathSafe(value) {
  let s = value.replace(/[/\\:*?"<>|\u0000-\u001F]+/g, '-').replace(/\s+/g, ' ').replace(/^[\s.-]+|[\s.-]+$/g, '');
  if (RESERVED.test(s)) s = `_${s}`;
  return s;
}

const matches = (when, values) =>
  !when || Object.entries(when).every(([id, list]) => list.some((v) => v.toLowerCase() === String(values[id]).toLowerCase()));

/**
 * Work out every change WITHOUT touching any file.
 * If anything is wrong it throws, so a project is never left half filled.
 *
 * files: [{ path, kind: 'file' | 'link', size, read(): Promise<Uint8Array> }]
 */
export async function makePlan({ files, config, values, remove = [] }) {
  const problems = [];
  const warnings = [];
  const render = createRenderer(config, values);
  const ignored = config.ignore.map(matcher);
  const deletes = config.delete.filter((d) => matches(d.when, values)).map((d) => ({ ...d, test: matcher(d.path) }));
  const renames = config.rename.filter((r) => matches(r.when, values)).map((r) => ({ ...r, used: false })).sort((a, b) => b.from.length - a.from.length);
  const removeSet = new Set(remove);

  const fillPath = (path, original) => {
    const parts = path.split('/').map((part) => {
      let out = '';
      let last = 0;
      for (const p of findPlaceholders(part, config.brackets)) {
        if (!Object.hasOwn(values, p.id)) continue;
        if (p.badFilters.length) problems.push(`The name "${original}" uses "${p.badFilters[0].name}", which is not a filter.`);
        const v = p.filters.reduce((x, f) => applyFilter(f, x, values.repo_name), values[p.id]);
        out += part.slice(last, p.index) + pathSafe(v);
        last = p.index + p.raw.length;
      }
      return out + part.slice(last);
    });
    const done = parts.join('/');
    if (parts.some((s) => !s || s === '.' || s === '..' || s.toLowerCase() === '.git')) {
      problems.push(`"${original}" would get the name "${done}", which is not a valid file name. Check the answers used in it.`);
    } else if (parts.some((s) => new TextEncoder().encode(s).length > 240)) {
      problems.push(`"${original}" would get a name that is too long. Use a shorter answer.`);
    }
    return done;
  };

  const changes = []; // { from, to, content? }
  const removed = [];
  const taken = new Map();
  const stats = { checked: 0, filled: 0, places: 0, binary: 0 };

  for (const file of files) {
    const { path } = file;
    if (removeSet.has(path)) {
      removed.push(path);
      continue;
    }
    const isIgnored = ignored.some((t) => t(path));
    let target = path;
    if (!isIgnored && !isWorkflow(path)) {
      const rule = renames.find((r) => path === r.from || path.startsWith(`${r.from}/`));
      if (rule) {
        rule.used = true;
        target = rule.to + path.slice(rule.from.length);
      }
      target = fillPath(target, path);
    }
    const del = !isIgnored && deletes.find((d) => d.test(target));
    if (del) {
      del.used = true;
      removed.push(path);
      continue;
    }
    if (isWorkflow(target) && target !== path) {
      problems.push(`"${path}" would be moved into .github/workflows. GitHub does not let Actions do that.`);
    }
    const lower = target.toLowerCase();
    if (taken.has(lower)) problems.push(`Both "${taken.get(lower)}" and "${path}" would end up as "${target}". Two files cannot have the same name.`);
    taken.set(lower, path);

    let content;
    if (!isIgnored && file.kind === 'file') {
      stats.checked++;
      if (file.size > MAX_TEXT_BYTES) {
        warnings.push(`"${path}" is very big, so it was left as it is.`);
      } else {
        const text = decodeText(await file.read());
        if (text === null) stats.binary++;
        else {
          const block = removeBlocks(text, path);
          if (block.error) problems.push(block.error);
          const res = render(block.text, target);
          problems.push(...res.problems);
          if (res.text !== text) {
            if (isWorkflow(path)) {
              warnings.push(`"${path}" still has placeholders. GitHub does not let Actions change files in .github/workflows, so please edit this one by hand.`);
            } else {
              content = res.text;
              stats.filled++;
              stats.places += res.count;
            }
          }
        }
      }
    }
    if (content !== undefined || target !== path) changes.push({ from: path, to: target, content });
  }

  // A file cannot also be a folder: "app" and "app/main.py".
  const finals = new Set(taken.keys());
  for (const t of finals) {
    const parts = t.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (finals.has(dir)) {
        problems.push(`"${dir}" would be both a file and a folder.`);
        break;
      }
    }
  }
  for (const r of renames) if (!r.used) warnings.push(`"${r.from}" was not found, so it was not renamed.`);
  if (problems.length) throw new RepofillError([...new Set(problems)], 'template');
  return { changes, removed, warnings: [...new Set(warnings)], stats: { ...stats, renamed: changes.filter((c) => c.from !== c.to).length, removed: removed.length } };
}

/** For template authors: find mistakes before anybody uses the template. */
export async function checkTemplate({ files, config, values, remove = [] }) {
  const plan = await makePlan({ files, config, values, remove });
  const notes = [...plan.warnings];
  const known = [...config.questions.map((q) => q.id), ...BUILTINS];
  const used = new Set();
  const ignored = config.ignore.map(matcher);
  const see = (text, where) => {
    for (const p of findPlaceholders(text, config.brackets)) {
      if (known.includes(p.id)) used.add(p.id);
      else {
        const hint = closest(p.id, known);
        if (hint) notes.push(`${where}: "${p.raw}" does not match any question. Did you mean "${hint}"?`);
      }
    }
  };
  for (const c of [...config.replace.map((r) => r.with), ...config.rename.map((r) => r.to), ...config.questions.map((q) => q.default)]) see(c, 'Config');
  for (const list of [config.rename, config.delete]) for (const r of list) Object.keys(r.when || {}).forEach((k) => used.add(k));
  for (const f of files) {
    if (remove.includes(f.path) || ignored.some((t) => t(f.path))) continue;
    see(f.path, f.path);
    if (f.kind !== 'file' || f.size > MAX_TEXT_BYTES) continue;
    const text = decodeText(await f.read());
    if (text !== null) see(text, f.path);
  }
  for (const q of config.questions) if (!used.has(q.id)) notes.push(`The question "${q.id}" is asked but its answer is never used.`);
  return { plan, notes: [...new Set(notes)] };
}
