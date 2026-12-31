# Delivery without a spec

The route is the same. These sources stand in for what the spec and the plan would name:

- host: pass the first field of `bash "${CLAUDE_PLUGIN_ROOT}/scripts/setup/host.sh" --delivery` to
  [preflight](../../run/references/hosts.md) with `--no-spec` on every check. Leave repository setup untouched;
- target: the PR's base, or the default branch on `local`;
- strategy: by [Merge strategies](../../run/references/sdlc.md#merge-strategies). Ask only when nothing shows one. A
  repository that allows only rebase: hand the merge to the user;
- acceptance: derive the list from the PR's title, description, issue and diff. Write it to a file, pass it wherever
  a step names the spec, and show it before you verify, without waiting for an answer. Ask only when the intent
  cannot be told;
- review: `none:no spec`, so you judge the candidate after step 2 of [the route](../SKILL.md#the-route). Required
  Codex review needs a spec tracked in the candidate; an advisory `/cc-codex-triage:review` does not;
- CI: the mode [local-ci.md](../../run/references/local-ci.md) gives; `none` is the user's decision;
- tracker: the PR's linked issue;
- records: the commits stand in for the `Fixes:` line and the verification record for the DoD;
- GitHub merge: `merge.sh --review 'none:no spec' …`. `--unmanaged` skips every check: only when the user asked for that.
