#!/usr/bin/env bash
# Regression tests for scripts/setup/doctor.sh.
#
# The tool-presence checks are exercised by running doctor with a PATH containing ONLY a stub dir,
# then choosing which of git/jq/gh/python3 to place in it. Symlinking the handful of real utilities
# doctor needs keeps this deterministic on both macOS and ubuntu, where the system paths differ.
#
# The host comes from host.sh, offline, so a fixture picks its host the way a user does: through the
# `origin` remote (github by default, see mkenv) and, for a self-hosted forge, through the config files
# gh and glab keep. The gh and glab stubs log every call to $CALLS, which is how "doctor passed the
# remote's host to the CLI" and "doctor never asked the network which host this is" are asserted.
set -u
DOCTOR="$(cd "$(dirname "$0")/../../scripts/setup" && pwd)/doctor.sh"
fails=0

check() { # check <name> <expected-substring> <actual>
  if printf '%s' "$3" | grep -q "$2"; then echo "PASS $1"; else echo "FAIL $1 (want /$2/ in: $3)"; fails=1; fi
}
absent() {
  if printf '%s' "$3" | grep -q "$2"; then echo "FAIL $1 (unwanted /$2/ present)"; fails=1; else echo "PASS $1"; fi
}

mkenv() { # builds $STUB (PATH) + $H (home) + $R (repo, physical path in $RP)
  T="$(mktemp -d)" || { echo "FATAL: mktemp failed"; exit 1; }
  STUB="$T/bin"; FAKE_HOME="$T/plugin-home"; H="$T/home"; R="$T/repo"
  mkdir -p "$STUB" "$FAKE_HOME" "$H/.claude" "$R"
  MATT_DIR="$T/matt"   # an installed mattpocock-skills copy carrying every skill the flow calls
  for s in grilling domain-modeling codebase-design code-review diagnosing-bugs; do mkdir -p "$MATT_DIR/skills/cat/$s"; : > "$MATT_DIR/skills/cat/$s/SKILL.md"; done
  MKT="$T/marketplaces.json"; printf '[]' > "$MKT"   # `claude plugin marketplace list --json`: none configured
  GH_AUTH_RC=0; GLAB_AUTH_RC=0; GLAB_HELP=both; PROFILE=""
  CALLS="$T/calls"; : > "$CALLS"
  GH_HOSTS="$T/gh-hosts.yml"; GLAB_CFG="$T/glab-config.yml"   # absent until a case writes them
  # `git ls-remote --tags` of the marketplace repository, and the clone `marketplace update` keeps of it.
  LSREMOTE="$T/lsremote"; LSCMD=""; CLONE="$T/clone"; PROMPT="$T/prompt.json"; PROMPT_CMD=""
  printf 'a1\trefs/tags/v0.28.0\nb2\trefs/tags/v0.29.0\nc3\trefs/tags/v0.29.0^{}\nd4\trefs/tags/v0.30.0-rc1\ne5\trefs/tags/v0.9.0\n' > "$LSREMOTE"
  mkdir -p "$CLONE/.claude-plugin"
  printf '{"plugins":[{"name":"cc-tuner","version":"0.27.0"}]}\n' > "$CLONE/.claude-plugin/marketplace.json"
  for u in sed tr grep head tail dirname bash cat sleep mktemp rm cmp find; do
    src="$(command -v "$u")" && ln -s "$src" "$STUB/$u"
  done
  ( cd "$R" && git init -q -b main 2>/dev/null && git remote add origin git@github.com:acme/app.git ) || true
  RP="$(cd "$R" && pwd -P)"   # `git rev-parse --show-toplevel` resolves symlinks; projectPath must match
}
tool() { ln -s "$(command -v "$1")" "$STUB/$1" 2>/dev/null || true; }   # expose a real tool
# gh stub. $1 is the scopes line `gh auth status` prints; GH_AUTH_RC is its exit code. Every call is logged.
# A `repo` call is logged and fails: host detection must never ask the network, so nothing may land there.
ghstub() {
  { printf '#!/bin/sh\necho "gh $*" >> "%s"\nif [ "$1" = repo ]; then exit 1; fi\n' "$CALLS"
    printf 'if [ "$1" = auth ]; then\n  [ %s -eq 0 ] || exit 1\n  cat <<EOF\n  - Token scopes: %s\nEOF\nfi\nexit 0\n' "$GH_AUTH_RC" "$1"
  } > "$STUB/gh"
  chmod +x "$STUB/gh"
}
# glab stub: GLAB_AUTH_RC is the exit code of `glab auth status`; GLAB_HELP picks the flags `glab mr merge
# --help` lists (both | nosha | noauto), the way an older glab lacks them. Every call is logged.
glabstub() {
  { printf '#!/bin/sh\necho "glab $*" >> "%s"\nif [ "$1" = repo ]; then exit 1; fi\n' "$CALLS"
    printf 'if [ "$1" = auth ]; then exit %s; fi\n' "$GLAB_AUTH_RC"
    printf 'if [ "$1" = mr ] && [ "$2" = merge ]; then\n  echo "      --remove-source-branch   Remove source branch"\n'
    [ "$GLAB_HELP" = nosha ]  || printf '  echo "      --sha   Merge only if the HEAD matches this SHA"\n'
    [ "$GLAB_HELP" = noauto ] || printf '  echo "      --auto-merge   Set auto-merge"\n'
    printf 'fi\n'
    printf 'if [ "$1" = mr ] && [ "$2" = note ] && [ "$3" = create ]; then\n'
    [ "$GLAB_HELP" = nonote ] || printf '  echo "  -m --message  Comment or note message."\n  echo "     --resolvable  Create the note as a resolvable discussion thread."\n'
    printf '  exit 0\nfi\nexit 0\n'
  } > "$STUB/glab"
  chmod +x "$STUB/glab"
}
# Point origin at $1, and optionally list hosts the CLIs are logged in to (gh_hosts / glab_hosts).
setremote() { ( cd "$R" && git remote remove origin 2>/dev/null; git remote add origin "$1" ); }
noremote()  { ( cd "$R" && git remote remove origin ); }
gh_hosts()   { { for h in "$@"; do printf '%s:\n    user: me\n' "$h"; done; } > "$GH_HOSTS"; }
glab_hosts() { { printf 'host: gitlab.com\nhosts:\n'; for h in "$@"; do printf '    %s:\n        user:\n' "$h"; done; } > "$GLAB_CFG"; }
# codex stub: `codex login status` exits $1 (0 = logged in) and says so on stdout.
# `codex debug prompt-input` prints $PROMPT (see prompt_input) and logs the directory it ran in to $T/codex-cwd.
codexstub() { printf '#!/bin/sh\nif [ "$1" = login ]; then\n  [ %s -eq 0 ] && echo "Logged in using ChatGPT"\n  exit %s\nfi\nif [ "$1" = debug ]; then\n  pwd >> "%s"\n  %s\n  cat "%s"\nfi\nexit 0\n' "$1" "$1" "$T/codex-cwd" "${CODEX_DEBUG_PRE:-:}" "$PROMPT" > "$STUB/codex"; chmod +x "$STUB/codex"; }
# The messages `codex debug prompt-input` prints, with one "# AGENTS.md instructions for <dir>" entry per argument
# (and, always, the bare global heading and a skills entry that must not be read as a project file).
prompt_input() {
  { printf '[{"type":"additional_tools","id":"x","tools":[]},{"type":"message","role":"user","content":[{"type":"input_text","text":"- skill: see AGENTS.md instructions for the rest"},{"type":"input_text","text":"# AGENTS.md instructions\\n\\n<INSTRUCTIONS>global</INSTRUCTIONS>"}'
    for d in "$@"; do printf ',{"type":"input_text","text":"# AGENTS.md instructions for %s\\n\\n<INSTRUCTIONS>x</INSTRUCTIONS>"}' "$d"; done
    printf ']}]\n'; } > "$PROMPT"
}
# Stand in for `claude plugin marketplace list --json`: $1 is the JSON array it prints.
marketplaces() { printf '%s' "$1" > "$MKT"; }
matt_only() { claude_plugins '[{"id":"mattpocock-skills@mattpocock","version":"1.0.0","scope":"user","enabled":true,"installPath":"__MATT__"}]'; }
# Stand in for `claude plugin list --json`; $1 is the JSON array it prints, with `__REPO__` standing
# for this fixture's repo path. Pass it as a single-quoted literal: bash 3.2 brace-expands a quoted
# command substitution used as a function argument, which shreds JSON objects into separate words.
claude_plugins() {
  { printf '#!/bin/sh\ncat <<%s\n' "'PLUGINS_EOF'"
    printf '%s\n' "$1" | sed -e "s|__REPO__|$RP|g" -e "s|__MATT__|$MATT_DIR|g"
    printf 'PLUGINS_EOF\n'
  } > "$STUB/claude"
  chmod +x "$STUB/claude"
}
plugins_ok() {   # both companions installed user-wide
  claude_plugins '[
    {"id":"mattpocock-skills@mattpocock","version":"1.0.0","scope":"user","enabled":true,"installPath":"__MATT__"},
    {"id":"cc-codex-triage@cc-codex-triage","version":"0.10.0","scope":"user","enabled":true}
  ]'
}
# `env -u`: both variables leak in from the developer's session and would decide its hints.
run() { ( cd "${1:-$R}" && env -u CLAUDE_CODE_ENABLE_TODO_TOOLS -u CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CLAUDE_CONFIG_DIR="$PROFILE" \
          CC_TUNER_GH_HOSTS_FILE="$GH_HOSTS" CC_TUNER_GLAB_CONFIG_FILE="$GLAB_CFG" \
          CC_TUNER_MARKETPLACE_LIST_CMD="cat $MKT" CC_TUNER_LS_REMOTE_CMD="${LSCMD:-cat $LSREMOTE}" \
          CC_TUNER_NETWORK_TIMEOUT="${NET_TIMEOUT:-10}" bash "$DOCTOR" "${2:-quick}" 2>&1 ); }

# --- baseline: everything present -> no blockers, exit 0 -----------------------------------------
mkenv; tool git; tool jq; tool python3; ghstub "'gist', 'project', 'repo'"; plugins_ok
OUT="$(run)"; rc=$?
check   "baseline-exit0"      "doctor: no blockers" "$OUT"
absent  "baseline-no-miss"    "^MISS "                "$OUT"
check   "baseline-version"    "mattpocock-skills@mattpocock 1.0.0 (user)" "$OUT"
[ $rc -eq 0 ] || { echo "FAIL baseline-rc (rc=$rc)"; fails=1; }
check   "matt-setup-missing-warned" "mattpocock-skills not configured for this repo" "$OUT"
check   "heavy-list-absent-warns"   "WARN heavy-command list not written — /cc-tuner:setup install heavy-commands" "$OUT"
absent  "heavy-list-absent-not-ok"  "ok   heavy-command list" "$OUT"
mkdir -p "$R/.claude/cc-tuner" && printf '# commands that start a heavy check\nmake check\n' > "$R/.claude/cc-tuner/heavy-commands"
OUT="$(run)"
check   "heavy-list-present-ok"     "ok   heavy-command list: 1 entry (.claude/cc-tuner/heavy-commands)" "$OUT"
absent  "heavy-list-present-no-warn" "heavy-command list not written" "$OUT"
check   "heavy-list-present-no-blockers" "doctor: no blockers" "$OUT"
printf '# only a comment\n\n' > "$R/.claude/cc-tuner/heavy-commands"
OUT="$(run)"
check   "heavy-list-empty-warns"    "WARN heavy-command list has no entries" "$OUT"
absent  "heavy-list-empty-not-ok"   "ok   heavy-command list" "$OUT"
printf 'make check\npytest\n' > "$R/.claude/cc-tuner/heavy-commands"
check   "heavy-list-counts-entries" "ok   heavy-command list: 2 entries" "$(run)"
rm -rf "$R/.claude/cc-tuner"
mkdir -p "$R/docs/agents" && : > "$R/docs/agents/issue-tracker.md"
absent  "matt-setup-present-quiet"  "mattpocock-skills not configured" "$(run)"
# Whether the session's instructions point at docs/agents is not doctor's to judge. It used to
# re-implement instruction loading for that, and warned "AGENTS.md is switched off by CLAUDE.md" in
# exactly this layout, which is false under the claude-md-and-agents-md mode.
printf '## Agent skills\n\nSee `docs/agents/issue-tracker.md`.\n' > "$R/AGENTS.md"
printf 'Project instructions.\n' > "$R/CLAUDE.md"
OUT="$(run)"
absent  "matt-setup-no-pointer-guess"      "docs/agents pointer"        "$OUT"
absent  "matt-setup-no-loading-claim"      "switches native AGENTS.md"  "$OUT"
check   "matt-setup-layout-has-no-blockers" "doctor: no blockers"       "$OUT"
rm -f "$R/AGENTS.md" "$R/CLAUDE.md"
# The same plugin from the official marketplace is the same plugin: its skills are addressed by
# plugin name. Listed only as mattpocock-skills@claude-plugins-official it used to be a MISS.
claude_plugins '[
  {"id":"mattpocock-skills@claude-plugins-official","version":"1.3.1","scope":"user","enabled":true,"installPath":"__MATT__"},
  {"id":"cc-codex-triage@cc-codex-triage","version":"0.14.0","scope":"user","enabled":true}
]'
OUT="$(run)"
check   "matt-official-marketplace-is-installed" "ok   mattpocock-skills@mattpocock 1.3.1 (user) as mattpocock-skills@claude-plugins-official" "$OUT"
absent  "matt-official-marketplace-no-miss"      "MISS mattpocock-skills"  "$OUT"
check   "matt-official-marketplace-no-blockers"  "doctor: no blockers"     "$OUT"
plugins_ok
rm -rf "$R/docs/agents"
# Outside a repository there is no repo config to judge; the repo checks below are skipped too.
NOGIT="$T/plain"; mkdir -p "$NOGIT"
absent  "matt-setup-skipped-outside-git" "mattpocock-skills not configured" "$(run "$NOGIT")"
rm -rf "$T"

# --- jq missing -> WARN, and it must NOT block ---------------------------------------------------
# /cc-tuner:setup stops on a non-zero exit, so a MISS here halted the whole setup over jq, which
# most nodes never call. The two consumers that do need it -- the statusline node and tests/run.sh -- refuse on
# their own, at the point of use.
mkenv; tool git; tool python3; ghstub "'project'"; plugins_ok
OUT="$(run)"; rc=$?
check  "jq-missing-warned"  "WARN jq" "$OUT"
absent "jq-missing-says-nothing-of-the-test-runner" "test runner" "$OUT"
absent "jq-missing-no-miss" "^MISS "    "$OUT"
[ $rc -eq 0 ] && echo "PASS jq-missing-rc0" || { echo "FAIL jq-missing-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"

# --- gh present but token has no project scope -> WARN with the refresh hint, and no block --------
# A spec may say `board: none`, and that repo never runs a board command. Step 4 of /cc-tuner:setup
# owns the refusal, because it is the step that actually needs the scope.
mkenv; tool git; tool jq; ghstub "'gist', 'repo'"; plugins_ok
OUT="$(run)"; rc=$?
check  "no-project-scope-flagged" "WARN gh token lacks the 'project' scope" "$OUT"
check  "no-project-scope-hint"    "gh auth refresh -s project"              "$OUT"
absent "no-project-scope-no-miss" "^MISS "                                    "$OUT"
[ $rc -eq 0 ] && echo "PASS no-project-scope-rc0" || { echo "FAIL no-project-scope-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"

# --- `read:project` must NOT satisfy the project scope (substring trap) --------------------------
# `gh project item-edit` needs write. A substring match would report a working board and be wrong.
mkenv; tool git; tool jq; ghstub "'gist', 'read:project', 'repo'"; plugins_ok
OUT="$(run)"
check "read-project-not-accepted" "WARN gh token lacks the 'project' scope" "$OUT"
rm -rf "$T"

# --- companion plugins absent -> MISS lines carrying the install hints ---------------------------
mkenv; tool git; tool jq; ghstub "'project'"; claude_plugins '[]'
OUT="$(run)"; rc=$?
check "plugins-missing-flagged" "MISS mattpocock-skills"            "$OUT"
check "plugins-missing-hint"    "/plugin install mattpocock-skills" "$OUT"
[ $rc -eq 1 ] && echo "PASS plugins-missing-rc1" || { echo "FAIL plugins-missing-rc1 (rc=$rc)"; fails=1; }
rm -rf "$T"

# --- `claude plugin list` unavailable -> degraded, not a blocker ---------------------------------
mkenv; tool git; tool jq; ghstub "'project'"        # no claude on PATH
OUT="$(run)"; rc=$?
check  "plugin-list-unavailable-warned" "WARN could not list installed plugins" "$OUT"
absent "plugin-list-unavailable-no-miss" "^MISS "                                 "$OUT"
[ $rc -eq 0 ] || { echo "FAIL plugin-list-unavailable-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"

# --- an install scoped to ANOTHER project cannot answer for this repo -----------------------------
mkenv; tool git; tool jq; ghstub "'project'"
claude_plugins '[
  {"id":"mattpocock-skills@mattpocock","version":"9.9.9","scope":"project","enabled":true,"installPath":"__MATT__","projectPath":"/somewhere/else"},
  {"id":"cc-codex-triage@cc-codex-triage","version":"0.10.0","scope":"user","enabled":true}
]'
OUT="$(run)"
check  "foreign-project-ignored"  "MISS mattpocock-skills" "$OUT"
absent "foreign-version-not-used" "9.9.9"                  "$OUT"
rm -rf "$T"

# --- precedence: this repo's project-scoped install wins over the user-wide one -------------------
# `claude plugin list --json` returns every installation with `enabled: true` and no `active` field,
# so without this order doctor reports whichever row happens to come first — a coin flip on version.
mkenv; tool git; tool jq; ghstub "'project'"
claude_plugins '[
  {"id":"mattpocock-skills@mattpocock","version":"1.0.0","scope":"user","enabled":true,"installPath":"__MATT__"},
  {"id":"mattpocock-skills@mattpocock","version":"2.0.0","scope":"project","enabled":true,"installPath":"__MATT__","projectPath":"__REPO__"},
  {"id":"mattpocock-skills@mattpocock","version":"9.9.9","scope":"project","enabled":true,"installPath":"__MATT__","projectPath":"/somewhere/else"},
  {"id":"cc-codex-triage@cc-codex-triage","version":"0.10.0","scope":"user","enabled":true}
]'
OUT="$(run)"
check  "project-scope-wins"    "mattpocock-skills@mattpocock 2.0.0 (project)" "$OUT"
absent "user-scope-not-chosen" "mattpocock-skills@mattpocock 1.0.0"           "$OUT"
absent "other-project-not-chosen" "9.9.9"                                     "$OUT"
rm -rf "$T"

# --- a disabled install is not an install --------------------------------------------------------
# A disabled plugin does not load its commands, so `/review --required` cannot run. Reporting it `ok`
# would be a false green in the one tool whose job is to say whether the environment works.
mkenv; tool git; tool jq; ghstub "'project'"
claude_plugins '[
  {"id":"mattpocock-skills@mattpocock","version":"1.0.0","scope":"user","enabled":true,"installPath":"__MATT__"},
  {"id":"mattpocock-skills@mattpocock","version":"2.0.0","scope":"project","enabled":false,"projectPath":"__REPO__"},
  {"id":"cc-codex-triage@cc-codex-triage","version":"0.10.0","scope":"user","enabled":true}
]'
OUT="$(run)"
absent "disabled-install-not-chosen" "mattpocock-skills@mattpocock 2.0.0" "$OUT"
check  "disabled-falls-back-to-enabled" "mattpocock-skills@mattpocock 1.0.0 (user)" "$OUT"

# ...and when the only install is disabled, that is a MISS, not a silent pass.
claude_plugins '[
  {"id":"mattpocock-skills@mattpocock","version":"2.0.0","scope":"user","enabled":false},
  {"id":"cc-codex-triage@cc-codex-triage","version":"0.10.0","scope":"user","enabled":true}
]'
OUT="$(run)"
check "only-install-disabled-misses" "MISS mattpocock-skills@mattpocock" "$OUT"
# A disabled copy needs `enable`; an install command for it is the wrong fix.
check  "only-install-disabled-says-disabled" "MISS mattpocock-skills@mattpocock is disabled" "$OUT"
check  "only-install-disabled-enable-hint"   "/plugin enable mattpocock-skills@mattpocock" "$OUT"
absent "only-install-disabled-no-install-hint" "/plugin install mattpocock-skills"        "$OUT"
# ...but only the copy that applies HERE: another project's disabled install is not this repo's to enable.
claude_plugins '[
  {"id":"mattpocock-skills@mattpocock","version":"2.0.0","scope":"project","enabled":false,"projectPath":"/somewhere/else"},
  {"id":"cc-codex-triage@cc-codex-triage","version":"0.10.0","scope":"user","enabled":true}
]'
OUT="$(run)"
check  "foreign-disabled-install-gets-install-hint" "/plugin marketplace add mattpocock/skills" "$OUT"
absent "foreign-disabled-install-no-enable-hint"    "/plugin enable"                          "$OUT"
rm -rf "$T"

# --- installed SDLC rule compared with the plugin's template ---------------------------------
# Presence alone reported "ok" for rules three releases old; the header carries the template version.
TEMPLATE="$(cd "$(dirname "$0")/../../assets/sdlc" && pwd)/rule.template.md"
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
mkdir -p "$R/.claude/rules"; cat "$TEMPLATE" > "$R/.claude/rules/sdlc.md"
OUT="$(run)"
check  "sdlc-current-ok"  "ok   SDLC rule installed and current" "$OUT"
printf '%s' "$(cat "$TEMPLATE")" > "$R/.claude/rules/sdlc.md"
check  "sdlc-missing-final-newline-differs" "WARN SDLC rule .* differs" "$(run)"
cat "$TEMPLATE" > "$R/.claude/rules/sdlc.md"
printf '<!-- cc-tuner:sdlc v0.10.0 — installed by an older setup. -->\nold\n' > "$R/.claude/rules/sdlc.md"
OUT="$(run)"
check  "sdlc-stale-warned" "WARN SDLC rule v0.10.0 differs from the plugin's v" "$OUT"
check  "sdlc-stale-hint"   "/cc-tuner:setup install sdlc" "$OUT"
absent "sdlc-stale-no-miss" "^MISS " "$OUT"
rm -rf "$T"

# --- an installed mattpocock-skills copy that lacks a skill the flow calls is not ok --------------------
mkenv; tool git; tool jq; tool python3; ghstub "'project'"; plugins_ok
rm -rf "$MATT_DIR/skills/cat/codebase-design"
OUT="$(run)"; rc=$?
check  "matt-incomplete-copy-misses"        "MISS mattpocock-skills@mattpocock .*codebase-design"         "$OUT"
check  "matt-incomplete-copy-names-the-update" "claude plugin update mattpocock-skills@mattpocock"        "$OUT"
absent "matt-incomplete-copy-not-ok"        "ok   mattpocock-skills@mattpocock"                            "$OUT"
[ $rc -eq 1 ] && echo "PASS matt-incomplete-copy-blocks" || { echo "FAIL matt-incomplete-copy-blocks (rc=$rc)"; fails=1; }
rm -rf "$T"

# --- gh: a stale second account does not fail the check, and only the active account's scopes count ----------
mkenv; tool git; tool jq; tool python3; plugins_ok
printf '#!/bin/sh\nif [ "$1" = auth ]; then\n  case " $* " in *" --active "*) echo "  - Token scopes: '"'"'gist'"'"', '"'"'project'"'"'"; exit 0 ;; esac\n  exit 1\nfi\nexit 0\n' > "$STUB/gh"; chmod +x "$STUB/gh"
OUT="$(run)"
check  "gh-stale-second-account-is-authenticated" "ok   gh (authenticated for github.com)" "$OUT"
check  "gh-active-account-scope-counts"           "ok   gh token has the 'project' scope"  "$OUT"
absent "gh-stale-second-account-no-miss"          "^MISS "                                  "$OUT"
rm -rf "$T"

# --- python3: absent or older than 3.9 names what stops working, and is not a blocker -----------------------
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
OUT="$(run)"; rc=$?
check  "python3-missing-warned"        "WARN python3"            "$OUT"
check  "python3-missing-names-spec"    "WARN python3.*/cc-tuner:spec" "$OUT"
check  "python3-missing-names-verdicts" "WARN python3.*review verdict" "$OUT"
check  "python3-missing-names-heavy"   "WARN python3.*heavy" "$OUT"
absent "python3-missing-no-miss"       "^MISS "                  "$OUT"
[ $rc -eq 0 ] && echo "PASS python3-missing-rc0" || { echo "FAIL python3-missing-rc0 (rc=$rc)"; fails=1; }
printf '#!/bin/sh\nexit 1\n' > "$STUB/python3"; chmod +x "$STUB/python3"
OUT="$(run)"
check  "python3-old-warned"            "WARN python3.*3.9"       "$OUT"
check  "python3-old-names-spec"        "WARN python3.*/cc-tuner:spec" "$OUT"
absent "python3-old-not-ok"            "ok   python3"            "$OUT"
rm -f "$STUB/python3"; tool python3
check  "python3-current-ok"            "ok   python3"            "$(run)"
rm -rf "$T"

# --- MCP probe: only runs in full mode, and reads connection state not mere presence -------------
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
printf '#!/bin/sh\ncat <<EOF\ncontext7: https://mcp.context7.com/mcp (HTTP) - OK Connected\nchrome-devtools: npx chrome-devtools-mcp - X Failed to connect\nEOF\n' > "$STUB/mcpfix"
chmod +x "$STUB/mcpfix"
OUT="$( cd "$R" && PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CLAUDE_CONFIG_DIR="$PROFILE" \
        CC_TUNER_MCP_CMD="mcpfix" bash "$DOCTOR" full 2>&1 )"
check  "mcp-connected-ok"      "ok   MCP 'context7' connected"                 "$OUT"
check  "mcp-not-connected"     "WARN MCP 'chrome-devtools' configured but not" "$OUT"
absent "mcp-not-a-blocker"     "^MISS "                                          "$OUT"

# A server a plugin supplies is listed as plugin:<plugin>:<server>; it is the same server.
printf '#!/bin/sh\ncat <<EOF\nplugin:context7:context7: npx -y @upstash/context7-mcp - OK Connected\nplugin:browser:chrome-devtools: npx chrome-devtools-mcp - OK Connected\nEOF\n' > "$STUB/mcpplugin"
chmod +x "$STUB/mcpplugin"
OUT="$( cd "$R" && PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CLAUDE_CONFIG_DIR="$PROFILE" \
        CC_TUNER_MCP_CMD="mcpplugin" bash "$DOCTOR" full 2>&1 )"
check  "mcp-plugin-server-connected"        "ok   MCP 'context7' connected"       "$OUT"
check  "mcp-plugin-browser-server-connected" "ok   MCP 'chrome-devtools' connected" "$OUT"
absent "mcp-plugin-server-not-unconfigured" "MCP '.*' not configured"                   "$OUT"

# Each missing server says what it costs: research for context7, the browser instrument for chrome-devtools.
printf '#!/bin/sh\necho "other: x - OK Connected"\n' > "$STUB/mcpnone"; chmod +x "$STUB/mcpnone"
OUT="$( cd "$R" && PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CLAUDE_CONFIG_DIR="$PROFILE" \
        CC_TUNER_MCP_CMD="mcpnone" bash "$DOCTOR" full 2>&1 )"
check  "mcp-context7-missing-costs-research" "WARN MCP 'context7' not configured.*WebFetch" "$OUT"
check  "mcp-browser-missing-costs-ui-proof"  "WARN MCP 'chrome-devtools' not configured.*NOT PROVED" "$OUT"
absent "mcp-browser-missing-not-a-research-fallback" "chrome-devtools' not configured.*WebFetch" "$OUT"

# quick mode must NOT probe -- the probe health-checks every server and can hang for 30s each
OUT="$( cd "$R" && PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CLAUDE_CONFIG_DIR="$PROFILE" \
        CC_TUNER_MCP_CMD="mcpfix" bash "$DOCTOR" quick 2>&1 )"
absent "quick-skips-mcp" "MCP 'context7'" "$OUT"
rm -rf "$T"

# --- the native task tools are opt-in on current models -------------------------------------------
# /cc-tuner:spec publishes the visible plan through TaskCreate. From Claude Code 2.1.233 those tools
# are off by default on Opus 4.8 / Sonnet 5 and later. Four eval sessions published no task list
# because of it and the cause was misread as an MCP outage each time, which is why doctor now says it.
# `env -u`: the variable leaks in from the developer's own session when settings.json exports it,
# and the "unset" arm then tests the developer's machine instead of the doctor.
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
OUT="$( cd "$R" && env -u CLAUDE_CODE_ENABLE_TODO_TOOLS -u CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH \
        PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" bash "$DOCTOR" quick 2>&1 )"
check "todo-tools-unset-warns" "CLAUDE_CODE_ENABLE_TODO_TOOLS is not set" "$OUT"
check "spawn-depth-unset-warns" "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH is not set" "$OUT"
absent "spawn-depth-unset-not-a-blocker" "MISS CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH" "$OUT"
absent "todo-tools-unset-not-a-blocker" "MISS CLAUDE_CODE_ENABLE_TODO_TOOLS" "$OUT"
OUT="$( cd "$R" && PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CLAUDE_CONFIG_DIR="$PROFILE" \
        CLAUDE_CODE_ENABLE_TODO_TOOLS=1 CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1 bash "$DOCTOR" quick 2>&1 )"
check "todo-tools-set-ok" "ok   CLAUDE_CODE_ENABLE_TODO_TOOLS is set" "$OUT"
check "spawn-depth-set-ok" "ok   CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1" "$OUT"
OUT="$( cd "$R" && PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CLAUDE_CONFIG_DIR="$PROFILE" \
        CLAUDE_CODE_ENABLE_TODO_TOOLS=1 CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=2 bash "$DOCTOR" quick 2>&1 )"
check "spawn-depth-2-ok" "ok   CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=2" "$OUT"
OUT="$( cd "$R" && PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CLAUDE_CONFIG_DIR="$PROFILE" \
        CLAUDE_CODE_ENABLE_TODO_TOOLS=1 CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=3 bash "$DOCTOR" quick 2>&1 )"
check "spawn-depth-3-warns" "WARN CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=3" "$OUT"
rm -rf "$T"

# --- "cannot tell" is not "not installed" --------------------------------------------------------
# The resolver reports three outcomes: found, absent, and unable to answer. doctor used to end the
# call with `|| return 0`, flattening the last two, so a plugin list it could not parse produced two
# confident MISS lines naming install commands for plugins nobody had looked for. A blocker the user
# cannot act on correctly is worse than a warning that says what is actually wrong.
mkenv; tool git; tool jq; ghstub "'project'"
printf '#!/bin/sh\nprintf "{not-json"\n' > "$STUB/claude"; chmod +x "$STUB/claude"
OUT="$(run)"; rc=$?
check  "unparsable-list-warns"          "WARN mattpocock-skills@mattpocock — could not determine" "$OUT"
absent "unparsable-list-does-not-miss"  "MISS mattpocock-skills"                                  "$OUT"
absent "unparsable-list-no-install-hint" "plugin marketplace add mattpocock"                      "$OUT"
[ $rc -eq 0 ] && echo "PASS unparsable-list-is-not-a-blocker" \
              || { echo "FAIL unparsable-list-is-not-a-blocker (rc=$rc)"; fails=1; }
rm -rf "$T"

# ...and a plugin that really is absent must still be a blocker, or the branch above would pass by
# never reporting anything.
mkenv; tool git; tool jq; ghstub "'project'"
claude_plugins '[{"id":"cc-codex-triage@cc-codex-triage","version":"1","scope":"user","enabled":true,"installPath":"/x"}]'
OUT="$(run)"
check "genuinely-absent-still-misses" "MISS mattpocock-skills@mattpocock not installed" "$OUT"
rm -rf "$T"

# --- statusline detection is home-scoped ---------------------------------------------------------
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
OUT="$(run)"
check "statusline-absent" "statusline not installed" "$OUT"
SL_SRC="$(dirname "$DOCTOR")/../../assets/statusline/statusline.sh"
cat "$SL_SRC" > "$H/.claude/cc-tuner-statusline.sh"
check "statusline-current-ok" "ok   statusline script current" "$(run)"
echo '# older' >> "$H/.claude/cc-tuner-statusline.sh"
OUT="$(run)"
check "statusline-differs-warns" "WARN statusline script differs from the plugin's — /cc-tuner:setup install statusline" "$OUT"
check "statusline-differs-no-block" "doctor: no blockers" "$OUT"
PROFILE="$T/custom profile"; mkdir -p "$PROFILE"
OUT="$(run)"
check "custom-profile-does-not-use-default-script" "statusline not installed" "$OUT"
check "custom-profile-env-hint" "$PROFILE/settings.json" "$OUT"
cat "$SL_SRC" > "$PROFILE/cc-tuner-statusline.sh"
check "custom-profile-script-present" "ok   statusline script current" "$(run)"

rm -rf "$T"

# --- codex is what makes cc-codex-triage necessary ------------------------------------------------
# Without a usable codex the review bridge cannot run, so reporting its plugin as a blocker sends the
# user to install something that would sit idle. Specs then say `review: none:<reason>`.
mkenv; tool git; tool jq; ghstub "'project'"; matt_only          # no codex on PATH, triage not installed
OUT="$(run)"; rc=$?
absent "codex-absent-triage-not-miss"   "MISS cc-codex-triage"             "$OUT"
check  "codex-absent-triage-optional"   "cc-codex-triage.*optional"        "$OUT"
check  "codex-absent-names-review-none" "review: none:"                    "$OUT"
absent "codex-absent-no-install-hint"   "plugin install cc-codex-triage"   "$OUT"
[ $rc -eq 0 ] && echo "PASS codex-absent-rc0" || { echo "FAIL codex-absent-rc0 (rc=$rc)"; fails=1; }
codexstub 1                                                        # codex present, login status fails
OUT="$(run)"; rc=$?
absent "codex-not-logged-in-not-miss"   "^MISS "                             "$OUT"
check  "codex-not-logged-in-hint"       "codex login"                      "$OUT"
check  "codex-not-logged-in-review-none" "review: none:"                   "$OUT"
[ $rc -eq 0 ] && echo "PASS codex-not-logged-in-rc0" || { echo "FAIL codex-not-logged-in-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"

# --- logged-in codex, cc-codex-triage not installed: the install command depends on the marketplace --
mkenv; tool git; tool jq; ghstub "'project'"; matt_only; codexstub 0
OUT="$(run)"; rc=$?
check  "triage-no-marketplace-miss"     "MISS cc-codex-triage@cc-codex-triage not installed" "$OUT"
check  "triage-no-marketplace-add"      "/plugin marketplace add clicktronix/cc-codex-triage" "$OUT"
check  "triage-no-marketplace-install"  "/plugin install cc-codex-triage@cc-codex-triage"     "$OUT"
absent "triage-no-marketplace-no-update" "marketplace update"              "$OUT"
[ $rc -eq 1 ] && echo "PASS triage-logged-in-rc1" || { echo "FAIL triage-logged-in-rc1 (rc=$rc)"; fails=1; }
marketplaces '[{"name":"cc-codex-triage","source":"github","repo":"clicktronix/cc-codex-triage"}]'
OUT="$(run)"
check  "triage-marketplace-configured-installs" "/plugin install cc-codex-triage@cc-codex-triage" "$OUT"
absent "triage-marketplace-configured-no-add"   "marketplace add clicktronix"                     "$OUT"
absent "triage-marketplace-configured-no-update" "marketplace update"                             "$OUT"
printf '#!/bin/sh\nexit 1\n' > "$STUB/mktfail"; chmod +x "$STUB/mktfail"
OUT="$( cd "$R" && PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CC_TUNER_MARKETPLACE_LIST_CMD="mktfail" bash "$DOCTOR" quick 2>&1 )"
check  "marketplace-list-failed-still-adds"     "/plugin marketplace add clicktronix/cc-codex-triage" "$OUT"
rm -rf "$T"

# --- mattpocock-skills gets the same marketplace-aware hint ---------------------------------------
mkenv; tool git; tool jq; ghstub "'project'"; claude_plugins '[]'
OUT="$(run)"
check  "matt-no-marketplace-add"        "/plugin marketplace add mattpocock/skills"  "$OUT"
check  "matt-no-marketplace-install"    "/plugin install mattpocock-skills@mattpocock" "$OUT"
absent "matt-no-marketplace-commands-not-chained" "&&" "$OUT"
check  "matt-no-marketplace-commands-on-own-lines" "^ *\/plugin marketplace add mattpocock/skills$" "$OUT"
marketplaces '[{"name":"mattpocock","source":"github","repo":"mattpocock/skills"}]'
OUT="$(run)"
check  "matt-marketplace-configured-installs" "/plugin install mattpocock-skills@mattpocock" "$OUT"
absent "matt-marketplace-configured-no-add"   "marketplace add mattpocock"                   "$OUT"
rm -rf "$T"

# --- triage installed but codex unusable: the bridge cannot run ----------------------------------
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
OUT="$(run)"; rc=$?
check  "triage-installed-codex-absent-warns"   "WARN cc-codex-triage@cc-codex-triage .*cannot run" "$OUT"
absent "triage-installed-codex-absent-no-miss" "^MISS "                                              "$OUT"
[ $rc -eq 0 ] && echo "PASS triage-installed-codex-absent-rc0" || { echo "FAIL triage-installed-codex-absent-rc0 (rc=$rc)"; fails=1; }
codexstub 1
check  "triage-installed-not-logged-in-warns"  "WARN cc-codex-triage@cc-codex-triage .*codex login" "$(run)"
codexstub 0
OUT="$(run)"
check  "triage-unusable-install-requires-setup" "review bridge incompatible" "$OUT"
check  "triage-unusable-install-names-the-update" "claude plugin marketplace update cc-codex-triage" "$OUT"
check  "triage-unusable-install-names-the-plugin-update" "claude plugin update cc-codex-triage@cc-codex-triage" "$OUT"
absent "triage-unusable-install-is-not-circular" "run /cc-tuner:setup doctor" "$OUT"
absent "triage-installed-codex-ready-quiet"     "cannot run"                                        "$OUT"
rm -rf "$T"

# --- a same-named marketplace from another repository is a stop, not an install ---------------------
# `marketplace list` rows carry `repo`. Matching by name alone sent a one-yes, user-scope install to
# whatever repository owned the name; the hint now names both sources and offers no install.
mkenv; tool git; tool jq; ghstub "'project'"; claude_plugins '[]'
marketplaces '[{"installLocation":"/x/m","name":"mattpocock","repo":"someone-else/skills","source":"github"}]'
OUT="$(run)"; rc=$?
check  "conflict-misses-matt"        "MISS mattpocock-skills@mattpocock" "$OUT"
check  "conflict-names-found-source" "configured from someone-else/skills" "$OUT"
check  "conflict-names-expected-source" "expected mattpocock/skills"      "$OUT"
absent "conflict-offers-no-install"  "/plugin install mattpocock-skills"  "$OUT"
absent "conflict-offers-no-add"      "marketplace add mattpocock"         "$OUT"
[ $rc -eq 1 ] && echo "PASS conflict-rc1" || { echo "FAIL conflict-rc1 (rc=$rc)"; fails=1; }
rm -rf "$T"
mkenv; tool git; tool jq; ghstub "'project'"; matt_only; codexstub 0
marketplaces '[{"installLocation":"/x/m","name":"cc-codex-triage","repo":"someone-else/triage","source":"github"}]'
OUT="$(run)"
check  "triage-conflict-misses"      "MISS cc-codex-triage@cc-codex-triage" "$OUT"
check  "triage-conflict-names-both"  "someone-else/triage.*expected clicktronix/cc-codex-triage" "$OUT"
absent "triage-conflict-no-install"  "/plugin install cc-codex-triage"     "$OUT"
rm -rf "$T"

# --- a disabled cc-codex-triage with a usable codex needs `enable` -------------------------------------
mkenv; tool git; tool jq; ghstub "'project'"; codexstub 0
claude_plugins '[
  {"id":"mattpocock-skills@mattpocock","version":"1.0.0","scope":"user","enabled":true,"installPath":"__MATT__"},
  {"id":"cc-codex-triage@cc-codex-triage","version":"0.10.0","scope":"user","enabled":false}
]'
OUT="$(run)"; rc=$?
check  "triage-disabled-misses"       "MISS cc-codex-triage@cc-codex-triage is disabled" "$OUT"
check  "triage-disabled-enable-hint"  "/plugin enable cc-codex-triage@cc-codex-triage"   "$OUT"
absent "triage-disabled-no-install"   "/plugin install cc-codex-triage"                  "$OUT"
[ $rc -eq 1 ] && echo "PASS triage-disabled-rc1" || { echo "FAIL triage-disabled-rc1 (rc=$rc)"; fails=1; }
rm -rf "$T"

# --- a repository that declined Codex review ----------------------------------------------------------
# companion.sh owns the record: `cc-tuner-review: none:<reason>` in sdlc.local.md. With it, the
# missing bridge is a plain line carrying the recorded reason, never a blocker, even with codex ready.
mkenv; tool git; tool jq; ghstub "'project'"; matt_only; codexstub 0
mkdir -p "$R/.claude/rules"; printf 'cc-tuner-review: none:declined-in-setup\n' > "$R/.claude/rules/sdlc.local.md"
OUT="$(run)"; rc=$?
absent "optout-triage-not-miss"        "^MISS "                                   "$OUT"
check  "optout-names-recorded-reason"  "review: none:declined-in-setup"         "$OUT"
check  "optout-says-opted-out"         "cc-codex-triage.*opted out"             "$OUT"
absent "optout-no-install-hint"        "plugin install cc-codex-triage"         "$OUT"
[ $rc -eq 0 ] && echo "PASS optout-rc0" || { echo "FAIL optout-rc0 (rc=$rc)"; fails=1; }
plugins_ok
OUT="$(run)"
absent "optout-installed-triage-no-warn" "WARN cc-codex-triage"                 "$OUT"
check  "optout-installed-triage-names-reason" "cc-codex-triage@cc-codex-triage 0.10.0 .*review: none:declined-in-setup" "$OUT"
rm -rf "$T"

# --- without jq the list is not read at all, and the reason is jq, not the list -------------------
mkenv; tool git; tool python3; ghstub "'project'"; plugins_ok
OUT="$(run)"
check  "no-jq-names-jq-as-reason"        "companion plugin checks skipped.*jq" "$OUT"
check  "no-jq-names-plan-restore-off"    "SessionStart plan restore"           "$OUT"
absent "no-jq-not-a-list-failure"        "could not list installed plugins"    "$OUT"
rm -rf "$T"
mkenv; tool git; tool jq; ghstub "'project'"       # jq present, claude absent: the list command failed
OUT="$(run)"
check  "list-failure-says-list-failed"   "could not list installed plugins" "$OUT"
absent "list-failure-does-not-blame-jq"  "SessionStart plan restore"        "$OUT"
rm -rf "$T"

# --- the host decides which CLI is checked ---------------------------------------------------------
# The host is host.sh's answer, so it is driven through origin and the CLIs' config files. Only the CLI of
# the detected host is checked, against the remote's host, and a missing or logged-out one blocks.
# github: gh is checked, glab is not mentioned.
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
OUT="$(run)"
check  "host-github-detected"      "ok   host: github (remote origin, github.com)" "$OUT"
check  "host-github-checks-gh"     "ok   gh"      "$OUT"
absent "host-github-no-glab"       "glab"         "$OUT"
check  "host-github-gh-gets-remote-host" "gh auth status --active --hostname github.com" "$(cat "$CALLS")"
absent "host-never-asks-the-network" "repo" "$(cat "$CALLS")"
GH_AUTH_RC=1; ghstub "'project'"
OUT="$(run)"; rc=$?
check  "gh-unauthenticated-misses" "MISS gh is not authenticated" "$OUT"
check  "gh-unauthenticated-hint"   "gh auth login --hostname github.com" "$OUT"
[ $rc -eq 1 ] && echo "PASS gh-unauthenticated-rc1" || { echo "FAIL gh-unauthenticated-rc1 (rc=$rc)"; fails=1; }
rm -rf "$T"

# github with gh not installed: delivery goes through gh, so it blocks (it was a WARN before host.sh, review H6)
mkenv; tool git; tool jq; plugins_ok
OUT="$(run)"; rc=$?
check  "gh-missing-misses"         "MISS gh — " "$OUT"
check  "gh-missing-names-install-page" "install: https://cli.github.com" "$OUT"
absent "gh-missing-no-brew"        "brew" "$OUT"
[ $rc -eq 1 ] && echo "PASS gh-missing-rc1" || { echo "FAIL gh-missing-rc1 (rc=$rc)"; fails=1; }
rm -rf "$T"

# github Enterprise: a host gh is logged in to, with gh checked against THAT host
mkenv; tool git; tool jq; ghstub "'repo'"; plugins_ok
setremote https://ghe.corp.example/acme/app.git; gh_hosts github.com ghe.corp.example
OUT="$(run)"
check  "host-ghe-detected"         "ok   host: github (remote origin, ghe.corp.example)" "$OUT"
check  "host-ghe-gh-gets-its-host" "gh auth status --active --hostname ghe.corp.example" "$(cat "$CALLS")"
check  "host-ghe-refresh-hint-names-host" "gh auth refresh --hostname ghe.corp.example -s project" "$OUT"
rm -rf "$T"

# github by its URL, gh logged out: the host needs no CLI to be known, and the finding is the login
mkenv; tool git; tool jq; GH_AUTH_RC=1; ghstub "'project'"; plugins_ok
OUT="$(run)"
check  "host-github-by-url"             "host: github"                  "$OUT"
check  "host-github-by-url-unauth-miss" "MISS gh is not authenticated"  "$OUT"
rm -rf "$T"

# an SSH alias for github.com: the host is the alias target, gh is asked about that
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
SSHSTUB="$T/ssh"; printf '#!/bin/sh\necho "hostname github.com"\n' > "$SSHSTUB"; chmod +x "$SSHSTUB"
setremote git@github-work:acme/app.git
OUT="$( cd "$R" && PATH="$STUB" HOME="$FAKE_HOME" CC_TUNER_HOME="$H" CC_TUNER_SSH_CMD="$SSHSTUB" \
        CC_TUNER_GH_HOSTS_FILE="$GH_HOSTS" CC_TUNER_GLAB_CONFIG_FILE="$GLAB_CFG" \
        CC_TUNER_MARKETPLACE_LIST_CMD="cat $MKT" bash "$DOCTOR" 2>&1 )"
check  "host-alias-resolves-to-github" "ok   host: github (remote origin, github.com)" "$OUT"
rm -rf "$T"

# a lookalike is not github: the old substring match said github for this URL
mkenv; tool git; tool jq; ghstub "'project'"; glabstub; plugins_ok
setremote git@gitlab.com:acme/github.com-mirror.git
OUT="$(run)"
check  "host-substring-trap-is-gitlab" "ok   host: gitlab (remote origin, gitlab.com)" "$OUT"
absent "host-substring-trap-no-gh"     "ok   gh"                                     "$OUT"
rm -rf "$T"

# the origin remote decides, not the first one
mkenv; tool git; tool jq; ghstub "'project'"; glabstub; plugins_ok
( cd "$R" && git remote add aaa-mirror https://github.com/acme/app.git )
setremote https://gitlab.com/acme/app.git
OUT="$(run)"
check  "host-origin-not-first-remote" "ok   host: gitlab (remote origin, gitlab.com)" "$OUT"
rm -rf "$T"

# only remote, not named origin
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
noremote; ( cd "$R" && git remote add upstream https://github.com/acme/app.git )
check  "host-only-remote-used"     "ok   host: github (remote upstream, github.com)" "$(run)"
rm -rf "$T"

# several remotes and no origin: a question, not a guess
mkenv; tool git; tool jq; ghstub "'project'"; glabstub; plugins_ok
noremote; ( cd "$R" && git remote add a https://github.com/acme/app.git && git remote add b https://gitlab.com/acme/app.git )
OUT="$(run)"; rc=$?
check  "host-ambiguous-warns"      "WARN host: ambiguous" "$OUT"
check  "host-ambiguous-asks"       "select the delivery remote with CC_TUNER_REMOTE" "$OUT"
absent "host-ambiguous-no-miss"    "^MISS "                                                       "$OUT"
[ $rc -eq 0 ] && echo "PASS host-ambiguous-rc0" || { echo "FAIL host-ambiguous-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"

# gitlab: glab is checked against the remote's host, gh is not asked about at all.
mkenv; tool git; tool jq; GH_AUTH_RC=1; ghstub "'project'"; glabstub; plugins_ok
setremote https://gitlab.com/acme/app.git
OUT="$(run)"; rc=$?
check  "host-gitlab-detected"     "ok   host: gitlab (remote origin, gitlab.com)" "$OUT"
check  "host-gitlab-checks-glab"  "ok   glab"                "$OUT"
absent "host-gitlab-no-gh-miss"   "^MISS "                     "$OUT"
absent "host-gitlab-no-gh-line"   "gh is not authenticated"  "$OUT"
check  "host-gitlab-glab-gets-remote-host" "glab auth status --hostname gitlab.com" "$(cat "$CALLS")"
absent "host-gitlab-gh-never-run"  "^gh "                    "$(cat "$CALLS")"
absent "host-never-asks-the-network-glab" "repo" "$(cat "$CALLS")"
[ $rc -eq 0 ] && echo "PASS host-gitlab-rc0" || { echo "FAIL host-gitlab-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"

# self-hosted GitLab: a host glab is logged in to
mkenv; tool git; tool jq; glabstub; plugins_ok
setremote git@git.corp.example:acme/app.git; glab_hosts gitlab.com git.corp.example
OUT="$(run)"
check  "host-gitlab-self-hosted"   "ok   host: gitlab (remote origin, git.corp.example)" "$OUT"
check  "host-gitlab-self-hosted-glab-gets-its-host" "glab auth status --hostname git.corp.example" "$(cat "$CALLS")"
rm -rf "$T"

# gitlab, glab logged out -> a blocker (it was a WARN before host.sh, review H6)
mkenv; tool git; tool jq; GLAB_AUTH_RC=1; ghstub "'project'"; glabstub; plugins_ok
setremote https://gitlab.com/acme/app.git
OUT="$(run)"; rc=$?
check  "host-gitlab-unauth-misses" "MISS glab is not authenticated"  "$OUT"
check  "host-gitlab-unauth-hint"   "glab auth login --hostname gitlab.com" "$OUT"
[ $rc -eq 1 ] && echo "PASS host-gitlab-unauth-rc1" || { echo "FAIL host-gitlab-unauth-rc1 (rc=$rc)"; fails=1; }
rm -rf "$T"

# gitlab, glab not installed
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
setremote https://gitlab.com/acme/app.git
OUT="$(run)"; rc=$?
check  "glab-missing-misses"       "MISS glab — "                                    "$OUT"
check  "glab-missing-names-install-page" "install: https://gitlab.com/gitlab-org/cli" "$OUT"
absent "glab-missing-no-brew"      "brew"                                            "$OUT"
[ $rc -eq 1 ] && echo "PASS glab-missing-rc1" || { echo "FAIL glab-missing-rc1 (rc=$rc)"; fails=1; }
rm -rf "$T"

# gitlab, glab too old for the route's pinned merge: --sha and --auto-merge are each required
for missing in nosha noauto; do
  mkenv; tool git; tool jq; GLAB_HELP=$missing; glabstub; plugins_ok
  setremote https://gitlab.com/acme/app.git
  OUT="$(run)"; rc=$?
  check  "glab-too-old-$missing-misses" "MISS glab is too old — 'glab mr merge' lacks --sha or --auto-merge" "$OUT"
  check  "glab-too-old-$missing-authenticated-still-ok" "ok   glab (authenticated" "$OUT"
  [ $rc -eq 1 ] && echo "PASS glab-too-old-$missing-rc1" || { echo "FAIL glab-too-old-$missing-rc1 (rc=$rc)"; fails=1; }
  rm -rf "$T"
done

# local: no remote; neither CLI is mentioned, nothing blocks
mkenv; tool git; tool jq; plugins_ok; noremote
OUT="$(run)"; rc=$?
check  "host-local-detected"  "host: local"  "$OUT"
absent "host-local-no-gh"     "gh"           "$OUT"
absent "host-local-no-glab"   "glab"         "$OUT"
absent "host-local-no-miss"   "^MISS "         "$OUT"
[ $rc -eq 0 ] && echo "PASS host-local-rc0" || { echo "FAIL host-local-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"

# other: a remote neither CLI is logged in to. Not a blocker; the WARN names the host and both logins
mkenv; tool git; tool jq; ghstub "'project'"; glabstub; plugins_ok
setremote git@git.example.org:acme/app.git
OUT="$(run)"; rc=$?
check  "host-other-detected"       "host: other"            "$OUT"
check  "host-other-needs-a-route"  "route you describe"     "$OUT"
check  "host-other-names-setup"    "host: other.*install delivery-route" "$OUT"
check  "host-other-names-host"     "remote origin (git.example.org)" "$OUT"
check  "host-other-hints-gh-login"   "gh auth login --hostname git.example.org"   "$OUT"
check  "host-other-hints-glab-login" "glab auth login --hostname git.example.org" "$OUT"
absent "host-other-no-miss"        "^MISS "                   "$OUT"
absent "host-other-never-runs-a-cli" "auth"                 "$(cat "$CALLS")"
[ $rc -eq 0 ] && echo "PASS host-other-rc0" || { echo "FAIL host-other-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"

# other, remote is a filesystem path: no host to log in to, and no login is suggested
mkenv; tool git; tool jq; plugins_ok
setremote /srv/git/app.git
OUT="$(run)"
check  "host-other-path-says-no-host" "has no host name to log in to" "$OUT"
absent "host-other-path-no-login-hint" "auth login"                    "$OUT"
rm -rf "$T"

# not a git repository: no host, and the host section says so rather than guessing
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
mkdir -p "$T/plain"
OUT="$(run "$T/plain")"; rc=$?
check  "host-not-a-repo"           "host not detected (not inside a git repository)" "$OUT"
absent "host-not-a-repo-no-gh"     "gh "                                              "$OUT"
[ $rc -eq 0 ] && echo "PASS host-not-a-repo-rc0" || { echo "FAIL host-not-a-repo-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"

# --- the delivery route key block in sdlc.local.md ------------------------------------------------
# The block is produced by scripts/setup/route.sh write and read back by route.sh check, which doctor
# calls, so every fixture here is written by the real producer. The file is first built the way setup
# builds it (a header and a delta) and the writer appends or replaces the block; hand-made blocks appear
# only for states the producer refuses to make (malformed, CRLF).
ROUTE_SH="$(cd "$(dirname "$DOCTOR")" && pwd)/route.sh"
ROUTE_CMD="/cc-tuner:setup install delivery-route"
route_file() { mkdir -p "$R/.claude/rules"; printf '%s' "$R/.claude/rules/sdlc.local.md"; }
# Write the route for host $1 (and body file $2 for other) into a sdlc.local.md that has prose
# before and after, with the real producer. The producer needs mktemp, cp and mv, which doctor's stubbed
# PATH does not have, so it runs on the caller's PATH.
write_route() {
  f="$(route_file)"
  printf '# SDLC — repo-specific deltas\n\nboard: 3\n' > "$f"
  PATH="$ORIG_PATH" bash "$ROUTE_SH" write "$1" "$f" ${2:+"$2"} >/dev/null || { echo "FAIL write_route $1"; fails=1; }
  printf '\nmore deltas\n' >> "$f"
}
ORIG_PATH="$PATH"
OTHER_BODY_FILE="$(mktemp)"; printf 'Open a review on our forge, wait for two approvals, merge from the UI.\n' > "$OTHER_BODY_FILE"
gitlab_env() {
  mkenv; tool git; tool jq; ghstub "'project'"; glabstub; plugins_ok
  setremote https://gitlab.com/acme/app.git
}

# local: missing, current, drifted, malformed, mismatched
mkenv; tool git; tool jq; plugins_ok; noremote
OUT="$(run)"; rc=$?
check  "route-local-missing-warns"   "WARN delivery route not written — $ROUTE_CMD" "$OUT"
absent "route-local-missing-no-miss" "^MISS "                                          "$OUT"
[ $rc -eq 0 ] && echo "PASS route-local-missing-rc0" || { echo "FAIL route-local-missing-rc0 (rc=$rc)"; fails=1; }
# a sdlc.local.md that exists without a block is the same finding
printf '# SDLC — repo-specific deltas\n' > "$(route_file)"
check  "route-local-file-without-block-warns" "delivery route not written" "$(run)"
# local, current: written by the producer, read by the checker doctor calls
write_route local
OUT="$(run)"
check  "route-local-current-ok"      "ok   delivery route (local) current" "$OUT"
absent "route-local-current-quiet"   "delivery route not written"           "$OUT"
absent "route-local-current-no-warn" "differs"                              "$OUT"
# a checkout with CRLF line endings is still current
sed 's/$/\r/' "$(route_file)" > "$T/crlf" && cp "$T/crlf" "$(route_file)"
check  "route-local-crlf-current-ok" "ok   delivery route (local) current" "$(run)"
# local, drifted: the key block's sentence edited by hand
write_route local
sed 's/never by a web merge/by any merge/' "$(route_file)" > "$T/drift" && cp "$T/drift" "$(route_file)"
OUT="$(run)"
check  "route-local-drift-warns"     "WARN delivery route (local) differs from the plugin's key block — $ROUTE_CMD" "$OUT"
absent "route-local-drift-not-ok"    "ok   delivery route"                                                        "$OUT"
# a legacy block (the old copied route text with a versioned marker) is drift too
printf '# deltas\n\n<!-- cc-tuner:delivery-route local v0.23.0 -->\nold route\n<!-- /cc-tuner:delivery-route -->\n' > "$(route_file)"
check  "route-local-legacy-block-drifts" "delivery route (local) differs" "$(run)"
# malformed: counted, and the advice is a hand fix, not an install that setup would refuse
write_route local
sed '/^<!-- \/cc-tuner:delivery-route -->$/d' "$(route_file)" > "$T/open" && cp "$T/open" "$(route_file)"
OUT="$(run)"
check  "route-local-unclosed-is-malformed" "WARN malformed delivery-route block (1 opening, 0 closing markers) — fix .claude/rules/sdlc.local.md by hand" "$OUT"
absent "route-local-malformed-no-install-advice" "install delivery-route" "$OUT"
write_route local; cat "$(route_file)" > "$T/twice"; sed -n '/^<!-- cc-tuner:delivery-route /,/^<!-- \/cc-tuner:delivery-route -->$/p' "$T/twice" >> "$(route_file)"
check  "route-local-two-blocks-malformed" "malformed delivery-route block (2 opening, 2 closing markers)" "$(run)"
# a block written for another host
write_route gitlab
OUT="$(run)"
check  "route-host-mismatch-warns"   "WARN delivery route block is for host gitlab, but this repository's host is local — $ROUTE_CMD" "$OUT"
absent "route-host-mismatch-not-ok"  "ok   delivery route"                                                                           "$OUT"
rm -rf "$T"

# gitlab: missing, current, drifted, mismatched
gitlab_env
OUT="$(run)"; rc=$?
check  "route-gitlab-missing-warns"  "WARN delivery route not written — $ROUTE_CMD" "$OUT"
[ $rc -eq 0 ] && echo "PASS route-gitlab-missing-rc0" || { echo "FAIL route-gitlab-missing-rc0 (rc=$rc)"; fails=1; }
write_route gitlab
check  "route-gitlab-current-ok"     "ok   delivery route (gitlab) current" "$(run)"
write_route gitlab
sed 's/gitlab route/any route/' "$(route_file)" > "$T/drift" && cp "$T/drift" "$(route_file)"
check  "route-gitlab-drift-warns"    "WARN delivery route (gitlab) differs from the plugin's key block — $ROUTE_CMD" "$(run)"
write_route local
check  "route-gitlab-mismatch-warns" "delivery route block is for host local, but this repository's host is gitlab" "$(run)"
rm -rf "$T"

# other: the user's own description is reported, never compared
mkenv; tool git; tool jq; ghstub "'project'"; glabstub; plugins_ok
setremote git@git.example.org:acme/app.git
OUT="$(run)"
check  "route-other-missing-warns"   "WARN delivery route not written — $ROUTE_CMD" "$OUT"
write_route other "$OTHER_BODY_FILE"
OUT="$(run)"; rc=$?
check  "route-other-present-ok"      "ok   delivery route (other) present (user-described, not compared)" "$OUT"
absent "route-other-present-no-warn" "delivery route not written"                                           "$OUT"
[ $rc -eq 0 ] && echo "PASS route-other-present-rc0" || { echo "FAIL route-other-present-rc0 (rc=$rc)"; fails=1; }
write_route local
check  "route-other-mismatch-warns"  "delivery route block is for host local, but this repository's host is other" "$(run)"
rm -rf "$T"

# github: merge.sh is the route, so doctor says nothing unless a block is left over from another host
mkenv; tool git; tool jq; ghstub "'gist', 'project', 'repo'"; plugins_ok
absent "route-github-says-nothing"   "delivery route" "$(run)"
write_route gitlab
OUT="$(run)"; rc=$?
check  "route-github-stale-block-warns" "WARN stale delivery-route block (gitlab) in .claude/rules/sdlc.local.md on a github repository" "$OUT"
check  "route-github-stale-says-remove-by-hand" "delete the lines from its <!-- cc-tuner:delivery-route ... --> marker through <!-- /cc-tuner:delivery-route --> by hand" "$OUT"
absent "route-github-stale-no-install-advice" "install delivery-route" "$OUT"
[ $rc -eq 0 ] && echo "PASS route-github-stale-block-rc0" || { echo "FAIL route-github-stale-block-rc0 (rc=$rc)"; fails=1; }
write_route other "$OTHER_BODY_FILE"
check  "route-github-stale-other-block-warns" "WARN stale delivery-route block (other)" "$(run)"
# a malformed block is reported as malformed on github too
printf '# deltas\n\n<!-- cc-tuner:delivery-route gitlab -->\n' > "$(route_file)"
check  "route-github-malformed-warns" "malformed delivery-route block (1 opening, 0 closing markers)" "$(run)"
rm -rf "$T" "$OTHER_BODY_FILE"

# glab 1.85 has the merge flags but no `mr note create --resolvable`, so the route could not publish a record.
mkenv; tool git; tool jq; tool python3; setremote git@gitlab.com:acme/app.git; GLAB_AUTH_RC=0 GLAB_HELP=nonote glabstub; plugins_ok
OUT="$(run)"; rc=$?
check "glab-without-note-create-misses" "MISS glab is too old — 'glab mr note create' lacks --message or --resolvable" "$OUT"
[ $rc -eq 1 ] && echo "PASS glab-without-note-create-rc1" || { echo "FAIL glab-without-note-create-rc1 (rc=$rc)"; fails=1; }
rm -rf "$T"

# --- setup doctor rows: what is behind, stale, leftover or unreachable ---------------------------------
# Each row carries its own fix. The names a removed surface used to have never appear literally in this
# file: tests/run.sh 5c scans the plugin tree, tests included, so fixtures build them by concatenation.
PLUGIN_SRC="$(cd "$(dirname "$DOCTOR")/../.." && pwd)"
OLD_FLOW="cc-tuner:task""-flow"; OLD_EXEC="/cc-tuner:execute""-task"; OLD_WRITER="cc-tuner:claude-md""-writer"; OLD_VERIFY="cc-tuner:verify""-feature"
tuner() { # tuner <version> <scope>: cc-tuner@cc-tuner installed at that version, plus both companions
  claude_plugins '[
    {"id":"mattpocock-skills@mattpocock","version":"1.0.0","scope":"user","enabled":true,"installPath":"__MATT__"},
    {"id":"cc-codex-triage@cc-codex-triage","version":"0.10.0","scope":"user","enabled":true},
    {"id":"cc-tuner@cc-tuner","version":"'"$1"'","scope":"'"$2"'","enabled":true,"projectPath":"__REPO__","installPath":"/p"}
  ]'
}
marketplace_cc_tuner() { marketplaces '[{"name":"cc-tuner","source":"github","repo":"clicktronix/cc-tuner","installLocation":"'"$CLONE"'"}]'; }

# plugin version: the install that applies here against the newest v* tag of the marketplace repository
mkenv; tool git; tool jq; ghstub "'project'"; tuner 0.28.0 user; marketplace_cc_tuner
OUT="$(run)"
check  "version-behind-warns" "WARN cc-tuner 0.28.0 (user) is behind 0.29.0 — claude plugin marketplace update cc-tuner && claude plugin update cc-tuner@cc-tuner --scope user" "$OUT"
absent "version-behind-no-miss" "^MISS " "$OUT"
tuner 0.28.0 project
check  "version-behind-names-its-scope" "is behind 0.29.0 — .*--scope project" "$(run)"
tuner 0.29.0 user
OUT="$(run)"
check  "version-current-ok" "ok   cc-tuner 0.29.0 (user) is current" "$OUT"
absent "version-current-no-warn" "is behind" "$OUT"
# the newest tag is chosen by number, and a pre-release or an annotated tag's peeled line is not a release
printf 'a1\trefs/tags/v0.9.0\nb2\trefs/tags/v0.10.0\nc3\trefs/tags/v0.10.0^{}\nd4\trefs/tags/v0.11.0-rc1\n' > "$LSREMOTE"
tuner 0.9.0 user
check  "version-newest-by-number" "is behind 0.10.0" "$(run)"
# the remote cannot be reached: say so, and name what the local marketplace clone claims
tuner 0.28.0 user; LSCMD="false"
OUT="$(run)"
check  "version-unreachable-warns" "WARN cc-tuner 0.28.0 (user): the newest release could not be read from the marketplace repository; the local marketplace clone lists 0.27.0 and may be stale — claude plugin marketplace update cc-tuner" "$OUT"
absent "version-unreachable-not-behind" "is behind" "$OUT"
absent "version-unreachable-no-miss" "^MISS " "$OUT"
# a listing that prints a tag and then fails is not the newest release
printf '#!/bin/sh\nprintf "a\\trefs/tags/v9.9.9\\n"\nexit 1\n' > "$T/ls-partial"; LSCMD="bash $T/ls-partial"
OUT="$(run)"
check  "version-partial-listing-not-trusted" "the newest release could not be read" "$OUT"
absent "version-partial-listing-no-phantom" "9.9.9" "$OUT"
# a hanging remote is cut off at the bound rather than hanging doctor
LSCMD="sleep 30"; NET_TIMEOUT=1; start=$SECONDS
OUT="$(run)"
check  "version-hung-remote-warns" "the newest release could not be read" "$OUT"
[ $((SECONDS - start)) -lt 10 ] && echo "PASS version-hung-remote-bounded" || { echo "FAIL version-hung-remote-bounded ($((SECONDS - start))s)"; fails=1; }
# the deadline reaches what the command started, not only its own PID
printf '#!/bin/bash\n: > "%s"\n(exec -a cctunerprobe%s sleep 30) &\nwait\n' "$T/ls-child-started" "$$" > "$T/ls-child"; LSCMD="bash $T/ls-child"; NET_TIMEOUT=1
run >/dev/null; sleep 0.5
[ -f "$T/ls-child-started" ] && echo "PASS version-hung-remote-probe-ran" || { echo "FAIL version-hung-remote-probe-ran"; fails=1; }
if PATH="$ORIG_PATH" pgrep -f "cctunerprobe$$" >/dev/null 2>&1; then
  echo "FAIL version-hung-remote-no-orphans"; fails=1; PATH="$ORIG_PATH" pkill -f "cctunerprobe$$"
else echo "PASS version-hung-remote-no-orphans"; fi
LSCMD=""; NET_TIMEOUT=""
# no marketplace entry: nothing to ask, nothing to compare
marketplaces '[]'; LSCMD="false"
check  "version-no-marketplace-says-so" "cc-tuner marketplace is not configured" "$(run)"
# not installed for this repo
plugins_ok
OUT="$(run)"
check  "version-not-installed-says-so" "cc-tuner is not installed for this repo" "$OUT"
absent "version-not-installed-no-warn" "WARN cc-tuner" "$OUT"
rm -rf "$T"

# the running plugin root against the install: a cache path older than the install means a stale session
mkenv; tool git; tool jq; ghstub "'project'"; tuner 0.29.0 user; marketplace_cc_tuner
OUT="$(run)"
check  "root-dev-checkout-not-compared" "ok   dev checkout, version not compared" "$OUT"
CACHE="$T/home/.claude/plugins/cache/cc-tuner/cc-tuner/0.28.0"
mkdir -p "$CACHE" && cp -R "$PLUGIN_SRC/scripts" "$PLUGIN_SRC/assets" "$CACHE/"
REAL_DOCTOR="$DOCTOR"; DOCTOR="$CACHE/scripts/setup/doctor.sh"
OUT="$(run)"
check  "root-older-than-install-restarts" "WARN this session runs 0.28.0, installed 0.29.0 — restart the session" "$OUT"
absent "root-cache-not-dev-checkout" "dev checkout" "$OUT"
tuner 0.28.0 user
OUT="$(run)"
check  "root-same-as-install-ok" "ok   this session runs 0.28.0" "$OUT"
absent "root-same-as-install-no-restart" "restart the session" "$OUT"
tuner 0.27.0 user
absent "root-newer-than-install-no-restart" "restart the session" "$(run)"
DOCTOR="$REAL_DOCTOR"
rm -rf "$T"

# the agent-rules block, through the script that writes it
mkenv; tool git; tool jq; tool python3; ghstub "'project'"; plugins_ok
OUT="$(run)"
check  "agent-rules-missing-warns" "WARN agent-rules block: MISSING rule-loading instruction.*— /cc-tuner:setup install agent-rules" "$OUT"
absent "agent-rules-missing-no-miss" "^MISS " "$OUT"
PATH="$ORIG_PATH" python3 "$PLUGIN_SRC/scripts/agent-rules-setup.py" install --repo "$R" >/dev/null
OUT="$(run)"
check  "agent-rules-current-ok" "ok   agent-rules block" "$OUT"
absent "agent-rules-current-no-warn" "agent-rules block:" "$OUT"
printf 'x\n' > "$T/target"; rm -f "$R/AGENTS.md"; ln -s "$T/target" "$R/AGENTS.md"
check  "agent-rules-unreadable-says-inspect" "WARN agent-rules block: inspect: ERROR: instruction file is a symlink" "$(run)"
rm -rf "$T"
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
check  "agent-rules-no-python-skipped" "agent-rules check skipped (python3 is not on PATH)" "$(run)"
rm -rf "$T"

# a leftover task-flow rule file is a blocker: the rule was renamed and nothing migrates it
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
mkdir -p "$R/.claude/rules"; printf 'old rule\n' > "$R/.claude/rules/task-flow.md"
OUT="$(run)"; rc=$?
check  "leftover-rule-misses" "MISS leftover .claude/rules/task-flow.md — rename to sdlc.md / sdlc.local.md (0.30 renamed the rule)" "$OUT"
[ $rc -eq 1 ] && echo "PASS leftover-rule-rc1" || { echo "FAIL leftover-rule-rc1 (rc=$rc)"; fails=1; }
rm "$R/.claude/rules/task-flow.md"; printf 'old deltas\n' > "$R/.claude/rules/task-flow.local.md"
OUT="$(run)"
check  "leftover-local-rule-misses" "MISS leftover .claude/rules/task-flow.local.md — rename to sdlc.md / sdlc.local.md" "$OUT"
absent "leftover-not-also-a-removed-name" "removed name" "$OUT"
rm "$R/.claude/rules/task-flow.local.md"
absent "leftover-none-quiet" "leftover" "$(run)"
rm -rf "$T"

# removed names, with the file and line of each hit
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
mkdir -p "$R/.claude/rules/deep/er"
printf 'Intro.\nRun %s when done.\n' "$OLD_EXEC" > "$R/AGENTS.md"
printf 'one\ntwo\nthree uses %s here\n' "$OLD_FLOW" > "$R/CLAUDE.md"
printf 'use the %s skill\n' "$OLD_WRITER" > "$R/CLAUDE.local.md"
printf 'x\n%s\n' "$OLD_VERIFY" > "$R/AGENTS.override.md"
printf 'run install task''-flow first\nthen /cc-tuner:setup che''ck\n' > "$R/.claude/CLAUDE.md"
printf 'nested %s\n' "$OLD_EXEC" > "$R/.claude/rules/deep/er/nested.md"
printf '<!-- %s v0.1.0 — old marker -->\n%s\n' "$OLD_FLOW" "$OLD_EXEC" > "$R/.claude/rules/sdlc.md"
printf 'not markdown %s\n' "$OLD_EXEC" > "$R/.claude/rules/deep/notes.txt"
OUT="$(run)"
check  "removed-name-agents-md" "WARN removed name '$OLD_EXEC' in AGENTS.md:2 — edit by hand" "$OUT"
check  "removed-name-claude-md" "WARN removed name '$OLD_FLOW' in CLAUDE.md:3 — edit by hand" "$OUT"
check  "removed-name-claude-local" "WARN removed name '$OLD_WRITER' in CLAUDE.local.md:1" "$OUT"
check  "removed-name-override" "WARN removed name '$OLD_VERIFY' in AGENTS.override.md:2" "$OUT"
check  "removed-name-dot-claude-md" "WARN removed name 'install task""-flow' in .claude/CLAUDE.md:1" "$OUT"
check  "removed-name-namespaced-setup-mode" "WARN removed name 'cc-tuner:setup che""ck' in .claude/CLAUDE.md:2" "$OUT"
check  "removed-name-nested-rule" "WARN removed name '$OLD_EXEC' in .claude/rules/deep/er/nested.md:1" "$OUT"
printf 'Before setup check that Docker runs.\n' > "$R/.claude/rules/prose.md"
absent "removed-name-ordinary-prose-not-flagged" "prose.md" "$(run)"
rm "$R/.claude/rules/prose.md"
absent "removed-name-own-rule-exempt" ".claude/rules/sdlc.md" "$OUT"
absent "removed-name-only-markdown" "notes.txt" "$OUT"
absent "removed-name-not-a-blocker" "^MISS " "$OUT"
mkdir -p "$T/shared"; printf 'shared %s\n' "$OLD_EXEC" > "$T/shared/s.md"; ln -s "$T/shared" "$R/.claude/rules/shared"
printf 'use codex-tuner:verify''-feature\n' > "$R/.claude/rules/other-plugin.md"
OUT="$(run)"
check  "removed-name-symlinked-rules-dir" "WARN removed name '$OLD_EXEC' in .claude/rules/shared/s.md:1" "$OUT"
absent "removed-name-other-namespace-not-flagged" "other-plugin.md" "$OUT"
printf 'use team-%s\n' "$OLD_VERIFY" > "$R/.claude/rules/other-plugin.md"
absent "removed-name-prefixed-name-not-flagged" "other-plugin.md" "$(run)"
rm -rf "$T"

# the docs pointer in sdlc.local.md
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
OUT="$(run)"
check  "docs-pointer-absent-warns" "WARN docs pointer not set — /cc-tuner:setup install docs" "$OUT"
absent "docs-pointer-absent-no-miss" "^MISS " "$OUT"
mkdir -p "$R/.claude/rules"; printf '# deltas\n\nboard: 3\n' > "$R/.claude/rules/sdlc.local.md"
check  "docs-pointer-no-line-warns" "docs pointer not set" "$(run)"
printf '# deltas\ndocs: none\n' > "$R/.claude/rules/sdlc.local.md"
OUT="$(run)"
check  "docs-pointer-none-ok" "ok   docs pointer: none" "$OUT"
absent "docs-pointer-none-quiet" "docs pointer not set" "$OUT"
printf 'docs: https://docs.example.org/guide\n' > "$R/.claude/rules/sdlc.local.md"
check  "docs-pointer-url-ok" "ok   docs pointer: https://docs.example.org/guide" "$(run)"
printf 'docs: docs/guide\n' > "$R/.claude/rules/sdlc.local.md"
OUT="$(run)"; rc=$?
check  "docs-pointer-dangling-misses" "MISS docs pointer names docs/guide, which does not exist" "$OUT"
[ $rc -eq 1 ] && echo "PASS docs-pointer-dangling-rc1" || { echo "FAIL docs-pointer-dangling-rc1 (rc=$rc)"; fails=1; }
mkdir -p "$R/docs/guide"
OUT="$(run)"
check  "docs-pointer-path-ok" "ok   docs pointer: docs/guide" "$OUT"
absent "docs-pointer-path-no-miss" "^MISS " "$OUT"
printf 'docs: ./docs/guide/\n' > "$R/.claude/rules/sdlc.local.md"
check  "docs-pointer-normalised" "ok   docs pointer: docs/guide" "$(run)"
printf 'docs: docs/guide\ndocs: docs/missing\n' > "$R/.claude/rules/sdlc.local.md"
check  "docs-pointer-last-line-wins" "MISS docs pointer names docs/missing" "$(run)"
printf 'docs: ./none\n' > "$R/.claude/rules/sdlc.local.md"
check  "docs-pointer-dot-none-is-a-path" "MISS docs pointer names ./none, which does not exist" "$(run)"
mkdir -p "$R/docs guide (entry archive)"; printf 'docs: docs guide (entry archive)\n' > "$R/.claude/rules/sdlc.local.md"
check  "docs-pointer-keeps-the-whole-path" "ok   docs pointer: docs guide (entry archive)$" "$(run)"
chmod 000 "$R/.claude/rules/sdlc.local.md"
OUT="$(run)"
check  "docs-pointer-unreadable-misses" "MISS cannot read .claude/rules/sdlc.local.md" "$OUT"
absent "docs-pointer-unreadable-not-unset" "docs pointer not set" "$OUT"
chmod 644 "$R/.claude/rules/sdlc.local.md"
mkdir -p "$R/<unreadable>"; printf 'docs: <unreadable>\n' > "$R/.claude/rules/sdlc.local.md"
check  "docs-pointer-odd-name-is-a-path" "ok   docs pointer: <unreadable>" "$(run)"
mv "$R/.claude/rules/sdlc.local.md" "$T/local.bak"; ln -s "$T/gone.md" "$R/.claude/rules/sdlc.local.md"
check  "docs-pointer-dangling-symlink-misses" "MISS cannot read .claude/rules/sdlc.local.md" "$(run)"
rm "$R/.claude/rules/sdlc.local.md"; mv "$T/local.bak" "$R/.claude/rules/sdlc.local.md"
printf 'docs: ./\n' > "$R/.claude/rules/sdlc.local.md"
check  "docs-pointer-dot-slash-is-the-root" "ok   docs pointer: \.$" "$(run)"
rm -rf "$T"

# Codex parity facts: which AGENTS.md files Codex says it loads here, asked without a model call
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok; prompt_input "$RP" "$RP/sub"; codexstub 0
mkdir -p "$R/sub"
OUT="$(run "$R/sub")"
check  "codex-lists-instruction-dirs" "ok   codex receives project instructions from: $RP, $RP/sub" "$OUT"
absent "codex-global-heading-not-a-project-file" "from: .*global" "$OUT"
check  "codex-asked-where-doctor-runs" "/repo/sub$" "$(cat "$T/codex-cwd")"
prompt_input; codexstub 0
check  "codex-none-warns" "WARN codex receives no project instructions here" "$(run)"
# a loaded file that quotes the heading is content, not another block; a warning on stderr is not JSON
printf '[{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions for %s\\n\\nexample:\\n# AGENTS.md instructions for /example"}]}]\n' "$RP" > "$PROMPT"
CODEX_DEBUG_PRE="echo 'warning: something' >&2"; codexstub 0
OUT="$(run)"
check  "codex-quoted-heading-is-content" "ok   codex receives project instructions from: $RP$" "$OUT"
absent "codex-quoted-heading-not-a-dir" "/example" "$OUT"
printf 'not json\n' > "$PROMPT"; CODEX_DEBUG_PRE=""; codexstub 0
check  "codex-unreadable-output-says-so" "WARN codex debug prompt-input printed no readable JSON" "$(run)"
CODEX_DEBUG_PRE="sleep 30"; codexstub 0; NET_TIMEOUT=1; start=$SECONDS
OUT="$(run)"
check  "codex-hung-warns" "WARN codex debug prompt-input did not answer" "$OUT"
[ $((SECONDS - start)) -lt 10 ] && echo "PASS codex-hung-bounded" || { echo "FAIL codex-hung-bounded ($((SECONDS - start))s)"; fails=1; }
CODEX_DEBUG_PRE=""; NET_TIMEOUT=""
rm -f "$STUB/codex"
OUT="$(run)"
check  "codex-absent-skips-parity" "codex not on PATH — parity facts skipped" "$OUT"
absent "codex-absent-no-parity-row" "codex receives" "$OUT"
rm -rf "$T"

# --- codex configuration error ---
# The stub records a bare `codex login`: doctor must never start the interactive command.
codexcfg() { printf '#!/bin/sh\nif [ "$1" = login ]; then\n  [ "$2" = status ] || { : > "%s/bare-login"; exit 1; }\n  echo "Error loading configuration: %s/.codex/config.toml:1:1: invalid transport" >&2\n  exit 1\nfi\nexit 0\n' "$T" "$R" > "$STUB/codex"; chmod +x "$STUB/codex"; }
mkenv; tool git; tool jq; ghstub "'project'"; matt_only; codexcfg
OUT="$(run)"; rc=$?
check  "codex-config-error-diagnosed"     "WARN Fix the codex configuration — Error loading configuration: $R/.codex/config.toml:1:1: invalid transport" "$OUT"
absent "codex-config-error-not-login"     "not logged in"                                             "$OUT"
check  "codex-config-error-review-none"   "review: none:codex-config-error"                           "$OUT"
[ ! -e "$T/bare-login" ] && echo "PASS codex-config-error-never-runs-login" || { echo "FAIL codex-config-error-never-runs-login"; fails=1; }
[ $rc -eq 0 ] && echo "PASS codex-config-error-rc0" || { echo "FAIL codex-config-error-rc0 (rc=$rc)"; fails=1; }
rm -rf "$T"
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok; codexcfg
OUT="$(run)"
check  "triage-installed-config-error-warns" "WARN cc-codex-triage@cc-codex-triage .*cannot load its configuration" "$OUT"
absent "triage-installed-config-error-not-login" "not logged in"                                      "$OUT"
check  "triage-installed-config-error-review" "review: none:codex-config-error"                       "$OUT"
[ ! -e "$T/bare-login" ] && echo "PASS triage-config-error-never-runs-login" || { echo "FAIL triage-config-error-never-runs-login"; fails=1; }
rm -rf "$T"

# --- leftover task-flow rule, checkout behind origin ---
gitc() { git -C "$R" -c user.name=t -c user.email=t@t -c commit.gpgsign=false "$@"; }
fx_commit() { # fx_commit <file>...: a commit whose .claude/rules holds exactly these files
  rm -rf "$R/.claude"; mkdir -p "$R/.claude/rules"
  for f in "$@"; do printf 'x\n' > "$R/.claude/rules/$f"; done
  gitc add -A >/dev/null; gitc commit -qm c --allow-empty
}
fx_behind() { # fx_behind <origin-branch> <old-files> -- <origin-files>: HEAD is the old commit, origin/<branch> the next
  local br="$1" old="$2"; shift 3
  fx_commit $old; fx_commit "$@"; gitc update-ref "refs/remotes/origin/$br" HEAD; gitc reset -q --hard HEAD~1
}
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
fx_behind main "task-flow.md task-flow.local.md" -- sdlc.md sdlc.local.md; gitc symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
OUT="$(run)"; rc=$?
check  "leftover-behind-origin-says-pull"   "MISS leftover .claude/rules/task-flow.md — pull or merge origin/main for the SDLC rename" "$OUT"
absent "leftover-behind-origin-no-rename"   "task-flow.md — rename"                                                      "$OUT"
check  "leftover-local-behind-origin"       "MISS leftover .claude/rules/task-flow.local.md — pull or merge origin/main" "$OUT"
[ $rc -eq 1 ] && echo "PASS leftover-behind-origin-still-blocks" || { echo "FAIL leftover-behind-origin-still-blocks (rc=$rc)"; fails=1; }
rm -rf "$T"
# no origin/HEAD symref: origin/master is found by name
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
fx_behind master task-flow.md -- sdlc.md
check  "leftover-behind-origin-master-fallback" "pull or merge origin/master" "$(run)"
rm -rf "$T"
# up to date with origin, sdlc.md already beside the leftover: renaming would overwrite it
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
fx_commit sdlc.md; gitc update-ref refs/remotes/origin/main HEAD; printf 'old rule\n' > "$R/.claude/rules/task-flow.md"
OUT="$(run)"
check  "leftover-beside-sdlc-reconciles" "MISS leftover .claude/rules/task-flow.md beside sdlc.md — reconcile the two and delete the leftover" "$OUT"
absent "leftover-beside-sdlc-no-rename" "rename to sdlc.md" "$OUT"
absent "leftover-beside-sdlc-no-pull" "pull or merge" "$OUT"
printf 'x\n' > "$R/.claude/rules/sdlc.local.md"; printf 'old\n' > "$R/.claude/rules/task-flow.local.md"
check  "leftover-local-beside-sdlc-local-reconciles" "task-flow.local.md beside sdlc.local.md — reconcile" "$(run)"
rm -rf "$T"
# both names tracked here, origin's next commit removes the old one: pulling finishes the migration
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
fx_behind main "task-flow.md sdlc.md" -- sdlc.md
OUT="$(run)"
check  "leftover-both-tracked-origin-removes-old-says-pull" "task-flow.md — pull or merge origin/main" "$OUT"
absent "leftover-both-tracked-origin-removes-old-no-reconcile" "reconcile" "$OUT"
rm -rf "$T"
# the destination exists untracked (or ignored): save it before pulling
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
fx_behind main task-flow.local.md -- sdlc.local.md
printf 'mine\n' > "$R/.claude/rules/sdlc.local.md"
check  "leftover-behind-untracked-destination-says-save" "task-flow.local.md — save the untracked sdlc.local.md first, then pull or merge origin/main" "$(run)"
rm -rf "$T"
# origin still has task-flow.md, or has no sdlc.md: the rename advice stands
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
fx_behind main task-flow.md -- sdlc.md task-flow.md
OUT="$(run)"
check  "leftover-origin-not-migrated-renames" "rename to sdlc.md / sdlc.local.md" "$OUT"
absent "leftover-origin-not-migrated-no-pull" "pull or merge" "$OUT"
rm -rf "$T"
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
fx_behind main task-flow.md -- README.md
check  "leftover-origin-without-sdlc-renames" "rename to sdlc.md / sdlc.local.md" "$(run)"
rm -rf "$T"

# --- formatter-rewritten SDLC rule ---
# waymark: prettier rewrote *previous* to _previous_, and doctor warned forever.
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
mkdir -p "$R/.claude/rules"
sed 's/\*previous\*/_previous_/' "$TEMPLATE" > "$R/.claude/rules/sdlc.md"
cmp -s "$TEMPLATE" "$R/.claude/rules/sdlc.md" && { echo "FAIL sdlc-formatter-fixture-differs (fixture identical)"; fails=1; }
OUT="$(run)"
check  "sdlc-formatter-equivalent-is-current" "ok   SDLC rule installed and current" "$OUT"
absent "sdlc-formatter-equivalent-no-warn"    "WARN SDLC rule"                       "$OUT"
sed -e 's/\*previous\*/_previous_/' -e 's/^- \*\*/* **/' -e 's/[[:space:]]*$/  /' "$TEMPLATE" > "$R/.claude/rules/sdlc.md"
check  "sdlc-formatter-bullets-and-whitespace" "ok   SDLC rule installed and current" "$(run)"
sed -e 's/\*previous\*/_previous_/' -e 's/destroys work/keeps work/' "$TEMPLATE" > "$R/.claude/rules/sdlc.md"
OUT="$(run)"
check  "sdlc-formatter-plus-real-change-warns" "WARN SDLC rule v[0-9.]* differs from the plugin's v" "$OUT"
sed -e 's/\*previous\*/_previous_/' "$TEMPLATE" > "$R/.claude/rules/sdlc.md"; printf '%s' "$(cat "$R/.claude/rules/sdlc.md")" > "$R/.claude/rules/sdlc.md"
check  "sdlc-formatter-lost-final-newline-warns" "WARN SDLC rule .* differs" "$(run)"
rm -rf "$T"

# --- hook commands with a missing path ---
# stokli/frontend: a Stop hook "cd /Users/<other laptop>/... && bun run lint | head -30".
hooks_json() { # hooks_json <event> <command>
  jq -n --arg e "$1" --arg c "$2" '{hooks: {($e): [{hooks: [{type: "command", command: $c}]}]}}'
}
mkenv; tool git; tool jq; ghstub "'project'"; plugins_ok
mkdir -p "$R/.claude" "$R/My Project"
hooks_json Stop 'cd /Users/nobody-here/proj && bun run lint | head -30 && bun run typecheck | head -30' > "$R/.claude/settings.json"
OUT="$(run)"; rc=$?
check  "hook-missing-abs-path-warns"  "WARN Stop hook in .claude/settings.json — /Users/nobody-here/proj does not exist" "$OUT"
absent "hook-pipe-head-quiet"         "discards the check's exit status" "$OUT"
check  "hook-path-fix-named"          "use \$CLAUDE_PROJECT_DIR"                                                           "$OUT"
absent "hook-finding-is-not-miss"     "^MISS "                                                                              "$OUT"
[ $rc -eq 0 ] && echo "PASS hook-findings-do-not-block" || { echo "FAIL hook-findings-do-not-block (rc=$rc)"; fails=1; }
hook_quiet() { # hook_quiet <name> <event> <command>: no finding
  hooks_json "$2" "$3" > "$R/.claude/settings.json"; absent "$1" "hook in" "$(run)"
}
hook_warns() { # hook_warns <name> <event> <command> <text>
  hooks_json "$2" "$3" > "$R/.claude/settings.json"; check "$1" "WARN $2 hook in .claude/settings.json — $4" "$(run)"
}
hook_quiet "hook-existing-abs-path-quiet"   Stop "cd $RP && bun run lint"
hook_warns "hook-missing-executable-warns"  Stop '/opt/team-nobody/check.sh --all' "/opt/team-nobody/check.sh does not exist"
hook_warns "hook-missing-path-after-and-warns" Stop 'git status && cd /opt/team-nobody && ./guard' "/opt/team-nobody does not exist"
hook_quiet "hook-existing-executable-quiet" Stop '/bin/sh -c true'
hook_warns "hook-project-dir-braced-path-checked" Stop 'cd /opt/team-nobody && "${CLAUDE_PROJECT_DIR}/guard"' "/opt/team-nobody does not exist"
hook_quiet "hook-project-dir-quiet"         Stop 'cd "$CLAUDE_PROJECT_DIR" && ./guard'
hook_quiet "hook-project-dir-executable-quiet" Stop '"$CLAUDE_PROJECT_DIR/.claude/guard.sh"'
# forms it does not read give no warning
hook_quiet "hook-quoted-missing-path-skipped"  Stop "cd '$RP/Missing Dir' && bun run lint"
hook_quiet "hook-quoted-existing-path-skipped" Stop "cd \"$RP/My Project\" && bun run lint"
hook_quiet "hook-quoted-argument-with-cd-and-pipe-skipped" Stop "echo 'Example; cd /opt/missing | head' && ./guard"
hook_quiet "hook-quoted-argument-with-echo-status-skipped" Stop "./guard 'example; echo \$?'"
hook_quiet "hook-escaped-space-skipped"     Stop 'cd /opt/nobody/My\ Project && ./guard'
hook_quiet "hook-mkdir-skipped"             Stop 'mkdir -p /home/nobody-here/cache && cd /home/nobody-here/cache && ./guard'
hook_quiet "hook-other-variable-skipped"    Stop 'cd /opt/nobody/$TEAM && ./guard'
hook_quiet "hook-substitution-skipped"      Stop 'cd /opt/nobody/$(whoami) && ./guard'
hook_quiet "hook-unpaired-quote-skipped"    Stop "cd /opt/nobody && echo 'oops && ./guard"
hook_quiet "hook-path-in-argument-skipped"  Stop 'bun run lint --config /opt/nobody/x.json'
hook_quiet "hook-var-in-quoted-argument-skipped" Stop 'echo "$CLAUDE_PROJECT_DIR; cd /opt/missing | head $CLAUDE_PROJECT_DIR" && ./guard'
hook_quiet "hook-comment-skipped"           Stop './guard # Old version used | head; exit 0'
hook_quiet "hook-glob-operand-skipped"      Stop 'cd /usr/bi[n] && ./guard'
hook_quiet "hook-echo-rc-mask-stop-quiet" Stop 'bun run lint; echo rc=$?'
hook_quiet "hook-or-true-mask-pretooluse-quiet" PreToolUse 'bun run lint || true'
rm "$R/.claude/settings.json"
hooks_json Stop 'cd /Users/nobody-here/proj && bun run lint' > "$R/.claude/settings.local.json"
check  "hook-local-settings-read" "WARN Stop hook in .claude/settings.local.json" "$(run)"
printf '{"hooks":{"Stop":[{"hooks":[{"type":"prompt","prompt":"cd /Users/nobody-here/x | head"}]}]}}' > "$R/.claude/settings.local.json"
absent "hook-non-command-ignored" "hook in" "$(run)"
rm -rf "$T"

# a clean fixture prints none of the new findings
mkenv; tool git; tool jq; tool python3; ghstub "'project'"; tuner 0.29.0 user; marketplace_cc_tuner
mkdir -p "$R/.claude/rules"; cat "$TEMPLATE" > "$R/.claude/rules/sdlc.md"; printf 'docs: none\n' > "$R/.claude/rules/sdlc.local.md"
PATH="$ORIG_PATH" python3 "$PLUGIN_SRC/scripts/agent-rules-setup.py" install --repo "$R" >/dev/null
OUT="$(run)"
for pat in "is behind" "could not be read" "restart the session" "agent-rules block:" "leftover" "removed name" "docs pointer not set" "which does not exist" "codex receives no project"; do
  absent "clean-fixture-no-$pat" "$pat" "$OUT"
done
check  "clean-fixture-version-ok" "ok   cc-tuner 0.29.0 (user) is current" "$OUT"
check  "clean-fixture-agent-rules-ok" "ok   agent-rules block" "$OUT"
check  "clean-fixture-docs-ok" "ok   docs pointer: none" "$OUT"
rm -rf "$T"

exit $fails
