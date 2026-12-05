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
line, # comments), the spec's Run config is checked against the list as well: every part of full_test
(split on &&, || and ; outside quotes, a part that only runs `cd` skipped) is one of them, and no part of
target_test is. A part is one of them when a command it runs, read as the run's heavy-command barrier
reads it (leading NAME=VALUE words and the wrappers env, timeout, command, heavy.sh dropped, a bash -c
text and every executable $( ) or backquote read as its commands, a cd running nothing, redirections
left out), equals an entry plus only flags (words starting with -); a positional argument or a later
VAR=value makes it focused. This is the question of what the command runs: one heavy.sh starts still
runs the suite, so it covers full_test and is no target_test, though the barrier lets it run.
tests/fixtures/heavy-cases.ts holds the cases the lint and the barrier are both tested against, one
column each. A repository without the list is not checked.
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


def heavy_entries():
    if not os.path.isfile(HEAVY_LIST):
        return None
    with open(HEAVY_LIST, encoding="utf-8") as handle:
        lines = [line.split("#", 1)[0].split() for line in handle]
    return [words for words in lines if words]


ASSIGNMENT = re.compile(r"^[A-Za-z_]\w*=")
# The shell's control operators and redirections, longest first; a redirection may start with its descriptor.
OPERATORS = ("&&", "||", "|&", ";;", ";", "|", "&")
REDIRECTION = re.compile(r"(?:\d+|&)?(?:>>|>&|>\||<<<|<<-|<<|<>|<&|>|<)")
METACHARS = " \t\n;&|()<>"
PREFIXES = {"!", "{", "}", "if", "then", "elif", "else", "while", "until", "do", "time", "command", "builtin", "exec"}
SHELLS = {"bash", "sh", "zsh", "dash"}
LAUNCHERS = {"timeout": ({"-s", "-k"}, 1), "nice": ({"-n"}, 0), "nohup": (set(), 0)}
XARGS_VALUED = {"-n", "-I", "-L", "-P", "-d", "-E", "-s", "-a"}


def substitution_end(text, at):
    """Where the $( ) or backquote that starts at `at` ends: past quoted text and nested parentheses inside a $( )."""
    if text[at] == "`":
        close = at + 1
        while close < len(text) and text[close] != "`":
            close += 2 if text[close] == "\\" else 1
        return min(close + 1, len(text))
    depth, at = 0, at + 1
    while at < len(text):
        char = text[at]
        if char == "\\":
            at += 2
            continue
        if char in "'\"":
            close = at + 1
            while close < len(text) and text[close] != char:
                close += 2 if char == '"' and text[close] == "\\" else 1
            at = close + 1
            continue
        depth += {"(": 1, ")": -1}.get(char, 0)
        at += 1
        if depth == 0:
            break
    return min(at, len(text))


def substitution_body(text, at, end):
    return text[at + 1:end - 1] if text[at] == "`" else text[at + 2:end - 1]


def tokens(text):
    """The shell text as (kind, value, start, end, substitutions): a word with its quotes resolved, an operator (a
    newline and a parenthesis end a command like ;) or a redirection. Quotes, backslashes, $( ) and backquotes keep
    metacharacters inside a word; a # at the start of a word starts a comment. A word lists the text of every $( ) and
    backquote the shell runs in it, unquoted or inside double quotes; in single quotes it is text."""
    found, at = [], 0
    while at < len(text):
        char = text[at]
        if char in " \t":
            at += 1
        elif char == "#":
            while at < len(text) and text[at] != "\n":
                at += 1
        elif char in "\n()":
            found.append(("op", ";", at, at + 1, []))
            at += 1
        elif REDIRECTION.match(text, at) and (char in "<>&" or REDIRECTION.match(text, at).end() > at + 1):
            end = REDIRECTION.match(text, at).end()
            found.append(("redirect", text[at:end], at, end, []))
            at = end
        elif char in ";&|":
            op = next(o for o in OPERATORS if text.startswith(o, at))
            found.append(("op", op, at, at + len(op), []))
            at += len(op)
        else:
            start, word, runs = at, "", []
            while at < len(text) and text[at] not in METACHARS:
                char = text[at]
                if char == "'":
                    close = text.find("'", at + 1)
                    close = len(text) if close == -1 else close
                    word, at = word + text[at + 1:close], close + 1
                elif char == '"':
                    at += 1
                    while at < len(text) and text[at] != '"':
                        if text.startswith("$(", at) or text[at] == "`":
                            end = substitution_end(text, at)
                            runs.append(substitution_body(text, at, end))
                            word, at = word + text[at:end], end
                            continue
                        if text[at] == "\\" and at + 1 < len(text) and text[at + 1] in '$`"\\\n':
                            at += 1
                        word, at = word + text[at], at + 1
                    at += 1
                elif char == "\\":
                    word, at = word + text[at + 1:at + 2], at + 2
                elif text.startswith("$(", at) or char == "`":
                    end = substitution_end(text, at)
                    runs.append(substitution_body(text, at, end))
                    word, at = word + text[at:end], end
                else:
                    word, at = word + char, at + 1
            found.append(("word", word, start, min(at, len(text)), runs))
    return found


def command_parts(text):
    """The parts of the shell text joined by &&, || and ; (a pipeline is one part), each as its text and its pipeline
    stages, a stage being its words without redirections and their targets. Every $( ) and backquote the part runs is a
    stage of the part too, kept whole as ("substitution", its text): the shell runs it before the command around it, and
    its text is read by its own parts, as a bash -c text is."""
    parts, stages, inner, start, end, target = [], [[]], [], None, None, False
    for kind, value, at, stop, runs in tokens(text or ""):
        if kind == "op" and value in ("|", "|&"):
            stages.append([])
            continue
        if kind == "op":
            if start is not None:
                parts.append((text[start:end], [s for s in stages if s] + inner))
            stages, inner, start, end, target = [[]], [], None, None, False
            continue
        start = at if start is None else start
        end = stop
        inner += [("substitution", body) for body in runs]
        if kind == "redirect":
            target = True
        elif target:
            target = False
        else:
            stages[-1].append(value)
    if start is not None:
        parts.append((text[start:end], [s for s in stages if s] + inner))
    return parts


def lead(words):
    """Where the command proper starts: past control words, NAME=VALUE words and the wrappers that pass the command on."""
    at = 0
    while at < len(words) and (words[at] in PREFIXES or ASSIGNMENT.match(words[at])):
        word = words[at]
        at += 1
        if word in ("command", "builtin", "exec"):
            while at < len(words) and words[at].startswith("-"):
                option = words[at]
                if word == "command" and re.fullmatch(r"-[pvV]*[vV][pvV]*", option):
                    return len(words)
                at += 2 if option == "-a" else 1
                if option == "--":
                    break
        elif word == "time" and at < len(words) and words[at] == "-p":
            at += 1
    return at


def unwrap(words):
    """The command one stage runs, as the barrier unwraps it: ("run", words), ("shell", text) for bash -c, or None for a
    cd or nothing. env, timeout, nice, nohup and xargs run the command after them; heavy.sh runs the command after --."""
    words = words[lead(words):]
    while words:
        name, args = os.path.basename(words[0]), words[1:]
        if name == "cd":
            return None
        if name == "env":
            at = 0
            while at < len(args) and (args[at].startswith("-") or ASSIGNMENT.match(args[at])):
                if args[at] == "-S" or args[at].startswith("--split-string"):
                    break
                at += 2 if args[at] in ("-u", "-P", "-C") else 1
            if at < len(args) and args[at].startswith("-"):
                break
            words = args[at:]
        elif name in LAUNCHERS:
            valued, skip = LAUNCHERS[name]
            at = 0
            while at < len(args) and args[at].startswith("-"):
                at += 2 if args[at] in valued else 1
            words = args[at + skip:]
        elif name == "xargs":
            at = 0
            while at < len(args) and args[at].startswith("-"):
                at += 2 if args[at] in XARGS_VALUED else 1
            words = args[at:]
        elif name == "heavy.sh" or (name in SHELLS and args and os.path.basename(args[0]) == "heavy.sh"):
            if "--" not in words:
                break
            words = words[words.index("--") + 1:]
        elif name in SHELLS:
            flag = next((at for at, arg in enumerate(args) if re.fullmatch(r"-[a-z]*c[a-z]*", arg)), None)
            if flag is None or flag + 1 >= len(args):
                break
            return ("shell", args[flag + 1])
        else:
            break
        words = words[lead(words):]
    return ("run", words) if words else None


def is_heavy(stages, entries, whole=False):
    """Whether a stage of the part runs a heavy command: an entry plus only flags. heavy.sh starting it changes when it
    runs, not what it covers, so a step in a slot counts too; whether the barrier lets it run is the barrier's question.
    With whole (full_test's question), a shell wrapper or a substitution counts only when its text covers by the top
    level's rule."""
    for stage in stages:
        found = ("shell", substituted(stage)) if substituted(stage) is not None else unwrap(stage)
        if found is None:
            continue
        kind, value = found
        if kind == "shell" and (covers(value, entries) if whole else any(is_heavy(s, entries) for _, s in command_parts(value))):
            return True
        if kind == "run" and any(value[:len(entry)] == entry and flags_only(value[len(entry):]) for entry in entries):
            return True
    return False


def covers(text, entries):
    """Whether the shell text covers full_test: every part that runs a command runs a heavy one, and one does."""
    parts = [stages for _, stages in command_parts(text) if runs_something(stages)]
    return bool(parts) and all(is_heavy(stages, entries, True) for stages in parts)


def flags_only(words):
    """Flags only; a number after a flag is the flag's value (-n 4), not a selection."""
    return all(
        word.startswith("-") or (word.isdigit() and at > 0 and words[at - 1].startswith("-"))
        for at, word in enumerate(words)
    )


def run_config_value(lines, key):
    """The value of a Run config line; one pair of backquotes around the whole value (a Markdown code span) is dropped, a
    backquote of the command is kept."""
    for line in lines:
        if line.startswith(key + ":"):
            value = line[len(key) + 1:].strip()
            if len(value) > 1 and value[0] == value[-1] == "`" and value.count("`") == 2:
                value = value[1:-1].strip()
            return value
    return None


def substituted(stage):
    """The text of a $( ) or backquote kept as a stage, or None for a stage of words."""
    return stage[1] if isinstance(stage, tuple) else None


def runs_something(stages):
    """Whether the part runs a command: a part that only changes directory picks it for the next one."""
    return any(
        any(runs_something(inner) for _, inner in command_parts(substituted(stage)))
        if substituted(stage) is not None else unwrap(stage) is not None
        for stage in stages
    )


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
    full_test, target_test = run_config_value(config, "full_test"), run_config_value(config, "target_test")
    full_parts = command_parts(full_test)
    for part, stages in full_parts:
        if runs_something(stages) and not is_heavy(stages, entries, True):
            errors.append(f"full_test is not covered by {HEAVY_LIST}: {part}")
    if full_test and not any(is_heavy(stages, entries, True) for _, stages in full_parts):
        errors.append(f"full_test runs no heavy command of {HEAVY_LIST}: {full_test}")
    for part, stages in command_parts(target_test):
        if is_heavy(stages, entries):
            errors.append(f"target_test runs a heavy command of {HEAVY_LIST}: {part}")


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
