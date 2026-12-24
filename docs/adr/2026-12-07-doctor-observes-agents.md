# Doctor observes agents instead of modelling their instruction loaders

**Date:** 2026-12-07
**Status:** accepted

Setup's doctor has to tell whether Claude Code and Codex reach the repository's rules. #97 tried
a script that decided whether Claude Code loads `AGENTS.md`; three review rounds each found another
loader case (ancestor CLAUDE files, a session started in a subdirectory, symlinks, imports in code
fences) until the check was deleted.

**Decision.** The deterministic script reports only facts it can read without interpretation:
installed versions, byte comparison with bundled files, names of removed skills, the docs pointer.
Whether an agent reaches a rule is settled by the skill's reader against the agents' documented
entry files, and confirmed by asking the real Codex, read-only, which instructions it loaded.

**Consequences.** Adding an agent is a row in the entry-file reference and, when it has a CLI, one
observation call; no loader logic enters a script. The observation costs one Codex call per doctor
run and is skipped, with its reason, when Codex is not ready.

> **Amended (2026-12-24).** The observation is `codex debug prompt-input`, which makes no model call.
