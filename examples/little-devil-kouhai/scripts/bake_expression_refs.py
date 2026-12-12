#!/usr/bin/env python3
"""
Reusable Reference-to-BlendShape Expression & Full-Cheek Asset Baker
====================================================================
Turns 1:1 illustrator-grade expression reference plates (laugh / grin / pout)
and an earless plump-cheek face base into clean, sub-pixel-aligned, halo-free
transparent RGBA Live2D layers + visual QA contact sheet.

Zero hardcoded paths or character-specific pixel numbers outside CLI / JSON args!

Usage:
  python scripts/bake_expression_refs.py \
      --master assets/master_4k.png \
      --manifest assets/nb3_v3_manifest.json \
      --guide assets/expression_inputs \
      --roi 580,240,1732,1392 \
      --out-dir build-expression-check/assets/baked_expressions
"""

import argparse
import json
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps
from scipy import ndimage


def sobel_align_rgb(src_rgb: np.ndarray, ref_rgb: np.ndarray, zone=None, max_shift=35.0):
    g_src = cv2.cvtColor(src_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    g_ref = cv2.cvtColor(ref_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    if zone is not None:
        zx0, zy0, zx1, zy1 = zone
        s_sub = g_src[zy0:zy1, zx0:zx1]
        r_sub = g_ref[zy0:zy1, zx0:zx1]
    else:
        s_sub, r_sub = g_src, g_ref
    es = np.sqrt(cv2.Sobel(s_sub, cv2.CV_32F, 1, 0) ** 2 + cv2.Sobel(s_sub, cv2.CV_32F, 0, 1) ** 2)
    er = np.sqrt(cv2.Sobel(r_sub, cv2.CV_32F, 1, 0) ** 2 + cv2.Sobel(r_sub, cv2.CV_32F, 0, 1) ** 2)
    (dx, dy), resp = cv2.phaseCorrelate(es, er)
    if resp > 0.08 and abs(dx) < max_shift and abs(dy) < max_shift and (abs(dx) > 0.2 or abs(dy) > 0.2):
        M = np.float32([[1, 0, dx], [0, 1, dy]])
        aligned = cv2.warpAffine(src_rgb, M, (src_rgb.shape[1], src_rgb.shape[0]), flags=cv2.INTER_LANCZOS4)
        return aligned, float(dx), float(dy), float(resp)
    return src_rgb, 0.0, 0.0, float(resp)


def load_rig_layer_4k(rig_data: dict, rig_root: Path, atlases: dict, layer_id: str, H: int, W: int) -> np.ndarray:
    canvas = np.zeros((H, W, 4), dtype=np.uint8)
    for l in rig_data["layers"]:
        if l["id"] == layer_id:
            aimg = atlases[l["atlas"]]
            AH, AW = aimg.shape[:2]
            uvs = np.array(l["mesh"]["uvs"], dtype=np.float32).reshape(-1, 2)
            ax = max(0, int(np.floor(uvs[:, 0].min() * AW)))
            ay = max(0, int(np.floor(uvs[:, 1].min() * AH)))
            ax1 = min(AW, int(np.ceil(uvs[:, 0].max() * AW)))
            ay1 = min(AH, int(np.ceil(uvs[:, 1].max() * AH)))
            crop = aimg[ay:ay1, ax:ax1]
            bx, by, bw, bh = l["bbox"]
            if bw <= 0 or bh <= 0:
                return canvas
            if crop.shape[1] != bw or crop.shape[0] != bh:
                crop = np.array(Image.fromarray(crop).resize((bw, bh), Image.Resampling.LANCZOS))
            canvas[by:by + bh, bx:bx + bw] = crop
            return canvas
    return canvas


def fit_full_cheek_face(face_rgba_raw: np.ndarray, face_alpha: np.ndarray, H: int, W: int) -> tuple[np.ndarray, dict]:
    """Scale & lock an earless plump-cheek face base 1:1 onto the reference face's chin apex & lower jawline."""
    oy, ox = np.where(face_alpha > 180)
    chin_y = int(oy.max())
    chin_x = float(np.median(ox[oy >= chin_y - 4]))
    top_y = int(oy.min())
    jaw_check_y = chin_y - int(round((chin_y - top_y) * 0.12))
    row_ref = ox[(oy >= jaw_check_y - 5) & (oy <= jaw_check_y + 5)]
    target_jaw_w = float(row_ref.max() - row_ref.min())
    target_h = int(round((chin_y - top_y) * 1.025))

    ys0, xs0 = np.where(face_rgba_raw[:, :, 3] > 128)
    f_crop = face_rgba_raw[int(ys0.min()):int(ys0.max()) + 1, int(xs0.min()):int(xs0.max()) + 1]
    f_h_raw, f_w_raw = f_crop.shape[:2]
    fa_raw = f_crop[:, :, 3] > 128
    fy_max = int(np.where(fa_raw)[0].max())
    fx_chin = float(np.median(np.where(fa_raw[max(0, fy_max - 3):fy_max + 1])[1]))

    scale_y = target_h / float(f_h_raw)
    yc_raw = int(np.clip(round(f_h_raw - (chin_y - jaw_check_y) / scale_y), 4, f_h_raw - 5))
    f_row_raw = np.where(fa_raw[yc_raw - 2:yc_raw + 3])[1]
    raw_jaw_w = float(f_row_raw.max() - f_row_raw.min())
    # Slightly fuller (+3.5%) plump cheek volume while locking lower jaw tightly!
    scale_x = (target_jaw_w * 1.035) / max(1.0, raw_jaw_w)

    tw_4k = max(16, int(round(f_w_raw * scale_x)))
    th_4k = max(16, target_h)
    f_res = np.array(Image.fromarray(f_crop).resize((tw_4k, th_4k), Image.Resampling.LANCZOS))

    px0 = int(round(chin_x - fx_chin * scale_x))
    py0 = chin_y - th_4k + 1
    out = np.zeros((H, W, 4), dtype=np.uint8)
    dx0, dy0 = max(0, px0), max(0, py0)
    dx1, dy1 = min(W, px0 + tw_4k), min(H, py0 + th_4k)
    out[dy0:dy1, dx0:dx1] = f_res[dy0 - py0:dy1 - py0, dx0 - px0:dx1 - px0]

    ny, nx = np.where(out[:, :, 3] > 180)
    meta = {
        "chin_apex": [round(chin_x, 1), chin_y],
        "bbox_4k": [int(nx.min()), int(ny.min()), int(nx.max() - nx.min()), int(ny.max() - ny.min())],
        "scale_xy": [round(scale_x, 4), round(scale_y, 4)],
    }
    return out, meta


def heal_nose(face, nose_box):
    """Locate the fitted plate's nose within the rig landmark neighborhood."""
    x0, y0, x1, y1 = nose_box
    w, h = x1 - x0, y1 - y0
    left, top = max(0, x0 - w), max(0, y0 - h)
    tile = face[top:y1 + 2*h, left:x1 + w]
    green = tile[..., 1].astype(np.float32)
    residual = cv2.GaussianBlur(green, (0, 0), h/5) - cv2.GaussianBlur(green, (0, 0), 1.3)
    residual[tile[..., 3] <= 210] = -np.inf
    dy, dx = np.unravel_index(np.argmax(residual), residual.shape)
    # The oval highlight sits above the dark tip. Sample only surrounding skin.
    cx, cy = left + dx, top + dy - h * 0.40
    rx, ry = w * 0.57, h * 0.88
    left, top = max(0, int(cx - 2*rx)), max(0, int(cy - 2*ry))
    tile = face[top:int(cy + 2*ry + 1), left:int(cx + 2*rx + 1)]
    yy, xx = np.ogrid[:tile.shape[0], :tile.shape[1]]
    radius = np.hypot((xx + left - cx)/rx, (yy + top - cy)/ry)
    samples = ((radius >= 1) & (tile[..., 3] > 210)).astype(np.float32)
    sigma = max(rx, ry) * 0.8
    denom = cv2.GaussianBlur(samples, (0, 0), sigma)
    rgb = tile[..., :3].astype(np.float32)
    skin = cv2.GaussianBlur(rgb * samples[..., None], (0, 0), sigma) / np.maximum(denom[..., None], 1e-6)
    weight = np.clip((1 - radius) / 0.18, 0, 1)[..., None]
    tile[..., :3] = np.rint(rgb * (1-weight) + skin * weight).clip(0, 255).astype(np.uint8)
    return {"center_roi": [round(float(cx), 2), round(float(cy), 2)], "radii": [rx, ry]}


def extract_mouth_from_ref(
    expr_rgb: np.ndarray,
    face_roi_rgba: np.ndarray,
    box: tuple[int, int, int, int],
    diff_thr: float = 22.0,
    min_area: int = 30,
    soft_pout: bool = False,
) -> np.ndarray:
    RH, RW = expr_rgb.shape[:2]
    x0, y0, x1, y1 = box
    er = expr_rgb[y0:y1, x0:x1].astype(np.float32)
    fr = face_roi_rgba[y0:y1, x0:x1, :3].astype(np.float32)
    fa = face_roi_rgba[y0:y1, x0:x1, 3] > 200
    inside_face = ndimage.binary_erosion(face_roi_rgba[y0:y1, x0:x1, 3] > 210, iterations=14)
    h, w = er.shape[:2]

    # Harmonize local skin baseline along the clean outer perimeter of the mouth box
    ring = np.zeros((h, w), dtype=bool)
    ring[:8, :] = True
    ring[-8:, :] = True
    ring[:, :8] = True
    ring[:, -8:] = True
    ring &= fa
    fr_adj = np.clip(fr + np.median(er[ring] - fr[ring], axis=0), 0, 255) if ring.sum() > 50 else fr

    dv = er - fr_adj
    dist = np.sqrt((dv[:, :, 0] * 0.90) ** 2 + (dv[:, :, 1] * 1.25) ** 2 + (dv[:, :, 2] * 1.10) ** 2)
    is_white_teeth = (
        (er[:, :, 0] > 234) & (er[:, :, 1] > 222) & (er[:, :, 2] > 222)
        & ((er[:, :, 0] - er[:, :, 2]) < 16) & (fr_adj[:, :, 1] < 228)
    )

    out = np.zeros((RH, RW, 4), dtype=np.uint8)
    if soft_pout:
        core = (dist > diff_thr) & inside_face
        lbl, n = ndimage.label(core)
        if n > 0:
            cnts = np.bincount(lbl.ravel())
            cnts[0] = 0
            core = np.isin(lbl, np.where(cnts >= min_area)[0])
        near = ndimage.binary_dilation(core, iterations=14)
        soft_a = np.clip((dist - 8.5) / max(4.0, diff_thr - 8.5), 0.0, 1.0) * near.astype(np.float32)
        core_a = cv2.GaussianBlur(ndimage.binary_dilation(core, iterations=1).astype(np.float32), (0, 0), sigmaX=0.8)
        alpha = np.clip(np.maximum(core_a, soft_a * 0.90), 0.0, 1.0)
        yy_b, xx_b = np.mgrid[0:h, 0:w].astype(np.float32)
        ew = np.clip(1.0 - np.hypot((xx_b - w * 0.5) / (w * 0.44), (yy_b - h * 0.5) / (h * 0.44)), 0.0, 1.0)
        alpha *= np.clip(ew * 4.0, 0.0, 1.0)
    else:
        core = ((dist > diff_thr) | is_white_teeth) & inside_face
        core = ndimage.binary_closing(core, iterations=2)
        core = ndimage.binary_fill_holes(core) & inside_face
        lbl, n = ndimage.label(core)
        if n > 0:
            yy, xx = np.ogrid[:h, :w]
            anchor = (abs(xx - w * 0.5) < w * 0.34) & (yy < h * 0.85)
            scores = np.bincount(lbl[anchor], minlength=n+1)
            scores[np.bincount(lbl.ravel()) < min_area] = 0
            scores[0] = 0
            core = (lbl == scores.argmax()) if scores.max() else np.zeros_like(core)
        outer = ndimage.binary_dilation(core, iterations=2) & (~core)
        alpha = core.astype(np.float32)
        alpha[outer] = np.clip((dist[outer] - 8.0) / max(6.0, diff_thr - 8.0), 0.0, 0.85)
        alpha = cv2.GaussianBlur(alpha, (0, 0), sigmaX=0.55)

    alpha *= inside_face.astype(np.float32) * cv2.GaussianBlur(inside_face.astype(np.float32), (0, 0), 1.0)
    out[y0:y1, x0:x1, :3] = np.where(alpha[..., None] * 255 >= 1, er, 0).astype(np.uint8)
    out[y0:y1, x0:x1, 3] = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
    return out


def extract_smile_arc_clean(
    expr_rgb: np.ndarray,
    face_roi_rgba: np.ndarray,
    box: tuple[int, int, int, int],
    hair_roi: np.ndarray,
) -> np.ndarray:
    """Extract a razor-clean, unbroken single-arc smiling eyelash curve with overhanging bang gaps healed."""
    RH, RW = expr_rgb.shape[:2]
    x0, y0, x1, y1 = box
    er = expr_rgb[y0:y1, x0:x1].astype(np.float32)
    fr = face_roi_rgba[y0:y1, x0:x1, :3].astype(np.float32)
    hm = hair_roi[y0:y1, x0:x1]
    lum = 0.299 * er[:, :, 0] + 0.587 * er[:, :, 1] + 0.114 * er[:, :, 2]
    diff = np.linalg.norm(er - fr, axis=2)

    raw_ink = ((lum < 145) | ((er[:, :, 0] - er[:, :, 1] > 40) & (er[:, :, 0] - er[:, :, 2] > 24) & (lum < 176))) & (diff > 34)
    # Exclude hanging bangs that sit purely vertical above the eye arch (keep ink inside eye socket!)
    lash_no_hair = raw_ink & (~hm)
    # Remove thin vertical hair tips (< 7px wide sticking upward above the horizontal lash arch!)
    horiz_core = ndimage.binary_opening(lash_no_hair, structure=np.ones((2, 9), dtype=bool))
    horiz_dil = ndimage.binary_dilation(horiz_core, iterations=6)
    lash_clean = lash_no_hair & horiz_dil

    # Smoothly heal any narrow overhanging bang crossing across the arch!
    closed = ndimage.binary_closing(lash_clean, structure=np.ones((7, 17), dtype=bool))
    lbl, n = ndimage.label(closed)
    keep = np.zeros_like(closed)
    if n > 0:
        cnts = np.bincount(lbl.ravel())
        cnts[0] = 0
        keep = (lbl == int(np.argmax(cnts)))
    # Smooth vertical column bounds to eliminate any stray upward bang spike on top of the arch
    h_box, w_box = keep.shape
    ys_k, xs_k = np.where(keep)
    edge_coverage = None
    if len(xs_k) > 40:
        # Fit the arch to the ink, then recover its silhouette across hair-mask
        # cutouts. Taper both ends to avoid flat vertical cuts at the temples.
        coeffs = np.polyfit(xs_k.astype(np.float32), ys_k.astype(np.float32), 2)
        xx_c = np.arange(w_box, dtype=np.float32)[None, :]
        yy_c = np.arange(h_box, dtype=np.float32)[:, None]
        arch_y = coeffs[0] * xx_c * xx_c + coeffs[1] * xx_c + coeffs[2]
        xmin, xmax = xs_k.min(), xs_k.max()
        span = max(1, xmax - xmin)
        column = np.arange(xmin, xmax+1)
        top = np.argmax(keep[:, column], axis=0)
        bottom = h_box - 1 - np.argmax(keep[::-1, column], axis=0)
        mid = arch_y[0, column]
        # A broad 1-D filter ignores the short, upright bang crossings.
        sigma = max(1, span * 0.055)
        above = ndimage.gaussian_filter1d(np.clip(mid-top, 1, 16), sigma)
        below = ndimage.gaussian_filter1d(np.clip(bottom-mid, 1, 24), sigma)
        taper = np.clip(np.minimum(column-xmin, xmax-column)/(span * 0.17), 0, 1)
        taper = taper**1.5 * (2.5 - 1.5*taper)
        center = mid + (below-above)*0.5
        # Curl the thicker outer lash into a tip following the reference wing.
        thickness = above + below
        quarter = max(1, len(column)//4)
        outer_distance = column-xmin if thickness[:quarter].mean() > thickness[-quarter:].mean() else xmax-column
        center -= (0.52 * thickness) * np.clip(1 - outer_distance/(0.17*span), 0, 1)**2
        half = (below+above)*0.5*taper
        upper = np.maximum(center-half, mid-16.0)
        lower = np.minimum(center+half, mid+24.0)
        edge_coverage = np.zeros_like(er[..., 0])
        edge_coverage[:, column] = np.clip(np.minimum(yy_c-upper, lower-yy_c) + 0.5, 0, 1)
        keep[:] = False
        keep[:, column] = ((yy_c >= arch_y[:, column] - 16.0)
                           & (edge_coverage[:, column] >= 0.5))
    keep = ndimage.binary_opening(keep, structure=np.ones((2, 3), dtype=bool))

    # Re-keep single largest connected arch after spike trim
    lbl2, n2 = ndimage.label(keep)
    if n2 > 1:
        c2 = np.bincount(lbl2.ravel())
        c2[0] = 0
        keep = (lbl2 == int(np.argmax(c2)))

    rgb_out = er.copy()
    healed = keep & (~raw_ink | hm)
    if healed.any() and (keep & lash_clean).any():
        # Fill healed bang-crossing gap with rich dark-plum lash ink from immediate horizontal neighbors
        med_ink = np.percentile(er[keep & lash_clean], 30, axis=0)
        rgb_out[healed] = med_ink

    alpha = keep.astype(np.float32)
    if edge_coverage is not None:
        alpha = edge_coverage * ndimage.binary_dilation(keep, iterations=1)
    alpha = cv2.GaussianBlur(alpha, (0, 0), sigmaX=0.55)

    out = np.zeros((RH, RW, 4), dtype=np.uint8)
    out[y0:y1, x0:x1, :3] = np.clip(rgb_out, 0, 255).astype(np.uint8)
    out[y0:y1, x0:x1, 3] = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
    return out


def main():
    ap = argparse.ArgumentParser(description="Bake 1:1 expression & full-cheek reference plates into Live2D RGBA layers")
    ap.add_argument("--master", required=True)
    ap.add_argument("--manifest", required=True)
    source = ap.add_mutually_exclusive_group(required=True)
    source.add_argument("--guide", type=Path, help="Archived pre-expression anchors and masks.")
    source.add_argument("--rig", type=Path, help="Earlier rig from BEFORE replacing the face and nose.")
    ap.add_argument("--save-guide", type=Path, help="Capture the inputs from --rig to a new directory.")
    ap.add_argument("--roi", default="580,240,1732,1392", help="x0,y0,x1,y1 4K ROI used when generating 1:1 expression refs")
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args()

    master_path = Path(args.master)
    manifest_path = Path(args.manifest)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=False)

    RX0, RY0, RX1, RY1 = [int(v) for v in args.roi.split(",")]
    RW, RH = RX1 - RX0, RY1 - RY0

    master = np.array(Image.open(master_path).convert("RGBA"))
    H, W = master.shape[:2]
    roi_master = master[RY0:RY1, RX0:RX1, :3]
    manifest = {key: manifest_path.parent / value
                for key, value in json.loads(manifest_path.read_text("utf-8")).items()}

    # 1. Fit full plump-cheek face base to exact master chin & jawline
    # The final rig contains the retouched cheek and a new nose, so feeding
    # it back here changes the fitting target. Archive only the earlier masks
    # and landmark rectangles used by the extraction.
    if args.rig:
        rig_data = json.loads(args.rig.read_text(encoding="utf-8"))
        rig_root = args.rig.parent.parent
        atlases = {idx: np.array(Image.open(rig_root / a).convert("RGBA"))
                   for idx, a in enumerate(rig_data["atlases"])}
        face_alpha = load_rig_layer_4k(rig_data, rig_root, atlases, "face_skin_base", H, W)[:, :, 3]
        hair_4k = np.zeros((H, W), dtype=bool)
        for lid in ["bang_outer_L", "bang_inner_L", "bang_center_main", "bang_inner_R", "bang_outer_R",
                    "hime_lock_L_base", "hime_lock_R_base"]:
            hair_4k |= load_rig_layer_4k(rig_data, rig_root, atlases, lid, H, W)[:, :, 3] > 40
        eyes = ["eye_L_sclera_base", "eye_R_sclera_base"]
        required = {"face_nose_dot", "mouth_closed_smirk_line", *eyes}
        marks = {layer["id"]: layer["bbox"] for layer in rig_data["layers"] if layer["id"] in required}
        if set(marks) != required:
            raise ValueError(f"Missing landmarks: {required - set(marks)}")
        if args.save_guide:
            args.save_guide.mkdir(parents=True, exist_ok=False)
            Image.fromarray(face_alpha).save(args.save_guide / "face_alpha.png")
            Image.fromarray(hair_4k).save(args.save_guide / "hair_mask.png")
            (args.save_guide / "landmarks.json").write_text(
                json.dumps(marks, indent=2) + "\n", encoding="utf-8", newline="\n")
    else:
        if args.save_guide:
            ap.error("--save-guide requires --rig")
        marks = json.loads((args.guide / "landmarks.json").read_text(encoding="utf-8"))
        face_alpha = np.array(Image.open(args.guide / "face_alpha.png").convert("L"))
        hair_4k = np.array(Image.open(args.guide / "hair_mask.png").convert("1"))
    if face_alpha.shape != (H, W) or hair_4k.shape != (H, W):
        raise ValueError("Expression masks must match the master canvas")
    face_raw = np.array(Image.open(manifest["face_full_cheeks_ref"]).convert("RGBA"))
    face_full_4k, face_meta = fit_full_cheek_face(face_raw, face_alpha, H, W)
    face_roi_rgba = face_full_4k[RY0:RY1, RX0:RX1]
    chin_y_roi = face_meta["chin_apex"][1] - RY0

    # 2. Align all 3 expression reference plates 1:1 to master ROI
    align_zone = (int(RW * 0.08), int(RH * 0.08), int(RW * 0.92), int(RH * 0.54))
    align_report = {}
    exprs = {}
    for key in ["expr_laugh_ref", "expr_grin_ref", "expr_pout_ref"]:
        raw_rgb = np.array(Image.open(manifest[key]).convert("RGB").resize((RW, RH), Image.Resampling.LANCZOS))
        aligned, dx, dy, resp = sobel_align_rgb(raw_rgb, roi_master, zone=align_zone)
        exprs[key] = aligned
        align_report[key] = {"dx": round(dx, 2), "dy": round(dy, 2), "resp": round(resp, 3)}

    # 3. Dynamically compute eye & mouth boxes from existing rig bboxes (zero hardcoded character coords!)
    def roi_box_of(layer_id, pad_x=28, pad_y=28):
        bx, by, bw, bh = marks[layer_id]
        return (max(0, bx - RX0 - pad_x), max(0, by - RY0 - pad_y),
                min(RW, bx + bw - RX0 + pad_x), min(RH, by + bh - RY0 + pad_y))

    # Anchor mouth extraction strictly below nose dot!
    nose_box = roi_box_of("face_nose_dot", pad_x=0, pad_y=0)
    if not nose_box:
        raise ValueError("Missing face_nose_dot landmark for expression baking")
    face_meta["nose_heal"] = heal_nose(face_roi_rgba, nose_box)
    nose_bot = nose_box[3] + 10
    m_base = roi_box_of("mouth_closed_smirk_line", pad_x=85, pad_y=55) or (int(RW * 0.38), nose_bot, int(RW * 0.65), int(RH * 0.85))
    bottom = min(RH, chin_y_roi - 28)
    mouth_laugh_box = (m_base[0], max(nose_bot, m_base[1]), m_base[2], min(bottom, m_base[3] + 50))
    mouth_grin_box  = (m_base[0], max(nose_bot, m_base[1]), m_base[2], min(bottom, m_base[3] + 35))
    mcx = (m_base[0] + m_base[2]) // 2
    mouth_pout_box  = (max(0, mcx - 62), max(nose_bot + 42, m_base[1] + 22), min(RW, mcx + 62), min(bottom, m_base[3] + 22))

    m_laugh = extract_mouth_from_ref(exprs["expr_laugh_ref"], face_roi_rgba, mouth_laugh_box, diff_thr=24.0)
    m_grin  = extract_mouth_from_ref(exprs["expr_grin_ref"],  face_roi_rgba, mouth_grin_box,  diff_thr=22.0)
    m_pout  = extract_mouth_from_ref(exprs["expr_pout_ref"],  face_roi_rgba, mouth_pout_box,  diff_thr=18.5, min_area=14, soft_pout=True)

    # Build hair occlusion mask for smile-eye extraction
    hair_roi = ndimage.binary_dilation(hair_4k[RY0:RY1, RX0:RX1], iterations=3)

    eL_box = roi_box_of("eye_L_sclera_base", pad_x=42, pad_y=36) or (int(RW * 0.25), int(RH * 0.58), int(RW * 0.48), int(RH * 0.70))
    eR_box = roi_box_of("eye_R_sclera_base", pad_x=42, pad_y=36) or (int(RW * 0.56), int(RH * 0.56), int(RW * 0.80), int(RH * 0.69))
    eye_L_smile = extract_smile_arc_clean(exprs["expr_laugh_ref"], face_roi_rgba, eL_box, hair_roi)
    eye_R_smile = extract_smile_arc_clean(exprs["expr_laugh_ref"], face_roi_rgba, eR_box, hair_roi)

    outputs = {
        "face_full_cheeks_roi": face_roi_rgba,
        "mouth_laugh_roi": m_laugh,
        "mouth_grin_roi": m_grin,
        "mouth_pout_roi": m_pout,
        "eye_L_smile_roi": eye_L_smile,
        "eye_R_smile_roi": eye_R_smile,
    }
    stats = {}
    for name, arr in outputs.items():
        p = out_dir / f"{name}.png"
        ys, xs = np.where(arr[:, :, 3] > 20)
        stats[name] = {
            "file": f"assets/baked_expressions/{p.name}",
            "px": int(len(ys)),
            "roi_bbox": [int(xs.min()), int(ys.min()), int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)] if len(ys) else [0, 0, 0, 0],
        }

    ranges = {"mouth_laugh_roi": (4500, 20000), "mouth_grin_roi": (2500, 16000),
              "mouth_pout_roi": (500, 5000), "eye_L_smile_roi": (2000, 9000),
              "eye_R_smile_roi": (2000, 9000)}
    for name, (low, high) in ranges.items():
        s = stats[name]
        if not low <= s["px"] <= high:
            raise ValueError(f"{name}: unexpected coverage {s}")
        if name.startswith("mouth_"):
            _, y, _, h = s["roi_bbox"]
            if y + h >= chin_y_roi - 22:
                raise ValueError(f"{name}: mouth overlaps chin {s}")
            visible = outputs[name][..., 3] > 20
            s["inside_face_fraction"] = float(np.mean(face_roi_rgba[..., 3][visible] > 210))
            if s["inside_face_fraction"] < 0.98:
                raise ValueError(f"{name}: mouth outside face {s}")

    for name, arr in outputs.items():
        Image.fromarray(arr).save(out_dir / f"{name}.png")

    # Build crisp 3-panel QA contact sheet
    def over(bg, fg):
        a = fg[:, :, 3:4].astype(np.float32) / 255.0
        return np.clip(bg.astype(np.float32) * (1 - a) + fg[:, :, :3].astype(np.float32) * a, 0, 255).astype(np.uint8)

    bg_slate = np.full((RH, RW, 3), (48, 52, 66), dtype=np.uint8)
    face_on_bg = over(bg_slate, face_roi_rgba)
    p1 = over(over(over(face_on_bg, eye_L_smile), eye_R_smile), m_laugh)
    p2 = over(face_on_bg, m_grin)
    p3 = over(face_on_bg, m_pout)
    qa = Image.new("RGB", (1500, 420), (28, 32, 42))
    eyes = (eye_L_smile[..., 3] > 20) | (eye_R_smile[..., 3] > 20)
    ys, xs = np.where(eyes)
    pad = round((xs.max() - xs.min()) * 0.06)
    cy0, cy1 = max(0, ys.min() - pad), min(RH, chin_y_roi + pad)
    cx0, cx1 = max(0, xs.min() - pad), min(RW, xs.max() + pad + 1)
    labels = ("1: Laugh + Smile Eyes", "2: Cheeky Grin", "3: Cute Pout")
    draw = ImageDraw.Draw(qa)
    for idx, panel in enumerate([p1, p2, p3]):
        crop = panel[cy0:cy1, cx0:cx1]
        if idx:
            # The isolated grin/pout have no eye layers. Frame the lips
            # and healed nose at higher magnification for these two panels.
            mid_x = (mouth_grin_box[0] + mouth_grin_box[2]) // 2
            half_width = (mouth_grin_box[2] - mouth_grin_box[0]) // 2
            crop = panel[nose_bot:cy1, max(0, mid_x-half_width):min(RW, mid_x+half_width)]
        im = ImageOps.contain(Image.fromarray(crop), (498, 360), Image.Resampling.LANCZOS)
        qa.paste(im, (idx * 500 + (500 - im.width)//2, 50))
        draw.text((idx * 500 + 16, 10), labels[idx], font=ImageFont.load_default(size=23), fill="white")
    qa_path = out_dir / "baked_expressions_qa.jpg"
    qa.save(qa_path, quality=93)

    report = {
        "roi_4k": [RX0, RY0, RX1, RY1],
        "face_meta": face_meta,
        "alignment": align_report,
        "assets": stats,
        "qa_sheet": f"assets/baked_expressions/{qa_path.name}",
    }
    (out_dir / "baked_manifest.json").write_text(json.dumps(report, indent=2), encoding="utf-8", newline="\r\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
