# Thin plugin — plan

**Spec:** docs/PLANS/2026-12-06-thin-plugin.md
**Branch:** feat/thin-plugin

## Slice 1 — The guard knows the removed surfaces
Blocked by: none
Owned paths: tests/run.sh
Deciding check: bash tests/run.sh
Delivers: 5c fails on every live reference to the removed skills and to verify-feature

- [ ] 5c lists skills/task-flow/, skills/agent-rules/, skills/statusline/, skills/claude-md-writer/, skills/verify-feature/, cc-tuner:verify-feature, cc-tuner:agent-rules, cc-tuner:claude-md-writer, /cc-tuner:statusline and the cc-tuner:task-flow skill form, and fails before the moves

## Slice 2 — statusline and claude-md-writer live with setup
Blocked by: 1
Owned paths: plugins/cc-tuner/skills/statusline, plugins/cc-tuner/assets/statusline, plugins/cc-tuner/skills/claude-md-writer, plugins/cc-tuner/skills/setup, plugins/cc-tuner/tests/flow/test_statusline.sh, plugins/cc-tuner/tests/flow/test_claude_md_writer.sh, plugins/cc-tuner/tests/flow/test_instruction_audit.sh, tests/scenarios/claude-md-writer, tests/scenarios/README.md, plugins/cc-tuner/tests/setup/test_doctor.sh, plugins/cc-tuner/scripts/setup/doctor.sh
Deciding check: bash plugins/cc-tuner/tests/flow/test_statusline.sh && bash plugins/cc-tuner/tests/flow/test_instruction_audit.sh
Delivers: setup installs the statusline from assets/statusline and runs the instruction audit from its own reference

- [ ] statusline.sh in assets/statusline; the skill gone; test_statusline green
- [ ] instruction-audit.md under setup/references; claude-md-writer gone with its scenarios; test_instruction_audit green

## Slice 3 — task-flow and agent-rules procedures live with run
Blocked by: 2
Owned paths: plugins/cc-tuner/skills/task-flow, plugins/cc-tuner/skills/agent-rules, plugins/cc-tuner/skills/run, plugins/cc-tuner/skills/spec, plugins/cc-tuner/skills/deep-review, plugins/cc-tuner/assets/task-flow, plugins/cc-tuner/tests/flow/test_local_issues.sh, plugins/cc-tuner/tests/flow/test_peers.sh, tests/scenarios/task-flow
Deciding check: bash plugins/cc-tuner/tests/flow/test_local_issues.sh
Delivers: /run, /spec and the installed rule point at references that load; the two skills are gone

- [ ] task-flow body and references under run/references; every pointer is a relative link; scenarios retargeted
- [ ] rule template names no skill and its version is bumped; agent-rules skill gone, pointers name the AGENTS.md block

## Slice 4 — verify-feature is verify
Blocked by: 3
Owned paths: plugins/cc-tuner/skills/verify-feature, plugins/cc-tuner/skills/verify, plugins/cc-tuner/scripts/merge.sh, plugins/cc-tuner/tests/flow/test_merge.sh, plugins/cc-tuner/tests/setup/test_route.sh, plugins/cc-tuner/tests/flow/test_verify_record.sh, plugins/cc-tuner/agents/slice-unit.md
Deciding check: bash plugins/cc-tuner/tests/flow/test_merge.sh
Delivers: the skill is cc-tuner:verify everywhere; merge.sh still reads cc-tuner-verified

- [ ] every reference renamed; the marker unchanged

## Slice 5 — The contract, README and the full gate agree
Blocked by: 4
Owned paths: plugins/cc-tuner/tests/contract/test_contract.sh, plugins/cc-tuner/README.md, README.md
Deciding check: bash tests/run.sh
Delivers: contract pins follow the moved files, README lists five skills and names the breaking change

- [ ] contract test and README updated; tests/run.sh green

## Verify
- [ ] verify record for the candidate

## Deliver
- [ ] PR merged after required review and green CI
