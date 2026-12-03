# Safety baseline: how each item is enforced

This checks PLAN.md section 4 against the code as of Task 9. "Unit" means a vitest test under
`test/unit/`. "By hand" and "Live" checks are still to be done with the owner (PLAN Tasks 6 and 10).
Status key: ☑ means the item is enforced in code and covered by passing automated tests. Any
by-hand or live check still pending is named next to it. ☐ means the item's main check is still
pending.

An independent review was run in Task 9. It was given only the code and section 4. It found no
item broken in normal use, and a number of weaker edge paths. The fixes are listed at the end.

| # | Item | Enforced in | Tested by | Status |
|---|---|---|---|---|
| 1 | Sign-in only in a browser the extension launches with its own temporary profile | `src/session/loginWindow.ts` (`signInWithBrowser`, `browserArgs`); `src/extension.ts` (`signIn`); `browserPath` is machine-scoped in `package.json` | Unit: `session/loginWindow.test.ts` "spawns the browser with a private temporary profile, a pipe and no shell" | ☐ Unit passes; by-hand Task 6 pending |
| 2 | `--remote-debugging-pipe`, never a port; profile `0o700`, deleted when the window closes | `loginWindow.ts` (`browserArgs`, `chmod 0o700`, `finally` clean-up, `removeStaleProfiles`, `Target.targetDestroyed` → closed); `extension.ts` (`deactivate` aborts a sign-in) | Unit: `loginWindow.test.ts` "uses a pipe, never a port…", the profile-removal checks in `afterEach` for every case (success, timeout, cancel, closed, last page closed, spawn failure), "removeStaleProfiles…" | ☐ Unit passes; by-hand Task 6 (cancel / close / timeout leave no process or profile) pending |
| 3 | Only the two cookies are stored, in SecretStorage; never the password | `src/session/store.ts` (`sanitizeCookies`, `write`); `src/site/client.ts` (Set-Cookie applied for allowed names only) | Unit: `session/store.test.ts` "stores only the two allowed names with valid values", "filters unexpected names…"; `site/client.test.ts` "ignores Set-Cookie for other names" | ☑ |
| 4 | Cookies only to `https://projecteuler.net`; at most three redirects, by hand, same origin | `src/site/urls.ts` (`isAllowedUrl`, `siteUrl`); `client.ts` (manual redirects, host check before each hop, `MAX_REDIRECTS`) | Unit: `site/urls.test.ts` (http, other hosts, `projecteuler.net.evil.com`, port, userinfo); `client.test.ts` "throws ForbiddenHostError on a redirect to another host and never sends the cookie there", "follows three redirects and refuses a fourth", "sends no Cookie header even when a session exists" | ☑ Also checked on the real VS Code extension host, against loopback servers (`src/test/extension.test.ts`): `redirect: "manual"` returns the raw 302 and never contacts the target, and `getSetCookie()` works. Live: the real site's redirect targets (Task 10) |
| 5 | Sign Out posts the site's own form, then deletes the cookies | `extension.ts` (`signOut`: GET `/about` → `parseSignOutToken` → POST `/sign_out`; `clear()` inside the lock, and also when the request fails) | Unit: `site/parse.test.ts` (`parseSignOutToken`); the command itself is VS Code-side | ☐ Live (Task 10, step 4): owner checks the Account page |
| 6 | Nothing solves, bypasses or automates a CAPTCHA | No CAPTCHA code anywhere. The member fills the sign-in form; CDP use is limited to `Target.setDiscoverTargets`, `Storage.getCookies`, `Browser.close`. `site/parse.ts` refuses to post an answer form that has any field beyond the answer, the token and an unnamed submit button | Unit: `parse.test.ts` "parseProblemPage fails closed on unexpected form fields" | ☑ |
| 7 | Modal confirmation of the exact answer; one confirmation, one request; no retries; unclear reply records nothing | `src/account/submit.ts`; `src/answer.ts` (printable ASCII only, so the modal shows exactly what is sent); `client.ts` (no retries; any redirect after a POST becomes a GET without the body) | Unit: `account/submit.test.ts` "sends nothing when the modal is cancelled", "makes exactly one GET then one POST…", "an unknown (disagreeing) reply records nothing…", "a POST that throws records nothing and is not retried"; `submit.test.ts` "SubmitService with a preset answer…" (the post-run "Submit this answer" button still needs the modal; refused during the cool-down); `answer.test.ts` "only printable ASCII is sent"; `client.test.ts` "follows a 307 after a POST as a GET with no body" | ☑ Also checked on the extension host: a 307 after a POST is returned, not re-posted. Live: the real reply markup for correct and wrong (Task 10) |
| 8 | A wrong answer starts a 60-second cool-down that survives reloads | `src/account/cooldown.ts` (globalState expiry plus a mirror file in globalStorage, so other windows see it immediately); `submit.ts` re-checks inside the session lock | Unit: `account/cooldown.test.ts` "still applies after re-creating the Cooldown…", "a second window with its own (stale) state sees a cool-down…"; `submit.test.ts` "wrong starts a cool-down that survives re-creating the Cooldown and the service…" | ☑ |
| 9 | Problem HTML sanitised against an allowlist; webview with scripts disabled | `src/render/sanitize.ts` (allowlist); `src/render/panel.ts` (`enableScripts: false`, `enableForms: false`, `enableCommandUris: false`); `src/render/page.ts` (CSP `default-src 'none'`) | Unit: `render/sanitize.test.ts` (script, `onerror`, `javascript:`, iframe, `svg onload`, `style=`, form, `data:` image); `render/page.test.ts` "has exactly the planned CSP", "contains no script…" | ☑ Unit. By hand Task 4: Webview DevTools show no CSP violations and no network requests (pending) |
| 10 | Solution code: trusted workspace only, explicit command, no shell, timeout | `src/solutions/runner.ts` (`shell: false`, process-group kill at the timeout and when a run ends); `extension.ts` (`isTrusted` check; command only); `package.json` (`runCommand` is machine-scoped and restricted in untrusted workspaces) | Unit: `solutions/runner.test.ts` "is refused in an untrusted workspace and spawns nothing", "passes a custom runCommand as argv with no shell interpretation", "kills a script that loops forever, and its grandchild, at the timeout", "does not hang when a finished script leaves a background process…" | ☑ (Windows tree-kill untested) |
| 11 | No telemetry; no host other than `projecteuler.net` | `client.ts` is the only network code; the sign-in browser starts with `--disable-background-networking --disable-component-update --disable-sync --no-pings` | Task 9 bundle check: `grep` of the minified `dist/extension.js` finds `https://projecteuler.net` as the only requested URL. The other URL strings are KaTeX's SVG/MathML namespaces and library warning text. There is no `http`/`https`/`net`/`tls` require; the only `fetch` is the injected `globalThis.fetch` | ☑ |
| 12 | Confirmed answers never written to disk; solved status only in extension storage; never moves or changes a file | `submit.ts` (never logs or stores the value); `src/progress/store.ts` (globalState only); no code path touches files on a status change | Unit: `submit.test.ts` "keeps the answer out of every log line and out of stored state", "writes no files…"; `account/sync.test.ts` "moves and changes no file…" | ☑ for the extension's own writes. **Owner decision:** Run Solution's stdout goes to the *Euler Companion* output channel (PLAN 6.4 "Running"), and VS Code saves output channels in its log folder, so a printed answer reaches disk there |
| 13 | No install scripts, no runtime downloads, lockfile committed | `package.json` has no install lifecycle scripts; runtime dependencies (`sanitize-html`, `katex`, `node-html-parser`) have none and are bundled; `package-lock.json` is committed; the browser finder only looks for installed browsers | `npm audit --omit=dev`: 0 vulnerabilities. `.vsix` contents: `dist/`, `media/`, manifest and docs only | ☑ |
| 14 | Sync and submit ship switched off *(superseded 2026-12-03: approved by the Project Euler team, on from v0.4.0; docs/adr/0002 "Outcome")* | `src/features.ts` (`FEATURES = { sync: true, submit: true }` since v0.4.0; the env override is read only in Development or Test mode); command handlers check the flag; `package.json` `when` clauses | Unit: `features.test.ts` "ships with sync and submit switched on…", "uses the release switches outside development…"; minified bundle contains `sync:!0,submit:!0` since v0.4.0 | ☑ |

## Changes made after the Task 9 review

- **Item 2:** sign-in profiles left by a crash or quit are deleted on activation and before each
  sign-in. `deactivate()` aborts a sign-in in progress. Closing the last browser window ends
  sign-in as `closed` (macOS keeps the browser process alive). Snap Chromium (`/snap/bin/chromium`)
  was dropped, because a snap uses a private `/tmp` that the extension could not clean.
- **Item 5:** cookies are cleared inside the session lock, so another window cannot write them
  back. "Signed out" is reported only if the site's reply no longer shows the sign-out form.
- **Item 6:** an answer form with any unexpected field is `unknown`, so nothing is posted.
- **Item 7:** answers are limited to printable ASCII, which rejects zero-width and bidi characters.
- **Item 8:** the cool-down is mirrored to a file, so a second window cannot submit during it.
- **Item 10:** `runCommand` is machine-scoped. When a run ends, background processes it left are
  killed (POSIX).
- **Item 11:** the sign-in browser starts with flags that turn off its background traffic.
- At most 20 images are downloaded per problem.

## Changes made in v0.2.0

- Sync reads `minimal=solved` and the sign-in check reads `minimal=connected` instead of the
  585 KB `/progress` page, as the Project Euler team suggested (docs/adr/0003). Both requests use
  the same client, so items 3, 4 and 11 are unchanged: cookies go only to `projecteuler.net`, with
  redirects followed by hand. `parseMinimalSolved` fails closed. A "signed out" reading is
  confirmed with `/about` before the session is cleared. Tests: `site/minimal.test.ts`,
  `account/sync.test.ts`. The member's name is never logged.

## Changes made in v0.3.0 (release preparation)

- The development-only `minimal=` probe and its start-up switch were removed. The installed
  extension contains no development-only commands.

## Changes made in v0.4.0

- **Item 14:** the Project Euler team approved Sync and Submit, so `FEATURES` is `{ sync: true,
  submit: true }`. Every other item applies unchanged to the now-shipping account features. Tests:
  `features.test.ts` "ships with sync and submit switched on…"; the extension-host CodeLens test now
  expects the Submit Answer button.

## Changes made in v0.4.2

- **Item 7:** a signed-in problem page with no answer form is no longer "not recognised". Submit
  asks `minimal=solved` and, if it lists the problem, reports it as already solved. Nothing is
  posted either way. Tests: `submit.test.ts` "a signed-in page with no answer form…".

## Changes made in v0.5.0 (production review)

An independent production-readiness review found no security blocker. Fixed:

- **Item 10:** a running solution is killed when the window reloads or closes (`deactivate`), and
  only one runs at a time. Windows defaults to `py -3`, then `python`, and treats the Microsoft
  Store's placeholder `python` (exit code 9009) as "not installed".
- Solution File paths are compared with `samePath` (Windows drive-letter case, case-insensitive
  file systems), so the buttons and save-before-run work with Windows' default folder.
- Submit offers Sign In before asking for the answer, so a signed-out member is not asked twice.
- A failing SecretStorage (Linux without a keyring) is treated as signed out, not an unhandled
  rejection.
- **Item 12:** the extension's log has its own panel, **Euler Companion Log**, apart from program
  output. The README states exactly what the log contains (request paths and results, never names,
  cookies, tokens, answers or the solved list).
- The empty sidebar shows a loading message with a Refresh link; concurrent list loads share one
  request; Sign In and Sign Out appear in the Command Palette only when they apply; "Submit this
  answer" is not offered for the template's `None`/`null` output.

## Known limits, not fixed

- KaTeX output is added after the allowlist pass, as the plan specifies ("Sanitise first, then
  render maths on text nodes only"). It contains `svg`, `math` and inline `style`. Safety there
  rests on KaTeX's `trust: false` default, scripts being off, and the CSP.
- Request spacing (1.5 s) and the Sync interval apply per VS Code window, not across windows.
- No cool-down starts when a POST was sent but the reply was unclear, or the request failed after
  sending. This follows the plan ("unknown → record nothing").
- Stale-lock removal is check-then-act. Two windows could both take a lock that a crashed window
  left behind, in a narrow race.
- Chrome's password manager is not turned off in the temporary profile. If the member saves the
  password there, it is deleted with the profile.
- Launching the browser over a pipe on Windows and Linux is unverified (PLAN section 3). Linux
  `/usr/bin/chromium-browser` may be a snap wrapper on Ubuntu.
