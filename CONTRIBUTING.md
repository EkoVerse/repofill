# Helping with Repofill

Thank you! Bug reports, ideas and small fixes are all welcome.

**Found a problem?** [Open an issue](https://github.com/EkoVerse/repofill/issues/new/choose) with a link to the template and what you saw. For security problems, see [SECURITY.md](SECURITY.md).

## Change the code

You need Node.js 20 or newer.

```
npm install
npm run check
```

`npm run check` builds everything and runs all tests. For the website tests, run `npx playwright install chromium` once first.

| Folder | What is inside |
| --- | --- |
| `src/core` | Reads the settings, fills in text, plans renames. Used by both the Action and the website |
| `src/action` | The GitHub Action |
| `src/site`, `site/public` | The website |
| `examples` | The three example templates |
| `test` | All tests |

A few rules that keep Repofill simple and safe:

- Every fix comes with a test.
- Commit the rebuilt `dist/` folder, because GitHub runs that file.
- Plan first, write later. If anything is wrong, no file may change.
- Messages are for people who do not write code. Say what to do next.
- Never run code from a template.
