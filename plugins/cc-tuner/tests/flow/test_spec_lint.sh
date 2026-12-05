#!/usr/bin/env bash
# spec-lint.py design: the spec's "Domain model and design" section names a real artifact for each
# design step, or says why the step had none.
#
# /spec used to state these steps as conditions the agent weighed. Over six real runs the glossary and
# ADRs were never touched and domain-modeling never ran, because a skipped step cost nothing. The
# section makes each step answer, and this check makes a missing or invented answer fail.
#
# Every refusal asserts the exit status as well as the message: the first version printed the error
# for a missing field and still exited 0, and a message-only test passed it.
set -u
. "$(cd "$(dirname "$0")" && pwd)/lib.sh"

LINT="$FLOW_PLUGIN/scripts/spec-lint.py"
W="$(flow_workdir)"
R="$W/repo"

git init -q -b main "$R"
git -C "$R" config user.name test
git -C "$R" config user.email test@example.com
git -C "$R" config core.quotePath true
mkdir -p "$R/docs/adr" "$R/docs/PLANS/visual" "$R/docs/research"
printf '# Glossary\n\n**Order**: a request to buy.\n' > "$R/GLOSSARY.md"
printf '# 0001 Postgres\n' > "$R/docs/adr/0001-postgres.md"
printf 'old notes\n' > "$R/docs/research/old.md"
printf '<html></html>\n' > "$R/docs/PLANS/visual/old.html"
git -C "$R" add -A && git -C "$R" commit -qm base
git -C "$R" switch -q -c feat/refunds
git -C "$R" branch -q prototype/refund-states
git -C "$R" branch -q not-a-prototype

# The branch's own design work: one glossary term, two ADRs, research notes (one with a non-ASCII name).
printf '\n**Refund**: money returned for a cancelled Order.\n' >> "$R/GLOSSARY.md"
printf '# 0002 Refunds are events\n' > "$R/docs/adr/0002-refund-events.md"
printf '# 0003 Refunds are per unit\n' > "$R/docs/adr/0003-refund-units.md"
printf '# Refund providers\n' > "$R/docs/research/refund-providers.md"
printf '# Провайдеры\n' > "$R/docs/research/провайдер.md"
printf '# Draft\n' > "$R/docs/research/[draft].md"
printf '# d\n' > "$R/docs/research/d.md"
printf '<html><body>refund flow</body></html>\n' > "$R/docs/PLANS/visual/refunds.html"
ln -s /etc/hosts "$R/docs/research/linked.md"

# spec <name> <section body> -> repo-relative path of a spec with that section
spec() {
  printf '# Refunds\n\n**Goal:** refunds\n\n## Domain model and design\n%s\n## Acceptance criteria\n- [ ] x\n\n## Run config\nbranch: feat/refunds\ntarget: main\n' "$2" \
    > "$R/docs/PLANS/$1.md"
  printf 'docs/PLANS/%s.md' "$1"
}
lint() { out="$(cd "$R" && python3 "$LINT" design "$1" --base "${2:-main}" 2>&1)"; printf '%s\nrc=%s\n' "$out" "$?"; }
# refused <name> <message> <lint output>: the message is printed AND the exit status is 1
refused() { check "$1" "$2" "$3"; check "$1-exits-1" "rc=1" "$3"; }
with() { printf '%s' "$2" | sed "s|^$1: .*|$1: $3|"; }

FULL='Research: docs/research/refund-providers.md
Glossary: GLOSSARY.md
ADR: docs/adr/0002-refund-events.md
Prototype: prototype/refund-states
Seams: the RefundService interface is the one seam the acceptance tests drive
Modules: RefundService, a deep module behind refund(order) at the payments seam
'
NONE='Research: not needed — every fact is in the repository
Glossary: unchanged — no term is added or redefined
ADR: none — the change is easy to reverse
Prototype: not needed — every question was settled in the interview
Seams: the existing OrderService tests
Modules: unchanged — no interface moves
'

check "artifacts-of-this-branch-pass" "rc=0" "$(lint "$(spec full "$FULL")")"
check "explicit-reasons-pass" "rc=0" "$(lint "$(spec none "$NONE")")"
check "several-adrs-pass" "rc=0" "$(lint "$(spec two "$(with ADR "$FULL" 'docs/adr/0002-refund-events.md, docs/adr/0003-refund-units.md')")")"
check "non-ascii-path-passes" "rc=0" "$(lint "$(spec cyr "$(with Research "$FULL" 'docs/research/провайдер.md')")")"
check "bracketed-path-is-literal" "rc=0" "$(lint "$(spec brk "$(with Research "$FULL" 'docs/research/[draft].md')")")"
printf 'x\n' > "$R/nonequilibrium.md"
check "keyword-prefix-of-a-name-is-a-name" "rc=0" "$(lint "$(spec noneq "$(with Research "$FULL" 'nonequilibrium.md')")")"
check "angle-brackets-in-a-design-pass" "rc=0" "$(lint "$(spec gen "$(with Modules "$NONE" 'RefundService<Refund> behind refund(order)')")")"

refused "missing-section-refused" "needs one \"## Domain model and design\" line" \
  "$(printf '# x\n\n## Run config\ntarget: main\n' > "$R/docs/PLANS/bare.md"; lint docs/PLANS/bare.md)"
refused "fence-inside-the-section-refused" "holds only its field lines" \
  "$(printf '# x\n\n```\n## Domain model and design\n```\n' > "$R/docs/PLANS/fenced.md"; lint docs/PLANS/fenced.md)"
refused "a-second-heading-anywhere-refused" 'at the start of a line (found 2)' \
  "$(f="$(spec fence "$NONE")"; printf '\n```md\n## Domain model and design\nADR: none\n```\n' >> "$R/$f"; lint "$f")"

refused "fence-with-info-inside-the-section-refused" "holds only its field lines" \
  "$(printf '# x\n\n```md\n```python\n## Domain model and design\n```\n' > "$R/docs/PLANS/fence2.md"; lint docs/PLANS/fence2.md)"
refused "indented-heading-is-text-and-refused" "holds only its field lines" \
  "$(lint "$(spec indent "$(printf '%s' "$NONE" | grep -v '^Modules:'; printf '\n  ## Later\nModules: unchanged — smuggled')")")"
check "hyphenated-name-is-a-path" "rc=0" \
  "$(printf 'n\n' > "$R/none-notes.md"; lint "$(spec hyph "$(with Research "$FULL" 'none-notes.md')")")"
refused "glossary-under-adr-is-no-adr" "an ADR lives under an adr/ directory" \
  "$(printf '# g\n' > "$R/docs/adr/GLOSSARY.md"; lint "$(spec gadr "$(with ADR "$FULL" 'docs/adr/GLOSSARY.md')")")"
refused "deleted-from-git-left-on-disk-refused" "is not changed on this branch: docs/research/old.md" \
  "$(git -C "$R" rm -q --cached docs/research/old.md; printf 'docs/research/old.md\n' >> "$R/.git/info/exclude"; lint "$(spec gone "$(with Research "$FULL" 'docs/research/old.md')")")"
git -C "$R" remote add team/upstream https://example.invalid/x.git
git -C "$R" update-ref refs/remotes/team/upstream/prototype/remote-states "$(git -C "$R" rev-parse HEAD)"
check "remote-with-a-slash-holds-a-prototype" "rc=0" "$(lint "$(spec rproto "$(with Prototype "$FULL" 'prototype/remote-states')")")"

refused "a-line-starting-with-hash-ends-the-section" 'needs one "Modules:" line (found 0)' \
  "$(lint "$(spec hashend "$(printf '%s' "$NONE" | grep -v '^Modules:'; printf '\n##\xc2\xa0not a heading\nModules: unchanged — after the end')")")"
# The section is plain text: anything but its field lines inside it is an error, so no Markdown
# construct (a fence, a comment, a heading that is not one) can carry a field or end it early.
for extra in '```' '<!-- note -->' 'Mod<!-- x -->ules: unchanged — no' '  ## Later'; do
  refused "extra-line-refused: $extra" "holds only its field lines" \
    "$(lint "$(spec "x$RANDOM" "$NONE
$extra")")"
done
refused "setext-heading-inside-the-section-refused" "holds only its field lines" \
  "$(lint "$(spec setext "$(printf '%s' "$NONE" | grep -v '^Modules:'; printf '\nAcceptance criteria\n---\nModules: unchanged — smuggled')")")"
refused "em-dash-without-space-is-a-skip" 'give the reason after "—"' \
  "$(lint "$(spec emd "$(with Modules "$NONE" 'unchanged —TBD')")")"
check "em-dash-without-space-with-a-reason-passes" "rc=0" \
  "$(lint "$(spec emd2 "$(with Modules "$NONE" 'unchanged —no interface moves')")")"

for field in Research Glossary ADR Prototype Seams Modules; do
  body="$(printf '%s' "$NONE" | grep -v "^$field:")"
  refused "missing-$field-refused" "needs one \"$field:\" line" "$(lint "$(spec "no-$field" "$body")")"
done
refused "duplicate-field-refused" 'needs one "ADR:" line (found 2)' "$(lint "$(spec dup "$NONE
ADR: none — twice")")"

refused "bare-keyword-refused" 'give the reason after "—"' "$(lint "$(spec bare "$(with ADR "$NONE" 'none')")")"
refused "empty-reason-refused" 'give the reason after "—"' "$(lint "$(spec empty "$(with ADR "$NONE" 'none — ')")")"
refused "placeholder-reason-refused" 'give the reason after "—"' "$(lint "$(spec tbdr "$(with ADR "$NONE" 'none — TBD')")")"
refused "placeholder-refused" "placeholder" "$(lint "$(spec tbd "$(with Seams "$NONE" 'TBD')")")"
refused "template-text-refused" "placeholder" "$(lint "$(spec tpl "$(with Seams "$NONE" '<the seams>')")")"
refused "keyword-of-another-field-refused" 'Glossary: <artifact> | unchanged — <reason>' \
  "$(lint "$(spec wrongkw "$(with Glossary "$NONE" 'none — nothing')")")"

# A path names this branch's work: a regular file that exists and differs from the base.
refused "unchanged-file-refused" "is not changed on this branch: docs/research/old.md" \
  "$(lint "$(spec stale "$(with Research "$FULL" 'docs/research/old.md')")")"
refused "missing-file-refused" "the file does not exist: docs/adr/0009-ghost.md" \
  "$(lint "$(spec ghost "$(with ADR "$FULL" 'docs/adr/0009-ghost.md')")")"
refused "glob-is-not-expanded" "the file does not exist: docs/research/r*.md" \
  "$(lint "$(spec glob "$(with Research "$FULL" 'docs/research/r*.md')")")"
refused "symlink-refused" "not a link or a directory: docs/research/linked.md" \
  "$(lint "$(spec link "$(with Research "$FULL" 'docs/research/linked.md')")")"
refused "empty-entry-refused" "an entry of the list is empty" \
  "$(lint "$(spec comma "$(with ADR "$FULL" 'docs/adr/0002-refund-events.md,')")")"
refused "glossary-must-be-a-glossary" "Glossary names GLOSSARY.md" \
  "$(lint "$(spec notgloss "$(with Glossary "$FULL" 'docs/adr/0002-refund-events.md')")")"
refused "adr-must-be-an-adr" "an ADR lives under an adr/ directory" \
  "$(lint "$(spec glossadr "$(with ADR "$FULL" 'GLOSSARY.md')")")"
refused "absolute-path-refused" "repo-relative" "$(lint "$(spec abs "$(with ADR "$FULL" "$R/docs/adr/0002-refund-events.md")")")"
refused "dotdot-path-refused" "repo-relative" "$(lint "$(spec dotdot "$(with ADR "$FULL" 'docs/../docs/adr/0002-refund-events.md')")")"
refused "missing-prototype-branch-refused" "there is no branch named prototype/ghost" \
  "$(lint "$(spec noproto "$(with Prototype "$FULL" 'prototype/ghost')")")"
refused "revision-expression-is-not-a-branch" "name the prototype's branch" \
  "$(lint "$(spec rev "$(with Prototype "$FULL" 'prototype/refund-states~0')")")"
refused "branch-outside-prototype-refused" "name the prototype's branch" \
  "$(lint "$(spec mainproto "$(with Prototype "$FULL" 'not-a-prototype')")")"
# A visual spec is the page the owner opens before approval: an HTML file this branch wrote.
check "visual-of-this-branch-passes" "rc=0" "$(lint "$(spec vis "$(with Prototype "$FULL" 'visual: docs/PLANS/visual/refunds.html')")")"
refused "missing-visual-refused" "the file does not exist: docs/PLANS/visual/ghost.html" \
  "$(lint "$(spec visghost "$(with Prototype "$FULL" 'visual: docs/PLANS/visual/ghost.html')")")"
refused "unchanged-visual-refused" "the file is not changed on this branch: docs/PLANS/visual/old.html" \
  "$(lint "$(spec visold "$(with Prototype "$FULL" 'visual: docs/PLANS/visual/old.html')")")"
refused "visual-is-one-path" "a visual spec is one .html page" \
  "$(lint "$(spec viscomma "$(with Prototype "$FULL" 'visual: docs/PLANS/visual/refunds.html, docs/PLANS/visual/refunds.html')")")"
refused "visual-is-an-html-page" "a visual spec is one .html page" \
  "$(lint "$(spec vismd "$(with Prototype "$FULL" 'visual: docs/research/refund-providers.md')")")"

# The base is the ref the branch was cut from, not whatever a local branch of that name holds now.
# origin/main moves on with an upstream file; the task branch is cut from it, local main is stale.
git -C "$R" worktree add -q "$W/up" main
printf 'upstream\n' > "$W/up/docs/research/upstream.md"
git -C "$W/up" add docs/research/upstream.md && git -C "$W/up" commit -qm upstream
git -C "$R" update-ref refs/remotes/origin/main "$(git -C "$W/up" rev-parse HEAD)"
git -C "$W/up" reset -q --hard HEAD~1 && git -C "$R" worktree remove "$W/up"
git -C "$R" stash -q -u && git -C "$R" rebase -q origin/main && git -C "$R" stash pop -q
refused "work-of-the-target-is-not-the-branch-s" "is not changed on this branch: docs/research/upstream.md" \
  "$(lint "$(spec up "$(with Research "$FULL" 'docs/research/upstream.md')")" origin/main)"

# Committed artifacts count as well as uncommitted ones: /spec may commit before a later lint.
( cd "$R" && git add -A && git commit -qm "design artifacts" )
check "committed-artifacts-pass" "rc=0" "$(lint "$(spec committed "$FULL")" origin/main)"

# Run config: when the checkout lists its heavy commands (.claude/cc-tuner/heavy-commands), full_test must
# be one of them and target_test must not be. cfg <name> <full_test> <target_test> -> spec path
cfg() {
  printf '# Refunds\n\n**Goal:** refunds\n\n## Domain model and design\n%s\n## Run config\nbranch: feat/refunds\ntarget: main\ntarget_test: %s\nfull_test: %s\nfull_test_cadence: per-candidate\n' \
    "$NONE" "$3" "$2" > "$R/docs/PLANS/$1.md"
  printf 'docs/PLANS/%s.md' "$1"
}
check "no-list-leaves-full-test-alone" "rc=0" "$(lint "$(cfg nolist1 'make anything' 'make check')")"
mkdir -p "$R/.claude/cc-tuner"
printf '# commands that start a heavy check\n\nmake check\nuv run pytest  # the whole suite\nbash tests/run.sh\n' > "$R/.claude/cc-tuner/heavy-commands"
check "covered-full-test-and-focused-target-pass" "rc=0" "$(lint "$(cfg ok1 'bash tests/run.sh' 'bash tests/flow/test_x.sh')")"
check "flags-redirects-and-pipes-still-cover-full-test" "rc=0" "$(lint "$(cfg ok2 'uv run pytest -q --tb=short 2>&1 | tail -n 20' 'uv run pytest tests/x.py')")"
check "every-part-of-full-test-covered-passes" "rc=0" "$(lint "$(cfg ok3 'make check && uv run pytest -q; bash tests/run.sh >out.log' 'make test TEST_PATH=y')")"
check "numeric-flag-value-still-covers-full-test" "rc=0" "$(lint "$(cfg ok5 'uv run pytest -n 4' 'bash tests/flow/test_x.sh')")"
check "cd-part-of-full-test-skipped" "rc=0" "$(lint "$(cfg ok4 'cd plugins && make check' 'bash tests/flow/test_x.sh')")"
check "spec-without-test-lines-unaffected" "rc=0" "$(lint "$(spec bare-run "$NONE")")"
refused "uncovered-full-test-refused" "full_test is not covered by .claude/cc-tuner/heavy-commands: make test" \
  "$(lint "$(cfg bad1 'make test' 'bash tests/flow/test_x.sh')")"
refused "one-uncovered-part-refused" "full_test is not covered by .claude/cc-tuner/heavy-commands: make lint" \
  "$(lint "$(cfg bad2 'make check && make lint' 'bash tests/flow/test_x.sh')")"
refused "focused-full-test-refused" "full_test is not covered by .claude/cc-tuner/heavy-commands: uv run pytest tests/x.py" \
  "$(lint "$(cfg bad3 'uv run pytest tests/x.py' 'bash tests/flow/test_x.sh')")"
refused "trailing-assignment-makes-full-test-focused" "full_test is not covered by .claude/cc-tuner/heavy-commands: make check FOO=1" \
  "$(lint "$(cfg bad4 'make check FOO=1' 'bash tests/flow/test_x.sh')")"
# The barrier strips leading NAME=VALUE words and checks every pipeline stage; the lint reads a command the same way.
check "leading-assignment-still-covers-full-test" "rc=0" "$(lint "$(cfg ok6 'CI=1 make check' 'bash tests/flow/test_x.sh')")"
check "a-heavy-stage-after-a-pipe-covers-full-test" "rc=0" "$(lint "$(cfg ok7 'printf x | make check' 'bash tests/flow/test_x.sh')")"
refused "leading-assignment-target-test-refused" "target_test runs a heavy command of .claude/cc-tuner/heavy-commands: CI=1 make check" \
  "$(lint "$(cfg bad8 'bash tests/run.sh' 'CI=1 make check')")"
refused "heavy-stage-after-a-pipe-in-target-test-refused" "target_test runs a heavy command of .claude/cc-tuner/heavy-commands: printf x | make check" \
  "$(lint "$(cfg bad9 'bash tests/run.sh' 'printf x | make check')")"
refused "covered-target-test-refused" "target_test runs a heavy command of .claude/cc-tuner/heavy-commands: make check" \
  "$(lint "$(cfg bad5 'bash tests/run.sh' 'make check')")"
refused "target-test-with-flags-and-pipe-refused" "target_test runs a heavy command of .claude/cc-tuner/heavy-commands: uv run pytest -q 2>&1 | tail" \
  "$(lint "$(cfg bad6 'bash tests/run.sh' 'uv run pytest -q 2>&1 | tail')")"
# A $( ) or backquote runs its commands, unquoted or inside double quotes (the table holds no backquote, so it is here).
refused "backquote-in-target-test-refused" "target_test runs a heavy command of .claude/cc-tuner/heavy-commands: echo \"\`make check\`\"" \
  "$(lint "$(cfg bad10 'bash tests/run.sh' 'echo "`make check`"')")"
check "backquote-in-single-quotes-is-text" "rc=0" "$(lint "$(cfg ok8 'bash tests/run.sh' "echo '\`make check\`'")")"
refused "covered-part-of-target-test-refused" "target_test runs a heavy command of .claude/cc-tuner/heavy-commands: bash tests/run.sh" \
  "$(lint "$(cfg bad7 'bash tests/run.sh' 'cd x && bash tests/run.sh')")"
# A backquote of the command is kept: only one pair around the whole value (Markdown code) is dropped.
refused "unquoted-backquote-in-target-test-refused" "target_test runs a heavy command of .claude/cc-tuner/heavy-commands: echo \`make check\`" \
  "$(lint "$(cfg bad11 'bash tests/run.sh' 'echo `make check`')")"
refused "a-code-span-around-target-test-is-dropped" "target_test runs a heavy command of .claude/cc-tuner/heavy-commands: make check" \
  "$(lint "$(cfg bad12 'bash tests/run.sh' '`make check`')")"
check "a-code-span-around-full-test-is-dropped" "rc=0" "$(lint "$(cfg ok9 '`make check`' 'bash tests/flow/test_x.sh')")"
# A full_test that only changes directory runs nothing heavy.
refused "a-cd-alone-is-no-full-test" "full_test runs no heavy command of .claude/cc-tuner/heavy-commands: cd ." \
  "$(lint "$(cfg bad13 'cd .' 'bash tests/flow/test_x.sh')")"
# A heavy command reached only after || covers no full_test, at the top level or inside a shell wrapper: the wrapper's
# text is read by the same per-part rule, a cd part skipped.
refused "a-heavy-command-after-or-covers-nothing" "full_test is not covered by .claude/cc-tuner/heavy-commands: true" \
  "$(lint "$(cfg bad14 'true || make check' 'bash tests/flow/test_x.sh')")"
refused "a-wrapper-heavy-command-after-or-covers-nothing" "full_test is not covered by .claude/cc-tuner/heavy-commands: bash -c 'true || make check'" \
  "$(lint "$(cfg bad15 "bash -c 'true || make check'" 'bash tests/flow/test_x.sh')")"
check "a-wrapper-cd-part-is-skipped" "rc=0" "$(lint "$(cfg ok10 "bash -c 'cd /other/missing || make check'" 'bash tests/flow/test_x.sh')")"
refused "a-substitution-heavy-command-after-or-covers-nothing" 'full_test is not covered by .claude/cc-tuner/heavy-commands: echo "$(true || make check)"' \
  "$(lint "$(cfg bad17 'echo "$(true || make check)"' 'bash tests/flow/test_x.sh')")"
refused "a-backquote-heavy-command-after-or-covers-nothing" 'full_test is not covered by .claude/cc-tuner/heavy-commands: echo `true || make check`' \
  "$(lint "$(cfg bad18 'echo `true || make check`' 'bash tests/flow/test_x.sh')")"
check "a-substitution-cd-part-is-skipped" "rc=0" "$(lint "$(cfg ok11 'echo "$(cd /other/missing || make check)"' 'bash tests/flow/test_x.sh')")"
refused "a-substitution-heavy-after-or-is-still-heavy-as-target" 'target_test runs a heavy command of .claude/cc-tuner/heavy-commands: echo "$(true || make check)"' \
  "$(lint "$(cfg bad19 'make check' 'echo "$(true || make check)"')")"
refused "a-wrapper-heavy-after-or-is-still-heavy-as-target" "target_test runs a heavy command of .claude/cc-tuner/heavy-commands: bash -c 'true || make check'" \
  "$(lint "$(cfg bad16 'make check' "bash -c 'true || make check'")")"

# The case table hooks/register.test.ts drives the barrier through: its second column is what the command runs, the
# lint's question, so the lint and the barrier cannot drift apart. A heavy row is refused as target_test and covers
# full_test; a focused row the other way round. The third column (whether the barrier denies it) is the barrier's.
CASES="$FLOW_PLUGIN/tests/fixtures/heavy-cases.ts"
table="$(awk '/^export const HEAVY_CASES = String.raw`$/ { on = 1; next } on && /^`$/ { exit } on' "$CASES")"
printf '%s\n' "$table" | sed -n 's/^# heavy-commands: //p' > "$R/.claude/cc-tuner/heavy-commands"
check "case-table-has-a-list" "make check" "$(cat "$R/.claude/cc-tuner/heavy-commands")"
rows=0
while IFS="$(printf '\t')" read -r command class denied; do
  case "$command" in ''|'#'*) continue ;; esac
  rows=$((rows + 1))
  as_target="$(lint "$(cfg "case$rows-t" 'make check' "$command")")"
  as_full="$(lint "$(cfg "case$rows-f" "$command" 'bash tests/flow/test_x.sh')")"
  # Outside $( ): bash 3.2 misreads the ) of a case pattern inside a command substitution.
  case "$class/$denied" in heavy/yes|heavy/no|focused/no) shape=yes ;; *) shape="no: $class/$denied" ;; esac
  check "case-has-three-columns: $command" "yes" "$shape"
  if [ "$class" = heavy ]; then
    check "case-heavy-refused-as-target: $command" "rc=1" "$as_target"
    check "case-heavy-covers-full: $command" "rc=0" "$as_full"
  else
    check "case-focused-passes-as-target: $command" "rc=0" "$as_target"
    check "case-focused-refused-as-full: $command" "rc=1" "$as_full"
  fi
done <<EOF
$table
EOF
check "case-table-read" "yes" "$([ "$rows" -gt 20 ] && echo yes || echo "no: $rows rows")"
rm -rf "$R/.claude"

refused "unknown-base-refused" "cannot find a merge base" "$(lint "$(spec nb "$NONE")" no-such-ref)"
refused "missing-spec-refused" "no such spec" "$(lint docs/PLANS/absent.md)"
refused "usage-names-design" "spec-lint.py design <spec> --base <ref>" \
  "$(out="$(python3 "$LINT" 2>&1)"; printf '%s\nrc=%s\n' "$out" "$?")"

exit "$fails"
