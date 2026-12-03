# Account Features stay hidden until Project Euler approves them

Project Euler's rules say nothing about tools that sign in, read a member's progress or submit answers, and the site locks or unlists accounts for behaviour it considers abusive. So Sign In, Sync and Submit Answer are built but switched off in released builds by a flag in the code, and are turned on only after the Project Euler team says they are acceptable. The switch is deliberately not a user setting: a setting would let any member enable something the site has not agreed to, at the risk of their own account.

## Consequences

- Version 1 works as a reader, runner and local tracker. Solved status comes from Hand Marks until Sync is enabled.
- If the team refuses, these features are removed, not left dormant.
- The owner emailed the team on 2026-11-27; no reply had arrived when this was written.

## Outcome (2026-12-03)

The team replied twice. The first reply pointed Sync to the lighter `minimal=` pages (docs/adr/0003). After the owner described how often the extension calls them, the second reply said the team had no issue with the extension submitting answers, likening it to using a browser inside VS Code, and offered help if another API call would be useful. Sync and Submit are therefore switched on in release builds from v0.4.0. The switch stays in the code, not in settings, so it can be turned off in a release if the team ever asks.
