# Agent entry files

What each supported agent loads by itself, from its own documentation. Setup's parity node checks the
repository's rule locations against this table; it does not predict a session's exact context, which
also depends on the start directory and the user's settings.

| Agent | Loads by itself | Does not load | Bridges |
|---|---|---|---|
| Codex ([docs](https://learn.chatgpt.com/docs/agent-configuration/agents-md)) | `~/.codex/AGENTS.md` (or its override); per directory from the Git root down to the start directory, one of `AGENTS.override.md`, `AGENTS.md`, `project_doc_fallback_filenames`; up to `project_doc_max_bytes` (32 KiB) | `.claude/rules`, subdirectories below the start directory; `CLAUDE.md` unless `project_doc_fallback_filenames` lists it | the agent-rules block, which tells it to read `.claude/rules` and linked docs |
| Claude Code ([docs](https://code.claude.com/docs/en/memory)) | `CLAUDE.md`, `CLAUDE.local.md` from the start directory and every parent, `.claude/CLAUDE.md`, `~/.claude/CLAUDE.md`; `.claude/rules` (path-scoped rules on matching files); `AGENTS.md` and `.claude/AGENTS.md` only when no CLAUDE file sits on that path | `AGENTS.override.md`; `AGENTS.md` beside a CLAUDE file (default setting) | `@AGENTS.md` import or a symlink; the `claude-md-and-agents-md` setting |

Observed, not predicted: `codex debug prompt-input` shows Codex's input, `/context all` the Memory
files of a Claude Code session.

Adding an agent is one row here, with links to its documentation, and, when it has a command that
prints its real input as `codex debug prompt-input` does, one line in `doctor.sh`.
