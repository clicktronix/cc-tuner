# Barriers for heavy checks and slice completion — sources

Facts the repository could not answer, gathered 2026-12-05 for the run-retro spec.

## Claude Code hooks (code.claude.com/docs/en/hooks.md)

- Exit 0 lets the action go ahead; exit 2 blocks it on events that can block, and stderr reaches
  the model; any other code, 1 included, is a non-blocking error: "Exit code 1 without valid JSON
  output is a non-blocking error... To enforce a policy, use `exit 2`."
- TaskCompleted, exit 2: "the task is not marked as completed and the stderr message is fed back to
  the model as feedback." It fires "when any agent explicitly marks a task as completed through the
  TaskUpdate tool". The documented example runs the whole `npm test`; scoping to the task is left to
  the script.
- PreToolUse from a subagent "carries the `agent_id` and `agent_type` common input fields".

## Subagent frontmatter (code.claude.com/docs/en/sub-agents.md)

- "plugin subagents don't support the `hooks`, `mcpServers`, or `permissionMode` frontmatter fields."
  A barrier shipped with the plugin cannot live in `agents/slice-unit.md`.
- Use the main conversation for "a quick, targeted change" and when "latency matters"; a subagent
  fits verbose output, tool restrictions and self-contained work.

## Cost of delegation (code.claude.com/docs/en/best-practices.md)

- "a fresh subagent first has to gather context your conversation already had, so it can end up
  *slower* than doing the task where you are." Subagents pay off for parallel work, noisy output and
  independent review.

## Mods (the plugin-authoring skill, types/claude-code.d.ts)

- The input of `tool.call` carries "`agentId` in a subagent"; it is absent on the main loop.
- A `tool.call` handler's `deny` "Refuses the call: the model receives the text as an error
  result" — the same effect as exit 2, inside the module cc-tuner already ships.
- `TaskUpdate` passes through `tool.call`; there is no separate task-completion mod event.
