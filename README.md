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

`/cc-tuner:setup install` writes the always-on `.claude/rules/sdlc.md` (plugins can't ship rules files) and the
AGENTS.md rule-loading block, and offers the usage statusline (rate-limit windows, context %, git, model, duration).
`/cc-tuner:setup install instructions` audits `CLAUDE.md` and `AGENTS.md`.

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

`/cc-tuner:setup install agent-rules` puts a short block at the top of the root `AGENTS.md` (or a non-empty
`AGENTS.override.md`) that tells agents to read the repository's rules first. Install replaces the text between the
markers and keeps everything outside them; `doctor` shows the status. The block works without the plugin and is
guidance, not an enforcement hook. Details: [setup](plugins/cc-tuner/skills/setup/SKILL.md#1-agent-rules-discovery);
[research and design](docs/2026-09-09-agent-rules-research.md).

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
CHANGELOG.md                        # generated from commits
LICENSE                             # MIT
```

## Releasing

Versions are bumped by [release-please](https://github.com/googleapis/release-please), not by hand.
Push Conventional Commits to `main` and it maintains one open release PR that bumps the version and
writes the `CHANGELOG.md` entry; merging that PR tags the release. **Do not hand-edit the version**: it lives in
`marketplace.json` (twice) and `plugin.json`, and `tests/run.sh` checks that they agree.

One thing stays manual: the `v0.x.y` marker at the top of `assets/sdlc/rule.template.md`. It
means "the plugin version when this template last changed", so bumping it every release would make
every installed copy report itself outdated and invite a pointless rewrite. Bump it only when the
template's content changes.

## License

MIT.
