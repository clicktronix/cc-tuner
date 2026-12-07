#!/usr/bin/env bash
# docs-pointer.sh [repo-root]: the repository's docs pointer, read one way for every consumer.
#
# The pointer is the last `docs:` line of .claude/rules/sdlc.local.md: `docs: <path|url|none>`, the
# whole trimmed value (a path may hold spaces). `none` and an http(s) URL are recognised before any
# path normalisation, so `./none` stays a path. A path loses leading ./ and a trailing /, but never
# down to nothing: `./` is ., `/` stays /.
# Prints the value, or nothing when no pointer is set; exit 0. A local file that exists but cannot be
# read exits 2, so a caller does not mistake it for "no pointer".
# doctor.sh reports on it; plan-path.sh spec-dir takes its first component when that is docs or wiki.
root="${1:-.}"
f="$root/.claude/rules/sdlc.local.md"
# A dangling symlink is a file that cannot be read, not an absent one.
[ -e "$f" ] || [ -L "$f" ] || exit 0
[ -f "$f" ] && [ -r "$f" ] || { printf 'docs-pointer: cannot read %s\n' "$f" >&2; exit 2; }
# One pass picks the last docs: line, an empty one included; nothing is lost to $(...) trimming.
# sed only (doctor runs on a minimal PATH): the hold space keeps the last docs: line, an empty one too.
v="$(sed -n 's/\r$//; /^docs:/h; ${x; s/^docs:[[:space:]]*//; s/[[:space:]]*$//; p;}' "$f")" || exit 2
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
