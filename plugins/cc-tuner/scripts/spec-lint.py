#!/usr/bin/env python3
"""Check the spec's "Domain model and design" section: each design step of /spec names what it left
in the repository, or why it left nothing.

usage: spec-lint.py design <spec> --base <ref>

<ref> is the commit the task branch was cut from, as /spec chose it (`origin/main`,
`refs/heads/main`). A path counts as this branch's work when it differs from the merge base of HEAD
and <ref>, committed or not.

A missing answer, a placeholder, or a path the branch did not change fails before the spec is
committed. /run does not call this, so a spec written before the section existed still runs.

    ## Domain model and design
    Research: <path>[, <path>...] | not needed — <reason>
    Glossary: <path to a GLOSSARY.md> | unchanged — <reason>
    ADR: <path>[, <path>...] | none — <reason>
    Prototype: prototype/<name> | visual: <path>.html | not needed — <reason>
    Seams: <where the acceptance tests drive the change>
    Modules: <modules added or whose interface moves> | unchanged — <reason>

After a path or a branch, " — " starts a note for the reader. Research and ADR take one per path, without commas.
"""
import os
import re
import subprocess
import sys

HEADING = "## Domain model and design"
FIELDS = [  # field, the keyword it accepts in place of an artifact, what an artifact is
    ("Research", "not needed", "paths"),
    ("Glossary", "unchanged", "paths"),
    ("ADR", "none", "paths"),
    ("Prototype", "not needed", "branch"),
    ("Seams", None, "text"),
    ("Modules", "unchanged", "text"),
]
PLACEHOLDERS = {"", "tbd", "todo", "?", "...", "…", "n/a", "na", "-", "—"}
NOTE = re.compile(r"\s+—(?:\s.*|$)")
errors = []


def fail(message):
    print(f"spec-lint: {message}", file=sys.stderr)
    sys.exit(1)


def git(*args, check=True):
    result = subprocess.run(["git", *args], capture_output=True)
    if check and result.returncode != 0:
        fail(f"git {' '.join(args)} failed: {result.stderr.decode(errors='replace').strip()}")
    return result


def section_lines(text):
    """The lines of the design section, read as plain text.

    The section is closed on purpose: its heading appears once in the file, it ends at the next line
    that starts with "#", and between them it holds its six field lines and blank lines; any other
    line is an error. Markdown has more ways to hide or end a section than a check can follow, so
    none of them is followed: fences, comments and headings of any spelling are text, and inside the
    section text is an error. What a renderer would show is not this check's question."""
    lines = text.splitlines()
    starts = [at for at, line in enumerate(lines) if line == HEADING]
    if len(starts) != 1:
        fail(f'the spec needs one "{HEADING}" line, at the start of a line (found {len(starts)})')
    field_line = re.compile(r"^(%s): " % "|".join(field for field, _, _ in FIELDS))
    section = []
    for line in lines[starts[0] + 1:]:
        if line.startswith("#"):
            break
        if line.strip(" \t") and not field_line.match(line):
            errors.append(f"the design section holds only its field lines, one per line from the line start: {line.strip()}")
            continue
        section.append(line)
    return section


def is_placeholder(text):
    text = text.strip()
    return text.lower() in PLACEHOLDERS or bool(re.fullmatch(r"<[^<>]*>", text))


def changed_paths(base):
    merge_base = git("merge-base", "HEAD", base, check=False)
    if merge_base.returncode != 0:
        fail(f"cannot find a merge base of HEAD and {base}; pass the ref the task branch was cut from")
    base_commit = merge_base.stdout.decode().strip()
    # A deletion is no record: --diff-filter=d leaves it out, so a file deleted from git but left on disk fails.
    listed = git("diff", "-z", "--name-only", "--no-renames", "--diff-filter=d", base_commit, "--").stdout
    listed += git("ls-files", "-z", "--others", "--exclude-standard").stdout
    return {name.decode("utf-8", "surrogateescape") for name in listed.split(b"\0") if name}


def check_paths(field, value, changed):
    entries = [NOTE.sub("", entry).strip() for entry in value.split(",")]
    if any(not entry for entry in entries):
        errors.append(f"{field}: an entry of the list is empty: {value}")
    for path in filter(None, entries):
        parts = path.split("/")
        if path.startswith("/") or any(part in ("", ".", "..") for part in parts):
            errors.append(f"{field}: a path is repo-relative, without . or .. components: {path}")
        elif not os.path.lexists(path):
            errors.append(f"{field}: the file does not exist: {path}")
        elif os.path.islink(path) or not os.path.isfile(path) or not os.path.realpath(path).startswith(os.getcwd() + os.sep):
            errors.append(f"{field}: the record is a regular file of this checkout, not a link or a directory: {path}")
        elif path not in changed:
            errors.append(f"{field}: the file is not changed on this branch: {path}")
        elif field == "Glossary" and parts[-1] != "GLOSSARY.md":
            errors.append(f"Glossary names GLOSSARY.md, the file domain-modeling writes: {path}")
        elif field == "ADR" and parts[-1] == "GLOSSARY.md":
            errors.append(f"ADR: GLOSSARY.md is the glossary, not an ADR: {path}")


def check_branch(value):
    name = value.strip()
    if not re.fullmatch(r"prototype/[^\s~^:?*\[\\]+", name) or git("check-ref-format", f"refs/heads/{name}", check=False).returncode:
        errors.append(f"Prototype: name the prototype's branch, prototype/<name>: {name}")
        return
    refs = set(git("for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes").stdout.decode().splitlines())
    remotes = git("remote").stdout.decode().split()
    if f"refs/heads/{name}" not in refs and not any(f"refs/remotes/{remote}/{name}" in refs for remote in remotes):
        errors.append(f"Prototype: there is no branch named {name}")


def check_visual(path, changed):
    if "," in path or not path.endswith(".html"):
        errors.append(f"Prototype: a visual spec is one .html page the owner opens: {path}")
        return
    check_paths("Prototype", path, changed)


def main(argv):
    if len(argv) != 4 or argv[0] != "design" or argv[2] != "--base" or not argv[1] or not argv[3]:
        fail("usage: spec-lint.py design <spec> --base <ref>")
    spec, base = argv[1], argv[3]
    root = git("rev-parse", "--show-toplevel", check=False)
    if root.returncode != 0:
        fail("spec-lint needs a git repository")
    os.chdir(root.stdout.decode("utf-8", "surrogateescape").removesuffix("\n"))
    if not os.path.isfile(spec):
        fail(f"no such spec: {spec}")
    with open(spec, encoding="utf-8") as handle:
        lines = section_lines(handle.read())
    changed = changed_paths(base)

    for field, keyword, kind in FIELDS:
        values = [line[len(field) + 1:].strip() for line in lines if line.startswith(field + ":")]
        if len(values) != 1:
            errors.append(f'the section needs one "{field}:" line (found {len(values)})')
            continue
        value = values[0]
        if is_placeholder(value):
            errors.append(f"{field}: replace the placeholder with the answer: {value}")
            continue
        # A spaced ASCII dash or any em dash marks a skip; `none-notes.md` stays a path.
        skip = re.fullmatch(r"(not needed|unchanged|none)(?:\s*—\s*(.*)|\s+(?:--|-)(?:\s+(.*)|\s*))?", value)
        if skip:
            if keyword is None or skip.group(1) != keyword:
                shape = f"{field}: <answer>" if keyword is None else f"{field}: <artifact> | {keyword} — <reason>"
                errors.append(f"{field}: write {shape}")
            elif not (skip.group(2) or skip.group(3)) or is_placeholder(skip.group(2) or skip.group(3)):
                errors.append(f'{field}: give the reason after "—": {keyword} — <reason>')
            continue
        if field in ("Glossary", "Prototype"):  # one artifact, so the rest of the line is its note
            value = NOTE.sub("", value)
        if kind == "paths":
            check_paths(field, value, changed)
        elif kind == "branch" and value.startswith("visual:"):
            check_visual(value[len("visual:"):].strip(), changed)
        elif kind == "branch":
            check_branch(value)


    for message in errors:
        print(f"spec-lint: {message}", file=sys.stderr)
    if errors:
        return 1
    print(f"spec-lint: the design section of {spec} holds")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
