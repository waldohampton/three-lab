#!/usr/bin/env python3
"""Build the bamboo plank atlas for the lab02 plinth from Poly Haven's
bamboo_veneer (CC0).

Why generate instead of downloading a floor: Poly Haven and AmbientCG both
have bamboo, but every CC0 bamboo material is a wall or a veneer sheet, none is
a strip floor. So the veneer is the wood, and the plank layout is drawn here:
boards run along world X across the platform 3.2 m, 160 mm wide, end joints
staggered, seam lines with a little occlusion, and per plank tint and sheen
jitter so twenty boards do not read as one sheet.

Run:  /usr/bin/python3 tools/make_bamboo_floor.py
Writes lab02/assets/stage/bamboo_floor_{diff,nor,rough}.jpg, and the plinth
top is 3.2 m across with repeat 1, so nothing tiles.
"""

import os
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "lab02/assets/stage/src")
OUT = os.path.join(ROOT, "lab02/assets/stage")

SIZE = 2048            # atlas is 3.2 m square: 640 px per metre
BOARD_M = 0.16         # plank width, metres
BOARDS = 20
PPM = SIZE / 3.2
SEAM_PX = 3
rng = np.random.default_rng(7)


def load(name):
    im = Image.open(os.path.join(SRC, name)).convert("RGB")
    return np.asarray(im, dtype=np.float32) / 255.0


diff = load("diff_2k.jpg")
nor = load("nor_2k.jpg")
rough = load("rough_2k.jpg")
ao = load("ao_2k.jpg")
src_h, src_w = diff.shape[:2]
GLOBAL_MEAN = diff.reshape(-1, 3).mean(axis=0)

# light bamboo, a touch warmer and brighter than the raw veneer
diff = np.clip(diff * np.array([1.06, 1.02, 0.92], dtype=np.float32) + 0.06, 0, 1)

col = np.zeros((SIZE, SIZE, 3), dtype=np.float32)
nrm = np.zeros((SIZE, SIZE, 3), dtype=np.float32)
rgh = np.zeros((SIZE, SIZE), dtype=np.float32)
edge = np.zeros((SIZE, SIZE), dtype=np.float32)   # 1 at a plank edge

board_px = int(round(BOARD_M * PPM))


def crop(oy, ox, flip):
    """A board-sized window of the source texture, wrapped."""
    yy = (np.arange(board_px) + oy) % src_h
    xx = (np.arange(SIZE) + ox) % src_w
    out = diff[np.ix_(yy, xx)]
    n = nor[np.ix_(yy, xx)]
    r = rough[np.ix_(yy, xx)][..., 0]
    a = ao[np.ix_(yy, xx)][..., 0]
    if flip:
        out = out[:, ::-1]
        n = n[:, ::-1]
        r = r[:, ::-1]
        a = a[:, ::-1]
    return out, n, r, a


for b in range(BOARDS):
    y0 = b * board_px
    y1 = min(SIZE, y0 + board_px)
    h = y1 - y0

    # per board sheen; tone is per segment, because tinting a whole row is what
    # makes a procedural floor read as stripes
    sheen = rng.uniform(-0.04, 0.04)

    # end joints, staggered per row so no two rows share a seam
    cuts = [0]
    pos = rng.uniform(0.9, 1.7)
    while pos < 3.2 - 0.55:
        cuts.append(pos)
        pos += rng.uniform(0.9, 1.7)
    cuts.append(3.2)

    for i in range(len(cuts) - 1):
        x0 = int(cuts[i] * PPM)
        x1 = int(cuts[i + 1] * PPM)
        w = x1 - x0
        if w <= 0:
            continue
        oy = int(rng.integers(0, src_h))
        ox = int(rng.integers(0, src_w))
        flip = bool(rng.integers(0, 2))

        c = crop(oy, ox, flip)
        # each board gets its own tone and its own slight grain scale, so the
        # source never repeats the same strip twice across twenty rows
        tint = np.array([1.0 + rng.uniform(-0.022, 0.024) for _ in range(3)], dtype=np.float32)
        if rng.random() < 0.12:
            tint *= 0.94  # the odd darker board, as a real pack ships
        # flatten the source's own banding first: each crop is normalised to
        # the atlas mean, or every row inherits a stripe of the source's colour
        base = c[0][:h, :w]
        m = base.reshape(-1, 3).mean(axis=0) + 1e-6
        base = np.clip(base * (GLOBAL_MEAN / m), 0, 1)
        tile = base * tint
        ntile = c[1][:h, :w] * 2.0 - 1.0   # decode: 0.5 in the file is flat, not 0.5 of a vector
        rtile = c[2][:h, :w] + sheen
        atile = c[3][:h, :w]

        # a little lengthwise shade so no board is a flat slab
        ramp = np.linspace(rng.uniform(-0.03, 0.02), rng.uniform(-0.02, 0.03), w,
                           dtype=np.float32)
        tile = tile * (1.0 + ramp)[None, :, None]

        col[y0:y1, x0:x1] = tile * (0.75 + 0.25 * atile)[..., None]
        nrm[y0:y1, x0:x1] = ntile
        rgh[y0:y1, x0:x1] = rtile

        # long seams along the board ends
        if i > 0:
            edge[y0:y1, max(0, x0 - SEAM_PX):x0 + SEAM_PX] = 1.0

    # the seam between two boards runs the length of the plank
    edge[max(0, y0 - SEAM_PX):y0 + SEAM_PX, :] = 1.0

# occlude and roughen at the edges, then a soft falloff so the seam is not a
# one pixel scratch
soft = np.clip(edge.copy(), 0, 1)
for _ in range(3):
    soft = (soft + np.roll(soft, 1, 0) + np.roll(soft, -1, 0) +
            np.roll(soft, 1, 1) + np.roll(soft, -1, 1)) / 5.0
occl = 1.0 - 0.26 * soft
col = col * occl[..., None]
rgh = np.clip(rgh + 0.12 * soft, 0, 1)
# a bamboo floor is satin, not matte: pull the source roughness down and keep a
# little scatter, or the planks read as vinyl
rgh = np.clip(rgh * 0.72 + 0.06, 0.16, 0.95)

# a groove reads as a normal tilted toward the seam centre
gy, gx = np.gradient(soft)
nrm[..., 0] = np.clip(nrm[..., 0] + gx * 7.0, -1, 1)
nrm[..., 1] = np.clip(nrm[..., 1] + gy * 7.0, -1, 1)
nrm = nrm / np.maximum(np.linalg.norm(nrm, axis=2, keepdims=True), 1e-5)


def save(arr, name, quality=88):
    a = (np.clip(arr, 0, 1) * 255).astype(np.uint8)
    p = os.path.join(OUT, name)
    Image.fromarray(a).save(p, quality=quality, subsampling=0)
    print(name, round(os.path.getsize(p) / 1e6, 2), "MB")


save(col, "bamboo_floor_diff.jpg", 90)
save(nrm * 0.5 + 0.5, "bamboo_floor_nor.jpg", 92)
save(np.repeat(rgh[..., None], 3, axis=2), "bamboo_floor_rough.jpg", 85)
print("planks", BOARDS, "board px", board_px, "ppm", round(PPM, 1))
