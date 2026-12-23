# cc-tuner

A Claude Code plugin marketplace with one plugin, `cc-tuner`. It sets a repository up for agent work
and carries a task from an approved spec through verification and authorized delivery. A project
with manual commits or publication gets a local diff or commit and its verification evidence.

Commands:

- **`/cc-tuner:setup`** — a read-only doctor by default; `install` configures the environment,
  companions, repository instructions, delivery route, docs pointer, task tools, statusline and board.
- **`/cc-tuner:spec`** — an approved spec and a sliced execution plan; `--groom` only records issue decisions.
- **`/cc-tuner:run`** — implement, verify, review and deliver that plan.

Skills the agent loads when they apply:

- **`verify`** — picks the instrument each acceptance criterion needs, runs it and records what was observed.
- **`delivery`** — takes a verified candidate, or any pull request you name, through review, CI and the merge you authorize.
- **`deep-review`** — read-only review lenses for large, cross-boundary or sensitive candidates.

`/cc-tuner:setup install` writes the always-on `.claude/rules/sdlc.md` (plugins can't ship rules files)
and the AGENTS.md rule-loading block, copies the usage statusline script (rate-limit windows,
context %, git, model, duration), and runs an instruction audit of `CLAUDE.md` / `AGENTS.md` on request. These were skills
until 0.29; the old name `verify-feature` no longer exists. In 0.30 the rule was renamed from
`task-flow.md` to `sdlc.md` (with `sdlc.local.md`) and setup's `check` mode became `doctor`; doctor
reports the old file names until they are renamed by hand.

The hooks run throughout a loaded Claude Code session, including outside `/run`. They coordinate
peer edits and shared resources, catch common secret dumps into the transcript and clean up Bash
background tasks on `/clear`. Scope, acknowledgements and limits are in the [plugin README](plugins/cc-tuner/README.md).

Start with **`/cc-tuner:setup`**, which runs `doctor`: the environment, companions, plugin version,
repository instructions and the names of removed commands in them, the delivery route, the docs pointer,
what Codex loads, task tools, optional statusline and board, each finding with the command that fixes
it. `doctor` writes nothing; `install` applies additive repository changes and asks before rewrites or
user-profile changes.

GitHub uses the checked `merge.sh`; GitLab and remote-less repositories use the plugin's delivery
route; other hosts use the user's route. The tracker comes from `docs/agents/issue-tracker.md`.
`/spec` and `/run` need **mattpocock-skills**; **cc-codex-triage** is optional. Setup offers the needed
companions with per-plugin choices and installs accepted ones after one confirmation.

## Repository rules

[Research and design](docs/2026-09-09-agent-rules-research.md).

The agent-rules block that `/cc-tuner:setup` writes at the top of the root `AGENTS.md` (or a non-empty
`AGENTS.override.md`) tells Codex to load the repository's applicable instructions, modular rules and
linked contracts before a review or change, also when a task crosses into another repository. Claude
Code loads it only where its [loading rules](https://code.claude.com/docs/en/memory#when-claude-code-reads-agentsmd) reach that file, never
discovering `AGENTS.override.md` on its own; setup's parity node compares what each agent received. `/cc-tuner:run` and deep-review read the block directly.
Project rules stay in their existing canonical files.

Run `/cc-tuner:setup install agent-rules` to add a short loading instruction to the repository's root
`AGENTS.md` (or the effective `AGENTS.override.md`). Use `doctor` instead of `install` for a
read-only status and diff, which distinguishes a missing block from one installed too low in the
file. Repeated installation is a no-op. Conflicting managed blocks and symlinks require inspection
and are not overwritten. No rule index or per-repo skill is copied. The block goes at the very top,
ahead of the file's own heading, because Codex stops adding project instructions once the chain
reaches `project_doc_max_bytes` (32 KiB by default) — prose is preserved byte for byte, its order is
not. Empty overrides stay empty so `AGENTS.md` remains active.
The instruction remains usable without the plugin; it is guidance, not an enforcement hook.

## Install

```
/plugin marketplace add clicktronix/cc-tuner
/plugin install cc-tuner@cc-tuner
```

Then run `/reload-plugins` and `/cc-tuner:setup install`.

## Repo layout

```
.claude-plugin/marketplace.json     # marketplace manifest
plugins/cc-tuner/                   # the plugin: manifest, README, agents/, assets/, hooks/, output-styles/,
                                    # scripts/ (merge, heavy-check, plan and review helpers, setup/), skills/, tests/
docs/                               # design records, ADRs and plans
tests/run.sh                        # repo validation (also the CI entry point)
tests/scenarios/                    # eval scenarios (RED/GREEN baselines)
release-please-config.json          # what a release bumps
CHANGELOG.md                        # generated from commits since 0.9.0
LICENSE                             # MIT
```

## Releasing

Versions are bumped by [release-please](https://github.com/googleapis/release-please), not by hand.
Push Conventional Commits to `main` and it maintains one open release PR that bumps the version and
writes the `CHANGELOG.md` entry; merging that PR tags the release. **Do not hand-edit the version** —
it lives in three places (`marketplace.json` twice, `plugin.json` once) and 0.6.0 shipped with two of
them disagreeing, which is why this is automated and why `tests/run.sh` asserts that every field
release-please is configured to touch actually resolves.

One thing stays manual: the `v0.x.y` marker at the top of `assets/sdlc/rule.template.md`. It
means "the plugin version when this template last changed", so bumping it every release would make
every installed copy report itself outdated and invite a pointless rewrite. Bump it only when the
template's content changes.

Entries up to 0.8.0 were written by hand and are left as they are.

## License

MIT.
