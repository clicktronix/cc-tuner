<!-- cc-tuner:task-flow v0.29.0 — installed by /cc-tuner:setup install task-flow. Do not hand-edit: re-run that command to update. Repo-specific deltas belong in task-flow.local.md next to this file. -->

# Task flow — invariants

Procedures belong to `/cc-tuner:spec` and `/cc-tuner:run`. Where `task-flow.local.md` conflicts with this
file, the local file wins.

## Never

- **Force-push the repository's integration target, or any branch with open review comments.** The
  harm is rewriting history others may have reviewed or built on; the force-push is only how it
  happens. Force-with-lease elsewhere only with the user's or reviewer's sign-off.
- **`--no-verify` / `--no-gpg-sign`.** Diagnose a failing hook; do not silence it.
- **`git add -A` / `git add .`.** Stage by explicit path; the sweep is how `.env`, credentials, and
  unrelated WIP reach a commit.
- **`--amend` after a hook rejected the commit.** That commit did not happen, so `--amend` rewrites
  the *previous* one and destroys work. Fix, re-stage, commit again.
- **Commit directly to the repository's integration target.** Resolve it from repo policy or the
  remote default branch, then branch first: `git switch -c <branch>`. On the target with uncommitted
  work: stash → branch → pop. If cc-tuner's guard stops the switch or stash, take a worktree.

## Branches and commits — repository policy first, then these defaults

The repository's own convention wins: `task-flow.local.md`, `AGENTS.md`/`CLAUDE.md`, a
`CONTRIBUTING.md`, or the shape of its recent history. The defaults below apply only where it is
silent.

**Branch default:** `<type>/<issue>-<kebab-slug>`, ≤50 chars. No issue → `<type>/<short-slug>`, and
say why in the PR body. Types: `feat | fix | refactor | perf | chore | docs | test | build | ci`.
A branch and its PR attach to the **sub-issue** being implemented, never to its parent epic.

**Commit default:** Conventional Commits v1.0.0.

```
<type>[(<scope>)][!]: <imperative subject ≤72 chars, no period>

<body — what changed and why, when that is not obvious from the subject>

[footers: BREAKING CHANGE: <migration note> / Closes #<N> / Refs #<N>]
```

Where release notes are generated from commits (release-please and similar), a commit outside the
format is missing from the changelog.

Breaking change: `!` after type/scope plus a `BREAKING CHANGE:` footer carrying the migration note.

One commit = one logical change; squash-on-merge collapses a WIP chain.

**Attribution trailers:** as the repository says; if it is silent, ask once and record it in
`task-flow.local.md`.

## Pull requests

- `Closes #N` / `Fixes #N` only when the PR fully completes the issue; `Refs #N` for partial or
  stacked work. No issue → say why in the body.
- **Fix this task's bugs, regressions and missing acceptance criteria**, including missing work they
  depend on. File location, repository, severity, size and finding count do not decide scope. Update
  the plan when a fix needs more work; a reviewer's independent improvement is not a new requirement.
- **Tracking a defect does not resolve it.** An unmet acceptance criterion remains open until proved
  or explicitly waived by the user. If access or a user decision blocks it, continue available work
  and report the dependency; do not claim completion. Recording independent future work does not
  pause the run or require a new confirmation for work already authorised.
- **Use the configured board for tracked work.** Add new issues when creating them and confirm reused
  issues are on it. Outside `/cc-tuner:spec` and `/cc-tuner:run`, which move the card themselves, move
  it: Todo when filed, In Progress when work starts, In review when the PR opens, Done after the merge
  that closes it; a partial `Refs` merge returns it to In Progress.
  With `board: none`, skip project commands.
- **Verification is a link, not a transcript.** Point at the green CI run; command output stays in
  the logs, where it does not bury the part a human has to read.
- Match the body's length to the change. Say what changed, why, and what is still open. A one-file
  fix does not need sections.
