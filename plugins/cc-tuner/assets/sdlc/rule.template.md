<!-- cc-tuner:sdlc v0.31.2 — Shared by Claude Code and Codex. Review the diff before updating. -->

# SDLC — repository rules

Keep repository-specific decisions in `sdlc.local.md` next to this file. It takes precedence
and its `docs:` entry locates the project documentation. The `spec` and `run` skills own task procedures.

## Never

- **Force-push the repository's integration target, or any branch with open review comments.**
  On other branches, use `--force-with-lease` only with explicit user approval.
- **`--no-verify` / `--no-gpg-sign`.** Diagnose a failing hook; do not silence it.
- **`git add -A` / `git add .`.** Stage by explicit path; the sweep is how `.env`, credentials, and
  unrelated WIP reach a commit.
- **`--amend` after a hook rejected the commit.** That commit did not happen, so `--amend` rewrites
  the *previous* one and destroys work. Fix, re-stage, commit again.
- **Commit directly to the repository's integration target.** Resolve it from repo policy or the
  remote default branch. From the intended base, use `git switch -c <branch>` directly. It keeps
  local edits. If switching would interfere with other work, use a separate worktree.
  Leave unrelated changes untouched.

## Branches and commits — repository policy first, then these defaults

The repository's own convention wins: `sdlc.local.md`, `AGENTS.md`/`CLAUDE.md`, a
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
`sdlc.local.md`.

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
- **Update the configured board when authorized.** Skip project commands for `board: none`,
  local-only work or tasks without an issue. Add missing cards and preserve later statuses.
  The `spec` and `run` skills handle cards. Outside those skills, set Todo when filed,
  In Progress when work starts, In review when the PR opens and Done after the closing merge.
  A partial `Refs` merge returns it to In Progress.
- **Link verification evidence.** Link the passing CI run or the agreed local verification record.
  Keep raw output in the logs.
- Match the body's length to the change. Say what changed, why, and what is still open. A one-file
  fix does not need sections.
