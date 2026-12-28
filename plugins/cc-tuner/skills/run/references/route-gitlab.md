# Delivery route: GitLab

For `host: gitlab`, or without a spec where `host.sh` reports `gitlab`. This file adds the host's commands to
[the shared gate](hosts.md#records-and-gate-outside-github); delivery's own route says which review runs. Merge only
with the pinned command of step 8, never from the web button or by pushing to the target.

Take `DELIVERY_REMOTE`, `DELIVERY_HOST` and `DELIVERY_PROJECT` from the [host preflight](hosts.md) and set:

```bash
GITLAB_REPO="https://$DELIVERY_HOST/$DELIVERY_PROJECT"
GITLAB_PROJECT_ID="$(jq -rn --arg path "$DELIVERY_PROJECT" '$path | @uri')"
```

Pass `--repo "$GITLAB_REPO"` to every `glab mr` command, and `--hostname "$DELIVERY_HOST"` with the encoded project path
to every `glab api` command, also in a command you hand over. Below, **the MR** is what
`glab api "projects/$GITLAB_PROJECT_ID/merge_requests/<iid>" --hostname "$DELIVERY_HOST"` returns.

**Records** are MR notes. Publish the verifier's file. glab sets no content type for `--input`:

```bash
jq -Rs '{body: .}' < "$VERIFY_FILE" | glab api --hostname "$DELIVERY_HOST" --method POST \
  "projects/$GITLAB_PROJECT_ID/merge_requests/<iid>/notes" --header 'Content-Type: application/json' --input -
```

Publish any other record from a file. `--resolvable=false` keeps the note from opening a thread that can block the
merge:

```bash
REC=$(mktemp) && cat > "$REC" <<'EOF'
cc-tuner-verdict: APPROVE <full sha>
EOF
glab mr note create <iid> --resolvable=false --message "$(cat "$REC")" --repo "$GITLAB_REPO"
```

Read only the authenticated account's notes, since anyone with access can comment. Of the verdict and accepted
records about the head, the one with the greatest `created_at` is the decision:

```bash
ME=$(glab api user --hostname "$DELIVERY_HOST" | jq -r .username)
glab api "projects/$GITLAB_PROJECT_ID/merge_requests/<iid>/notes?sort=asc&order_by=created_at" --hostname "$DELIVERY_HOST" --paginate \
  | jq -s --arg me "$ME" 'add | map(select(.system == false and .author.username == $me))'
```

1. **Open.** For an existing MR, check its identity below before any write. Otherwise push the branch
   to `"$DELIVERY_REMOTE"` and look up the MR before creating a draft:

   ```bash
   glab mr create --draft --yes --target-branch <target> --source-branch <branch> --title "$(cat <title file>)" --description "$(cat <description file>)" --repo "$GITLAB_REPO"
   ```

   Pin the project, IID, source branch and target from the initial request. Require `state=opened`,
   `source_project_id` equal to `target_project_id` and both equal to the selected project ID.
   Match `source_branch` to `<branch>` and `target_branch` to `<target>`. Hand off a fork or mismatch. After any authorized
   push, confirm the MR's `sha` equals the verified `git rev-parse HEAD` in a clean working tree.
2. **Verify.** Publish the record and require `git merge-base --is-ancestor <verified sha> <head>`.
3. **Review and verdict,** as the shared gate says.
4. **DoD.** Publish it as an MR note.
5. **Approvals and objections.** Both are a person's decision, under `--auto` too, and no note of yours stands in:
   - `glab api "projects/$GITLAB_PROJECT_ID/merge_requests/<iid>/approvals" --hostname "$DELIVERY_HOST"` must show
     `approved` true or `approvals_left` 0. Otherwise ask for an approval in GitLab.
   - `glab api "projects/$GITLAB_PROJECT_ID/merge_requests/<iid>/reviewers" --hostname "$DELIVERY_HOST"` must show no
     reviewer with `state` `requested_changes`. Otherwise answer the review and ask that reviewer for another one.
6. **CI.** Run `glab mr update <iid> --ready --repo "$GITLAB_REPO"` on a draft and wait for the pipeline that starts.
   The MR's `head_pipeline` is green when all of these hold:
   - `head_pipeline.project_id` equals `target_project_id`;
   - `head_pipeline.sha` equals the head, or, for a merged-results pipeline (`ref`
     `refs/merge-requests/<iid>/merge`), `git rev-parse <pipeline sha>^2` equals the head after fetching that ref;
   - it has status `success`. Any other status, or no pipeline, is unproven CI.

   Under `ci: none:<reason>` the head must have no pipeline at all.
7. **Target and strategy.** Set `TARGET` to the pinned target branch. Require exactly one match from
   `git ls-remote --exit-code --refs "$DELIVERY_REMOTE" "refs/heads/$TARGET"`.
   Use its first column as `TIP` and require `git merge-base --is-ancestor "$TIP" <head>`.
   On missing history or a moved tip, synchronize and repeat the shared gate.

   Read `squash_option` from `glab api "projects/$GITLAB_PROJECT_ID" --hostname "$DELIVERY_HOST"`.
   Ask the user if project policy conflicts with the strategy. Since glab sends `squash` only when true,
   check the MR setting for both strategies. If it needs changing and the write is authorized, recheck
   the MR identity from step 1 and the verified SHA, then run
   `glab api --method PUT "projects/$GITLAB_PROJECT_ID/merge_requests/<iid>" --hostname "$DELIVERY_HOST" -F squash=<true for squash, false for merge>`.

   Before reporting readiness, and again immediately before merge, repeat step 1's identity checks.
   Require the original `target_branch`, the verified head SHA, the same target tip, a non-draft MR and
   the agreed `squash`. Recheck the latest decision, approvals, reviewers and pipeline. Stop on any mismatch.
   A retargeted MR needs a new review against its new base. `--sha` pins only the head.
   `--check-only` ends here.

8. **Merge, pinned.** After the shared gate's `rollout:` check and under delivery's **Allowed writes**, run
   this, with `--squash` for `merge: squash`:

   ```bash
   glab mr merge <iid> --sha <head> --auto-merge=false --yes --repo "$GITLAB_REPO"
   ```

   `--auto-merge=false` stops GitLab queueing a merge on a pipeline nobody checked. Leave out
   `--remove-source-branch`: the project's own setting decides about the remote branch.
9. **After the merge.** Confirm with `glab mr view <iid> --repo "$GITLAB_REPO"` that the state is `merged`, then clean up
   through [sdlc.md](sdlc.md#after-the-merge). Delete a task branch or worktree only while its tip is still the merged
   head.
