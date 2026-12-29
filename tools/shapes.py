"""Shapes and paints shared by build_props.py and build_rooms.py. Import it first: it starts with an empty scene."""
import math
import bpy, bmesh
from mathutils import Matrix, Vector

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


def lathe(line, n=28, cap=True):
    """Turns a line of (radius, height) round the upright axis."""
    def make(bm):
        rings = [[bm.verts.new((r * math.cos(a * math.tau / n), r * math.sin(a * math.tau / n), z)) for a in range(n)] for r, z in line]
        for a, b in zip(rings, rings[1:]):
            for i in range(n):
                bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
        if cap:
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
    layer = bm.loops.layers.uv.new("UVMap")                                      # one metre is one unit, seen along the nearest axis: textures repeat evenly
    for f in bm.faces:
        n = [abs(v) for v in f.normal]
        u, v = ((1, 2), (0, 2), (0, 1))[n.index(max(n))]
        for l in f.loops:
            l[layer].uv = (l.vert.co[u], l.vert.co[v])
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



def save(path):
    import os
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_yup=True, export_animations=False, export_texcoords=True)
    print("SAVED", os.path.basename(path), f"{os.path.getsize(path) / 1e6:.2f} MB")


def clear():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
