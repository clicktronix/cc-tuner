# Delivery host and route

Run this preflight in each participating checkout, at startup and before publishing. A local-only run needs none.

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/route.sh" preflight <spec-host>
```

For an existing request without a spec, use `preflight --no-spec <detected-host>` every time.
Only a missing GitLab or local block can use the bundled route (status `bundled`). Keep setup
unchanged. A missing `other` route needs a human handoff. Setup advice below applies to planned work.

It checks that the remote fetches from and pushes to one repository, then the spec's host, the route block and the CLI
login. A missing `host:` means `github`. A nonzero result blocks delivery, not local work: report it once, continue
implementation and verification with the known base, and recheck before any dependent host operation. Resolve an
unknown base first if it affects what should be built.

The final line of a successful preflight is tab-separated: `destination <remote> <hostname> <project>`.
Use those fields as `DELIVERY_REMOTE`, `DELIVERY_HOST` and `DELIVERY_PROJECT` for the current checkout.
Use `"$DELIVERY_REMOTE"` explicitly in Git fetch and push commands, and push only the candidate
branch. If the remote has several push URLs, or fetches and pushes to different repositories, select another. A
different protocol or an SSH alias is fine.

For GitHub, pass `--repo "$DELIVERY_HOST/$DELIVERY_PROJECT"` to every `gh pr` command during delivery, and use
the PR number from that repository. For REST calls, pass `--hostname "$DELIVERY_HOST"` and use explicit
`repos/$DELIVERY_PROJECT/…` paths for repo endpoints. Keep the selected remote in
`CC_TUNER_REMOTE` for `merge.sh` and when handing over a checked merge command.

- `ambiguous`: use the remote the task identifies (`CC_TUNER_REMOTE=<name>` for host detection and
  delivery commands). Git's `branch.<name>.pushRemote` and `remote.pushDefault` also select it.
  Ask for the destination only when it is still unknown and needed.
- A fork whose pull request lives in another repository is not one destination: the preflight names
  the repository the selected remote pushes to, and `merge.sh` looks for the pull request there. Push
  and verify as usual, then hand the review records and the merge over to the user.
- A host mismatch needs the agreed destination reconciled with the spec. If the self-hosted forge
  login is missing, authenticate to its known hostname and detect again.
- For a missing login, report the printed `gh auth login --hostname` or `glab auth login --hostname`
  command. For a missing route, use `/cc-tuner:setup install delivery-route`. For a stale or malformed
  block, have the repository owner repair it on the target; rerun the preflight.
- `github`: after `none-needed` and a successful login, follow [delivery](../../delivery/SKILL.md#the-route).
- `gitlab`: follow [route-gitlab.md](route-gitlab.md). `local`: follow [route-local.md](route-local.md).
  Read the plugin's copy, never the repository's. Wherever [delivery](../../delivery/SKILL.md#the-route) names a
  GitHub command, do the route's step instead, under [the shared gate](#records-and-gate-outside-github). The
  repository's block names `/cc-tuner:run`; it covers `/cc-tuner:delivery` started on its own too.
- `other`: the route is the block's body as committed on the target: `git fetch <remote> <target>`
  with the remote host.sh printed, then `git show FETCH_HEAD:.claude/rules/sdlc.local.md`. Stop
  when the candidate's copy differs, since a candidate never edits its own gate, and when a step
  reads "not described".

## Publish a verdict on GitHub

Each round has its own receipt, `$ROUND_FILE`, in the [records directory](../SKILL.md#verifying-the-feature). Name it
after the claim token `begin` printed, or a fresh UUID for your own judgement. For a recorded Codex approval, in the
candidate worktree:

```bash
COMPANION=$(bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/companion.sh" root cc-codex-triage@cc-codex-triage) &&
  bash "$COMPANION/scripts/review-state.sh" check "$THREAD" > "$ROUND_FILE" &&
  python3 "${CLAUDE_PLUGIN_ROOT}/scripts/finish-review.py" "$ROUND_FILE" --pr "$PR"
```

- For a `REQUEST_CHANGES` or your own judgement, write the receipt as one line,
  `cc-tuner-verdict: <APPROVE|REQUEST_CHANGES> <judged-sha>`, and call the same helper. After a Codex round the SHA is
  the one pinned at `begin`. An incomplete round has no verdict.
- When publication is reserved, omit `--pr` and keep the receipt.
- After a failed call, retry the same file, name and contents unchanged, before the next push or round.

## Records and gate outside GitHub

The GitLab and local routes share this section and add only their host's commands. No script checks these steps, so
run every one, in order. A failing step is a stop: fix its cause or hand over to the user, never edit or skip the
route to get past it.

**Records.** A record's first line is one of these, naming the full 40-character SHA it judged:

```text
cc-tuner-verdict: <APPROVE|REQUEST_CHANGES> <full sha>
cc-tuner-verified: <full sha>
cc-tuner-local-ci: <full sha> <command and result>
cc-tuner-accepted: <head sha> <who>: <what>
```

- A `cc-tuner-verified` record counts only with verify's criterion lines, each tagged `[browser]`, `[api]`, `[test]` or
  `[cli]`, or marked `NOT PROVED`. Publish the verifier's file unchanged.
- Write any other record to a file with a quoted heredoc and publish the
  file, so backticks and `$(...)` stay text.
- `cc-tuner-accepted` is the user's decision, given in this session, to merge without an approval. For its head it
  replaces the approval, whatever `review:` says.
- A verdict belongs to the SHA it judged. When the head moved, review the difference; never relabel a
  `REQUEST_CHANGES` as `APPROVE`.

**The gate.** Before the merge, in this order:

1. **Verify.** The verified SHA is the head or an ancestor of it whose evidence still covers the head, as
   [verify](../../verify/SKILL.md#3-choose-the-proof-per-behaviour) defines; otherwise verify the head.
2. **Verdict.** The head has an `APPROVE` or an accepted record. Under `review: codex` the approval is only this
   one-line marker, with `head` equal to the candidate and to the worktree's `git rev-parse HEAD`:

   ```bash
   bash "$COMPANION/scripts/review-state.sh" check <thread>   # in the candidate worktree; COMPANION as above
   # CC_CODEX_REQUIRED_REVIEW APPROVE thread=<thread> head=<head> tree=… base_sha=… spec_path=…
   ```

   `spec_path` is the rest of the line and may contain spaces.
3. **DoD,** where the route keeps records. Step 5 of [delivery's route](../../delivery/SKILL.md#the-route) says which
   criteria hold the merge.
4. **CI,** in the mode [local-ci.md](local-ci.md) defines. `ci: none:<reason>` needs a truthful `cc-tuner-local-ci` record
   on the head.
5. **Target.** The candidate contains the target tip. When it does not, follow
   [Synchronize the target](../../delivery/SKILL.md#synchronize-the-target) and restart from Verify.
6. **Merge.** Right before it, re-read the head, the target branch and tip, and the decision record; when one changed, restart
   from the step that covers it. Then make the `rollout:` check of step 6 of
   [delivery's route](../../delivery/SKILL.md#the-route). When [Allowed writes](../../delivery/SKILL.md#allowed-writes)
   does not cover the merge, hand over this whole step, the re-read included, never the merge line alone. Delivery
   stays pending until the merge is observed. `--check-only` stops before this step.

## Host `local`

There is no remote: no push, fetch or pull, and the target is `refs/heads/<target>`. Fetching the
target in delivery's Synchronize the target, and the push and PR of its route's step 1, do not apply. The spec says
`ci: none:<reason>` (there is no pipeline) and `merge: ff`, since the local route only fast-forwards.

## Writing the spec

Record the detected host in the spec. If the destination is unresolved but the local base is known,
record `host: pending`. Resolve it before delivery. On `other`,
`/cc-tuner:setup install delivery-route` records the owner's route. Use `board: none` outside GitHub.
