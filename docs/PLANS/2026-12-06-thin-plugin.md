# Thin plugin: five skills, the rest as references

**Goal:** cc-tuner ships five skills — spec, run, deep-review, verify, setup. The procedures of
task-flow, agent-rules, statusline and claude-md-writer live as references of the skill that reads
them, and verify-feature is called verify; nothing a session loads points at material no one loads.
**Issue:** #96
**Architecture:** a skill earns its description in every session's context only when an agent or the
user invokes it. In 40–90 days of sessions task-flow and claude-md-writer were never invoked, statusline
twice (each time it forwarded to setup), and agent-rules repeats the block setup writes into AGENTS.md.

- *task-flow.* The skill body and its references move to `skills/run/references/task-flow.md`,
  `board.md`, `local-issues.md`, `case-studies.md`. Every `cc-tuner:task-flow` pointer in /run, /spec,
  groom, setup, the routes and delivery becomes a relative link to those files. The installed rule
  (`assets/task-flow/rule.template.md`) keeps its marker name `cc-tuner:task-flow` (setup and doctor
  find installed copies by it), bumps its version, and carries the two facts it pointed to the skill
  for (attribution trailers: the repository's convention; card lifecycle: Todo → In Progress → In review
  → Done) instead of naming a skill.
- *agent-rules.* The skill goes; setup keeps writing the AGENTS.md block (`assets/agent-rules/
  instruction.md`), which every agent, Codex included, already loads. delivery.md and the deep-review
  references point at "the rules the agent-rules block names".
- *statusline.* `statusline.sh` moves to `assets/statusline/statusline.sh`; setup's statusline node
  copies it from there. The 8-line skill goes.
- *claude-md-writer.* `audit.md` moves to `skills/setup/references/instruction-audit.md` for setup node 2;
  SKILL.md and reference.md go (writing guidance: mattpocock-skills:writing-for-agents, a required
  companion). `test_claude_md_writer.sh` becomes `test_instruction_audit.sh`; the two claude-md-writer
  eval scenarios go; task-flow scenarios point at the moved references.
- *verify.* `skills/verify-feature` → `skills/verify`, name `verify`, every reference renamed
  (run, placement, delivery, routes, spec-template, setup, slice-unit, doctor, merge.sh messages, tests,
  README). The record marker `cc-tuner-verified:` stays: merged PRs carry it and merge.sh reads it.
- *Guard.* `tests/run.sh` 5c (no live references to removed surfaces) gains the removed skill paths and
  names, so a pointer to them cannot come back.
- *Breaking.* Direct callers of the removed skills and of `cc-tuner:verify-feature` break: the commit
  is `feat!:`, README names the change.

Rejected: keeping task-flow as a user-invoked command (owner does not invoke it); renaming the rule
marker (installed copies would no longer be recognised); deleting the task-flow eval scenarios (they
pin the pre-PR checklist /run still uses); a deprecation alias skill for verify-feature (one more
description in every session for a rename).

## Domain model and design
Research: not needed — every fact is in the repository and the session logs counted in Architecture
Glossary: unchanged — no domain term changes; skill names are not glossary terms
ADR: none — moving files between skill and reference is reversible in place
Prototype: not needed — structural removal and rename, no new behaviour; the five-skill list above is the picture
Seams: the plugin's file layout as tests/run.sh, the contract test and claude plugin validate read it
Modules: unchanged — no code interface moves; merge.sh changes only its messages

## Definition of Ready
- [x] Problem/baseline: 9 skills, 4 of them unused or forwarders; 5 pointers in /run and /spec to a skill never loaded
- [x] Scope: plugins/cc-tuner skills, assets, scripts (merge.sh messages, doctor comments), tests, README, root README, tests/scenarios; out of scope: behaviour changes, cc-codex-triage
- [x] Acceptance: every criterion below has a deciding check
- [x] Test plan: commands, expected first failure, environment, and data are explicit
- [x] Delivery: one PR to main on github, CI from validate.yml

## Acceptance criteria
- [ ] [machine] plugins/cc-tuner/skills holds exactly deep-review, run, setup, spec, verify — checked by: ls plugins/cc-tuner/skills
- [ ] [machine] No live file names a removed skill (paths and `cc-tuner:<name>` forms) or verify-feature — checked by: bash tests/run.sh (5c)
- [ ] [machine] Setup's statusline node and test_statusline read the script from assets/statusline — checked by: bash plugins/cc-tuner/tests/flow/test_statusline.sh
- [ ] [machine] The audit oracles run from setup/references/instruction-audit.md — checked by: bash plugins/cc-tuner/tests/flow/test_instruction_audit.sh
- [ ] [machine] merge.sh still requires the cc-tuner-verified record and its messages name verify — checked by: bash plugins/cc-tuner/tests/flow/test_merge.sh
- [ ] [machine] The rule template's version is bumped and it names no skill — checked by: bash plugins/cc-tuner/tests/contract/test_contract.sh
- [ ] [machine] The plugin validates and every link resolves — checked by: bash tests/run.sh

## Test plan
- Regression test: tests/run.sh 5c extended with the removed paths and names
- First failing check: bash tests/run.sh; expected failure: 5c reports live references to skills/task-flow/, cc-tuner:verify-feature and the others once their patterns are added, before the moves
- Targeted checks: bash plugins/cc-tuner/tests/contract/test_contract.sh; bash plugins/cc-tuner/tests/flow/test_statusline.sh; bash plugins/cc-tuner/tests/flow/test_instruction_audit.sh; bash plugins/cc-tuner/tests/flow/test_merge.sh; bash plugins/cc-tuner/tests/flow/test_local_issues.sh
- Full regression: bash tests/run.sh
- Static/build checks: claude plugin validate ./plugins/cc-tuner (inside tests/run.sh); git diff --check
- Runtime/acceptance environment: claude CLI at plugins/cc-tuner/tests/flow/CLAUDE_CODE_VERSION, jq, python3 3.9+
- Negative/mutation proof: not applicable — a mechanical move; the 5c guard is watched failing before the references move

## Definition of Done
Recorded before merge where the host keeps records (PR comment, MR note, git note), not ticked here (it would move the reviewed SHA).
- Regression check was observed failing for the expected reason before the fix
- Targeted, full, static/build, runtime, and acceptance checks passed as specified; verify's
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
branch: feat/thin-plugin
target: main
host: github
merge: squash
auto_ready: yes
ci: any — `.github/workflows/validate.yml` runs `bash tests/run.sh` on ubuntu-latest and macos-latest for every pull request; observe with `gh pr checks <pr>`.
review: codex — cc-codex-triage is installed and reviews this repository.
target_test: bash plugins/cc-tuner/tests/contract/test_contract.sh
full_test: bash tests/run.sh
full_test_cadence: per-candidate
tracker: gh
board: none
