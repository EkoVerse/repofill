import { WELCOME_MARK, answersBlock, issueBody, newIssueUrl, renderPlain } from '../core/index.js';

const list = (items, max = 20) => {
  const shown = items.slice(0, max).map((i) => `- ${i}`);
  if (items.length > max) shown.push(`- …and ${items.length - max} more`);
  return shown.join('\n');
};
const code = (s) => {
  const ticks = '`'.repeat(Math.max(0, ...(s.match(/`+/g) || []).map((t) => t.length)) + 1);
  return ticks.length > 1 ? `${ticks} ${s} ${ticks}` : `\`${s}\``;
};

export const defaultsOf = (config, builtins) => {
  const values = { ...builtins };
  const raw = {};
  for (const q of config.questions) raw[q.id] = values[q.id] = renderPlain(q.default, values, config.brackets);
  return raw;
};

export function welcome({ config, builtins, formUrl }) {
  return `${WELCOME_MARK}
## 👋 One step left

This project was made from a template. Answer ${config.questions.length === 1 ? 'one short question' : `${config.questions.length} short questions`} and Repofill will put your answers in every file.

### ➡️ [Open the form](${formUrl})

<details>
<summary>The form does not open? Answer here instead</summary>

1. Press the **⋯** button at the top right of this message and choose **Edit**.
2. Type your answers between the quotes below.
3. Press **Save** (or **Update comment**). Repofill starts by itself.

${config.questions.map((q) => `- **${q.id}**: ${q.label}${q.type === 'choice' ? ` (${q.options.join(' / ')})` : q.type === 'yesno' ? ' (yes / no)' : ''}${q.required ? '' : ' (you can leave this empty)'}`).join('\n')}

${answersBlock(config, defaultsOf(config, builtins))}

</details>
`;
}

export function done({ plan, warnings, leftover, server, repo, branch }) {
  const { stats, changes } = plan;
  const renamed = changes.filter((c) => c.from !== c.to);
  const parts = [`## ✅ Your project is ready\n\nRepofill filled in **${stats.filled}** ${stats.filled === 1 ? 'file' : 'files'}${stats.renamed ? ` and renamed **${stats.renamed}**` : ''}. [Open your project](${server}/${repo})`];
  if (renamed.length) parts.push(`<details><summary>What was renamed</summary>\n\n${list(renamed.map((c) => `${code(c.from)} → ${code(c.to)}`))}\n\n</details>`);
  const todo = [...warnings];
  if (leftover.length) {
    parts.push(`### One small thing left for you\n\nGitHub did not let me remove the setup file. Please [open this page](${server}/${repo}/delete/${branch}/${leftover[0]}) and press **Commit changes**. It does nothing any more, so this is only to keep things tidy.`);
  }
  if (todo.length) parts.push(`### Please check\n\n${list(todo)}`);
  return parts.join('\n\n');
}

export function failed({ problems, kind, template }) {
  const intro = {
    answers: 'Some answers need fixing:',
    config: "This is not your fault. The template's settings file has a mistake:",
    template: 'The files could not be filled in because:',
  }[kind] || 'Something went wrong:';
  const fix = {
    answers: '**What to do:** press **⋯** at the top right of your first message above, choose **Edit**, fix the answers and save. Repofill will try again by itself.',
    config: `**What to do:** please tell the person who made the template${template ? ` ([${template}](https://github.com/${template}/issues))` : ''}. You can copy the list above.`,
    template: `**What to do:** if a file name looks wrong, edit your answers above and save, and Repofill will try again. If not, please tell the person who made the template${template ? ` ([${template}](https://github.com/${template}/issues))` : ''}.`,
  }[kind] || '**What to do:** edit your first message above and save it to try again.';
  return `## ⚠️ Not finished yet\n\nNothing in your project was changed.\n\n${intro}\n\n${list(problems)}\n\n${fix}`;
}

export const NO_WRITE = `GitHub did not allow Repofill to save the files. To fix it: open **Settings → Actions → General**, scroll to **Workflow permissions**, choose **Read and write permissions** and press **Save**. Then edit your first message above and save it to try again. If this project belongs to a company, an owner may need to do this.`;
export const PROTECTED = 'This branch has protection rules, so Repofill could not save the files. Turn the rule off for a moment (**Settings → Rules** or **Settings → Branches**), then edit your first message above and save it to try again.';
export { issueBody, newIssueUrl };
