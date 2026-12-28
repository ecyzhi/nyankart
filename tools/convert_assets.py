"""Turns the Cat Cart (Unreal) source art into files a browser can load. Reads catcart, writes only to nyankart/assets and nyankart/raw.

    blender -b --factory-startup -P tools/convert_assets.py -- kart|cat|fur|tips|room|common|textures [more groups]

Models come out as GLB in metres, +Y up, the kart and cats facing +X. Positions convert from Blender as (x, y, z) -> (x, z, -y).
"""
import json, math, os, shutil, struct, sys
import bpy
import numpy as np

SRC = os.environ.get("CATCART_ART", "D:/repos/catcart/Art")
FURNITURE = os.environ.get("CATCART_FURNITURE", "D:/comfyui/Comfy-Desktop/ComfyUI-Shared/output/catcart")
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets")
RAW = os.path.join(os.path.dirname(OUT), "raw")                                  # models go here first; tools/pack_models.mjs makes the small ones
EXP = f"{SRC}/export"
read = lambda p: json.load(open(p, encoding="utf-8"))
lin = lambda v: v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
rgb = lambda h: np.array([lin(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)])


def out(path):
    p = f"{RAW if path.startswith('models/') else OUT}/{path}"
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def fbx(path, name=None, ratio=1.0):
    """Imports one FBX as a single mesh object, thinned out to `ratio` of its triangles."""
    before = set(bpy.data.objects)
    bpy.ops.wm.fbx_import(filepath=path)
    o = next(x for x in bpy.data.objects if x not in before and x.type == "MESH")
    for slot in o.material_slots:                                                # a second import calls its copy K_Paint.001: use the first one
        first = bpy.data.materials.get(slot.material.name.rsplit(".", 1)[0]) if slot.material else None
        if first and slot.material.name[-4:-3] == ".":
            slot.material = first
    o.name = o.data.name = name or os.path.basename(path)[:-4]
    return thin(o, ratio)


def thin(o, ratio):
    if ratio < 1:
        m = o.modifiers.new("thin", "DECIMATE")
        m.ratio = ratio
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply({"object": o}, modifier=m.name) if bpy.app.version < (4,) else bpy.ops.object.modifier_apply(modifier=m.name)
    return o


def paint(name, color, rough, metal=0.0, glow=0.0, image=None, normal=None, uv=None, double=False):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not double
    nt = m.node_tree
    nt.nodes.clear()
    b, o = nt.nodes.new("ShaderNodeBsdfPrincipled"), nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(b.outputs[0], o.inputs[0])
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value, b.inputs["Metallic"].default_value = rough, metal
    if glow:
        b.inputs["Emission Color"].default_value = (*color, 1)
        b.inputs["Emission Strength"].default_value = glow
    for img, to in ((image, "Base Color"), (normal, "Normal")):
        if img:
            t = nt.nodes.new("ShaderNodeTexImage")
            t.image = img
            if uv:
                u = nt.nodes.new("ShaderNodeUVMap")
                u.uv_map = uv[0] if to == "Base Color" else uv[1]
                nt.links.new(u.outputs[0], t.inputs[0])
            if to == "Normal":
                img.colorspace_settings.name = "Non-Color"
                n = nt.nodes.new("ShaderNodeNormalMap")
                nt.links.new(t.outputs[0], n.inputs["Color"])
                nt.links.new(n.outputs[0], b.inputs["Normal"])
            else:
                nt.links.new(t.outputs[0], b.inputs[to])
    return m


def wear(o, m):
    o.data.materials.clear()
    o.data.materials.append(m)


def node(name, parent=None, loc=(0, 0, 0)):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.parent, e.location = parent, loc
    return e


def put(o, parent, loc=(0, 0, 0)):
    o.parent, o.location = parent, loc
    return o


def save(path, **more):
    p = out(path)
    bpy.ops.export_scene.gltf(filepath=p, export_format="GLB", export_yup=True, export_apply=False, export_animations=False, export_skins=False,
                              export_image_format="WEBP", export_image_quality=88, **more)
    print("SAVED", path, f"{os.path.getsize(p) / 1e6:.2f} MB", sum(len(o.data.loop_triangles) or len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH"), "faces")


def picture(path, size=None):
    i = bpy.data.images.load(path)
    if size and max(i.size) > size:
        i.scale(size, size)
    return i


def raw(path, size):
    """Stored values of a picture, 0-1, without any colour conversion."""
    i = picture(path, size)
    a = np.empty(size * size * 4, np.float32)
    i.pixels.foreach_get(a)
    return a.reshape(size, size, 4)


def write(path, a, quality=90):
    h, w = a.shape[:2]
    i = bpy.data.images.new(os.path.basename(path), w, h, alpha=a.shape[2] == 4)
    full = np.ones((h, w, 4), np.float32)
    full[..., :a.shape[2]] = a
    i.pixels.foreach_set(full.ravel())
    s = bpy.context.scene.render.image_settings
    i.filepath_raw, i.file_format = out(path), "WEBP" if path.endswith("webp") else "PNG"
    i.save(quality=quality) if path.endswith("webp") else i.save()
    print("SAVED", path)
    return i


srgb = lambda a: np.where(a <= 0.0031308, a * 12.92, 1.055 * np.maximum(a, 1e-9) ** (1 / 2.4) - 0.055)
step = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))[..., None]


def pattern(name, size):
    """A coat pattern without its hair-thin white lines: the point of the blaze ends in one, which shows as a row of specks."""
    a = raw(f"{EXP}/cat2/T_Coat_{name}.png", size)
    w = a[..., 2]
    for pick in (np.minimum, np.maximum):                                        # shrink the white by four pixels, then grow it back
        for axis in (0, 1):
            w = pick.reduce([np.roll(w, k, axis) for k in range(-4, 5)])
    a[..., 2] = np.minimum(w, a[..., 2])
    return a


def kart():
    k = read(f"{EXP}/kart/kart.json")
    rig = k["rig"]
    clear()
    root = node("Kart")
    put(fbx(f"{EXP}/kart/SM_Kart_Body.fbx", "Body"), root)
    front, rear = fbx(f"{EXP}/kart/SM_Kart_WheelF.fbx", "WheelF", 0.45), fbx(f"{EXP}/kart/SM_Kart_WheelR.fbx", "WheelR", 0.45)
    for n in ("WheelFL", "WheelFR", "WheelRL", "WheelRR"):
        o = bpy.data.objects.new(n, (front if n[5] == "F" else rear).data)       # both sides share one mesh, as in Unreal
        bpy.context.scene.collection.objects.link(o)
        put(o, root, rig[n])
    bpy.data.objects.remove(front), bpy.data.objects.remove(rear)
    s = put(fbx(f"{EXP}/kart/SM_Kart_Steer.fbx", "SteeringWheel"), root, rig["Steer"])
    s.rotation_mode, s.rotation_euler = "XYZ", (0, math.radians(rig["SteerTilt"]), 0)
    node("CatSeat", root, rig["Cat"])                                            # the cat's root goes here
    for n, x in (("ExhaustL", 1), ("ExhaustR", -1)):
        node(n, root, (-0.965, 0.285 * x, 0.70))                                 # boost flames, from unreal/boost_flames.py
    for n, p in k["palette"].items():
        if n in bpy.data.materials:
            paint(n, p["color"], 0.32 if n in ("K_Paint", "K_Cream") else p["roughness"], p["metallic"], p["emissive"])
    save("models/kart.glb")


def cat_tree(prefix, fmt, ratios, info, wrap=True):
    parts = {}
    for n in ("Body", "Head", "TailA", "TailB", "TailC"):
        i = info["parts"][n]
        o = fbx(fmt.format(n), prefix + n, ratios.get(n, 1.0))
        parts[n] = put(o, parts.get(i["parent"]), i["loc"])
    return parts


def cat():
    looks = {**read(f"{SRC}/looks.json"), **{n: c["look"] for n, c in read(os.path.join(os.path.dirname(os.path.abspath(__file__)), "extra_cats.json")).items()}}
    info = read(f"{EXP}/cat2/cat.json")
    clear()
    N = 2048                                                                     # the coat map has many small islands: any smaller and colours leak across their edges
    parts_map = raw(f"{EXP}/cat2/T_Cat_Parts.png", N)
    skins = {}
    for n, l in looks.items():
        P = pattern(l["pattern"], N)
        base, mark, patch, white = (rgb(l[k]) for k in ("base", "marking", "patch", "white"))
        c = base + (patch - base) * P[..., 1:2]                                  # the mix every cat material in Unreal starts from
        c = c + (mark - c) * P[..., 0:1]
        c = (c + (white - c) * P[..., 2:3]) * P[..., 3:4] * 1.4
        K = parts_map
        for col, ch, a, b in ((rgb(l["pads"]) * 0.8, 1, 0.3, 0.7), (rgb(l["nose"]) * 0.85, 0, 0.3, 0.7), (np.array([0.012, 0.009, 0.008]), 2, 0.2, 0.5)):
            t = step(a, b, K[..., ch])
            c = c + (col - c) * t
        skins[n] = write(f"textures/cats/coat_{n.lower()}.webp", srgb(np.clip(c, 0, 1)).astype(np.float32))
        E = 256                                                                 # the painted eye, seen from the front
        y, z = np.meshgrid(np.linspace(-1, 1, E), np.linspace(-1, 1, E))
        r, iris = np.hypot(y, z), rgb(l["eyes"] if isinstance(l["eyes"], str) else l["eyes"][0])
        e = np.ones((E, E, 3)) * 0.85
        e = e + (iris * (0.75 + 0.5 * np.clip(-z, -0.5, 1))[..., None] - e) * (1 - step(0.89, 0.93, r))
        e = e + (np.array([0.004, 0.004, 0.005]) - e) * (1 - step(0.67, 0.71, r))
        for cy, cz, s, a in ((-0.24, 0.34, 0.20, 1.0), (0.26, -0.30, 0.08, 0.6)):
            e = e + (1 - e) * a * (1 - step(s * 0.8, s, np.hypot(y - cy, z - cz)))
        skins[n + "Eye"] = write(f"textures/cats/eye_{n.lower()}.webp", srgb(np.clip(e, 0, 1)).astype(np.float32))
    write("textures/cats/coat_normal.webp", raw(f"{EXP}/cat2/T_Cat_N.png", 1024)[..., :3], 92)
    for n in sorted({l["pattern"] for l in looks.values()}):    # masks for a custom fur shader: R marking, G patch, B white; how light the coat is comes from shade_*
        a = pattern(n, N)
        write(f"textures/cats/masks/pattern_{n.lower()}.webp", a[..., :3], 90)
        write(f"textures/cats/masks/shade_{n.lower()}.webp", np.repeat(a[::2, ::2, 3:], 3, 2), 85)      # on its own: as transparency it would take four times the space
    write("textures/cats/masks/parts.webp", raw(f"{EXP}/cat2/T_Cat_Parts.png", N)[..., :3], 90)      # R nose, G pads, B eyes and mouth: no fur grows there

    root = node("Cat")
    p = cat_tree("", EXP + "/cat2/SM_Cat_{}.fbx", {"Body": 0.22, "Head": 0.4, "TailA": 0.5, "TailB": 0.5, "TailC": 0.5}, info)
    p["Body"].parent = root
    skin = paint("CatCoat", (1, 1, 1), 0.75, image=skins["Grey"], normal=bpy.data.images.load(f"{OUT}/textures/cats/coat_normal.webp"), uv=("Coat", "UVMap"))
    for o in p.values():
        wear(o, skin)
    glass = paint("CatEye", (1, 1, 1), 0.08, image=skins["GreyEye"])
    eye = fbx(f"{EXP}/cats/SM_CatEye.fbx", "Eye", 0.4)
    uv = eye.data.uv_layers.new(name="UVMap")
    for loop in eye.data.loops:
        v = eye.data.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = (0.5 + v.y / 2, 0.5 + v.z / 2)
    wear(eye, glass)
    for n, e in zip(("EyeL", "EyeR"), info["eyes"]):
        o = bpy.data.objects.new(n, eye.data)
        bpy.context.scene.collection.objects.link(o)
        put(o, p["Head"], e["loc"])
        o.rotation_mode, o.rotation_euler, o.scale = "XYZ", (0, math.radians(-e["pitch"]), math.radians(e["yaw"])), e["scale"]
    bpy.data.objects.remove(eye)
    have = set(bpy.data.objects)
    bpy.ops.wm.usd_import(filepath=f"{EXP}/cat2/GR_Cat_Whiskers.usdc", import_materials=False) if False else bpy.ops.wm.usd_import(filepath=f"{EXP}/cat2/GR_Cat_Whiskers.usdc")
    new = [o for o in bpy.data.objects if o not in have]
    verts, faces = [], []
    for o in new:
        if o.type not in ("CURVES", "CURVE"):
            continue
        M = np.array(o.matrix_world)
        if o.type == "CURVES":
            pos = np.empty(len(o.data.points) * 3, np.float32)
            o.data.attributes["position"].data.foreach_get("vector", pos)
            pos = pos.reshape(-1, 3)
            strands = [pos[c.first_point_index:c.first_point_index + c.points_length] for c in o.data.curves]
        else:
            strands = [np.array([q.co[:3] for q in (s.points or s.bezier_points)]) for s in o.data.splines]
        for s in strands:
            s = s @ M[:3, :3].T + M[:3, 3]
            for i, q in enumerate(s):                                            # a thin three-sided tube that narrows to a point
                d = s[min(i + 1, len(s) - 1)] - s[max(i - 1, 0)]
                d = d / max(np.linalg.norm(d), 1e-9)
                a = np.cross(d, (0, 0, 1)); a /= max(np.linalg.norm(a), 1e-9)
                b, w = np.cross(d, a), 0.0019 * (1 - 0.8 * i / max(len(s) - 1, 1))
                k = len(verts)
                verts += [tuple(q + w * (a * math.cos(t) + b * math.sin(t))) for t in (0, 2.0944, 4.18879)]
                if i:
                    faces += [(k - 3 + j, k - 3 + (j + 1) % 3, k + (j + 1) % 3, k + j) for j in range(3)]
    print("WHISKERS", len(verts), [(o.name, o.type, [round(x, 3) for x in o.matrix_world.translation]) for o in new], np.min(verts, 0) if verts else None, np.max(verts, 0) if verts else None)
    for o in new:
        bpy.data.objects.remove(o)
    if verts:
        me = bpy.data.meshes.new("Whiskers")
        me.from_pydata(verts, [], faces)
        w = put(bpy.data.objects.new("Whiskers", me), p["Head"])
        bpy.context.scene.collection.objects.link(w)
        wear(w, paint("CatWhisker", (0.95, 0.94, 0.92), 0.5, glow=0.25, double=True))
    save("models/cat.glb", export_tangents=False)

    clear()                                                                      # things to wear: hang Cap and Goggles on Head, Scarf and Bandana on Body
    cloth = paint("Cloth", (0.7, 0.7, 0.7), 0.88, double=True)
    leather = paint("Leather", (0.17, 0.055, 0.02), 0.55)
    for n, r in (("Cap", 0.4), ("Goggles", 0.6), ("Scarf", 0.2), ("Bandana", 0.25)):
        wear(fbx(f"{EXP}/cat2/SM_Wear_{n}.fbx", n, r), leather if n in ("Cap", "Goggles") else cloth)
    save("models/cat_wear.glb")


def fur():
    info = read(f"{EXP}/cat2/cat.json")
    for level, tail in (("near", ""), ("far", "_Far")):
        clear()
        root = node("CatFur")
        p = cat_tree("Fur", EXP + "/cat2/SM_Fur_{}" + tail + ".fbx", {}, info)
        p["Body"].parent = root
        m = paint("CatFur", (0.5, 0.5, 0.5), 0.85, double=True)
        for o in p.values():
            wear(o, m)
            for u in o.data.uv_layers[1:]:                                       # the exporter drops UV sets no material uses unless told otherwise
                u.active = False
        save(f"models/cat_fur_{level}.glb", export_unused_textures=True, export_texcoords=True)


def tips():
    """The loose hairs over the layered fur: ear tufts and wisps. Written as ribbons that the shader turns to the camera."""
    rng = np.random.default_rng(4)
    parts, nodes = [], []
    for part, share in (("Head", 0.30), ("Body", 0.25), ("TailA", 0.4), ("TailB", 0.4), ("TailC", 0.4)):
        clear()
        bpy.ops.wm.usd_import(filepath=f"{EXP}/cat2/GR_Tips_{part}.usdc")
        o = next(x for x in bpy.data.objects if x.type == "CURVES")
        n = len(o.data.curves)
        pos, uv = np.empty(n * 12, np.float32), np.empty(n * 2, np.float32)                          # four points a hair
        o.data.attributes["position"].data.foreach_get("vector", pos)
        o.data.attributes["groom_root_uv"].data.foreach_get("vector", uv)
        M = np.array(o.matrix_world)
        pos, uv = (pos.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]).reshape(n, 4, 3), uv.reshape(n, 2)
        tuft = np.abs(uv - 0.75).max(1) < 1e-3                                                       # cat2.WHITE_SPOT: the white hair in the ears
        keep = tuft | (rng.random(n) < share)
        pos, uv, tuft = pos[keep], uv[keep], tuft[keep]
        n = len(pos)
        print("TIPS", part, n, "of them tufts", int(tuft.sum()), "reach", pos.reshape(-1, 3).min(0).round(2), pos.reshape(-1, 3).max(0).round(2))
        way = np.gradient(pos, axis=1)
        way /= np.maximum(np.linalg.norm(way, axis=2, keepdims=True), 1e-9)
        out_ = pos[:, :1] - pos.reshape(-1, 3).mean(0)                                               # roughly away from the body, for the light
        out_ = np.repeat(out_ / np.maximum(np.linalg.norm(out_, axis=2, keepdims=True), 1e-9), 4, 1)
        yup = lambda a: np.stack([a[..., 0], a[..., 2], -a[..., 1]], -1)
        two = lambda a: np.repeat(a.reshape(n * 4, -1), 2, 0)
        width = np.tile([1.0, 0.85, 0.6, 0.15], n) * np.repeat(np.where(tuft, 0.0016, 0.0010), 4)
        side = np.tile([1.0, -1.0], n * 4)
        q = np.arange(n)[:, None, None] * 8 + np.arange(3)[None, :, None] * 2 + np.array([0, 1, 2, 2, 1, 3])[None, None]
        parts.append(dict(name="Tips" + part, POSITION=two(yup(pos)).astype("<f4"), NORMAL=two(yup(out_)).astype("<f4"), TEXCOORD_0=two(np.repeat(np.stack([uv[:, 0], 1 - uv[:, 1]], 1), 4, 0)).astype("<f4"),
                          _WAY=np.concatenate([two(yup(way)), (side * np.repeat(width, 2))[:, None]], 1).astype("<f4"), _ALONG=np.repeat(np.tile([0, 1 / 3, 2 / 3, 1], n), 2)[:, None].astype("<f4"), index=q.astype("<u4").ravel()))
    data, views, accessors, meshes = b"", [], [], []
    for p in parts:
        ids = {}
        for k, a in p.items():
            if k == "name":
                continue
            views.append(dict(buffer=0, byteOffset=len(data), byteLength=a.nbytes, target=34963 if k == "index" else 34962))
            size = 1 if a.ndim == 1 else a.shape[1]
            acc = dict(bufferView=len(views) - 1, componentType=5125 if k == "index" else 5126, count=len(a), type={1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4"}[size])
            if k == "POSITION":
                acc.update(min=a.min(0).tolist(), max=a.max(0).tolist())
            accessors.append(acc)
            ids[k] = len(accessors) - 1
            data += a.tobytes()
        meshes.append(dict(name=p["name"], primitives=[dict(attributes={k: v for k, v in ids.items() if k != "index"}, indices=ids["index"])]))
    names = [dict(name=m["name"], mesh=i) for i, m in enumerate(meshes)]
    head = json.dumps(dict(asset=dict(version="2.0"), scene=0, scenes=[dict(nodes=list(range(len(names))))], nodes=names, meshes=meshes, accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(data))])).encode()
    head += b" " * (-len(head) % 4)
    with open(out("models/cat_tips.glb"), "wb") as f:
        f.write(b"glTF" + struct.pack("<II", 2, 28 + len(head) + len(data)) + struct.pack("<I", len(head)) + b"JSON" + head + struct.pack("<I", len(data)) + b"BIN\0" + data)
    print("SAVED models/cat_tips.glb", f"{(28 + len(head) + len(data)) / 1e6:.2f} MB")


SOFT = {"sofa": (0.42, 0.35), "cattower": (0.80, 0.35)}                           # depth as a share of width (from build_level.py), triangles kept
THIN = {"SM_RugA": 0.09, "SM_RugB": 0.09, "SM_Curtain": 0.4, "SM_StartGate": 0.35, "SM_Bookcase": 0.5, "SM_ToyBlock": 0.4, "SM_Lamp": 0.6}
NO_HIT = ("SM_RugA", "SM_RugB", "SM_StartLine", "SM_Curtain", "SM_CurtainRod")


def room():
    R = read(f"{EXP}/room/room.json")
    clear()
    meshes, skipped, hits = {}, [], []
    group = {n: node(n) for n in ("Track", "Room", "Furniture")}
    for e in R["place"]:
        n = e["mesh"]
        key = n[5:] if e.get("soft") else n
        if e.get("soft") and key not in SOFT:
            skipped.append(key)
            continue
        if n not in meshes:
            if e.get("soft"):
                have = set(bpy.data.objects)
                bpy.ops.import_scene.gltf(filepath=f"{FURNITURE}/room_{key}_00002.glb")
                new = [o for o in bpy.data.objects if o not in have]
                o = next(x for x in new if x.type == "MESH")
                mw = o.matrix_world.copy()
                o.parent = None
                o.data.transform(mw)
                o.matrix_world.identity()
                thin(o, SOFT[key][1])
                for i in bpy.data.images:
                    if max(i.size) > 1024:
                        i.scale(1024, 1024)
                meshes[n] = o.data
                for x in new:
                    bpy.data.objects.remove(x)
            else:
                o = fbx(f"{EXP}/room/{n}.fbx", n, THIN.get(n, 1.0))
                meshes[n] = o.data
                bpy.data.objects.remove(o)
            meshes[n].name = key
        o = bpy.data.objects.new(key, meshes[n])
        bpy.context.scene.collection.objects.link(o)
        o.location, o.rotation_euler = e["loc"], (0, 0, math.radians(e["yaw"]))
        if e.get("soft"):
            c = np.array([v.co for v in meshes[n].vertices])
            lo, size = c.min(0), c.max(0) - c.min(0)
            s = e["scale"] / max(size[0], size[2])
            o.scale = (s, s * SOFT[key][0] * size[0] / size[1], s)
            o.location.z += -lo[2] * s - 0.06
        o.parent = group["Furniture" if e.get("soft") else "Track" if n.startswith(("SM_Curb", "SM_Start", "SM_Ramp", "SM_Tunnel")) else "Room"]
        if n not in NO_HIT:
            hits.append(o)
    for n, p in R["palette"].items():
        if n not in bpy.data.materials:
            continue
        pic = picture(f"{EXP}/room/tex/T_Picture{n[-1]}.png", 1024) if n.startswith("R_Pic") else None
        paint(n, p["color"], 0.35 if pic else p["roughness"], p["metallic"], 0.9 if n == "R_Shade" else 0, image=pic, double=n in ("R_Linen", "R_WoolCream", "R_Shade"))
    col = [o for o in bpy.data.objects if o.name.startswith(("SM_RugA_Col", "SM_RugB_Col"))]
    for o in col:
        o.parent = None                                                          # or it would be exported with its group
        bpy.context.scene.collection.objects.unlink(o)
    print("LEFT OUT (never made in 3D for catcart either):", sorted(set(skipped)))
    save("models/room.glb")
    for o in list(bpy.data.objects):                                             # collision: solid things only, positions only
        if o not in hits:
            bpy.data.objects.remove(o) if o.type == "MESH" else None
    for o in col:
        bpy.context.scene.collection.objects.link(o)
    X0, X1, Y0, Y1, H = R["bounds"]
    F, D = 0.95, 6.0                                                             # plain boxes in front of mouldings, so karts glide along the walls
    for i, ((x, y), (sx, sy)) in enumerate([((X0 + F - D / 2, (Y0 + Y1) / 2), (D, Y1 - Y0)), ((X1 - F + D / 2, (Y0 + Y1) / 2), (D, Y1 - Y0)),
                                            (((X0 + X1) / 2, Y0 + F - D / 2), (X1 - X0, D)), (((X0 + X1) / 2, Y1 - F + D / 2), (X1 - X0, D)), ((X0 + 4.2, 8), (7.7, 47.4))]):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, 10))
        bpy.context.object.name, bpy.context.object.scale = f"Barrier_{i}", (sx, sy, 20)
    save("models/room_collision.glb", export_materials="NONE", export_normals=False, export_texcoords=False)


def common():
    """The pieces of the living room that every track needs, each on its own at the origin."""
    R = read(f"{EXP}/room/room.json")
    clear()
    for n in ("SM_StartGate", "SM_StartLine", "SM_ToyBlock"):
        fbx(f"{EXP}/room/{n}.fbx", n, THIN.get(n, 1.0))
    for n, p in R["palette"].items():
        if n in bpy.data.materials:
            paint(n, p["color"], p["roughness"], p["metallic"])
    save("models/common.glb")


def textures():
    clear()
    for f in sorted(os.listdir(f"{EXP}/room/tex")):
        if not f.startswith("T_Picture"):
            write(f"textures/surfaces/{f[2:-4].replace('_D', '_detail').replace('_N', '_normal')}.webp", raw(f"{EXP}/room/tex/{f}", 1024)[..., :3], 76)
    for f in sorted(os.listdir(f"{EXP}/ui")):
        if f.endswith(".png") and not f.startswith("T_Face"):                    # the portraits were photographed in the web game, so all six match
            i = picture(f"{EXP}/ui/{f}")
            i.pixels[0]                                                          # makes Blender read the file before it gets a new name
            i.file_format, i.filepath_raw = "WEBP", out(f"ui/{f[2:-4].lower()}.webp")
            i.save(quality=88)
    for f in sorted(os.listdir(f"{EXP}/sound")):
        shutil.copy(f"{EXP}/sound/{f}", out(f"sounds/{f}"))


for g in sys.argv[sys.argv.index("--") + 1:]:
    globals()[g]()
