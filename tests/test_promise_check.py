from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from subprocess import CompletedProcess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


source = Path(__file__).resolve().parents[1] / "scripts" / "ops" / "promise-check.py"
spec = spec_from_file_location("promise_check", source)
checker = module_from_spec(spec)
spec.loader.exec_module(checker)


class PromiseCheckTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name)
        self.inventory = self.repo / "claims.tsv"
        self.out = self.repo / "verdict.tsv"
        self.inventory.write_text("FEATURE\t2\tsecond claim\tshared screen\nPRICE\t1\tfirst claim\tshared screen\n")
        (self.repo / "app.md").write_text("first line\nsecond line\n")

    def test_shared_evidence_and_original_verdict_format(self):
        def respondent(prompt, repo):
            self.assertEqual(repo, self.repo.resolve())
            self.assertEqual(prompt.count("shared screen"), 1)
            self.assertLess(prompt.index("first claim"), prompt.index("second claim"))
            return CompletedProcess([], 0, "1\tBUILT\tapp.md:1\tMatches.\n2\tPARTLY\tapp.md:2\tLimited.", "")

        self.assertEqual(checker.check("App", self.repo, self.inventory, self.out, runner=respondent), 0)
        self.assertIn("BUILT\tfirst claim\tapp.md:1\tMatches.", self.out.read_text())
        self.assertIn("PARTLY\tsecond claim\tapp.md:2\tLimited.", self.out.read_text())
        self.assertEqual(checker.check("App", self.repo, self.inventory, self.out, runner=lambda *_: self.fail("batch was repeated")), 0)

    def test_duplicate_id_or_unread_citation_leaves_batch_pending(self):
        for reply in (
            "1\tBUILT\tapp.md:1\tMatches.\n1\tPARTLY\tapp.md:2\tLimited.",
            "1\tBUILT\tapp.md:3\tMatches.\n2\tPARTLY\tapp.md:2\tLimited.",
            "1\tBUILT\t../app.md:1\tMatches.\n2\tPARTLY\tapp.md:2\tLimited.",
        ):
            result = checker.check("App", self.repo, self.inventory, self.out, runner=lambda *_: CompletedProcess([], 0, reply, ""))
            self.assertEqual(result, 1)
        journal = self.out.read_text()
        self.assertEqual(journal.count("## NOT-CHECKED"), 3)
        self.assertNotIn("## batch ", journal)

    def test_legacy_complete_batch_resumes_and_an_empty_inventory_fails(self):
        self.out.write_text("## batch 1/1 (2 promises)\n"
                            "BUILT\tfirst claim\tapp.md:1\tMatches.\n"
                            "CANT TELL\tsecond claim\toutside repo\tNeed store evidence.\n")
        self.assertEqual(checker.check("App", self.repo, self.inventory, self.out, runner=lambda *_: self.fail("batch was repeated")), 0)
        self.inventory.write_text("")
        self.assertEqual(checker.check("App", self.repo, self.inventory, self.out, runner=lambda *_: self.fail("empty input was judged")), 1)

    def test_portfolio_uses_all_five_isolated_snapshots(self):
        audit = self.repo / "audit"
        audit.mkdir()
        for _, repo, short in checker.APPS:
            (self.repo / repo).mkdir()
            (audit / f"distinct-{short}.tsv").touch()
        seen = []

        def git(args, **_):
            if args[3:5] == ["worktree", "add"]:
                self.assertIn("--detach", args)
                Path(args[-2]).mkdir()
            elif args[3:5] == ["worktree", "remove"]:
                Path(args[-1]).rmdir()
            return CompletedProcess(args, 0)

        def check(app, snapshot, source, output):
            self.assertTrue(snapshot.is_dir())
            self.assertEqual(snapshot.name, "snapshot")
            self.assertEqual(output.name, source.name.replace("distinct-", "verdict-"))
            seen.append(app)
            return 0

        with patch.object(checker.subprocess, "run", side_effect=git), patch.object(checker, "check", side_effect=check):
            self.assertEqual(checker.portfolio(audit, self.repo), 0)
        self.assertEqual(seen, [app for app, _, _ in checker.APPS])
