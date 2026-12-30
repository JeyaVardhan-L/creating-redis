"""Reads the code out of lessons/ and puts it together, the way a reader does.

A code block in a lesson says where it goes on its first line:

    python new store.py              a new file (or a whole new version of one)
    python imports server.py         lines for the top of a file
    python add values.py             goes at the end of a file
    python inside server.py Server   new methods at the end of a class
    python extend server.py Server.load      new lines at the end of a function
    python replace server.py Server.dispatch   takes the place of a function
    python try                       an experiment, not part of the server
"""
import ast
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LESSONS = sorted((ROOT / "lessons").glob("*.md"))


def blocks(path):
    """Yields (instruction words, code) for each Python block of a lesson."""
    text = path.read_text(encoding="utf-8")
    for info, code in re.findall(r"^```python ?(.*?)\n(.*?)^```", text, re.S | re.M):
        yield info.split(), code


def find(code, dotted):
    """The syntax tree node of `name` or `Class.name`."""
    nodes = ast.parse(code).body
    for name in dotted.split("."):
        node = next((n for n in nodes if getattr(n, "name", None) == name), None)
        if node is None:
            raise LookupError(f"there is no {dotted}")
        nodes = getattr(node, "body", [])
    return node


def apply(files, words, code):
    """Carry out one instruction on `files`, a dictionary from name to text."""
    action, name, *rest = words
    if action == "new":
        files[name] = code
        return
    lines = files[name].splitlines(keepends=True)
    if action == "add":
        lines += ["\n\n", code]
    elif action == "imports":
        nodes = ast.parse(files[name]).body
        last = [n for n in nodes if isinstance(n, (ast.Import, ast.ImportFrom))][-1]
        lines.insert(last.end_lineno, code)
    elif action in ("inside", "extend"):
        end = find(files[name], rest[0]).end_lineno
        lines.insert(end, ("\n" if action == "inside" else "") + code)
    elif action == "replace":
        node = find(files[name], rest[0])
        first = min([node.lineno] + [d.lineno for d in node.decorator_list])
        lines[first - 1:node.end_lineno] = [code]
    else:
        raise ValueError(f"unknown instruction {action}")
    files[name] = "".join(lines)
    ast.parse(files[name])


def walk(last=len(LESSONS)):
    """Yields (lesson, words, code, files) after each block, up to a lesson."""
    files = {}
    for number, path in enumerate(LESSONS[:last], 1):
        for words, code in blocks(path):
            if words and words[0] != "try":
                try:
                    apply(files, words, code)
                except (LookupError, SyntaxError, ValueError) as error:
                    raise SystemExit(f"{path.name}, {' '.join(words)}: {error}")
            yield number, words, code, files


def files_after(last):
    files = {}
    for _, _, _, files in walk(last):
        pass
    return files
