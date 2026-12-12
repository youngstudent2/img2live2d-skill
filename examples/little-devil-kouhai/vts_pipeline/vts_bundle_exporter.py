"""Export the tracking configuration and Cubism JSON assets for kouhai_v3."""

import json
import math
import os
import re
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "vts_pipeline" / "work"
MODEL = "kouhai_v3"
MODEL_ID = "b2c3d4e5f6a74b8c9d0e1f2a3b4c5d6e"
DEST = ROOT / "export" / "vts" / MODEL

# English and Chinese names are visible in the Cubism and VTS expression editors.
GROUPS = {
    "HeadBody": ("Head & Body 9-Axis / 头部与身体九轴", {
        "AngleX": "Head yaw / 头部左右", "AngleY": "Head pitch / 头部俯仰",
        "AngleZ": "Head roll / 头部侧倾", "BodyAngleX": "Body yaw / 身体左右",
        "BodyAngleY": "Body pitch / 身体俯仰", "BodyAngleZ": "Body roll / 身体侧倾",
        "BodyLeanZ": "Lean toward camera / 前倾贴近", "Breath": "Breathing / 呼吸",
        "AccessoryHide": "Expression and accessory state / 表情与头饰、身体饰品状态",
    }),
    "Eyes": ("Eyes & Brows / 眼睛与眉毛", {
        "EyeLOpen": "Left eye open / 左眼开合", "EyeROpen": "Right eye open / 右眼开合",
        "EyeLSmile": "Left eye smile / 左侧笑眼", "EyeRSmile": "Right eye smile / 右侧笑眼",
        "EyeBallX": "Horizontal gaze / 水平视线", "EyeBallY": "Vertical gaze / 垂直视线",
        "PupilScale": "Pupil size / 瞳孔大小", "BrowLY": "Left brow height / 左眉高度",
        "BrowRY": "Right brow height / 右眉高度", "BrowAngle": "Brow angle / 眉梢角度",
    }),
    "Mouth": ("Mouth & VBridger / 口型与唇部追踪", {
        "MouthOpenY": "Mouth opening / 张嘴", "MouthForm": "Vowel shape / 元音口型",
        "MouthMood": "Mouth expression / 嘴角情绪", "MouthX": "Mouth lateral shift / 歪嘴",
        "CheekPuff": "Puffed cheeks / 鼓腮", "TongueOut": "Tongue extension / 吐舌",
        "MouthShrug": "Lip shrug / 耸唇",
    }),
    "Emotions": ("Emotions / 情绪", {
        "ShyBlush": "Blush / 脸红", "EyeSparkle": "Eye sparkle / 星星眼",
        "Gloom": "Gloom overlay / 阴沉面影", "TearAmt": "Tears / 泪水",
    }),
    "Physics": ("Physics Outputs / 物理输出", {
        "PhysBangsX": "Bangs sway / 刘海横摆", "PhysBangsY": "Bangs bounce / 刘海起伏",
        "PhysHimeL": "Left sidelock / 左姬发", "PhysHimeR": "Right sidelock / 右姬发",
        "PhysBraidL": "Left braid / 左辫", "PhysBraidR": "Right braid / 右辫",
        "PhysTwinTailL1": "Left twin-tail root / 左马尾近端",
        "PhysTwinTailL2": "Left twin-tail tip / 左马尾末端",
        "PhysTwinTailR1": "Right twin-tail root / 右马尾近端",
        "PhysTwinTailR2": "Right twin-tail tip / 右马尾末端",
        "PhysAhoge": "Crown flyaway / 呆毛", "PhysHairRibbon": "Hair ribbons / 发带",
        "PhysEarrings": "Earrings & pendants / 耳坠与挂饰",
        "PhysEyeJellyX": "Iris glint sway / 眼部高光横摆",
        "PhysEyeJellyY": "Iris glint bounce / 眼部高光起伏",
        "PhysChestCloth": "Chest bow & cloth / 胸结与衣摆",
        "PhysWaistAcc": "Waist accessories / 腰饰", "PhysWingsTail": "Wings & tail / 翼尾",
    }),
}

HOTKEYS = {
    "joy": ("Joy / 喜", "N1"), "angry": ("Angry / 怒", "N2"),
    "sad": ("Sad / 哀", "N3"), "shock": ("Shock / 惊", "N4"),
    "shy": ("Shy / 害羞", "N5"), "wink": ("Wink / 眨眼", "N6"),
    "puff": ("Puff / 鼓嘴", "N7"), "blep": ("Blep / 吐舌", "N8"),
    "lean": ("Lean / 贴近", "N9"), "smug": ("Smug / 得意", "N0"),
    "blink": ("Blink / 闭眼", ""), "vowelA": ("Vowel A / 元音 A", ""),
    "vowelI": ("Vowel I / 元音 I", ""), "vowelUO": ("Vowel U/O / 元音 U/O", ""),
    "hide_head_acc": ("Hide head accessories / 隐藏头饰", ""),
    "hide_body_acc": ("Hide body accessories / 隐藏身体饰品", ""),
    "grin": ("Grin / 呲牙", ""), "pout": ("Pout / 嘟嘴", ""),
}


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, document):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(document, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8", newline="\n")


def load_studio_expressions(*, for_bake=False):
    """Read the limited numeric/null object literals, without executing UI code."""
    studio = (ROOT / "src" / "ui" / "studio.js").read_text(encoding="utf-8")

    def block(name):
        match = re.search(r"\bconst\s+" + name + r"\s*=\s*\{(.*?)^\};", studio, re.M | re.S)
        if not match:
            raise ValueError(f"Missing Studio declaration {name}")
        return match[1]

    def fields(source):
        result = {}
        for item in source.strip().rstrip(",").split(","):
            key, literal = item.strip().split(":")
            value = literal.strip()
            result[key.strip()] = None if value == "null" else float(value)
        return result

    aliases = {"eyeOpenL": "EyeLOpen", "eyeOpenR": "EyeROpen", "eyeSmileL": "EyeLSmile",
               "eyeSmileR": "EyeRSmile", "mouthOpen": "MouthOpenY"}
    base = fields(block("BASE_EXPR_ZERO"))
    presets = {}
    expr_source = block("EXPRESSIONS")
    pattern = r"\s*(\w+)\s*:\s*\{\s*\.\.\.BASE_EXPR_ZERO\s*,\s*([^{}]*)\}\s*,?"
    offset = 0
    while expr_source[offset:].strip():
        row = re.compile(pattern).match(expr_source, offset)
        if not row:
            raise ValueError(f"Unsupported Studio expression near {expr_source[offset:offset + 40]!r}")
        offset = row.end()
        pose = {**base, **fields(row[2])}
        # The Web rig uses this internal control only for the laugh preset.
        # Native Cubism stores its effect on the existing expression selector.
        laugh_weight = pose.pop("laughWeight", 0.0)
        jaw_damping = pose.pop("jawDamping", 0.0)
        smile = pose.pop("eyeSmile")
        for key in ("eyeSmileL", "eyeSmileR"):
            if pose[key] is None:
                pose[key] = smile
        params = []
        for key, value in pose.items():
            param = aliases.get(key, key[0].upper() + key[1:])
            # VTS 1.35.10 legacy Add sets an absolute target relative to the
            # model default, while VTS_Add layers a delta on top of tracking.
            # Standard Cubism defaults unknown blend names to additive mixing.
            tracking_offset = key.startswith(("angle", "body"))
            default = base.get(key) or 0
            params.append({"Id": "Param" + param, "Value": value if tracking_offset else value - default,
                           "Blend": "VTS_Add" if tracking_offset else "Add"})
        # One selector block per Studio expression. The low two bits remain
        # available for independent additive head/body accessory hotkeys.
        selector = 4 * (1 + len(presets))
        params.append({"Id": "ParamAccessoryHide", "Value": selector, "Blend": "Overwrite"})
        # The selector is discrete. Fading between blocks would visit other
        # expressions and change accessory visibility during the transition.
        presets[row[1]] = expression(params, 0)
        if for_bake:
            presets[row[1]]["studioLaughWeight"] = laugh_weight
            presets[row[1]]["studioJawDamping"] = jaw_damping
    for name, mask in (("hide_head_acc", 1), ("hide_body_acc", 2)):
        presets[name] = expression([{"Id": "ParamAccessoryHide", "Value": mask, "Blend": "VTS_Add"}], 0)
    if presets.keys() != HOTKEYS.keys():
        raise ValueError(f"Expression/hotkey mismatch: {presets.keys() ^ HOTKEYS.keys()}")
    return presets


def expression(parameters, fade):
    return {"Type": "Live2D Expression", "FadeInTime": fade, "FadeOutTime": fade, "Parameters": parameters}


HEAD = [("AngleX", "X", 55), ("AngleZ", "Angle", 45)]
VERT = [("AngleY", "X", 70), ("BodyLeanZ", "Angle", 30)]
BODY = [("BodyAngleX", "X", 55), ("BodyAngleZ", "Angle", 45)]

# Cubism's first angle follows a strand, later angles measure the difference
# between adjacent tangents. Driving a whole curl with that difference made
# the tip snap backwards after the head stopped. Use independent near and far
# particles. The meshes blend their deflections along the painted length.
# The static tilt of the front locks is already in the native keyforms.
HAIR_LINKS = {
    # inputs, radius, mobility, delay, acceleration, gain, position range, angle range
    "BangsX":       (HEAD, 3.40, .64, .80, 1.38, 1.11, 2.6, 7),
    "BangsY":       (VERT, 3.00, .53, .74, 1.32, 1.25, 3.0, 7),
    "HimeL":        (HEAD, 4.80, .73, .74, 1.08, 1.12, 2.2, 2),
    "HimeR":        (HEAD, 5.00, .72, .72, 1.08, 1.12, 2.2, 2),
    "BraidL":       (HEAD, 4.50, .68, .82, 1.25, 1.25, 2.6, 4),
    "BraidR":       (HEAD, 4.65, .68, .80, 1.22, 1.25, 2.6, 4),
    "TwinTailL1":   (HEAD, 5.80, .65, .92, 1.34, 1.37, 2.9, 6),
    "TwinTailL2":   (HEAD, 9.20, .817, .73, .76, 2.13, 3.4, 10),
    "TwinTailR1":   (HEAD, 6.00, .66, .91, 1.32, 1.37, 2.9, 6),
    "TwinTailR2":   (HEAD, 9.50, .812, .72, .73, 2.13, 3.4, 10),
    "HairRibbon":   (HEAD, 3.90, .69, .76, 1.17, 1.15, 2.5, 6),
}

# Other groups keep their per-link spring and damping profiles.
ZONES = [
    ("Ahoge", [("AngleZ", "Angle", 55), ("AngleY", "X", 30), ("BodyLeanZ", "X", 15)],
     168, 3.6, 2, 1, 2.4, 2.1),
    ("Earrings", [("AngleZ", "Angle", 55), ("AngleX", "X", 30), ("BodyAngleZ", "X", 15)],
     140, 3.4, 2, 2, 3.1, 3.4),
    ("EyeJellyX", [("EyeBallX", "X", 80), ("AngleX", "Angle", 20)],
     240, 5.8, 2, 1, 2.3, 1.6),
    ("EyeJellyY", [("EyeBallY", "X", 50), ("EyeLOpen", "X", 20), ("EyeROpen", "X", 20),
                   ("AngleY", "Angle", 10)], 235, 5.8, 2, 1, 2.3, 1.6),
    ("ChestCloth", [("BodyAngleZ", "Angle", 35), ("BodyAngleX", "X", 30), ("Breath", "X", 20),
                    ("BodyLeanZ", "X", 15)], 115, 4.8, 2, 2, 4.5, 3.0),
    ("WaistAcc", BODY, 132, 3.5, 3, 2, 3.6, 3.4),
    ("WingsTail", [("BodyAngleZ", "Angle", 30), ("BodyAngleY", "X", 15), ("Breath", "X", 30),
                   ("BodyLeanZ", "X", 15), ("MouthOpenY", "X", 10)], 74, 4.0, 4, 3, 5.0, 3.6),
]


def physics_config():
    settings = []
    dictionary = []
    def append_group(name, sources, vertices, output_link, gain, position=5, angle=15):
        def normal(maximum):
            return {"Minimum": -maximum, "Default": 0, "Maximum": maximum}

        settings.append({
            "Id": "Physics" + name,
            "Input": [{"Source": {"Target": "Parameter", "Id": "Param" + key}, "Weight": weight,
                       "Type": kind, "Reflect": False} for key, kind, weight in sources],
            "Output": [{"Destination": {"Target": "Parameter", "Id": "ParamPhys" + name},
                        "VertexIndex": output_link, "Scale": gain, "Weight": 100, "Type": "Angle", "Reflect": False}],
            "Vertices": vertices, "Normalization": {"Position": normal(position), "Angle": normal(angle)},
        })
        dictionary.append({"Id": "Physics" + name, "Name": GROUPS["Physics"][1]["Phys" + name]})

    def root_vertex():
        return {"Position": {"X": 0, "Y": 0}, "Mobility": 1, "Delay": 1, "Acceleration": 1, "Radius": 0}

    def append_hair(name):
        inputs, radius, mobility, delay, acceleration, gain, pos, ang = HAIR_LINKS[name]
        particle = {"Position": {"X": 0, "Y": radius}, "Radius": radius,
                    "Mobility": mobility, "Delay": delay, "Acceleration": acceleration}
        append_group(name, inputs, [root_vertex(), particle], 1, gain, pos, ang)

    for name in HAIR_LINKS:
        if name != "HairRibbon":
            append_hair(name)
    for name, sources, spring_k, damping, links, output_link, radius, gain in ZONES:
        vertices = [root_vertex()]
        height = 0
        for i in range(links):
            # Use the same per-link falloff as PendulumChain. Radius is the
            # *distance from the previous particle* in Cubism's rest position.
            k = spring_k * 0.84**i
            d = damping * 0.88**i
            length = round(radius * (1 + 0.12 * i), 3)
            height += length
            vertices.append({
                "Position": {"X": 0, "Y": round(height, 3)}, "Radius": length,
                "Mobility": round(1 - min(0.30, d / (4 * math.sqrt(k))), 3),
                "Delay": round(min(0.98, 0.75 * math.sqrt(90 / k)), 3),
                "Acceleration": round(math.sqrt(k / 80), 3),
            })
        append_group(name, sources, vertices, output_link, gain)
        if name == "Ahoge":  # Preserve the existing VTS physics group order.
            append_hair("HairRibbon")
    return {"Version": 3, "Meta": {
        "Fps": 60, "PhysicsSettingCount": len(settings), "TotalInputCount": sum(len(s["Input"]) for s in settings),
        "TotalOutputCount": sum(len(s["Output"]) for s in settings), "VertexCount": sum(len(s["Vertices"]) for s in settings),
        "EffectiveForces": {"Gravity": {"X": 0, "Y": -1}, "Wind": {"X": 0, "Y": 0}},
        "PhysicsDictionary": dictionary,
    }, "PhysicsSettings": settings}


def display_info(parameters, parts, groups):
    labels = {"Param" + key: {"Id": "Param" + key, "GroupId": "Group" + group, "Name": label}
              for group, (_, rows) in GROUPS.items() for key, label in rows.items()}
    if labels.keys() != {p["id"] for p in parameters}:
        raise ValueError(f"Unexpected baked parameters: {labels.keys() ^ {p['id'] for p in parameters}}")
    part_names = {"Part_" + group["id"]: group["id"].split("_", 1)[1].replace("_", " ") + " / " + group["label"]
                  for group in groups}
    part_names.update(Part_Root="Model root / 模型根节点", Part_HeadAccessories="Head accessories / 可拆头饰",
                      Part_BodyAccessories="Body accessories / 可拆身体饰品")
    return {"Version": 3, "Parameters": [labels[p["id"]] for p in parameters],
            "ParameterGroups": [{"Id": "Group" + key, "GroupId": "", "Name": label} for key, (label, _) in GROUPS.items()],
            "Parts": [{"Id": part["id"], "Name": part_names[part["id"]]} for part in parts]}


# Unlisted Live2D parameters are driven by expressions or by the 18 physics
# outputs. Writing tracker mappings for physics outputs fights the physics solver.
TRACKING = [
    ("FaceAngleX", -30, 30, "AngleX", -40, 40, 12), ("FaceAngleY", -25, 25, "AngleY", -34, 34, 12),
    ("FaceAngleZ", -30, 30, "AngleZ", -30, 30, 12),
    ("FaceAngleX", -30, 30, "BodyAngleX", -24, 24, 20),
    ("FaceAngleY", -25, 25, "BodyAngleY", -16, 16, 20),
    ("FaceAngleZ", -30, 30, "BodyAngleZ", -18, 18, 22),
    # In VTS, leaning closer decreases FacePositionZ (negative = closer to camera).
    ("FacePositionZ", 10, -10, "BodyLeanZ", -0.8, 1.0, 16),
    ("EyeOpenLeft", 0, 1, "EyeLOpen", 0, 1, 7), ("EyeOpenRight", 0, 1, "EyeROpen", 0, 1, 7),
    ("MouthSmile", 0.5, 1, "EyeLSmile", 0, 0.8, 12), ("MouthSmile", 0.5, 1, "EyeRSmile", 0, 0.8, 12),
    ("EyeRightX", -1, 1, "EyeBallX", -1, 1, 7), ("EyeRightY", -1, 1, "EyeBallY", -1, 1, 7),
    ("BrowLeftY", 0, 1, "BrowLY", -1, 1, 12), ("BrowRightY", 0, 1, "BrowRY", -1, 1, 12),
    ("Brows", 0, 1, "BrowAngle", -0.5, 0.5, 14),
    ("MouthOpen", 0, 1, "MouthOpenY", 0, 1, 6),
    ("MouthSmile", 0, 1, "MouthForm", -0.5, 1, 10),
    ("MouthSmile", 0, 1, "MouthMood", -0.5, 0.5, 12),
    ("MouthX", -1, 1, "MouthX", -1, 1, 8), ("CheekPuff", 0, 1, "CheekPuff", 0, 1, 8),
    ("TongueOut", 0, 1, "TongueOut", 0, 1, 7),
    # VBridger creates MouthShrug. It is also available through the puff preset.
    ("MouthShrug", 0, 1, "MouthShrug", 0, 1, 8),
    # Native VTS auto-breathing uses this switch with an empty tracker input.
    ("", 0, 1, "Breath", 0, 1, 0),
]


def vts_config(display, expressions):
    labels = {p["Id"]: p["Name"] for p in display["Parameters"]}
    settings = []
    for tracker, lo, hi, key, lower, upper, smoothing in TRACKING:
        settings.append({"Folder": "", "Name": labels["Param" + key], "Input": tracker,
                         "InputRangeLower": lo, "InputRangeUpper": hi, "OutputRangeLower": lower,
                         "OutputRangeUpper": upper, "ClampInput": True, "ClampOutput": True,
                         "UseBlinking": key in ("EyeLOpen", "EyeROpen"),
                         "UseBreathing": key == "Breath", "OutputLive2D": "Param" + key,
                         "Smoothing": smoothing, "Minimized": False})
    hotkeys = []
    for name, (title, key) in HOTKEYS.items():
        hotkeys.append({
            "HotkeyID": uuid.uuid5(uuid.UUID(hex=MODEL_ID), name).hex,
            "Name": title, "Action": "ToggleExpression", "File": name + ".exp3.json",
            "Triggers": {"Trigger1": key, "Trigger2": "", "Trigger3": "", "ScreenButton": -1},
            "IsGlobal": False, "IsActive": True, "Minimized": False, "StopsOnLastFrame": False,
            "DeactivateAfterKeyUp": False, "OnlyLoadOneRandomItem": False, "DeactivateAfterSeconds": False,
            "DeactivateAfterSecondsAmount": 10, "FadeSecondsAmount": expressions[name]["FadeInTime"],
            "OnScreenHotkeyColor": {"r": 1, "g": 1, "b": 1, "a": 1},
        })
    # Fixed example release timestamp unless the builder requests another.
    now = datetime.fromtimestamp(int(os.environ.get("SOURCE_DATE_EPOCH", "1797033600")), timezone.utc)
    return {
        "Version": 1, "Name": MODEL, "ModelID": MODEL_ID,
        "FileReferences": {"Icon": "", "Model": MODEL + ".model3.json", "IdleAnimation": "", "IdleAnimationWhenTrackingLost": ""},
        "ModelSaveMetadata": {"LastSavedVTubeStudioVersion": "1.35.10", "LastSavedPlatform": "Steam",
                              "LastSavedDateUTC": now.isoformat(), "LastSavedDateLocalTime": now.isoformat(),
                              "LastSavedDateUnixMillisecondTimestamp": str(int(now.timestamp() * 1000)), "TotalSaveCount": 1},
        "SavedModelPosition": {"Position": {"x": 0, "y": -1.5, "z": 0}, "Rotation": {"x": 0, "y": 0, "z": 0, "w": 1},
                               "Scale": {"x": 0.72, "y": 0.72, "z": 1}},
        "ModelPositionMovement": {"Use": True, "X": 4, "Y": 4, "Z": 0, "SmoothingX": 14, "SmoothingY": 14, "SmoothingZ": 14},
        "ItemSettings": {"OnlyMoveWhenPinned": False, "AllowNormalHotkeyTriggers": True,
                         "Multiplier_HeadAngleX": 1, "Multiplier_HeadAngleY": 1, "Multiplier_HeadAngleZ": 1,
                         "Shift_HeadAngleX": 0, "Shift_HeadAngleY": 0,
                         "Smoothing_HeadAngleX": 15, "Smoothing_HeadAngleY": 15, "Smoothing_HeadAngleZ": 15},
        "PhysicsSettings": {"Use": True, "UseLegacyPhysics": False, "Live2DPhysicsFPS": 3,
                            "PhysicsStrength": 50, "WindStrength": 10, "DraggingPhysicsStrength": 30},
        "GeneralSettings": {"ModelVolume": 90, "TimeUntilTrackingLostIdleAnimation": 0,
                            "WorkshopSharingForbidden": True, "EnableExpressionSaving": True},
        "ParameterSettings": settings, "Hotkeys": hotkeys,
    }


def main():
    baked = load(WORK / (MODEL + ".baked.json"))
    rig = load(WORK / "vts_prepared_rig.json")
    exprs = load_studio_expressions()
    display = display_info(baked["parameters"], baked["parts"], rig["groups"])
    physics = physics_config()
    vts = vts_config(display, exprs)
    refs = {
        "Moc": MODEL + ".moc3", "Textures": rig["atlases"], "Physics": MODEL + ".physics3.json",
        "DisplayInfo": MODEL + ".cdi3.json",
        "Expressions": [{"Name": name, "File": f"expressions/{name}.exp3.json"} for name in HOTKEYS],
    }
    for file in [refs["Moc"], *refs["Textures"]]:
        if not (DEST / file).is_file():
            raise FileNotFoundError(DEST / file)
    mesh_ids = {mesh["id"] for mesh in baked["meshes"]}
    hit_areas = [{"Name": "Head", "Id": "face_skin_base"}, {"Name": "Body", "Id": "shirt_torso_base"}]
    for area in hit_areas:
        if area["Id"] not in mesh_ids:
            raise ValueError(f"Hit area missing from baked model: {area}")
    drivers = ({row["OutputLive2D"] for row in vts["ParameterSettings"]}
               | {param["Id"] for exp in exprs.values() for param in exp["Parameters"]}
               | {row["Destination"]["Id"] for s in physics["PhysicsSettings"] for row in s["Output"]})
    param_ids = {p["id"] for p in baked["parameters"]}
    if drivers != param_ids:
        raise ValueError(f"Driver/baked parameter mismatch: {drivers ^ param_ids}")
    model = {"Version": 3, "FileReferences": refs, "Groups": [
        {"Target": "Parameter", "Name": "EyeBlink", "Ids": ["ParamEyeLOpen", "ParamEyeROpen"]},
        {"Target": "Parameter", "Name": "LipSync", "Ids": ["ParamMouthOpenY"]}], "HitAreas": hit_areas}
    for name, data in exprs.items():
        save(DEST / "expressions" / (name + ".exp3.json"), data)
    save(DEST / refs["Physics"], physics)
    save(DEST / refs["DisplayInfo"], display)
    save(DEST / (MODEL + ".model3.json"), model)
    active_path = DEST / (MODEL + ".vtube.json")
    # Generate the demo from source. Never read a user's live tracking profile.
    vts["FileReferences"]["Icon"] = "icon.png"
    save(active_path, vts)
    print(f"{MODEL}: {len(param_ids)} parameters, {len(physics['PhysicsSettings'])} physics chains, "
          f"{len(exprs)} expressions, {len(baked['parts'])} parts, {len(vts['ParameterSettings'])} tracking mappings")


if __name__ == "__main__":
    if sys.argv[1:] in (["--print-presets"], ["--print-bake-presets"]):
        print(json.dumps(load_studio_expressions(for_bake=sys.argv[1] == "--print-bake-presets"), allow_nan=False))
    elif sys.argv[1:]:
        raise SystemExit("Usage: python vts_pipeline/vts_bundle_exporter.py [--print-presets | --print-bake-presets]")
    else:
        main()
