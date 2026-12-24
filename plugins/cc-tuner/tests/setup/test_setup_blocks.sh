#!/usr/bin/env bash
# Run recipes of skills/setup/references (SDLC-rule install, delivery-route locate) as shipped, in bash and
# in zsh, against a scratch repository. The instruction-audit and statusline recipes have their own tests.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REF="$ROOT/skills/setup/references/sdlc-rule.md"
fails=0
pass() { printf 'PASS %s: %s\n' "$SH" "$1"; }
fail() { printf 'FAIL %s: %s\n' "$SH" "$1"; fails=1; }

# block <marker>: the fenced bash block whose body contains the marker line.
block() {
  awk -v marker="$1" '
    /^ *```bash$/ { inside = 1; body = ""; wanted = 0; next }
    inside && /^ *```$/ { if (wanted) printf "%s", body; inside = 0; next }
    inside { sub(/^   /, ""); body = body $0 ORS; if (index($0, marker)) wanted = 1 }
  ' "$REF"
}
LOCATE="$(block 'SRC="$PLUGIN/assets/sdlc/rule.template.md"')"
INSTALL="$(block 'TMP=$(mktemp "$ROOT/.claude/rules/.sdlc.XXXXXX")')"
DR_REF="$ROOT/skills/setup/references/delivery-route.md"
DR_LOCATE="$(REF="$DR_REF" block 'ROUTE="$PLUGIN/scripts/setup/route.sh"')"
[ -n "$LOCATE" ] && [ -n "$INSTALL" ] && [ -n "$DR_LOCATE" ] || { echo "FAIL could not extract the recipes"; exit 1; }

T="$(mktemp -d "${TMPDIR:-/tmp}/cc-sdlc-block.XXXXXX")" || exit 1
trap 'rm -rf "$T"' EXIT
for SH in bash zsh; do
  command -v "$SH" >/dev/null 2>&1 || { printf 'SKIP %s is not installed\n' "$SH"; continue; }
  R="$T/$SH"; mkdir -p "$R" && git -C "$R" init -q
  run() { ( cd "$R" && PLUGIN="$ROOT" "$SH" -c "$LOCATE
$INSTALL" 2>&1 ); }
  OUT="$(run)"; rc=$?
  { [ $rc -eq 0 ] && cmp -s "$ROOT/assets/sdlc/rule.template.md" "$R/.claude/rules/sdlc.md"; } \
    && pass "install writes the template" || fail "install writes the template ($rc: $OUT)"
  case "$(ls -l "$R/.claude/rules/sdlc.md")" in -rw-r--r--*) pass "installed rule is readable by others" ;; *) fail "installed rule is readable by others ($(ls -l "$R/.claude/rules/sdlc.md"))" ;; esac
  rm "$R/.claude/rules/sdlc.md"; printf 'shared\n' > "$T/shared.md"; ln -s "$T/shared.md" "$R/.claude/rules/sdlc.md"
  OUT="$(run)"; rc=$?
  { [ $rc -ne 0 ] && [ -L "$R/.claude/rules/sdlc.md" ] && [ "$(cat "$T/shared.md")" = shared ]; } \
    && pass "a symlinked rule is refused and left alone" || fail "a symlinked rule is refused and left alone ($rc: $OUT)"
  git -C "$R" remote add origin https://github.com/acme/app.git
  OUT="$(cd "$R" && PLUGIN="$ROOT" "$SH" -c "$DR_LOCATE" 2>&1)"
  case "$OUT" in *"host: github"*) pass "delivery-route locate finds the host" ;; *) fail "delivery-route locate finds the host ($OUT)" ;; esac
done
exit $fails
