"""Describe the raw layer crops in master coordinates for static pixel inspection."""
import argparse
import json
from pathlib import Path

from PIL import Image


def write_static_rig(layers_dir, assets_rig):
    # Raw crops use full-resolution pixels. The live rig has packed, rescaled UVs.
    # Give each crop its own quad so even off-mesh residue can be examined.
    source = json.loads(assets_rig.read_bytes())
    entries = json.loads((layers_dir / "index.json").read_bytes())
    if [row["id"] for row in entries] != [row["id"] for row in source["layers"]]:
        raise ValueError("Crop IDs differ from the source rig")
    static = {"canvasSize": source["canvasSize"], "groups": source["groups"],
              "atlases": [], "layers": []}
    for i, (crop, layer) in enumerate(zip(entries, source["layers"])):
        if crop["bbox"] != layer["bbox"]:
            raise ValueError(f"Crop position mismatch at {crop['id']}")
        x, y, w, h = crop["bbox"]
        name = crop["id"] + ".png"
        with Image.open(layers_dir / name) as image:
            if image.mode != "RGBA" or image.size != (w, h):
                raise ValueError(f"Unexpected dimensions or mode in {name}")
        static["atlases"].append(name)
        static["layers"].append({
            **crop, "atlas": i, "opacity": layer["opacity"],
            "mesh": {
                "verts": [x, y, x+w, y, x+w, y+h, x, y+h],
                "uvs": [0, 0, 1, 0, 1, 1, 0, 1],
                "tris": [0, 1, 2, 0, 2, 3],
            }
        })
    with (layers_dir / "rig.json").open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(static, stream, ensure_ascii=False, separators=(",", ":"))
        stream.write("\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--layers", required=True, type=Path, help="Crop directory containing index.json")
    parser.add_argument("--rig", required=True, type=Path, help="Original rig defining groups and canvas size")
    args = parser.parse_args()
    write_static_rig(args.layers, args.rig)
