#!/usr/bin/env bash
# merge.sh: the only sanctioned way to merge a cc-tuner run, and the thing that actually checks one.
#
# These assertions used to live against a PreToolUse hook that tried to judge arbitrary Bash text.
# Here the PR, strategy and SHA are arguments, so there is nothing to parse and nothing to guess.
#
# The positive path is asserted FIRST and on purpose: every case here could assert refusal, and a
# script that refused unconditionally would pass the lot.
set -u
. "$(cd "$(dirname "$0")" && pwd)/lib.sh"
# merge.sh makes its own temp files: keep them inside the suite, not in the machine's temp space.
export TMPDIR="$FLOW_ROOT/tmp"; mkdir -p "$TMPDIR"

MERGE="$FLOW_PLUGIN/scripts/merge.sh"
OTHER_SHA="0000111122223333"
# Every CLI call is stubbed and fixture remotes are never usable over the network.
export GIT_ALLOW_PROTOCOL=file
unset CC_TUNER_REMOTE GH_HOST GH_REPO
export CC_TUNER_GH_HOSTS_FILE="$FLOW_ROOT/gh-hosts.yml"
printf 'github.example.invalid:\n    user: agent-bot\n' > "$CC_TUNER_GH_HOSTS_FILE"


# A real repository, because merge.sh asks git whether the target is inside the candidate and a
# fake SHA cannot answer that. base -> candidate on main; `advanced` is one commit past base that
# the candidate does NOT contain — the target moving on while the candidate was under review.
FIX_REPO="$(flow_workdir)/repo"
mkdir -p "$FIX_REPO"
(
  cd "$FIX_REPO"
  git init -q -b main
  git remote add origin https://github.com/example/origin.git
  git remote add delivery https://github.example.invalid/example/selected.git
  git config user.email test@example.com
  git config user.name test
  printf 'base\n' > base.txt;      git add base.txt;      git commit -qm base
  printf 'candidate\n' > cand.txt; git add cand.txt;      git commit -qm candidate
  git checkout -q -b advanced HEAD^
  printf 'advanced\n' > adv.txt;   git add adv.txt;       git commit -qm 'target advanced'
  git checkout -q main
)
SHA="$(git -C "$FIX_REPO" rev-parse main)"
BASE_SHA="$(git -C "$FIX_REPO" rev-parse main^)"
ADVANCED="$(git -C "$FIX_REPO" rev-parse advanced)"

# The target is read from the remote, so the fixture has one: a bare copy that both fixture URLs
# resolve to when git reads remote refs (and only then: host resolution still sees the GitHub URLs).
FIX_BARE="$(flow_workdir)/target.git"
git clone -q --bare "$FIX_REPO" "$FIX_BARE"
REAL_GIT="$(command -v git)"
mkdir -p "$FLOW_ROOT/bin"
cat > "$FLOW_ROOT/bin/git" <<'EOF'
#!/usr/bin/env bash
if [ "${1:-}" = -C ] && [ "${3:-}" = ls-remote ]; then
  exec "$REAL_GIT" -c "url.file://$FIX_BARE.insteadOf=https://github.com/example/origin.git" \
    -c "url.file://$FIX_BARE.insteadOf=https://github.example.invalid/example/selected.git" \
    -c "url.file://${UPSTREAM:-/nonexistent}.insteadOf=https://github.com/example/upstream.git" "$@"
fi
exec "$REAL_GIT" "$@"
EOF
chmod +x "$FLOW_ROOT/bin/git"
export REAL_GIT FIX_BARE PATH="$FLOW_ROOT/bin:$PATH"
# set_target <sha>: the target branch on the remote moves.
set_target() { "$REAL_GIT" -C "$FIX_REPO" push -q --force "$FIX_BARE" "$1:refs/heads/main"; }

gh_stub() {
  cat > "$1/gh" <<'EOF'
#!/usr/bin/env bash
D="$(cd "$(dirname "$0")" && pwd)"
printf '%s\n' "$*" >> "$D/calls"
serve() { [ -f "$D/$1" ] || exit 1; cat "$D/$1"; }
case "$1 $2" in
  "api user")
    [ ! -f "$D/user-err" ] || { cat "$D/user-err" >&2; exit 1; }
    serve user ;;
  "api repos/"*)
    case "$*" in *--paginate*) ;; *) exit 1 ;; esac
    [ ! -f "$D/api-fail" ] || { cat "$D/api-fail" >&2; exit 1; }
    serve api-files ;;
  "pr view")
    [ ! -f "$D/pr-err" ] || { cat "$D/pr-err" >&2; exit 1; }
    # A second pr.json, when a case provides one, is what the LATER reads see: the PR moving while
    # merge.sh is busy consulting CI and the companion.
    n=0; [ ! -f "$D/pr-view-count" ] || n="$(cat "$D/pr-view-count")"; n=$((n + 1)); printf '%s\n' "$n" > "$D/pr-view-count"
    [ "$n" -le 1 ] || [ ! -f "$D/on-reread" ] || sh "$D/on-reread"
    [ "$n" -le 1 ] || [ ! -f "$D/reread-err" ] || { cat "$D/reread-err" >&2; exit 1; }
    if [ "$n" -gt 2 ] && [ -f "$D/pr.json.3" ]; then serve pr.json.3
    elif [ "$n" -gt 1 ] && [ -f "$D/pr.json.2" ]; then serve pr.json.2; else serve pr.json; fi ;;
  "pr checks")
    [ ! -f "$D/checks-err" ] || { cat "$D/checks-err" >&2; exit 1; }
    # Real `gh pr checks` exits 1 and reports on stderr when there is nothing to report; it never
    # returns an empty array. A stub that returns [] tests a CLI that does not exist -- the behaviour
    # the deleted runctl.sh had already learned and documented.
    #
    # --required and the bare form are separate worlds here, because that is the whole point of the
    # --ci modes: a branch can require nothing while checks still run on the head.
    case "$*" in
      *--required*)
        if [ -f "$D/checks-none" ]; then echo "no checks reported on the 'task' branch" >&2; exit 1; fi
        if [ -f "$D/checks-none-required" ]; then echo "no required checks reported on the 'task' branch" >&2; exit 1; fi
        serve checks.json ;;
      *)
        if [ -f "$D/checks-none-any" ]; then echo "no checks reported on the 'task' branch" >&2; exit 1; fi
        if [ -f "$D/checks-any.json" ]; then serve checks-any.json; else serve checks.json; fi ;;
    esac ;;
  "pr merge")  printf 'MERGED %s\n' "$*" ;;
  *) exit 1 ;;
esac
EOF
  chmod +x "$1/gh"
}

world() {  # world <files-json> <reviews-json> <checks-json> [head-sha] [local-ci comment body]
  local d; d="$(flow_workdir)"; gh_stub "$d"
  local comments='[]'
  [ -n "${5:-}" ] && comments="$(jq -nc --arg b "$5" '[{author:{login:"agent-bot"}, createdAt:"2026-01-01T00:00:00Z", body:$b}]')"
  # Every in-scope merge needs verify's record; NO_VERIFY drops it, VERIFIED names another SHA,
  # VERIFY_LINES replaces its criterion lines (an empty value leaves the marker line alone).
  local vlines="${VERIFY_LINES-  retry stops after the budget  —  [test] bun test retry  →  3 attempts, then BudgetError}"
  [ -n "${NO_VERIFY:-}" ] || comments="$(printf '%s' "$comments" | jq -c --arg b "cc-tuner-verified: ${VERIFIED:-${4:-$SHA}}${vlines:+
$vlines}" '. + [{author:{login:"agent-bot"}, createdAt:"2026-01-01T00:00:00Z", body:$b}]')"
  [ -z "${EXTRA_COMMENTS:-}" ] || comments="$(printf '%s' "$comments" | jq -c --argjson x "$EXTRA_COMMENTS" '. + $x')"
  # baseRefOid is the base GitHub recorded, kept stale on purpose: merge.sh must not read it.
  jq -nc --arg head "${4:-$SHA}" --arg base "$BASE_SHA" --arg state "${MERGE_STATE:-CLEAN}" --arg decision "${REVIEW_DECISION:-}" \
    --arg ref "${BASE_NAME:-main}" --arg branch "${HEAD_NAME:-task}" --argjson reviews "$2" --argjson comments "$comments" --argjson draft "${DRAFT:-false}" \
    '{state: "OPEN", headRefOid: $head, headRefName: $branch, baseRefName: $ref, baseRefOid: $base, isDraft: $draft, mergeStateStatus: $state, reviewDecision: $decision, reviews: $reviews, comments: $comments}' > "$d/pr.json"
  printf '%s' "$1" | jq -r '.[]? | (.path // .filename // empty)' > "$d/api-files"
  printf '%s\n' "$3" > "$d/checks.json"
  printf 'agent-bot\n' > "$d/user"
  mkdir -p "$d/codex/scripts"
  printf '%s\n' "${4:-$SHA}" > "$d/codex-head"
  cat > "$d/codex/scripts/review-state.sh" <<'EOF'
#!/usr/bin/env bash
D="$(cd "$(dirname "$0")/../.." && pwd)"
printf '%s\n' "$*" >> "$D/codex-calls"
[ "$1" = check ] && [ -n "${2:-}" ] || exit 1
[ ! -f "$D/codex-fail" ] || { echo NO_APPROVAL >&2; exit 10; }
HEAD="$(cat "$D/codex-head")"
SPEC=docs/spec.md; [ ! -f "$D/codex-spec" ] || SPEC="$(cat "$D/codex-spec")"
printf 'CC_CODEX_REQUIRED_REVIEW APPROVE thread=%s head=%s tree=tree123 base_sha=base123 spec_path=%s\n' "$2" "$HEAD" "$SPEC"
[ ! -f "$D/codex-extra" ] || cat "$D/codex-extra"
EOF
  chmod +x "$d/codex/scripts/review-state.sh"
  jq -nc --arg root "$d/codex" '[{id:"cc-codex-triage@cc-codex-triage",version:"0.11.0",scope:"user",enabled:true,installPath:$root}]' > "$d/plugins.json"
  printf '%s' "$d"
}

PLAN_FILES='[{"path":"docs/task-plans/2026-01-01-retry.md"},{"path":"src/retry.ts"}]'
WIKI_FILES='[{"path":"wiki/task-plans/2026-01-01-retry.md"}]'
NO_PLAN_FILES='[{"path":"src/retry.ts"}]'
GREEN_CI='[{"name":"build","bucket":"pass"},{"name":"test","bucket":"pass"}]'
review() { printf '[{"author":{"login":"%s"},"commit":{"oid":"%s"},"submittedAt":"%s","body":"%s"}]' "$1" "$2" "$3" "$4"; }
APPROVED="$(review agent-bot "$SHA" 2026-01-01T00:00:00Z "cc-tuner-verdict: APPROVE $SHA")"

# run <stub> <args...> -> stdout+stderr then rc=<code>
run() {
  local d="$1"; shift
  # Normal /run calls carry the exact thread. Keep individual cases focused by supplying the standard
  # fixture thread when they pass a complete merge triplet; partial-argument tests stay partial.
  if [ "$#" -eq 3 ]; then set -- "$@" review-default
  elif [ "$#" -eq 4 ] && [ "$1" = --check-only ]; then set -- "$@" review-default
  fi
  # From inside the fixture repository: the target-inclusion check asks git about real commits.
  out="$(cd "$FIX_REPO" && CC_TUNER_GH="$d/gh" CC_TUNER_PLUGIN_LIST_CMD="cat $d/plugins.json" bash "$MERGE" "$@" 2>&1)"
  printf '%s\nrc=%s\n' "$out" "$?"
}
run_without_thread() {
  local d="$1"; shift
  out="$(cd "$FIX_REPO" && CC_TUNER_GH="$d/gh" CC_TUNER_PLUGIN_LIST_CMD="cat $d/plugins.json" bash "$MERGE" "$@" 2>&1)"
  printf '%s\nrc=%s\n' "$out" "$?"
}

# --- the one state that merges ------------------------------------------------------------------
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check "attested-candidate-merges" "MERGED pr merge 42 --repo github.com/example/origin --squash --match-head-commit $SHA" "$OUT"
check "attested-candidate-rc0"    "rc=0"                                                 "$OUT"

# The pin is not the caller's to omit: merge.sh always adds it, so the head cannot move underneath.
check "always-pins-the-head" "--match-head-commit" "$OUT"
check "required-review-check-runs" "check review-default" "$(cat "$D/codex-calls")"

D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(CC_TUNER_REMOTE=delivery GH_HOST=github.com GH_REPO=github.com/elsewhere/repo run "$D" 42 squash "$SHA")"
check "selected-repo-number-merges" "rc=0" "$OUT"
CALLS="$(cat "$D/calls")"
check "selected-repo-files" "api repos/example/selected/pulls/42/files --hostname github.example.invalid" "$CALLS"
check "selected-host-user" "api user --hostname github.example.invalid" "$CALLS"
for action in view checks merge; do
  check "selected-repo-$action" "pr $action 42 --repo github.example.invalid/example/selected" "$CALLS"
done
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(CC_TUNER_REMOTE=delivery GH_HOST=github.com run "$D" https://github.com/example/origin/pull/42 squash "$SHA")"
check "rejects-url-from-wrong-repo" "rc=1" "$OUT"
[ ! -f "$D/calls" ] && pass "rejects-url-before-forge-calls" || fail "rejects-url-before-forge-calls"
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(CC_TUNER_REMOTE=delivery GH_HOST=github.com run "$D" https://github.example.invalid/Example/Selected/pull/42 squash "$SHA")"
check "same-repo-url-merges-with-number" "pr merge 42 --repo github.example.invalid/example/selected" "$OUT"

D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(git -C "$FIX_REPO" remote set-url --push origin https://github.com/example/elsewhere.git
       run "$D" 42 squash "$SHA"
       git -C "$FIX_REPO" config --unset-all remote.origin.pushurl)"
check "merge-refuses-split-delivery-remote" "fetches and pushes to different repositories" "$OUT"
[ ! -f "$D/calls" ] && pass "split-delivery-made-no-forge-call" || fail "split-delivery-made-no-forge-call"


# --- the target moved on while the candidate was under review -------------------------------------
# --match-head-commit protects the head, not the target. A candidate that does not contain the
# advanced target would have GitHub merge a tree nobody reviewed, so it is refused by name. The tip
# is the remote's, read now: the pull request still reports the base it was opened on (the
# fixture keeps that value stale), and trusting it let this merge through. A target that cannot be
# read is a refusal, and once the workflow integrates the target and
# the new head is approved, the merge proceeds.
set_target "$ADVANCED"
# A readiness check must not share FETCH_HEAD with a concurrent fetch.
printf '%s\n' "$BASE_SHA" > "$FIX_REPO/.git/FETCH_HEAD"
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
equals "target-read-preserves-foreign-fetch" "$BASE_SHA" "$(cat "$FIX_REPO/.git/FETCH_HEAD")"
check  "unintegrated-target-refused"        "does not include it"                       "$OUT"
check  "unintegrated-target-names-the-tip"  "the target advanced to $ADVANCED"          "$OUT"
check  "unintegrated-target-names-the-fix"  "integrate the target, re-verify"           "$OUT"
check  "unintegrated-target-rc1"            "rc=1"                                      "$OUT"
absent "unintegrated-target-no-merge"       "MERGED"                                    "$OUT"
OUT="$(run "$D" --check-only 42 squash "$SHA")"
check  "unintegrated-target-check-only-refused" "does not include it"                   "$OUT"
absent "unintegrated-target-check-only-no-would-merge" "would merge"                    "$OUT"
set_target "$SHA"
D="$(BASE_NAME=no-such-branch world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "unfetchable-target-named"          "cannot read no-such-branch from remote 'origin'" "$OUT"
check  "unfetchable-target-rc1"            "rc=1"                                      "$OUT"
absent "unfetchable-target-no-merge"       "MERGED"                                    "$OUT"
# A tag with the target's name must not hide the advanced branch: the branch is what is read.
"$REAL_GIT" -C "$FIX_BARE" tag main "$BASE_SHA"
set_target "$ADVANCED"
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check  "same-named-tag-does-not-hide-the-advanced-target" "does not include it" "$(run "$D" --check-only 42 squash "$SHA")"
"$REAL_GIT" -C "$FIX_BARE" tag -d main > /dev/null
set_target "$SHA"
( cd "$FIX_REPO" && git merge -q --no-edit advanced )
INTEGRATED="$(git -C "$FIX_REPO" rev-parse main)"
set_target "$INTEGRATED"
APPROVED_INT="$(review agent-bot "$INTEGRATED" 2026-01-01T00:00:00Z "cc-tuner-verdict: APPROVE $INTEGRATED")"
D="$(world "$PLAN_FILES" "$APPROVED_INT" "$GREEN_CI" "$INTEGRATED")"
OUT="$(run "$D" 42 squash "$INTEGRATED")"
check "integrated-candidate-merges"        "MERGED pr merge 42 --repo github.com/example/origin --squash --match-head-commit $INTEGRATED" "$OUT"
check "integrated-candidate-rc0"           "rc=0"                                      "$OUT"
set_target "$SHA"
# The check is a cc-tuner rule and applies only to cc-tuner runs: an --unmanaged pull request is
# merged unchecked, pinned, however far its target has moved.
set_target "$ADVANCED"
D="$(world "$NO_PLAN_FILES" '[]' '[]')"
OUT="$(run_without_thread "$D" --unmanaged 42 squash "$SHA")"
check "out-of-scope-ignores-target-advance" "MERGED pr merge 42 --repo github.com/example/origin --squash --match-head-commit $SHA" "$OUT"
check "out-of-scope-ignores-target-rc0"     "rc=0"                                                 "$OUT"
set_target "$SHA"
# The target moves WHILE merge.sh is consulting CI and the companion: the first read saw the
# reviewed tip, the one before the merge sees the advanced one. Caught in merge and in --check-only.
set_target "$INTEGRATED"
for mode in "" --check-only; do
  D="$(world "$PLAN_FILES" "$APPROVED_INT" "$GREEN_CI" "$INTEGRATED")"
  printf '%s\n' "\"$REAL_GIT\" -C \"$FIX_BARE\" update-ref refs/heads/main $ADVANCED" > "$D/on-reread"
  OUT="$(run "$D" $mode 42 squash "$INTEGRATED")"
  check  "target-moved-during-check-refused [$mode]"  "changed while merge readiness was checked" "$OUT"
  check  "target-moved-during-check-names-both [$mode]" "target $INTEGRATED -> $ADVANCED"        "$OUT"
  absent "target-moved-during-check-no-merge [$mode]" "MERGED"                                   "$OUT"
  absent "target-moved-during-check-no-would-merge [$mode]" "would merge"                        "$OUT"
  set_target "$INTEGRATED"
done
set_target "$SHA"

# GitHub refuses a BLOCKED pull request, so the preflight does not call it ready, and names the
# review decision. The real merge leaves the refusal to GitHub: a bypass actor may merge it.
D="$(MERGE_STATE=BLOCKED REVIEW_DECISION=REVIEW_REQUIRED world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" --check-only 42 squash "$SHA")"
check  "blocked-check-only-refused"        "reports 42 as BLOCKED"                     "$OUT"
check  "blocked-check-only-names-decision" "review decision: REVIEW_REQUIRED"          "$OUT"
check  "blocked-check-only-rc1"            "rc=1"                                      "$OUT"
absent "blocked-check-only-no-would-merge" "would merge"                               "$OUT"
OUT="$(run "$D" 42 squash "$SHA")"
check  "blocked-merge-left-to-github"      "MERGED pr merge 42"                        "$OUT"
D="$(MERGE_STATE=BLOCKED world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check  "blocked-without-decision-says-none" "review decision: none" "$(run "$D" --check-only 42 squash "$SHA")"
# GitHub computes mergeability on demand: UNKNOWN is read again, and never reported as ready.
D="$(MERGE_STATE=UNKNOWN REVIEW_DECISION=REVIEW_REQUIRED world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
jq -c '.mergeStateStatus = "BLOCKED"' "$D/pr.json" > "$D/pr.json.3"
check  "unknown-then-blocked-is-refused"   "reports 42 as BLOCKED" "$(run "$D" --check-only 42 squash "$SHA")"
jq -c '.mergeStateStatus = "CLEAN"' "$D/pr.json" > "$D/pr.json.3"
check  "unknown-then-clean-passes"         "would merge"           "$(run "$D" --check-only 42 squash "$SHA")"
rm -f "$D/pr.json.3"
OUT="$(run "$D" --check-only 42 squash "$SHA")"
check  "unknown-for-good-is-not-ready"     "has not computed mergeability"  "$OUT"
check  "unknown-for-good-rc1"              "rc=1"                           "$OUT"
absent "unknown-for-good-no-would-merge"   "would merge"                    "$OUT"
check  "blocked-says-a-queue-reads-blocked" "merge-queue" "$(MERGE_STATE=BLOCKED run "$(MERGE_STATE=BLOCKED world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")" --check-only 42 squash "$SHA")"
D="$(MERGE_STATE=BEHIND world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check  "other-merge-state-passes"          "would merge"                               "$(run "$D" --check-only 42 squash "$SHA")"

D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run_without_thread "$D" 42 squash "$SHA")"
check "in-scope-merge-requires-review-thread" "requires the same review-thread" "$OUT"
absent "missing-review-thread-no-merge" "MERGED" "$OUT"

D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/codex-fail"
OUT="$(run "$D" 42 squash "$SHA")"
check "missing-required-review-refused" "did not approve this worktree candidate" "$OUT"
absent "missing-required-review-no-merge" "MERGED" "$OUT"

D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
printf '%s\n' "$OTHER_SHA" > "$D/codex-head"
OUT="$(run "$D" 42 squash "$SHA")"
check "wrong-required-review-head-refused" "does not cover thread" "$OUT"
absent "wrong-required-review-head-no-merge" "MERGED" "$OUT"

# The spec path is the rest of the marker line, so a path with a space is still one approval.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
printf '%s\n' 'docs/PLANS/2026-01-01 retry spec.md' > "$D/codex-spec"
OUT="$(run "$D" 42 squash "$SHA")"
check "spec-path-with-space-merges" "rc=0" "$OUT"
check "spec-path-with-space-merged" "MERGED pr merge 42" "$OUT"

# Taking the rest of the line must not take the next one: anything after the marker is not an approval.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
printf '%s\n' 'warning: something else' > "$D/codex-extra"
OUT="$(run "$D" 42 squash "$SHA")"
check  "marker-with-trailing-line-refused" "does not cover thread" "$OUT"
absent "marker-with-trailing-line-no-merge" "MERGED" "$OUT"

D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
printf '' > "$D/codex-spec"
OUT="$(run "$D" 42 squash "$SHA")"
check  "marker-with-empty-spec-path-refused" "does not cover thread" "$OUT"
absent "marker-with-empty-spec-path-no-merge" "MERGED" "$OUT"

# A path made of whitespace names no spec.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
printf ' \n' > "$D/codex-spec"
OUT="$(run "$D" 42 squash "$SHA")"
check  "marker-with-blank-spec-path-refused" "does not cover thread" "$OUT"
absent "marker-with-blank-spec-path-no-merge" "MERGED" "$OUT"

D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA" review-explicit)"
check "explicit-required-review-thread-passes" "rc=0" "$OUT"
check "explicit-required-review-thread-reaches-checker" "check review-explicit" "$(cat "$D/codex-calls")"

D="$(world "$WIKI_FILES" "$APPROVED" "$GREEN_CI")"
check "wiki-task-plans-is-in-scope" "rc=0" "$(run "$D" 42 squash "$SHA")"

# --- one missing fact at a time -----------------------------------------------------------------
D="$(world "$PLAN_FILES" "$(review agent-bot "$OTHER_SHA" 2026-01-01T00:00:00Z "cc-tuner-verdict: APPROVE $OTHER_SHA")" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check "unreviewed-head-refused" "has not been reviewed at this commit" "$OUT"
check "unreviewed-head-rc1"     "rc=1"                                 "$OUT"
absent "unreviewed-head-offers-no-approve" "cc-tuner-verdict: APPROVE" "$OUT"
check "unreviewed-head-names-the-round" "finish-review.py" "$OUT"

D="$(world "$PLAN_FILES" '[]' "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "no-verdict-refused" "rc=1" "$OUT"
# The refusal must be the only thing on stderr. The first-line fix indexed `split("\n")[0]` on an
# empty body, and jq's `"" | split("\n")` is `[]` rather than `[""]`, so the index was null and `sub`
# raised. It refused for the right reason while printing a jq error underneath it -- on the commonest
# path there is, a PR whose head carries no review at all.
absent "no-verdict-no-jq-error" "jq: error" "$OUT"

D="$(world "$PLAN_FILES" "$APPROVED" '[{"name":"build","bucket":"fail"},{"name":"test","bucket":"pass"}]')"
check "red-ci-refused" "not passing" "$(run "$D" 42 squash "$SHA")"

# gh's buckets are pass, fail, cancel, pending and skipping. A job whose `if:` was false reports
# `skipping`, which GitHub itself does not hold against a merge; counting it as a failure refused
# every candidate in a repository with one conditional job, with no mode that could get past it.
D="$(world "$PLAN_FILES" "$APPROVED" '[{"name":"build","bucket":"pass"},{"name":"deploy-preview","bucket":"skipping"}]')"
check "skipped-check-does-not-block" "MERGED" "$(run "$D" 42 squash "$SHA")"
# ...but skipped is not passed: a head on which every check was skipped had no CI.
D="$(world "$PLAN_FILES" "$APPROVED" '[{"name":"build","bucket":"skipping"},{"name":"e2e","bucket":"skipping"}]')"
OUT="$(run "$D" 42 squash "$SHA")"
check  "all-skipped-refused"  "were skipped, so no CI ran" "$OUT"
absent "all-skipped-no-merge" "MERGED"                     "$OUT"
# The refusal names each check with its bucket, and offers a retry only when one is still running.
D="$(world "$PLAN_FILES" "$APPROVED" '[{"name":"build","bucket":"fail"},{"name":"e2e","bucket":"pending"},{"name":"lint","bucket":"pass"},{"name":"docs","bucket":"skipping"}]')"
OUT="$(run "$D" 42 squash "$SHA")"
check  "refusal-names-failed-check"   "build (fail)"                  "$OUT"
check  "refusal-names-pending-check"  "e2e (pending)"                 "$OUT"
check  "pending-offers-a-retry"       "when the pending ones finish"  "$OUT"
absent "passing-check-not-named"      "lint"                          "$OUT"
absent "skipped-check-not-named"      "docs ("                        "$OUT"
D="$(world "$PLAN_FILES" "$APPROVED" '[{"name":"build","bucket":"cancel"},{"name":"lint","bucket":"pass"}]')"
OUT="$(run "$D" 42 squash "$SHA")"
check  "cancelled-check-refused"      "build (cancel)"                "$OUT"
absent "no-retry-without-pending"     "when the pending ones finish"  "$OUT"
absent "cancelled-check-no-merge"     "MERGED"                        "$OUT"

# A branch that requires nothing does not report an empty list -- gh exits 1 and says so on stderr.
# Reading only the exit status called that "cannot read CI", sending the operator to hunt a failing
# check that does not exist.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none"
OUT="$(run "$D" 42 squash "$SHA")"
check  "no-required-checks-refused"  "absent CI is unproven CI" "$OUT"
absent "no-required-checks-no-merge" "MERGED"                        "$OUT"

# Current gh versions include "required" in the same diagnostic when --required is supplied.
# Keep both forms because the CLI has emitted both and the operator-facing distinction matters.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none-required"
OUT="$(run "$D" 42 squash "$SHA")"
check  "new-gh-no-required-checks-refused"  "absent CI is unproven CI" "$OUT"
absent "new-gh-no-required-checks-no-merge" "MERGED"                        "$OUT"

# And the empty-array shape too, in case a future gh ever produces it.
D="$(world "$PLAN_FILES" "$APPROVED" '[]')"
check "zero-required-checks-refused" "absent CI is unproven CI" "$(run "$D" 42 squash "$SHA")"

# --- the CI modes ---------------------------------------------------------------------------------
# `required` is not universal. A repository with no branch protection requires nothing, and one whose
# CI runs by hand has nothing on a given head. Refusing both outright is what sent operators to a raw
# `gh pr merge`, which is outside every check in this file -- so the modes exist. What none of them
# may do is turn a red or a pending check green, and that is what these cases pin.

# --ci any: the branch requires nothing, but checks ran on the head and passed.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none-required"
OUT="$(run_without_thread "$D" --ci any 42 squash "$SHA" review-default)"
check "ci-any-merges-on-reported-green" "MERGED" "$OUT"

# ...and a red reported check still refuses. `any` widens WHICH checks answer, not whether they may fail.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none-required"
printf '%s\n' '[{"name":"build","bucket":"fail"}]' > "$D/checks-any.json"
OUT="$(run_without_thread "$D" --ci any 42 squash "$SHA" review-default)"
check  "ci-any-red-refused"  "not passing" "$OUT"
absent "ci-any-red-no-merge" "MERGED"      "$OUT"

# ...and `any` with nothing reported at all is still absent CI, not a pass.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none-any"
OUT="$(run_without_thread "$D" --ci any 42 squash "$SHA" review-default)"
check  "ci-any-nothing-reported-refused" "absent CI is unproven CI" "$OUT"
absent "ci-any-nothing-reported-no-merge" "MERGED"                  "$OUT"

# --ci none:<reason>: the recorded waiver. Two conditions, not one -- nothing reported AND a written
# local result naming this exact commit in the pull-request body. Without the second, the waiver's
# precondition ("no checks reported") would be satisfied by the very policy it waives.
LOCAL_LINE="cc-tuner-local-ci: $SHA bun run check — 6299 pass 0 fail"
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI" "$SHA" "$LOCAL_LINE")"; : > "$D/checks-none-any"
OUT="$(run_without_thread "$D" --ci 'none:paid CI minutes, run by hand before release' 42 squash "$SHA" review-default)"
check "ci-none-merges-when-absent"   "MERGED"                     "$OUT"
check "ci-none-prints-the-waiver"    "paid CI minutes"            "$OUT"
check "ci-none-prints-the-local-run" "bun run check"              "$OUT"
check "ci-none-names-who-claimed-it" "agent-bot"                 "$OUT"

# ...and without that record the waiver is refused, however good the reason reads.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none-any"
OUT="$(run_without_thread "$D" --ci 'none:paid CI minutes' 42 squash "$SHA" review-default)"
check  "ci-none-needs-a-local-record" "has to be on the record" "$OUT"
absent "ci-none-no-record-no-merge"   "MERGED"                  "$OUT"

# A record for a different commit does not carry over to this one.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI" "$SHA" "cc-tuner-local-ci: $OTHER_SHA bun run check — green")"
: > "$D/checks-none-any"
OUT="$(run_without_thread "$D" --ci 'none:paid CI minutes' 42 squash "$SHA" review-default)"
check  "ci-none-stale-record-refused"  "has to be on the record" "$OUT"
absent "ci-none-stale-record-no-merge" "MERGED"                  "$OUT"

# An empty result is not a record: the marker with nothing after the SHA says nothing.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI" "$SHA" "cc-tuner-local-ci: $SHA")"
: > "$D/checks-none-any"
OUT="$(run_without_thread "$D" --ci 'none:paid CI minutes' 42 squash "$SHA" review-default)"
check "ci-none-empty-record-refused" "has to be on the record" "$OUT"

# The waiver's whole safety: it may not outrank CI that exists. A red check reported on the head
# refuses even under `none`, because absence is what a human can take responsibility for.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none-required"
printf '%s\n' '[{"name":"build","bucket":"fail"}]' > "$D/checks-any.json"
OUT="$(run_without_thread "$D" --ci 'none:we do not run CI' 42 squash "$SHA" review-default)"
check  "ci-none-refused-over-reported-checks" "never CI that ran" "$OUT"
absent "ci-none-reported-checks-no-merge"     "MERGED"            "$OUT"

# A pending check is CI that exists and has not answered yet, so the waiver is refused there too.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none-required"
printf '%s\n' '[{"name":"build","bucket":"pending"}]' > "$D/checks-any.json"
OUT="$(run_without_thread "$D" --ci 'none:we do not run CI' 42 squash "$SHA" review-default)"
check  "ci-none-refused-over-pending" "never CI that ran" "$OUT"
absent "ci-none-pending-no-merge"     "MERGED"            "$OUT"

# A waiver with no reason is not a waiver: the run log would record that CI was skipped and nothing
# about who accepted it.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check "ci-none-needs-a-reason" "needs a reason" "$(run_without_thread "$D" --ci none 42 squash "$SHA" review-default)"
check "ci-unknown-mode-refused" "unknown --ci mode" "$(run_without_thread "$D" --ci sometimes 42 squash "$SHA" review-default)"

# The default is unchanged when no mode is passed: required checks, nothing else.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none-required"
printf '%s\n' '[{"name":"build","bucket":"pass"}]' > "$D/checks-any.json"
OUT="$(run "$D" 42 squash "$SHA")"
check  "default-ignores-non-required-green" "absent CI is unproven CI" "$OUT"
absent "default-non-required-no-merge"      "MERGED"                   "$OUT"

# A flag written after the positionals is not a flag. Swallowing it as the review-thread name refuses
# for a reason that names the wrong problem.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check "flag-after-positionals-refused" "Flags go first" "$(run_without_thread "$D" 42 squash "$SHA" --ci any)"
check "flag-in-thread-position-refused" "flags go before" "$(run_without_thread "$D" 42 squash "$SHA" --ci)"
check "extra-argument-refused" "too many arguments" "$(run_without_thread "$D" 42 squash "$SHA" thread extra)"

# The last word on a commit belongs to the latest review, and only then is its grammar read. A
# revision that filtered by grammar first -- so a second marker kind could share this stream -- let an
# approval from five hours earlier merge over a later review saying "do not merge this".
DISSENT="$(review agent-bot "$SHA" 2026-01-01T05:00:00Z "Hold on — I found a regression in the retry path, do not merge this.")"
BOTH="$(printf '%s' "$APPROVED" | jq -c --argjson extra "$DISSENT" '. + $extra')"
D="$(world "$PLAN_FILES" "$BOTH" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "later-dissent-blocks"  "is not a verdict: Hold on" "$OUT"
absent "later-dissent-not-called-unreviewed" "has not been reviewed" "$OUT"
absent "later-dissent-offers-no-approve" "cc-tuner-verdict: APPROVE" "$OUT"
absent "later-dissent-no-merge" "MERGED"                              "$OUT"

# An empty review is not a dissent. GitHub creates one for every reply in a review thread, so
# answering a comment after publishing the verdict used to make the approval disappear.
EMPTY="$(review agent-bot "$SHA" 2026-01-01T05:00:00Z "")"
D="$(world "$PLAN_FILES" "$(printf '%s' "$APPROVED" | jq -c --argjson extra "$EMPTY" '. + $extra')" "$GREEN_CI")"
check "empty-review-does-not-hide-approval" "MERGED" "$(run "$D" 42 squash "$SHA")"
BLANK="$(review agent-bot "$SHA" 2026-01-01T05:00:00Z '  \n')"
D="$(world "$PLAN_FILES" "$(printf '%s' "$APPROVED" | jq -c --argjson extra "$BLANK" '. + $extra')" "$GREEN_CI")"
check "blank-review-does-not-hide-approval" "MERGED" "$(run "$D" 42 squash "$SHA")"

# A marker quoted inside prose does not open a record, for the same reason it does not open a review.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI" "$SHA" "I think cc-tuner-local-ci: $SHA bun test would be enough here")"
: > "$D/checks-none-any"
OUT="$(run_without_thread "$D" --ci 'none:no CI here' 42 squash "$SHA" review-default)"
check  "ci-none-quoted-marker-refused" "has to be on the record" "$OUT"
absent "ci-none-quoted-marker-no-merge" "MERGED"                 "$OUT"

# The reproduction of the original defect: a run with nothing recorded merged freely in 0.10.0.
D="$(world "$PLAN_FILES" '[]' '[]')"
check "nothing-recorded-refused" "rc=1" "$(run "$D" 42 squash "$SHA")"

# --- the caller's belief is checked against GitHub's -----------------------------------------------
# The SHA is an argument, so it can be wrong. If the branch moved since the caller read it, that is
# exactly the race --match-head-commit exists for, caught before the merge rather than by it.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI" "$OTHER_SHA")"
OUT="$(run "$D" 42 squash "$SHA")"
check "stale-sha-refused"  "the branch moved" "$OUT"
absent "stale-sha-no-merge" "MERGED"          "$OUT"

# --- outside a run, this is not our business: --unmanaged merges it --------------------------------
# There must always be a path for an ordinary pull request, and it has to be asked for by name: the
# inferred path ("no plan file, so merge unchecked") silently merged cc-tuner runs whose plan had
# moved, and was used in the field as a general merge button.
D="$(world "$NO_PLAN_FILES" '[]' '[]')"
OUT="$(run_without_thread "$D" --unmanaged 42 squash "$SHA")"
check "non-cc-tuner-pr-merges"   "MERGED pr merge 42 --repo github.com/example/origin --squash" "$OUT"
check "non-cc-tuner-says-so"     "merging 42 as --unmanaged"   "$OUT"
absent "non-cc-tuner-does-not-claim-merged" "merged as --unmanaged" "$OUT"
check "non-cc-tuner-rc0"         "rc=0"                        "$OUT"
# Still pinned. The head can move between reading the PR and merging it whether or not cc-tuner has
# an opinion about the contents, and an earlier revision dropped the pin here -- with a test that
# asserted its absence, pinning the flaw instead of the head.
check "non-cc-tuner-still-pinned" "--match-head-commit $SHA" "$OUT"

# --check-only has no answer for a pull request it checks nothing about, and must not look like a
# pass: Task 8 reads that output as evidence.
OUT="$(run_without_thread "$D" --check-only --unmanaged 42 squash "$SHA")"
check  "check-only-refuses-out-of-scope" "nothing to check" "$OUT"
check  "check-only-out-of-scope-rc1"     "rc=1"             "$OUT"
absent "check-only-out-of-scope-no-merge" "MERGED"          "$OUT"

# The marker grammar has one SHA definition. An abbreviated SHA is not attributed to this head and
# must not be misdiagnosed as a valid marker carrying a non-approval.
D="$(world "$PLAN_FILES" "$(review agent-bot "$SHA" 2026-01-01T00:00:00Z "cc-tuner-verdict: APPROVE abc1234")" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "abbreviated-sha-refused"          "is not a verdict: cc-tuner-verdict: APPROVE abc1234" "$OUT"
absent "abbreviated-sha-not-misdiagnosed" "is not an approval"                  "$OUT"

# `gh pr view --json files` is capped at 100. The checked path instead requires `--paginate` on the
# REST endpoint, so a plan at item 101 remains in scope.
D="$(world "$NO_PLAN_FILES" "$APPROVED" "$GREEN_CI")"
: > "$D/api-files"
i=0
while [ "$i" -lt 100 ]; do
  printf 'src/f%s.ts\n' "$i" >> "$D/api-files"
  i=$((i + 1))
done
printf 'docs/task-plans/2026-01-01-retry.md\n' >> "$D/api-files"
check "paginated-files-find-plan" "MERGED" "$(run "$D" 42 squash "$SHA")"

printf 'src/f0.ts\nsrc/f1.ts\n' > "$D/api-files"
check "paginated-files-find-no-plan" "carries no plan file and no review was named" "$(run_without_thread "$D" 42 squash "$SHA")"

# --- scope is the caller's statement ------------------------------------------------------------
ARCHIVED_FILES='[{"path":"docs/ARCHIVE/task-plans/2026-01-01-retry.md"},{"path":"src/retry.ts"}]'
# A run whose plan moved out of task-plans/ used to be merged unchecked. With no plan and no named
# review it is now refused, and the message names both ways forward.
D="$(world "$ARCHIVED_FILES" '[]' '[]')"
OUT="$(run_without_thread "$D" 42 squash "$SHA")"
check  "no-plan-no-intent-refused"      "carries no plan file and no review was named" "$OUT"
check  "no-plan-no-intent-names-the-checked-way-first" "or --review none:<reason>" "${OUT%%--unmanaged*}"
check  "no-plan-no-intent-says-what-unmanaged-skips" "--unmanaged skips them all"         "$OUT"
check  "no-plan-no-intent-rc1"          "rc=1"                                         "$OUT"
absent "no-plan-no-intent-no-merge"     "MERGED"                                       "$OUT"
# The review thread makes it a cc-tuner run: every check runs, and a missing approval refuses.
D="$(world "$ARCHIVED_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/codex-fail"
OUT="$(run "$D" 42 squash "$SHA")"
check  "thread-makes-no-plan-pr-in-scope" "did not approve this worktree candidate"   "$OUT"
absent "thread-scope-no-merge"            "MERGED"                                    "$OUT"
D="$(world "$ARCHIVED_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "thread-scoped-approved-merges"    "MERGED pr merge 42 --repo github.com/example/origin --squash --match-head-commit $SHA" "$OUT"
check  "thread-scoped-reaches-checker"    "check review-default" "$(cat "$D/codex-calls")"
# A person's request for changes stops the merge until that person, or a dismissal, lifts it.
stand() { jq -nc --argjson own "$APPROVED" --arg sha "$SHA" --args '$own + [$ARGS.positional | to_entries[] | (.value | split(":")) as [$who, $state]
  | {author:{login:$who}, authorAssociation:($ENV.ASSOC // "MEMBER"), state:$state, submittedAt:"2026-01-0\(.key + 2)T00:00:00Z", body:"", commit:{oid:$sha}}]' "$@"; }
for c in "colleague:CHANGES_REQUESTED" "colleague:APPROVED colleague:CHANGES_REQUESTED" "colleague:CHANGES_REQUESTED colleague:COMMENTED" "a:CHANGES_REQUESTED b:APPROVED" "agent-bot:CHANGES_REQUESTED"; do
  D="$(world "$PLAN_FILES" "$(stand $c)" "$GREEN_CI")"
  OUT="$(run "$D" 42 squash "$SHA")"
  check  "objection-stops [$c]"           "requested changes on 42"                      "$OUT"
  absent "objection-no-merge [$c]"        "MERGED"                                       "$OUT"
done
for c in "colleague:CHANGES_REQUESTED colleague:APPROVED" "colleague:CHANGES_REQUESTED colleague:DISMISSED" "colleague:COMMENTED"; do
  D="$(world "$PLAN_FILES" "$(stand $c)" "$GREEN_CI")"
  check  "no-standing-objection-merges [$c]" "MERGED"                                    "$(run "$D" 42 squash "$SHA")"
done
# Only people with a stake in the repository can hold a merge: on a public repository a stranger's
# "request changes" is not evidence, as a stranger's comment is not.
for assoc in NONE FIRST_TIME_CONTRIBUTOR CONTRIBUTOR; do
  D="$(ASSOC=$assoc world "$PLAN_FILES" "$(ASSOC=$assoc stand colleague:CHANGES_REQUESTED)" "$GREEN_CI")"
  check  "stranger-does-not-hold-the-merge [$assoc]" "MERGED" "$(run "$D" 42 squash "$SHA")"
done
for assoc in OWNER MEMBER COLLABORATOR; do
  D="$(world "$PLAN_FILES" "$(ASSOC=$assoc stand colleague:CHANGES_REQUESTED)" "$GREEN_CI")"
  check  "stakeholder-holds-the-merge [$assoc]" "requested changes on 42" "$(run "$D" 42 squash "$SHA")"
done
# --unmanaged cannot be used on a PR that says it is a run.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run_without_thread "$D" --unmanaged 42 squash "$SHA")"
check  "unmanaged-with-plan-refused"      "contradicts this call"                     "$OUT"
absent "unmanaged-with-plan-no-merge"     "MERGED"                                    "$OUT"
D="$(world "$NO_PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run_without_thread "$D" --unmanaged 42 squash "$SHA" review-default)"
check  "unmanaged-with-thread-refused"    "contradicts this call"                     "$OUT"

# --- --review none: Codex is optional, the rest still decides -----------------------------------
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run_without_thread "$D" --review 'none:owner reviewed by hand' 42 squash "$SHA")"
check  "review-none-merges"               "MERGED pr merge 42 --repo github.com/example/origin --squash --match-head-commit $SHA" "$OUT"
check  "review-none-prints-reason"        "owner reviewed by hand"                    "$OUT"
[ ! -f "$D/codex-calls" ] && pass "review-none-skips-codex" || fail "review-none-skips-codex (codex was called)"
D="$(world "$NO_PLAN_FILES" '[]' "$GREEN_CI")"
OUT="$(run_without_thread "$D" --review 'none:owner reviewed by hand' 42 squash "$SHA")"
check  "review-none-still-needs-verdict"  "no cc-tuner verdict"                       "$OUT"
check "review-none-needs-a-reason"  "needs a reason"     "$(run_without_thread "$D" --review none 42 squash "$SHA")"
check "review-unknown-mode-refused" "unknown --review mode" "$(run_without_thread "$D" --review maybe 42 squash "$SHA")"

# --- a spec that asks for Codex is not waived by the caller's own approval -----------------------
# The spec is the one this branch's plan in the PR names, read from the candidate.
spec_world() { # spec_world <branch in the plan, or empty for no plan> <spec text>: sets CAND and D, with the caller's own APPROVE
  CAND="$(
    cd "$FIX_REPO"
    git checkout -q --detach "$SHA"
    mkdir -p docs/ARCHIVE/PLANS docs/task-plans
    [ -z "$1" ] || printf '# Retry — plan\n\n**Spec:** ./docs/ARCHIVE/PLANS/retry.md\n**Branch:** %s\n' "$1" > docs/task-plans/2026-01-01-retry.md
    [ -z "$2" ] || printf "$2" > docs/ARCHIVE/PLANS/retry.md
    git add docs; git commit -qm "spec"
    git rev-parse HEAD
    git checkout -q main
  )"
  D="$(EXTRA_COMMENTS="${ACCEPT:+$(jq -nc --arg b "cc-tuner-accepted: $CAND $ACCEPT" '[{author:{login:"agent-bot"}, createdAt:"2026-01-05T00:00:00Z", body:$b}]')}" \
    world "${FILES_IN_PR:-$PLAN_FILES}" "$(review agent-bot "$CAND" 2026-01-02T00:00:00Z "cc-tuner-verdict: APPROVE $CAND")" "$GREEN_CI" "$CAND")"
}
own() { run_without_thread "$D" --review 'none:x' 42 squash "$CAND"; }
CODEX_SPEC='# Retry\n\nreview: none:prose\n\n## Run config\nbranch: task\nreview: codex — reviews this repository\n\n## Later\nreview: none:x\n'
spec_world task "$CODEX_SPEC"
OUT="$(own)"
check  "codex-spec-refuses-own-approval"  "docs/ARCHIVE/PLANS/retry.md says review: codex" "$OUT"
check  "codex-spec-names-the-record"      "cc-tuner-accepted: $CAND"  "$OUT"
absent "codex-spec-no-merge"              "MERGED"                    "$OUT"
check  "codex-spec-with-codex-merges"     "MERGED" "$(run "$D" 42 squash "$CAND")"
spec_world task "$(printf '%s' "$CODEX_SPEC" | sed 's/\\n/\\r\\n/g')"
absent "codex-spec-crlf-no-merge"         "MERGED" "$(own)"
ACCEPT='owner: merge without Codex' spec_world task "$CODEX_SPEC"
check  "codex-spec-user-decision-merges"  "MERGED" "$(own)"
spec_world other "$CODEX_SPEC"
check  "another-branch-plan-ignored"      "MERGED" "$(own)"
spec_world '' "$CODEX_SPEC"
check  "spec-without-a-plan-in-the-pr"    "MERGED" "$(own)"
FILES_IN_PR="$NO_PLAN_FILES" spec_world task '## Run config\nreview:codex\n'
check  "plan-beyond-the-api-file-list"    "says review: codex" "$(own)"
spec_world task '# Retry\n\n## Run config\nreview: none:codex-not-installed\n\n## Run config\nreview: codex\n'
check  "none-spec-own-approval-merges"    "MERGED" "$(own)"
spec_world task ''
OUT="$(own)"
check  "missing-spec-is-named"            "which is not in candidate"  "$OUT"
absent "missing-spec-no-merge"            "MERGED"                     "$OUT"

# --- the verdict may be a PR comment ------------------------------------------------------------
# In the field the verdict was posted with `gh pr comment` and the gate could not see it.
COMMENT_APPROVE="$(jq -nc --arg b "cc-tuner-verdict: APPROVE $SHA" '[{author:{login:"agent-bot"}, createdAt:"2026-01-02T00:00:00Z", body:$b}]')"
D="$(EXTRA_COMMENTS="$COMMENT_APPROVE" world "$PLAN_FILES" '[]' "$GREEN_CI")"
check "comment-verdict-merges" "MERGED" "$(run "$D" 42 squash "$SHA")"
OTHER_AUTHOR="$(jq -nc --arg b "cc-tuner-verdict: APPROVE $SHA" '[{author:{login:"someone-else"}, createdAt:"2026-01-02T00:00:00Z", body:$b}]')"
D="$(EXTRA_COMMENTS="$OTHER_AUTHOR" world "$PLAN_FILES" '[]' "$GREEN_CI")"
check "comment-verdict-wrong-author-refused" "no cc-tuner verdict" "$(run "$D" 42 squash "$SHA")"
# A later dissenting review at the head still nulls an earlier comment approval.
DISSENT="$(review agent-bot "$SHA" 2026-01-03T00:00:00Z "hold on, found a regression")"
D="$(EXTRA_COMMENTS="$COMMENT_APPROVE" world "$PLAN_FILES" "$DISSENT" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "dissent-after-comment-refused" "rc=1"   "$OUT"
absent "dissent-after-comment-no-merge" "MERGED" "$OUT"
# A later REQUEST_CHANGES comment wins over an earlier approving review.
LATER_RC="$(jq -nc --arg b "cc-tuner-verdict: REQUEST_CHANGES $SHA" '[{author:{login:"agent-bot"}, createdAt:"2026-01-05T00:00:00Z", body:$b}]')"
D="$(EXTRA_COMMENTS="$LATER_RC" world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check "later-comment-request-changes-refused" "is not an approval" "$(run "$D" 42 squash "$SHA")"

# --- a pull request that is not in the delivery repository ---------------------------------------
# The repository is the one the selected remote pushes to. A pull request opened from a fork lives in
# the base repository, so the refusal names where it looked instead of only "cannot resolve".
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; rm -f "$D/pr.json"
OUT="$(run "$D" --check-only 42 squash "$SHA")"
check  "missing-pr-names-the-repository" "cannot resolve pull request '42' in " "$OUT"
check  "missing-pr-names-the-remote"     "pushes to"                            "$OUT"
check  "missing-pr-explains-a-fork"      "lives in the base repository"         "$OUT"
check  "missing-pr-rc1"                  "rc=1"                                 "$OUT"

# --- a draft is not ready, and a preflight must not say it is -----------------------------------
D="$(DRAFT=true world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" --check-only 42 squash "$SHA")"
check  "draft-refused-in-preflight"  "is a draft"          "$OUT"
check  "draft-names-gh-pr-ready"     "pr ready 42"         "$OUT"
absent "draft-no-would-merge"        "would merge"         "$OUT"
absent "draft-no-merge"              "MERGED"  "$(run "$D" 42 squash "$SHA")"

# --- a user's decision after the review cap is its own record ---------------------------------
RC_VERDICT="$(review agent-bot "$SHA" 2026-01-04T00:00:00Z "cc-tuner-verdict: REQUEST_CHANGES $SHA")"
ACCEPT="$(jq -nc --arg b "cc-tuner-accepted: $SHA owner accepted after 5 rounds: deferred finding F3" '[{author:{login:"agent-bot"}, createdAt:"2026-01-05T00:00:00Z", body:$b}]')"
D="$(EXTRA_COMMENTS="$ACCEPT" world "$PLAN_FILES" "$RC_VERDICT" "$GREEN_CI")"
OUT="$(run_without_thread "$D" --review 'none:owner accepted after 5 rounds' 42 squash "$SHA")"
check  "accepted-decision-merges"    "MERGED pr merge 42 --repo github.com/example/origin --squash --match-head-commit $SHA" "$OUT"
check  "accepted-decision-printed"   "deferred finding F3"                                  "$OUT"
D="$(world "$PLAN_FILES" "$RC_VERDICT" "$GREEN_CI")"
OUT="$(run_without_thread "$D" --review 'none:owner accepted after 5 rounds' 42 squash "$SHA")"
check  "no-decision-still-refused"   "is not an approval"                                   "$OUT"
check  "refusal-names-the-decision-record" "cc-tuner-accepted:"                             "$OUT"
ACCEPT_OTHER="$(jq -nc --arg b "cc-tuner-accepted: $BASE_SHA owner accepted" '[{author:{login:"agent-bot"}, createdAt:"2026-01-05T00:00:00Z", body:$b}]')"
D="$(EXTRA_COMMENTS="$ACCEPT_OTHER" world "$PLAN_FILES" "$RC_VERDICT" "$GREEN_CI")"
check  "decision-for-other-sha-refused" "is not an approval" "$(run_without_thread "$D" --review 'none:x' 42 squash "$SHA")"
# A decision, a verification or a local-CI record counts only from the authenticated account: on a
# public repository anyone can comment.
OUTSIDER_ACCEPT="$(jq -nc --arg b "cc-tuner-accepted: $SHA owner: accepted" '[{author:{login:"untrusted-outsider"}, createdAt:"2026-01-05T00:00:00Z", body:$b}]')"
D="$(EXTRA_COMMENTS="$OUTSIDER_ACCEPT" world "$PLAN_FILES" "$RC_VERDICT" "$GREEN_CI")"
OUT="$(run_without_thread "$D" --check-only --review 'none:x' 42 squash "$SHA")"
check  "outsider-decision-refused"     "is not an approval" "$OUT"
absent "outsider-decision-no-would-merge" "would merge"     "$OUT"
# An earlier decision does not survive a later REQUEST_CHANGES on the same head.
EARLY_ACCEPT="$(jq -nc --arg b "cc-tuner-accepted: $SHA owner accepted" '[{author:{login:"agent-bot"}, createdAt:"2026-01-02T00:00:00Z", body:$b}]')"
LATE_RC="$(review agent-bot "$SHA" 2026-01-03T00:00:00Z "cc-tuner-verdict: REQUEST_CHANGES $SHA")"
D="$(EXTRA_COMMENTS="$EARLY_ACCEPT" world "$PLAN_FILES" "$LATE_RC" "$GREEN_CI")"
OUT="$(run_without_thread "$D" --review 'none:x' 42 squash "$SHA")"
check  "later-rejection-beats-earlier-decision" "is not an approval" "$OUT"
absent "later-rejection-no-merge"               "MERGED"             "$OUT"
OUTSIDER_VERIFY="$(jq -nc --arg b "cc-tuner-verified: $SHA" '[{author:{login:"untrusted-outsider"}, createdAt:"2026-01-01T00:00:00Z", body:$b}]')"
D="$(NO_VERIFY=1 EXTRA_COMMENTS="$OUTSIDER_VERIFY" world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check  "outsider-verify-record-refused" "no verify record" "$(run "$D" 42 squash "$SHA")"
OUTSIDER_LOCAL="$(jq -nc --arg b "cc-tuner-local-ci: $SHA bun run check — green" '[{author:{login:"untrusted-outsider"}, createdAt:"2026-01-01T00:00:00Z", body:$b}]')"
D="$(EXTRA_COMMENTS="$OUTSIDER_LOCAL" world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/checks-none-any"
check  "outsider-local-ci-refused" "has to be on the record" "$(run_without_thread "$D" --ci 'none:no CI here' 42 squash "$SHA" review-default)"
# Under codex a decision record does not stand in for the companion's approval.
D="$(EXTRA_COMMENTS="$ACCEPT" world "$PLAN_FILES" "$RC_VERDICT" "$GREEN_CI")"; : > "$D/codex-fail"
OUT="$(run "$D" 42 squash "$SHA")"
check  "decision-ignored-under-codex" "did not approve this worktree candidate"             "$OUT"
absent "decision-under-codex-no-merge" "MERGED"                                             "$OUT"

# --- verify must have run on a commit the head contains ---------------------------------
D="$(NO_VERIFY=1 world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "missing-verify-record-refused"  "no verify record"                    "$OUT"
absent "missing-verify-record-no-merge" "MERGED"                                      "$OUT"
D="$(VERIFIED="$ADVANCED" world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check  "foreign-verify-record-refused"  "does not contain"          "$(run "$D" 42 squash "$SHA")"
# Verification of an ancestor still counts: a review-fix commit does not force a new run.
D="$(VERIFIED="$BASE_SHA" world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check  "ancestor-verify-record-merges"  "MERGED"                    "$(run "$D" 42 squash "$SHA")"
# A marker with nothing under it was how a record got posted without verify running: the
# first line alone, or lines that name no instrument, are refused. The record that merges is the
# default world's, so these refusals are attributable to the record's body and nothing else.
D="$(VERIFY_LINES='' world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "marker-only-verify-record-refused"  "has no criterion lines"   "$OUT"
check  "marker-only-names-the-tags"         "[browser], [api], [test] or [cli]" "$OUT"
absent "marker-only-verify-record-no-merge" "MERGED"                   "$OUT"
D="$(VERIFY_LINES='  works as expected' world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" --check-only 42 squash "$SHA")"
check  "untagged-verify-lines-refused"      "has no criterion lines"   "$OUT"
absent "untagged-verify-lines-no-would-merge" "would merge"            "$OUT"
# NOT PROVED does not block (run decides what it means), but the merge says it out loud, in a real
# merge and in --check-only alike.
UNPROVED="  dark theme keeps contrast  —  NOT PROVED: no browser tooling here; needs chrome-devtools MCP
  retry stops after the budget  —  [test] bun test retry  →  3 attempts, then BudgetError"
D="$(VERIFY_LINES="$UNPROVED" world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "not-proved-line-printed"  "verify did not prove: dark theme keeps contrast  —  NOT PROVED: no browser tooling" "$OUT"
check  "not-proved-still-merges"  "MERGED"                                                   "$OUT"
absent "proved-line-not-reported-as-unproved" "did not prove: retry"                        "$OUT"
D="$(VERIFY_LINES="$UNPROVED" world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check  "not-proved-printed-on-check-only" "did not prove: dark theme" "$(run "$D" --check-only 42 squash "$SHA")"
D="$(VERIFY_LINES='  every tag  —  [browser] opened /settings  →  toggle flips' world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check  "browser-tagged-record-merges" "MERGED" "$(run "$D" 42 squash "$SHA")"

# --- a scope it cannot establish is not a scope out of ------------------------------------------
# An API failure is not evidence that the PR is out of scope. Earlier code folded unknown into no
# and merged with no review or CI.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; : > "$D/api-fail"
OUT="$(run "$D" 42 squash "$SHA")"
check  "unknown-scope-refused"  "refusing rather than guessing" "$OUT"
check  "unknown-scope-rc1"      "rc=1"                          "$OUT"
absent "unknown-scope-no-merge" "MERGED"                        "$OUT"

# --- latest verdict per author, and forgery -------------------------------------------------------
SUPERSEDED="[$(review agent-bot "$SHA" 2026-01-01T00:00:00Z "cc-tuner-verdict: APPROVE $SHA" | tr -d '[]'),
$(review agent-bot "$SHA" 2026-02-02T00:00:00Z "cc-tuner-verdict: REQUEST_CHANGES $SHA" | tr -d '[]')]"
D="$(world "$PLAN_FILES" "$SUPERSEDED" "$GREEN_CI")"
check "superseded-approval-refused" "is not an approval" "$(run "$D" 42 squash "$SHA")"

D="$(world "$PLAN_FILES" "$(review someone-else "$SHA" 2026-01-01T00:00:00Z "cc-tuner-verdict: APPROVE $SHA")" "$GREEN_CI")"
check "wrong-author-refused" "rc=1" "$(run "$D" 42 squash "$SHA")"

D="$(world "$PLAN_FILES" "$(review agent-bot "$SHA" 2026-01-01T00:00:00Z "I think cc-tuner-verdict: APPROVE $SHA is fine")" "$GREEN_CI")"
check "marker-inside-prose-refused" "rc=1" "$(run "$D" 42 squash "$SHA")"

# --- a verdict that also explains itself ----------------------------------------------------------
# The grammar was applied to the whole body until a live PR ran into it: `/run` posts the marker and
# then says why, and 1400 characters of reasoning made the verdict unreadable. Safe -- unreadable
# reads as absent, which refuses -- and total, because the positive path could never complete. Both
# halves were correct alone, which is why only a real reviewer surfaced it.
EXPLAINED="cc-tuner-verdict: APPROVE $SHA\n\nRequired review returned APPROVE on this exact SHA. Gate state: APPROVED."
D="$(world "$PLAN_FILES" "$(review agent-bot "$SHA" 2026-01-01T00:00:00Z "$EXPLAINED")" "$GREEN_CI")"
check "explained-approval-merges" "MERGED" "$(run "$D" 42 squash "$SHA")"

EXPLAINED_RC="cc-tuner-verdict: REQUEST_CHANGES $SHA\n\nTwo findings, both on the exact SHA."
D="$(world "$PLAN_FILES" "$(review agent-bot "$SHA" 2026-01-01T00:00:00Z "$EXPLAINED_RC")" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "explained-rejection-is-read" "is not an approval" "$OUT"
absent "explained-rejection-no-merge" "MERGED"            "$OUT"

# First line, not anywhere in the body. A marker buried under prose is the forgery the grammar
# refuses, and "read the first line" must not quietly become "search the whole thing".
BURIED="Looks good to me.\n\ncc-tuner-verdict: APPROVE $SHA"
D="$(world "$PLAN_FILES" "$(review agent-bot "$SHA" 2026-01-01T00:00:00Z "$BURIED")" "$GREEN_CI")"
OUT="$(run "$D" 42 squash "$SHA")"
check  "buried-marker-refused"  "rc=1"   "$OUT"
absent "buried-marker-no-merge" "MERGED" "$OUT"

# Trailing whitespace and a CR are the reviewer's client, not the reviewer's intent.
D="$(world "$PLAN_FILES" "$(review agent-bot "$SHA" 2026-01-01T00:00:00Z "cc-tuner-verdict: APPROVE $SHA  \r\nwhy: it is correct")" "$GREEN_CI")"
check "trailing-whitespace-tolerated" "MERGED" "$(run "$D" 42 squash "$SHA")"

# --- arguments ------------------------------------------------------------------------------------
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
check "missing-arguments-refused" "usage:"        "$(run "$D" 42 squash)"
check "bad-strategy-refused"      "strategy must" "$(run "$D" 42 fast-forward "$SHA")"
check "merge-strategy-accepted"   "rc=0"          "$(run "$D" 42 merge "$SHA")"
# rebase was accepted for one revision, offering a strategy no spec is allowed to declare.
check "rebase-refused"            "strategy must" "$(run "$D" 42 rebase "$SHA")"

# --check-only proves the candidate would be accepted without merging it. The eval has to observe the
# positive path, and a check that can only be run by merging is one nobody will run twice.
OUT="$(run "$D" --check-only 42 squash "$SHA")"
check  "check-only-reports-pass" "CI (--ci required) and head all check out" "$OUT"
check  "check-only-rc0"          "rc=0"                                        "$OUT"
absent "check-only-does-not-merge" "MERGED"                                    "$OUT"

D="$(world "$PLAN_FILES" '[]' "$GREEN_CI")"
OUT="$(run "$D" --check-only 42 squash "$SHA")"
check  "check-only-still-refuses" "rc=1"   "$OUT"
absent "check-only-refusal-no-merge" "MERGED" "$OUT"

# --- facts it cannot establish are not facts ------------------------------------------------------
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; rm -f "$D/pr.json"
check "unresolvable-pr-refused" "cannot resolve" "$(run "$D" 42 squash "$SHA")"
# gh's own reason travels with the refusal: an old gh that does not know a field is not a fork.
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; printf 'Unknown JSON field: "mergeStateStatus"\n' > "$D/pr-err"
# gh puts the reason on the first line and lists the available fields after it.
printf 'Unknown JSON field: "mergeStateStatus"\nAvailable fields:\n  url\n' > "$D/pr-err"
OUT="$(run "$D" 42 squash "$SHA")"
check  "unresolvable-pr-carries-gh-error" 'gh said: Unknown JSON field: "mergeStateStatus")' "$OUT"
absent "unresolvable-pr-drops-the-field-list" '  url' "$OUT"

D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; rm -f "$D/api-files"
check "unreadable-file-list-refused" "refusing rather than guessing" "$(run "$D" 42 squash "$SHA")"

D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; rm -f "$D/user"
check "unknown-identity-refused" "rc=1" "$(run "$D" 42 squash "$SHA")"

# Every forge call that fails says why.
for failed in "user-err:cannot identify the authenticated GitHub account" "api-fail:cannot read the file list" \
  "checks-err:cannot read required CI checks" "reread-err:cannot re-read pull request"; do
  D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"; printf 'HTTP 403: rate limit exceeded\nmore\n' > "$D/${failed%%:*}"
  OUT="$(run "$D" 42 squash "$SHA")"
  check  "${failed%%:*}-is-refused"      "${failed#*:}"                          "$OUT"
  check  "${failed%%:*}-carries-gh-error" "(gh said: HTTP 403: rate limit exceeded)" "$OUT"
  absent "${failed%%:*}-no-merge"        "MERGED"                                "$OUT"
done

# A finished pull request is named as one, before the target or the records are judged.
for state in MERGED CLOSED; do
  D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
  jq -c --arg s "$state" '.state = $s' "$D/pr.json" > "$D/pr.state" && mv "$D/pr.state" "$D/pr.json"
  for mode in "" --check-only; do
    OUT="$(run "$D" $mode 42 squash "$SHA")"
    check  "$state-is-named [$mode]" "42 is already $(printf '%s' "$state" | tr 'A-Z' 'a-z')" "$OUT"
    check  "$state-rc1 [$mode]"      "rc=1"        "$OUT"
    absent "$state-no-merge [$mode]" "MERGED pr merge" "$OUT"
    absent "$state-no-would-merge [$mode]" "would merge" "$OUT"
  done
done

# Decisions from both trusted sources can change during checks and mergeability polling.
for mode in "" --check-only; do
  for stream in reviews comments; do
    D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
    jq '.mergeStateStatus = "UNKNOWN"' "$D/pr.json" > "$D/pr.json.2"
    jq --arg stream "$stream" --arg sha "$SHA" '
      .[$stream] += [{author:{login:"agent-bot"},commit:{oid:$sha},state:"COMMENTED",
        submittedAt:"2026-02-01T00:00:00Z",createdAt:"2026-02-01T00:00:00Z",
        body:("cc-tuner-verdict: REQUEST_CHANGES " + $sha)}]' "$D/pr.json" > "$D/pr.json.3"
    OUT="$(run "$D" $mode 42 squash "$SHA")"
    check "late-verdict [$stream $mode]" "is not an approval" "$OUT"
    absent "late-verdict-no-merge [$stream $mode]" "MERGED" "$OUT"
    absent "late-verdict-no-preflight [$stream $mode]" "would merge" "$OUT"
  done
  for change in '.state="CLOSED"' 'del(.state)' '.mergeStateStatus="DIRTY"' 'del(.mergeStateStatus)'; do
    D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
    jq "$change" "$D/pr.json" > "$D/pr.json.2"
    OUT="$(run "$D" $mode 42 squash "$SHA")"
    check "unready-refused [$change $mode]" "rc=1" "$OUT"
    absent "unready-no-merge [$change $mode]" "MERGED" "$OUT"
    absent "unready-no-preflight [$change $mode]" "would merge" "$OUT"
  done
done

# The head moves, or a person asks for changes, while the checks run: the read before the merge sees it.
for mode in "" --check-only; do
  D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
  jq -c '.baseRefName = "advanced"' "$D/pr.json" > "$D/pr.json.2"
  OUT="$(run "$D" $mode 42 squash "$SHA")"
  check "retarget-refused [$mode]" "PR target changed" "$OUT"
  absent "retarget-no-merge [$mode]" "MERGED" "$OUT"
  absent "retarget-no-would-merge [$mode]" "would merge" "$OUT"
  D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
  jq -c --arg h "$OTHER_SHA" '.headRefOid = $h' "$D/pr.json" > "$D/pr.json.2"
  OUT="$(run "$D" $mode 42 squash "$SHA")"
  check  "head-moved-during-check-refused [$mode]" "head $SHA -> $OTHER_SHA" "$OUT"
  absent "head-moved-during-check-no-merge [$mode]" "MERGED" "$OUT"
  absent "head-moved-during-check-no-would-merge [$mode]" "would merge" "$OUT"
  D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
  jq -c '.reviews += [{author:{login:"colleague"}, authorAssociation:"MEMBER", state:"CHANGES_REQUESTED", submittedAt:"2026-03-03T00:00:00Z", body:"wait"}]' "$D/pr.json" > "$D/pr.json.2"
  OUT="$(run "$D" $mode 42 squash "$SHA")"
  check  "late-change-request-refused [$mode]" "colleague requested changes" "$OUT"
  absent "late-change-request-no-merge [$mode]" "MERGED" "$OUT"
  absent "late-change-request-no-would-merge [$mode]" "would merge" "$OUT"
done

# --- the candidate or the target is not in this clone ----------------------------------------------
# Without the candidate's commit the ancestry test fails, and it used to report "the target advanced".
ELSEWHERE="$(flow_repo)"
git -C "$ELSEWHERE" remote add origin https://github.com/example/origin.git
D="$(world "$PLAN_FILES" "$APPROVED" "$GREEN_CI")"
OUT="$(cd "$ELSEWHERE" && CC_TUNER_GH="$D/gh" CC_TUNER_PLUGIN_LIST_CMD="cat $D/plugins.json" bash "$MERGE" 42 squash "$SHA" review-default 2>&1; printf 'rc=%s\n' "$?")"
check  "missing-candidate-named"          "is not in this clone"  "$OUT"
check  "missing-candidate-names-a-fetch"  "pull/42/head"          "$OUT"
absent "missing-candidate-not-target"     "the target advanced"   "$OUT"
absent "missing-candidate-no-merge"       "MERGED"                "$OUT"

# The target tip is read from the remote host.sh names, which is not always called origin.
UPSTREAM="$(flow_repo)"
CLONE="$(flow_workdir)/clone"
git clone -q "file://$UPSTREAM" "$CLONE"
(
  cd "$CLONE" || exit 1
  git remote rename origin upstream
  git remote set-url upstream https://github.com/example/upstream.git
  git config user.email flow@example.invalid; git config user.name 'Flow Harness'
  git checkout -q -b task
  printf 'candidate\n' > cand.txt; git add cand.txt; git commit -qm candidate
)
( cd "$UPSTREAM" && printf 'moved\n' > moved.txt && git add moved.txt && git commit -qm 'target moved' )
C_SHA="$(git -C "$CLONE" rev-parse task)"
D="$(world "$PLAN_FILES" "$(review agent-bot "$C_SHA" 2026-01-01T00:00:00Z "cc-tuner-verdict: APPROVE $C_SHA")" "$GREEN_CI" "$C_SHA")"
# The shim above redirects the fixture URL of the named remote to the local upstream for git's ls-remote
# alone, so the test exercises that remote without contacting any forge.
OUT="$(cd "$CLONE" && UPSTREAM="$UPSTREAM" CC_TUNER_GH="$D/gh" CC_TUNER_PLUGIN_LIST_CMD="cat $D/plugins.json" bash "$MERGE" 42 squash "$C_SHA" review-default 2>&1; printf 'rc=%s\n' "$?")"
check  "target-fetched-from-named-remote" "does not include it"                    "$OUT"
absent "named-remote-not-unfetchable"     "cannot fetch"                           "$OUT"

# The exec of the real merge replaces the shell, so nothing may be left for an EXIT trap to remove.
absent "no-temp-file-left-behind" "cc-tuner-gh" "$(ls "$TMPDIR")"

exit $fails
