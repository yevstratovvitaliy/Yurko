#!/usr/bin/env python3
"""
build-borgless.py — збирає шаблони Борглесс (tools/templates/borgless/*.md) у .docx для магазину.

Що робить:
  • заголовки (#, ##, ###) — по центру, жирні;
  • **жирний** текст зберігається;
  • усі поля [...] підсвічуються жовтим маркером — клієнт бачить, що заповнити;
  • списки (-, 1.) і таблиці Markdown (| a | b |) переносяться як є;
  • шрифт Times New Roman 12 пт, поля сторінки 2/1/2/2 см (діловий стандарт).

Запуск:
  pip install python-docx
  python build_docx.py                  # templates/*.md -> dist/docx/*.docx
  python build_docx.py -i templates -o dist/docx
"""
import argparse
import re
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_COLOR_INDEX
from docx.oxml.ns import qn
from docx.shared import Cm, Pt

FONT = "Times New Roman"
SIZE = Pt(12)
# Токени: **жирний** або [поле]
TOKEN_RE = re.compile(r"(\*\*.+?\*\*|\[[^\]]+\])")


def set_base_style(doc: Document) -> None:
    style = doc.styles["Normal"]
    style.font.name = FONT
    style.font.size = SIZE
    # кирилиця в Word береться з eastAsia/cs-шрифтів — задаємо явно
    rpr = style.element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = rpr.makeelement(qn("w:rFonts"), {})
        rpr.append(rfonts)
    for attr in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        rfonts.set(qn(attr), FONT)
    style.paragraph_format.space_after = Pt(4)
    style.paragraph_format.line_spacing = 1.15

    for section in doc.sections:
        section.left_margin = Cm(2.5)
        section.right_margin = Cm(1.5)
        section.top_margin = Cm(2)
        section.bottom_margin = Cm(2)


def add_inline(paragraph, text: str, bold: bool = False) -> None:
    """Додає текст із підтримкою **жирного** і жовтих [полів]."""
    for part in TOKEN_RE.split(text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**"):
            add_inline(paragraph, part[2:-2], bold=True)
            continue
        run = paragraph.add_run(part)
        run.bold = bold
        run.font.name = FONT
        run.font.size = SIZE
        if part.startswith("[") and part.endswith("]"):
            run.font.highlight_color = WD_COLOR_INDEX.YELLOW


def add_table(doc: Document, rows: list[str]) -> None:
    cells = [[c.strip() for c in r.strip().strip("|").split("|")] for r in rows]
    # прибираємо рядок-роздільник |---|---|
    cells = [r for r in cells if not all(re.fullmatch(r":?-{2,}:?", c) for c in r)]
    if not cells:
        return
    ncols = max(len(r) for r in cells)
    table = doc.add_table(rows=len(cells), cols=ncols)
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, row in enumerate(cells):
        for j in range(ncols):
            cell = table.cell(i, j)
            cell.text = ""
            add_inline(cell.paragraphs[0], row[j] if j < len(row) else "", bold=(i == 0))
    doc.add_paragraph()


def convert(md_path: Path, out_path: Path) -> None:
    doc = Document()
    set_base_style(doc)
    lines = md_path.read_text(encoding="utf-8").splitlines()
    i = 0
    while i < len(lines):
        line = lines[i].rstrip()
        stripped = line.strip()

        if not stripped:
            i += 1
            continue

        if stripped.startswith("|"):
            block = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                block.append(lines[i])
                i += 1
            add_table(doc, block)
            continue

        m = re.match(r"^(#{1,6})\s+(.*)$", stripped)
        if m:
            level = len(m.group(1))
            p = doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(10 if level <= 2 else 2)
            add_inline(p, m.group(2), bold=level <= 2)
            if level == 1:
                for r in p.runs:
                    r.font.size = Pt(14)
            i += 1
            continue

        p = doc.add_paragraph()
        if stripped.startswith("- "):
            p.paragraph_format.left_indent = Cm(0.75)
            add_inline(p, "• " + stripped[2:])
        else:
            if not re.match(r"^\d+(\.\d+)*\.\s", stripped):
                p.paragraph_format.first_line_indent = Cm(1.0)
            p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
            add_inline(p, stripped)
        i += 1

    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(out_path)


def main() -> None:
    root = Path(__file__).resolve().parent
    ap = argparse.ArgumentParser(description="MD-шаблони -> DOCX з жовтими полями")
    ap.add_argument("-i", "--input", default=root / "borgless", type=Path)
    ap.add_argument("-o", "--output", default=root.parent.parent / "netlify" / "functions" / "templates", type=Path)
    args = ap.parse_args()

    files = sorted(args.input.glob("*.md"))
    if not files:
        raise SystemExit(f"У {args.input} немає .md файлів")
    for md in files:
        out = args.output / (md.stem + ".docx")
        convert(md, out)
        print(f"✓ {md.name} -> {out}")
    print(f"Готово: {len(files)} файл(ів).")


if __name__ == "__main__":
    main()
