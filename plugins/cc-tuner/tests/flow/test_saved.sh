#!/usr/bin/env bash
# What a command would lose is saved first, and the note's own command brings it back: saved.mjs drives the real
# steps() and check() on real git repositories, with only the process list faked. `claude plugin test` cannot start a
# process, so node runs the module here: it strips the types itself, and wants the extension on a relative import.
set -u
. "$(cd "$(dirname "$0")" && pwd)/lib.sh"

mkdir "$FLOW_ROOT/hooks" "$FLOW_ROOT/tmp" "$FLOW_ROOT/home"
for f in barriers peers register; do
  sed "s|from './\([a-z]*\)'|from './\1.ts'|" "$FLOW_PLUGIN/hooks/$f.ts" > "$FLOW_ROOT/hooks/$f.ts"
done
printf '{"type":"module"}\n' > "$FLOW_ROOT/hooks/package.json"
TMPDIR="$FLOW_ROOT/tmp" HOME="$FLOW_ROOT/home" node --experimental-transform-types --no-warnings "$FLOW_LIB_DIR/saved.mjs" "$FLOW_ROOT" "$@" || fails=1
equals "nothing-is-left-in-the-temporary-directory" "" "$(ls "$FLOW_ROOT/tmp")"
exit $fails
