# Optional opinions from Codex

Reference for `/cc-tuner:spec`. Read it when the task has an unfamiliar dependency, a current-facts question
or two defensible designs. Most specs need none of these calls.

| method | the question it answers |
|---|---|
| `/cc-codex-triage:research` | facts that are not in the repository: current docs, versions, a sourced comparison. Use it in place of `mattpocock-skills:research` for the same question |
| `/cc-codex-triage:ask` | one narrow uncertainty about a mechanism or an idiom |
| `/cc-codex-triage:debate` | a trade-off between two positions that both still hold after the facts are checked |

## Before the call

1. Check that `bash "<plugin root>/scripts/setup/companion.sh" codex` prints `ready`, that its `state
   cc-codex-triage@cc-codex-triage` prints `installed` and that the session lists the skill. Otherwise go on
   without it.
2. Ask the user once per spec, unless the request already allows Codex. That answer covers one `research`, one
   `ask` and one `debate`; the debate's `--rounds` is its own limit.
3. Hand over the relevant draft text or path, with the evidence on every side but not the answer you expect. Work on
   while the call runs, and wait only for a decision that depends on it. On exit 20, monitor the dispatch that is already running.

## What to do with the answer

- It is evidence, not an approval: the user still makes the product decisions, and grilling stays with you.
- Save a research report with its citations in the notes file that the spec's `Research:` line names.
- Check a consequential claim before it enters a decision. Record in the spec what was adopted and why.
- Report the model, effort and usage the bridge recorded.
