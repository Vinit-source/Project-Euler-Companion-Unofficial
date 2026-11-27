# Test fixtures

## Fetched from projecteuler.net

Problem text in these files is from Project Euler (https://projecteuler.net) and is licensed
under CC BY-NC-SA 4.0 (https://creativecommons.org/licenses/by-nc-sa/4.0/).

Fetched once each on 2026-11-26 at about 23:34 UTC, without cookies, with the header
`User-Agent: euler-companion-vscode/0.0.1 (unofficial VS Code extension)`. The raw bodies are saved
unchanged.

| File | URL |
| --- | --- |
| `minimal-problems.txt` | https://projecteuler.net/minimal=problems (CRLF line endings, 1,020 problems) |
| `minimal-1.txt` | https://projecteuler.net/minimal=1 |
| `minimal-6.txt` | https://projecteuler.net/minimal=6 |
| `minimal-15.txt` | https://projecteuler.net/minimal=15 |
| `minimal-22.txt` | https://projecteuler.net/minimal=22 |
| `minimal-5.txt` | https://projecteuler.net/minimal=5 (a word with a hover explanation, `class="tooltip"`; fetched 2026-11-27 with User-Agent version 0.2.0) |
| `minimal-1021.txt` | https://projecteuler.net/minimal=1021 (no such problem) |

## Hand-written

Written by hand from the markup quoted in PLAN.md section 3. No signed-in page was fetched. The
pages around the quoted markup (navigation, headings, layout, tooltip text) are guesses, and the
"unattended" sentence is written from the start the plan quotes.

Every csrf token is fake (`FAKE_SIGNOUT_TOKEN_123`, `FAKE_ANSWER_TOKEN_456`). Every answer is the
placeholder `PLACEHOLDER`. Do not replace either with real values.

Every signed-in page holds the `<form class="csrf_form" method="post" action="sign_out">` form, and
every page holds the hidden "The page has been left unattended for too long…" sentence, as on the
real site.

| File | What it is |
| --- | --- |
| `problem-open.html` | `/problem=5` unsolved, with the answer form (`guess_5`). The sign-out form and the answer form have different tokens. |
| `problem-solved.html` | `/problem=1` solved: `Answer: PLACEHOLDER` and `Completed on …`, no form. |
| `minimal-solved.txt` | Signed-in `/minimal=solved`: problems 1, 7 and 15 with made-up solve times, one `id##YYYY-MM-DD HH:MM:SS` line each, CRLF, trailing line break. The shape matches the real reply seen on 2026-11-27 through the development probe; no real values. |
| `minimal-connected.txt` | Signed-in `/minimal=connected`: the made-up name `SomeMember`, no line break, as the real reply's shape. Signed out, both pages reply 200 with an empty body. |
| `submit-correct.html` | Reply to a correct answer to problem 1: phrase and `answer_correct.png`. |
| `submit-wrong.html` | Reply to a wrong answer: phrase and `answer_wrong.png`. |
| `submit-disagree.html` | The "correct" phrase with the `answer_wrong.png` image. |
| `submit-unattended-only.html` | A signed-in page with only the hidden "unattended" sentence. |
| `progress.html` | `/progress` with 20 problems in `grid_0` and `grid_1`, problems 1, 7 and 15 solved, heading `Solved 3 out of 20 problems (15%)`, and a `grid_levels` table repeating every problem. Problems 19 and 20 have no `t_N` class. |
| `progress-count-mismatch.html` | The same grid with the heading `Solved 4 out of 20 problems (20%)`. |
| `signed-out.html` | A public `/problem=5` page with no sign-out form. |

Some tests also build small pages inline, by editing these fixtures or from short strings.
