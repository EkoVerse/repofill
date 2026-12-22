// Puts the GitHub account name everywhere it is needed: node scripts/set-owner.js my-name
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const owner = process.argv[2];
if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(owner || '')) throw new Error('Give a GitHub account name.');
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter((f) => /\.(js|md|html|yml)$/.test(f) && !f.startsWith('dist/') && f !== 'scripts/set-owner.js');
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  const next = text.replaceAll('OWNER/repofill', `${owner}/repofill`);
  if (next !== text) writeFileSync(f, next);
}
