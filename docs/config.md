# All settings of `.repofill.yml`

Put this file in the main folder of your template. Prefer clicking? The [set-up page](https://ekoverse.github.io/repofill/make.html) writes it for you.

```yaml
template: your-name/your-template   # so Repofill knows which project is the template
title: Simple website               # shown above the form
description: One clean page.        # shown under the title

questions:
  - id: project_name
    label: What is your project called?
    help: You can change it later.
    default: "{{ repo_name | title }}"
  - id: about
    label: Tell people more
    type: long
    required: false
  - id: license
    label: Can other people use your code?
    options: [MIT, None]
  - id: docker
    label: Add a Dockerfile?
    type: yesno

replace:
  - find: my_app
    with: "{{ project_name | snake }}"

rename:
  - from: src/my_app
    to: "src/{{ project_name | snake }}"

delete:
  - docs/for-template-authors
  - path: Dockerfile
    when: { docker: no }

ignore:
  - vendor
  - "*.lock"
```

Only `questions` is needed. Everything else is optional.

> Put "quotes" around any value that contains `{{ }}`.

## questions

| Setting | Meaning |
| --- | --- |
| `id` | The placeholder name. Small letters, numbers and `_` |
| `label` | The question people see |
| `help` | A short extra line under the question |
| `type` | `text` (one line), `long` (many lines), `choice` or `yesno`. With `options`, it is `choice` by itself |
| `options` | The list for a choice |
| `default` | The suggested answer. It can use built-in values and earlier questions |
| `required` | `true` unless you write `false` |

You can ask up to 30 questions. Three or four is kinder.

## Placeholders

Write `{{ project_name }}` anywhere in a text file, or in a file or folder name.

**Built-in, no question needed:** `{{ repo_name }}`, `{{ repo_owner }}`, `{{ repo_url }}`, `{{ year }}`, `{{ date }}`

**Change the style** by adding a filter. For the answer `My Cool App`:

| Write | Get |
| --- | --- |
| `{{ project_name \| slug }}` | my-cool-app |
| `{{ project_name \| snake }}` | my_cool_app |
| `{{ project_name \| camel }}` | myCoolApp |
| `{{ project_name \| pascal }}` | MyCoolApp |
| `{{ project_name \| constant }}` | MY_COOL_APP |
| `{{ project_name \| upper }}` | MY COOL APP |
| `{{ project_name \| lower }}` | my cool app |
| `{{ project_name \| title }}` | My Cool App |

`slug`, `snake`, `camel`, `pascal` and `constant` use only English letters and numbers. If nothing is left (for example, the name is in Hindi), the repository name is used.

Anything Repofill does not know, like `{{ user.name }}` or `${{ github.actor }}`, stays as it is.

### Quotes and symbols

Answers are made safe for the file they go into: JSON, YAML, TOML, HTML, XML, Python, JavaScript and similar languages, shell scripts and Dockerfiles. In Markdown and plain text they are written as typed.

To decide yourself, add `raw` (no change), `json` or `html`: `{{ about | raw }}`.

## replace

Swaps an ordinary word, so your template can stay real, working code. Only whole words are swapped: `my_app` does not touch `my_apple`. Words need 3 or more letters.

## rename

`from` is one exact file or folder. If two rules fit, the more exact one wins. You can add `when`.

## delete

A file, a folder or a pattern like `*.tmp`. Deleting happens after renaming, so you can keep several licenses in one folder, move out the right one, and delete the rest:

```yaml
rename:
  - from: licenses/MIT.txt
    to: LICENSE
    when: { license: MIT }
delete:
  - licenses
```

## when

`when: { license: MIT }` or `when: { license: [MIT, Apache] }`. With more than one question, all must fit.

## ignore

Files and folders that must stay exactly as they are.

## brackets

Does your template already use `{{ }}` for something else? Pick others:

```yaml
brackets: ["[[", "]]"]
```

## Notes only for the template page

Text between these two lines is removed from new projects. It works in any file, with any kind of comment:

```md
<!-- repofill:remove-start -->
How to use this template...
<!-- repofill:remove-end -->
```

## Good to know

- `.repofill.yml` and the Repofill workflow file are removed at the end.
- Images, other non-text files and files over 10 MB are not filled in, but they can be renamed.
- GitHub does not let Actions change files in `.github/workflows`. Placeholders there are listed for the user to fix by hand.
- Your other workflows also run when a project is first made, before it is filled in. They do not run again after Repofill saves, until the next change. This is a GitHub rule.
- Each time you change your template, Repofill checks it and shows mistakes in the **Actions** tab.
