#!/usr/bin/env bash
# The checked merge for a cc-tuner run.
#
#   merge.sh [--check-only] [--ci required|any|none:<reason>] [--review codex|none:<reason>]
#            [--unmanaged] <pr> <squash|merge> <sha> [review-thread]
#
# Every input is an argument and every fact is re-read from GitHub, git and cc-codex-triage here;
# nothing is accepted because the caller repeats it. Raw `gh pr merge`, the web button and the API
# are outside this boundary by design: this script checks one merge, it does not police Bash.
#
# bash 3.2 compatible: macOS ships 3.2.57.
set -u

GH="${CC_TUNER_GH:-gh}"

die() { printf 'cc-tuner merge: %s\n' "$1" >&2; exit 1; }

CHECK_ONLY=""
UNMANAGED=""
CI_MODE=required
CI_REASON=""
REVIEW_MODE=codex
REVIEW_REASON=""
REVIEW_GIVEN=""
while :; do
  case "${1:-}" in
    --check-only) CHECK_ONLY=1; shift ;;
    --unmanaged)  UNMANAGED=1; shift ;;
    --ci)
      [ -n "${2:-}" ] || die "--ci needs a mode: required, any, or none:<reason>"
      case "$2" in
        required|any) CI_MODE="$2" ;;
        none:?*)      CI_MODE=none; CI_REASON="${2#none:}" ;;
        none|none:)   die "--ci none needs a reason: --ci 'none:<why this repository runs no CI>'" ;;
        *)            die "unknown --ci mode '$2' (expected required, any, or none:<reason>)" ;;
      esac
      shift 2 ;;
    --review)
      [ -n "${2:-}" ] || die "--review needs a mode: codex or none:<reason>"
      case "$2" in
        codex)      REVIEW_MODE=codex ;;
        none:?*)    REVIEW_MODE=none; REVIEW_REASON="${2#none:}" ;;
        none|none:) die "--review none needs a reason: --review 'none:<reason>'" ;;
        *)          die "unknown --review mode '$2' (expected codex or none:<reason>)" ;;
      esac
      REVIEW_GIVEN=1
      shift 2 ;;
    *) break ;;
  esac
done

PR="${1:-}"; STRATEGY="${2:-}"; SHA="${3:-}"; REVIEW_THREAD="${4:-}"
[ -n "$PR" ] && [ -n "$STRATEGY" ] && [ -n "$SHA" ] \
  || die "usage: merge.sh [--check-only] [--ci <mode>] [--review <mode>] [--unmanaged] <pr> <squash|merge> <candidate-sha> [review-thread]"
[ "$#" -le 4 ] || die "too many arguments: '$5' came after the positional ones. Flags go first: merge.sh [flags] <pr> <strategy> <sha> [thread]"
case "$REVIEW_THREAD" in --*) die "'$REVIEW_THREAD' looks like a flag, but it is in the review-thread position — flags go before <pr>" ;; esac
case "$STRATEGY" in squash|merge) ;; *) die "strategy must be squash or merge" ;; esac
command -v jq >/dev/null 2>&1 || die "jq is required to check the candidate"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)" || die "cannot resolve the plugin scripts directory"
MERGE_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || die "not inside a Git repository"
DESTINATION="$(bash "$SCRIPT_DIR/setup/host.sh" --delivery "$MERGE_ROOT")" ||
  die "cannot resolve the delivery repository"
TAB="$(printf '\t')"
case "${DESTINATION%%$TAB*}" in
  github) ;;
  ambiguous) die "select the delivery remote with CC_TUNER_REMOTE" ;;
  *) die "the selected delivery remote must name a GitHub repository" ;;
esac
DESTINATION="${DESTINATION#*$TAB}"; DESTINATION="${DESTINATION#*$TAB}"
REMOTE="${DESTINATION%%$TAB*}"; DESTINATION="${DESTINATION#*$TAB}"
FORGE_HOST="${DESTINATION%%$TAB*}"; PROJECT="${DESTINATION#*$TAB}"
REPOSITORY="$FORGE_HOST/$PROJECT"

# A URL can override gh's --repo, so accept it only for the selected repository and pass its number.
case "$PR" in
  https://*|http://*)
    locator="${PR#*://}"; url_repo="${locator%/pull/*}"
    if [ "$url_repo" = "$locator" ] ||
      [ "$(printf '%s' "$url_repo" | tr 'A-Z' 'a-z')" != "$(printf '%s' "$REPOSITORY" | tr 'A-Z' 'a-z')" ]; then
      die "pull request URL '$PR' does not name the selected repository $REPOSITORY"
    fi
    PR="${locator##*/pull/}"; PR="${PR%/}"
    ;;
esac
case "$PR" in ''|*[!0-9]*) die "pass a pull request number or URL for $REPOSITORY" ;; esac

GH_ERR="$(mktemp "${TMPDIR:-/tmp}/cc-tuner-gh.XXXXXX")" || die "cannot create a temporary file"
trap 'rm -f "$GH_ERR"' EXIT
gh_said() { printf '(gh said: %s)' "$(grep -m1 . "$GH_ERR" | cut -c1-200)"; }

# A pull request opened from a fork lives in the base repository, not in the one this remote pushes to.
PRJSON="$("$GH" pr view "$PR" --repo "$REPOSITORY" --json state,headRefOid,headRefName,baseRefName,isDraft,reviews,comments 2>"$GH_ERR")" \
  || die "cannot resolve pull request '$PR' in $REPOSITORY, the repository remote '$REMOTE' pushes to $(gh_said). A pull request opened from a fork lives in the base repository, which this script does not deliver to"

case "$(printf '%s' "$PRJSON" | jq -r '.state // ""')" in
  MERGED) die "$PR is already merged: nothing to merge. Do not integrate or review again; finish delivery from the merged state" ;;
  CLOSED) die "$PR is already closed without a merge. Ask the user before reopening it" ;;
  OPEN) ;;
  *) die "cannot confirm that $PR is open" ;;
esac

HEAD_SHA="$(printf '%s' "$PRJSON" | jq -r '.headRefOid // empty')"
[ -n "$HEAD_SHA" ] || die "pull request $PR reports no head commit"
[ "$HEAD_SHA" = "$SHA" ] \
  || die "the head of $PR is $HEAD_SHA, not the $SHA you asked to merge — the branch moved"

# GitHub refuses to merge a draft, so neither a merge nor a preflight may report one as ready.
[ "$(printf '%s' "$PRJSON" | jq -r '.isDraft // false')" != true ] \
  || die "$PR is a draft, which GitHub will not merge. When the candidate is ready: $GH pr ready $PR --repo $REPOSITORY, let CI run on the ready PR, then re-run this command"

BASE_REF="$(printf '%s' "$PRJSON" | jq -r '.baseRefName // empty')"
[ -n "$BASE_REF" ] || die "pull request $PR reports no target branch"

# `gh pr view --json files` stops at 100 files; the paginated REST list does not.
PLAN_PATTERN="$(bash "$SCRIPT_DIR/plan-path.sh" pattern)" || die "cannot read the plan-path contract"
FILES="$("$GH" api "repos/$PROJECT/pulls/$PR/files" --hostname "$FORGE_HOST" --paginate --jq '.[].filename' 2>"$GH_ERR")" \
  || die "cannot read the file list of $PR — refusing rather than guessing whether it is a cc-tuner run $(gh_said)"
HAS_PLAN=no
if printf '%s\n' "$FILES" | grep -Eq "$PLAN_PATTERN"; then
  HAS_PLAN=yes
else
  [ "$?" -eq 1 ] || die "cannot match the file list of $PR against the plan pattern"
fi

# Scope is the caller's statement, never an inference from file names alone. A plan in the diff, a
# review thread or an explicit --review all say "this is a cc-tuner run" and get every check below.
# Only --unmanaged merges without them, and it is refused where the PR says otherwise.
if [ -n "$UNMANAGED" ]; then
  [ "$HAS_PLAN" = no ] && [ -z "$REVIEW_THREAD" ] && [ -z "$REVIEW_GIVEN" ] \
    || die "--unmanaged contradicts this call: $PR carries a plan file or a review was named, so it is a cc-tuner run — drop --unmanaged"
  [ -z "$CHECK_ONLY" ] || die "--check-only has nothing to check on an --unmanaged merge"
  printf 'cc-tuner merge: merging %s as --unmanaged, without cc-tuner checks.\n' "$PR" >&2
  rm -f "$GH_ERR"
  exec "$GH" pr merge "$PR" --repo "$REPOSITORY" --"$STRATEGY" --match-head-commit "$HEAD_SHA"
fi
if [ "$HAS_PLAN" = no ] && [ -z "$REVIEW_THREAD" ] && [ -z "$REVIEW_GIVEN" ]; then
  die "$PR carries no plan file and no review was named. Pass its review thread, or --review none:<reason> when no Codex review runs: every other check still applies. --unmanaged skips them all and is only for a merge the user asked to do unchecked."
fi

# --match-head-commit pins the head, not the target: with the target advanced past the candidate,
# GitHub would merge a tree nobody reviewed. The tip comes from the remote itself: the base the pull
# request reports is the one GitHub last recorded, not the target's live tip.
# Asked first: without the candidate's commit the ancestry test below fails for a reason that has
# nothing to do with the target.
git -C "$MERGE_ROOT" cat-file -e "$SHA^{commit}" 2>/dev/null \
  || die "candidate $SHA is not in this clone, so it cannot be compared with the target. Run this from the task checkout, or fetch it: git fetch -- $REMOTE pull/$PR/head"
read_target_tip() {
  local tip
  tip="$(git -C "$MERGE_ROOT" ls-remote --exit-code --refs -- "$REMOTE" "refs/heads/$BASE_REF" 2>"$GH_ERR")" \
    || die "cannot read $BASE_REF from remote '$REMOTE': $(head -n 1 "$GH_ERR")"
  TARGET_TIP="$(printf '%s\n' "$tip" | awk -v ref="refs/heads/$BASE_REF" '$2 == ref {print $1}')"
  [ -n "$TARGET_TIP" ] || die "missing target branch $BASE_REF on '$REMOTE'"
}
read_target_tip
git -C "$MERGE_ROOT" merge-base --is-ancestor "$TARGET_TIP" "$SHA" 2>/dev/null \
  || die "the target advanced to $TARGET_TIP and candidate $SHA does not include it — integrate the target, re-verify affected evidence, obtain approval for the new candidate, then merge"

# Required review. codex: cc-codex-triage's own exact-candidate state, checked in this worktree.
# none: a recorded decision, printed so the log says who waived what. When this branch's spec at the candidate says
# codex, the caller's own approval is not that decision: only the user's cc-tuner-accepted record is.
CODEX_SPEC_PATH=""
find_codex_spec() { # sets CODEX_SPEC_PATH to the branch's spec that asks for Codex, if any
  local branch list path spec
  branch="$(printf '%s' "$PRJSON" | jq -r '.headRefName // empty')"
  [ -n "$branch" ] || die "pull request $PR reports no source branch"
  list="$(git -C "$MERGE_ROOT" -c core.quotePath=false grep --no-color -a -l -E '^review:[[:space:]]*codex' "$SHA" -- '*.md')"
  [ "$?" -le 1 ] || die "cannot search candidate $SHA for the spec of $branch"
  [ -n "$list" ] || return 0
  while IFS= read -r path; do
    spec="$(git -C "$MERGE_ROOT" cat-file blob "$path")" || die "cannot read $path"
    if printf '%s\n' "$spec" | tr -d '\r' | BRANCH="$branch" awk '
      /^## / { on = ($0 ~ /^## Run config[ \t]*$/) }
      on && /^branch:/ { sub(/^branch:[ \t]*/, ""); sub(/ — .*/, ""); sub(/[ \t]+$/, ""); branch = $0 }
      on && /^review:[ \t]*codex([ \t]|$)/ { codex = 1 }
      END { exit !(codex && branch == ENVIRON["BRANCH"]) }'; then
      CODEX_SPEC_PATH="${path#*:}"; return 0
    fi
  done <<< "$list"
}
if [ "$REVIEW_MODE" = codex ]; then
  CODEX_ROOT="$(bash "$SCRIPT_DIR/setup/companion.sh" root 'cc-codex-triage@cc-codex-triage' "$MERGE_ROOT" 2>/dev/null)" \
    || die "cannot resolve the enabled cc-codex-triage installation for this worktree (a spec without Codex review declares review: none:<reason>)"
  CODEX_CHECK="$CODEX_ROOT/scripts/review-state.sh"
  [ -f "$CODEX_CHECK" ] || die "the enabled cc-codex-triage has no review-state.sh checker"
  [ -n "$REVIEW_THREAD" ] \
    || die "a Codex-reviewed merge requires the same review-thread passed to cc-codex-triage"
  CODEX_MARKER="$(bash "$CODEX_CHECK" check "$REVIEW_THREAD" 2>&1)" \
    || die "cc-codex-triage did not approve this worktree candidate: $CODEX_MARKER"
  # One line: six whitespace-separated fields, then spec_path= and the rest of the line, which may
  # hold spaces but not start with one.
  CODEX_FIELDS="${CODEX_MARKER%% spec_path=*}"
  CODEX_SPEC="${CODEX_MARKER#"$CODEX_FIELDS spec_path="}"
  NEWLINE='
'
  set -f
  set -- $CODEX_FIELDS
  set +f
  [ "$CODEX_SPEC" != "$CODEX_MARKER" ] \
    && case "$CODEX_MARKER" in *"$NEWLINE"*) false ;; *) true ;; esac \
    && case "$CODEX_SPEC" in ''|[[:space:]]*) false ;; *) true ;; esac \
    && [ "$#" -eq 6 ] && [ "$1" = CC_CODEX_REQUIRED_REVIEW ] && [ "$2" = APPROVE ] \
    && [ "$3" = "thread=$REVIEW_THREAD" ] && [ "$4" = "head=$HEAD_SHA" ] \
    && case "$5:$6" in tree=?*:base_sha=?*) true ;; *) false ;; esac \
    || die "cc-codex-triage returned a marker that does not cover thread $REVIEW_THREAD at $HEAD_SHA"
else
  find_codex_spec
  printf 'cc-tuner merge: no Codex review for this candidate: %s\n' "$REVIEW_REASON" >&2
fi

ME="$("$GH" api user --hostname "$FORGE_HOST" --jq .login 2>"$GH_ERR")" || die "cannot identify the authenticated GitHub account $(gh_said)"

# A person who asked for changes is asked again, whatever the records say: the latest review of each
# account that approves, requests changes or is dismissed is that account's standing. The user's own counts too:
# cc-tuner itself only comments. A stranger's does not, as above.
refuse_objections() { # refuse_objections <pr-json>
  local who
  who="$(printf '%s' "$1" | jq -r '
    [ .reviews[]? | select(((.authorAssociation // "") | IN("OWNER", "MEMBER", "COLLABORATOR")) and ((.state // "") | IN("APPROVED", "CHANGES_REQUESTED", "DISMISSED"))) ]
    | group_by(.author.login) | map(sort_by(.submittedAt // "") | last | select(.state == "CHANGES_REQUESTED") | .author.login) | join(", ")')" \
    || die "cannot read the reviews on $PR"
  [ -z "$who" ] \
    || die "$who requested changes on $PR. Answer the review and ask for another one, or have the user dismiss it on GitHub"
}
check_reviews() {
  local DECISION
  # Every cc-tuner record on the pull request counts only when the authenticated account wrote it: on
  # a public repository anyone can comment, and a marker from someone else is not this run's evidence.
  TRUSTED="$(printf '%s' "$1" | jq -ce --arg me "$ME" '
    select((.reviews | type) == "array" and (.comments | type) == "array") |
    { reviews:  [ .reviews[]?  | select((.author.login // "") == $me) ],
      comments: [ .comments[]? | select((.author.login // "") == $me) ] }')" \
    || die "cannot read the records on $PR"

  refuse_objections "$1"

  # The decision is the latest record about the head, from the review stream or a comment: a verdict,
  # or under --review none a user's decision to merge without an approval (the review cap reached, the
  # remaining findings accepted), recorded as its own line and never as a rewritten verdict:
  #   cc-tuner-accepted: <head sha> <who decided, and what they accepted>
  # Latest wins in both directions: a later REQUEST_CHANGES or dissenting review at the head overrides
  # an earlier approval or decision, and a later decision overrides an earlier REQUEST_CHANGES.
  # A review with an empty body says nothing either way and is skipped: GitHub creates one for every
  # reply in a review thread, and it used to hide the approval posted before it.
  DECISION="$(printf '%s' "$TRUSTED" | jq -r --arg sha "$HEAD_SHA" --arg mode "$REVIEW_MODE" '
    def first: (. // "") | (split("\n")[0] // "") | sub("[ \t\r]+$"; "");
    def verdict: test("^cc-tuner-verdict: (APPROVE|REQUEST_CHANGES) " + $sha + "$");
    def accepted: $mode == "none" and test("^cc-tuner-accepted: " + $sha + " \\S");
    ( [ .reviews[]  | select((.commit.oid // "") == $sha and ((.body // "") | test("\\S")))
        | {at: (.submittedAt // ""), line: (.body | first)} ]
    + [ .comments[] | {at: (.createdAt // ""), line: (.body | first)} | select((.line | verdict) or (.line | accepted)) ] )
    | sort_by(.at) | last | (.line // "")
    | if verdict or accepted or . == "" then . else "review: " + . end')"
  case "$DECISION" in
    "cc-tuner-verdict: APPROVE $HEAD_SHA")
      [ -z "$CODEX_SPEC_PATH" ] \
        || die "$CODEX_SPEC_PATH says review: codex, so your own approval does not cover $PR. Pass the review thread instead of --review none. If the user decided to merge without Codex, record it as a later PR comment: cc-tuner-accepted: $HEAD_SHA <who, and what they accepted>" ;;
    "cc-tuner-accepted: $HEAD_SHA "*)
      printf 'cc-tuner merge: no approval at %s; merging on a decision recorded by %s: %s\n' "$HEAD_SHA" "$ME" "${DECISION#cc-tuner-accepted: $HEAD_SHA }" >&2 ;;
    "") die "no cc-tuner verdict from $ME on $HEAD_SHA — the candidate has not been reviewed at this commit. Finish the review round, then publish its verdict with finish-review.py (delivery skill); an incomplete round has no verdict to publish" ;;
    "review: "*) die "no cc-tuner verdict from $ME on $HEAD_SHA — the latest review at this commit is not a verdict: ${DECISION#review: }. Resolve it, then judge the candidate again" ;;
    *)  die "the latest cc-tuner verdict on $HEAD_SHA is not an approval: $DECISION (a user's decision to merge anyway is --review none:<reason> plus a later PR comment: cc-tuner-accepted: $HEAD_SHA <who, and what they accepted>)" ;;
  esac
}
check_reviews "$PRJSON"

# The feature was exercised: verify's record, for a commit the head contains. Fix commits
# after verification do not force a new record; the evidence-reuse rule in verify decides that.
VERIFY_RECORD="$(printf '%s' "$TRUSTED" | jq -r '
  [ .comments[]? | (.body // "") | gsub("\r"; "")
    | select((split("\n")[0] // "") | sub("[ \t]+$"; "") | test("^cc-tuner-verified: [0-9a-f]{40}( |$)")) ]
  | last // ""')"
VERIFIED_SHA="$(printf '%s\n' "$VERIFY_RECORD" | head -n 1 | cut -d' ' -f2)"
[ -n "$VERIFIED_SHA" ] \
  || die "no verify record on $PR — post its hand-back as a comment whose first line is: cc-tuner-verified: <full sha it verified>"
git -C "$MERGE_ROOT" merge-base --is-ancestor "$VERIFIED_SHA" "$HEAD_SHA" 2>/dev/null \
  || die "the verify record names $VERIFIED_SHA, which the head $HEAD_SHA does not contain — verify the current candidate"
# A marker line alone is a claim, not a record: a criterion line names the instrument that observed it,
# or says NOT PROVED. Unproved criteria do not block here (step 5 of delivery decides what they mean), but they are
# printed, so the merge log shows what shipped unproved.
CRITERIA="$(printf '%s\n' "$VERIFY_RECORD" | sed 1d | grep -E '\[(browser|api|test|cli)\]|NOT PROVED' || true)"
[ -n "$CRITERIA" ] \
  || die "the verify record for $VERIFIED_SHA has no criterion lines — post verify's hand-back verbatim: one line per criterion, tagged [browser], [api], [test] or [cli], or marked NOT PROVED"
printf '%s\n' "$CRITERIA" | grep 'NOT PROVED' | sed 's/^[[:space:]]*/cc-tuner merge: verify did not prove: /' >&2

# CI: zero checks is not green. required = GitHub's required checks; any = every reported check;
# none:<reason> = honoured only when nothing is reported and a local result is on record.
# gh's buckets are pass, fail, cancel, pending and skipping. A skipped check (a job whose `if:` was
# false) does not fail the merge, as on GitHub itself, but it is not a check that ran either: at least
# one has to have passed.
# `gh pr checks` exits non-zero with "no (required) checks reported" instead of returning [].
case "$CI_MODE" in
  required) CI_SELECT="--required"; CI_LABEL="required" ;;
  *)        CI_SELECT="";           CI_LABEL="reported" ;;
esac
NONE_REPORTED=""
# shellcheck disable=SC2086
if ! CHECKS="$("$GH" pr checks "$PR" --repo "$REPOSITORY" $CI_SELECT --json name,bucket 2>"$GH_ERR")"; then
  if grep -Eq 'no( required)? checks reported' "$GH_ERR"; then
    NONE_REPORTED=1
    CHECKS='[]'
  else
    die "cannot read $CI_LABEL CI checks for $HEAD_SHA $(gh_said)"
  fi
fi
TOTAL="$(printf '%s' "$CHECKS" | jq -r 'length // 0')"

if [ "$CI_MODE" = none ]; then
  { [ -n "$NONE_REPORTED" ] || [ "${TOTAL:-0}" -eq 0 ]; } 2>/dev/null \
    || die "the spec declares 'ci: none' but $TOTAL check(s) are reported on $HEAD_SHA — a waiver covers CI that does not exist, never CI that ran: use --ci any (or required) and let those checks decide."
  LOCAL_CI="$(printf '%s' "$TRUSTED" | jq -r --arg sha "$HEAD_SHA" '
    [ .comments[]?
      | . + {first: ((.body // "") | (split("\n")[0] // "") | sub("[ \t\r]+$"; ""))}
      | select(.first | test("^cc-tuner-local-ci: " + $sha + " \\S.*$"))
      | "\(.first)   — " + (.author.login // "unknown") ]
    | last // ""')"
  [ -n "$LOCAL_CI" ] \
    || die "'ci: none' waives CI on $HEAD_SHA, so what stood in for it has to be on the record. Write this line to a file:
  cc-tuner-local-ci: $HEAD_SHA <the command that ran, and what it returned>
and publish it: $GH pr comment $PR --repo $REPOSITORY --body-file <file>"
  printf 'cc-tuner merge: no CI reported on %s; merging under a recorded waiver: %s\n' "$HEAD_SHA" "$CI_REASON" >&2
  printf 'cc-tuner merge: local verification claimed on the pull request: %s\n' "$LOCAL_CI" >&2
else
  [ "${TOTAL:-0}" -gt 0 ] 2>/dev/null || die "no $CI_LABEL CI checks ran on $HEAD_SHA — absent CI is unproven CI. Make CI run on this commit, or correct the spec's 'ci:' mode to match how this repository verifies a candidate."
  BAD="$(printf '%s' "$CHECKS" | jq -r '[.[] | select(.bucket != "pass" and .bucket != "skipping") | "\(.name) (\(.bucket))"] | join(", ")')" \
    || die "cannot read $CI_LABEL CI checks for $HEAD_SHA"
  if [ -n "$BAD" ]; then
    WAIT=""
    case "$BAD" in *"(pending)"*) WAIT=". Re-run this command when the pending ones finish" ;; esac
    die "$CI_LABEL CI checks on $HEAD_SHA are not passing: $BAD$WAIT"
  fi
  PASSED="$(printf '%s' "$CHECKS" | jq -r '[.[] | select(.bucket == "pass")] | length')"
  [ "${PASSED:-0}" -gt 0 ] 2>/dev/null || die "all $TOTAL $CI_LABEL CI checks on $HEAD_SHA were skipped, so no CI ran on it. Run applicable validation on this candidate. If none can run, hand off with merge pending under repository policy."
fi

# Movement during the checks above. Only --match-head-commit is atomic, and only for the head.
CHECKED_TIP="$TARGET_TIP"
reread() {
  CURRENT_PRJSON="$("$GH" pr view "$PR" --repo "$REPOSITORY" --json state,headRefOid,baseRefName,isDraft,mergeStateStatus,reviewDecision,reviews,comments 2>"$GH_ERR")" \
    || die "cannot re-read pull request '$PR' after the checks $(gh_said)"
  jq -e --arg base "$BASE_REF" '.state == "OPEN" and .baseRefName == $base and .isDraft == false' <<< "$CURRENT_PRJSON" >/dev/null \
    || die "PR target changed or the PR is no longer open and ready while merge readiness was checked"
  MERGE_STATE="$(printf '%s' "$CURRENT_PRJSON" | jq -r '.mergeStateStatus // ""')"
}
reread
# GitHub computes mergeability on demand and answers UNKNOWN until it has. Both paths need a definite result.
tries=0
while [ "$MERGE_STATE" = UNKNOWN ] && [ "$tries" -lt 3 ]; do
  sleep 1; tries=$((tries + 1)); reread
done
read_target_tip
CURRENT_HEAD="$(printf '%s' "$CURRENT_PRJSON" | jq -r '.headRefOid // empty')"
[ "$CURRENT_HEAD" = "$HEAD_SHA" ] && [ "$TARGET_TIP" = "$CHECKED_TIP" ] \
  || die "PR head or target changed while merge readiness was checked (head ${HEAD_SHA} -> ${CURRENT_HEAD:-?}, target ${CHECKED_TIP} -> ${TARGET_TIP}); re-run against the current state"
case "$MERGE_STATE" in
  CLEAN|HAS_HOOKS|BEHIND|UNSTABLE|BLOCKED) ;;
  UNKNOWN) die "GitHub has not computed mergeability for $PR yet; retry in a minute" ;;
  *) die "cannot merge $PR with mergeStateStatus=${MERGE_STATE:-missing}" ;;
esac
check_reviews "$CURRENT_PRJSON"

# GitHub decides the real merge, and a bypass actor may merge what it blocks. The preflight is what
# other repositories of a shared task rely on, so it reports a block instead of "all check out".
if [ -n "$CHECK_ONLY" ]; then
  [ "$MERGE_STATE" != BLOCKED ] || die "GitHub reports $PR as BLOCKED (review decision: $(printf '%s' "$CURRENT_PRJSON" | jq -r '.reviewDecision // "" | if . == "" then "none" else . end')): an approval, a check or another branch rule is not met, so it would refuse this merge. A merge-queue branch can also read BLOCKED"
fi

[ -z "$CHECK_ONLY" ] || { printf 'would merge %s (--%s) at %s: review (%s), verdict, verification, CI (--ci %s) and head all check out\n' "$PR" "$STRATEGY" "$HEAD_SHA" "$REVIEW_MODE" "$CI_MODE"; exit 0; }

rm -f "$GH_ERR"
exec "$GH" pr merge "$PR" --repo "$REPOSITORY" --"$STRATEGY" --match-head-commit "$HEAD_SHA"
