"""Follows the lessons like a reader: puts the code together chapter by chapter,
runs every experiment at the point where it is printed, and lets the checker
loose on the result of each chapter.

    python -m unittest tests.extra.test_walkthrough
"""
import os
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from course import LESSONS, ROOT, blocks, files_after, walk

WIDEST = 79          # wider code would be cut off in the page's column


def write(folder, files):
    folder.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        (folder / name).write_text(text, encoding="utf-8")
    return folder


def run(command, **options):
    return subprocess.run([sys.executable, *command], text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, **options)


class Walkthrough(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix="kvlab-walk-")
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def test_code_fits_the_page(self):
        for path in LESSONS:
            for words, code in blocks(path):
                self.assertTrue(words, f"{path.name}: a code block does not say where it goes")
                for line in code.splitlines():
                    self.assertLessEqual(len(line), WIDEST, f"{path.name}: {line}")

    def test_every_experiment_works_where_it_is_printed(self):
        jobs = []
        for number, words, code, files in walk():
            if words == ["try"]:
                folder = write(self.folder / f"try{len(jobs)}", files)
                (folder / "try.py").write_text(code, encoding="utf-8")
                jobs.append((number, folder))
        self.assertTrue(jobs)
        with ThreadPoolExecutor(4) as pool:
            for (number, _), done in zip(jobs, pool.map(
                    lambda job: run(["try.py"], cwd=job[1]), jobs)):
                with self.subTest(chapter=number):
                    self.assertEqual((done.returncode, done.stdout), (0, ""))

    def test_the_server_works_after_every_chapter(self):
        """Chapter N's code against chapter N's tests, then the end result against all."""
        last = len(LESSONS)
        jobs = [(n, n) for n in range(1, last + 1)] + [(last, n) for n in range(1, last)]

        def check(job):
            code, tests = job
            main = self.folder / f"{code:02}" / "main.py"
            name = f"tests.{sorted((ROOT / 'tests').glob('test_*.py'))[tests - 1].stem}"
            return run(["-m", "unittest", name], cwd=ROOT,
                       env=os.environ | {"KVLAB_SERVER": f"python {main.as_posix()}"})

        for number in range(1, last + 1):
            write(self.folder / f"{number:02}", files_after(number))
        with ThreadPoolExecutor(max(2, (os.cpu_count() or 2) // 2)) as pool:
            for (code, tests), done in zip(jobs, pool.map(check, jobs)):
                with self.subTest(code_of_chapter=code, tests_of_chapter=tests):
                    self.assertEqual(done.returncode, 0, done.stdout)
