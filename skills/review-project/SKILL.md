---
name: review-project
description: Reviews the project of this session from one or more angles (bugs, security, features, speed, tests, design, simpler code, or everything) and adds what it finds to the project's to-do list, at most 10 items with priority and impact. Changes no code. Use when the Robots pane's Review button asks for it, or the person runs /robots:review-project.
argument-hint: one or more of bugs security features speed tests design simpler, or everything
---

# Review the project, suggest to-dos

The angles are in the arguments or the prompt, one or more; without any, take `everything`.

This only looks. Change no file, branch, setting or data, install nothing, and call no paid or outside service. Do it yourself, without subagents. Never open `.env` files or keys, and never write a secret into a to-do.

## 1. Know the project

- Read its CLAUDE.md and README, then its structure and the last 20 commits.
- Read its whole board with `mcp__robots__board` and `project` set to this project (its folder's name; `mods` for ~/.claude/mods), then once more with `status` `done` for the titles of all done tasks. What is on it, done tasks included, is not suggested again.

## 2. Look from each angle

| Angle | Look for |
| --- | --- |
| `bugs` | Features that exist and go wrong: unhandled errors, edge cases, wrong results, broken pages. Run the existing tests if they are quick. |
| `security` | Who can reach or change what they shouldn't, unchecked input, secrets in the code, old packages with known holes, personal data in logs. |
| `features` | What the people who use it would miss next, judged from what it does today. Small steps before big ones. |
| `speed` | What is slow or wasteful, measured where it can be. |
| `tests` | Important behaviour that no test would catch breaking. |
| `design` | Hard to read, find or use; phones; keyboard and contrast. |
| `simpler` | Code that is doubled, dead or harder than its job. |
| `everything` | The most important finds of all of these. |

With more than one angle, look from each of them while you read the same code. Start where a mistake would hurt most. Check each find in the code before it counts: read the place, and follow it to where it goes wrong. A guess is not a to-do.

## 3. Add the to-dos

At most **10** for all angles together, best first, whichever angle they come from. Fewer is fine, none is fine; never fill up the list. Put small finds with one cause into one to-do.

Add each with `mcp__robots__task_add`:

- `title`: what to do, in plain words, at most 70 characters
- `project`: this project; `status`: `todo`; `ref`: `review: <the angle it came from>`
- `kind`: `fix` for something wrong, `feature` for something new
- `priority`: how soon. `high`: it hurts now, or can at any time. `medium`: soon. `low`: when there is time.
- `impact`: how much it changes for the people who use it. `high`: most of them, or their data or money. `medium`: some of them, or often. `low`: few notice.
- `note`: what is wrong or missing and why it matters, where (`file:line`), and what would settle it, in 2 to 4 sentences. For a security hole in a public repository, name the place and the risk, not how to use it.

Most lists have few items that are `high` in both. Rate honestly, so that the labels help to choose.

## 4. Say what you found

A short list: number, title, priority, impact. Then what you did not look at. Start none of them: the person picks.
