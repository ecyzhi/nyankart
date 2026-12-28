# Gives every cat its own kart colours, and makes BP_Kart_<Cat> for every rival: a child of BP_Kart with its own cat, lane and sounds.
# In the game the player can take any cat (BP_Player.DressKarts); BP_Kart.TakeCat then reads the colours from the cat. Safe to run again;
# run "python cat.py looks" afterwards, because a kart keeps a copy of its cat's settings.
lib, tools, mel = unreal.EditorAssetLibrary, unreal.AssetToolsHelpers.get_asset_tools(), unreal.MaterialEditingLibrary
sds, F, BEL = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem), unreal.SubobjectDataBlueprintFunctionLibrary, unreal.BlueprintEditorLibrary
MATS, DIR = "/Game/Kart/Materials", "/Game/Kart/Blueprints"
lin = lambda v: v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
rgb = lambda h: unreal.LinearColor(*[lin(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)], 1)

# paint, stripe colour and half width in cm, wheel hubs, cockpit rim (None keeps the first kart's yellow or black), map colour, lane, skill
RIVALS = {
    "Grey": dict(paint=None, stripe=None, hub=None, rim=None, dot="FFC61A", lane=None, skill=0.99),               # the first kart: no lane of its own
    "Ginger": dict(paint="C4141C", stripe=("FFFFFF", 0.0), hub="B9BDC6", rim=None, dot="D8352A", lane=-190.0, skill=1.00),
    "Ragdoll": dict(paint="96DCC4", stripe=("FFF1D8", 8.5), hub="FFF1D8", rim="FFF1D8", dot="7FD9BC", lane=60.0, skill=0.985),
    "Calico": dict(paint="3F9FE6", stripe=("FFFFFF", 10.0), hub="F4F6F8", rim=None, dot="4AA3E8", lane=210.0, skill=0.97),
}

# --- lacquer with an optional stripe along the middle ---------------------------------------------------
m = lib.load_asset(f"{MATS}/M_KartPaint")
mel.delete_all_material_expressions(m)


def node(cls, x, y, **props):
    e = mel.create_material_expression(m, cls, x, y)
    for k, v in props.items():
        e.set_editor_property(k, v)
    return e


scalar = lambda n, v, y: node(unreal.MaterialExpressionScalarParameter, -700, y, parameter_name=n, default_value=v)
c = node(unreal.MaterialExpressionCustom, -400, 0, description="Stripe", output_type=unreal.CustomMaterialOutputType.CMOT_FLOAT3,
         code="float w = Half * (P.z > 8.0 ? 1.0 : 0.0);\nreturn lerp(Tint, Stripe, w > 0.01 ? smoothstep(w + 0.25, w - 0.25, abs(P.y)) : 0.0);")
ins = []
for n in ("P", "Tint", "Stripe", "Half"):
    i = unreal.CustomInput()
    i.set_editor_property("input_name", n)
    ins.append(i)
c.set_editor_property("inputs", ins)
col = lambda n, h, y: node(unreal.MaterialExpressionVectorParameter, -700, y, parameter_name=n, default_value=h)
for n, e in (("P", node(unreal.MaterialExpressionLocalPosition, -700, -200)), ("Tint", col("Tint", unreal.LinearColor(1, 0.45, 0.004, 1), 0)), ("Stripe", col("Stripe", unreal.LinearColor(1, 1, 1, 1), 200)), ("Half", scalar("StripeHalf", 0.0, 400))):
    mel.connect_material_expressions(e, "", c, n)
MP = unreal.MaterialProperty
mel.connect_material_property(c, "", MP.MP_BASE_COLOR)
for n, v, y, p in (("Roughness", 0.32, 520, MP.MP_ROUGHNESS), ("Lacquer", 1.0, 620, MP.MP_CUSTOM_DATA0), ("LacquerRoughness", 0.05, 720, MP.MP_CUSTOM_DATA1)):
    mel.connect_material_property(scalar(n, v, y), "", p)
m.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_CLEAR_COAT)
mel.set_material_usage(m, unreal.MaterialUsage.MATUSAGE_NANITE)
mel.recompile_material(m)
report = {"paint errors": [str(e) for e in mel.get_material_error_expressions(m)]}


def paint(name, tint, stripe=("FFFFFF", 0.0)):
    path = f"{MATS}/{name}"
    mi = lib.load_asset(path) if lib.does_asset_exist(path) else tools.create_asset(name, MATS, unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
    mel.set_material_instance_parent(mi, m)
    mel.set_material_instance_vector_parameter_value(mi, "Tint", rgb(tint))
    mel.set_material_instance_vector_parameter_value(mi, "Stripe", rgb(stripe[0]))
    mel.set_material_instance_scalar_parameter_value(mi, "StripeHalf", stripe[1])
    mel.update_material_instance(mi)
    return mi


def dress(comp, swap):
    """Overrides the materials of a component by slot name and leaves the others as they are."""
    mesh = comp.get_editor_property("static_mesh")
    out = []
    for s in mesh.get_editor_property("static_materials"):
        out.append(swap.get(str(s.get_editor_property("material_slot_name"))) or s.get_editor_property("material_interface"))
    comp.set_editor_property("override_materials", out)


parent = lib.load_asset(f"{DIR}/BP_Kart")
for name, r in RIVALS.items():
    cat = f"/Game/Cats/{name}/BP_Cat_{name}"
    if not lib.does_asset_exist(cat):
        report[name] = "no cat yet"
        continue
    body = paint(f"MI_Paint_{name}", r["paint"], r["stripe"]) if r["paint"] else lib.load_asset(f"{MATS}/MI_K_Paint")
    hub = paint(f"MI_Hub_{name}", r["hub"]) if r["hub"] else lib.load_asset(f"{MATS}/MI_K_Paint")
    rim = paint(f"MI_Rim_{name}", r["rim"]) if r["rim"] else lib.load_asset(f"{MATS}/MI_K_Trim")
    owner = lib.load_asset(cat)
    for k, v in (("KartPaint", body), ("KartHub", hub), ("KartRim", rim), ("MapColour", rgb(r["dot"])), ("Skill", r["skill"])):
        unreal.get_default_object(owner.generated_class()).set_editor_property(k, v)
    lib.save_loaded_asset(owner)
    report[name] = "ready"
    if r["lane"] is None:                                                  # BP_Kart itself is this cat's kart
        continue
    path = f"{DIR}/BP_Kart_{name}"
    if lib.does_asset_exist(path):
        bp = lib.load_asset(path)
    else:
        f = unreal.BlueprintFactory()
        f.set_editor_property("parent_class", parent.generated_class())
        bp = tools.create_asset(f"BP_Kart_{name}", DIR, unreal.Blueprint, f)
    comp = {}
    for h in sds.k2_gather_subobject_data_for_blueprint(bp):
        d = F.get_data(h)
        o = F.get_object_for_blueprint(d, bp)
        if isinstance(o, unreal.ActorComponent):
            comp[str(F.get_variable_name(d))] = o
    comp["Cat"].set_child_actor_class(owner.generated_class())
    dress(comp["Body"], {"K_Paint": body, "K_Trim": rim})
    for w in ("WheelFL", "WheelFR", "WheelRL", "WheelRR"):
        dress(comp[w], {"K_Paint": hub})
    comp["CatLight"].set_editor_property("visible", False)               # one camera light is enough for all cats
    comp["Boom"].set_editor_property("do_collision_test", False)
    comp["Camera"].set_editor_property("auto_activate", False)
    for s in ("EngineSound", "SkidSound"):                                 # heard from where the kart is
        a = unreal.SoundAttenuationSettings()
        a.set_editor_property("attenuation_shape_extents", unreal.Vector(250, 0, 0))
        a.set_editor_property("falloff_distance", 2600.0)
        for k, v in (("allow_spatialization", True), ("override_attenuation", True), ("attenuation_overrides", a)):
            comp[s].set_editor_property(k, v)
    BEL.compile_blueprint(bp)
    cdo = unreal.get_default_object(bp.generated_class())
    for k, v in (("CatName", name), ("MapColor", rgb(r["dot"])), ("Lane", r["lane"]), ("Skill", r["skill"]), ("Auto", True), ("IsBot", True)):
        cdo.set_editor_property(k, v)
    lib.save_loaded_asset(bp)
lib.save_directory(MATS, only_if_is_dirty=True, recursive=True)
report
