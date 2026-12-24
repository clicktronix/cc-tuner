#!/usr/bin/env bash
# plan-path.sh: the single branch -> plan path resolver.
#
# Every assertion here runs against a real repository with real commits, because the questions are
# "what does git ls-files return" and "what happens on a detached HEAD" -- neither is answerable by
# reading the script.
set -u
. "$(cd "$(dirname "$0")" && pwd)/lib.sh"

PLAN_PATH="$FLOW_PLUGIN/scripts/plan-path.sh"

# Path grammar is shared with merge.sh and must not depend on a checkout or branch.
OUT="$(bash "$PLAN_PATH" pattern 2>&1; printf 'rc=%s\n' "$?")"
check "pattern-covers-docs-and-wiki" '^(docs|wiki)/task-plans/.*\.md$' "$OUT"
check "pattern-outside-repo-rc0"     'rc=0'                              "$OUT"

# run <repo> <mode> -> stdout+stderr, then a final line rc=<code>
run() {
  local repo="$1"
  shift
  ( cd "$repo" && bash "$PLAN_PATH" "$@" 2>&1; printf 'rc=%s\n' "$?" )
}

commit_plan() { # commit_plan <repo> <path>
  ( cd "$1" && mkdir -p "$(dirname "$2")" && printf '# plan\n' > "$2" \
    && git add "$2" && git commit -q -m "add $2" )
}

# --- create: canonical path, and the slug rules --------------------------------------------------
R="$(flow_repo)"
TODAY="$(date -u +%Y-%m-%d)"
OUT="$(run "$R" create)"
check "create-prints-canonical" "docs/task-plans/$TODAY-main.md" "$OUT"
check "create-rc0"              "rc=0"                      "$OUT"

# A slash is the common case -- every task branch has one -- and an unslugged path would sit in a
# directory nobody created.
( cd "$R" && git checkout -q -b Feature/Retry_Budget )
OUT="$(run "$R" create)"
check  "slug-lowercases-and-separates" "docs/task-plans/$TODAY-feature-retry-budget.md" "$OUT"
absent "slug-has-no-slash"             "Feature/"                                  "$OUT"

# Runs collapse and ends are trimmed, or the filename carries doubled and trailing separators.
( cd "$R" && git checkout -q -b 'wip/_odd__name_' )
OUT="$(run "$R" create)"
check "slug-collapses-and-trims" "docs/task-plans/$TODAY-wip-odd-name.md" "$OUT"

# --- create refuses to make the ambiguity resolve would have to reject ----------------------------
R2="$(flow_repo)"
( cd "$R2" && git checkout -q -b retry )
commit_plan "$R2" "docs/task-plans/2026-01-01-retry.md"
OUT="$(run "$R2" create)"
check "create-refuses-second-plan" "already exists" "$OUT"
check "create-names-the-existing"  "2026-01-01-retry.md" "$OUT"
check "create-refusal-rc1"         "rc=1"            "$OUT"

# An untracked file on the canonical path counts. git ls-files sees only what is committed, so an
# earlier revision returned a path that already had a file on it and the caller's Write overwrote a
# plan that was merely not committed yet.
R2b="$(flow_repo)"
( cd "$R2b" && git checkout -q -b untracked && mkdir -p docs/task-plans \
  && printf '# draft\n' > "docs/task-plans/$TODAY-untracked.md" )
OUT="$(run "$R2b" create)"
check "create-refuses-untracked-collision" "already exists" "$OUT"
check "create-untracked-rc1"               "rc=1"           "$OUT"

# --- resolve ------------------------------------------------------------------------------------
OUT="$(run "$R2" resolve)"
check "resolve-finds-the-one" "docs/task-plans/2026-01-01-retry.md" "$OUT"
check "resolve-rc0"           "rc=0"                           "$OUT"

# Zero is not guessable: it may be no plan, or a branch that was renamed away from its plan.
R3="$(flow_repo)"
( cd "$R3" && git checkout -q -b lonely )
OUT="$(run "$R3" resolve)"
check "resolve-zero-fails"     "no committed plan" "$OUT"
check "resolve-zero-rc1"       "rc=1"              "$OUT"

# Two is not guessable either, and picking one is the silent-wrong-answer this script exists to avoid.
commit_plan "$R3" "docs/task-plans/2026-01-01-lonely.md"
commit_plan "$R3" "docs/task-plans/2026-02-02-lonely.md"
OUT="$(run "$R3" resolve)"
check "resolve-two-fails"      "2 plans claim branch" "$OUT"
check "resolve-two-lists-both" "2026-02-02-lonely.md" "$OUT"
check "resolve-two-rc1"        "rc=1"                 "$OUT"

# --- the date prefix is matched by shape, not by wildcard ----------------------------------------
# `docs/task-plans/*-main.md` would also match `2026-08-13-rewrite-main.md`, so a plan for another branch
# whose slug happens to end in this one's would be picked up as this branch's plan.
R4="$(flow_repo)"
( cd "$R4" && git checkout -q -b api )
commit_plan "$R4" "docs/task-plans/2026-01-01-rewrite-api.md"
OUT="$(run "$R4" resolve)"
check "suffix-collision-not-matched" "no committed plan" "$OUT"

# --- an uncommitted plan is not a plan -----------------------------------------------------------
# It does not survive the session it was written in, which is the one job the file has.
R5="$(flow_repo)"
( cd "$R5" && git checkout -q -b draft && mkdir -p docs/task-plans && printf '# plan\n' > docs/task-plans/2026-01-01-draft.md )
OUT="$(run "$R5" resolve)"
check "untracked-plan-ignored" "no committed plan" "$OUT"
check "untracked-plan-found-in-local-mode" "2026-01-01-draft.md" "$(run "$R5" resolve --local-only)"
( cd "$R5" && git add docs/task-plans/2026-01-01-draft.md )
check "staged-plan-ignored" "no committed plan" "$(run "$R5" resolve)"
check "staged-plan-found-in-local-mode" "2026-01-01-draft.md" "$(run "$R5" resolve --local-only)"
( cd "$R5" && git commit -q -m draft && mkdir wiki && git rm --cached -q docs/task-plans/2026-01-01-draft.md )
check "resolve-uses-committed-tree-with-staged-deletion-and-untracked-wiki" \
  "2026-01-01-draft.md" "$(run "$R5" resolve)"


# --- refusals that are not about plans at all ----------------------------------------------------
R6="$(flow_repo)"
( cd "$R6" && git checkout -q --detach )
OUT="$(run "$R6" resolve)"
check "detached-head-fails" "detached HEAD" "$OUT"
check "detached-head-rc1"   "rc=1"          "$OUT"

W="$(flow_workdir)"
OUT="$(run "$W" resolve)"
check "outside-a-repo-fails" "not a git repository" "$OUT"

# --- create hands back a path that can actually be written ---------------------------------------
# A live run on 2026-08-21 got the path and then failed its first Write: the directory did not exist.
# `create` is the one mode whose whole purpose is producing a writable path.
R7="$(flow_repo)"
( cd "$R7" && git checkout -q -b feat/7-fresh && rm -rf docs wiki )
OUT="$(run "$R7" create)"
check "create-in-a-repo-with-no-docs-dir" 'docs/task-plans/' "$OUT"
check "create-names-the-branch"           '-feat-7-fresh.md'  "$OUT"
check "create-rc0-with-no-docs-dir"       'rc=0'              "$OUT"
if [ -d "$R7/docs/task-plans" ]; then
  pass "create-makes-the-directory"
else
  fail "create-makes-the-directory (the caller cannot write the path it was handed)"
fi

# --- spec-dir: where specs go, never where plans live ---------------------------------------------
# The old check was `git ls-files 'docs/*lans*'`; `*` crosses `/`, so it matched docs/task-plans/<file>
# and a repository with plans but no specs was told its spec directory was task-plans/.
R8="$(flow_repo)"
commit_plan "$R8" "docs/task-plans/2026-01-01-x.md"
OUT="$(run "$R8" spec-dir)"
check  "spec-dir-ignores-task-plans" "docs/PLANS"       "$OUT"
absent "spec-dir-is-not-task-plans"  "task-plans"       "$OUT"
check  "spec-dir-rc0"                "rc=0"             "$OUT"
commit_plan "$R8" "docs/plans/2026-01-02-spec.md"
check  "spec-dir-follows-tracked-case" "docs/plans" "$(run "$R8" spec-dir)"
absent "spec-dir-tracked-case-not-upper" "docs/PLANS" "$(run "$R8" spec-dir)"
R9="$(flow_repo)"
( cd "$R9" && mkdir -p wiki && printf 'w\n' > wiki/README.md && git add -A && git commit -q -m wiki )
commit_plan "$R9" "wiki/task-plans/2026-01-01-y.md"
check  "spec-dir-uses-wiki-root" "wiki/PLANS" "$(run "$R9" spec-dir)"
( cd "$R9" && git checkout -q --detach )
check  "spec-dir-needs-no-branch" "wiki/PLANS" "$(run "$R9" spec-dir)"

# The docs pointer in sdlc.local.md names the documentation root; a docs/ or wiki/ pointer decides the
# spec root over the guess, any other path leaves the guess alone (the plan grammar knows only the two).
mkdir -p "$R9/.claude/rules"
printf 'docs: docs/handbook\n' > "$R9/.claude/rules/sdlc.local.md"
check  "spec-dir-follows-docs-pointer"        "docs/PLANS" "$(run "$R9" spec-dir)"
printf 'docs: documentation\n' > "$R9/.claude/rules/sdlc.local.md"
check  "spec-dir-ignores-other-docs-pointer"  "wiki/PLANS" "$(run "$R9" spec-dir)"
printf 'docs: none\n' > "$R9/.claude/rules/sdlc.local.md"
check  "spec-dir-ignores-none-pointer"        "wiki/PLANS" "$(run "$R9" spec-dir)"
printf 'docs: ./docs/\n' > "$R9/.claude/rules/sdlc.local.md"
check  "spec-dir-normalises-the-pointer"      "docs/PLANS" "$(run "$R9" spec-dir)"
printf 'docs: docs\ndocs: wiki\n' > "$R9/.claude/rules/sdlc.local.md"
check  "spec-dir-last-pointer-wins"           "wiki/PLANS" "$(run "$R9" spec-dir)"
printf 'docs: docs\ndocs:\n' > "$R9/.claude/rules/sdlc.local.md"
check  "spec-dir-empty-last-pointer-wins"     "wiki/PLANS" "$(run "$R9" spec-dir)"
printf 'docs: docs guide\n' > "$R9/.claude/rules/sdlc.local.md"
check  "spec-dir-pointer-with-a-space-is-not-docs" "wiki/PLANS" "$(run "$R9" spec-dir)"
printf 'docs: docs/handbook\n' > "$R9/.claude/rules/sdlc.local.md"
mkdir -p "$R9/sub"; cp "$PLAN_PATH" "$R9/sub/plan-path.sh"; mkdir -p "$R9/sub/setup"
cp "$(dirname "$PLAN_PATH")/setup/docs-pointer.sh" "$R9/sub/setup/"
check  "spec-dir-relative-invocation-reads-the-pointer" "docs/PLANS" "$( cd "$R9/sub" && bash ./plan-path.sh spec-dir 2>&1 )"
check  "spec-dir-relative-invocation-with-cdpath" "docs/PLANS" "$( cd "$R9/sub" && CDPATH=. bash ./plan-path.sh spec-dir 2>&1 )"
chmod 000 "$R9/.claude/rules/sdlc.local.md"
check  "spec-dir-unreadable-pointer-fails" "cannot read the docs pointer" "$(run "$R9" spec-dir)"
chmod 644 "$R9/.claude/rules/sdlc.local.md"
rm -rf "$R9/sub"

# --- create and resolve agree on the roots -------------------------------------------------------
# A wiki/ that git does not track as a directory (a submodule, an ignored checkout) cannot hold a plan.
RA="$(flow_repo)"
( cd "$RA" && git checkout -q -b ignored-wiki && mkdir wiki && printf 'wiki/\n' > .gitignore && git add .gitignore && git commit -q -m ignore )
check "create-ignores-an-untracked-wiki" "docs/task-plans/$TODAY-ignored-wiki.md" "$(run "$RA" create)"
# A task that commits a wiki/ folder does not lose its plan, and does not get a second path for it.
RB="$(flow_repo)"
( cd "$RB" && git checkout -q -b notes )
commit_plan "$RB" "docs/task-plans/2026-01-01-notes.md"
( cd "$RB" && mkdir wiki && printf 'w\n' > wiki/README.md && git add wiki && git commit -q -m wiki )
check "resolve-keeps-the-plan-when-wiki-appears" "docs/task-plans/2026-01-01-notes.md" "$(run "$RB" resolve)"
OUT="$(run "$RB" create)"
check "create-sees-the-plan-in-the-other-root" "already exists" "$OUT"
check "create-names-the-plan-in-the-other-root" "docs/task-plans/2026-01-01-notes.md" "$OUT"
# A plan under wiki/ is found when docs/ is the default root, and the reverse.
RC="$(flow_repo)"
( cd "$RC" && git checkout -q -b both )
commit_plan "$RC" "wiki/task-plans/2026-01-01-both.md"
check "resolve-finds-a-wiki-plan-without-a-tracked-wiki-readme" "wiki/task-plans/2026-01-01-both.md" "$(run "$RC" resolve)"
check "resolve-local-finds-a-wiki-plan" "wiki/task-plans/2026-01-01-both.md" "$(run "$RC" resolve --local-only)"
# A new plan goes where spec-dir points, the docs pointer included.
RD="$(flow_repo)"
( cd "$RD" && mkdir -p wiki .claude/rules && printf 'w\n' > wiki/README.md && printf 'docs: docs\n' > .claude/rules/sdlc.local.md \
  && git add wiki .claude && git commit -q -m wiki-and-pointer )
check "create-follows-the-docs-pointer" "docs/task-plans/$TODAY-main.md" "$(run "$RD" create)"
check "create-and-spec-dir-agree"       "docs/PLANS" "$(run "$RD" spec-dir)"
( cd "$RD" && rm .claude/rules/sdlc.local.md && git add -A && git commit -q -m no-pointer )
check "create-uses-a-tracked-wiki" "wiki/task-plans/$TODAY-main.md" "$(run "$RD" create)"

OUT="$(run "$R" bogus)"
check "unknown-mode-fails" "usage:" "$OUT"

exit $fails
