---
name: deep-review
description: Reviews a clean, committed candidate exhaustively through independent read-only lenses. Use for large, cross-boundary, or sensitive changes that /cc-tuner:delivery selects; do not use for an ordinary small task.
allowed-tools: Agent, Bash, Read, Write, Glob, Grep, AskUserQuestion
---

# Deep Review

Review one immutable candidate and return evidence and findings to the caller, who owns the final verdict, the
fixes and the target.

## Inputs and packet

Require candidate SHA, base commit/target ref, and the committed spec, or the caller's acceptance list when there is none. Resolve refs
to literal SHAs; refuse dirty/mismatched candidates and unresolved/unrelated bases. Review the pinned
candidate even when the target has advanced. Read the spec, acceptance, rules, architecture and verification
evidence for this candidate; green CI and another review's summary do not prove correctness.

Before dispatch, prepare the full diff and changed-file list once in scratch space outside the
checkout. Use the same reader as the partitioner, so Git settings cannot hide submodule updates or
substitute external diff/text conversion:

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.sh" <base-sha> <candidate-sha> > <dir>/candidate.diff
bash "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.sh" <base-sha> <candidate-sha> --name-status > <dir>/changed-files.txt
bash "${CLAUDE_PLUGIN_ROOT}/scripts/shard-diff.sh" <base-sha> <candidate-sha> [--plan <plan>] [--max 4] [--files 300] [--lines 10000]
```

Write `<dir>/toolchain.txt` next to them: the language and runtime versions the repository declares
(`.python-version`, `requires-python`, `.nvmrc`, `engines`, `go.mod`, `rust-toolchain`, the CI image);
lenses have no shell to ask.

Any command failure leaves preparation incomplete: do not dispatch or reuse partial files.

## Sharding

`shard-diff.sh` owns partition arithmetic. It prints SIZE, MODE and, in sharded mode, numbered SHARD
records with comma-separated paths; renames list both endpoints.

The script checks the filtered packets' budgets and exact combined coverage. Git errors, a tab or
newline in a filename (a comma too, when sharded), oversized atomic changes, unsatisfied caps or
changed coverage refuse with empty stdout. Do not treat refusal as single mode. Raise
`--files`/`--lines` when context permits, or raise `--max` to the number of shards the candidate
needs: preparing a partition dispatches nothing, and a total past the lens limit below goes to the
user before any lens starts. Otherwise report incomplete coverage. Never silently skip a lockfile or
generated artifact. Inspect binary files and submodule revisions yourself: the packet shows only a marker.

For each accepted SHARD, pass its paths as separately quoted arguments, including both rename
endpoints. Do not expand the list with unquoted shell substitution:

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.sh" <base-sha> <candidate-sha> -- <paths> > <dir>/shard-<n>.diff
bash "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.sh" <base-sha> <candidate-sha> --name-status -- <paths> > <dir>/shard-<n>-files.txt
```

## Dispatch and coverage

Use one read-only `cc-tuner:deep-review-lens` per lens and packet, with no unrestricted fallback. Every lens runs at
`effort: high`:

- Architecture, Security and Blind spots with `model: "opus"`;
- any other lens on Sonnet, or on Opus when its packet decides performance by measurement, concurrency or data
  integrity, or a cross-module invariant.

When work continues in the checkout while they read, give them a detached worktree at the candidate. Each brief names:

- the literal base and candidate, the spec, the lens with its whole text below, and the finding format;
- what the user waived or ruled out (a CI that is off, backwards compatibility, an accepted risk);
- the rule files found the way `${CLAUDE_PLUGIN_ROOT}/assets/agent-rules/instruction.md` says;
- the diff, list and toolchain files;
- what was already checked and observed, counterexamples included, but not the verdict you expect.

Run these lenses independently:

1. **Correctness and edge cases** — logic, concurrency, errors, compatibility and user behavior.
   What if the operation succeeded before the timeout?
2. **Specification and scope** — every acceptance criterion, exclusion and affected consumer.
3. **Repository standards** — rules, idioms, public contracts, generated outputs and release duties.
4. **Architecture and systemic effects** — ownership, coupling, dependencies and cross-boundary effects;
   and, for each mechanism the change adds, whether the repository or a dependency it has already does
   that job (search neighbouring modules, cite the existing one). A home-made duplicate the existing one
   covers is P2. Which decisions did a refactor remove, and which did it move to callers? Can a fallback make an
   invalid state look valid? Show the affected caller and the consequence.
5. **Security and data safety** — trust boundaries, unsafe input, authorization, privacy and data loss.
   Who supplied this value? What authorizes deletion of this target?
6. **Tests and operability** — regression quality, negative/runtime evidence, diagnostics and recovery.
   Would the test fail on broken behaviour and pass after an internal refactor?
7. **Blind spots and product gaps** — what the user and the spec did not consider: user scenarios
   nobody walked through, business-logic holes, states and inputs the feature never meets in the
   spec, missing capabilities the outcome implies, and non-standard alternatives that would serve
   the goal better. Independent of the repository's architecture and standards.

In single mode all seven read the full packet. In sharded mode, Correctness, Standards, Security and
Tests run per shard; Specification, Architecture and Blind spots each read the whole candidate. The
total is `shards × 4 + 3`, calculated from the accepted result. **The limit is 19 lenses** (the
default four-shard cap). When the accepted total exceeds it, ask with `AskUserQuestion` before dispatching, with the
total by model and three options:

- run all of them;
- re-shard with larger `--files`/`--lines`, asking again if the new total still exceeds the limit;
- cut to the limit and report the rest as `not covered`.

A limit the user raised earlier in this conversation counts as that answer. Under `--auto` do not ask: re-shard, then cut.

Before dispatch, print one line and keep it in the review summary:

```text
deep-review: <n> lenses (<k> opus, <m> sonnet) × effort high, <concurrency> at a time
```

Dispatch all lenses together, however small the diff; when the host has fewer slots, queue the rest in bounded
batches. They never cut their own shards or delegate. A timeout, tool failure, unread artifact or missing lens is
incomplete coverage, never approval: redispatch that lens once, then report it as `not covered`.

## Result

Validate every candidate finding against live source at the candidate SHA and the agreed scope.
Where a command decides a P0–P2 claim (a runtime version, a test that should fail, a query plan),
run it yourself first; a lens could only name it. Apply the scope contract of `.claude/rules/sdlc.md`, else of
`${CLAUDE_PLUGIN_ROOT}/assets/sdlc/rule.template.md`: an older dependency defect matters when this task
exposes it or needs its fix for acceptance. Refute unsupported or independent improvements. Deduplicate
by root cause and remediation, retaining distinct impacts and evidence across shards.

For each finding report priority, full candidate SHA, path:line and concrete behavior, violated
contract, impact, smallest systemic fix and verifying check. P0 is immediate security/data-loss/outage;
P1 blocks required behavior or safe delivery; P2 is a material defect; P3 is non-blocking improvement
with concrete future cost. Blind spots findings are P3 or questions, never blockers: a
gap in what was asked for is a decision for the user, not a defect of the candidate; the caller carries them to the
user with the summary.

Return one of:

- `REQUEST_CHANGES <candidate SHA>`: any validated P0–P2;
- `INCOMPLETE <candidate SHA>`: no blocker, partial coverage;
- `APPROVE <candidate SHA>`: no blocker, complete coverage.

Whatever the result, add `not covered: <lenses/paths>` when coverage is partial. List P3 findings in the summary; they
do not move the candidate. The result covers this SHA only. After a change the caller re-checks what the change
affects; only an explicit request repeats the whole pass.
