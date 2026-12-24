# Candidate CI policy

Read when choosing the spec's `ci` mode or preparing delivery. Inspect repository policy, workflows
and the checks attached to the candidate; trigger type alone does not decide whether CI exists.

- `required` (default): evaluate the checks required by the target. An optional check is not read: require it on
  the branch if it matters.
- `any`: no required checks are configured; evaluate all reported checks. Use this for applicable
  push or manual workflows too; dispatch an authorized non-deploy validation workflow when needed.
- `none:<reason>`: no hosted candidate checks are available. Record why and the local substitute in
  the spec; `merge.sh` prints the reason at merge and permits it only with zero reported checks and the
  exact-SHA comment below. Prefer `any` where a workflow can be dispatched by hand.

In `required` and `any`:

- At least one selected check must pass; others may be skipped. If all skip, run an applicable validation workflow or
  follow the repository's documented exception process, else hand off with CI unproved and the merge pending.
- A pending, paused, failed or unreadable check is not an absent one: `none` does not bypass it.
- Deployment previews that post statuses (Vercel, Netlify) count as reported: with no required checks use `any`.

If observation contradicts the spec, correct its mode before candidate review. Follow repository
policy about which workflows to run; CI dispatch does not authorize deployment or publishing.

Under `none`, nobody runs what only CI ran. Compare the jobs its workflows would run on this PR with the
local command, run the difference, and name in the record any job you left out.

For `none`, use the [checked delivery destination](hosts.md) to publish the actual local result before merge:

```bash
REC=$(mktemp) && cat > "$REC" <<'EOF'
cc-tuner-local-ci: <candidate-sha> <the command that ran, and what it returned>
EOF
gh pr comment <pr> --body-file "$REC" --repo "$DELIVERY_HOST/$DELIVERY_PROJECT"
```

Use a comment, since `gh pr edit --body` replaces the description. The script checks the record but does not rerun its command.

Outside GitHub the record goes where [the shared gate](hosts.md#records-and-gate-outside-github) and the host's
route say.
