# Delivery route: local

For `host: local`, or without a spec where `host.sh` reports `local`: a repository with no remote and no pull
request. The candidate is a branch tip and the target is `refs/heads/<target>`; nothing here pushes, fetches or
pulls. This file adds the host's commands to
[the shared gate](hosts.md#records-and-gate-outside-github); delivery's own route says which review runs.

**Records** are paragraphs of a git note in the `cc-tuner` notes ref, on the commit they judge. Append the verifier's
file with `git notes --ref cc-tuner append -C "$(git hash-object -w "$VERIFY_FILE")" <verified sha>`, and any other
record from a file:

```bash
REC=$(mktemp) && cat > "$REC" <<'EOF'
cc-tuner-verdict: APPROVE <full sha>
EOF
git notes --ref cc-tuner append -F "$REC" <judged sha>
```

Read them with `git notes --ref cc-tuner show <sha>`: each `append` adds a paragraph, so the last matching one is the
latest. Anyone with the clone can write notes, so they are the audit trail only. The approval is the Codex marker
under `review: codex`, or your own judgement or the user's decision in this session under `none`: a new session judges
again. Notes live in this clone only; say so when handing over.

1. **Candidate.** `git rev-parse HEAD` in the candidate worktree, with a clean working tree.
2. **Verify.** Find the record with `git log --notes=cc-tuner --format='%H%n%N' <target>..<candidate>` and require
   `git merge-base --is-ancestor <verified sha> <candidate>`.
3. **Review and verdict,** as the shared gate says.
4. **DoD.** Append it as a note on the head.
5. **CI.** The mode is always `ci: none:<reason>`: run the spec's local checks on the candidate and append the
   `cc-tuner-local-ci` record.
6. **Target.** Require `git merge-base --is-ancestor <target tip> <candidate>` for the tip
   `git rev-parse refs/heads/<target>` prints.
7. **Merge, fast-forward only.** Never create a squash or merge commit on the target. With `merge: squash` stop: the
   user changes the spec to `merge: ff`, or squashes the branch and reruns steps 2 to 6. After the re-read and under
   delivery's **Merge authorization**, find the worktree that has the target checked out
   (`git worktree list --porcelain`):
   - a clean worktree has it: run `git merge --ff-only <candidate>` there;
   - no worktree has it: run `git update-ref refs/heads/<target> <candidate> <old target tip>` with the tip step 6
     checked. When Git refuses because the target moved, restart from step 6;
   - a dirty worktree has it: leave it alone and hand over `git -C <that worktree> merge --ff-only <candidate>`.
8. **After the merge.** Confirm that `git rev-parse refs/heads/<target>` equals the candidate, then clean up through
   [sdlc.md](sdlc.md#after-the-merge). Delete the task branch or worktree only while its tip is still the merged head.
