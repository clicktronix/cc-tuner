# A run spends heavy checks once and keeps executors on focused ones

**Goal:** in a session running `/cc-tuner:run`, a heavy check runs once per candidate and through the
machine's slots, neither the orchestrator nor an executor can start one by forgetting the rule, a slice cannot close without
fresh evidence, the orchestrator does small sequential work itself instead of waiting on one
executor, and the spec gives the owner a picture of the feature before approval.
**Issue:** #93
**Architecture:** the barriers live in the module cc-tuner already ships (`hooks/register.ts`), not
in command hooks: its `tool.call` input carries `agentId` inside a subagent and a `deny` reaches
the model as an error, the effect of exit 2 (research notes). Pure decisions go to a new module
`hooks/barriers.ts`; `register.ts` only adapts engine events to it, as it does for `peers.ts`.

- *Run record.* `peers.ts` keeps every plan this session claimed (`runs`, one per checkout in a
  shared task) in its record on disk: added by `peers_claim` of a plan and kept when the plan has no open Owned paths left (the claim itself
  still goes), cleared by `peers_release {run: true}` at Ending the run and by a session end that starts a new
  conversation (`/clear`, `/resume`, logout); an exit leaves it for the resume to adopt. It
  survives a module reload and a resume, so verify, review rounds, fix batches and chat fixes stay
  covered.
- *Heavy-command barrier.* While this session holds a run record, a Bash step (`steps()`) that
  equals an entry of a heavy-command list plus only flags (a number after a flag counts as its
  value), redirects and pipes is denied, for the orchestrator and every unit. The barrier guards this
  run's checks: the lists consulted are those of the session's checkout and every run plan's checkout,
  so where a `cd` chain leaves the shell does not matter. A trailing `VAR=value`, path or node id makes the step
  focused. A `heavy.sh … --` call runs. The deny names the plan's `target_test` (when one plan's
  checkout holds the step; otherwise none), the `heavy.sh` form and a `CC_TUNER_ACK=<key>` prefix bound
  to the exact command text that lets it through. No run record or no readable list → the call runs (fail open).
- *Heavy-command list.* `.claude/cc-tuner/heavy-commands` in the target repository, committed, one
  command prefix per line, `#` comments. `/cc-tuner:setup` (node 0b) proposes the heavy entry points
  it finds in Makefile, package.json, justfile and pyproject, and writes the file after the owner
  approves it through `AskUserQuestion`. `doctor.sh` prints `WARN` when the file is absent.
  When the list exists, `spec-lint.py design` reads `full_test` and `target_test` as plain commands
  joined by `&&` or `;` (other shell forms are refused: put the logic in a script); at least one command
  of `full_test` must be on the list, none of `target_test`. (Changed after the external review of
  2026-12-06: the per-part rule refused `npm run lint && npm test`, and shell parsing let
  `cd . || make check` pass.)
- *Slice-close barrier.* While a run record is held, a `TaskUpdate` to `completed` is checked:
  the subject comes from the call or `TaskGet` (`$.tool.call`); a subject starting `Slice <n> — `
  needs an `Evidence:` line under slice `<n>` whose `@ <sha>` lies in `merge-base(HEAD, target)..HEAD`
  of the plan's checkout; `@ <worktree>` passes only for an untracked plan (`--local-only`). A plan
  of an older run without Evidence lines gets them recorded on resume, as the deny says. The orchestrator writes Evidence on the integrated SHA after cherry-picking a
  slice. A task resolves to a slice only when its subject equals that slice's heading; in a run of several
plans it reads `Slice <n> — [<repo>] <title>`, `<repo>` naming the plan's checkout directory. A task
that resolves to no slice completes (the barrier never borrows another plan's evidence). A failed
`TaskGet`, a non-slice subject, no run record, no resolvable `target` or a task no plan can be
attributed to → allowed. It runs no command from
  the plan.
- *Cadence (`run/SKILL.md` Test cadence).* `per-candidate`: the full suite runs once on the
  assembled candidate before the first review round; review-fix rounds run the focused checks of
  what they touched; after APPROVE it runs once more unless a CI job running `full_test` passed on that SHA. `per-batch` keeps its after-each-batch run of slices.
- *Fix batch.* The findings of a round grouped by cause; the orchestrator fixes a small one itself,
  a larger one goes to `slice-unit` with a fix brief (findings, owned paths, focused check). The
  plan gets one line `Fixes: round <n> → <commits> — <finding classes>`, written into the next round's
  or the delivery commit, no slice. The classes are what the converging-review rule compares. `general-purpose` stays for readers
  and `verify-feature`.
- *Orchestrator role.* It supervises executors and the task's progress, keeps their environment
  working, and does small work itself: a slice or fix batch on the critical path with nothing
  independent to run beside it. Executors run when two or more independent slices can proceed at
  once, or when debugging output would flood its context. Replaces "prefer delegation".
- *Chat feedback.* A change the owner asks for on a candidate is a review finding: fix, focused
  check, and for UI the orchestrator opens the changed screen through the browser MCP before
  answering; the full `verify-feature` runs before the next review handoff.
- *Converging review.* A second finding of a class already fixed in an earlier round triggers a
  sweep of that class with `diagnosing-bugs` before the next round; the `Fixes:` lines hold the
  classes across compaction.
- *Prototype.* `Prototype:` takes `prototype/<branch>` (small feature with UI: a sketch through the
  prototype skill), `visual: <path>.html` (large, backend, database or code-only feature: one page
  with flow, module boundaries, data model and sequence, committed beside the spec and opened by the
  owner before approval; spec-lint requires it in the branch's changed set), or `not needed — <reason>`.
  When a visual is due stays judgement in `spec/SKILL.md`; the blind-spots pass asks when a larger,
  backend, database or code-only feature says `not needed`.
- *Progress.* The usage statusline shows `plan <ticked>/<total> · <k> in progress` for the run
  record's plan, written by the module next to the subagent models and emptied with the run record
  (the statusline sweeps files a day old);
  without the cc-tuner statusline it joins the same status entry as `subagents:`.

Rejected: command hooks with exit 2 in `hooks.json` (a second mechanism beside the module, separate
stdin tests); frontmatter hooks in `slice-unit.md` (ignored for plugin agents); matching only the
spec's `full_test` (aliases such as `make test-unit` and `make check` pass — stokli specs name
`scripts/test.py unit`); re-running the `Evidence:` command at close (executes plan text inside the
module and waits on container tests); the claim as the run signal (it ends with the last tick,
before review); a module-memory flag (lost on reload and resume); reading the plan from disk on
every call (slow, and a slice worktree's branch has no plan); exact-string list entries (`-q` slips
past); a barrier for every session on the machine (overreach into sessions not running a plan); a slice per fix batch (a plan commit per
round, 24 rounds on #880).

## Domain model and design
Research: docs/2026-12-05-run-barriers-research.md
Glossary: GLOSSARY.md
ADR: none — every decision here is text or a module behaviour a later spec can reverse in place; none is hard to reverse
Prototype: visual: docs/ARCHIVE/PLANS/visual/2026-12-05-run-retro-fixes.html
Seams: the module's tool.call seam for Bash and TaskUpdate, driven through claude plugin test; spec-lint.py design and doctor.sh driven through their flow tests; skill text pinned by the contract test where a machine reads it
Modules: hooks/barriers.ts added behind register.ts (heavyDenial(steps, list, targetTest), closeDenial(subject, planText, inBranch)); peers.ts gains the run record; register.ts gains the TaskUpdate handler and the progress writer, and unwrap marks heavy.sh steps; spec-lint.py design gains the visual, full_test and target_test checks

## Definition of Ready
- [x] Problem/baseline: stokli #880 (2026-11-18 → 12-05): 647 full-suite runs by subagents outside heavy.sh, 10 orchestrator full gates in one day after review rounds, 196 general-purpose executors, single-executor waits; personal-os docs/plans/2026-12-05-cc-tuner-retro.md
- [x] Scope: plugins/cc-tuner hooks, skills run/spec/setup, agents/slice-unit.md, scripts spec-lint.py and setup/doctor.sh, statusline, their tests, README; out of scope: cc-codex-triage (model and effort in round output — its own spec), the second MacBook's retro
- [x] Acceptance: every criterion below has a deciding check
- [x] Test plan: commands, expected first failure, environment, and data are explicit
- [x] Delivery: one PR to main on github, CI from validate.yml

## Acceptance criteria
- [ ] [machine] With a run record and a list naming `make check` and `uv run pytest`, a subagent `cd x && make check 2>&1 | tail` and `uv run pytest -q` are denied with the target_test and an ACK key in the reason; `uv run pytest tests/x.py` and `make test TEST_PATH=y` run — checked by: bash plugins/cc-tuner/tests/flow/test_mod.sh
- [ ] [machine] The same commands from the main loop behave the same; `bash …/heavy.sh --weight 1 --label l -- make check` and the ACK-prefixed command run; no run record or no list → runs — checked by: bash plugins/cc-tuner/tests/flow/test_mod.sh
- [ ] [machine] The run record is set by peers_claim, survives the plan's last tick and a new Peers instance, and is cleared by peers_release {run: true} and session end — checked by: bash plugins/cc-tuner/tests/flow/test_mod.sh
- [ ] [machine] TaskUpdate completed on `Slice 2 — x` is denied without Evidence and with a SHA outside merge-base..HEAD, allowed with one inside it, for a non-slice task and a failed TaskGet; a plan without any Evidence line is denied too — checked by: bash plugins/cc-tuner/tests/flow/test_mod.sh
- [ ] [machine] doctor.sh prints WARN for a repository without .claude/cc-tuner/heavy-commands and ok with it — checked by: bash plugins/cc-tuner/tests/setup/test_doctor.sh
- [ ] [machine] spec-lint.py design refuses a full_test with no listed command, a heavy target_test and a non-plain chain, given an existing list; accepts `visual: <changed html>`, refuses an unchanged or missing one — checked by: bash plugins/cc-tuner/tests/flow/test_spec_lint.sh
- [ ] [machine] The statusline renders `plan 3/7 · 2 in progress` from the module's progress file and drops it when the run record is cleared — checked by: bash plugins/cc-tuner/tests/flow/test_statusline.sh
- [ ] [machine] run/SKILL.md no longer says "once after each batch of review fixes"; the slice task subject `Slice <n> — `, `peers_release` with `run: true`, the `Fixes: round` line and the `visual:` value are pinned — checked by: bash plugins/cc-tuner/tests/contract/test_contract.sh

## Test plan
- Regression test: new cases in hooks/register.test.ts and tests/flow/test_spec_lint.sh, test_doctor.sh, test_statusline.sh, test_contract.sh
- First failing check: bash plugins/cc-tuner/tests/flow/test_mod.sh; expected failure: the subagent `make check` case is allowed (no barrier exists)
- Targeted checks: bash plugins/cc-tuner/tests/flow/test_mod.sh; bash plugins/cc-tuner/tests/flow/test_spec_lint.sh; bash plugins/cc-tuner/tests/setup/test_doctor.sh; bash plugins/cc-tuner/tests/flow/test_statusline.sh; bash plugins/cc-tuner/tests/contract/test_contract.sh
- Full regression: bash tests/run.sh
- Static/build checks: claude plugin validate ./plugins/cc-tuner (inside test_mod.sh); git diff --check
- Runtime/acceptance environment: claude CLI at plugins/cc-tuner/tests/flow/CLAUDE_CODE_VERSION, jq, python3 3.9+; no network
- Negative/mutation proof: each barrier test is watched failing before its handler exists (the deny assertion reports "allowed"); instruction-only changes use the contract test's absent/present checks as the baseline/diff check

## Definition of Done
Recorded before merge where the host keeps records (PR comment, MR note, git note), not ticked here (it would move the reviewed SHA).
- Regression check was observed failing for the expected reason before the fix
- Targeted, full, static/build, runtime, and acceptance checks passed as specified; verify-feature's
  record is published where the route puts records
- Complete diff and formatter/autofix output were read; no unexplained files remain
- One advisory route ran (with at most one escalation to deep-review); valid findings were addressed
  or concretely refuted; the required review `review:` names approved the exact candidate SHA
- The head of the PR equals the reviewed SHA, and CI is green on that SHA under the mode `ci:` declares

## Completion and reconciliation
Reported after merge, not committed.
- The PR is merged with squash
- Spec/archive, issue, target sync, branches, and worktrees are reconciled

## Run config
branch: feat/run-retro-fixes
target: main
host: github
merge: squash
auto_ready: yes
ci: any — `.github/workflows/validate.yml` runs `bash tests/run.sh` on ubuntu-latest and macos-latest for every pull request; observe with `gh pr checks <pr>`.
review: codex — cc-codex-triage is installed and reviews this repository.
target_test: bash plugins/cc-tuner/tests/flow/test_mod.sh
full_test: bash tests/run.sh
full_test_cadence: per-candidate
tracker: gh
board: none
