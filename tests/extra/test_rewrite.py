"""BGREWRITEAOF is a "go further" task, so check.py does not run this file.

    python -m unittest tests.extra.test_rewrite      (set KVLAB_SERVER first)
"""
from ..harness import Lesson


class Rewrite(Lesson):
    options = ("--appendonly", "yes")

    def test_the_log_shrinks_and_keeps_the_data(self):
        for _ in range(200):
            self.c("INCR", "n")
        self.c("XADD", "x", "1-1", "a", "b")
        self.assertIn("rewriting", self.c("BGREWRITEAOF"))
        self.c("INCR", "n")
        logs = list((self.folder / "appendonlydir").glob("*.incr.aof"))
        self.assertEqual(len(logs), 1)
        self.assertLess(logs[0].stat().st_size, 50)
        self.server.kill()
        c = self.client(self.start(*self.options))
        self.assertEqual(c("GET", "n"), b"201")
        self.assertEqual(c("XLEN", "x"), 1)
