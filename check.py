"""Check a server against the lessons.

    python check.py 3                 lessons 1 to 3, using workspace/main.py
    python check.py 3 --only          lesson 3 alone
    python check.py --reference       every lesson, using the finished server
    python check.py 2 --server "node workspace/main.js"
"""
import argparse
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def main():
    files = sorted((ROOT / "tests").glob("test_*.py"))
    p = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("lesson", nargs="?", type=int, default=len(files),
                   choices=range(1, len(files) + 1), metavar=f"1-{len(files)}")
    p.add_argument("--only", action="store_true", help="skip the earlier lessons")
    p.add_argument("--reference", action="store_true", help="check the finished server")
    p.add_argument("--server", default="python workspace/main.py",
                   help="command that starts your server")
    p.add_argument("--all-failures", action="store_true",
                   help="keep going after the first failure in a lesson")
    p.add_argument("--jobs", type=int, default=min(4, max(1, (os.cpu_count() or 2) // 2)),
                   help="lessons to check at the same time")
    options = p.parse_args()
    server = "python -m reference" if options.reference else options.server
    environment = os.environ | {"KVLAB_SERVER": server}

    def run(path):
        command = [sys.executable, "-m", "unittest", f"tests.{path.stem}"]
        if not options.all_failures:
            command.append("--failfast")
        return subprocess.run(command, cwd=ROOT, env=environment, text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

    chosen = files[options.lesson - 1 if options.only else 0:options.lesson]
    with ThreadPoolExecutor(options.jobs) as pool:
        results = pool.map(run, chosen)
        for path, result in zip(chosen, results):
            title = path.stem[5:].replace("_", " ")
            if result.returncode == 0:
                print(f"pass  {title}", flush=True)
                continue
            print(f"FAIL  {title}\n\n{result.stdout}")
            print(f"Start with this one. The notes are in lessons/{path.stem[5:]}.md")
            pool.shutdown(cancel_futures=True)
            return 1
    print("\nAll passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
