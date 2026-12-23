# Node: the SDLC rule

Procedure for the **SDLC rule** node of `/cc-tuner:setup`. Claude Code plugins cannot ship
`.claude/rules/*`, so install the shared Claude Code and Codex template in the repository.

Rerun **Locate** at the start of each Bash call; shell variables do not persist between calls.

## Contents

- [Locate the template and the repo](#locate-the-template-and-the-repo)
- [doctor](#doctor)
- [install](#install)
- [Verification](#verification)

## Locate the template and the repo

Run the **Plugin root** block from [SKILL.md](../SKILL.md#plugin-root) first, in the same Bash call, then:

```bash
SRC="$PLUGIN/assets/sdlc/rule.template.md"
[ -f "$SRC" ] || { echo "Could not locate rule.template.md — is cc-tuner installed?"; exit 1; }
ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "Not inside a git repository"; exit 1; }
DEST="$ROOT/.claude/rules/sdlc.md"
LOCAL="$ROOT/.claude/rules/sdlc.local.md"
[ -s "$SRC" ] || { echo "ERROR: template is empty or unreadable — aborting"; exit 1; }
```

The template carries no substitution tokens; it installs verbatim, byte for byte (`cp`, `cmp -s`).

## doctor

- No `$DEST` → report "not installed".
- `$DEST` exists → print its first line (the marker). `cmp -s "$SRC" "$DEST"` succeeds → "up to date".
  Differs only in formatter markup (emphasis, bullets, trailing spaces, blank lines; a lost final newline still
  counts; `scripts/setup/sdlc-format.sh` compares these) → "up to date (formatter markup only)". Any other difference → "outdated or
  locally modified — run `/cc-tuner:setup install sdlc`" and show `diff` output. Also report whether `$LOCAL`
  exists. Take no other action.
- Compare by content, not by marker version: the marker is the plugin version at the template's last
  change, so an older marker on an unchanged template is expected.

## install

Run the steps in order.

1. **An unfinished rename.** When doctor reports `leftover .claude/rules/…`, report its fix and end this node.
   A new pair written beside the old files would hide the repository's own overrides.
2. **`sdlc.md`.**
   - Missing → write it with the block below.
   - `cmp -s "$SRC" "$DEST"` or `bash "$PLUGIN/scripts/setup/sdlc-format.sh" "$SRC" "$DEST"` succeeds → report
     "up to date" and leave its formatting.
   - Anything else, with or without our marker → show `diff "$DEST" "$SRC"`, say that local edits belong in
     `sdlc.local.md`, and ask (AskUserQuestion: overwrite / keep). On **overwrite**, use the block below and offer to
     move the local edits to `$LOCAL` after step 3. On **keep**, report "kept existing file — not updated".

   ```bash
   [ ! -L "$DEST" ] || { echo "ERROR: $DEST is a symlink; update its target by hand"; exit 1; }
   mkdir -p "$ROOT/.claude/rules" || { echo "ERROR: cannot create $ROOT/.claude/rules"; exit 1; }
   TMP=$(mktemp "$ROOT/.claude/rules/.sdlc.XXXXXX") || { echo "ERROR: mktemp failed"; exit 1; }
   if cp "$SRC" "$TMP" && cmp -s "$SRC" "$TMP" && chmod 644 "$TMP" && mv "$TMP" "$DEST"; then
     echo "Installed $DEST"
   else
     rm -f "$TMP"; echo "ERROR: failed to write $DEST"; exit 1
   fi
   ```
3. **`sdlc.local.md`**, always, also after **keep**:

   ```bash
   if [ ! -f "$LOCAL" ]; then
     if { printf '%s\n' "# SDLC — repo-specific deltas" "" &&
          bash "$PLUGIN/scripts/setup/route.sh" header; } > "$LOCAL"; then
       echo "Created $LOCAL (edit it for repo-specific deltas)"
     else
       rm -f "$LOCAL"; echo "ERROR: failed to write $LOCAL"; exit 1
     fi
   fi
   ```

   Then record a decline the companions node is holding, as
   [companions.md](companions.md#record-the-decline) says.
4. **`no-tiny-doc-prs.md`.** If `$ROOT/.claude/rules/no-tiny-doc-prs.md` exists, say that the policy is now a
   [case study](../../run/references/case-studies.md#tiny-documentation-pr), not a rule, and ask whether to delete it.

## Verification

- [ ] A new or replaced `$DEST` matches the template byte for byte. An existing file that
      differs only in formatting stays untouched. Report an explicit keep decision separately.
- [ ] Re-running the node reports "up to date" and writes nothing to `$DEST` (it may still create
      a missing `$LOCAL`).
- [ ] A failed read/mkdir/write reports ERROR and exits non-zero — no success message is ever
      printed for an operation that did not happen.
