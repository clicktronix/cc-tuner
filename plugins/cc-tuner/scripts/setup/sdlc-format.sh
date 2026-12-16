#!/usr/bin/env bash
# Exit 0 only for matching SDLC text after formatting. A lost final newline matters.
set -eo pipefail
normalize() {
  sed -E -e 's/[[:space:]]+$//' -e '/^```/,/^```/b' -e 's/^([[:space:]]*)[*+] /\1- /' \
      -e ':em' -e 's/(^|[^*\\])\*([^* ]|[^* ][^*]*[^* ])\*([^*]|$)/\1_\2_\3/g' -e 't em' "$1" | cat -s
}
left="$(normalize "$1")"
right="$(normalize "$2")"
[ "$left" = "$right" ]
# Command substitution strips newlines, so check the original last bytes separately.
left="$(tail -c 1 "$1")"
right="$(tail -c 1 "$2")"
if [ -z "$left" ]; then [ -z "$right" ]; else [ -n "$right" ]; fi
