"""Build the Cubism runtime descriptors and both VTube Studio presets."""
import argparse
import subprocess
from typing import Any, Dict, List
import json
import math
import re
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path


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
}


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, document):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(document, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


HEAD = [("AngleX", "X", 55), ("AngleZ", "Angle", 45)]
VERT = [("AngleY", "X", 70), ("BodyLeanZ", "Angle", 30)]
BODY = [("BodyAngleX", "X", 55), ("BodyAngleZ", "Angle", 45)]
ZONES = [
    ("BangsX", HEAD, 125, 5.5, 2, 1, 3.4, 2.3),
    ("BangsY", VERT, 125, 5.5, 2, 1, 3.0, 2.0),
    ("HimeL", HEAD, 76, 4.4, 2, 2, 4.8, 3.6),
    ("HimeR", HEAD, 74, 4.3, 2, 2, 4.8, 3.6),
    ("BraidL", HEAD, 84, 4.2, 2, 2, 4.6, 3.4),
    ("BraidR", HEAD, 82, 4.1, 2, 2, 4.6, 3.4),
    ("TwinTailL1", HEAD, 54, 3.4, 3, 1, 6.6, 2.1),
    ("TwinTailL2", HEAD, 54, 3.4, 3, 3, 6.6, 4.0),
    ("TwinTailR1", HEAD, 52, 3.4, 3, 1, 6.6, 2.1),
    ("TwinTailR2", HEAD, 52, 3.4, 3, 3, 6.6, 4.0),
    ("Ahoge", [("AngleZ", "Angle", 55), ("AngleY", "X", 30), ("BodyLeanZ", "X", 15)],
     168, 3.6, 2, 1, 2.4, 2.1),
    ("HairRibbon", HEAD, 91, 4.4, 2, 2, 4.0, 3.3),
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


def physics_config(params, manifest, web=False):
    zones = ZONES
    labels = dict(GROUPS["Physics"][1])
    if web:
        # Studio's lag inputs respond to head travel. Avoid routing the locked
        # bodyLeanZ of a head-only model into the vertical simulation.
        zones = [
            ("BangsX", [("AngleX", "X", 100)], 125, 5.5, 2, 1, 3.4, 2.3),
            ("BangsY", [("AngleY", "X", 100)], 125, 5.5, 2, 1, 3.0, 2.0),
        ]
        labels.update(PhysBangsX="Secondary motion X / 惯性横摆", PhysBangsY="Secondary motion Y / 惯性起伏")
    if "physicsZones" in manifest:
        zones = []
        for row in manifest["physicsZones"]:
            name = row["name"]
            inputs = [(i["param"].removeprefix("Param"), i.get("type", "X"), i.get("weight", 100))
                      if isinstance(i, dict) else i for i in row["inputs"]]
            zones.append((name, inputs, *(row[k] for k in ("springK", "damping", "links", "outputLink", "radius", "gain"))))
            labels["Phys" + name] = row.get("label", name)

    settings = []
    dictionary = []
    for name, sources, spring_k, damping, links, output_link, radius, gain in zones:
        if "ParamPhys" + name not in params:
            continue
        if output_link < 1 or output_link > links or any("Param" + key not in params for key, _, _ in sources):
            raise ValueError(f"Invalid physics input or output link in {name}")
        vertices = [{"Position": {"X": 0, "Y": 0}, "Mobility": 1, "Delay": 1, "Acceleration": 1, "Radius": 0}]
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
        normal = lambda maximum: {"Minimum": -maximum, "Default": 0, "Maximum": maximum}
        settings.append({
            "Id": "Physics" + name,
            "Input": [{"Source": {"Target": "Parameter", "Id": "Param" + key}, "Weight": weight,
                       "Type": kind, "Reflect": False} for key, kind, weight in sources],
            "Output": [{"Destination": {"Target": "Parameter", "Id": "ParamPhys" + name},
                        "VertexIndex": output_link, "Scale": gain, "Weight": 100, "Type": "Angle", "Reflect": False}],
            "Vertices": vertices, "Normalization": {"Position": normal(5), "Angle": normal(15)},
        })
        dictionary.append({"Id": "Physics" + name, "Name": labels.get("Phys" + name, name)})
    return {"Version": 3, "Meta": {
        "Fps": 60, "PhysicsSettingCount": len(settings), "TotalInputCount": sum(len(s["Input"]) for s in settings),
        "TotalOutputCount": sum(len(s["Output"]) for s in settings), "VertexCount": sum(len(s["Vertices"]) for s in settings),
        "EffectiveForces": {"Gravity": {"X": 0, "Y": -1}, "Wind": {"X": 0, "Y": 0}},
        "PhysicsDictionary": dictionary,
    }, "PhysicsSettings": settings}


def display_info(parameters, parts, groups):
    labels = {"Param" + key: {"Id": "Param" + key, "GroupId": "Group" + group, "Name": label}
              for group, (_, rows) in GROUPS.items() for key, label in rows.items()}
    for p in parameters:
        labels.setdefault(p["id"], {"Id": p["id"], "GroupId": "", "Name": p.get("label", p["id"])})
    part_names = {"Part_" + g["id"]: g["id"].replace("_", " ") + " / " + g.get("label", g["id"]) for g in groups}
    part_names.update(Part_Root="Model root / 模型根节点", Part_HeadAccessories="Head accessories / 可拆头饰",
                      Part_BodyAccessories="Body accessories / 可拆身体饰品")
    return {"Version": 3, "Parameters": [labels[p["id"]] for p in parameters],
            "ParameterGroups": [{"Id": "Group" + key, "GroupId": "", "Name": label} for key, (label, _) in GROUPS.items()],
            "Parts": [{"Id": part["id"], "Name": part_names[part["id"]]} for part in parts]}


# Unlisted Live2D parameters are driven by expressions or by the 18 physics
# outputs. Writing tracker mappings for physics outputs fights the physics solver.
def _param(
    name: str,
    inp: str,
    in_lo: float,
    in_hi: float,
    out_lo: float,
    out_hi: float,
    out_param: str,
    smoothing: int = 12,
    blink: bool = False,
    breath: bool = False,
) -> Dict[str, Any]:
    return {
        "Folder": "",
        "Name": name,
        "Input": inp,
        "InputRangeLower": in_lo,
        "InputRangeUpper": in_hi,
        "OutputRangeLower": out_lo,
        "OutputRangeUpper": out_hi,
        "ClampInput": True,
        "ClampOutput": True,
        "UseBlinking": blink,
        "UseBreathing": breath,
        "OutputLive2D": out_param,
        "Smoothing": smoothing,
        "Minimized": False,
    }


def build_mouse_params() -> List[Dict[str, Any]]:
    return [
        _param("Head yaw / 头部左右 (鼠标)", "MousePositionX", -1.0, 1.0, -40.0, 40.0, "ParamAngleX", smoothing=6),
        _param("Head pitch / 头部俯仰 (鼠标)", "MousePositionY", -1.0, 1.0, -34.0, 34.0, "ParamAngleY", smoothing=6),
        _param("Head counter-roll / 头部弧线侧倾", "MousePositionX", -1.0, 1.0, 18.0, -18.0, "ParamAngleZ", smoothing=8),
        _param("Body yaw / 身体左右联动", "MousePositionX", -1.0, 1.0, -24.0, 24.0, "ParamBodyAngleX", smoothing=10),
        _param("Body pitch / 身体俯仰联动", "MousePositionY", -1.0, 1.0, -16.0, 16.0, "ParamBodyAngleY", smoothing=10),
        _param("Body counter-roll / 身体弧线侧倾", "MousePositionX", -1.0, 1.0, 16.0, -16.0, "ParamBodyAngleZ", smoothing=11),
        # Gaze & brow micro-synergy
        _param("Horizontal gaze / 水平追视", "MousePositionX", -1.0, 1.0, -0.95, 0.95, "ParamEyeBallX", smoothing=4),
        _param("Vertical gaze / 垂直追视", "MousePositionY", -1.0, 1.0, -0.85, 0.85, "ParamEyeBallY", smoothing=4),
        _param("Left brow follow / 左眉微联动", "MousePositionY", -1.0, 1.0, -0.22, 0.28, "ParamBrowLY", smoothing=8),
        _param("Right brow follow / 右眉微联动", "MousePositionY", -1.0, 1.0, -0.22, 0.28, "ParamBrowRY", smoothing=8),
        # Auto-blink & breathing (natural life without camera, still responds to expressions/API)
        _param("Left eye blink / 左眼自动眨眼", "EyeOpenLeft", 0.0, 1.0, 0.0, 1.0, "ParamEyeLOpen", smoothing=7, blink=True),
        _param("Right eye blink / 右眼自动眨眼", "EyeOpenRight", 0.0, 1.0, 0.0, 1.0, "ParamEyeROpen", smoothing=7, blink=True),
        _param("Left eye smile / 左侧笑眼", "MouthSmile", 0.5, 1.0, 0.0, 0.8, "ParamEyeLSmile", smoothing=12),
        _param("Right eye smile / 右侧笑眼", "MouthSmile", 0.5, 1.0, 0.0, 0.8, "ParamEyeRSmile", smoothing=12),
        _param("Mouth opening / 张嘴", "MouthOpen", 0.0, 1.0, 0.0, 1.0, "ParamMouthOpenY", smoothing=6),
        _param("Vowel shape / 元音口型", "MouthSmile", 0.0, 1.0, -0.5, 1.0, "ParamMouthForm", smoothing=10),
        _param("Mouth expression / 嘴角情绪", "MouthSmile", 0.0, 1.0, -0.5, 0.5, "ParamMouthMood", smoothing=12),
        _param("Puffed cheeks / 鼓腮", "CheekPuff", 0.0, 1.0, 0.0, 1.0, "ParamCheekPuff", smoothing=8),
        _param("Tongue extension / 吐舌", "TongueOut", 0.0, 1.0, 0.0, 1.0, "ParamTongueOut", smoothing=7),
        _param("Breathing / 自然呼吸", "", 0.0, 1.0, 0.0, 1.0, "ParamBreath", smoothing=0, breath=True),
    ]


def build_face_params() -> List[Dict[str, Any]]:
    """Upgraded Webcam / Android / iPhone face-tracking preset with coupled body ranges."""
    return [
        _param("Head yaw / 头部左右", "FaceAngleX", -30.0, 30.0, -40.0, 40.0, "ParamAngleX", smoothing=12),
        _param("Head pitch / 头部俯仰", "FaceAngleY", -25.0, 25.0, -34.0, 34.0, "ParamAngleY", smoothing=12),
        _param("Head roll / 头部侧倾", "FaceAngleZ", -30.0, 30.0, -30.0, 30.0, "ParamAngleZ", smoothing=12),
        _param("Body yaw / 身体左右", "FaceAngleX", -30.0, 30.0, -24.0, 24.0, "ParamBodyAngleX", smoothing=20),
        _param("Body pitch / 身体俯仰", "FaceAngleY", -25.0, 25.0, -16.0, 16.0, "ParamBodyAngleY", smoothing=20),
        _param("Body roll / 身体侧倾", "FaceAngleZ", -30.0, 30.0, -18.0, 18.0, "ParamBodyAngleZ", smoothing=22),
        # NOTE: In VTS, leaning CLOSER decreases FacePositionZ (negative = closer to camera!),
        # so map [+10, -10] -> [-1, +1] (inverted!) and disable ModelPositionMovement.Z conflict.
        _param("Lean toward camera / 前倾贴近", "FacePositionZ", 10.0, -10.0, -0.8, 1.0, "ParamBodyLeanZ", smoothing=16),
        _param("Left eye open / 左眼开合", "EyeOpenLeft", 0.0, 1.0, 0.0, 1.0, "ParamEyeLOpen", smoothing=7, blink=True),
        _param("Right eye open / 右眼开合", "EyeOpenRight", 0.0, 1.0, 0.0, 1.0, "ParamEyeROpen", smoothing=7, blink=True),
        _param("Left eye smile / 左侧笑眼", "MouthSmile", 0.5, 1.0, 0.0, 0.8, "ParamEyeLSmile", smoothing=12),
        _param("Right eye smile / 右侧笑眼", "MouthSmile", 0.5, 1.0, 0.0, 0.8, "ParamEyeRSmile", smoothing=12),
        _param("Horizontal gaze / 水平视线", "EyeRightX", -1.0, 1.0, -1.0, 1.0, "ParamEyeBallX", smoothing=7),
        _param("Vertical gaze / 垂直视线", "EyeRightY", -1.0, 1.0, -1.0, 1.0, "ParamEyeBallY", smoothing=7),
        _param("Left brow height / 左眉高度", "BrowLeftY", 0.0, 1.0, -1.0, 1.0, "ParamBrowLY", smoothing=12),
        _param("Right brow height / 右眉高度", "BrowRightY", 0.0, 1.0, -1.0, 1.0, "ParamBrowRY", smoothing=12),
        _param("Brow angle / 眉梢角度", "Brows", 0.0, 1.0, -0.5, 0.5, "ParamBrowAngle", smoothing=14),
        _param("Mouth opening / 张嘴", "MouthOpen", 0.0, 1.0, 0.0, 1.0, "ParamMouthOpenY", smoothing=6),
        _param("Vowel shape / 元音口型", "MouthSmile", 0.0, 1.0, -0.5, 1.0, "ParamMouthForm", smoothing=10),
        _param("Mouth expression / 嘴角情绪", "MouthSmile", 0.0, 1.0, -0.5, 0.5, "ParamMouthMood", smoothing=12),
        _param("Mouth lateral shift / 歪嘴", "MouthX", -1.0, 1.0, -1.0, 1.0, "ParamMouthX", smoothing=8),
        _param("Puffed cheeks / 鼓腮", "CheekPuff", 0.0, 1.0, 0.0, 1.0, "ParamCheekPuff", smoothing=8),
        _param("Tongue extension / 吐舌", "TongueOut", 0.0, 1.0, 0.0, 1.0, "ParamTongueOut", smoothing=7),
        _param("Lip shrug / 耸唇", "MouthShrug", 0.0, 1.0, 0.0, 1.0, "ParamMouthShrug", smoothing=8),
        _param("Breathing / 呼吸", "", 0.0, 1.0, 0.0, 1.0, "ParamBreath", smoothing=0, breath=True),
    ]



def vts_config(model, model_id, manifest, baked, expressions, mode):
    display = manifest.get("displayName", model)
    options = manifest.get("vtsConfig", {})
    params = {p["id"]: p for p in baked["parameters"]}
    settings = build_face_params() if mode == "face" else build_mouse_params()
    settings = [s for s in settings if s["OutputLive2D"] in params]
    if baked.get("webStudio"):
        settings = [s for s in settings if params[s["OutputLive2D"]]["min"] < params[s["OutputLive2D"]]["max"]]
        for row in settings:
            if row["OutputLive2D"] == "ParamBreath":
                row["OutputRangeLower"] = -1
            if row["OutputLive2D"] == "ParamMouthForm":
                row["Name"] = "Smile / 微笑"
    nominal = dict(AngleX=42, AngleY=38, AngleZ=38, BodyAngleX=28, BodyAngleY=22, BodyAngleZ=24)
    for row in settings:
        pid = row["OutputLive2D"]
        p = params[pid]
        for key in ("OutputRangeLower", "OutputRangeUpper"):
            value = row[key]
            if pid[5:] in nominal:
                value *= (p["max"] if value >= 0 else -p["min"]) / nominal[pid[5:]]
            row[key] = max(p["min"], min(p["max"], value))
        row.update(options.get("trackingOverrides", {}).get(pid, {}))
        if row["OutputLive2D"] != pid:
            raise ValueError(f"Tracking override changes parameter ID for {pid}")
        for key in ("OutputRangeLower", "OutputRangeUpper"):
            row[key] = min(p["max"], max(p["min"], row[key]))
    bindings = manifest.get("expressions", {}).get("hotkeys", {})
    hotkeys = []
    for name in expressions:
        title, key = HOTKEYS.get(name, (name, ""))
        override = bindings.get(name, key)
        key = override.get("key", key) if isinstance(override, dict) else override
        if isinstance(override, dict):
            title = override.get("name", title)
        hotkeys.append({
            "HotkeyID": uuid.uuid5(uuid.UUID(hex=model_id), name).hex,
            "Name": title, "Action": "ToggleExpression", "File": name + ".exp3.json",
            "Triggers": {"Trigger1": key, "Trigger2": "", "Trigger3": "", "ScreenButton": -1},
            "IsGlobal": False, "IsActive": True, "Minimized": False, "StopsOnLastFrame": False,
            "DeactivateAfterKeyUp": False, "OnlyLoadOneRandomItem": False, "DeactivateAfterSeconds": False,
            "DeactivateAfterSecondsAmount": 10, "FadeSecondsAmount": expressions[name]["FadeInTime"],
            "OnScreenHotkeyColor": {"r": 1, "g": 1, "b": 1, "a": 1},
        })
    cv = baked["canvas"]
    scale = max(.45, min(1.15, 1.44 * cv["ppu"] / cv["height"]))
    y = -1.5 if cv["height"] >= 1.4 * cv["width"] else 0
    now = datetime.now(timezone.utc)
    return {
        "Version": 1, "Name": display, "ModelID": model_id,
        "FileReferences": {"Icon": "", "Model": model + ".model3.json", "IdleAnimation": "", "IdleAnimationWhenTrackingLost": ""},
        "ModelSaveMetadata": {"LastSavedVTubeStudioVersion": "1.35.10", "LastSavedPlatform": "Steam",
                              "LastSavedDateUTC": now.isoformat(), "LastSavedDateLocalTime": now.astimezone().isoformat(),
                              "LastSavedDateUnixMillisecondTimestamp": str(int(now.timestamp() * 1000)), "TotalSaveCount": 1},
        "SavedModelPosition": {"Position": {"x": 0, "y": y, "z": 0}, "Rotation": {"x": 0, "y": 0, "z": 0, "w": 1},
                               "Scale": {"x": scale, "y": scale, "z": 1}},
        "ModelPositionMovement": {"Use": mode == "face", "X": 4 if mode == "face" else 0, "Y": 4 if mode == "face" else 0, "Z": 0, "SmoothingX": 14, "SmoothingY": 14, "SmoothingZ": 14},
        "ItemSettings": {"OnlyMoveWhenPinned": False, "AllowNormalHotkeyTriggers": True,
                         "Multiplier_HeadAngleX": 1, "Multiplier_HeadAngleY": 1, "Multiplier_HeadAngleZ": 1,
                         "Shift_HeadAngleX": 0, "Shift_HeadAngleY": 0,
                         "Smoothing_HeadAngleX": 15, "Smoothing_HeadAngleY": 15, "Smoothing_HeadAngleZ": 15},
        "PhysicsSettings": {"Use": True, "UseLegacyPhysics": False, "Live2DPhysicsFPS": 3,
                            "PhysicsStrength": 50, "WindStrength": 10, "DraggingPhysicsStrength": 30},
        "GeneralSettings": {"ModelVolume": 90, "TimeUntilTrackingLostIdleAnimation": 0,
                            "WorkshopSharingForbidden": options.get("workshopSharingForbidden", True), "EnableExpressionSaving": True},
        "ParameterSettings": settings, "Hotkeys": hotkeys,
    }


def main():
    from runtime_files import portable_name
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("project", "model", "work", "export"):
        parser.add_argument("--" + key, required=True)
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--default-mode", choices=("face", "mouse"))
    parser.add_argument("--print-presets", action="store_true")
    args = parser.parse_args()
    model = portable_name(args.model)
    work, export = Path(args.work), Path(args.export)
    dest = export / model
    mf = args.manifest or Path(args.project) / "vts_manifest.json"
    manifest = load(mf) if mf.exists() else {}
    mode = args.default_mode or manifest.get("defaultMode", "face")
    model_id = manifest.get("modelId") or uuid.uuid5(uuid.NAMESPACE_DNS, f"img2live2d.vts.{model}").hex
    if not re.fullmatch("[a-fA-F0-9]{32}", model_id):
        raise ValueError("modelId must contain 32 hex digits")
    baked = load(work / (model + ".baked.json"))
    rig = load(work / "vts_prepared_rig.json")
    exprs = json.loads(subprocess.check_output(["node", Path(__file__).with_name("expressions.mjs"),
        "--project", args.project, "--model", model, "--work", work, *(["--manifest", mf.resolve()] if mf.exists() else [])]))
    if args.print_presets:
        print(json.dumps(exprs))
        return
    ids = {p["id"] for p in baked["parameters"]}
    physics = physics_config(ids, manifest, baked.get("webStudio", False))
    display = display_info(baked["parameters"], baked["parts"], rig["groups"])
    refs = {"Moc": model + ".moc3", "Textures": rig["atlases"], "DisplayInfo": model + ".cdi3.json",
            "Expressions": [{"Name": n, "File": f"expressions/{n}.exp3.json"} for n in exprs]}
    if physics["PhysicsSettings"]:
        refs["Physics"] = model + ".physics3.json"
        save(dest / refs["Physics"], physics)
    (dest / "expressions").mkdir(parents=True, exist_ok=True)
    for name, exp in exprs.items():
        save(dest / "expressions" / (portable_name(name) + ".exp3.json"), exp)
    meshes = {m["id"] for m in baked["meshes"]}
    hits = manifest.get("hitAreas")
    if hits is None:
        hits = []
        for name, default, pattern in [("Head", "face_skin_base", "head|face"), ("Body", "shirt_torso_base", "body|torso")]:
            selected = default if default in meshes else next((l["id"] for l in rig["layers"]
                if re.search(pattern, l.get("group", ""), re.I)), None)
            if selected:
                hits.append({"name": name, "layerId": selected})
    groups = [{"Target": "Parameter", "Name": name, "Ids": [p for p in keys if p in ids]}
              for name, keys in (("EyeBlink", ["ParamEyeLOpen", "ParamEyeROpen"]), ("LipSync", ["ParamMouthOpenY"]))]
    save(dest / (model + ".model3.json"), {"Version": 3, "FileReferences": refs, "Groups": [g for g in groups if g["Ids"]],
         "HitAreas": [{"Name": a["name"], "Id": a["layerId"]} for a in hits if a["layerId"] in meshes]})
    save(dest / refs["DisplayInfo"], display)
    for tracking in ("mouse", "face"):
        preset = vts_config(model, model_id, manifest, baked, exprs, tracking)
        for section, values in manifest.get("vtsConfig", {}).get("savedPosition", {}).items():
            preset["SavedModelPosition"][section].update(values)
        if (dest / "icon.png").exists():
            preset["FileReferences"]["Icon"] = "icon.png"
        save(export / "_presets" / f"{model}.{tracking}.vtube.json", preset)
        if tracking == mode:
            save(dest / (model + ".vtube.json"), preset)


if __name__ == "__main__":
    main()
