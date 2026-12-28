# The general cat in Unreal: imports body, fur, coat maps and accessories, and builds BP_Cat, whose look is a list of settings.
# Run it through cat.py. A new cat is one more line in ../looks.json; a new coat is one more function in ../scripts/coats.py.
# BP_Cat's parts were first made by cat_blueprint.py, and the cap's leather and the glass eyes by cat_materials.py.
# STEP is set by the caller: "import", "materials" or "blueprint". Settings of a cat are plain variables; ApplyLook puts them on.
import asyncio, json, os

lib, tools, mel = unreal.EditorAssetLibrary, unreal.AssetToolsHelpers.get_asset_tools(), unreal.MaterialEditingLibrary
MAT, SHARED = "/Game/Cats/General", "/Game/Cats/Shared"
BODIES = {"General": "D:/repos/catcart/Art/export/cat", "General2": "D:/repos/catcart/Art/export/cat2"}      # folder in /Game/Cats: exported files
OUT, DIR = BODIES[BODY], f"/Game/Cats/{BODY}"                                   # BODY is set by the caller too
MP = unreal.MaterialProperty
report = {}


def bring(path, dest, options=None):
    t = unreal.AssetImportTask()
    t.filename, t.destination_path, t.automated, t.replace_existing, t.save = path, dest, True, True, True
    if options:
        t.options = options
    tools.import_asset_tasks([t])
    return [str(p) for p in t.imported_object_paths]


if STEP == "import":
    for f in sorted(os.listdir(OUT)):
        if f.endswith(".png"):
            bring(f"{OUT}/{f}", DIR)
            t = lib.load_asset(f"{DIR}/{f[:-4]}")
            t.set_editor_property("srgb", False)
            bumps = f == "T_Cat_N.png"
            t.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_NORMALMAP if bumps else unreal.TextureCompressionSettings.TC_BC7)
            t.set_editor_property("flip_green_channel", bumps)       # glTF normals point up, Unreal's point down
            lib.save_loaded_asset(t)
            await asyncio.sleep(0)
    if not PATTERNS_ONLY:
        ui = unreal.FbxImportUI()
        ui.import_mesh, ui.import_materials, ui.import_textures, ui.import_as_skeletal = True, False, False, False
        ui.mesh_type_to_import = unreal.FBXImportType.FBXIT_STATIC_MESH
        sm = ui.static_mesh_import_data
        sm.combine_meshes, sm.auto_generate_collision, sm.generate_lightmap_u_vs = True, False, False
        sm.normal_import_method = unreal.FBXNormalImportMethod.FBXNIM_IMPORT_NORMALS
        sm.build_nanite = True
        for f in sorted(os.listdir(OUT)):
            if f.endswith(".fbx") and not f.startswith("SM_Fur"):          # those belong to layer_fur.py
                bring(f"{OUT}/{f}", DIR, ui)
                m = lib.load_asset(f"{DIR}/{f[:-4]}")
                report[f] = m.get_num_uv_channels(0) if hasattr(m, "get_num_uv_channels") else "ok"
                await asyncio.sleep(0)


def material(name, two_sided=False, folder=MAT):
    path = f"{folder}/{name}"
    if lib.does_asset_exist(path):
        m = lib.load_asset(path)
        mel.delete_all_material_expressions(m)
    else:
        m = tools.create_asset(name, folder, unreal.Material, unreal.MaterialFactoryNew())
    m.set_editor_property("two_sided", two_sided)
    return m


def node(m, cls, x, y, **props):
    e = mel.create_material_expression(m, cls, x, y)
    for k, v in props.items():
        e.set_editor_property(k, v)
    return e


def code(m, x, y, text, note, inputs, kind="CMOT_FLOAT3"):
    c = node(m, unreal.MaterialExpressionCustom, x, y, code=text, description=note, output_type=getattr(unreal.CustomMaterialOutputType, kind))
    ins = []
    for n in inputs:
        i = unreal.CustomInput()
        i.set_editor_property("input_name", n)
        ins.append(i)
    c.set_editor_property("inputs", ins)
    for n, (e, out) in inputs.items():
        if not mel.connect_material_expressions(e, out, c, n):
            report[f"{note} {n}"] = "not connected"
    return c


def finish(m, outs, usage=None):
    for p, (e, out) in outs.items():
        if not mel.connect_material_property(e, out, p):
            report[f"{m.get_name()} {p}"] = "not connected"
    if usage:
        mel.set_material_usage(m, usage)
    mel.recompile_material(m)
    report[m.get_name() + " errors"] = [str(e) for e in mel.get_material_error_expressions(m)]


if STEP == "materials":
    S = unreal.MaterialSamplerType
    lin = lambda v: v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    rgb = lambda h: unreal.LinearColor(*[lin(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)], 1)
    grey = json.load(open("D:/repos/catcart/Art/looks.json"))["Grey"]
    colours = lambda m: {n: (node(m, unreal.MaterialExpressionVectorParameter, -1100, 300 + 160 * i, parameter_name=n, default_value=rgb(grey[k])), "")
                         for i, (n, k) in enumerate((("Base", "base"), ("Marking", "marking"), ("Patch", "patch"), ("White", "white")))}
    MIX = "float3 look = lerp(Base.rgb, Patch.rgb, P.g);\nlook = lerp(look, Marking.rgb, P.r);\nlook = lerp(look, White.rgb, P.b);\n"
    scalar = lambda m, n, v, y: (node(m, unreal.MaterialExpressionScalarParameter, -500, y, parameter_name=n, default_value=v), "")

    # --- fur: the colour comes from the coat map at the hair's root
    m = material("M_CoatFur", True)
    m.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_HAIR)
    m.set_editor_property("tangent_space_normal", False)
    hair = node(m, unreal.MaterialExpressionHairAttributes, -1500, 0)
    names = [str(n) for n in mel.get_material_expression_output_names(hair)]
    report["hair outputs"] = names
    pat = node(m, unreal.MaterialExpressionTextureSampleParameter2D, -1100, 0, parameter_name="Pattern", texture=lib.load_asset(f"{MAT}/T_Coat_SoftTabby"),
               sampler_type=S.SAMPLERTYPE_LINEAR_COLOR, mip_value_mode=unreal.TextureMipValueMode.TMVM_MIP_LEVEL, const_mip_value=0)
    root = next(n for n in names if n.replace(" ", "").lower() in ("rootuv", "uv"))
    seed = next(n for n in names if n.lower() == "seed")
    report["root uv"] = mel.connect_material_expressions(hair, root, pat, "UVs")
    c = code(m, -500, 0, MIX + "// Measured in the room: a strand of this colour makes a coat that looks like the chosen one\nfloat3 strand = pow(max(look, 0.0001), 1.1) * (0.69 + 0.28 * look * look);\nreturn min(strand * P.a * 1.4 * lerp(0.84, 1.18, frac(Seed * 7.31)) * lerp(0.72, 1.24, saturate(Along * 1.4)), 0.96);        // darker at the root: that gives a coat depth", "CoatColour",
             {"P": (pat, "RGBA"), **colours(m), "Seed": (hair, seed), "Along": (hair, "U")})
    flat = code(m, -500, 700, "float3 t = normalize(T);\nreturn normalize(t - Amount * dot(t, V) * V + 0.0001);", "LieFlat",
                {"T": (node(m, unreal.MaterialExpressionVertexNormalWS, -900, 1000), ""), "V": (node(m, unreal.MaterialExpressionCameraVectorWS, -900, 1100), ""), "Amount": scalar(m, "LieFlat", 0.8, 900)})
    finish(m, {MP.MP_BASE_COLOR: (c, ""), MP.MP_ROUGHNESS: scalar(m, "Roughness", 0.62, 260), MP.MP_METALLIC: scalar(m, "Scatter", 1.0, 360), MP.MP_SPECULAR: scalar(m, "Specular", 0.06, 460),
               MP.MP_CUSTOM_DATA0: scalar(m, "LightThrough", 0.0, 560), MP.MP_NORMAL: (flat, "")}, unreal.MaterialUsage.MATUSAGE_HAIR_STRANDS)

    # --- whiskers: thin white hairs would look grey, so they glow a little
    m = material("M_Whisker", True)
    m.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_HAIR)
    pale, shine = node(m, unreal.MaterialExpressionConstant3Vector, -500, 0, constant=unreal.LinearColor(0.95, 0.94, 0.92, 1)), node(m, unreal.MaterialExpressionConstant3Vector, -500, 200, constant=unreal.LinearColor(0.26, 0.255, 0.25, 1))
    finish(m, {MP.MP_BASE_COLOR: (pale, ""), MP.MP_EMISSIVE_COLOR: (shine, ""), MP.MP_ROUGHNESS: scalar(m, "Roughness", 0.5, 400)}, unreal.MaterialUsage.MATUSAGE_HAIR_STRANDS)

    # --- skin: the same coat colours a little darker, with nose, ears and pads in their own
    m = material("M_CoatSkin")
    uv = node(m, unreal.MaterialExpressionTextureCoordinate, -1500, 0, coordinate_index=1)
    pat = node(m, unreal.MaterialExpressionTextureSampleParameter2D, -1100, 0, parameter_name="Pattern", texture=lib.load_asset(f"{MAT}/T_Coat_SoftTabby"), sampler_type=S.SAMPLERTYPE_LINEAR_COLOR)
    parts = node(m, unreal.MaterialExpressionTextureSampleParameter2D, -1100, -260, parameter_name="Parts", texture=lib.load_asset(f"{MAT}/T_Cat_Parts"), sampler_type=S.SAMPLERTYPE_LINEAR_COLOR)
    for t in (pat, parts):
        mel.connect_material_expressions(uv, "", t, "UVs")
    more = {n: (node(m, unreal.MaterialExpressionVectorParameter, -1100, 960 + 160 * i, parameter_name=n, default_value=rgb(grey[k])), "") for i, (n, k) in enumerate((("Nose", "nose"), ("Pads", "pads")))}
    c = code(m, -500, 0, MIX + "look = pow(max(look, 0.0001), 1.25) * P.a * 1.4 * 0.60;\nlook = lerp(look, Pads.rgb * 0.8, smoothstep(0.3, 0.7, K.g));\nlook = lerp(look, Nose.rgb * 0.85, smoothstep(0.3, 0.7, K.r));\nreturn lerp(look, float3(0.012, 0.009, 0.008), smoothstep(0.2, 0.5, K.b));        // a dark rim round the eyes", "SkinColour",
             {"P": (pat, "RGBA"), "K": (parts, "RGBA"), **colours(m), **more})
    r = code(m, -500, 300, "return lerp(0.75, 0.38, smoothstep(0.3, 0.7, K.r));", "Damp nose", {"K": (parts, "RGBA")}, "CMOT_FLOAT1")
    bump = node(m, unreal.MaterialExpressionTextureSampleParameter2D, -1100, 1400, parameter_name="Bump", texture=lib.load_asset("/Game/Cats/Grey/T_grey_N"), sampler_type=S.SAMPLERTYPE_NORMAL)
    finish(m, {MP.MP_BASE_COLOR: (c, ""), MP.MP_ROUGHNESS: (r, ""), MP.MP_NORMAL: (bump, "RGB")}, unreal.MaterialUsage.MATUSAGE_NANITE)

    # --- cloth for scarves and bandanas
    m = material("M_Cloth", True)
    m.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_CLOTH)
    tint = node(m, unreal.MaterialExpressionVectorParameter, -700, 0, parameter_name="Tint", default_value=unreal.LinearColor(0.7, 0.7, 0.7, 1))
    fuzz = code(m, -400, 200, "return Tint.rgb * 0.45 + 0.05;", "Fuzz", {"Tint": (tint, "")})
    finish(m, {MP.MP_BASE_COLOR: (tint, ""), MP.MP_ROUGHNESS: scalar(m, "Roughness", 0.88, 300), MP.MP_SUBSURFACE_COLOR: (fuzz, ""), MP.MP_CUSTOM_DATA0: scalar(m, "Cloth", 0.6, 400)}, unreal.MaterialUsage.MATUSAGE_NANITE)

    # --- round eyes with a white edge and a soft window light in them, whatever the room looks like
    m = material("M_CatEye2", folder=SHARED)
    vec = lambda n, h, y: (node(m, unreal.MaterialExpressionVectorParameter, -1100, y, parameter_name=n, default_value=rgb(h)), "")
    src = {"P": (node(m, unreal.MaterialExpressionLocalPosition, -1100, -100), ""), "Iris": vec("Iris", "8FB53C", 0), "Side": scalar(m, "Side", 1.0, 200), "Shift": scalar(m, "Shift", 0.018, 300),
           "IrisSize": scalar(m, "IrisSize", 0.915, 400), "Pupil": scalar(m, "Pupil", 0.70, 500), "Gaze": scalar(m, "Gaze", 0.0, 550), "V": (node(m, unreal.MaterialExpressionCameraVectorWS, -1100, 600), ""),
           "N": (node(m, unreal.MaterialExpressionVertexNormalWS, -1100, 700), "")}
    c = code(m, -100, 0, """
float3 n = normalize(P);
float sn, cs;
sincos(Gaze, sn, cs);
float3 o = n;
n = float3(n.x * cs + n.y * sn, n.y * cs - n.x * sn, n.z);      // the look can wander over the eyeball: BP_Kart turns it into corners
float2 q = float2(n.y * Side + Shift, n.z);                 // the iris sits a little towards the nose
float r = n.x > 0.0 ? length(q) : 2.0 - length(q);         // the back of the eyeball is white, or a second iris shows there from the side
float w = fwidth(r) + 0.006;
float3 white = float3(0.80, 0.78, 0.76) * lerp(1.0, 0.45, smoothstep(0.80, 1.0, length(o.yz)));
float t = saturate((r - Pupil) / (IrisSize - Pupil));
float a = atan2(q.y, q.x);
float fibre = 0.90 + 0.10 * sin(a * 41.0 + 1.7 * sin(a * 9.0)) * (1.0 - t);
float3 iris = Iris * lerp(1.55, 0.55, t * t) * fibre * lerp(1.45, 0.70, saturate(n.z * 0.8 + 0.5));
float3 dark = float3(0.0035, 0.004, 0.006);
iris = lerp(iris, dark, smoothstep(0.80, 1.0, t) * 0.92);
float3 col = lerp(iris, white, smoothstep(IrisSize - w, IrisSize + w, r));
return lerp(dark, col, smoothstep(Pupil - w, Pupil + w, r));""", "Eye", {k: src[k] for k in ("P", "Iris", "Side", "Shift", "IrisSize", "Pupil", "Gaze")})
    g = code(m, -100, 500, """
float3 right = normalize(cross(float3(0, 0, 1), V)), up = cross(V, right);
float3 h = normalize(V + right * 0.30 + up * 0.42);
float2 d = float2(dot(N, right) - dot(h, right), dot(N, up) - dot(h, up));
d = float2(d.x + 0.25 * d.y, d.y);
float window = smoothstep(0.075, 0.050, length(max(abs(d) - float2(0.055, 0.075), 0.0)));
float3 h2 = normalize(V - right * 0.26 - up * 0.30);
float spark = smoothstep(0.075, 0.045, length(N - h2)) * 0.40;
return saturate(window + spark) * step(0.0, dot(N, V));""", "WindowLight", {"V": src["V"], "N": src["N"]}, "CMOT_FLOAT1")
    glow = code(m, 200, 500, "return float3(1.0, 0.98, 0.95) * G * Bright;", "Glow", {"G": (g, ""), "Bright": scalar(m, "Bright", 1.6, 650)})
    finish(m, {MP.MP_BASE_COLOR: (c, ""), MP.MP_ROUGHNESS: scalar(m, "Roughness", 0.06, 800), MP.MP_SPECULAR: scalar(m, "Specular", 0.6, 900), MP.MP_EMISSIVE_COLOR: (glow, "")}, unreal.MaterialUsage.MATUSAGE_NANITE)

    # --- what each mesh and groom wears by default
    gear = lib.load_asset("/Game/Cats/Grey/MI_grey_Skin")
    lib.load_asset(f"{SHARED}/M_CatSkin").set_editor_property("two_sided", True)
    mel.recompile_material(lib.load_asset(f"{SHARED}/M_CatSkin"))
    for a in lib.list_assets(DIR, True):
        o = lib.load_asset(a)
        n = o.get_name()
        if n.startswith("SM_Fur"):
            continue
        if isinstance(o, unreal.StaticMesh):
            o.set_material(0, lib.load_asset(f"{MAT}/M_CoatSkin") if n.startswith("SM_Cat_") else gear if n in ("SM_Wear_Cap", "SM_Wear_Goggles") else lib.load_asset(f"{MAT}/M_Cloth"))
        elif isinstance(o, unreal.GroomAsset):
            slot = unreal.HairGroupsMaterial()
            slot.set_editor_property("material", lib.load_asset(f"{MAT}/" + ("M_Whisker" if n == "GR_Cat_Whiskers" and BODY != "General" else "M_CoatFur")))
            slot.set_editor_property("slot_name", "Fur")
            o.set_editor_property("hair_groups_materials", [slot])
            groups = []
            for g in o.get_editor_property("hair_groups_rendering"):
                k = g.copy()                                     # the slot name can only be set through text
                k.import_text(g.export_text().replace('MaterialSlotName=""', 'MaterialSlotName="Fur"').replace("HairShadowDensity=1.000000", "HairShadowDensity=0.200000"))
                groups.append(k)
            o.set_editor_property("hair_groups_rendering", groups)
    lib.save_directory("/Game/Cats", only_if_is_dirty=True, recursive=True)

if STEP == "blueprint":
    sds, F, BEL = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem), unreal.SubobjectDataBlueprintFunctionLibrary, unreal.BlueprintEditorLibrary
    looks = json.load(open("D:/repos/catcart/Art/looks.json"))
    V = lambda p: unreal.Vector(p[0] * 100, -p[1] * 100, p[2] * 100)                # Blender metres to Unreal centimetres
    bp = lib.load_asset(f"{SHARED}/BP_Cat")
    have = {str(F.get_variable_name(F.get_data(h))): h for h in sds.k2_gather_subobject_data_for_blueprint(bp)}
    for name, parent, cls in (("CrownFur", "Head", unreal.GroomComponent), ("HeadWear", "Head", unreal.StaticMeshComponent), ("NeckWear", "Body", unreal.StaticMeshComponent)):
        if name not in have:
            h, why = sds.add_new_subobject(unreal.AddNewSubobjectParams(parent_handle=have[parent], new_class=cls, blueprint_context=bp))
            sds.rename_subobject(h, name)
            have[name] = h
    ch = unreal.LightingChannels()                                                  # 0: the room, 1: the soft light that follows the camera
    ch.import_text("(bChannel0=True,bChannel1=True,bChannel2=False)")

    layered = lambda l: l.get("fur", "layers") == "layers" and l.get("body") == "General2"      # layers exist for the second body

    def fill(b, body, bare=False):
        """Puts the meshes and fur of one of the general bodies into the parts of a cat blueprint."""
        DIR, info = f"/Game/Cats/{body}", json.load(open(f"{BODIES[body]}/cat.json"))
        for h in sds.k2_gather_subobject_data_for_blueprint(b):
            d = F.get_data(h)
            n, c = str(F.get_variable_name(d)), F.get_object_for_blueprint(d, b)
            if n not in have or not isinstance(c, unreal.PrimitiveComponent) or n.endswith(("Coat", "Tips")):      # the layered fur: layer_fur.py
                continue
            c.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)
            c.set_editor_property("lighting_channels", ch)
            c.set_editor_property("affect_distance_field_lighting", False)      # moving parts would make Unreal rebuild the room's light map every frame
            if isinstance(c, unreal.GroomComponent):
                c.set_editor_property("groom_asset", None if bare and n != "Whiskers" else lib.load_asset(f"{DIR}/Fur/GR_Cat_" + ("Whiskers" if n == "Whiskers" else n[:-3])))      # not loaded when layers do its work
                c.set_editor_property("override_materials", [])
                continue
            c.set_editor_property("use_default_collision", False)
            c.set_collision_profile_name("NoCollision")
            if n.startswith("Eye"):
                e = info["eyes"][0 if n == "EyeL" else 1]
                c.set_editor_property("static_mesh", lib.load_asset(f"{SHARED}/SM_CatEye"))
                c.set_editor_property("override_materials", [lib.load_asset(f"{SHARED}/{info.get('eye paint', 'M_CatEye')}")])
                c.set_editor_property("relative_location", V(e["loc"]))
                c.set_editor_property("relative_rotation", unreal.Rotator(roll=0, pitch=-e["pitch"], yaw=-e["yaw"]))
                c.set_editor_property("relative_scale3d", unreal.Vector(*e["scale"]))
            elif n in info["parts"]:
                c.set_editor_property("static_mesh", lib.load_asset(f"{DIR}/SM_Cat_{n}"))
                c.set_editor_property("override_materials", [])
                c.set_editor_property("relative_location", V(info["parts"][n]["loc"]))
                if n == "TailA":
                    k = info.get("tail size", 1.12)
                    c.set_editor_property("relative_scale3d", unreal.Vector(k, k, k))
            elif n in ("HeadWear", "NeckWear"):
                c.set_editor_property("relative_location", unreal.Vector(0, 0, 0))

    # --- the settings that make a cat
    colour, tex, mesh, flag, paint = BEL.get_struct_type(unreal.LinearColor.static_struct()), BEL.get_object_reference_type(unreal.Texture2D.static_class()), BEL.get_object_reference_type(unreal.StaticMesh.static_class()), BEL.get_basic_type_by_name("bool"), BEL.get_object_reference_type(unreal.MaterialInterface.static_class())
    VARS = {"Pattern": tex, "BaseColour": colour, "MarkingColour": colour, "PatchColour": colour, "WhiteColour": colour, "EyeColour": colour, "NoseColour": colour, "PadColour": colour,
            "HeadPiece": mesh, "NeckPiece": mesh, "ClothColour": colour, "CoversCrown": flag, "Layered": flag, "Parts": tex, "Bump": tex, "EyePaint": paint,
            "CatName": BEL.get_basic_type_by_name("string"), "KartPaint": paint, "KartHub": paint, "KartRim": paint, "MapColour": colour, "Skill": BEL.get_basic_type_by_name("real")}      # its kart: filled in by rival_karts.py
    known = {str(n) for n in BEL.list_member_variable_names(bp)}
    for n, t in VARS.items():
        if n not in known:
            BEL.add_member_variable(bp, n, t)
        BEL.set_blueprint_variable_instance_editable(bp, n, True)
        BEL.set_blueprint_variable_category(bp, n, "Look")
    for fn in ("ApplyLook", "PaintCoat"):
        if BEL.find_graph(bp, fn) is None:
            BEL.add_function_graph(bp, fn)
    first = next(iter(looks.values()))
    fill(bp, first.get("body", "General"), layered(first))
    BEL.compile_blueprint(bp)
    lib.save_loaded_asset(bp)

    lin = lambda v: v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    rgb = lambda h: unreal.LinearColor(*[lin(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)], 1)
    for name, l in looks.items():
        body = l.get("body", "General")
        DIR, info = f"/Game/Cats/{body}", json.load(open(f"{BODIES[body]}/cat.json"))
        path = f"/Game/Cats/{name}/BP_Cat_{name}"
        if lib.does_asset_exist(path):
            b = lib.load_asset(path)
        else:
            f = unreal.BlueprintFactory()
            f.set_editor_property("parent_class", bp.generated_class())
            b = tools.create_asset(f"BP_Cat_{name}", f"/Game/Cats/{name}", unreal.Blueprint, f)
        fill(b, body, layered(l))
        BEL.compile_blueprint(b)
        cdo = unreal.get_default_object(b.generated_class())
        wear = lambda n: lib.load_asset(f"{DIR}/SM_Wear_{n}") if n else None
        for k, v in (("CatName", name), ("Pattern", lib.load_asset(f"{DIR}/T_Coat_{l['pattern']}")), ("BaseColour", rgb(l["base"])), ("MarkingColour", rgb(l["marking"])), ("PatchColour", rgb(l["patch"])), ("WhiteColour", rgb(l["white"])),
                     ("EyeColour", rgb(l["eyes"])), ("NoseColour", rgb(l["nose"])), ("PadColour", rgb(l["pads"])), ("HeadPiece", wear(l["head"])), ("NeckPiece", wear(l["neck"])), ("ClothColour", rgb(l["cloth"])),
                     ("CoversCrown", l["head"] == "Cap"), ("Layered", layered(l)), ("Parts", lib.load_asset(f"{DIR}/T_Cat_Parts")), ("Bump", lib.load_asset(info.get("bump", "/Game/Cats/Grey/T_grey_N"))),
                     ("EyePaint", lib.load_asset(f"{SHARED}/{info.get('eye paint', 'M_CatEye')}"))):
            cdo.set_editor_property(k, v)
        lib.save_loaded_asset(b)
        report[name] = "ready"
    # --- a kart keeps its own copy of the cat in it: seat the cat again, or the kart goes on with the old settings
    for path in lib.list_assets("/Game/Kart/Blueprints"):
        k = lib.load_asset(path)
        if not isinstance(k, unreal.Blueprint) or not k.get_name().startswith("BP_Kart"):
            continue
        for h in sds.k2_gather_subobject_data_for_blueprint(k):
            c = F.get_object_for_blueprint(F.get_data(h), k)
            if isinstance(c, unreal.ChildActorComponent):
                cls = c.get_editor_property("child_actor_class")
                c.set_child_actor_class(None)
                c.set_child_actor_class(cls)
                t, d = c.get_editor_property("child_actor_template"), unreal.get_default_object(cls)
                for n in VARS:
                    t.set_editor_property(n, d.get_editor_property(n))
                report[k.get_name()] = str(t.get_editor_property("BaseColour").to_tuple())
        BEL.compile_blueprint(k)
        lib.save_loaded_asset(k)
report
