"""Builds the furniture, food and toys of the extra tracks. No source files needed; writes raw/models/props.glb.

    blender -b --factory-startup -P tools/build_props.py

Every prop stands on the floor at the origin, in metres. Things on the road (Ramp, Arch, BoxTunnel) are driven through along +X.
The colour of a material called Main can be changed for each copy in make_tracks.mjs.
"""
import math, os, sys

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "raw", "models", "props.glb")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from shapes import *

# --- on the road ---------------------------------------------------------------------------------------
P = []
add(P, prism([(-6, 0), (5.6, 1.9), (6, 1.9), (6, 0)], 10.0), mat=MAIN)
for x in (-2.6, 0.6, 3.8):                                                       # arrows that say: this way
    z = (x + 6) / 11.6 * 1.9 + 0.02
    for s in (-1, 1):
        add(P, box(0.5, 3.4, 0.05), (x - 0.75, s * 1.15, z - 0.12), WHITE, Matrix.Rotation(-math.atan(1.9 / 11.6), 4, "Y") @ Matrix.Rotation(s * 0.72, 4, "Z"))
prop("Ramp", P)

P = []                                                                            # toy bricks, with studs
def brick(at, nx, ny, mat, high=2.4):
    add(P, box(nx * 2 - 0.06, ny * 2 - 0.06, high - 0.04), (at[0], at[1], at[2] + high / 2), mat, bevel=0.08)
    for i in range(nx):
        for k in range(ny):
            add(P, rod(0.6, 0.6, 0.4, 16), (at[0] + (i - (nx - 1) / 2) * 2, at[1] + (k - (ny - 1) / 2) * 2, at[2] + high + 0.18), mat)
for s in (-1, 1):
    for i, m in enumerate((RED, YELLOW, BLUE, GREEN)):
        brick((0, s * 7.6, i * 2.4), 2, 2 if i < 3 else 2, m)
brick((0, 0, 9.6), 2, 10, YELLOW)
brick((0, 0, 12.0), 2, 4, RED)
prop("Arch", P)

P = []
brick((0, 0, 0), 4, 2, MAIN)
prop("Brick", P)
P = []
brick((0, 0, 0), 4, 2, RED), brick((1, 0, 2.4), 3, 2, BLUE), brick((-1, 0, 4.8), 2, 2, YELLOW)
prop("BrickStack", P)

P = []                                                                            # a cereal box lying open at both ends
for y in (-6.3, 6.3):
    add(P, box(17, 0.35, 8.6), (0, y, 4.3), CARD)
add(P, box(17, 12.95, 0.35), (0, 0, 8.7), MAIN)
add(P, box(17, 13.0, 0.06), (0, 0, 0.02), CARD)
paw(P, (0, 0, 8.92), 4.2, WHITE)
for x in (-1, 1):
    add(P, box(4, 12.6, 0.25), (x * 10.2, 0, 9.6), MAIN, Matrix.Rotation(-x * 0.5, 4, "Y"))
    for y in (-1, 1):
        add(P, box(3.6, 0.25, 8.2), (x * 10.0, y * 7.0, 4.2), CARD, Matrix.Rotation(x * y * 0.42, 4, "Z"))
        paw(P, (x * 4.5, y * 6.52, 4.6), 2.3, MAIN, face)
prop("BoxTunnel", P)

# --- kitchen -------------------------------------------------------------------------------------------
P = []
add(P, box(9.4, 9.4, 0.9), (0, 0, 9.4), MAIN, bevel=0.3)
for x in (-1, 1):
    for y in (-1, 1):
        add(P, rod(0.55, 0.75, 9), (x * 3.9, y * 3.9, 4.5), WOOD, smooth=True)
    add(P, rod(0.5, 0.5, 11), (x * 3.9, 4.1, 15), WOOD, smooth=True)
for z in (13.4, 16.4, 19.6):
    add(P, box(8.6, 0.6, 1.5), (0, 4.1, z), WOOD, bevel=0.2)
prop("Chair", P)

for name, flakes in (("CerealA", YELLOW), ("CerealB", PINK)):
    P = []
    add(P, box(6.6, 2.3, 9.6), (0, 0, 4.8), MAIN, bevel=0.06)
    add(P, box(5.6, 0.05, 2.2), (0, -1.17, 7.6), WHITE)
    add(P, rod(2.1, 2.1, 0.06, 32), (0, -1.17, 3.9), WHITE, face)
    paw(P, (0, -1.22, 3.9), 2.0, flakes, face)
    for i in range(5):
        add(P, torus(0.24, 0.1, 14, 6), (-2 + i, -1.2, 7.6), flakes, face, smooth=True)
    prop(name, P)

P = []
add(P, box(3.4, 3.4, 5.4), (0, 0, 2.7), WHITE, bevel=0.06)
add(P, prism([(-1.7, 0), (1.7, 0), (0.12, 1.6), (0.12, 2.3), (-0.12, 2.3), (-0.12, 1.6)], 3.4), (0, 0, 5.4), BLUE)
for y in (-1.72, 1.72):
    add(P, box(3.4, 0.05, 1.5), (0, y, 1.2), BLUE)
paw(P, (0, -1.74, 3.7), 1.7, BLUE, face)
prop("Milk", P)

P = []
add(P, lathe([(1.7, 0), (1.9, 0.15), (2.0, 4.2), (1.75, 4.2), (1.65, 0.5), (0.05, 0.45)]), mat=MAIN, smooth=True)
add(P, rod(1.7, 1.7, 0.05, 28), (0, 0, 3.6), DARK)
add(P, torus(1.15, 0.27, 24, 10), (2.35, 0, 2.2), MAIN, face, smooth=True)
prop("Mug", P)

P = []
add(P, ball(1.6, 28), (0, 0, 1.55), ORANGE, smooth=True), add(P, rod(0.14, 0.1, 0.25, 8), (0, 0, 3.2), GREEN)
prop("Orange", P)
P = []
add(P, lathe([(0.3, 0.12), (0.9, 0), (1.5, 0.8), (1.65, 1.7), (1.35, 2.6), (0.7, 2.85), (0.15, 2.5)], 24), mat=RED, smooth=True)
add(P, rod(0.09, 0.12, 1.0, 8), (0, 0, 2.95), DARK), add(P, box(0.9, 0.5, 0.08), (0.5, 0, 3.2), GREEN, Matrix.Rotation(-0.4, 4, "Y"))
prop("Apple", P)

P = []
for x, y, z, a in ((0, 0, 0, 0.1), (1.9, 0.5, 0, 0.7), (0.7, 1.9, 0, -0.3), (0.8, 0.8, 1.5, 0.4)):
    add(P, box(1.5, 1.5, 1.5), (x - 0.8, y - 0.8, z + 0.75), WHITE, Matrix.Rotation(a, 4, "Z"), bevel=0.1)
prop("Sugar", P)

P = []
add(P, rod(1.1, 1.1, 11), (0, 0, 1.1), WOOD, lay, smooth=True)
for s in (-1, 1):
    add(P, rod(0.42, 0.42, 1.0), (s * 6, 0, 1.1), DARK, lay, smooth=True), add(P, ball(0.75, 16), (s * 7, 0, 1.1), MAIN, Matrix.Diagonal((1.5, 1, 1, 1)), smooth=True)
prop("RollingPin", P)

# --- toys ----------------------------------------------------------------------------------------------
P = []
add(P, lathe([(4.4, 0), (4.6, 0.3), (4.6, 0.9), (4.2, 1.1)]), mat=WOOD, smooth=True), add(P, rod(0.5, 0.5, 11), (0, 0, 6), WOOD, smooth=True), add(P, ball(1.2, 20), (0, 0, 11.6), RED, smooth=True)
for i, m in enumerate((RED, ORANGE, YELLOW, GREEN, BLUE)):
    add(P, torus(2.8 - i * 0.42, 1.05 - i * 0.06), (0, 0, 2.1 + i * 1.85), m, smooth=True)
prop("Rings", P)

P = []
def slice_(k):
    def make(bm):
        n, m = 5, 14
        v = [[bm.verts.new((4 * math.sin(math.pi * b / m) * math.cos((k + a / n) * math.tau / 6), 4 * math.sin(math.pi * b / m) * math.sin((k + a / n) * math.tau / 6), 4 * math.cos(math.pi * b / m))) for b in range(m + 1)] for a in range(n + 1)]
        for a in range(n):
            for b in range(m):
                bm.faces.new((v[a][b], v[a][b + 1], v[a + 1][b + 1], v[a + 1][b]))
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    return make
for k, m in enumerate((RED, WHITE, YELLOW, WHITE, BLUE, WHITE)):
    add(P, slice_(k), (0, 0, 3.95), m, Matrix.Rotation(0.5, 4, "X"), smooth=True)
prop("Ball", P)

P = []
add(P, rod(0.95, 0.95, 9, 20), (0, 0, 0.95), MAIN, lay, smooth=True), add(P, rod(0.75, 0.3, 1.6, 20), (5.3, 0, 0.95), MAIN, lay, smooth=True)
add(P, rod(0.98, 0.98, 6.4, 20), (-0.2, 0, 0.95), WHITE, lay, smooth=True), add(P, rod(1.0, 1.0, 0.4, 20), (2.4, 0, 0.95), MAIN, lay, smooth=True), add(P, rod(1.0, 1.0, 0.4, 20), (-2.8, 0, 0.95), MAIN, lay, smooth=True)
prop("Crayon", P)

P = []
add(P, box(0.9, 3.0, 6.0), (0, 0, 3), WHITE, bevel=0.12), add(P, box(0.96, 2.5, 0.12), (0, 0, 3), DARK)
for x in (-0.46, 0.46):
    for y, z in ((-0.7, 4.2), (0.7, 5.2), (0, 4.7), (-0.7, 1.0), (0.7, 1.9)):
        add(P, rod(0.27, 0.27, 0.06, 14), (x, y, z), DARK, lay)
prop("Domino", P)

# --- bedroom -------------------------------------------------------------------------------------------
P = []
add(P, lathe([(1.0, 0), (1.15, 0.2), (0.8, 1.4), (0.75, 2.6)], 20), mat=STEM, smooth=True), add(P, lathe([(0.7, 2.3), (2.3, 2.5), (2.35, 2.9), (1.8, 3.9), (0.9, 4.5), (0.05, 4.65)], 28), mat=GLOW, smooth=True)
prop("Mushroom", P)

P = []                                                                            # a slipper: sole, padded cover and fluffy rim
add(P, prism([(-4.4, 0), (4.4, 0), (4.6, 0.5), (4.2, 0.9), (-4.2, 0.9), (-4.6, 0.5)], 3.2), mat=DARK)
add(P, ball(1, 24), (1.9, 0, 0.9), MAIN, Matrix.Diagonal((2.9, 1.75, 1.7, 1)), smooth=True), add(P, torus(1.35, 0.42, 24, 8), (-0.6, 0, 1.25), CREAM, Matrix.Rotation(0.9, 4, "Y") @ Matrix.Diagonal((0.85, 1.1, 1, 1)), smooth=True)
prop("Slipper", P)

P = []
for i, (m, w, d, h, a) in enumerate(((BLUE, 8, 5.6, 1.1, 0.05), (RED, 7.2, 5.2, 0.9, -0.12), (GREEN, 6.4, 4.8, 1.2, 0.2))):
    z = (0, 1.1, 2.0)[i]
    t = Matrix.Rotation(a, 4, "Z")
    add(P, box(w, d, 0.14), (0, 0, z + 0.07), m, t), add(P, box(w, d, 0.14), (0, 0, z + h - 0.07), m, t), add(P, box(w - 0.4, d - 0.3, h - 0.26), (0, 0, z + h / 2), CREAM, t), add(P, box(w, 0.2, h), (0, 0, z + h / 2), m, t @ Matrix.Translation((0, d / 2 - 0.1, 0)))
prop("Books", P)

P = []                                                                            # a tipi
for k in range(6):
    a, b = k * math.tau / 6, (k + 1) * math.tau / 6
    if k != 4:                                                                   # the side that is open
        def wall(bm, a=a, b=b):
            v = [bm.verts.new(p) for p in ((11 * math.cos(a), 11 * math.sin(a), 0), (11 * math.cos(b), 11 * math.sin(b), 0), (1.1 * math.cos(b), 1.1 * math.sin(b), 21), (1.1 * math.cos(a), 1.1 * math.sin(a), 21))]
            w = [bm.verts.new(q.co * 0.985) for q in v]
            bm.faces.new(v), bm.faces.new(reversed(w))
        add(P, wall, mat=CREAM if k % 2 else MAIN)
    top = Vector((-1.6 * math.cos(a), -1.6 * math.sin(a), 25))
    foot = Vector((11.2 * math.cos(a), 11.2 * math.sin(a), 0))
    way = top - foot
    add(P, rod(0.32, 0.26, way.length, 10), (foot + top) / 2, WOOD, way.to_track_quat("Z", "Y").to_matrix().to_4x4(), smooth=True)
prop("Tipi", P)

P = []
add(P, box(20, 11, 9), (0, 0, 4.7), MAIN, bevel=0.3), add(P, box(20.6, 11.6, 1.2), (0, 0, 9.7), WOOD, bevel=0.3), add(P, box(20.4, 0.3, 1.0), (0, -5.6, 1.4), WOOD)
paw(P, (0, -5.66, 5.4), 3.6, WHITE, face)
prop("ToyChest", P)

save(OUT)
