# Setup doctor and the SDLC rule

**Goal:** `/cc-tuner:setup doctor` is setup's default, read-only mode. It reports, with the install
command that fixes each finding: plugin versions behind the marketplace or a session running an
older install, an outdated SDLC rule or agent-rules block, legacy task-flow files, live references to
removed skills in the repository's instruction files, companions, the docs pointer, and whether
Claude Code and Codex reach the same rules (confirmed by asking the real Codex). The installed
task-flow rule becomes the SDLC rule; existing copies are renamed by hand. `check` is gone.
**Issue:** #99
**Architecture:** setup already has a read-only mode (`check`) whose node 0 runs `doctor.sh`; the
owner wants it named and extended as a doctor. Per docs/adr/2026-12-07-doctor-observes-agents.md,
scripts report facts and the agents are observed, never modelled.

- *Deterministic half — `scripts/setup/doctor.sh`.* New rows, each carrying its own fix:
  - plugin version: the install that applies here (`plugin-here.sh`) against the newest `v*` tag of the
    marketplace repository (`git ls-remote --tags`, 10 s timeout; unreachable → WARN naming the
    local clone's version instead) → `claude plugin marketplace update cc-tuner && claude plugin update
    cc-tuner@cc-tuner --scope <scope>`; a running plugin root older than that install → "restart the
    session"; a root outside the plugin cache → "dev checkout, not compared";
  - the agent-rules block through `agent-rules-setup.py check` → `install agent-rules`;
  - the SDLC rule against `assets/sdlc/rule.template.md` (replaces the task-flow comparison) →
    `install sdlc`; a leftover `.claude/rules/task-flow.md` or `task-flow.local.md` → MISS, "rename to
    sdlc.md / sdlc.local.md";
  - removed names (`assets/removed-names.txt`: removed skills, `setup check`, `install task-flow`,
    `cc-tuner:task-flow`) in root `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md`, `CLAUDE.local.md`,
    `.claude/CLAUDE.md` and `.claude/rules/**/*.md` except the plugin's own installed rule → "edit
    <file>:<line>"; `tests/run.sh` 5c reads the same list for the plugin tree;
  - the docs pointer (`docs:` in `sdlc.local.md`): absent → WARN `install docs`; a path that does not
    exist → MISS; a URL or `none` → ok;
  - Codex parity facts: when `codex` is on PATH, the directories named by the project instruction
    blocks of `codex debug prompt-input` (no model call); the parity node compares the blocks' content.
- *Judgement half — setup nodes.* New node **instruction parity**: the reader compares the files Codex
  loads (doctor's prompt-input row) and what Claude Code loads in this session with where the rules
  live, using `setup/references/agent-entry-files.md` (one row per agent: documented entry files and
  links; Claude Code and Codex now), and reports any rule one agent cannot reach. It replaces node 7
  (Codex audit). New node **docs**: `install docs` asks for the documentation folder (or URL) and its
  entry page and writes `docs: <path|url> (entry <page>)` or `docs: none` into `sdlc.local.md`.
  `plan-path.sh` takes the spec root from a local `docs:` path when present, else its current guess.
- *Rename — task-flow → sdlc, no migration code.* `assets/task-flow/` → `assets/sdlc/` (marker
  `cc-tuner:sdlc v0.30.0`), installed as `.claude/rules/sdlc.md` with deltas in `sdlc.local.md`; setup node
  and reference `task-flow`/`task-flow-rule.md` → `sdlc`/`sdlc-rule.md`; `run/references/task-flow.md` →
  `sdlc.md`; every reader of the local file (route.sh, companion.sh, spec, run, board, hosts' `other`
  route, companions, delivery-route) names `sdlc.local.md`; task-flow eval scenarios point at `sdlc.md`
  (the checklist text is unchanged, so their recorded RED/GREEN still applies). The owner is the only user: after release
  the owner's repositories are renamed by hand, one PR each, and doctor's leftover row proves it.
- *Modes.* `doctor` (default), `install`, `remove` (statusline). `check` is removed: an unknown mode
  lists the three. README and every `setup check` mention move to `doctor`. Breaking: `feat!:`.

Rejected: a sixth `/cc-tuner:doctor` skill (undoes 0.29); doctor repairing on confirmation (blurs
doctor/install); a script deciding whether an agent loads a file (#97, ADR above); a live Codex call
(non-deterministic, sends the repository to OpenAI where review was declined; prompt-input shows the
real input for free); migration code or a fallback reader (one user, renamed by hand); the docs
pointer in AGENTS.md or `.claude/cc-tuner/docs`; a `check` alias; scanning every repository under
~/Projects; keeping the name task-flow.

## Domain model and design
Research: docs/2026-12-07-agent-entry-files-research.md
Glossary: GLOSSARY.md
ADR: docs/adr/2026-12-07-doctor-observes-agents.md
Prototype: not needed — a report and file moves, no state model or UI; the row list above is the picture
Seams: doctor.sh output lines (test_doctor.sh with fixture repositories, stubbed plugin list, git ls-remote and codex), plan-path.sh on fixtures, route.sh/companion.sh reading sdlc.local.md, the plugin file layout as tests/run.sh and the contract test read it
Modules: scripts/setup/doctor.sh (new rows), assets/removed-names.txt (new, read by doctor.sh and tests/run.sh), plan-path.sh (reads the docs pointer), route.sh/companion.sh (local file name)

## Definition of Ready
- [x] Problem/baseline: `setup check` misses removed-skill references, plugin versions, docs and Codex parity (today found by hand in six repositories); the rule's name no longer matches its content
- [x] Scope: plugins/cc-tuner setup skill and references, run and spec references, assets, scripts/setup, plan-path.sh, tests, tests/scenarios, README, root README, tests/run.sh, GLOSSARY.md, docs/adr; out of scope: cc-codex-triage, migration code (the owner's repositories are renamed by hand after release), a multi-repository scan
- [x] Acceptance: every criterion below has a deciding check
- [x] Test plan: commands, expected first failure, environment, and data are explicit
- [x] Delivery: one PR to main on github, CI from validate.yml

## Acceptance criteria
- [ ] [machine] doctor.sh reports the applicable install behind the newest marketplace tag (stubbed ls-remote), an unreachable remote as WARN with the clone's version, a running root older than the install, and a dev checkout as not compared — checked by: bash plugins/cc-tuner/tests/setup/test_doctor.sh
- [ ] [machine] doctor.sh reports an outdated agent-rules block, an outdated SDLC rule, a leftover task-flow file, a removed name with file:line in each scanned instruction file, and an absent / dangling / URL docs pointer; a clean fixture reports none — checked by: bash plugins/cc-tuner/tests/setup/test_doctor.sh
- [ ] [machine] With codex on PATH doctor lists the directories of the project instruction blocks in `codex debug prompt-input` (stubbed); without it the row says skipped — checked by: bash plugins/cc-tuner/tests/setup/test_doctor.sh
- [ ] [machine] tests/run.sh 5c and doctor.sh read the same assets/removed-names.txt, and no live plugin file names a task-flow path, node or marker — checked by: bash tests/run.sh
- [ ] [machine] route.sh and companion.sh read sdlc.local.md — checked by: bash plugins/cc-tuner/tests/setup/test_route.sh && bash plugins/cc-tuner/tests/setup/test_companion.sh
- [ ] [machine] plan-path.sh uses a local docs: path as the spec root and keeps its guess otherwise — checked by: bash plugins/cc-tuner/tests/flow/test_plan_path.sh
- [ ] [machine] setup names modes doctor|install|remove, has the parity and docs nodes and agent-entry-files.md, no node 7, and no live text names `setup check` — checked by: bash plugins/cc-tuner/tests/contract/test_contract.sh
- [ ] [machine] The plugin validates and every link resolves — checked by: bash tests/run.sh
- [ ] [eyes] doctor in cc-tuner and waymark prints the directories Codex receives instructions from, and the parity node's report (prompt-input blocks against this session's Memory files) matches the repository — checked by: owner reads the two reports in the verify record; machine replacement: none; waiver: none

## Test plan
- Regression test: test_doctor.sh cases for each new row; plan-path fixture case
- First failing check: bash plugins/cc-tuner/tests/setup/test_doctor.sh; expected failure: the new cases find no "plugin version", "leftover task-flow", "removed name", "docs pointer" or "codex loads" line
- Targeted checks: bash plugins/cc-tuner/tests/setup/test_doctor.sh; bash plugins/cc-tuner/tests/setup/test_route.sh; bash plugins/cc-tuner/tests/setup/test_companion.sh; bash plugins/cc-tuner/tests/flow/test_plan_path.sh; bash plugins/cc-tuner/tests/contract/test_contract.sh
- Full regression: bash tests/run.sh
- Static/build checks: claude plugin validate ./plugins/cc-tuner and shellcheck where tests/run.sh runs it; git diff --check
- Runtime/acceptance environment: claude CLI at plugins/cc-tuner/tests/flow/CLAUDE_CODE_VERSION, jq, python3 3.9+; codex CLI for the [eyes] parity row; network for the live version row in [eyes] only (tests stub it)
- Negative/mutation proof: the removed-names scan — drop one name from the list, the doctor case must say the fixture's "cc-tuner:task-flow" line was not reported; elsewhere each new doctor case is watched failing before its row exists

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
branch: feat/setup-doctor
target: main
host: github
merge: squash
auto_ready: no — the parity row is an [eyes] criterion without a machine replacement
ci: required — validate.yml on ubuntu-latest and macos-latest for the candidate SHA, observed with gh pr checks
review: codex
target_test: bash plugins/cc-tuner/tests/setup/test_doctor.sh && bash plugins/cc-tuner/tests/contract/test_contract.sh
full_test: bash tests/run.sh
full_test_cadence: per-candidate
tracker: gh
board: none
