// The one table of how a command is classified against a heavy-command list, read by both runtimes that classify:
// tests/flow/test_spec_lint.sh drives scripts/spec-lint.py through the second column and hooks/register.test.ts drives the
// barrier (register.ts steps() and barriers.ts) through the third, so the two cannot drift apart without a red test.
// Lines of the table: `# heavy-commands: <entry>` is a line of the list, any other `#` line a comment, and every other
// line `<command><TAB><heavy|focused><TAB><yes|no>`.
// The second column is what the command runs, spec-lint's question: a heavy row runs a heavy command in every part of its
// && / || / ; chain that is not a cd (in a pipeline stage, a $( ) or a bash -c text, heavy.sh's slot included), so the lint
// accepts it as full_test and refuses it as target_test; a focused row the other way round.
// The third is whether the run's barrier denies it: a heavy command heavy.sh does not start. A denied row is a heavy row.
// The table is the text between the backquotes and holds no backquote.
export const HEAVY_CASES = String.raw`
# heavy-commands: make check
# heavy-commands: uv run pytest
make check	heavy	yes
make check -j4 --keep-going	heavy	yes
uv run pytest -q	heavy	yes
uv run pytest -n 4	heavy	yes
CI=1 make check	heavy	yes
env CI=1 make check	heavy	yes
timeout 60 make check	heavy	yes
command make check	heavy	yes
bash -c 'make check'	heavy	yes
sh -c "uv run pytest -q"	heavy	yes
(make check)	heavy	yes
cd . | make check	heavy	yes
cd x && make check	heavy	yes
cd /other/missing || make check	heavy	yes
printf x | make check	heavy	yes
make check > 'reports/a|b.log'	heavy	yes
make check 2>&1 | tail -n 20	heavy	yes
make check &> all.log	heavy	yes
printf '%s\n' "$(make check)"	heavy	yes
echo "$(cd x && uv run pytest -q)"	heavy	yes
make check TEST_PATH=y	focused	no
make check FOO=1	focused	no
uv run pytest tests/x.py	focused	no
uv run pytest tests/x.py::test_a -q	focused	no
make check-docs	focused	no
make	focused	no
uv run	focused	no
echo make check	focused	no
echo 'make check'	focused	no
echo '$(make check)'	focused	no
printf '%s\n' "$(git status)"	focused	no
bash -c 'echo make check'	focused	no
bash scripts/heavy.sh --weight 1 -- make check	heavy	no
heavy.sh --label x -- bash -c 'uv run pytest -q'	heavy	no
bash tests/flow/test_x.sh	focused	no
cd x && bash tests/flow/test_x.sh	focused	no
git status	focused	no
`
