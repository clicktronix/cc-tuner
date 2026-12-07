# Setup doctor and the SDLC rule — plan

**Spec:** docs/ARCHIVE/PLANS/2026-12-07-setup-doctor.md
**Branch:** feat/setup-doctor

## Slice 1 — The rule is the SDLC rule everywhere
Blocked by: none
Owned paths: README.md, plugins/cc-tuner/README.md, plugins/cc-tuner/scripts/setup/doctor.sh, plugins/cc-tuner/tests/setup/test_doctor.sh, plugins/cc-tuner/skills/setup/SKILL.md, plugins/cc-tuner/skills/deep-review/SKILL.md, plugins/cc-tuner/assets/task-flow, plugins/cc-tuner/assets/sdlc, plugins/cc-tuner/skills/run, plugins/cc-tuner/skills/spec, plugins/cc-tuner/skills/setup/references, plugins/cc-tuner/scripts/setup/route.sh, plugins/cc-tuner/scripts/setup/companion.sh, plugins/cc-tuner/tests/setup/test_route.sh, plugins/cc-tuner/tests/setup/test_companion.sh, plugins/cc-tuner/tests/setup/test_prereq.sh, plugins/cc-tuner/tests/setup/setup-manual-checks.md, plugins/cc-tuner/tests/contract, tests/scenarios
Deciding check: bash plugins/cc-tuner/tests/setup/test_route.sh && bash plugins/cc-tuner/tests/setup/test_companion.sh && bash plugins/cc-tuner/tests/contract/test_contract.sh
Delivers: setup installs .claude/rules/sdlc.md and sdlc.local.md, and every reader of the local file names sdlc.local.md

- [x] assets/sdlc/rule.template.md carries cc-tuner:sdlc v0.30.0; setup's node and reference are sdlc / sdlc-rule.md; run/references/sdlc.md replaces task-flow.md
- [x] route.sh, companion.sh, spec, run, board, hosts, companions and delivery-route name sdlc.local.md; scenarios point at sdlc.md (the checklist text is unchanged, so their recorded RED/GREEN still applies)

Evidence: bash plugins/cc-tuner/tests/setup/test_route.sh && bash plugins/cc-tuner/tests/setup/test_companion.sh && bash plugins/cc-tuner/tests/contract/test_contract.sh → all PASS, contract 0 FAIL; test_doctor rc=0 (225 PASS); 5c "ok no references to removed commands or skills" @ worktree before commit

## Slice 2 — doctor.sh reports what is behind, stale, leftover or unreachable
Blocked by: 1
Owned paths: plugins/cc-tuner/scripts/setup/doctor.sh, plugins/cc-tuner/assets/removed-names.txt, plugins/cc-tuner/tests/setup/test_doctor.sh, tests/run.sh
Deciding check: bash plugins/cc-tuner/tests/setup/test_doctor.sh
Delivers: doctor prints version, restart, agent-rules, SDLC rule, leftover, removed-name, docs-pointer and codex-loads rows, each with its fix

- [x] each new row is watched failing in test_doctor.sh before it exists, then passes; a clean fixture prints none of them
- [x] tests/run.sh 5c and doctor.sh read assets/removed-names.txt

Evidence: bash plugins/cc-tuner/tests/setup/test_doctor.sh → rc=0, 294 PASS (39 new cases RED before the rows); removed-names mutation (drop cc-tuner:task-flow) → "FAIL removed-name-claude-md"; real doctor in cc-tuner and waymark reads ls-remote 0.29.0 and codex prompt-input @ worktree before commit

## Slice 3 — setup speaks doctor, parity and docs
Blocked by: 2
Owned paths: plugins/cc-tuner/skills/setup/SKILL.md, plugins/cc-tuner/skills/setup/references, plugins/cc-tuner/assets/sdlc, plugins/cc-tuner/tests/contract, plugins/cc-tuner/tests/flow/test_peers.sh, plugins/cc-tuner/skills/setup/references/agent-entry-files.md, plugins/cc-tuner/scripts/plan-path.sh, plugins/cc-tuner/tests/flow/test_plan_path.sh
Deciding check: bash plugins/cc-tuner/tests/flow/test_plan_path.sh && bash plugins/cc-tuner/tests/contract/test_contract.sh
Delivers: /cc-tuner:setup doctor is the default read-only mode with the parity and docs nodes; install docs writes the pointer plan-path.sh reads

- [x] modes doctor|install|remove, no check, no node 7; parity node uses agent-entry-files.md; install docs writes docs: into sdlc.local.md
- [x] plan-path.sh takes a local docs: path as the spec root

Evidence: bash plugins/cc-tuner/tests/flow/test_plan_path.sh && bash plugins/cc-tuner/tests/contract/test_contract.sh → 0 FAIL (spec-dir-follows-docs-pointer RED first); test_peers rc=0 @ worktree before commit

## Slice 4 — README, glossary and the full gate agree
Blocked by: 3
Owned paths: README.md, plugins/cc-tuner/README.md, GLOSSARY.md, plugins/cc-tuner/tests/setup/test_profile.sh
Deciding check: bash tests/run.sh
Delivers: READMEs describe doctor, the SDLC rule and the breaking changes; the full gate is green

- [x] no live text names setup check or a task-flow path outside history; tests/run.sh green

Evidence: bash tests/run.sh (heavy.sh) → every check green except test_profile.sh, which read the renamed "## check" section of statusline.md; fixed to "## doctor" and re-run → rc=0 @ worktree before commit

Fixes: round 1 (Codex required round 1, REQUEST_CHANGES on 8491a70) → b89667b — codex row named AGENTS.md and the repo root instead of the directories Codex reports from where doctor runs; a failed ls-remote's partial tags trusted and TERM-only kill; restart advised for a newer session; trailing-newline blind compare; bare removed names flagged other plugins and missed /cc-tuner:plan; symlinked rule dirs and task-flow.local.md not scanned; doctor and plan-path read the docs pointer differently; install docs could not replace an invalid pointer; a Task-flow heading and the issue's spec path left behind — 10 new test_doctor/plan-path cases RED on 8491a70, GREEN here

Fixes: round 2 (Codex required round 2, REQUEST_CHANGES on 5acc294) → 769039e — second finding of three classes, so each got one owner: scripts/setup/docs-pointer.sh reads the pointer for doctor and plan-path; removed names match as whole names in doctor and 5c; Codex directories come only from a block's first line with stderr kept out of the JSON; the rule install copies and compares bytes; the parity node asks for /context instead of assuming it — 5 new cases RED on 5acc294, GREEN here

Fixes: round 3 (Codex required round 3, REQUEST_CHANGES on 8e2701b) → b2f6a02 — regressions of round 2's own fixes: the pointer reader cut a path at its first space and emptied ./ and /; plan-path resolved its helper after cd; 5c applied name boundaries to path prefixes; /cc-tuner:smoke-verify-setup fell out of the list — 4 new cases RED on 8e2701b, GREEN here; 5c probe under /bin/bash 3.2 catches a path prefix and the setup command and spares codex-tuner:verify-feature

Fixes: round 4 (Codex required round 4, REQUEST_CHANGES on 63df69d) → 020117b — third finding on the pointer's format, so the (entry …) suffix is gone and the pointer is the whole value; an unreadable sdlc.local.md is MISS in doctor and an error in plan-path; plan-path's self-location ignores CDPATH — 5 new cases RED on 63df69d, GREEN here

Fixes: round 5 (Codex required round 5, REQUEST_CHANGES on 301f6fa) → 9daf208 — the reader lost an empty last docs: line to $(...) trimming and passed a dangling symlink as absent; doctor used a sentinel value a real path could equal; now one sed pass with the hold space, -L before the early exit, and the error branch keyed on the exit code — 3 new cases RED on 301f6fa, GREEN here

Fixes: external review (REQUEST_CHANGES on 0929a98) → ba9229f — a timed-out git ls-remote left its transport helper running (only the direct PID was killed): the command now runs in its own process group and the group is killed; "/cc-tuner:setup check" escaped the whole-name match (a colon precedes "setup"), so the namespaced form is in the list; setup asks for /context all and says the pointer picks the docs/ or wiki/ root — orphan and namespaced-mode cases RED on 0929a98, GREEN here

## Verify
- [ ] verify record for the candidate

## Deliver
- [ ] PR merged after required review and green CI
