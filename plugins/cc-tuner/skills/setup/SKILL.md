---
description: Check or configure cc-tuner for this repository; report changes and remaining setup steps.
argument-hint: '[doctor|install|remove] [companions|agent-rules|parity|instructions|sdlc|docs|task-tools|heavy-commands|statusline|board|delivery-route]'
allowed-tools: Bash, Read, Write, Edit, AskUserQuestion, Skill
disable-model-invocation: true
---

# /cc-tuner:setup

Parse `$ARGUMENTS`: a mode, then an optional argument from the node table, which limits the run to that node and its
dependencies.

- `doctor` (default) writes nothing and names, for each finding, the command that fixes it.
- `install` authorises **additive** repository edits: a block between markers, a new file, a missing key. Node 2
  rewrites instructions and has its own confirmation.
- `remove` applies only to the statusline.

Any other mode is unknown: list the three and stop.

## Plugin root

Claude Code fills `${CLAUDE_PLUGIN_ROOT}` in this skill's text but not in a reference or a plain shell. Start every
Bash call that uses `$PLUGIN` with this block.

```bash
# The exact token, no `:-` default: Claude Code fills it here, and the shell leaves it unset.
PLUGIN="${CLAUDE_PLUGIN_ROOT}"
if [ ! -d "$PLUGIN" ]; then
  REAL=$(cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" && pwd -P)
  # projectPath is stored as typed, so resolve it; "-" stands in for an empty field, which a tab IFS collapses.
  PLUGIN=$(claude plugin list --json 2>/dev/null | jq -r '.[]
      | select(.id == "cc-tuner@cc-tuner" and .enabled != false)
      | [ (if .scope == "local" then 0 elif .scope == "project" then 1 else 2 end), .scope,
          (.projectPath // "-"), (.installPath // "-") ] | @tsv' | sort -n |
    while IFS="$(printf '\t')" read -r _ scope ppath ipath; do
      if [ "$scope" = user ] || [ "$(cd "$ppath" 2>/dev/null && pwd -P)" = "$REAL" ]; then
        printf '%s\n' "$ipath"; break
      fi
    done)
fi
[ -d "$PLUGIN" ] || { echo "Could not locate the cc-tuner plugin: is it installed and enabled?"; exit 1; }
```

## The nodes

Every node **detects** the current state, **proposes** the change as a diff, **applies** it and **verifies** by
re-detecting. A failed node blocks only the nodes that depend on it.

| # | node | argument | depends on | writes in `install` |
|---|---|---|---|---|
| 0 | environment | | — | nothing |
| 0b | testing runbook | `heavy-commands` (the list only) | — | an existing runbook; `.claude/cc-tuner/heavy-commands` |
| 0c | companions | `companions` | 0, after 0b | user-scope plugins (`enabledPlugins` in `$SETTINGS`); a decline in `sdlc.local.md` |
| 1 | agent-rules discovery | `agent-rules` | 0 | one marked block in the root `AGENTS.md` or a non-empty `AGENTS.override.md` |
| 1b | instruction parity | `parity` | 0, 1 | nothing |
| 2 | instruction cleanup | `instructions` | 1 | `AGENTS.md`, `CLAUDE.md`, `.claude/rules/*` |
| 3 | SDLC rule | `sdlc` | 0 | `.claude/rules/sdlc.md`, `sdlc.local.md` |
| 3b | delivery route | `delivery-route` | 0, 3 | the `cc-tuner:delivery-route` block in `sdlc.local.md` |
| 3c | docs | `docs` | 3 | one `docs:` line in `sdlc.local.md` |
| 4 | session env | `task-tools` | 0, after 0c | up to two `env` keys in `$SETTINGS` |
| 5 | statusline | `statusline` | 0, after 4 | `$SETTINGS`, `$CONFIG_DIR/cc-tuner-statusline.sh` |
| 6 | board wiring | `board` | 3, `gh` auth | cached field IDs in `sdlc.local.md` |

User settings live in the active profile: set `CONFIG_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"` and
`SETTINGS="$CONFIG_DIR/settings.json"` in each Bash call that uses them. Nodes 0c, 4 and 5 all write `$SETTINGS`: one
node per Bash call, and re-read the file right before each patch.

### 0. Environment

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/doctor.sh" quick
```

Pass `full` when the user asks about MCP or a research step failed: it also probes Context7 and chrome-devtools, up to
30 seconds for each unreachable server.

Show the output as-is. `MISS` blocks the nodes that need that tool and carries its fix; record which, and continue.
`WARN` is degraded but usable. Only the user can run `gh auth login`, `codex login` and any `/plugin …` command.

### 0b. Testing runbook

Find what the repository says about verifying itself: commands in `package.json`, `Makefile`, `pyproject.toml` and
`justfile`; a `TESTING.md`, `SMOKE.md`, `CONTRIBUTING.md` or `docs/`/`wiki/` page. Compare it with what
`cc-tuner:verify` needs: test commands, services, fixtures, credentials and environment limits.

Report the files found, or **none found**, and the gaps. In `install`, append what is missing to an existing runbook,
as a diff. Never create a testing document.

**Heavy commands.** The repository lists the commands that start a
[heavy check](../run/references/placement.md#heavy-checks) in `.claude/cc-tuner/heavy-commands`, committed: one
command prefix per line, `#` for comments. During a run the plugin refuses a listed command started without
`heavy.sh`:

| a step made of | example | is |
|---|---|---|
| an entry, or an entry and flags with numbers | `pytest`, `pytest -n 4 -q` | heavy: refused |
| an entry and any other word | `pytest tests/x.py`, `pytest -k name`, `make check TEST_PATH=y` | focused: runs |
| the entry's words in another order | `make -j4 check` | not recognised: runs |

`CC_TUNER_ACK` lets a wrongly refused command through.

In `doctor`, report **list present (N entries)** or **list missing**, and name heavy commands it lacks.

In `install`:

1. Go through every target of `Makefile` and `justfile`, script of `package.json` and runner of `pyproject.toml`,
   whatever its name. Propose each one that starts a heavy check, a slow whole-project lint or type check included.
   Leave out what finishes in seconds. Keep every existing entry.
2. Show the diff and ask with `AskUserQuestion`: write as shown, write after the owner's edits, or leave unwritten.
3. Verify with `doctor.sh`'s `heavy-command list` line.

### 0c. Companions

Installs, enables or updates the plugins `/cc-tuner:spec` and `/cc-tuner:run` use. Read
[companions.md](references/companions.md) and run it in the current mode.

### 1. Agent-rules discovery

Codex does not load `.claude/rules` by itself, so a block in the root instruction file tells it to.

```bash
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/agent-rules-setup.py" check --repo .
```

Use `install` instead of `check` in install mode. It replaces the text between the markers and keeps everything
outside them. The last line of the output is the result.

- Exit 1 in `doctor`: the file needs an edit. `MISSING` is no block, `PRESENT BUT NOT FIRST` a block Codex may
  truncate, `OUTDATED` a block that differs from the bundled text.
- Exit 2: several blocks, a symlink or an operational error. Inspect it; do not overwrite or claim success.
- No Python 3: report the node as unavailable.

Say once that a changed block reaches Codex only in a fresh session, and that Claude Code reads it only where its
[loading rules](https://code.claude.com/docs/en/memory#when-claude-code-reads-agentsmd) reach that file.

### 1b. Instruction parity

Every supported agent has to reach the same repository rules through its own entry files.

1. For Codex, run `codex debug prompt-input x` where its sessions start (no model call): its project instruction
   blocks are what Codex receives. Without `codex` on PATH, use only the documented facts and say so.
2. For Claude Code, ask the user to run `/context all` and paste its Memory files. Until then report that side as not
   observed.
3. List where the rules live: root and nested `AGENTS.md`, `CLAUDE.md`, `.claude/rules`, the docs pointer's folder.
   Check each against [agent-entry-files.md](references/agent-entry-files.md).
4. Report, per agent, every location it cannot reach and the fix: the block (node 1), an import, or moving the rule.

### 2. Instruction cleanup

Read `AGENTS.md`, `CLAUDE.md` and `.claude/rules/*.md`. Leave healthy instructions alone. Audit them with
[instruction-audit.md](references/instruction-audit.md) when they contradict each other, repeat a rule the linter
enforces, bury an always-on rule under prose that belongs in a skill, or the user asked for this node. Write the
rebuilt files by `mattpocock-skills:writing-for-agents` when the session lists it. Node 1's block stays first, byte
for byte.

Show the full diff and ask before writing. Skip the question only when the user asked in this request to reorganise
these files and the diff does not choose between two contradicting rules. A declined diff leaves every file untouched.
In `doctor`, report what the audit would change.

### 3. SDLC rule

Installs the always-on repository rule. Read [sdlc-rule.md](references/sdlc-rule.md) and run it in the current mode.
"keep" leaves `sdlc.md` unchanged; the node's remaining steps still run.

### 3b. Delivery route

Names the plugin's route text (`skills/run/references/route-<host>.md`) that `/cc-tuner:run` follows outside GitHub,
in a short block that `scripts/setup/route.sh` writes. Read [delivery-route.md](references/delivery-route.md) and run
it in the current mode.

### 3c. Docs

`sdlc.local.md` needs one line, `docs: <path|url>` or `docs: none`: agents start from that folder's README or index.
In `install`, ask once where the project keeps its documentation and add the line. Keep a valid line. When doctor
reports the path missing, show the line and replace it only after the user confirms the new answer.

### 4. Session env

Offer both keys once. After the user agrees, patch the `env` block of `$SETTINGS` in one write that preserves the rest
of the file. Both apply to every session of this profile.

- **Task tools:** `"CLAUDE_CODE_ENABLE_TODO_TOOLS": "1"`, when node 0 reports it unset and `TaskCreate` is not in your
  own tool list. Without these tools a run shows no task list. When the key is set and the tools are absent, report
  that a restart decides, or that this model does not offer them.
- **Nesting:** `"CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "2"`, when node 0 reports it unset. A unit can then run its
  own `Explore` lookup, and nothing below it can spawn; the platform default is 3. `"1"` forbids the lookup too.
  Either value also limits `/code-review` at max effort, which dispatches verifiers from a subagent.

The verify column reads **"written; takes effect after restart"**, with the user's check: `TaskCreate` is in the new
session's tool list.

`heavy.sh` needs no setting. For another capacity or wait, see the [plugin README](../../README.md#heavy-checks).

### 5. Statusline

Mention it once and apply it only after the user says yes in this run. Read [statusline.md](references/statusline.md);
`/cc-tuner:setup remove statusline` runs its **remove** section.

Also offer the `Mechanism First` output style once: `/config` → Output style → `Mechanism First`, then `/clear`. Never
select it for the user.

### 6. Board wiring (`install` only)

1. Does this repository track work on a board? Ask if you do not know. If not, skip the step, say why, and do not
   mention the `project` scope.
2. With a board, the `project` scope is required. If doctor warned about it, print `gh auth refresh -s project` for
   the user to run, and report the board as not wired.
3. Resolve the board and cache its field IDs in `.claude/rules/sdlc.local.md` with the recipes in
   [board.md](../run/references/board.md).
4. Check for an `Epic` issue type with the query in board.md's Epics section. When it is absent, tell the user that an
   **org admin has to add it in organisation settings**.

## Resources files

Write `.claude/cc-tuner-resources.json` (the repository's `product` key and resources) or
`~/.config/cc-tuner/resources.json` (the machine's) only when the user asks. The
[plugin README](../../README.md#sessions-of-one-product) has the format.

## Report

End with one table, `node | before | action | verification`, one row per node including the skipped and blocked ones,
then what is left for the user (`gh auth login`, a restart, a declined diff). A row says "installed" only when its
verify step re-detected the installed state.
