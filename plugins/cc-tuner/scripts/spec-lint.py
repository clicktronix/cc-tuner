#!/usr/bin/env python3
"""Check the spec's "Domain model and design" section: each design step of /spec names what it left
in the repository, or why it left nothing.

usage: spec-lint.py design <spec> --base <ref>

<ref> is the commit the task branch was cut from, as /spec chose it (`origin/main`,
`refs/heads/main`). A path counts as this branch's work when it differs from the merge base of HEAD
and <ref>, committed or not.

/spec stated these steps as conditions the agent weighed, and over six real runs the glossary and
ADRs were never touched: a skipped step cost nothing and showed nowhere. Here a missing answer, a
placeholder, or a path the branch did not change fails before the spec is committed. /run does not
call this, so a spec written before the section existed still runs.

    ## Domain model and design
    Research: <path>[, <path>...] | not needed — <reason>
    Glossary: <path to a GLOSSARY.md> | unchanged — <reason>
    ADR: <path under an adr/ directory>[, <path>...] | none — <reason>
    Prototype: prototype/<name> | visual: <path>.html | not needed — <reason>
    Seams: <where the acceptance tests drive the change>
    Modules: <modules added or whose interface moves> | unchanged — <reason>

When the checkout lists its heavy commands (.claude/cc-tuner/heavy-commands: one command prefix per
line, # comments), the spec's Run config is checked against the list as well. full_test and target_test
are plain command chains: commands of plain words joined by && or ;. Anything else (||, a pipe, $( ),
a backquote, bash -c, a subshell, a redirection) is refused rather than interpreted; shell logic goes
into a script. A command is heavy when, past its leading NAME=VALUE words, it is an entry plus only
flags (words starting with -). full_test runs at least one heavy command; target_test runs none.
A repository without the list is not checked.
"""
import os
import re
import shlex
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
HEAVY_LIST = ".claude/cc-tuner/heavy-commands"
RUN_CONFIG = "## Run config"
PLACEHOLDERS = {"", "tbd", "todo", "?", "...", "…", "n/a", "na", "-", "—"}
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
    entries = [entry.strip() for entry in value.split(",")]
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
        elif field == "ADR" and ("adr" not in parts[:-1] or parts[-1] == "GLOSSARY.md"):
            errors.append(f"ADR: an ADR lives under an adr/ directory, where domain-modeling writes it: {path}")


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


ASSIGNMENT = re.compile(r"^[A-Za-z_]\w*=")
OPERATOR_CHARS = set("();<>|&")
SHELLS = {"bash", "sh", "zsh", "dash"}
# Commands that run another command or end the shell: the chain would not say what it runs.
LAUNCHERS = {"env", "exec", "eval", "command", "builtin", "nohup", "nice", "timeout", "xargs", "sudo", "doas", "time",
             "source", ".", "exit", "return", "!", "{", "}"}


def heavy_entries():
    if not os.path.isfile(HEAVY_LIST):
        return None
    with open(HEAVY_LIST, encoding="utf-8") as handle:
        lines = [line.split("#", 1)[0].split() for line in handle]
    return [words for words in lines if words]


def run_config_value(lines, key):
    """The value of a Run config line; one pair of backquotes around the whole value (a Markdown code span) is dropped."""
    for line in lines:
        if line.startswith(key + ":"):
            value = line[len(key) + 1:].strip()
            if len(value) > 1 and value[0] == value[-1] == "`" and value.count("`") == 2:
                value = value[1:-1].strip()
            return value
    return None


def lex(value, posix):
    lexer = shlex.shlex(value, posix=posix, punctuation_chars=True)
    lexer.whitespace_split = True
    return list(lexer)


def past_assignments(command):
    return command[next((at for at, word in enumerate(command) if not ASSIGNMENT.match(word)), len(command)):]


def plain_chain(value):
    """The commands of a chain joined by && or ;, each as its words, or None for any other shell text. An operator the
    shell reads is one in the unquoted (non-POSIX) reading too, so a quoted "&&" is no operator and refuses the value."""
    if "`" in value or "$(" in value:
        return None
    try:
        words, unquoted = lex(value, True), lex(value, False)
    except ValueError:
        return None
    operators = [word for word in words if word and set(word) <= OPERATOR_CHARS]
    if operators != [word for word in unquoted if set(word) <= OPERATOR_CHARS] or set(operators) - {"&&", ";"}:
        return None
    commands = [[]]
    for word in words:
        if word in ("&&", ";"):
            commands.append([])
        else:
            commands[-1].append(word)
    if any(not command for command in commands):
        return None
    for command in commands:
        rest = past_assignments(command)
        name = os.path.basename(rest[0]) if rest else ""
        if name in LAUNCHERS or any(os.path.basename(word) == "heavy.sh" for word in rest) or (name in SHELLS and any(re.fullmatch(r"-[a-zA-Z]*c[a-zA-Z]*", word) for word in rest[1:])):
            return None
    return commands


def is_heavy(command, entries):
    """An entry plus only flags, past leading NAME=VALUE words; a number after a flag is the flag's value (-n 4)."""
    words = past_assignments(command)
    return any(words[:len(entry)] == entry and all(
        word.startswith("-") or (word.isdigit() and words[at - 1].startswith("-")) for at, word in enumerate(words) if at >= len(entry)
    ) for entry in entries)


def check_run_config(text):
    entries = heavy_entries()
    if entries is None:
        return
    lines = text.splitlines()
    starts = [at for at, line in enumerate(lines) if line == RUN_CONFIG]
    if len(starts) != 1:
        return
    config = []
    for line in lines[starts[0] + 1:]:
        if line.startswith("#"):
            break
        config.append(line)
    for field in ("full_test", "target_test"):
        value = run_config_value(config, field)
        if not value:
            continue
        commands = plain_chain(value)
        if commands is None:
            errors.append(f"{field} is not a plain command chain; write it as commands joined by && (put shell logic in a script)")
        elif field == "full_test" and not any(is_heavy(command, entries) for command in commands):
            errors.append(f"full_test runs no heavy command of {HEAVY_LIST}: {value}")
        elif field == "target_test":
            for command in filter(lambda command: is_heavy(command, entries), commands):
                errors.append(f"target_test runs a heavy command of {HEAVY_LIST}: {shlex.join(command)}")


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
        text = handle.read()
    lines = section_lines(text)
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
        if kind == "paths":
            check_paths(field, value, changed)
        elif kind == "branch" and value.startswith("visual:"):
            check_visual(value[len("visual:"):].strip(), changed)
        elif kind == "branch":
            check_branch(value)

    check_run_config(text)

    for message in errors:
        print(f"spec-lint: {message}", file=sys.stderr)
    if errors:
        return 1
    print(f"spec-lint: the design section of {spec} holds")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
