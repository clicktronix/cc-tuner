---
name: run
description: Implement or resume this branch's approved cc-tuner plan through verification, review and authorized delivery.
argument-hint: '[--auto | --local-only] <path-to-spec>'
allowed-tools: Agent, Bash, Read, Write, Edit, Glob, Grep, Skill, TaskCreate, TaskUpdate, TaskList, TaskGet, AskUserQuestion, WebFetch, mcp__context7, mcp__chrome-devtools, mcp__cc-tuner__peers_claim, mcp__cc-tuner__peers_report, mcp__cc-tuner__peers_release
---

# /cc-tuner:run

**Plugin root: `${CLAUDE_PLUGIN_ROOT}`.** Only this file gets the variable filled in: wherever a reference
or a route writes `${CLAUDE_PLUGIN_ROOT}/…` or `<plugin root>/…`, use this path.

Work the approved plan in this checkout. The argument is the spec path. Start `/run` yourself when the user
requested implementation or continuation; use `--auto` only for requested unattended delivery. Which writes are
allowed: delivery's [Allowed writes](../delivery/SKILL.md#allowed-writes). When a skill named here is not installed, do its
step yourself.

## Before starting

**Read the spec.** It owns acceptance, tests, target, merge strategy, CI and review policy, and DoD. If the
argument is missing or names a plan, take the spec from the plan's `**Spec:**` header and say which one you took;
stop if neither names an existing spec.

**Load the repository's rules** before the first slice: start from the root instruction file
(`AGENTS.override.md` when non-empty, else `AGENTS.md`) and follow
`${CLAUDE_PLUGIN_ROOT}/assets/agent-rules/instruction.md`.

**Re-detect the host** with `bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/host.sh"`. Unless the run is
local-only, follow [hosts.md](references/hosts.md) before the first slice.

For work spanning repositories, or a spec naming `second-repo`/`shared-task`, read
[shared-task.md](references/shared-task.md) now and apply it throughout.

**Resolve the plan.** Set `SPEC` to the repository-relative spec path. Set `plan_mode=(--local-only)` when commits
are reserved or the user asked for `--local-only`, otherwise `plan_mode=()`: then plan and spec must match HEAD. Run in one Bash call:

```bash
ROOT=$(git rev-parse --show-toplevel) && cd "$ROOT" || exit 1
PLAN=$(bash "${CLAUDE_PLUGIN_ROOT}/scripts/plan-path.sh" resolve "${plan_mode[@]}") || exit 1
bash "${CLAUDE_PLUGIN_ROOT}/scripts/plan-lint.sh" check "$PLAN" \
  --spec "$SPEC" --branch "$(git branch --show-current)" "${plan_mode[@]}"
```

Resolve later paths from the same root. If the contract is missing or ambiguous, finish `/cc-tuner:spec` first.

**The task list.** When native task tools exist, reconcile the list with the plan even if it is nonempty. Create
missing tasks with `TaskCreate`, then set edges with `TaskUpdate addBlockedBy`:

- one task per slice, subject `Slice <n> — <title>` as the plan heads it, or `Slice <n> — [<repo>] <title>`
  in a shared task (the mod reads it), with the plan's dependencies;
- **verify the feature**, blocked by every slice → **review the candidate** → **deliver**.

Mark the task of every ticked slice completed; add a missing `Evidence:` line first, since the mod refuses to
complete a slice task without one. Update statuses as stages execute. Without native tools, say once that
`/cc-tuner:setup install task-tools` enables them and continue with the plan file.

**The board.** Move the card as [board.md](references/board.md#card-lifecycle) says. **Previews, dedicated MCP servers
and containers** start as [runtime-cleanup.md](references/runtime-cleanup.md) says.

**Peers.** If `mcp__cc-tuner__peers_claim` is listed, call it with the absolute plan path before the first slice,
after each tick, before integrating the target and on resume. A claim also keeps the mod's barriers on until
[Ending the run](#ending-the-run). Before starting a slice whose Owned paths a peer's claims or edits
touch, name the peer and the path.

## The loop

Get the next safe batch from the parser, passing every running slice (omit `--active` when idle):

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/plan-lint.sh" ready-batches <the resolved plan path> --active <n,n,...>
```

1. Dispatch every returned `SLICE` record at once.
2. After each return and on resume, refresh the active set from task status and agent handles, and ask again. An
   empty `BATCH` with open slices means all are active, blocked or conflicting: wait for a writer or resolve the
   blocker.
3. Close a slice after reading its diff and its deciding check's evidence on the assembled result. Tick it with the
   spec criteria it proved; for a delegated slice you own this commit
   ([message format](references/sdlc.md#commit-conventions)).
4. After a spike, revise dependent slices and affected spec facts.

**Editing the plan.** Within approved scope, split remaining work, move an Owned path between open slices, or add a
file no slice names to the slice that needs it, without asking. Let affected writers return first. After every
plan edit, ticks included:

- run the startup `plan-lint.sh check` **with `--local-only`**, then commit; when commits are reserved, keep the plan
  on disk;
- refresh the task list and peer claims.

Once every slice is closed, a fix batch may change any file its finding needs: name the file on the `Fixes:` line and
leave the slices as they are. Ask only when the outcome, acceptance or someone else's work would change.

## Who may stop the run

This skill owns the lifecycle. Invoked skills supply methods and findings; their confirmation prompts, gates or
completion messages do not interrupt work already approved here, except deep-review's lens limit and the review cap.
Acceptance criteria, review findings and candidate evidence remain strict.

**Local handoff.** What the user keeps decides where the run ends:

- **Commits reserved,** or the user asked for `--local-only`: work in this checkout, serialize edits, tick the plan on
  disk and verify the worktree. Review the complete task diff, new files included, yourself when reviewers are
  unavailable. Skip integration, archiving and committed-candidate review.
- **Only publication reserved or unavailable:** follow the normal committed route, advisory review and verdict
  included, and keep their records as files. Stop before the push.

Either way return the base SHA, task diff and new paths, checks and observed results, the decisions
[the report](../delivery/SKILL.md#the-report) asks for, and the first pending delivery action. Only a clean committed candidate can earn a verification
record, a verdict or a merge. Resume the normal route after the user commits or publishes, and check the new inputs.

**Before waiting** on a unit, CI, a review or an answer, start everything that does not depend on its result: other
slices, review of what has returned, research, drafts, code in other files. While a required Codex round runs, write
code only in another worktree. Split a slice that needs only part of another: what needs no answer yet (state, texts,
tests) starts now. If nothing can start, name the dependency and wait in the same turn.

## Delegating a slice

Delegate independent slices in parallel. Do a slice or a fix batch yourself when nothing independent can run beside
it, since a fresh unit first gathers the context you already hold, unless its output would flood that context.

Dispatch an implementation unit as `cc-tuner:slice-unit`; its turn cap returns a slice that does not fit as partial.
You keep the units' environment working
(worktrees, services, slots) and own the task list, slice completion, partial returns, the full suite, acceptance,
the verdict, DoD and delivery.

Read [placement.md](references/placement.md) before dispatching a unit or invoking `prototype`, `domain-modeling` or
`diagnosing-bugs`: it owns the brief, model choice, isolation and partial returns.

## Proving a slice

- **RED before GREEN:** run the failing check first and record the expected failure. Where the spec names a baseline
  instead (non-code work, a pure refactor), record it before the change and compare after.
- **Tests:** [slice-unit](../../agents/slice-unit.md) says where expected values come from, what to do when an existing
  test fails and which edits to remove. It binds you too when you write the slice.
- **Negative proof:** execute the spec's; `not applicable — <reason>` with its alternative is valid. Only when the spec
  assigns a mutation, follow [mutation-proof.md](references/mutation-proof.md).
- **Evidence:** one line under the slice that the next reader can re-run, written after integrating a delegated slice:
  `Evidence: <command> → <the deciding output line> @ <sha>`, a commit of this branch (the worktree path in a
  local-only run).
- **Test cadence.** Slices and fix batches run focused checks. The full suite runs at the spec's
  `full_test_cadence`: `per-candidate` (the default) once on the assembled candidate before the first review round;
  `per-batch` also after each integrated batch of slices. From the first round on, delivery's
  [Checks between rounds](../delivery/SKILL.md#checks-between-rounds) owns it.
- **A speed-up:** find the bottleneck first, and record each attempt's measurements and decision. Drop your own isolated
  optimisation if it breaks behaviour or shows no measurable gain. Keep independent fixes.
- **Heavy checks** go through the machine's slots, as [placement.md](references/placement.md#heavy-checks) says.
- **Earlier results:** [verify](../verify/SKILL.md#3-choose-the-proof-per-behaviour) says when one still counts.

## Prepare the candidate

Before the first publishable candidate, bring in the target as delivery's
[Synchronize the target](../delivery/SKILL.md#synchronize-the-target) describes, then follow
[sdlc.md](references/sdlc.md#prepare-the-candidate)'s Prepare the candidate and Pre-PR checklist. For
`tracker: local`, [local-issues.md](references/local-issues.md) says whether and where to close the issue.

## Verifying the feature

After every slice is closed, run `cc-tuner:verify` in a `general-purpose` subagent with `model: "sonnet"` and
`effort: "high"`, or what [placement](references/placement.md#agent-selection) assigns to a complex verification.
Pass it the spec, the candidate worktree and SHA, the heavy-check command, the cleanup instructions and an absolute
output path, a fresh file in the records directory, which outlives the worktree and a reboot:

```bash
REPO=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
RECORDS="${XDG_CACHE_HOME:-$HOME/.cache}/cc-tuner/records/$(basename "$REPO")" && mkdir -p "$RECORDS" && echo "$RECORDS"
```

Read the file before delivery and keep it, every `NOT PROVED` line included, through handoff or publication.

## Delivery

For a committed candidate, invoke `cc-tuner:delivery` with the Skill tool, in this session, once the candidate is
verified, whatever the host, also when the user keeps the merge: [it](../delivery/SKILL.md) holds the review and the
records, and stops before what is reserved. `review: none` waives the second provider, not this stage. Invoke it
again on resuming delivery and when the user answers with a change or a merge request.

## Ending the run

Before the final answer on a committed candidate, find these records and, unless the run is blocked, run the stage
whose record is missing: a verdict for its SHA; a verification for that SHA, or for an ancestor whose evidence still
covers it; once pushed, a CI result for its SHA.

Before every final answer — after the merge, at the handoff before it, or on a block — stop what this run started,
as [runtime-cleanup.md](references/runtime-cleanup.md) says. The answer then carries one line:

```text
resources: closed | retained <what, and why> | none
```
