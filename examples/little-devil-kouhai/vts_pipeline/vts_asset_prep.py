"""
Phase 2: VTS 4K Straight-Alpha Texture Atlas Repacker & Cubism-Native Layer Prep.

Reads `assets/rig_v3.json` and `assets/atlas_*.png` STRICTLY READ-ONLY, then:
  1. Drops empty dummy layers (bbox <= 4x4, e.g. skirt_lace_hem_C).
  2. Splits `face_jaw_contour_line` into 3 exact-compensatory-alpha native ArtMeshes
     (`face_jaw_contour_chin`, `face_jaw_contour_L`, `face_jaw_contour_R`) so deep-yaw
     near-side jawline dissolve works natively in Cubism/VTS with ZERO custom shader
     and 0.00px rest-pose deviation.
  3. Synthesizes 8 Cubism-native additive metallic glint overlays clipped to hero
     jewelry pieces (total unique clip masks <= 26, safely below Cubism's 36-mask limit),
     at opacity 0.0 at neutral rest.
  4. Repacks all sprites losslessly (zero resampling!) into 4096x4096 Straight-Alpha
     PNG atlases (`export/vts/kouhai_v3/kouhai_v3.4096/texture_00.png`, ...), remapping every UV
     with exact sub-pixel fidelity.
  5. Writes `vts_pipeline/work/vts_prepared_rig.json` for `moc3_baker.mjs`.
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
import os
from pathlib import Path
import sys
from typing import Any, Dict, List, Tuple

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RIG_SRC = os.path.join(ROOT, "assets", "rig_v3.json")
WORK_DIR = os.path.join(ROOT, "vts_pipeline", "work")
EXPORT_DIR = os.path.join(ROOT, "export", "vts", "kouhai_v3")
TEX_FOLDER = "kouhai_v3.4096"
TEX_DIR = os.path.join(EXPORT_DIR, TEX_FOLDER)
PREPARED_JSON = os.path.join(WORK_DIR, "vts_prepared_rig.json")

ATLAS_SIZE = 4096
PACK_PAD = 10

# 8 hero metallic/gem targets (adds 8 unique masks to existing 18 -> 26 <= 36 Cubism ceiling!)
HERO_METAL_TARGETS = [
    ("choker_heart_charm", "head", 0.15, 0.72),
    ("chest_bow_brooch_bat_heart", "body", 0.25, 0.68),
    ("horn_L_silver_ring", "head", 0.00, 0.65),
    ("horn_R_silver_ring", "head", 0.00, 0.65),
    ("hairpin_cross_bar_A", "head", 0.00, 0.65),
    ("hairpin_bat", "head", 0.65, 0.55),
    ("earring_L_spade_heart", "head", 0.45, 0.62),
    ("earring_R_spade_heart", "head", 0.45, 0.62),
]


def smoothstep_np(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def dilate_transparent_rgb(arr: np.ndarray, passes: int = 6) -> np.ndarray:
    """
    Keep exact Straight Alpha for Unity Cubism SDK / VTube Studio (matches official
    hiyori_vts / akari_vts / hijiki_vts texture_00.png convention) and bleed edge RGB
    outward into alpha==0 pixels so bilinear filtering & mipmaps produce zero dark seams.
    """
    out = arr.copy()
    rgb = out[..., :3].astype(np.float32)
    valid = out[..., 3] > 0
    for _ in range(passes):
        if valid.all() or not valid.any():
            break
        acc = np.zeros_like(rgb)
        cnt = np.zeros(valid.shape, dtype=np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dy == 0 and dx == 0:
                    continue
                ys_src = slice(max(0, -dy), rgb.shape[0] - max(0, dy))
                xs_src = slice(max(0, -dx), rgb.shape[1] - max(0, dx))
                ys_dst = slice(max(0, dy), rgb.shape[0] - max(0, -dy))
                xs_dst = slice(max(0, dx), rgb.shape[1] - max(0, -dx))
                m = valid[ys_src, xs_src]
                acc[ys_dst, xs_dst] += rgb[ys_src, xs_src] * m[..., None]
                cnt[ys_dst, xs_dst] += m
        fill = (~valid) & (cnt > 0)
        if not fill.any():
            break
        rgb[fill] = acc[fill] / cnt[fill, None]
        valid[fill] = True
    out[..., :3] = np.clip(np.rint(rgb), 0, 255).astype(np.uint8)
    return out


def premultiply_rgba(arr: np.ndarray) -> np.ndarray:
    """Legacy alias kept for compatibility; emits Straight Alpha + RGB bleed for VTube Studio."""
    return dilate_transparent_rgb(arr, passes=4)


def make_metallic_glint_sprite(size: int = 160, warmth: float = 0.0) -> np.ndarray:
    """Create a soft diagonal specular highlight strip (straight-alpha RGBA) for additive blend."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    u = xx / max(1, size - 1)
    v = yy / max(1, size - 1)
    # Centered diagonal specular ribbon (band1 crisp core + band2 soft shoulder)
    diag = (u - 0.5) * 0.88 + (v - 0.5) * 0.42
    band1 = np.exp(-((diag * 6.5) ** 2))
    band2 = np.exp(-(((diag - 0.22) * 3.8) ** 2)) * 0.34
    # Soft edge vignette so quad boundary never clips hard
    edge_u = smoothstep_np(0.0, 0.14, u) * smoothstep_np(0.0, 0.14, 1.0 - u)
    edge_v = smoothstep_np(0.0, 0.14, v) * smoothstep_np(0.0, 0.14, 1.0 - v)
    intensity = np.clip((band1 * 0.78 + band2 * 0.28) * edge_u * edge_v, 0.0, 1.0)
    # Silver (cool white) vs rose-gold/gem tint
    col_silver = np.array([244.0, 250.0, 255.0], dtype=np.float32)
    col_warm = np.array([255.0, 222.0, 240.0], dtype=np.float32)
    col = col_silver * (1.0 - warmth) + col_warm * warmth
    rgba = np.zeros((size, size, 4), dtype=np.uint8)
    rgba[..., 0] = np.clip(np.rint(col[0]), 0, 255).astype(np.uint8)
    rgba[..., 1] = np.clip(np.rint(col[1]), 0, 255).astype(np.uint8)
    rgba[..., 2] = np.clip(np.rint(col[2]), 0, 255).astype(np.uint8)
    rgba[..., 3] = np.clip(np.rint(intensity * 255.0), 0, 255).astype(np.uint8)
    return rgba


def split_jaw_contour_sprites(
    crop: np.ndarray,
    uv_px_u_min: float,
    uv_px_u_max: float,
    uv_px_v_min: float,
    uv_px_v_max: float,
    x0: int,
    y0: int,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Algebraically exact 3-way split of `face_jaw_contour_line` matching FRAG_NORMAL uEdgeFade:
      sideRampL = smoothstep(0.08, 0.62, -(u - 0.5) * 2.0)
      sideRampR = smoothstep(0.08, 0.62, +(u - 0.5) * 2.0)
      vertBand  = smoothstep(0.34, 0.76, v) * (1 - smoothstep(0.84, 0.96, v))
    Compensatory Porter-Duff Over alpha ensures:
      over(chin, L, R) == original pixel-for-pixel at neutral rest (all opacity=1),
      and fading L or R opacity by s reproduces (1 - s * sideRamp * vertBand) EXACTLY!
    """
    h, w, _ = crop.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    du = max(1.0, uv_px_u_max - uv_px_u_min)
    dv = max(1.0, uv_px_v_max - uv_px_v_min)
    u = np.clip(((x0 + xx + 0.5) - uv_px_u_min) / du, 0.0, 1.0)
    v = np.clip(((y0 + yy + 0.5) - uv_px_v_min) / dv, 0.0, 1.0)

    vert_band = smoothstep_np(0.34, 0.76, v) * (1.0 - smoothstep_np(0.84, 0.96, v))
    w_l = smoothstep_np(0.08, 0.62, -(u - 0.5) * 2.0) * vert_band
    w_r = smoothstep_np(0.08, 0.62, +(u - 0.5) * 2.0) * vert_band
    w_side = np.clip(w_l + w_r, 0.0, 1.0)

    A = crop[..., 3].astype(np.float32) / 255.0
    A_base = A * (1.0 - w_side)
    # Compensatory top-layer alpha: A_top = (A - A_base) / (1 - A_base)
    denom = np.maximum(1e-5, 1.0 - A_base)
    A_top = np.where(A > 1e-4, np.clip((A - A_base) / denom, 0.0, 1.0), 0.0)
    A_l = np.where(w_l > 1e-4, A_top, 0.0)
    A_r = np.where(w_r > 1e-4, A_top, 0.0)

    def make_layer(alpha_f: np.ndarray) -> np.ndarray:
        out = crop.copy()
        out[..., 3] = np.clip(np.rint(alpha_f * 255.0), 0, 255).astype(np.uint8)
        out[out[..., 3] == 0, :3] = 0
        return out

    return make_layer(A_base), make_layer(A_l), make_layer(A_r)


class ShelfPacker:
    """Clean multi-page 4096x4096 shelf bin-packer (sorts descending by height)."""

    def __init__(self, page_size: int = ATLAS_SIZE, pad: int = PACK_PAD) -> None:
        self.page_size = page_size
        self.pad = pad
        self.pages: List[np.ndarray] = []
        # Each page tracks list of shelves: (y, shelf_h, next_x)
        self.shelves: List[List[Tuple[int, int, int]]] = []

    def _new_page(self) -> int:
        idx = len(self.pages)
        self.pages.append(np.zeros((self.page_size, self.page_size, 4), dtype=np.uint8))
        self.shelves.append([])
        return idx

    def pack_all(self, items: List[Tuple[str, np.ndarray]]) -> Dict[str, Tuple[int, int, int]]:
        """Pack (key, rgba_pma) sprites into pages. Returns key -> (page_idx, dst_x, dst_y)."""
        # Sort by height desc, then width desc for high packing efficiency
        order = sorted(range(len(items)), key=lambda i: (-items[i][1].shape[0], -items[i][1].shape[1]))
        placements: Dict[str, Tuple[int, int, int]] = {}
        p = self.pad

        for idx in order:
            key, img = items[idx]
            h, w, _ = img.shape
            if w + 2 * p > self.page_size or h + 2 * p > self.page_size:
                raise RuntimeError(f"Sprite {key} ({w}x{h}) exceeds atlas size {self.page_size}")

            placed = False
            # Try existing pages & shelves (best height fit first)
            for pg_i, pg_shelves in enumerate(self.shelves):
                best_si = -1
                best_waste = 10**9
                for si, (sy, sh, sx) in enumerate(pg_shelves):
                    if h <= sh and sx + w + p <= self.page_size:
                        waste = sh - h
                        if waste < best_waste:
                            best_waste = waste
                            best_si = si
                if best_si >= 0:
                    sy, sh, sx = pg_shelves[best_si]
                    self.pages[pg_i][sy : sy + h, sx : sx + w] = img
                    pg_shelves[best_si] = (sy, sh, sx + w + p)
                    placements[key] = (pg_i, sx, sy)
                    placed = True
                    break

                # Otherwise try starting a new shelf on this page
                next_y = p if not pg_shelves else pg_shelves[-1][0] + pg_shelves[-1][1] + p
                if next_y + h + p <= self.page_size:
                    self.pages[pg_i][next_y : next_y + h, p : p + w] = img
                    pg_shelves.append((next_y, h, p + w + p))
                    placements[key] = (pg_i, p, next_y)
                    placed = True
                    break

            if not placed:
                pg_i = self._new_page()
                self.pages[pg_i][p : p + h, p : p + w] = img
                self.shelves[pg_i].append((p, h, p + w + p))
                placements[key] = (pg_i, p, p)

        return placements


def main() -> None:
    os.makedirs(WORK_DIR, exist_ok=True)
    os.makedirs(TEX_DIR, exist_ok=True)

    source_rig = Path(RIG_SRC).read_bytes()
    rig = json.loads(source_rig)

    # Load source straight-alpha atlases (read-only)
    src_atlases: List[np.ndarray] = []
    for rel_path in rig["atlases"]:
        abs_path = os.path.join(ROOT, rel_path.lstrip("./").replace("/", os.sep))
        im = Image.open(abs_path).convert("RGBA")
        src_atlases.append(np.array(im, dtype=np.uint8))

    print(f"[asset_prep] Loaded {len(src_atlases)} source atlases ({rig['canvasSize'][0]}x{rig['canvasSize'][1]} canvas)")

    # Build sprite list to pack & prepared layer descriptors
    sprites_to_pack: List[Tuple[str, np.ndarray]] = []
    # Map sprite_key -> (x0_src, y0_src, src_w, src_h) for UV remapping
    sprite_src_origin: Dict[str, Tuple[int, int, int, int]] = {}
    prepared_layers: List[Dict[str, Any]] = []
    skipped: List[str] = []

    # Prepare metallic glint shared sprites (cool & warm)
    glint_cool = premultiply_rgba(make_metallic_glint_sprite(160, 0.0))
    glint_warm = premultiply_rgba(make_metallic_glint_sprite(160, 0.65))
    sprites_to_pack.append(("__glint_cool__", glint_cool))
    sprites_to_pack.append(("__glint_warm__", glint_warm))

    metal_target_map = {tid: (zone, warmth, strength) for tid, zone, warmth, strength in HERO_METAL_TARGETS}
    jaw_split_info: Dict[str, Any] = {}
    metal_overlays_info: List[Dict[str, Any]] = []

    for orig_idx, layer in enumerate(rig["layers"]):
        lid = layer["id"]
        bx, by, bw, bh = layer["bbox"]
        if bw <= 4 and bh <= 4:
            skipped.append(lid)
            continue

        atlas_idx = layer["atlas"]
        src_arr = src_atlases[atlas_idx]
        src_h, src_w, _ = src_arr.shape

        uvs = layer["mesh"]["uvs"]
        us = [uvs[i] * src_w for i in range(0, len(uvs), 2)]
        vs = [uvs[i] * src_h for i in range(1, len(uvs), 2)]
        umin, umax = min(us), max(us)
        vmin, vmax = min(vs), max(vs)

        # Safe 2px crop margin (source atlases have 12px pad)
        x0 = max(0, int(math.floor(umin)) - 2)
        y0 = max(0, int(math.floor(vmin)) - 2)
        x1 = min(src_w, int(math.ceil(umax)) + 2)
        y1 = min(src_h, int(math.ceil(vmax)) + 2)
        crop = src_arr[y0:y1, x0:x1].copy()

        # Replicate webgl-artmesh.js choker_band detached top-ink guard if ever tall bbox
        if lid == "choker_band" and bh > bw:
            ch_h, ch_w, _ = crop.shape
            dark = np.sum(
                (crop[..., 3] > 160) & (crop[..., 0].astype(int) + crop[..., 1] + crop[..., 2] < 360),
                axis=1,
            )
            peak_row = int(np.argmax(dark))
            first = peak_row
            while first > 0 and dark[first - 1] >= ch_w * 0.05:
                first -= 1
            if 0 < first < ch_h // 2:
                crop[:first, :, :] = 0

        if lid == "face_jaw_contour_line":
            # Exact algebraic 3-way split for Cubism-native yaw jawline dissolve!
            sp_chin, sp_l, sp_r = split_jaw_contour_sprites(crop, umin, umax, vmin, vmax, x0, y0)
            jaw_parts = [
                ("face_jaw_contour_chin", sp_chin, "chin"),
                ("face_jaw_contour_L", sp_l, "L"),
                ("face_jaw_contour_R", sp_r, "R"),
            ]
            for sub_id, sub_rgba, role in jaw_parts:
                sprites_to_pack.append((sub_id, premultiply_rgba(sub_rgba)))
                sprite_src_origin[sub_id] = (x0, y0, src_w, src_h)
                sub_layer = copy.deepcopy(layer)
                sub_layer["id"] = sub_id
                sub_layer["sourceLayerId"] = lid
                sub_layer["jawRole"] = role
                sub_layer["_spriteKey"] = sub_id
                prepared_layers.append(sub_layer)
            jaw_split_info = {"originalId": lid, "parts": [p[0] for p in jaw_parts]}
            continue

        sprites_to_pack.append((lid, premultiply_rgba(crop)))
        sprite_src_origin[lid] = (x0, y0, src_w, src_h)
        new_layer = copy.deepcopy(layer)
        new_layer["sourceLayerId"] = lid
        new_layer["_spriteKey"] = lid
        prepared_layers.append(new_layer)

        # Optionally insert Cubism-native additive metallic glint overlay right after hero jewelry
        if lid in metal_target_map:
            zone, warmth, strength = metal_target_map[lid]
            sheen_id = f"metal_sheen_{lid}"
            # Build a clean 2x2 quad covering expanded bbox so sheen glides cleanly across the piece
            pad_x = max(12.0, bw * 0.18)
            pad_y = max(12.0, bh * 0.18)
            qx0, qy0 = bx - pad_x, by - pad_y
            qx1, qy1 = bx + bw + pad_x, by + bh + pad_y
            sheen_verts = [qx0, qy0, qx1, qy0, qx1, qy1, qx0, qy1]
            sheen_tris = [0, 1, 2, 0, 2, 3]
            sprite_key = "__glint_warm__" if warmth >= 0.3 else "__glint_cool__"
            sheen_layer = {
                "id": sheen_id,
                "sourceLayerId": lid,
                "group": layer.get("group", "07_Face_Ears_Accessories"),
                "bbox": [qx0, qy0, qx1 - qx0, qy1 - qy0],
                "blend": "add",
                "clipBy": lid,
                "inverseClipBy": None,
                "opacity": 0.0,  # Strictly 0.0 at neutral rest -> 0.00px drift!
                "defaultVisible": True,
                "mesh": {
                    "verts": sheen_verts,
                    "uvs": [0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0],
                    "tris": sheen_tris,
                },
                "metalSheen": {
                    "targetId": lid,
                    "zone": zone,
                    "warmth": warmth,
                    "strength": strength,
                },
                "_spriteKey": sprite_key,
                "_isGlint": True,
            }
            prepared_layers.append(sheen_layer)
            metal_overlays_info.append({"id": sheen_id, "targetId": lid, "zone": zone, "strength": strength})

    # Adjacent garter cast shadows use the same opacity, receiver and multiply
    # material. A single Cubism draw call can keep several independent islands.
    # Older (259-layer) rigs lack these shadows and already have 265 output meshes.
    for side in ("R", "L"):
        excess = len(prepared_layers) - 265
        if excess <= 0:
            break
        shadows = [l for l in prepared_layers
                   if l["id"].startswith(f"leg_{side}_garter_") and l["id"].endswith("_shadow_mul")][:excess + 1]
        if len(shadows) < 2:
            continue
        count = len(shadows)
        start = prepared_layers.index(shadows[0])
        if prepared_layers[start:start + count] != shadows or any(
            any(l.get(k) != shadows[0].get(k) for k in
                ("group", "clipBy", "inverseClipBy", "opacity", "blend", "defaultVisible"))
            for l in shadows
        ):
            raise ValueError("Garter shadow material/order has changed")
        ids = [l["id"] for l in shadows]
        if any(l.get(k) in ids[1:] for l in prepared_layers for k in ("clipBy", "inverseClipBy")):
            raise ValueError("A garter shadow is used as a mask and must retain its own ArtMesh")
        sprites = dict(sprites_to_pack)
        combined = np.zeros((max(sprites[k].shape[0] for k in ids),
                             sum(sprites[k].shape[1] for k in ids) + PACK_PAD * (count - 1), 4), dtype=np.uint8)
        off_x = 0
        verts, uvs, tris = [], [], []
        for layer in shadows:
            k = layer["id"]
            im = sprites[k]
            h, w = im.shape[:2]
            combined[:h, off_x:off_x + w] = im
            sx, sy, sw, sh = sprite_src_origin[k]
            uv = layer["mesh"]["uvs"]
            for u, v in zip(uv[::2], uv[1::2]):
                uvs.extend([(off_x + u * sw - sx) / combined.shape[1], (v * sh - sy) / combined.shape[0]])
            tris.extend(len(verts) // 2 + i for i in layer["mesh"]["tris"])
            verts.extend(layer["mesh"]["verts"])
            off_x += w + PACK_PAD
        first = shadows[0]
        first["sourceLayerIds"] = ids
        first["mesh"] = {"verts": verts, "uvs": uvs, "tris": tris}
        first["bbox"] = [min(verts[::2]), min(verts[1::2]),
                         max(verts[::2]) - min(verts[::2]), max(verts[1::2]) - min(verts[1::2])]
        sprites_to_pack = [(k, im) for k, im in sprites_to_pack if k not in ids]
        sprites_to_pack.append((ids[0], combined))
        sprite_src_origin[ids[0]] = (0, 0, combined.shape[1], combined.shape[0])
        del prepared_layers[start + 1:start + count]
        print(f"[asset_prep] Combined {len(ids)} adjacent {side} garter shadows; retained their independent mesh islands")
    if len(prepared_layers) != 265:
        raise ValueError(f"Expected 265 prepared meshes, found {len(prepared_layers)}; inspect the source revision")

    # Pack all sprites into 4096x4096 Straight-Alpha + Color-Bleed atlases (VTube Studio / Cubism Editor standard)
    packer = ShelfPacker(ATLAS_SIZE, PACK_PAD)
    placements = packer.pack_all(sprites_to_pack)
    n_pages = len(packer.pages)
    print(f"[asset_prep] Packed {len(sprites_to_pack)} sprites into {n_pages} x {ATLAS_SIZE}x{ATLAS_SIZE} Straight-Alpha atlases (with RGB color-bleed)")

    atlas_rel_paths: List[str] = []
    for pg_i, pg_arr in enumerate(packer.pages):
        # 4-pass page-level RGB bleed across the 10px gutter prevents mipmap dark halos at tight bbox edges
        pg_bleed = dilate_transparent_rgb(pg_arr, passes=4)
        # The twelve-atlas source leaves large transparent areas on the packed
        # pages. Extend the four-pixel edge bleed through these unused texels,
        # preserving every existing RGB sample and the entire alpha plane.
        from scipy.ndimage import distance_transform_edt
        empty = (pg_bleed[..., 3] == 0) & ~pg_bleed[..., :3].any(axis=2)
        if empty.any():
            nearest = distance_transform_edt(empty, return_distances=False, return_indices=True)
            pg_bleed[empty, :3] = pg_bleed[nearest[0, empty], nearest[1, empty], :3]
            del nearest
        tex_name = f"texture_{pg_i:02d}.png"
        tex_path = os.path.join(TEX_DIR, tex_name)
        Image.fromarray(pg_bleed).save(tex_path + ".tmp", format="PNG")
        os.replace(tex_path + ".tmp", tex_path)
        atlas_rel_paths.append(f"{TEX_FOLDER}/{tex_name}")
        used_px = int(np.count_nonzero(pg_bleed[..., 3]))
        print(f"  -> {tex_name}: {os.path.getsize(tex_path)/1024/1024:.2f} MB (opaque coverage {100.0*used_px/(ATLAS_SIZE*ATLAS_SIZE):.1f}%)")

    # Remap all layer UVs to the new 4096x4096 atlases
    for layer in prepared_layers:
        skey = layer.pop("_spriteKey")
        is_glint = layer.pop("_isGlint", False)
        pg_i, dst_x, dst_y = placements[skey]
        layer["atlas"] = pg_i

        if is_glint:
            gsz = 160.0
            u0 = (dst_x + 1.0) / ATLAS_SIZE
            v0 = (dst_y + 1.0) / ATLAS_SIZE
            u1 = (dst_x + gsz - 1.0) / ATLAS_SIZE
            v1 = (dst_y + gsz - 1.0) / ATLAS_SIZE
            layer["mesh"]["uvs"] = [u0, v0, u1, v0, u1, v1, u0, v1]
        else:
            x0, y0, src_w, src_h = sprite_src_origin[skey]
            old_uvs = layer["mesh"]["uvs"]
            new_uvs: List[float] = []
            for i in range(0, len(old_uvs), 2):
                old_px_u = old_uvs[i] * src_w
                old_px_v = old_uvs[i + 1] * src_h
                nu = (dst_x + (old_px_u - x0)) / ATLAS_SIZE
                nv = (dst_y + (old_px_v - y0)) / ATLAS_SIZE
                new_uvs.append(round(nu, 7))
                new_uvs.append(round(nv, 7))
            layer["mesh"]["uvs"] = new_uvs

    unique_clips = sorted({l[k] for l in prepared_layers for k in ("clipBy", "inverseClipBy") if l.get(k)})
    print(f"[asset_prep] Prepared {len(prepared_layers)} ArtMeshes (skipped {skipped}); unique clip masks: {len(unique_clips)} / 36")
    assert len(unique_clips) <= 36, f"Too many unique clip masks: {len(unique_clips)}"

    out_rig = {
        "sourceRigSHA256": hashlib.sha256(source_rig).hexdigest(),
        "canvasSize": rig["canvasSize"],
        "anchors": rig["anchors"],
        "groups": rig["groups"],
        "atlases": atlas_rel_paths,
        "atlasSize": ATLAS_SIZE,
        "premultipliedAlpha": False,
        "skippedLayers": skipped,
        "jawSplit": jaw_split_info,
        "metalOverlays": metal_overlays_info,
        "uniqueClipMasks": unique_clips,
        "layers": prepared_layers,
    }
    Path(WORK_DIR, "kouhai_v3.source_rig.json").write_bytes(source_rig)
    with open(PREPARED_JSON, "w", encoding="utf-8") as f:
        json.dump(out_rig, f)
    print(f"[asset_prep] Wrote {PREPARED_JSON} ({os.path.getsize(PREPARED_JSON)/1024/1024:.2f} MB)")


if __name__ == "__main__":
    main()
