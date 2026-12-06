# Run retro fixes — plan

**Spec:** docs/ARCHIVE/PLANS/2026-12-05-run-retro-fixes.md
**Branch:** feat/run-retro-fixes

## Slice 1 — The run's instructions spend heavy checks once and keep small work with the orchestrator
Blocked by: none
Owned paths: plugins/cc-tuner/skills/run/SKILL.md, plugins/cc-tuner/skills/run/references/placement.md, plugins/cc-tuner/skills/run/references/delivery.md, plugins/cc-tuner/agents/slice-unit.md, plugins/cc-tuner/tests/contract/test_contract.sh
Deciding check: bash plugins/cc-tuner/tests/contract/test_contract.sh
Delivers: an orchestrator reading /run runs the full suite once before the first review, fixes small batches itself, briefs slice-unit for larger ones, sweeps a repeated class, checks UI feedback in the browser, names slice tasks "Slice <n> — ", sets and releases the run record

- [x] Test cadence no longer runs the full suite after each batch of review fixes; ci: none adds one run after APPROVE
- [x] The delegation test replaces "prefer delegation"; fix batches have an owner and a Fixes: line with classes
- [x] Slice task subjects, peers_release run and the Fixes: line are pinned by the contract test

Evidence: bash plugins/cc-tuner/tests/contract/test_contract.sh → rc=0, 294 PASS (4 new pins FAIL before the text change) @ ff6f4dd

## Slice 2 — A heavy command without heavy.sh is refused during a run
Blocked by: none
Owned paths: plugins/cc-tuner/hooks/register.ts, plugins/cc-tuner/hooks/barriers.ts, plugins/cc-tuner/hooks/peers.ts, plugins/cc-tuner/hooks/register.test.ts, plugins/cc-tuner/hooks/peers.test.ts
Deciding check: bash plugins/cc-tuner/tests/flow/test_mod.sh
Delivers: in a session holding a run record, make check or bare uv run pytest -q is denied for orchestrator and executors with target_test and an ACK key; heavy.sh calls, ACK retries and focused commands run
Model: opus — an invariant spanning peers.ts and register.ts (the run record that gates the barrier) with fail-open semantics

- [x] Heavy step plus only flags is denied; positional args, node ids and VAR=value pass
- [x] heavy.sh and ACK-prefixed steps pass; no run record, no list or an unreadable list passes
- [x] The run record survives the last tick and a new Peers instance; peers_release run and session end clear it

Evidence: bash plugins/cc-tuner/tests/flow/test_mod.sh → mod=0, module tests pass (208; 5 barrier tests FAIL before) @ cd7d3f9

## Slice 3 — The repository declares its heavy commands and specs agree with it
Blocked by: none
Owned paths: plugins/cc-tuner/skills/setup/SKILL.md, plugins/cc-tuner/scripts/setup/doctor.sh, plugins/cc-tuner/tests/setup/test_doctor.sh, plugins/cc-tuner/scripts/spec-lint.py, plugins/cc-tuner/tests/flow/test_spec_lint.sh
Deciding check: bash plugins/cc-tuner/tests/setup/test_doctor.sh && bash plugins/cc-tuner/tests/flow/test_spec_lint.sh
Delivers: setup proposes .claude/cc-tuner/heavy-commands for the owner's approval, doctor warns without it (the spec-lint check of full_test/target_test delivered here was removed in round 12)

- [x] doctor.sh prints WARN without the list and ok with it
- [x] spec-lint.py design refuses full_test not covered and target_test covered; a repository without the list is unaffected (removed in round 12: spec-lint no longer lints the Run config)

Evidence: bash plugins/cc-tuner/tests/setup/test_doctor.sh && bash plugins/cc-tuner/tests/flow/test_spec_lint.sh → doctor rc=0 225 PASS, spec-lint rc=0 117 PASS @ 059fb41

## Slice 4 — A slice task cannot close without Evidence from this branch
Blocked by: 1, 2
Owned paths: plugins/cc-tuner/hooks/register.ts, plugins/cc-tuner/hooks/barriers.ts, plugins/cc-tuner/hooks/register.test.ts, plugins/cc-tuner/hooks/peers.test.ts, plugins/cc-tuner/tests/flow/test_mod.sh
Deciding check: bash plugins/cc-tuner/tests/flow/test_mod.sh
Delivers: TaskUpdate completed on "Slice <n> — " is denied until slice n has Evidence with a SHA in merge-base..HEAD; older plans without Evidence, other tasks and a failed TaskGet pass

- [x] Missing Evidence and a SHA outside merge-base..HEAD are denied; a SHA inside passes
- [x] A non-slice task and a failed TaskGet pass; a plan without any Evidence line is denied (found in verification); @ worktree passes only for an untracked (--local-only) plan

Evidence: bash plugins/cc-tuner/tests/flow/test_mod.sh → mod=0, 211 module tests pass (2 close-denial tests FAIL before) @ 44a104c

## Slice 5 — The spec shows the feature before approval
Blocked by: 1, 3
Owned paths: plugins/cc-tuner/skills/spec/SKILL.md, plugins/cc-tuner/skills/spec/spec-template.md, plugins/cc-tuner/agents/spec-blind-spots.md, plugins/cc-tuner/scripts/spec-lint.py, plugins/cc-tuner/tests/flow/test_spec_lint.sh, plugins/cc-tuner/tests/contract/test_contract.sh
Deciding check: bash plugins/cc-tuner/tests/flow/test_spec_lint.sh && bash plugins/cc-tuner/tests/contract/test_contract.sh
Delivers: Prototype: takes prototype/<branch> for a UI sketch, visual: <path>.html for a page the owner opens, or not needed; the blind-spots pass asks for a missing visual on code across three or more modules

- [x] spec-lint accepts visual: with an HTML file changed by the branch and refuses a missing or unchanged one
- [x] spec/SKILL.md and the template describe when each value applies; the contract test pins visual:

Evidence: bash plugins/cc-tuner/tests/flow/test_spec_lint.sh && bash plugins/cc-tuner/tests/contract/test_contract.sh → spec-lint rc=0 124 PASS (4 visual cases FAIL before), contract rc=0 295 PASS @ 7e5a5be

## Slice 6 — The statusline answers "what is the run doing"
Blocked by: 4
Owned paths: plugins/cc-tuner/hooks/register.ts, plugins/cc-tuner/hooks/register.test.ts, plugins/cc-tuner/hooks/barriers.ts, plugins/cc-tuner/hooks/peers.test.ts, plugins/cc-tuner/skills/statusline/statusline.sh, plugins/cc-tuner/tests/flow/test_statusline.sh
Deciding check: bash plugins/cc-tuner/tests/flow/test_statusline.sh && bash plugins/cc-tuner/tests/flow/test_mod.sh
Delivers: the statusline shows plan <ticked>/<total> · <k> in progress for the run record's plan and drops it when the record is cleared

- [x] The module writes the progress file while a run record is held and removes it on release
- [x] statusline.sh renders it next to subagents; without the cc-tuner statusline it joins the subagents status entry

Evidence: bash plugins/cc-tuner/tests/flow/test_statusline.sh && bash plugins/cc-tuner/tests/flow/test_mod.sh → statusline rc=0 37 PASS, mod=0 213 module tests (progress cases FAIL before) @ 468a418

## Slice 7 — The README documents the barriers and the heavy-command list
Blocked by: 1, 2, 3, 4, 5, 6
Owned paths: plugins/cc-tuner/README.md
Deciding check: bash tests/run.sh
Delivers: a user learns what the barriers refuse, how to write .claude/cc-tuner/heavy-commands, the ACK way on and the new cadence

- [x] README describes the run record, both barriers, the list format and the visual: value

Evidence: bash tests/run.sh → every file PASS except test_peers.sh (a date-dependent ps start-time check, failing on days 1-9; fixed, rerun peers=0 210 PASS) @ dc9c7a1

Fixes: round 1 (advisory: Standards, Spec, text) → aeb796d — duplicated rules across README/skills, contradictions in cadence and owner feedback, fail-closed close barrier without a target, numeric flag values read as selections, progress left after /clear

Fixes: round 2 (Codex required round 1, REQUEST_CHANGES on f15cd09) → 7961d64, 36ed975..6eb4d04 — spec-lint parsing out of step with the barrier, slice/spec-header reading off plan-lint's rules, one run record for shared tasks, run release colliding with a lease key, ACK keyed to a lexical directory, progress race and old statusline copies, owner-feedback verify-feature and class-sweep method restored, release and Fixes pins restored

Fixes: round 3 (Codex required round 2, REQUEST_CHANGES on 24cd929) → 161d2bc, fa79171..ded1368, c07e20e — the two command parsers diverged again (now one shared case table drives both), shared-task qualifier, ACK per working directory, the || branch of a cd, a stale status entry after switching to the file, progress counting foreign slices, Evidence paths with spaces

Fixes: round 4 (Codex required round 3, REQUEST_CHANGES on 368e6ea) → 5ba9916, 8993be8..c16e251 — substitutions unseen by spec-lint, coverage mixed with the runtime decision (two-column case table), an ambiguous shared-task qualifier (now bracketed), a step after an unwaited cd checked in one directory, any text accepted as a local worktree; __pycache__ ignored after a stray bytecode commit

Fixes: round 5 (Codex required round 4, REQUEST_CHANGES on c42cc61) → b5b70ce, b79777e, 102a605..bde3beb — directory tracking after cd chains replaced by the union of the run's lists (register.ts −39 lines), qualifier read only in multi-plan runs, progress by exact slice heading, SHA-256 Evidence, a backquote of the command kept, a full_test with no heavy command refused

Fixes: round 6 (Codex required round 5, REQUEST_CHANGES on 19c1f29) → 421f0bf, 82f269c, and the two cherry-picked fix commits — the barrier's scope narrowed to the run's checkouts (directory lists dropped), the ACK bound to the command text, one heading matcher for completion and progress, per-part coverage inside shell wrappers

Fixes: round 7 (Codex required round 6, REQUEST_CHANGES on 6f0ed72) → da449a6, de36cf6, b114c99 and the test fix after them — ACK key on the exact command text, plan count from the run record with one unique-match rule, substitution bodies read by the per-part rule; a bash 3.2 case pattern inside $( ) had silently skipped the case table's shape check

Fixes: round 8 (Codex required round 7, REQUEST_CHANGES on b4c9763; review cap reached, no further round without the owner) → d503ccd — an ACK-looking text inside another word was stripped (RED proved), completion and progress read plans through two loaders (now one; the vanished-checkout case was not reproduced red, the shared loader removes the divergence by construction)

Fixes: round 9 (external review of 9613b0c, docs/plans/2026-12-06-cc-tuner-pr94-audit.md in personal-os) → 210bcb0, d6856ab — no full suite after fixes when CI does not run full_test, a heavy.sh hint that dropped cd/env and fixed weight 1, the claim tool silent about the barriers; spec-lint's shell interpreter replaced by a plain-chain format (spec-lint.py 475 → 290 lines), so lint && test passes and shell logic is refused; the barrier's word-matching limit stated

Fixes: round 10 (Codex renewed round 1, REQUEST_CHANGES on 138535b) → 9f56734 — ACK stripping guessed word boundaries (now only the leading prefix the denial asks for), launch wrappers and control builtins accepted by spec-lint, the final-suite exemption without a passing CI full_test

Fixes: round 11 (Codex renewed round 2, REQUEST_CHANGES on 877d843; the renewed cap is used up, no further round without the owner) → baa3382 — negation, brace groups and heavy.sh accepted in a Run config chain; a stale comment; setup named only one separator

Fixes: round 12 (external review of 6f820bf: spec-lint accepted test -d x && make check and pytest -k=alpha as full suites) → 0b2ab93 — the Run config check removed from spec-lint (290 → 182 lines): no text check can tell whether a command runs the full suite; the run's barrier and the review own it

## Verify
- [ ] verify-feature record for the candidate

## Deliver
- [ ] PR merged after required review and green CI
