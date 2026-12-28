# Creates the menus, HUD, settings and diagnostic panel in /Game/UI, the save file class and the player controller.
# Run through build_ui_run.py, which puts the skill's umg.py in front. Safe to run again; the graphs are written afterwards.
import json

LIB, TOOLS, BEL = unreal.EditorAssetLibrary, unreal.AssetToolsHelpers.get_asset_tools(), unreal.BlueprintEditorLibrary
UI, KART, OUT = "/Game/UI", "/Game/Kart/Blueprints", "D:/repos/catcart/Art/export/"
CREAM, DARK, INK, YELLOW, RED, WOOD, DIM = "FFF4E0", "2B160E", "3A1D11", "FFC61A", "D8352A", "5B2F1E", "E3C9A6"
PANEL = "2B160EE0"
CATS = [n for n in json.load(open("D:/repos/catcart/Art/looks.json")) if LIB.does_asset_exist(f"/Game/Cats/{n}/BP_Cat_{n}")]        # the first one is the player's until another is chosen


# --- pictures and sounds ---------------------------------------------------------------------------------
def bring(file, folder):
    t = unreal.AssetImportTask()
    t.filename, t.destination_path, t.automated, t.save, t.replace_existing = OUT + file, folder, True, True, True
    TOOLS.import_asset_tasks([t])


for n in ("T_Logo", "T_Shade", "T_TrackMap", *[f"T_Face_{n}" for n in CATS]):
    bring(f"ui/{n}.png", UI)
    x = LIB.load_asset(f"{UI}/{n}")
    for k, v in (("compression_settings", unreal.TextureCompressionSettings.TC_EDITOR_ICON), ("lod_group", unreal.TextureGroup.TEXTUREGROUP_UI), ("mip_gen_settings", unreal.TextureMipGenSettings.TMGS_NO_MIPMAPS)):
        x.set_editor_property(k, v)
    LIB.save_loaded_asset(x)
for n in ("ui_move", "ui_click", "race_beep", "race_go", "race_lap", "race_win", "race_bump", "race_gate", "race_boost"):
    bring(f"sound/{n}.wav", UI)


# --- classes and their variables -------------------------------------------------------------------------
def blueprint(path, parent):
    if LIB.does_asset_exist(path):
        return LIB.load_asset(path)
    f = unreal.BlueprintFactory()
    f.set_editor_property("parent_class", parent)
    folder, name = path.rsplit("/", 1)
    return TOOLS.create_asset(name, folder, unreal.Blueprint, f)


basic = BEL.get_basic_type_by_name
real, whole, flag, string = basic("real"), basic("int"), basic("bool"), basic("string")
ref = BEL.get_object_reference_type
vec, xform = BEL.get_struct_type(unreal.Vector.static_struct()), BEL.get_struct_type(unreal.Transform.static_struct())


def variables(bp, wanted, functions=()):
    known = {str(n) for n in BEL.list_member_variable_names(bp)}
    for n, t in wanted.items():
        if n not in known:
            BEL.add_member_variable(bp, n, t)
    for fn in functions:
        if BEL.find_graph(bp, fn) is None:
            BEL.add_function_graph(bp, fn)
    BEL.compile_blueprint(bp)


def defaults(bp, **values):
    cdo = unreal.get_default_object(bp.generated_class())
    for k, v in values.items():
        cdo.set_editor_property(k, v)


save = blueprint(f"{KART}/BP_Save", unreal.SaveGame)
variables(save, {"Quality": whole, "Scale": whole, "Light": whole, "Shadows": whole, "Reflections": whole, "Effects": whole, "Fur": whole, "VSync": whole, "Limit": whole, "Window": whole, "Size": whole,
                 "Master": real, "Engine": real, "Sounds": real, "CamSpeed": real, "ViewAngle": real, "Tips": whole, "Diagnostics": whole, "Rivals": whole, "Cat": whole, "BestLap": real, "BestRace": real})
for n in BEL.list_member_variable_names(save):               # so the tests can set them
    BEL.set_blueprint_variable_instance_editable(save, str(n), True)
BEL.compile_blueprint(save)
# the look of 24 December 2026 is the default, at 120 frames a second in full screen: 75 % looks the same as the 85 % it had then
defaults(save, Quality=2, Scale=3, Light=0, Shadows=2, Reflections=2, Effects=2, Fur=1, VSync=0, Limit=0, Window=0, Size=1, Master=1.0, Engine=1.0, Sounds=1.0, CamSpeed=0.5, ViewAngle=0.5,
         Tips=1, Diagnostics=0, Rivals=2, Cat=0, BestLap=0.0, BestRace=0.0)
LIB.save_loaded_asset(save)

kart = LIB.load_asset(f"{KART}/BP_Kart")
points = BEL.get_array_type(vec)
variables(kart, {"Gates": points, "Track": points, "TrackIndex": whole, "NextGate": whole, "Lap": whole, "Laps": whole, "LapTime": real, "RaceTime": real, "BestLap": real, "LastLap": real,
                 "HasStart": flag, "Racing": flag, "Finished": flag, "CanDrive": flag, "Showcase": flag, "Near": flag, "WrongWay": real, "OffTrack": flag, "Respawn": xform, "CamSpeed": real, "ViewAngle": real, "VolEngine": real,
                 "VolSounds": real, "Auto": flag, "IsMine": flag, "CatName": string, "MapColor": BEL.get_struct_type(unreal.LinearColor.static_struct()), "Skill": real, "Pace": real, "Lane": real,
                 "LaneNow": real, "BurstWait": real, "StuckTime": real, "ReverseTime": real, "LostTime": real, "Tries": whole, "GatesPassed": whole, "Progress": real, "Place": whole, "FinishTime": real,
                 "Others": BEL.get_array_type(ref(kart.generated_class()))}, ("Think", "SetActive", "Push", "Race", "ResetRace", "NoteStart", "Halt", "CrossLine", "TakeCat"))
for n in ("Laps", "IsBot", "BotGas", "BotSteer"):
    BEL.set_blueprint_variable_instance_editable(kart, n, True)
track = json.load(open(OUT + "ui/track.json"))
defaults(kart, Gates=[unreal.Vector(x, y, 0) for x, y in track["gates"]], Track=[unreal.Vector(x, y, 0) for x, y in track["track"]], Laps=3, Pace=1.0, Skill=1.0, CatName="You", MapColor=rgba(YELLOW), CamSpeed=1.0, ViewAngle=78.0, VolEngine=1.0, VolSounds=1.0)

# --- shared pieces ---------------------------------------------------------------------------------------
move, click = unreal.load_asset(f"{UI}/ui_move"), unreal.load_asset(f"{UI}/ui_click")


def sounds(style):
    for k, s in (("hovered_slate_sound", move), ("pressed_slate_sound", click)):
        v = unreal.SlateSound()
        v.set_editor_property("resource_object", s)
        style.set_editor_property(k, v)
    return style


MAIN = sounds(button_style(YELLOW, "FFDB66", "E8AC00", 22, (4, "00000000"), (4, "FFFFFF"), (28, 14)))
PLAIN = sounds(button_style(CREAM, "FFFFFF", "E9D3B0", 22, (4, "00000000"), (4, YELLOW), (28, 14)))
SMALL = sounds(button_style("FFF4E026", YELLOW, "E8AC00", 14, None, None, (14, 4)))


def text(name, s, size, color=CREAM, slot=None, face="Bold", **more):
    return ("TextBlock", name, {"text": s, "font": (size, face), "color": color, **more}, slot or {}, [])


def button(name, label, style=PLAIN, size=26, slot=None):
    return ("Button", name, {"widget_style": style}, slot or {"pad": (0, 7), "h": "fill"}, [text(f"_{name}Text", label, size, INK, {"h": "center", "v": "center"})])


FULL = {"anchor": (0, 0, 1, 1)}
CENTER = {"anchor": (0.5, 0.5), "align": (0.5, 0.5), "auto": True}
soft = lambda name, kids, slot, fill=PANEL, radius=26, pad=30: ("Border", name, {"fill": fill, "radius": radius, "pad": pad}, slot, [kids])
through = {"visibility": unreal.SlateVisibility.HIT_TEST_INVISIBLE}

report = []
# one line of the settings: a name, and a choice between two arrows
option = new_widget(f"{UI}/WBP_Option")
variables(option, {"Title": basic("text"), "Choices": BEL.get_array_type(string), "Index": whole, "Changed": flag}, ("Show", "Step"))
for n in ("Title", "Choices", "Index"):
    BEL.set_blueprint_variable_instance_editable(option, n, True)
report.append(build(f"{UI}/WBP_Option", ("SizeBox", "_Box", {"height_override": 50.0}, {}, [
    ("HorizontalBox", "_Row", {}, {}, [
        text("TitleText", "Option", 19, CREAM, {"v": "center", "grow": 1}, "Regular"),
        ("Button", "LessButton", {"widget_style": SMALL}, {"v": "center"}, [text("_Less", "\u2039", 24, CREAM)]),
        ("SizeBox", "_Wide", {"width_override": 190.0}, {"v": "center"}, [text("ValueText", "Value", 19, YELLOW, {"h": "center", "v": "center"})]),
        ("Button", "MoreButton", {"widget_style": SMALL}, {"v": "center"}, [text("_More", "\u203a", 24, CREAM)]),
    ])])))

# the same with a slider
slide = new_widget(f"{UI}/WBP_Slide")
variables(slide, {"Title": basic("text"), "Changed": flag})
BEL.set_blueprint_variable_instance_editable(slide, "Title", True)
bar = unreal.SliderStyle()
for k, c in (("normal_bar_image", "FFF4E040"), ("hovered_bar_image", "FFF4E066")):
    bar.set_editor_property(k, brush(c, 5))
for k, c in (("normal_thumb_image", YELLOW), ("hovered_thumb_image", "FFDB66")):
    b = brush(c, 12)
    b.set_editor_property("image_size", unreal.DeprecateSlateVector2D(24, 24))
    bar.set_editor_property(k, b)
bar.set_editor_property("bar_thickness", 10.0)
report.append(build(f"{UI}/WBP_Slide", ("SizeBox", "_Box", {"height_override": 50.0}, {}, [
    ("HorizontalBox", "_Row", {}, {}, [
        text("TitleText", "Slider", 19, CREAM, {"v": "center", "grow": 1}, "Regular"),
        ("SizeBox", "_Wide", {"width_override": 232.0}, {"v": "center"}, [("Slider", "Bar", {"widget_style": bar, "step_size": 0.05}, {}, [])]),
        ("SizeBox", "_Num", {"width_override": 64.0}, {"v": "center"}, [text("ValueText", "100", 19, YELLOW, {"h": "right", "v": "center"})]),
    ])])))

# --- start menu ------------------------------------------------------------------------------------------
report.append(build(f"{UI}/WBP_Menu", ("CanvasPanel", "_Root", {}, {}, [
    ("Image", "_Shade", {"image": (f"{UI}/T_Shade", 512, 8), **through}, {"anchor": (0, 0, 0, 1), "size": (1150, 0)}, []),
    ("Image", "_Logo", {"image": (f"{UI}/T_Logo", 1536, 460), **through}, {"pos": (60, 60), "size": (800, 240)}, []),
    ("SizeBox", "_Column", {"width_override": 430.0}, {"pos": (110, 340), "auto": True}, [
        ("VerticalBox", "_List", {}, {}, [
            button("RaceButton", "Race  -  3 laps", MAIN, 30), button("RoamButton", "Drive around freely"), button("CatButton", "Choose your cat"), button("SettingsButton", "Settings"), button("QuitButton", "Quit game"),
        ])]),
    text("BestText", "", 20, CREAM, {"anchor": (0, 1), "align": (0, 1), "pos": (118, -56), "auto": True}, "Regular"),
])))

# --- choose your cat: a card for each, and the real one in its kart beside them ----------------------------
CARD = sounds(button_style("2B160EE6", "4A2A1C", "3A1D11", 22, (4, "00000000"), (4, "FFFFFF"), (14, 12)))


def face(n):
    b = brush("FFFFFF", 16)
    b.set_editor_property("resource_object", unreal.load_asset(f"{UI}/T_Face_{n}"))
    b.set_editor_property("image_size", unreal.DeprecateSlateVector2D(176, 176))
    return b


card = lambda i, n: ("Border", f"Ring{i}", {"fill": "FFFFFF", "radius": 27, "pad": 5}, {"pad": (0, 0, 14, 0)}, [("Button", f"Card{i}", {"widget_style": CARD}, {"h": "fill", "v": "fill"}, [
    ("VerticalBox", f"_Card{i}", {}, {}, [("Image", f"_Face{i}", {"brush": face(n)}, {"h": "center"}, []), text(f"Name{i}", n, 24, CREAM, {"h": "center", "pad": (0, 8, 0, 0)})])])])
choose = new_widget(f"{UI}/WBP_Choose")
variables(choose, {}, ("Show",))
report.append(build(f"{UI}/WBP_Choose", ("CanvasPanel", "_Root", {}, {}, [
    ("Image", "_Shade", {"image": (f"{UI}/T_Shade", 512, 8), **through}, {"anchor": (0, 0, 0, 1), "size": (1150, 0)}, []),
    ("VerticalBox", "_All", {}, {"pos": (90, 64), "auto": True}, [
        text("_Title", "Choose your cat", 54, CREAM),
        text("_Advice", "They all drive the same. The other three race against you.", 19, DIM, {"pad": (2, 2, 0, 20)}, "Regular"),
        *[("HorizontalBox", f"_Row{r}", {}, {"pad": (0, 0, 0, 14)}, [card(i, n) for i, n in list(enumerate(CATS))[r * 2:r * 2 + 2]]) for r in range((len(CATS) + 1) // 2)],
        ("SizeBox", "_Wide", {"width_override": 446.0}, {"pad": (0, 6, 0, 0), "h": "left"}, [button("DoneButton", "Done", MAIN, 26, {"h": "fill"})]),
    ]),
])))

# --- pause -----------------------------------------------------------------------------------------------
report.append(build(f"{UI}/WBP_Pause", ("CanvasPanel", "_Root", {}, {}, [
    ("Border", "_Dim", {"fill": "1A0D0899"}, FULL, []),
    soft("_Panel", ("SizeBox", "_Column", {"width_override": 400.0}, {}, [("VerticalBox", "_List", {}, {}, [
        text("_Title", "Paused", 44, CREAM, {"h": "center", "pad": (0, 0, 0, 18)}),
        button("ResumeButton", "Keep driving", MAIN), button("RestartButton", "Start again"), button("SettingsButton", "Settings"), button("MenuButton", "Main menu"), button("QuitButton", "Quit game"),
    ])]), CENTER),
])))

# --- results ---------------------------------------------------------------------------------------------
line = lambda name, label: ("HorizontalBox", f"_{name}Row", {}, {"pad": (0, 6)}, [text(f"_{name}Label", label, 24, DIM, {"grow": 1, "v": "center"}, "Regular"), text(name, "0:00.00", 28, CREAM, {"v": "center"})])
report.append(build(f"{UI}/WBP_Results", ("CanvasPanel", "_Root", {}, {}, [
    ("Border", "_Dim", {"fill": "1A0D0866"}, FULL, []),
    soft("_Panel", ("SizeBox", "_Column", {"width_override": 480.0}, {}, [("VerticalBox", "_List", {}, {}, [
        text("TitleText", "Finished!", 48, YELLOW, {"h": "center", "pad": (0, 0, 0, 2)}), text("RecordText", "", 20, CREAM, {"h": "center", "pad": (0, 0, 0, 10)}, "Regular"),
        ("VerticalBox", "Standings", {}, {"pad": (0, 0, 0, 14)}, [("HorizontalBox", f"_S{n}", {}, {"pad": (0, 4)}, [
            text(f"_N{n}", f"{n}", 24, DIM, {"v": "center", "pad": (0, 0, 16, 0)}),
            ("SizeBox", f"_D{n}", {"width_override": 20.0, "height_override": 20.0}, {"v": "center", "pad": (0, 0, 14, 0)}, [("Border", f"Dot{n}", {"fill": "FFFFFF", "radius": 10}, {}, [])]),
            text(f"Name{n}", "", 24, CREAM, {"grow": 1, "v": "center"}), text(f"When{n}", "", 24, CREAM, {"v": "center"}, "Regular")]) for n in range(1, 5)]),
        line("TimeText", "Your time"), line("LapText", "Fastest lap"), line("BestRaceText", "Best race so far"), line("BestLapText", "Best lap so far"),
        ("Spacer", "_Gap", {"size": unreal.Vector2D(1, 18)}, {}, []),
        button("AgainButton", "Race again", MAIN), button("MenuButton", "Main menu"),
    ])]), CENTER),
])))

# --- race HUD --------------------------------------------------------------------------------------------
fillbar = unreal.ProgressBarStyle()
fillbar.set_editor_property("background_image", brush("FFF4E030", 7))
fillbar.set_editor_property("fill_image", brush(YELLOW, 7))
key = lambda k: ("Border", f"_K{k.replace(' ', '')}", {"fill": "FFF4E0F0", "radius": 8, "pad": (10, 3)}, {"v": "center", "pad": (0, 0, 8, 0)}, [text(f"_T{k.replace(' ', '')}", k, 16, INK)])
tip = lambda i, s: text(f"_Tip{i}", s, 16, CREAM, {"v": "center", "pad": (0, 0, 22, 0)}, "Regular")
tips = [("W S", "drive"), ("A D", "steer"), ("Space", "drift"), ("Q E", "look round"), ("C", "see the cat"), ("R", "back on track"), ("Esc", "menu")]
report.append(build(f"{UI}/WBP_HUD", ("CanvasPanel", "_Root", through, {}, [
    soft("LapPanel", ("VerticalBox", "_Laps", {}, {}, [
        text("PlaceText", "4th of 4", 40, CREAM, {"pad": (0, -4, 0, 2)}), text("LapText", "Lap 1 / 3", 22, YELLOW), text("TimeText", "00:00.00", 40, CREAM, {"pad": (0, -4, 0, 2)}),
        text("BestText", "Best  -", 18, DIM, face="Regular"), text("LastText", "", 18, DIM, face="Regular"),
    ]), {"pos": (36, 32), "auto": True}, "2B160EB8", 20, (24, 14)),
    ("CanvasPanel", "MapPanel", {}, {"anchor": (1, 0), "align": (1, 0), "pos": (-32, 28), "size": (270, 270)}, [
        ("Image", "_Map", {"image": (f"{UI}/T_TrackMap", 512, 512), "render_opacity": 0.92}, FULL, []),
        ("Border", "GateDot", {"fill": "FFFFFF", "radius": 8, "outline": (5, INK)}, {"anchor": (0.5, 0.5), "align": (0.5, 0.5), "size": (17, 17)}, []),
        *[("Border", f"Rival{i + 1}", {"fill": "FFFFFF", "radius": 9, "outline": (3, INK)}, {"anchor": (0.5, 0.5), "align": (0.5, 0.5), "size": (18, 18)}, []) for i in range(3)],                                       # they take the colour of their kart
        ("Border", "KartDot", {"fill": "FFFFFF", "radius": 11, "outline": (4, "FFFFFF")}, {"anchor": (0.5, 0.5), "align": (0.5, 0.5), "size": (22, 22)}, []),
    ]),
    soft("_Speed", ("VerticalBox", "_SpeedList", {}, {}, [
        ("HorizontalBox", "_SpeedRow", {}, {"h": "right"}, [text("SpeedText", "0", 58, CREAM, {"v": "bottom"}), text("_Unit", "km/h", 20, DIM, {"v": "bottom", "pad": (8, 0, 0, 11)}, "Regular")]),
        ("SizeBox", "_BoostBox", {"width_override": 210.0, "height_override": 14.0}, {"h": "right"}, [("ProgressBar", "BoostBar", {"widget_style": fillbar, "percent": 0.0, "fill_color_and_opacity": rgba("FFFFFF")}, {}, [])]),
        text("BoostText", "drift to charge", 15, DIM, {"h": "right", "pad": (0, 4, 0, 0)}, "Regular"),
    ]), {"anchor": (1, 1), "align": (1, 1), "pos": (-36, -32), "auto": True}, "2B160EB8", 20, (26, 8, 26, 14)),
    text("BigText", "3", 150, CREAM, {"anchor": (0.5, 0.36), "align": (0.5, 0.5), "auto": True}, shadow_offset=unreal.Vector2D(5, 6), shadow_color_and_opacity=rgba("2B160EE0")),
    text("NoteText", "", 38, YELLOW, {"anchor": (0.5, 0.20), "align": (0.5, 0.5), "auto": True}, shadow_offset=unreal.Vector2D(2, 3), shadow_color_and_opacity=rgba("2B160EE0")),
    soft("TipPanel", ("HorizontalBox", "_Tips", {}, {}, [x for i, (k, s) in enumerate(tips) for x in (key(k), tip(i, s))]), {"anchor": (0, 1), "align": (0, 1), "pos": (36, -36), "auto": True}, "2B160EB8", 18, (18, 10, 0, 10)),
])))

# --- diagnostic panel ------------------------------------------------------------------------------------
row = lambda name, label: ("HorizontalBox", f"_{name}Row", {}, {"pad": (0, 1)}, [("SizeBox", f"_{name}W", {"width_override": 150.0}, {}, [text(f"_{name}L", label, 14, DIM, face="Regular")]), text(name, "-", 14, CREAM, face="Regular")])
diag = new_widget(f"{UI}/WBP_Diagnostics")
numbers = BEL.get_array_type(real)
variables(diag, {"Frames": numbers, "Wait": real, "Engine": flag}, ("Refresh",))
BEL.add_function_override(diag, "OnPaint") if BEL.find_graph(diag, "OnPaint") is None else None
report.append(build(f"{UI}/WBP_Diagnostics", ("CanvasPanel", "_Root", through, {}, [
    soft("_Panel", ("SizeBox", "_Wide", {"width_override": 470.0}, {}, [("VerticalBox", "_List", {}, {}, [
        ("HorizontalBox", "_Head", {}, {"pad": (0, 0, 0, 4)}, [text("FpsText", "0", 34, YELLOW, {"v": "bottom"}), text("_Fps", "frames a second", 15, DIM, {"v": "bottom", "pad": (8, 0, 0, 6)}, "Regular")]),
        ("SizeBox", "GraphBox", {"height_override": 74.0}, {"pad": (0, 0, 0, 6)}, []),
        row("FrameText", "Frame time"), row("WorstText", "Slowest recent"), row("SizeText", "Picture"), row("QualityText", "Quality"), row("LightText", "Light / shadows"), row("FurText", "Fur / effects"),
        row("KartText", "Kart"), row("PlaceText", "Position"), row("RaceText", "Race"),
        text("_Hint", "F3 hides this      F4 shows Unreal's own timings", 13, DIM, {"pad": (0, 8, 0, 0)}, "Regular"),
    ])]), {"pos": (36, 210), "auto": True}, "1A0D08D8", 14, 18),
])))

# --- settings --------------------------------------------------------------------------------------------
LEVELS = ["Low", "Medium", "High"]
opt = lambda name, title, choices: (f"{UI}/WBP_Option", name, {"Title": unreal.Text(title), "Choices": choices}, {}, [])
sld = lambda name, title: (f"{UI}/WBP_Slide", name, {"Title": unreal.Text(title)}, {}, [])
head = lambda name, s: text(name, s, 24, YELLOW, {"pad": (0, 10, 0, 4)})
settings = new_widget(f"{UI}/WBP_Settings")
variables(settings, {"Ready": flag}, ("Load", "Store", "Preset"))
report.append(build(f"{UI}/WBP_Settings", ("CanvasPanel", "_Root", {}, {}, [
    ("Border", "_Dim", {"fill": "1A0D08B0"}, FULL, []),
    soft("_Panel", ("VerticalBox", "_All", {}, {}, [
        text("_Title", "Settings", 40, CREAM, {"h": "center", "pad": (0, 0, 0, 8)}),
        ("HorizontalBox", "_Columns", {}, {}, [
            ("SizeBox", "_Left", {"width_override": 560.0}, {"pad": (0, 0, 56, 0)}, [("VerticalBox", "_LeftList", {}, {}, [
                head("_H1", "Picture"),
                opt("QualityRow", "Quality", LEVELS + ["Custom"]), opt("ScaleRow", "Sharpness", ["50 %", "60 %", "67 %", "75 %", "85 %", "100 %"]),
                opt("LightRow", "Bounced light", ["Normal", "Extra"]), opt("ShadowsRow", "Shadows", LEVELS), opt("ReflectionsRow", "Reflections", LEVELS), opt("EffectsRow", "Effects and haze", LEVELS),
                opt("FurRow", "Fur", ["Light", "Full"]), opt("LimitRow", "Frame limit", ["None", "144", "120", "90", "60", "30"]), opt("VSyncRow", "Wait for screen (VSync)", ["Off", "On"]),
                opt("WindowRow", "Window", ["Window", "Full screen"]), opt("SizeRow", "Window size", ["1280 x 720", "1600 x 900", "1920 x 1080", "2560 x 1440"]),
            ])]),
            ("SizeBox", "_Right", {"width_override": 560.0}, {}, [("VerticalBox", "_RightList", {}, {}, [
                head("_H0", "Race"), opt("RivalsRow", "Rivals", ["None", "Easy", "Normal", "Hard"]),
                head("_H2", "Sound"), sld("MasterRow", "Everything"), sld("EngineRow", "Engine"), sld("SoundsRow", "Tyres and menus"),
                head("_H3", "Driving view"), sld("CamSpeedRow", "Camera speed"), sld("ViewAngleRow", "View width"),
                opt("TipsRow", "Key hints", ["Off", "On"]), opt("DiagnosticsRow", "Diagnostic panel (F3)", ["Off", "On"]),
                text("AdviceText", "High is the normal look. If the game stutters, try Medium first: it runs faster and looks almost the same. More than 75 % sharpness and extra bounced light cost a lot and are hard to see.", 16, DIM, {"pad": (0, 14, 0, 0)}, "Regular", auto_wrap_text=True),
            ])]),
        ]),
        ("HorizontalBox", "_Buttons", {}, {"h": "center", "pad": (0, 16, 0, 0)}, [
            ("SizeBox", "_B1", {"width_override": 300.0}, {"pad": (0, 0, 16, 0)}, [button("ResetButton", "Back to default", PLAIN, 22, {"h": "fill"})]),
            ("SizeBox", "_B2", {"width_override": 300.0}, {}, [button("DoneButton", "Done", MAIN, 22, {"h": "fill"})]),
        ]),
    ]), CENTER, "2B160EF2", 28, (44, 26)),
])))

# --- the player controller owns all screens --------------------------------------------------------------
player = blueprint(f"{KART}/BP_Player", unreal.PlayerController)
w = lambda n: ref(unreal.load_asset(f"{UI}/{n}").generated_class())
variables(player, {"Save": ref(save.generated_class()), "SaveName": string, "HudScreen": w("WBP_HUD"), "MenuScreen": w("WBP_Menu"), "PauseScreen": w("WBP_Pause"), "ChooseScreen": w("WBP_Choose"), "ResultScreen": w("WBP_Results"),
                   "SettingsScreen": w("WBP_Settings"), "DiagScreen": w("WBP_Diagnostics"), "Screen": whole, "Mode": whole, "Countdown": real, "SettingsOpen": flag, "Note": string, "NoteTime": real, "DriveTime": real, "Desk": BEL.get_struct_type(unreal.IntPoint.static_struct()), "BumpWait": real,
                   "SelfDrive": flag, "Karts": BEL.get_array_type(ref(kart.generated_class())), "RivalClasses": BEL.get_array_type(BEL.get_class_reference_type(kart.generated_class())),
                   "Cats": BEL.get_array_type(BEL.get_class_reference_type(LIB.load_asset("/Game/Cats/Shared/BP_Cat").generated_class()))},
          ("LoadSave", "ShowScreen", "StartGame", "OpenSettings", "CloseSettings", "ApplySettings", "ApplyWindow", "Finish", "Say", "SetDiagnostics", "GoBack", "SpawnRivals", "GridPlace", "SetGrid", "Rank", "RunRivals", "Bumps", "Knock", "DressKarts", "ChooseCat"))
# rival number n has cat number n, so the order of the two lists has to be the same
defaults(player, RivalClasses=[LIB.load_asset(f"{KART}/BP_Kart_{n}").generated_class() for n in CATS[1:]], Cats=[LIB.load_asset(f"/Game/Cats/{n}/BP_Cat_{n}").generated_class() for n in CATS])
mode = LIB.load_asset(f"{KART}/BP_GameMode")
defaults(mode, player_controller_class=player.generated_class(), hud_class=None)
BEL.compile_blueprint(mode)
for b in (kart, player, mode, option, slide, settings, diag, choose):
    LIB.save_loaded_asset(b)
report
