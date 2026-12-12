"""
Reusable JSON + Float32 binary pool -> Cubism 5.0 (.moc3) compiler bridge.

Reads a baked model specification (`<prefix>.baked.json` + `<prefix>.pos.bin`) produced
by either `bake_simple_demo.mjs` or `moc3_baker.mjs`, builds the exact Cubism 5.0
binary via `Moc3Builder`, writes `<out.moc3>`, and immediately verifies it with
`vts_pipeline/work/purism_harness.exe verify`.
"""

from __future__ import annotations

import array
import json
import os
import subprocess
import sys
from typing import List

from moc3_writer import (
    ArtMeshKeyform,
    BlendShapeConstraint,
    CSM_PARAM_TYPE_BLENDSHAPE,
    CSM_PARAM_TYPE_NORMAL,
    Moc3ArtMesh,
    Moc3Builder,
    Moc3RotationDeformer,
    RotationKeyform,
)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HARNESS = os.path.join(ROOT, "vts_pipeline", "work", "purism_harness.exe")

def constraints(obj: dict) -> dict:
    return {
        i: [BlendShapeConstraint(c["paramId"], c["keys"], c["weights"]) for c in bs["constraints"]]
        for i, bs in enumerate(obj.get("blendshapes", []))
        if bs.get("constraints")
    }

def compile_baked(baked_json_path: str, pos_bin_path: str, out_moc3_path: str) -> dict:
    with open(baked_json_path, "r", encoding="utf-8") as f:
        spec = json.load(f)

    pos_arr = array.array("f")
    with open(pos_bin_path, "rb") as f:
        pos_arr.frombytes(f.read())

    cv = spec["canvas"]
    b = Moc3Builder(
        canvas_width=cv["width"],
        canvas_height=cv["height"],
        origin_x=cv["originX"],
        origin_y=cv["originY"],
        pix_per_unit=cv["ppu"],
        y_reversed=bool(cv.get("yReversed", False)),
    )

    for p in spec["parameters"]:
        b.add_parameter(
            param_id=p["id"],
            min_val=p["min"],
            max_val=p["max"],
            default_val=p["default"],
            param_type=CSM_PARAM_TYPE_BLENDSHAPE if p.get("type") == "blendshape" else CSM_PARAM_TYPE_NORMAL,
            keys=p.get("keys"),
            repeat=p.get("repeat", 0),
            decimal_places=p.get("decimalPlaces", 4),
        )

    for pt in spec["parts"]:
        b.add_part(
            part_id=pt["id"],
            parent_part_id=pt.get("parent"),
            visible=pt.get("visible", 1),
            enable=pt.get("enable", 1),
            draw_order=pt.get("drawOrder", 500.0),
        )

    for r in spec.get("rotations", []):
        kfs = [
            RotationKeyform(
                origin_x=kf["ox"],
                origin_y=kf["oy"],
                angle=kf.get("angle", 0.0),
                scale=kf.get("scale", 1.0),
                opacity=kf.get("opacity", 1.0),
            )
            for kf in r["keyforms"]
        ]
        bs_list = []
        for bs in r.get("blendshapes", []):
            deltas = [
                RotationKeyform(
                    origin_x=d.get("ox", 0.0),
                    origin_y=d.get("oy", 0.0),
                    angle=d.get("angle", 0.0),
                    scale=d.get("scale", 0.0),
                    opacity=d.get("opacity", 0.0),
                )
                for d in bs["deltas"]
            ]
            bs_list.append((bs["paramId"], bs["keys"], bs["baseKeyIdx"], deltas))
        b.add_rotation_deformer(
            Moc3RotationDeformer(
                id=r["id"],
                parent_part_id=r.get("parentPart"),
                parent_deformer_id=r.get("parentDeformer"),
                base_angle=r.get("baseAngle", 0.0),
                normal_axes=[(ax["paramId"], ax["keys"]) for ax in r.get("normalAxes", [])],
                keyforms=kfs,
                blendshapes=bs_list,
                blendshape_constraints=constraints(r),
            )
        )

    for m in spec["meshes"]:
        vcount = len(m["uvs"]) // 2
        plen = vcount * 2
        kfs: List[ArtMeshKeyform] = []
        for kf in m["keyforms"]:
            po = kf["posOff"]
            kfs.append(
                ArtMeshKeyform(
                    positions=pos_arr[po : po + plen].tolist(),
                    opacity=kf.get("opacity", 1.0),
                    draw_order=kf.get("drawOrder", 500.0),
                )
            )
        bs_list = []
        for bs in m.get("blendshapes", []):
            deltas: List[ArtMeshKeyform] = []
            for d in bs["deltas"]:
                po = d["posOff"]
                deltas.append(
                    ArtMeshKeyform(
                        positions=pos_arr[po : po + plen].tolist(),
                        opacity=d.get("opacity", 0.0),
                        draw_order=d.get("drawOrder", 0.0),
                    )
                )
            bs_list.append((bs["paramId"], bs["keys"], bs["baseKeyIdx"], deltas))

        b.add_art_mesh(
            Moc3ArtMesh(
                id=m["id"],
                texture_no=m["textureNo"],
                uvs=m["uvs"],
                indices=m["indices"],
                parent_part_id=m.get("parentPart"),
                parent_deformer_id=m.get("parentDeformer"),
                blend_mode=m.get("blendMode", "normal"),
                double_sided=m.get("doubleSided", True),
                inverted_mask=m.get("invertedMask", False),
                mask_mesh_ids=m.get("masks", []),
                normal_axes=[(ax["paramId"], ax["keys"]) for ax in m.get("normalAxes", [])],
                keyforms=kfs,
                blendshapes=bs_list,
                blendshape_constraints=constraints(m),
            )
        )

    moc_bytes = b.build()
    os.makedirs(os.path.dirname(os.path.abspath(out_moc3_path)), exist_ok=True)
    with open(out_moc3_path, "wb") as f:
        f.write(moc_bytes)

    size_mb = len(moc_bytes) / (1024 * 1024)
    print(f"[compile_moc3] Wrote {out_moc3_path} ({size_mb:.2f} MB, {len(b.meshes)} meshes, {len(b.parameters)} params)")

    if os.path.isfile(HARNESS):
        res = subprocess.run([HARNESS, "verify", os.path.relpath(out_moc3_path, ROOT)], cwd=ROOT, capture_output=True, text=True, check=False)
        if res.returncode != 0:
            raise RuntimeError(f"PurismCore verify FAILED:\nstdout: {res.stdout}\nstderr: {res.stderr}")
        vinfo = json.loads(res.stdout)
        print(
            f"[compile_moc3] PurismCore ABI v5 VERIFIED: valid={vinfo['valid']}, "
            f"mocVer={vinfo['mocVersion']}, params={vinfo['parameters']}, parts={vinfo['parts']}, "
            f"drawables={vinfo['drawables']}, verts={vinfo['totalVerts']}, tris={vinfo['totalIndices']//3}, "
            f"nanVerts={vinfo['nanVerts']}"
        )
        assert vinfo["valid"] and vinfo["nanVerts"] == 0
        return vinfo
    raise FileNotFoundError("Build the verification CLI with python vts_pipeline/purism/build.py")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        print("Usage: compile_moc3_from_baked.py <baked.json> <pos.bin> <out.moc3>")
        sys.exit(2)
    compile_baked(sys.argv[1], sys.argv[2], sys.argv[3])
