"""Procedural CRT TV-head expression masks (original artwork, no external images).

Generates 512x512 white-on-black phosphor masks for a 4:3 physical screen.
All shapes are drawn as signed-distance primitives in *physical* screen units so
that circles stay round once the square texture is stretched over the 4:3
display (texture u covers 4 units, v covers 3 units of the physical screen).

Runs in Blender's bundled Python or any Python 3.9+ with numpy:

    python Tools/TVHead/tv_expressions.py --out SourceArt/TVHead/Expressions

Outputs (deterministic, byte-identical for the same version of this script):
    <id>.png                 full face, eyes open, mouth closed (default frame)
    <id>_open.png            full face, eyes open, mouth open (talk frame)
    <id>_blink.png           full face, eyes closed, mouth closed
    Channels/<id>_channels.png   RGB: R=eyes+brows(+marks), G=mouth closed, B=mouth open
    expression_sheet.png     labelled 2D contact sheet shown at the physical 4:3 ratio
    catalog.json             ids, files, hashes, UV/channel conventions
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import struct
import zlib

import numpy as np

GENERATOR_VERSION = "1.0.0"
SIZE = 512            # output texture size (square)
SS = 2                # supersampling factor
HX = 4.0 / 3.0        # physical half-width  (screen is 4 units x 3 units -> +-1.333 x +-1)
HY = 1.0              # physical half-height
LW = 0.10             # common stroke width (face units, see FACE_SCALE)
BROW_W = 0.088        # brow stroke width
FACE_SCALE = 1.08     # face units -> physical units (1 physical unit = screen height / 2)

EXPRESSION_IDS = [
    "neutral", "happy", "encouraging", "curious",
    "confused", "surprised", "concerned", "apologetic",
]

# --------------------------------------------------------------------------------------
# SDF primitives (physical units, +Y up). Every shape exposes bbox() and sdf(X, Y).
# --------------------------------------------------------------------------------------


class Shape:
    def bbox(self):
        raise NotImplementedError

    def sdf(self, X, Y):
        raise NotImplementedError


class Ellipse(Shape):
    """Filled (rotated) ellipse, approximate SDF (accurate near the boundary)."""

    def __init__(self, cx, cy, rx, ry, rot_deg=0.0):
        self.cx, self.cy, self.rx, self.ry = cx, cy, rx, ry
        self.rot = math.radians(rot_deg)

    def bbox(self):
        r = max(self.rx, self.ry)
        return (self.cx - r, self.cy - r, self.cx + r, self.cy + r)

    def sdf(self, X, Y):
        c, s = math.cos(self.rot), math.sin(self.rot)
        dx, dy = X - self.cx, Y - self.cy
        px = dx * c + dy * s
        py = -dx * s + dy * c
        k0 = np.sqrt((px / self.rx) ** 2 + (py / self.ry) ** 2)
        k1 = np.sqrt((px / self.rx ** 2) ** 2 + (py / self.ry ** 2) ** 2)
        k1 = np.maximum(k1, 1e-9)
        return k0 * (k0 - 1.0) / k1


def _polyline_distance(points, X, Y):
    P = np.asarray(points, dtype=np.float64)
    d = np.full(X.shape, np.inf)
    for i in range(len(P) - 1):
        ax, ay = P[i]
        bx, by = P[i + 1]
        bax, bay = bx - ax, by - ay
        L = bax * bax + bay * bay
        pax, pay = X - ax, Y - ay
        if L < 1e-14:
            h = 0.0
        else:
            h = np.clip((pax * bax + pay * bay) / L, 0.0, 1.0)
        ex, ey = pax - bax * h, pay - bay * h
        d = np.minimum(d, np.sqrt(ex * ex + ey * ey))
    return d


def _bbox_of(points, pad):
    P = np.asarray(points)
    return (P[:, 0].min() - pad, P[:, 1].min() - pad, P[:, 0].max() + pad, P[:, 1].max() + pad)


class Stroke(Shape):
    """Round-capped stroke along a polyline."""

    def __init__(self, points, width=LW, closed=False):
        pts = [tuple(p) for p in points]
        if closed and pts[0] != pts[-1]:
            pts.append(pts[0])
        self.points = pts
        self.r = width * 0.5

    def bbox(self):
        return _bbox_of(self.points, self.r)

    def sdf(self, X, Y):
        return _polyline_distance(self.points, X, Y) - self.r


class Polygon(Shape):
    """Filled simple polygon (even-odd), signed distance."""

    def __init__(self, points):
        pts = [tuple(p) for p in points]
        if pts[0] != pts[-1]:
            pts.append(pts[0])
        self.points = pts

    def bbox(self):
        return _bbox_of(self.points, 0.0)

    def sdf(self, X, Y):
        d = _polyline_distance(self.points, X, Y)
        inside = np.zeros(X.shape, dtype=bool)
        P = self.points
        for i in range(len(P) - 1):
            ax, ay = P[i]
            bx, by = P[i + 1]
            if ay == by:
                continue
            cond = (ay > Y) != (by > Y)
            xint = (bx - ax) * (Y - ay) / (by - ay) + ax
            inside ^= cond & (X < xint)
        return np.where(inside, -d, d)


class Union(Shape):
    def __init__(self, *shapes):
        self.shapes = shapes

    def bbox(self):
        bs = [s.bbox() for s in self.shapes]
        return (min(b[0] for b in bs), min(b[1] for b in bs), max(b[2] for b in bs), max(b[3] for b in bs))

    def sdf(self, X, Y):
        return np.minimum.reduce([s.sdf(X, Y) for s in self.shapes])


class Subtract(Shape):
    """a minus b (bbox of a)."""

    def __init__(self, a, *bs):
        self.a, self.bs = a, bs

    def bbox(self):
        return self.a.bbox()

    def sdf(self, X, Y):
        d = self.a.sdf(X, Y)
        for b in self.bs:
            d = np.maximum(d, -b.sdf(X, Y))
        return d


class Intersect(Shape):
    def __init__(self, a, *bs):
        self.a, self.bs = a, bs

    def bbox(self):
        return self.a.bbox()

    def sdf(self, X, Y):
        d = self.a.sdf(X, Y)
        for b in self.bs:
            d = np.maximum(d, b.sdf(X, Y))
        return d


class HalfPlane(Shape):
    """Region on the left of the directed line p0->p1 is inside (negative)."""

    def __init__(self, p0, p1):
        (x0, y0), (x1, y1) = p0, p1
        dx, dy = x1 - x0, y1 - y0
        L = math.hypot(dx, dy)
        self.nx, self.ny = dy / L, -dx / L  # right-hand normal points outside
        self.x0, self.y0 = x0, y0

    def bbox(self):
        return (-HX, -HY, HX, HY)

    def sdf(self, X, Y):
        return (X - self.x0) * self.nx + (Y - self.y0) * self.ny


# --------------------------------------------------------------------------------------
# Curve helpers (physical units)
# --------------------------------------------------------------------------------------


def arc(cx, cy, rx, ry, a0, a1, n=48, rot_deg=0.0):
    rot = math.radians(rot_deg)
    c, s = math.cos(rot), math.sin(rot)
    pts = []
    for i in range(n + 1):
        a = math.radians(a0 + (a1 - a0) * i / n)
        x, y = rx * math.cos(a), ry * math.sin(a)
        pts.append((cx + x * c - y * s, cy + x * s + y * c))
    return pts


def qbez(p0, p1, p2, n=32):
    pts = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        pts.append((u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
                    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]))
    return pts


def wave(cx, cy, half_w, amp, periods, n=64, rot_deg=0.0):
    rot = math.radians(rot_deg)
    c, s = math.cos(rot), math.sin(rot)
    pts = []
    for i in range(n + 1):
        t = i / n
        x = -half_w + 2 * half_w * t
        y = amp * math.sin(2 * math.pi * periods * t)
        pts.append((cx + x * c - y * s, cy + x * s + y * c))
    return pts


def mirror_x(points):
    return [(-x, y) for x, y in points]


# --------------------------------------------------------------------------------------
# Canvas
# --------------------------------------------------------------------------------------


class Canvas:
    def __init__(self, size=SIZE, ss=SS):
        self.size, self.ss = size, ss
        self.n = size * ss
        self.a = np.zeros((self.n, self.n), dtype=np.float64)
        idx = (np.arange(self.n) + 0.5) / self.n
        # sample positions in face units (shapes are authored in face units)
        self.xs = (idx - 0.5) * 2 * HX / FACE_SCALE
        self.ys = (0.5 - idx) * 2 * HY / FACE_SCALE          # row 0 is the TOP of the screen
        self.px = 0.5 * (2 * HX / self.n + 2 * HY / self.n) / FACE_SCALE

    def _window(self, bbox):
        x0, y0, x1, y1 = (v * FACE_SCALE for v in bbox)   # face units -> physical units
        c0 = max(0, int(math.floor((x0 + HX) / (2 * HX) * self.n)) - 3)
        c1 = min(self.n, int(math.ceil((x1 + HX) / (2 * HX) * self.n)) + 3)
        r0 = max(0, int(math.floor((HY - y1) / (2 * HY) * self.n)) - 3)
        r1 = min(self.n, int(math.ceil((HY - y0) / (2 * HY) * self.n)) + 3)
        if c1 <= c0 or r1 <= r0:
            return None, None, None
        X, Y = np.meshgrid(self.xs[c0:c1], self.ys[r0:r1])
        return (slice(r0, r1), slice(c0, c1)), X, Y

    def _cov(self, shape):
        sl, X, Y = self._window(shape.bbox())
        if sl is None:
            return None, None
        return sl, np.clip(0.5 - shape.sdf(X, Y) / self.px, 0.0, 1.0)

    def add(self, *shapes):
        for shape in shapes:
            sl, cov = self._cov(shape)
            if sl is not None:
                self.a[sl] = np.maximum(self.a[sl], cov)
        return self

    def merge(self, other):
        self.a = np.maximum(self.a, other.a)
        return self

    def to_u8(self):
        s = self.ss
        a = self.a.reshape(self.size, s, self.size, s).mean(axis=(1, 3))
        return np.round(np.clip(a, 0, 1) * 255).astype(np.uint8)


# --------------------------------------------------------------------------------------
# Face parts
# --------------------------------------------------------------------------------------

EX = 0.55     # eye centre |X|
EY = 0.14     # eye centre Y
ERX = 0.165   # eye radius X
ERY = 0.255   # eye radius Y
MY = -0.47    # mouth centre Y


def oval_eye(cx, cy, rx=ERX, ry=ERY, glint=True, cuts=()):
    eye = Ellipse(cx, cy, rx, ry)
    holes = list(cuts)
    if glint:
        holes.append(Ellipse(cx + rx * 0.36, cy + ry * 0.40, rx * 0.30, rx * 0.30))
    return Subtract(eye, *holes) if holes else eye


def lid_line(cx, cy, w=0.36, sag=0.06):
    """Closed eye: gentle downward-curving lid line."""
    return Stroke(qbez((cx - w / 2, cy + sag * 0.3), (cx, cy - sag), (cx + w / 2, cy + sag * 0.3)), LW)


def happy_eye(cx, cy):
    return Stroke(arc(cx, cy - 0.10, 0.185, 0.19, 12, 168, 40), LW)


def smile_arc(cx, cy, rx, ry, a0=200, a1=340, width=LW):
    return Stroke(arc(cx, cy, rx, ry, a0, a1, 48), width)


def d_mouth(cx, top_y, half_w, depth, top_sag=0.03, width=LW):
    """Open smiling mouth: slightly curved top edge + deep lower curve (outline)."""
    top = qbez((-half_w + cx, top_y), (cx, top_y - top_sag * 2), (half_w + cx, top_y), 24)
    bottom = arc(cx, top_y, half_w, depth, 360, 180, 40)  # right -> left through the bottom
    pts = top + bottom[1:]
    return Stroke(pts, width, closed=True)


def frown_open(cx, cy, half_w, height, width=LW):
    """Open worried mouth: arch on top, gently curved base."""
    top = arc(cx, cy, half_w, height, 180, 0, 32)   # left -> right over the top
    base = qbez((cx + half_w, cy), (cx, cy + height * 0.18), (cx - half_w, cy), 16)
    return Stroke(top + base[1:], width, closed=True)


def ring(cx, cy, rx, ry, rot_deg=0.0, width=LW):
    return Stroke(arc(cx, cy, rx, ry, 0, 360, 72, rot_deg), width, closed=True)


def sweat_drop(cx, cy, r):
    # Round bottom from the upper-left tangent point, CCW through the bottom, to the
    # upper-right tangent point; the tip sits 2.3 r above the centre (tangent at +-64 deg).
    pts = arc(cx, cy, r, r, 154, 386, 40)
    tip = (cx, cy + r * 2.3)
    return Polygon(pts + [tip])


# --------------------------------------------------------------------------------------
# Expression definitions -> layers
# Each returns dict(eyes=[shapes], blink=[shapes], mouth_closed=[...], mouth_open=[...]).
# Brows and accent marks belong to both eye layers so they persist while blinking.
# --------------------------------------------------------------------------------------


def _layers_neutral():
    eyes = [oval_eye(-EX, EY), oval_eye(EX, EY)]
    blink = [lid_line(-EX, EY - 0.02), lid_line(EX, EY - 0.02)]
    mouth_c = [Stroke(qbez((-0.21, MY + 0.01), (0.0, MY - 0.05), (0.21, MY + 0.01)), LW)]
    mouth_o = [ring(0.0, MY - 0.01, 0.15, 0.115)]
    return dict(eyes=eyes, blink=blink, mouth_closed=mouth_c, mouth_open=mouth_o)


def _layers_happy():
    eyes = [happy_eye(-EX, EY), happy_eye(EX, EY)]
    mouth_c = [smile_arc(0.0, MY + 0.17, 0.40, 0.25, 198, 342)]
    mouth_o = [d_mouth(0.0, MY + 0.12, 0.40, 0.34)]
    return dict(eyes=eyes, blink=list(eyes), mouth_closed=mouth_c, mouth_open=mouth_o)


def _layers_encouraging():
    def eye(cx):
        lower_lid = Ellipse(cx, EY - 0.37, 0.34, 0.215)   # smiling lower lid (cheek push)
        return oval_eye(cx, EY + 0.01, ERX + 0.005, ERY + 0.01, cuts=(lower_lid,))
    brows = [Stroke(arc(cx, EY + 0.36, 0.17, 0.075, 35, 145, 24), BROW_W) for cx in (-EX, EX)]
    eyes = [eye(-EX), eye(EX)] + brows
    blink = [Stroke(arc(cx, EY - 0.08, 0.185, 0.15, 15, 165, 32), LW) for cx in (-EX, EX)] + brows
    mouth_c = [smile_arc(0.0, MY + 0.12, 0.29, 0.17, 202, 338)]
    mouth_o = [d_mouth(0.0, MY + 0.08, 0.29, 0.25)]
    return dict(eyes=eyes, blink=blink, mouth_closed=mouth_c, mouth_open=mouth_o)


def _layers_curious():
    sx, sy = 0.035, 0.02    # gaze shifted slightly toward the raised brow
    brows = [
        Stroke(qbez((-EX - 0.17, EY + 0.33), (-EX, EY + 0.35), (-EX + 0.16, EY + 0.32)), BROW_W),
        Stroke(arc(EX + sx, EY + 0.47, 0.175, 0.11, 18, 162, 28), BROW_W),
    ]
    eyes = [oval_eye(-EX + sx, EY + sy), oval_eye(EX + sx, EY + sy + 0.02, ERX + 0.01, ERY + 0.02)] + brows
    blink = [lid_line(-EX + sx, EY), lid_line(EX + sx, EY + 0.01)] + brows
    mouth_c = [Stroke(qbez((-0.05, MY - 0.03), (0.10, MY - 0.06), (0.25, MY + 0.04)), LW)]
    mouth_o = [ring(0.11, MY - 0.01, 0.095, 0.085)]
    return dict(eyes=eyes, blink=blink, mouth_closed=mouth_c, mouth_open=mouth_o)


def _layers_confused():
    # "o_O": small left eye, big right eye; one brow raised, the other furrowed.
    brows = [
        Stroke(arc(-EX, EY + 0.40, 0.15, 0.08, 20, 160, 24), BROW_W),
        Stroke(qbez((EX - 0.19, EY + 0.25), (EX, EY + 0.33), (EX + 0.18, EY + 0.40)), BROW_W),
    ]
    eyes = [oval_eye(-EX, EY - 0.01, 0.115, 0.165), oval_eye(EX, EY + 0.02, 0.19, 0.285)] + brows
    blink = [lid_line(-EX, EY - 0.03, 0.28), lid_line(EX, EY - 0.01, 0.40)] + brows
    mouth_c = [Stroke(wave(0.02, MY, 0.27, 0.045, 2.0, 64, -8.0), LW)]
    mouth_o = [ring(0.03, MY - 0.01, 0.13, 0.085, 14.0)]
    return dict(eyes=eyes, blink=blink, mouth_closed=mouth_c, mouth_open=mouth_o)


def _layers_surprised():
    def eye(cx):
        return Union(ring(cx, EY + 0.03, 0.19, 0.275), Ellipse(cx, EY + 0.03, 0.075, 0.075))
    brows = [Stroke(arc(cx, EY + 0.50, 0.17, 0.09, 25, 155, 24), BROW_W) for cx in (-EX, EX)]
    eyes = [eye(-EX), eye(EX)] + brows
    blink = [lid_line(-EX, EY), lid_line(EX, EY)] + brows
    mouth_c = [ring(0.0, MY - 0.04, 0.085, 0.11)]
    mouth_o = [ring(0.0, MY - 0.06, 0.135, 0.185)]
    return dict(eyes=eyes, blink=blink, mouth_closed=mouth_c, mouth_open=mouth_o)


def _layers_concerned():
    def eye(cx, side):
        # Upper lid slopes down toward the outer corner (worried), eye stays open and attentive.
        inner = cx - side * 0.25
        outer = cx + side * 0.25
        lid = HalfPlane((outer, EY + 0.04), (inner, EY + 0.33)) if side > 0 else \
            HalfPlane((inner, EY + 0.33), (outer, EY + 0.04))
        return Intersect(oval_eye(cx, EY - 0.01), lid)
    left_brow = qbez((-EX - 0.18, EY + 0.25), (-EX, EY + 0.37), (-EX + 0.17, EY + 0.44))
    brows = [Stroke(left_brow, BROW_W), Stroke(mirror_x(left_brow), BROW_W)]
    eyes = [eye(-EX, -1), eye(EX, 1)] + brows
    blink = [lid_line(-EX, EY - 0.04), lid_line(EX, EY - 0.04)] + brows
    mouth_c = [Stroke(arc(0.0, MY - 0.10, 0.18, 0.10, 18, 162, 32), LW)]
    mouth_o = [frown_open(0.0, MY - 0.11, 0.16, 0.15)]
    return dict(eyes=eyes, blink=blink, mouth_closed=mouth_c, mouth_open=mouth_o)


def _layers_apologetic():
    ey = EY - 0.10   # gaze lowered

    def eye(cx, side):
        # Half-lowered lids, outer corner drooping: only the lower part of the eye shows.
        inner = cx - side * 0.25
        outer = cx + side * 0.25
        lid = HalfPlane((outer, ey - 0.02), (inner, ey + 0.06)) if side > 0 else \
            HalfPlane((inner, ey + 0.06), (outer, ey - 0.02))
        return Intersect(Ellipse(cx, ey, ERX + 0.005, 0.20), lid)
    left_brow = qbez((-EX - 0.17, EY + 0.12), (-EX, EY + 0.21), (-EX + 0.16, EY + 0.32))
    brows = [Stroke(left_brow, BROW_W), Stroke(mirror_x(left_brow), BROW_W)]
    drop = sweat_drop(EX + 0.37, EY + 0.17, 0.065)
    eyes = [eye(-EX, -1), eye(EX, 1)] + brows + [drop]
    blink = [lid_line(-EX, ey - 0.03, 0.34, 0.05), lid_line(EX, ey - 0.03, 0.34, 0.05)] + brows + [drop]
    mouth_c = [Stroke(qbez((-0.13, MY - 0.13), (0.0, MY - 0.07), (0.13, MY - 0.13)), LW)]
    mouth_o = [ring(0.0, MY - 0.12, 0.085, 0.07)]
    return dict(eyes=eyes, blink=blink, mouth_closed=mouth_c, mouth_open=mouth_o)


DEFINITIONS = {
    "neutral": dict(fn=_layers_neutral, label="Neutral",
                    intent="calm information delivery; default / uncertain judgement",
                    design="relaxed filled oval eyes with glints, short soft mouth line, no brows"),
    "happy": dict(fn=_layers_happy, label="Happy",
                  intent="joy, thanks",
                  design="closed '^ ^' arc eyes, wide smile; talk frame is an open D-shaped grin"),
    "encouraging": dict(fn=_layers_encouraging, label="Encouraging",
                        intent="cheering on, reassurance",
                        design="open bright eyes lifted by smiling lower lids, softly raised brows, gentle smile"),
    "curious": dict(fn=_layers_curious, label="Curious",
                    intent="interest, exploratory question",
                    design="equal open eyes glancing up-right, ONE brow arched high (other level), small rising half-smile"),
    "confused": dict(fn=_layers_confused, label="Confused",
                     intent="lack of understanding, asking again",
                     design="mismatched o_O eye sizes, one brow up / one furrowed, tilted wavy mouth"),
    "surprised": dict(fn=_layers_surprised, label="Surprised",
                      intent="sudden surprise",
                      design="wide ring eyes with small pupils, both brows high, round O mouth"),
    "concerned": dict(fn=_layers_concerned, label="Concerned",
                      intent="worry, cautioning the player",
                      design="fully open attentive eyes with worried slanted lids, inner brows raised, small frown / small open mouth"),
    "apologetic": dict(fn=_layers_apologetic, label="Apologetic",
                       intent="apology, regret",
                       design="half-lowered downcast eyes, low sad brows, sweat drop, tiny low mouth"),
}


def render_layers(expr_id):
    spec = DEFINITIONS[expr_id]["fn"]()
    out = {}
    for key in ("eyes", "blink", "mouth_closed", "mouth_open"):
        c = Canvas()
        c.add(*spec[key])
        out[key] = c
    return out


# --------------------------------------------------------------------------------------
# PNG I/O (pure python, deterministic)
# --------------------------------------------------------------------------------------


def write_png(path, arr):
    arr = np.ascontiguousarray(arr, dtype=np.uint8)
    h, w = arr.shape[:2]
    if arr.ndim == 2:
        color_type = 0
    elif arr.shape[2] == 3:
        color_type = 2
    elif arr.shape[2] == 4:
        color_type = 6
    else:
        raise ValueError("unsupported channel count")
    raw = b"".join(b"\x00" + arr[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    data = b"\x89PNG\r\n\x1a\n"
    data += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, color_type, 0, 0, 0))
    data += chunk(b"IDAT", zlib.compress(raw, 9))
    data += chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)
    return hashlib.sha256(data).hexdigest()


# --------------------------------------------------------------------------------------
# Contact sheet with a tiny built-in 5x7 font (labels only)
# --------------------------------------------------------------------------------------

_FONT = {
    "a": [".....", ".....", ".###.", "....#", ".####", "#...#", ".####"],
    "b": ["#....", "#....", "####.", "#...#", "#...#", "#...#", "####."],
    "c": [".....", ".....", ".###.", "#....", "#....", "#....", ".###."],
    "d": ["....#", "....#", ".####", "#...#", "#...#", "#...#", ".####"],
    "e": [".....", ".....", ".###.", "#...#", "#####", "#....", ".###."],
    "f": ["..##.", ".#...", "###..", ".#...", ".#...", ".#...", ".#..."],
    "g": [".....", ".....", ".####", "#...#", "#...#", "#...#", ".####", "....#", ".###."],
    "h": ["#....", "#....", "####.", "#...#", "#...#", "#...#", "#...#"],
    "i": ["..#..", ".....", ".##..", "..#..", "..#..", "..#..", ".###."],
    "k": ["#....", "#....", "#..#.", "#.#..", "##...", "#.#..", "#..#."],
    "l": [".##..", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
    "m": [".....", ".....", "##.#.", "#.#.#", "#.#.#", "#.#.#", "#.#.#"],
    "n": [".....", ".....", "####.", "#...#", "#...#", "#...#", "#...#"],
    "o": [".....", ".....", ".###.", "#...#", "#...#", "#...#", ".###."],
    "p": [".....", ".....", "####.", "#...#", "#...#", "#...#", "####.", "#....", "#...."],
    "r": [".....", ".....", "#.##.", "##..#", "#....", "#....", "#...."],
    "s": [".....", ".....", ".####", "#....", ".###.", "....#", "####."],
    "t": [".#...", ".#...", "####.", ".#...", ".#...", ".#..#", "..##."],
    "u": [".....", ".....", "#...#", "#...#", "#...#", "#..##", ".##.#"],
    "y": [".....", ".....", "#...#", "#...#", "#...#", "#...#", ".####", "....#", ".###."],
    " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
    "_": [".....", ".....", ".....", ".....", ".....", ".....", "#####"],
}


def _draw_text(img, text, x, y, scale, color):
    cx = x
    for ch in text.lower():
        glyph = _FONT.get(ch, _FONT[" "])
        for gy, row in enumerate(glyph):
            for gx, cell in enumerate(row):
                if cell == "#":
                    img[y + gy * scale:y + (gy + 1) * scale, cx + gx * scale:cx + (gx + 1) * scale] = color
        cx += 6 * scale


def _text_width(text, scale):
    return len(text) * 6 * scale - scale


def _resize_43(mask_u8, tw, th):
    """Resample a square mask to a tw x th tile (shows the physical 4:3 look)."""
    m = mask_u8.astype(np.float64) / 255.0
    h, w = m.shape
    # box-filter down by integer factors first, then separable linear interpolation
    fy = max(1, h // th)
    fx = max(1, w // tw)
    m = m[: h - h % fy, : w - w % fx].reshape(h // fy, fy, w // fx, fx).mean(axis=(1, 3))
    h, w = m.shape
    ys = (np.arange(th) + 0.5) * h / th - 0.5
    xs = (np.arange(tw) + 0.5) * w / tw - 0.5
    y0 = np.clip(np.floor(ys).astype(int), 0, h - 1)
    x0 = np.clip(np.floor(xs).astype(int), 0, w - 1)
    y1 = np.clip(y0 + 1, 0, h - 1)
    x1 = np.clip(x0 + 1, 0, w - 1)
    wy = np.clip(ys - y0, 0, 1)[:, None]
    wx = np.clip(xs - x0, 0, 1)[None, :]
    top = m[y0][:, x0] * (1 - wx) + m[y0][:, x1] * wx
    bot = m[y1][:, x0] * (1 - wx) + m[y1][:, x1] * wx
    return top * (1 - wy) + bot * wy


def build_sheet(frames_by_id, path):
    rows = [("closed", "closed"), ("open", "open"), ("blink", "blink")]
    tw, th, pad, label_h, side = 240, 180, 14, 34, 96
    cols = len(EXPRESSION_IDS)
    W = side + cols * (tw + pad) + pad
    H = label_h + len(rows) * (th + pad) + pad
    img = np.zeros((H, W, 3), dtype=np.uint8)
    img[:] = (18, 20, 22)
    bg = np.array([10, 22, 24], dtype=np.float64)
    fg = np.array([120, 255, 228], dtype=np.float64)
    for ci, eid in enumerate(EXPRESSION_IDS):
        x = side + pad + ci * (tw + pad)
        lw = _text_width(eid, 2)
        _draw_text(img, eid, x + (tw - lw) // 2, 10, 2, (200, 205, 200))
        for ri, (key, name) in enumerate(rows):
            y = label_h + pad + ri * (th + pad)
            m = _resize_43(frames_by_id[eid][key], tw, th)[..., None]
            tile = bg * (1 - m) + fg * m
            img[y:y + th, x:x + tw] = np.round(tile).astype(np.uint8)
            if ci == 0:
                _draw_text(img, name, 12, y + th // 2 - 7, 2, (170, 175, 170))
    return write_png(path, img)


# --------------------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------------------


def generate(out_dir):
    out_dir = os.path.abspath(out_dir)
    os.makedirs(os.path.join(out_dir, "Channels"), exist_ok=True)
    catalog_entries = []
    frames_by_id = {}
    for eid in EXPRESSION_IDS:
        layers = render_layers(eid)
        eyes = layers["eyes"].to_u8()
        blink = layers["blink"].to_u8()
        mc = layers["mouth_closed"].to_u8()
        mo = layers["mouth_open"].to_u8()
        closed = np.maximum(eyes, mc)
        opened = np.maximum(eyes, mo)
        blinked = np.maximum(blink, mc)
        frames_by_id[eid] = dict(closed=closed, open=opened, blink=blinked)
        files = {
            "closed": f"{eid}.png",
            "open": f"{eid}_open.png",
            "blink": f"{eid}_blink.png",
            "channels": f"Channels/{eid}_channels.png",
        }
        hashes = {
            "closed": write_png(os.path.join(out_dir, files["closed"]), closed),
            "open": write_png(os.path.join(out_dir, files["open"]), opened),
            "blink": write_png(os.path.join(out_dir, files["blink"]), blinked),
            "channels": write_png(os.path.join(out_dir, files["channels"]), np.stack([eyes, mc, mo], axis=-1)),
        }
        d = DEFINITIONS[eid]
        coverage = float((closed > 127).mean())
        union = np.maximum(np.maximum(closed, opened), blinked)
        rows, cols = np.nonzero(union > 8)
        bounds_uv = {"u": [round(cols.min() / SIZE, 4), round((cols.max() + 1) / SIZE, 4)],
                     "v": [round(1 - (rows.max() + 1) / SIZE, 4), round(1 - rows.min() / SIZE, 4)]}
        catalog_entries.append({
            "id": eid,
            "label": d["label"],
            "intent": d["intent"],
            "design": d["design"],
            "files": files,
            "sha256": hashes,
            "lit_fraction_closed": round(coverage, 4),
            "content_bounds_uv": bounds_uv,
        })
    sheet_hash = build_sheet(frames_by_id, os.path.join(out_dir, "expression_sheet.png"))
    catalog = {
        "schema": "tvhead.expression_catalog.v1",
        "generator": {"script": "Tools/TVHead/tv_expressions.py", "version": GENERATOR_VERSION,
                      "provenance": "Original procedural vector (SDF) artwork made for this project with Python/numpy; "
                                    "no external images or image-generation models."},
        "default_expression": "neutral",
        "expression_ids": EXPRESSION_IDS,
        "texture": {
            "size": [SIZE, SIZE],
            "format": "PNG 8-bit grayscale (frames) / PNG 8-bit RGB (channels)",
            "values": "0 = unlit background, 255 = lit phosphor; anti-aliased edges",
            "color_space": "linear data mask: import with sRGB OFF (Unreal) / Non-Color (Blender)",
            "suggested_unreal_settings": {"compression": "Masks or Grayscale", "mip_gen": "FromTextureGroup",
                                          "texture_group": "UI or World", "address": "Clamp"},
        },
        "screen": {
            "mesh": "TVHead_Screen (material slot M_TVHead_Display, UV channel 0)",
            "physical_size_m": [0.300, 0.225],
            "physical_aspect": "4:3",
            "uv_convention": "UV0 is a planar projection of the visible screen: u 0->1 = screen left->right "
                             "as seen from the front, v 0->1 = bottom->top (Blender convention). PNG row 0 is "
                             "the top of the screen. Upright orientation was verified in Blender only. "
                             "Verify the face orientation after Unreal import before adding any material V flip.",
            "pixel_aspect": "Square texture stretched over a 4:3 screen: one texel is 4/3 wider than tall. "
                            "Artwork is pre-compensated (drawn in physical units), do not rescale U in the material.",
            "rounded_corner_radius_m": 0.024,
            "safe_area_uv": {"u": [0.06, 0.94], "v": [0.08, 0.92]},
        },
        "frames": {
            "closed": "eyes open + mouth closed (idle / between syllables)",
            "open": "eyes open + mouth open (speech amplitude above threshold)",
            "blink": "eyes closed + mouth closed (short blink, ~120 ms)",
        },
        "channels": {
            "file": "Channels/<id>_channels.png",
            "R": "eyes + brows + accent marks (eyes open)",
            "G": "mouth closed",
            "B": "mouth open",
            "compose": "face = max(R, lerp(G, B, mouth_open)); for blink swap to <id>_blink.png",
        },
        "layout_physical_units": {
            "units": "screen half-height = 1, half-width = 4/3, origin = screen centre, +Y up",
            "eye_centres": [[round(-EX * FACE_SCALE, 4), round(EY * FACE_SCALE, 4)],
                            [round(EX * FACE_SCALE, 4), round(EY * FACE_SCALE, 4)]],
            "mouth_centre": [0.0, round(MY * FACE_SCALE, 4)],
            "stroke_width": round(LW * FACE_SCALE, 4),
            "eye_centres_uv": [[round(0.5 - EX * FACE_SCALE / (2 * HX), 4), round(0.5 + EY * FACE_SCALE / 2, 4)],
                               [round(0.5 + EX * FACE_SCALE / (2 * HX), 4), round(0.5 + EY * FACE_SCALE / 2, 4)]],
            "mouth_centre_uv": [0.5, round(0.5 + MY * FACE_SCALE / 2, 4)],
        },
        "expressions": catalog_entries,
        "contact_sheet": {"file": "expression_sheet.png", "sha256": sheet_hash,
                          "note": "2D masks shown at the physical 4:3 ratio, tinted teal for review only"},
    }
    with open(os.path.join(out_dir, "catalog.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(catalog, f, indent=2, ensure_ascii=False)
        f.write("\n")
    return catalog


def _main():
    here = os.path.dirname(os.path.abspath(__file__))
    default_out = os.path.normpath(os.path.join(here, "..", "..", "SourceArt", "TVHead", "Expressions"))
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=default_out)
    args = ap.parse_args()
    cat = generate(args.out)
    print(f"wrote {len(cat['expressions'])} expressions to {args.out}")


if __name__ == "__main__":
    _main()
