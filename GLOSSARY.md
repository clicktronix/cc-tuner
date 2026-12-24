# cc-tuner

The language of a cc-tuner run: an orchestrator works an approved plan through units, checks
and review to delivery.

## Roles

**User**:
The person who asked for the work and decides its scope, reserved writes and `[eyes]` criteria.
_Avoid_: owner, human

**Orchestrator**:
The session that owns the plan, the units, their environment and every decision from slice
completion to delivery.
_Avoid_: lead, main agent, coordinator

**Unit**:
A subagent that implements one bounded job (a slice or a fix batch) and returns evidence.
_Avoid_: worker, executor, implementer

## Work

**Slice**:
A narrow, independently verifiable path through every layer it touches, named in the plan with
its owned paths and deciding check.
_Avoid_: task, step, chunk

**Fix batch**:
The findings of one review round, grouped by cause and fixed together.
_Avoid_: fix slice, review slice

## Review

**Candidate**:
The exact commit that is verified, reviewed and merged; a new commit is a new candidate.

**Advisory review**:
The one review pass that supplies findings before the verdict.

**Round**:
One required review of one candidate, ending in a verdict. The closing round covers the last fixes after the cap.
_Avoid_: iteration, pass

**Verdict**:
`APPROVE` or `REQUEST_CHANGES` on one candidate, from Codex or, without it, the orchestrator.

## Checks

**Focused check**:
A check that covers only what one slice or fix batch touched.
_Avoid_: quick test, targeted test

**Heavy check**:
A full build, full test suite, e2e suite, container start, a whole-project type check or lint that takes longer
than seconds, or any other check that takes minutes.
_Avoid_: gate (for a single check), full gate

**Heavy-command list**:
The repository's own, user-approved list of commands that start a heavy check.
_Avoid_: gate list, blocked commands

**Claim**:
A session's published hold on the open owned paths of one plan.
_Avoid_: lock

**Run record**:
The plan a session is running, kept from its first claim until the run ends.
_Avoid_: run marker, run flag

## Setup

**SDLC rule**:
The rule setup installs as `.claude/rules/sdlc.md`, with the repository's own deltas in
`sdlc.local.md`: branches, commits, pull requests, the board and where the documentation lives.

**Doctor**:
Setup's read-only mode: it reports what is missing, outdated or unreachable and names the install
command that fixes each finding.
_Avoid_: check, audit

**Docs pointer**:
The `docs:` line of `sdlc.local.md`: the path or URL of the project's documentation, or `none`.
_Avoid_: docs link, docs section

**Instruction parity**:
Every supported agent reaches the same repository rules through its own documented entry files.
_Avoid_: rule sync

## Design records

**Visual spec**:
A single HTML page in the spec's directory that shows a feature's flow, boundaries and data for the
user to open before approval.
_Avoid_: mockup (for a UI sketch), diagram doc
