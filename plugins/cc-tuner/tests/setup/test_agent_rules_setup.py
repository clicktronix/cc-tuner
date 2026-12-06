"""Filesystem behaviour of the rule-loading installer, without an LLM or network."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(sys.argv.pop(1)).resolve()


class SetupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name) / "repo with spaces"
        self.repo.mkdir()
        subprocess.run(["git", "init", "-q", str(self.repo)], check=True)
        self.target = self.repo / "AGENTS.md"

    def run_setup(self, mode="install", where=None, code=0):
        p = subprocess.run(
            [sys.executable, str(SCRIPT), mode, "--repo", str(where or self.repo)],
            capture_output=True,
            text=True,
        )
        self.assertEqual(p.returncode, code, p.stdout + p.stderr)
        return p.stdout

    def test_claude_file_asks_to_confirm_the_bridge(self):
        claude = self.repo / ".claude/CLAUDE.md"
        claude.parent.mkdir()
        claude.write_text("# Claude rules\n")
        out = self.run_setup()
        self.assertIn("Claude Code loads the block from AGENTS.md only through", out)
        self.assertIn("(.claude/CLAUDE.md)", out)
        self.assertEqual(self.run_setup("check").splitlines()[-1].split()[0], "OK")

    def test_agents_md_alone_needs_no_bridge(self):
        self.assertNotIn("NOTE", self.run_setup())

    def test_unreadable_claude_file_does_not_block_install(self):
        claude = self.repo / "CLAUDE.md"
        claude.write_text("x")
        claude.chmod(0)
        self.addCleanup(claude.chmod, 0o644)
        self.assertIn("NOTE", self.run_setup())

    def test_override_is_noted(self):
        (self.repo / "AGENTS.override.md").write_text("# Override\n")
        self.assertIn("from AGENTS.override.md only through", self.run_setup())

    def test_check_does_not_create_file(self):
        self.run_setup("check", code=1)
        self.assertFalse(self.target.exists())
        self.assertEqual(sorted(p.name for p in self.repo.iterdir()), [".git"])

    def test_install_preserves_prose_bytes_rules_and_old_skill(self):
        old = b"# Owner\r\n\r\nKeep this rule.\r\n"
        self.target.write_bytes(old)
        self.target.chmod(0o640)
        rule = self.repo / ".claude/rules/custom.md"
        rule.parent.mkdir(parents=True)
        rule.write_text("Custom rule")
        skill = self.repo / ".agents/skills/legacy/SKILL.md"
        skill.parent.mkdir(parents=True)
        skill.write_text("Legacy skill")
        self.run_setup()
        self.assertTrue(self.target.read_bytes().endswith(old))
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o640)
        self.assertEqual(rule.read_text(), "Custom rule")
        self.assertEqual(skill.read_text(), "Legacy skill")
        self.assertFalse((self.repo / "CLAUDE.md").exists())

    def test_large_file_starts_with_loading_instruction(self):
        original = "# Project\n" + "Existing instruction.\n" * 1800
        self.target.write_text(original)
        self.run_setup()
        result = self.target.read_text()
        self.assertTrue(result.startswith("<!-- agent-rules:begin -->"))
        self.assertTrue(result.endswith(original))

    def test_check_separates_a_late_block_from_a_missing_one(self):
        self.run_setup()
        block = self.target.read_text()
        prose = "# Owner\n\nKeep this instruction.\n"
        self.target.write_text(prose + block)
        late = self.run_setup("check", code=1)
        self.assertIn("PRESENT BUT NOT FIRST", late)
        self.assertNotIn("MISSING", late)
        self.assertEqual(self.target.read_text(), prose + block)
        self.target.write_text(prose)
        self.assertIn("MISSING", self.run_setup("check", code=1))

    def test_moved_block_lands_exactly_where_a_fresh_install_puts_it(self):
        self.run_setup()
        block = self.target.read_text()
        prose = "# Owner\n\nKeep this instruction.\n"
        self.target.write_text(prose)
        self.run_setup()
        fresh = self.target.read_text()
        self.target.write_text(prose + block)
        self.assertIn("MOVED", self.run_setup())
        self.assertEqual(self.target.read_text(), fresh)

    def test_non_repo_names_the_cause(self):
        outside = Path(self.tmp.name)
        self.assertIn(
            "Git repository",
            self.run_setup("check", where=outside, code=2),
        )
        self.assertIn(
            "directory does not exist",
            self.run_setup("check", where=outside / "absent", code=2),
        )

    def test_existing_late_block_moves_before_large_prose(self):
        self.run_setup()
        block = self.target.read_text()
        original = "# Owner\n" + "Keep this instruction.\n" * 1800
        self.target.write_text(original + block)
        output = self.run_setup()
        self.assertIn("32 KiB", output)
        self.assertTrue(self.target.read_text().startswith(block))
        self.assertIn(original, self.target.read_text())
        self.assertEqual(self.target.read_text().count("<!-- agent-rules:begin -->"), 1)

    def test_check_reports_late_block_without_writing(self):
        self.run_setup()
        block = self.target.read_bytes()
        original = b"# Owner\n\nKeep this instruction.\n" + block
        self.target.write_bytes(original)
        before = self.target.stat().st_mtime_ns
        output = self.run_setup("check", code=1)
        self.assertIn("PRESENT BUT NOT FIRST", output)
        self.assertNotIn("MISSING", output)
        self.assertEqual(self.target.read_bytes(), original)
        self.assertEqual(self.target.stat().st_mtime_ns, before)

    def test_repeated_install_and_check_do_not_write(self):
        self.run_setup()
        original = self.target.read_bytes()
        before = self.target.stat().st_mtime_ns
        self.run_setup()
        self.run_setup("check")
        self.assertEqual(self.target.read_bytes(), original)
        self.assertEqual(self.target.stat().st_mtime_ns, before)

    def test_override_is_effective_target(self):
        self.target.write_text("Root stays intact")
        override = self.repo / "AGENTS.override.md"
        override.write_text("Override")
        self.run_setup()
        self.assertEqual(self.target.read_text(), "Root stays intact")
        self.assertTrue(override.read_text().endswith("Override"))
        self.assertIn("agent-rules:begin", override.read_text())

    def test_empty_override_does_not_hide_existing_agents(self):
        override = self.repo / "AGENTS.override.md"
        override.touch()
        original = "# Project\nKeep the owner's instructions.\n"
        self.target.write_text(original)
        self.run_setup()
        self.assertEqual(override.read_bytes(), b"")
        self.assertTrue(self.target.read_text().endswith(original))
        self.assertIn("agent-rules:begin", self.target.read_text())
        self.assertIn(str(self.target), self.run_setup("check"))

    OLD_BLOCK = "<!-- agent-rules:begin -->\nAn earlier release's wording.\n<!-- agent-rules:end -->\n"

    def test_outdated_block_is_reported_then_replaced_in_place(self):
        # The block between the markers is managed, so one that differs from the bundled text is an
        # older release's. It used to be "review it manually", exit 2, from check and install alike:
        # the first change to the instruction would have stranded every repository that had it.
        tail = "\n# Owner\n\nKeep this rule.\n"
        self.target.write_text(self.OLD_BLOCK + tail)
        before = self.target.read_bytes()
        out = self.run_setup("check", code=1)
        self.assertEqual(out.strip().splitlines()[-1].split()[0], "OUTDATED")
        self.assertIn("-An earlier release's wording.", out)
        self.assertIn("+## Repository rule loading", out)
        self.assertEqual(self.target.read_bytes(), before)
        out = self.run_setup()
        self.assertEqual(out.strip().splitlines()[-1].split()[0], "UPDATED")
        result = self.target.read_text()
        self.assertTrue(result.startswith("<!-- agent-rules:begin -->\n## Repository rule loading"))
        self.assertNotIn("An earlier release's wording.", result)
        self.assertTrue(result.endswith("<!-- agent-rules:end -->\n" + tail))
        self.assertEqual(result.count("<!-- agent-rules:begin -->"), 1)
        self.assertIn("OK ", self.run_setup("check"))

    def test_outdated_late_block_is_replaced_and_moved_to_the_top(self):
        self.target.write_text("# Owner\n\nKeep this rule.\n\n" + self.OLD_BLOCK + "After.\n")
        out = self.run_setup("check", code=1)
        self.assertEqual(out.strip().splitlines()[-1].split()[0], "OUTDATED")
        out = self.run_setup()
        self.assertEqual(out.strip().splitlines()[-1].split()[0], "UPDATED")
        result = self.target.read_text()
        self.assertTrue(result.startswith("<!-- agent-rules:begin -->\n## Repository rule loading"))
        self.assertTrue(result.endswith("# Owner\n\nKeep this rule.\n\nAfter.\n"))
        self.assertIn("OK ", self.run_setup("check"))

    def test_several_blocks_are_still_nobodys_to_rewrite(self):
        self.target.write_text(self.OLD_BLOCK + "\n" + self.OLD_BLOCK)
        before = self.target.read_bytes()
        for mode in ("check", "install"):
            out = self.run_setup(mode, code=2)
            self.assertIn("ambiguous agent-rules markers", out)
        self.assertEqual(self.target.read_bytes(), before)

    def test_malformed_markers_are_not_overwritten(self):
        for text in (
            "<!-- agent-rules:begin -->",
            "<!-- agent-rules:end -->",
            "<!-- agent-rules:end -->\n<!-- agent-rules:begin -->",
            "<!-- agent-rules:begin -->\n<!-- agent-rules:begin -->\n<!-- agent-rules:end -->",
        ):
            with self.subTest(text=text):
                self.target.write_text(text)
                self.run_setup(code=2)
                self.assertEqual(self.target.read_text(), text)

    def test_symlink_is_not_followed_for_writes(self):
        external = Path(self.tmp.name) / "owner.md"
        external.write_text("Owner")
        self.target.symlink_to(external)
        self.run_setup(code=2)
        self.assertEqual(external.read_text(), "Owner")
        self.assertTrue(self.target.is_symlink())

    def test_dangling_override_is_not_bypassed(self):
        (self.repo / "AGENTS.override.md").symlink_to("missing.md")
        self.run_setup(code=2)
        self.assertFalse(self.target.exists())

    def test_nested_directory_uses_git_root(self):
        nested = self.repo / "src/worker"
        nested.mkdir(parents=True)
        self.run_setup(where=nested)
        self.assertTrue(self.target.exists())
        self.assertFalse((nested / "AGENTS.md").exists())

    def test_non_repo_has_no_writes(self):
        output = self.run_setup(where=Path(self.tmp.name), code=2)
        self.assertIn("Git repository", output)
        self.assertIn("--repo", output)
        self.assertFalse((Path(self.tmp.name) / "AGENTS.md").exists())

    def test_missing_repository_path_is_actionable(self):
        missing = Path(self.tmp.name) / "missing"
        output = self.run_setup(where=missing, code=2)
        self.assertIn("directory does not exist", output)
        self.assertIn("--repo", output)
        self.assertFalse(missing.exists())

    def test_invalid_utf8_is_reported_without_writes(self):
        original = b"# Owner\n\xff"
        self.target.write_bytes(original)
        output = self.run_setup(code=2)
        self.assertIn("not UTF-8", output)
        self.assertIn(str(self.target), output)
        self.assertEqual(self.target.read_bytes(), original)

    def test_directory_instruction_path_is_reported_without_writes(self):
        self.target.mkdir()
        sentinel = self.target / "owner.txt"
        sentinel.write_text("Keep")
        output = self.run_setup(code=2)
        self.assertIn("not a regular file", output)
        self.assertIn(str(self.target), output)
        self.assertEqual(sentinel.read_text(), "Keep")
        self.assertEqual(
            sorted(p.name for p in self.repo.iterdir()), [".git", "AGENTS.md"]
        )

    def test_worktree_changes_only_worktree(self):
        subprocess.run(
            [
                "git",
                "-C",
                str(self.repo),
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "core.hooksPath=/dev/null",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                "fixture",
            ],
            check=True,
        )
        worktree = Path(self.tmp.name) / "worktree"
        subprocess.run(
            [
                "git",
                "-C",
                str(self.repo),
                "worktree",
                "add",
                "-q",
                "-b",
                "test",
                str(worktree),
            ],
            check=True,
        )
        self.run_setup(where=worktree)
        self.assertTrue((worktree / "AGENTS.md").exists())
        self.assertFalse(self.target.exists())


if __name__ == "__main__":
    unittest.main()
