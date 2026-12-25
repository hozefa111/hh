"""Draws the four card suits and the share arrow as a tiny font and places it inside game.css.

Android has no plain glyphs for these signs. It shows its emoji pictures instead: black suits turn grey,
the CSS colour is ignored, and the picture is so large that it covers the number on a small card.
Run:  pip install fonttools brotli skia-pathops  &&  python3 online/suits-font.py
"""
import base64, io, pathlib, re
import pathops
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

ADVANCE = 800  # of 1000 units, the same for every sign, so nothing shifts when a card changes
K = 0.5523


def circle(pen, x, y, r):
    pen.moveTo((x + r, y))
    pen.curveTo((x + r, y + K * r), (x + K * r, y + r), (x, y + r))
    pen.curveTo((x - K * r, y + r), (x - r, y + K * r), (x - r, y))
    pen.curveTo((x - r, y - K * r), (x - K * r, y - r), (x, y - r))
    pen.curveTo((x + K * r, y - r), (x + r, y - K * r), (x + r, y))
    pen.closePath()


def stem(pen, top):
    pen.moveTo((400, top))
    pen.lineTo((442, top))
    pen.curveTo((446, 110), (484, 28), (560, -20))
    pen.lineTo((240, -20))
    pen.curveTo((316, 28), (354, 110), (358, top))
    pen.closePath()


def spade(pen):
    pen.moveTo((400, 730))
    pen.curveTo((452, 604), (748, 470), (748, 276))
    pen.curveTo((748, 166), (668, 96), (572, 96))
    pen.curveTo((500, 96), (436, 132), (400, 196))
    pen.curveTo((364, 132), (300, 96), (228, 96))
    pen.curveTo((132, 96), (52, 166), (52, 276))
    pen.curveTo((52, 470), (348, 604), (400, 730))
    pen.closePath()
    stem(pen, 230)


def heart(pen):
    pen.moveTo((400, -20))
    pen.curveTo((352, 118), (52, 262), (52, 506))
    pen.curveTo((52, 642), (146, 724), (252, 724))
    pen.curveTo((320, 724), (374, 688), (400, 620))
    pen.curveTo((426, 688), (480, 724), (548, 724))
    pen.curveTo((654, 724), (748, 642), (748, 506))
    pen.curveTo((748, 262), (448, 118), (400, -20))
    pen.closePath()


def club(pen):
    circle(pen, 400, 556, 174)
    circle(pen, 226, 272, 174)
    circle(pen, 574, 272, 174)
    pen.moveTo((330, 420))
    pen.lineTo((470, 420))
    pen.lineTo((470, 230))
    pen.lineTo((330, 230))
    pen.closePath()
    stem(pen, 260)


def diamond(pen):
    pen.moveTo((400, 740))
    pen.curveTo((452, 616), (556, 478), (672, 355))
    pen.curveTo((556, 232), (452, 94), (400, -30))
    pen.curveTo((348, 94), (244, 232), (128, 355))
    pen.curveTo((244, 478), (348, 616), (400, 740))
    pen.closePath()


def arrow(pen):
    for points in ([(170, 170), (236, 104), (640, 508), (574, 574)], [(270, 640), (690, 640), (690, 220), (596, 220), (596, 546), (270, 546)]):
        pen.moveTo(points[0])
        for point in points[1:]:
            pen.lineTo(point)
        pen.closePath()


SIGNS = {'spade': (0x2660, spade), 'heart': (0x2665, heart), 'club': (0x2663, club), 'diamond': (0x2666, diamond), 'arrow': (0x2197, arrow)}


def joined(draw):
    """One solid outline. Parts drawn in opposite directions would cut holes into each other."""
    parts, whole = pathops.Path(), pathops.Path()
    draw(parts.getPen())
    for contour in parts.contours:
        part = pathops.Path()
        contour.draw(part.getPen())
        if part.clockwise:
            part.reverse()
        whole = pathops.op(whole, part, pathops.PathOp.UNION, fix_winding=True)
    if len(list(whole.contours)) != 1:
        raise SystemExit(draw.__name__ + ' has a hole or a loose part')
    return whole


def build():
    glyphs, metrics = {'.notdef': TTGlyphPen(None).glyph()}, {'.notdef': (ADVANCE, 0)}
    for name, (_, draw) in SIGNS.items():
        pen = TTGlyphPen(None)
        joined(draw).draw(Cu2QuPen(pen, 0.6, reverse_direction=True))
        glyphs[name], metrics[name] = pen.glyph(), (ADVANCE, 0)
    font = FontBuilder(1000, isTTF=True)
    font.setupGlyphOrder(list(glyphs))
    font.setupCharacterMap({code: name for name, (code, _) in SIGNS.items()})
    font.setupGlyf(glyphs)
    font.setupHorizontalMetrics({n: (w, font.font['glyf'][n].xMin if hasattr(font.font['glyf'][n], 'xMin') else 0) for n, (w, _) in metrics.items()})
    font.setupHorizontalHeader(ascent=930, descent=-240)
    font.setupNameTable({'familyName': 'KaliSuits', 'styleName': 'Regular'})
    font.setupOS2(sTypoAscender=930, sTypoDescender=-240, usWinAscent=930, usWinDescent=240)
    font.setupPost()
    font.font['head'].created = font.font['head'].modified = 0  # same bytes on every run
    font.font.recalcTimestamp = False
    font.font.flavor = 'woff2'
    out = io.BytesIO()
    font.font.save(out)
    return out.getvalue()


if __name__ == '__main__':
    data, css = build(), pathlib.Path(__file__).with_name('game.css')
    face = ('/* Drawn suits instead of emoji pictures. Made by suits-font.py */\n@font-face{font-family:KaliSuits;src:url(data:font/woff2;base64,'
            + base64.b64encode(data).decode() + ') format("woff2");unicode-range:U+2197,U+2660,U+2663,U+2665-2666}\n')
    text = re.sub(r'/\* Drawn suits instead of emoji pictures\..*?\*/\n@font-face\{.*?\}\n', '', css.read_text(encoding='utf-8'), flags=re.S)
    css.write_text(face + text, encoding='utf-8')
    print(len(data), 'bytes')
