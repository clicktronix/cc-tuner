#!/usr/bin/env bash
# Are the companion plugins this flow depends on installed, enabled, and carrying the contracts it
# needs? Exit 0 if so; otherwise 1, naming each miss with the command that fixes it.
#
# This is a setup-time capability check, and it lives beside doctor.sh because that is what it is. It
# spent its life under scripts/execute-task/ as part of a run-state machine that no longer exists,
# and kept that address and an `execute_task_` prefix after everything around it was deleted -- a
# directory named for a subsystem that is gone is a wrong answer to "where does this belong".
#
# Which installation applies is asked once, of scripts/setup/plugin-here.sh, which doctor.sh also
# uses. It used to be asked twice: doctor read `claude plugin list --json`, this script parsed
# `~/.claude/plugins/installed_plugins.json` by hand, and the two answers had already diverged --
# doctor skipped `enabled: false`, this did not, so a disabled plugin passed the preflight and then
# failed to load the very command the run depends on.
#
# Presence is not the whole question. `plugin-here.sh` answers "installed and enabled for this repo";
# the content checks below answer "and does that copy implement the contract", which no version
# number can. Declarative plugin dependencies in plugin.json would replace the first half once the
# upstream repositories tag releases as {plugin-name}--v{version} -- measured on 2026-08-14, neither
# cc-codex-triage (no tags at all) nor mattpocock/skills (v1.2.3) publishes them.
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

# root_of <plugin-id> -- the install path that applies here, or empty.
#
# One install, never a search across several. An earlier version looped over every applicable root
# and passed if a file turned up in any of them, which reported `prereqs OK` for a `local` install
# missing the code-review skill because a `user` install two rows down still had it. Only the top
# install loads, so a check satisfied by a lower one is checking files nothing will read.
# Asked of companion.sh, because a companion may be installed under more than one marketplace id.
root_of() { bash "$COMPANION" root "$1" "$PROJECT_ROOT" 2>/dev/null; }

# has_file <plugin-id> <relative path> -- does the applicable install carry this file?
# A companion skill is found by its directory name anywhere under the plugin's skills/, not by an
# internal path: mattpocock-skills has already moved skills between category folders once, and every
# move turned into a false MISSING.
has_skill() {
  local root; root="$(root_of "$1")"
  [ -n "$root" ] && [ -d "$root/skills" ] \
    && [ -n "$(find "$root/skills" -path "*/$2/SKILL.md" -print 2>/dev/null | head -n 1)" ]
}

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
update_of() { printf '/plugin marketplace update %s\n/plugin update %s\n' "${FOUND_ID#*@}" "$FOUND_ID"; }
# show <label> <commands>: one command stays on the label's line; several go one per line, because a
# slash command takes the rest of its line as arguments and cannot be chained.
show() {
  case "$2" in
    *$'\n'*) printf '  %s:\n' "$1"; printf '%s\n' "$2" | sed 's/^/    /' ;;
    *) printf '  %s: %s\n' "$1" "$2" ;;
  esac
}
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

# mattpocock-skills: /cc-tuner:spec grills with `grilling` + `domain-modeling`, and /cc-tuner:run
# reviews the candidate SHA with `/mattpocock-skills:code-review`. This replaced the old superpowers
# requirement, which gated skills that neither command invokes any more — blocking runs that did not
# need it while letting the dependency they DO need go unchecked until the review step of an
# unattended run.
#
# Not installed and installed-but-incomplete are different findings with different commands: `update`
# fixes a stale copy and fails on a plugin that was never installed.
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
else
  while IFS='|' read -r skill purpose; do
    if ! has_skill "$MP" "$skill"; then
      echo "MISSING: mattpocock-skills $skill skill ($purpose)" >&2
      show update "$MP_UPDATE" >&2
      missing=1
    fi
  done <<'EOF'
grilling|/spec grilling pass
domain-modeling|/spec vocabulary pass
codebase-design|/spec design step
code-review|the review layer /cc-tuner:run requires
diagnosing-bugs|the fix-the-class step of delivery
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
      echo "MISSING: cc-codex-triage is installed but disabled for this repo (the required-review gate in /cc-tuner:run; codex is logged in)" >&2
    else
      echo "MISSING: cc-codex-triage (the required-review gate in /cc-tuner:run; codex is logged in)" >&2
    fi
    fix_line "$CT"
  fi
  missing=1
fi

if [ "$missing" -eq 0 ]; then echo "prereqs OK"; else exit 1; fi
