# <title>

**Goal:** <what becomes true>
**Issue:** #N | <URL or issue file path> | none
**Baseline:** <current failure and its cause or the spike that finds it, missing behavior or, for a pure refactor, the behavior to keep, with evidence>
**Scope:** <owned modules and consumers>; out of scope: <boundaries>
**Architecture:** <ownership, data/control flow, and rejected alternatives>

## Domain model and design
Research: <path to the cited notes>[, <path>...] | not needed — <reason>
Glossary: <path to the GLOSSARY.md this branch changed> | unchanged — <reason>
ADR: <path>[, <path>...] | none — <reason>
Prototype: prototype/<name> | visual: <path>.html | not needed — <reason>
Seams: <where the acceptance tests drive the change, in codebase-design terms>
Modules: <modules added or whose interface moves, with their seam> | unchanged — <reason>

## Acceptance criteria
- [ ] [machine] <criterion> — checked by: <exact command or MCP step>
- [ ] [eyes] <criterion> — checked by: <human step>; machine replacement: <exact check|none>; waiver: <user/date|none>

## Test plan
- Regression test: <path and test/assertion to add or existing check>
- First failing check: <exact command>; expected failure: <specific assertion/error proving the gap> | baseline or diff check: <exact command and the cases to compare>, because <reason>
- Static/build checks: <typecheck/lint/build commands or `not applicable — reason`>
- Runtime/acceptance environment: <services, browser/device, fixtures, test data, credentials boundary>
- Negative/mutation proof (name what the killed test must SAY, not only that it goes red): <how the test is shown to fail without the fix> | not applicable — <reason>

## Definition of Done
Recorded before merge where the host keeps records (PR comment, MR note, git note), not ticked here (it would move the reviewed SHA).
The verdict, the head, CI and the verification are checked at the merge.
- Regression check was observed failing for the expected reason before the fix, or the Test plan's baseline or diff check passed
- Complete diff and formatter/autofix output were read; no unexplained files remain
- Every review finding was fixed or concretely refuted
- <what else this task needs, or remove the line>

## Completion and reconciliation
Reported after merge, not committed.
- The PR or MR is merged with the configured method (with no remote, the branch is fast-forwarded into the target)
- Spec/archive, issue/board, target sync, branches, and worktrees are reconciled

## Run config
branch: <current task branch>
target: <integration branch>
host: github|gitlab|local|other|pending — from scripts/setup/host.sh; pending defers delivery until the destination is known
merge: squash|merge|ff — ff only with host: local
second-repo: <checkout path>, branch <name>, spec <repo-relative path> — <contribution,
    prerequisites, merge order and why>. Omit for one repository
shared-task: <primary repository, branch and spec path>. Only in the companion spec
ci: required|any|none:<reason> — <the checks, and how to observe them>
review: codex|none:<reason> — codex when cc-codex-triage reviews this repository (merge.sh or the route
    then requires its exact-candidate approval); none records why no second-provider review is required
rollout: <what must be live before the merge, and the command that shows it> | none
target_test: <exact command>
full_test: <exact command>
full_test_cadence: per-candidate|per-batch — per-candidate by default; per-batch for a full suite
    cheap enough to run after every integrated batch
tracker: gh|glab|local|other|none — from docs/agents/issue-tracker.md (gh GitHub issues, glab GitLab issues, local markdown files, other as that file describes); none makes this spec the record
board: <project title + owner | none>
