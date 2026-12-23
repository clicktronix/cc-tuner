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
allowed: delivery's [Merge authorization](../delivery/SKILL.md#merge-authorization).

## Before starting

**Read the spec.** It owns acceptance, tests, target, merge strategy, CI and review policy, and DoD. If the
argument is missing or names a plan, take the spec from the plan's `**Spec:**` header and say which one you took;
stop if neither names an existing spec. Unattended delivery requires `auto_ready: yes`. When the only obstacle is
a destination or publication prerequisite, do the approved local work and hold delivery.

**Load the repository's rules** before the first slice: start from the root instruction file
(`AGENTS.override.md` when non-empty, else `AGENTS.md`) and follow
`${CLAUDE_PLUGIN_ROOT}/assets/agent-rules/instruction.md`. Give each unit the rule files that cover its slice.

**Re-detect the host** with `bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/host.sh"`. For every delivery host,
follow [hosts.md](references/hosts.md) before the first slice. A missing delivery prerequisite does not hold
local work.

For work spanning repositories, or a spec naming `second-repo`/`shared-task`, read
[shared-task.md](references/shared-task.md) now and apply it throughout.

**Resolve the plan.** Set `SPEC` to the repository-relative spec path. Set `plan_mode=(--local-only)` when commits
are reserved, otherwise `plan_mode=()`: then plan and spec must match HEAD. Run in one Bash call:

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
complete a slice task without one. Update statuses as stages execute. Without native tools, say so once and
continue with the plan file.

**The board.** Move the card as [board.md](references/board.md#card-lifecycle) says. **Previews, dedicated MCP servers
and containers** start as [runtime-cleanup.md](references/runtime-cleanup.md) says.

**Peers.** If `mcp__cc-tuner__peers_claim` is listed, call it with the absolute plan path before the first slice,
after each tick, before integrating the target and on resume. A claim also keeps the mod's barriers on until
[Ending the run](#ending-the-run). Before starting a slice whose Owned paths a peer's claims, edits or conflicts
touch, name the peer and the path.

## The loop

Get the next safe batch from the parser, passing every running slice (omit `--active` when idle):

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/plan-lint.sh" ready-batches <the resolved plan path> --active <n,n,...>
```

1. Dispatch every returned `SLICE` record at once. Under `--auto` check each `blockedBy` edge; native tasks do not
   enforce it.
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

- run the startup `plan-lint.sh check` **with `--local-only`**, commit, and repeat it without the flag before
  dispatching; when commits are reserved, keep the plan on disk;
- refresh the task list and peer claims.

Once every slice is closed, a fix batch may change any file its finding needs: name the file on the `Fixes:` line and
leave the slices as they are. Ask only when the outcome, acceptance or an external owner's work would change.

## Who may stop the run

This skill owns the lifecycle. Invoked skills supply methods and findings; their confirmation prompts, gates or
completion messages do not interrupt work already approved here. Acceptance criteria, review findings and
candidate evidence remain strict.

**Local handoff.** What a person keeps decides where the run ends:

- **Commits reserved,** or the user asked for `--local-only`: work in this checkout, serialize edits, tick the plan on
  disk and verify the worktree. Review the complete task diff, new files included, yourself when reviewers are
  unavailable. Skip integration, archiving and committed-candidate review.
- **Only publication reserved or unavailable:** follow the normal committed route, verify the candidate and do the
  advisory review locally. Stop before the push.

Either way return the base SHA, task diff and new paths, checks and observed results, and the first pending
delivery action. Only a clean committed candidate can earn a verification record, a verdict or a merge. Resume
the normal route after the person commits or publishes, and check the new inputs.

**Before waiting** on a unit, CI, a review or an answer, start everything that does not depend on its result: other
slices, review of what has returned, research, drafts, code in other files. A slice blocked by a part
of another splits: what needs no answer yet (state, texts, tests) starts now. If nothing can start, name
the dependency and wait in the same turn.

## Delegating a slice

Delegate independent slices in parallel. Do a slice or a fix batch yourself when nothing independent can run beside
it: a fresh unit first gathers the context you already hold. A unit that must run alone, for example to keep
debugging output out of your context, takes `solo: <why>` at the start of its description.

Dispatch an implementation unit as `cc-tuner:slice-unit`; its turn cap returns a slice that does not fit as partial.
If the host does not list that type, do the slice yourself and say so. You keep the units' environment working
(worktrees, services, slots) and own the task list, slice completion, partial returns, the full suite, acceptance,
the verdict, DoD and delivery.

Read [placement.md](references/placement.md) before dispatching a unit or invoking `prototype`, `domain-modeling` or
`diagnosing-bugs`: it owns the brief, model choice, isolation and partial returns.

## Proving a slice

- **RED before GREEN:** run the failing check first and record the expected failure. Use the non-code baseline/diff
  check where the spec permits it.
- **Negative proof:** execute the spec's; `not applicable — <reason>` with its alternative is valid. Only when the spec
  assigns a mutation, follow [mutation-proof.md](references/mutation-proof.md).
- **Evidence:** one line under the slice that the next reader can re-run, written after integrating a delegated slice:
  `Evidence: <command> → <the deciding output line> @ <sha>`, a commit of this branch (the worktree path in a
  local-only run).
- **Test cadence.** Slices and fix batches run focused checks. The full suite runs at the spec's
  `full_test_cadence`: `per-candidate` (the default) once on the assembled candidate before the first review round;
  `per-batch` also after each integrated batch of slices. From the first round on, delivery's
  [Checks between rounds](../delivery/SKILL.md#checks-between-rounds) owns it.
- **Heavy checks** go through the machine's slots, as [placement.md](references/placement.md#heavy-checks) says.
- **Earlier results:** [verify](../verify/SKILL.md#3-choose-the-proof-per-behaviour) says when one still counts.
- **Unresolved `[eyes]` criteria** stop even `--auto`, until the human step is done or the user waives it, recorded with
  who and when.

## Prepare the candidate

Before the first publishable candidate, bring in the target as delivery's
[Synchronize the target](../delivery/SKILL.md#synchronize-the-target) describes, then follow
[sdlc.md](references/sdlc.md#prepare-the-candidate)'s Prepare the candidate and Pre-PR checklist. For
`tracker: local`, [local-issues.md](references/local-issues.md) says whether and where to close the issue.

## Verifying the feature

After every slice is closed, run `cc-tuner:verify` in a `general-purpose` subagent with `model: "sonnet"` and
`effort: "high"`, or what [placement](references/placement.md#agent-selection) assigns to a complex verification.
Pass it the spec, the candidate worktree and SHA, the heavy-check command, the cleanup instructions and an absolute
output path, a fresh file in a scratch directory from `mktemp -d`.

Read the file before delivery and keep it, every `NOT PROVED` line included, through handoff or publication.

## Delivery

For a committed candidate, invoke `cc-tuner:delivery` with the Skill tool, in this session, once the candidate is
verified, whatever the host, also when the owner keeps the merge: [it](../delivery/SKILL.md) holds the review and the
records, and stops before what is reserved. `review: none` waives the second provider, not this stage. Invoke it
again on resuming delivery and when the owner answers with a change or a merge request.

## Ending the run

A committed candidate is ready to hand over or merge when its route holds a review verdict and a CI result for its
SHA, and a verification for that SHA or for an ancestor whose evidence still covers it. Look for the three records
before the final answer and run the stage whose record is missing.

Before every final answer — after the merge, at the handoff before it, or on a block — stop what this run started,
as [runtime-cleanup.md](references/runtime-cleanup.md) says. The answer then carries one line:

```text
resources: closed | retained <what, and why> | none
```
