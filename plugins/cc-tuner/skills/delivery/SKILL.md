---
name: delivery
description: Takes a pull request, or the current branch, from where it stands through checks, review, CI and the authorized merge. Use when the user asks what state a PR is in or whether it was reviewed, to handle its comments, to get it ready, or to merge it, with or without a spec; and when /cc-tuner:run reaches delivery.
argument-hint: '[<pr number or URL> | <path-to-spec>]'
allowed-tools: Agent, Bash, Read, Write, Edit, Glob, Grep, Skill, TaskCreate, TaskUpdate, TaskList, TaskGet, AskUserQuestion, WebFetch, mcp__context7, mcp__chrome-devtools, mcp__cc-tuner__peers_claim, mcp__cc-tuner__peers_report, mcp__cc-tuner__peers_release
---

# Delivery

**Plugin root: `${CLAUDE_PLUGIN_ROOT}`.** Only this file gets the variable filled in: wherever a reference
or a route writes `${CLAUDE_PLUGIN_ROOT}/…` or `<plugin root>/…`, use this path.

This stage owns everything from the first push to the reconcile after the merge. `/cc-tuner:run` invokes it for a
verified candidate and on resume; the user starts it on any pull request. `/run` owns the slices and the
[local handoff](../run/SKILL.md#who-may-stop-the-run).

## Started on a pull request

Skip this section when `/run` invoked the stage.

**The request sets where to stop.** An earlier permission in the conversation does not widen it.

| The user asks | Do | Leave |
|---|---|---|
| what is its state, was it reviewed | read and [report](#the-report) | everything: no push, comment, rerun or fix |
| handle the comments | check each one against the code, fix the confirmed ones, push, answer all | unrelated CI failures, the merge |
| get it ready | the whole [route](#the-route) up to the merge | the merge |
| merge it | what is missing of "get it ready", then merge this PR | other PRs, deployment, migrations |

**Read first.** Resolve the PR from the argument or the current branch. Read its state, discussion, reviews,
`cc-tuner-*` records and Codex thread state. A record covers the SHA it names. A question about the state ends
here, with the report.

**For the other requests,** work in a clean checkout of the PR's head:
- to get it ready or merge it, run `cc-tuner:verify` when no verification is published; when one is and later
  commits exist, prove again what they affect, in a record that still lists every criterion;
- an open slice in the PR's plan goes back to `/cc-tuner:run`;
- on someone else's PR, report the changes you would make unless asked to push;
- nothing stops an unqueued heavy check here: start it through
  [heavy.sh](../run/references/placement.md#heavy-checks) yourself.

**Without a spec** the same checks run, with these sources:
- host: the first field of `bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/host.sh" --delivery`, passed to the
  [preflight](../run/references/hosts.md). When it answers `missing` for a delivery block, leave the PR's files
  alone: check the CLI login and follow the plugin's route for that host with the destination `host.sh` printed;
- target: the PR's base; strategy: the one the repository allows; of several, the one its merged PRs used. Ask only when
  they do not show one;
- acceptance: the PR description and its issue. Write the list to a file, pass it wherever a step names the spec,
  and show it with the first report; ask when there is none;
- review: `none:no spec`, so you judge the candidate after step 2. Required Codex review needs a spec
  tracked in the candidate; an advisory `/cc-codex-triage:review` does not;
- CI: the mode [local-ci.md](../run/references/local-ci.md) gives; `none` is the user's decision;
- records: a scratch directory from `mktemp -d` holds the verification. The commits and the acceptance list
  with its evidence stand in for the `Fixes:` line and the DoD;
- merge: `merge.sh --review 'none:no spec' …`. `--unmanaged` skips every check: only when the user asked for that.

## The report

Every final answer of this stage, and every answer about a PR's state, opens with these lines. Say
`not run` for what did not run; a general-purpose subagent that read the diff is `subagent review`,
neither deep-review nor Codex. For a SHA other than the head, say what the newer commits change.

```text
PR: #<n> — <title>, head <sha>
review: <deep-review | code-review | subagent review | own check>: <result> @<sha> · Codex: <verdict>, round <n>/<cap> @<sha> | not run
checks: <full suite | which tests>: <result> @<sha> · CI: <state> · verified: @<sha>, <n> NOT PROVED
waiting for: <what, and who can lift it> | nothing
```

## Checks between rounds

The full suite runs:
- on the assembled candidate, before the first review round;
- before the closing round, when only that one is left: a failure found after it has no round of its own;
- on the commit the last approval covers. A CI job or an earlier run on that commit counts.

In between, after a fix batch or a merge of the target, run the tests of the changed code **and of what
imports or calls it**, with the quick whole-tree checks (types, lint, generated files). However widely the
changed code is used, the full suite waits. Stop a check whose commit is no longer the candidate. A failure in
the last full run is an ordinary fix batch, with its tests and a round that covers it.

## Merge authorization

A write is **reserved** when the user, the repository's instructions or a permission rule leaves it to a
person. Any other write is allowed once the task covers it:
- starting `/cc-tuner:spec` covers the task branch, its commits, the planned issue and its card, not a push;
- `/cc-tuner:run` covers commits and board and tracker updates;
- `/cc-tuner:run` the user started without `--local-only`, or a request about a PR other than its state, also covers
  the push, the PR, its records and comments;
- `--auto` or an explicit request to merge covers the merge. Nothing here covers a deployment, release or migration.

Continue through the last allowed write, then hand over the first reserved one with its command.

## Synchronize the target

- Fetch it before the first publishable candidate and before delivery. Offline, use the known base and record
  the pending sync.
- Merge an advanced target and reverify the evidence it affects; rebase only work that is neither published nor
  reviewed. Keep unrelated WIP out. A conflict that needs a product decision blocks only what depends on it.
- The review base is a literal synchronized target SHA. Keep it and the spec path fixed for the thread.
- While rounds are running, the closing one included, leave an advancing target alone unless it conflicts.
- After the approval, merge an advanced target with a merge commit and get approval for the new candidate.
  Under `review: codex` claim `begin --integration` while that merge is HEAD: the round covers the conflict
  resolutions and does not spend the cap. Any other edit goes into a later commit and takes a normal round.

## Owner feedback on a candidate

Fix it as a [fix batch](#fix-batches). For UI, open the changed screen through the browser MCP and walk the
scenario before answering. Recheck the criteria the change touches and record what you saw, with its SHA, beside
the DoD evidence. Leave the verification record as it is, since the merge reads
only the latest one. Run `verify` again when the change alters behaviour beyond what you observed.

## The route

On resume, reconcile a merged PR instead of opening or merging it again. Repeat the
[host preflight](../run/references/hosts.md) in every checkout and publish only after it passes. While the push
is reserved or blocked, do steps 2 and 3 on the local candidate and keep the records as files. A new commit needs its own approval and CI, but restarts no advisory pass.
A shared task delivers the whole set [shared-task.md](../run/references/shared-task.md) defines.

1. **Push and open or locate the PR.** Look for it by branch and head first, also after a create that got no answer.
   Create it as a draft with explicit `--head <branch>` and `--repo`, described with `mattpocock-skills:pr` when available.
   Its repository, base and head SHA must match the clean candidate. Post the verifier's file unchanged:
   `gh pr comment <pr> --body-file "$VERIFY_FILE" --repo "$DELIVERY_HOST/$DELIVERY_PROJECT"`.
   Move the card as [board.md](../run/references/board.md#card-lifecycle) says.
2. **Choose one advisory workflow for the first clean candidate.** Take the first that matches;
   judge the surface before the size.
   - Your own check for a mechanical change: one that a tool or a single repeated edit produced and that
     touches no sensitive surface, whatever its size. Repeat it on the base, compare the results, search for
     leftovers, and review whatever differs as an ordinary change.
   - `deep-review` for a sensitive surface, at least 15 production files or 500 production lines, multiple
     repositories/services, or a major architectural boundary. Sensitive surfaces are
     authentication/authorization/secrets/cryptography; migrations or destructive data operations; public
     APIs, persisted schemas or cross-service contracts; money/pricing/billing;
     infrastructure/CI/deployment/release; and security-relevant input handling. Values, defaults, fixtures
     and configuration count when they decide behaviour there.
   - Otherwise `mattpocock-skills:code-review`: the review base SHA is its fixed point, the spec path its spec,
     the rule files `${CLAUDE_PLUGIN_ROOT}/assets/agent-rules/instruction.md` leads to its standards. Dispatch its
     Standards and Spec subagents with placement's model and effort for ordinary review.

   When you suspect a risk no reviewer would look for, test it yourself or add a reviewer briefed on that risk
   alone. If fixes newly meet a deep-review trigger, escalate once. Triage the findings per
   `.claude/rules/sdlc.md`: validate each one, refute speculative extensions and code smells that cost nothing
   here, and fix the rest as [fix batches](#fix-batches).
3. **Get the verdict,** and publish each round's verdict before acting on its findings.
   - `review: codex`: a cc-codex-triage `--required` round at the exact SHA, in the candidate worktree, with one
     task-specific `--thread` for all rounds and `merge.sh`. A fix commit takes a new round;
     [At the cap](#at-the-cap) says what follows the last one.
   - `review: none:<reason>`: once step 2's findings are fixed or refuted with `file:line` evidence, you judge
     the candidate. After a fix commit, re-check the affected findings and judge again.
   - Paths deep-review reports as `not covered`: name them in the Codex round's brief. Under `none`, read them
     yourself or ask the user to accept the gap.

   Publish it yourself, as [hosts.md](../run/references/hosts.md#publish-a-verdict-on-github) shows; the command
   never goes into the Codex prompt. Then push the fixes. A refuted or deferred finding needs none: judge the
   same SHA again, without an empty commit or a thread reset. After an `APPROVE`, fix a note only when it is a
   real defect; record any other as [future work](../run/references/sdlc.md#recording-independent-future-work).
4. **Record a user decision to merge without approval** only after the user gave it in this session: a comment
   `cc-tuner-accepted: <head-sha> <who>: <what was accepted>`, published from a file as
   [local-ci.md](../run/references/local-ci.md) shows. `merge.sh` honours it under `--review 'none:<who> decided at
   the cap'` and only for that head.
5. **Record the DoD before the merge:** each item with its evidence, in a PR comment and not in a commit, which
   would move the reviewed SHA. An acceptance criterion left `NOT PROVED` holds the merge,
   also under `--auto`, until it is proved or the user waives it; record who and when. An `[eyes]` one is proved by a
   person's look or by the machine replacement the spec names.
6. **Mark the PR ready and merge through the checked script.** Run
   `gh pr ready <pr> --repo "$DELIVERY_HOST/$DELIVERY_PROJECT"` on a draft and wait for the checks it starts.
   Recheck the [target](#synchronize-the-target). Under `ci: none` publish [the local record](../run/references/local-ci.md)
   for this head. Then use the spec's strategy, CI mode and review thread:

   ```bash
   bash "${CLAUDE_PLUGIN_ROOT}/scripts/merge.sh" [--ci <mode>] [--review none:<reason>] <pr> <squash|merge> <candidate-sha> [<review-thread>]
   ```

   When the merge is not authorized, add `--check-only`, hand over the merge command and keep deliver pending
   until the merge is observed. Fix any refusal, a person's standing request for changes included; do not
   substitute raw CLI/web/API merge or direct push. Merging can ship: before ordering merges across repositories
   or saying how a change reaches production, read the target's last deployment and the platform's settings.
7. **Reconcile after the merge.** Clean up through [sdlc.md](../run/references/sdlc.md#after-the-merge). In the
   tracker `docs/agents/issue-tracker.md` names, close only a fully delivered issue
   ([local files](../run/references/local-issues.md)), and move the card. Report reserved updates.

Before the final answer, follow [runtime-cleanup.md](../run/references/runtime-cleanup.md).

### Fix batches

A fix batch is the findings of one round grouped by cause. `/run`'s
[Delegating a slice](../run/SKILL.md#delegating-a-slice) says who fixes it. Commit its record under the plan's
slices before the next round: `Fixes: <advisory | round n> → <commits> — <finding classes>[; outside slices: <paths>]`.
When a class is already on such a line, the earlier fix covered one instance: sweep every site of the cause with
`mattpocock-skills:diagnosing-bugs` first.

**When rounds stop converging.** Two rounds in a row with defects in one mechanism, or findings in what earlier
fixes added, mean the mechanism is wrong. Replace it with a simpler one or one the repository already has.
Cutting it or moving it to its own PR changes the scope: ask the user once, with the rounds spent and what each
option leaves uncovered.

### At the cap

1. Commit the last fixes, run the full suite and claim the closing round, `begin … --closing`. No question needed.
2. If it blocks, or every finding was refuted and there is no fix to commit, ask the user once, unless they already decided: the
   simpler mechanism or the cut, more rounds, or a merge on their decision (step 4). Meanwhile keep fixing what is safe.
3. More rounds: **At the cap** in the companion's `skills/codex-triage/references/required-review.md` has the
   command and how many rounds to name.
