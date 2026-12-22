// Small text helpers: word splitting, filters and "did you mean".
const SPECIAL = { ß: 'ss', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', ł: 'l', Ł: 'L', þ: 'th', ı: 'i' };

/** "Aman's coolApp 2" -> ["amans", "cool", "App", "2"], ASCII only. */
export function words(value) {
  return String(value)
    .replace(/[ßæÆœŒøØđĐłŁþı]/g, (c) => SPECIAL[c])
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]/g, '')
    .replace(/['`]/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

const cap = (w) => w[0].toUpperCase() + w.slice(1).toLowerCase();
const noLeadingDigit = (s) => (/^\d/.test(s) ? `_${s}` : s);

// Filters that must give a safe computer name. If nothing usable is left
// (for example the name is fully in Hindi), the repository name is used.
const NAME_FILTERS = {
  slug: (w) => w.map((x) => x.toLowerCase()).join('-'),
  snake: (w) => noLeadingDigit(w.map((x) => x.toLowerCase()).join('_')),
  constant: (w) => noLeadingDigit(w.map((x) => x.toUpperCase()).join('_')),
  pascal: (w) => noLeadingDigit(w.map(cap).join('')),
  camel: (w) => noLeadingDigit(w.map((x, i) => (i ? cap(x) : x.toLowerCase())).join('')),
};

const TEXT_FILTERS = {
  upper: (s) => s.toUpperCase(),
  lower: (s) => s.toLowerCase(),
  title: (s) => s.replace(/[-_\s]+/g, ' ').trim().replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()),
};

// These only control how special characters are escaped (see escape.js).
export const ESCAPE_FILTERS = ['raw', 'json', 'html'];
export const FILTERS = [...Object.keys(NAME_FILTERS), ...Object.keys(TEXT_FILTERS), ...ESCAPE_FILTERS];

export function applyFilter(name, value, fallback = '') {
  if (NAME_FILTERS[name]) {
    let list = words(value);
    if (!list.length) list = words(fallback);
    return list.length ? NAME_FILTERS[name](list) : '';
  }
  if (TEXT_FILTERS[name]) return TEXT_FILTERS[name](value);
  return value;
}

/** How many typing mistakes apart two words are. Swapped letters count as one. */
export function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Closest word from the list, or null when nothing is close. */
export function closest(word, list) {
  let best = null;
  let score = 3;
  for (const item of list) {
    const d = distance(word.toLowerCase(), item.toLowerCase());
    if (d < score && d < Math.max(item.length, word.length) / 2) {
      best = item;
      score = d;
    }
  }
  return best;
}

export const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
