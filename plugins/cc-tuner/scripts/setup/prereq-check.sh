#!/usr/bin/env bash
# Are the companion plugins this flow depends on installed, enabled, and carrying the contracts it
# needs? Exit 0 if so; otherwise 1, naming each miss with the command that fixes it.
#
# Which installation applies is plugin-here.sh's answer, shared with doctor.sh. The checks below ask
# whether that copy carries the contract the flow calls, which no version number can say.
#
# bash 3.2 compatible: macOS ships 3.2.57.
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
PLUGIN_HERE="$HERE/plugin-here.sh"
COMPANION="$HERE/companion.sh"
TAB="$(printf '\t')"
missing=0

PROJECT_ROOT="${CLAUDE_PROJECT_DIR:-$PWD}"
PROJECT_ROOT="$(git -C "$PROJECT_ROOT" rev-parse --show-toplevel 2>/dev/null \
  || (CDPATH='' cd -- "$PROJECT_ROOT" 2>/dev/null && pwd -P) || true)"

# rc=2 from the resolver means the question could not be answered, which is reported as its own
# failure rather than as "not installed": telling someone to reinstall a plugin they already have,
# because `jq` is missing, sends them to fix the wrong thing.
UNANSWERABLE=""
bash "$PLUGIN_HERE" 'cc-tuner@cc-tuner' "$PROJECT_ROOT" >/dev/null 2>&1
[ $? -ne 2 ] || UNANSWERABLE=1
if [ -n "$UNANSWERABLE" ]; then
  echo "MISSING: cannot list installed plugins, so the prerequisites are unknown" >&2
  echo "  needs: jq, and a 'claude' on PATH (or CC_TUNER_PLUGIN_LIST_CMD)" >&2
  exit 1
fi

# Which plugin is installed, disabled or absent, and the command that fixes it, are companion.sh's
# answers, shared with doctor.sh and the setup node; so are codex's state and the repository's opt-out
# of Codex review. This script keeps only what is its own: whether the installed copy carries the
# contract the flow needs.
#
# state_of <id>: ST is installed | disabled | absent | unknown; FOUND_ID is the accepted id that is
# installed (the companion's own id when none is).
state_of() {
  local out; out="$(bash "$COMPANION" state "$1" "$PROJECT_ROOT" 2>/dev/null)"
  ST="${out%%$TAB*}"; FOUND_ID="$1"
  case "$ST" in installed|disabled) FOUND_ID="${out##*$TAB}" ;; esac
}
# update_of: the command that updates the installed copy, from its own marketplace.
update_of() { printf 'claude plugin marketplace update %s\nclaude plugin update %s\n' "${FOUND_ID#*@}" "$FOUND_ID"; }
# show <label> <commands>: one line per command, each starting with the label. A slash command takes the
# rest of its line as arguments, so commands are never chained; callers grep for '^  <label>: '.
show() { printf '%s\n' "$2" | sed "s/^/  $1: /"; }
# fix_line <id>: the fix for a plugin that is not usable here, as the line printed under its MISSING --
# `install:` or `enable:` with the command, or the conflict text when a same-named marketplace comes
# from another repository (nothing to run, so no label).
fix_line() {
  local fix
  fix="$(bash "$COMPANION" hint "$1" "$PROJECT_ROOT" 2>&1)"
  case $? in
    0) if [ "$ST" = disabled ]; then show enable "$fix" >&2; else show install "$fix" >&2; fi ;;
    3) echo "  $fix" >&2 ;;
  esac
}

# mattpocock-skills: not installed and installed-but-incomplete are different findings with different
# commands: `update` fixes a stale copy and fails on a plugin that was never installed.
MP='mattpocock-skills@mattpocock'
state_of "$MP"
MP_UPDATE="$(update_of)"
if [ "$ST" != installed ]; then
  if [ "$ST" = disabled ]; then
    echo "MISSING: mattpocock-skills is installed but disabled for this repo (skills: grilling, domain-modeling, codebase-design, code-review, diagnosing-bugs)" >&2
  else
    echo "MISSING: mattpocock-skills (skills: grilling, domain-modeling, codebase-design, code-review, diagnosing-bugs)" >&2
  fi
  fix_line "$MP"
  missing=1
elif ! MP_GONE="$(bash "$COMPANION" missing-skills "$MP" "$PROJECT_ROOT")"; then
  echo "MISSING: cannot tell which skills the installed mattpocock-skills carries; run this check again" >&2
  missing=1
else
  while IFS="$TAB" read -r skill purpose; do
    [ -n "$skill" ] || continue
    echo "MISSING: mattpocock-skills $skill skill ($purpose)" >&2
    show update "$MP_UPDATE" >&2
    missing=1
  done <<EOF
$MP_GONE
EOF
fi

# cc-codex-triage only drives codex, so it is required only where the review bridge can run: codex
# usable and the repository not opted out of Codex review. Otherwise specs say `review: none:<reason>`
# and the missing bridge is a NOTE, not a blocker -- a machine without codex, or a repository that
# declined it, has nothing to fix.
CT='cc-codex-triage@cc-codex-triage'
CT_REVIEW="$(bash "$COMPANION" review "$PROJECT_ROOT")"
if [[ "$CT_REVIEW" == none:* ]]; then
  echo "NOTE: cc-codex-triage review bridge is off — $(bash "$COMPANION" why "$PROJECT_ROOT"); specs use review: $CT_REVIEW"
elif [ "$CT_REVIEW" != codex ]; then
  state_of "$CT"
  if [ "$ST" = installed ]; then
    echo "MISSING: cc-codex-triage with the required-review contract (the installed copy lacks --required, check, begin --integration or --closing, or renew --by or --rounds)" >&2
    show update "$(update_of)" >&2
  else
    if [ "$ST" = disabled ]; then
      echo "MISSING: cc-codex-triage is installed but disabled for this repo (the required-review gate in /cc-tuner:delivery; codex is logged in)" >&2
    else
      echo "MISSING: cc-codex-triage (the required-review gate in /cc-tuner:delivery; codex is logged in)" >&2
    fi
    fix_line "$CT"
  fi
  missing=1
fi

if [ "$missing" -eq 0 ]; then echo "prereqs OK"; else exit 1; fi
