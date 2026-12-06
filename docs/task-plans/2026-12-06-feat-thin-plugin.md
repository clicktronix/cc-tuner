# Thin plugin — plan

**Spec:** docs/ARCHIVE/PLANS/2026-12-06-thin-plugin.md
**Branch:** feat/thin-plugin

## Slice 1 — The guard knows the removed surfaces
Blocked by: none
Owned paths: tests/run.sh
Deciding check: bash tests/run.sh
Delivers: 5c fails on every live reference to the removed skills and to verify-feature

- [x] 5c lists skills/task-flow/, skills/agent-rules/, skills/statusline/, skills/claude-md-writer/, skills/verify-feature/, cc-tuner:verify-feature, cc-tuner:agent-rules, cc-tuner:claude-md-writer, /cc-tuner:statusline and the cc-tuner:task-flow skill form, and fails before the moves

Evidence: bash tests/run.sh → 47 "still instructs" FAIL lines before the moves (expected red); green with slice 5 @ 2013ab1

## Slice 2 — statusline and claude-md-writer live with setup
Blocked by: 1
Owned paths: plugins/cc-tuner/skills/statusline, plugins/cc-tuner/assets/statusline, plugins/cc-tuner/skills/claude-md-writer, plugins/cc-tuner/skills/setup, plugins/cc-tuner/tests/flow/test_statusline.sh, plugins/cc-tuner/tests/flow/test_claude_md_writer.sh, plugins/cc-tuner/tests/flow/test_instruction_audit.sh, tests/scenarios/claude-md-writer, tests/scenarios/README.md, plugins/cc-tuner/tests/setup/test_doctor.sh, plugins/cc-tuner/scripts/setup/doctor.sh
Deciding check: bash plugins/cc-tuner/tests/flow/test_statusline.sh && bash plugins/cc-tuner/tests/flow/test_instruction_audit.sh
Delivers: setup installs the statusline from assets/statusline and runs the instruction audit from its own reference

- [x] statusline.sh in assets/statusline; the skill gone; test_statusline green
- [x] instruction-audit.md under setup/references; claude-md-writer gone with its scenarios; test_instruction_audit green

Evidence: bash plugins/cc-tuner/tests/flow/test_statusline.sh && bash plugins/cc-tuner/tests/flow/test_instruction_audit.sh → stl=0, PASS=5 FAIL=0 @ d35763c

## Slice 3 — task-flow and agent-rules procedures live with run
Blocked by: 2
Owned paths: plugins/cc-tuner/skills/task-flow, plugins/cc-tuner/skills/agent-rules, plugins/cc-tuner/skills/run, plugins/cc-tuner/skills/spec, plugins/cc-tuner/skills/deep-review, plugins/cc-tuner/assets/task-flow, plugins/cc-tuner/tests/flow/test_local_issues.sh, plugins/cc-tuner/tests/flow/test_peers.sh, tests/scenarios/task-flow
Deciding check: bash plugins/cc-tuner/tests/flow/test_local_issues.sh
Delivers: /run, /spec and the installed rule point at references that load; the two skills are gone

- [x] task-flow body and references under run/references; every pointer is a relative link; scenarios retargeted
- [x] rule template names no skill and its version is bumped; agent-rules skill gone, pointers name the AGENTS.md block

Evidence: bash plugins/cc-tuner/tests/flow/test_local_issues.sh → li=0 @ 0276f02

## Slice 4 — verify-feature is verify
Blocked by: 3
Owned paths: plugins/cc-tuner/skills/verify-feature, plugins/cc-tuner/skills/verify, plugins/cc-tuner/scripts/merge.sh, plugins/cc-tuner/tests/flow/test_merge.sh, plugins/cc-tuner/tests/setup/test_route.sh, plugins/cc-tuner/tests/flow/test_verify_record.sh, plugins/cc-tuner/agents/slice-unit.md
Deciding check: bash plugins/cc-tuner/tests/flow/test_merge.sh
Delivers: the skill is cc-tuner:verify everywhere; merge.sh still reads cc-tuner-verified

- [x] every reference renamed; the marker unchanged

Evidence: bash plugins/cc-tuner/tests/flow/test_merge.sh → rc=0 (with test_route, test_verify_record rc=0) @ 4c779b2

## Slice 5 — The contract, README and the full gate agree
Blocked by: 4
Owned paths: plugins/cc-tuner/tests/contract/test_contract.sh, plugins/cc-tuner/README.md, README.md
Deciding check: bash tests/run.sh
Delivers: contract pins follow the moved files, README lists five skills and names the breaking change

- [x] contract test and README updated; tests/run.sh green

Evidence: bash tests/run.sh → every check green except one 5c hit on a test label, renamed; contract rc=0 and the 5c guard "ok no references to removed commands or skills" re-run @ b26bec2

Fixes: round 1 (Codex required round 1, REQUEST_CHANGES on 5cf4c1d) → 24535af — the agent-rules block still named the removed skill, reviews read only AGENTS.md, the installed rule lost Todo and the partial-merge return, a plain-text path in setup, a guard that missed unquoted mentions — pointer class: a moved name left behind in installed or prose text

Fixes: round 2 (Codex required round 2, REQUEST_CHANGES on ab0a87e) → 357e670 — a probe fixture committed after a piped run cut its cleanup short; the marker exemption dropped whole lines

Fixes: external review (REQUEST_CHANGES on 01a0aa1) → 5983220 — the block was called loaded by every agent while Claude Code skips AGENTS.md beside a CLAUDE.md and never reads AGENTS.override.md (setup now reports a missing import); node 2 required a companion it did not check; 5c exempted a whole line on a history word and a versioned name outside the marker

Fixes: round 4 (Codex required round 4, REQUEST_CHANGES on 8654fa4) → 29b19d2 — the helper's import check misread relative imports, fenced examples and a symlinked CLAUDE.md, and an unreadable CLAUDE.md failed setup; second finding of the class, so the helper only names the CLAUDE files and node 1's reader judges the bridge

Fixes: round 5 (Codex required round 5, REQUEST_CHANGES on 3af3fcb) → 91523f0 — the note named .claude/CLAUDE.md as CLAUDE.md

Fixes: external follow-up (REQUEST_CHANGES on a3c7966) → 022bad1 — an ancestor CLAUDE file suppressed AGENTS.md with no NOTE, so node 1 skipped the check; the check no longer depends on the helper, which returns to base

Fixes: round 7 (Codex required round 7, REQUEST_CHANGES on 1289c01, cap reached) → 593e607 — the bridge check missed sessions started in a subdirectory, counted ~/.claude/CLAUDE.md, and a proposed CLAUDE.md would drop AGENTS.md; third finding of the class, so on the owner's decision setup names Claude Code's loading rules and checks nothing

Fixes: round 8 (renewed round, REQUEST_CHANGES on ece2059) → be04b38 — /run read rules only at review, after implementation, which the deleted skill had covered; it now follows the block before the first slice

## Verify
- [ ] verify record for the candidate

## Deliver
- [ ] PR merged after required review and green CI
