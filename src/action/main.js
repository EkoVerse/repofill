import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  ANSWERS_MARK, CONFIG_NAMES, RepofillError, WELCOME_MARK, WELCOME_TITLE, builtinValues, checkTemplate, isWorkflow,
  makePlan, pack, parseConfig, readAnswers, resolveAnswers,
} from '../core/index.js';
import { SITE_URL } from '../site-url.js';
import { applyPlan, commit, git, listFiles } from './git.js';
import { createGitHub } from './github.js';
import * as say from './messages.js';

const BOT = 'github-actions[bot]';
const exists = (p) => fs.access(p).then(() => true, () => false);

/**
 * The whole action. Everything from outside comes in through the arguments,
 * so the tests can run it against a pretend GitHub.
 * Returns { status, exitCode }.
 */
export async function run({ env, fetch = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, now = new Date() }) {
  const cwd = env.GITHUB_WORKSPACE || process.cwd();
  const slug = env.GITHUB_REPOSITORY || '';
  const [owner, repo] = slug.split('/');
  const server = env.GITHUB_SERVER_URL || 'https://github.com';
  const siteUrl = (env['INPUT_SITE-URL'] || SITE_URL).replace(/\/+$/, '');
  const waitSeconds = Number(env['INPUT_WAIT-SECONDS'] || 40);
  const event = JSON.parse(await fs.readFile(env.GITHUB_EVENT_PATH, 'utf8').catch(() => '{}'));
  const eventName = env.GITHUB_EVENT_NAME;
  const end = async (status, message, exitCode = 0) => {
    if (message) log(message);
    if (env.GITHUB_OUTPUT) await fs.appendFile(env.GITHUB_OUTPUT, `status=${status}\n`);
    if (env.GITHUB_STEP_SUMMARY && message) await fs.appendFile(env.GITHUB_STEP_SUMMARY, `${message.replace(/^::\w+[^:]*::/gm, '')}\n`);
    return { status, exitCode };
  };
  const fail = (status, problems) => end(status, problems.map((p) => `::error::${escapeCommand(p)}`).join('\n'), 1);

  const token = env.INPUT_TOKEN || env.GITHUB_TOKEN;
  if (!token) return fail('error', ['Repofill has no token. Remove the "token" setting from the workflow file to use the normal one.']);
  if (!(await exists(path.join(cwd, '.git')))) {
    return fail('error', ['The project files are not here. Add this step above Repofill in the workflow file: "- uses: actions/checkout@v7"']);
  }
  let configPath = null;
  for (const name of CONFIG_NAMES) if (await exists(path.join(cwd, name))) { configPath = name; break; }
  if (!configPath) return end('nothing-to-do', 'There is no .repofill.yml file, so this project is already set up. Nothing to do.');

  const github = createGitHub({ token, repo: slug, apiUrl: env.GITHUB_API_URL || 'https://api.github.com', fetch, sleep });
  const info = await github.repo();
  const branch = info.default_branch;
  if (eventName === 'push' && env.GITHUB_REF && env.GITHUB_REF !== `refs/heads/${branch}`) {
    return end('nothing-to-do', 'This is not the main branch. Nothing to do.');
  }
  if (info.fork) return end('nothing-to-do', 'This is a fork of a template, not a new project. Nothing to do.');

  const configText = await fs.readFile(path.join(cwd, configPath), 'utf8');
  let config = null;
  let configError = null;
  try {
    config = parseConfig(configText);
  } catch (e) {
    if (!(e instanceof RepofillError)) throw e;
    configError = e;
  }
  // Even when the settings are broken we need to know whose template this is.
  const templateSlug = config?.template || /^template:\s*["']?([\w.-]+\/[\w.-]+)/m.exec(configText)?.[1] || info.template_repository?.full_name || '';
  const isTemplate = info.is_template || templateSlug.toLowerCase() === slug.toLowerCase();
  const builtins = builtinValues({ owner, repo, now, server });

  // ---- Inside the template itself: only check it ----
  if (isTemplate) {
    if (eventName === 'issues') return end('nothing-to-do', 'This is the template itself. Nothing to do.');
    if (configError) {
      return fail('template-invalid', configError.problems.map((p) => `${configPath}: ${p}`));
    }
    try {
      const sample = Object.fromEntries(config.questions.map((q) => [q.id, q.default || (q.type === 'choice' ? q.options[0] : q.type === 'yesno' ? 'no' : `sample ${q.id.replace(/_/g, ' ')}`)]));
      const { values } = resolveAnswers(config, sample, builtins);
      const { plan, notes } = await checkTemplate({ files: await listFiles(cwd), config, values, remove: [configPath, ownWorkflow(env)] });
      for (const n of notes) log(`::warning::${escapeCommand(n)}`);
      return end('template-ok', `✅ This template works with Repofill. ${plan.stats.filled} files will be filled in and ${plan.stats.renamed} renamed.${notes.length ? ` Notes: ${notes.length}.` : ''}`);
    } catch (e) {
      if (!(e instanceof RepofillError)) throw e;
      return fail('template-invalid', e.problems);
    }
  }

  // ---- A new project ----
  if (eventName !== 'issues') {
    if (configError) {
      await postWelcomeOnce(github, log, `${WELCOME_MARK}\n${say.failed({ problems: configError.problems, kind: 'config', template: templateSlug })}`);
      return fail('config-invalid', configError.problems);
    }
    // People who start on the website send their answers within seconds. Give them time first.
    const stop = Date.now() + waitSeconds * 1000;
    for (let i = 0; ; i++) {
      const open = await github.openIssues().catch((e) => {
        if (e.status === 410 || e.status === 404) return null;
        throw e;
      });
      if (open === null) return fail('no-issues', ['Issues are turned off in this project, so Repofill cannot ask its questions. Turn on Settings → General → Features → Issues, then open the Actions tab and run Repofill again.']);
      if (open.some((x) => x.body?.includes(ANSWERS_MARK) && x.user?.login !== BOT)) {
        return end('answers-received', 'The answers are here. Another run is filling in the project.');
      }
      if (open.some((x) => x.body?.includes(WELCOME_MARK) && x.user?.login === BOT)) return end('waiting', 'Waiting for the answers. See the Issues tab.');
      if (Date.now() >= stop || i * 5 >= waitSeconds) break;
      await sleep(5000);
    }
    const formUrl = `${siteUrl}/#repo=${slug}&c=${await pack(configText)}`;
    try {
      await github.createIssue(WELCOME_TITLE, say.welcome({ config, builtins, formUrl: formUrl.length < 8000 ? formUrl : `${siteUrl}/#repo=${slug}&t=${templateSlug}` }));
    } catch (e) {
      if (e.status === 403) return fail('no-permission', [plain(say.NO_WRITE)]);
      throw e;
    }
    return end('waiting', 'A message with the form is waiting in the Issues tab.');
  }

  // ---- Somebody opened or edited an issue ----
  const issue = event.issue;
  if (!issue || issue.pull_request || issue.state === 'closed' || !issue.body?.includes(ANSWERS_MARK)) {
    return end('nothing-to-do', 'This issue has no Repofill answers. Nothing to do.');
  }
  if (event.action === 'edited' && !event.changes?.body) return end('nothing-to-do', 'Only the title changed. Nothing to do.');
  const sender = event.sender?.login;
  if (sender === BOT) return end('nothing-to-do', 'Waiting for a person to answer.');
  if (sender?.toLowerCase() !== owner.toLowerCase() && !(await github.canWrite(sender))) {
    return end('not-allowed', 'These answers came from somebody who cannot change this project, so they were ignored.');
  }

  const tell = async (problems, kind) => {
    await github.comment(issue.number, say.failed({ problems, kind, template: templateSlug })).catch((e) => log(`Could not write a comment: ${e.message}`));
    return fail(`${kind}-invalid`, problems.map(plain));
  };
  if (configError) return tell(configError.problems, 'config');

  try {
    const { values, warnings } = resolveAnswers(config, readAnswers(issue.body), builtins);
    const result = await fillAndPush({ cwd, config, configPath, values, branch, env, log, sleep });
    if (result.already) return end('nothing-to-do', 'The project was already set up by another run.');
    const all = [...warnings, ...result.plan.warnings];
    await github.comment(issue.number, say.done({ plan: result.plan, warnings: all, leftover: result.leftover, server, repo: slug, branch }));
    await github.closeIssue(issue.number);
    const others = (await github.openIssues()).filter((x) => x.number !== issue.number && x.user?.login === BOT && x.body?.includes(WELCOME_MARK));
    for (const o of others) await github.closeIssue(o.number);
    return end('done', `✅ Done. ${result.plan.stats.filled} files filled in, ${result.plan.stats.renamed} renamed.`);
  } catch (e) {
    if (e instanceof RepofillError) return tell(e.problems, e.kind);
    await github.comment(issue.number, say.failed({ problems: ['Repofill had an unexpected problem.', `\`${String(e.message).slice(0, 300).replace(/`/g, "'")}\``], kind: 'general' })).catch(() => {});
    throw e;
  }
}

async function postWelcomeOnce(github, log, body) {
  try {
    const open = await github.openIssues();
    if (!open.some((x) => x.body?.includes(WELCOME_MARK) && x.user?.login === BOT)) await github.createIssue('Repofill could not start', body);
  } catch (e) {
    log(`Could not open an issue: ${e.message}`);
  }
}

/** Fill, save and push. If somebody else pushed in between, start again from the new files. */
async function fillAndPush({ cwd, config, configPath, values, branch, env, log, sleep }) {
  const own = ownWorkflow(env);
  let keepWorkflow = false;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const files = await listFiles(cwd);
    const names = new Set(files.map((f) => f.path));
    if (!names.has(configPath)) return { already: true };
    const setup = own && names.has(own) ? [own] : [];
    const plan = await makePlan({ files, config, values, remove: [configPath, ...(keepWorkflow ? [] : setup)] });
    const touched = await applyPlan(cwd, plan);
    await commit(cwd, touched, 'Set up project with Repofill');
    const push = await git(cwd, ['push', 'origin', `HEAD:refs/heads/${branch}`], { allowFail: true });
    if (push.ok) return { plan, leftover: keepWorkflow ? setup : [] };
    log(push.err);
    if (/workflow/i.test(push.err) && /permission|refusing/i.test(push.err) && !keepWorkflow) keepWorkflow = true;
    else if (/GH006|GH013|protected branch|rule violations/i.test(push.err)) throw new RepofillError(say.PROTECTED, 'general');
    else if (/403|denied|not granted/i.test(push.err)) throw new RepofillError(say.NO_WRITE, 'general');
    else await sleep(1500 * attempt);
    const got = await git(cwd, ['fetch', '--depth=1', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { allowFail: true });
    if (!got.ok) log(got.err);
    await git(cwd, ['reset', '-q', '--hard', `refs/remotes/origin/${branch}`]);
  }
  throw new Error('The files could not be saved after 4 tries.');
}

/** "me/app/.github/workflows/repofill.yml@refs/heads/main" -> ".github/workflows/repofill.yml" */
function ownWorkflow(env) {
  const m = /^[^/]+\/[^/]+\/(.+)@/.exec(env.GITHUB_WORKFLOW_REF || '');
  return m && isWorkflow(m[1]) ? m[1] : '.github/workflows/repofill.yml';
}

const plain = (s) => s.replace(/\*\*/g, '');
const escapeCommand = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
