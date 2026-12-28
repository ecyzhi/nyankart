"""Builds the furniture, food and toys of the extra tracks. No source files needed; writes raw/models/props.glb.

    blender -b --factory-startup -P tools/build_props.py

Every prop stands on the floor at the origin, in metres. Things on the road (Ramp, Arch, BoxTunnel) are driven through along +X.
The colour of a material called Main can be changed for each copy in make_tracks.mjs.
"""
import math, os
import bpy, bmesh
from mathutils import Matrix, Vector

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "raw", "models", "props.glb")
bpy.ops.wm.read_factory_settings(use_empty=True)
lin = lambda v: v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def paint(name, color, rough=0.45, metal=0.0, glow=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    c = (*[lin(int(color[i:i + 2], 16) / 255) for i in (0, 2, 4)], 1)
    b.inputs["Base Color"].default_value, b.inputs["Roughness"].default_value, b.inputs["Metallic"].default_value = c, rough, metal
    if glow:
        b.inputs["Emission Color"].default_value, b.inputs["Emission Strength"].default_value = c, glow
    return m


MAIN, WHITE, CREAM, WOOD, DARK = paint("Main", "E8493F", 0.35), paint("PropWhite", "F7F3EA", 0.4), paint("PropCream", "F0DFC0", 0.6), paint("PropWood", "C98D55", 0.5), paint("PropDark", "5B3A26", 0.5)
STEEL, CARD, RED, YELLOW, GREEN, BLUE = paint("PropSteel", "C9CDD2", 0.25, 0.9), paint("PropCard", "B98B5E", 0.85), paint("PropRed", "D8392F", 0.35), paint("PropYellow", "FFC727", 0.35), paint("PropGreen", "4BAE5A", 0.35), paint("PropBlue", "2F7FD1", 0.35)
ORANGE, MINT, GLOW, STEM, PINK = paint("PropOrange", "F28A1C", 0.55), paint("PropMint", "A9D8C6", 0.5), paint("PropGlow", "FFB765", 0.6, glow=2.2), paint("PropStem", "F3E6D2", 0.7), paint("PropPink", "F27FA8", 0.4)


def add(parts, make, at=(0, 0, 0), mat=MAIN, turn=None, bevel=0.0, smooth=False):
    bm = bmesh.new()
    make(bm)
    if bevel:
        bmesh.ops.bevel(bm, geom=[e for e in bm.edges if e.calc_face_angle(0) > 0.6], offset=bevel, segments=2, affect="EDGES", profile=0.6)
    if turn:
        bm.transform(turn)
    bm.transform(Matrix.Translation(at))
    me = bpy.data.meshes.new("part")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    me.polygons.foreach_set("use_smooth", [smooth or bevel > 0] * len(me.polygons))
    parts.append(me)


box = lambda x, y, z: lambda bm: (bmesh.ops.create_cube(bm, size=1), bm.transform(Matrix.Diagonal((x, y, z, 1))))
rod = lambda r1, r2, h, n=24: lambda bm: bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r1, radius2=r2, depth=h)
ball = lambda r, n=24: lambda bm: bmesh.ops.create_uvsphere(bm, u_segments=n, v_segments=n // 2, radius=r)
lay = Matrix.Rotation(math.pi / 2, 4, "Y")


def lathe(line, n=28):
    """Turns a line of (radius, height) round the upright axis."""
    def make(bm):
        rings = [[bm.verts.new((r * math.cos(a * math.tau / n), r * math.sin(a * math.tau / n), z)) for a in range(n)] for r, z in line]
        for a, b in zip(rings, rings[1:]):
            for i in range(n):
                bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
        for ring, flip in ((rings[0], True), (rings[-1], False)):
            bm.faces.new(reversed(ring) if flip else ring)
    return make


def torus(R, r, n=32, m=12):
    def make(bm):
        v = [[bm.verts.new(((R + r * math.cos(b * math.tau / m)) * math.cos(a * math.tau / n), (R + r * math.cos(b * math.tau / m)) * math.sin(a * math.tau / n), r * math.sin(b * math.tau / m))) for b in range(m)] for a in range(n)]
        for a in range(n):
            for b in range(m):
                bm.faces.new((v[a][b], v[(a + 1) % n][b], v[(a + 1) % n][(b + 1) % m], v[a][(b + 1) % m]))
    return make


def prism(points, wide):
    """A flat outline in x and z, pulled out to both sides along y."""
    def make(bm):
        a, b = ([bm.verts.new((x, s * wide / 2, z)) for x, z in points] for s in (-1, 1))
        bm.faces.new(a), bm.faces.new(reversed(b))
        for i in range(len(points)):
            k = (i + 1) % len(points)
            bm.faces.new((a[k], a[i], b[i], b[k]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make


def prop(name, parts):
    bm, mats = bmesh.new(), []
    for me in parts:
        m = me.materials[0]
        if m not in mats:
            mats.append(m)
        n = len(bm.faces)
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        for f in bm.faces[n:]:
            f.material_index = mats.index(m)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    for m in mats:
        me.materials.append(m)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    print("PROP", name, len(me.polygons), [round(v, 1) for v in o.dimensions])


def paw(parts, at, size, mat, turn=None):
    for x, y, r in ((0, -0.25, 0.42), (-0.52, 0.22, 0.17), (-0.19, 0.48, 0.19), (0.19, 0.48, 0.19), (0.52, 0.22, 0.17)):
        add(parts, rod(r * size, r * size, 0.08, 20), (0, 0, 0), mat, (turn or Matrix()) @ Matrix.Translation((x * size, y * size, 0)))
        parts[-1].transform(Matrix.Translation(at))


face = Matrix.Rotation(math.pi / 2, 4, "X")                                       # a disc that looked up now looks to -y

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

P = []
add(P, box(22, 8.4, 17), (0, 0, 9.5), MINT), add(P, box(22, 7.8, 1.2), (0, 0.4, 0.6), DARK), add(P, box(22.02, 9.2, 1.0), (0, -0.2, 18.5), WOOD, bevel=0.15)
for x in (-5.5, 5.5):
    add(P, box(10.2, 0.4, 11.4), (x, -4.3, 7.2), WHITE, bevel=0.15), add(P, box(10.2, 0.4, 3.4), (x, -4.3, 15.6), WHITE, bevel=0.15)
    add(P, rod(0.22, 0.22, 3.4, 10), (x, -4.85, 15.6), STEEL, lay, smooth=True), add(P, rod(0.22, 0.22, 3.0, 10), (x + (-3.9 if x > 0 else 3.9), -4.85, 10.6), STEEL, smooth=True)
prop("Counter", P)
P = []
add(P, box(22, 5.4, 11), (0, 0, 5.5), MINT)
for x in (-5.5, 5.5):
    add(P, box(10.2, 0.4, 10.2), (x, -2.8, 5.5), WHITE, bevel=0.15), add(P, rod(0.22, 0.22, 2.6, 10), (x + (-3.9 if x > 0 else 3.9), -3.3, 2.6), STEEL, smooth=True)
prop("Cupboard", P)
P = []
add(P, box(14, 8.6, 36), (0, 0, 18.4), MAIN, bevel=0.8), add(P, box(13.2, 0.5, 21.5), (0, -4.4, 12), MAIN, bevel=0.3), add(P, box(13.2, 0.5, 11), (0, -4.4, 29.2), MAIN, bevel=0.3)
add(P, rod(0.3, 0.3, 8, 12), (-5, -5.1, 17.4), STEEL, smooth=True), add(P, rod(0.3, 0.3, 4.6, 12), (-5, -5.1, 27), STEEL, smooth=True)
paw(P, (2.4, -4.72, 29.5), 2.2, RED, face)
prop("Fridge", P)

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

# --- night ---------------------------------------------------------------------------------------------
P = []
add(P, lathe([(1.0, 0), (1.15, 0.2), (0.8, 1.4), (0.75, 2.6)], 20), mat=STEM, smooth=True), add(P, lathe([(0.7, 2.3), (2.3, 2.5), (2.35, 2.9), (1.8, 3.9), (0.9, 4.5), (0.05, 4.65)], 28), mat=GLOW, smooth=True)
prop("Mushroom", P)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_yup=True, export_animations=False, export_texcoords=False)
print("SAVED", f"{os.path.getsize(OUT) / 1e6:.2f} MB")
