# Draws the app icon (gold clock on a dark tile) at the sizes phones need.
import sys
from PIL import Image, ImageDraw
out = sys.argv[1]
def icon(size, pad_ratio, rounded):
    s = size * 4
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    bg = (11, 13, 18, 255); gold = (232, 181, 74, 255)
    if rounded: d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=bg)
    else: d.rectangle([0, 0, s, s], fill=bg)
    c = s / 2; r = s * (0.5 - pad_ratio) * 0.78; w = max(4, int(s * 0.055))
    cy = c + r * 0.08
    d.ellipse([c - r, cy - r, c + r, cy + r], outline=gold, width=w)
    d.line([c, cy, c, cy - r * 0.55], fill=gold, width=w)
    d.line([c, cy, c + r * 0.42, cy + r * 0.28], fill=gold, width=w)
    d.line([c - r * 0.35, cy - r - w * 1.6, c + r * 0.35, cy - r - w * 1.6], fill=gold, width=w)
    d.ellipse([c - w, cy - w, c + w, cy + w], fill=gold)
    return img.resize((size, size), Image.LANCZOS)
icon(192, 0.10, False).save(f'{out}/icon-192.png')
icon(512, 0.10, False).save(f'{out}/icon-512.png')
icon(512, 0.22, False).save(f'{out}/icon-512-maskable.png')
icon(180, 0.10, False).convert('RGB').save(f'{out}/apple-touch-icon.png')
