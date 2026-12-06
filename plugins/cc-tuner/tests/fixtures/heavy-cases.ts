// The case table hooks/register.test.ts drives the run's heavy-command barrier (register.ts steps() and barriers.ts) through.
// Lines of the table: `# heavy-commands: <entry>` is a line of the list, any other `#` line a comment, and every other
// line `<command><TAB><yes|no>`, whether the barrier denies it: a heavy command heavy.sh does not start.
// The table is the text between the backquotes and holds no backquote.
export const HEAVY_CASES = String.raw`
# heavy-commands: make check
# heavy-commands: uv run pytest
make check	yes
make check -j4 --keep-going	yes
uv run pytest -q	yes
uv run pytest -n 4	yes
CI=1 make check	yes
env CI=1 make check	yes
timeout 60 make check	yes
command make check	yes
bash -c 'make check'	yes
sh -c "uv run pytest -q"	yes
(make check)	yes
cd . | make check	yes
cd x && make check	yes
cd /other/missing || make check	yes
printf x | make check	yes
make check > 'reports/a|b.log'	yes
make check 2>&1 | tail -n 20	yes
make check &> all.log	yes
printf '%s\n' "$(make check)"	yes
echo "$(cd x && uv run pytest -q)"	yes
make check TEST_PATH=y	no
make check FOO=1	no
uv run pytest tests/x.py	no
uv run pytest tests/x.py::test_a -q	no
make check-docs	no
make	no
uv run	no
echo make check	no
echo 'make check'	no
echo '$(make check)'	no
printf '%s\n' "$(git status)"	no
bash -c 'echo make check'	no
bash scripts/heavy.sh --weight 1 -- make check	no
heavy.sh --label x -- bash -c 'uv run pytest -q'	no
bash tests/flow/test_x.sh	no
cd x && bash tests/flow/test_x.sh	no
git status	no
`
