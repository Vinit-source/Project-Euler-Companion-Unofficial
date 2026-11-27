# Changelog

## 0.2.4 (unreleased)

- The **Sync Solved Status** button is back to its circular-arrows icon, at the owner's request.

## 0.2.3 (unreleased)

- The **Sync Solved Status** button in the Problems view now shows a double tick instead of
  circular arrows, so it is no longer confused with **Refresh Problem List** beside it.

## 0.2.2 (unreleased)

- The extension has its own icon: a lowercase *e* drawn in "solved" squares. It shows in the
  Extensions view and on the Marketplace, with a matching dark Marketplace header. The sidebar icon
  is unchanged. The artwork is original and uses nothing from Project Euler's logo.

## 0.2.1 (unreleased)

- A word the site explains on hover, such as "evenly divisible" in Problem 5, is now followed by
  its explanation in parentheses, both in the problem tab and in new Solution Files: "evenly
  divisible (divisible with no remainder)". Before, the two ran together. Existing Solution Files
  are not changed.

## 0.2.0 (unreleased)

- Sync now reads Project Euler's small `minimal=solved` page, the list of solved problems,
  instead of downloading the 585 KB progress page. The Project Euler team suggested it. The check
  after signing in uses `minimal=connected`. The progress page is no longer requested.
- Before Sync deletes a stored session as signed out, it confirms on the site's About page.
- The development-only probe can run once at start-up when `EULER_COMPANION_DEV_PROBE=1` is set.

## 0.1.1 (unreleased)

- Development builds only: **Euler: Probe minimal= Pages (development only)** fetches
  `minimal=connected`, `minimal=solved` and `minimal=profile` once each with the stored session and
  logs only the shape of each reply (lengths and punctuation, never values). It exists to check the
  pages the Project Euler team suggested for Sync. Installed builds do not register it.

## 0.1.0 (unreleased)

- When Sync is switched on and you are signed in, the solved list syncs by itself the first time
  the Euler sidebar is opened in a window, and right after you sign in. It is skipped if any window
  synced in the last hour, it never opens the sign-in browser, and it is silent unless something
  needs your attention. The Sync button still syncs on demand.

## 0.0.6 (unreleased)

- When Sync is switched on, the Problems view's title bar has a **Sync Solved Status** button.

## 0.0.5 (unreleased)

- When a problem page is not recognised, Submit still sends nothing, and now writes an outline of
  the page to the Euler Companion output panel: its forms, field names and types, and whether the
  solved markers are present. The outline never contains an answer, a token or any page text.

## 0.0.4 (unreleased)

- When Submit is switched on, a run that exits normally offers **Submit this answer** with its last
  line of output. It opens the usual confirmation dialog without the answer box, and nothing is
  sent unless you confirm. It is not offered after a crash or timeout, or for a problem marked
  Solved.

## 0.0.3 (unreleased)

- Development and test builds can switch on the account features for testing, so the Submit
  Answer button can be checked. Installed builds are unchanged: Sync and Submit stay off.

## 0.0.2 (unreleased)

- Each Solution File has a **Run Solution** button above its first line and in the editor title
  bar, with **Submit Answer** beside it when that feature is on.
- The extension now starts when a Python or JavaScript file is opened, so these buttons appear
  without opening the Euler sidebar first. Starting makes no network request.

## 0.0.1 (unreleased)

First version.

- Sidebar problem list with In Progress, All, Recent and Solved groups, and progress in the header.
- Open Problem… search; problems open in their own tab with typeset maths, and work offline once
  opened.
- Create Solution File (Python or JavaScript) in one dedicated Solutions Folder, with the problem
  text and attribution in the header, and the problem's data files in `data/`.
- Run Solution in trusted workspaces, without a shell and with a time limit.
- Mark as Solved and Mark as Unsolved, stored in extension storage. Files are never moved or
  changed.
- Sign In, Sync Solved Status and Submit Answer are built but switched off until the Project Euler
  team approves them.
