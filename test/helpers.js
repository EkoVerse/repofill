import { parseConfig, resolveAnswers, builtinValues, makePlan } from '../src/core/index.js';

export const NOW = new Date('2026-12-22T10:00:00Z');
export const builtins = builtinValues({ owner: 'aman', repo: 'my-new-app', now: NOW });

export const file = (path, content, extra = {}) => {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return { path, kind: 'file', size: bytes.length, read: async () => bytes, ...extra };
};

/** Fill a pretend project. Returns { path: text } plus the plan. */
export async function fill(yaml, files, answers = {}) {
  const config = parseConfig(yaml);
  const { values } = resolveAnswers(config, answers, builtins);
  const list = Object.entries(files).map(([p, c]) => file(p, c));
  const plan = await makePlan({ files: list, config, values });
  const out = { ...files };
  for (const p of plan.removed) delete out[p];
  for (const c of plan.changes) delete out[c.from];
  for (const c of plan.changes) out[c.to] = c.content ?? files[c.from];
  return { out, plan, values };
}

export const Q = 'questions:\n  - id: project_name\n  - id: author\n    default: Aman\n  - id: description\n    type: long\n    required: false\n';
