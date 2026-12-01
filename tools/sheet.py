# Build critic contact sheets: each row = our shot | two closest references.  python3 tools/sheet.py <shotsdir> <out.jpg> <vessel-loc-time> [cams]
import sys, glob, os
from PIL import Image, ImageDraw
d, out, combo = sys.argv[1:4]
cams = (sys.argv[4] if len(sys.argv) > 4 else 'hero,wide,ground,away,top,sun,deck').split(',')
loc = combo.split('-')[1]
R = 'refs/'
locref = {'fjord': 'fjord/01', 'med': 'med/01', 'india': 'fishing/02', 'atlantic': 'coast/01', 'tropical': 'drone/01'}[loc]
M = {'hero': ['drone/01', 'launch/01'], 'wide': [locref, 'coast/01'], 'ground': ['lowwater/01', 'fishing/01'], 'away': ['tallship/01', 'launch/02'],
     'top': ['launch/02', 'launch/01'], 'sun': ['liner/01', 'lowwater/02'], 'deck': ['tallship/01', locref]}
def ref(p): return glob.glob(R + p + '*')[0]
W, H = 640, 360
rows = [c for c in cams if os.path.exists(f'{d}/{combo}-{c}.png')]
sheet = Image.new('RGB', (W * 3 + 8, (H + 4) * len(rows)), (20, 20, 20))
dr = ImageDraw.Draw(sheet)
for i, c in enumerate(rows):
    ims = [f'{d}/{combo}-{c}.png'] + [ref(p) for p in M[c]]
    for j, p in enumerate(ims):
        im = Image.open(p).convert('RGB'); im.thumbnail((W, H)); x = j * (W + 4); y = i * (H + 4)
        sheet.paste(im, (x + (W - im.width) // 2, y + (H - im.height) // 2))
        dr.text((x + 6, y + 4), (c + ' (ours)') if j == 0 else 'ref ' + M[c][j - 1], fill=(255, 255, 0))
sheet.save(out, quality=88)
print(out, len(rows))
