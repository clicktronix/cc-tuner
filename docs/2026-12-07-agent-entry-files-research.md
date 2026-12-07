# Agent entry files — what Claude Code and Codex load (2026-12-07)

Read for setup's doctor and its entry-file reference. Sources were read on 2026-12-07.

## Codex

- At start Codex reads one global file from `~/.codex` (`CODEX_HOME`): `AGENTS.override.md` if
  non-empty, else `AGENTS.md`. [1, "How Codex discovers guidance"]
- In the project it walks from the root (usually the Git root) down to the working directory, taking at
  most one file per directory in the order `AGENTS.override.md`, `AGENTS.md`, then the names in
  `project_doc_fallback_filenames`. Empty files are skipped; files are concatenated root first. [1]
- It stops adding files at `project_doc_max_bytes` (32 KiB by default). [1]
- The guide documents no import syntax and no path-scoped rule files; `.claude/rules` and
  `CLAUDE.md` are not entry files for Codex. [1]

## Claude Code

- It loads `CLAUDE.md` and `CLAUDE.local.md` from the working directory and every directory above it,
  plus `./.claude/CLAUDE.md`, the user's `~/.claude/CLAUDE.md` and a managed file; all are
  concatenated. Subdirectory files load when Claude touches a file there. [2, "How CLAUDE.md files load"]
- `.claude/rules/*.md` without `paths` load at launch; with `paths` they load when a matching file is
  read or edited. [2, "Path-specific rules"]
- By default it reads `AGENTS.md` (and `.claude/AGENTS.md`) only when no `CLAUDE.md`,
  `.claude/CLAUDE.md` or `CLAUDE.local.md` exists in the working directory or above; the user and
  managed CLAUDE files and `.claude/rules` do not count. It never reads `AGENTS.override.md`. The
  user setting `claude-md-and-agents-md` loads both. [2, "AGENTS.md", "Choose which instruction files load"]
- A `CLAUDE.md` can import `@AGENTS.md`; paths resolve from the importing file, and mentions inside
  code spans or fences are not imports. A `CLAUDE.md` symlink to `AGENTS.md` also works. [2,
  "Import additional files", "Share one file with other coding tools"]

## Consequence for doctor

The two agents share no entry file by construction: Codex never reads `.claude/rules` or `CLAUDE.md`,
and Claude Code reads `AGENTS.md` only in some layouts. A rule placed in one agent's files reaches
the other only through the agent-rules block (which tells the reader to open `.claude/rules`) or an
import. The layouts are many (ancestors, start directory, user settings), so doctor lists the facts
and asks the real Codex what it loaded instead of deciding in a script
(docs/adr/2026-12-07-doctor-observes-agents.md).

## Sources

1. OpenAI. [Custom instructions with AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)
   (redirected from developers.openai.com/codex/guides/agents-md).
2. Anthropic. [Manage Claude's memory](https://code.claude.com/docs/en/memory).
