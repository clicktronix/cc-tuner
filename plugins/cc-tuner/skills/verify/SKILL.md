---
name: verify
description: Decides what would actually prove a change works, runs it, and records what was observed. Use when /cc-tuner:run or /cc-tuner:delivery needs a verified candidate, or on its own when asked to verify that a change actually works.
allowed-tools: Bash, Read, Glob, Grep, mcp__chrome-devtools
---

# Verify

**Plugin root: `${CLAUDE_PLUGIN_ROOT}`.** Use this path wherever a reference writes `${CLAUDE_PLUGIN_ROOT}/…`.

Prove the agreed outcome with evidence that directly tests each acceptance criterion. Select checks
from the behaviour and repository capabilities, not file extensions. Existing tests can prove a
criterion when they exercise it.

## 1. Read what has to be true

- the **acceptance criteria**, from the spec, else from the list the caller gives, else from the PR description and its
  issue — each one names a behaviour and how it is decided;
- the **diff**, in full, and what calls the changed code;
- for work spanning repositories or a spec naming `second-repo`/`shared-task`, read
  [shared-task.md](../run/references/shared-task.md), especially Combined verification, before choosing
  checks; this also applies when invoked without `/run`;
- `[eyes]` criteria specifically: they were written as human-only, and part of this skill's job is to
  find a machine check that could retire one. Propose it, and leave the criterion `NOT PROVED` unless the spec names that
  replacement.

Use the spec's checks and add only what closes an identified acceptance gap. Do not create a new
requirement merely because another tool or test is available.

## 2. Find what this repository already has

Look before inventing. In order:

- test commands and their runners in `package.json`, `Makefile`, `pyproject.toml`, `justfile`;
- fixtures, factories and seed data already used by neighbouring tests;
- testing runbooks — `TESTING.md`, `SMOKE.md`, `CONTRIBUTING.md`, anything under `wiki/` or `docs/`
  describing how this project is exercised by hand;
- what is actually available right now: a running dev server, a database, `chrome-devtools` MCP,
  Playwright, `curl`, a CLI entry point, a REPL.

Name what you found and what you did not. "No browser tooling is available here" is a finding that
changes the plan.

## 3. Choose the proof, per behaviour

Map every criterion to direct evidence; one run may prove several criteria. Inspect earlier results
before running anything: reuse them when the checked code, dependencies, configuration and
environment still match. Record the source run/commit and why it covers this candidate. Re-run
affected checks after relevant changes, missing evidence or uncertainty; honour required fresh runs.
A new commit alone does not need another identical local build; review and CI bind the final SHA.

### After a later commit

Re-check the criteria the commit affects. When a result changed, publish a new record that lists every criterion,
since the merge reads only the latest one. Otherwise leave the record and note what you saw, with its SHA, beside the
DoD evidence, or in the report without a spec.

### The instrument

Choose the instrument for the claim. Use a disposable environment for repeated writes, process termination and injected
failures.

| what changed | what would show it working |
|---|---|
| a screen or an interaction | open it, interact, look — and say what you saw |
| an endpoint or a handler | a real request through the changed path; status and body |
| a schema change | apply it to a disposable copy, check data, constraints and grants; roll back **only if the contract says it rolls back** |
| a contract between two components or repositories | the real producer's output fed through the real consumer; two green suites over hand-written payloads each prove their own guess |
| a fix for a reported incident | the original input or trace, failing before and passing after; otherwise `NOT PROVED` for the incident, whatever the new tests say |
| a migration, backfill or one-off script over existing data | also its duration and locks at production size: row count, triggers per row, `lock_timeout`; timing on a small copy is `NOT PROVED` |
| a background job or queue consumer | enqueue a real item and observe the effect, not the log line |
| a pure function or a calculation | the exact inputs that used to be wrong, and the output now |
| a check that blocks CI or a build | its CI command on isolated fixtures: clean input passes; a violation and a checker error each block; both sides of any threshold are tested; for a build guard, read the artefact too |
| crash recovery | terminate a worker at the failure point and read the stored state from a fresh process; a caught exception is a different path |
| an intermittent failure | failures out of the same number of tries, before and after |
| a CLI | run it with the arguments a user would, and read stdout and the exit code |
| documentation, formatting or a mechanical edit | the agreed baseline/diff, links, lint or generated artifact check that directly decides the criterion |

Three changes whose usual check passes on broken code:

- **A screen.** Check console errors and failed requests, and that a save survives a reload. Reach, operate and leave
  changed controls by keyboard, with the focus visible. If duplicates matter, submit again while the first save is
  pending and count the records.
- **A retryable write.** Send concurrent duplicates. Separately, drop the response after success and let the real
  client retry. Require one effect per operation. With idempotency keys, a retry reuses its key, and a distinct
  operation with identical inputs gets its own key and effect.
- **A speed-up.** Alternate base and candidate with the same inputs, cache state and measurement budget. Check the
  results and the completed work. Report errors, runs, median and spread. If noise could explain the gain, write
  `NOT PROVED`.

## 4. Run it and record what was observed

**Before you trust a result,** confirm that:

- the serving instance, its build and its data belong to the candidate. If unsure, start an isolated instance or
  report the gap;
- the intended cases ran: an empty selection or a skipped entry point proves nothing.

When a documented recipe fails, check the build and the prerequisites, then tell a stale step, a driver failure and a
product regression apart by the agreed criterion. Never adjust the criterion to pass.

Record, per criterion: the command or the interaction, and **what came back** — the status code, the
row count, the screenshot, the printed value. Not "works as expected". The record is published: name a secret or a
personal value, never print it.

Name the prerequisites you supplied by hand, such as a variable or a permission, and those still missing on the target.

## 5. Hand back

Write one observation per criterion. When the caller supplies an output path, write the complete
Markdown record directly to that file outside the checkout, including every `NOT PROVED` line.
Use a quoted heredoc with Bash if needed. Return only the path and the verified SHA or worktree
base. Without an output path, return the record in the conversation.

For a local-only or dirty checkout use `worktree verification (base <sha>)` as the first line,
include new files in the inspected diff and return the observations for local handoff. Reserve
the following publishable format for a clean committed candidate.

```text
cc-tuner-verified: <full sha>
  <criterion>  —  [browser|api|test|cli] <what was run>  →  <what was observed>
  <criterion>  —  NOT PROVED: <what is missing, and what would be needed>
```

- `[browser]` — you drove the running UI and looked;
- `[api]` — a real request through the changed path;
- `[test]` — an automated test that exercises the criterion;
- `[cli]` — any other command and its output: a build artefact, a migration on a disposable copy, a
  diff or lint check.

The tag is what you used, so a screen criterion proved by `[test]` reads as exactly that to the
reviewer. `merge.sh`, or the route, refuses a record with no tagged or `NOT PROVED` line and prints every
`NOT PROVED` line at merge.

Run e2e suites, full builds and other heavy checks as
[placement.md](../run/references/placement.md#heavy-checks) defines.

A criterion left unproved does not stop this stage. Step 5 of [delivery's route](../delivery/SKILL.md#the-route) says
what it means for the merge.
