#!/usr/bin/env bash
# docs-pointer.sh [repo-root]: the repository's docs pointer, read one way for every consumer.
#
# The pointer is the last `docs:` line of .claude/rules/sdlc.local.md:
#   docs: <path|url|none> [(entry <page>)]
# The value is everything after `docs:` up to an `(entry …)` suffix, trimmed; a path may hold spaces.
# `none` and an http(s) URL are recognised before any path normalisation, so `./none` stays a path.
# A path loses leading ./ and a trailing /, but never down to nothing: `./` is ., `/` stays /.
# Prints the value, or nothing when no pointer is set. Exit 0 always.
# doctor.sh reports on it; plan-path.sh spec-dir takes its first component when that is docs or wiki.
root="${1:-.}"
f="$root/.claude/rules/sdlc.local.md"
[ -f "$f" ] || exit 0
v="$(sed -n 's/\r$//; s/^docs:[[:space:]]*//p' "$f" | tail -n 1)"
v="${v%% (entry *}"
v="${v%"${v##*[![:space:]]}"}"
case "$v" in
  ""|none|http://*|https://*) ;;
  *) while [ "${v#./}" != "$v" ] && [ -n "${v#./}" ]; do v="${v#./}"; done
     [ "$v" = "./" ] && v="."
     [ "$v" != "/" ] && v="${v%/}"
     # A folder named none stays a path: the bare word is the "no documentation" answer.
     [ "$v" = none ] && v="./none" ;;
esac
[ -n "$v" ] && printf '%s\n' "$v"
exit 0
