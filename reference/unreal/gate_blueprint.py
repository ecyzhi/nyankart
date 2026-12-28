# Makes BP_Gate: a see-through paw gate standing on the next checkpoint, a faint one on the one after it, and a flash when one is passed.
# Its behaviour is in kart_graphs/BP_Gate.*.bp; BP_Player spawns one. Safe to run again.
lib, tools, mel = unreal.EditorAssetLibrary, unreal.AssetToolsHelpers.get_asset_tools(), unreal.MaterialEditingLibrary
sds, F, BEL = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem), unreal.SubobjectDataBlueprintFunctionLibrary, unreal.BlueprintEditorLibrary
MATS, DIR, MP = "/Game/Kart/Materials", "/Game/Kart/Blueprints", unreal.MaterialProperty
report = {}

path = f"{MATS}/M_Gate"
if lib.does_asset_exist(path):
    m = lib.load_asset(path)
    mel.delete_all_material_expressions(m)
else:
    m = tools.create_asset("M_Gate", MATS, unreal.Material, unreal.MaterialFactoryNew())
m.set_editor_property("blend_mode", unreal.BlendMode.BLEND_TRANSLUCENT)
m.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_UNLIT)
m.set_editor_property("two_sided", True)


def node(cls, x, y, **props):
    e = mel.create_material_expression(m, cls, x, y)
    for k, v in props.items():
        e.set_editor_property(k, v)
    return e


scalar = lambda n, v, y: node(unreal.MaterialExpressionScalarParameter, -900, y, parameter_name=n, default_value=v)
src = {"U": node(unreal.MaterialExpressionTextureCoordinate, -900, -200), "T": node(unreal.MaterialExpressionTime, -900, -100), "D": node(unreal.MaterialExpressionPixelDepth, -900, 0),
       "Tint": node(unreal.MaterialExpressionVectorParameter, -900, 100, parameter_name="Tint", default_value=unreal.LinearColor(1.0, 0.62, 0.05, 1)),
       "Alpha": scalar("Alpha", 1.0, 300), "Glow": scalar("Glow", 2.2, 400), "Finish": scalar("Finish", 0.0, 500), "Paw": scalar("Paw", 1.0, 600)}
c = node(unreal.MaterialExpressionCustom, -400, 0, description="PawGate", output_type=unreal.CustomMaterialOutputType.CMOT_FLOAT4, code="""
// centimetres across the track and up from the floor
float2 p = float2((U.x - 0.5) * 1240.0, (1.0 - U.y) * 470.0);
float2 q = abs(p - float2(0, 0)) - float2(560.0 - 190.0, 425.0 - 190.0);
float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 190.0;          // an arch with round shoulders
float inside = smoothstep(2.0, -2.0, d);
float edge = smoothstep(11.0, 7.0, abs(d + 9.0));
float halo = exp(-abs(d + 9.0) / 26.0) * 0.45;
float up = p.y / 425.0;
float veil = inside * (0.07 + 0.20 * exp(d / 95.0) + 0.13 * exp(-up * 5.0));
veil += inside * 0.05 * smoothstep(0.55, 1.0, sin((up * 3.2 - T * 0.55) * 6.2832));       // soft bands rising
// a paw print hanging in the middle
float2 o = (p - float2(0, 262.0 + 5.0 * sin(T * 2.2))) / (1.0 + 0.03 * sin(T * 4.4));
float pad = length((o - float2(0, -20)) / float2(46, 36)) - 1.0;
pad = min(pad, max(length((o - float2(0, -36)) / float2(54, 24)) - 1.0, -1.0));
float toe = min(length((float2(abs(o.x), o.y) - float2(24, 42)) / float2(17, 23)), length((float2(abs(o.x), o.y) - float2(60, 14)) / float2(15, 21))) - 1.0;
float paw = smoothstep(0.10, -0.06, min(pad, toe)) * Paw;
// the finish line is chequered along its rim
float2 s = floor(float2(p.x, p.y) / 21.0);
float check = fmod(abs(s.x + s.y), 2.0);
float rim = smoothstep(46.0, 42.0, abs(d + 22.0)) * inside * Finish;
float3 col = Tint.rgb * Glow * (1.0 + 0.9 * edge);
col = lerp(col, check > 0.5 ? float3(1.9, 1.9, 1.9) : float3(0.01, 0.01, 0.012), rim);
float a = max(max(max(edge * 0.92, halo), veil), paw * 0.62);
a = max(a, rim * 0.80);
// gone by the time it would fill the screen
a *= smoothstep(140.0, 620.0, D) * Alpha * smoothstep(0.0, 6.0, p.y + 2.0);
return float4(col, saturate(a));
""")
ins = []
for n in src:
    i = unreal.CustomInput()
    i.set_editor_property("input_name", n)
    ins.append(i)
c.set_editor_property("inputs", ins)
for n, e in src.items():
    if not mel.connect_material_expressions(e, "", c, n):
        report[n] = "not connected"
for mask, out, y in (("rgb", MP.MP_EMISSIVE_COLOR, 0), ("a", MP.MP_OPACITY, 200)):
    k = node(unreal.MaterialExpressionComponentMask, -100, y, r=mask == "rgb", g=mask == "rgb", b=mask == "rgb", a=mask == "a")
    mel.connect_material_expressions(c, "", k, "")
    mel.connect_material_property(k, "", out)
mel.recompile_material(m)
report["errors"] = [str(e) for e in mel.get_material_error_expressions(m)]

path = f"{DIR}/BP_Gate"
if lib.does_asset_exist(path):
    bp = lib.load_asset(path)
else:
    f = unreal.BlueprintFactory()
    f.set_editor_property("parent_class", unreal.Actor)
    bp = tools.create_asset("BP_Gate", DIR, unreal.Blueprint, f)
handles = sds.k2_gather_subobject_data_for_blueprint(bp)
have = {str(F.get_variable_name(F.get_data(h))): h for h in handles}
for n in ("Now", "Next", "Flash"):
    if n not in have:
        h, why = sds.add_new_subobject(unreal.AddNewSubobjectParams(parent_handle=handles[0], new_class=unreal.StaticMeshComponent, blueprint_context=bp))
        sds.rename_subobject(h, n)
for h in sds.k2_gather_subobject_data_for_blueprint(bp):
    o = F.get_object_for_blueprint(F.get_data(h), bp)
    if isinstance(o, unreal.StaticMeshComponent):
        for k, v in (("mobility", unreal.ComponentMobility.MOVABLE), ("static_mesh", lib.load_asset("/Engine/BasicShapes/Plane")), ("override_materials", [m]), ("cast_shadow", False), ("affect_distance_field_lighting", False),
                     ("absolute_location", True), ("absolute_rotation", True), ("absolute_scale", True), ("visible", False), ("use_default_collision", False)):
            o.set_editor_property(k, v)
        o.set_collision_profile_name("NoCollision")
mid, basic = BEL.get_object_reference_type(unreal.MaterialInstanceDynamic.static_class()), BEL.get_basic_type_by_name
known = {str(n) for n in BEL.list_member_variable_names(bp)}
for n, t in (("NowPaint", mid), ("NextPaint", mid), ("FlashPaint", mid), ("Seen", basic("int")), ("FlashTime", basic("real")), ("Rise", basic("real"))):
    if n not in known:
        BEL.add_member_variable(bp, n, t)
if BEL.find_graph(bp, "Stand") is None:
    BEL.add_function_graph(bp, "Stand")
BEL.compile_blueprint(bp)
lib.save_loaded_asset(bp)
lib.save_loaded_asset(m)
report
