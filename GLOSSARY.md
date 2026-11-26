# Euler Companion

An unofficial VS Code extension that lets a Project Euler member read problems, write and run their own solutions, and keep track of what they have solved.

## Language

**Problem**:
One numbered challenge published on projecteuler.net, identified by its number and title.
_Avoid_: Question, puzzle, task, challenge

**Solved**:
The state of a Problem once the site has accepted the member's Answer to it. The site is the authority; anything the extension shows is a copy of that fact.
_Avoid_: Done, completed, passed, accepted, AC

**Hand Mark**:
The member telling the extension that a Problem is Solved, without the extension having checked with the site. A Sync replaces every Hand Mark with what the site says.
_Avoid_: Manual solve, local solve, override

**Solution File**:
The single source file in the Solutions Folder that holds their own code for one Problem.
_Avoid_: Submission, script, code file, attempt

**Solutions Folder**:
The one dedicated folder on the member's machine that holds every Solution File, wherever they happen to be working.
_Avoid_: Workspace folder, project folder, output directory

**In Progress**:
The state of a Problem that is not Solved and has a Solution File.
_Avoid_: Attempted, started, draft, unsolved

**Answer**:
The short value a Problem asks for, which the member's Solution File prints as its last line of output. An Answer is the only thing ever sent to the site; code never is.
_Avoid_: Result, output, solution, guess

**Sync**:
Reading the member's progress from the site and making the extension's record of Solved Problems match it exactly.
_Avoid_: Refresh, pull, update status

**Account Features**:
Sign In, Sync and Submit Answer together: everything that acts on the member's Project Euler account. They stay hidden until the Project Euler team approves them.
_Avoid_: Online features, login features
