#!/usr/bin/env bash
# Shared Git reader for review inventory and lens packets. Extra diff options/pathspecs follow refs.
# Runs from the repository root, where the paths it lists are relative to; rename detection has no
# limit, so a large diff and its smaller packets find the same renames.
set -euo pipefail
[ "$#" -ge 2 ] || { echo 'usage: review-diff.sh <base> <candidate> [diff options] [-- paths...]' >&2; exit 1; }
cd "$(git rev-parse --show-toplevel)"
base="$(git rev-parse --verify --end-of-options "$1^{commit}")"
candidate="$(git rev-parse --verify --end-of-options "$2^{commit}")"
shift 2
exec git -c core.quotePath=false --literal-pathspecs diff --no-ext-diff --no-textconv --no-color --find-renames -l0 \
  --ignore-submodules=none --submodule=short "$base...$candidate" "$@"
