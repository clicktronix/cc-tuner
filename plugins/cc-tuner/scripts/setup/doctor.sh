#!/usr/bin/env bash
# cc-tuner setup doctor: report what this machine and repo are missing before the installers run.
#
# Deterministic checks only — the command that calls this handles anything needing judgement.
# Output is one line per check: "ok", "WARN" (degraded, still usable) or "MISS" (blocks something).
# Exit 0 when nothing is MISS, 1 otherwise. bash 3.2 compatible: macOS ships 3.2.57.
#
# Test seams (all default to the real thing):
#   CC_TUNER_PLUGIN_LIST_CMD  command whose stdout is the installed-plugin JSON
#                             (default: claude plugin list --json)
#   CC_TUNER_MARKETPLACE_LIST_CMD  command whose stdout is the configured-marketplace JSON, read by
#                             companion.sh to choose the fix for a plugin that is not installed
#                             (default: claude plugin marketplace list --json)
#   CC_TUNER_MCP_CMD     command whose stdout is parsed for MCP servers (default: claude mcp list)
#   CC_TUNER_LS_REMOTE_CMD  command whose stdout is `git ls-remote --tags` output of the marketplace
#                             repository (default: git ls-remote --tags <the marketplace's repository>)
#   CC_TUNER_CODEX_CMD   the codex command whose `debug prompt-input` is asked for the parity facts
#                             (default: codex)
#   CC_TUNER_NETWORK_TIMEOUT  seconds either of the two commands above may take (default: 10)
#   CC_TUNER_HOME        home dir for user-level checks (default: $HOME)
set -u

MODE="${1:-quick}"          # quick | full — full adds the MCP probe, which health-checks every
                            # configured server and can sit for 30s per unreachable one.
UHOME="${CC_TUNER_HOME:-$HOME}"
CONFIG_DIR="${CLAUDE_CONFIG_DIR:-$UHOME/.claude}"
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
# The plugin root this script runs from: the cache copy a session loaded, or a dev checkout.
PLUGIN_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
NET_TIMEOUT="${CC_TUNER_NETWORK_TIMEOUT:-10}"
case "$NET_TIMEOUT" in ""|*[!0-9]*) NET_TIMEOUT=10 ;; esac
miss=0

say()  { printf '%s\n' "$1"; }
ok()   { say "ok   $1"; }
warn() { say "WARN $1"; }
bad()  { say "MISS $1"; miss=1; }

# bounded <seconds> <outfile> <command...>: run the command with stdout in <outfile> (stderr in <outfile>.err) and stop
# it at the bound; exit 124 then, the command's own status otherwise. macOS has no `timeout`, so this
# polls a background job and kills it. Both callers reach a network or a model-adjacent process that can
# sit forever, and a doctor that hangs is worse than one that says it could not ask.
bounded() {
  local secs="$1" out="$2" pid ticks=0 limit
  shift 2
  limit=$((secs * 5))
  # Its own process group (job control on for this one job), so the deadline reaches what the command
  # started too: git ls-remote leaves a transport helper behind when only its own PID is killed.
  set -m
  "$@" >"$out" 2>"$out.err" &
  pid=$!
  set +m
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$ticks" -ge "$limit" ]; then
      # TERM, then KILL, to the whole group: a child that ignores TERM must not outlive the deadline.
      kill -TERM -- "-$pid" 2>/dev/null; sleep 0.2; kill -KILL -- "-$pid" 2>/dev/null
      { wait "$pid"; } 2>/dev/null
      return 124
    fi
    sleep 0.2
    ticks=$((ticks + 1))
  done
  wait "$pid"
}

# version_gt <a> <b>: true when dotted number a is greater than b. By number per component, because
# 0.10.0 sorts before 0.9.0 as text.
version_gt() {
  local a="$1" b="$2" x y
  while [ -n "$a" ] || [ -n "$b" ]; do
    x="${a%%.*}"; y="${b%%.*}"; x="${x:-0}"; y="${y:-0}"
    [ "$x" -gt "$y" ] && return 0
    [ "$x" -lt "$y" ] && return 1
    case "$a" in *.*) a="${a#*.}" ;; *) a="" ;; esac
    case "$b" in *.*) b="${b#*.}" ;; *) b="" ;; esac
  done
  return 1
}

# --- 1. command-line tools ----------------------------------------------------------------------
# Only git blocks: nothing here works without it. jq blocks two named consumers, not this tool, and
# both refuse on their own -- the statusline node checks before it patches settings.json, and
# tests/run.sh will not start. A global MISS made doctor exit non-zero, and /cc-tuner:setup stops on a
# non-zero exit, so a missing jq halted the whole setup over a tool most nodes never call.
# A blocker belongs to the capability that needs it, not to the tool that reports on all of them.
# gh and glab are not here: which one matters depends on the repository's host, and a tool nobody on
# this host uses is not a finding. Section 2 checks the one the host needs.
# Plain `if`, not `a && b || c`: that chain runs `c` whenever `b` fails, so one day a reporting
# helper returns non-zero and the script starts claiming things are missing that are not.
if command -v git     >/dev/null 2>&1; then ok "git";     else bad "git — required for every command here"; fi
if command -v jq      >/dev/null 2>&1; then ok "jq";      else warn "jq — the statusline node refuses to patch settings.json without it and the test runner will not start; both say so themselves. Install: https://jqlang.github.io/jq/download/"; fi
# python3 3.9+ carries /cc-tuner:spec (it stops before approval without it), review-verdict publication,
# heavy-check slots, agent-rules setup and the statusline's usage segment. A warning, not a blocker, as for jq:
# the capability that needs it refuses on its own.
PY_WHY=""
if ! command -v python3 >/dev/null 2>&1; then PY_WHY="python3 is not on PATH"
elif ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' >/dev/null 2>&1; then PY_WHY="python3 is older than 3.9"
fi
if [ -z "$PY_WHY" ]; then ok "python3"
else warn "$PY_WHY — need 3.9+ for /cc-tuner:spec (it stops before approval), review verdict publication, heavy-check slots (heavy.sh runs without them), agent-rules setup and the statusline's usage segment"; fi

# --- 1b. the native task tools -------------------------------------------------------------------
# `/cc-tuner:spec` publishes the visible plan through TaskCreate and wires its edges with
# TaskUpdate addBlockedBy. From Claude Code 2.1.233 those tools are **off by default** on Opus 4.8,
# Sonnet 5 and later -- the reasoning being that such models track multi-step work without a written
# checklist -- and are restored by exporting CLAUDE_CODE_ENABLE_TODO_TOOLS=1 before starting Claude.
#
# Measured on 2.1.235: an Opus 5 session asked to call TaskCreate answers UNAVAILABLE without the
# variable and CREATED with it. Four eval sessions in a row published no task list because of this,
# and the cause was misread as an MCP outage each time -- which is precisely why it belongs in the
# tool whose job is to say whether the environment works.
#
# **This reads an environment variable; it does not probe for the tools, and must not be read as
# doing so.** Both errors are possible in principle: the variable set while something else excludes
# the tools, and the tools present through `--tools` or `--allowedTools` while the variable is unset.
# A doctor is a separate process from the session that would hold the tools, so it cannot ask. The
# capability answer belongs to `/cc-tuner:spec`, which is in that session and finds out by calling.
#
# A hint, not a blocker: the plan file is the durable store and a run drives from it either way.
# What is at stake is the visible task list and its edges.
case "${CLAUDE_CODE_ENABLE_TODO_TOOLS:-}" in
  1|true|TRUE|yes) ok "CLAUDE_CODE_ENABLE_TODO_TOOLS is set (variable only; the tools are not probed)" ;;
  *) warn "CLAUDE_CODE_ENABLE_TODO_TOOLS is not set — /cc-tuner:spec may publish no visible task list; set {\"env\": {\"CLAUDE_CODE_ENABLE_TODO_TOOLS\": \"1\"}} in $CONFIG_DIR/settings.json (the session's tool list shows whether TaskCreate is present)" ;;
esac

# --- 1c. nested delegation ---------------------------------------------------------------------
# /cc-tuner:run hands slices to subagents and tells each one not to delegate further; deep-review
# fans out seven read-only lenses the same way. That instruction is prose. The platform default lets a
# subagent spawn its own down to depth 3, and one run once produced dozens of unrequested agents that
# way. CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1 makes the rule a limit instead of a request: the
# orchestrator still dispatches, its units cannot. A hint, not a blocker -- the prose still applies.
# 1 = only the orchestrator dispatches. 2 = a unit may still run its own Explore lookups, but
# nothing it spawns can spawn further -- the shape observed in practice, where units wanted a
# lookup and never a rig. Both hold the invariant that matters: no unrequested third layer.
case "${CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH:-}" in
  1) ok "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1 — only the orchestrator can spawn; units and lenses cannot" ;;
  2) ok "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=2 — units may run their own lookups; nothing below them can spawn" ;;
  "") warn "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH is not set — subagents may nest to depth 3 by default, so a unit told not to delegate can still spawn agents; set {\"env\": {\"CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH\": \"1\"}} (orchestrator only) or \"2\" (units may run lookups) in $CONFIG_DIR/settings.json" ;;
  *) warn "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=${CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH} — a third layer of agents is possible; /cc-tuner:run expects 1 or 2" ;;
esac

# --- 2. the repository's host, and the CLI that host needs ---------------------------------------
# scripts/setup/host.sh owns the answer, offline: the host comes from the origin remote's URL (or the
# host a CLI is logged in to, for an SSH alias or a self-hosted forge), never from asking the network.
# It was `gh repo view` here until 2026-11, which needed a connection and a live token to name a host,
# and /spec, /run and setup each restated the rule in prose; they disagreed. Doctor only checks that
# the CLI of the host host.sh names is installed and logged in to that host, which is the part that can
# actually fail on this machine. `local` has no remote to authenticate against, `other` has no CLI to ask
# (delivery there needs a route the user describes, section 2b checks it is written), `ambiguous` has no
# answer until the user names an origin. A tool nobody on this host uses is not a finding.
#
# A missing or logged-out CLI is a MISS on both github and gitlab: delivery goes through it and cannot
# run without it, and warning here let a run start and stop at the first merge. glab also needs
# `mr merge --sha` (merge only the reviewed commit) and `--auto-merge`, which the route's pinned merge
# uses; an older glab has neither, so that is a MISS too.
#
# `gh project *` fails with an opaque GraphQL error when the token lacks `project`. That error is the
# single most common reason an agent silently gives up on the board, so name it before it happens.
# It warns rather than blocks: a spec may say `board: none` (see skills/spec/SKILL.md), and such a
# repo never runs a board command. The refusal belongs to step 4 of /cc-tuner:setup and to the board
# recipes in /run's board reference, which know whether a board is in play; this tool does not.
HOST=""; HOST_VIA=""; REMOTE=""; REMOTE_HOST=""
if [ -n "$REPO_ROOT" ]; then
  host_row="$(bash "$(cd "$(dirname "$0")" && pwd)/host.sh" "$REPO_ROOT" 2>/dev/null)"
  if [ -n "$host_row" ]; then
    # Parameter expansion, not `read` with a tab IFS: empty fields (no remote) would collapse.
    HOST="${host_row%%	*}";        rest="${host_row#*	}"
    HOST_VIA="${rest%%	*}";       rest="${rest#*	}"
    REMOTE="${rest%%	*}";         REMOTE_HOST="${rest#*	}"
  fi
fi

case "$HOST" in
  github)
    ok "host: github (remote $REMOTE, $REMOTE_HOST)"
    if ! command -v gh >/dev/null 2>&1; then
      bad "gh — the GitHub delivery route and the board recipes in /run's board reference need it; install: https://cli.github.com"
    elif ! gh auth status --hostname "$REMOTE_HOST" >/dev/null 2>&1; then
      bad "gh is not authenticated for $REMOTE_HOST — run: gh auth login --hostname $REMOTE_HOST"
    else
      ok "gh (authenticated for $REMOTE_HOST)"
      # Match the scope exactly rather than as a substring: `read:project` contains "project" but
      # cannot run `project item-edit`, so a substring test would report a working board and be wrong.
      if gh auth status --hostname "$REMOTE_HOST" 2>&1 | sed -n "s/.*Token scopes: //p" | tr -d "'" | tr ',' '\n' | tr -d ' ' \
         | grep -qx project; then
        ok "gh token has the 'project' scope"
      else
        refresh="gh auth refresh -s project"
        if [ "$REMOTE_HOST" != github.com ]; then refresh="gh auth refresh --hostname $REMOTE_HOST -s project"; fi
        warn "gh token lacks the 'project' scope — board commands fail with an opaque GraphQL error; harmless for a repo whose spec says board: none. fix: $refresh"
      fi
    fi
    ;;
  gitlab)
    ok "host: gitlab (remote $REMOTE, $REMOTE_HOST)"
    if ! command -v glab >/dev/null 2>&1; then
      bad "glab — the GitLab delivery route needs it; install: https://gitlab.com/gitlab-org/cli#installation"
    else
      if glab auth status --hostname "$REMOTE_HOST" >/dev/null 2>&1; then
        ok "glab (authenticated for $REMOTE_HOST)"
      else
        bad "glab is not authenticated for $REMOTE_HOST — run: glab auth login --hostname $REMOTE_HOST"
      fi
      merge_help="$(glab mr merge --help 2>&1)"
      case "$merge_help" in
        *--sha*--auto-merge*|*--auto-merge*--sha*) ;;
        *) bad "glab is too old — 'glab mr merge' lacks --sha or --auto-merge, which the GitLab route's pinned merge needs; upgrade: https://gitlab.com/gitlab-org/cli#installation" ;;
      esac
      # The route publishes every record with `glab mr note create -m … --resolvable=false`; older glab has
      # the merge flags but not this command, and would fail at the first record, after the work is done.
      note_help="$(glab mr note create --help 2>&1)"
      case "$note_help" in
        *--message*--resolvable*|*--resolvable*--message*) ;;
        *) bad "glab is too old — 'glab mr note create' lacks --message or --resolvable, which the GitLab route publishes its records with; upgrade: https://gitlab.com/gitlab-org/cli#installation" ;;
      esac
    fi
    ;;
  local) ok "host: local — no git remote, so nothing to authenticate against" ;;
  other)
    if [ -n "$REMOTE_HOST" ]; then
      warn "host: other — remote $REMOTE ($REMOTE_HOST) is not GitHub or GitLab, and neither gh nor glab is logged in to it. For GitHub Enterprise run: gh auth login --hostname $REMOTE_HOST; for a self-hosted GitLab run: glab auth login --hostname $REMOTE_HOST — either makes the host detectable. Otherwise delivery needs a route you describe; /cc-tuner:setup install delivery-route records it"
    else
      warn "host: other — remote $REMOTE has no host name to log in to (a local path or an unusable URL); delivery needs a route you describe; /cc-tuner:setup install delivery-route records it"
    fi
    ;;
  ambiguous) warn "host: ambiguous — select the delivery remote with CC_TUNER_REMOTE or remote.pushDefault" ;;
  *) say "     host not detected (not inside a git repository)" ;;
esac

# --- 2b. the delivery route key block for that host -----------------------------------------------------
# Outside GitHub no script refuses a bad merge, so the route is the gate. Its text is a plugin reference
# that /cc-tuner:run reads at Delivery; the repository holds a short key block in sdlc.local.md,
# written and checked by scripts/setup/route.sh. This section only maps route.sh's one-line answer to a
# finding, so the checker that writes the block and the checker that reports on it are the same program
# (doctor used to carry its own sed extraction, and advised an install that setup refused for a malformed
# block). `none-needed` (github with no block) says nothing: merge.sh is the route.
ROUTE_CMD="/cc-tuner:setup install delivery-route"
case "$HOST" in
  github|gitlab|local|other)
    ROUTE_OUT="$(bash "$(cd "$(dirname "$0")" && pwd)/route.sh" check "$HOST" "$REPO_ROOT" 2>&1)"
    R_WORD="${ROUTE_OUT%% *}"; R_REST=""; R_A=""; R_B=""
    case "$ROUTE_OUT" in *" "*) R_REST="${ROUTE_OUT#* }"; R_A="${R_REST%% *}"; R_B="${R_REST#* }" ;; esac
    case "$R_WORD" in
      current)       ok "delivery route ($HOST) current" ;;
      present-other) ok "delivery route (other) present (user-described, not compared)" ;;
      none-needed)   ;;
      missing)       warn "delivery route not written — $ROUTE_CMD" ;;
      mismatch)      warn "delivery route block is for host ${R_A:-unknown}, but this repository's host is $HOST — $ROUTE_CMD" ;;
      drift)         warn "delivery route ($HOST) differs from the plugin's key block — $ROUTE_CMD rewrites it" ;;
      malformed)     warn "malformed delivery-route block (${R_A:-?} opening, ${R_B:-?} closing markers) — fix .claude/rules/sdlc.local.md by hand" ;;
      stale-on-github) warn "stale delivery-route block (${R_A:-unknown}) in .claude/rules/sdlc.local.md on a github repository, where merge.sh is the route — setup cannot remove it; delete the lines from its <!-- cc-tuner:delivery-route ... --> marker through <!-- /cc-tuner:delivery-route --> by hand" ;;
      *)             warn "delivery route could not be checked: ${ROUTE_OUT:-route.sh printed nothing}" ;;
    esac
    ;;
esac

# --- 3. companion plugins ------------------------------------------------------------------------
# Every fact about the companions -- which plugin comes from which marketplace, whether codex is usable,
# whether the repository opted out of Codex review, whether a plugin is installed, disabled or absent
# here, and the command that fixes it -- is asked of scripts/setup/companion.sh, which prereq-check.sh
# and the setup node also use. Those facts were restated here, in prereq-check and in the node's prose,
# and the copies diverged: on `enabled: false` (one filtered it, one did not), and on a marketplace
# matched by name alone. Which installation applies is companion.sh's question to plugin-here.sh.
COMPANION="$(cd "$(dirname "$0")" && pwd)/companion.sh"
TAB="$(printf '\t')"

# state_of <id>: sets ST (installed | disabled | absent | unknown) and FOUND ("<version> (<scope>)",
# with "as <id>" when the plugin is installed under another accepted marketplace id).
# The resolver's three outcomes stay distinct: an earlier version flattened "cannot tell" into "nothing
# found", so a malformed plugin list produced confident MISS lines telling the user to reinstall plugins
# that were never looked for. Split in bash, not awk or cut: this tool reports on environments missing
# things, so every external it adds is one more way for it to fail where it is needed most.
state_of() {
  local out rest ver scope found
  out="$(bash "$COMPANION" state "$1" "$REPO_ROOT" 2>/dev/null)"
  ST="${out%%$TAB*}"; FOUND=""; FOUND_ID=""
  case "$ST" in
    installed|disabled)
      rest="${out#*$TAB}"; ver="${rest%%$TAB*}"; rest="${rest#*$TAB}"
      scope="${rest%%$TAB*}"; found="${rest#*$TAB}"
      FOUND="$ver ($scope)"; FOUND_ID="$found"; [ "$found" = "$1" ] || FOUND="$FOUND as $found" ;;
    absent) ;;
    *) ST=unknown ;;
  esac
}

# fix_of <id>: sets FIX to the command that fixes the state, or the CONFLICT text when a same-named
# marketplace comes from another repository (FIXRC 3).
# FIX_TXT is FIX as it follows its label: one command on the label's line, several one per line, since a
# slash command takes the rest of its line as arguments and cannot be chained.
fix_of() {
  FIX="$(bash "$COMPANION" hint "$1" "$REPO_ROOT" 2>&1)"; FIXRC=$?
  case "$FIX" in
    *$'\n'*) FIX_TXT=$'\n      '"${FIX//$'\n'/$'\n      '}" ;;
    *) FIX_TXT=" $FIX" ;;
  esac
}

# needed_by <id>: what the plugin is for, from the companion table.
needed_by() {
  local row; row="$(bash "$COMPANION" table "$1")"
  row="${row#*$TAB}"; row="${row#*$TAB}"; row="${row#*$TAB}"; printf '%s' "${row%%$TAB*}"
}

# codex is what makes cc-codex-triage necessary: the plugin only drives codex, so without a usable one
# the review bridge cannot run, specs say `review: none:<reason>`, and a missing plugin is no blocker.
case "$(bash "$COMPANION" codex)" in
  ready)  ok "codex (logged in)" ;;
  absent) say "     codex not on PATH (optional) — the review bridge is off" ;;
  # A configuration codex cannot load also fails `login status`; report the configuration, not the login.
  config) warn "Fix the codex configuration — $(bash "$COMPANION" codex-error)" ;;
  *)      warn "codex is installed but not logged in — run: codex login" ;;
esac

# Still asked once, only to tell "no plugins listed" from "that plugin is not installed": the first
# is an environment this tool cannot see into, the second is a finding about the environment.
PLUGIN_LIST="$(${CC_TUNER_PLUGIN_LIST_CMD:-claude plugin list --json} 2>/dev/null)" || PLUGIN_LIST=""

companion() {  # companion <id>
  local id="$1" what; what="$(needed_by "$1")"
  state_of "$id"
  case "$ST" in
    installed) ok "$id $FOUND — $what" ;;
    # Disabled is its own finding with its own command: `install` fails on a plugin that is there.
    disabled)  fix_of "$id"; bad "$id is disabled for this repo — $what; enable:$FIX_TXT" ;;
    # Not installed is a finding about the environment; unable to tell is a limit of this tool, and
    # naming an install command for a plugin nobody looked for sends the user to fix the wrong thing.
    absent)    fix_of "$id"
               if [ "$FIXRC" -eq 3 ]; then bad "$id not installed for this repo — $what; $FIX"
               else bad "$id not installed for this repo — $what; install:$FIX_TXT"; fi ;;
    *)         warn "$id — could not determine which installation applies; $what" ;;
  esac
}

# cc-codex-triage has a third state the other companion lacks: it can be fine to be absent. When the
# review bridge is off -- no usable codex, or the repository declined Codex review -- the plugin is
# optional and a missing one is a plain line. Installed with the bridge off is a plugin that cannot do
# its job, which is worth a WARN unless the repository chose that.
triage_check() {
  local id='cc-codex-triage@cc-codex-triage' what review why opted=0 label
  what="$(needed_by "$id")"
  review="$(bash "$COMPANION" review "$REPO_ROOT")"; why="$(bash "$COMPANION" why "$REPO_ROOT")"
  bash "$COMPANION" optout "$REPO_ROOT" >/dev/null 2>&1 && opted=1
  state_of "$id"
  case "$ST" in
    installed)
      if [ "$review" = codex ]; then ok "$id $FOUND — $what"
      elif [[ "$review" == setup:* ]]; then bad "$id $FOUND — $why; update:"$'\n      /plugin marketplace update '"${FOUND_ID#*@}"$'\n      /plugin update '"$FOUND_ID"
      elif [ "$opted" -eq 1 ]; then say "     $id $FOUND — installed, $why; specs use review: $review"
      else warn "$id $FOUND — installed, but $why: the review bridge cannot run (specs use review: $review)"
      fi ;;
    disabled|absent)
      if [[ "$review" == none:* ]]; then
        label="not installed"; [ "$ST" = disabled ] && label="disabled"
        say "     $id $label — optional, $why (specs use review: $review)"
      else
        companion "$id"
      fi ;;
    *) warn "$id — could not determine which installation applies; $what" ;;
  esac
}

if ! command -v jq >/dev/null 2>&1; then
  # Named as the reason because the list may be perfectly readable: reporting "could not list" here
  # sent people to debug `claude plugin list` when the only thing missing was jq.
  warn "companion plugin checks skipped — jq is not installed, so this cannot read the plugin list (install: https://jqlang.github.io/jq/download/); the SessionStart plan restore is off without it too"
elif [ -z "$PLUGIN_LIST" ]; then
  warn "could not list installed plugins — companion plugin checks skipped"
else
  companion 'mattpocock-skills@mattpocock'
  # The engineering skills expect the issue tracker to "have been provided": docs/agents/ holds the
  # config. Whether the session's instructions point at it is not checked: that depends on the
  # "Project instructions" mode and on @-imports, which this tool cannot read, and guessing warned
  # about pointers that were loaded.
  if [ -n "$REPO_ROOT" ] && { state_of 'mattpocock-skills@mattpocock'; [ "$ST" = installed ]; } \
     && [ ! -f "$REPO_ROOT/docs/agents/issue-tracker.md" ]; then
    warn "mattpocock-skills not configured for this repo (no docs/agents/issue-tracker.md) — run /setup-matt-pocock-skills once"
  fi
  triage_check
fi

# --- 3b. this plugin: the install that applies here, against the newest release -----------------------
# Which install applies is plugin-here.sh's answer (the same resolver the companions use). The newest
# release is the newest v* tag of the marketplace's own repository, read with `git ls-remote` so the
# answer does not depend on a local marketplace clone that `marketplace update` has not refreshed. When
# the remote cannot be reached the clone's version is named instead, as what it is: a possibly stale copy.
# Releases are compared by number; a pre-release tag or an annotated tag's peeled line is not one.
UPDATE_CMD="claude plugin marketplace update cc-tuner"
INSTALLED_VER=""; INSTALLED_SCOPE=""
here_rc=0
here_row="$(bash "$(cd "$(dirname "$0")" && pwd)/plugin-here.sh" cc-tuner@cc-tuner ${REPO_ROOT:+"$REPO_ROOT"} 2>/dev/null)" || here_rc=$?
case "$here_rc" in
  0) rest="${here_row#*$TAB}"; INSTALLED_VER="${rest%%$TAB*}"; rest="${rest#*$TAB}"; INSTALLED_SCOPE="${rest%%$TAB*}" ;;
  1) say "     cc-tuner is not installed for this repo (running from $PLUGIN_ROOT) — version not compared" ;;
  *) say "     cc-tuner version not checked — could not tell which install applies (needs jq and claude plugin list)" ;;
esac

if [ -n "$INSTALLED_VER" ]; then
  FIX_UPDATE="$UPDATE_CMD && claude plugin update cc-tuner@cc-tuner --scope $INSTALLED_SCOPE"
  mkt_row=""
  mkt_json="$(${CC_TUNER_MARKETPLACE_LIST_CMD:-claude plugin marketplace list --json} 2>/dev/null)" || mkt_json=""
  if [ -n "$mkt_json" ]; then
    mkt_row="$(printf '%s' "$mkt_json" | jq -r 'first(.[]? | select(.name == "cc-tuner"))
      | [ (.url // (if .repo then "https://github.com/" + .repo + ".git" else "" end)), (.installLocation // "") ] | @tsv' 2>/dev/null)" || mkt_row=""
  fi
  if [ -z "$mkt_row" ]; then
    say "     cc-tuner marketplace is not configured (or its list is unreadable) — newest release not looked up"
  else
    mkt_url="${mkt_row%%$TAB*}"; mkt_clone="${mkt_row#*$TAB}"
    newest=""
    tags_file="$(mktemp)" || tags_file=""
    if [ -n "$tags_file" ]; then
      ls_rc=1
      if [ -n "${CC_TUNER_LS_REMOTE_CMD:-}" ]; then
        ls_rc=0; bounded "$NET_TIMEOUT" "$tags_file" ${CC_TUNER_LS_REMOTE_CMD} || ls_rc=$?
      elif [ -n "$mkt_url" ]; then
        # The low-speed pair covers a connection that opens and then stalls, which the bound alone would
        # only cut off late; no prompt, because a private repository must fail here, not ask.
        ls_rc=0
        ( export GIT_TERMINAL_PROMPT=0 GIT_HTTP_LOW_SPEED_LIMIT=1 GIT_HTTP_LOW_SPEED_TIME="$NET_TIMEOUT"
          bounded "$NET_TIMEOUT" "$tags_file" git ls-remote --tags "$mkt_url" ) || ls_rc=$?
      fi
      # A failed or cut-off listing may hold only some tags; its newest is not the newest release.
      [ "$ls_rc" -eq 0 ] || : > "$tags_file"
      while IFS= read -r tag_line; do
        tag="${tag_line##*refs/tags/}"; [ "$tag" != "$tag_line" ] || continue
        tag="${tag%%^*}"
        case "$tag" in v[0-9]*) ;; *) continue ;; esac
        tag="${tag#v}"
        case "$tag" in *[!0-9.]*|*..*|*.) continue ;; esac
        if [ -z "$newest" ] || version_gt "$tag" "$newest"; then newest="$tag"; fi
      done < "$tags_file"
      rm -f "$tags_file" "$tags_file.err"
    fi
    case "$INSTALLED_VER" in
      ""|*[!0-9.]*) say "     cc-tuner $INSTALLED_VER ($INSTALLED_SCOPE) is not a plain version, so it is not compared with the newest release" ;;
      *)
        if [ -z "$newest" ]; then
          clone_ver=""
          [ -f "$mkt_clone/.claude-plugin/marketplace.json" ] \
            && clone_ver="$(jq -r 'first(.plugins[]? | select(.name == "cc-tuner") | .version) // empty' "$mkt_clone/.claude-plugin/marketplace.json" 2>/dev/null)"
          if [ -n "$clone_ver" ]; then
            warn "cc-tuner $INSTALLED_VER ($INSTALLED_SCOPE): the newest release could not be read from the marketplace repository; the local marketplace clone lists $clone_ver and may be stale — $FIX_UPDATE"
          else
            warn "cc-tuner $INSTALLED_VER ($INSTALLED_SCOPE): the newest release could not be read from the marketplace repository, and the local marketplace clone lists no cc-tuner version — $FIX_UPDATE"
          fi
        elif version_gt "$newest" "$INSTALLED_VER"; then
          warn "cc-tuner $INSTALLED_VER ($INSTALLED_SCOPE) is behind $newest — $FIX_UPDATE"
        else
          ok "cc-tuner $INSTALLED_VER ($INSTALLED_SCOPE) is current (newest release $newest)"
        fi ;;
    esac
  fi
fi

# What THIS session loaded: Claude Code runs the plugin from plugins/cache/cc-tuner/cc-tuner/<version>,
# and an update lands in a new directory while the running session keeps the old one until restart.
# Anything outside the cache (a --plugin-dir checkout) is a development copy with no installed version
# to be older than.
case "${PLUGIN_ROOT%/*}" in
  */plugins/cache/cc-tuner/cc-tuner)
    if [ -n "$INSTALLED_VER" ] && version_gt "$INSTALLED_VER" "${PLUGIN_ROOT##*/}" 2>/dev/null; then
      warn "this session runs ${PLUGIN_ROOT##*/}, installed $INSTALLED_VER — restart the session"
    else
      ok "this session runs ${PLUGIN_ROOT##*/}"
    fi ;;
  *) ok "dev checkout, version not compared" ;;
esac

# --- 4. MCP servers (full mode only) -------------------------------------------------------------
if [ "$MODE" = "full" ]; then
  mcp_out="$(${CC_TUNER_MCP_CMD:-claude mcp list} 2>/dev/null)" || mcp_out=""
  if [ -z "$mcp_out" ]; then
    warn "could not list MCP servers — skipping context7 / chrome-devtools checks"
  else
    for srv in context7 chrome-devtools; do
      # A server a plugin supplies is listed as plugin:<plugin>:<server>.
      line="$(printf '%s\n' "$mcp_out" | grep -E "^(plugin:[^:]+:)?$srv:" | head -1)"
      if [ -z "$line" ]; then
        case "$srv" in
          chrome-devtools) warn "MCP '$srv' not configured — /cc-tuner:verify has no browser instrument: screen criteria need another browser tool or stay NOT PROVED" ;;
          *) warn "MCP '$srv' not configured — research steps fall back to WebFetch" ;;
        esac
      elif printf '%s' "$line" | grep -q 'Connected'; then
        ok "MCP '$srv' connected"
      else
        warn "MCP '$srv' configured but not connected: $line"
      fi
    done
  fi
else
  say "     (MCP probe skipped — run 'full' to include it; it health-checks every server)"
fi

# --- 5. what is installed in THIS repo -----------------------------------------------------------
if [ -n "$REPO_ROOT" ]; then
  # Presence alone reported "ok" for rules three releases old. The first line carries the version of
  # the template the rule was installed from, so compare the whole file and name both versions.
  TF_RULE="$REPO_ROOT/.claude/rules/sdlc.md"
  TF_TEMPLATE="$(cd "$(dirname "$0")/../../assets/sdlc" && pwd)/rule.template.md"
  tf_version() { head -n 1 "$1" 2>/dev/null | sed -n 's/.*cc-tuner:sdlc \(v[0-9][0-9.]*\).*/\1/p'; }
  if [ ! -f "$TF_RULE" ]; then
    warn "SDLC rule not installed here — /cc-tuner:setup install sdlc"
  elif [ ! -f "$TF_TEMPLATE" ]; then
    ok "SDLC rule installed (plugin template not found, version not compared)"
  elif cmp -s "$TF_RULE" "$TF_TEMPLATE"; then
    ok "SDLC rule installed and current"
  elif bash "$PLUGIN_ROOT/scripts/setup/sdlc-format.sh" "$TF_RULE" "$TF_TEMPLATE"; then
    ok "SDLC rule installed and current (differs from the template only in formatter markup)"
  else
    warn "SDLC rule $(tf_version "$TF_RULE") differs from the plugin's $(tf_version "$TF_TEMPLATE") — /cc-tuner:setup install sdlc (sdlc.local.md is kept)"
  fi
  # The list of commands that start a heavy check (full build, full suite, e2e, container start). While a
  # run is active the mod denies a step that equals one of them. Without it the barrier has nothing to act
  # on, and a run spends the full suite wherever a unit decides to start one.
  if [ -f "$REPO_ROOT/.claude/cc-tuner/heavy-commands" ]; then
    ok "heavy-command list (.claude/cc-tuner/heavy-commands)"
  else
    warn "heavy-command list not written — /cc-tuner:setup install heavy-commands; without it a run cannot tell which commands start a heavy check"
  fi
  # Verification is a stage of /run (cc-tuner:verify), not a per-repo opt-in any more, so
  # there is nothing to report here. What still helps is knowing whether anything can drive a browser,
  # because that is the instrument a UI criterion needs and its absence changes what a run can prove.
  [ -f "$REPO_ROOT/.claude/smoke-verify.cfg" ] \
    && warn "leftover .claude/smoke-verify.cfg — the Stop-hook gate it opted into was removed; verification is now a stage of /run (cc-tuner:verify). Delete the file and .claude/smoke-verify/"

  # --- 5b. the agent-rules block, through the script that writes it ---------------------------------
  # agent-rules-setup.py owns what a current block is, so this only maps its exit status: 0 current,
  # 1 the file needs an edit (its last line says which kind: missing, late or outdated), 2 it could not
  # read the file. Its output before that line is a diff, which does not belong in a doctor line.
  if [ -z "$PY_WHY" ]; then
    ar_rc=0
    ar_out="$(python3 "$PLUGIN_ROOT/scripts/agent-rules-setup.py" check --repo "$REPO_ROOT" 2>&1)" || ar_rc=$?
    ar_last="${ar_out##*$'\n'}"
    case "$ar_rc" in
      0) ok "agent-rules block present and current" ;;
      1) warn "agent-rules block: $ar_last — /cc-tuner:setup install agent-rules" ;;
      *) warn "agent-rules block: inspect: $ar_last" ;;
    esac
  else
    say "     agent-rules check skipped ($PY_WHY)"
  fi

  # --- 5c. files the SDLC rename left behind ----------------------------------------------------------
  # 0.30 renamed the rule to sdlc.md and sdlc.local.md and ships no migration, so a repository that still
  # has the old names is running on a rule nothing updates and a local file nothing reads. A blocker, not
  # a hint: the old file looks installed and is not.
  # A checkout behind origin also shows the leftover, but renaming there conflicts with origin's rename, so it
  # reports "pull or merge" instead. Local
  # remote-tracking refs (no fetch) show whether origin has already migrated.
  rm_ref=""
  for rm_cand in "$(git -C "$REPO_ROOT" symbolic-ref -q --short refs/remotes/origin/HEAD 2>/dev/null)" origin/main origin/master; do
    [ -n "$rm_cand" ] || continue
    if git -C "$REPO_ROOT" rev-parse --verify -q "refs/remotes/$rm_cand^{commit}" >/dev/null 2>&1; then rm_ref="$rm_cand"; break; fi
  done
  for old in task-flow.md task-flow.local.md; do
    [ -f "$REPO_ROOT/.claude/rules/$old" ] || continue
    new="sdlc.${old#task-flow.}"
    if [ -n "$rm_ref" ]; then
      rm_full="refs/remotes/$rm_ref"
      rm_tree="$(git -C "$REPO_ROOT" ls-tree --name-only "$rm_full" ".claude/rules/$new" ".claude/rules/$old" 2>/dev/null)"
      if git -C "$REPO_ROOT" cat-file -e "HEAD:.claude/rules/$old" 2>/dev/null \
         && git -C "$REPO_ROOT" merge-base --is-ancestor HEAD "$rm_full" 2>/dev/null \
         && [ "$(git -C "$REPO_ROOT" rev-parse HEAD)" != "$(git -C "$REPO_ROOT" rev-parse "$rm_full")" ] \
         && printf '%s\n' "$rm_tree" | grep -qxF ".claude/rules/$new" \
         && ! printf '%s\n' "$rm_tree" | grep -qxF ".claude/rules/$old"; then
        rm_save=""
        if [ -e "$REPO_ROOT/.claude/rules/$new" ] && ! git -C "$REPO_ROOT" ls-files --error-unmatch ".claude/rules/$new" >/dev/null 2>&1; then
          rm_save="save the untracked $new first, then "
        fi
        bad "leftover .claude/rules/$old — ${rm_save}pull or merge $rm_ref for the SDLC rename"
        continue
      fi
    fi
    if [ -e "$REPO_ROOT/.claude/rules/$new" ]; then
      bad "leftover .claude/rules/$old beside $new — reconcile the two and delete the leftover"
      continue
    fi
    bad "leftover .claude/rules/$old — rename to sdlc.md / sdlc.local.md (0.30 renamed the rule)"
  done

  # --- 5d. names of removed surfaces still written into the repository's instruction files ---------------
  # The list is assets/removed-names.txt, which tests/run.sh checks the plugin tree against too. Only
  # instruction files are scanned: those are what an agent reads and obeys, so a stale command there is
  # an instruction to run something that no longer exists. The plugin's own installed rule is exempt (it
  # is rewritten by install, not edited), and so are the two leftover files above, whose finding is the
  # rename, not each line in them. Nothing is rewritten: the surrounding prose is the owner's.
  REMOVED_NAMES="$PLUGIN_ROOT/assets/removed-names.txt"
  rn_names=()
  if [ -f "$REMOVED_NAMES" ]; then
    while IFS= read -r rn_line || [ -n "$rn_line" ]; do
      rn_line="${rn_line%$'\r'}"
      case "$rn_line" in ""|"#"*) continue ;; esac
      rn_names[${#rn_names[@]}]="$rn_line"
    done < "$REMOVED_NAMES"
  else
    say "     removed-name scan skipped (assets/removed-names.txt not found)"
  fi
  # Every .md file below .claude/rules, symlinked directories included (Claude Code follows them to share
  # rules across projects); find -L reports a symlink loop and goes on rather than looping.
  if [ "${#rn_names[@]}" -gt 0 ]; then
    rn_files="$({ for f in AGENTS.md AGENTS.override.md CLAUDE.md CLAUDE.local.md .claude/CLAUDE.md; do
                    [ -f "$REPO_ROOT/$f" ] && printf '%s\n' "$REPO_ROOT/$f"
                  done
                  [ -d "$REPO_ROOT/.claude/rules" ] && find -L "$REPO_ROOT/.claude/rules" -type f -name '*.md' 2>/dev/null; } )"
    while IFS= read -r rn_file; do
      [ -n "$rn_file" ] || continue
      rn_rel="${rn_file#$REPO_ROOT/}"
      case "$rn_rel" in .claude/rules/sdlc.md|.claude/rules/task-flow.md) continue ;; esac
      rn_i=0
      while [ "$rn_i" -lt "${#rn_names[@]}" ]; do
        rn_name="${rn_names[$rn_i]}"
        # A whole name only: a neighbouring letter, digit, _, - or : makes it part of another name
        # (team-cc-tuner:verify-feature, codex-tuner:verify-feature), which is not ours to flag.
        rn_re="$(printf '%s' "$rn_name" | sed 's/[][\.*^$+?(){}|]/\\&/g')"
        grep -nE -e "(^|[^A-Za-z0-9_:-])$rn_re($|[^A-Za-z0-9_:-])" "$rn_file" 2>/dev/null | while IFS= read -r rn_hit; do
          warn "removed name '$rn_name' in $rn_rel:${rn_hit%%:*} — edit by hand"
        done
        rn_i=$((rn_i + 1))
      done
    done <<EOF
$rn_files
EOF
  fi

  # --- 5e. where the documentation lives -------------------------------------------------------------
  # One line in sdlc.local.md, `docs: <path|url|none>`, written by `install docs`. A path
  # that does not exist is a blocker because specs would be filed under a folder nobody has; a URL or
  # none is the owner's answer and not checked further. The last such line wins, as for the other keys.
  docs_rc=0
  docs_val="$(bash "$PLUGIN_ROOT/scripts/setup/docs-pointer.sh" "$REPO_ROOT" 2>/dev/null)" || docs_rc=$?
  if [ "$docs_rc" -ne 0 ]; then
    bad "cannot read .claude/rules/sdlc.local.md — check its permissions or the symlink it is"
  else
  case "$docs_val" in
    "") warn "docs pointer not set — /cc-tuner:setup install docs" ;;
    none|http://*|https://*) ok "docs pointer: $docs_val" ;;
    *)
      case "$docs_val" in /*) docs_path="$docs_val" ;; *) docs_path="$REPO_ROOT/$docs_val" ;; esac
      if [ -e "$docs_path" ]; then ok "docs pointer: $docs_val"
      else bad "docs pointer names $docs_val, which does not exist — fix the docs: line in .claude/rules/sdlc.local.md (install docs offers to replace it)"; fi ;;
  esac
  fi

  # --- 5f. Codex parity facts ------------------------------------------------------------------------
  # `codex debug prompt-input` builds the model input without calling a model, so it shows which AGENTS.md
  # files Codex would load from this directory. Doctor reports that and only that: whether the rules those
  # files lead to reach both agents is the setup node's judgement (docs/adr/2026-12-07-doctor-observes-agents.md).
  # The bare "# AGENTS.md instructions" heading is the user-level file; only "... for <dir>" is the repo's.
  CODEX_CMD="${CC_TUNER_CODEX_CMD:-codex}"
  if ! command -v "${CODEX_CMD%% *}" >/dev/null 2>&1; then
    say "     codex not on PATH — parity facts skipped"
  elif ! command -v jq >/dev/null 2>&1; then
    say "     jq is not installed — codex parity facts skipped"
  else
    cx_file="$(mktemp)" || cx_file=""
    if [ -n "$cx_file" ]; then
      cx_rc=0
      # Asked from where doctor runs, as a Codex session started here would be: nested directories count.
      bounded "$NET_TIMEOUT" "$cx_file" $CODEX_CMD debug prompt-input x || cx_rc=$?
      if [ "$cx_rc" -eq 124 ]; then
        warn "codex debug prompt-input did not answer within ${NET_TIMEOUT}s — codex parity facts unavailable"
      elif [ "$cx_rc" -ne 0 ]; then
        warn "codex debug prompt-input failed (exit $cx_rc) — codex parity facts unavailable"
      else
        # Only the first line of a block that starts with the heading names a directory; the same words
        # inside a loaded file's text are its content, not another block.
        cx_dirs=""; cx_parse=0
        cx_list="$(jq -r '.[] | .content[]? | select(.type == "input_text") | .text
            | select(startswith("# AGENTS.md instructions for ")) | split("\n")[0]
            | ltrimstr("# AGENTS.md instructions for ")' "$cx_file" 2>/dev/null)" || cx_parse=$?
        while IFS= read -r cx_dir; do
          [ -n "$cx_dir" ] || continue
          cx_dirs="${cx_dirs:+$cx_dirs, }$cx_dir"
        done <<EOF
$cx_list
EOF
        # Codex names the directory of each project instruction block, not the file (an override or a
        # fallback name may be the one it read); the parity node reads the blocks themselves.
        if [ "$cx_parse" -ne 0 ]; then warn "codex debug prompt-input printed no readable JSON — codex parity facts unavailable"
        elif [ -n "$cx_dirs" ]; then ok "codex receives project instructions from: $cx_dirs"
        else warn "codex receives no project instructions here"; fi
      fi
      rm -f "$cx_file" "$cx_file.err"
    fi
  fi

  # --- 5g. hook commands with a missing path or a masked exit status --------------------------------
  # Heuristic, WARN only. Skips a command with quotes, escapes, #, $ (other than $CLAUDE_PROJECT_DIR) or mkdir.
  # The pipe check is off when the command has pipefail; the masking check when it has set -e or exit 2.
  # Exit 2 blocks only on HK_BLOCKING events (docs: hooks, "Exit code 2 behavior per event").
  HK_BLOCKING=" PreToolUse UserPromptSubmit UserPromptExpansion PreSkillShellCommand Stop SubagentStop TeammateIdle TaskCreated TaskCompleted ConfigChange PostToolBatch PreCompact PreModelSwitch Elicitation ElicitationResult WorktreeCreate WorktreeRemove "
  if command -v jq >/dev/null 2>&1; then
    for hk_rel in .claude/settings.json .claude/settings.local.json; do
      [ -f "$REPO_ROOT/$hk_rel" ] || continue
      hk_rows="$(jq -r '(.hooks // {}) | to_entries[] | .key as $ev
                        | (.value[]? | .hooks[]? | select(.type == "command")
                           | [$ev, ((.command // "") | gsub("\r?\n"; " ; "))] | join("\u001f"))' \
                   "$REPO_ROOT/$hk_rel" 2>/dev/null)" \
        || { say "     $hk_rel is not valid hook JSON — hook check skipped"; continue; }
      while IFS="$(printf '\037')" read -r hk_ev hk_cmd; do
        [ -n "$hk_ev" ] || continue
        hk_warn() { warn "$hk_ev hook in $hk_rel — $1"; }
        # $CLAUDE_PROJECT_DIR (also braced) is the one accepted variable, only as a complete word.
        hk_pd='(\$CLAUDE_PROJECT_DIR|\$\{CLAUDE_PROJECT_DIR\})'
        hk_plain="$(printf '%s' "$hk_cmd" | sed -E -e "s/(^|[[:space:];&|])\"$hk_pd(\/[^\"[:space:]]*)?\"(\$|[[:space:];&|])/\1PD\3\4/g" \
                                                  -e "s/(^|[[:space:];&|])$hk_pd(\/[^\"'[:space:];&|\$]*)?(\$|[[:space:];&|])/\1PD\3\4/g")"
        hk_chk="${hk_plain//\$\?/}"   # a status read is not a variable
        case "$hk_chk" in
          *'"'*|*"'"*|*'\'*|*'$'*|*'`'*|*'#'*|*mkdir*) ;;
          *) # Missing path: the operand of a literal cd, or a literal absolute executable, at the start or after && or ;.
             hk_gone=""
             hk_found="$(printf '%s' "$hk_plain" | grep -Eo '(^|&&|;)[[:space:]]*(cd[[:space:]]+[^[:space:];&|<>]+|/[^[:space:];&|<>]+)')"
             while IFS= read -r hk_p; do
               [ -n "$hk_p" ] || continue
               hk_p="$(printf '%s' "$hk_p" | sed -E 's/^(&&|;)?[[:space:]]*(cd[[:space:]]+)?//')"
               case "$hk_p" in *[*?[]*) continue ;; /*) [ -e "$hk_p" ] || { hk_gone="$hk_p"; break; } ;; esac
             done <<EOP
$hk_found
EOP
             [ -z "$hk_gone" ] || hk_warn "$hk_gone does not exist (for repository paths use \$CLAUDE_PROJECT_DIR)"
             case "$HK_BLOCKING" in *" $hk_ev "*)
               if printf '%s' "$hk_plain" | grep -Eq '(^|[^|])\|[[:space:]]*(head|tail)([[:space:]]|$)' \
                  && ! printf '%s' "$hk_plain" | grep -q pipefail; then
                 hk_warn "a pipe into head/tail discards the check's exit status (set -o pipefail keeps it)"
               fi
               hk_mask="$(printf '%s' "$hk_plain" | grep -Eo '(\|\|[[:space:]]*(true|:)|;[[:space:]]*exit[[:space:]]+0|;[[:space:]]*echo[^;&|]*\$\?[^;&|]*)[[:space:];]*$' | head -n 1)"
               if [ -n "$hk_mask" ] && ! printf '%s' "$hk_plain" | grep -Eq 'exit[[:space:]]+2|set[[:space:]]+-[a-zA-Z]*e'; then
                 hk_warn "ends with '${hk_mask%%[ ;]}': the final command replaces the check's exit status"
               fi ;;
             esac ;;
        esac
      done <<EOF
$hk_rows
EOF
    done
  fi
else
  warn "not inside a git repository — repo-level checks skipped"
fi

# --- 6. user-level statusline --------------------------------------------------------------------
if [ ! -f "$CONFIG_DIR/cc-tuner-statusline.sh" ]; then
  say "     statusline not installed (optional — /cc-tuner:setup install statusline)"
elif cmp -s "$CONFIG_DIR/cc-tuner-statusline.sh" "$PLUGIN_ROOT/assets/statusline/statusline.sh"; then
  ok "statusline script installed and current"
else
  warn "statusline script differs from the plugin's — /cc-tuner:setup install statusline"
fi

say ""
if [ "$miss" -eq 0 ]; then
  say "doctor: no blockers"
else
  say "doctor: blockers found (see MISS lines)"
fi
exit "$miss"
