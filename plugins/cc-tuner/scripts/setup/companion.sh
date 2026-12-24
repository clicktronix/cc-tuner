#!/usr/bin/env bash
# The facts about the companion plugins cc-tuner depends on, in one place.
#
#   companion.sh table [plugin-id]
#   companion.sh codex
#   companion.sh codex-error
#   companion.sh review [repo-root]
#   companion.sh why [repo-root]
#   companion.sh optout [repo-root]
#   companion.sh state <plugin-id> [repo-root]
#   companion.sh root  <plugin-id> [repo-root]
#   companion.sh hint  <plugin-id> [repo-root]
#   companion.sh missing-skills <plugin-id> [repo-root]
#   companion.sh commands <plugin-id>
#
#   table   TSV, one row per companion: <id> <marketplace> <source> <needed-by> <also>. <id> names the
#           companion everywhere and is the one offered for install; <also> is a comma-separated list
#           of other `plugin@marketplace` ids under which the same plugin counts as installed (empty
#           when there is none): mattpocock-skills is also distributed by claude-plugins-official.
#   codex   ready on success of `codex login status`, config on a configuration error, nologin on other failures,
#           absent when codex is not on PATH.
#   codex-error  first configuration error line with $HOME as ~; exit 1 if none.
#   review  Prints the spec value (codex or none:<reason>), exit 0. The bridge counts only when its usage
#           line carries what delivery calls: begin --integration and --closing, check, renew --by and
#           --rounds. With usable Codex but an
#           unavailable bridge, prints setup:<state>, exit 2; settle setup before approving a spec.
#   why     Explains an unavailable or declined review.
#   optout  the reason this repository recorded for declining Codex review, exit 0; exit 1 when it did
#           not. Recorded as one line, `cc-tuner-review: none:<reason>`, in
#           <repo>/.claude/rules/sdlc.local.md (the last such line wins).
#   state   installed | disabled | absent | unknown, with `<TAB><version><TAB><scope><TAB><found-id>`
#           after the first two; exit 0, 0, 1, 2. <found-id> is the accepted id that is installed. Each
#           accepted id is asked of plugin-here.sh --with-disabled, so the scope and project rules are
#           the resolver's own; an enabled copy under any accepted id wins over a disabled one.
#   root    the install path of the enabled copy, exit 0; nothing and exit 1 when there is none
#           (absent or disabled), 2 when it cannot be told.
#   missing-skills  one line `<skill><TAB><what needs it>` for each skill the flow calls that the installed copy
#           lacks; every one when it is not installed. A skill is found by its directory name under skills/.
#   commands  the two `/plugin` lines that install the companion from nothing, from the table alone.
#   hint    the one command that fixes the state, in `/plugin` form: `/plugin enable <found-id>` for a
#           disabled copy; `/plugin install <id>` when the marketplace is configured from the expected
#           repository; the two lines `/plugin marketplace add <source>` and `/plugin install <id>` when
#           it is not configured at all (a slash command takes the rest of its line as arguments, so the
#           two are never joined). Nothing for an installed plugin. A marketplace of that name configured
#           from a DIFFERENT repository is exit 3 with `CONFLICT: ...` on stderr and nothing on stdout.
#
# Exit 2 on a usage error or when the question cannot be answered (no `jq`, no plugin list).
#
# One owner for the companion table, the codex test with its two reason strings, the opt-out and the
# install hint. A marketplace counts as configured only when its name AND its repo match; a name match
# from another repo is a stop that names both sources, not an install.
#
# An unreadable marketplace list counts as "not configured": the add step is the safe one to repeat.
# `marketplace update` and `plugin update` presuppose both a marketplace and an install, so offering
# them to someone with neither fails naming a marketplace they never added.
#
# Seams: CC_TUNER_PLUGIN_LIST_CMD (read by plugin-here.sh) and CC_TUNER_MARKETPLACE_LIST_CMD (default
# `claude plugin marketplace list --json`) stand in for the real commands in tests.
# Only bash, git, jq, find, grep, sed and head: doctor runs this on a minimal PATH. bash 3.2 compatible:
# macOS ships 3.2.57.
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
TAB="$(printf '\t')"

table() {
  printf '%s\t%s\t%s\t%s\t%s\n' \
    'mattpocock-skills@mattpocock' 'mattpocock' 'mattpocock/skills' \
    'grilling + domain-modeling + codebase-design in /cc-tuner:spec; pr, code-review + diagnosing-bugs in /cc-tuner:delivery' \
    'mattpocock-skills@claude-plugins-official'
  printf '%s\t%s\t%s\t%s\t%s\n' \
    'cc-codex-triage@cc-codex-triage' 'cc-codex-triage' 'clicktronix/cc-codex-triage' \
    'required-review gate in /cc-tuner:delivery' \
    ''
}

# col <plugin-id> <1-5> -> that column of the id's table row; empty when the id is not a companion.
col() {
  local row rest f i
  while IFS= read -r row; do
    [ "${row%%$TAB*}" = "$1" ] || continue
    rest="$row"; i=1
    while [ "$i" -lt "$2" ]; do rest="${rest#*$TAB}"; i=$((i + 1)); done
    f="${rest%%$TAB*}"
    printf '%s' "$f"
    return 0
  done <<EOF
$(table)
EOF
  return 1
}

usage() { printf 'companion: usage: companion.sh table [plugin-id] | codex | codex-error | review|why|optout [repo-root] | state|root|hint|missing-skills <plugin-id> [repo-root] | commands <plugin-id>\n' >&2; exit 2; }

root_of() { # root_of [repo-root]
  local r="${1:-}"
  if [ -z "$r" ]; then
    r="$(git rev-parse --show-toplevel 2>/dev/null || true)"
    [ -n "$r" ] || r="$PWD"
  fi
  printf '%s' "$r"
}

# in_repo <dir> <command...>: codex reads the config of its working directory. Run in the caller's directory if
# it lies in the repo rooted at <dir>, else in <dir>.
in_repo() {
  local d="$1" top; shift
  if [ -n "$d" ] && [ -d "$d" ]; then
    top="$(CDPATH= cd "$d" 2>/dev/null && pwd -P)" || { "$@"; return; }
    [ "$(git -C "$PWD" rev-parse --show-toplevel 2>/dev/null)" = "$top" ] && { "$@"; return; }
    ( CDPATH= cd "$top" && "$@" )
  else "$@"; fi
}

# codex_config_error [dir]: the first Codex configuration error, with the home path replaced by ~.
codex_config_error() {
  local out line tilde='~' h="${CC_TUNER_HOME:-${HOME:-}}"
  out="$(in_repo "${1:-}" codex login status 2>&1)" && return 1
  line="$(printf '%s\n' "$out" | grep -m1 'Error loading configuration')" || return 1
  [ -z "$h" ] || line="${line//"$h"/$tilde}"
  printf '%.300s\n' "$line"
}

codex_state() { # codex_state [dir]
  command -v codex >/dev/null 2>&1 || { echo absent; return; }
  if in_repo "${1:-}" codex login status >/dev/null 2>&1; then echo ready
  elif codex_config_error "${1:-}" >/dev/null; then echo config
  else echo nologin; fi
}

optout_reason() { # optout_reason <repo-root> -> the recorded reason, rc 0; rc 1 when none
  local f="$1/.claude/rules/sdlc.local.md" line
  [ -f "$f" ] || return 1
  line="$(grep '^cc-tuner-review: none:.' "$f" 2>/dev/null | sed -n '$p' | sed 's/[[:space:]]*$//')"
  [ -n "$line" ] || return 1
  printf '%s' "${line#cc-tuner-review: none:}"
}

cmd_review() { # review <repo-root>; $2 = reason | sentence
  local reason
  if reason="$(optout_reason "$1")"; then
    if [ "$2" = reason ]; then printf 'none:%s\n' "$reason"; else printf 'this repository opted out of Codex review (%s)\n' "$reason"; fi
    return 0
  fi
  case "$(codex_state "$1")" in
    absent)  if [ "$2" = reason ]; then echo 'none:codex-not-installed'; else echo 'codex is not on PATH'; fi ;;
    nologin) if [ "$2" = reason ]; then echo 'none:codex-not-logged-in'; else echo 'codex is not logged in (run: codex login)'; fi ;;
    config)  if [ "$2" = reason ]; then echo 'none:codex-config-error'; else echo "codex cannot load its configuration ($(codex_config_error "$1"))"; fi ;;
    ready)
      local bridge rc state root usage
      bridge="$(resolve 'cc-codex-triage@cc-codex-triage' "$1")"; rc=$?
      case "$rc:$bridge" in
        0:*"${TAB}disabled${TAB}"*) state=disabled ;;
        0:*) root="${bridge%%$TAB*}"
          state=incompatible
          if [ -n "$root" ] && [ -r "$root/scripts/review-state.sh" ] &&
             grep -qF -- '--required' "$root/commands/review.md" 2>/dev/null; then
            # With no arguments the companion prints its public CLI usage without opening a thread.
            usage="$(bash "$root/scripts/review-state.sh" 2>&1)"
            if [[ "$usage" == *--integration* && "$usage" == *--closing* && "$usage" == *--rounds* ]] &&
               printf '%s\n' "$usage" | grep -Eq '(^|[[:space:]|])check <thread>' &&
               printf '%s\n' "$usage" | grep -Eq '(^|[[:space:]|])renew <thread> --by'; then
              [ "$2" != reason ] || echo codex
              return 0
            fi
          fi ;;
        1:*) state=absent ;;
        *) state=unknown ;;
      esac
      if [ "$2" = reason ]; then echo "setup:$state"; else echo "review bridge $state"; fi
      return 2 ;;
  esac
}

# resolve <id> <repo-root>: which accepted id of this companion is installed here. Prints that
# install's plugin-here row with the id appended (path, version, scope, enabled|disabled, id).
# rc 0 found, 1 none, 2 cannot tell. An enabled copy under any accepted id wins over a disabled one:
# the plugin loads either way, and its skills are addressed by plugin name, not by marketplace.
resolve() {
  local ids id row rc disabled=""
  ids="$1,$(col "$1" 5)"
  local IFS=,
  for id in $ids; do
    [ -n "$id" ] || continue
    row="$(bash "$HERE/plugin-here.sh" --with-disabled "$id" "$2" 2>/dev/null)"; rc=$?
    case "$rc" in
      0) case "$row" in
           *"${TAB}disabled") [ -n "$disabled" ] || disabled="$row$TAB$id" ;;
           *) printf '%s\t%s\n' "$row" "$id"; return 0 ;;
         esac ;;
      1) ;;
      *) return 2 ;;
    esac
  done
  [ -n "$disabled" ] || return 1
  printf '%s\n' "$disabled"
}

cmd_state() { # state <id> <repo-root>
  local row rc rest
  [ -n "$(col "$1" 2)" ] || { printf 'companion: %s is not a companion plugin\n' "$1" >&2; exit 2; }
  row="$(resolve "$1" "$2")"
  rc=$?
  case "$rc" in
    0) ;;
    1) echo absent; return 1 ;;
    *) echo unknown; return 2 ;;
  esac
  # Parameter expansion, not `read` with a tab IFS, which collapses an empty installPath and shifts
  # every column left.
  rest="${row#*$TAB}"
  local ver="${rest%%$TAB*}"; rest="${rest#*$TAB}"
  local scope="${rest%%$TAB*}"; rest="${rest#*$TAB}"
  local en="${rest%%$TAB*}" found="${rest#*$TAB}"
  if [ "$en" = disabled ]; then
    printf 'disabled\t%s\t%s\t%s\n' "$ver" "$scope" "$found"
  else
    printf 'installed\t%s\t%s\t%s\n' "$ver" "$scope" "$found"
  fi
  return 0
}

cmd_root() { # root <id> <repo-root>
  local row
  [ -n "$(col "$1" 2)" ] || { printf 'companion: %s is not a companion plugin\n' "$1" >&2; exit 2; }
  row="$(resolve "$1" "$2")" || return $?
  case "$row" in *"${TAB}disabled${TAB}"*) return 1 ;; esac
  printf '%s\n' "${row%%$TAB*}"
}

# required_skills <id>: `<skill>|<what needs it>` per line, for a companion whose skills the flow calls.
required_skills() {
  case "$1" in
    mattpocock-skills@mattpocock) printf '%s\n' \
      'grilling|/spec grilling pass' \
      'domain-modeling|/spec vocabulary pass' \
      'codebase-design|/spec design step' \
      'code-review|the review layer /cc-tuner:delivery requires' \
      'diagnosing-bugs|the fix-the-class step of delivery' ;;
  esac
}

cmd_missing_skills() { # missing-skills <id> <repo-root>
  local root skill what
  [ -n "$(col "$1" 2)" ] || { printf 'companion: %s is not a companion plugin\n' "$1" >&2; exit 2; }
  root="$(resolve "$1" "$2")"; case $? in 0|1) ;; *) return 2 ;; esac
  case "$root" in *"${TAB}disabled${TAB}"*) root="" ;; *) root="${root%%$TAB*}" ;; esac
  while IFS='|' read -r skill what; do
    [ -n "$skill" ] || continue
    if [ -z "$root" ] || [ -z "$(find "$root/skills" -path "*/$skill/SKILL.md" -print 2>/dev/null | head -n 1)" ]; then
      printf '%s\t%s\n' "$skill" "$what"
    fi
  done <<EOF
$(required_skills "$1")
EOF
}

cmd_hint() { # hint <id> <repo-root>
  local id="$1" mkt src st repo mkts
  mkt="$(col "$id" 2)"; src="$(col "$id" 3)"
  [ -n "$mkt" ] || { printf 'companion: %s is not a companion plugin\n' "$id" >&2; exit 2; }
  st="$(cmd_state "$id" "$2")"
  case "${st%%$TAB*}" in
    installed) return 0 ;;
    disabled) printf '/plugin enable %s\n' "${st##*$TAB}"; return 0 ;;
    unknown) exit 2 ;;
  esac
  mkts="$(${CC_TUNER_MARKETPLACE_LIST_CMD:-claude plugin marketplace list --json} 2>/dev/null)" || mkts=""
  # A marketplace added by URL is stored with `url`, not `repo`: a GitHub URL of the expected repository
  # (https, ssh:// or scp-like, with or without .git) is the same source; any other host or path is not.
  if printf '%s' "$mkts" | jq -e --arg n "$mkt" --arg s "$src" '
       def slug: if (.repo // "") != "" then .repo
         else [ (.url // "") | capture("^(?:(?:https?|ssh|git)://(?:[^@/?#]+@)?github\\.com(?::[0-9]+)?/|(?:[^@/:?#]+@)?github\\.com:)(?<s>[^/?#]+/[^/?#]+?)(?:\\.git)?/?$").s ][0] // "" end;
       any(.[]?; .name == $n and (slug | ascii_downcase) == ($s | ascii_downcase))' >/dev/null 2>&1; then
    printf '/plugin install %s\n' "$id"
  elif printf '%s' "$mkts" | jq -e --arg n "$mkt" 'any(.[]?; .name == $n)' >/dev/null 2>&1; then
    repo="$(printf '%s' "$mkts" | jq -r --arg n "$mkt" \
      '[ .[]? | select(.name == $n) ][0] | (.repo // .url // .path // "an unknown source")' 2>/dev/null)"
    printf 'CONFLICT: marketplace %s is configured from %s, expected %s — remove it or install by hand\n' \
      "$mkt" "$repo" "$src" >&2
    exit 3
  else
    printf '/plugin marketplace add %s\n/plugin install %s\n' "$src" "$id"
  fi
}

SUB="${1:-}"
[ -n "$SUB" ] || usage
shift

case "$SUB" in
  table)
    if [ -n "${1:-}" ]; then
      table | grep -F -- "$1$TAB" | head -n 1
    else
      table
    fi ;;
  codex)  codex_state ;;
  codex-error) command -v codex >/dev/null 2>&1 && codex_config_error; exit $? ;;
  commands) # commands <id>: the slash commands from the table alone, for a session with no `claude` CLI to ask
    [ -n "${1:-}" ] || usage
    mkt="$(col "$1" 2)"; src="$(col "$1" 3)"
    [ -n "$mkt" ] || { printf 'companion: %s is not a companion plugin\n' "$1" >&2; exit 2; }
    printf '/plugin marketplace add %s\n/plugin install %s\n' "$src" "$1" ;;
  review) cmd_review "$(root_of "${1:-}")" reason ;;
  why)    cmd_review "$(root_of "${1:-}")" sentence; exit 0 ;;
  optout) r="$(optout_reason "$(root_of "${1:-}")")" || exit 1; printf '%s\n' "$r" ;;
  state)
    [ -n "${1:-}" ] || usage
    command -v jq >/dev/null 2>&1 || { printf 'companion: jq is required\n' >&2; echo unknown; exit 2; }
    cmd_state "$1" "$(root_of "${2:-}")"; exit $? ;;
  root)
    [ -n "${1:-}" ] || usage
    command -v jq >/dev/null 2>&1 || { printf 'companion: jq is required\n' >&2; exit 2; }
    cmd_root "$1" "$(root_of "${2:-}")"; exit $? ;;
  missing-skills)
    [ -n "${1:-}" ] || usage
    command -v jq >/dev/null 2>&1 || { printf 'companion: jq is required\n' >&2; exit 2; }
    cmd_missing_skills "$1" "$(root_of "${2:-}")"; exit $? ;;
  hint)
    [ -n "${1:-}" ] || usage
    command -v jq >/dev/null 2>&1 || { printf 'companion: jq is required\n' >&2; exit 2; }
    cmd_hint "$1" "$(root_of "${2:-}")" ;;
  *) usage ;;
esac
