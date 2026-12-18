"""
The downloadable icon and logo PNGs on the docs site's brand guidelines page.

    python3 brand/make_downloads.py

Reads brand/icon-transparent.png (from make_logos.py) and the wordmark's font
from node_modules. Writes docs/public/brand/ (the PNGs and one zip of them
all) and docs/src/data/brand-files.json, which the page lists them from.
Colors match src/palette.css. Needs Pillow, fonttools and brotli.
"""
import io
import json
import os
import shutil
import zipfile
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = f'{REPO}/docs/public/brand'
FONT = f'{REPO}/node_modules/@fontsource/hanken-grotesk/files/hanken-grotesk-latin-700-normal.woff2'
NAVY, WHITE, INDIGO = (8, 14, 34), (255, 255, 255), (74, 49, 245)
ICON_SIZES = [64, 128, 256, 512, 1024]
LOGO_WIDTHS = [400, 800, 1600, 2400]

icon = Image.open(f'{REPO}/brand/icon-transparent.png').convert('RGBA')
mark = icon.crop(icon.getchannel('A').getbbox())


def wordmark(size, practice):
    """ "Practice Portal" at `size` px, tracked in like the app's. Returns it and its baseline. """
    font = TTFont(FONT)
    font.flavor = None
    ttf = io.BytesIO()
    font.save(ttf)
    ttf.seek(0)
    face = ImageFont.truetype(ttf, size)
    text, track = 'Practice Portal', -0.025 * size
    ascent, descent = face.getmetrics()
    im = Image.new('RGBA', (int(face.getlength(text)) + size, ascent + descent), practice + (0,))
    d = ImageDraw.Draw(im)
    for i, ch in enumerate(text):
        # Where the letter falls in the whole word, so kerning is kept.
        x = face.getlength(text[: i + 1]) - face.getlength(ch) + track * i
        # Each letter on its own layer: neighbors' soft edges blend, not overwrite.
        layer = Image.new('RGBA', im.size, (INDIGO if i > 8 else practice) + (0,))
        ImageDraw.Draw(layer).text((x, 0), ch, font=face, fill=(INDIGO if i > 8 else practice) + (255,))
        im.alpha_composite(layer)
    x0, _, x1, _ = im.getchannel('A').getbbox()
    return im.crop((x0, 0, x1, im.height)), ascent


def lockup(practice):
    """The link preview's arrangement: door, then the name a little below its middle."""
    h = mark.height
    word, ascent = wordmark(480, practice)
    w = round(h * 1.92)
    k = w / word.width
    word = word.resize((w, round(word.height * k)), Image.LANCZOS)
    gap = round(h * 0.133)
    im = Image.new('RGBA', (mark.width + gap + w, h), practice + (0,))
    im.alpha_composite(mark, (0, 0))
    im.alpha_composite(word, (mark.width + gap, round(h * 0.676 - ascent * k)))
    return im


def on(color, art, size):
    im = Image.new('RGBA', size, color + (255,))
    im.alpha_composite(art, ((size[0] - art.width) // 2, (size[1] - art.height) // 2))
    return im.convert('RGB')


def icon_on(color):
    h = 716  # 70% of the square: room around the door, and safe in a round crop
    return on(color, mark.resize((round(mark.width * h / mark.height), h), Image.LANCZOS), (1024, 1024))


def logo_on(color, practice):
    art = lockup(practice)
    pad = round(mark.height * 0.24)
    return on(color, art, (art.width + 2 * pad, art.height + 2 * pad))


VARIANTS = [
    ('icon', 'transparent', icon),
    ('icon', 'navy', icon_on(NAVY)),
    ('icon', 'white', icon_on(WHITE)),
    ('logo', 'transparent-white-text', lockup(WHITE)),
    ('logo', 'transparent-dark-text', lockup(NAVY)),
    ('logo', 'navy', logo_on(NAVY, WHITE)),
    ('logo', 'white', logo_on(WHITE, NAVY)),
]

shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)
files = {}
for kind, variant, art in VARIANTS:
    for w in ICON_SIZES if kind == 'icon' else LOGO_WIDTHS:
        assert w <= art.width, f'{kind} {variant}: {w} would be scaled up from {art.width}'
        h = round(art.height * w / art.width)
        name = f'practice-portal-{kind}-{variant}-{w}.png'
        art.resize((w, h), Image.LANCZOS).save(f'{OUT}/{name}', optimize=True)
        files.setdefault(f'{kind}-{variant}', []).append({'file': name, 'width': w, 'height': h})

with zipfile.ZipFile(f'{OUT}/practice-portal-logos.zip', 'w', zipfile.ZIP_STORED) as z:
    for sizes in files.values():
        for f in sizes:
            info = zipfile.ZipInfo(f'practice-portal-logos/{f["file"]}')  # fixed date: same input, same zip
            z.writestr(info, open(f'{OUT}/{f["file"]}', 'rb').read())

os.makedirs(f'{REPO}/docs/src/data', exist_ok=True)
with open(f'{REPO}/docs/src/data/brand-files.json', 'w') as f:
    json.dump(files, f, indent=2)
    f.write('\n')
print(sum(map(len, files.values())), 'files;', *(f'{k} {v[-1]["width"]}x{v[-1]["height"]}' for k, v in files.items()), sep='\n')
