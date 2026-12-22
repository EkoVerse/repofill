# Security

Please report security problems privately: open the **Security** tab of this repository and press **Report a vulnerability**. Do not open a public issue.

## How Repofill stays safe

- The website has no sign-in, no server and no tracking. Answers go from the browser straight to GitHub.
- The Action uses the short-lived token GitHub makes for each run. It needs `contents: write` and `issues: write` in that one project only.
- Answers are accepted only from people who can already change the project.
- Answers are never run as commands. They are escaped to fit each file type.
- Files can never be moved outside the project or into `.git`.
- Templates cannot run scripts through Repofill.
