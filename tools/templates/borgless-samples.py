#!/usr/bin/env python3
"""Вставляє в borgless.html уривки з шаблонів (tools/templates/borgless/NN-*.md)
між мітками <!--EX:NN--> ... <!--/EX:NN-->. Запускати після зміни шаблонів."""
import html, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "tools" / "templates" / "borgless"
PAGE = ROOT / "borgless.html"


def inline(s: str) -> str:
    s = html.escape(s, quote=False)
    s = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", s)
    return re.sub(r"(\[[^\]]+\])", r"<mark>\1</mark>", s)


def excerpt(md: str, paras: int = 2, limit: int = 420) -> str:
    lines = [l.strip() for l in md.splitlines()]
    i = next(k for k, l in enumerate(lines) if l.startswith("## "))
    out = [f'<p class="c">{inline(lines[i][3:])}</p>']
    j = i + 1
    if j < len(lines) and lines[j].startswith("### "):
        out.append(f'<p class="c" style="font-weight:400">{inline(lines[j][4:])}</p>')
        j += 1
    taken = 0
    while j < len(lines) and taken < paras:
        l = lines[j]; j += 1
        if not l or l.startswith("#"):
            continue
        if len(l) > limit:
            l = l[:limit].rsplit(" ", 1)[0] + " …"
        out.append(f"<p>{inline(l)}</p>")
        taken += 1
    out.append('<p class="more">… далі в документі: вимоги, перелік додатків, дата і підпис.</p>')
    return '<div class="sample">' + "".join(out) + "</div>"


page = PAGE.read_text(encoding="utf-8")
for f in sorted(SRC.glob("borgless-0[1-9]-*.md")):
    n = f.name.split("-")[1]
    page, k = re.subn(rf"<!--EX:{n}-->.*?<!--/EX:{n}-->",
                      lambda m: f"<!--EX:{n}-->{excerpt(f.read_text(encoding='utf-8'))}<!--/EX:{n}-->",
                      page, flags=re.S)
    print(f"{f.name}: {'ok' if k else 'мітки немає'}")
PAGE.write_text(page, encoding="utf-8")
