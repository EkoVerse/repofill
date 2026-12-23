<img src="site/public/icon.svg" alt="" width="64">

# Repofill

**Copy a template on GitHub and get your own name and details in every file. No command line.**

It makes new projects from templates. It does not change a project you already have.

[Website](https://ekoverse.github.io/repofill) · [Set up your template](https://ekoverse.github.io/repofill/make.html) · [All settings](docs/config.md)

![Typing a project name fills in the README, package.json and folder names](docs/images/demo.gif)

## The problem

When you press **Use this template** on GitHub, you get a copy of the files, but GitHub never asks for your project's name. You have to find every `your-name-here` yourself, rename folders and rewrite the README.

Repofill asks a few questions in a simple form and does all of that for you.

## Try it

| Template | |
| --- | --- |
| [Simple website](https://github.com/EkoVerse/repofill-example-website) | [![Make my project](site/public/button.svg)](https://ekoverse.github.io/repofill/#t=EkoVerse/repofill-example-website) |
| [Python script](https://github.com/EkoVerse/repofill-example-python) | [![Make my project](site/public/button.svg)](https://ekoverse.github.io/repofill/#t=EkoVerse/repofill-example-python) |
| [Node project](https://github.com/EkoVerse/repofill-example-node) | [![Make my project](site/public/button.svg)](https://ekoverse.github.io/repofill/#t=EkoVerse/repofill-example-node) |

## Quick start for template authors

The [set-up page](https://ekoverse.github.io/repofill/make.html) does steps 1 and 2 with buttons. Type your project's name as it is written today, and it swaps that name in every copy.

**1. Add `.repofill.yml` to your template**

```yaml
template: your-name/your-template
questions:
  - id: project_name
    label: What is your project called?
  - id: author
    label: Your name
rename:
  - from: src/my_app
    to: "src/{{ project_name | snake }}"
```

Then write `{{ project_name }}` and `{{ author }}` in your files.

**2. Add `.github/workflows/repofill.yml`**

```yaml
name: Repofill
on:
  push:
  issues:
    types: [opened, edited]
  workflow_dispatch:
permissions:
  contents: write # save the filled-in files
  issues: write # write the message with the form
jobs:
  fill:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: EkoVerse/repofill@v1
```

**3. Tick "Template repository"** in your repository's **Settings**, and share your link: `https://ekoverse.github.io/repofill/#t=your-name/your-template`

## What happens for your users

1. They fill in the form on the website, and press two green buttons on GitHub.
2. Or they press **Use this template** as always, and find a message with the form in the **Issues** tab.
3. About a minute later every file is filled in, folders are renamed, and the setup files are gone.

If an answer is missing or wrong, nothing is changed and a message explains what to fix.

## How it compares

| | Repofill | GitHub alone | Cookiecutter | Copier |
| --- | --- | --- | --- | --- |
| Install something first | **No** | No | Yes, with Python | Yes, with Python and Git |
| Where you answer | **A web form** | Nowhere | Command line | Command line |
| Fills in files and names | **Yes** | No | Yes | Yes |
| Works with "Use this template" | **Yes** | Yes | Not by itself | Not by itself |
| Updates old projects later | No | No | No | **Yes** |
| Loops and logic inside files | No | No | **Yes** | **Yes** |

If you need the last two, use Copier. It is great.

## Permissions

- **The website:** none. It has no sign-in and no server that stores answers.
- **The Action:** it can save files and write issues, only in the new project, only while it runs. It cannot see anything else in the account.
- Only people who can already change the project can send answers.

More in [SECURITY.md](SECURITY.md).

## FAQ

**Is it free?** Yes. GitHub Actions are free for public projects. Private projects use one or two minutes of the free monthly allowance.

**Can I see the answers later?** They stay in a closed issue. In a public project, anybody can read it.

**Will quotes or symbols break my files?** No. Answers are made safe for JSON, YAML, HTML, Python, JavaScript and [more](docs/config.md#quotes-and-symbols).

**My template already uses `{{ }}`.** Unknown placeholders are left alone. You can also [pick other brackets](docs/config.md#brackets).

**What can it not do?** GitHub does not let Actions change files in `.github/workflows`, so placeholders there must be fixed by hand. Repofill lists them for you.

**Does it work on private templates?** Yes, with GitHub's **Use this template** button. The Action must be allowed in your organization.

## Help out

See [CONTRIBUTING.md](CONTRIBUTING.md). Stars help other people find it.

## License

[MIT](LICENSE). Made by **Aman Choudhary** / [**Ekoverse**](https://ekoverse.in), a video editing brand from Jaipur, India.
