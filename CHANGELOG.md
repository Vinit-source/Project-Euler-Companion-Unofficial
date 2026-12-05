# Changelog

## 0.5.2

- On Windows, a solution stopped at the time limit or by you is reported as killed (signal SIGKILL),
  as on macOS and Linux, instead of as "exit code 1".

## 0.5.1

- The README no longer has a Branding section.

## 0.5.0

First public release.

- **Problem list in the sidebar** with In Progress, All, Recent and Solved groups, and your progress
  in the header.
- **Open Problem…** finds a problem by number or title. Problems open in their own tab with typeset
  maths, and work offline once opened. A word the site explains on hover is followed by its
  explanation in parentheses.
- **Create Solution File** makes one Python or JavaScript file per problem in your Solutions Folder,
  with the problem text and its attribution in the header, and saves the problem's data files in
  `data/`.
- **Run Solution** from the ▷ button above the first line of a Solution File, or in the editor's title
  bar. It runs only in trusted workspaces, without a shell, and stops at a time limit; closing or
  reloading the window stops it too. On Windows, Python solutions use the `py` launcher, or `python`
  if it is missing. Program output goes to the **Euler Companion** panel and the extension's own log
  to **Euler Companion Log**.
- **Sign In** in a separate browser window with a fresh profile; the extension never sees your
  password.
- **Submit Answer** above a Solution File, or **Submit this answer** after a clean run. You confirm
  the exact answer once and it is sent once. A correct answer marks the problem solved; after a wrong
  one, the next submission waits 60 seconds.
- **Sync** picks up the problems you have solved on projecteuler.net: by itself at most once an hour
  when you open the sidebar or sign in, and whenever you click the Sync button.
- **Mark as Solved** and **Mark as Unsolved** for setting your solved list by hand. Your files are
  never moved or changed.
- Its icon is *e*<sup>*iπ*</sup> on navy; the sidebar shows the *e* with a dot.
