#!/usr/bin/env bash
# Which installation of a plugin applies to THIS repository?
#
#   plugin-here.sh [--with-disabled] <plugin-id> [project-root]
#
# Prints exactly ONE row -- the installation that applies -- tab separated:
#
#   <installPath><TAB><version><TAB><scope>
#
# Exit 0 with the row, 1 with none, 2 when the question cannot be answered at all (no `claude`, no
# `jq`). "Cannot answer" is deliberately not the same as "not installed": a caller that treats them
# alike reports a missing plugin to someone whose only problem is a missing `jq`.
#
# One row, not a list: only the top install loads, so a caller handed several could check files that
# will never be read. `claude plugin list --json` returns one row per installation with no `active`
# field, so the selection rule lives here.
#
# Total order, not list order: local, then project, then user (a `managed` install applies everywhere, like a
# user one), matching the scope precedence Claude
# Code applies to settings. Grouping any two of them would leave the choice to row order, so two
# readers of one list could pick different installs and both be "right". A row scoped to a different
# project cannot answer for this repository at all; a project row of the main checkout answers for
# its linked worktrees.
#
# `enabled: false` is excluded. A disabled plugin does not load its commands, so a check that reports
# it as present greenlights a run whose gate will never fire.
#
# `--with-disabled` keeps disabled rows and prints a fourth column, `enabled` or `disabled`, so a caller
# can tell "disabled here" (`/plugin enable`) from "absent" (install). The scope rule is the same one,
# project path included -- a disabled install belonging to another project is not this repository's to
# enable. Enabled rows still come first: an applicable enabled install answers exactly as it does without
# the flag, and a disabled row answers only when no enabled one applies, so the two modes can never
# disagree about whether the plugin is installed. Without the flag the output is unchanged.
#
# CC_TUNER_PLUGIN_LIST_CMD overrides the source command, which is how the tests install a fixture.
# bash 3.2 compatible: macOS ships 3.2.57.
set -u

WITH_DISABLED=""
if [ "${1:-}" = "--with-disabled" ]; then WITH_DISABLED=1; shift; fi

ID="${1:-}"
[ -n "$ID" ] || { printf 'plugin-here: usage: plugin-here.sh [--with-disabled] <plugin-id> [project-root]\n' >&2; exit 2; }

PROJECT="${2:-}"
if [ -z "$PROJECT" ]; then
  PROJECT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
  [ -n "$PROJECT" ] || PROJECT="$PWD"
fi
# Canonicalized once here, and so is every candidate's `projectPath`: on macOS a repo under /var/tmp is
# recorded lexically and reported canonically under /private/var/tmp, so the comparison is between two
# canonical paths.
PROJECT="$(CDPATH='' cd -- "$PROJECT" 2>/dev/null && pwd -P)" || PROJECT="$PROJECT"
# A project-scoped install is recorded for the checkout it was made in, and its enabling line is in
# the committed .claude/settings.json, so a linked worktree of that checkout has the plugin too. The
# main worktree is git's first entry; it is this directory itself outside a linked worktree.
MAIN="$(git -C "$PROJECT" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p')"
[ -z "$MAIN" ] || MAIN="$(CDPATH='' cd -- "$MAIN" 2>/dev/null && pwd -P)" || MAIN=""

command -v jq >/dev/null 2>&1 || { printf 'plugin-here: jq is required\n' >&2; exit 2; }

LIST="$(${CC_TUNER_PLUGIN_LIST_CMD:-claude plugin list --json} 2>/dev/null)" || LIST=""
[ -n "$LIST" ] || { printf 'plugin-here: could not list installed plugins\n' >&2; exit 2; }

# Candidates in precedence order, scope filtering left to the walk. `// ""` on every field, never
# `// empty`: inside an array constructor `empty` DELETES the element rather than yielding a blank
# one, so a row with no installPath emitted three columns instead of four and every reader shifted.
CANDIDATES="$(printf '%s' "$LIST" | jq -r --arg id "$ID" --arg all "$WITH_DISABLED" '
  [ .[]? | select(.id == $id and ($all != "" or .enabled != false)) ]
  | sort_by([ (if .enabled == false then 1 else 0 end),
              (if .scope == "local" then 0 elif .scope == "project" then 1 else 2 end) ])
  | .[] | [ (.installPath // ""), (.version // ""), (.scope // ""), (.projectPath // ""),
            (if .enabled == false then "disabled" else "enabled" end) ] | @tsv
' 2>/dev/null)" || {
  printf 'plugin-here: could not read the installed-plugin list\n' >&2; exit 2
}

while IFS= read -r row; do
  [ -n "$row" ] || continue
  # Split by parameter expansion. `read -r a b c d` with IFS set to tab collapses empty fields and
  # shifts the rest left, because tab is one of the default IFS whitespace characters.
  path="${row%%	*}";  rest="${row#*	}"
  ver="${rest%%	*}";  rest="${rest#*	}"
  scope="${rest%%	*}"; rest="${rest#*	}"
  ppath="${rest%%	*}"; state="${rest#*	}"

  case "$scope" in
    user|managed) ;;
    project|local)
      [ -n "$ppath" ] || continue
      # Resolve the recorded path the same way the caller's was resolved. A path that no longer
      # exists cannot be canonicalized, so it falls back to the literal comparison rather than
      # matching everything.
      preal="$(CDPATH='' cd -- "$ppath" 2>/dev/null && pwd -P)" || preal="$ppath"
      # `local` is settings.local.json, which is not committed and so not in a linked worktree.
      [ "$preal" = "$PROJECT" ] || { [ "$scope" = project ] && [ -n "$MAIN" ] && [ "$preal" = "$MAIN" ]; } || continue
      ;;
    *) continue ;;
  esac

  if [ -n "$WITH_DISABLED" ]; then
    printf '%s\t%s\t%s\t%s\n' "$path" "$ver" "$scope" "$state"
  else
    printf '%s\t%s\t%s\n' "$path" "$ver" "$scope"
  fi
  exit 0
done <<EOF
$CANDIDATES
EOF

exit 1
