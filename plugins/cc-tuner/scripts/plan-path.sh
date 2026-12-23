#!/usr/bin/env bash
# The one place a branch turns into a plan path.
#
# `/cc-tuner:spec` writes the plan, `/cc-tuner:run` reads it, and the SessionStart hook restores from
# it. Three callers deriving the same slug independently is a second parser for one question, and they
# would part company on the first branch name carrying a slash or a capital.
#
#   plan-path.sh create    prints the canonical path for a plan that does not exist yet
#   plan-path.sh resolve   prints the one plan in HEAD for this branch (or on disk with --local-only)
#   plan-path.sh pattern   prints the repository-relative plan-path pattern used by delivery checks
#   plan-path.sh spec-dir  prints the directory `/cc-tuner:spec` writes specs into (never task-plans/)
#
# Fail-closed on both ends. `resolve` refusing zero matches and refusing two is the whole point: no
# match may mean no plan or a renamed branch, two matches mean two plans with equal claim, and a
# resolver that picks one is a resolver that is quietly wrong some of the time.
#
# bash 3.2 compatible: macOS ships 3.2.57.
set -u

MODE="${1:-}"
LOCAL_ONLY=0
die() { printf 'plan-path: %s\n' "$1" >&2; exit 1; }
# Resolved before any cd: a relative $0 names this file only from the caller's directory.
SELF_DIR="$(CDPATH='' cd "$(dirname "$0")" && pwd)" || die "cannot locate plan-path.sh"

case "$MODE:$#:${2:-}" in
  resolve:2:--local-only) LOCAL_ONLY=1 ;;
  create:1:|resolve:1:|pattern:1:|spec-dir:1:) ;;
  *) die "usage: plan-path.sh create|resolve [--local-only]|pattern|spec-dir" ;;
esac

# This is path grammar, not repository state. Keep it usable before resolving a checkout so callers
# do not need to copy the docs/wiki rule or invent a fake branch merely to ask what a plan looks like.
if [ "$MODE" = "pattern" ]; then
  printf '^(docs|wiki)/task-plans/.*\\.md$\n'
  exit 0
fi

# Plans live in <root>/task-plans/, apart from the specs in <root>/PLANS: sharing a folder would let
# a spec and a plan with the same date and slug collide. `resolve` reads both roots; `create` writes
# where `spec-dir` points.

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || die "not a git repository"
cd "$ROOT" || die "cannot enter $ROOT"

# The root is wiki/ when git tracks files under it, docs/ otherwise. The docs pointer (`docs: <path>`
# in sdlc.local.md) overrides that; only docs/ and wiki/ can hold specs, since merge.sh and the plan
# grammar know those two, so any other pointer keeps the guess.
plans_root() { # sets PLANS_ROOT
  PLANS_ROOT=docs
  if git ls-files -- wiki 2>/dev/null | grep -q /; then PLANS_ROOT=wiki; fi
  POINTER="$(bash "$SELF_DIR/setup/docs-pointer.sh" .)" || die "cannot read the docs pointer"
  case "${POINTER%%/*}" in docs|wiki) PLANS_ROOT="${POINTER%%/*}" ;; esac
}

if [ "$MODE" = "spec-dir" ]; then
  plans_root
  # <root>/PLANS, in whatever case the repository already tracks. Only a directory named exactly
  # "plans" in some case counts: a substring pathspec such as 'docs/*lans*' crosses `/` and matches
  # docs/task-plans/<file>. Tracked entries decide first (git is case-sensitive, a laptop is not),
  # then the working tree, then the default spelling.
  name="$(git ls-files -- "$PLANS_ROOT" 2>/dev/null \
    | awk -F/ 'NF >= 3 && tolower($2) == "plans" { print $2; exit }')"
  if [ -z "$name" ] && [ -d "$PLANS_ROOT" ]; then
    for d in "$PLANS_ROOT"/*; do
      [ -d "$d" ] || continue
      case "$(basename "$d" | tr 'A-Z' 'a-z')" in plans) name="$(basename "$d")"; break ;; esac
    done
  fi
  printf '%s/%s\n' "$PLANS_ROOT" "${name:-PLANS}"
  exit 0
fi

BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)" || die "cannot read the current branch"
[ "$BRANCH" != "HEAD" ] || die "detached HEAD has no branch to key a plan to"

# lowercase, anything outside [a-z0-9] becomes a separator, runs collapse, ends trimmed.
SLUG="$(printf '%s' "$BRANCH" \
  | tr 'A-Z' 'a-z' \
  | sed -e 's/[^a-z0-9]/-/g' -e 's/--*/-/g' -e 's/^-//' -e 's/-$//')"
[ -n "$SLUG" ] || die "branch '$BRANCH' has no usable slug"

# The date prefix is matched by shape, not by wildcard: `*-main.md` would also match another
# branch's `2026-08-13-rewrite-main.md`.
NAME="????-??-??-$SLUG.md"
LOOKED="{docs,wiki}/task-plans/$NAME"

committed_plans() {
  set -o pipefail
  git ls-tree -z "$REV" -- docs/task-plans/ wiki/task-plans/ | while IFS= read -r -d '' entry; do
    path="${entry#*$'\t'}"
    case "$entry" in
      '100644 blob '*|'100755 blob '*) ;;
      *) continue ;;
    esac
    case "$path" in docs/task-plans/$NAME|wiki/task-plans/$NAME) printf '%s\n' "$path" ;; esac
  done
}

case "$MODE" in
  create)
    # A second plan for one branch is the ambiguity `resolve` refuses; failing here is cheaper than
    # failing later in a hook. Untracked files count too: the caller's Write would overwrite them.
    existing="$(git ls-files -- "docs/task-plans/$NAME" "wiki/task-plans/$NAME" 2>/dev/null)"
    for f in docs/task-plans/$NAME wiki/task-plans/$NAME; do
      [ -e "$f" ] || continue
      case "$existing" in *"$f"*) ;; *) existing="${existing:+$existing
}$f (untracked)" ;; esac
    done
    if [ -n "$existing" ]; then
      printf 'plan-path: a plan for %s already exists:\n' "$BRANCH" >&2
      printf '%s\n' "$existing" | sed 's/^/  /' >&2
      printf 'edit it, or remove it first.\n' >&2
      exit 1
    fi
    plans_root
    DIR="$PLANS_ROOT/task-plans"
    # Create the directory, so the caller can write the path at once.
    mkdir -p "$DIR" || die "cannot create $DIR"
    printf '%s/%s-%s.md\n' "$DIR" "$(date -u +%Y-%m-%d)" "$SLUG"
    ;;
  resolve)
    found=""
    if [ "$LOCAL_ONLY" -eq 1 ]; then
      for path in docs/task-plans/$NAME wiki/task-plans/$NAME; do
        [ -f "$path" ] && [ ! -L "$path" ] || continue
        found="${found:+$found
}$path"
      done
      missing="no local plan"
    else
      REV="$(git rev-parse --verify HEAD 2>/dev/null)" || die "cannot read HEAD"
      # ls-tree takes literal directory pathspecs. Match the canonical basename ourselves and read
      # NUL records so unrelated filenames cannot be quoted or mistaken for plans.
      found="$(committed_plans)" || die "cannot list plans in HEAD"
      missing="no committed plan"
    fi
    n="$(printf '%s' "$found" | grep -c . )"
    case "$n" in
      1) printf '%s\n' "$found" ;;
      0) die "$missing for branch '$BRANCH' (looked for $LOOKED)" ;;
      *)
        printf 'plan-path: %s plans claim branch %s:\n' "$n" "$BRANCH" >&2
        printf '%s\n' "$found" | sed 's/^/  /' >&2
        exit 1
        ;;
    esac
    ;;
esac
