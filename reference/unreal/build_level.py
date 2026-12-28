# Builds /Game/Maps/L_LivingRoom from export/room/room.json: scenery, light and look. Safe to run again.
import json
import math

les, eas, lib = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem), unreal.get_editor_subsystem(unreal.EditorActorSubsystem), unreal.EditorAssetLibrary
R = json.load(open("D:/repos/catcart/Art/export/room/room.json"))
MAP = "/Game/Maps/L_LivingRoom"
if lib.does_asset_exist(MAP):
    les.load_level(MAP)
    for a in eas.get_all_level_actors():
        eas.destroy_actor(a)
else:
    les.new_level(MAP)
V = lambda p: unreal.Vector(p[0] * 100, -p[1] * 100, p[2] * 100)
report = {"missing": []}


def put(cls, label, loc, rot=(0, 0, 0), folder="Light"):
    a = eas.spawn_actor_from_class(cls, loc, unreal.Rotator(roll=rot[0], pitch=rot[1], yaw=rot[2]))
    a.set_actor_label(label)
    a.set_folder_path(folder)
    return a


# depth as a share of width: built from a front picture only, the 3D models guess their depth badly
DEPTH = {"sofa": 0.42, "armchair": 0.85, "cattower": 0.80, "boxes": 0.62, "mouse": 0.85}
count = {}
for e in R["place"]:
    name, soft = e["mesh"], e.get("soft")
    if soft:
        folder = f"/Game/Room/Soft/{name[5:]}"
        found = [lib.load_asset(x) for x in (lib.list_assets(folder, True) if lib.does_directory_exist(folder) else [])]
        mesh = next((x for x in found if isinstance(x, unreal.StaticMesh)), None)
    else:
        mesh = lib.load_asset(f"/Game/Room/Meshes/{name}")
    if mesh is None:
        report["missing"].append(name)
        continue
    count[name] = count.get(name, 0) + 1
    a = put(unreal.StaticMeshActor, f"{name}_{count[name]}", V(e["loc"]), (0, 0, -e["yaw"]), "Furniture" if soft else "Room")
    c = a.static_mesh_component
    c.set_static_mesh(mesh)
    c.set_mobility(unreal.ComponentMobility.STATIC)
    if soft:
        b = mesh.get_bounding_box()
        size = b.max - b.min
        s = e["scale"] * 100 / max(size.x, size.z)
        a.set_actor_scale3d(unreal.Vector(s, s * DEPTH.get(name[5:], 1.0) * size.x / size.y, s))
        a.set_actor_location(V(e["loc"]) - unreal.Vector(0, 0, b.min.z * s + 6), False, False)
    if e.get("collision_only"):
        a.set_actor_hidden_in_game(True)
        c.set_visibility(False)
        c.set_editor_property("cast_shadow", False)
    elif name.startswith("SM_Rug") or name in ("SM_StartLine", "SM_Curtain", "SM_CurtainRod"):
        c.set_editor_property("use_default_collision", False)      # or the mesh turns its own collision back on when loaded
        c.set_collision_profile_name("NoCollision")

# plain invisible boxes in front of mouldings and shelves, so the kart glides along them instead of catching
X0, X1, Y0, Y1, H = R["bounds"]
cube = lib.load_asset("/Engine/BasicShapes/Cube")
FACE, DEEP = 0.95, 6.0
boxes = [((X0 + FACE - DEEP / 2, (Y0 + Y1) / 2), (DEEP, Y1 - Y0)), ((X1 - FACE + DEEP / 2, (Y0 + Y1) / 2), (DEEP, Y1 - Y0)),
         (((X0 + X1) / 2, Y0 + FACE - DEEP / 2), (X1 - X0, DEEP)), (((X0 + X1) / 2, Y1 - FACE + DEEP / 2), (X1 - X0, DEEP)),
         ((X0 + 4.2, 8), (7.7, 47.4))]
for (x, y), (sx, sy) in boxes:
    a = put(unreal.StaticMeshActor, f"Barrier_{x:.0f}_{y:.0f}", V((x, y, 10)), (0, 0, 0), "Game")
    a.static_mesh_component.set_static_mesh(cube)
    a.set_actor_scale3d(unreal.Vector(sx, sy, 20))
    a.static_mesh_component.set_visibility(False)
    a.static_mesh_component.set_editor_property("cast_shadow", False)
    a.static_mesh_component.set_collision_profile_name("InvisibleWall")
    a.set_actor_hidden_in_game(True)

# afternoon sun through both walls of windows, sky from outside, and the standard lamp
sun = put(unreal.DirectionalLight, "Sun", unreal.Vector(0, 0, 6000), (0, -31, -142))
L = sun.light_component
L.set_mobility(unreal.ComponentMobility.MOVABLE)
for k, v in (("intensity", 9.0), ("light_source_angle", 1.2), ("indirect_lighting_intensity", 1.6), ("volumetric_scattering_intensity", 1.4)):
    L.set_editor_property(k, v)
L.set_light_color(unreal.LinearColor(1.0, 0.83, 0.62, 1))
put(unreal.SkyAtmosphere, "Sky", unreal.Vector(0, 0, 0))
sky = put(unreal.SkyLight, "SkyLight", unreal.Vector(0, 0, 3000)).light_component
sky.set_mobility(unreal.ComponentMobility.MOVABLE)
sky.set_editor_property("real_time_capture", True)
sky.set_editor_property("intensity", 1.6)
for i, (x, y, yaw) in enumerate(((X1 - 3, -26, 180), (X1 - 3, 28, 180), (-34, Y0 + 3, 90), (26, Y0 + 3, 90))):      # soft daylight from each window
    w = put(unreal.RectLight, f"WindowGlow_{i + 1}", V((x, y, 23)), (0, -8, -yaw)).light_component
    w.set_mobility(unreal.ComponentMobility.MOVABLE)
    for k, v in (("intensity_units", unreal.LightUnits.CANDELAS), ("intensity", 5200.0), ("source_width", 2900.0), ("source_height", 2300.0), ("attenuation_radius", 15000.0),
                 ("cast_shadows", False), ("specular_scale", 0.25), ("barn_door_length", 0.0)):
        w.set_editor_property(k, v)
    w.set_light_color(unreal.LinearColor(0.86, 0.92, 1.0, 1))
bulb = put(unreal.PointLight, "LampBulb", V((25, 66, 25.5))).light_component
bulb.set_mobility(unreal.ComponentMobility.MOVABLE)
for k, v in (("intensity_units", unreal.LightUnits.CANDELAS), ("intensity", 1100.0), ("source_radius", 120.0), ("attenuation_radius", 7000.0), ("cast_shadows", False)):
    bulb.set_editor_property(k, v)
bulb.set_light_color(unreal.LinearColor(1.0, 0.66, 0.34, 1))
fog = put(unreal.ExponentialHeightFog, "Dust", unreal.Vector(0, 0, 0)).component
for k, v in (("fog_density", 0.004), ("fog_height_falloff", 0.02), ("fog_max_opacity", 0.35), ("enable_volumetric_fog", True), ("volumetric_fog_extinction_scale", 0.7),
             ("volumetric_fog_scattering_distribution", 0.55), ("volumetric_fog_distance", 14000.0)):
    fog.set_editor_property(k, v)
pp = put(unreal.PostProcessVolume, "Look", unreal.Vector(0, 0, 0))
pp.set_editor_property("unbound", True)
s = pp.get_editor_property("settings")
for k, v in (("auto_exposure_method", unreal.AutoExposureMethod.AEM_HISTOGRAM), ("auto_exposure_min_brightness", 0.7), ("auto_exposure_max_brightness", 2.2), ("auto_exposure_bias", 0.5),
             ("auto_exposure_speed_up", 2.0), ("auto_exposure_speed_down", 1.2), ("bloom_intensity", 0.45), ("vignette_intensity", 0.28), ("motion_blur_amount", 0.0),
             ("white_temp", 6100.0), ("color_saturation", unreal.Vector4(1.06, 1.06, 1.06, 1.0)), ("lumen_scene_lighting_quality", 1.0), ("lumen_final_gather_quality", 1.0)):
    s.set_editor_property("override_" + k, True)
    s.set_editor_property(k, v)
pp.set_editor_property("settings", s)
x, y, yaw = R["start"]
put(unreal.PlayerStart, "Start", V((x, y, 1.1)), (0, 0, -yaw), "Game")
mode = "/Game/Kart/Blueprints/BP_GameMode"
if lib.does_asset_exist(mode):
    unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world().get_world_settings().set_editor_property("default_game_mode", lib.load_asset(mode).generated_class())
les.save_current_level()
report["placed"] = sum(count.values())
report
