# cc-tuner plugin

Sets a repository up for agent work and carries a task from an approved spec to a merged pull
request. One install, no per-project copies to drift.

## Skills

Six skills: `setup`, `spec`, `run`, `verify`, `deep-review` and `delivery`.

### Repository instructions

`/cc-tuner:setup install agent-rules` puts a short block at the top of the root `AGENTS.md` (or a non-empty
`AGENTS.override.md`) that tells agents to read the repository's rules first.
`/cc-tuner:setup install instructions` audits `CLAUDE.md`, `AGENTS.md` and `.claude/rules/` and proposes a rebuilt
version. Details: [setup](skills/setup/SKILL.md#1-agent-rules-discovery), nodes 1 to 2.

### Statusline

A two-line usage statusline. Plugins can't register a statusline, so the statusline node of
`/cc-tuner:setup` copies the script to `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/cc-tuner-statusline.sh`
and wires it into the user's `settings.json` with a backup, offered rather than assumed
(`doctor statusline` and `remove statusline` also exist):

```
/cc-tuner:setup install statusline
```

```
➜ my-project git:(main) S:2 M:1 U:4 | Opus 4.8 xhigh | 1h12m
 | 5h:66%[▓▓▓▓▓░░░]>23:30  7d:9%[▓░░░░░░░]>17:00 | ctx:8%[▓░░░░░░░░░] | plan 3/7 · 2 in progress | subagents: 2 sonnet · 1 opus
```

- **Line 1**: current directory, git branch with staged / modified / untracked counts (`✓` when
  clean), model and reasoning effort (when the model exposes it), session duration.
- **Line 2**: the rate-limit windows the plan has (utilization, bar, local reset time), then
  context-window usage, then the models of the subagents running now. Bars turn yellow at 50% and
  red at 80%. A plan without a 5-hour window shows only `7d`.

**Rate-limit data.** Claude Code's statusline payload carries `rate_limits.five_hour` and
`rate_limits.seven_day` ([docs](https://code.claude.com/docs/en/statusline)) for eligible claude.ai
Pro/Max accounts after the session's first API response; the script renders straight from it and
touches no credentials or network. A missing window is hidden, never shown as `0%`. Only when the
payload has no `rate_limits` at all does it fall back to Claude Code's OAuth usage endpoint
(`api.anthropic.com/api/oauth/usage`), cached for 5 minutes behind a best-effort `mkdir` lock. That
endpoint is **unofficial**: Anthropic does not document it and may change or remove it, and if it,
the token or a dependency is unavailable the rate-limit segment is dropped while the rest renders.
The token is read locally — macOS Keychain (`Claude Code-credentials`) or
`~/.claude/.credentials.json` elsewhere, honouring `$CLAUDE_CONFIG_DIR` — and sent only to
`api.anthropic.com`.

**Subagent models.** The payload does not name running subagents, so cc-tuner's mod writes their
models to `<config dir>/cc-tuner/subagents/<session id>` and rewrites the file every 5 seconds while
any runs. The script shows that text unless the file is empty or older than 30 seconds, which is how a
crash or a reload clears the segment; `refreshInterval` in `settings.json` redraws the line while the
session waits. Without this statusline the mod pins the same text under the prompt.

**Plan progress.** While a session runs a plan, the mod writes `plan <ticked>/<total> · <k> in progress`
to `<config dir>/cc-tuner/progress/<session id>` on each claim and task update, and empties it when the
run is released; the script shows it before the subagent models. Without this statusline it joins
the same status entry. Git change counts
are reused for 30 seconds per directory and branch, since the timer would otherwise repeat the scan;
the branch name is read on every render.

**Requirements.** `bash`, `jq`, `git`; the OAuth fallback also needs `python3`. Every payload field it
reads is from Claude Code's documented statusline payload.

**Customizing.** Edit the installed copy: colours, thresholds and bar length are in `make_bar`, the
cache TTL is `USAGE_CACHE_TTL` (300 s), and each segment function (`git_info`, `model_info`,
`duration_info`, `usage_info`, `context_info`) can be dropped from the final `printf`. Re-running
install after a plugin upgrade replaces the copy and keeps an edited one beside it as
`cc-tuner-statusline.sh.bak-<time>`.

### SDLC rule

The always-on rules (never force-push the target, stage by path, branch and commit format, PR
linking) install per repo via the SDLC node of `/cc-tuner:setup`, since plugins can't ship
`.claude/rules/*`: a versioned template, repo-specific deltas in `sdlc.local.md`, and a
diff-and-ask for a hand-maintained copy. The procedures — pre-PR checklist, cleanup after a merge,
stacked-PR merges, the spec lifecycle, board recipes and the case studies behind the rules — are
`/run`'s references (`skills/run/references/sdlc.md`, `board.md`, `local-issues.md`,
`case-studies.md`), read when `/spec` or `/run` reaches that step.

Previews, dedicated MCP servers and test containers run as Bash background tasks, which Claude Code
stops when the session exits. A `/clear` does not stop them, so the plugin's hooks module
(`hooks/register.ts`, a Claude Code mod) stops the ones Bash started in the cleared conversation, except a task the guard keeps (see
[Sessions of one product](#sessions-of-one-product)).
The same module refuses a Bash command that would print secret values into the transcript: a bare `env`,
`printenv`, `set`, `export`, `declare` or `typeset`, or `cat`/`head`/`tail`/`less`/`more`/`bat` of a `.env`
file, also in a subshell, `$(…)` or `bash -c`. Output sent to a file or piped into `wc`, `grep -c` or
`grep -q` passes. The refusal names commands that print no value. It guards against the common accident and
is no boundary: `grep . .env` still prints the file.

### `deep-review`

A read-only review for large, cross-boundary or sensitive candidates, replacing the ordinary
advisory pass. Restricted `cc-tuner:deep-review-lens` agents, one per lens, read prepared diff files; the session
that dispatched them validates the findings and coverage. Blind spots asks what the user and the spec did not consider;
its findings are questions for the user, never blockers. The [deep-review procedure](skills/deep-review/SKILL.md) owns
the lenses, their models, the sharding of a large diff and the lens limit.

### `verify`

A stage of `/cc-tuner:run` and `/cc-tuner:delivery`, and a skill you can invoke on its own. It reads the spec's acceptance
criteria and the diff, finds what the repository already provides (test commands, fixtures, runbooks, a
dev server, a database, a browser tool), picks the instrument each behaviour needs, runs it, and
records **what was observed**, each line tagged with its instrument (`[browser]`, `[api]`, `[test]`,
`[cli]`) or marked `NOT PROVED`. `/run` runs this stage in a subagent and takes back only the record. Steps:
`skills/verify/SKILL.md`.

### `delivery`

The last stage of `/cc-tuner:run`, and a skill to start on any pull request, with or without a spec. The
request sets where it stops: the PR's state (read-only), its comments, ready, or merged. An agent about to offer a
merge starts it too, read-only, so the offer says which reviews ran. It takes the
candidate through the advisory and required reviews, their fixes, CI and the merge, then reconciles the
issue, branches and worktrees. Between review rounds it runs focused checks; it also decides when the full
suite runs. Its report names each review that ran, on which commit, and each
that did not. It owns which writes a request for a PR, `--auto` and a request to merge each allow. GitHub merges go through `scripts/merge.sh`; GitLab and local repositories follow the routes in
`skills/run/references`. Steps: `skills/delivery/SKILL.md`.

## /spec and /run

`/cc-tuner:spec <issue | description>` reads the code, creates the task branch and interviews you about open
decisions. A read-only Opus agent looks for Blind spots in the draft; its questions go to you. You approve the
spec and its slices once. Before that you see the feature as a prototype on a `prototype/<name>` branch or as a
visual spec, one HTML page, when the change calls for one. `/cc-tuner:spec --groom <issue>` only records decisions
in the issue.

`/cc-tuner:run [--auto | --local-only] <spec>` implements, verifies and reviews the task, then delivers it as far as
you allow: [Allowed writes](skills/delivery/SKILL.md#allowed-writes) says what each request covers. When
commits are reserved for the user, it works in the checkout and hands over the diff and evidence.

Implementation units have a 300-turn cap and return unfinished work to the orchestrator. Deep-review
lenses have read-only tools and a lens limit. The orchestrator may split and reassign
slices while preserving scope and acceptance. See `skills/run/references/placement.md`.
Unattended execution continues only while every gate is green, and never waives a missing or failed one. Deploy,
publish and migration remain forbidden.

Run progress lives in the saved plan file (its `- [x]` ticks) and in Claude Code's task list; there
is no state file. The task list survives `/compact` and resume unchanged. A new session (`startup` or
`/clear`) starts with an empty list, and a `SessionStart` hook asks the agent to rebuild it from the branch's plan, emitting the unfinished slices with their blocking edges and any open checkbox outside a slice. It only asks: a command hook cannot call
`TaskCreate`. Under managed settings, or in a Team or Enterprise organization, Claude Code may not pass its text to the
model; start `/cc-tuner:run` with the spec path then.

One thing checks rather than advises. `scripts/merge.sh [--check-only] [--ci <mode>]
[--review none:<reason>] <pr> <squash|merge> <candidate-sha> [review-thread]` re-reads the companion's exact-candidate approval, the public verdict,
CI and the head SHA, refuses unless they agree at that commit, and pins the head with
`--match-head-commit`. It also refuses a candidate without the target's current tip and a PR on which you or a
colleague requested changes; `--check-only` reports a merge GitHub itself blocks. `--ci` takes the spec's mode; [the CI policy](skills/run/references/local-ci.md)
defines the modes. No mode lets a check it reads fail; a skipped check does not count either way, and at least one must pass.
A pull request with neither a plan nor a named review is refused, drafts are refused until marked ready,
and `--unmanaged` merges a pull request with no plan and no named review without any check.

cc-tuner's hooks see only the agent's own tool calls, so a raw CLI call, the merge button on
github.com, `git push` and the REST API can all bypass `merge.sh`. It is workflow discipline, not a
local security boundary.

### Heavy checks

[Heavy checks](skills/run/references/placement.md#heavy-checks) go through `scripts/heavy.sh`, whose
machine-wide slots limit how many run at once across sessions: one slot per 8 GB of RAM (at least 1),
an e2e run holds two, waiters start in arrival order. While the system reports memory pressure a check
waits at most `CC_TUNER_HEAVY_MEM_WAIT` seconds (default 600), then starts with a warning, and for the
next 600 s checks skip that wait. Under the `warn` level, which a laptop in daily use reports for hours, it
waits only while another heavy check runs. `--log <file>` keeps the whole output and prints its end. A check waits for a slot at most `CC_TUNER_HEAVY_WAIT` seconds
(default 1800), then starts without one, also with a warning. `CC_TUNER_HEAVY_SLOTS` overrides the
slot count, in slots of weight; set it user-wide, since sessions with different values see different
capacities.

**The barriers.** Each `peers_claim` adds its plan to the session's run record, kept until
`peers_release` with `run: true` or a `/clear`. While it is held, the mod refuses, for the orchestrator and every subagent:

- a heavy command run without `heavy.sh`, as listed in the repository's
  `.claude/cc-tuner/heavy-commands` (format and matching: `skills/setup/SKILL.md`, Heavy commands).
  The refusal names the plan's `target_test` and a `CC_TUNER_ACK=<key>` prefix that lets the command
  through;
- completing a `Slice <n> — ` task whose slice has no `Evidence:` line naming a commit of the branch.

Either lets the call run when it cannot read what it needs. The heavy-command match reads words, not
meaning: a guard against forgetting, not a sandbox.

### Delivery routes and the tracker

`/spec` records the repository's `host:` (`github`, `gitlab`, `local` for no remote, or `other`), which
`scripts/setup/host.sh` reads from the remote URL without a network call; `/run` checks it again. On GitHub
delivery is `merge.sh`. On GitLab and with no remote, `delivery` follows a delivery route shipped with the plugin
(`skills/run/references/route-<host>.md`), so a candidate cannot edit its own gate; on another host the
route is the user's own description. The repository keeps only a short key block in
`.claude/rules/sdlc.local.md`, written by `/cc-tuner:setup install delivery-route` and checked by
`scripts/setup/route.sh`. A missing or stale route blocks publication while local work continues.
For a request without a spec, `preflight --no-spec` accepts a missing GitLab or local block and uses
the bundled route. Destination and login checks still apply. The agent performs the route's checks
and must stop if the MR changes target, even when the commit stays the same.

Where issues live comes from `docs/agents/issue-tracker.md`, which `/setup-matt-pocock-skills` writes; the
spec's `tracker:` is `gh`, `glab`, `local` (markdown files under `.scratch/`), `other` or `none`. `/spec`
asks once when the file is absent. Boards stay GitHub-only.

### Sessions of one product

The hooks module keeps a record per live Claude session in `~/.cache/cc-tuner/sessions`. Sessions of one
repository, or of repositories sharing a `product` key, are peers. Before each tool call a guard allows,
notes (the call runs) or stops, naming what is at stake, the safe way and the ack.

**Uncommitted work is saved first.** Git does not record who changed a file, and the guard does not work out which files a
command reaches. Before a git command that can discard (`reset --hard` or `--merge`, a `checkout`, `switch` or `restore` that
overwrites files, `clean`, `git rm -f`, `--abort` and `--skip`, `worktree remove`, `gh pr checkout --force`) every
changed and untracked file of the checkout goes into a commit under `refs/cc-tuner/saved/`, shaped like a stash entry. `rm`
saves what it names. The index, the worktree, HEAD, reflogs and the stash list stay as they are, and the command runs. A note
names the files this session did not change with Edit or Write, once an hour for the same state:

```
git -C <checkout> restore --source=refs/cc-tuner/saved/<id> -- <file>
```

A removed worktree comes back with `git worktree add`, a dropped stash entry with `git stash apply`; the note has the command.
One save takes every tracked change and then the untracked files that fit in 5000 files and 200 MB. A file
that cannot be read stays out. A note names what was left out, at every call.
The same content keeps its ref for a day. A new save deletes refs older than 14 days and keeps, of the others, those a note
named in the last day, the newest 50 it named, and the newest 10 it did not (`-own`). List them with
`git for-each-ref refs/cc-tuner/saved`.

Stops:

- Next to a peer that wrote in the same checkout in the last two hours: a branch switch, `rebase`, `merge`, `pull`,
  `reset --keep`, and a discard or a stash of a changed file that peer edited. A git command that names plain paths puts only
  those at stake; one without paths, or with a pattern, every changed file.
- What cannot be saved: ignored files that `clean -x`, `clean -X` or `stash -a` takes, an untracked file left out of the save
  that `clean`, `rm`, a reset or a forced branch switch may take, a save that failed. Ignored names that an install, a build or a tool brings back do not count, such as
  `node_modules`, `vendor`, `dist`, `*.log` or a cache. `rm` and `worktree remove` stop only for ignored settings (`.env*`,
  `*.local`, `*.local.*`), keys, certificates and databases that no other worktree has with the same bytes at the same path.
- A reset or forced branch change that could overwrite an untracked nested repository. The parent cannot save its files.
- Removing a repository or its `.git` with uncommitted changes, commits on no remote or a stash. A local tag does not prove a commit is on a remote.
- A discard that recurses into submodules, which the guard does not inspect.
- Push or PR while HEAD is not the branch this session was last on or moved to; the ack makes HEAD that
  branch.
- A peer's worktree removed, its remote branch deleted or force-pushed, its process killed.
- Bash stopping a shared resource another session uses: the agent can acknowledge that specific stop.
- `TaskStop` for a shared task in use, or a tool leased exclusively to another session: wait for the other
  session to finish or release its lease. These operations have no Bash acknowledgement.

Notes:

- A save, as above. A stash entry that is only popped is kept without a note.
- A discard in a directory the guard cannot read (`cd "$DIR"`): every checkout it may mean is saved, linked worktrees too, and
  only the current one can stop it. `~`, `$HOME` and `$PWD` are read.
- A commit on another branch than this session was last on, and a staged or committed file that another live session edited or
  that was changed when this session came, each once an hour. Staging and committing never stop.
- An edit of such a file; an edit where a peer writes or of a path it claimed; a branch switch where a peer's
  cwd is.
- With a live peer: a git, `gh` or `rm` step whose directory or operand the guard cannot read.
- Once a session, `the peers guard is inactive (…)`: it failed, or could not read the process list or a
  checkout, or write its record. A command that discards while it fails is told each time that nothing was saved.

For a Bash stop, the reason names the action and its `CC_TUNER_ACK=<key>`. The acknowledgement lasts 30 minutes.

Tools, `mcp__cc-tuner__peers_*`:

- `peers_report [path]`: live peers of the repository at `path` or the cwd: branch, claims, edited paths not
  committed yet. `/spec` calls it before approval.
- `peers_claim <plan>`: publishes the plan's open Owned paths and reports overlaps. `/run` calls it before
  the first slice, after each tick and before integration.
- `peers_release <key>`: gives up this session's leases of `key`. A lease also ends with its holder, or after
  10 minutes unused.

Resources are declared, never detected; setup writes them only when asked. The repository's go in
`.claude/cc-tuner-resources.json`:

```json
{"product": "shop", "resources": [{"key": "stack", "kind": "shared", "start": ["pnpm stack:up"], "stop": ["pnpm stack:down"]}]}
```

The machine's go in `~/.config/cc-tuner/resources.json` and apply across products:

```json
{"resources": [{"key": "chrome", "kind": "exclusive", "tools": ["mcp__chrome-devtools__*"]}]}
```

A `shared` resource stays up while another session of the product is live, and `/clear` keeps its task. An
`exclusive` one is leased to its first user, per product or, for the machine's, per machine; the lease is
taken under a kernel file lock, which needs `python3`. The machine
file can map repositories to products, `"products": {"shop": ["~/code/shop-api", "~/code/shop-web"]}`.
`"guard": false` disables peer coordination. The session-wide transcript check and Bash task tracking still run.

Known limits:

- When `ps` cannot be read, peers are not seen: a discard is saved and runs, and only `kill` and the stop of a
  shared resource stop, with an ack. When `git status` cannot be read, a discard stops with an ack. When the
  guard itself fails, the command runs unsaved.
- Saves cost disk and time. They are compressed like any git object: 200 MB that does not compress takes 200 MB until the refs
  go and git collects garbage. On a busy laptop 5000 small files took 5 to 9 s and 200 MB 2 to 18 s.
- A save holds changed and untracked files. It does not hold ignored files, and a removal takes those it does not stop for without a word.
  Nor does it hold changes inside submodules, files marked `assume-unchanged` or `skip-worktree`, a merge or rebase in progress,
  or commits that were never pushed.
- Files go through the repository's own filters, as in a stash: a file whose `clean` filter or line-ending rule
  loses something comes back as git stores it.
- A save writes untracked files, secrets among them, into the local object store. They stay there until the ref
  is gone and git collects garbage.
- `git log --all` and tools that list every ref show the saved commits. The refs are local: only
  `git push --mirror` or a refspec that names them sends them.
- Ignored files are judged by the rules in force before the command: `clean` after a step that moves HEAD can delete them unsaved.
- The files are read before the command starts. What an earlier part of the same command writes is not in the
  save.
- Only the commands listed above are read: what `>`, `mv`, `cp`, `sed -i`, `find -delete` or a script overwrites or deletes is
  not saved.
- An operand named by a variable or a substitution (`rm -rf "$DIR"`, `git worktree remove --force "$DIR"`) is
  not looked into, and an unread directory can be a checkout of another repository no session was in.
- A repository deeper inside a removed directory is not seen.
- When a command moves the stash more than once, or in a `for` loop, every stash entry is saved.
- `git checkout <name>` in an unread directory is taken for a branch switch, unless it names a file at the top
  of the current checkout and no branch has that name.
- A discard given `submodule.recurse` or `core.worktree` for itself (`git -c`) is judged as if it were not.
- What the user changes in a file after this session's edit is saved with it, without a note.
- Liveness is cached for a minute; a session idle for 8 h blocks nothing. A record lists at most 500 files
  already changed when the session came.

### Companions

**mattpocock-skills** is used by `/spec`, `/run` and `/delivery`: grilling, domain modelling, module design,
prototypes, PR bodies, hard-bug diagnosis and ordinary review. **cc-codex-triage** is optional: it
supplies `review: codex` with a logged-in Codex CLI and a cc-codex-triage whose usage line has
`--integration`, `--closing`, `check` and `renew --by … --rounds`.
`scripts/setup/companion.sh` selects the spec value. An unavailable CLI or a recorded opt-out
gives `none:<reason>`. With usable Codex and a missing, disabled or incompatible bridge, resolve
setup or explicitly decline before approving the spec. The approved mode governs delivery.

## Output style

`Mechanism First` (`output-styles/mechanism-first.md`) ships with the plugin and appears in the
`/config` picker once cc-tuner is enabled. It makes answers lead with the mechanism behind a result
rather than a list of steps, draw ASCII diagrams for boundaries, pipelines and ownership seams, keep
issue and PR references in `<identifier> — <title>` form, and translate into the user's language
without transliterating English terms. It sets `keep-coding-instructions: true`, so Claude Code's own
engineering instructions stay in place.

Nothing installs it: pick it in `/config` → Output style, then `/clear`. The plugin does not set
`force-for-plugin`; which style you run is your choice.

## Install

```
/plugin marketplace add clicktronix/cc-tuner
/plugin install cc-tuner@cc-tuner
```

Then run `/reload-plugins` and `/cc-tuner:setup install`.

The `delivery`, `deep-review` and `verify` skills are model-invoked when their descriptions match and are also
available directly. The
agent may also start `/cc-tuner:spec` and `/cc-tuner:run` itself when the user asks for a task to be
planned or implemented; `--auto` stays the user's request. `/cc-tuner:setup` remains an explicit
user command: it writes user-global settings.

## Scope

Runs in Claude Code; also installs the shared `AGENTS.md` rule-loading instruction used by Codex.
Setup manages repository instructions and the active Claude profile's companions, session env and statusline.

## Maintaining

- `bash tests/run.sh` (repository root) is the gate. It needs `claude` on PATH at the version pinned in
  `tests/flow/CLAUDE_CODE_VERSION` (CI installs it) to validate and test the hooks module; the
  TypeScript check of that module runs only on a machine where Claude Code has loaded the plugin from
  a folder. The checks no script can run, because they need a live session, are in [tests/setup/setup-manual-checks.md](tests/setup/setup-manual-checks.md).
- `CHANGELOG.md` is written by release-please from commit messages; do not edit it by hand. Text a
  change removes from a skill is not archived anywhere: git history keeps it.

## License

MIT.
