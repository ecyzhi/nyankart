# Layered fur in Unreal: imports what scripts/layers.py made, builds its material and adds it to BP_Cat beside the strand fur.
# BP_Cat.Layered chooses which of the two shows (ApplyLook); "fur": "strands" in looks.json gives a cat the old one. Run through cat.py layers. STEP: "import", "material" or "parts".
import asyncio, os

lib, tools, mel = unreal.EditorAssetLibrary, unreal.AssetToolsHelpers.get_asset_tools(), unreal.MaterialEditingLibrary
sds, F, BEL = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem), unreal.SubobjectDataBlueprintFunctionLibrary, unreal.BlueprintEditorLibrary
OUT, DIR, MAT, MP = "D:/repos/catcart/Art/export/cat2", "/Game/Cats/General2", "/Game/Cats/General", unreal.MaterialProperty
PARTS = ("Body", "Head", "TailA", "TailB", "TailC")
FAR_SIZE = 0.07                                               # below this share of the screen the mesh with fewer layers is used: rivals from about 6 m, never the player's own cat
report = {}

if STEP == "import":
    ui = unreal.FbxImportUI()
    ui.import_mesh, ui.import_materials, ui.import_textures, ui.import_as_skeletal = True, False, False, False
    ui.mesh_type_to_import = unreal.FBXImportType.FBXIT_STATIC_MESH
    sm = ui.static_mesh_import_data
    sm.combine_meshes, sm.auto_generate_collision, sm.generate_lightmap_u_vs, sm.build_nanite = True, False, False, False
    sm.normal_import_method = unreal.FBXNormalImportMethod.FBXNIM_IMPORT_NORMALS
    sme = unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem)
    for part in PARTS:
        for f in (f"SM_Fur_{part}", f"SM_Fur_{part}_Far"):
            t = unreal.AssetImportTask()
            t.filename, t.destination_path, t.automated, t.replace_existing, t.save, t.options = f"{OUT}/{f}.fbx", DIR, True, True, True, ui
            tools.import_asset_tasks([t])
            m = lib.load_asset(f"{DIR}/{f}")
            b = sme.get_lod_build_settings(m, 0)
            b.set_editor_property("use_full_precision_u_vs", True)     # hairs are 2 mm apart: half precision would tear them
            b.set_editor_property("distance_field_resolution_scale", 0.0)
            sme.set_lod_build_settings(m, 0, b)
            await asyncio.sleep(0)
        near = lib.load_asset(f"{DIR}/SM_Fur_{part}")
        sme.set_lod_from_static_mesh(near, 1, lib.load_asset(f"{DIR}/SM_Fur_{part}_Far"), 0, True)
        for s in range(near.get_num_sections(1)):                      # both levels wear material 0, the one that ApplyLook paints
            sme.set_lod_material_slot(near, 0, 1, s)
        near.set_editor_property("static_materials", near.get_editor_property("static_materials")[:1])
        sme.set_lod_screen_sizes(near, [1.0, FAR_SIZE])
        lib.save_loaded_asset(near)
        report[part] = [[near.get_num_triangles(i) for i in range(near.get_num_lods())], "slots", len(near.get_editor_property("static_materials")), sme.get_lod_material_slot(near, 1, 0)]

if STEP == "material":
    path = f"{MAT}/M_CoatLayers"
    if lib.does_asset_exist(path):
        m = lib.load_asset(path)
        mel.delete_all_material_expressions(m)
    else:
        m = tools.create_asset("M_CoatLayers", MAT, unreal.Material, unreal.MaterialFactoryNew())
    m.set_editor_property("blend_mode", unreal.BlendMode.BLEND_MASKED)
    m.set_editor_property("opacity_mask_clip_value", 0.5)
    m.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_CLOTH)
    m.set_editor_property("two_sided", True)

    def node(cls, x, y, **props):
        e = mel.create_material_expression(m, cls, x, y)
        for k, v in props.items():
            e.set_editor_property(k, v)
        return e

    def code(x, y, text, note, inputs, kind):
        c = node(unreal.MaterialExpressionCustom, x, y, code=text, description=note, output_type=getattr(unreal.CustomMaterialOutputType, kind))
        ins = []
        for n in inputs:
            i = unreal.CustomInput()
            i.set_editor_property("input_name", n)
            ins.append(i)
        c.set_editor_property("inputs", ins)
        for n, e in inputs.items():
            if not mel.connect_material_expressions(e, "", c, n):
                report[f"{note} {n}"] = "not connected"
        return c

    lin = lambda v: v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    rgb = lambda h: unreal.LinearColor(*[lin(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)], 1)
    scalar = lambda n, v, y: node(unreal.MaterialExpressionScalarParameter, -1200, y, parameter_name=n, default_value=v)
    src = {"Pattern": node(unreal.MaterialExpressionTextureObjectParameter, -1200, -300, parameter_name="Pattern", texture=lib.load_asset(f"{DIR}/T_Coat_SoftTabby"), sampler_type=unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR),
           "Parts": node(unreal.MaterialExpressionTextureObjectParameter, -1200, -500, parameter_name="Parts", texture=lib.load_asset(f"{DIR}/T_Cat_Parts"), sampler_type=unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR),
           "Spot": node(unreal.MaterialExpressionTextureCoordinate, -1200, -100, coordinate_index=0), "Up": node(unreal.MaterialExpressionTextureCoordinate, -1200, 0, coordinate_index=1), "Short": node(unreal.MaterialExpressionTextureCoordinate, -1200, 60, coordinate_index=2),
           "Dots": node(unreal.MaterialExpressionTextureCoordinate, -1200, 80, coordinate_index=3)}
    for i, (n, h) in enumerate((("Base", "928A89"), ("Marking", "7B7574"), ("Patch", "7B7574"), ("White", "EDE7E1"))):
        src[n] = node(unreal.MaterialExpressionVectorParameter, -1200, 100 + 160 * i, parameter_name=n, default_value=rgb(h))
    for i, (n, v) in enumerate((("Cells", CELLS), ("Root", ROOT), ("Tip", TIP), ("Light", LIGHT))):
        src[n] = scalar(n, v, 760 + 90 * i)
    c = code(-600, 0, """
struct Rand { float4 at(float2 p) { float4 q = frac(p.xyxy * float4(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33); return frac((q.xxyz + q.yzzw) * q.zywx); } } rnd;
float H = Up.x;
float thin = Short.x;
float dense = Cells * (thin > rnd.at(floor(Dots * Cells * 0.5) + 311.0).x ? 1.35 : 1.0)      // short fur is fine fur; the two mix where it gets longer
            * exp2(floor(Short.y + rnd.at(floor(Dots * Cells * 0.5) + 97.0).x));      // and hairs keep their size where the coat map is stretched
float2 g = Dots * dense;
float cell = max(length(ddx(Dots)), length(ddy(Dots))) * dense;      // how many hairs share a pixel
float blur = smoothstep(0.50, 1.30, cell);
// tufts: neighbouring hairs reach the same height, so the coat has soft lumps instead of a mown lawn
float2 tq = Dots * 92.0, ti = floor(tq), tf = frac(tq);
tf = tf * tf * (3.0 - 2.0 * tf);
float tuft = lerp(lerp(rnd.at(ti).x, rnd.at(ti + float2(1, 0)).x, tf.x), lerp(rnd.at(ti + float2(0, 1)).x, rnd.at(ti + 1.0).x, tf.x), tf.y);
tuft = saturate((lerp(tuft, Up.y, 0.35) - 0.5) * lerp(1.6, 0.65, blur) + 0.5);        // calmer from afar, or the coat looks like cotton wool
float hit = 0.0, reach = 0.8, tone = 0.5;
float2 at = Spot;
for (int k = 0; k < 2; k++) {                                          // two crossed grids of hairs
    float2 q = k == 0 ? g : float2(0.829 * g.x - 0.559 * g.y, 0.559 * g.x + 0.829 * g.y) * 1.13 + 17.7;
    float2 id = floor(q);
    float4 r = rnd.at(id + k * 91.0);
    float2 mid = id + 0.5 + (r.xy - 0.5) * 0.44;
    float tall = (0.55 + 0.45 * r.z) * lerp(0.50, 1.0, tuft);
    float wide = 0.60 * (1.0 - pow(saturate(H / tall), 1.7));
    float in1 = H < tall ? smoothstep(wide, wide * 0.72, length(q - mid)) : 0.0;
    if (in1 > hit) {
        hit = in1; reach = tall; tone = r.w;
        float2 back = k == 0 ? mid : mul(float2x2(0.829, 0.559, -0.559, 0.829), (mid - 17.7) / 1.13);
        at = Spot + back / dense - Dots;
    }
}
// from afar single hairs are smaller than a pixel: use how much of the skin they would cover at this height
float cover = saturate(1.30 * pow(saturate(1.0 - H / lerp(0.52, 1.0, tuft)), 0.85));
float a = lerp(hit, cover, blur);
float2 px = Parameters.SvPosition.xy + 5.588238 * float(View.StateFrameIndex % 64);
float grain = frac(52.9829189 * frac(dot(px, float2(0.06711056, 0.00583715))));
float4 K = Parts.SampleLevel(PartsSampler, Spot, 0);                  // nothing grows on nose, smile, pads and eyes
a *= 1.0 - smoothstep(0.22, 0.45, max(K.r, max(K.g, K.b)));
float mask = a > lerp(0.5, grain, saturate(blur + 0.35)) ? 1.0 : 0.0;
float4 P = Pattern.SampleLevel(PatternSampler, lerp(at, Spot, blur), 0);
float3 look = lerp(Base.rgb, Patch.rgb, P.g);
look = lerp(look, Marking.rgb, P.r);
look = lerp(look, White.rgb, P.b) * P.a * 1.4;
float shade = lerp(lerp(Root, 0.46, thin), Tip, pow(saturate(H / lerp(reach, 0.85, blur)), 0.80));       // dark between the hairs, light at the tips
shade *= lerp(1.0, lerp(0.74, 1.26, tone), (1.0 - 0.6 * blur) * (1.0 - 0.15 * thin)) * lerp(0.84, 1.08, tuft);
return float4(look * shade * Light * float3(0.965, 1.0, 1.06), mask);      // the floor throws brown light at it, which single hairs hardly show
""", "Hairs", src, "CMOT_FLOAT4")
    for mask, out, y in (("rgb", MP.MP_BASE_COLOR, 0), ("a", MP.MP_OPACITY_MASK, 200)):
        k = node(unreal.MaterialExpressionComponentMask, -200, y, r=mask == "rgb", g=mask == "rgb", b=mask == "rgb", a=mask == "a")
        mel.connect_material_expressions(c, "", k, "")
        mel.connect_material_property(k, "", out)
        if mask == "rgb":
            fuzz = code(0, 400, "return C * 0.55;", "Fuzz", {"C": k}, "CMOT_FLOAT3")
            mel.connect_material_property(fuzz, "", MP.MP_SUBSURFACE_COLOR)
    m.set_editor_property("tangent_space_normal", False)
    soft = code(-200, 500, "return normalize(normalize(N) + float3(0, 0, 0.45) + 0.35 * V);", "Light goes round hair",
                {"N": node(unreal.MaterialExpressionVertexNormalWS, -600, 500), "V": node(unreal.MaterialExpressionCameraVectorWS, -600, 600)}, "CMOT_FLOAT3")
    mel.connect_material_property(soft, "", MP.MP_NORMAL)
    mel.connect_material_property(scalar("Roughness", 0.85, 1200), "", MP.MP_ROUGHNESS)
    mel.connect_material_property(scalar("Specular", 0.12, 1290), "", MP.MP_SPECULAR)
    mel.connect_material_property(scalar("Cloth", 0.7, 1380), "", MP.MP_CUSTOM_DATA0)
    mel.recompile_material(m)
    report["errors"] = [str(e) for e in mel.get_material_error_expressions(m)]
    lib.save_loaded_asset(m)
    for part in PARTS:
        o = lib.load_asset(f"{DIR}/SM_Fur_{part}")
        for i in range(len(o.get_editor_property("static_materials"))):
            o.set_material(i, m)
        lib.save_loaded_asset(o)

if STEP == "parts":
    ch = unreal.LightingChannels()
    ch.import_text("(bChannel0=True,bChannel1=True,bChannel2=False)")
    base = lib.load_asset("/Game/Cats/Shared/BP_Cat")
    have = {str(F.get_variable_name(F.get_data(h))): h for h in sds.k2_gather_subobject_data_for_blueprint(base)}
    for part in PARTS:
        for n, cls in ((part + "Coat", unreal.StaticMeshComponent), (part + "Tips", unreal.GroomComponent)):
            if n not in have:
                h, why = sds.add_new_subobject(unreal.AddNewSubobjectParams(parent_handle=have[part], new_class=cls, blueprint_context=base))
                sds.rename_subobject(h, n)
    if "Layered" not in {str(n) for n in BEL.list_member_variable_names(base)}:
        BEL.add_member_variable(base, "Layered", BEL.get_basic_type_by_name("bool"))
    BEL.set_blueprint_variable_instance_editable(base, "Layered", True)
    BEL.set_blueprint_variable_category(base, "Layered", "Look")
    BEL.compile_blueprint(base)
    unreal.get_default_object(base.generated_class()).set_editor_property("Layered", True)
    for bp in [base] + [lib.load_asset(f"/Game/Cats/{n}/BP_Cat_{n}") for n in ("Grey", "Ginger", "Ragdoll", "Calico")]:
        for h in sds.k2_gather_subobject_data_for_blueprint(bp):
            n, c = str(F.get_variable_name(F.get_data(h))), F.get_object_for_blueprint(F.get_data(h), bp)
            if not n.endswith(("Coat", "Tips")) or n[:-4] not in PARTS:
                continue
            for k, v in (("mobility", unreal.ComponentMobility.MOVABLE), ("lighting_channels", ch), ("affect_distance_field_lighting", False), ("affect_dynamic_indirect_lighting", False), ("visible", False)):
                c.set_editor_property(k, v)
            if n.endswith("Tips"):
                c.set_editor_property("groom_asset", lib.load_asset(f"{DIR}/Fur/GR_{'Tips'}_{n[:-4]}"))
            else:
                c.set_editor_property("static_mesh", lib.load_asset(f"{DIR}/SM_Fur_{n[:-4]}"))
                c.set_editor_property("cast_shadow", False)            # the body underneath casts it
                c.set_editor_property("use_default_collision", False)
                c.set_collision_profile_name("NoCollision")
        BEL.compile_blueprint(bp)
        lib.save_loaded_asset(bp)
    report["parts"] = "ready"
report
