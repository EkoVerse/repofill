import { parse } from 'yaml';
// Puts an answer safely inside a file. A description like: The "best" app & more
// must not break package.json, an HTML page or a Python string.

const BY_EXT = {
  json: 'json', jsonc: 'json', json5: 'json', webmanifest: 'json', ipynb: 'json', 'code-workspace': 'json', arb: 'json',
  html: 'html', htm: 'html', xhtml: 'html', xml: 'xml', svg: 'xml', plist: 'xml', csproj: 'xml', props: 'xml', xaml: 'xml', vue: 'html', svelte: 'html', astro: 'html',
  yml: 'yaml', yaml: 'yaml', cff: 'yaml',
  md: 'markdown', mdx: 'markdown', markdown: 'markdown',
  toml: 'toml', py: 'py', pyi: 'py', rb: 'py', r: 'py',
  sh: 'sh', bash: 'sh', zsh: 'sh', env: 'sh', example: 'sh',
  php: 'php',
};
for (const e of ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'java', 'kt', 'kts', 'gradle', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'swift', 'scala', 'dart', 'css', 'scss', 'less']) BY_EXT[e] = 'js';

export function languageOf(path) {
  const name = path.split('/').pop().toLowerCase();
  if (name === 'dockerfile' || name.startsWith('.env')) return 'sh';
  if (/^\.(prettierrc|eslintrc|babelrc)$/.test(name)) return 'json';
  const dot = name.lastIndexOf('.');
  return dot < 0 ? 'plain' : BY_EXT[name.slice(dot + 1)] || 'plain';
}

const json = (v) => JSON.stringify(v).slice(1, -1);
const html = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const oneLine = (v) => v.replace(/\s*\r?\n\s*/g, ' ');
const COMMENT = { js: ['//'], php: ['//', '#'], py: ['#'], sh: ['#'], yaml: ['#'], toml: ['#'] };

export function escapeFor(value, { lang, force, text, start, end }) {
  if (force === 'raw') return value;
  if (force === 'json') return json(value);
  if (force === 'html') return html(value);
  if (lang === 'plain') return value;
  if (lang === 'json') return json(value);
  if (lang === 'xml') return html(value);
  if (lang === 'html') {
    if (!insideTag(text, start, 'script') && !insideTag(text, start, 'style')) return html(value);
    // "</script>" inside a script would end it early.
    return inCode(value, 'js', text, start, end).replace(/<\/(?=script|style)/gi, '<\\/');
  }
  if (lang === 'markdown') {
    if (!inFrontMatter(text, start)) return value;
    return inCode(value, 'yaml', text, start, end);
  }
  return inCode(value, lang, text, start, end);
}

function inCode(value, lang, text, start, end) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const before = text.slice(lineStart, start);
  const { quote, comment } = scan(before, lang);
  if (comment) return oneLine(value);
  if (quote === '"') {
    if (lang === 'sh') return oneLine(value).replace(/[\\"$`]/g, '\\$&');
    const out = json(value);
    return lang === 'php' ? out.replace(/\$/g, '\\$') : out;
  }
  if (quote === "'") {
    if (lang === 'yaml') return oneLine(value).replace(/'/g, "''");
    if (lang === 'sh') return value.replace(/'/g, `'\\''`);
    if (lang === 'toml') return oneLine(value).replace(/'/g, '’'); // TOML has no way to write ' here
    return value.replace(/[\\']/g, '\\$&').replace(/\r?\n/g, '\\n');
  }
  if (quote === '`') return value.replace(/[\\`]/g, '\\$&').replace(/\$\{/g, '\\${');
  if (lang === 'yaml') return yamlPlain(value, before, text, end);
  return value;
}

/** Reads the line up to the answer and says which quote (if any) is open. */
function scan(before, lang) {
  let quote = null;
  const marks = COMMENT[lang] || [];
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    if (quote) {
      if (c === '\\' && !(quote === "'" && ['yaml', 'sh', 'toml'].includes(lang))) i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || (c === '`' && lang === 'js')) {
      // An apostrophe in the middle of a plain YAML word is not a quote.
      if (lang === 'yaml' && /[^\s[{,:(-]/.test(before[i - 1] || ' ')) continue;
      quote = c;
    } else {
      const mark = marks.find((m) => before.startsWith(m, i));
      if (mark && !(mark === '#' && /\S/.test(before[i - 1] || ' ')) && !(mark === '//' && before[i - 1] === ':')) return { quote: null, comment: true };
    }
  }
  // " * text" lines inside /** */ comments
  if (lang === 'js' && !quote && /^\s*(\/\*\*?|\*)\s/.test(before)) return { quote: null, comment: true };
  return { quote, comment: false };
}

/** key: {{ x }} with no quotes. Add quotes only when the answer needs them. */
function yamlPlain(value, before, text, end) {
  const nl = text.indexOf('\n', end);
  const after = text.slice(end, nl < 0 ? text.length : nl);
  const alone = /^\s*(?:- +)*(?:[^\s:#][^:#]*:\s+)?$/.test(before) && /^\s*(#.*)?$/.test(after);
  if (!alone) return oneLine(value);
  try {
    const v = parse(value);
    if (v === value || ((typeof v === 'number' || typeof v === 'boolean') && !/[\n#]/.test(value))) return value;
  } catch { /* needs quotes */ }
  return JSON.stringify(value);
}

function insideTag(text, at, tag) {
  const t = text.slice(0, at).toLowerCase();
  return t.lastIndexOf(`<${tag}`) > t.lastIndexOf(`</${tag}`);
}
function inFrontMatter(text, at) {
  const m = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/.exec(text);
  return Boolean(m && at < m[0].length);
}
