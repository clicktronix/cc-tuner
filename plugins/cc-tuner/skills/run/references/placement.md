# Where the work happens

The orchestrator owns the plan, integration, acceptance, aggregate review and delivery decisions.
A unit receives one bounded implementation job and returns evidence; it does not own a PR or issue.

## Contents

- [Parallelism, only where it is safe](#parallelism-only-where-it-is-safe)
- [Heavy checks](#heavy-checks)
- [Brief and return](#brief-and-return)
- [Agent selection](#agent-selection)
- [Worktree isolation](#worktree-isolation)
- [Unit size and partial returns](#unit-size-and-partial-returns)
- [Method placement](#method-placement)

## Parallelism, only where it is safe

`/run`'s [Delegating a slice](../SKILL.md#delegating-a-slice) says when work goes to a unit. Concurrent writers
need disjoint Owned paths and separate worktrees; `plan-lint.sh ready-batches --active` decides which slices those
are. One unit alone may work in the task checkout.

Machine load limits heavy checks, not the number of agents:
[heavy checks](#heavy-checks) queue through machine-wide slots whoever starts them. A unit whose check needs
something another unit holds, such as the one local database, writes its code now and checks when that is free.
Candidate acceptance and delivery remain sequential.

## Heavy checks

A check is **heavy** when it is:

- a full build, the full test suite, an e2e suite or a container start;
- a whole-project type check or lint that takes longer than seconds;
- any other check that takes minutes, such as the tests of everything that imports a widely used module.

Every other check is **focused**, a browser or API regression test that starts and stops its own server included.

Who runs what:

- **A unit** runs the focused checks of its slice and the tests of what imports or calls the code it changed,
  through `heavy.sh` when those take minutes. A build or container start runs from a unit only when it is the
  deciding check, and is stopped before the unit returns.
- **The orchestrator** runs the full suite, at the cadence `/run`'s Test cadence names.
- **`verify`** runs the e2e suite.
- Browser MCP sessions and dev servers belong to the orchestrator and `verify`. Start a server outside `heavy.sh`,
  as [runtime-cleanup.md](runtime-cleanup.md) says: inside, it holds a slot until it stops.

Every heavy check, from whoever runs it, goes through the machine's slots:

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/heavy.sh" --weight <w> --label "<repo>: <what>" --log <file> -- <command>
```

The weight is how many of the machine's slots the check holds:

- e2e suite: `--weight 2`;
- any other heavy check: `--weight 1`. The slot does not bound containers that keep running
  after their start command returns.

A heavy.sh call inside another one runs in its slots; the outer call's weight governs. Capacity is
shared by every session on the machine and waiters start in arrival order, so the call may wait.
Start it as a Bash call with `run_in_background: true`, do other work meanwhile, and read the output
when it exits; the exit code is the command's own. `--log` keeps the whole output in a file (use a
scratch directory) and prints only its end: read the file for a failure instead of running it again.

A check may also wait while the system reports memory pressure. Past the limit of either wait it starts anyway.
Report every `heavy.sh:` line that says `without a slot`, `started under memory pressure` or
`memory pressure not measured`: a failure in that run may be the machine, not the code. Exit 64: heavy.sh did not
start the command. Exit 127: the command could not be executed.

## Brief and return

Pass the worktree, starting SHA, spec path, slice text or fix brief, the rule files that cover it, the closest
example in the code to follow (`path:line`), if any, and where this work must differ from it, shared prerequisites,
concurrent writers, any partial result, the resolved `heavy.sh` command, and what the user said in this conversation
about how the code should be written: a unit sees none of it otherwise. The unit definition owns its checks and
return format. In local-only mode the orchestrator works directly in the approved checkout.

The orchestrator reads the diff, verifies paths and actual check inputs/output, and integrates commits into
one candidate per repository. Reuse evidence only when it still covers the assembled result.
Shared-task readiness is checked across the whole candidate set.

## Agent selection

Use `cc-tuner:slice-unit` for implementation, a fix batch included. Its definition supplies sonnet,
`effort: high` and the turn cap; the ladder below says when to override the model. If the host does not list it, do the slice
yourself and say so; do not substitute an uncapped agent. Review lenses use their
own restricted definition; `deep-review` owns their model and effort.

A brief configures neither model nor effort: pass them as the dispatch's `model` and `effort`
parameters, else the agent definition's, else the session's. The ladder:

- **Sonnet by default** for units, ordinary review and verification, at `effort: high`, whatever the session
  runs on.
- **Opus by complexity** (`model: "opus", effort: "medium"`), chosen by the orchestrator without
  asking, for a unit, ordinary reviewer or verifier whose work is one of:
  - a sensitive surface, as step 2 of [delivery's route](../../delivery/SKILL.md#the-route) lists them (authorization, secrets,
    cryptography, migrations, money, public contracts, infrastructure);
  - performance decided by measurement: profiling, a benchmark, a query plan;
  - concurrency, ordering or data-integrity logic;
  - an invariant that spans several modules or services;
  - a slice the plan marks `Model: opus — <reason>`;
  - a retry after the same deciding check failed twice on Sonnet, with that failure output and any
    [assumption both fixes share](../../delivery/SKILL.md#fix-batches) in the brief.

  Size alone is not a case: a long mechanical slice stays on Sonnet. Unless the plan already gives the reason, write
  it as one line in the brief and, for a slice, beneath it in the plan, where `Evidence:` lines go:
  `Opus-reason: <the failed check and its output | the case above>`. Pass the
  effort explicitly, or the agent's definition would run Opus at high. After an Opus attempt fails,
  the orchestrator takes the slice and runs `mattpocock-skills:diagnosing-bugs` on that check before
  editing: repeated failed attempts mean the cause is not where the briefs looked.
- **Fable only for the orchestrator.** A unit or reader on Fable needs the user's explicit decision.
- **Readers: Haiku** (`model: "haiku", effort: "high"`) for a bounded read-only question with a
  literal answer — locate, extract, list, summarise named files or command output. It decides
  nothing, so the orchestrator checks what it uses. Pass `model: "sonnet", effort: "high"` instead when
  the reader must judge — compare designs, assess a risk, explain why something fails. Readers have
  no definition of their own, so pass the effort explicitly. Use `Explore` for location search.

The orchestrator keeps the session's model and effort for its own decisions.

Track handles and completions. When the host refuses another agent, start it as soon as one returns.

## Worktree isolation

Create parallel slice worktrees explicitly from the current task candidate. This avoids depending on
host isolation defaults that may start from another branch without the spec or landed slices:

```bash
git worktree add -b <slice-branch> ../wt-<slice> HEAD
```

Set the new worktree up as the repository documents, and check by name the fixtures and environment variables the tests
need: a missing one can skip a test instead of failing it. Supply what you can; name the rest, and the checks it skips,
in the brief.

Give the unit that directory. On return, inspect its commits and integrate them:

```bash
git cherry-pick <task-branch>..<slice-branch>
git diff <slice-branch> -- <its Owned paths> <any outside paths it listed>
```

Require an empty path diff and deciding-check evidence covering the integrated result before cleanup.
Remove only the clean worktree. Cherry-picking leaves the source branch outside target ancestry, so
`git branch -D <slice-branch>` is allowed only after those integration checks. Never discard unlanded
work or use force to hide a dirty checkout.

## Unit size and partial returns

A capped slice returns partial when unfinished. The orchestrator reads landed commits/diff, check evidence,
proven and remaining criteria. Permit one fresh unit with those facts — not a `SendMessage`
continuation, which resumes the large context the cap stopped and re-reads it on every turn. After a
second partial, finish directly or split the remainder into independently verifiable slices.
Coordinate ownership, preserve the acceptance criteria and validate updated dependencies before dispatch.
Escalate only a scope decision or a concrete external blocker. Record the consumed retry beneath the slice:

```text
Partial: <unit> at maxTurns; landed <commits>; redispatched once
```

The plan parser ignores this line; it preserves the retry decision across resume. A partial return
is not completion.

## Method placement

| Method | Workspace |
|---|---|
| domain-modeling | task branch; its saved design artifacts are committed |
| prototype | disposable branch/worktree for the experiment |
| diagnosing-bugs, reading | task branch |
| diagnosing-bugs, probe edits | disposable workspace |
| code-review, deep-review | immutable candidate SHA |

Spec creates the task branch before a method writes design artifacts.
