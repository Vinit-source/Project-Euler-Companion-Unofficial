# Euler Companion (Unofficial)

Read Project Euler problems, write and run your own solutions, and keep track of what you have
solved, without leaving VS Code.

> **Unofficial.** This extension is not made, endorsed or supported by Project Euler. It has
> **no AI features**: it never suggests, computes or looks up an answer. Solutions and answers are
> yours.

## What it does

- **Problem list in the sidebar.** Click the **Euler** icon in the Activity Bar. The **Problems**
  view has four groups:
  - **In Progress**: problems you have a Solution File for but have not solved.
  - **All**: every problem, in number order.
  - **Recent**: the ten newest problems.
  - **Solved**: the problems you have solved.

  The header shows your progress, for example `12 / 1020 solved`.
- **Read a problem.** Click a problem, or run **Euler: Open Problem…** and type a number or part of
  a title. The problem opens in its own tab, with the maths typeset.
- **Create a Solution File.** Use the `</>` button on a problem, or **Euler: Create Solution File**.
  This makes one file per problem (Python or JavaScript) in your Solutions Folder and opens it next
  to the problem. The file's header holds the problem text and its attribution. Any data files the
  problem links to are saved in the folder's `data/` subfolder.
- **Run your solution.** Click **▷ Run Solution** above the first line of a Solution File, or the
  ▷ button in the editor's title bar, or run **Euler: Run Solution**. The file runs and its output
  appears in the **Euler Companion** output panel. It is stopped after a time limit. Your program
  should print its answer as the last line of output.
- **Track what you have solved.** When Project Euler accepts your answer, use **Euler: Mark as
  Solved** (right-click a problem) so the sidebar shows it. **Mark as Unsolved** undoes it. Marking a
  problem never moves, renames or edits your files.

### Account features are switched off

Signing in, syncing your solved list from the site and submitting answers are built but
**switched off in this version**. Project Euler's rules don't mention tools that act on a member's
account, so these stay off until the Project Euler team says they are acceptable. They are not a
setting you can turn on.

## Getting started

1. Install the extension.
2. Open the **Euler** view, or run **Euler: Open Problem…**.
3. The first time you create a Solution File, choose where your solutions live: `~/project-euler`,
   or any folder you pick. You are asked once, and the answer is saved as
   `eulerCompanion.solutionsFolder` in your user settings.

To run solutions you need Python 3 (`python3`, or `python` on Windows) or Node.js on your `PATH`,
or set your own command (see Settings).

## Settings

| Setting | Default | What it does |
|---|---|---|
| `eulerCompanion.solutionsFolder` | *(asked on first use)* | Absolute path of the folder for your Solution Files. `~` means your home folder. Only user settings can change it, not a project's settings. |
| `eulerCompanion.language` | `python` | Template for new Solution Files: `python` or `javascript`. |
| `eulerCompanion.runCommand` | `[]` | Command for Run Solution, as a list of arguments, e.g. `["pypy3", "${file}"]`. `${file}` and `${problem}` are replaced. It is run directly, never through a shell. It is ignored in untrusted workspaces. |
| `eulerCompanion.runTimeoutSeconds` | `60` | Stop a running solution after this many seconds (1–3600). |
| `eulerCompanion.browserPath` | `""` | For signing in, when account features are enabled: path to Chrome, Edge, Brave or Chromium. |

## Privacy and network use

### Where requests go

The extension talks only to `https://projecteuler.net`. There is no telemetry and no other host.
It requests:

| When | What |
|---|---|
| You first open the sidebar or Open Problem…, then at most once a day when you open them again, or when you click Refresh | `/minimal=problems`, the public problem list |
| You open a problem for the first time | `/minimal=N`, the public problem text, plus any images it shows |
| You create a Solution File for a problem with data files | the linked `/resources/documents/...` files |

Problem text, images and the list are saved locally, so problems you have opened work offline.
Within a VS Code window, requests are spaced at least 1.5 seconds apart and never run in parallel.
They carry a User-Agent that names this extension.

No cookies are ever sent with these public requests. When account features are switched off, the
extension makes no signed-in requests at all. When they are enabled, it also makes these signed-in
requests:

| When | What |
|---|---|
| Right after you sign in, to check it worked | `/minimal=connected`, which replies with your username |
| You click Sync; or, at most once an hour, when you first open the sidebar in a window or have just signed in | `/minimal=solved`, the list of problems you have solved. Only if that list is empty: `/minimal=connected`, to tell "nothing solved" from "signed out". Only if that is empty too: `/about`, to confirm you are signed out before the stored session is deleted |
| You submit an answer | `/problem=N`, then one post of its answer form |
| You sign out | `/about`, then one post of its sign-out form |

Your username and solved list are never written to the output panel or the logs.

### What is stored, and where

| What | Where |
|---|---|
| Your Solution Files and downloaded data files | Your Solutions Folder and its `data/` subfolder |
| The Solutions Folder path and other settings | VS Code user settings |
| Your solved list (`eulerCompanion.progress`) | VS Code extension storage (`globalState`). It is not synced by Settings Sync. |
| The cached problem list, problem text and images | The extension's private storage folder (`globalStorage`) |
| Session cookies, only when account features are enabled: `__Host-PHPSESSID` and, if you ticked Remember Me, `keep_alive` | VS Code `SecretStorage`, which uses your operating system's keychain. Your password is never seen or stored. |
| The time a 60-second wait after a wrong answer ends, only when account features are enabled | VS Code extension storage (`globalState`), plus a `cooldown` file in the private storage folder so other windows see it at once |
| `session.lock`, which exists only while a signed-in request is running, so two windows never use the session at once | The extension's private storage folder |

The answer you submit is never written to disk by the extension. Note that the output of **Run
Solution** goes to VS Code's **Euler Companion** output panel, and VS Code itself keeps output
panels in its log files.

### Signing in, when it is enabled

You sign in yourself, in a separate Chrome, Edge or Brave window that the extension opens with a
fresh, empty profile. The extension never sees your password or the CAPTCHA, and never reads
cookies from your everyday browser. Once you are signed in it keeps only the two Project Euler
session cookies, closes the window, and deletes that temporary profile.

**To sign out**, run **Euler: Sign Out**. This uses the site's own sign-out form and then deletes
the stored cookies. If the site cannot be reached, the cookies are still deleted. To be sure, you
can also remove the persistent login from your Account page on projecteuler.net.

## Safety

- **Problem pages run no scripts.** The text is cleaned against a short list of allowed tags, and
  shown with scripts disabled and a strict Content Security Policy.
- **Your code only runs when you ask.** Run Solution runs only in a trusted workspace and only
  when you run the command. It runs as a single process without a shell and is stopped at the time
  limit.
- **Nothing is downloaded at runtime.** The extension never downloads code or a browser while it
  runs.

## Keep your solutions private

Project Euler asks members not to publish solutions. In its words, members who publish solutions to
problems beyond the first 100 "will have their accounts locked". Solution Files for problems above
100 carry a reminder. Think before putting your Solutions Folder in a public repository.

## Licence and attribution

The extension is MIT licensed (see `LICENSE`).

Problem text comes from [Project Euler](https://projecteuler.net) and is licensed under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Each problem tab and
Solution File shows "Problem N from Project Euler, CC BY-NC-SA 4.0" with a link to the problem.
The extension shows problem text only for your personal, non-commercial use, and does not share
bonus problems or member statistics.

Maths is typeset with [KaTeX](https://katex.org) (MIT).
