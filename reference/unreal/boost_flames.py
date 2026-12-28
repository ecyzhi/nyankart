# Adds the boost flames to BP_Kart: a flame on each exhaust, a warm light behind the seat, and the values that drive them.
# When they burn is in kart_graphs/BP_Kart.Animate.bp. Rivals inherit them. Safe to run again.
import math

lib, tools, mel = unreal.EditorAssetLibrary, unreal.AssetToolsHelpers.get_asset_tools(), unreal.MaterialEditingLibrary
sds, F, BEL = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem), unreal.SubobjectDataBlueprintFunctionLibrary, unreal.BlueprintEditorLibrary
MATS, MP = "/Game/Kart/Materials", unreal.MaterialProperty
TIP, FOOT = (-0.965, 0.285, 0.70), (-0.70, 0.235, 0.36)        # the exhaust pipe in build_kart.py, metres, +X is forward and +Y left
LONG, WIDE = 92.0, 58.0                                        # the box a flame lives in, cm
report = {}

# --- a flame that has a real shape: each pixel looks through the box and adds up the fire on its way --------
path = f"{MATS}/M_Flame"
if lib.does_asset_exist(path):
    m = lib.load_asset(path)
    mel.delete_all_material_expressions(m)
else:
    m = tools.create_asset("M_Flame", MATS, unreal.Material, unreal.MaterialFactoryNew())
m.set_editor_property("blend_mode", unreal.BlendMode.BLEND_TRANSLUCENT)
m.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_UNLIT)


def node(cls, x, y, **props):
    e = mel.create_material_expression(m, cls, x, y)
    for k, v in props.items():
        e.set_editor_property(k, v)
    return e


scalar = lambda n, v, y: node(unreal.MaterialExpressionScalarParameter, -900, y, parameter_name=n, default_value=v)
eye = node(unreal.MaterialExpressionTransformPosition, -900, -300, transform_source_type=unreal.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_WORLD, transform_type=unreal.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_LOCAL)
mel.connect_material_expressions(node(unreal.MaterialExpressionCameraPositionWS, -1150, -300), "", eye, "")
src = {"P": node(unreal.MaterialExpressionLocalPosition, -900, -200), "Eye": eye, "T": node(unreal.MaterialExpressionTime, -900, -100), "Power": scalar("Power", 1.0, 100), "Glow": scalar("Glow", 2.6, 200)}
c = node(unreal.MaterialExpressionCustom, -400, 0, description="Flame", output_type=unreal.CustomMaterialOutputType.CMOT_FLOAT4, code="""
struct Fire {
    float hash(float3 p) { p = frac(p * 0.3183099 + 0.1); p *= 17.0; return frac(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float noise(float3 x) {
        float3 i = floor(x), f = frac(x); f = f * f * (3.0 - 2.0 * f);
        return lerp(lerp(lerp(hash(i), hash(i + float3(1,0,0)), f.x), lerp(hash(i + float3(0,1,0)), hash(i + float3(1,1,0)), f.x), f.y),
                    lerp(lerp(hash(i + float3(0,0,1)), hash(i + float3(1,0,1)), f.x), lerp(hash(i + float3(0,1,1)), hash(i + float3(1,1,1)), f.x), f.y), f.z);
    }
} fire;
float3 o = P / 50.0, d = normalize(P - Eye);
float3 e = (sign(d) - o) / (abs(d) < 0.0001 ? 0.0001 : d);
float far = max(min(min(e.x, e.y), e.z), 0.0), step = far / 22.0, sum = 0.0, heat = 0.0;
float shake = frac(sin(dot(o.xy + o.z, float2(127.1, 311.7)) + T * 7.0) * 43758.5);
for (int i = 0; i < 22; i++) {
    float3 q = o + d * step * (i + shake);
    float u = (q.x + 1.0) * 0.5 / clamp(Power * 0.72, 0.03, 1.0);          // 0 at the pipe, 1 at the tip of the flame
    if (u < 1.0) {
        float2 c = q.yz;
        c.y += 0.30 * u * u * Power;                                         // the wind bends it backwards
        c += 0.13 * u * float2(sin(T * 21.0 - u * 7.0), cos(T * 27.0 - u * 8.5));
        float n = fire.noise(float3(u * 3.4 - T * 11.0, c * 4.5)) * 0.65 + fire.noise(float3(u * 7.5 - T * 19.0, c * 9.0 + 7.0)) * 0.35;
        float R = 0.50 * min(Power, 1.25) * sqrt(saturate(u * 4.5 + 0.12)) * pow(1.0 - u, 0.70) * (0.34 + 1.25 * n);
        float k = saturate(1.0 - length(c) / max(R, 0.001));
        sum += k * step;
        heat += k * k * (1.15 - u) * step;
    }
}
float a = 1.0 - exp(-sum * 9.0);
float h = saturate(heat * 4.4);
float3 col = lerp(float3(1.0, 0.055, 0.004), float3(1.0, 0.24, 0.012), saturate(h * 3.0));
col = lerp(col, float3(1.0, 0.62, 0.10), saturate(h * 1.9 - 0.55));
col = lerp(col, float3(1.0, 0.93, 0.62), saturate(h * 2.4 - 1.60));
return float4(col * Glow * (0.75 + 0.7 * h), saturate(a * 1.05));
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
lib.save_loaded_asset(m)

# --- parts of the kart ------------------------------------------------------------------------------------
bp = lib.load_asset("/Game/Kart/Blueprints/BP_Kart")
have = {str(F.get_variable_name(F.get_data(h))): h for h in sds.k2_gather_subobject_data_for_blueprint(bp)}
for n, cls in (("FlameL", unreal.StaticMeshComponent), ("FlameR", unreal.StaticMeshComponent), ("BoostLight", unreal.PointLightComponent)):
    if n not in have:
        h, why = sds.add_new_subobject(unreal.AddNewSubobjectParams(parent_handle=have["Visual"], new_class=cls, blueprint_context=bp))
        sds.rename_subobject(h, n)
have = {str(F.get_variable_name(F.get_data(h))): F.get_object_for_blueprint(F.get_data(h), bp) for h in sds.k2_gather_subobject_data_for_blueprint(bp)}
way = [b - a for a, b in zip(FOOT, TIP)]
size = math.hypot(*way)
way = [v / size for v in way]
for n, s in (("FlameL", 1), ("FlameR", -1)):
    f = unreal.Vector(way[0], -s * way[1], way[2])                # Blender's left is Unreal's minus Y
    at = unreal.Vector(TIP[0] * 100, -s * TIP[1] * 100, TIP[2] * 100) + f * (LONG / 2 - 7.0)
    for k, v in (("mobility", unreal.ComponentMobility.MOVABLE), ("static_mesh", lib.load_asset("/Engine/BasicShapes/Cube")), ("override_materials", [m]), ("cast_shadow", False), ("affect_distance_field_lighting", False), ("visible", False), ("use_default_collision", False),
                 ("relative_location", at), ("relative_rotation", unreal.MathLibrary.make_rot_from_x(f)), ("relative_scale3d", unreal.Vector(LONG / 100, WIDE / 100, WIDE / 100))):
        have[n].set_editor_property(k, v)
    have[n].set_collision_profile_name("NoCollision")
for k, v in (("mobility", unreal.ComponentMobility.MOVABLE), ("relative_location", unreal.Vector(-125, 0, 70)), ("intensity_units", unreal.LightUnits.UNITLESS), ("use_inverse_squared_falloff", False), ("light_falloff_exponent", 2.5),
             ("intensity", 0.0), ("attenuation_radius", 260.0), ("source_radius", 25.0), ("cast_shadows", False), ("light_color", unreal.Color(r=255, g=138, b=46, a=255)), ("visible", False)):
    have["BoostLight"].set_editor_property(k, v)
known, real = {str(n) for n in BEL.list_member_variable_names(bp)}, BEL.get_basic_type_by_name("real")
for n, t in (("Flame", real), ("BoostSeen", real), ("FlamePaint", BEL.get_object_reference_type(unreal.MaterialInstanceDynamic.static_class()))):
    if n not in known:
        BEL.add_member_variable(bp, n, t)
for n in ("BoostTime", "DriftTime"):                                # so the picture tests can light them
    BEL.set_blueprint_variable_instance_editable(bp, n, True)
BEL.compile_blueprint(bp)
lib.save_loaded_asset(bp)
report["parts"] = [n for n in ("FlameL", "FlameR", "BoostLight") if n in have]
report
