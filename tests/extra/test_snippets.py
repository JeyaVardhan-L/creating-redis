"""Runs every Python snippet printed in the lessons, so none of them can rot.

Blocks marked `python no-run` are fragments and are skipped.
"""
import re
import unittest
from pathlib import Path

LESSONS = Path(__file__).resolve().parents[2] / "lessons"


class Snippets(unittest.TestCase):
    def test_every_snippet_runs(self):
        for path in sorted(LESSONS.glob("*.md")):
            blocks = re.findall(r"^```python\n(.*?)^```", path.read_text(encoding="utf-8"),
                                re.S | re.M)
            space = {"__name__": path.stem}
            for number, code in enumerate(blocks, 1):
                with self.subTest(lesson=path.stem, snippet=number):
                    exec(compile(code, f"{path.name} snippet {number}", "exec"), space)
