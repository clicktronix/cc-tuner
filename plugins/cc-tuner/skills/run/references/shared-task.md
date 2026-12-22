# One task across repositories

Read when the work spans repositories or a spec names `second-repo` or `shared-task`. These are
instructions for the invoking skill's stage; they do not start another lifecycle. `/run` remains the
orchestrator.

## Spec and plans

Coupled work has one shared outcome and issue, plus a local spec and plan per checkout.
Commit the files and open a PR/MR when authorized. Local-only participants use the files on disk.

The **primary spec** owns the shared outcome, cross-repository prerequisites, combined acceptance
checks and merge order. Its `second-repo` entry identifies the companion checkout, branch and local
spec path. The companion's `shared-task` links back to the primary spec; its local spec records its
contribution, target, merge strategy and CI policy. It is not an independently shippable task.

Prepare and validate all local specs and plans under the same contract approval. Every local spec
must meet the normal readiness requirements before unattended execution. Run `plan-path.sh` and
`plan-lint.sh` in each task checkout with that repository's local spec. Keep Owned paths relative to
the local repository, never `../...` into another checkout. Put cross-repository prerequisites in
the primary spec's test plan and the affected slice's deciding check.

Distinguish merge order from rollout prerequisites: a merged migration is not an applied migration.
Name the environment evidence required before dependent work can ship.

## One execution loop and task list

If invoked from a companion, resolve its `shared-task` to the primary spec and coordinate the whole
task there. Read every local spec and validate every plan before implementation. Execute commands,
commits and reviews in their named checkout; do not launch independent `/run` lifecycles.

Publish one combined task list after preparing the plans. Name each slice task
`Slice <n> — [<repo>] <title>`, `<repo>` being its checkout's directory name (the mod finds the plan
by it), carry the local plan edges and add cross-repository edges from the primary spec. Reconcile missing tasks
and completed slices on resume. Use one verify → review → deliver chain for the shared result.

Read each local ready batch and select work whose shared prerequisites are satisfied. Local
`ready-batches` establishes only local readiness. Update the prerequisites when review changes the
plan; a ready local batch does not discharge an external dependency.

## Combined verification

Exercise the combined acceptance checks across the actual checkouts. Identify each clean participant
by commit SHA and each uncommitted one by base SHA, inspected task diff and new files. Record which
set was tested together and any missing evidence. A local proof can precede synchronization or
archiving; only committed candidates can earn publishable records.

## Review and delivery

When publication is permitted, synchronize targets, archive specs and update cross-repository links.
Validate edits in each checkout before committing and against HEAD afterwards. Recheck combined
acceptance against the final candidate set before any merge. Give each required reviewer its local
spec, the primary spec, companion diffs and SHAs. Record the PR/MR, candidate SHA, thread and CI
policy per participant on the primary PR/MR, or in the local report for a remote-less task.

Apply [hosts.md](hosts.md) in every checkout at startup and delivery. A missing credential or route
keeps that participant's publication pending; independent local slices and combined verification
can proceed. A participant whose commit or publication belongs to a person follows the local
handoff in `/run`. Preserve the full candidate set for the eventual coordinated delivery.

Before merging any participant, run the preflight in every candidate's checkout, using its own PR,
SHA, strategy, CI mode and review thread: `merge.sh --check-only` for a GitHub candidate, every route step
up to the merge for the others. All must pass.
Every participant carries its own committed plan; one without it is prepared and its candidate
evidence re-earned. `merge.sh` refuses a PR with neither a plan nor a named review, and refuses
`--unmanaged` for one that has either — never use `--unmanaged` to deliver a companion.

Follow `/cc-tuner:delivery`'s **Merge authorization** for every participating repository. When authorized, merge
in the primary spec's declared order with each repository's checked command (`merge.sh`, or its route).
Otherwise hand the passing candidates and ordered merge commands to the user; observe merges before
reconciliation. If a target advances meanwhile, follow delivery's target synchronization, refresh affected
evidence and repeat all remaining participants' preflight before the next merge.
Confirm each merge and its stated rollout prerequisites before the dependent merge. If a necessary
deploy or migration is not authorised, report the blocker and continue independent work without
claiming delivery. After a partial merge, retain its record and resume only the remaining work;
do not re-merge or reset history.

Partial PRs use `Refs`, not `Closes`. Reconcile targets, branches and worktrees in every repository;
close the shared issue only when combined acceptance and all delivery prerequisites are satisfied.
