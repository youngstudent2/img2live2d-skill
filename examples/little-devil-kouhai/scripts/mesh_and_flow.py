"""
V2+V3 Geometry & Vision Algorithms:
- Sub-pixel phase-correlation ROI alignment + 4K Master Pixel-Lift
- Contour-fitted Constrained Delaunay ArtMesh generation (CDT via cv2 + scipy.spatial.Delaunay)
- Parent Surface Pinning barycentric solver (locks child pins/charms/ribbons to parent mesh!)
- V3 Dense Optical Flow 9-Axis Keyform Fitting (Farneback multi-view displacement field)
- Shelf-based 2048x2048 GPU Texture Atlas Packer
"""

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import Delaunay


def align_and_lift_roi(
    roi_rgba: np.ndarray,
    master_rgb: np.ndarray,
    box: list[int],
    lift_4k: bool = True,
    max_shift: float = 10.0,
) -> np.ndarray:
    """
    Place an ROI RGBA plate into full 4K canvas (H, W, 4), refine sub-pixel alignment
    via gradient phase-correlation against master_rgb, and optionally lift native 4K RGB
    onto all visible non-occluded pixels while keeping NB3 inpainted RGB in occluded zones.
    """
    H, W, _ = master_rgb.shape
    x0, y0, x1, y1 = box
    rw, rh = x1 - x0, y1 - y0

    # High-quality Lanczos resize to exact ROI dimensions
    resized = cv2.resize(roi_rgba, (rw, rh), interpolation=cv2.INTER_LANCZOS4)

    # Clean fringe alpha < 14
    a = resized[:, :, 3]
    a[a < 14] = 0
    resized[:, :, 3] = a

    # High-resolution sub-pixel phase correlation alignment ONLY when real drift > 0.65px
    # (prevents coarse 512px quantization noise & unnecessary double-Lanczos softening on already-exact plates!)
    master_roi = master_rgb[y0:y1, x0:x1]
    if (a > 120).sum() > 400:
        g_src = cv2.cvtColor(resized[:, :, :3], cv2.COLOR_RGB2GRAY).astype(np.float32)
        g_ref = cv2.cvtColor(master_roi, cv2.COLOR_RGB2GRAY).astype(np.float32)
        mask_f = (a > 80).astype(np.float32)
        e_src = np.sqrt(cv2.Sobel(g_src, cv2.CV_32F, 1, 0, ksize=3) ** 2 + cv2.Sobel(g_src, cv2.CV_32F, 0, 1, ksize=3) ** 2) * mask_f
        e_ref = np.sqrt(cv2.Sobel(g_ref, cv2.CV_32F, 1, 0, ksize=3) ** 2 + cv2.Sobel(g_ref, cv2.CV_32F, 0, 1, ksize=3) ** 2) * mask_f
        (dx, dy), resp = cv2.phaseCorrelate(e_src, e_ref)
        if resp > 0.14 and (abs(dx) > 0.65 or abs(dy) > 0.65) and abs(dx) <= max_shift and abs(dy) <= max_shift:
            M = np.float32([[1, 0, dx], [0, 1, dy]])
            resized = cv2.warpAffine(
                resized, M, (rw, rh),
                flags=cv2.INTER_LANCZOS4,
                borderMode=cv2.BORDER_CONSTANT,
                borderValue=(0, 0, 0, 0),
            )

    # 4K Master Pixel-Lift: transfer native 4K micro-sharpness (knit weave, plaid, lace, hair) wherever NB3 matches master_4k!
    if lift_4k:
        diff = np.abs(resized[:, :, :3].astype(np.float32) - master_roi.astype(np.float32)).mean(axis=2)
        # Smooth weight: 1.0 where diff <= 28, smoothly tapers to 0.0 by diff >= 58 (preserving occluded inpaint!)
        w_lift = np.clip((58.0 - diff) / 30.0, 0.0, 1.0)
        w_lift *= np.clip((resized[:, :, 3].astype(np.float32) - 32.0) / 130.0, 0.0, 1.0)
        w3 = w_lift[:, :, None]
        lifted_rgb = master_roi.astype(np.float32) * w3 + resized[:, :, :3].astype(np.float32) * (1.0 - w3)
        resized[:, :, :3] = np.clip(lifted_rgb, 0, 255).astype(np.uint8)

    # Zero RGB strictly where alpha == 0 (never zero anti-aliased fringe pixels)
    resized[resized[:, :, 3] == 0, :3] = 0

    full = np.zeros((H, W, 4), dtype=np.uint8)
    full[y0:y1, x0:x1] = resized
    return full


def snap_part_to_master(
    part_rgba: np.ndarray,
    master_rgb: np.ndarray,
    search_pad: int = 260,
    lift_4k: bool = True,
) -> np.ndarray:
    """
    Robustly re-register a single isolated part (e.g. devil tail, left wing, right wing)
    that drifted >10px during AI decomposition using masked template matching against master_4k.
    """
    H, W, _ = master_rgb.shape
    ys, xs = np.where(part_rgba[:, :, 3] > 35)
    if len(xs) < 100:
        return part_rgba

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    pw, ph = x1 - x0, y1 - y0

    # Downsample by 4x and correlate on Sobel edge magnitude (TM_CCOEFF_NORMED ignores white bg!)
    sc = 0.25
    tpl_rgb = cv2.resize(part_rgba[y0:y1, x0:x1, :3], (max(6, int(pw * sc)), max(6, int(ph * sc))), interpolation=cv2.INTER_AREA)
    tpl_a = cv2.resize(part_rgba[y0:y1, x0:x1, 3], (tpl_rgb.shape[1], tpl_rgb.shape[0]), interpolation=cv2.INTER_AREA)
    tpl_g = cv2.cvtColor(tpl_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    tpl_e = np.sqrt(cv2.Sobel(tpl_g, cv2.CV_32F, 1, 0, ksize=3) ** 2 + cv2.Sobel(tpl_g, cv2.CV_32F, 0, 1, ksize=3) ** 2)
    tpl_e *= (tpl_a > 60).astype(np.float32)

    sx0 = max(0, x0 - search_pad)
    sy0 = max(0, y0 - search_pad)
    sx1 = min(W, x1 + search_pad)
    sy1 = min(H, y1 + search_pad)
    search_rgb = cv2.resize(
        master_rgb[sy0:sy1, sx0:sx1],
        (max(tpl_rgb.shape[1] + 2, int((sx1 - sx0) * sc)), max(tpl_rgb.shape[0] + 2, int((sy1 - sy0) * sc))),
        interpolation=cv2.INTER_AREA,
    )
    if search_rgb.shape[0] <= tpl_rgb.shape[0] or search_rgb.shape[1] <= tpl_rgb.shape[1]:
        return part_rgba

    srch_g = cv2.cvtColor(search_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    srch_e = np.sqrt(cv2.Sobel(srch_g, cv2.CV_32F, 1, 0, ksize=3) ** 2 + cv2.Sobel(srch_g, cv2.CV_32F, 0, 1, ksize=3) ** 2)

    res = cv2.matchTemplate(srch_e, tpl_e, cv2.TM_CCOEFF_NORMED)
    _, max_val, _, max_loc = cv2.minMaxLoc(res)
    if max_val < 0.35:
        return part_rgba

    target_x = sx0 + max_loc[0] / sc
    target_y = sy0 + max_loc[1] / sc
    dx = target_x - x0
    dy = target_y - y0
    print(f"    [snap_part_to_master] score={max_val:.3f} shift=({dx:+.1f}, {dy:+.1f})px")

    M = np.float32([[1, 0, dx], [0, 1, dy]])
    snapped = cv2.warpAffine(
        part_rgba, M, (W, H),
        flags=cv2.INTER_LANCZOS4,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(0, 0, 0, 0),
    )

    if lift_4k:
        diff = np.abs(snapped[:, :, :3].astype(np.float32) - master_rgb.astype(np.float32)).mean(axis=2)
        w_lift = np.clip((48.0 - diff) / 26.0, 0.0, 1.0) * np.clip((snapped[:, :, 3].astype(np.float32) - 40.0) / 140.0, 0.0, 1.0)
        w3 = w_lift[:, :, None]
        snapped[:, :, :3] = np.clip(master_rgb.astype(np.float32) * w3 + snapped[:, :, :3].astype(np.float32) * (1.0 - w3), 0, 255).astype(np.uint8)
        snapped[snapped[:, :, 3] == 0, :3] = 0
    return snapped


def build_cdt_artmesh(
    alpha_crop: np.ndarray,
    bbox: list[int],
    uv_rect: list[float],
    target_cols: int = 8,
    target_rows: int = 8,
) -> dict:
    """
    Build a contour-fitted Delaunay ArtMesh hugging the layer's actual alpha silhouette
    plus interior deformation grid vertices (Live2D Cubism-style CDT).
    `bbox`: [x, y, w, h] in 4K canvas coords.
    `uv_rect`: [u0, v0, u1, v1] inside packed GPU texture atlas.
    """
    x0, y0, w, h = bbox
    u0, v0, u1, v1 = uv_rect

    # Generous dilated binary mask so ZERO thin hair curl or lace scallop ever gets clipped by CDT chords!
    pad_iter = max(6, min(14, int(min(w, h) * 0.05) + 4))
    mask = (alpha_crop > 8).astype(np.uint8)
    dilated = cv2.dilate(mask, np.ones((3, 3), np.uint8), iterations=pad_iter)

    pts = []
    # 1. Sample dense contour polygon points around dilated silhouette
    contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if contours:
        contours = sorted(contours, key=cv2.contourArea, reverse=True)
        for cnt in contours[:6]:
            if cv2.contourArea(cnt) < 12:
                continue
            peri = cv2.arcLength(cnt, True)
            eps = max(1.5, peri * 0.009)
            approx = cv2.approxPolyDP(cnt, eps, True).reshape(-1, 2)
            max_edge = max(12.0, max(w, h) / max(target_cols, target_rows))
            for k in range(len(approx)):
                p1 = approx[k].astype(np.float32)
                p2 = approx[(k + 1) % len(approx)].astype(np.float32)
                d = float(np.linalg.norm(p2 - p1))
                steps = max(1, int(np.ceil(d / max_edge)))
                for s in range(steps):
                    p = p1 + (p2 - p1) * (s / steps)
                    pts.append((float(np.clip(p[0], 0, w - 1)), float(np.clip(p[1], 0, h - 1))))

    # 2. Add interior grid vertices strictly inside dilated silhouette + padded corners of active bbox
    step_x = max(8.0, w / max(2, target_cols))
    step_y = max(8.0, h / max(2, target_rows))
    for gy in np.linspace(0.0, float(h - 1), max(3, target_rows + 1)):
        for gx in np.linspace(0.0, float(w - 1), max(3, target_cols + 1)):
            ix = int(np.clip(round(gx), 0, w - 1))
            iy = int(np.clip(round(gy), 0, h - 1))
            if dilated[iy, ix] > 0:
                pts.append((float(gx), float(gy)))

    # Deduplicate close points
    if len(pts) >= 4:
        pts_arr = np.array(pts, dtype=np.float32)
        min_d2 = max(12.0, (min(w, h) * 0.032) ** 2)
        kept = []
        for p in pts_arr:
            if not kept:
                kept.append(p)
            else:
                k_arr = np.array(kept)
                if np.min(np.sum((k_arr - p) ** 2, axis=1)) >= min_d2:
                    kept.append(p)
        pts_arr = np.array(kept, dtype=np.float32)
    else:
        pts_arr = np.zeros((0, 2), dtype=np.float32)

    # Attempt Delaunay triangulation; keep EVERY triangle touching the dilated mask (hits >= 1 -> zero curl clipping!)
    tris = []
    if len(pts_arr) >= 4:
        try:
            tri = Delaunay(pts_arr)
            for s in tri.simplices:
                p0, p1, p2 = pts_arr[s[0]], pts_arr[s[1]], pts_arr[s[2]]
                probes = [
                    (p0 + p1 + p2) / 3.0,
                    (p0 + p1) * 0.5,
                    (p1 + p2) * 0.5,
                    (p2 + p0) * 0.5,
                    p0 * 0.6 + (p1 + p2) * 0.2,
                    p1 * 0.6 + (p0 + p2) * 0.2,
                    p2 * 0.6 + (p0 + p1) * 0.2,
                ]
                hits = 0
                for pr in probes:
                    ix = int(np.clip(round(pr[0]), 0, w - 1))
                    iy = int(np.clip(round(pr[1]), 0, h - 1))
                    if dilated[iy, ix] > 0:
                        hits += 1
                if hits >= 1:
                    tris.append([int(s[0]), int(s[1]), int(s[2])])
        except Exception:
            tris = []

    if len(tris) < 2:
        # Clean regular grid fallback (for tiny pins/highlights/lines)
        gc = max(2, min(target_cols, 4))
        gr = max(2, min(target_rows, 4))
        pts_list = []
        for r in range(gr + 1):
            for c in range(gc + 1):
                pts_list.append([c * (w / gc), r * (h / gr)])
        pts_arr = np.array(pts_list, dtype=np.float32)
        tris = []
        for r in range(gr):
            for c in range(gc):
                i0 = r * (gc + 1) + c
                i1 = i0 + 1
                i2 = i0 + gc + 1
                i3 = i2 + 1
                tris.append([i0, i2, i1])
                tris.append([i1, i2, i3])

    verts_flat = []
    uvs_flat = []
    inv_w = 1.0 / max(1, w)
    inv_h = 1.0 / max(1, h)
    for px, py in pts_arr:
        verts_flat.append(round(float(x0 + px), 2))
        verts_flat.append(round(float(y0 + py), 2))
        u = u0 + (px * inv_w) * (u1 - u0)
        v = v0 + (py * inv_h) * (v1 - v0)
        uvs_flat.append(round(float(u), 5))
        uvs_flat.append(round(float(v), 5))

    tris_flat = [int(idx) for t in tris for idx in t]
    return {"verts": verts_flat, "uvs": uvs_flat, "tris": tris_flat}


def find_barycentric_pin(parent_mesh: dict, target_pt: tuple[float, float]) -> dict | None:
    """
    Find the exact triangle index and barycentric weights (w0, w1, w2) on `parent_mesh`
    containing (or closest to) `target_pt = (tx, ty)` for zero-drift Surface Pinning.
    """
    verts = np.array(parent_mesh["verts"], dtype=np.float64).reshape(-1, 2)
    tris = np.array(parent_mesh["tris"], dtype=np.int32).reshape(-1, 3)
    if len(tris) == 0:
        return None

    tx, ty = target_pt
    best_pin = None
    best_dist = 1e18

    for t_idx, (i0, i1, i2) in enumerate(tris):
        x0, y0 = verts[i0]
        x1, y1 = verts[i1]
        x2, y2 = verts[i2]
        denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(denom) < 1e-6:
            continue
        w0 = ((y1 - y2) * (tx - x2) + (x2 - x1) * (ty - y2)) / denom
        w1 = ((y2 - y0) * (tx - x2) + (x0 - x2) * (ty - y2)) / denom
        w2 = 1.0 - w0 - w1
        if w0 >= -0.02 and w1 >= -0.02 and w2 >= -0.02:
            # Clamp slightly & renormalize
            w0, w1, w2 = max(0.0, w0), max(0.0, w1), max(0.0, w2)
            s = w0 + w1 + w2
            return {"tri": int(t_idx), "w0": round(w0 / s, 5), "w1": round(w1 / s, 5), "w2": round(w2 / s, 5)}
        cx = (x0 + x1 + x2) / 3.0
        cy = (y0 + y1 + y2) / 3.0
        d = (tx - cx) ** 2 + (ty - cy) ** 2
        if d < best_dist and abs(denom) >= 25.0:
            best_dist = d
            best_pin = {"tri": int(t_idx), "w0": 0.33333, "w1": 0.33333, "w2": 0.33334}

    return best_pin


def build_surface_cage(parent_mesh: dict, child_mesh: dict) -> list | None:
    """
    Per-Vertex Surface Cage Binding (Round 18):
    For EVERY vertex (tx, ty) of `child_mesh`, compute its exact enclosing (or nearest non-degenerate
    extrapolated affine) triangle index and barycentric weights [tri, w0, w1] on `parent_mesh`.
    Guarantees 100% authentic 2.5D perspective foreshortening, quadratic bend, and shear inheritance!
    """
    p_verts = np.array(parent_mesh["verts"], dtype=np.float64).reshape(-1, 2)
    p_tris = np.array(parent_mesh["tris"], dtype=np.int32).reshape(-1, 3)
    c_verts = np.array(child_mesh["verts"], dtype=np.float64).reshape(-1, 2)
    if len(p_tris) == 0 or len(c_verts) == 0:
        return None

    # Precompute parent triangle geometry & centroids for fast vectorized lookup
    v0 = p_verts[p_tris[:, 0]]
    v1 = p_verts[p_tris[:, 1]]
    v2 = p_verts[p_tris[:, 2]]
    denom = (v1[:, 1] - v2[:, 1]) * (v0[:, 0] - v2[:, 0]) + (v2[:, 0] - v1[:, 0]) * (v0[:, 1] - v2[:, 1])
    valid = np.abs(denom) >= 25.0
    if not valid.any():
        valid = np.abs(denom) >= 1e-4
    valid_idx = np.where(valid)[0]
    if len(valid_idx) == 0:
        return None

    v0_v, v1_v, v2_v, den_v = v0[valid_idx], v1[valid_idx], v2[valid_idx], denom[valid_idx]
    cent_v = (v0_v + v1_v + v2_v) / 3.0

    cage_flat = []
    for tx, ty in c_verts:
        w0 = ((v1_v[:, 1] - v2_v[:, 1]) * (tx - v2_v[:, 0]) + (v2_v[:, 0] - v1_v[:, 0]) * (ty - v2_v[:, 1])) / den_v
        w1 = ((v2_v[:, 1] - v0_v[:, 1]) * (tx - v2_v[:, 0]) + (v0_v[:, 0] - v2_v[:, 0]) * (ty - v2_v[:, 1])) / den_v
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        if inside.any():
            hit = int(np.where(inside)[0][0])
            bw0, bw1, bw2 = max(0.0, float(w0[hit])), max(0.0, float(w1[hit])), max(0.0, float(w2[hit]))
            s = bw0 + bw1 + bw2
            cage_flat.extend([int(valid_idx[hit]), round(bw0 / s, 5), round(bw1 / s, 5)])
        else:
            # Nearest non-degenerate triangle with clamped affine extrapolation (preserves exact scale & shear!)
            d2 = (cent_v[:, 0] - tx) ** 2 + (cent_v[:, 1] - ty) ** 2
            hit = int(np.argmin(d2))
            bw0 = float(np.clip(w0[hit], -1.5, 2.5))
            bw1 = float(np.clip(w1[hit], -1.5, 2.5))
            cage_flat.extend([int(valid_idx[hit]), round(bw0, 5), round(bw1, 5)])
    return cage_flat


def compute_multiview_flow_fields(roi_head_rgb: np.ndarray, mv_paths: dict[str, str], head_box: list[int]) -> dict[str, np.ndarray]:
    """
    Compute regularized Farneback dense optical flow from `roi_head` -> 4 multiview head renders
    (yawL, yawR, pitchU, pitchD), scaled to 4K head ROI coordinates.
    Returns dict[key] = float32 flow field of shape (rh, rw, 2) in 4K pixel deltas.
    """
    x0, y0, x1, y1 = head_box
    rw, rh = x1 - x0, y1 - y0
    work_sz = 512
    ref_small = cv2.resize(roi_head_rgb, (work_sz, work_sz), interpolation=cv2.INTER_AREA)
    ref_gray = cv2.cvtColor(ref_small, cv2.COLOR_RGB2GRAY)

    fields = {}
    scale_x = rw / float(work_sz)
    scale_y = rh / float(work_sz)

    for key, p in mv_paths.items():
        mv_im = np.array(Image.open(p).convert("RGB"))
        mv_small = cv2.resize(mv_im, (work_sz, work_sz), interpolation=cv2.INTER_AREA)
        mv_gray = cv2.cvtColor(mv_small, cv2.COLOR_RGB2GRAY)

        flow = cv2.calcOpticalFlowFarneback(
            ref_gray, mv_gray, None,
            pyr_scale=0.5, levels=5, winsize=29,
            iterations=5, poly_n=7, poly_sigma=1.5,
            flags=0,
        )
        # Heavy Gaussian regularization prevents hair-strand foldover while capturing true 3D contour shift!
        fx = cv2.GaussianBlur(flow[:, :, 0], (0, 0), sigmaX=14) * scale_x
        fy = cv2.GaussianBlur(flow[:, :, 1], (0, 0), sigmaX=14) * scale_y

        # Remove global translation offset so optical flow stores PURE 3D perspective residual
        # (since xformHead already handles clean rigid parallax, keeping residual smooth & fold-free!)
        fx -= np.median(fx[160:360, 160:360]) * 0.65
        fy -= np.median(fy[160:360, 160:360]) * 0.65

        # Cap displacement to prevent ArtMesh triangle inversion
        max_px = 42.0
        mag = np.hypot(fx, fy)
        over = mag > max_px
        fx[over] *= max_px / (mag[over] + 1e-6)
        fy[over] *= max_px / (mag[over] + 1e-6)

        # Store at 512x512 resolution (sampled bilinearly per vertex)
        fields[key] = np.stack([fx, fy], axis=-1).astype(np.float32)

    return fields


def sample_vertex_keyforms(verts_flat: list[float], fields: dict[str, np.ndarray], head_box: list[int], strength: float = 0.55) -> dict:
    """Sample optical-flow 9-axis keyform deltas for every vertex of a head-group ArtMesh."""
    x0, y0, x1, y1 = head_box
    rw, rh = x1 - x0, y1 - y0
    v_arr = np.array(verts_flat, dtype=np.float32).reshape(-1, 2)
    out = {}
    for key, fld in fields.items():
        fh, fw, _ = fld.shape
        deltas = []
        for vx, vy in v_arr:
            nx = np.clip((vx - x0) / max(1, rw), 0.0, 0.999) * (fw - 1)
            ny = np.clip((vy - y0) / max(1, rh), 0.0, 0.999) * (fh - 1)
            ix, iy = int(nx), int(ny)
            dx = float(fld[iy, ix, 0]) * strength
            dy = float(fld[iy, ix, 1]) * strength
            deltas.append(round(dx, 2))
            deltas.append(round(dy, 2))
        out[key] = deltas
    return out


def dilate_rgb_edges(rgba: np.ndarray, iters: int = 6) -> np.ndarray:
    """
    Straight-alpha RGB edge dilation (color decontamination):
    Extends valid opaque RGB colors outward into adjacent alpha=0 pixels so
    WebGL bilinear filtering NEVER blends black (0,0,0) into sprite edges!
    """
    out = rgba.copy()
    a = out[:, :, 3]
    valid = (a > 12).astype(np.uint8)
    if not valid.any() or valid.all():
        return out
    rgb = out[:, :, :3].astype(np.float32)
    k = np.ones((3, 3), np.float32)
    for _ in range(iters):
        cur_valid = valid.astype(np.float32)
        cnt = cv2.filter2D(cur_valid, -1, k, borderType=cv2.BORDER_REPLICATE)
        need = (valid == 0) & (cnt > 0.5)
        if not need.any():
            break
        for c in range(3):
            s = cv2.filter2D(rgb[:, :, c] * cur_valid, -1, k, borderType=cv2.BORDER_REPLICATE)
            rgb[:, :, c][need] = s[need] / cnt[need]
        valid[need] = 1
    out[:, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    return out


class TextureAtlasPacker:
    """Shelf packer targeting 2048x2048 RGBA WebGL2 atlases with 8px gutter, RGB bleed dilation & half-texel UV inset."""
    def __init__(self, atlas_size: int = 2048, pad: int = 10):
        self.size = atlas_size
        self.pad = pad
        self.pages = []
        self._new_page()

    def _new_page(self):
        self.pages.append({
            "img": np.zeros((self.size, self.size, 4), dtype=np.uint8),
            "x": self.pad,
            "y": self.pad,
            "row_h": 0,
        })

    def pack(self, crop_rgba: np.ndarray, max_dim: int = 1024, *, coverage_filter: bool = False) -> tuple[int, list[float]]:
        # Decontaminate transparent RGB edges BEFORE downscaling so INTER_AREA NEVER mixes black (0,0,0) into edges!
        decont = dilate_rgb_edges(crop_rgba, iters=6)
        h, w, _ = decont.shape
        if max(w, h) > max_dim:
            sc = max_dim / float(max(w, h))
            nw = max(2, int(round(w * sc)))
            nh = max(2, int(round(h * sc)))
            if coverage_filter:
                # Integrate the covered RGB only. Store straight RGB for the
                # existing renderer and extend the gutter after filtering.
                alpha = crop_rgba[:, :, 3].astype(np.float32)
                color = crop_rgba[:, :, :3] * alpha[:, :, None]
                avg = cv2.resize(alpha, (nw, nh), interpolation=cv2.INTER_AREA)
                total = cv2.resize(color, (nw, nh), interpolation=cv2.INTER_AREA)
                rgb_ds = np.rint(total / np.maximum(avg[:, :, None], 1e-6)).clip(0, 255).astype(np.uint8)
                a_ds = np.rint(avg).astype(np.uint8)
            else:
                rgb_ds = cv2.resize(decont[:, :, :3], (nw, nh), interpolation=cv2.INTER_AREA)
                a_ds = cv2.resize(decont[:, :, 3], (nw, nh), interpolation=cv2.INTER_AREA)
            tex = np.dstack([rgb_ds, a_ds])
        else:
            tex = decont.copy()
            nw, nh = w, h

        # Add 2px transparent border around sprite + 4px straight-alpha RGB dilation (zero dark halo or 1px box line!)
        b = 2
        padded = np.zeros((nh + b * 2, nw + b * 2, 4), dtype=np.uint8)
        padded[b : b + nh, b : b + nw] = tex
        padded = dilate_rgb_edges(padded, iters=4)
        pw, ph = nw + b * 2, nh + b * 2

        for p_idx, page in enumerate(self.pages):
            if page["x"] + pw + self.pad <= self.size and page["y"] + ph + self.pad <= self.size:
                return self._place(p_idx, page, padded, pw, ph, b, nw, nh)
            next_y = page["y"] + page["row_h"] + self.pad
            if next_y + ph + self.pad <= self.size and self.pad + pw + self.pad <= self.size:
                page["x"] = self.pad
                page["y"] = next_y
                page["row_h"] = 0
                return self._place(p_idx, page, padded, pw, ph, b, nw, nh)

        self._new_page()
        p_idx = len(self.pages) - 1
        return self._place(p_idx, self.pages[p_idx], padded, pw, ph, b, nw, nh)

    def _place(self, p_idx: int, page: dict, padded: np.ndarray, pw: int, ph: int, b: int, nw: int, nh: int) -> tuple[int, list[float]]:
        px, py = page["x"], page["y"]
        page["img"][py : py + ph, px : px + pw] = padded
        page["x"] += pw + self.pad
        page["row_h"] = max(page["row_h"], ph)
        inv = 1.0 / self.size
        # Half-texel UV inset strictly inside the active sprite interior (eliminates all 1px UV-clamp hairline lines!)
        u0 = (px + b + 0.5) * inv
        v0 = (py + b + 0.5) * inv
        u1 = (px + b + nw - 0.5) * inv
        v1 = (py + b + nh - 0.5) * inv
        return p_idx, [u0, v0, u1, v1]
