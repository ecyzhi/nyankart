# Materials for the kart and the room. Slot names on the meshes decide which one each surface gets.
import json

mel, lib = unreal.MaterialEditingLibrary, unreal.EditorAssetLibrary
tools = unreal.AssetToolsHelpers.get_asset_tools()
MP, S = unreal.MaterialProperty, unreal.MaterialSamplerType
T = "/Game/Room/Textures"
report = {}


def material(folder, name):
    path = f"{folder}/{name}"
    if lib.does_asset_exist(path):
        m = lib.load_asset(path)
        mel.delete_all_material_expressions(m)
        return m
    return tools.create_asset(name, folder, unreal.Material, unreal.MaterialFactoryNew())


def node(m, cls, x, y, **props):
    e = mel.create_material_expression(m, cls, x, y)
    for k, v in props.items():
        e.set_editor_property(k, v)
    return e


def scalar(m, name, value, x, y):
    return node(m, unreal.MaterialExpressionScalarParameter, x, y, parameter_name=name, default_value=value)


def vector(m, name, rgb, x, y):
    return node(m, unreal.MaterialExpressionVectorParameter, x, y, parameter_name=name, default_value=unreal.LinearColor(*rgb, 1))


def custom(m, code, inputs, x, y, kind="CMOT_FLOAT3", note="Custom"):
    c = node(m, unreal.MaterialExpressionCustom, x, y, code=code, description=note, output_type=getattr(unreal.CustomMaterialOutputType, kind))
    ins = []
    for n in inputs:
        ci = unreal.CustomInput()
        ci.set_editor_property("input_name", n)
        ins.append(ci)
    c.set_editor_property("inputs", ins)
    for n, src in inputs.items():
        e, out = src if isinstance(src, tuple) else (src, "")
        if not mel.connect_material_expressions(e, out, c, n):
            report[f"{note} {n}"] = "not connected"
    return c


def finish(m, outs, nanite=True):
    for prop, src in outs.items():
        e, out = src if isinstance(src, tuple) else (src, "")
        mel.connect_material_property(e, out, prop)
    if nanite:
        mel.set_material_usage(m, unreal.MaterialUsage.MATUSAGE_NANITE)
    mel.recompile_material(m)
    bad = mel.get_material_error_expressions(m)
    if bad:
        report[m.get_name()] = [str(b) for b in bad]


# --- one tinted, textured material for wool, rope, linen, paint and plain wood -------------------
m = material("/Game/Room/Materials", "M_Surface")
uv = custom(m, "return UV * Tiling;", {"UV": node(m, unreal.MaterialExpressionTextureCoordinate, -1300, 0), "Tiling": scalar(m, "Tiling", 0.25, -1300, 120)}, -1100, 0, "CMOT_FLOAT2", "Tile")
d = node(m, unreal.MaterialExpressionTextureSampleParameter2D, -850, 0, parameter_name="Detail", texture=lib.load_asset(f"{T}/T_wool_D"), sampler_type=S.SAMPLERTYPE_COLOR)
n = node(m, unreal.MaterialExpressionTextureSampleParameter2D, -850, 320, parameter_name="Normal", texture=lib.load_asset(f"{T}/T_wool_N"), sampler_type=S.SAMPLERTYPE_NORMAL)
for e in (d, n):
    mel.connect_material_expressions(uv, "", e, "UVs")
tint = vector(m, "Tint", (0.5, 0.5, 0.5), -850, -220)
# the detail is stored around sRGB mid grey, which is 0.214 once linear
col = custom(m, "return Tint * lerp(1.0, D / 0.214, Strength);", {"Tint": tint, "D": (d, "RGB"), "Strength": scalar(m, "DetailStrength", 0.85, -850, -60)}, -500, 0, note="Tinted")
rough = custom(m, "return saturate(R + (0.214 - D.g) * V);", {"R": scalar(m, "Roughness", 0.9, -850, 560), "D": (d, "RGB"), "V": scalar(m, "RoughnessVariation", 0.3, -850, 640)}, -500, 420, "CMOT_FLOAT1", "Rough")
nrm = custom(m, "return normalize(float3(N.xy * A, N.z));", {"N": (n, "RGB"), "A": scalar(m, "Bump", 1.0, -850, 740)}, -500, 640, note="Bump")
glow = custom(m, "return Tint * G;", {"Tint": tint, "G": scalar(m, "Glow", 0.0, -850, 840)}, -500, 820, note="Glow")
finish(m, {MP.MP_BASE_COLOR: col, MP.MP_ROUGHNESS: rough, MP.MP_NORMAL: nrm, MP.MP_METALLIC: scalar(m, "Metallic", 0.0, -500, 940), MP.MP_EMISSIVE_COLOR: glow})

# --- the floor: long oak boards laid in world space, no two alike ---------------------------------
m = material("/Game/Room/Materials", "M_OakFloor")
wp = node(m, unreal.MaterialExpressionWorldPosition, -1300, 0)
to = node(m, unreal.MaterialExpressionTextureObjectParameter, -1300, 200, parameter_name="Grain", texture=lib.load_asset(f"{T}/T_wood_D"), sampler_type=S.SAMPLERTYPE_COLOR)
BOARD = """
float2 q = P.xy / float2(2400.0, 270.0);                  // one board, in centimetres
float row = floor(q.y);
q.x += frac(sin(row * 12.9898) * 43758.5453) * 7.0;
float2 id = float2(floor(q.x), row);
float3 r = frac(sin(float3(dot(id, float2(127.1, 311.7)), dot(id, float2(269.5, 183.3)), dot(id, float2(419.2, 371.9)))) * 43758.5453);
float2 f = frac(q);
float2 e = min(f, 1.0 - f) * float2(2400.0, 270.0);       // distance to the board's edge
"""
col = custom(m, BOARD + """
float2 uv = P.xy / float2(1500.0, 760.0);
float3 g = Texture2DSampleGrad(Grain, GrainSampler, uv + r.xy * 9.0, ddx(uv), ddy(uv)).rgb / 0.214;
float3 tone = lerp(float3(0.36, 0.170, 0.066), float3(0.56, 0.300, 0.130), r.z) * lerp(0.86, 1.10, r.x);
float gap = smoothstep(0.6, 3.2, min(e.x, e.y));
return tone * lerp(1.0, g, 0.9) * lerp(0.16, 1.0, gap);
""", {"P": wp, "Grain": to}, -700, 0, note="Boards")
rough = custom(m, BOARD + "float gap = smoothstep(0.6, 3.2, min(e.x, e.y)); return lerp(0.85, lerp(0.26, 0.40, r.y), gap);", {"P": wp}, -700, 260, "CMOT_FLOAT1", "BoardRough")
nrm = custom(m, BOARD + """
float2 s = (f - 0.5) * 2.0 * float2(1200.0, 135.0);
float2 k = saturate(1.0 - (float2(1200.0, 135.0) - abs(s)) / 3.4) * sign(s) * 0.55;    // softened edges
return normalize(float3(k + (r.xy - 0.5) * 0.018, 1.0));
""", {"P": wp}, -700, 460, note="BoardEdges")
finish(m, {MP.MP_BASE_COLOR: col, MP.MP_ROUGHNESS: rough, MP.MP_NORMAL: nrm})

m = material("/Game/Room/Materials", "M_Picture")
p = node(m, unreal.MaterialExpressionTextureSampleParameter2D, -500, 0, parameter_name="Picture", texture=lib.load_asset(f"{T}/T_PictureA"), sampler_type=S.SAMPLERTYPE_COLOR)
finish(m, {MP.MP_BASE_COLOR: (p, "RGB"), MP.MP_ROUGHNESS: scalar(m, "Roughness", 0.35, -500, 260)})

# --- kart: lacquer over colour, and plain metal, rubber and leather -------------------------------
m = material("/Game/Kart/Materials", "M_KartPaint")
m.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_CLEAR_COAT)
finish(m, {MP.MP_BASE_COLOR: vector(m, "Tint", (1, 0.45, 0.004), -500, 0), MP.MP_ROUGHNESS: scalar(m, "Roughness", 0.32, -500, 200),
           MP.MP_CUSTOM_DATA0: scalar(m, "Lacquer", 1.0, -500, 300), MP.MP_CUSTOM_DATA1: scalar(m, "LacquerRoughness", 0.05, -500, 400)})
m = material("/Game/Kart/Materials", "M_KartPart")
tint = vector(m, "Tint", (0.5, 0.5, 0.5), -800, 0)
glow = custom(m, "return Tint * G;", {"Tint": tint, "G": scalar(m, "Glow", 0.0, -800, 220)}, -500, 220, note="Glow")
finish(m, {MP.MP_BASE_COLOR: tint, MP.MP_ROUGHNESS: scalar(m, "Roughness", 0.5, -500, 340), MP.MP_METALLIC: scalar(m, "Metallic", 0.0, -500, 440), MP.MP_EMISSIVE_COLOR: glow})


def instance(folder, name, parent, scalars=(), tint=None, textures=()):
    path = f"{folder}/{name}"
    mi = lib.load_asset(path) if lib.does_asset_exist(path) else tools.create_asset(name, folder, unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
    mel.set_material_instance_parent(mi, parent)
    for k, v in dict(scalars).items():
        mel.set_material_instance_scalar_parameter_value(mi, k, v)
    if tint:
        mel.set_material_instance_vector_parameter_value(mi, "Tint", unreal.LinearColor(*tint, 1))
    for k, v in dict(textures).items():
        mel.set_material_instance_texture_parameter_value(mi, k, lib.load_asset(v))
    mel.update_material_instance(mi)
    return mi


kart = json.load(open("D:/repos/catcart/Art/export/kart/kart.json"))["palette"]
room = json.load(open("D:/repos/catcart/Art/export/room/room.json"))["palette"]
slots = {}
paint, part = lib.load_asset("/Game/Kart/Materials/M_KartPaint"), lib.load_asset("/Game/Kart/Materials/M_KartPart")
for k, v in kart.items():
    if k in ("K_Paint", "K_Cream"):
        slots[k] = instance("/Game/Kart/Materials", f"MI_{k}", paint, tint=v["color"])
    else:
        slots[k] = instance("/Game/Kart/Materials", f"MI_{k}", part, {"Roughness": v["roughness"], "Metallic": v["metallic"], "Glow": v["emissive"] * 4}, v["color"])
surf = lib.load_asset("/Game/Room/Materials/M_Surface")
LOOK = {"R_Wool": ("wool", 0.55, 1.4, .95, .9), "R_Sisal": ("wool", 0.9, 1.6, .95, 1.0), "R_Carpet": ("carpet", 0.30, 1.5, .96, .9), "R_Linen": ("linen", 0.22, 0.8, .9, .8),
        "R_Wall": ("plaster", 0.05, 0.6, .92, .5), "R_Ceiling": ("plaster", 0.05, 0.5, .95, .4), "R_White": ("paint", 0.10, 0.4, .42, .35), "R_Paint": ("paint", 0.45, 0.8, .30, .8),
        "R_Oak": ("wood", 0.20, 0.5, .42, .9), "R_DarkOak": ("wood", 0.12, 0.5, .34, .9), "R_Book": ("linen", 0.45, 0.6, .65, .6), "R_Paper": ("wood", 0.4, 0.5, .9, .35),
        "R_Brass": ("paint", 0.2, 0.2, .22, .3), "R_Shade": ("linen", 0.25, 0.6, .9, .5), "R_Clay": ("plaster", 0.2, 0.8, .8, .6), "R_Ink": ("paint", 0.45, 0.8, .35, .6), "R_Col": ("paint", 1, 0, 1, 0)}
for k, v in room.items():
    if k.startswith("R_Pic"):
        slots[k] = instance("/Game/Room/Materials", f"MI_{k}", lib.load_asset("/Game/Room/Materials/M_Picture"), textures={"Picture": f"{T}/T_Picture{k[-1]}"})
        continue
    key = max((q for q in LOOK if k.startswith(q)), key=len, default=None)
    if key is None:
        report[k] = "no look"
        continue
    tex, tiling, bump, rough, detail = LOOK[key]
    slots[k] = instance("/Game/Room/Materials", f"MI_{k}", surf, {"Tiling": tiling, "Bump": bump, "Roughness": rough, "DetailStrength": detail, "Metallic": v["metallic"],
                                                                 "Glow": 0.9 if k == "R_Shade" else 0.0}, v["color"], {"Detail": f"{T}/T_{tex}_D", "Normal": f"{T}/T_{tex}_N"})
floor = lib.load_asset("/Game/Room/Materials/M_OakFloor")
count = 0
for folder in ("/Game/Kart/Meshes", "/Game/Room/Meshes"):
    for a in lib.list_assets(folder):
        mesh = lib.load_asset(a)
        if isinstance(mesh, unreal.StaticMesh):
            for i, s in enumerate(mesh.get_editor_property("static_materials")):
                name = str(s.get_editor_property("material_slot_name"))
                mesh.set_material(i, floor if mesh.get_name() == "SM_Floor" else slots.get(name) or report.setdefault(f"{mesh.get_name()}:{name}", None))
                count += 1
lib.save_directory("/Game", only_if_is_dirty=True, recursive=True)
report["surfaces set"] = count
report
