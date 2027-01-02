# Claude robots

What it does and where things are: [README.md](README.md). Rules for changing it:

- **Nothing personal in here**, not in code, tests, notes or commit messages: no names, clients, real project names, home folders or email addresses. Tests use `web-shop`, `bakery`, `blog` and `C:/Users/me`. The git hooks check it (`git config core.hooksPath .githooks`); never skip them, and never write the private word list into this repo.
- No fixed paths: `placeFrom` in `shared/rules.mjs` finds the folders, for the mod and the server.
- A rule that both the mod and the server go by stands once, in `shared/rules.mjs`, without Node and without `$`.
- Push a branch, open its pull request and merge it once the check on GitHub is green, without asking: the owner said yes to that for good. Never push to `main` directly, and never publish (make the repo public, a release) unless the owner asks for it.
- A pull request is tested on Windows only. Before merging a change to what differs between the systems (`placeFrom` in `shared/rules.mjs`, `hooks/system.ts`, `hooks/place.ts`, `server/lib/system.mjs`, `place.mjs`, `key.mjs`, how the server starts, the workflow) run `gh workflow run tests.yml --ref <branch>` and wait for the Mac too. Before a release, and before the next change is merged, look that the last run on `main` is not red: `gh run list --branch main --limit 1`.
- Load the `plugin-authoring` skill before changing the mod.
- A mod may hook an event without a matcher only once, so `hooks/register.tsx` holds the shared `session.start`.
- `$` may only be passed to functions declared at the top of a file.
- Pane and server belong together: change both, then `/reload-plugins` in each session (the owner types it; a mod can't) and restart the server on port 4600, only if its command line ends in `server.mjs --idle-exit 10`.
- A change to the mod or the server raises the version in `.claude-plugin/plugin.json`: by it a newer mod replaces an older server that still runs.
- Desktop drawing: the app ignores `position="relative"`. A Box is drawn (and clicked) above an absolute one only if it holds an absolute Box itself, so a layer behind needs an empty absolute child in the content after it. The mod tests don't notice: they press by key, not by place.
- Check with `npm test`, `claude plugin test .`, `claude plugin validate .` and the type check (README), then try it in a throwaway session with `--plugin-dir`, a copy on another port and a test board, never the live one.
