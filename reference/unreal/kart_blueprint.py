# Creates BP_Kart (parts, camera, variables, empty functions) and BP_GameMode. The graphs are in kart_graphs/*.bp
# and are written by write_graphs.py. Safe to run again: existing parts are only updated.
import json

lib, tools = unreal.EditorAssetLibrary, unreal.AssetToolsHelpers.get_asset_tools()
sds, F = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem), unreal.SubobjectDataBlueprintFunctionLibrary
BEL = unreal.BlueprintEditorLibrary
DIR, MESH = "/Game/Kart/Blueprints", "/Game/Kart/Meshes"
rig = json.load(open("D:/repos/catcart/Art/export/kart/kart.json"))["rig"]
RIDE = 74.0                                                # height of the hull's centre above the ground, cm
V = lambda p: unreal.Vector(p[0] * 100, -p[1] * 100, p[2] * 100)


def blueprint(name, parent):
    path = f"{DIR}/{name}"
    if lib.does_asset_exist(path):
        return lib.load_asset(path)
    f = unreal.BlueprintFactory()
    f.set_editor_property("parent_class", parent)
    return tools.create_asset(name, DIR, unreal.Blueprint, f)


def handles(bp):
    return {str(F.get_variable_name(F.get_data(h))): h for h in sds.k2_gather_subobject_data_for_blueprint(bp)}


kart = blueprint("BP_Kart", unreal.Pawn)
TREE = [("Hull", None, unreal.SphereComponent), ("Visual", "Hull", unreal.SceneComponent), ("Body", "Visual", unreal.StaticMeshComponent),
        ("WheelFL", "Visual", unreal.StaticMeshComponent), ("WheelFR", "Visual", unreal.StaticMeshComponent),
        ("WheelRL", "Visual", unreal.StaticMeshComponent), ("WheelRR", "Visual", unreal.StaticMeshComponent),
        ("SteeringWheel", "Visual", unreal.StaticMeshComponent), ("Cat", "Visual", unreal.ChildActorComponent),
        ("EngineSound", "Visual", unreal.AudioComponent), ("SkidSound", "Visual", unreal.AudioComponent), ("Boom", "Hull", unreal.SpringArmComponent), ("Camera", "Boom", unreal.CameraComponent),
        ("CatLight", "Camera", unreal.PointLightComponent)]
have = handles(kart)
for name, parent, cls in TREE:
    if name in have:
        continue
    root = sds.k2_gather_subobject_data_for_blueprint(kart)[0]
    h, why = sds.add_new_subobject(unreal.AddNewSubobjectParams(parent_handle=have.get(parent, root), new_class=cls, blueprint_context=kart))
    if not F.is_handle_valid(h):
        raise RuntimeError(f"{name}: {why}")
    sds.rename_subobject(h, name)
    if name == "Hull":
        old = [x for x in sds.k2_gather_subobject_data_for_blueprint(kart) if F.is_default_scene_root(F.get_data(x))]
        if old:
            sds.make_new_scene_root(root, h, kart)
    have = handles(kart)
c = {n: F.get_object_for_blueprint(F.get_data(have[n]), kart) for n, _, _ in TREE}

c["Hull"].set_editor_property("sphere_radius", 50.0)
c["Hull"].set_collision_profile_name("Pawn")
c["Hull"].set_editor_property("hidden_in_game", True)
c["Visual"].set_editor_property("relative_location", unreal.Vector(0, 0, -RIDE))
for n, mesh in (("Body", "Body"), ("WheelFL", "WheelF"), ("WheelFR", "WheelF"), ("WheelRL", "WheelR"), ("WheelRR", "WheelR"), ("SteeringWheel", "Steer")):
    c[n].set_editor_property("static_mesh", lib.load_asset(f"{MESH}/SM_Kart_{mesh}"))
    c[n].set_editor_property("use_default_collision", False)
    c[n].set_collision_profile_name("NoCollision")
    c[n].set_editor_property("affect_distance_field_lighting", False)            # moving parts would make Unreal rebuild the room's light map every frame
    if n.startswith("Wheel"):
        c[n].set_editor_property("relative_location", V(rig[n]))
c["SteeringWheel"].set_editor_property("relative_location", V(rig["Steer"]))
c["SteeringWheel"].set_editor_property("relative_rotation", unreal.Rotator(roll=0, pitch=-rig["SteerTilt"], yaw=0))
c["Cat"].set_editor_property("relative_location", V(rig["Cat"]))
c["Cat"].set_child_actor_class(lib.load_asset("/Game/Cats/Grey/BP_Cat_Grey").generated_class())
for n, f, v in (("EngineSound", "engine", 0.45), ("SkidSound", "skid", 0.0)):
    if not lib.does_asset_exist(f"/Game/Kart/Sounds/{f}"):
        t = unreal.AssetImportTask()
        t.filename, t.destination_path, t.automated, t.save = f"D:/repos/catcart/Art/export/sound/{f}.wav", "/Game/Kart/Sounds", True, True
        tools.import_asset_tasks([t])
    w = lib.load_asset(f"/Game/Kart/Sounds/{f}")
    w.set_editor_property("looping", True)
    lib.save_loaded_asset(w)
    c[n].set_editor_property("sound", w)
    c[n].set_editor_property("volume_multiplier", v)
    c[n].set_editor_property("allow_spatialization", False)
b = c["Boom"]
for k, v in (("target_arm_length", 292.0), ("relative_location", unreal.Vector(0, 0, 66)), ("relative_rotation", unreal.Rotator(roll=0, pitch=-13, yaw=0)), ("enable_camera_lag", True),
             ("camera_lag_speed", 11.0), ("enable_camera_rotation_lag", True), ("camera_rotation_lag_speed", 6.5), ("camera_lag_max_distance", 90.0), ("do_collision_test", True),
             ("probe_size", 14.0), ("use_pawn_control_rotation", False), ("inherit_pitch", False), ("inherit_roll", False)):
    b.set_editor_property(k, v)
c["Camera"].set_editor_property("field_of_view", 84.0)
# a soft light from above the camera that touches only the cats (lighting channel 1): the reference pictures are lit from the
# front, and without it the side turned away from the windows goes dark and coarse
ch = unreal.LightingChannels()
ch.import_text("(bChannel0=False,bChannel1=True,bChannel2=False)")
for k, v in (("mobility", unreal.ComponentMobility.MOVABLE), ("relative_location", unreal.Vector(0, -70, 110)), ("intensity_units", unreal.LightUnits.UNITLESS), ("use_inverse_squared_falloff", False),
             ("light_falloff_exponent", 1.0), ("intensity", 1.6), ("attenuation_radius", 2000.0), ("source_radius", 60.0), ("cast_shadows", False), ("specular_scale", 0.0),
             ("indirect_lighting_intensity", 0.0), ("volumetric_scattering_intensity", 0.0), ("light_color", unreal.Color(r=255, g=248, b=242, a=255)), ("lighting_channels", ch)):
    c["CatLight"].set_editor_property(k, v)

real, boolean, vector = BEL.get_basic_type_by_name("real"), BEL.get_basic_type_by_name("bool"), BEL.get_struct_type(unreal.Vector.static_struct())
rot, xf = BEL.get_struct_type(unreal.Rotator.static_struct()), BEL.get_struct_type(unreal.Transform.static_struct())
known = {str(n) for n in BEL.list_member_variable_names(kart)} if hasattr(BEL, "list_member_variable_names") else set()
VARS = {"Gas": real, "SteerInput": real, "Steer": real, "Speed": real, "Slide": real, "FallSpeed": real, "TurnRate": real, "WheelSpin": real, "DriftSide": real, "DriftTime": real,
        "BoostTime": real, "Lean": real, "GroundPitch": real, "GroundRoll": real, "GroundZ": real, "Bounce": real, "LapTime": real,
        "DriftAngle": real, "Gaze": real, "BotGas": real, "BotSteer": real, "IsBot": boolean, "BotDrift": boolean, "WantsDrift": boolean, "Grounded": boolean, "HasGround": boolean, "StartPlace": xf, "LastFree": vector, "TrappedTime": real, "CamYaw": real, "CamPitch": real, "CamIdle": real, "Zoom": real, "FrontView": boolean,
        "TopSpeed": real, "Acceleration": real, "BrakePower": real, "TurnSpeed": real, "Grip": real, "DriftGrip": real, "Gravity": real}
made = []
for n, t in VARS.items():
    if n not in known and BEL.add_member_variable(kart, n, t):
        made.append(n)
for n in ("CamYaw", "CamPitch", "CamIdle", "Zoom"):                 # so the picture tests can aim the camera
    BEL.set_blueprint_variable_instance_editable(kart, n, True)
for fn in ("ReadControls", "Drive", "Move", "FollowGround", "Animate", "ProbeGround", "PutBack", "LookAround"):
    if BEL.find_graph(kart, fn) is None:
        BEL.add_function_graph(kart, fn)
BEL.compile_blueprint(kart)
cdo = unreal.get_default_object(kart.generated_class())
for k, v in (("TopSpeed", 2350.0), ("Acceleration", 1500.0), ("BrakePower", 3000.0), ("TurnSpeed", 98.0), ("Grip", 8.0), ("DriftGrip", 4.0), ("Gravity", 2600.0), ("Zoom", 292.0)):
    cdo.set_editor_property(k, v)
mode = blueprint("BP_GameMode", unreal.GameModeBase)            # menus, HUD and the player controller: ../ui/build_ui.py
BEL.compile_blueprint(mode)
m = unreal.get_default_object(mode.generated_class())
m.set_editor_property("default_pawn_class", kart.generated_class())
BEL.compile_blueprint(mode)                                # without this the running game keeps the old pawn
for x in (kart, mode):
    lib.save_loaded_asset(x)
{"parts": sorted(have), "variables": made, "root": [str(F.get_variable_name(F.get_data(h))) for h in sds.k2_gather_subobject_data_for_blueprint(kart)][:3]}
