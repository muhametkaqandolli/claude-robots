# Claude robots

A mod for Claude Code. Two panes beside the chat: **Robots** shows your running sessions as robots, what each one does and which one needs you; **Tasks** is a to-do list per project that Claude keeps up to date. Give a robot a to-do and press Start.

It also has a page at <http://127.0.0.1:4600> with the same robots and your token use per day, model, project, skill and tool. Open it with "Open the dashboard" in the Robots pane: a bookmark works only until the server stops.

| Robot | Means |
|---|---|
| Working | Typing. The card says what it does |
| Needs you | Hand up: a question, a plan, or a call that waits for your permission |
| Done, your turn | Finished less than 30 minutes ago |
| Waiting | Finished its turn, but waits for something else than you, such as GitHub's checks or a command that still runs in the background |
| Failed | The last answer was an API error |
| Resting | Finished longer ago |

## Set up

It needs Windows or macOS, the Claude app and Node 20 or newer. Steps 1 and 2 also need the `claude` command (Claude Code for the terminal), which the app alone does not bring. There is nothing else to install: the server comes with the mod and starts by itself.

1. `claude plugin marketplace add <this folder>`
2. `claude plugin install robots@claude-robots`
3. Type `/reload-plugins` in each running session. `/robots` and `/board` open the panes.

Settings are in `~/.claude/robots/settings.json`; the file is optional:

| Setting | Means | Without it |
|---|---|---|
| `projects` | The folder that holds your projects, one folder each | `~/projects` |
| `board` | The file of the task board | `~/.claude/robots/board.json` |
| `sound` | A short sound with an alert | off; the pane has a switch |
| `open` | `false`: the panes stay closed when a session starts, until you type `/robots` or `/board` | they open by themselves |
| `background` | `false`: no moving lights and stars behind the robots | they move |

After a change to `projects` or `board`: `/reload-plugins`, and stop the server (it starts again by itself). After a change to `open` or `background`: `/reload-plugins`, or a new session.

Alerts need the server, which only starts where a Robots pane shows. With `open` off, open one once.

## What is where

- `hooks/`: the mod. `robots.tsx` and `tasks.tsx` are the two panes, `register.tsx` joins them, `place.ts` finds the folders, `system.ts` holds what Windows and macOS do differently (for the server: `server/lib/system.mjs`).
- `server/`: reads Claude Code's logs and answers the pane and the page. No dependencies. `server.mjs` decides who may ask and holds the table of routes, `lib/answers.mjs` has one function for each route, `lib/robots.mjs` puts the robots, their tasks and their queues together.
- `shared/rules.mjs`: what the mod and the server both go by: how the board's file and the settings are read, names, titles, the order of tasks, and which repo a worktree belongs to.
- `shared/robot.mjs`: the robots, drawn by the mod for the pane and by the page for itself.
- `skills/review-project`: what the Review button asks for.
- Your names, given tasks and board are in `~/.claude/robots`, never in here.

## Privacy

- The server answers only on this computer, and only your own account on it: the mod and the server share a key, `~/.claude/robots/key`, that no other account can read, and prove it to each other with every call (`server/lib/key.mjs`, `hooks/proof.ts`). The mod tells the server nothing before that. The page has a key of its own, which can look and open a session, nothing else, and ends with the server. It uses no tokens. The only outside service it asks is GitHub, through `gh`, for the state of pull requests.
- It reads `~/.claude/projects` (logs) and `~/.claude/sessions` (what runs now), and never writes there. Commands are never shown, only their description; of a hook, only its script or program.
- **For this repo:** `node tools/personal.mjs --all` finds home folders, email addresses and your own private words, one per line in `~/.claude/robots/private-words.txt`. Switch it on for every commit with `git config core.hooksPath .githooks`.

## Good to know

- Click a robot to open its session in the Claude app. A session in a terminal has no such link.
- "Written by Claude" is output tokens. "All, with cache" adds input and cache, which is mostly the same text read again.
- What it read is remembered in `~/.claude/robots/read-logs.jsonl`, so that the next start reads only the logs that changed and those of running sessions: ids, times, token counts and the names of models, projects, tools, skills, commands and hook scripts, never what a command or message says. All are read once more only after an update that changes how they are read (`READING` in `server/lib/logs.mjs`). The file can be deleted at any time.
- Claude Code logs only some hook runs, so the hook counts are too low.
- The log format is Claude Code's own and can change. Then fix `server/lib/logs.mjs` or `server/lib/live.mjs`.

## Names, to-dos and small robots

Names and to-dos are edited in the Robots pane; the website only shows them. Both are kept in `~/.claude/robots/crew.json`. If that file is ever damaged, the server starts with an empty one and keeps the old one beside it as `crew.damaged-….json`.

- **Asleep:** the Claude app ends quiet sessions when memory is short. Their robots stay, asleep, and a click opens the session again. A sleeping robot goes when its session is archived or deleted (the mod asks the app every 5 minutes), or after 3 days if it has no name and no to-do. A session in a terminal can't be opened again, so its robot goes when it ends. (`asleep` in `server/lib/crew.mjs`.)
- **Names:** a named robot stays however long its session sleeps.
- **To-dos:** the open tasks of the board, the ones that wait for someone else last. Give one to a robot: it leaves the list and shows on that robot's card. Press Start there: its session gets the task as a prompt, after the turn it is in. The session has to be running with the robots mod loaded.
- **Review:** a free robot of a project has a Review button: pick Bugs & security (missing tests too), Speed & simpler code, Design & features, or Everything. For a single topic, type `/robots:review-project security` in the session. Its session gets the prompt and follows the mod's skill `review-project`, which adds up to 10 to-dos with priority and impact and changes no code.
- **Titles** are one line of at most 200 characters, also in the prompt a robot gets. A longer new one stands in full in the task's note.
- **Where an organization manages Claude Code** (managed settings, or a Team or Enterprise login) it skips the board rules the mod adds to the system prompt. The descriptions of the board tools say them too.
- **What Claude reads:** the board tool gives a session its own project's tasks and only counts those of the others, to save tokens. It reads another project when it names it, and all of them when you ask about all.
- **The board file** is only written when all of it is understood. One that is not (no list of tasks, a task without an id, a later format, broken JSON) is left alone, and the Tasks pane says why.
- **Done long ago:** a task done more than 30 days ago moves to a second file beside the board's (`board.done.json`) with the next change, so that the board's own file stays small. The Tasks pane and Claude see it as before: it keeps its number and can be read, edited, reopened and deleted. That file is only ever added to, so a deleted or reopened task still stands in it; the board's own file says what counts. Back up both. What it held before its last change is in `board.done.bak.json`, should a write ever break off. A session that still runs a version before 0.5.14 doesn't see those tasks, and a change it makes can bring deleted ones back as done.
- **Edit:** open a task in the Tasks pane and press Edit to change its title, note, priority or impact. If another session changed the same words meanwhile, Save says so first.
- **Labels and order:** to-dos carry a priority and an impact (`high`, `medium`, `low`) and come in that order, in both panes and in the queue; one without labels counts as medium.
- **Take back:** puts a given to-do back in the list; not while its robot works on it. It also comes back when its robot is gone, but stays with one that sleeps.
- **Remove:** takes a to-do off the board, after a second press; not while its robot works on it.
- **Undo:** the last deleted task shows in both panes with an Undo button, also when a session deleted it. It comes back as it was, with its number, but no robot has it any more. The board file keeps the last 10 for a day; older ones go with the next change. A session that still runs a version before 0.5.7 drops them when it writes.
- **You are here:** the robot of the session you have open comes first, with a white frame.
- **Started in the session itself:** type "Start #206" in a session and the task goes to its robot as soon as the session moves it to doing on the board. The server sees that in the session's log. Only for a task of that session's project, and a task you take back by hand stays taken back. (`pick` in `server/lib/crew.mjs`.)
- **Why a robot stopped:** a session started with Start reports it at the end of its turn (the mod's tool `queue_task`): waiting for something, needs your answer, or finished. The card shows the reason and Open instead of Continue; the word is dropped once the session works again. Without a report the card says "Stopped, your turn", and Continue asks the session to go on, not to start over.
- **What a task is up to:** each to-do is a card that says what its robot does with it now: starting, working, needs you, stopped, or stopped on an error. Start is gone while its robot is busy with a task, and comes back as Continue when it stops. The prompt is sent again until the session confirms it, and never runs twice; if it never arrives, Start comes back after 30 seconds. (`nowOf` in `server/lib/crew.mjs`; the drawings and the moving background are in `hooks/art.ts`.)
- **Only in its own folder:** a task goes only to a session that runs in its project's folder in the projects folder (a git worktree in it counts, and one beside it in the projects folder), checked by the server for giving, Start, the queue and Review. A folder of the same name elsewhere doesn't count, and sessions in the projects folder itself take none. `~/.claude/mods` counts as the project `mods`. `general` is a board without a folder: move its task to a project, and a robot can take it.
- **Small robots:** the subagents a session has at work, until they finish or write nothing for 10 minutes.

## Task queue

A robot with two or more to-dos has "Run all, one by one". It takes them in board order, leaving out the ones that wait for someone else.

- The next task starts only after the session reported the last one finished (the mod's tool `queue_task`), or the board says it is done or waiting. A session that just goes quiet stops the queue there, with a message after a minute.
- A pull request that only waits for your approval counts as finished. The queue approves and merges nothing, and the session's own permissions stay as they are.
- From 80% of the 5-hour limit or 90% of the week no new task starts until the reset. A task under way goes on. The queue says when that is, and "Run anyway" lets it run past that limit until then; the other limit still holds it.
- "Next task" leaves the current one; "Stop the queue" lets it end by itself. Closing the session ends the queue.
- While its session sleeps, a queue pauses. Opened within an hour, it goes on; after that the queue ends, also when the computer was off, so that nothing starts by itself days later.

The rules are in `server/lib/queue.mjs`.

## Context, limits and resting robots

- **Context:** how full a session's context is, told by the robots mod in that session; empty until its first answer.
- **Limit guard (pane only):** from 80% of the 5-hour limit or 90% of the week, Start on a to-do asks once more.
- **Resting robots (pane only)** take one line; More shows the rest.

## Reload, open and close sessions

- **Needs /reload-plugins:** a robot says so when an installed plugin or mod changed after its session last loaded them. A minute after the last change every session gets one message too. You type the command yourself: Claude Code doesn't let a mod run it. Skills load by themselves. A mod in `~/.claude/mods` counts once it is installed from there (`claude plugin marketplace add`); before that, Claude Code doesn't load it.
- **New session** opens the Claude app in the project you pick; the app may ask you to confirm the folder. **Another folder…** opens it without one, so you choose it in the app. Its robot appears after your first message.
- **New project:** type a name in the pane, or tell Claude in any session to make it a project (the mod's tool `new_project`, which fills in a brief too). It makes the folder with an empty git repository and opens a session there.
- **Close** archives the session in the app, after a second press. Not for the session you are in, one that is working or waits for you, or one in a terminal.

## Pull requests and CI

A robot shows the pull request its session worked on last, and what it waits for: CI running or failed, a conflict, a review, a rule on GitHub that blocks it, an update from its base branch, or ready to merge.

- Claude Code writes the link between a session and its PR into the log (`pr-link`). Without a PR the robot shows the branch of the session's folder, unless it is `main` or `master`.
- The state comes from `gh pr view` with your GitHub login, only reading: every 30 seconds while something moves, else every 2 minutes. Of a check that ran twice, the newest run counts.
- An hour after the merge or close the PR leaves the robot.

## Mod and server

- It reports every 3 seconds, or every 9 while its pane is closed or behind another one, which calls wait for you and the plan limits (a call that starts to wait is told at once), and gets everyone's robots back (`POST /api/report`). Without it, "Needs you" also has a 15-second guess and the plan limits are missing.
- **Alerts:** a message in your other sessions when one needs you, stops on an error or finishes after at least 30 seconds of work, and once per window when a limit won't last (from 50% used). "Sound" in the pane adds a short sound of the system, played once by the server; It is off at first.
- **Steps:** "Step 3 of 5" comes from the plan Claude reports with `update_plan` or the usage band's `progress`, read from the logs.
- **Forecast:** the 5-hour limit goes by the last hour (after a restart of the server by the average since the window began), the week by its average so far.
- "Something else answers on port 4600": another program or another account's dashboard has the port, or an older version of this server still runs. Only one can have it; stop that one.
- When the pane is drawn and the server doesn't answer, it starts the server without a window. That server ends itself 10 minutes after the last question (`--idle-exit 10`). A dashboard page in a hidden tab asks every 30 seconds, for its title, and keeps no server running.
- **Reports:** each session tells the server about itself every 3 seconds, or 9 while its pane is hidden, and gets all robots and tasks back. While nothing changed the answer is only "same".
- **Updates:** a session with a newer mod ends an older server and starts its own, by the version in `.claude-plugin/plugin.json`. An older mod leaves a newer server alone, so sessions on different versions don't take turns. Not while a task is on its way to a session, nor for a server you started yourself.
- After an edit to the mod: `/reload-plugins`. After an edit to the server: stop it, or raise the version.
- Tests: `npm test` for the server and the check, `claude plugin test .` for the mod, `claude plugin validate .` for the plugin. GitHub runs all three, and a type check of the mod, on Windows for every pull request, and on Windows and macOS after a merge, where the newest one counts (`.github/workflows/tests.yml`). For a branch on both: `gh workflow run tests.yml --ref <branch>`.
- Type check: `node tools/types.mjs <path of claude.exe>` once per Claude Code version, then `npx --package typescript tsc --project .` (GitHub's TypeScript version is in the workflow).

## License

[MIT](LICENSE)
