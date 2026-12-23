import { CONFIG_NAMES, RepofillError, parseConfig } from '../core/index.js';

export class Problem extends Error {
  constructor(title, lines = [], kind = '') {
    super(title);
    this.kind = kind;
    this.lines = lines;
  }
}

/** Reads the settings of a public template straight from GitHub. */
export async function loadTemplate({ owner, repo }) {
  for (const name of CONFIG_NAMES) {
    let res;
    try {
      res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${name}`);
    } catch {
      throw new Problem('GitHub could not be reached.', ['Check your internet connection and try again.']);
    }
    if (res.ok) return { text: await res.text(), name };
    if (res.status !== 404) throw new Problem(`GitHub answered with error ${res.status}.`, ['Wait a minute and try again.']);
  }
  const info = await repoInfo({ owner, repo });
  if (info === null) {
    throw new Problem(`${owner}/${repo} was not found.`, ['Check the link for typing mistakes.', 'If the template is private, press "Use this template" on GitHub instead. A message with the form will appear in your new project.']);
  }
  if (info?.is_template) {
    throw new Problem(`${repo} is a template, but it isn’t set up for Repofill.`, ['Its owner has to add two small files first. Until then, the form can’t open.'], 'not-set-up');
  }
  if (info) {
    throw new Problem(`${repo} is a normal project, not a template.`, ['Repofill only makes new projects from templates. It can’t change a project that already exists, and nothing was changed.'], 'not-set-up');
  }
  throw new Problem(`${repo} isn’t set up for Repofill.`, ['Repofill only makes new projects from templates that were set up for it. It can’t change a project that already exists.'], 'not-set-up');
}

/** Public details of a repository. null = not found, undefined = could not check. */
export async function repoInfo({ owner, repo }) {
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`);
    if (res.status === 404) return null;
    return res.ok ? await res.json() : undefined;
  } catch {
    return undefined;
  }
}

export function readConfig(text, slug) {
  try {
    return parseConfig(text);
  } catch (e) {
    if (!(e instanceof RepofillError)) throw e;
    throw new Problem(`The settings file in ${slug} has a mistake.`, [...e.problems, 'Please tell the person who made this template.']);
  }
}
