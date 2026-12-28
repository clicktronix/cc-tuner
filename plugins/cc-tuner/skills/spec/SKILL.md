---
description: Plan a feature or fix as an approved spec and execution plan for /cc-tuner:run. With --groom, record decisions in the existing issue.
argument-hint: '<issue number | URL | free-text description> | --groom <issue number | URL>'
allowed-tools: Agent, Bash, Read, Write, Edit, Glob, Grep, Skill, AskUserQuestion, WebFetch, WebSearch, mcp__context7, mcp__chrome-devtools, mcp__cc-tuner__peers_report
---

# /cc-tuner:spec

**Plugin root: `${CLAUDE_PLUGIN_ROOT}`.** Only this file gets the variable filled in: wherever a reference writes
`${CLAUDE_PLUGIN_ROOT}/…` or `<plugin root>/…`, use this path.

Produce the approved spec and plan that `/cc-tuner:run` can execute without reopening decisions.

**`--groom <issue>`** records decisions in the issue and stops, with no branch, spec or plan: follow
[groom.md](references/groom.md) instead. Read it too when the issue already carries a `cc-tuner-groom:` record: it
says whose record counts as settled.

**Permissions.** `/spec` may create the task branch, commit on it and write the planned issue and its card, unless the
user, the repository's instructions or a permission rule reserves one of these. It never pushes.

## 1. Anchor and read

```bash
ROOT=$(git rev-parse --show-toplevel) && cd "$ROOT" || exit 1
bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/prereq-check.sh" \
  || echo "prerequisites missing — /spec continues; section 3 uses mattpocock-skills, /cc-tuner:run needs every item listed"
python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' \
  || echo "python3 3.9+ missing — section 6 cannot check the design record"
```

Run every command from this root. When something is missing, show the user the printed fix and
`/cc-tuner:setup install companions` (a user-only command) before section 3, and keep reading meanwhile.

Read, in order:

- `.claude/rules/sdlc.local.md` for repository board and branch deltas;
- `docs/agents/issue-tracker.md`, which owns where issues live and how to create, read and comment on them;
- the issue, when `$ARGUMENTS` names one;
- `CLAUDE.md`, `AGENTS.md`, and applicable `.claude/rules/`;
- architecture records, the code, tests, and consumers the task can affect.

Do not ask for what these sources already say. When `docs/agents/issue-tracker.md` is absent, ask once with
`AskUserQuestion`; do not write the file yourself. Either the user runs `/setup-matt-pocock-skills` now (a user-only
command that may add a git remote) and you re-read the file, or continue with `tracker: none`: the spec is the record.

**Detect the host once the tracker is settled** (not under `--groom`) with
`bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/host.sh"`, and record it as `host:`. For `other` or `ambiguous`, follow
[hosts.md](../run/references/hosts.md).

**Fan out the reading, keep the conclusions.** When the task spans several areas, dispatch one read-only subagent per
area, all in one message, on the reader model of [placement.md](../run/references/placement.md#agent-selection). Give
each a literal question and the paths to look in. Decisions and the grilling stay with you.

## 2. Create the task branch

1. Resolve the integration target from repository policy or the remote default, and fetch it (offline, use the known
   base). With host `local` it is `refs/heads/<target>`.
2. Record the commit the branch is cut from (`git rev-parse <that ref>`): section 6 needs the commit, since the ref
   can move.
3. Create the task branch before research and grilling, which write files. If branch creation is reserved, stay in the
   designated checkout. On an existing branch, confirm that it belongs to the task and that its PR is not
   already merged.
4. Take the commit message format from [sdlc.md](../run/references/sdlc.md#commit-conventions).
5. Get both paths, used literally below:

   ```bash
   bash "${CLAUDE_PLUGIN_ROOT}/scripts/plan-path.sh" spec-dir   # the spec dir
   bash "${CLAUDE_PLUGIN_ROOT}/scripts/plan-path.sh" create     # the plan path
   ```

**Research.** Once the task checkout is confirmed, facts the repository cannot answer go to
`mattpocock-skills:research`, on the model and effort [placement.md](../run/references/placement.md#agent-selection)
gives a reader who must judge. It leaves cited notes in the repository for the `Research:` line.
[optional-opinions.md](references/optional-opinions.md) says when Codex answers instead or weighs two defensible designs.

## 3. Grill the problem

Resolve only decisions the request, the repository or an approved spec has not settled. A complete contract needs no
interview. When a skill named here is not installed, do its step yourself by the rules below. Each step
settles its lines of the draft's `## Domain model and design` section: a path this branch changed, or the keyword and
a reason.

**Grill with docs.** Invoke `mattpocock-skills:grilling` for open decisions, and `mattpocock-skills:domain-modeling`
when a term or a rule changes. The approval in section 6 is the confirmation `grilling` asks for.

- Write each term to `GLOSSARY.md` the moment the interview settles it, and an ADR when a decision meets
  `domain-modeling`'s three conditions. A unit never decides the model.
- Ask each round through `AskUserQuestion`, dependent questions after their prerequisites: up to four questions per
  call, the recommended option first and labelled "(Recommended)", each option described by its consequence. A
  question with no discrete options stays text.

**Prototype.** The user sees the feature before approving it. Take the first case that matches:

1. One file changes: `not needed — <reason>`.
2. The answer needs the real subsystem built: `not needed — spike slice <n>` (below).
3. Only running code settles a question, or the change is a screen on existing modules, data and requests:
   `mattpocock-skills:prototype` on a branch, recorded as `prototype/<name>`. Write the question and the answer under
   `**Architecture:**`. The real code waits for `/run`, and the issue for section 6.
4. A module boundary, a schema or a request flow is added or changed: a **visual spec**, recorded as `visual: <path>`.
   It is one self-contained HTML page at `<spec dir>/visual/<slug>.html` with the flow, module boundaries, data model
   and a request's sequence. Render it and look at it yourself.
5. Anything else: `not needed — <reason>`.

**A defect.** Before prescribing a fix, reproduce the failure and tell its cause from the alternatives. When the cause
is unclear, use `mattpocock-skills:diagnosing-bugs` up to its fix phase, in the workspace
[placement.md](../run/references/placement.md#method-placement) gives it. If that is blocked, plan a diagnostic step and state which observation would distinguish the possible causes.

**Design.** Invoke `mattpocock-skills:codebase-design`. State the seams the acceptance tests drive (the highest
existing seam first, as few as possible) and the modules added or whose interface moves. Take dependency documentation
from Context7 for the version the workspace resolves. When official sources disagree on something that matters, test
that version. Before removing a non-obvious workaround, find out why it was added and whether that reason still holds.

The task is ready when only a spike's facts are open and the template's sections can be filled without a `TBD`, an "as
appropriate", an unknown test command or an unstated expected failure. When only building something can supply a
missing fact, make the first slice a **spike** that delivers it, and let the other slices depend on it. The spec records
what the spike must establish.

## 4. Define acceptance and delivery shape

- `[machine]` criterion — an exact command or browser-driving step decides it.
- `[eyes]` criterion — only a person can judge it. Record the human step, a machine replacement (or `none`) and a
  dated waiver (or `none`).

[board.md](../run/references/board.md) says when work is an epic with sub-issues; write one spec per sub-issue. For
coupled work across repositories, read [shared-task.md](../run/references/shared-task.md) before drafting.

## 5. Draft the executable contract

Fill `${CLAUDE_SKILL_DIR}/spec-template.md` in the conversation; write the file only after the approval in section 6.
A small change needs Goal, Baseline, Scope, the design section, the acceptance criteria with their checks, the first
failing check and the Run config. Its other sections may read `not applicable — <reason>`.

**Proof.** Documentation-only or mechanical work may replace the failing check with a baseline or diff check and a
concrete reason. Assign a mutation only where a false green looks the same as a pass **and nothing cheaper shows the
difference**: fail-closed guards, validators and parsers, recovery paths. A regression test for a shipped defect needs
none: it is watched failing on the pre-fix code. Name what the killed test must say;
[mutation-proof.md](../run/references/mutation-proof.md) has the cost. When a criterion says an effect is absent, plan
for the same check to see that effect once it is enabled in a safe fixture.

**A pure refactor** has no failing check: record the base behaviour and compare the same cases after the change, with
the affected error paths and the order of observable effects. For a scripted edit, keep the command with the task.

**Undoing it.** When a revert will not undo the change, name under Architecture what stays, what to save first and how
to recover. Show that a revert is enough before you rely on it.

**Run config.**

- `ci:` — choose the mode by [the CI policy](../run/references/local-ci.md).
- `merge:` — choose it by [Merge strategies](../run/references/sdlc.md#merge-strategies).
- `review:` — run `bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/companion.sh" review` and settle the value before the
  approval:
  - `codex` or `none:<reason>`: use it.
  - `setup:<state>`: the user runs `/cc-tuner:setup install companions` and you rerun it, or opts out with a reason.
  - `setup:unknown`: use `codex` if `cc-codex-triage:review` is in your skill list, and tell the user that a GitHub
    merge then needs `claude` on PATH.
- `rollout:` — what must be live before the merge, such as an applied migration, with the command that shows it, or `none`.
- `tracker:` — set `tracker:` from `docs/agents/issue-tracker.md`, or `none` when the user chose to continue without
  it. Create or update no issue before the approval.

**Blind spots, before the approval.** Run this pass once the whole draft is written. Skip it only for a mechanical or
documentation-only change, and say so; one changed file is not a reason to skip.

1. Print `spec-blind-spots: 1 opus × effort high`, then dispatch `cc-tuner:spec-blind-spots` once with the draft, the
   issue, the repository path and the decisions already made.
2. Check each returned item against the code, drop what the draft settles, and ask the rest as section 3 asks. An
   adopted answer changes the draft. Report an `incomplete: <reason>` line in section 6's review.

## 6. Plan and confirm

Turn the contract into **tracer-bullet slices**. Each is a narrow, independently verifiable path through every layer
it touches, sized for one fresh context window; a schema layer or a list of files is not a slice. Name its owned
paths, deciding check, observable delivery and the slices it waits for. Add the line `Model: opus — <case>`
under `Delivers:` when [placement.md](../run/references/placement.md#agent-selection) puts its work on Opus.
`bash "${CLAUDE_PLUGIN_ROOT}/scripts/plan-lint.sh" --help` gives the Owned paths syntax.

A wide mechanical change that cannot stay green slice by slice goes **expand → migrate → contract**: add the new form
beside the old, migrate consumers in checked batches, remove the old form last. If deployed versions overlap, test both
against the intermediate schema, and retire the old form in a later delivery, once no deployed reader or writer
depends on it.

Before asking for approval, call `mcp__cc-tuner__peers_report`, if listed, with the target repository's path and name each
peer whose claims or edits touch the slices' Owned paths.

Present one concise review: the spec decisions and new seams, then each slice's title, delivery, owned paths and
blockers. Name the consequential decisions you made yourself, their effect and how to revisit them. For an open choice,
recommend one option and name its risk. Add the card's Priority when a board is named and neither the issue nor
`sdlc.local.md` sets one. Ask the user to open the visual spec first. Revise until approved: this is the only approval
before implementation.

After approval, record the issue, with a link to the spec, where `tracker:` says; `none` needs nothing. If that write is reserved or the tracker
is offline, note the pending action in the spec and continue.

- `gh`, `glab` — create or update it (`glab issue create` / `glab issue note`, as the tracker file says).
- `local` — follow [local-issues.md](../run/references/local-issues.md) for the issue and its
  `.scratch/<slug>/spec.md` link to the spec. Commit tracked files with the spec. For ignored files, record the issue
  file's absolute path on the spec's `Issue:` line.
- `other` — as the tracker file describes.

Write the spec to `<spec dir>/YYYY-MM-DD-<slug>.md` and the plan from `${CLAUDE_SKILL_DIR}/plan-template.md`, then
check both:

```bash
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/spec-lint.py" design <the approved spec path> --base <the commit of section 2>
bash "${CLAUDE_PLUGIN_ROOT}/scripts/plan-lint.sh" check <the printed plan path> \
  --spec <the approved spec path> --branch "$(git branch --show-current)" --local-only
```

A `spec-lint.py` error is a design step without its record: do the step or write why it had nothing to do, never
delete the line. Without `python3` 3.9+, say that the design record was not checked. Read the task diff. Commit only the spec, the plan, the files the design section names and intended
issue changes, together. If commits are reserved, leave them in this checkout for `/cc-tuner:run --local-only`.
Preserve unrelated WIP.

## 7. Publish and hand off

Move the cards of the issue and its parent epic as [board.md](../run/references/board.md) says for an approved spec,
with the Priority approved in section 6. Report failed moves.

Print the spec and plan paths, branch, target and the next command, which takes the spec path:
`/cc-tuner:run docs/PLANS/2026-07-31-thing.md`, with `--local-only` when the files are not committed. When the user
asked for the task to be implemented, not only planned, start `/cc-tuner:run` yourself. Use `--auto` only when the
user asked for unattended delivery.
