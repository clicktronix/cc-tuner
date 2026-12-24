# Runtime cleanup

**Start** a preview, a dedicated MCP server or a disposable container as a Bash call with
`run_in_background: true`; run a container attached (`docker run --rm --init`, not `-d`). When the user asks to
keep one running past the session, start it detached.

**Stop** each when its consumers finish, and all of them before a final answer, work handed back without a merge
included:

- TaskStop each background task you started;
- close the browser pages you opened;
- remove each container you created;
- release each exclusive lease (`mcp__cc-tuner__peers_release <key>`), and at the end of a run call
  `peers_release` with `run: true`.

What the user asked to keep stays, and so does a task the guard refuses to stop: name both in the final answer.
