# cc-tuner

The language of a cc-tuner run: an orchestrator works an approved plan through executors, checks
and review to delivery.

## Roles

**Orchestrator**:
The session that owns the plan, the executors, the environment they work in and every decision
from slice completion to delivery; it does small work itself.
_Avoid_: lead, main agent, coordinator

**Executor**:
A subagent that implements one bounded job (a slice or a fix batch) and returns evidence.
_Avoid_: worker, implementer, unit (outside the agent name `slice-unit`)

## Work

**Slice**:
A narrow, independently verifiable path through every layer it touches, named in the plan with
its owned paths and deciding check.
_Avoid_: task, step, chunk

**Fix batch**:
The findings of one review round grouped by cause and fixed together; it is recorded against the
round, not as a slice.
_Avoid_: fix slice, review slice

## Checks

**Focused check**:
A check that finishes in seconds and covers what one slice or fix batch touched.
_Avoid_: quick test, targeted test

**Heavy check**:
A full build, full test suite, e2e suite or container start.
_Avoid_: gate (for a single check), full gate

**Heavy-command list**:
The repository's own, owner-approved list of commands that start a heavy check.
_Avoid_: gate list, blocked commands

**Claim**:
A session's published hold on the open owned paths of one plan; a session holding a claim is
running that plan.
_Avoid_: run marker, lock

## Design records

**Visual spec**:
A single HTML page beside a spec that shows a feature's flow, boundaries and data for the owner to
open before approval.
_Avoid_: mockup (for a UI sketch), diagram doc
