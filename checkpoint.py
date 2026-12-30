"""Writes the server as it should look at the end of a chapter.

    python checkpoint.py 4             into the new folder checkpoints/04
    python check.py 4 --server "python checkpoints/04/main.py"

Compare it with your own when something does not work. It never touches
workspace/, and it does not write into a folder that already has files.
"""
import argparse

from course import LESSONS, ROOT, files_after


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("chapter", type=int, choices=range(1, len(LESSONS) + 1),
                        metavar=f"1-{len(LESSONS)}")
    chapter = parser.parse_args().chapter
    folder = ROOT / "checkpoints" / f"{chapter:02}"
    if folder.exists() and any(folder.iterdir()):
        raise SystemExit(f"{folder} already has files. Move or delete it first.")
    folder.mkdir(parents=True, exist_ok=True)
    for name, text in files_after(chapter).items():
        (folder / name).write_text(text, encoding="utf-8", newline="\n")
    print(f"Wrote chapter {chapter} to {folder}")


if __name__ == "__main__":
    main()
