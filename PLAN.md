# Euler Companion (Unofficial) — implementation plan

You are building a VS Code extension for Project Euler members. This file is the whole brief: the
design was settled in an earlier session, and the facts in section 3 were checked against the live
site on 2026-11-27. Work through the tasks in section 7 in order. Each task ends with checks; do not
start the next task until they pass.

## 1. What it is

A free, open-source, **unofficial** extension with **no AI features**. A member can read a problem,
create a solution file, run it, sign in, sync their solved list, and submit an answer. They work
from a scrollable problem list in the sidebar, modelled on the LeetCode extension, or from the
Command Palette.

The owner's priorities, in order:

1. **Safety of the user's account and machine.** Section 4 is the safety baseline. It is not
   negotiable and overrides convenience everywhere.
2. **Least work for the user.** Install, run a command, click Open once, sign in. Nothing else.
3. **Good standing with projecteuler.net.** The site has no API and polices account behaviour
   strictly. The extension must be a light, honest, user-driven client.

## 2. Rules for you while building

These exist because a mistake here costs the owner their Project Euler account.

- **Never compute, look up or guess a Project Euler answer.** The site's genAI policy treats
  AI-produced answers as cheating and unlists the account. Solutions and answers come from the owner.
- **Never send an answer to the real site yourself.** Automated tests use fixtures and a fake
  `fetch`. Real submissions happen only in task 10, by the owner, with their own answer.
- **Never read cookies from the owner's everyday browser**, and never ask for Keychain or Full Disk
  Access.
- **Never log or write to disk** a cookie value, a `csrf_token`, or a confirmed answer.
- **Keep live traffic tiny.** Fetching the public `minimal=` pages a handful of times to make
  fixtures is fine. Anything signed-in waits for task 10.
- **Do not publish.** No Marketplace upload, no `git push`, no GitHub repo creation. Commit locally
  after each task. Publishing is the owner's step.
- If a check in section 3 marked *unverified* turns out false, stop and tell the owner instead of
  working around it.

## 3. Facts about projecteuler.net

### Verified

**Public, no login**

- `GET /minimal=problems` → `text/plain`. First line `ID##Title##Published##Solved By`, then one
  line per problem, e.g. `1##Multiples of 3 or 5##2001-10-05 17:00:00##844439`. 1,020 problems today.
- `GET /minimal=N` → `text/plain` holding an HTML fragment. Maths is LaTeX in `$…$` and `$$…$$`.
  Images and data files use relative links: `<img src="resources/images/0015.png?1678992052"
  class="dark_img" alt="">`, `<a href="resources/documents/0022_names.txt">`.
- `GET /minimal=1021` (no such problem) → body is exactly `Data for that problem cannot be found`.
  `minimal=0` and `minimal=abc` return a full HTML page starting `<!DOCTYPE html>`.
- Responses carry `cache-control: no-store` and no rate-limit headers. There is no `robots.txt`.
- **Almost everything returns HTTP 200.** Status codes do not tell you what happened; page content does.

**Sign-in**

- `/sign_in` has username, password, a 5-character CAPTCHA, a `remember_me` checkbox and a
  `csrf_token`. The extension never fills this form; the user does, in a browser.
- The site sends `X-Frame-Options: SAMEORIGIN`, so it cannot be embedded in a webview.
- Cookies after sign-in, both `HttpOnly; Secure; SameSite=Lax; Path=/`, domain `projecteuler.net`:
  - `__Host-PHPSESSID` — session cookie, 32 characters.
  - `keep_alive` — only if the user ticked Remember Me; 30 days, 55 characters. The site's docs say
    that when the session expires it re-authenticates from this cookie and **issues a new
    `keep_alive` value**, invalidating the old one.
- The session is not bound to the browser: a request with a different `User-Agent` and the same
  cookies stayed signed in.
- **Signed-in marker:** the page contains `<form class="csrf_form" method="post" action="sign_out">`
  with a hidden `csrf_token`. Signed-out pages do not have it.
- Signed out, `GET /progress` and `GET /account` → `302` with the relative header `Location: /about`.
  Resolve redirect targets against the origin before checking them.
- Clicking the site's sign-out control (an `<input type="image">` inside the `sign_out` form) in a
  browser removed the `keep_alive` cookie and that login's entry under Active Logins on the Account
  page. Other persistent logins on the account were left alone.

**Answer form** (on `GET /problem=N`, signed in, problem unsolved)

```html
<form name="form" method="post" action="problem=5">
  <input type="text" name="guess_5" id="guess" maxlength="30">
  <input type="hidden" name="csrf_token" value="…about 124 characters…">
  <input type="submit" value="Check">
</form>
```

- There is **no CAPTCHA** on answers.
- `csrf_token` is different on every page load and differs between problems. Never reuse one.
- Correct → page text `Congratulations, the answer you gave to problem 1 is correct.` and
  `<img src="/images/clipart/answer_correct.png" alt="Correct">`.
- Wrong → `Sorry, but the answer you gave appears to be incorrect.` and
  `<img src="/images/clipart/answer_wrong.png" alt="Wrong">`. The form was available again seven
  seconds later with no wait notice (tested once only).
- Solved problem → no form; the page shows `Answer: <value>` and `Completed on Thu, 26 Nov 2026, 22:17`.
- The sentence `The page has been left unattended for too long…` is present, hidden, in **every**
  page. It cannot be used to detect an expired token.
- Answers are accepted without thousands separators (`233168`).

**Signed-in `minimal=` pages** (observed 2026-11-27 through the development probe, shapes only; docs/adr/0003)

The Project Euler team replied to the owner's email (2026-11-27) that the progress page need not be
read: `minimal=solved` and `minimal=profile` give the member's solve history, and
`minimal=connected` names the signed-in member. Seen with a live session:

- `GET /minimal=solved`: `text/plain`, one line per solved problem, `id##YYYY-MM-DD HH:MM:SS`,
  CRLF, trailing line break. 48 bytes for two solved problems. **Sync reads this page.**
- `GET /minimal=connected`: `text/plain`, the member's username, no line break.
- `GET /minimal=profile`: served as `text/html` but plain text on one line:
  `username##` + four empty fields + `##` + a 1,020-character 0/1 string (first character =
  Problem 1) + `##` + three more fields (a 6-digit number, a 1-digit number, a date and time).
  Not used.
- Signed out (fetched without cookies): `minimal=solved` and `minimal=connected` reply `200` with
  an **empty** body; `minimal=profile` replies `200` with the HTML About page.
- **Unverified:** whether these pages renew an expired PHP session from `keep_alive` as HTML pages
  do. Sync therefore confirms "signed out" with `GET /about` before clearing the session.

**Progress page** (`GET /progress`, signed in, about 585 KB; no longer requested since v0.2.0)

- A heading reads `Solved 1 out of 1020 problems (0.1%)`.
- Tables `id="grid_0"` … `id="grid_10"`, class `grid problems_solved_table`, hold one cell per
  problem: `<td class="tooltip problem_solved t_0"><a href="problem=1">` or
  `<td class="tooltip problem_unsolved t_0">`.
- A further table `id="grid_levels"` repeats every problem grouped by level. Exclude it or every
  problem is counted twice.
- **Difficulty comes with this page, but version 1 does not use it** (section 5.7). For a later
  version: the cell class `t_N` is the problem's level, 0 to 40, and the
  cell's tooltip text reads `Difficulty: Level 2 [6%]`. The newest problems have no level yet
  (`<td class="tooltip four_digit problem_unsolved ">`, no `t_N`, no Difficulty text). One sync
  therefore gives the level of every rated problem.
- Without signing in, difficulty is visible only one problem at a time: the public `GET /problem=N`
  page contains `Difficulty: Level 0 [1%]`. `minimal=problems` and the public Archives page have no
  level column, so there is no public bulk source.

**Site rules**

- Problem text is CC BY-NC-SA 4.0: free to reuse non-commercially with attribution. Bonus problems
  and member statistics may not be shared.
- Members who publish solutions to problems beyond the first 100 "will have their accounts locked".
- Tools, scripts and automation are not mentioned anywhere in the rules. The owner emailed the
  team to ask about sync and submit. Their first reply (2026-11-27) pointed Sync to the
  `minimal=` pages above and asked which data was needed; it did not address Submit.

### Task 10 findings so far (2026-11-27, with the owner)

- Sign-in through the launched browser window worked; the session was captured and checked with
  `GET /progress` (200).
- **A `POST` from Node is accepted.** The owner submitted their own answer to Problem 2; the
  extension sent `Origin` and `Referer`, and `classifySubmitResult` recognised the reply as
  `correct` from the real page.
- **The real solved-problem page is not recognised.** `GET /problem=1` for a problem the owner had
  already solved returned `unknown`, so nothing was sent, as designed. The hand-written fixture
  differs from the real page. Since v0.0.5 an outline of such a page (no values) is logged to
  find out how.
- **Sync works.** After a second sign-in, the automatic Sync read `/progress` and found 2 solved
  of 1,020, matching the site (v0.1.1).
- The `minimal=` pages were probed (shapes above). From v0.2.0 Sync reads `minimal=solved` and the
  sign-in check reads `minimal=connected`, so `/progress` is no longer requested.
- **Sync through `minimal=solved` works (v0.2.0/0.2.1).** One `GET /minimal=solved` per Sync, no
  `/progress`. It showed 2 solved, then 3 after the owner submitted their own answer to Problem 5
  (`correct`). The sign-in check through `minimal=connected` has not yet run live (no sign-in since
  v0.2.0), and neither has the empty-reply path (`minimal=connected`, then `/about`).
- Sign-out, `keep_alive` renewal and session length not yet observed.

### Already-solved pages (2026-12-03, v0.4.2)

The real solved-problem page did not match the hand-written fixture's "Completed on", and no
outline of it was captured. `parseProblemPage` now returns `noAnswerForm` for a signed-in page
with no answer form; Submit then confirms with `minimal=solved` and reports "already solved", or
logs the outline. Nothing is posted in either case.

### Approval (2026-12-03)

The team's second reply: no issue with the extension submitting answers ("essentially just using a
browser under the hood of VS Code"), and an offer to help with further API calls. Sync and Submit
are on in release builds from v0.4.0 (docs/adr/0002, "Outcome").

### Release preparation (2026-12-03, v0.3.0)

- Publisher `vinitgore`. Marketplace icon: *e*<sup>*iπ*</sup> on navy (`media/brand/`); sidebar
  icon the *e* with a dot, one colour. The development probe is removed; CHANGELOG is one first-release entry.
- Still the owner's: the public repository (then `repository`, `bugs`, `homepage` in
  `package.json`), README screenshots, the first upload, and the team's reply before Sync is
  switched on.

### Unverified — confirm in task 10, with the owner

- Whether a `POST` from Node (not a browser) is accepted, and whether it needs `Origin` and
  `Referer` headers. The test submissions went through a real browser.
- What the response looks like when `keep_alive` renews a session (redirect, or 200 with `Set-Cookie`).
- Whether posting the `sign_out` form from Node cancels the persistent login.
- How long an idle session lasts, and what the site does after several wrong answers. Do not test
  the second one.
- Launching the login browser over a pipe on Windows and Linux. macOS with Chrome is known to work.

## 4. Safety baseline

Every item must hold in the finished extension. Task 9 re-checks each one.

1. Sign-in happens only in a browser window the extension launches with its own temporary profile.
2. That browser is driven with `--remote-debugging-pipe`, never a debugging port. The profile
   directory is created with owner-only permissions and deleted when the window closes.
3. The only secrets stored are the two cookies in section 3, in VS Code `SecretStorage`. Never the
   password.
4. Cookies are sent only to `https://projecteuler.net`. Redirects are followed by hand, at most
   three, and only to that same origin.
5. Sign Out posts the site's own sign-out form and then deletes the stored cookies.
6. Nothing in the extension solves, bypasses or automates a CAPTCHA.
7. A submission needs a modal confirmation showing the exact answer. One confirmation, one request.
   No retries, no loops. If the response is not clearly correct or wrong, nothing is recorded.
8. A wrong answer starts a 60-second cool-down that survives window reloads.
9. Problem HTML is sanitised against an allowlist and shown in a webview with scripts disabled.
10. Solution code runs only in a trusted workspace, only on an explicit command, as a child process
    without a shell, with a timeout.
11. No telemetry. No network host other than `projecteuler.net`.
12. Confirmed answers are never written to the workspace or to disk. Solved status lives in
    extension storage and shows only in the sidebar; it never moves or changes a file.
13. No install scripts, no runtime downloads of code or browsers, lockfile committed.
14. Sync and submit ship **switched off** until the Project Euler team approves them (section 5.5).

## 5. Decisions already made

### 5.1 Platform

- Desktop VS Code `^1.96.0` on macOS, Windows and Linux.
- `"extensionKind": ["ui"]`, so with SSH, WSL or Codespaces it runs on the user's own machine, where
  the browser is. No `browser` entry point: VS Code for the Web is unsupported.
- Distributed as one `.vsix`, to be published by the owner on the VS Code Marketplace and Open VSX.
  Source on GitHub under MIT. The package name is `euler-companion`, display name
  `Euler Companion (Unofficial)`. Leave `publisher` as `"TODO-publisher"`; the owner sets it.

### 5.2 Libraries

- **Scaffold:** Microsoft's official generator, `yo code` (`generator-code` 1.12.0), TypeScript with
  the esbuild option. Keep the files it produces (`esbuild.js`, `eslint.config.mjs`,
  `.vscode-test.mjs`, `.vscode/launch.json` and `tasks.json`) and build on them.
- **Language and build:** TypeScript (`strict`), bundled by `esbuild` into `dist/extension.js`
  (CommonJS, `platform: node`, `external: ["vscode"]`).
- **Extension API:** the plain VS Code API. No UI framework; the only webview is static HTML.
- **HTTP:** Node's built-in `fetch` with `redirect: "manual"`. No HTTP library.
- **Login browser:** a small Chrome DevTools Protocol client written here, over a pipe. No Playwright
  or Puppeteer; they are large and awkward to bundle.
- **Bundled runtime libraries (three):** `sanitize-html` (allowlist sanitiser), `katex` (maths to
  static HTML, so the webview needs no scripts), `node-html-parser` (reading site pages). Pin exact
  versions.
- **Dev only:** `vitest` for unit tests, `@vscode/test-cli` + `@vscode/test-electron` for one
  activation smoke test, `@vscode/vsce` for packaging.

### 5.3 Commands

Category `Euler`, so they appear as "Euler: …" in the Command Palette.

| Command ID | Title | Shown when |
|---|---|---|
| `eulerCompanion.openProblem` | Open Problem… | always |
| `eulerCompanion.createSolution` | Create Solution File | always |
| `eulerCompanion.runSolution` | Run Solution | workspace is trusted |
| `eulerCompanion.refreshProblems` | Refresh Problem List | always |
| `eulerCompanion.markSolved` | Mark as Solved | always |
| `eulerCompanion.markUnsolved` | Mark as Unsolved | always |
| `eulerCompanion.signIn` | Sign In | account features on |
| `eulerCompanion.signOut` | Sign Out | account features on |
| `eulerCompanion.syncProgress` | Sync Solved Status | sync on |
| `eulerCompanion.submitAnswer` | Submit Answer | submit on |

- **Open Problem…** is the search: a Quick Pick of every problem showing number, title, a check
  mark if solved, and the solved-by count. Typing a number or part of a title filters it.
- Commands that need a problem number take it, in order, from: the sidebar item they were invoked
  on, the active editor's file name (leading digits), the active problem tab, otherwise an input box.
- Activation: the commands and the sidebar view only (VS Code generates both from the manifest).
  No `*`.
  **Changed 2026-11-27 (v0.0.2):** also `onLanguage:python` and `onLanguage:javascript`, so the
  Solution File buttons appear when a file is opened without visiting the sidebar first.
  Activation still makes no request.

### 5.4 Settings

| Setting | Type | Default | Notes |
|---|---|---|---|
| `eulerCompanion.solutionsFolder` | string | `""` | Absolute path of the one dedicated folder for solution files, as in the LeetCode extension. Empty means ask on first use. `"scope": "machine"`. See section 5.9. |
| `eulerCompanion.language` | `"python"` \| `"javascript"` | `"python"` | Template for new solution files. |
| `eulerCompanion.runCommand` | string[] | `[]` | Custom argv. `${file}` and `${problem}` are substituted. Empty means choose by file extension. |
| `eulerCompanion.runTimeoutSeconds` | number | `60` | 1–3600. |
| `eulerCompanion.browserPath` | string | `""` | Chromium-based browser for sign-in. `"scope": "machine"`, so a workspace cannot set it. |

- Declare `capabilities.untrustedWorkspaces: { "supported": "limited", "restrictedConfigurations":
  ["eulerCompanion.runCommand"] }`.
- Deliberately **not** settings, so users cannot weaken them: request spacing, the wrong-answer
  cool-down, the submit confirmation, and the sync/submit switches.

### 5.5 Feature switches

`src/features.ts` exports `FEATURES = { sync: false, submit: false }`. These are release defaults.
When `context.extensionMode === ExtensionMode.Development`, the environment variable
`EULER_COMPANION_DEV_FEATURES` (comma list: `sync`, `submit`) turns them on for testing.
At activation set context keys `eulerCompanion.feature.sync`, `eulerCompanion.feature.submit` and
`eulerCompanion.feature.account` (either one on). Command Palette `when` clauses use these, and each
command handler also checks its flag.

### 5.6 Staying signed in

Follow the user's own choice on the site's Remember Me checkbox: store `keep_alive` if the site
issued one. Because the site rotates it:

- Read the stored cookies immediately before every signed-in request, and save any changed value
  from `Set-Cookie` immediately after, before doing anything else.
- Wrap each signed-in request in a cross-window lock: create `session.lock` in `globalStorageUri`
  with the `wx` flag, retry for up to 10 s, treat a lock older than 30 s as stale, always remove it
  in `finally`. Two VS Code windows must never renew at the same time.

### 5.7 Sidebar problem list

The owner wants the feel of the LeetCode extension: scroll a list, click a problem, get the
statement in a tab and a code template beside it, and see progress on the list.

- An Activity Bar container `Euler` holding one tree view, `eulerCompanion.problems`, titled
  `Problems`.
- **Similar to LeetCode's extension, but not a copy of it.** Keep what makes it familiar: a
  collapsible tree in the sidebar, groups you expand, a flat scrollable list of every problem,
  click-to-open, a visible solved mark, and counts on hover. Make the rest Project Euler's own, as
  set out below. Do not copy LeetCode's label format (`[133] Title`), its difficulty-coloured
  labels, its E/M/H badges, its icons, or any of its code or wording.
- Top-level groups, in this order:
  - `In Progress` — unsolved problems that have a local solution file. Hidden when empty.
  - `All` — every problem in number order, one flat scrollable list.
  - `Recent` — the ten most recently published problems, newest first.
  - `Solved` — solved problems only.
  There is **no Unsolved group**, **no Tag group** and, in version 1, **no difficulty at all**: no
  level group, no level text, no level colours, and no request made to learn a level. The owner
  decided this; do not add it back.
- The view's header shows overall progress through `TreeView.description`: `12 / 1020 solved`.
- Hovering a group shows `4 of 18 solved`.
- **Each item:** label `15 · Lattice Paths`, normal text colour, no description, and a status icon
  on every row coloured with a `ThemeColor`: `pass-filled` in `testing.iconPassed` when solved,
  `edit` in `charts.yellow` when in progress, `circle-outline` in the default muted colour when
  untouched. Tooltip: `Solved by 202,071`.
- **Clicking an item opens that problem in its own editor tab.** One tab per problem; clicking it
  again focuses the existing tab. Several problems can be open at once.
- Inline button on each item: **Create Solution File** (`code` icon). It opens the template beside
  the problem tab (`ViewColumn.Beside`), or the existing file if there is one.
- Right-click menu: Create Solution File, Run Solution, Mark as Solved / Mark as Unsolved (whichever
  applies, via `contextValue`), Submit Answer (when on).
- View title buttons: Open Problem… (`search`), Refresh Problem List (`refresh`), Sign In (when
  account features are on and signed out). **Added 2026-11-27 (v0.0.6):** Sync Solved Status (`sync`), when sync is
  on, because the owner could not find Sync in the Command Palette alone.
- The problem tab's title bar has a **Create Solution File** button too (`menus."editor/title"`,
  `when: activeWebviewPanelId == 'eulerCompanion.problem'`). Do not use `command:` links inside the
  webview; it stays inert.
- **Added after the owner's first try (2026-11-27):** every Solution File shows its actions where
  the code is. A CodeLens row above line 1 has `Run Solution`, `Submit Answer` (when submit is on)
  and `Open Problem`. The editor title bar has Run Solution (`play`) and Submit Answer (`send`,
  when on), with `when: resourcePath in eulerCompanion.solutionFilePaths`. They appear only on
  files directly in the Solutions Folder named `NNNN-…` or `NNNN.…`, and run the file they are on.
- The tree refreshes whenever solved status changes or a solution file is created, renamed or
  deleted (use a `FileSystemWatcher` on the solutions folder).

### 5.8 Solved status

**Solved** means one thing: the site has accepted the user's answer to that problem. See
`GLOSSARY.md`. It must be usable **without** sync or submit, because those ship switched off.

- **Store:** `globalState` key `eulerCompanion.progress` = `{ solved: number[], syncedAt?: number }`.
  Not registered for Settings Sync.
- **A problem becomes solved by:** Mark as Solved (the user telling the extension what the site
  already shows), a correct Submit Answer, or Sync. Mark as Unsolved removes it.
- **Sync makes the site the authority in both directions.** After a sync the solved set is exactly
  the site's set. Problems the user had marked by hand that the site does not show as solved are
  dropped, and a notice lists them: "Project Euler does not show these as solved, so they were
  unmarked: 7, 31."
- **Status never touches files.** Nothing is moved, renamed or edited when a problem becomes solved
  or unsolved. There is no `solved` or `unsolved` folder. Status shows only in the sidebar and the
  Open Problem… list. The owner chose this over moving files.

### 5.9 The solutions folder

The owner wants what the LeetCode extension does: one dedicated folder, set in settings, used no
matter which folder is open in VS Code.

- `eulerCompanion.solutionsFolder` holds an absolute path. A leading `~` expands to the home
  directory. Reject a relative path with a clear message. `"scope": "machine"` means only user
  settings can set it, so an opened project cannot redirect where files are written.
- Solution files sit directly in it; data files in its `data/` subfolder. Run Solution uses it as
  the working directory.
- The file watcher, the `In Progress` group and the file lookup all read this folder, whether or
  not it is part of the open workspace.
- Create Solution File works with no folder open. It opens the new file in the editor; it does not
  add the solutions folder to the workspace or reopen the window.
- **First use, when the setting is empty:** the first Create Solution File asks once, with two
  choices: `Use ~/project-euler` and `Browse…` (a folder picker). Save the answer to user settings
  (`ConfigurationTarget.Global`), create the folder if needed, and never ask again. Cancelling
  creates nothing and asks again next time.
- **When the solutions folder is not the open folder, show no prompt.** Unlike the LeetCode
  extension, do not offer to open it or add it to the workspace. The `In Progress` group is how the
  user returns to their files.

## 6. Design

### 6.1 Files

```
src/
  extension.ts              activate(): build services, set context keys, register commands
  features.ts               FEATURES and the dev override
  constants.ts              all numbers and strings from section 6.2
  site/errors.ts            SignedOutError, PageChangedError, NotFoundError, NetworkError, ForbiddenHostError
  site/urls.ts              URL builders; resolveSiteUrl(); isAllowedUrl()
  site/parse.ts             pure parsers for every page in section 3
  site/client.ts            PeClient: throttle, timeout, manual redirects, cookie handling
  session/store.ts          SessionStore: SecretStorage + cross-window lock
  session/browserFinder.ts  locate Chrome / Edge / Brave / Chromium per OS
  session/cdpPipe.ts        NUL-delimited JSON over fd 3 / fd 4
  session/loginWindow.ts    launch, watch, capture cookies, clean up
  problems/cache.ts         file cache under globalStorageUri
  problems/service.ts       problem list, problem HTML, images, data files
  render/sanitize.ts        allowlist sanitiser + link/image rewriting
  render/math.ts            $…$ and $$…$$ to KaTeX HTML
  render/panel.ts           problem tabs: one webview panel per problem
  progress/store.ts         ProgressStore: solved set in globalState + change event
  solutions/files.ts        paths, slugs, templates, file lookup, problem-number inference
  solutions/runner.ts       spawn, timeout, output channel, last-line capture
  ui/problemTree.ts         TreeDataProvider for the sidebar list
  account/sync.ts
  account/cooldown.ts
  account/submit.ts
  answer.ts                 normaliseAnswer()
  test/extension.test.ts    the generator's smoke test, run inside VS Code
media/katex/                katex.min.css + fonts, copied from node_modules at build time
media/euler.svg             Activity Bar icon (a simple monochrome "e", drawn here; no site artwork)
test/unit/**/*.test.ts      vitest
test/fixtures/              HTML and text fixtures + README.md with attribution
```

Everything under `site/`, `render/sanitize.ts`, `render/math.ts`, `answer.ts` and
`account/cooldown.ts` must not import `vscode`, so `vitest` can test it directly. Keep the pure
parts of `solutions/files.ts` (path building, template text, number inference) in functions that
take plain strings for the same reason.

### 6.2 Constants

| Name | Value |
|---|---|
| `ORIGIN` | `https://projecteuler.net` |
| `USER_AGENT` | `euler-companion-vscode/<version> (unofficial VS Code extension)` |
| `REQUEST_GAP_MS` | 1500 between any two requests, one at a time |
| `REQUEST_TIMEOUT_MS` | 20000 |
| `MAX_REDIRECTS` | 3 |
| `PROBLEM_LIST_TTL_MS` | 24 hours |
| `SYNC_MIN_INTERVAL_MS` | 60000 |
| `WRONG_ANSWER_COOLDOWN_MS` | 60000 |
| `LOGIN_TIMEOUT_MS` | 5 minutes |
| `MAX_DOWNLOAD_BYTES` | 5 MB for an image or data file |
| `ANSWER_MAX_LENGTH` | 30 |
| `COOKIE_NAMES` | `__Host-PHPSESSID`, `keep_alive` |
| `SECRET_KEY` | `eulerCompanion.session` |

### 6.3 Key interfaces

```ts
// site/parse.ts
interface ProblemSummary { id: number; title: string; published: string; solvedBy: number }
function parseProblemList(text: string): ProblemSummary[]            // throws PageChangedError on a bad header
function parseMinimalProblem(text: string): string                   // throws NotFoundError / PageChangedError
function isSignedIn(html: string): boolean                           // sign_out form present
function parseSignOutToken(html: string): string | undefined
type ProblemPage =
  | { kind: "signedOut" }
  | { kind: "solved" }                                               // never returns the answer value
  | { kind: "open"; field: string; csrfToken: string }
  | { kind: "unknown" }
function parseProblemPage(html: string, id: number): ProblemPage
type SubmitResult = "correct" | "wrong" | "unknown"
function classifySubmitResult(html: string, id: number): SubmitResult // needs phrase AND image to agree
function parseProgress(html: string): { solved: number[]; total: number } // throws PageChangedError on count mismatch

// site/client.ts
type Cookies = Partial<Record<"__Host-PHPSESSID" | "keep_alive", string>>
interface PeResponse { status: number; url: string; body: string; contentType: string }
class PeClient {
  constructor(fetchImpl: typeof fetch, now: () => number, sleep: (ms: number) => Promise<void>)
  getPublic(path: string): Promise<PeResponse>                        // never sends cookies
  getBytes(path: string, maxBytes: number): Promise<{ bytes: Uint8Array; contentType: string }>
  getAuthed(path: string, session: SessionAccess): Promise<PeResponse>
  postAuthed(path: string, form: Record<string, string>, session: SessionAccess): Promise<PeResponse>
}
interface SessionAccess { read(): Promise<Cookies | undefined>; write(c: Cookies | undefined): Promise<void> }

// session/store.ts
class SessionStore implements SessionAccess {
  withLock<T>(fn: () => Promise<T>): Promise<T>
  clear(): Promise<void>
}

// answer.ts
function normaliseAnswer(raw: string): { ok: true; value: string } | { ok: false; reason: string }
```

### 6.4 Behaviour that is easy to get wrong

**Requests.** `isAllowedUrl` accepts only `https:` with host exactly `projecteuler.net` and no
port, username or password. `PeClient` checks it on every request and on every redirect target, and
throws `ForbiddenHostError` otherwise. Authed requests: on a `3xx` whose target path is `/about` or
`/sign_in`, throw `SignedOutError`. After each hop apply `Set-Cookie` for the two allowed names only
(an expiry in the past or `Max-Age=0` deletes). Use `headers.getSetCookie()`. `POST` bodies are
`application/x-www-form-urlencoded` and send `Origin: https://projecteuler.net` and
`Referer: https://projecteuler.net/<path>`, as a browser form post would.

**Logging.** One output channel, `Euler Companion`. Log method, path, status and timing only. A
single `redact()` helper is the only way anything reaches the log.

**Problem text.** `resolveSiteUrl(relative)` resolves against `ORIGIN + "/"` and must pass
`isAllowedUrl`. Images: fetch without cookies, require `content-type` starting `image/`, cap at
`MAX_DOWNLOAD_BYTES`, store in the cache named by a hash of the URL, and point `<img>` at
`webview.asWebviewUri(...)`. An image that fails becomes its `alt` text plus a link. Other links
become absolute `https://projecteuler.net/...` links; anything that does not resolve to the site is
dropped to plain text.

**Sanitiser allowlist.** Tags: `p br div span b strong i em u sub sup ul ol li dl dt dd blockquote
pre code table thead tbody tr th td caption h1 h2 h3 h4 h5 h6 a img hr`. Attributes: `href` on `a`;
`src alt` on `img`; `class` only with values `center`, `dark_img`, `monospace`; `colspan rowspan` on
cells. Schemes: `https` only. Everything else, including `style`, `on*`, `script`, `iframe`, `svg`,
`form`, is removed. Sanitise first, then render maths on text nodes only.

**Maths.** Decode HTML entities in the TeX before `katex.renderToString(tex, { throwOnError: false,
displayMode })`. Leave `trust` at its default. A formula KaTeX cannot render shows as the original
TeX text.

**Webview.** `enableScripts: false`. `localResourceRoots`: the image cache folder and `media/`.
CSP: `default-src 'none'; img-src ${cspSource}; font-src ${cspSource}; style-src ${cspSource}
'unsafe-inline'`. The `'unsafe-inline'` is for KaTeX's inline `style` attributes; it is safe here
because the sanitiser has removed every `style` from the site's HTML and scripts are off. Show the
title, the problem, an attribution line ("Problem N from Project Euler, CC BY-NC-SA 4.0") and a link
to `https://projecteuler.net/problem=N`. Use VS Code theme CSS variables for colours. Panel view
type `eulerCompanion.problem`, tab title `15 · Lattice Paths`, one panel per problem id kept in a
map and revealed if already open.

**Solution files.** One per problem. Path `<solutionsFolder>/<4-digit id>-<slug>.<ext>`, e.g.
`~/project-euler/0015-lattice-paths.py`. The slug is the title lower-cased, with every run of characters
other than `a-z` and `0-9` turned into one `-`, trimmed of leading and trailing `-`, and cut to 60
characters; if that leaves nothing, the name is just `0015.py`. Extension from the `language`
setting: `.py` or `.js`. A problem's file is any file directly in the solutions folder whose name
starts with its 4-digit number followed by `-` or `.`; if several match, prefer the extension of the
`language` setting, then the first by name. Never overwrite an existing file; open it instead. The header comment holds the title, the URL, the
attribution line, and the problem as plain text with TeX left as written. For `id > 100` add:
`Project Euler locks accounts that publish solutions to problems beyond the first 100. Keep this
file private.` The template's contract is: **print the answer as the last line of standard output.**
Data files linked from the problem (`resources/documents/...`) are downloaded to
`<solutionsFolder>/data/` under their original file name (basename only, no path parts).

**Running.** `child_process.spawn(argv[0], argv.slice(1), { shell: false, cwd })` with `cwd` set to
the solutions folder. Default argv by extension: `.py` → `python3 <file>` (`python` on Windows);
`.js`/`.mjs` → `node <file>`. If the interpreter is missing, say which one and point to the
`runCommand` setting. Stream
stdout and stderr to the output channel, show elapsed time and exit code, kill the process tree at
the timeout. Keep the last non-empty stdout line, if it is at most 30 characters, in memory as the
suggested answer for that problem. Refuse to run when `vscode.workspace.isTrusted` is false.

**Sign-in window.** Browser order: `browserPath` setting, then Chrome, Edge, Brave, Chromium at
their standard locations on each OS. Create the profile with `fs.mkdtemp` under `os.tmpdir()`
(mode `0o700`). Arguments: `--user-data-dir=<dir> --remote-debugging-pipe --no-first-run
--no-default-browser-check --disable-extensions https://projecteuler.net/sign_in`, with
`stdio: ["ignore","ignore","ignore","pipe","pipe"]`. Write to fd 3, read from fd 4; messages are
JSON terminated by `\0`.
1. Send `Target.setDiscoverTargets { discover: true }`.
2. On `Target.targetCreated` / `Target.targetInfoChanged` for a `page` whose URL is on `ORIGIN` and
   whose path is not `/sign_in`, send `Storage.getCookies`.
3. Keep cookies with domain `projecteuler.net` and a name in `COOKIE_NAMES`. Verify once with
   `getAuthed("/minimal=connected")` (a non-empty, single-line name means signed in; v0.2.0,
   previously `/progress`). Verify at most once per navigation.
4. On success: save, send `Browser.close`, show "Signed in".
5. Always, in `finally`: kill the process if still alive and delete the profile directory with
   retries. Do this on success, on the 5-minute timeout, on cancel, and when the user closes the window.
If no browser is found, say that sign-in needs Chrome, Edge or Brave installed, and point to the
`browserPath` setting. The extension does not use Playwright or download any browser; it only
starts one the user already has. There is no paste-a-cookie fallback in version 1; the owner left it out
because copying cookies by hand is a habit phishing relies on.
Show a cancellable progress notification while waiting: "Sign in to Project Euler in the browser
window that just opened."

**When signed out.** Any signed-in command that hits `SignedOutError` clears the stored cookies and
shows "Sign in to Project Euler to continue" with one button, **Open**, which runs Sign In and then
repeats the command once.

**Sign out.** `getAuthed("/about")` → `parseSignOutToken` → `postAuthed("/sign_out", { csrf_token })`
→ `SessionStore.clear()`. Clear even if the request fails; in that case tell the user to remove the
persistent login from their Account page on the site.

**Automatic Sync (added 2026-11-27, v0.1.0, owner's request).** When sync is on and a session is
stored, Sync also runs by itself once per window the first time the sidebar is shown, and once
right after a successful sign-in, but only if the stored `syncedAt` is older than
`AUTO_SYNC_MIN_AGE_MS` (1 hour, shared by all windows). It never starts sign-in, shows nothing on
success, and on `SignedOutError` clears the cookies without a prompt. At most one Sync per hour
from this path.

**Sync.** Refuse if run again within `SYNC_MIN_INTERVAL_MS`. Since v0.2.0 (docs/adr/0003), inside
one session lock: `getAuthed("/minimal=solved")`; only if empty, `getAuthed("/minimal=connected")`
(a name means nothing solved); only if that is empty too, `getAuthed("/about")`, and
`SignedOutError` only if it has no sign-out form (with one, report `pageChanged` and change
nothing). `parseMinimalSolved` fails closed on any unexpected line. Then replace the solved set in `ProgressStore` with the site's (section 5.8), set
`syncedAt`, and show the notice for any dropped hand marks. On `PageChangedError` keep the old data
and say the site changed.

**Submit.** In this order, with no step repeated automatically:
1. Refuse if a submission is in flight or the cool-down is running (show seconds left).
2. Ask for the answer, pre-filled with the last run's suggestion. **Added 2026-11-27 (v0.0.4, owner's
   request):** after a run that exits with code 0, a notification offers "Submit this answer" with
   the last output line; choosing it skips this input box only. Steps 1 and 3–6 are unchanged, so
   the modal confirmation still shows the exact value. Not offered after a crash or timeout, for a
   problem already Solved, or for a line that fails `normaliseAnswer`. `normaliseAnswer`: trim; if it
   matches `^-?\d{1,3}(,\d{3})+$` remove the commas; reject empty or longer than 30.
3. Modal: `Submit "233168" as your answer to Problem 1?` with **Submit** and Cancel.
4. `getAuthed("/problem=N")` → `parseProblemPage`. `solved` → mark solved, stop. `signedOut` → the
   signed-out flow. `unknown` → stop with "page not recognised".
5. `postAuthed("/problem=N", { [field]: value, csrf_token })` straight away.
6. `classifySubmitResult`: `correct` → mark solved, congratulate. `wrong` → start the
   cool-down (stored in `globalState` as an expiry time). `unknown` → record nothing and say: "The
   site's reply was not recognised. Check the problem on projecteuler.net before trying again."

## 7. Tasks

### How to run the build

The owner wants subagents used wherever possible. You are the integrator.

- **You alone** run Task 0, install dependencies, edit `package.json`, `src/extension.ts`,
  `src/constants.ts` and `src/site/errors.ts`, run the full test suite, and commit. Commit locally
  after each task with a message naming it. Never push.
- **Subagents write one module and its unit tests each.** Give every subagent: the path to this
  file, the section numbers it needs, the exact files it may create, the interfaces it must match
  from section 6.3, and section 2's rules in full. Tell it not to commit, not to install packages,
  not to touch files outside its list, and to report what it tested and what it could not.
- Before the first wave, write the shared types from section 6.3 into their files as signatures
  with empty bodies, so parallel subagents compile against the same names.
- **Wave A, in parallel** (pure code, no `vscode` import):
  1. `site/urls.ts`, `site/parse.ts`, `answer.ts`, and the fixtures. This is the only subagent
     allowed to make live requests, and only the public ones listed in Task 1.
  2. `site/client.ts`.
  3. `render/sanitize.ts`, `render/math.ts`.
  4. `session/cdpPipe.ts`, `session/browserFinder.ts`.
  5. The pure parts of `solutions/files.ts`, and `solutions/runner.ts`.
  6. `account/cooldown.ts` and the pure core of `progress/store.ts`.
- **Wave B, in parallel** after Wave A is merged and green:
  1. `problems/cache.ts`, `problems/service.ts`.
  2. `render/panel.ts`.
  3. `ui/problemTree.ts`.
  4. `session/store.ts`, `session/loginWindow.ts`.
  You then wire the commands for Tasks 4, 5 and 5b yourself.
- **Wave C:** `account/sync.ts` and `account/submit.ts`, one subagent each.
- **Task 9 review:** give a fresh subagent only the code and section 4, not your conclusions, and
  ask it to find any way each safety item can be broken. Fix what it finds, then do your own check.
- The task list below still defines what each piece must do and how it is checked. The waves only
  change who writes it and when.
- Anything that needs the owner's Project Euler login is yours to coordinate, not a subagent's:
  stop and ask before the by-hand part of Task 6 and before Task 10.

### Task 0 — Scaffold
Generate the project with the official generator, in this folder (it already holds `PLAN.md`):

```bash
npx --yes --package yo --package generator-code -- yo code . -t=ts -q \
  --extensionId euler-companion \
  --extensionDescription "Unofficial companion for Project Euler: read, code, run and track problems" \
  --pkgManager npm --bundle esbuild --gitInit
```

If it still prompts, choose: New Extension (TypeScript), esbuild, npm. The flags were read from the
generator's README, not run, so check the result. Then:
- Edit `package.json` to match sections 5.1, 5.3, 5.4 and 5.7: name, display name, `publisher`,
  `engines`, `extensionKind`, `capabilities`, commands, settings, the view container, the view,
  menus and their `when` clauses. Remove the generator's `helloWorld` command.
- Extend `esbuild.js` to copy KaTeX CSS and fonts to `media/katex/`.
- Add `vitest` with `vitest.config.ts` scoped to `test/unit`, and an `npm run test:unit` script.
  Leave the generator's `npm test` (VS Code test runner) for the smoke test.
- Add `LICENSE` (MIT). Delete `vsc-extension-quickstart.md`.
- Make `activate()` register every command with a "not implemented yet" message.
**Checks:** `npm run compile` produces `dist/extension.js`; `npm run test:unit` is green; the smoke
test activates the extension and finds all ten commands registered.

### Task 1 — Pure site logic
`constants.ts`, `site/errors.ts`, `site/urls.ts`, `site/parse.ts`, `answer.ts`. Build fixtures:
fetch `minimal=problems`, `minimal=1`, `minimal=6`, `minimal=15`, `minimal=22` and `minimal=1021`
once each; hand-write the signed-in fixtures (open problem, solved problem, correct, wrong,
progress with a `grid_levels` duplicate, signed-out) from the markup in section 3.
**Checks (unit tests):** list parsing gives 1,020-style rows and rejects a wrong header;
`minimal=1021` → `NotFoundError`; a `<!DOCTYPE` body → `PageChangedError`; `isAllowedUrl` rejects
`http:`, other hosts, `projecteuler.net.evil.com`, a port, and userinfo; `parseProblemPage` returns
each of its four kinds; `classifySubmitResult` returns `unknown` when phrase and image disagree and
for a page containing only the hidden "unattended" sentence; `parseProgress` ignores `grid_levels`
and throws when the count disagrees with the heading; `normaliseAnswer` handles `233,168`,
`" 42 "`, `1,2,3` (kept as written), empty, and 31 characters.

### Task 2 — HTTP client
`site/client.ts` with injected `fetch`, clock and sleep.
**Checks (unit tests, fake fetch):** two requests are at least 1500 ms apart and never overlap;
`getPublic` sends no `Cookie` header even when a session exists; a redirect to another host throws
`ForbiddenHostError` and the cookie is not sent there; a 302 to `/about` throws `SignedOutError`;
a rotated `keep_alive` in `Set-Cookie` is written back before the method returns; a deleted cookie
is removed; a fourth redirect is refused; a slow response aborts at the timeout; no cookie or token
value appears in anything passed to the logger.

### Task 3 — Cache and problem service
`problems/cache.ts`, `problems/service.ts`.
The problem list loads the first time the sidebar or Open Problem… is opened. After that it
refreshes by itself only when one of those is opened and the saved copy is older than
`PROBLEM_LIST_TTL_MS`: at most one small request a day. It never refreshes on a timer or at
start-up, and a failed refresh keeps showing the saved copy.
**Checks:** the list is fetched once and reused within 24 hours; opening the sidebar with a
25-hour-old copy fetches once; activation alone makes no request; Refresh forces a fetch; problem
HTML is fetched once and then read from disk with the network unavailable; a problem number outside
the list is rejected without a request; an image over 5 MB or with a non-image content type is not
stored.

### Task 4 — Rendering
`render/sanitize.ts`, `render/math.ts`, `render/panel.ts`, and the Open Problem… command.
**Checks (unit tests):** `<script>`, `onerror=`, `javascript:` links, `<iframe>`, `<svg onload>`,
`style=` and `<form>` are all removed; a `data:` image is removed; relative image and document
links are rewritten as specified; `$a &lt; b$` renders as maths; a `$` inside an attribute is left
alone; invalid TeX falls back to text. **By hand:** problems 1, 6, 15 and 22 look right in light and
dark themes, and the Webview Developer Tools show no CSP violations and no network requests.

### Task 5 — Solution files and running
`solutions/files.ts`, `solutions/runner.ts`, Create Solution File and Run Solution.
**Checks:** with default settings the file for problem 15 is `0015-lattice-paths.py` in the solutions folder, with the
attribution line, and `0015-lattice-paths.js` when `language` is `javascript`; the slug of
`Su Doku` is `su-doku`, of `$2 \times 2$ Grids!` is `2-times-2-grids`, and a title with no letters
or digits gives `0015.py`; with both a `.py` and a `.js` present the lookup returns the one matching
the setting; problem 150's file
has the keep-private warning and problem 15's does not; an existing file is opened, not overwritten;
a relative `solutionsFolder` such as `../x` is rejected and `~/pe` expands to the home directory;
files are created in the solutions folder when a different folder, or none, is open; problem 22's data file lands in
its `data/` subfolder; a script that loops forever is killed at the timeout; Run is refused in an untrusted
workspace; a custom `runCommand` is passed as argv with no shell interpretation (test with a file
name containing a space and a `;`).

### Task 5b — Sidebar list and local solved status
`progress/store.ts`, `ui/problemTree.ts`, Mark as Solved, Mark as Unsolved, and the manifest
entries from section 5.7. Wire the problem tab's title-bar button.
**Checks (unit tests):** `ProgressStore` adds, removes, de-duplicates and fires its change event;
replacing the set with a site list reports exactly the hand marks that were dropped; `Recent` holds
the ten newest by publication date; `In Progress` lists exactly the unsolved problems that have a
local file and is absent when there are none.
**By hand:** the Euler icon appears in the Activity Bar; the header reads `0 / 1020 solved`; `All`
scrolls through all 1,020 with labels like `15 · Lattice Paths` and no level text anywhere;
hovering a group shows `n of m solved`; creating a solution file puts the problem under
`In Progress` with the pencil icon, and deleting the file takes it out again; clicking two different
problems gives two tabs, and clicking the first again focuses its tab; the inline button opens a
Python template beside the problem; Mark as Solved turns the icon green and lists the problem under
`Solved` while its file stays exactly where it was; Mark as Unsolved reverses both; no `solved` or
`unsolved` folder is ever created; with the network off, the list and already-opened problems still
work.

### Task 6 — Session and sign-in
`session/*`, Sign In, Sign Out.
**Checks (unit tests):** the pipe framing handles a message split across chunks and two messages in
one chunk; the lock blocks a second holder, recovers from a stale lock, and is released when the
callback throws; only the two allowed cookie names are ever stored. **By hand, with the owner's go-
ahead:** the window opens on the sign-in page; cancelling, closing the window and the timeout each
leave no browser process and no profile directory behind.

### Task 7 — Sync
`account/sync.ts` and its command; solved marks in the Quick Pick and the sidebar.
**Checks:** fixture progress page → correct list; a problem marked solved by hand that the site
does not list is unmarked and named in the notice; no file is moved or changed by a sync; a second
sync
inside 60 s is refused without a request; `PageChangedError` leaves the previous data intact; `SignedOutError` triggers the Open flow.

### Task 8 — Submit
`account/cooldown.ts`, `account/submit.ts` and its command.
**Checks (fake client):** Cancel on the modal sends nothing; exactly one GET and one POST per
confirmation; the POST uses the field name and token from that GET; a `solved` page sends no POST;
`wrong` starts a cool-down that still applies after re-creating the service from stored state;
`unknown` records nothing and starts no retry; a second submit while one is in flight is refused;
the answer value is absent from logs and from every file written.

### Task 9 — Hardening and packaging
Write `README.md` (what it does, "unofficial", exactly what is stored and where requests go, the
attribution and licence note, the publishing warning for problems beyond 100, how to sign out) and
`CHANGELOG.md`. Run `npm audit`. Run `vsce package` and list the `.vsix` contents.
**Checks:** the `.vsix` holds only `dist/`, `media/`, the manifest and the docs — no `src/`, tests,
fixtures or `node_modules`; `grep` of `dist/extension.js` finds no host other than
`projecteuler.net` in any URL the code requests; every item in section 4 is ticked off in writing,
each with the file and test that enforces it; `FEATURES` are both `false`.

### Task 10 — Live verification, with the owner
Stop and ask the owner to take part. With `EULER_COMPANION_DEV_FEATURES=sync,submit` in the
Extension Development Host:
1. Sign in through the launched window; confirm the browser and its profile are gone afterwards.
2. Sync; the solved list should match the owner's progress page.
3. Submit **the owner's own answer** to a problem the owner has solved themselves and not yet
   submitted. Do not choose the problem or the answer for them.
4. Sign out; the owner checks their Account page shows no persistent login from the extension.
Record what each of the unverified items in section 3 turned out to be, and update this file.

## 8. Done means

- All unit tests and the smoke test pass; `vsce package` succeeds.
- Reading, creating and running work with no account and no network after the first fetch.
- Every safety item in section 4 is tied to a test or a named manual check.
- Sync and submit are off in the packaged build, and task 10's findings are written down.
- A short report to the owner lists what was verified, what was not, and anything that differs from
  this plan.

## 9. Related files

- `GLOSSARY.md` — the project's vocabulary. Use these terms in code, UI text and commit messages.
- `docs/adr/0001-sign-in-through-a-dedicated-browser-window.md`
- `docs/adr/0002-account-features-hidden-until-approved.md`

Every design question raised with the owner is settled and written into the sections above. The
owner also decided: no paste-a-cookie fallback and no difficulty levels in version 1, solved status
never moves files, and the build runs in a fresh session opened on this folder.
