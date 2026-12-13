"""Regenerate the two synthetic test sheets with ReportLab. No company drawings."""
from pathlib import Path

from reportlab.pdfgen.canvas import Canvas

here = Path(__file__).parent
pdf = Canvas(str(here / 'CD-120.pdf'), pagesize=(640, 472), invariant=1)
pdf.setTitle('IWID CutDiff | CD-120 calibration sheets')
pdf.setAuthor('IWID')
pdf.setSubject('Synthetic dimensions in millimetres')


def label(x, y, s, size=10, bold=False):
    pdf.setFont('Helvetica-Bold' if bold else 'Helvetica', size)
    pdf.drawString(x, y, s)


def stroke(points):
    p = pdf.beginPath()
    p.moveTo(*points[0])
    for point in points[1:]:
        p.lineTo(*point)
    p.close()
    pdf.drawPath(p, fill=0, stroke=1)


def header(n, title):
    pdf.setFillColorRGB(.07, .14, .18)
    pdf.setStrokeColorRGB(.07, .14, .18)
    label(42, 427, 'IWID    /    CutDiff', 15, True)
    label(518, 429, f'CD-120     0{n}', 11, True)
    pdf.setLineWidth(.65)
    pdf.line(42, 410, 598, 410)
    label(42, 385, title, 11, True)
    label(42, 26, 'SYNTHETIC DRAWING      /      FOR SOFTWARE TESTING ONLY', 8)
    label(511, 26, 'UNITS       MM', 9, True)
    pdf.line(42, 47, 598, 47)
    pdf.setLineWidth(2.25)


header(1, 'Mounting plate     /     120 x 72 x 8 mm')
pdf.saveState()
pdf.translate(104, 118)
pdf.scale(3.6, 3.6)
pdf.setLineWidth(.65)
stroke([(0, 9), (9, 0), (111, 0), (120, 9), (120, 63), (111, 72), (9, 72), (0, 63)])
for x in [15, 105]:
    for y in [14, 58]:
        pdf.circle(x, y, 5)
pdf.circle(60, 36, 18)
for x in [29, 91]:
    pdf.roundRect(x-4, 24, 8, 24, 4, fill=0, stroke=1)
pdf.restoreState()
pdf.setLineWidth(1.9)
pdf.rect(104, 65, 432, 28.8, stroke=1, fill=0)
label(547, 76, 'THK 8', 9)
pdf.showPage()
header(2, 'Stepped shaft     /     120 wide, 48 high     /     Revolve about horizontal axis')
pdf.saveState()
pdf.translate(80, 226)
pdf.scale(4, 4)
pdf.setLineWidth(.65)
upper = [(0, 11), (3, 14), (28, 14), (28, 20), (52, 20), (52, 24),
         (68, 24), (68, 18), (95, 18), (95, 12), (118, 12), (120, 10)]
stroke(upper + [(x, -y) for x, y in reversed(upper)])
pdf.setDash(4, 2)
pdf.setLineWidth(.18)
pdf.line(-7, 0, 127, 0)
pdf.restoreState()
label(80, 85, 'Axial length   120 mm      /      Maximum diameter   48 mm', 11)
pdf.showPage()
pdf.save()

# Run pdftoppm -f 1 -l 1 -singlefile -scale-to 1740 -jpeg -jpegopt quality=88
# on the vector document with output prefix examples/CD-120, then rerun this script.
if (here / 'CD-120.jpg').is_file():
    scan = Canvas(str(here / 'CD-120-scan.pdf'), pagesize=(640, 472), invariant=1)
    scan.setTitle('IWID CutDiff | Raster scan test')
    scan.setAuthor('IWID')
    scan.drawImage(str(here / 'CD-120.jpg'), 0, 0, 640, 472)
    scan.showPage()
    scan.save()
