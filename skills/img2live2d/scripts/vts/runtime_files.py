"""Portable names and the exact Cubism/VTS runtime file set."""
from pathlib import Path, PurePosixPath
import json
import re

def portable_name(value):
    if not value or re.search(r'[<>:"/\\|?*\x00-\x1f]|[ .]$|^\.', value) or re.match(
            r"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)", value, re.I):
        raise ValueError(f"Invalid portable filename {value!r}")
    return value


def runtime_files(folder, model):
    doc = json.loads((folder / (model + ".model3.json")).read_bytes())
    refs = doc["FileReferences"]
    names = [model + ext for ext in (".model3.json", ".vtube.json")] + ["icon.png"]
    for key, suffix in (("Moc", ".moc3"), ("DisplayInfo", ".cdi3.json"), ("Physics", ".physics3.json")):
        if key == "Physics" and key not in refs:
            continue
        if refs[key] != model + suffix:
            raise ValueError(f"Unexpected {key} reference")
        names.append(refs[key])
    for tex in refs["Textures"]:
        if not re.fullmatch(re.escape(model) + r"\.(2048|4096)/texture_\d+\.png", tex):
            raise ValueError(f"Invalid texture reference {tex}")
        names.append(tex)
    for expr in refs["Expressions"]:
        name = portable_name(expr["Name"])
        if expr["File"] != f"expressions/{name}.exp3.json":
            raise ValueError(f"Invalid expression reference {expr}")
        names.append(expr["File"])
    for name in names:
        target = folder / PurePosixPath(name)
        if not target.resolve().is_relative_to(folder.resolve()) or not target.is_file():
            raise ValueError(f"Missing runtime file {name}")
    if len(names) != len(set(names)):
        raise ValueError("Duplicate runtime references")
    return names
