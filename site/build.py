"""Turns lessons/ and guide/ into the website in docs/.

    python site/build.py            write docs/
    python site/build.py --check    fail if docs/ is out of date

It understands only the Markdown these files use, and needs no packages.
"""
import html
import io
import keyword
import re
import sys
import tokenize
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import course  # noqa: E402  (it lives in the folder above)

SITE, OUT = ROOT / "site", ROOT / "docs"
REPO = "https://github.com/JeyaVardhan-L/creating-redis"
URL = "https://jeyavardhan-l.github.io/creating-redis/"
FONTS = ("https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600"
         "&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,500;0,8..60,600;1,8..60,400"
         "&display=swap")

BEFORE = ["start", "story"]                                   # guide pages before chapter 1
AFTER = ["design", "test", "commands", "troubleshooting", "glossary"]


def page_name(path):
    return re.sub(r"^\d+_", "", path.stem).replace("_", "-") + ".html"


# --- Markdown -----------------------------------------------------------------

def link_target(target, source):
    if re.match(r"https?:|#", target):
        return target
    path, _, anchor = target.partition("#")
    full = (source.parent / path).resolve()
    if not full.exists():
        raise SystemExit(f"{source.name}: broken link {target}")
    if full.suffix == ".md" and full.parent.name in ("lessons", "guide"):
        return page_name(full) + (f"#{anchor}" if anchor else "")
    kind = "tree" if full.is_dir() else "blob"
    return f"{REPO}/{kind}/main/{full.relative_to(ROOT).as_posix()}"


def inline(text, source):
    # Set code spans aside first, so nothing below can change what is inside them.
    spans = []

    def keep(match):
        spans.append(f"<code>{html.escape(match[1], quote=False)}</code>")
        return f"\0{len(spans) - 1}\0"

    text = html.escape(re.sub(r"`([^`]+)`", keep, text), quote=False)
    text = re.sub(r"(?<=\w)'(?=\w)|(?<=s)'(?=\s)", "’", text)
    text = re.sub(r'"([^"]*)"', r"“\1”", text)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"\*(\w[^*]*)\*", r"<em>\1</em>", text)
    text = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)",
                  lambda m: f'<a href="{html.escape(link_target(m[2], source))}">{m[1]}</a>', text)
    return re.sub(r"\0(\d+)\0", lambda m: spans[int(m[1])], text)


def highlight(code):
    """Colour comments, strings and keywords of Python code."""
    lines, out, at = code.splitlines(keepends=True), [], (1, 0)

    def text_to(end):
        nonlocal at
        (row, col), (last, stop) = at, end
        while row < last:
            out.append(html.escape(lines[row - 1][col:], quote=False))
            row, col = row + 1, 0
        if row <= len(lines):
            out.append(html.escape(lines[row - 1][col:stop], quote=False))
        at = end

    names = {tokenize.COMMENT: "c", tokenize.STRING: "s", tokenize.FSTRING_START: "s",
             tokenize.FSTRING_MIDDLE: "s", tokenize.FSTRING_END: "s"}
    for token in tokenize.generate_tokens(io.StringIO(code).readline):
        css = names.get(token.type)
        if token.type == tokenize.NAME and keyword.iskeyword(token.string):
            css = "k"
        if css:
            text_to(token.start)
            out.append(f'<span class="tk-{css}">')
            text_to(token.end)
            out.append("</span>")
    text_to((len(lines) + 1, 0))
    return "".join(out)


def context(words, before):
    """The lines around a fragment, so that its place and indentation are clear."""
    action, name, *rest = [*words, ""] if words == ["try"] else words
    if action not in ("inside", "extend"):
        return ""
    lines, out, dotted = before[name].splitlines(), [], ""
    for depth, part in enumerate(rest[0].split(".")):
        dotted = f"{dotted}.{part}" if dotted else part
        out.append(lines[course.find(before[name], dotted).lineno - 1])
        out.append("    " * (depth + 1) + "...")
        if depth < rest[0].count("."):
            out.pop()
    return "\n".join(out) + "\n"


def python_block(words, code, before):
    """`before` holds the files as they are when the reader gets here."""
    action, *rest = words
    target = html.escape(rest[-1]) if rest else ""
    name, todo = rest[0] if rest else "try.py", {
        "new": "Replace the whole file" if rest and rest[0] in {"main.py"} | set(before) else "New file",
        "imports": "Add to the imports", "add": "Add to the end",
        "inside": f"Add to the class {target}", "extend": f"Add to the function {target}",
        "replace": f"Replace {target}", "try": "Try it"}[action]
    around = html.escape(context(words, before), quote=False)
    lead = f'<span class="ctx">{around}</span>' if around else ""
    return (f'<div class="excerpt"><header><span><b>{name}</b> <span class="do">{todo}</span></span>'
            '<button class="copy" type="button" hidden>Copy</button></header>'
            f'<pre tabindex="0" role="region" aria-label="{name}: {todo}">{lead}'
            f"<code data-code>{highlight(code)}</code></pre></div>")


def plain_block(code):
    return (f'<div class="excerpt is-plain"><pre tabindex="0" role="region" aria-label="Terminal">'
            f"<code data-code>{html.escape(code, quote=False)}</code></pre></div>")


def cells(line):
    parts = re.split(r"(?<!\\)\|", line.strip().removeprefix("|").removesuffix("|"))
    return [p.strip().replace("\\|", "|") for p in parts]


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", re.sub(r"[`*]", "", text).lower()).strip("-")


def figure(line, source):
    """[Figure: Title](https://.../page.html#name) What to do with it."""
    title, name, caption = re.fullmatch(r"\[Figure: (.+?)\]\(\S+#(\w+)\) (.*)", line).groups()
    return (f'<figure class="fig" id="{name}"><span class="fig-label">FIG_NUMBER</span>'
            f'<div class="fig-body" data-fig="{name}"><noscript>This figure needs JavaScript.</noscript></div>'
            f"<figcaption><b>{inline(title, source)}</b> {inline(caption, source)}</figcaption></figure>")


def render(source, states=None):
    """Returns (title, first paragraph, html, [(id, heading)]).

    `states` yields the reader's files as they are before each code block.
    """
    lines = source.read_text(encoding="utf-8").splitlines()
    out, toc, i, title, summary = [], [], 0, "", ""

    def gather(stop):
        nonlocal i
        taken = []
        while i < len(lines) and lines[i].strip() and not re.match(stop, lines[i]):
            taken.append(lines[i].strip())
            i += 1
        return " ".join(taken)

    block = r"```|#|\||- |\d+\. |<details>|</details>"
    while i < len(lines):
        line = lines[i]
        if not line.strip():
            i += 1
        elif line.startswith("```"):
            end = lines.index("```", i + 1)
            code, info = "\n".join(lines[i + 1:end]) + "\n", line[3:].split()
            out.append(python_block(info[1:], code, next(states)) if info[:1] == ["python"] else plain_block(code))
            i = end + 1
        elif line.startswith("#"):
            level, text = len(line) - len(line.lstrip("#")), line.lstrip("# ")
            i += 1
            if level == 1:
                title = text
                continue
            if level == 2:
                toc.append((slug(text), text))
            shown = re.sub(r"^(Step \d+): (.)", lambda m: f"{m[1]}\0{m[2].upper()}", text)
            step, _, shown = shown.rpartition("\0")
            lead = f'<span class="step">{step}</span>' if step else ""
            out.append(f'<h{level} id="{slug(text)}">{lead}{inline(shown, source)}</h{level}>')
        elif line.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                rows.append(cells(lines[i]))
                i += 1
            head = "".join(f'<th scope="col">{inline(c, source) or "<span class=visually-hidden>Number</span>"}</th>' for c in rows[0])
            body = "".join("<tr>" + "".join(f"<td>{inline(c, source)}</td>" for c in r) + "</tr>"
                           for r in rows[2:])
            out.append(f'<div class="table"><table><thead><tr>{head}</tr></thead>'
                       f"<tbody>{body}</tbody></table></div>")
        elif re.match(r"- |\d+\. ", line):
            tag, bullet = ("ul", r"- ") if line.startswith("- ") else ("ol", r"\d+\. ")
            items = []
            while i < len(lines) and re.match(bullet, lines[i]):
                lines[i] = re.sub("^" + bullet, "", lines[i])
                items.append(f"<li>{inline(gather(block) or lines[i], source)}</li>")
            out.append(f"<{tag}>{''.join(items)}</{tag}>")
        elif line.startswith("[Figure: "):
            out.append(figure(gather(block), source))
        elif line.startswith("[Quiz]"):
            out.append('<div class="quiz" data-fig="quiz"><noscript>The quiz needs JavaScript.</noscript></div>')
            i += 1
        elif line.startswith("> "):
            out.append(f'<div class="trap"><p>{inline(gather(block).replace("> ", "", 1), source)}</p></div>')
        elif line.startswith("**In:** "):
            question = inline(gather(block)[8:], source)
            i += 1
            answer = inline(gather(block)[9:], source)
            out.append(f'<div class="qa"><div class="row"><span class="lab">IN:</span><span class="q">{question}</span></div>'
                       f'<div class="row"><span class="lab">OUT:</span><div class="a">{answer}</div></div></div>')
        elif line.startswith("<details>"):
            text = re.fullmatch(r"<details><summary>(.*)</summary>", line)[1]
            out.append(f"<details><summary>{inline(text, source)}</summary>")
            i += 1
        elif line.startswith("</details>"):
            out.append("</details>")
            i += 1
        else:
            text = gather(block)
            if summary:
                out.append(f"<p>{inline(text, source)}</p>")
            else:
                summary = text
    return title, inline(summary, source), "\n".join(out), toc


# --- pages --------------------------------------------------------------------

def shell(name, title, summary, body, current=""):
    def nav(href, text, css=""):
        here = ' aria-current="page"' if href == current else ""
        return f'<a href="{href}"{here}{css}>{text}</a>'
    canonical = URL + ("" if name == "index.html" else name)
    summary = html.escape(html.unescape(re.sub(r"<[^>]+>", "", summary)))
    links = (nav("index.html", "Guide") + nav("story.html", "Story", ' class="opt"')
             + nav("commands.html", "Commands") + nav("test.html", "Test"))
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{html.escape(title)}</title>
<meta name="description" content="{summary}">
<link rel="canonical" href="{canonical}">
<meta property="og:title" content="{html.escape(title)}">
<meta property="og:description" content="{summary}">
<meta property="og:type" content="website">
<meta property="og:url" content="{canonical}">
<link rel="icon" href="assets/icon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="{html.escape(FONTS)}">
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<a class="skip" href="#main">Skip to the text</a>
<header class="topbar">
<a class="brand" href="index.html">Build Redis <span>/ field guide</span></a>
<nav class="nav" aria-label="Main">{links}<a href="{REPO}">GitHub</a></nav>
</header>
<main class="page" id="main">
{body}
<footer class="footer">
<span>An independent course, not connected to Redis Ltd. For learning, not for real data.</span>
<span><a href="{REPO}/issues">Report a mistake</a></span>
</footer>
</main>
<script src="assets/site.js" defer></script>
<script src="assets/figures.js" defer></script>
</body>
</html>
"""


def reading_page(page, before, after):
    number = page.get("number")
    label = f"{int(number):02} &middot; {page['title']}" if number else page["title"]
    head = f'<span class="num">CHAPTER {int(number):02}</span>' if number else ""
    jump = "".join(f'<li><a href="#{i}">{inline(t, ROOT)}</a></li>' for i, t in page["toc"])
    jump = f'<details class="jump"><summary>On this page</summary><ol>{jump}</ol></details>' if len(page["toc"]) > 4 else ""
    done = ""
    if number:
        done = (f'<div class="done"><p>Does <code>python check.py {number}</code> say that all passed? '
                "Then this chapter is done. Your progress stays in this browser.</p>"
                f'<button class="btn" type="button" data-finish="{page["key"]}" hidden>Mark as done</button></div>')

    def turn(p, word):
        return f'<a href="{p["name"]}"><small>{word}</small>{p["title"]}</a>'
    back = turn(before, "&larr; Before") if before else '<a href="index.html"><small>&larr; Back</small>Contents</a>'
    on = turn(after, "Next &rarr;") if after else '<a href="index.html"><small>Next &rarr;</small>Contents</a>'
    body = f"""<div class="backbar"><a class="backlink" href="index.html#contents">&larr; Contents</a></div>
<div class="divider">{label}</div>
<article>
<header class="chapter-head">{head}<h1>{page["title"]}</h1><p class="lede">{page["summary"]}</p></header>
<div class="prose">
{jump}
{page["html"]}
{done}
</div>
</article>
<nav class="pager measure" aria-label="Before and next">{back}{on}</nav>"""
    title = f"{page['title']} · Build Redis"
    return shell(page["name"], f"{number}. {title}" if number else title, page["summary"], body, page["name"])


def states_before_blocks():
    """For each lesson, the reader's files as they are before each block."""
    states, files = {n: [] for n in range(1, len(course.LESSONS) + 1)}, {}
    for number, _, _, after in course.walk():
        states[number].append(files)
        files = dict(after)
    return states


def build():
    states, chapters, guides = states_before_blocks(), [], {}
    for path in course.LESSONS:
        number = int(path.stem[:2])
        title, summary, body, toc = render(path, iter(states[number]))
        chapters.append(dict(name=page_name(path), number=str(number), title=title.partition(". ")[2],
                             summary=summary, html=body, toc=toc, key=path.stem))
    for name in BEFORE + AFTER:
        title, summary, body, toc = render(ROOT / "guide" / f"{name}.md")
        guides[name] = dict(name=f"{name}.html", title=title, summary=summary, html=body, toc=toc)

    order = [guides[n] for n in BEFORE] + chapters + [guides[n] for n in AFTER]
    files, figures = {}, 0

    def number_figures(text):
        nonlocal figures

        def label(_):
            nonlocal figures
            figures += 1
            return f"FIG_{figures:03}"
        return re.sub("FIG_NUMBER", label, text)

    for i, page in enumerate(order):
        files[page["name"]] = number_figures(reading_page(
            page, order[i - 1] if i else None, order[i + 1] if i + 1 < len(order) else None))

    def contents(pages):
        return "".join(
            f'<li><a href="{p["name"]}"><span class="n">{f"{int(p['number']):02}" if "number" in p else ""}</span>'
            f'<span class="t">{p["title"]}</span><span class="d">{p["summary"]}</span>'
            f'<span class="s" data-done="{p.get("key", "")}"></span></a></li>' for p in pages)

    home = (SITE / "home.html").read_text(encoding="utf-8")
    for key, pages in (("before", [guides[n] for n in BEFORE]), ("answer", chapters[:9]),
                       ("keep", chapters[9:]), ("after", [guides[n] for n in AFTER])):
        home = home.replace("{{" + key + "}}", contents(pages))
    files["index.html"] = shell("index.html", "Build Redis from an empty file",
                                "A step by step guide with interactive figures. Thirteen chapters, from the first "
                                "byte to a second server that keeps a copy.", home, "index.html")
    files["404.html"] = shell("404.html", "Page not found · Build Redis", "This page does not exist.",
                              '<div class="cover measure"><h1>This page does not exist</h1>'
                              f'<p><a href="{URL}">Go to the contents</a></p></div>'
                              ).replace("<head>", f'<head>\n<base href="{URL}">')
    files["assets/style.css"] = (SITE / "style.css").read_text(encoding="utf-8")
    files["assets/site.js"] = (SITE / "site.js").read_text(encoding="utf-8")
    files["assets/figures.js"] = '(function () {\n  "use strict";\n\n' + "\n".join(
        p.read_text(encoding="utf-8") for p in sorted((SITE / "figures").glob("*.js"))) + "})();\n"
    files["assets/icon.svg"] = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="4" fill="#2b4cf2"/>'
        '<path d="M8 10h16M8 16h16M8 22h10" stroke="#fff" stroke-width="3"/></svg>\n')
    files[".nojekyll"] = ""

    drawn = set(re.findall(r'data-fig="(\w+)"', "".join(files.values())))
    known = set(re.findall(r"^  figures\.(\w+) =", files["assets/figures.js"], re.M))
    if drawn != known:
        raise SystemExit(f"figures without code: {drawn - known or 'none'}, never used: {known - drawn or 'none'}")
    return files


def main():
    files = build()
    if "--check" in sys.argv:
        stale = [n for n, text in files.items()
                 if not (OUT / n).exists() or (OUT / n).read_text(encoding="utf-8") != text]
        if stale:
            raise SystemExit("docs/ is out of date, run python site/build.py: " + ", ".join(stale))
        print("docs/ is up to date")
        return
    OUT.mkdir(exist_ok=True)
    for name, text in files.items():
        (OUT / name).parent.mkdir(exist_ok=True)
        (OUT / name).write_text(text, encoding="utf-8", newline="\n")
    print(f"Wrote {len(files)} files to docs/")


if __name__ == "__main__":
    main()
