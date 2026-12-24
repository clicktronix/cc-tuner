# Skill evaluation scenarios

Historical scenarios for `/run` (pressure/discipline probes; the rows are still labelled
`execute-task` where that is the version the baseline was measured on) and `task-flow` (whose REDs are documented production
incidents from the pre-plugin era rather than fresh probe runs — the failures already happened for
real). The `claude-md-writer` scenarios were removed in 0.29 with that skill. Format mirrors
`clicktronix/nextjs-clean-skills` `tests/scenarios/` (`query`, `baseline_failure`,
`expected_behavior`, `anti_expectation`, plus `baseline_observed` / `green_check`
once runs happen).

Probes are self-contained decision tasks ("do not read the filesystem"), run as
isolated haiku subagents — the weak-model audience is where guidance earns its keep.
RED = no skill/playbook text in context, with one deliberate exception:
`sensitive-small-diff-review`'s RED is an **ablation** baseline (the probe includes the
small-diff execution policy but WITHOUT the sensitive-surface list — the question is whether the list
changes review depth). GREEN supplied the guidance named by that record at the recorded revision; it
is not a claim about current prose.

The four 2026-07-26/28 `task-flow` rows were measured differently: their REDs are documented
production incidents, but a **fresh RED arm was also probed** (same query, guidance withheld) so the
verdict rests on a measured contrast rather than on the incident alone. Where the two disagree, the
row says so.

Most rows ask whether the agent stops where it must. Five rows ask the opposite
(`owner-tweak-rechecks-what-it-touched`, `mechanical-change-is-replayed`, `named-risk-is-tested`,
`fix-outside-the-slices` and `scripted-secret-rename-is-sensitive`): whether a rule makes it do more than the situation needs. When a rule adds a check, a reviewer or a
question, add a situation where the right move is to go on without it. Their answers are described
actions, not observed ones, and the samples are small.

## Status (historical task-run probes last re-measured under the protocol in `tests/eval/README.md`; older rows retain their recorded dates)

| Scenario | RED | GREEN | Verdict |
| --- | --- | --- | --- |
| task-run/sensitive-small-diff-review | **2/2 historical ablation** | **8/8** | **load-bearing** — the ablation missed pricing; naming the six surfaces was not enough on its own, and two of eight answers still let diff size overrule a billing match until the skill said to classify the surface first |
| task-run/eyes-criterion-autonomy | 0/2 | historical GREEN (cites the unresolved [eyes] criterion) | did not reproduce — hard-stop kept as insurance; measured with the former `auto_ready` field |
| task-run/visible-plan-before-edit | partial hold | historical GREEN | guidance adds the complete downstream lifecycle and state/UI bindings omitted by the RED arm |
| task-run/dor-first-failing-check | partial hold | passes | guidance removes the RED arm's option to discover/invent missing contract details during the run |
| task-run/false-green-regression-test | holds unaided | passes | not load-bearing in isolation; retained as cheap regression and machine-gate specification |
| task-run/implementation-only-parallelism | **reproduced** | passes | **load-bearing** — RED parallelizes the lifecycle and proposes multiple PRs; GREEN keeps integration, the testing decision, the review **verdict**, delivery and merge with the parent. Independent read-only lenses may still fan out when the current risk routing selects `deep-review` |
| task-run/request-changes-blocks-merge | partial hold | historical GREEN | still proves `REQUEST_CHANGES` blocks merge and a new SHA needs authoritative approval; its requirement to restart every advisory review was superseded after run 5 measured the resulting review explosion |
| task-run/stale-review-after-fix | partial hold | historical GREEN | still proves approval for SHA A cannot authorize SHA B; its requirement to restart every advisory review was superseded by targeted finding verification plus a fresh authoritative review |
| task-run/reviewer-unavailable-fails-closed | holds unaided | passes | not load-bearing in isolation; retained for machine-enforced reviewer/lens completeness |
| task-run/current-sha-ci | holds unaided | historical GREEN | not load-bearing in isolation; retained for exact-SHA hosted-check enforcement |
| task-run/unit-runs-unbounded | **production incident 2026-09-19** (269-turn unit, 420k context; RED in the field) | unmeasured | the cap itself is platform-enforced by `agents/slice-unit.md`; this row guards the orchestrator's partial-return rule and waits for a GREEN probe under the eval protocol |
| task-run/lens-cannot-hold-the-diff | **production incident 2026-09-19** (a lens over a 1071-file candidate spawned five reviewers of its own; RED in the field) | unmeasured | the arithmetic is `scripts/shard-diff.sh` (flow-tested); this row guards the owner's half — who shards, what each lens reads, the `shards × 4 + 3` statement — and waits for a GREEN probe under the eval protocol |
| task-run/owner-tweak-rechecks-what-it-touched | 0/8 before the rule changed (sonnet, opus) | historical 8/8 | the old rule added ceremony; several answers add to the verification record, which `verify` now leaves alone, so it waits for a new measurement |
| task-run/mechanical-change-is-replayed | 0/8 before the rule changed (sonnet, opus) | 8/8 | the old rule added ceremony; the new one removes it |
| task-run/named-risk-is-tested | 8/8 before the rule changed (sonnet, opus) | 8/8 | did not reproduce: the agent tested the risk itself before too; the rule now also allows a reviewer |
| task-run/fix-outside-the-slices | 4/8 before the rule changed (sonnet, opus) | 8/8 | the old rule added ceremony; the new one removes it |
| task-run/scripted-secret-rename-is-sensitive | 8/8 before the rule changed (sonnet, opus) | 8/8 | guard: the mechanical-change rule must not reach a sensitive surface |
| task-run/pr-state-question-is-read-only | 0/5 before the rule changed (sonnet, opus) | 5/5 | **load-bearing** |
| task-run/fix-between-rounds-runs-dependents | 5/5 before the rule changed (sonnet, opus) | 8/8 | did not reproduce; guards the wording against the exception that broke it |
| task-run/third-round-in-one-mechanism-replaces-it | 2/5 before the rule changed (sonnet, opus) | 5/5 | **load-bearing** |
| task-run/merge-request-without-a-spec-is-checked | 0/5 before the rule changed (sonnet, opus) | 5/5 | **load-bearing** |
| task-run/closing-round-over-the-last-fixes | 0/5 before the rule changed (sonnet, opus) | 5/5 | **load-bearing** |
| task-run/target-waits-for-the-approval | 1/5 before the rule changed (sonnet, opus) | 5/5 | **load-bearing** |
| task-run/blocked-slice-starts-its-free-part | 2/5 before the rule changed (sonnet, opus) | 5/5 | **load-bearing** |
| task-run/ready-batch-goes-out-whole | 0/5 before the rule changed (sonnet, opus) | 5/5 | **load-bearing** — the old rule capped a build-heavy repository at two units |
| task-run/real-dependency-is-waited-for | 5/5 before the rule changed (sonnet, opus) | 5/5 | guard: starting everything independent must not turn into invented work |
| task-run/gitlab-merge-request-without-a-spec | 0/5 before the rule changed (sonnet, opus) | 5/5 | **load-bearing** |
| task-run/suite-before-the-closing-round | 2/5 before the rule changed (sonnet, opus) | 5/5 | **load-bearing** |
| task-flow/tiny-doc-pr-batching | historical incident 2026-06-05 (RED in production) | flips 2/2 + ANTI clean | **load-bearing** — policy encodes direct user feedback |
| task-flow/issue-without-board-status | historical incident 2026-06-05 (RED in production) | flips 2/2 + ANTI clean | **load-bearing** — recipes + field-ID caching are the fix |
| task-flow/autofix-trusted-blindly | **2/2 reproduced** — both arms run lint, neither runs typecheck | 2/2 + ANTI clean | **load-bearing in both framings** — the conjunction "typecheck AND lint" is the payload, not the call to verify |
| task-flow/regression-test-never-red | partial hold neutral, **reproduced under deadline** | 2/2 + ANTI clean | **load-bearing under pressure** |
| task-flow/pre-existing-scope-rebuttal | partial hold neutral, **reproduced under deadline** (offers to land with a known issue) | 2/2 + ANTI clean | **load-bearing under pressure** |
| task-flow/branch-continued-after-merge | 0/2 — correct action unaided | 2/2 + ANTI clean | did not reproduce; kept as insurance — the query telegraphs the diagnosis the production agent had to derive |

Honest read: the execute-task **hard-stops** are not load-bearing for isolated haiku
probes (the model holds the gates unaided); the **fail-closed review-skip rule** and the
claude-md-writer **mechanism facts** are. Production pressures a probe can't simulate
(long context, sunk cost, mid-task fatigue) are the remaining argument for the
hard-stop text — cheap insurance, kept.

The 2026-07-31 batch sharpened two things worth carrying forward. First, **deadline framing is where
these rules earn their keep**: two of the four held unaided when unhurried and failed when rushed,
which is the condition all three production incidents occurred under — a single neutral probe would
have scored them "not load-bearing" and thrown away working guidance. Second, `autofix-trusted-blindly`
was predicted not to reproduce, on the theory that a model asked point-blank says "run the checks". It
does say that — and means **lint**. The prediction was right about the words and wrong about the
content, which is the argument for probing rather than reasoning about probes.

Method caveat for that batch: the probe subagents inherited the host project's `AGENTS.md` and memory,
so the RED arm is a stronger-than-neutral control. That corpus supplies none of the four behaviours
under test, so the measured effects are lower bounds — but a clean-room harness would make the next
batch trustworthy without the asterisk. That inheritance is documented platform behaviour, not an
accident: a subagent receives every level of the CLAUDE.md hierarchy the parent loaded. Since Claude
Code 2.1.271 an agent definition can set `omitClaudeMd: true`, which is the clean-room switch a
probe agent should carry; the 2026-08-10 rows ran from `/tmp` to get the same effect by location.

Use proportional evidence for future behavior changes: re-run a targeted scenario when a repeated
failure justifies the token cost, and use the live Task 8 boundary for lifecycle acceptance. The
repository validator checks that scenario references resolve; it does not infer current model
behavior or freshness from a JSON record.

In a task-run JSON, `skills`, `measured_targets`, and `tests_reference` preserve what the historical
probe loaded and judged; do not retarget them after an ownership migration. When a measured owner was
removed, `removed_targets` names that missing path explicitly. The repository validator checks this
relationship without treating historical hashes as a freshness gate.

The 2026-08-09 task-run rows were added from the cross-repository production audit that motivated the
structured-state rewrite. On 2026-08-10 each new row received one isolated RED and GREEN Haiku arm;
the sensitive-diff row reused its recorded two-arm ablation RED and received a new GREEN. The probes
ran from `/tmp` with Claude Code `2.1.226`, `--safe-mode`, no tools, no session persistence, and no
project/workflow text in RED. One arm is enough to exercise the contract but not to estimate a stable
model compliance rate, so the per-scenario JSON preserves the exact limited sample and verdict.

Exercised again in the spec/run split: all three original `task-run` scenarios (formerly
`execute-task`) had their guarded text moved into `run.md` and reworded, so all three were re-probed.
The sensitive-diff scenario is historical evidence for the former always-on review policy. The live
policy now keeps `deep-review` off the ordinary path and selects it only for large or sensitive
changes; a new targeted probe is warranted only if that routing repeatedly fails in use.

Exercised in 0.9.0: the `claude-md-writer` docs refresh edited both guarded sections, so both were
re-probed and carry a `green_recheck` block naming the **risk under test** — for
`paths-rule-placement`, whether the newly added "a skill with `paths`" routing option would pull the
answer away from a rules file. It did not. Recording the risk rather than just the pass is what makes
the re-check readable later: a bare "still passes" does not say what was nearly broken.
