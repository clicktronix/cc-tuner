// The one table of how a command is classified against a heavy-command list, read by both runtimes that classify:
// hooks/register.test.ts drives the barrier (register.ts steps() and barriers.ts) through it, and
// tests/flow/test_spec_lint.sh drives scripts/spec-lint.py through it, so the two cannot drift apart without a red test.
// Lines of the table: `# heavy-commands: <entry>` is a line of the list, any other `#` line a comment, and every other
// line `<command><TAB><heavy|focused>`. A heavy row has a heavy command in every part of its && / || / ; chain that is
// not a cd, so the lint must accept it as full_test and refuse it as target_test; a focused row the other way round.
// The table is the text between the backquotes and holds no backquote.
export const HEAVY_CASES = String.raw`
# heavy-commands: make check
# heavy-commands: uv run pytest
make check	heavy
make check -j4 --keep-going	heavy
uv run pytest -q	heavy
uv run pytest -n 4	heavy
CI=1 make check	heavy
env CI=1 make check	heavy
timeout 60 make check	heavy
command make check	heavy
bash -c 'make check'	heavy
sh -c "uv run pytest -q"	heavy
(make check)	heavy
cd . | make check	heavy
cd x && make check	heavy
cd /other/missing || make check	heavy
printf x | make check	heavy
make check > 'reports/a|b.log'	heavy
make check 2>&1 | tail -n 20	heavy
make check &> all.log	heavy
make check TEST_PATH=y	focused
make check FOO=1	focused
uv run pytest tests/x.py	focused
uv run pytest tests/x.py::test_a -q	focused
make check-docs	focused
make	focused
uv run	focused
echo make check	focused
echo 'make check'	focused
bash -c 'echo make check'	focused
bash scripts/heavy.sh --weight 1 -- make check	focused
bash tests/flow/test_x.sh	focused
cd x && bash tests/flow/test_x.sh	focused
git status	focused
`
