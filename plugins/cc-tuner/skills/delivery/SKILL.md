---
name: delivery
description: Takes a pull request, or the current branch, from where it stands through checks, review, CI and the authorized merge. Use when the user asks what state a PR is in or whether it was reviewed, to handle its comments, to get it ready, or to merge it, with or without a spec; and when /cc-tuner:run reaches delivery.
argument-hint: '[<pr number or URL> | <path-to-spec>]'
allowed-tools: Agent, Bash, Read, Write, Edit, Glob, Grep, Skill, TaskCreate, TaskUpdate, TaskList, TaskGet, AskUserQuestion, WebFetch, mcp__context7, mcp__cc-tuner__peers_claim, mcp__cc-tuner__peers_report, mcp__cc-tuner__peers_release
---

# Delivery

**Plugin root: `${CLAUDE_PLUGIN_ROOT}`.** Only this file gets the variable filled in: wherever a reference
or a route writes `${CLAUDE_PLUGIN_ROOT}/…` or `<plugin root>/…`, use this path.

`/cc-tuner:run` invokes this stage when the candidate is verified, and again on resume before any
delivery step. The user starts it directly on any pull request. It owns everything from the first push to
the reconcile after the merge, with merge authorization, target synchronization and owner feedback. `/run` owns
the slices, the [local handoff](../run/SKILL.md#who-may-stop-the-run) and
[ending the run](../run/SKILL.md#ending-the-run); [verify](../verify/SKILL.md#3-choose-the-proof-per-behaviour)
owns when an earlier result still counts.

## Started on a pull request

Skip this section when `/run` invoked the stage.

**The request sets where to stop.** An earlier permission in the conversation does not widen it.

| The user asks | Do | Leave |
|---|---|---|
| what is its state, was it reviewed | read and [report](#the-report) | everything: no push, comment, rerun or fix |
| handle the comments | check each one against the code, fix the confirmed ones, answer all | unrelated CI failures, the merge |
| get it ready | the whole [route](#the-route) up to the merge | the merge |
| merge it | what is missing of "get it ready", then merge this PR | other PRs, deployment, migrations |

**Find what exists before doing anything.** Resolve the PR from the argument or the current branch, and
work in a clean checkout of its head. Read its state, discussion, reviews and the records earlier
sessions published on it (`cc-tuner-verified`, `cc-tuner-verdict`, `cc-tuner-local-ci`), and the Codex thread
state of that worktree. A record covers the SHA it names; for commits after it, run what they affect.
Without a published verification, run `cc-tuner:verify`. An open slice in the PR's plan goes back to
`/cc-tuner:run`. When creating a PR gets no answer, look for it by branch and head before trying again.

**Without a spec** the same checks run, with these sources:

- host: the first field of `bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/host.sh" --delivery`, passed to the
  [preflight](../run/references/hosts.md) as the spec's host. The target is the PR's base. When the preflight
  answers `missing` for a delivery block, leave the PR's files alone: follow the plugin's route for that host with
  the remote, hostname and project `host.sh` printed, after checking the CLI login;
- acceptance: the PR description and its issue. Show the list with the first report; ask when there is none;
- review: `none:<who decided>`. The advisory review of step 2 runs and you judge the candidate. Required
  Codex review needs a spec tracked in the candidate; an advisory `/cc-codex-triage:review` does not;
- CI: `required`, or `any` when the target requires none; with no CI at all, the user's decision and
  [the local record](../run/references/local-ci.md);
- strategy: the one the repository allows; ask once when it allows several;
- records: write the verification to a file in a scratch directory made with `mktemp -d`. There is no plan for a
  `Fixes:` line and no DoD: the commits and the acceptance list with its evidence take their place;
- merge: `merge.sh --review 'none:<who>' …`. Its `--unmanaged` skips every check, so it is for a merge the
  user asked to do unchecked.

Push to the user's own PR. On someone else's, report the changes you would make unless asked to push.
A session without a plan has no heavy-command barrier: start heavy checks through
[heavy.sh](../run/references/placement.md#heavy-checks) yourself.

## The report

Every final answer of this stage, and every answer about a PR's state, opens with these lines. Say
`not run` for what did not run; a general-purpose subagent that read the diff is `subagent review`,
neither deep-review nor Codex.

```text
PR: #<n> — <title>, head <sha>
review: <deep-review | code-review | subagent review | own check>: <result> @<sha> · Codex: <verdict>, round <n>/<cap> @<sha> | not run
checks: <full suite | which tests>: <result> @<sha> · CI: <state> · verified: @<sha>, <n> NOT PROVED
waiting for: <what, and who can lift it> | nothing
```

A SHA other than the head means the newer commits are not covered: say what they change.

## Checks between rounds

The full suite earns its time twice: on the assembled candidate before the first review round, where it
finds what focused tests missed, and on the commit the last approval covers. A CI job that runs the
suite on that commit is the second run.

In between, after a fix batch or a merge of the target, run the tests of the changed code **and of what
imports or calls it**, with the repository's quick whole-tree checks (types, lint, generated files).
However widely the changed code is used, the full suite waits for the approval. Stop a queued or running
check whose commit is no longer the candidate. When the last full run fails, its fix is an ordinary fix
batch: a new commit, its tests, and the round that covers it. When only the closing round is left, run the
suite before claiming it: a failure found after it has no round of its own.

## Merge authorization

User and repository permissions govern each write, including commits, push,
PR/MR creation, comments, board updates and merge. A request for PR delivery covers its ordinary
branch push, draft PR and evidence comments wherever repository policy permits them. `--auto` or an explicit request to merge
authorizes a merge within those boundaries. It grants no deployment, release or migration authority.
Continue through the last permitted action. When only merge is reserved, run the checked preflight
and hand over the candidate and command.

## Synchronize the target

Fetch the target before the first publishable candidate and before delivery. If offline, verify
and review against the known local base and record the pending sync. Integrate an advanced target
within scope, then reverify affected evidence. Prefer merge on published branches or after review
began; rebase only unpublished work when policy permits. Preserve unrelated WIP, using a clean
task checkout when needed. A conflict that needs a product decision blocks only its dependent work.

Pass a literal synchronized target SHA as the initial review base; keep it and the spec path fixed
for that thread. Later target updates are merged without changing that base. If target advances
after approval, integrate it with a merge commit, refresh affected evidence and obtain approval for
the new candidate; under `review: codex` claim that round with `begin --integration`, which reviews
the integration, conflict resolutions included, without spending the cap. Put any other edit into its own
commit. While rounds are still running, the closing one included, leave an advancing target alone unless
it conflicts: merge it once, after the approval.

## Owner feedback on a candidate

A change the owner asks for on a candidate is a review finding, fixed as a fix batch. For UI, open the
changed screen through the browser MCP and walk the scenario before answering. Then recheck the
criteria the change touches and add what you observed to the verification record; your own observation
is enough. Run `verify` again when the change alters behaviour beyond what you observed.

## The route

On resume, read the existing PR and review state, and reconcile an already merged PR instead of
opening or merging it again.

Repeat the [host preflight](../run/references/hosts.md) for every checkout. Publish only after it
passes and the task permits the write. If publication is pending, complete the available local
review from step 2 and follow the local handoff.

A new commit needs fresh authoritative approval and CI, with acceptance and DoD evidence covering
the resulting candidate. Local checks follow [Checks between rounds](#checks-between-rounds); a new SHA does not restart findings
already read or advisory passes already completed. Shared-task delivery also covers the complete repository/SHA set defined in [shared-task.md](../run/references/shared-task.md).

1. **Push and open or locate the PR.** Push the task branch to the selected remote and pass the explicit
   `--head <branch>` and `--repo` when creating its PR. Verify its repository, base and full head SHA against the
   clean candidate. Use `mattpocock-skills:pr` when available; otherwise describe the change and
   its evidence. A small fix fits in a paragraph. Add a risk section when a concrete risk needs it.
   Pass the verifier-owned file directly to `gh pr comment <pr> --body-file "$VERIFY_FILE" --repo "$DELIVERY_HOST/$DELIVERY_PROJECT"`.
   On resume reuse the matching record. When a board is named, move the card to In review if available.
2. **Choose one advisory workflow for the first clean candidate.**
   - `deep-review` for a sensitive surface, at least 15 production files or 500 production lines,
     multiple repositories/services, or a major architectural boundary. Sensitive surfaces are
     authentication/authorization/secrets/cryptography; migrations or destructive data operations;
     public APIs, persisted schemas or cross-service contracts; money/pricing/billing;
     infrastructure/CI/deployment/release; and security-relevant input handling. Values, defaults,
     fixtures and configuration count when they decide behaviour on these surfaces. Deep-review owns
     packet preparation, sharding, the lens limit and the line it prints before dispatch.
   - Your own check for a mechanical change: one that a tool or a single repeated edit produced and
     that touches none of these surfaces, whatever its size. Repeat the transformation on the base,
     compare the results, and review whatever differs as an ordinary change.
   - Otherwise `mattpocock-skills:code-review`: give it the review base SHA as its fixed point, the
     spec path as its spec and the rule files found by following the agent-rules block in the root instruction file (`AGENTS.override.md` when non-empty, else `AGENTS.md`) as its standards, so it
     neither asks for them nor guesses from issue links. Dispatch its two subagents, Standards
     and Spec, with placement’s model and effort for ordinary review,
     and keep their reports separate. When you suspect a risk neither would look for, test it
     yourself, or add a reviewer briefed on that risk alone when an independent look is worth it. Fix a documented-standard or
     spec finding once validated, and a code smell only when you agree it costs something here; list
     the smells you declined.
   - Claude Code's built-in `/code-review <level> <target>` only when the user asks for it. Put the
     level first: a level written after the target is read as part of the target. It has no Spec
     axis, so the spec's acceptance stays yours to check, and `max` dispatches a verifier per
     candidate finding, which is costly on a large candidate. Pass base, candidate and spec; run
     without publishing findings automatically.

   Deep review already covers Spec and Standards, so one workflow is enough; a reviewer briefed on a
   single risk may join either. If fixes newly meet a
   deep-review trigger, escalate once. These are not merge gates. A deep-review `INCOMPLETE` names the
   lenses/paths nobody read; the table below says who closes that gap.

   Triage findings per `.claude/rules/sdlc.md`: validate them against the agreed outcome,
   repository rules and evidence; refute speculative extensions outside the spec or rules (style
   notes with no violation do not move the candidate); fix the rest grouped by cause, then verify the
   affected findings and continue to required review.

   **Fix batches.** A fix batch is the findings of one round grouped by cause. It has no slice; who
   fixes it follows `/run`'s Delegating a slice, and a unit gets a fix brief: the findings, the paths
   it may change, its focused check. Record it under the slices with the next fix commit, or the
   delivery commit: `Fixes: round <n> → <commits> — <finding classes>` (the parser ignores the line).
   When a finding's class is already on a `Fixes:` line, the earlier fix covered one instance: sweep
   the class with `mattpocock-skills:diagnosing-bugs`, fixing every site of the same cause before the
   next round.

   **When rounds stop converging.** Two rounds in a row with defects in one mechanism, or findings that
   sit in what earlier fixes added, mean the mechanism is wrong rather than unfinished. Before another
   round, say what it is for and pick: a simpler one, one the repository already has, or none. Take the
   first two yourself. Cutting it, or splitting it into its own PR, changes the scope: ask the user once,
   with the rounds spent and what each option leaves uncovered. Record independent
   future work through [sdlc.md](../run/references/sdlc.md#recording-independent-future-work).
3. **Finish each required review round before acting on its findings.** Include the publication
   command below in the required-review brief, including rounds after fixes. The round ends with
   its recorded verdict on the PR when publication is authorized. Then triage findings, including
   optional notes accompanying an APPROVE, and push any fix.

   Give each round its own receipt in the run’s private scratch directory. Use the companion claim
   as its filename for Codex, or a fresh UUID for your own judgement. Keep the filename and contents
   for retries. Under `review: codex`, finish a recorded approval in one Bash call from the candidate:

   ```bash
   bash "$COMPANION/scripts/review-state.sh" check "$THREAD" > "$ROUND_FILE" &&
     python3 "${CLAUDE_PLUGIN_ROOT}/scripts/finish-review.py" "$ROUND_FILE" --pr "$PR"
   ```

   Here `COMPANION` is the cc-codex-triage install and the helper belongs to cc-tuner. Pass the
   expanded absolute helper path into the companion skill. For a validated REQUEST_CHANGES, including
   blocking findings at the cap, use the SHA pinned at begin. For `review: none:<reason>`, use the
   SHA and decision you judged. In either case write the one-line receipt
   `cc-tuner-verdict: <APPROVE|REQUEST_CHANGES> <judged-sha>` and call the same helper.
   An incomplete round has no verdict to publish.

   Without publication authority, omit `--pr` and retain the receipt. If GitHub is unavailable,
   continue safe local fixes. Retry the saved receipt on the same PR before the next push or
   review round. On resume pass the existing file directly to the helper. The helper reuses the
   authenticated author’s review for that round and pins GitHub's `commit_id` to the reviewed SHA. A
   moved head needs its own review.

   | | `codex` (default) | `none:<reason>` |
   |---|---|---|
   | verdict owner | cc-codex-triage `--required` at the exact SHA, one task-specific `--thread` for all rounds and `merge.sh`, in the candidate worktree | you: after step 2's findings are fixed or refuted with `file:line` evidence, you judge the candidate |
   | after a fix commit | a new required round on the new SHA | re-check the affected findings on the new SHA, not a new fan-out, then judge again |
   | deep-review `INCOMPLETE` | name the unread lenses/paths in the round's brief | read those paths yourself before judging, or ask the user to accept the gap |
   | review cap (`--cap`; cc-codex-triage owns the default) | commit the fixes of the last round and claim the closing round over them, `begin … --closing`: one per set, no question needed. An older bridge answers with a usage error and has none. If it blocks, stop review rounds, keep fixing what is safe, and ask the user once, offering the simpler mechanism or the cut beside the rounds: more rounds (`review-state.sh renew <thread> --by <who> [--rounds N]`, same thread) or merge on their decision. `--by` names who agreed, in this conversation, to more rounds of this thread; one yes covers one renew. Pass `--rounds N` when they named a number, since without it the renewal is the whole cap; cc-codex-triage before 0.20.0 answers it with a usage error and renews nothing: then ask whether the whole cap is agreed, or update the bridge, and renew only on that answer | — |
   | user decides to merge without an approval | merge under `--review 'none:<who> decided at the cap'` with a decision record (step 4) | decision record (step 4) |

   An advisory review that returns reports rather than a verdict (Standards and Spec) is input to the
   owner, never a verdict to copy. A finding refuted with evidence or deferred by the user needs no
   code change: re-judge the same SHA. Do not manufacture an empty commit to move the candidate, and
   do not reset a thread to seek a more favourable verdict.
4. **Record a user decision to merge without approval** only after the user gave
   it in this session, naming them and what they accepted:

   ```bash
   REC=$(mktemp) && cat > "$REC" <<'EOF'
   cc-tuner-accepted: <head-sha> <who>: <what was accepted>
   EOF
   gh pr comment <pr> --body-file "$REC" --repo "$DELIVERY_HOST/$DELIVERY_PROJECT"
   ```

   `merge.sh` honours it only under `--review none:<reason>` and only for that exact head.
5. **Record the spec's DoD before merge.** Name each item and its evidence in a PR comment or body
   section. Do not commit it to the spec (that moves the reviewed SHA) or to the integration target.
6. **Mark the PR ready and deliver through the checked script.** When the candidate is verified,
   judged and its DoD recorded, run `gh pr ready <pr> --repo "$DELIVERY_HOST/$DELIVERY_PROJECT"` if
   it is a draft and wait for the checks that start then. Recheck target advancement as
   [Synchronize the target](#synchronize-the-target) describes. When
   [Merge authorization](#merge-authorization) permits delivery, merge with the spec's
   strategy, CI mode, pinned head and same review thread:

   ```bash
   bash "${CLAUDE_PLUGIN_ROOT}/scripts/merge.sh" [--ci <mode>] [--review none:<reason>] <pr> <squash|merge> <candidate-sha> [<review-thread>]
   ```

   Omit `--ci` for `required`. The thread is required under `review: codex`.
   If any participating spec declares `none:<reason>`, read [local-ci.md](../run/references/local-ci.md)
   before this step and record the exact candidate's local evidence as it requires.
   For a shared task, complete the reference's preflight of **all** candidates before any merge,
   then follow its declared-order and partial-delivery recovery instructions.

   Without merge authorization, run this command with `--check-only` and hand the passing candidate and merge
   command to the user. `--check-only` requires everything a merge does; it only skips the final
   merge action. Keep deliver pending until the merge is observed.

   The script stops while another person's request for changes stands. It rechecks required review, public verdict, the verify record, the selected CI
   checks and PR head. Fix any refusal; do not substitute raw CLI/web/API merge or direct push.
   Merging can ship. Before ordering merges across repositories, or telling the user how a change reaches
   production, read how the target deploys from its last deployment and the platform's settings;
   workflows and runbooks alone have been out of date.
7. **Reconcile after merge.** Sync targets and clean up task branches/worktrees through
   [sdlc.md](../run/references/sdlc.md#after-the-merge). If tracker writes are authorized, use the tracker named by
   `docs/agents/issue-tracker.md`. Close only a fully delivered issue and set its card to Done.
   For `tracker: local`, follow [local-issues.md](../run/references/local-issues.md).
   Close an epic and move its card to Done only after its last sub-issue closes. A partial `Refs`
   merge keeps both open; return the card to In Progress. Report reserved tracker updates in the
   handoff. Keep completion records off the integration target.
