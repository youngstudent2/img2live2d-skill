"""Repack a Studio rig into straight-alpha Cubism texture pages."""
from __future__ import annotations

import copy
import hashlib
import json
import math
import os
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np
from PIL import Image
from runtime_files import portable_name

PACK_PAD = 10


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


def prepare_sprite(arr: np.ndarray) -> np.ndarray:
    return dilate_transparent_rgb(arr, passes=6)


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

    def __init__(self, page_size: int = 4096, pad: int = PACK_PAD) -> None:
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
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("project", "rig", "model", "work", "export"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--atlas-size", type=int, choices=(2048, 4096))
    args = parser.parse_args()
    portable_name(args.model)
    ROOT = Path(args.project).resolve()
    manifest_file = args.manifest or ROOT / "vts_manifest.json"
    manifest = json.loads(manifest_file.read_text(encoding="utf-8-sig")) if manifest_file.exists() else {}
    ATLAS_SIZE = args.atlas_size or manifest.get("atlasSize", 4096)
    RIG_SRC = ROOT / args.rig
    WORK_DIR = Path(args.work)
    EXPORT_DIR = Path(args.export) / args.model
    TEX_FOLDER = f"{args.model}.{ATLAS_SIZE}"
    TEX_DIR = EXPORT_DIR / TEX_FOLDER
    PREPARED_JSON = WORK_DIR / "vts_prepared_rig.json"
    os.makedirs(WORK_DIR, exist_ok=True)
    os.makedirs(TEX_DIR, exist_ok=True)

    source_rig = Path(RIG_SRC).read_bytes()
    rig = json.loads(source_rig)

    # Load source straight-alpha atlases (read-only)
    src_atlases: List[np.ndarray] = []
    for rel_path in rig["atlases"]:
        abs_path = (RIG_SRC.parent if "binding" in rig else ROOT) / rel_path
        if not abs_path.is_file():
            abs_path = RIG_SRC.parent / rel_path
        im = Image.open(abs_path).convert("RGBA")
        src_atlases.append(np.array(im, dtype=np.uint8))

    print(f"[asset_prep] Loaded {len(src_atlases)} source atlases ({rig['canvasSize'][0]}x{rig['canvasSize'][1]} canvas)")

    # Build sprite list to pack & prepared layer descriptors
    sprites_to_pack: List[Tuple[str, np.ndarray]] = []
    # Map sprite_key -> (x0_src, y0_src, src_w, src_h) for UV remapping
    sprite_src_origin: Dict[str, Tuple[int, int, int, int]] = {}
    prepared_layers: List[Dict[str, Any]] = []
    skipped: List[str] = []

    targets = manifest.get("metallicGlints", "auto")
    clips = {l[k] for l in rig["layers"] for k in ("clipBy", "inverseClipBy") if l.get(k)}
    if targets == "auto":
        candidates = [l for l in rig["layers"] if l.get("metallic") or l.get("shader") == "metallic"]
        targets = [{"layerId": l["id"], "zone": "head" if any(w in (l.get("group", "") + l["id"]).lower()
                    for w in ("head", "face", "ear", "hair", "horn")) else "body"}
                   for l in candidates[:min(8, max(0, 36 - len(clips)))]]
    metal_target_map = {t["layerId"]: (t.get("zone", "head"), t.get("warmth", 0), t.get("strength", 1))
                        for t in targets}
    if len(clips.union(metal_target_map)) > 36:
        raise ValueError("Metallic overlays exceed the Cubism clip mask budget")
    for warmth in sorted({w for _, w, _ in metal_target_map.values()}):
        sprites_to_pack.append((f"__glint_{warmth}", prepare_sprite(make_metallic_glint_sprite(160, warmth))))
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

        # build-web uses one replicated edge texel per side. A two-pixel
        # margin would pull a neighbour's colour and alpha into mip levels.
        pad = 1 if "binding" in rig else 2
        x0 = max(0, int(math.floor(umin + 1e-6)) - pad)
        y0 = max(0, int(math.floor(vmin + 1e-6)) - pad)
        x1 = min(src_w, int(math.ceil(umax - 1e-6)) + pad)
        y1 = min(src_h, int(math.ceil(vmax - 1e-6)) + pad)
        crop = src_arr[y0:y1, x0:x1].copy()

        if lid == manifest.get("jawContourLayer", None if "binding" in rig else "face_jaw_contour_line"):
            # Exact algebraic 3-way split for Cubism-native yaw jawline dissolve!
            sp_chin, sp_l, sp_r = split_jaw_contour_sprites(crop, umin, umax, vmin, vmax, x0, y0)
            jaw_parts = [
                (lid + "_chin", sp_chin, "chin"),
                (lid + "_L", sp_l, "L"),
                (lid + "_R", sp_r, "R"),
            ]
            for sub_id, sub_rgba, role in jaw_parts:
                sprites_to_pack.append((sub_id, prepare_sprite(sub_rgba)))
                sprite_src_origin[sub_id] = (x0, y0, src_w, src_h)
                sub_layer = copy.deepcopy(layer)
                sub_layer["id"] = sub_id
                sub_layer["sourceLayerId"] = lid
                sub_layer["jawRole"] = role
                sub_layer["_spriteKey"] = sub_id
                prepared_layers.append(sub_layer)
            jaw_split_info = {"originalId": lid, "parts": [p[0] for p in jaw_parts]}
            continue

        sprites_to_pack.append((lid, prepare_sprite(crop)))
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
            sprite_key = f"__glint_{warmth}"
            sheen_layer = {
                "id": sheen_id,
                "sourceLayerId": lid,
                "group": layer.get("group", "Layers"),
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

    if not prepared_layers:
        raise ValueError("Rig contains no exportable layers")
    # Large source artwork can still target the smaller supported atlas size.
    scales = {}
    for i, (key, sprite) in enumerate(sprites_to_pack):
        height, width = sprite.shape[:2]
        scale = min(1, (ATLAS_SIZE - 2 * PACK_PAD) / max(width, height))
        if scale < 1:
            size = (max(1, round(width * scale)), max(1, round(height * scale)))
            resized = np.array(Image.fromarray(sprite).resize(size, Image.Resampling.LANCZOS))
            sprites_to_pack[i] = (key, prepare_sprite(resized))
            scales[key] = (size[0] / width, size[1] / height)
    # Pack all sprites into 4096x4096 Straight-Alpha + Color-Bleed atlases (VTube Studio / Cubism Editor standard)
    packer = ShelfPacker(ATLAS_SIZE, PACK_PAD)
    placements = packer.pack_all(sprites_to_pack)
    n_pages = len(packer.pages)
    print(f"[asset_prep] Packed {len(sprites_to_pack)} sprites into {n_pages} x {ATLAS_SIZE}x{ATLAS_SIZE} Straight-Alpha atlases (with RGB color-bleed)")

    atlas_rel_paths: List[str] = []
    percentages = []
    for pg_i, pg_arr in enumerate(packer.pages):
        # 4-pass page-level RGB bleed across the 10px gutter prevents mipmap dark halos at tight bbox edges
        pg_bleed = dilate_transparent_rgb(pg_arr, passes=4)
        # The twelve-atlas source leaves large transparent areas on the packed
        # pages. Extend the four-pixel edge bleed through these unused texels,
        # preserving every existing RGB sample and the entire alpha plane.
        empty = (pg_bleed[..., 3] == 0) & ~pg_bleed[..., :3].any(axis=2)
        if empty.any():
            try:
                from scipy.ndimage import distance_transform_edt
            except ImportError:
                pg_bleed = dilate_transparent_rgb(pg_bleed, passes=8)
                empty = (pg_bleed[..., 3] == 0) & ~pg_bleed[..., :3].any(axis=2)
                # Extend edge colours along populated rows, then across empty rows.
                valid = ~empty
                rows = np.flatnonzero(valid.any(axis=1))
                for y in rows:
                    cols = np.flatnonzero(valid[y])
                    x = np.flatnonzero(empty[y])
                    near = np.searchsorted(cols, x).clip(0, len(cols) - 1)
                    left = cols[(near - 1).clip(0)]
                    pg_bleed[y, x, :3] = pg_bleed[y, np.where(x-left < cols[near]-x, left, cols[near]), :3]
                if rows.size:
                    missing = np.flatnonzero(~valid.any(axis=1))
                    pg_bleed[missing, :, :3] = pg_bleed[rows[np.searchsorted(rows, missing).clip(0, len(rows)-1)], :, :3]
            else:
                nearest = distance_transform_edt(empty, return_distances=False, return_indices=True)
                pg_bleed[empty, :3] = pg_bleed[nearest[0, empty], nearest[1, empty], :3]
                del nearest
        transparent = pg_bleed[..., 3] == 0
        # Pure black artwork has no nonblack edge sample. A one-code-value
        # bleed in transparent black texels preserves the entire alpha plane.
        if transparent.any() and pg_bleed[..., :3].any(axis=2)[transparent].mean() <= .95:
            pg_bleed[transparent & ~pg_bleed[..., :3].any(axis=2), :3] = 1
        percentages.append(float(100 * pg_bleed[..., :3].any(axis=2)[transparent].mean()) if transparent.any() else 100.0)
        tex_name = f"texture_{pg_i:02d}.png"
        tex_path = os.path.join(TEX_DIR, tex_name)
        Image.fromarray(pg_bleed).save(tex_path + ".tmp", format="PNG")
        os.replace(tex_path + ".tmp", tex_path)
        atlas_rel_paths.append(f"{TEX_FOLDER}/{tex_name}")
        used_px = int(np.count_nonzero(pg_bleed[..., 3]))
        print(f"  -> {tex_name}: {os.path.getsize(tex_path)/1024/1024:.2f} MB (opaque coverage {100.0*used_px/(ATLAS_SIZE*ATLAS_SIZE):.1f}%)")

    for folder in [Path(EXPORT_DIR, args.model + "." + str(s)) for s in (2048, 4096)]:
        if folder.resolve().parent != Path(EXPORT_DIR).resolve():
            raise ValueError(f"Texture directory outside model folder: {folder}")
        for old in folder.glob("texture_*.png"):
            if f"{folder.name}/{old.name}" not in atlas_rel_paths:
                old.unlink()
        if folder.exists() and not any(folder.iterdir()):
            folder.rmdir()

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
                sx, sy = scales.get(skey, (1, 1))
                nu = (dst_x + (old_px_u - x0) * sx) / ATLAS_SIZE
                nv = (dst_y + (old_px_v - y0) * sy) / ATLAS_SIZE
                new_uvs.append(round(nu, 7))
                new_uvs.append(round(nv, 7))
            layer["mesh"]["uvs"] = new_uvs

    # Preserve consumers of a split stencil. A filtered empty stencil hides
    # its clipped consumers and leaves inverse-clipped consumers visible.
    for layer in prepared_layers:
        mask = layer.get("clipBy") or layer.get("inverseClipBy")
        if mask in skipped:
            layer["emptyClip"] = bool(layer.get("clipBy"))
            layer["clipBy"] = layer["inverseClipBy"] = None
        elif mask and mask == jaw_split_info.get("originalId"):
            layer["maskIds"] = jaw_split_info["parts"]
    unique_clips = sorted({mask for l in prepared_layers
                           for mask in l.get("maskIds", [l.get("clipBy") or l.get("inverseClipBy")]) if mask})
    print(f"[asset_prep] Prepared {len(prepared_layers)} ArtMeshes (skipped {skipped}); unique clip masks: {len(unique_clips)} / 36")
    if len(unique_clips) > 36:
        raise ValueError(f"Too many unique clip masks: {len(unique_clips)}")

    groups = {g["id"]: g for g in rig.get("groups", [])}
    for layer in prepared_layers:
        group = layer.get("group", "Layers")
        groups.setdefault(group, {"id": group, "label": group})
    out_rig = {
        "sourceRigSHA256": hashlib.sha256(source_rig).hexdigest(),
        "canvasSize": rig["canvasSize"],
        "alpha0NonBlackPct": percentages,
        "anchors": rig.get("anchors", {}),
        "groups": list(groups.values()),
        "atlases": atlas_rel_paths,
        "atlasSize": ATLAS_SIZE,
        "premultipliedAlpha": False,
        "skippedLayers": skipped,
        "jawSplit": jaw_split_info,
        "metalOverlays": metal_overlays_info,
        "uniqueClipMasks": unique_clips,
        "layers": prepared_layers,
    }
    Path(WORK_DIR, args.model + ".source_rig.json").write_bytes(source_rig)
    with open(PREPARED_JSON, "w", encoding="utf-8") as f:
        json.dump(out_rig, f)
    print(f"[asset_prep] Wrote {PREPARED_JSON} ({os.path.getsize(PREPARED_JSON)/1024/1024:.2f} MB)")


if __name__ == "__main__":
    main()
