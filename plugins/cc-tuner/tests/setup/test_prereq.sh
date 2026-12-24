#!/usr/bin/env bash
# prereq-check.sh and the resolver it shares with doctor.sh.
#
# The fixture is a fake `claude plugin list --json`, injected through CC_TUNER_PLUGIN_LIST_CMD, which
# is the seam the product itself reads. The previous version of this suite built a fake $HOME and
# hand-wrote installed_plugins.json, because that is what the script parsed; nothing does that any
# more, and a test that kept doing it would be exercising a route the product no longer has.
set -u
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

HERE="$(cd "$(dirname "$0")" && pwd)"
S="$HERE/../../scripts/setup/prereq-check.sh"
RESOLVER="$HERE/../../scripts/setup/plugin-here.sh"
fails=0
pass() { printf 'PASS %s\n' "$1"; }
fail() { printf 'FAIL %s\n' "$1"; fails=1; }

W="$(mktemp -d)" || { echo "FATAL: mktemp failed"; exit 1; }
trap 'rm -rf "$W"' EXIT
# The fixture is delivered as `cat <file>`, and the product expands that command unquoted -- which is
# how a real `claude plugin list --json` gets its arguments. So a space in the path would split into
# two words and the suite would fail for a reason that has nothing to do with the code under test.
case "$W" in *[[:space:]]*) echo "FATAL: temp dir contains a space: $W"; exit 1 ;; esac
PROJECT="$W/project"; mkdir -p "$PROJECT"; PROJECT="$(cd "$PROJECT" && pwd -P)"

matt_root() {  # matt_root <dir> [skill to omit]
  local r="$W/$1"; shift
  local omit="${1:-}" s
  for s in productivity/grilling engineering/domain-modeling engineering/codebase-design engineering/diagnosing-bugs engineering/code-review; do
    [ "$s" != "$omit" ] || continue
    mkdir -p "$r/skills/$s"; touch "$r/skills/$s/SKILL.md"
  done
  printf '%s' "$r"
}

# The usage line of review-state.sh; a variant drops one token the delivery flow needs.
usage_line() {
  local u='usage: review-state.sh begin <thread> --base <ref> --spec <repo-relative-path> [--cap N] [--integration | --closing] | header <thread> | check <thread> | renew <thread> --by <who> [--rounds N] | reset <thread>'
  case "$1" in
    noclosing) u="${u/ | --closing/}" ;;
    nointegration) u="${u/--integration | /}" ;;
    norounds) u="${u/" [--rounds N]"/}" ;;
    norenew) u="${u/" | renew <thread> --by <who> [--rounds N]"/}" ;;
  esac
  printf '%s' "$u"
}

codex_root() {  # codex_root <dir> [broken: review|state]
  local r="$W/$1"; shift
  local broken="${1:-}"
  mkdir -p "$r/commands" "$r/scripts"
  # review.md documents --required; the usage line is the one the companion's current branch prints.
  if [ "$broken" = "review" ]; then printf 'legacy review command\n' > "$r/commands/review.md"
  else printf '%s\n' '--required' > "$r/commands/review.md"; fi
  case "$broken" in
    state) printf '%s\n' 'exit 1' > "$r/scripts/review-state.sh" ;;
    old) printf '%s\n' 'echo "usage: check <thread>" >&2; exit 1' > "$r/scripts/review-state.sh" ;;
    *) cat > "$r/scripts/review-state.sh" <<SH
case "\$1" in
  begin|renew) exit 1 ;; # No thread was opened by preflight.
  check) echo "NOT_APPROVED"; exit 1 ;;
  *) echo '$(usage_line "$broken")' >&2; exit 1 ;;
esac
SH
  esac
  printf '%s' "$r"
}

# as_list <json> -> a command string that prints it, standing in for `claude plugin list --json`
n=0
as_list() { n=$((n + 1)); printf '%s' "$1" > "$W/list.$n.json"; printf 'cat %s' "$W/list.$n.json"; }

# `codex login status` decides whether cc-codex-triage is needed at all, so every run gets a codex of a
# known state first on PATH instead of whatever this machine has. CODEX_BIN is the one that is logged
# in; the cases that need another state pass their own PATH.
mkcodex() { mkdir -p "$W/$1"; printf '#!/bin/sh\nif [ "$1" = login ]; then\n  [ %s -eq 0 ] && echo "Logged in using ChatGPT"\n  exit %s\nfi\nexit 0\n' "$2" "$2" > "$W/$1/codex"; chmod +x "$W/$1/codex"; }
mkcodex codex-in 0; mkcodex codex-out 1
CODEX_BIN="$W/codex-in"
# A PATH with the utilities the scripts use and no codex at all.
NOCODEX="$W/nocodex-bin"; mkdir -p "$NOCODEX"
for u in bash git jq cut find head grep dirname cat sed tr; do ln -s "$(command -v "$u")" "$NOCODEX/$u"; done
# `claude plugin marketplace list --json`, through the seam the product reads.
as_mkt() { n=$((n + 1)); printf '%s' "$1" > "$W/mkt.$n.json"; printf 'cat %s' "$W/mkt.$n.json"; }
MKT_NONE="$(as_mkt '[]')"

# Every run is on an isolated PATH: a logged-in codex stub and the utilities the scripts use, never the
# developer's own PATH, where a real `codex` would decide what is reported. RUN_PROJECT overrides the repo.
ISOLATED="$CODEX_BIN:$NOCODEX"
run_on() { # run_on <PATH> <plugin list json> [marketplace list json]
  CC_TUNER_PLUGIN_LIST_CMD="$(as_list "$2")" CC_TUNER_MARKETPLACE_LIST_CMD="$(as_mkt "${3:-[]}")" \
    CLAUDE_PROJECT_DIR="${RUN_PROJECT:-$PROJECT}" PATH="$1" /bin/bash "$S" 2>&1; }
run_with() { run_on "$ISOLATED" "$1" "[]"; }

rows() {  # rows <matt-root> <codex-root> [scope] [projectPath]
  jq -nc --arg m "$1" --arg c "$2" --arg scope "${3:-user}" --arg pp "${4:-}" '
    [ {id:"mattpocock-skills@mattpocock", version:"1.0.0", scope:$scope, enabled:true, installPath:$m},
      {id:"cc-codex-triage@cc-codex-triage", version:"1.0.0", scope:$scope, enabled:true, installPath:$c} ]
    | if $pp == "" then . else map(. + {projectPath:$pp}) end'
}

M="$(matt_root matt)"; C="$(codex_root codex)"

# --- the positive path, first: a suite of refusals passes if the script refuses everything --------
OUT="$(run_with "$(rows "$M" "$C")")"
case "$OUT" in *"prereqs OK"*) pass "all-present" ;; *) fail "all-present ($OUT)" ;; esac
case "$OUT" in *NOTE:*) fail "current-companion-has-no-note ($OUT)" ;; *) pass "current-companion-has-no-note" ;; esac
# A cc-codex-triage without the review contract /cc-tuner:delivery calls is a blocker with the update commands,
# not a note about a fallback the flow no longer has.
OUT="$(run_with "$(rows "$(matt_root matt-old)" "$(codex_root codex-old old)")")"; rc=$?
[ "$rc" -eq 1 ] && pass "old-companion-rc1" || fail "old-companion-rc1 (rc=$rc)"
case "$OUT" in *"MISSING: cc-codex-triage"*) pass "old-companion-is-missing" ;; *) fail "old-companion-is-missing ($OUT)" ;; esac
case "$OUT" in *"update:"*"claude plugin marketplace update cc-codex-triage"*"claude plugin update cc-codex-triage@cc-codex-triage"*) pass "old-companion-names-the-update" ;; *) fail "old-companion-names-the-update ($OUT)" ;; esac
case "$OUT" in *"&&"*) fail "update-commands-are-not-chained ($OUT)" ;; *) pass "update-commands-are-not-chained" ;; esac
# companions.md detects an outdated companion with this grep: every update command line carries the label.
n_upd="$(printf '%s\n' "$OUT" | grep -c '^  update: ')"
[ "$n_upd" -eq 2 ] && pass "update-commands-each-carry-the-label" || fail "update-commands-each-carry-the-label ($n_upd: $OUT)"
# The bridge has to carry everything delivery calls: begin --integration and --closing, check, renew --by and --rounds.
for variant in noclosing nointegration norounds norenew; do
  OUT="$(run_with "$(rows "$M" "$(codex_root "codex-$variant" "$variant")")")"; rc=$?
  { [ "$rc" -eq 1 ] && case "$OUT" in *"MISSING: cc-codex-triage"*"claude plugin update cc-codex-triage@cc-codex-triage"*) true ;; *) false ;; esac; } \
    && pass "bridge-without-$variant-is-missing" || fail "bridge-without-$variant-is-missing (rc=$rc $OUT)"
  printf '%s\n' "$OUT" | grep -q '^  update: claude plugin update cc-codex-triage@cc-codex-triage' \
    && pass "bridge-without-$variant-is-found-by-the-update-grep" || fail "bridge-without-$variant-is-found-by-the-update-grep ($OUT)"
done
case "$OUT" in *"prereqs OK"*|*NOTE:*) fail "old-companion-neither-ok-nor-note ($OUT)" ;; *) pass "old-companion-neither-ok-nor-note" ;; esac

# mattpocock-skills installed from the official marketplace is the same plugin under another id.
OFFICIAL_ROWS="$(jq -nc --arg m "$M" --arg c "$C" '
  [ {id:"mattpocock-skills@claude-plugins-official", version:"1.3.1", scope:"user", enabled:true, installPath:$m},
    {id:"cc-codex-triage@cc-codex-triage", version:"1.0.0", scope:"user", enabled:true, installPath:$c} ]')"
OUT="$(run_with "$OFFICIAL_ROWS")"
case "$OUT" in *"prereqs OK"*) pass "official-marketplace-matt-is-present" ;; *) fail "official-marketplace-matt-is-present ($OUT)" ;; esac
# ...and an incomplete copy of it is updated from the marketplace it came from.
OFFICIAL_STALE="$(jq -nc --arg m "$(matt_root matt-official-stale engineering/code-review)" --arg c "$C" '
  [ {id:"mattpocock-skills@claude-plugins-official", version:"1.0.0", scope:"user", enabled:true, installPath:$m},
    {id:"cc-codex-triage@cc-codex-triage", version:"1.0.0", scope:"user", enabled:true, installPath:$c} ]')"
OUT="$(run_with "$OFFICIAL_STALE")"
case "$OUT" in *"update:"*"claude plugin marketplace update claude-plugins-official"*"claude plugin update mattpocock-skills@claude-plugins-official"*) pass "official-marketplace-update-names-its-own-id" ;; *) fail "official-marketplace-update-names-its-own-id ($OUT)" ;; esac

# --- each dependency, missing on its own ----------------------------------------------------------
OUT="$(run_with "$(rows "$W/nope" "$C")")"
case "$OUT" in *mattpocock-skills*) pass "mp-missing" ;; *) fail "mp-missing ($OUT)" ;; esac

# A skill that moved to another category folder is still found by its name.
MOVED="$W/matt-moved"
for s in misc/grilling other/domain-modeling a/codebase-design b/diagnosing-bugs review/code-review; do
  mkdir -p "$MOVED/skills/$s"; touch "$MOVED/skills/$s/SKILL.md"
done
OUT="$(run_with "$(rows "$MOVED" "$C")")"
case "$OUT" in *"prereqs OK"*) pass "moved-skill-still-found" ;; *) fail "moved-skill-still-found ($OUT)" ;; esac
OUT="$(run_with "$(rows "$(matt_root matt-nocr engineering/code-review)" "$C")")"
case "$OUT" in *code-review*) pass "mp-codereview-missing" ;; *) fail "mp-codereview-missing ($OUT)" ;; esac

OUT="$(run_with "$(rows "$(matt_root matt-nodm engineering/domain-modeling)" "$C")")"
case "$OUT" in *domain-modeling*) pass "mp-domain-modeling-missing" ;; *) fail "mp-domain-modeling-missing ($OUT)" ;; esac

for sk in codebase-design diagnosing-bugs grilling; do
  cat_dir=engineering; [ "$sk" != grilling ] || cat_dir=productivity
  OUT="$(run_with "$(rows "$(matt_root "matt-no-$sk" "$cat_dir/$sk")" "$C")")"; rc=$?
  { [ "$rc" -eq 1 ] && case "$OUT" in *"MISSING: mattpocock-skills $sk skill"*"claude plugin update mattpocock-skills@mattpocock"*) true ;; *) false ;; esac; } \
    && pass "mp-$sk-missing-names-the-update" || fail "mp-$sk-missing-names-the-update (rc=$rc $OUT)"
  printf '%s\n' "$OUT" | grep -q '^  update: claude plugin update mattpocock-skills@mattpocock' \
    && pass "mp-$sk-missing-is-found-by-the-update-grep" || fail "mp-$sk-missing-is-found-by-the-update-grep ($OUT)"
done

OUT="$(run_with "$(rows "$M" "$W/nope")")"
case "$OUT" in *cc-codex-triage*) pass "cct-missing" ;; *) fail "cct-missing ($OUT)" ;; esac

# --- presence is not the contract -----------------------------------------------------------------
OUT="$(run_with "$(rows "$M" "$(codex_root codex-oldcmd review)")")"
case "$OUT" in *--required*) pass "cct-required-review-missing" ;; *) fail "cct-required-review-missing ($OUT)" ;; esac

OUT="$(run_with "$(rows "$M" "$(codex_root codex-oldstate state)")")"
case "$OUT" in *--required*) pass "cct-required-state-missing" ;; *) fail "cct-required-state-missing ($OUT)" ;; esac

# --- enabled: false. The divergence this migration closed -----------------------------------------
# doctor.sh skipped disabled installs; the hand-rolled manifest walk this script used did not. A
# disabled plugin does not load its commands, so the preflight passed and then the run reached a gate
# that could never fire.
DISABLED="$(jq -nc --arg m "$M" --arg c "$C" '
  [ {id:"mattpocock-skills@mattpocock", version:"1.0.0", scope:"user", enabled:false, installPath:$m},
    {id:"cc-codex-triage@cc-codex-triage", version:"1.0.0", scope:"user", enabled:true, installPath:$c} ]')"
OUT="$(run_with "$DISABLED")"
case "$OUT" in *mattpocock-skills*) pass "disabled-plugin-is-not-installed" ;;
               *) fail "disabled-plugin-is-not-installed ($OUT)" ;; esac
# A disabled copy needs `enable`; `install` would be the wrong fix, and a marketplace add worse.
case "$OUT" in *"/plugin enable mattpocock-skills@mattpocock"*) pass "disabled-plugin-gets-the-enable-hint" ;;
               *) fail "disabled-plugin-gets-the-enable-hint ($OUT)" ;; esac
case "$OUT" in *"/plugin install"*|*"marketplace add"*) fail "disabled-plugin-no-install-hint ($OUT)" ;; *) pass "disabled-plugin-no-install-hint" ;; esac

# --- scope ----------------------------------------------------------------------------------------
# A plugin an organisation installs (scope managed) applies to every repository, like a user one.
OUT="$(run_with "$(rows "$M" "$C" managed)")"
case "$OUT" in *"prereqs OK"*) pass "managed-scope-passes" ;; *) fail "managed-scope-passes ($OUT)" ;; esac
OUT="$(run_with "$(rows "$M" "$C" project "$PROJECT")")"
case "$OUT" in *"prereqs OK"*) pass "matching-project-scope-passes" ;; *) fail "matching-project-scope-passes ($OUT)" ;; esac

OUT="$(run_with "$(rows "$M" "$C" project /definitely/another/project)")"
case "$OUT" in *mattpocock-skills*) pass "foreign-project-scope-fails-closed" ;;
               *) fail "foreign-project-scope-fails-closed ($OUT)" ;; esac

# --- unanswerable is its own answer ---------------------------------------------------------------
# Reporting "not installed" when the real problem is a missing jq sends someone to reinstall a plugin
# they already have.
OUT="$(CC_TUNER_PLUGIN_LIST_CMD=false CC_TUNER_MARKETPLACE_LIST_CMD="$MKT_NONE" CLAUDE_PROJECT_DIR="$PROJECT" PATH="$ISOLATED" /bin/bash "$S" 2>&1)"; rc=$?
{ [ "$rc" -eq 1 ] && case "$OUT" in *"prerequisites are unknown"*) true ;; *) false ;; esac; } \
  && pass "unlistable-is-reported-as-unknown" || fail "unlistable-is-reported-as-unknown (rc=$rc $OUT)"

# superpowers is NOT required: a list with none of it must still pass. The regression guarded against
# is someone re-adding the check because the plugin is installed on their own machine.
OUT="$(run_with "$(rows "$M" "$C")")"
case "$OUT" in *[Ss]uperpowers*) fail "superpowers-not-required ($OUT)" ;; *) pass "superpowers-not-required" ;; esac

# --- the resolver itself --------------------------------------------------------------------------
# Its three outcomes must stay distinguishable: rows, none, and cannot-answer. Collapsing the last
# two is what makes a broken environment look like an uninstalled plugin.
r() { CC_TUNER_PLUGIN_LIST_CMD="$(as_list "$1")" bash "$RESOLVER" "$2" "$PROJECT" 2>/dev/null; }
OUT="$(r "$(rows "$M" "$C")" 'mattpocock-skills@mattpocock')"; rc=$?
{ [ "$rc" -eq 0 ] && [ "$OUT" = "$(printf '%s\t1.0.0\tuser' "$M")" ]; } \
  && pass "resolver-emits-path-version-scope" || fail "resolver-emits-path-version-scope (rc=$rc '$OUT')"

r "$(rows "$M" "$C")" 'nothing@nowhere' >/dev/null 2>&1
[ $? -eq 1 ] && pass "resolver-absent-is-rc1" || fail "resolver-absent-is-rc1"

CC_TUNER_PLUGIN_LIST_CMD=false bash "$RESOLVER" 'x@y' "$PROJECT" >/dev/null 2>&1
[ $? -eq 2 ] && pass "resolver-unanswerable-is-rc2" || fail "resolver-unanswerable-is-rc2"

# A project-scoped install is recorded for the checkout it was made in. A linked worktree of that
# checkout has the committed .claude/settings.json and so the plugin, but its own root is another
# path: from a task worktree the companion read as absent and merge.sh refused the Codex review.
# Real `git worktree add`, because the question is what git reports as the main worktree.
MAINCO="$W/mainco"; mkdir -p "$MAINCO"
( cd "$MAINCO" && git init -q -b main && git -c user.email=t@e.x -c user.name=t commit -q --allow-empty -m seed \
  && git worktree add -q -b task "$W/linked" ) || fail "worktree-fixture"
MAINCO="$(cd "$MAINCO" && pwd -P)"; LINKED="$(cd "$W/linked" && pwd -P)"
IN_MAIN="$(jq -nc --arg pp "$MAINCO" '
  [ {id:"p@p", version:"2", scope:"project", enabled:true, installPath:"/p", projectPath:$pp} ]')"
OUT="$(CC_TUNER_PLUGIN_LIST_CMD="$(as_list "$IN_MAIN")" bash "$RESOLVER" 'p@p' "$LINKED" 2>/dev/null)"
[ "$OUT" = "$(printf '/p\t2\tproject')" ] \
  && pass "resolver-finds-main-checkout-install-from-a-worktree" || fail "resolver-finds-main-checkout-install-from-a-worktree (got '$OUT')"
OUT="$(cd "$LINKED" && CC_TUNER_PLUGIN_LIST_CMD="$(as_list "$IN_MAIN")" bash "$RESOLVER" 'p@p' 2>/dev/null)"
[ "$OUT" = "$(printf '/p\t2\tproject')" ] \
  && pass "resolver-worktree-root-inferred-from-cwd" || fail "resolver-worktree-root-inferred-from-cwd (got '$OUT')"
# `local` is settings.local.json, which is not committed: the worktree does not have it.
LOCAL_MAIN="$(jq -nc --arg pp "$MAINCO" '
  [ {id:"p@p", version:"1", scope:"local", enabled:true, installPath:"/l", projectPath:$pp} ]')"
CC_TUNER_PLUGIN_LIST_CMD="$(as_list "$LOCAL_MAIN")" bash "$RESOLVER" 'p@p' "$LINKED" >/dev/null 2>&1
[ $? -eq 1 ] && pass "resolver-local-install-stays-with-its-checkout" || fail "resolver-local-install-stays-with-its-checkout"
# Another repository's worktree is still another repository.
CC_TUNER_PLUGIN_LIST_CMD="$(as_list "$IN_MAIN")" bash "$RESOLVER" 'p@p' "$PROJECT" >/dev/null 2>&1
[ $? -eq 1 ] && pass "resolver-other-repository-still-absent" || fail "resolver-other-repository-still-absent"

# Precedence: local beats project beats user, and list order must not decide it. Emitted worst-first
# here on purpose -- a resolver that returned the list as given would pass every other case.
ORDERED="$(jq -nc --arg pp "$PROJECT" '
  [ {id:"p@p", version:"3", scope:"user",    enabled:true, installPath:"/u"},
    {id:"p@p", version:"2", scope:"project", enabled:true, installPath:"/p", projectPath:$pp},
    {id:"p@p", version:"1", scope:"local",   enabled:true, installPath:"/l", projectPath:$pp} ]')"
OUT="$(r "$ORDERED" 'p@p')"
[ "$OUT" = "$(printf '/l\t1\tlocal')" ] \
  && pass "resolver-picks-the-top-install" || fail "resolver-picks-the-top-install (got '$OUT')"
# One row, not a ranked list. The first version of this assertion accepted "local,project,user" --
# it pinned the ordering and, with it, the bug: a caller handed three roots searches all three.
[ "$(printf '%s\n' "$OUT" | grep -c .)" = "1" ] \
  && pass "resolver-answers-with-one-row" || fail "resolver-answers-with-one-row (got '$OUT')"

# Three columns, always, even when a field is absent. `// empty` inside an array constructor deletes
# the element instead of blanking it, so a row without installPath emitted two columns and every
# reader shifted left -- doctor printed the scope where the version belongs. Asserted on the column
# count, because both spellings look identical until a field is missing.
NOPATH="$(jq -nc '[ {id:"p@p", version:"1.0.0", scope:"user", enabled:true} ]')"
OUT="$(r "$NOPATH" 'p@p')"
[ "$OUT" = "$(printf '\t1.0.0\tuser')" ] \
  && pass "resolver-keeps-three-columns" || fail "resolver-keeps-three-columns (got '$OUT')"

# --- a recorded projectPath that is not canonical, through the route the product uses -------------
# `claude plugin list --json` records whatever path the install was made under; every caller resolves
# its own root with `git rev-parse --show-toplevel` or `pwd -P` first. On macOS those differ for
# anything under /var, which is a symlink to /private/var -- so the project-scoped install is dropped
# and a user-scoped one answers in its place.
#
# **Run from inside a real repository, via prereq-check, not by calling the resolver with a lexical
# path.** The previous version of this assertion did exactly that, and passed while production was
# broken: no caller ever passes an unresolved path, so the branch it exercised could not run. A test
# that reaches the code by a route the product does not use is the defect this branch exists to
# remove, and it was committed here while fixing an instance of it.
# The two spellings are built here, inside the directory this suite already owns: a real repository
# and a symlink pointing at it. An earlier version reached for /var/tmp and relied on macOS having
# /var -> /private/var, skipping otherwise -- and a skip that reports PASS is a missing test claiming
# to be a passing one, so reverting the canonicalization would have stayed green on ordinary Linux.
# It also used a predictable /var/tmp/...-$$ path and then `rm -rf`'d it, which a recycled PID turns
# into someone else's directory. A symlink under $W has neither problem and needs no platform.
REAL_REPO="$W/canon-repo"; LINK_REPO="$W/linked-repo"
mkdir -p "$REAL_REPO" && ( cd "$REAL_REPO" && git init -q -b main 2>/dev/null )
if ln -s "$REAL_REPO" "$LINK_REPO" 2>/dev/null; then
  BROKEN_LOCAL="$(matt_root matt-lexical-broken engineering/code-review)"
  LEX="$(jq -nc --arg t "$BROKEN_LOCAL" --arg b "$(matt_root matt-lexical-ok)" --arg c "$C" --arg pp "$LINK_REPO" '
    [ {id:"mattpocock-skills@mattpocock", version:"9", scope:"local", enabled:true, installPath:$t, projectPath:$pp},
      {id:"mattpocock-skills@mattpocock", version:"1", scope:"user",  enabled:true, installPath:$b},
      {id:"cc-codex-triage@cc-codex-triage", version:"1", scope:"user", enabled:true, installPath:$c} ]')"
  # Entered through the symlink, so `git rev-parse --show-toplevel` hands prereq-check the physical
  # path while the recorded projectPath is the symlinked spelling -- the production shape exactly.
  OUT="$(cd "$LINK_REPO" && CC_TUNER_PLUGIN_LIST_CMD="$(as_list "$LEX")" CC_TUNER_MARKETPLACE_LIST_CMD="$MKT_NONE" PATH="$ISOLATED" /bin/bash "$S" 2>&1)"
  case "$OUT" in *code-review*) pass "non-canonical-projectPath-still-selects-the-local-install" ;;
                 *) fail "non-canonical-projectPath-still-selects-the-local-install ($OUT)" ;; esac
else
  fail "non-canonical-projectPath-still-selects-the-local-install (could not create a symlink)"
fi

# --- the false green a ranked list caused ---------------------------------------------------------
# A `local` install that will actually load but lacks the code-review skill, plus a complete `user`
# install below it. Searching every applicable root found the file somewhere and reported prereqs OK,
# while the install that loads was broken. Reproduced before the fix; this is the regression test.
BROKEN_TOP="$(matt_root matt-broken-top engineering/code-review)"
COMPLETE_BELOW="$(matt_root matt-complete-below)"
MASKED="$(jq -nc --arg t "$BROKEN_TOP" --arg b "$COMPLETE_BELOW" --arg c "$C" --arg pp "$PROJECT" '
  [ {id:"mattpocock-skills@mattpocock", version:"9", scope:"local", enabled:true, installPath:$t, projectPath:$pp},
    {id:"mattpocock-skills@mattpocock", version:"1", scope:"user",  enabled:true, installPath:$b},
    {id:"cc-codex-triage@cc-codex-triage", version:"1", scope:"user", enabled:true, installPath:$c} ]')"
OUT="$(run_with "$MASKED")"
case "$OUT" in *code-review*) pass "lower-install-cannot-mask-a-broken-top-one" ;;
               *) fail "lower-install-cannot-mask-a-broken-top-one ($OUT)" ;; esac

# --- codex decides whether cc-codex-triage is required --------------------------------------------
# Without a usable codex the review bridge cannot run, so a missing plugin is a NOTE (specs use
# `review: none:<reason>`), not a blocker -- and a complete mattpocock-skills still passes.
ONLY_MATT="$(jq -nc --arg m "$M" '[ {id:"mattpocock-skills@mattpocock", version:"1.0.0", scope:"user", enabled:true, installPath:$m} ]')"
OUT="$(run_on "$NOCODEX" "$ONLY_MATT")"; rc=$?
{ [ "$rc" -eq 0 ] && case "$OUT" in *"prereqs OK"*) true ;; *) false ;; esac; } \
  && pass "codex-absent-passes-without-triage" || fail "codex-absent-passes-without-triage (rc=$rc $OUT)"
case "$OUT" in *"NOTE: cc-codex-triage"*"review: none:"*) pass "codex-absent-is-a-note" ;; *) fail "codex-absent-is-a-note ($OUT)" ;; esac
case "$OUT" in *MISSING*) fail "codex-absent-no-missing ($OUT)" ;; *) pass "codex-absent-no-missing" ;; esac

mkdir -p "$W/out-bin"; cp "$W/codex-out/codex" "$W/out-bin/codex"
OUT="$(run_on "$W/out-bin:$NOCODEX" "$ONLY_MATT")"; rc=$?
{ [ "$rc" -eq 0 ] && case "$OUT" in *"prereqs OK"*) true ;; *) false ;; esac; } \
  && pass "codex-not-logged-in-passes-without-triage" || fail "codex-not-logged-in-passes-without-triage (rc=$rc $OUT)"
case "$OUT" in *"NOTE: cc-codex-triage"*"codex login"*) pass "codex-not-logged-in-names-login" ;; *) fail "codex-not-logged-in-names-login ($OUT)" ;; esac

# the NOTE must not hide a real blocker: matt missing still fails
OUT="$(run_on "$NOCODEX" '[]')"; rc=$?
{ [ "$rc" -eq 1 ] && case "$OUT" in *"MISSING: mattpocock-skills"*"NOTE: cc-codex-triage"*|*"NOTE: cc-codex-triage"*"MISSING: mattpocock-skills"*) true ;; *) false ;; esac; } \
  && pass "codex-absent-does-not-hide-matt" || fail "codex-absent-does-not-hide-matt (rc=$rc $OUT)"

# --- logged-in codex, triage absent: MISSING, with the install command the marketplace calls for ---
OUT="$(run_on "$CODEX_BIN:$NOCODEX" "$ONLY_MATT")"; rc=$?
[ "$rc" -eq 1 ] && pass "codex-ready-triage-absent-fails" || fail "codex-ready-triage-absent-fails (rc=$rc $OUT)"
case "$OUT" in *"/plugin marketplace add clicktronix/cc-codex-triage"*"/plugin install cc-codex-triage@cc-codex-triage"*) pass "triage-absent-adds-marketplace" ;;
               *) fail "triage-absent-adds-marketplace ($OUT)" ;; esac
case "$OUT" in *"marketplace update"*) fail "triage-absent-no-update-hint ($OUT)" ;; *) pass "triage-absent-no-update-hint" ;; esac
OUT="$(run_on "$CODEX_BIN:$NOCODEX" "$ONLY_MATT" '[{"installLocation":"/x/ct","name":"cc-codex-triage","repo":"clicktronix/cc-codex-triage","source":"github"}]')"
case "$OUT" in *"/plugin install cc-codex-triage@cc-codex-triage"*) pass "triage-marketplace-configured-installs" ;; *) fail "triage-marketplace-configured-installs ($OUT)" ;; esac
case "$OUT" in *"marketplace add clicktronix"*|*"marketplace update"*) fail "triage-marketplace-configured-no-add ($OUT)" ;; *) pass "triage-marketplace-configured-no-add" ;; esac

# an installed copy that lacks the contract is the only case for `update`
OUT="$(run_on "$CODEX_BIN:$NOCODEX" "$(rows "$M" "$(codex_root codex-stale state)")")"
case "$OUT" in *"claude plugin marketplace update cc-codex-triage"*"claude plugin update cc-codex-triage@cc-codex-triage"*) pass "triage-stale-gets-update" ;; *) fail "triage-stale-gets-update ($OUT)" ;; esac
case "$OUT" in *"marketplace add"*) fail "triage-stale-no-add ($OUT)" ;; *) pass "triage-stale-no-add" ;; esac

# --- mattpocock-skills: same split between not installed and installed-but-incomplete -------------
OUT="$(run_on "$CODEX_BIN:$NOCODEX" '[]')"
case "$OUT" in *"/plugin marketplace add mattpocock/skills"*"/plugin install mattpocock-skills@mattpocock"*) pass "matt-absent-adds-marketplace" ;; *) fail "matt-absent-adds-marketplace ($OUT)" ;; esac
OUT="$(run_on "$CODEX_BIN:$NOCODEX" '[]' '[{"installLocation":"/x/m","name":"mattpocock","repo":"mattpocock/skills","source":"github"}]')"
case "$OUT" in *"/plugin install mattpocock-skills@mattpocock"*) pass "matt-marketplace-configured-installs" ;; *) fail "matt-marketplace-configured-installs ($OUT)" ;; esac
case "$OUT" in *"marketplace add mattpocock"*) fail "matt-marketplace-configured-no-add ($OUT)" ;; *) pass "matt-marketplace-configured-no-add" ;; esac
OUT="$(run_on "$CODEX_BIN:$NOCODEX" "$(rows "$(matt_root matt-incomplete engineering/code-review)" "$C")")"
case "$OUT" in *"claude plugin marketplace update mattpocock"*"claude plugin update mattpocock-skills@mattpocock"*) pass "matt-incomplete-gets-update" ;; *) fail "matt-incomplete-gets-update ($OUT)" ;; esac
case "$OUT" in *"marketplace add"*) fail "matt-incomplete-no-add ($OUT)" ;; *) pass "matt-incomplete-no-add" ;; esac

# --- a same-named marketplace from another repository is a stop naming both sources -----------------
OUT="$(run_on "$CODEX_BIN:$NOCODEX" '[]' '[{"installLocation":"/x/m","name":"mattpocock","repo":"someone-else/skills","source":"github"}]')"; rc=$?
[ "$rc" -eq 1 ] && pass "matt-marketplace-conflict-fails" || fail "matt-marketplace-conflict-fails (rc=$rc)"
case "$OUT" in *"MISSING: mattpocock-skills"*) pass "matt-marketplace-conflict-is-missing" ;; *) fail "matt-marketplace-conflict-is-missing ($OUT)" ;; esac
case "$OUT" in *"someone-else/skills"*"expected mattpocock/skills"*) pass "matt-marketplace-conflict-names-both-sources" ;; *) fail "matt-marketplace-conflict-names-both-sources ($OUT)" ;; esac
case "$OUT" in *"/plugin install mattpocock-skills"*) fail "matt-marketplace-conflict-no-install ($OUT)" ;; *) pass "matt-marketplace-conflict-no-install" ;; esac
OUT="$(run_on "$CODEX_BIN:$NOCODEX" "$ONLY_MATT" '[{"installLocation":"/x/m","name":"cc-codex-triage","repo":"someone-else/triage","source":"github"}]')"; rc=$?
[ "$rc" -eq 1 ] && pass "triage-marketplace-conflict-fails" || fail "triage-marketplace-conflict-fails (rc=$rc)"
case "$OUT" in *"someone-else/triage"*"expected clicktronix/cc-codex-triage"*) pass "triage-marketplace-conflict-names-both-sources" ;; *) fail "triage-marketplace-conflict-names-both-sources ($OUT)" ;; esac
case "$OUT" in *"/plugin install cc-codex-triage"*) fail "triage-marketplace-conflict-no-install ($OUT)" ;; *) pass "triage-marketplace-conflict-no-install" ;; esac

# --- a disabled cc-codex-triage with a usable codex gets the enable hint ------------------------------
TRIAGE_OFF="$(jq -nc --arg m "$M" --arg c "$C" '
  [ {id:"mattpocock-skills@mattpocock", version:"1.0.0", scope:"user", enabled:true, installPath:$m},
    {id:"cc-codex-triage@cc-codex-triage", version:"1.0.0", scope:"user", enabled:false, installPath:$c} ]')"
OUT="$(run_on "$CODEX_BIN:$NOCODEX" "$TRIAGE_OFF")"; rc=$?
[ "$rc" -eq 1 ] && pass "triage-disabled-fails" || fail "triage-disabled-fails (rc=$rc)"
case "$OUT" in *"/plugin enable cc-codex-triage@cc-codex-triage"*) pass "triage-disabled-gets-the-enable-hint" ;; *) fail "triage-disabled-gets-the-enable-hint ($OUT)" ;; esac
case "$OUT" in *"/plugin install cc-codex-triage"*|*"marketplace add"*) fail "triage-disabled-no-install-hint ($OUT)" ;; *) pass "triage-disabled-no-install-hint" ;; esac

# --- a plugin list that fails on a later call is "cannot tell", never "nothing missing" ------------------
printf '%s' "$ONLY_MATT" > "$W/flaky.json"
cat > "$W/flaky.sh" <<SH
n=\$(cat "$W/flaky.n" 2>/dev/null || echo 0); n=\$((n + 1)); echo "\$n" > "$W/flaky.n"
[ "\$n" -lt 3 ] || exit 1
cat "$W/flaky.json"
SH
rm -f "$W/flaky.n"
OUT="$(CC_TUNER_PLUGIN_LIST_CMD="bash $W/flaky.sh" CC_TUNER_MARKETPLACE_LIST_CMD="echo []" PATH="$NOCODEX" CLAUDE_PROJECT_DIR="$PROJECT" /bin/bash "$S" 2>&1)"; rc=$?
{ [ "$rc" -eq 1 ] && case "$OUT" in *"cannot tell which skills"*) true ;; *) false ;; esac; } \
  && pass "flaky-list-is-not-ok" || fail "flaky-list-is-not-ok (rc=$rc $OUT)"

# --- a repository that declined Codex review ----------------------------------------------------------
# companion.sh owns the record. With it, a missing or disabled bridge is a NOTE carrying the recorded
# reason, even when codex is logged in, and a complete mattpocock-skills still passes.
OPT_PROJECT="$W/optout-project"; mkdir -p "$OPT_PROJECT/.claude/rules"; OPT_PROJECT="$(cd "$OPT_PROJECT" && pwd -P)"
printf 'cc-tuner-review: none:declined-in-setup\n' > "$OPT_PROJECT/.claude/rules/sdlc.local.md"
OUT="$(RUN_PROJECT="$OPT_PROJECT" run_on "$CODEX_BIN:$NOCODEX" "$ONLY_MATT")"; rc=$?
{ [ "$rc" -eq 0 ] && case "$OUT" in *"prereqs OK"*) true ;; *) false ;; esac; } \
  && pass "optout-passes-without-triage" || fail "optout-passes-without-triage (rc=$rc $OUT)"
case "$OUT" in *"NOTE: cc-codex-triage"*"review: none:declined-in-setup"*) pass "optout-is-a-note-with-the-recorded-reason" ;; *) fail "optout-is-a-note-with-the-recorded-reason ($OUT)" ;; esac
case "$OUT" in *MISSING*) fail "optout-no-missing ($OUT)" ;; *) pass "optout-no-missing" ;; esac
OUT="$(RUN_PROJECT="$OPT_PROJECT" run_on "$CODEX_BIN:$NOCODEX" "$TRIAGE_OFF")"; rc=$?
[ "$rc" -eq 0 ] && pass "optout-disabled-triage-passes" || fail "optout-disabled-triage-passes (rc=$rc $OUT)"
# the opt-out never hides a real blocker
OUT="$(RUN_PROJECT="$OPT_PROJECT" run_on "$CODEX_BIN:$NOCODEX" '[]')"; rc=$?
{ [ "$rc" -eq 1 ] && case "$OUT" in *"MISSING: mattpocock-skills"*) true ;; *) false ;; esac; } \
  && pass "optout-does-not-hide-matt" || fail "optout-does-not-hide-matt (rc=$rc $OUT)"

exit $fails
