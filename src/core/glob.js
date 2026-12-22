import { escapeRegExp } from './text.js';

/** Clean a path from the config: "./src/" -> "src". */
export const cleanPath = (p) => String(p).trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/{2,}/g, '/').replace(/\/+$/, '');

/**
 * Turn a pattern into a test function.
 * "docs" matches docs and everything in it. "*" stays inside one folder,
 * "**" crosses folders. A pattern with no slash and a star ("*.png") matches anywhere.
 */
export function matcher(pattern) {
  let p = cleanPath(pattern);
  if (/[*?]/.test(p) && !p.includes('/')) p = `**/${p}`;
  let out = '';
  for (let i = 0; i < p.length; i++) {
    if (p.startsWith('**/', i)) {
      out += '(?:[^/]+/)*';
      i += 2;
    } else if (p.startsWith('**', i)) {
      out += '.*';
      i += 1;
    } else if (p[i] === '*') out += '[^/]*';
    else if (p[i] === '?') out += '[^/]';
    else out += escapeRegExp(p[i]);
  }
  const re = new RegExp(`^${out}(?:/.*)?$`, 'u');
  return (path) => re.test(path);
}
