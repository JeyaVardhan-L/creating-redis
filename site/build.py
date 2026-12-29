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
SITE, OUT = ROOT / "site", ROOT / "docs"
REPO = "https://github.com/JeyaVardhan-L/creating-redis"
URL = "https://jeyavardhan-l.github.io/creating-redis/"
FONTS = ("https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@600"
         "&family=IBM+Plex+Sans:wght@400;600&family=JetBrains+Mono&display=swap")

GUIDES = [("start", "Start here"), ("design", "Inside the server"), ("commands", "Commands"),
          ("troubleshooting", "Troubleshooting"), ("glossary", "Glossary")]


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
            out.append(f'<span class="{css}">')
            text_to(token.end)
            out.append("</span>")
    text_to((len(lines) + 1, 0))
    return "".join(out)


def code_block(info, code):
    language = info.split()[0] if info else ""
    body = highlight(code) if language == "python" else html.escape(code, quote=False)
    name = {"python": "Python code", "text": "Diagram"}.get(language, "Terminal")
    copy = "" if language == "text" else '<button class="copy" type="button" hidden>Copy</button>'
    return (f'<div class="code"><pre tabindex="0" role="region" aria-label="{name}">'
            f"<code>{body}</code></pre>{copy}</div>")


def cells(line):
    parts = re.split(r"(?<!\\)\|", line.strip().removeprefix("|").removesuffix("|"))
    return [p.strip().replace("\\|", "|") for p in parts]


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", re.sub(r"[`*]", "", text).lower()).strip("-")


def render(source):
    """Returns (title, first paragraph, html, [(id, heading)])."""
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
            out.append(code_block(line[3:], "\n".join(lines[i + 1:end]) + "\n"))
            i = end + 1
        elif line.startswith("#"):
            level, text = len(line) - len(line.lstrip("#")), line.lstrip("# ")
            i += 1
            if level == 1:
                title = text
                out.append(f"<h1>{inline(re.sub(r'^\d+\. ', '', text), source)}</h1>")
                continue
            if level == 2:
                toc.append((slug(text), text))
            out.append(f'<h{level} id="{slug(text)}">{inline(text, source)}</h{level}>')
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
        elif line.startswith("<details>"):
            text = re.fullmatch(r"<details><summary>(.*)</summary>", line)[1]
            out.append(f"<details><summary>{inline(text, source)}</summary>")
            i += 1
        elif line.startswith("</details>"):
            out.append("</details>")
            i += 1
        else:
            text = gather(block)
            summary = summary or text
            out.append(f"<p>{inline(text, source)}</p>")
    return title, re.sub(r"[`*]", "", summary), "\n".join(out), toc


# --- pages --------------------------------------------------------------------

def shell(name, title, summary, body, current=""):
    def nav(href, text, key, css=""):
        here = ' aria-current="true"' if key == current else ""
        return f'<a href="{href}"{here}{css}>{text}</a>'
    canonical = URL + ("" if name == "index.html" else name)
    summary = html.escape(summary)
    return f"""<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<meta name="description" content="{summary}">
<link rel="canonical" href="{canonical}">
<meta property="og:title" content="{html.escape(title)}">
<meta property="og:description" content="{summary}">
<meta property="og:type" content="website">
<meta property="og:url" content="{canonical}">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="{html.escape(FONTS)}">
<link rel="stylesheet" href="style.css">
<script>try {{ document.documentElement.dataset.theme = localStorage.getItem('kvlab-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); }} catch {{}}</script>
<script src="site.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to the text</a>
<header class="bar"><div class="container bar__in">
<a class="brand" href="index.html">kvlab</a>
<nav aria-label="Main">{nav("index.html#lessons", "Lessons", "lesson")}{nav("start.html", "Start", "start")}{nav("commands.html", "Commands", "commands", ' class="wide"')}<a href="{REPO}">GitHub</a></nav>
<button class="key key--small" type="button" data-theme-toggle hidden>Dark</button>
</div></header>
{body}
<footer class="foot"><div class="container foot__in">
<p>An independent course, not connected to Redis Ltd. For learning, not for real data.</p>
<p><a href="{REPO}/issues">Report a mistake</a></p>
</div></footer>
</body>
</html>
"""


def sidebar(lessons, name):
    def item(href, text, number="", key=""):
        here = ' aria-current="page"' if href == name else ""
        lead = f'<span class="n">{number}</span>' if number else ""
        done = f'<span class="d" data-done="{key}"></span>' if key else ""
        return f'<li><a href="{href}"{here}>{lead}<span>{text}</span>{done}</a></li>'
    first = "".join(item(l["name"], l["title"], l["number"], l["key"]) for l in lessons)
    more = "".join(item(f"{g}.html", text) for g, text in GUIDES)
    return f"<h2>Lessons</h2><ol>{first}</ol><h2>Guide</h2><ul>{more}</ul>"


def reading_page(page, lessons, before, after):
    side = sidebar(lessons, page["name"])
    toc = "".join(f'<li><a href="#{i}">{html.escape(t.replace("`", ""))}</a></li>' for i, t in page["toc"])
    done = ""
    if page.get("key"):
        done = (f'<div class="done"><p>Finished when <code>python check.py {page["number"]}</code> '
                "says that all passed. Your progress stays in this browser.</p>"
                f'<button class="key" type="button" data-finish="{page["key"]}" hidden>Mark as done</button></div>')
    turn = "".join(f'<a href="{p["name"]}"><span>{word}</span>{html.escape(p["title"])}</a>'
                   for word, p in (("Before this", before), ("Next", after)) if p)
    body = f"""<div class="container read">
<details class="menu"><summary>All lessons and guide pages</summary><div class="side">{side}</div></details>
<nav class="side" aria-label="Course">{side}</nav>
<main id="main" class="prose">
{page["html"]}
{done}
<nav class="turn" aria-label="Before and next">{turn}</nav>
</main>
<aside class="toc" aria-label="On this page"><h2>On this page</h2><ul>{toc}</ul></aside>
</div>"""
    title = f'{page["title"]} · kvlab'
    if page.get("number"):
        title = f'Lesson {page["number"]}: {title}'
    key = "lesson" if page.get("key") else page["name"][:-5]
    return shell(page["name"], title, page["summary"], body, key)


def wire_rows(words):
    rows = [(f"*{len(words)}\\r\\n", f"{len(words)} values to come")]
    for w in words:
        rows += [(f"${len(w)}\\r\\n", f"the next value has {len(w)} bytes"), (f"{w}\\r\\n", "the value")]
    return "".join(f"<tr><td>{a}</td><td>{b}</td></tr>" for a, b in rows)


def build():
    lessons, guides = [], []
    for path in sorted((ROOT / "lessons").glob("*.md")):
        title, summary, body, toc = render(path)
        number, _, text = title.partition(". ")
        lessons.append(dict(name=page_name(path), number=number, title=text, summary=summary,
                            html=body, toc=toc, key=path.stem))
    for name, _ in GUIDES:
        title, summary, body, toc = render(ROOT / "guide" / f"{name}.md")
        guides.append(dict(name=f"{name}.html", title=title, summary=summary, html=body, toc=toc))

    order = [guides[0], *lessons, *guides[1:]]
    files = {}
    for i, page in enumerate(order):
        files[page["name"]] = reading_page(page, lessons, order[i - 1] if i else None,
                                           order[i + 1] if i + 1 < len(order) else None)
    index = "".join(
        f'<li><a href="{l["name"]}"><span class="index__n">{l["number"]}</span>'
        f'<span class="index__t">{l["title"]}</span><span class="index__d">{html.escape(l["summary"])}</span>'
        f'<span class="index__s" data-done="{l["key"]}"></span></a></li>' for l in lessons)
    home = (SITE / "home.html").read_text(encoding="utf-8")
    home = (home.replace("{{lessons}}", index).replace("{{rows}}", wire_rows(["SET", "city", "Oslo"]))
            .replace("{{repo}}", REPO))
    files["index.html"] = shell("index.html", "kvlab: build Redis from an empty file",
                                "Thirteen lessons with tests. Write your own Redis-compatible server, "
                                "from the first socket to replication.", home)
    files["404.html"] = shell("404.html", "Page not found · kvlab", "This page does not exist.",
                              '<main id="main" class="container block"><h1>This page does not exist</h1>'
                              f'<p class="lead after"><a href="{URL}">Go to the list of lessons</a></p></main>'
                              ).replace("<head>", f'<head>\n<base href="{URL}">')
    css = (SITE / "style.css").read_text(encoding="utf-8")
    for name in ("tokens.css", "base.css"):
        css = css.replace(f'@import url("./{name}");\n', (SITE / name).read_text(encoding="utf-8"))
    files["style.css"] = css
    files["site.js"] = (SITE / "site.js").read_text(encoding="utf-8")
    files["icon.svg"] = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" '
                         'rx="6" fill="#1257d6"/><path d="M9 8v16M9 17l9-9M13 14l8 10" stroke="#fff" '
                         'stroke-width="3.5" fill="none" stroke-linecap="square"/></svg>\n')
    files[".nojekyll"] = ""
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
        (OUT / name).write_text(text, encoding="utf-8", newline="\n")
    print(f"Wrote {len(files)} files to docs/")


if __name__ == "__main__":
    main()
