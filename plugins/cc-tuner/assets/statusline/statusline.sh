#!/usr/bin/env bash
#
# cc-tuner usage statusline for Claude Code.
#
# Renders two lines:
#   line 1: ➜ <dir> git:(<branch>) S:.. M:.. U:..  | <model> | <session duration>
#   line 2: 5h:NN%[bar]>HH:MM  7d:NN%[bar]>HH:MM | ctx:NN%[bar] | subagents: 2 sonnet · 1 opus
#
# The 5h / 7d figures come from Claude Code's own statusline payload
# (`rate_limits.five_hour` / `rate_limits.seven_day`, each with `used_percentage` and
# `resets_at`) when present — see https://code.claude.com/docs/en/statusline. That field
# is only populated for eligible accounts and only after the session's first API
# response, so this falls back to the OAuth usage endpoint (api/oauth/usage, an
# UNOFFICIAL/internal endpoint that may change or stop working without notice) for
# older clients that don't yet send it. The fallback is cached for 5 minutes.
# Everything degrades gracefully: if neither source has data, the rate-limit segment is
# simply omitted.
#
# Cross-platform: macOS (Keychain), Linux & Windows (~/.claude/.credentials.json,
# honoring $CLAUDE_CONFIG_DIR). Requires: bash, jq, git. The OAuth fallback also
# requires python3.

# --- ANSI colors ($'...' emits real ESC bytes) ---
GREEN=$'\033[1;32m'
CYAN=$'\033[0;36m'
BLUE=$'\033[1;34m'
RED=$'\033[0;31m'
YELLOW=$'\033[0;33m'
MAGENTA=$'\033[0;35m'
DIM=$'\033[2m'
RESET=$'\033[0m'

# Private per-user dir (700) so a shared /tmp on Linux can't leak one user's
# usage response to another. Scoped by uid AND a hash of the effective Claude
# config dir, so one user running multiple accounts (different CLAUDE_CONFIG_DIR)
# doesn't reuse another account's cached usage.
_cfg_id=$(printf '%s' "${CLAUDE_CONFIG_DIR:-$HOME/.claude}" | cksum | cut -d' ' -f1)
CACHE_DIR="${TMPDIR:-/tmp}/cc-tuner-statusline-$(id -u 2>/dev/null || echo 0)-${_cfg_id}"
mkdir -p "$CACHE_DIR" 2>/dev/null && chmod 700 "$CACHE_DIR" 2>/dev/null
# Claude Code cancels a render a newer one replaces, which can leave a temp file behind.
find "$CACHE_DIR" -type f \( -name 'git-*' -o -name 'usage_cache.tmp.*' \) -mmin +60 -delete 2>/dev/null

# Portable file mtime (epoch seconds): GNU/Linux `stat -c`, BSD/macOS `stat -f`. The Linux form goes
# first: there `-f` means file-system status, so `stat -f %m FILE` prints that to stdout before failing.
_mtime() {
  stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || echo 0
}

# Portable epoch-seconds -> local HH:MM: BSD/macOS `date -r`, GNU/Linux `date -d @`.
_epoch_to_local() {
  date -r "$1" +%H:%M 2>/dev/null || date -d "@$1" +%H:%M 2>/dev/null
}

GIT_COUNTS_TTL=30
AGENTS_MAX_STALE=30   # the mod rewrites every 5s; older means it stopped (a crash, a reload)

# JSON from stdin (the statusline payload Claude Code pipes in)
input=$(cat)

# --- Directory ---
cwd=$(echo "$input" | jq -r '.workspace.current_dir')
dir_name=$(basename "$cwd")

# --- Git info with staged/modified/untracked counts ---
git_info=""
if git -C "$cwd" rev-parse --git-dir > /dev/null 2>&1; then
  branch=$(git -C "$cwd" symbolic-ref --short HEAD 2>/dev/null || git -C "$cwd" rev-parse --short HEAD 2>/dev/null)
  if [ -n "$branch" ]; then
    # Counting scans the tree (a second or more in a large repository) and the status line also
    # runs on a timer, so the counts are reused for a while, per directory and branch.
    counts_cache="$CACHE_DIR/git-$(printf '%s' "$cwd:$branch" | cksum | cut -d' ' -f1)"
    if [ -f "$counts_cache" ] && [ "$(( $(date +%s) - $(_mtime "$counts_cache") ))" -le "$GIT_COUNTS_TTL" ]; then
      read -r staged modified untracked < "$counts_cache"
    else
      # GIT_OPTIONAL_LOCKS=0 is the env form; --no-optional-locks is a top-level
      # git option, NOT a `git diff` option (passing it after `diff` errors out).
      staged=$(GIT_OPTIONAL_LOCKS=0 git -C "$cwd" diff --cached --numstat 2>/dev/null | wc -l | tr -d ' ')
      modified=$(GIT_OPTIONAL_LOCKS=0 git -C "$cwd" diff --numstat 2>/dev/null | wc -l | tr -d ' ')
      untracked=$(git -C "$cwd" ls-files --others --exclude-standard 2>/dev/null | wc -l | tr -d ' ')
      printf '%s %s %s\n' "$staged" "$modified" "$untracked" > "$counts_cache.$$" && mv "$counts_cache.$$" "$counts_cache"
    fi

    counts=""
    [ "$staged" -gt 0 ] 2>/dev/null && counts="${counts} ${GREEN}S:${staged}${RESET}"
    [ "$modified" -gt 0 ] 2>/dev/null && counts="${counts} ${YELLOW}M:${modified}${RESET}"
    [ "$untracked" -gt 0 ] 2>/dev/null && counts="${counts} ${RED}U:${untracked}${RESET}"

    if [ -n "$counts" ]; then
      git_info=" ${BLUE}git:(${RED}${branch}${BLUE})${RESET}${counts}"
    else
      git_info=" ${BLUE}git:(${RED}${branch}${BLUE})${RESET} ${GREEN}✓${RESET}"
    fi
  fi
fi

# --- Model + reasoning effort ---
model=$(echo "$input" | jq -r '.model.display_name // empty')
effort=$(echo "$input" | jq -r '.effort.level // empty')
model_info=""
if [ -n "$model" ]; then
  model_info=" ${DIM}|${RESET} ${MAGENTA}${model}${RESET}"
  # .effort.level is present only when the model supports it (low/medium/high/xhigh)
  [ -n "$effort" ] && model_info="${model_info} ${DIM}${effort}${RESET}"
fi

# --- Session duration (with hours rollover) ---
duration_ms=$(echo "$input" | jq -r '.cost.total_duration_ms // 0')
duration_info=""
if [ -n "$duration_ms" ] && [ "$duration_ms" != "0" ]; then
  duration_sec=$((duration_ms / 1000))
  mins=$((duration_sec / 60))
  secs=$((duration_sec % 60))
  hours=$((mins / 60))
  mins=$((mins % 60))
  if [ "$hours" -gt 0 ]; then
    dur="${hours}h${mins}m"
  elif [ "$mins" -gt 0 ]; then
    dur="${mins}m${secs}s"
  else
    dur="${secs}s"
  fi
  duration_info=" ${DIM}|${RESET} ${DIM}${dur}${RESET}"
fi

# Progress bar helper. usage: make_bar <percent> <length> -> bar_result, bar_color
make_bar() {
  local pct=$1
  local len=$2

  if [ "$pct" -ge 80 ]; then
    bar_color="${RED}"
  elif [ "$pct" -ge 50 ]; then
    bar_color="${YELLOW}"
  else
    bar_color="${GREEN}"
  fi

  local filled=$(( pct * len / 100 ))
  [ "$pct" -gt 0 ] && [ "$filled" -eq 0 ] && filled=1
  [ "$filled" -gt "$len" ] && filled=$len
  local empty_count=$(( len - filled ))

  # Append whole glyphs: GNU tr replaces bytes and corrupts multibyte symbols.
  local i
  bar_result=""
  for ((i = 0; i < filled; i++)); do bar_result="${bar_result}▓"; done
  for ((i = 0; i < empty_count; i++)); do bar_result="${bar_result}░"; done
}

# Coerce a "66.6"-style utilization into a safe integer percent.
to_int_pct() {
  local v=${1%.*}
  case "$v" in
    '' | *[!0-9]*) echo 0 ;;
    *) echo "$v" ;;
  esac
}

# Render one rate-limit window. usage: window_segment <label> <pct> <reset_local>
window_segment() {
  local label=$1 pct reset
  pct=$(to_int_pct "$2")
  reset=$3
  make_bar "$pct" 8
  local reset_str=""
  [ -n "$reset" ] && reset_str="${DIM}>${reset}${RESET}"
  # Format is '%s' — the literal % belongs in the data argument as a single %.
  printf '%s' " ${bar_color}${label}:${pct}%${RESET}${DIM}[${RESET}${bar_color}${bar_result}${RESET}${DIM}]${RESET}${reset_str}"
}

# --- Rate-limit usage ---
# Claude Code's own statusline payload carries `.rate_limits` (five_hour / seven_day,
# each `used_percentage` + `resets_at` epoch seconds) once the account is eligible and
# the session has had its first API response. When it's there, use it directly — no
# credentials, cache, lock or network involved. Only fall back to the OAuth usage
# endpoint when the field is entirely absent (older clients that don't send it yet).
usage_info=""
rate_limits_json=$(echo "$input" | jq -c '.rate_limits // empty' 2>/dev/null)

if [ -n "$rate_limits_json" ] && [ "$rate_limits_json" != "null" ]; then
  five_h=$(echo "$input" | jq -r '.rate_limits.five_hour.used_percentage // empty')
  five_epoch=$(echo "$input" | jq -r '.rate_limits.five_hour.resets_at // empty')
  seven_d=$(echo "$input" | jq -r '.rate_limits.seven_day.used_percentage // empty')
  seven_epoch=$(echo "$input" | jq -r '.rate_limits.seven_day.resets_at // empty')

  five_reset=""
  case "$five_epoch" in ''|*[!0-9]*) ;; *) five_reset=$(_epoch_to_local "$five_epoch") ;; esac
  seven_reset=""
  case "$seven_epoch" in ''|*[!0-9]*) ;; *) seven_reset=$(_epoch_to_local "$seven_epoch") ;; esac

  [ -n "$five_h" ] && usage_info="${usage_info} ${DIM}|${RESET}$(window_segment 5h "$five_h" "$five_reset")"
  if [ -n "$seven_d" ]; then
    [ -n "$usage_info" ] || usage_info=" ${DIM}|${RESET}"
    usage_info="${usage_info}$(window_segment 7d "$seven_d" "$seven_reset")"
  fi
else
  # --- Fallback: OAuth usage endpoint (5 min cache; a best-effort mkdir lock keeps most
  # concurrent renders from refreshing together) ---
  USAGE_CACHE="$CACHE_DIR/usage_cache"
  USAGE_CACHE_LOCK="$CACHE_DIR/usage_cache.lock"
  USAGE_BACKOFF="$CACHE_DIR/usage_backoff"   # epoch until which 429 suppresses refreshes
  USAGE_CACHE_TTL=300
  USAGE_MAX_STALE=1800   # stop showing rate-limit data once it is >30 min old

  refresh_usage() {
    # Best effort: some mkdir builds (uutils coreutils 0.10) report success to both of two racing
    # calls. Two winners cost a duplicate request; each writes its own temp file and moves it in.
    if ! mkdir "$USAGE_CACHE_LOCK" 2>/dev/null; then
      # Drop a stale lock (a crashed process would leave it forever).
      local lock_age=$(( $(date +%s) - $(_mtime "$USAGE_CACHE_LOCK") ))
      [ "$lock_age" -gt 30 ] && rm -rf "$USAGE_CACHE_LOCK" || return 0
      mkdir "$USAGE_CACHE_LOCK" 2>/dev/null || return 0
    fi
    trap 'rm -rf "$USAGE_CACHE_LOCK"' RETURN

    local tmp="${USAGE_CACHE}.tmp.$$"
    # Python does three things: find the OAuth token cross-platform, call the
    # usage endpoint, and pre-compute local reset times (HH:MM) into the cached
    # JSON so the per-render path needs no python at all.
    python3 -c "
import json, urllib.request, urllib.error, sys, subprocess, re, codecs, os, shutil, time
from datetime import datetime

def get_token():
    # The Keychain entry belongs to the default profile; another CLAUDE_CONFIG_DIR reads only its own
    # credentials file, and no token means no usage segment rather than another account's usage.
    default_cfg = os.path.join(os.path.expanduser('~'), '.claude')
    cfg = os.environ.get('CLAUDE_CONFIG_DIR') or default_cfg
    custom = os.path.realpath(cfg) != os.path.realpath(default_cfg)
    # macOS: Keychain
    if not custom and shutil.which('security'):
        try:
            r = subprocess.run(
                ['security', 'find-generic-password', '-s', 'Claude Code-credentials', '-w'],
                capture_output=True, text=True, timeout=5)
            raw = r.stdout.strip()
            if raw:
                try:
                    return json.loads(raw)['claudeAiOauth']['accessToken']
                except (json.JSONDecodeError, ValueError, KeyError):
                    try:
                        decoded = codecs.decode(raw, 'hex').decode('utf-8')
                        m = re.search(r'\"accessToken\":\"([^\"]+)\"', decoded)
                        if m:
                            return m.group(1)
                    except Exception:
                        pass
        except Exception:
            pass
    # Linux / Windows, or a custom profile: its credentials file
    try:
        with open(os.path.join(cfg, '.credentials.json')) as f:
            return json.load(f)['claudeAiOauth']['accessToken']
    except Exception:
        return None

token = get_token()
if not token:
    sys.exit(1)
req = urllib.request.Request(
    'https://api.anthropic.com/api/oauth/usage',
    headers={'Authorization': f'Bearer {token}', 'anthropic-beta': 'oauth-2025-04-20'})
try:
    data = json.loads(urllib.request.urlopen(req, timeout=5).read())
except urllib.error.HTTPError as e:
    if e.code == 429:
        # The endpoint's throttle window EXTENDS on repeated hits (observed
        # retry-after growing 180s -> 1827s under fixed-interval retries), so
        # honor it: emit the epoch until which refreshes must pause (clamped
        # 5..60 min; 15 min when the header is absent) and exit 3 so the
        # shell records it instead of retrying every TTL.
        try:
            ra = int(e.headers.get('retry-after') or 0)
        except ValueError:
            ra = 0
        ra = min(max(ra, 300), 3600) if ra else 900
        sys.stdout.write(str(int(time.time()) + ra))
        sys.exit(3)
    raise

for key in ('five_hour', 'seven_day'):
    node = data.get(key)
    if isinstance(node, dict) and node.get('resets_at'):
        try:
            ts = node['resets_at']
            if ts.endswith('Z'):  # Python < 3.11 rejects a trailing 'Z'
                ts = ts[:-1] + '+00:00'
            node['reset_local'] = datetime.fromisoformat(ts).astimezone().strftime('%H:%M')
        except Exception:
            pass
data['fetched_at'] = int(time.time())  # consumed by the staleness gate below
json.dump(data, sys.stdout)
" > "$tmp" 2>/dev/null
    local rc=$?
    if [ "$rc" -eq 0 ] && [ -s "$tmp" ]; then
      mv "$tmp" "$USAGE_CACHE"
      rm -f "$USAGE_BACKOFF"
    else
      if [ "$rc" -eq 3 ] && [ -s "$tmp" ]; then
        # 429: tmp holds the retry-after epoch — record it, don't discard it.
        mv "$tmp" "$USAGE_BACKOFF"
      else
        rm -f "$tmp"
      fi
      # Suppress retries for one TTL even on a fresh install with a dead/slow
      # endpoint — otherwise a missing cache means refresh (+5s timeout) on EVERY
      # render. The staleness gate (fetched_at) still hides the 5h/7d segment.
      if [ -f "$USAGE_CACHE" ]; then
        touch "$USAGE_CACHE"
      else
        printf '{"fetched_at":0}' > "$USAGE_CACHE"
      fi
    fi
  }

  # Refresh when the cache is missing or older than the TTL — unless a 429
  # backoff window is active (fixed-interval retries extend the throttle).
  _now=$(date +%s)
  _backoff_until=0
  if [ -f "$USAGE_BACKOFF" ]; then
    _backoff_until=$(cat "$USAGE_BACKOFF" 2>/dev/null)
    case "$_backoff_until" in ''|*[!0-9]*) _backoff_until=0 ;; esac
  fi
  if [ "$_now" -ge "$_backoff_until" ]; then
    if [ ! -f "$USAGE_CACHE" ]; then
      refresh_usage
    else
      cache_age=$(( _now - $(_mtime "$USAGE_CACHE") ))
      [ "$cache_age" -gt "$USAGE_CACHE_TTL" ] && refresh_usage
    fi
  fi

  # Parse cache → 5h / 7d segments. Only render fresh data: a permanent fetch
  # failure (revoked token, dead endpoint, missing python3) must drop the segment
  # rather than show stale values forever. fetched_at is stamped on each success.
  if [ -f "$USAGE_CACHE" ] && [ -s "$USAGE_CACHE" ]; then
    fetched_at=$(jq -r '.fetched_at // 0' "$USAGE_CACHE" 2>/dev/null)
    case "$fetched_at" in '' | *[!0-9]*) fetched_at=0 ;; esac
    data_age=$(( $(date +%s) - fetched_at ))
    if [ "$data_age" -le "$USAGE_MAX_STALE" ]; then
      five_h=$(jq -r '.five_hour.utilization // empty' "$USAGE_CACHE" 2>/dev/null)
      five_reset=$(jq -r '.five_hour.reset_local // empty' "$USAGE_CACHE" 2>/dev/null)
      seven_d=$(jq -r '.seven_day.utilization // empty' "$USAGE_CACHE" 2>/dev/null)
      seven_reset=$(jq -r '.seven_day.reset_local // empty' "$USAGE_CACHE" 2>/dev/null)

      [ -n "$five_h" ] && usage_info="${usage_info} ${DIM}|${RESET}$(window_segment 5h "$five_h" "$five_reset")"
      if [ -n "$seven_d" ]; then
        [ -n "$usage_info" ] || usage_info=" ${DIM}|${RESET}"
        usage_info="${usage_info}$(window_segment 7d "$seven_d" "$seven_reset")"
      fi
    fi
  fi
fi

# --- Context window with progress bar ---
context_info=""
used_pct=$(echo "$input" | jq -r '.context_window.used_percentage // empty')
if [ -n "$used_pct" ]; then
  used_int=$(to_int_pct "$used_pct")
  make_bar "$used_int" 10
  context_info=" ${DIM}|${RESET} ${bar_color}ctx:${used_int}%${RESET} ${DIM}[${RESET}${bar_color}${bar_result}${RESET}${DIM}]${RESET}"
fi

# --- Models of the running subagents, from the file cc-tuner's mod rewrites while any runs ---
agents_info=""
session_id=$(echo "$input" | jq -r '.session_id // empty')
agents_dir="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/cc-tuner/subagents"
agents_file="$agents_dir/$session_id"
# A session that ended without another render leaves its file behind.
[ -d "$agents_dir" ] && find "$agents_dir" -type f -mmin +60 -delete 2>/dev/null
if [ -n "$session_id" ] && [ -f "$agents_file" ]; then
  agents_text=$(cat "$agents_file" 2>/dev/null)
  if [ -n "$agents_text" ] && [ "$(( $(date +%s) - $(_mtime "$agents_file") ))" -le "$AGENTS_MAX_STALE" ]; then
    agents_info=" ${DIM}|${RESET} ${CYAN}subagents: ${agents_text}${RESET}"
  fi
fi

# --- The plan a run works, from the file the mod rewrites on each claim and task update ---
progress_info=""
progress_dir="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/cc-tuner/progress"
[ -d "$progress_dir" ] && find "$progress_dir" -type f -mmin +1440 -delete 2>/dev/null
if [ -n "$session_id" ] && [ -f "$progress_dir/$session_id" ]; then
  progress_text=$(cat "$progress_dir/$session_id" 2>/dev/null)
  [ -n "$progress_text" ] && progress_info=" ${DIM}|${RESET} ${CYAN}${progress_text}${RESET}"
fi

# --- Second line: the bars ---
bars_line="${usage_info}${context_info}${progress_info}${agents_info}"

# Output: line 1 = dir/git/model/duration, line 2 = bars
printf "%s  %s%s%s%s\n%s" \
  "${GREEN}➜${RESET}" \
  "${CYAN}${dir_name}${RESET}" \
  "$git_info" \
  "$model_info" \
  "$duration_info" \
  "$bars_line"
