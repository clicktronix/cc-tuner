#!/usr/bin/env bash
# docs-pointer.sh [repo-root]: the repository's docs pointer, read one way for every consumer.
#
# The pointer is the last `docs:` line of .claude/rules/sdlc.local.md:
#   docs: <path|url|none> [(entry <page>)]
# Its value is the first word after `docs:` (a path with spaces is not supported). `none` and an
# http(s) URL are recognised before any path normalisation, so `./none` stays a path. A path loses a
# leading ./ and a trailing /. Prints the value, or nothing when no pointer is set. Exit 0 always.
# doctor.sh reports on it; plan-path.sh spec-dir takes its first component when that is docs or wiki.
root="${1:-.}"
f="$root/.claude/rules/sdlc.local.md"
[ -f "$f" ] || exit 0
v="$(sed -n 's/\r$//; s/^docs:[[:space:]]*\([^[:space:]]*\).*/\1/p' "$f" | tail -n 1)"
case "$v" in
  ""|none|http://*|https://*) ;;
  *) while [ "${v#./}" != "$v" ]; do v="${v#./}"; done; v="${v%/}"
     # A folder named none stays a path: the bare word is the "no documentation" answer.
     [ "$v" = none ] && v="./none" ;;
esac
printf '%s\n' "$v" | sed '/^$/d'
