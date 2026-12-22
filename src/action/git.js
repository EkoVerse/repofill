import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const BOT = { name: 'github-actions[bot]', email: '41898282+github-actions[bot]@users.noreply.github.com' };

/** Runs git without a shell, so file names and answers can never become commands. */
export function git(cwd, args, { input, allowFail = false } = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C' };
    const child = execFile('git', args, { cwd, env, maxBuffer: 512 * 1024 * 1024, encoding: 'buffer' }, (error, stdout, stderr) => {
      const res = { ok: !error, out: stdout.toString('utf8'), err: stderr.toString('utf8') };
      if (error && !allowFail) reject(new Error(`git ${args[0]} failed: ${res.err.trim() || error.message}`));
      else resolve(res);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

/** Every file that git tracks, in the shape makePlan() expects. */
export async function listFiles(cwd) {
  const { out } = await git(cwd, ['ls-files', '-s', '-z']);
  const files = [];
  for (const row of out.split('\0')) {
    if (!row) continue;
    const tab = row.indexOf('\t');
    const mode = row.slice(0, 6);
    const p = row.slice(tab + 1);
    const full = path.join(cwd, p);
    if (mode === '160000') continue; // a submodule is another project
    const kind = mode === '120000' ? 'link' : 'file';
    const stat = await fs.lstat(full);
    files.push({ path: p, kind, size: stat.size, read: () => fs.readFile(full) });
  }
  return files;
}

/** Writes the plan to disk. Moves go through a temporary folder so swaps are safe. */
export async function applyPlan(cwd, plan) {
  const tmp = path.join(cwd, '.git', 'repofill-tmp');
  await fs.rm(tmp, { recursive: true, force: true });
  await fs.mkdir(tmp, { recursive: true });
  const at = (p) => path.join(cwd, ...p.split('/'));
  const moves = plan.changes.filter((c) => c.from !== c.to);
  for (const p of plan.removed) await fs.rm(at(p), { force: true });
  for (const [i, c] of moves.entries()) await fs.rename(at(c.from), path.join(tmp, String(i)));
  for (const p of [...plan.removed, ...moves.map((c) => c.from)]) await removeEmptyParents(cwd, p);
  for (const [i, c] of moves.entries()) {
    await fs.mkdir(path.dirname(at(c.to)), { recursive: true });
    await fs.rename(path.join(tmp, String(i)), at(c.to));
  }
  for (const c of plan.changes) if (c.content !== undefined) await fs.writeFile(at(c.to), c.content); // keeps the "can run" flag
  await fs.rm(tmp, { recursive: true, force: true });
  return [...new Set([...plan.removed, ...plan.changes.flatMap((c) => [c.from, c.to])])];
}

async function removeEmptyParents(cwd, p) {
  const parts = p.split('/').slice(0, -1);
  while (parts.length) {
    try {
      await fs.rmdir(path.join(cwd, ...parts));
    } catch {
      return;
    }
    parts.pop();
  }
}

export async function commit(cwd, touched, message) {
  // -f: a renamed file must be saved even if .gitignore matches its new name.
  await git(cwd, ['add', '-A', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: touched.join('\0') });
  const clean = await git(cwd, ['diff', '--cached', '--quiet'], { allowFail: true });
  if (clean.ok) return false;
  await git(cwd, ['-c', `user.name=${BOT.name}`, '-c', `user.email=${BOT.email}`, '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', message]);
  return true;
}
