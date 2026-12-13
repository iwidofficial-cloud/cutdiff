"""CD-144 is a synthetic verification drawing with known feature coordinates."""
from pathlib import Path
from subprocess import run
from reportlab.pdfgen.canvas import Canvas

folder = Path(__file__).parent
doc = Canvas(str(folder / 'CD-144.pdf'), pagesize=(720, 520), invariant=1)
doc.setAuthor('IWID')
doc.setTitle('CutDiff | CD-144 split paths and tilted scan')
doc.setSubject('Synthetic profile validation in millimetres')
holes = [(72, 42, 18), (17, 15, 5), (127, 15, 5), (17, 69, 5),
         (127, 69, 5), (34, 42, 3.5), (110, 42, 3.5)]


def note(x, y, value, size=10, color='#102c42', face='Helvetica'):
    doc.setFillColor(color)
    doc.setFont(face, size)
    doc.drawString(x, y, value)


for page, angle in enumerate((0, -8), 1):
    note(34, 481, 'IWID    /    CutDiff', 17, face='Helvetica-Bold')
    note(557, 485, f'CD-144      /      0{page}   OF   02', 10, '#006e77', 'Helvetica-Bold')
    doc.setStrokeColor('#2f607b')
    doc.setLineWidth(.75)
    doc.line(34, 469, 686, 469)
    note(34, 450, 'CALIBRATION PLATE      /      144 mm x 84 mm x 6,5 mm', 11, face='Helvetica-Bold')
    note(539, 450, 'SPLIT PATHS' if page == 1 else 'TILTED SHEET    /    8 deg', 10)
    doc.saveState()
    doc.translate(360, 257)
    doc.rotate(angle)
    doc.scale(3.5, 3.5)
    doc.translate(-72, -42)
    doc.setStrokeColor('#102c42')
    doc.setLineWidth(.5)
    # Export each segment separately. Small endpoint offsets simulate page rounding.
    gap = .026 if page == 1 else 0
    doc.line(gap, 0, 144-gap, 0)
    doc.line(144, gap, 144, 84-gap)
    doc.line(144-gap, 84, gap, 84)
    doc.line(0, 84-gap, 0, gap)
    for x, y, r in holes:
        a = .5522847498*r
        doc.bezier(x+r, y, x+r, y+a, x+a, y+r, x, y+r)
        doc.bezier(x, y+r, x-a, y+r, x-r, y+a, x-r, y)
        doc.bezier(x-r, y, x-r, y-a, x-a, y-r, x, y-r)
        doc.bezier(x, y-r, x+a, y-r, x+r, y-a, x+r, y)
    doc.restoreState()
    doc.line(34, 52, 686, 52)
    note(34, 32, 'SYNTHETIC TEST DRAWING      /      7 THROUGH CUTS      /      DIAMETERS   36   ·   4 x 10   ·   2 x 7', 9)
    note(581, 32, 'UNITS   mm     /     NTS', 9)
    doc.showPage()
doc.save()
run(['pdftoppm', '-f', '2', '-l', '2', '-singlefile', '-scale-to', '1440', '-jpeg',
     '-jpegopt', 'quality=83', str(folder / 'CD-144.pdf'), str(folder / 'CD-144-tilt')], check=True)
