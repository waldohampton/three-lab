#!/usr/bin/env python3
"""Draw the printed page for the lab02 book: paper, type, a running head, a
page number, a fold shadow at the spine edge, and a matching grain normal.

Type is set here rather than downloaded because no CC0 scan of a printed page
exists that will survive the close framing, and a page of real prose is what
makes a book read as a book from a metre away.

Run:  /usr/bin/python3 tools/make_book_page.py
Writes lab02/assets/book/page.jpg and page_nor.jpg.
"""

import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "lab02/assets/book")
os.makedirs(OUT, exist_ok=True)

W, H = 1024, 1400
PAPER = (249, 245, 236)
INK = (38, 34, 30)
rng = np.random.default_rng(11)

FONTS = [
    "/mnt/c/Windows/Fonts/times.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
]
body_path = next((f for f in FONTS if os.path.exists(f)), None)
if body_path is None:
    raise SystemExit("no serif font found")
ital_path = "/mnt/c/Windows/Fonts/timesi.ttf" if os.path.exists("/mnt/c/Windows/Fonts/timesi.ttf") else body_path
print("body font", body_path)
print("italic font", ital_path)

body_font = ImageFont.truetype(body_path, 19)
head_font = ImageFont.truetype(ital_path, 15)
num_font = ImageFont.truetype(ital_path, 16)

PROSE = (
    "Light falls through the window and lands on the table where the pages lie open. "
    "The paper holds it a moment longer than stone would, and gives it back warm. "
    "The sky is never one colour; the page is never one white. "
    "A book open in a breeze moves in a way that nobody choreographs. Each leaf lifts on "
    "its own schedule, and some turn halfway and settle back, as if the air had changed "
    "its mind. The shadow under the block is the darkest note in the frame, and it is what "
    "tells you the book has weight. Grain scatters the sun in every direction at once, so "
    "there is no hard edge anywhere on the surface, only a soft falloff from the side the "
    "light is coming from, and a slow gradient into the gutter. Print sits in the paper "
    "rather than on it. The ink is black only by contrast with the sheet around it, and in "
    "a photograph it reads as a warm dark grey. The type here is set for its shape rather "
    "than for reading, though it is real text, set the way a quiet book is set."
)
WORDS = (PROSE * 3).split()  # three passes fills the block without a wall of one sentence

img = Image.new("RGB", (W, H), PAPER)
d = ImageDraw.Draw(img)

MARGIN_L, MARGIN_R, MARGIN_T, MARGIN_B = 132, 104, 128, 150
text_w = W - MARGIN_L - MARGIN_R


def draw_justified(words, y, font, target_w, jitter_last=True):
    """Left justified by word spacing, which is what a page actually looks like."""
    line, width = [], 0.0
    space = font.getlength(" ")
    for w_ in words:
        ww = font.getlength(w_ + " ")
        if width + ww - space > target_w and line:
            extra = (target_w - (width - space)) / max(1, len(line) - 1)
            x = MARGIN_L
            for i, word in enumerate(line):
                d.text((x, y), word, font=font, fill=INK)
                x += font.getlength(word) + space + (extra if i < len(line) - 1 else 0)
            y += 32
            line, width = [w_], ww
        else:
            line.append(w_)
            width += ww
    if line:
        x = MARGIN_L
        for i, word in enumerate(line):
            d.text((x, y), word, font=font, fill=INK)
            x += font.getlength(word) + space + (2.0 if jitter_last else 0)
        y += 32
    return y


# running head
head = "the book of light"
d.text(((W - head_font.getlength(head)) / 2, MARGIN_T - 54), head, font=head_font, fill=(96, 88, 80))

# a chapter opening, then body
d.text((MARGIN_L, MARGIN_T), "III", font=ImageFont.truetype(body_path, 44), fill=INK)
y = MARGIN_T + 84
third = len(WORDS) // 3
# rotate the word order per paragraph, so the three blocks do not read as the
# same passage printed three times
para = [WORDS[:third], WORDS[third:2 * third], WORDS[2 * third:]]
para = [para[0], para[1][37:] + para[1][:37], para[2][83:] + para[2][:83]]
y = draw_justified(para[0], y, body_font, text_w)
y += 14
y = draw_justified(para[1], y, body_font, text_w)
y += 14
draw_justified(para[2], y, body_font, text_w)

# folio
folio = "42"
d.text(((W - num_font.getlength(folio)) / 2, H - MARGIN_B + 46), folio, font=num_font, fill=(90, 82, 74))

a = np.asarray(img, dtype=np.float32) / 255.0

# paper: fine grain, a fold shadow in the gutter, and a warm vignette
grain = rng.normal(0.0, 0.012, (H, W)).astype(np.float32)
a = np.clip(a + grain[..., None], 0, 1)

xs = np.linspace(0.0, 1.0, W, dtype=np.float32)
gutter = np.clip(1.0 - xs / 0.10, 0.0, 1.0) ** 1.6 * 0.22
a *= (1.0 - gutter)[None, :, None]

yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
r = np.sqrt(((xx / W) - 0.5) ** 2 + ((yy / H) - 0.5) ** 2)
a *= (1.0 - np.clip((r - 0.35) * 0.22, 0.0, 0.09))[..., None]

img = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
img.save(os.path.join(OUT, "page.jpg"), quality=90, subsampling=0)
print("page.jpg", os.path.getsize(os.path.join(OUT, "page.jpg")), "bytes")

# grain-only normal: paper is flat, this is a whisper of tooth, not a texture
g = np.asarray(img.convert("L"), dtype=np.float32) / 255.0
gy, gx = np.gradient(g)
scale = 6.0
n = np.dstack([-gx * scale, -gy * scale, np.ones_like(g)])
n /= np.linalg.norm(n, axis=2, keepdims=True)
Image.fromarray(((n * 0.5 + 0.5) * 255).astype(np.uint8)).save(
    os.path.join(OUT, "page_nor.jpg"), quality=92
)
print("page_nor.jpg", os.path.getsize(os.path.join(OUT, "page_nor.jpg")), "bytes")
