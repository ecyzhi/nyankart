"""Builds the rooms of the extra tracks: a kitchen, a bedroom and an attic. Writes raw/models/room_<name>.glb.

    blender -b --factory-startup -P tools/build_rooms.py [-- kitchen bedroom attic]

Written in the game's directions: x to the right, z towards the viewer, heights up, metres. Rooms are 17 times life size.
Things whose name starts with Air can't be bumped into. Materials called S_<cloth or wood>_... get that texture in the game.
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from shapes import *

RAW = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "raw", "models")
G = lambda x, z, h=0.0: (x, -z, h)
turn = lambda degrees: Matrix.Rotation(math.radians(degrees), 4, "Z")
S = lambda kind, name, color, rough=0.6, **more: paint(f"S_{kind}_{name}", color, rough, **more)
GLASSY = paint("RoomGlow", "FFE3B0", 0.5, glow=1.6)


def sheet(outline, holes, place):
    """A flat wall with openings. Outlines are lists of (along, up); `place` puts such a point into the room."""
    def make(bm):
        edges = []
        for loop in [outline] + holes:
            v = [bm.verts.new(place(*p)) for p in loop]
            edges += [bm.edges.new((v[i], v[(i + 1) % len(v)])) for i in range(len(v))]
        bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=edges)
    return make


def face_to(bm_make, point):
    """Turns all faces of a flat shape towards a point, so that it is seen and lit from there."""
    def make(bm):
        bm_make(bm)
        bm.normal_update()
        for f in bm.faces:
            if f.normal.dot(Vector(point) - f.calc_center_median()) < 0:
                f.normal_flip()
    return make


def window(P, frame, place, hole, mid, depth=1.8, bars=(1, 2), round_=False):
    """The inside of an opening, its frame and glazing bars. place(along, up, outwards)."""
    n = len(hole)
    def reveal(bm):
        a, b = [bm.verts.new(place(*p, 0)) for p in hole], [bm.verts.new(place(*p, depth)) for p in hole]
        for i in range(n):
            bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
    add(P, face_to(reveal, mid), mat=frame)
    xs, ys = [p[0] for p in hole], [p[1] for p in hole]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    def bar(a, b, w=0.55):
        A, B, O = Vector(place(*a, depth * 0.6)), Vector(place(*b, depth * 0.6)), Vector(place(*a, depth * 0.6 + 1)) - Vector(place(*a, depth * 0.6))
        way = B - A
        side = way.cross(O).normalized()
        m = Matrix((side, O.normalized(), way.normalized())).transposed().to_4x4()
        add(P, box(w, 0.7, way.length), (A + B) / 2, frame, m)
    for i in range(1, bars[0] + 1):
        x = x0 + (x1 - x0) * i / (bars[0] + 1)
        bar((x, y0), (x, y1))
    for i in range(1, bars[1] + 1):
        y = y0 + (y1 - y0) * i / (bars[1] + 1)
        bar((x0, y), (x1, y))
    for i in range(n):
        if not round_ or i % 2 == 0:
            bar(hole[i], hole[(i + (2 if round_ else 1)) % n], 0.9)


def room(corners, height, wall, trim, ceiling, openings, skirting=2.2, floor=None, tops=None):
    """Walls round a floor plan [(x, z)...], going round clockwise on the map. openings: {wall number: [(from, sill, width, height)...]}"""
    n, mid = len(corners), (sum(c[0] for c in corners) / len(corners), sum(c[1] for c in corners) / len(corners))
    walls, trims = [], []
    for i in range(n):
        (ax, az), (bx, bz) = corners[i], corners[(i + 1) % n]
        long = math.hypot(bx - ax, bz - az)
        ux, uz = (bx - ax) / long, (bz - az) / long
        ox, oz = uz, -ux                                                         # outwards
        def place(s, h, out=0.0, ax=ax, az=az, ux=ux, uz=uz, ox=ox, oz=oz):
            return G(ax + ux * s + ox * out, az + uz * s + oz * out, h)
        inside = place(long / 2, height / 2, -5)
        top = tops[i] if tops else [(long, height), (0, height)]
        holes = []
        for o in openings.get(i, []):
            if callable(o):
                holes.append(o(long))
            else:
                s, sill, w, h = o
                holes.append([(s, sill), (s + w, sill), (s + w, sill + h), (s, sill + h)])
        add(walls, face_to(sheet([(0, 0), (long, 0)] + top, holes, place), inside), mat=wall)
        for hole in holes:
            window(trims, trim, place, hole, place(sum(p[0] for p in hole) / len(hole), sum(p[1] for p in hole) / len(hole), 0.9), round_=len(hole) > 8, bars=(1, 1) if len(hole) > 8 else (2, 2))
            if len(hole) == 4:
                xs, y = [p[0] for p in hole], min(p[1] for p in hole)
                a = math.degrees(math.atan2(-uz, ux))
                add(trims, box(max(xs) - min(xs) + 3, 1.8, 0.7), place((min(xs) + max(xs)) / 2, y - 0.35, -0.7), trim, turn(a), bevel=0.15)
        if skirting:
            add(trims, box(long, 0.5, skirting), place(long / 2, skirting / 2, -0.25), trim, turn(math.degrees(math.atan2(-uz, ux))))
    prop("Walls", walls)
    prop("Trims", trims)
    ground = [bm_v for bm_v in corners]
    def flat(h):
        return lambda bm: (bmesh.ops.triangulate(bm, faces=[bm.faces.new([bm.verts.new(G(x, z, h)) for x, z in ground])]))
    F = []
    add(F, face_to(flat(0), G(*mid, 20)), mat=FLOOR)
    prop("Floor", F)
    if ceiling:
        C = []
        add(C, face_to(flat(height), G(*mid, 20)), mat=ceiling)
        prop("AirCeiling", C)


FLOOR = paint("Floor", "B08050", 0.4)


def curtain(P, x, z, facing, wide, low, high, cloth):
    """A hanging cloth in folds; `facing` is the way its front looks, in degrees."""
    def make(bm):
        n, rows = 40, 6
        v = [[None] * (rows + 1) for _ in range(n + 1)]
        for i in range(n + 1):
            for k in range(rows + 1):
                t, u = i / n - 0.5, k / rows
                pinch = 1 - 0.35 * math.exp(-((u - 0.42) / 0.16) ** 2)
                v[i][k] = bm.verts.new((t * wide * pinch, 0.7 * math.sin(i * 1.45) * (0.7 + 0.3 * u), low + (high - low) * u))
        for i in range(n):
            for k in range(rows):
                bm.faces.new((v[i][k], v[i + 1][k], v[i + 1][k + 1], v[i][k + 1]))
        for f in list(bm.faces):                                                 # both sides
            bm.faces.new([bm.verts.new(q.co + Vector((0, 0.06, 0))) for q in reversed(f.verts)])
    add(P, make, G(x, z), cloth, turn(facing), smooth=True)


def door(P, x, z, facing, panel, trim, wide=15, high=35):
    t = turn(facing)
    put = lambda dx, h, dy=0.0: Vector(G(x, z, h)) + (t @ Vector((dx, dy, 0)))
    for s in (-1, 1):
        add(P, box(1.6, 1.2, high + 1.6), put(s * (wide / 2 + 0.8), (high + 1.6) / 2, -0.2), trim, t, bevel=0.15)
    add(P, box(wide + 3.2, 1.2, 1.6), put(0, high + 0.8, -0.2), trim, t, bevel=0.15), add(P, box(wide, 0.7, high), put(0, high / 2, -0.1), panel, t)
    for h, tall in ((8.5, 11), (24, 15)):
        for s in (-1, 1):
            add(P, box(wide * 0.36, 0.5, tall), put(s * wide * 0.23, h, -0.45), panel, t, bevel=0.2)
    add(P, ball(0.75, 14), put(wide / 2 - 1.6, 16, -1.2), BRASS, smooth=True)


BRASS = paint("RoomBrass", "D9A441", 0.25, 0.9)


def kitchen():
    wall, trim, top = S("plaster", "KitchenWall", "F6E7CF", 0.9), S("paint", "KitchenTrim", "FFFDF6", 0.4), S("plaster", "KitchenCeiling", "FBF6EC", 0.95)
    front, worktop, tile, grout, cloth = S("paint", "Cabinet", "2F6F73", 0.4), S("wood", "Worktop", "C98F56", 0.4), paint("KTile", "FFFFFF", 0.15), paint("KGrout", "D8D2C4", 0.8), S("linen", "KitchenCurtain", "E8604C", 0.9)
    steel, dark, seat = STEEL, paint("KDark", "22262A", 0.3), S("linen", "Seat", "E9B44C", 0.9)
    H = 46
    #  0 back wall, 1 right end, 2 the short wall, 3 the inner corner's wall, 4 front of the dining end, 5 left wall
    room([(-95, -70), (95, -70), (95, 12), (22, 12), (22, 76), (-95, 76)], H, wall, trim, top, {0: [(74, 22, 40, 18)], 1: [(26, 14, 34, 24)], 4: [(16, 10, 34, 28), (66, 10, 34, 28)], 5: [(24, 12, 34, 26)]})
    P = []
    x = -94.0                                                                    # the long worktop along the back wall
    for w, kind in ((18, "door"), (20, "drawer"), (16, "door"), (20, "sink"), (20, "sink"), (16, "drawer"), (20, "oven"), (20, "drawer"), (16, "door")):
        c = x + w / 2
        add(P, box(w - 0.1, 9, 13.6), G(c, -65.3, 8.4), front)
        add(P, box(w, 8.0, 1.6), G(c, -65.8, 0.8), dark)
        if kind in ("door", "sink"):
            for s in (-1, 1):
                add(P, box(w / 2 - 0.5, 0.5, 12.6), G(c + s * w / 4, -60.6, 8.3), front, bevel=0.2), add(P, box(w / 2 - 2.6, 0.3, 10), G(c + s * w / 4, -60.3, 8.3), front, bevel=0.12)
                add(P, rod(0.24, 0.24, 2.6, 10), G(c + s * 0.9, -60.0, 11.4), BRASS, smooth=True)
        elif kind == "drawer":
            for h in (3.9, 8.2, 12.5):
                add(P, box(w - 0.6, 0.5, 3.9), G(c, -60.6, h), front, bevel=0.2), add(P, rod(0.24, 0.24, 4, 10), G(c, -60.0, h + 0.6), BRASS, lay, smooth=True)
        else:
            add(P, box(w - 0.6, 0.6, 12.6), G(c, -60.6, 8.3), steel, bevel=0.2), add(P, box(w - 4, 0.2, 7), G(c, -60.25, 7), dark), add(P, rod(0.35, 0.35, w - 5, 12), G(c, -59.7, 12), steel, lay, smooth=True)
            for i in range(4):
                add(P, rod(0.55, 0.55, 0.7, 14), G(c - 5 + i * 3.3, -60.0, 13.9), dark, face, smooth=True)
        x += w
    add(P, box(x + 94.2, 10.2, 1.1), G((x - 94.2) / 2, -65.0, 15.8), worktop, bevel=0.15)
    add(P, box(13, 6.4, 0.2), G(-1, -65.2, 16.4), dark), add(P, rod(0.4, 0.4, 7, 12), G(-1, -68.4, 19.8), steel, smooth=True), add(P, torus(1.7, 0.36, 20, 10), G(-1, -66.7, 23.3), steel, Matrix.Rotation(math.pi / 2, 4, "Y"), smooth=True)
    for i in range(4):
        add(P, rod(2.1, 2.1, 0.3, 24), G(41 + (i % 2) * 6, -67 + (i // 2) * 4.6, 16.5), dark)
    prop("Worktop", P)
    P = []
    for r in range(3):                                                           # tiles behind it
        for i in range(48):
            px = -92 + i * 4 + (2 if r % 2 else 0)
            if not (-22 < px < 20) and px < 92:
                add(P, box(3.8, 0.2, 1.8), G(px, -69.85, 17.5 + r * 2.0), tile)
    prop("AirTiles", P)
    P = []
    for c in (-84, -64, -44):                                                    # wall cupboards, and the hood over the stove
        add(P, box(19.6, 6, 13), G(c, -66.9, 33), front)
        for s in (-1, 1):
            add(P, box(9.3, 0.5, 12.4), G(c + s * 4.9, -63.8, 33), front, bevel=0.2), add(P, rod(0.24, 0.24, 2.6, 10), G(c + s * 0.9, -63.2, 29), BRASS, smooth=True)
    add(P, prism([(-10, 26), (10, 26), (10, 27.5), (3.5, 33), (3.5, 46), (-3.5, 46), (-3.5, 33), (-10, 27.5)], 7), G(44, -66.4), steel)
    prop("AirCupboards", P)
    P = []
    add(P, box(17, 12, 37), G(84.5, -63.6, 19), paint("Fridge", "F3EFE6", 0.25), bevel=1.0), add(P, box(16.2, 0.6, 22), G(84.5, -57.4, 12.4), paint("Fridge2", "F3EFE6", 0.25), bevel=0.4), add(P, box(16.2, 0.6, 11.4), G(84.5, -57.4, 30), bpy.data.materials["Fridge2"], bevel=0.4)
    add(P, rod(0.35, 0.35, 9, 12), G(78.5, -56.6, 17), steel, smooth=True), add(P, rod(0.35, 0.35, 5, 12), G(78.5, -56.6, 28), steel, smooth=True), paw(P, G(87, -57.05, 31), 2.4, RED, face)
    prop("Fridge", P)
    P = []                                                                       # the island in the middle
    add(P, box(44, 13, 13.6), G(28, -29, 8.4), front), add(P, box(43, 12, 1.6), G(28, -29, 0.8), dark), add(P, box(47, 16, 1.2), G(28, -29, 15.8), worktop, bevel=0.2)
    for i in range(4):
        for s in (-1, 1):
            add(P, box(10.2, 0.4, 12), G(11.5 + i * 11, -29 + s * 6.6, 8.3), front, bevel=0.2)
    add(P, lathe([(1.6, 0), (3.4, 1.4), (4.6, 3.2), (4.3, 3.2), (3.0, 1.6), (0.1, 0.8)]), G(20, -29, 16.4), RED, smooth=True)
    for dx, dz, m in ((-1.2, 0.6, ORANGE), (1.3, 0.8, GREEN), (0.1, -1.2, YELLOW)):
        add(P, ball(1.5, 16), G(20 + dx, -29 + dz, 19), m, smooth=True)
    prop("Island", P)
    P = []
    for c in (14, 28, 42):                                                       # lamps over it
        add(P, rod(0.12, 0.12, 14, 6), G(c, -29, 39), dark), add(P, lathe([(0.6, 0), (1.2, -0.6), (3.6, -3.4), (3.4, -3.4), (0.9, -0.7)]), G(c, -29, 32.4), seat, smooth=True), add(P, ball(1.1, 14), G(c, -29, 29.6), GLASSY, smooth=True)
    prop("AirLamps", P)
    P = []                                                                       # dining table and chairs
    add(P, box(34, 21, 1.4), G(-38, 38, 13), worktop, bevel=0.4)
    for s in (-1, 1):
        add(P, box(1, 17, 1.8), G(-38 + s * 13.6, 38, 11.6), worktop)
        for q in (-1, 1):
            add(P, rod(0.8, 1.15, 12.4, 18), G(-38 + s * 13.6, 38 + q * 8.6, 6.2), worktop, smooth=True)
    add(P, lathe([(1.7, 0), (2.4, 0.4), (1.5, 3.2), (1.9, 5.4), (1.6, 5.4), (0.1, 1)]), G(-38, 38, 13.7), BLUE, smooth=True)
    for k in range(7):
        a = k * 0.9
        add(P, rod(0.1, 0.1, 5, 6), G(-38 + math.cos(a) * 0.9, 38 + math.sin(a) * 0.9, 20.5), GREEN), add(P, ball(1.0, 10), G(-38 + math.cos(a) * 1.5, 38 + math.sin(a) * 1.5, 23 + (k % 3) * 0.7), (PINK, YELLOW, WHITE)[k % 3], smooth=True)
    prop("Table", P)
    P = []
    curtain(P, -60, 74.2, 0, 9, 7, 41, cloth), curtain(P, -20, 74.2, 0, 7, 7, 41, cloth), curtain(P, 15.5, 74.2, 0, 7, 7, 41, cloth), curtain(P, -89, 74.2, 0, 8, 7, 41, cloth)
    add(P, rod(0.4, 0.4, 112, 12), G(-37, 73.4, 41.5), BRASS, lay, smooth=True)
    prop("AirCurtains", P)
    P = []
    door(P, 21.6, 44, 90, front, trim)
    prop("Door", P)


def bedroom():
    wall, trim, top = S("plaster", "BedroomWall", "7C86B8", 0.9), S("paint", "BedroomTrim", "F2ECE2", 0.4), S("plaster", "BedroomCeiling", "DDDDEE", 0.95)
    wood, quilt, sheet_, pillow, cloth, rug, rug2 = S("wood", "BedWood", "8A5A36", 0.4), S("linen", "Quilt", "D9774F", 0.9), S("linen", "Sheet", "F6F0E6", 0.9), S("linen", "Pillow", "FFF9EE", 0.9), S("linen", "BedCurtain", "4F4A8C", 0.9), S("carpet", "RugLight", "E7DCC6", 0.95), S("carpet", "RugDark", "5E6FA8", 0.95)
    H = 46
    # 0 head wall, 1 right, 2 bay right, 3 bay middle, 4 bay left, 5 left
    room([(-82, -76), (82, -76), (82, 42), (46, 78), (-46, 78), (-82, 42)], H, wall, trim, top, {2: [(8, 8, 35, 30)], 3: [(10, 8, 32, 30), (50, 8, 32, 30)], 4: [(8, 8, 35, 30)]})
    P = []                                                                       # the bed: high enough to race under
    for s in (-1, 1):
        for z in (-73, -34):
            add(P, lathe([(1.5, 0), (1.7, 0.6), (1.1, 1.6), (1.3, 6.4)]), G(s * 16, z), wood, smooth=True)
        add(P, box(1.4, 40, 3), G(s * 16.2, -53.5, 7.4), wood, bevel=0.3)
    add(P, box(33, 1.4, 3), G(0, -33.8, 7.4), wood, bevel=0.3), add(P, box(35, 1.8, 23), G(0, -74.2, 14), wood, bevel=0.6), add(P, box(31, 39, 1), G(0, -53.5, 7.2), wood)
    add(P, box(31.5, 38.5, 5), G(0, -53.6, 10.6), sheet_, bevel=1.2), add(P, box(34.4, 27, 3.4), G(0, -47.0, 12.2), quilt, bevel=1.1), add(P, box(34.6, 5, 3.6), G(0, -61.5, 12.4), sheet_, bevel=1.0)
    for s in (-1, 1):
        add(P, box(12.5, 8, 4), G(s * 7.6, -69, 14.6), pillow, Matrix.Rotation(0.32, 4, "X"), bevel=1.5)
    prop("Bed", P)
    for s, name in ((-1, "NightstandL"), (1, "NightstandR")):
        P = []
        add(P, box(12, 9.5, 11), G(s * 28, -70.6, 7), wood, bevel=0.3), add(P, box(13, 10.5, 0.9), G(s * 28, -70.4, 12.9), wood, bevel=0.2)
        for h in (5, 9.8):
            add(P, box(10.8, 0.5, 4.2), G(s * 28, -65.7, h), wood, bevel=0.25), add(P, ball(0.5, 12), G(s * 28, -65.2, h), BRASS, smooth=True)
        for dx in (-5, 5):
            for dz in (-3.8, 3.8):
                add(P, rod(0.5, 0.7, 1.6, 10), G(s * 28 + dx, -70.6 + dz, 0.8), wood)
        add(P, lathe([(1.8, 0), (2.0, 0.4), (0.7, 1.4), (1.5, 3.4), (0.5, 5.2)]), G(s * 28, -70.6, 13.3), BLUE, smooth=True), add(P, lathe([(4.0, 0), (2.6, 5.2), (2.5, 5.2), (3.9, 0)]), G(s * 28, -70.6, 18), GLASSY, smooth=True)
        prop(name, P)
    P = []
    add(P, box(13, 42, 39), G(-75.4, -8, 20.5), wood, bevel=0.3), add(P, box(14.4, 44, 1.4), G(-75.0, -8, 40.6), wood, bevel=0.3)
    for i in range(4):
        z = -8 + (i - 1.5) * 10.3
        add(P, box(0.6, 9.9, 34), G(-68.7, z, 21), sheet_, bevel=0.25), add(P, box(0.4, 7, 14), G(-68.3, z, 29), wood, bevel=0.2), add(P, box(0.4, 7, 13), G(-68.3, z, 12.4), wood, bevel=0.2), add(P, ball(0.6, 12), G(-67.9, z + (4 if i % 2 == 0 else -4), 20.8), BRASS, smooth=True)
    prop("Wardrobe", P)
    P = []
    add(P, box(11, 34, 14), G(76.2, -14, 8.6), wood, bevel=0.3), add(P, box(12, 35.4, 1), G(75.9, -14, 16), wood, bevel=0.2)
    for i in range(3):
        for h in (5.2, 11.6):
            add(P, box(0.5, 10.6, 5.6), G(70.5, -14 + (i - 1) * 11.2, h), sheet_, bevel=0.25), add(P, ball(0.55, 12), G(70.0, -14 + (i - 1) * 11.2, h), BRASS, smooth=True)
    add(P, torus(9, 0.8, 40, 10), G(80.6, -14, 28), BRASS, Matrix.Rotation(math.pi / 2, 4, "Y"), smooth=True), add(P, rod(9, 9, 0.3, 40), G(81.2, -14, 28), paint("Mirror", "DDE6F0", 0.04, 1.0), Matrix.Rotation(math.pi / 2, 4, "Y"))
    prop("Dresser", P)
    P = []
    add(P, lathe([(26, 0), (26, 0.05), (25.6, 0.09), (0.1, 0.09)], 64), G(2, 27), rug, smooth=False), add(P, lathe([(21, 0.09), (20.8, 0.12), (17.2, 0.12), (17, 0.09)], 64, cap=False), G(2, 27), rug2), add(P, lathe([(10, 0.09), (9.8, 0.12), (0.1, 0.12)], 48), G(2, 27), rug2)
    prop("Rug", P)
    P = []
    for (ax, az), (bx, bz) in (((82, 42), (46, 78)), ((46, 78), (-46, 78)), ((-46, 78), (-82, 42))):
        long, a = math.hypot(bx - ax, bz - az), math.degrees(math.atan2(-(bz - az), bx - ax))
        ux, uz = (bx - ax) / long, (bz - az) / long
        for s in ((3.5, long - 3.5) if long < 60 else (4, long / 2, long - 4)):
            curtain(P, ax + ux * s - uz * 1.8, az + uz * s + ux * 1.8, a, 7, 5, 41, cloth)
        add(P, rod(0.4, 0.4, long - 2, 12), G((ax + bx) / 2 - uz * 1.8, (az + bz) / 2 + ux * 1.8, 41.6), BRASS, turn(a) @ lay, smooth=True)
    prop("AirCurtains", P)
    P = []
    door(P, 81.5, 24, 90, trim, trim)
    for x, z, s in ((-52, -75.6, 9), (52, -75.6, 9)):
        add(P, box(16, 0.8, 12), G(x, z, 29), wood, bevel=0.3), add(P, box(13.6, 0.4, 9.6), G(x, z + 0.4, 29), sheet_), paw(P, G(x, z + 0.75, 29), 5, quilt, face)
    prop("DoorAndPictures", P)


def attic():
    boards, trim, beam, roof = S("wood", "AtticBoards", "E9D8BE", 0.6), S("paint", "AtticTrim", "FFFFFF", 0.4), S("wood", "Beam", "9A6B42", 0.5), S("plaster", "AtticRoof", "FBF3E2", 0.95)
    shelf, cloth = S("wood", "Shelf", "D8A76C", 0.45), S("linen", "Bunting", "E8604C", 0.9)
    X, Z, LOW, TOP = 96, 62, 15, 52
    disc = lambda long: [(long / 2 + 13 * math.cos(a * math.tau / 32), 27 + 13 * math.sin(a * math.tau / 32)) for a in range(32)]
    gable = [(2 * Z, LOW), (Z, TOP), (0, LOW)]
    flat = [(2 * X, LOW), (0, LOW)]
    room([(-X, -Z), (X, -Z), (X, Z), (-X, Z)], LOW, boards, trim, None, {1: [disc], 3: [disc]}, tops=[flat, gable, flat, gable])
    # the roof: two slopes with skylights
    P, F = [], []
    long = math.hypot(Z, TOP - LOW)
    for s in (-1, 1):
        def place(a, u, out=0.0, s=s):
            k = u / long
            nz, nh = s * (TOP - LOW) / long, Z / long
            return G(-X + a, s * Z * (1 - k) + nz * out, LOW + (TOP - LOW) * k + nh * out)
        holes = [[(a, 20), (a + 26, 20), (a + 26, 48), (a, 48)] for a in ((22, 83, 144) if s > 0 else (52, 114))]
        inside = G(0, 0, 10)
        add(P, face_to(sheet([(0, 0), (2 * X, 0), (2 * X, long), (0, long)], holes, place), inside), mat=roof)
        for h in holes:
            window(F, trim, place, h, place(h[0][0] + 13, 34, 0.9), depth=2.2, bars=(1, 1))
    prop("AirRoof", P)
    prop("AirSkylights", F)
    P = []
    slope = math.atan2(TOP - LOW, Z)
    for x in (-X + 1, -48, 0, 48, X - 1):                                        # rafters and tie beams
        for s in (-1, 1):
            add(P, box(2.2, long, 2.6), G(x, s * Z / 2, (LOW + TOP) / 2 - 1.4), beam, Matrix.Rotation(s * slope, 4, "X"))
        add(P, box(2.4, 62, 2.4), G(x, 0, 35), beam)
    add(P, box(2 * X, 2.6, 3), G(0, 0, TOP - 2.4), beam)
    for i in range(26):                                                          # bunting between the beams
        t = i / 25
        x, h = -48 + 96 * t, 33 - 5 * math.sin(math.pi * ((t * 2) % 1))
        add(P, prism([(-1.4, 0), (1.4, 0), (0, -3)], 0.1), G(x, 6, h), (RED, YELLOW, BLUE, GREEN)[i % 4])
    prop("AirBeams", P)
    P = []
    for x in (-48, 48):                                                          # posts that stand in the room
        add(P, box(3, 3, 35), G(x, 0, 17.5), beam, bevel=0.3), add(P, box(5, 5, 2), G(x, 0, 1), beam, bevel=0.3)
    prop("Posts", P)
    P = []                                                                       # a low shelf with toys along the back
    for x in (-40, 0, 40):
        add(P, box(36, 8, 0.9), G(x, -57.5, 11.4), shelf, bevel=0.15), add(P, box(36, 8, 0.9), G(x, -57.5, 0.7), shelf), add(P, box(36, 8, 0.7), G(x, -57.5, 6), shelf), add(P, box(36, 0.4, 11), G(x, -61.3, 6), shelf)
        for s in (-1, 0, 1):
            add(P, box(0.9, 8, 11), G(x + s * 17.6, -57.5, 6), shelf)
        for i in range(4):
            c = (RED, BLUE, YELLOW, GREEN, ORANGE, PINK)[(i + int(x / 40)) % 6]
            cx, h = x - 13 + i * 8.6, 1.2 if i % 2 else 6.4
            if i % 3 == 0:
                add(P, ball(1.9, 16), G(cx, -57, h + 1.9), c, smooth=True)
            else:
                add(P, box(5, 5, 3.6), G(cx, -57, h + 1.8), c, bevel=0.3)
    prop("Shelves", P)


names = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else ["kitchen", "bedroom", "attic"]
for name in names:
    clear()
    globals()[name]()
    save(os.path.join(RAW, f"room_{name}.glb"))
