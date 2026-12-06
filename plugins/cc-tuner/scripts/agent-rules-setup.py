#!/usr/bin/env python3
"""Install a portable rule-loading instruction; never copy or rewrite project rules."""

import argparse
import difflib
import os
from pathlib import Path
import re
import subprocess
import tempfile

BEGIN = "<!-- agent-rules:begin -->"
END = "<!-- agent-rules:end -->"


def read_instruction(target):
    if target.is_symlink():
        raise ValueError(
            f"instruction file is a symlink: {target}; inspect its owner before editing; nothing written"
        )
    if not target.exists():
        return ""
    if not target.is_file():
        raise ValueError(
            f"instruction path is not a regular file: {target}; inspect it before setup; nothing written"
        )
    try:
        return target.read_bytes().decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError(
            f"instruction file is not UTF-8: {target}; review its encoding before setup; nothing written"
        ) from exc


def proposed(current, block):
    """Return (text the file should hold, state): missing, late, outdated or current.

    The block between the markers is managed: one that differs from the bundled text is an older
    release's, and is replaced. Several blocks, or markers out of order, are nobody's to rewrite.
    """
    if BEGIN not in current and END not in current:
        return block + ("\n" + current if current else ""), "missing"
    if current.count(BEGIN) != 1 or current.count(END) != 1:
        raise ValueError("ambiguous agent-rules markers; nothing written")
    start = current.index(BEGIN)
    stop = current.index(END) + len(END)
    if stop < start:
        raise ValueError("reversed agent-rules markers; nothing written")
    outdated = current[start:stop] != block.rstrip("\n")
    if start == 0:
        return block.rstrip("\n") + current[stop:], "outdated" if outdated else "current"
    # Consume the newline that terminated the block's last line, mirroring the
    # separator this function adds when it inserts one. Without it, moving the
    # block leaves the separators on both of its former sides adjacent.
    if current[stop : stop + 1] == "\n":
        stop += 1
    return block + "\n" + current[:start] + current[stop:], "outdated" if outdated else "late"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "mode", choices=("check", "install"), default="check", nargs="?"
    )
    parser.add_argument(
        "--repo", default=".", help="Repository or a directory inside it"
    )
    args = parser.parse_args()
    if not Path(args.repo).is_dir():
        raise ValueError(
            f"repository directory does not exist or is not a directory: {args.repo}; "
            "pass --repo <existing-directory>; nothing written"
        )
    try:
        repo = Path(
            subprocess.check_output(
                ["git", "-C", args.repo, "rev-parse", "--show-toplevel"],
                text=True,
                stderr=subprocess.PIPE,
            ).strip()
        ).resolve()
    except subprocess.CalledProcessError as exc:
        raise ValueError(
            f"cannot locate a Git repository at {args.repo}; run inside a Git worktree "
            "or pass --repo <repository-directory>; check Git access if the path is correct; "
            f"nothing written\nGit: {exc.stderr.strip()}"
        ) from exc
    target = repo / "AGENTS.override.md"
    current = read_instruction(target)
    # Codex skips empty overrides. Populating one would hide the owner's AGENTS.md.
    if not current:
        target = repo / "AGENTS.md"
        current = read_instruction(target)
    block = (
        Path(__file__).resolve().parent.parent / "assets/agent-rules/instruction.md"
    ).read_text()
    if not block.startswith(BEGIN) or not block.rstrip().endswith(END):
        raise ValueError("invalid bundled instruction; nothing written")
    result, state = proposed(current, block)
    if len(result.encode("utf-8")) > 32768:
        print(
            "WARN root instructions exceed Codex default 32 KiB; verify your configured budget"
        )
    # Claude Code reads AGENTS.md only when no CLAUDE file exists, and AGENTS.override.md never;
    # otherwise the block reaches Claude only through an import.
    claude = [
        p.read_text(encoding="utf-8", errors="replace")
        for p in (repo / "CLAUDE.md", repo / ".claude/CLAUDE.md", repo / "CLAUDE.local.md")
        if p.is_file()
    ]
    imported = re.compile(r"(^|\s)@(\./)?" + re.escape(target.name) + r"(\s|$)", re.M)
    if not (any(imported.search(t) for t in claude) or (not claude and target.name == "AGENTS.md")):
        print(
            f"NOTE Claude Code will not load the block from {target.name}: a root CLAUDE.md line "
            f"`@{target.name}` imports it"
            + ("" if claude else "; a new CLAUDE.md stops Claude's own AGENTS.md load, so import AGENTS.md there too")
        )
    if result == current:
        print(
            f"OK {target}: rule-loading instruction present (not proof of model adherence)"
        )
        return 0
    print(
        "".join(
            difflib.unified_diff(
                current.splitlines(True),
                result.splitlines(True),
                fromfile=str(target),
                tofile=str(target),
            )
        ),
        end="",
    )
    # "The file needs an edit" is not one state: reporting a late or an older
    # block as MISSING sends the operator looking for text that is already there.
    if args.mode == "check":
        print(
            {
                "missing": "MISSING rule-loading instruction; check wrote nothing",
                "late": "PRESENT BUT NOT FIRST: the rule-loading instruction is installed lower "
                "in the file, where the instruction budget can truncate it; "
                "install moves it to the top; check wrote nothing",
                "outdated": "OUTDATED rule-loading instruction: the installed block differs from "
                "this plugin version's; install replaces it; check wrote nothing",
            }[state]
        )
        return 1
    # Keep bytes outside the block, permissions, and an intervening user's edit intact.
    temp_name = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", dir=repo, delete=False, prefix=".agent-rules-", encoding="utf-8"
        ) as temp:
            temp_name = temp.name
            temp.write(result)
        os.chmod(temp_name, target.stat().st_mode & 0o777 if target.exists() else 0o644)
        if (
            target.is_symlink()
            or (target.read_bytes().decode("utf-8") if target.exists() else "")
            != current
        ):
            raise ValueError(
                "instruction file changed during setup; nothing overwritten"
            )
        os.replace(temp_name, target)
    finally:
        if temp_name and Path(temp_name).exists():
            Path(temp_name).unlink()
    done = {"missing": "INSTALLED", "late": "MOVED", "outdated": "UPDATED"}[state]
    print(f"{done} {target}; start a fresh Codex session to load startup instructions")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"ERROR: {exc}")
        raise SystemExit(2)
