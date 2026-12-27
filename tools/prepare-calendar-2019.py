"""Prepare Poppler XML for the 2019–20 A&S Calendar.

    uv run --with pymupdf tools/prepare-calendar-2019.py calendar.pdf > 2019-20.xml

The archive's Quartz export left the embedded Arial and Symbol fonts with
empty ToUnicode maps. Without them Poppler returns glyph indices, losing
spaces, digits and punctuation. Supply those mappings in memory for text
extraction only. The original PDF is unchanged.
"""

import subprocess
import sys

import pymupdf


# Standard Arial glyph indices used outside the printable ASCII range.
ACCENTS = {
    101: "É", 103: "Ö", 105: "á", 106: "à", 108: "ä", 111: "ç", 112: "é",
    113: "è", 114: "ê", 115: "ë", 116: "í", 119: "ï", 120: "ñ", 121: "ó",
    122: "ò", 123: "ô", 124: "ö", 125: "õ", 126: "ú", 129: "ü", 130: "†",
    135: "•", 141: "´", 177: "–", 178: "—", 179: "“", 180: "”", 181: "‘",
    182: "’", 227: "š", 237: "−", 252: "ć", 407: "ā", 431: "ī", 460: "ū",
}


def add_font_maps(doc):
    fonts = {font for page in doc for font in page.get_fonts()}
    for xref, _, _, name, _, encoding, *_ in fonts:
        if encoding != "Identity-H":
            continue
        if "+Arial" in name:
            # Glyphs 3 to 97 are printable ASCII from space through tilde.
            entries = "1 beginbfrange\n<0003><0061><0020>\nendbfrange\n"
            extra = ACCENTS
        elif "+SymbolMT" in name:
            entries = ""
            extra = {120: "•"}
        else:
            continue
        kind, ref = doc.xref_get_key(xref, "ToUnicode")
        if kind != "xref":
            continue
        stream = int(ref.split()[0])
        cmap = doc.xref_stream(stream)
        if b"beginbfchar" in cmap or b"beginbfrange" in cmap:
            continue
        entries += f"{len(extra)} beginbfchar\n"
        for glyph, char in extra.items():
            entries += f"<{glyph:04X}><{ord(char):04X}>\n"
        doc.update_stream(stream, cmap.replace(b"endcmap", entries.encode() + b"endbfchar\nendcmap"))


if __name__ == "__main__":
    with pymupdf.open(sys.argv[1]) as calendar:
        add_font_maps(calendar)
        subprocess.run(
            ["pdftohtml", "-xml", "-i", "-stdout", "-", "-"],
            input=calendar.tobytes(),
            check=True,
        )
