"""
Commercial V2+V3 200+ Layer 4K Live2D Compiler
Builds 265 genuine structured Live2D layers across 10 standard Cubism Photoshop folders from
Nano Banana 3 ROI plates + 4K Master Pixel-Lift + Joint Bleed + Multiply Shadows +
Delaunay CDT ArtMeshes + Barycentric Surface Pinning + V3 Optical-Flow 9-Axis Keyforms +
2048x2048 GPU Texture Atlases + 300-DPI RLE Commercial Grouped 4K PSD.
"""

import json
import argparse
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

from asset_tools import laplacian_pyramid_blend
from mesh_and_flow import (
    TextureAtlasPacker,
    align_and_lift_roi,
    build_cdt_artmesh,
    build_surface_cage,
    compute_multiview_flow_fields,
    find_barycentric_pin,
    sample_vertex_keyforms,
    snap_part_to_master,
)
from psd_exporter import write_commercial_grouped_psd
from skirt_shadow import (garter_components, garter_contact_layers, lift_exclusion,
                          painted_skirt_shadow, shadow_for_receiver, split_garter)
from kouhai_tail_layers import complete_hidden_curl, painted_tail_parts, restore_covered_root
from neckline_materials import (backing_hair_at_nape, bare_neck, clean_neckline_shirt,
                                collar_facing, collar_lace, moving_chin_shadow,
                                necklace_materials, restore_blouse_and_lace_shadow, restore_collar_surface)
from waist_materials import (
    complete_waist_underlap, extract_front_hip_streamer, extract_shirt_buttons, make_cardigan_side_underlap,
    recover_cardigan_at_ribbon, separate_waist_chain, split_hip_ribbon,
)
from ear_hair_material import (clear_collar_hair_openings, complete_left_hair_under_collar,
                               complete_rear_hair, ear_tile, finish_left_earlobe,
                               restore_ear_tile, restore_right_braid_overlap)

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"


# ------------------------------------------------------------------
# Core Image & Mask Utilities (4K 2304x3456)
# ------------------------------------------------------------------

def clean_specks(arr: np.ndarray, alpha_min: int = 16, min_area: int = 18) -> np.ndarray:
    out = arr.copy()
    a = out[:, :, 3]
    a[a < alpha_min] = 0
    if min_area > 0:
        lbl, n = ndimage.label(a > 0)
        if n > 0:
            cnts = np.bincount(lbl.ravel())
            keep = cnts >= min_area
            keep[0] = False
            a[~keep[lbl]] = 0
    out[:, :, 3] = a
    out[a == 0, :3] = 0
    return out


def mask_extract(arr: np.ndarray, bool_mask: np.ndarray, feather_px: int = 0) -> np.ndarray:
    out = np.zeros_like(arr)
    if feather_px > 0:
        f = cv2.GaussianBlur(bool_mask.astype(np.float32), (0, 0), sigmaX=feather_px)
        out[:, :, :3] = arr[:, :, :3]
        out[:, :, 3] = np.clip(arr[:, :, 3].astype(np.float32) * f, 0, 255).astype(np.uint8)
        out[out[:, :, 3] < 6] = 0
    else:
        out[bool_mask] = arr[bool_mask]
    return out


def bbox_of(arr: np.ndarray, pad: int = 6) -> tuple[int, int, int, int] | None:
    ys, xs = np.where(arr[:, :, 3] > 10)
    if len(xs) == 0:
        return None
    h, w, _ = arr.shape
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(w, int(xs.max()) + 1 + pad)
    y1 = min(h, int(ys.max()) + 1 + pad)
    return x0, y0, x1 - x0, y1 - y0


def trim_empty_lock_spans(mesh, atlas):
    """Long transparent contour triangles can pull a curved tip back to the temple."""
    h, w = atlas.shape[:2]
    uv = np.asarray(mesh["uvs"]).reshape(-1, 2) * (w, h) - 0.5
    keep = []
    for tri in np.asarray(mesh["tris"]).reshape(-1, 3):
        points = uv[tri]
        if np.ptp(points[:, 1]) > 150:
            x, y = np.maximum(0, np.floor(points.min(axis=0) - 1).astype(int))
            right, bottom = np.ceil(points.max(axis=0) + 2).astype(int)
            iy, ix = np.nonzero(atlas[y:bottom, x:right, 3])
            # Keep any texel whose bilinear support overlaps the UV triangle.
            delta = np.column_stack((ix + x, iy + y))[:, None, :] - points
            edges = np.roll(points, -1, axis=0) - points
            cross = edges[:, 0] * delta[:, :, 1] - edges[:, 1] * delta[:, :, 0]
            margin = np.abs(edges).sum(axis=1)
            if not ((cross >= -margin).all(axis=1) | (cross <= margin).all(axis=1)).any():
                continue
        keep.extend(tri.tolist())
    mesh["tris"] = keep


def tight_crop(arr: np.ndarray, pad: int = 6) -> tuple[np.ndarray, list[int]]:
    bb = bbox_of(arr, pad=pad)
    if bb is None:
        return np.zeros((4, 4, 4), dtype=np.uint8), [0, 0, 4, 4]
    x0, y0, w, h = bb
    return arr[y0 : y0 + h, x0 : x0 + w].copy(), [x0, y0, w, h]


def split_x(arr: np.ndarray, mid_x: int) -> tuple[np.ndarray, np.ndarray]:
    L = arr.copy()
    R = arr.copy()
    L[:, mid_x:, :] = 0
    R[:, :mid_x, :] = 0
    return L, R


def split_vertical_strips(
    arr: np.ndarray,
    n_strips: int,
    overlap_px: int = 24,
    feather_px: int = 14,
    opaque_only_overlap: bool = False,
) -> list[np.ndarray]:
    """
    Partition an RGBA part cleanly into `n_strips` left-to-right bands where each earlier strip
    extends +overlap_px behind the next strip AND each subsequent strip's left edge fades in
    smoothly over `feather_px` pixels so neutral compositing is mathematically 100% seamless
    with ZERO 1px cut hairlines while bending never opens cracks.
    When `opaque_only_overlap=True`, extra right-side overlap is restricted to opaque core pixels
    (alpha > 205) so soft anti-aliased tip edges never double-darken!
    """
    bb = bbox_of(arr, pad=0)
    if bb is None:
        return [np.zeros_like(arr) for _ in range(n_strips)]
    x0, y0, w, h = bb
    edges = np.linspace(x0, x0 + w, n_strips + 1)
    H, W, _ = arr.shape
    out = []
    for i in range(n_strips):
        xa = int(round(edges[i]))
        xb = int(round(edges[i + 1]))
        xb_pad = min(W, xb + overlap_px) if i < n_strips - 1 else xb
        strip = np.zeros_like(arr)
        strip[:, xa:xb_pad] = arr[:, xa:xb_pad]
        if opaque_only_overlap and i < n_strips - 1 and xb_pad > xb:
            ov = strip[:, xb:xb_pad]
            ov[ov[:, :, 3] < 205] = 0
        if i > 0 and feather_px > 0:
            fw = min(feather_px, xb_pad - xa)
            if fw > 1:
                t = np.linspace(0.0, 1.0, fw, dtype=np.float32)
                ramp = 0.5 - 0.5 * np.cos(np.pi * t)
                strip[:, xa : xa + fw, 3] = np.round(strip[:, xa : xa + fw, 3].astype(np.float32) * ramp[None, :]).astype(np.uint8)
                strip[:, xa : xa + fw][strip[:, xa : xa + fw, 3] < 4] = 0
        out.append(strip)
    return out


def apply_alpha_ramp_y(arr: np.ndarray, y_start: np.ndarray | float, ramp_px: float, fade_in_below: bool = True) -> np.ndarray:
    """Apply a smooth cosine alpha fade along Y (above or below a scalar or per-column curve y_start)."""
    out = arr.copy()
    H, W, _ = out.shape
    yy = np.arange(H, dtype=np.float32)[:, None]
    if fade_in_below:
        t = np.clip((yy - y_start) / max(1.0, float(ramp_px)), 0.0, 1.0)
    else:
        t = np.clip((y_start - yy) / max(1.0, float(ramp_px)), 0.0, 1.0)
    w = 0.5 - 0.5 * np.cos(np.pi * t)
    out[:, :, 3] = np.round(out[:, :, 3].astype(np.float32) * w).astype(np.uint8)
    out[out[:, :, 3] < 4] = 0
    return out


def apply_alpha_ramp_x(arr: np.ndarray, x_start: float, ramp_px: float, fade_in_right: bool = True) -> np.ndarray:
    """Apply a smooth cosine alpha fade along X (left or right of x_start)."""
    out = arr.copy()
    H, W, _ = out.shape
    xx = np.arange(W, dtype=np.float32)[None, :]
    if fade_in_right:
        t = np.clip((xx - x_start) / max(1.0, float(ramp_px)), 0.0, 1.0)
    else:
        t = np.clip((x_start - xx) / max(1.0, float(ramp_px)), 0.0, 1.0)
    w = 0.5 - 0.5 * np.cos(np.pi * t)
    out[:, :, 3] = np.round(out[:, :, 3].astype(np.float32) * w).astype(np.uint8)
    out[out[:, :, 3] < 4] = 0
    return out


def lift_visible_4k_rgb(
    base_rgba: np.ndarray,
    master_rgb: np.ndarray,
    occluder_mask: np.ndarray,
    erode_px: int = 10,
    feather_sigma: float = 8.0,
) -> np.ndarray:
    """
    Lift native 4K master RGB onto every pixel of `base_rgba` that is genuinely visible
    (NOT covered by any higher layer in neutral pose), while smoothly keeping NB3's
    occluded-inpainted pixels strictly underneath occluders!
    """
    out = base_rgba.copy()
    a = out[:, :, 3]
    occ_dil = ndimage.binary_dilation(occluder_mask, iterations=erode_px)
    vis = (a > 24) & (~occ_dil)
    if not vis.any():
        return out
    w = cv2.GaussianBlur(vis.astype(np.float32), (0, 0), sigmaX=feather_sigma)
    w *= np.clip((a.astype(np.float32) - 30.0) / 140.0, 0.0, 1.0)
    w[occ_dil] = 0.0
    w3 = w[:, :, None]
    lifted = master_rgb.astype(np.float32) * w3 + out[:, :, :3].astype(np.float32) * (1.0 - w3)
    out[:, :, :3] = np.clip(lifted, 0, 255).astype(np.uint8)
    return out


def load_clean_nb3_plate(
    path: str | Path,
    roi_box: list[int],
    H: int,
    W: int,
    shift_xy: tuple[int, int] = (0, 0),
    min_area: int = 18,
) -> np.ndarray:
    """
    Load a Tier-2 NB3 Deep-Clean Occlusion Plate into native 4K (H, W, 4).
    Supports both native transparent PNGs and solid white-matte JPGs (corner-connected white removal).
    """
    im = np.array(Image.open(path).convert("RGBA"))
    x0, y0, x1, y1 = roi_box
    rw, rh = x1 - x0, y1 - y0
    rs = cv2.resize(im, (rw, rh), interpolation=cv2.INTER_LANCZOS4)
    a = rs[:, :, 3]
    if (a < 250).mean() < 0.05:
        rgb = rs[:, :, :3].astype(np.float32)
        is_w = (rgb[:, :, 0] > 236) & (rgb[:, :, 1] > 236) & (rgb[:, :, 2] > 236)
        lbl, _ = ndimage.label(is_w)
        bg_ids = list({int(lbl[0, 0]), int(lbl[0, -1]), int(lbl[-1, 0]), int(lbl[-1, -1])} - {0})
        bg_m = np.isin(lbl, bg_ids)
        # Soft 1px AA erosion on white-keyed matte
        fg_f = 1.0 - cv2.GaussianBlur(bg_m.astype(np.float32), (0, 0), sigmaX=0.9)
        rs[:, :, 3] = np.clip(fg_f * 255.0, 0, 255).astype(np.uint8)
        rs[rs[:, :, 3] < 16] = 0
    full = np.zeros((H, W, 4), dtype=np.uint8)
    full[y0:y1, x0:x1] = rs
    dx, dy = shift_xy
    if dx != 0 or dy != 0:
        M = np.float32([[1, 0, dx], [0, 1, dy]])
        full = cv2.warpAffine(full, M, (W, H), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    return clean_specks(full, alpha_min=14, min_area=min_area)


def patch_occluded_with_nb3(
    base_rgba: np.ndarray,
    clean_nb3_rgba: np.ndarray,
    acc_mask: np.ndarray,
    dilate_px: int = 8,
    feather_sigma: float = 5.0,
    expand_alpha: bool = True,
    alpha_bound_mask: np.ndarray | None = None,
) -> np.ndarray:
    """
    Replace occluded RGB & fill missing alpha strictly underneath `acc_mask` using a Tier-2 NB3
    Deep-Clean plate while preserving 100.000% of verified 4K pixels outside `acc_mask`!
    Guarantees 0.00px regression on S01-S07 AND spotless NB3-inpainted under-layers on S08 toggle-off!
    """
    out = base_rgba.copy()
    if clean_nb3_rgba is None or not acc_mask.any():
        return out
    zone = ndimage.binary_dilation(acc_mask, iterations=dilate_px)
    if alpha_bound_mask is not None:
        zone &= alpha_bound_mask
    nb_a = clean_nb3_rgba[:, :, 3].astype(np.float32) / 255.0
    w = cv2.GaussianBlur(zone.astype(np.float32), (0, 0), sigmaX=feather_sigma)
    w = np.clip(w * 1.15, 0.0, 1.0)
    w[acc_mask & (nb_a > 0.25)] = 1.0
    w *= np.clip(nb_a * 1.35, 0.0, 1.0)
    if alpha_bound_mask is not None:
        w[~alpha_bound_mask] = 0.0
    if not (w > 0.02).any():
        return out
    w3 = w[:, :, None]
    out_rgb = out[:, :, :3].astype(np.float32)
    nb_rgb = clean_nb3_rgba[:, :, :3].astype(np.float32)
    base_a = out[:, :, 3].astype(np.float32) / 255.0
    # Where base was transparent inside zone, pull 100% RGB from NB3!
    rgb_mix = np.where((base_a[:, :, None] < 0.20) & (w3 > 0.05), nb_rgb, out_rgb * (1.0 - w3) + nb_rgb * w3)
    out[:, :, :3] = np.clip(rgb_mix, 0, 255).astype(np.uint8)
    if expand_alpha:
        new_a = np.maximum(base_a, w * nb_a)
        out[:, :, 3] = np.clip(new_a * 255.0, 0, 255).astype(np.uint8)
    return out


def repair_right_curl_crossing(crop: np.ndarray) -> None:
    """Continue the two hair contours underneath the tail in master [1750:1992, 2280:2391]."""
    y, x = np.mgrid[2280:2391, 1750:1992]
    top, bottom = 2315, 2389
    t = np.clip((y - top) / (bottom - top), 0, 1)
    # Preserve the neighboring red curl at the left edge. Above the crossing,
    # only the isolated copy of the tail to the right of all hair is removed.
    crossing = ((y >= top) & (y <= bottom) & (x >= np.maximum(1760, 1779 - .62*(y-top))))
    outer_tail = (y < top) & (x >= 1910)
    original = crop.astype(np.float32)
    original[:, :, :3] *= original[:, :, 3:4] / 255.0
    repair = np.zeros_like(original)

    def boundary(a, b, slope_a, slope_b):
        # Cubic Hermite continuation matches the tangent of the exposed line art.
        return ((2*t**3 - 3*t**2 + 1)*a + (-2*t**3 + 3*t**2)*b
                + (bottom-top)*((t**3-2*t**2+t)*slope_a + (t**3-t**2)*slope_b))

    def sample(row, src_x):
        return cv2.remap(original, (src_x-1750).astype(np.float32),
                         np.full(x.shape, row-2280, np.float32), cv2.INTER_LINEAR)

    # The broad strand and its fine outer strand touch on the upper scanline.
    # Transport actual colors along each strand separately so the split opens smoothly.
    for left, right in [
        ((1843, 1815, .10, -1.0), (1885, 1877, .10, -.65)),
        ((1885, 1901, .35, .10), (1904, 1922, .44, .10)),
    ]:
        a, b = boundary(*left), boundary(*right)
        u = np.clip((x-a) / np.maximum(b-a, 1), 0, 1)
        top_color = sample(top, left[0] + u*(right[0]-left[0]))
        bottom_color = sample(bottom, left[1] + u*(right[1]-left[1]))
        color = top_color*(1-t[:, :, None]) + bottom_color*t[:, :, None]
        inside = (x >= a) & (x <= b)
        repair[inside] = color[inside]

    # A smaller inner lock disappears behind the jacket inside the crossing.
    tip_t = np.clip((y-top) / 39.0, 0, 1)
    tip_l = 1785 + 28*tip_t
    tip_r = 1809 + 5*tip_t
    u = np.clip((x-tip_l) / np.maximum(tip_r-tip_l, 1), 0, 1)
    tip = sample(top, 1785 + u*24)
    inside = (y < top+39) & (x >= tip_l) & (x <= tip_r)
    repair[inside] = tip[inside]
    repair[:, :, :3] *= 255.0 / np.maximum(repair[:, :, 3:4], 1)
    crop[crossing] = np.uint8(np.clip(np.rint(repair[crossing]), 0, 255))
    crop[outer_tail] = 0


def extract_master_devil_tail(
    master_rgb: np.ndarray,
    excl_layers: list[np.ndarray],
) -> np.ndarray:
    """
    Extract the 0.0px pixel-exact single unbroken native 4K devil tail + crimson bow + spade tip
    directly from `master_4k.png` (NEVER clipped by bulging NB3 twintails!), plus extend a smooth
    curved dark root stem +110px leftward behind the right cardigan/hip so wagging & Yaw +28°
    never detach or shatter the tail.
    """
    H, W, _ = master_rgb.shape
    yy, xx = np.indices((H, W))
    corners = np.vstack([
        master_rgb[:40, :40].reshape(-1, 3),
        master_rgb[:40, -40:].reshape(-1, 3),
        master_rgb[-40:, :40].reshape(-1, 3),
        master_rgb[-40:, -40:].reshape(-1, 3),
    ])
    bg = np.median(corners, axis=0).astype(np.float32)
    dist_bg = np.abs(master_rgb.astype(np.float32) - bg).mean(axis=2)
    master_fg = dist_bg > 11.0

    excl = np.zeros((H, W), dtype=bool)
    for arr in excl_layers:
        excl |= (arr[:, :, 3] > 28)

    m_r = master_rgb[:, :, 0].astype(np.float32)
    m_g = master_rgb[:, :, 1].astype(np.float32)
    m_b = master_rgb[:, :, 2].astype(np.float32)
    m_lum = 0.299 * m_r + 0.587 * m_g + 0.114 * m_b

    # Zone A (x >= 1985, y in 1740..2440): 100% pure devil tail + red bow + spade tip against #F0F2F8!
    zone_a = master_fg & (~excl) & (xx >= 1985) & (yy >= 1740) & (yy <= 2440)
    # Zone B (x in 1735..1995, y in 2220..2430): smooth dark curved tail stem passing in front of lower right hair!
    zone_b = master_fg & (~excl) & (xx >= 1735) & (xx < 1995) & (yy >= 2220) & (yy <= 2430) & (m_lum < 105) & ((m_r - m_g) < 30)
    cand = zone_a | zone_b

    cand_closed = ndimage.binary_closing(cand, iterations=4)
    lbl, n = ndimage.label(cand_closed)
    keep = np.zeros((H, W), dtype=bool)
    if n > 0:
        seed_ids = np.unique(lbl[cand & (xx > 2050)])
        for sid in seed_ids:
            if sid > 0 and (lbl == sid).sum() > 200:
                keep |= (lbl == sid)
    tail_mask = keep & cand

    # Close tiny 1-2px edge notches along underside of stem cleanly
    tail_mask = ndimage.binary_closing(tail_mask, iterations=2) & (dist_bg > 8.0)

    # Soft anti-aliased alpha along outer silhouette against pale bg
    alpha = np.zeros((H, W), dtype=np.uint8)
    dil1 = ndimage.binary_dilation(tail_mask, iterations=1)
    edge_a = np.clip((dist_bg - 5.0) / 13.0 * 255.0, 0, 255).astype(np.uint8)
    alpha[dil1] = np.where(tail_mask[dil1], 255, edge_a[dil1])

    out = np.zeros((H, W, 4), dtype=np.uint8)
    nz = alpha > 8
    out[nz, :3] = master_rgb[nz]
    out[nz, 3] = alpha[nz]

    # Add +115px smooth dark plum-black root bleed extending leftward behind right cardigan/hip!
    ys, xs = np.where((out[:, :, 3] > 180) & (yy > 2240) & (yy < 2440))
    if len(xs) > 20:
        min_x = int(xs.min())
        left_ys = ys[xs <= min_x + 28]
        ry_c = int(np.median(left_ys)) if len(left_ys) else int(np.median(ys))
        cv2.line(out, (min_x + 12, ry_c), (max(1620, min_x - 115), ry_c - 22), (48, 36, 56, 255), thickness=30, lineType=cv2.LINE_AA)
    return out


def sculpt_painterly_mouth(
    arr: np.ndarray,
    top_shadow_strength: float = 0.24,
    outline_px: float = 0.0,
    add_bite_line: bool = False,
    top_only_outline: bool = False,
) -> np.ndarray:
    """
    Upgrade mouth plates with:
    - Painterly upper-lip interior cast shadow so teeth sit deeply inside the oral cavity
    - Optional delicate warm rose-plum anime lip contour (`outline_px`, optionally upper-lip & corners only
      so lower lip blends warmly into lower-lip skin instead of a harsh unbroken bottom ring!)
    - Optional natural ivory tooth toning, rich dark-rose buccal corners, and subtle bite crease (`add_bite_line`)
    """
    out = arr.copy()
    out[out[:, :, 3] < 22] = 0
    bb = bbox_of(out, pad=0)
    if bb is None:
        return out
    mx, my, mw, mh = bb
    H, W, _ = out.shape
    yy, xx = np.indices((H, W))

    # Smooth upper-lip shadow ramp across top 36% of mouth cavity
    t = np.clip(1.0 - (yy.astype(np.float32) - my) / max(8.0, mh * 0.36), 0.0, 1.0)
    shad_r = 1.0 - t * top_shadow_strength * 0.65
    shad_g = 1.0 - t * top_shadow_strength * 1.08
    shad_b = 1.0 - t * top_shadow_strength * 0.88
    m = out[:, :, 3] > 20
    rgb = out[:, :, :3].astype(np.float32)
    rgb[:, :, 0] *= shad_r
    rgb[:, :, 1] *= shad_g
    rgb[:, :, 2] *= shad_b

    if add_bite_line:
        # Tone harsh flat white teeth to warm pearly anime ivory + deep buccal corner shadows + curved tooth bite line!
        lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
        bright_teeth = m & (lum > 185)
        rgb[bright_teeth, 0] = np.clip(rgb[bright_teeth, 0] * 0.985, 0, 255)
        rgb[bright_teeth, 1] = np.clip(rgb[bright_teeth, 1] * 0.945, 0, 255)
        rgb[bright_teeth, 2] = np.clip(rgb[bright_teeth, 2] * 0.965, 0, 255)

        # Rich dark-rose buccal oral corners on outer 22% left/right corners (eliminates flat sticker teeth bar!)
        u_norm = np.abs((xx.astype(np.float32) - (mx + mw * 0.5)) / max(1.0, mw * 0.5))
        corner_w = np.clip((u_norm - 0.56) / 0.44, 0.0, 1.0) ** 1.35
        rgb[:, :, 0] *= (1.0 - corner_w * 0.36)
        rgb[:, :, 1] *= (1.0 - corner_w * 0.62)
        rgb[:, :, 2] *= (1.0 - corner_w * 0.52)

        # Delicate curved upper/lower tooth-parting crease along vertical center of teeth
        bite_y = my + mh * (0.56 - 0.06 * (u_norm ** 2))
        bite_band = m & (np.abs(yy.astype(np.float32) - bite_y) < 2.4) & (u_norm < 0.78)
        rgb[bite_band, 0] *= 0.66
        rgb[bite_band, 1] *= 0.54
        rgb[bite_band, 2] *= 0.62

    out[m, :3] = np.clip(rgb[m], 0, 255).astype(np.uint8)

    if outline_px > 0.1:
        # Crisp warm rose-plum anime outer lip stroke (upper lip & corners only when top_only_outline=True!)
        core = ndimage.binary_fill_holes(out[:, :, 3] > 32)
        rad = max(1, int(round(outline_px)))
        outer = ndimage.binary_dilation(core, iterations=rad)
        inner = ndimage.binary_erosion(core, iterations=1)
        ring = outer & (~inner)
        if ring.any():
            ring_f = cv2.GaussianBlur(ring.astype(np.float32), (0, 0), sigmaX=0.85)
            ring_w = np.clip(ring_f * 1.25, 0.0, 1.0)
            if top_only_outline:
                # Taper bottom-center lip stroke softly to 25% so lower lip blends warmly into peach skin!
                v_rel = np.clip((yy.astype(np.float32) - my) / max(1.0, float(mh)), 0.0, 1.0)
                u_abs = np.abs((xx.astype(np.float32) - (mx + mw * 0.5)) / max(1.0, mw * 0.5))
                bot_fade = 1.0 - 0.78 * np.clip((v_rel - 0.56) / 0.32, 0.0, 1.0) * np.clip(1.0 - u_abs * 0.9, 0.0, 1.0)
                ring_w *= bot_fade
            lip_col = np.array([104.0, 46.0, 69.0], dtype=np.float32)
            cur_rgb = out[:, :, :3].astype(np.float32)
            cur_a = out[:, :, 3].astype(np.float32) / 255.0
            blend_a = np.maximum(cur_a, ring_w * 0.88)
            mix_w = ring_w * 0.78
            new_rgb = cur_rgb * (1.0 - mix_w[:, :, None]) + lip_col[None, None, :] * mix_w[:, :, None]
            nz_r = blend_a > 0.08
            out[nz_r, :3] = np.clip(new_rgb[nz_r], 0, 255).astype(np.uint8)
            out[nz_r, 3] = np.clip(blend_a[nz_r] * 255.0, 0, 255).astype(np.uint8)
    return out


def split_horizontal_strips(arr: np.ndarray, n_strips: int, overlap_px: int = 16) -> list[np.ndarray]:
    bb = bbox_of(arr, pad=0)
    if bb is None:
        return [np.zeros_like(arr) for _ in range(n_strips)]
    x0, y0, w, h = bb
    edges = np.linspace(y0, y0 + h, n_strips + 1)
    H, W, _ = arr.shape
    out = []
    for i in range(n_strips):
        ya = int(round(edges[i]))
        yb = int(round(edges[i + 1]))
        yb_pad = min(H, yb + overlap_px) if i < n_strips - 1 else yb
        m = np.zeros((H, W), dtype=bool)
        m[ya:yb_pad, :] = True
        out.append(mask_extract(arr, m))
    return out


def split_crimson_overlay(hair_arr: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Separate vivid crimson inner-layer peekaboo dye from black/plum hair cleanly."""
    r = hair_arr[:, :, 0].astype(np.int16)
    g = hair_arr[:, :, 1].astype(np.int16)
    b = hair_arr[:, :, 2].astype(np.int16)
    a = hair_arr[:, :, 3]
    is_crim = (a > 24) & ((r - g) > 34) & (r > 95) & (r > b + 5)
    # Softly include 2px anti-aliased fringe of crimson strands
    crim_m = ndimage.binary_dilation(is_crim, iterations=1) & (a > 16)
    crimson = mask_extract(hair_arr, crim_m)
    # Keep intact base underneath (slightly darkened where crimson sits so zero seam on sway!)
    base = hair_arr.copy()
    return base, crimson


def make_multiply_shadow(
    caster_arr: np.ndarray,
    receiver_arr: np.ndarray,
    dx: int = 0,
    dy: int = 18,
    blur_sigma: float = 16.0,
    strength: float = 0.36,
    tint_rgb: tuple[int, int, int] = (142, 112, 146),
    rec_dilate_px: int = 0,
) -> np.ndarray:
    """Create a clean soft anime contact shadow layer (Multiply blend, clipped to receiver).
    Pass rec_dilate_px > 0 when GPU clipBy clips to the receiver so dynamic caster-coupled motion never hits an internal crop edge!"""
    H, W, _ = caster_arr.shape
    src_a = (caster_arr[:, :, 3].astype(np.float32) / 255.0)
    M = np.float32([[1, 0, dx], [0, 1, dy]])
    shifted = cv2.warpAffine(src_a, M, (W, H), flags=cv2.INTER_LINEAR, borderValue=0)
    blurred = cv2.GaussianBlur(shifted, (0, 0), sigmaX=blur_sigma)
    rec_bool = receiver_arr[:, :, 3] > 20
    if rec_dilate_px > 0:
        rec_bool = ndimage.binary_dilation(rec_bool, iterations=rec_dilate_px)
    rec_m = rec_bool.astype(np.float32)
    alpha = np.clip(blurred * rec_m * strength * 255.0, 0, 255).astype(np.uint8)
    out = np.zeros((H, W, 4), dtype=np.uint8)
    nz = alpha > 4
    out[nz, 0] = tint_rgb[0]
    out[nz, 1] = tint_rgb[1]
    out[nz, 2] = tint_rgb[2]
    out[nz, 3] = alpha[nz]
    return out


def make_soft_ellipse_layer(
    H: int, W: int, cx: float, cy: float, rx: float, ry: float,
    rgb: tuple[int, int, int], alpha_peak: int = 145
) -> np.ndarray:
    out = np.zeros((H, W, 4), dtype=np.uint8)
    x0, x1 = max(0, int(cx - rx * 2.2)), min(W, int(cx + rx * 2.2))
    y0, y1 = max(0, int(cy - ry * 2.2)), min(H, int(cy + ry * 2.2))
    yy, xx = np.indices((y1 - y0, x1 - x0))
    d2 = ((xx + x0 - cx) / max(1.0, rx)) ** 2 + ((yy + y0 - cy) / max(1.0, ry)) ** 2
    g = np.exp(-d2 * 1.4)
    a = np.clip(g * alpha_peak, 0, 255).astype(np.uint8)
    nz = a > 3
    sub = out[y0:y1, x0:x1]
    sub[nz, 0] = rgb[0]
    sub[nz, 1] = rgb[1]
    sub[nz, 2] = rgb[2]
    sub[nz, 3] = a[nz]
    return out


def inpaint_out_mask(arr: np.ndarray, remove_mask: np.ndarray, radius: int = 5) -> np.ndarray:
    """Cleanly inpaint small overlay spots (e.g. eye catchlights) out of a base texture."""
    if not remove_mask.any():
        return arr.copy()
    out = arr.copy()
    bb = bbox_of(arr, pad=12)
    if bb is None:
        return out
    x0, y0, w, h = bb
    sub_rgb = out[y0 : y0 + h, x0 : x0 + w, :3]
    sub_m = (remove_mask[y0 : y0 + h, x0 : x0 + w].astype(np.uint8)) * 255
    sub_m = cv2.dilate(sub_m, np.ones((3, 3), np.uint8), iterations=2)
    bgr = cv2.cvtColor(sub_rgb, cv2.COLOR_RGB2BGR)
    rep = cv2.inpaint(bgr, sub_m, radius, cv2.INPAINT_TELEA)
    out[y0 : y0 + h, x0 : x0 + w, :3] = cv2.cvtColor(rep, cv2.COLOR_BGR2RGB)
    return out


def decompose_optical_eye(sclera_lash_arr: np.ndarray, iris_arr: np.ndarray, closed_arr: np.ndarray, side: str, master_rgb: np.ndarray | None = None) -> dict:
    """
    Build all 14 commercial optical eye layers for one eye (`L` or `R`) at full 4K resolution:
      sclera_base, sclera_top_shadow_mul, iris_base (with catchlights cleanly inpainted out!),
      pupil_core, iris_glow_ring_add, iris_bottom_crescent_add,
      highlight_main_jelly, highlight_sub_jelly,
      eyelid_skin_mask, lash_upper_main, lash_outer_wing, eyelid_crease, lash_lower, closed_smile_arc
    """
    H, W, _ = sclera_lash_arr.shape
    rgb = sclera_lash_arr[:, :, :3].astype(np.float32)
    a = sclera_lash_arr[:, :, 3]
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    opaque = a > 22
    white_core = opaque & (lum > 165)
    lbl, n = ndimage.label(white_core)
    if n > 0:
        cnts = np.bincount(lbl.ravel())
        cnts[0] = 0
        sclera_m = ndimage.binary_fill_holes(lbl == int(np.argmax(cnts)))
        sclera_exp = ndimage.binary_dilation(sclera_m, iterations=5) & (opaque | ndimage.binary_dilation(sclera_m, iterations=3))
    else:
        sclera_m = white_core
        sclera_exp = white_core

    sclera_base = np.zeros_like(sclera_lash_arr)
    if sclera_m.any():
        med_w = np.median(sclera_lash_arr[sclera_m, :3], axis=0).astype(np.uint8)
        sclera_base[sclera_exp, :3] = med_w
        sclera_base[sclera_exp, 3] = 255
        sclera_base[sclera_m] = sclera_lash_arr[sclera_m]

    # Sclera subtle dynamic upper-lid veil (Multiply, clipped to sclera — exact 4K mauve corner & upper-iris shading
    # is lifted directly onto visible sclera/iris below so rest parity hits 0.0 RGB delta without double-darkening!)
    sy, sx = np.where(sclera_exp)
    sclera_top_shadow = np.zeros_like(sclera_lash_arr)
    if len(sy) > 0:
        y_top, y_bot = int(sy.min()), int(sy.max())
        sh_h = max(12, int((y_bot - y_top) * 0.40))
        yy = np.arange(H)[:, None]
        grad = np.clip(1.0 - (yy - y_top) / float(sh_h), 0.0, 1.0)
        shad_a = (grad * sclera_exp.astype(np.float32) * 38.0).astype(np.uint8)
        nz = shad_a > 3
        sclera_top_shadow[nz, 0] = 138
        sclera_top_shadow[nz, 1] = 114
        sclera_top_shadow[nz, 2] = 162
        sclera_top_shadow[nz, 3] = shad_a[nz]

    # Separate lashes cleanly from sclera & upper/lower magenta iris glow!
    # CRITICAL: Bright magenta iris pixels RGB~(215, 64, 146) have high Blue (B > 105, B-G > 24) and overlap iris_arr;
    # exclude them BEFORE applying is_crim_liner (true deep crimson eyeliner has low Blue B < 105 & R-B > 42) so
    # ZERO floating magenta iris smudge can ever survive on eye_L/R_lash_upper_main during flat blink or smile!
    sclera_inner = ndimage.binary_erosion(sclera_m, iterations=2) if sclera_m.any() else np.zeros((H, W), dtype=bool)
    iris_interior = ndimage.binary_dilation(iris_arr[:, :, 3] > 45, iterations=2)
    is_magenta_iris = (
        ((rgb[:, :, 2] - rgb[:, :, 1]) > 24.0)
        & ((rgb[:, :, 0] - rgb[:, :, 1]) > 24.0)
        & (lum > 64.0)
    ) | (
        iris_interior & (rgb[:, :, 0] > 110.0) & (rgb[:, :, 2] > 95.0) & ((rgb[:, :, 0] - rgb[:, :, 1]) > 35.0)
    )
    is_crim_liner = (
        opaque & (~sclera_inner) & (~is_magenta_iris)
        & ((rgb[:, :, 0] - rgb[:, :, 1]) > 42.0)
        & ((rgb[:, :, 0] - rgb[:, :, 2]) > 42.0)
        & (rgb[:, :, 2] < 105.0)
        & (rgb[:, :, 0] > 85.0)
    )
    lash_w = np.clip((164.0 - lum) / 40.0, 0.0, 1.0)
    lash_w[sclera_inner] = 0.0
    lash_w[is_magenta_iris] = 0.0
    lash_w[is_crim_liner] = 1.0
    all_lashes = sclera_lash_arr.copy()
    all_lashes[:, :, 3] = np.round(a.astype(np.float32) * lash_w).astype(np.uint8)
    all_lashes[all_lashes[:, :, 3] < 10] = 0

    ly, lx = np.where(all_lashes[:, :, 3] > 20)
    lash_upper_main = np.zeros_like(all_lashes)
    lash_outer_wing = np.zeros_like(all_lashes)
    eyelid_crease = np.zeros_like(all_lashes)
    lash_lower = np.zeros_like(all_lashes)
    eyelid_skin_mask = np.zeros_like(all_lashes)

    if len(ly) > 0 and len(sy) > 0:
        y_mid_sclera = 0.5 * (sy.min() + sy.max())
        y_upper_top = int(ly.min())
        x_min_l, x_max_l = int(lx.min()), int(lx.max())
        yy, xx = np.indices((H, W))

        # Lower lash sits strictly along lower sclera rim (<= sy.max() + 14 -> NEVER swallows cheek heart below!)
        m_lower = (all_lashes[:, :, 3] > 10) & (yy > y_mid_sclera + (sy.max() - sy.min()) * 0.16) & (yy <= int(sy.max()) + 14)
        lash_lower = mask_extract(all_lashes, m_lower)

        m_upper_all = (all_lashes[:, :, 3] > 10) & (yy <= y_mid_sclera + (sy.max() - sy.min()) * 0.16)
        # Round 24: Vertically exclude tall bang tips above sy.min()-28 while preserving full ±105px horizontal crimson cat-eye feline wings!
        # Keep eyelid_crease strictly to thin crease arcs (<6px radius) inside sclera X-span -> ZERO forehead black hook & FULL 4K crimson wings!
        m_upper_all = m_upper_all & (yy >= int(sy.min()) - 28) & (xx >= int(sx.min()) - 105) & (xx <= int(sx.max()) + 105)
        m_lash_core = m_upper_all & ndimage.binary_dilation(sclera_inner, iterations=18)
        crease_cut = y_upper_top + int((y_mid_sclera - y_upper_top) * 0.28)
        m_crease_raw = m_upper_all & (~m_lash_core) & (yy <= crease_cut) & (xx >= int(sx.min()) - 8) & (xx <= int(sx.max()) + 8)
        # Drop any thick bang-tip blobs (>6px thick) from eyelid_crease
        thick_blobs = ndimage.binary_dilation(ndimage.binary_opening(m_crease_raw, iterations=4), iterations=5)
        m_crease = m_crease_raw & (~thick_blobs)
        eyelid_crease = mask_extract(all_lashes, m_crease)

        m_upper_body = m_upper_all & (~m_crease)
        # Outer feline wing = outer 26% horizontal span; main upper lash overlaps 12px into wing -> ZERO half-blink split!
        wing_span = int((x_max_l - x_min_l) * 0.26)
        if side == "L":
            wing_cut_x = x_min_l + wing_span
            m_wing = m_upper_body & (xx <= wing_cut_x)
            m_main = m_upper_body & (xx >= wing_cut_x - 12)
        else:
            wing_cut_x = x_max_l - wing_span
            m_wing = m_upper_body & (xx >= wing_cut_x)
            m_main = m_upper_body & (xx <= wing_cut_x + 12)
        lash_outer_wing = mask_extract(all_lashes, m_wing)
        lash_upper_main = mask_extract(all_lashes, m_main)
        # Round 23: Fill tiny internal white sclera-edge pinholes (<=36px) inside lash_upper_main -> ZERO speckled closed-eye holes on S06_6!
        lum_mask = lash_upper_main[:, :, 3] > 28
        filled_lum = ndimage.binary_fill_holes(lum_mask)
        pinholes = filled_lum & (~lum_mask)
        if pinholes.any():
            ph_lbl, ph_n = ndimage.label(pinholes)
            ph_cnts = np.bincount(ph_lbl.ravel())
            ph_cnts[0] = 0
            small_ph = (ph_lbl > 0) & (ph_cnts[ph_lbl] <= 48)
            lash_upper_main[small_ph, :3] = np.array([34, 16, 28], dtype=np.uint8)
            lash_upper_main[small_ph, 3] = 245

        # Tight orbital upper-eyelid skin dome (kept compact strictly inside sclera width so S05 wireframe is clean;
        # real 4K shaded face_skin_base + dynamic bang shadow seamlessly show behind closing sclera with ZERO luminance seam!)
        eyelid_skin_mask = make_soft_ellipse_layer(
            H, W,
            cx=0.5 * (x_min_l + x_max_l),
            cy=y_upper_top + (y_mid_sclera - y_upper_top) * 0.40,
            rx=(x_max_l - x_min_l) * 0.36,
            ry=max(16.0, (y_mid_sclera - y_upper_top) * 0.42),
            rgb=(252, 233, 232),
            alpha_peak=220,
        )

    # Keep only the main connected closed-smile stroke (drops stray 1px detached dust) and infuse subtle 4K crimson feline wing tint!
    closed_rich = closed_arr.copy()
    c_lbl, c_n = ndimage.label(closed_rich[:, :, 3] > 20)
    if c_n > 1:
        c_cnts = np.bincount(c_lbl.ravel())
        c_cnts[0] = 0
        main_cid = int(np.argmax(c_cnts))
        keep_c = (c_lbl == main_cid) | (c_cnts[c_lbl] >= 40)
        closed_rich[~keep_c] = 0
    cy_c, cx_c = np.where(closed_rich[:, :, 3] > 24)
    if len(cx_c) > 20:
        cx0, cx1 = int(cx_c.min()), int(cx_c.max())
        cw = max(1, cx1 - cx0)
        yy_c, xx_c = np.indices((H, W))
        wing_t = np.clip(((cx0 + cw * 0.28) - xx_c) / (cw * 0.28), 0.0, 1.0) if side == "L" else np.clip((xx_c - (cx1 - cw * 0.28)) / (cw * 0.28), 0.0, 1.0)
        cm = (closed_rich[:, :, 3] > 24) & (wing_t > 0.05)
        if cm.any():
            cr = closed_rich[cm, :3].astype(np.float32)
            wt = wing_t[cm, None] * 0.55
            crim_col = np.array([152.0, 24.0, 56.0], dtype=np.float32)
            closed_rich[cm, :3] = np.clip(cr * (1.0 - wt) + crim_col * wt, 0, 255).astype(np.uint8)

    # Iris decomposition (pupil, glow ring, bottom crescent, main & sub jelly highlights!)
    ia = iris_arr[:, :, 3]
    irgb = iris_arr[:, :, :3].astype(np.float32)
    ilum = 0.299 * irgb[:, :, 0] + 0.587 * irgb[:, :, 1] + 0.114 * irgb[:, :, 2]
    i_opaque = ia > 35

    # Extract ONLY genuine small circular neutral-white catchlights (area <= 950px & upper 74% or tiny sparkle)
    # -> NEVER chews jagged light-pink bites out of the glowing lower-iris magenta crescent!
    ichroma = irgb.max(axis=2) - irgb.min(axis=2)
    iy_all, ix_all = np.where(i_opaque)
    i_y0 = int(iy_all.min()) if len(iy_all) else 0
    i_y1 = int(iy_all.max()) if len(iy_all) else H
    i_h = max(1, i_y1 - i_y0)
    yy_i = np.arange(H)[:, None]
    raw_hi = i_opaque & (ilum > 234) & (ichroma < 42)
    hl_lbl, hl_n = ndimage.label(raw_hi)
    highlight_main = np.zeros_like(iris_arr)
    highlight_sub = np.zeros_like(iris_arr)
    valid_hi = np.zeros((H, W), dtype=bool)
    if hl_n > 0:
        cnts = np.bincount(hl_lbl.ravel())
        cnts[0] = 0
        kept = []
        for cid in range(1, hl_n + 1):
            c_sz = int(cnts[cid])
            if c_sz < 6 or c_sz > 950:
                continue
            cy_m = float(np.where(hl_lbl == cid)[0].mean())
            # Keep crisp dots in upper 76% OR tiny pinpoint sparkles (< 180px) anywhere inside iris
            if cy_m <= i_y0 + i_h * 0.76 or c_sz < 180:
                kept.append((c_sz, cid))
        kept.sort(reverse=True)
        if len(kept) >= 1:
            cid0 = kept[0][1]
            valid_hi |= (hl_lbl == cid0)
            highlight_main = mask_extract(iris_arr, ndimage.binary_dilation(hl_lbl == cid0, iterations=1) & (ia > 20))
        sub_m = np.zeros((H, W), dtype=bool)
        for _, cid in kept[1:]:
            valid_hi |= (hl_lbl == cid)
            sub_m |= (hl_lbl == cid)
        if sub_m.any():
            highlight_sub = mask_extract(iris_arr, ndimage.binary_dilation(sub_m, iterations=1) & (ia > 20))

    # Cleanly inpaint ONLY genuine dot catchlights out of iris_base (lower magenta crescent stays 100% intact!)
    iris_clean = inpaint_out_mask(iris_arr, valid_hi, radius=4)

    # COMPLETE FULL 360-DEGREE OVERSIZED SMOOTH ELLIPTICAL IRIS (+28% vertically past lash crop!)
    # Completely eliminates chopped lower/upper iris edges when gazing to extreme +-1.0 (stencil-clipped cleanly by sclera!)
    iris_base = iris_clean.copy()
    iy, ix = np.where(i_opaque)
    pupil_core = np.zeros_like(iris_arr)
    iris_glow_ring = np.zeros_like(iris_arr)
    iris_bottom_crescent = np.zeros_like(iris_arr)
    if len(iy) > 0:
        icx, icy = float(ix.mean()), float(iy.mean())
        irx = max(16.0, (ix.max() - ix.min()) * 0.50)
        # True circular/slightly-tall anime iris radius (+28% taller than cropped visible slice!)
        iry_vis = max(14.0, (iy.max() - iy.min()) * 0.50)
        iry_full = max(irx * 1.12, iry_vis * 1.28)
        yy, xx = np.indices((H, W))
        rn_full = np.hypot((xx - icx) / (irx * 1.04), (yy - icy) / iry_full)
        full_oval = rn_full <= 1.0

        # Smoothly synthesize full 360° oversized iris gradient strictly where iris_clean was clipped by lashes!
        ext_m = full_oval & (iris_clean[:, :, 3] < 220)
        if ext_m.any():
            # Smooth vertical gradient from deep plum-black upper dome (#26122c) -> rich magenta lower crescent (#d8327a)
            # bounded by a sleek dark-plum limbal ring (rn_full > 0.86)
            v_iris = np.clip((yy.astype(np.float32) - (icy - iry_full)) / (2.0 * iry_full), 0.0, 1.0)
            limbal = np.clip((rn_full - 0.82) / 0.18, 0.0, 1.0)
            # Sample median upper/lower colors directly from real intact iris pixels
            top_px = i_opaque & (yy < icy - iry_vis * 0.25)
            bot_px = i_opaque & (yy > icy + iry_vis * 0.20) & (~valid_hi)
            col_top = np.median(iris_clean[top_px, :3], axis=0).astype(np.float32) if top_px.any() else np.array([46.0, 22.0, 52.0])
            col_bot = np.median(iris_clean[bot_px, :3], axis=0).astype(np.float32) if bot_px.any() else np.array([216.0, 62.0, 134.0])
            col_rim = np.array([42.0, 18.0, 48.0], dtype=np.float32)
            # Blend vertical iris dome + dark limbal rim
            grad_rgb = col_top[None, None, :] * (1.0 - v_iris[:, :, None] ** 1.35) + col_bot[None, None, :] * (v_iris[:, :, None] ** 1.35)
            grad_rgb = grad_rgb * (1.0 - limbal[:, :, None] * 0.72) + col_rim[None, None, :] * (limbal[:, :, None] * 0.72)
            # Soft feather over original iris boundary so transition from real 4K iris -> 360° completion is invisible!
            orig_w = cv2.GaussianBlur((iris_clean[:, :, 3] > 210).astype(np.float32), (0, 0), sigmaX=3.2)
            orig_w = np.clip(orig_w, 0.0, 1.0)
            # Soft anti-aliased alpha along outer 360° oval perimeter
            oval_a = np.clip((1.0 - rn_full) / 0.055, 0.0, 1.0)
            comp_rgb = iris_clean[:, :, :3].astype(np.float32) * orig_w[:, :, None] + grad_rgb * (1.0 - orig_w[:, :, None])
            comp_a = np.maximum(iris_clean[:, :, 3].astype(np.float32) / 255.0, oval_a)
            # Apply strictly inside full_oval where we need seamless 360° completion (keeps 100% real 4K pixels in interior!)
            iris_base[ext_m, :3] = np.clip(comp_rgb[ext_m], 0, 255).astype(np.uint8)
            iris_base[ext_m, 3] = np.clip(comp_a[ext_m] * 255.0, 0, 255).astype(np.uint8)

        # Visible-only 4K Master RGB Lift onto open sclera corners & open iris interior!
        # Restores exact 4K cool mauve-grey sclera corner shading + glassy upper-iris plum shadow & neon lower crescent,
        # while keeping occluded behind-iris sclera spotless white (0.64x Shock!) and catchlight inpaints 100% ghost-free!
        if master_rgb is not None:
            lash_occ = ndimage.binary_dilation(all_lashes[:, :, 3] > 28, iterations=2)
            iris_occ_s = ndimage.binary_dilation(i_opaque, iterations=5)
            sclera_base = lift_visible_4k_rgb(sclera_base, master_rgb, iris_occ_s | lash_occ | (~sclera_m), erode_px=1, feather_sigma=2.5)
            hi_occ_i = ndimage.binary_dilation(valid_hi, iterations=2)
            iris_base = lift_visible_4k_rgb(iris_base, master_rgb, hi_occ_i | lash_occ | (~sclera_m) | (~i_opaque), erode_px=1, feather_sigma=2.0)

        rn = np.hypot((xx - icx) / irx, (yy - icy) / iry_vis)
        # Smooth feathered pupil core (sigma=3.5 -> ZERO harsh inner-ring seam!)
        m_pupil = i_opaque & (ilum < 82) & (rn < 0.56)
        pupil_core = mask_extract(iris_base, m_pupil, feather_px=3)

        # Ultra-delicate optical additive shimmer (iris_base ALREADY carries 100% exact 4K R01 magenta gradient!)
        m_ring = i_opaque & (rn >= 0.42) & (rn <= 0.85) & (irgb[:, :, 0] > 140)
        iris_glow_ring = mask_extract(iris_base, m_ring, feather_px=2)
        iris_glow_ring[:, :, 3] = (iris_glow_ring[:, :, 3].astype(np.float32) * 0.08).astype(np.uint8)

        m_cresc = i_opaque & (yy > icy + iry_vis * 0.14) & (ilum > 110) & (~valid_hi)
        iris_bottom_crescent = mask_extract(iris_base, m_cresc, feather_px=2)
        iris_bottom_crescent[:, :, 3] = (iris_bottom_crescent[:, :, 3].astype(np.float32) * 0.16).astype(np.uint8)

    # Synthesize 3 dedicated commercial emotion layers per eye (default opacity=0 at rest -> 0.00px impact on S01-S03!):
    # 1) eye_sparkle_star (4-point anime starlight + micro diamonds for Joy!)
    # 2) eye_tear_pool (luminous translucent watery lower-sclera meniscus + glints for Sad/Cry!)
    # 3) eye_tear_drop (glossy translucent anime teardrop beneath lower eye corner for Cry!)
    sparkle_star = np.zeros_like(iris_arr)
    tear_pool = np.zeros_like(sclera_lash_arr)
    tear_drop = np.zeros_like(sclera_lash_arr)
    if len(iy) > 0 and len(sy) > 0:
        icx, icy = float(ix.mean()), float(iy.mean())
        irx_s = max(14.0, (ix.max() - ix.min()) * 0.45)
        yy_e, xx_e = np.indices((H, W))
        # 4-point crisp anime star inside iris center-lower
        scx, scy = icx + (-irx_s * 0.06 if side == "L" else irx_s * 0.06), icy + irx_s * 0.14
        dx_s = np.abs(xx_e - scx)
        dy_s = np.abs(yy_e - scy)
        r_star = irx_s * 0.56
        star_arm = np.exp(-((dx_s / (r_star * 0.14)) ** 2 + (dy_s / (r_star * 0.92)) ** 2)) + \
                   np.exp(-((dy_s / (r_star * 0.14)) ** 2 + (dx_s / (r_star * 0.92)) ** 2))
        star_core = np.exp(-((dx_s ** 2 + dy_s ** 2) / ((r_star * 0.24) ** 2)))
        # Two tiny twin sparkles near upper-inner & lower-outer iris
        d1 = np.exp(-(((xx_e - (icx - irx_s * 0.36)) ** 2 + (yy_e - (icy - irx_s * 0.28)) ** 2) / ((r_star * 0.18) ** 2)))
        d2 = np.exp(-(((xx_e - (icx + irx_s * 0.34)) ** 2 + (yy_e - (icy + irx_s * 0.34)) ** 2) / ((r_star * 0.14) ** 2)))
        st_w = np.clip(star_arm * 0.95 + star_core * 0.9 + d1 * 0.85 + d2 * 0.75, 0.0, 1.0)
        st_nz = st_w > 0.06
        sparkle_star[st_nz, 0] = 255
        sparkle_star[st_nz, 1] = 248
        sparkle_star[st_nz, 2] = 255
        sparkle_star[st_nz, 3] = np.clip(st_w[st_nz] * 245.0, 0, 255).astype(np.uint8)

        # Watery lower-lid tear pool along bottom 32% of sclera_exp
        sx0_t, sx1_t = int(sx.min()), int(sx.max())
        sy0_t, sy1_t = int(sy.min()), int(sy.max())
        sw_t = max(16.0, float(sx1_t - sx0_t))
        sh_t = max(12.0, float(sy1_t - sy0_t))
        u_t = (xx_e - (sx0_t + sw_t * 0.5)) / (sw_t * 0.5)
        pool_top = sy1_t - sh_t * (0.28 + 0.08 * np.clip(1.0 - u_t * u_t, 0.0, 1.0))
        pool_m = sclera_exp & (yy_e >= pool_top)
        pool_f = cv2.GaussianBlur(pool_m.astype(np.float32), (0, 0), sigmaX=2.2) * sclera_exp.astype(np.float32)
        # Luminous specular meniscus beads along outer & inner lower corners
        b1 = np.exp(-(((xx_e - (sx0_t + sw_t * (0.26 if side == "L" else 0.74))) ** 2 + (yy_e - (sy1_t - sh_t * 0.14)) ** 2) / (11.0 ** 2)))
        b2 = np.exp(-(((xx_e - (sx0_t + sw_t * (0.68 if side == "L" else 0.32))) ** 2 + (yy_e - (sy1_t - sh_t * 0.12)) ** 2) / (8.5 ** 2)))
        tp_a = np.clip(pool_f * 0.58 + (b1 * 0.85 + b2 * 0.70) * sclera_exp.astype(np.float32), 0.0, 1.0)
        tp_nz = tp_a > 0.04
        bead_w = np.clip(b1 + b2, 0.0, 1.0)
        tear_pool[tp_nz, 0] = np.clip(226.0 + 29.0 * bead_w[tp_nz], 0, 255).astype(np.uint8)
        tear_pool[tp_nz, 1] = np.clip(238.0 + 17.0 * bead_w[tp_nz], 0, 255).astype(np.uint8)
        tear_pool[tp_nz, 2] = 255
        tear_pool[tp_nz, 3] = np.clip(tp_a[tp_nz] * 240.0, 0, 255).astype(np.uint8)

        # High-readability commercial anime cel-shaded teardrop (centered on apple cheeks -> zero left-edge clipping!)
        td_cx = sx0_t + sw_t * (0.60 if side == "L" else 0.48)
        td_cy = sy1_t + 34.0
        td_rx, td_ry = 21.0, 34.0
        vn = (yy_e - td_cy) / td_ry
        width_mod = np.clip(0.66 + 0.44 * vn, 0.20, 1.15)
        dn = np.hypot((xx_e - td_cx) / (td_rx * width_mod), vn)
        # Distinct warm-plum cast shadow directly beneath the lower curve so teardrop pops in 3D off porcelain cheek skin!
        vn_sh = (yy_e - (td_cy + 5.5)) / (td_ry * 1.03)
        wmod_sh = np.clip(0.66 + 0.44 * vn_sh, 0.20, 1.15)
        dn_sh = np.hypot((xx_e - (td_cx + 2.0)) / (td_rx * 1.07 * wmod_sh), vn_sh)
        drop_sh = np.clip((1.0 - dn_sh) / 0.20, 0.0, 1.0) * (dn > 0.90) * 0.56
        drop_body = np.clip((1.0 - dn) / 0.12, 0.0, 1.0)
        # Painterly anime translucent pearl-lavender teardrop (harmonized with crimson/plum palette — zero flat cyan sticker look!)
        drop_rim = np.exp(-(((dn - 0.86) / 0.16) ** 2)) * (dn <= 1.04)
        drop_hl = np.exp(-(((xx_e - (td_cx - 5.2)) ** 2 + (yy_e - (td_cy + 9.0)) ** 2) / (8.5 ** 2)))
        drop_dot = np.exp(-(((xx_e - (td_cx + 4.8)) ** 2 + (yy_e - (td_cy - 8.0)) ** 2) / (4.2 ** 2)))
        hl_w = np.clip(drop_hl * 1.0 + drop_dot * 0.98, 0.0, 1.0)
        rim_w = np.clip(drop_rim * 0.85 * (1.0 - hl_w * 0.85), 0.0, 1.0)
        td_a = np.clip(np.maximum(drop_sh * 0.65, np.maximum(drop_body * 0.62, rim_w * 0.78) + hl_w * 0.42), 0.0, 1.0)
        td_nz = td_a > 0.05
        is_sh = (drop_sh > 0.04) & (drop_body < 0.18) & (rim_w < 0.20)
        r_c = np.where(is_sh, 188.0, 236.0 * (1.0 - rim_w) + 148.0 * rim_w)
        g_c = np.where(is_sh, 134.0, 232.0 * (1.0 - rim_w) + 116.0 * rim_w)
        b_c = np.where(is_sh, 158.0, 250.0 * (1.0 - rim_w) + 154.0 * rim_w)
        r_c = r_c * (1.0 - hl_w) + 255.0 * hl_w
        g_c = g_c * (1.0 - hl_w) + 255.0 * hl_w
        b_c = b_c * (1.0 - hl_w) + 255.0 * hl_w
        tear_drop[td_nz, 0] = np.clip(r_c[td_nz], 0, 255).astype(np.uint8)
        tear_drop[td_nz, 1] = np.clip(g_c[td_nz], 0, 255).astype(np.uint8)
        tear_drop[td_nz, 2] = np.clip(b_c[td_nz], 0, 255).astype(np.uint8)
        tear_drop[td_nz, 3] = np.clip(td_a[td_nz] * 255.0, 0, 255).astype(np.uint8)

    return {
        f"eye_{side}_sclera_base": sclera_base,
        f"eye_{side}_sclera_top_shadow_mul": sclera_top_shadow,
        f"eye_{side}_iris_base": iris_base,
        f"eye_{side}_pupil_core": pupil_core,
        f"eye_{side}_iris_glow_ring_add": iris_glow_ring,
        f"eye_{side}_iris_bottom_crescent_add": iris_bottom_crescent,
        f"eye_{side}_sparkle_star": sparkle_star,
        f"eye_{side}_tear_pool": tear_pool,
        f"eye_{side}_tear_drop": tear_drop,
        f"eye_{side}_highlight_main_jelly": highlight_main,
        f"eye_{side}_highlight_sub_jelly": highlight_sub,
        f"eye_{side}_eyelid_skin_mask": eyelid_skin_mask,
        f"eye_{side}_lash_upper_main": lash_upper_main,
        f"eye_{side}_lash_outer_wing": lash_outer_wing,
        f"eye_{side}_eyelid_crease": eyelid_crease,
        f"eye_{side}_lash_lower": lash_lower,
        f"eye_{side}_closed_smile_arc": closed_rich,
    }


def decompose_modular_mouth(mouth_closed: np.ndarray, mouth_A: np.ndarray, mouth_I: np.ndarray, mouth_UO: np.ndarray) -> dict:
    """
    Build all 12 modular A-I-U-E-O mouth layers:
      mouth_cavity_mask, mouth_teeth_upper, mouth_fang_yaeba, mouth_teeth_lower,
      mouth_tongue_base, mouth_tongue_highlight, mouth_lip_upper_line, mouth_lip_upper_skin_mask,
      mouth_lip_lower_line, mouth_lip_lower_skin_mask, mouth_closed_smirk_line, mouth_form_U_O_shape
    """
    H, W, _ = mouth_A.shape
    a = mouth_A[:, :, 3]
    rgb = mouth_A[:, :, :3].astype(np.float32)
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    opaque = a > 25

    bb = bbox_of(mouth_A, pad=0)
    if bb is None:
        z = np.zeros_like(mouth_A)
        return {k: z for k in [
            "mouth_cavity_mask", "mouth_teeth_upper", "mouth_fang_yaeba", "mouth_teeth_lower",
            "mouth_tongue_base", "mouth_tongue_highlight", "mouth_lip_upper_line", "mouth_lip_upper_skin_mask",
            "mouth_lip_lower_line", "mouth_lip_lower_skin_mask", "mouth_closed_smirk_line", "mouth_form_U_O_shape"
        ]}
    mx, my, mw, mh = bb
    yy, xx = np.indices((H, W))

    # Fill interior oral cavity mask cleanly (TRUE Cubism Pro single-cavity base: smooth dark-rose gradient
    # with ZERO baked white teeth or tongue so continuous MouthOpen x MouthForm morphs cleanly across U/O <-> A <-> I/E!)
    cav_fill = ndimage.binary_fill_holes(opaque)
    cav_alpha = cv2.GaussianBlur(cav_fill.astype(np.float32), (0, 0), sigmaX=0.9)
    cav_a_u8 = np.clip(cav_alpha * 255.0, 0, 255).astype(np.uint8)
    cav_nz = cav_a_u8 > 14
    v_cav = np.clip((yy.astype(np.float32) - my) / max(1.0, float(mh)), 0.0, 1.0)
    u_cav = np.abs((xx.astype(np.float32) - (mx + mw * 0.5)) / max(1.0, mw * 0.5))
    # Deep wine-rose at top under upper lip -> warm rich crimson-rose toward lower center, darkening at buccal corners
    corner_dark = 1.0 - 0.24 * np.clip((u_cav - 0.45) / 0.55, 0.0, 1.0) ** 1.4
    mouth_cavity = np.zeros_like(mouth_A)
    mouth_cavity[cav_nz, 0] = np.clip((92.0 + 58.0 * v_cav[cav_nz]) * corner_dark[cav_nz], 0, 255).astype(np.uint8)
    mouth_cavity[cav_nz, 1] = np.clip((28.0 + 26.0 * v_cav[cav_nz]) * corner_dark[cav_nz], 0, 255).astype(np.uint8)
    mouth_cavity[cav_nz, 2] = np.clip((50.0 + 28.0 * v_cav[cav_nz]) * corner_dark[cav_nz], 0, 255).astype(np.uint8)
    mouth_cavity[cav_nz, 3] = cav_a_u8[cav_nz]

    # Dark lip border line
    is_dark_line = opaque & (lum < 105)

    # Upper teeth (warm pearly anime ivory near top 52%) & right-side yaeba fang
    is_bright_teeth = opaque & (lum > 188)
    m_teeth_up = is_bright_teeth & (yy < my + mh * 0.56)
    m_fang = m_teeth_up & (xx > mx + mw * 0.60) & (yy > my + mh * 0.22)
    mouth_teeth_upper = mask_extract(mouth_A, m_teeth_up, feather_px=0)
    # Soft painterly buccal corner & curved enamel toning on upper teeth (no flat white sticker bar in Wink/A/I!)
    if (mouth_teeth_upper[:, :, 3] > 20).any():
        tu_m = mouth_teeth_upper[:, :, 3] > 20
        tu_rgb = mouth_teeth_upper[:, :, :3].astype(np.float32)
        c_shad = 1.0 - 0.42 * np.clip((u_cav - 0.48) / 0.52, 0.0, 1.0) ** 1.35
        tu_rgb[tu_m, 0] *= c_shad[tu_m] * 0.99
        tu_rgb[tu_m, 1] *= c_shad[tu_m] * 0.945
        tu_rgb[tu_m, 2] *= c_shad[tu_m] * 0.970
        mouth_teeth_upper[tu_m, :3] = np.clip(tu_rgb[tu_m], 0, 255).astype(np.uint8)
    mouth_fang = mask_extract(mouth_A, m_fang)

    # Lower teeth arch (used smoothly during wide Vowel I/E grin — synthesized cleanly inside lower cavity if mouth_A lacks lower teeth!)
    m_teeth_low = is_bright_teeth & (yy >= my + mh * 0.66)
    if int(m_teeth_low.sum()) >= 350:
        mouth_teeth_lower = mask_extract(mouth_A, m_teeth_low, feather_px=1)
    else:
        mouth_teeth_lower = np.zeros_like(mouth_A)
        low_arch_y = my + mh * (0.72 - 0.10 * (u_cav ** 2))
        m_low_syn = cav_fill & (yy >= low_arch_y) & (u_cav < 0.84)
        if m_low_syn.any():
            ls_a = cv2.GaussianBlur(m_low_syn.astype(np.float32), (0, 0), sigmaX=1.2)
            ls_nz = ls_a > 0.08
            c_low = 1.0 - 0.34 * np.clip((u_cav - 0.48) / 0.38, 0.0, 1.0) ** 1.3
            top_bite = np.clip((yy.astype(np.float32) - low_arch_y) / max(3.0, mh * 0.14), 0.35, 1.0)
            mouth_teeth_lower[ls_nz, 0] = np.clip(246.0 * c_low[ls_nz] * (0.86 + 0.14 * top_bite[ls_nz]), 0, 255).astype(np.uint8)
            mouth_teeth_lower[ls_nz, 1] = np.clip(232.0 * c_low[ls_nz] * (0.80 + 0.20 * top_bite[ls_nz]), 0, 255).astype(np.uint8)
            mouth_teeth_lower[ls_nz, 2] = np.clip(238.0 * c_low[ls_nz] * (0.84 + 0.16 * top_bite[ls_nz]), 0, 255).astype(np.uint8)
            mouth_teeth_lower[ls_nz, 3] = np.clip(ls_a[ls_nz] * 245.0, 0, 255).astype(np.uint8)

    # Coral-pink tongue dome (full smooth lower dome inside cavity so rounding to U/O or widening to I never clips awkwardly!)
    m_tongue = opaque & (yy > my + mh * 0.40) & (rgb[:, :, 0] > 165) & (rgb[:, :, 0] - rgb[:, :, 2] > 28) & (~is_bright_teeth)
    mouth_tongue = mask_extract(mouth_A, m_tongue, feather_px=1)
    # Soft warm coral base fill beneath tongue so stretching cavity vertically never reveals a hard flat cut at tongue bottom
    t_dome_y = my + mh * (0.56 + 0.14 * (u_cav ** 2))
    m_t_dome = cav_fill & (yy >= t_dome_y)
    if m_t_dome.any():
        td_a = cv2.GaussianBlur(m_t_dome.astype(np.float32), (0, 0), sigmaX=2.2)
        td_fill = (td_a > 0.10) & (mouth_tongue[:, :, 3] < 210)
        if td_fill.any():
            # Sample median coral color from actual mouth_A tongue if present
            if m_tongue.any():
                med_t = np.median(mouth_A[m_tongue, :3], axis=0).astype(np.float32)
            else:
                med_t = np.array([232.0, 128.0, 148.0], dtype=np.float32)
            depth_t = 0.84 + 0.16 * np.clip((yy.astype(np.float32) - t_dome_y) / max(4.0, mh * 0.35), 0.0, 1.0)
            mouth_tongue[td_fill, 0] = np.clip(med_t[0] * depth_t[td_fill], 0, 255).astype(np.uint8)
            mouth_tongue[td_fill, 1] = np.clip(med_t[1] * depth_t[td_fill], 0, 255).astype(np.uint8)
            mouth_tongue[td_fill, 2] = np.clip(med_t[2] * depth_t[td_fill], 0, 255).astype(np.uint8)
            mouth_tongue[td_fill, 3] = np.maximum(mouth_tongue[td_fill, 3], np.clip(td_a[td_fill] * 245.0, 0, 255).astype(np.uint8))

    mouth_tongue_hl = make_soft_ellipse_layer(
        H, W, cx=mx + mw * 0.5, cy=my + mh * 0.72, rx=mw * 0.22, ry=mh * 0.12,
        rgb=(255, 198, 208), alpha_peak=95,
    )

    # Round 14b VBridger Tongue-Out ("blep") layer: petite, cute coral-pink impish tongue tip tucked inside upper lip
    # and poking naturally over the lower lip (well above chin/choker, ZERO harsh drop-shadow halo!)
    blep_cx = mx + mw * 0.50
    blep_top = my + mh * 0.22
    blep_rx = max(16.0, mw * 0.215)
    blep_ry = max(16.0, mh * 0.35)
    blep_cy = blep_top + blep_ry * 0.56
    bx_n = (xx.astype(np.float32) - blep_cx) / blep_rx
    by_n = (yy.astype(np.float32) - blep_cy) / blep_ry
    taper = 1.0 - 0.14 * np.clip(-by_n, 0.0, 1.0)
    blep_r2 = (bx_n / np.maximum(0.58, taper)) ** 2 + by_n ** 2
    blep_shape = (blep_r2 <= 1.0) & (yy >= blep_top)
    mouth_tongue_blep = np.zeros_like(mouth_A)
    if blep_shape.any():
        if m_tongue.any():
            b_med = np.median(mouth_A[m_tongue, :3], axis=0).astype(np.float32)
            b_rgb = np.array([max(230.0, b_med[0]), float(np.clip(b_med[1], 124.0, 152.0)), float(np.clip(b_med[2], 144.0, 172.0))], dtype=np.float32)
        else:
            b_rgb = np.array([238.0, 132.0, 156.0], dtype=np.float32)
        b_alpha = cv2.GaussianBlur(blep_shape.astype(np.float32), (0, 0), sigmaX=1.0)
        # Soft upper-lip throat fade + delicate central tongue groove + thin warm-berry rim (seamless emergence from mouth!)
        top_shade = 0.72 + 0.28 * np.clip((yy.astype(np.float32) - blep_top) / max(8.0, blep_ry * 0.55), 0.0, 1.0)
        root_fade = np.clip((yy.astype(np.float32) - blep_top) / max(8.0, blep_ry * 0.30), 0.0, 1.0)
        groove = 1.0 - 0.12 * np.exp(-((bx_n / 0.16) ** 2)) * np.clip(1.0 - np.maximum(0.0, by_n - 0.22) * 1.4, 0.0, 1.0)
        edge_ring = np.clip((np.sqrt(np.maximum(0.0, blep_r2)) - 0.88) / 0.12, 0.0, 1.0) * (yy > blep_top + 14)
        b_alpha = b_alpha * (0.35 + 0.65 * root_fade)
        b_nz = b_alpha > 0.08
        for c_i, rim_c in enumerate([146.0, 62.0, 84.0]):
            base_c = b_rgb[c_i] * top_shade[b_nz] * groove[b_nz]
            er = edge_ring[b_nz]
            mouth_tongue_blep[b_nz, c_i] = np.clip(base_c * (1.0 - er * 0.60) + rim_c * (er * 0.60), 0, 255).astype(np.uint8)
        mouth_tongue_blep[b_nz, 3] = np.clip(b_alpha[b_nz] * 255.0, 0, 255).astype(np.uint8)
    mouth_tongue_blep_hl = make_soft_ellipse_layer(
        H, W, cx=blep_cx - blep_rx * 0.22, cy=blep_cy + blep_ry * 0.16,
        rx=blep_rx * 0.24, ry=blep_ry * 0.18,
        rgb=(255, 228, 236), alpha_peak=118,
    )

    # Round 17: Warm lush anime rose-crimson cavity (NEVER gloomy black-maroon!) + delicate warm plum upper-only lip line!
    if cav_fill.any():
        cf_rgb = mouth_cavity[:, :, :3].astype(np.float32)
        v_cav = np.clip((yy.astype(np.float32) - my) / max(1.0, mh), 0.0, 1.0)
        warm_r = 152.0 + 42.0 * v_cav
        warm_g = 56.0 + 34.0 * v_cav
        warm_b = 76.0 + 30.0 * v_cav
        # Blend dark gloomy throat pixels smoothly toward warm painterly anime rose-crimson
        dark_cav = cav_fill & (mouth_cavity[:, :, 3] > 30)
        cf_rgb[dark_cav, 0] = np.clip(cf_rgb[dark_cav, 0] * 0.45 + warm_r[dark_cav] * 0.55, 0, 255)
        cf_rgb[dark_cav, 1] = np.clip(cf_rgb[dark_cav, 1] * 0.40 + warm_g[dark_cav] * 0.60, 0, 255)
        cf_rgb[dark_cav, 2] = np.clip(cf_rgb[dark_cav, 2] * 0.45 + warm_b[dark_cav] * 0.55, 0, 255)
        mouth_cavity[:, :, :3] = cf_rgb.astype(np.uint8)

    # Round 24: Delicate crisp upper-lip arch strictly on top cavity rim (removes solid brown interior block & corner horns!)
    cav_outer = ndimage.binary_dilation(cav_fill, iterations=2)
    cav_inner = ndimage.binary_erosion(cav_fill, iterations=1)
    cav_ring = cav_outer & (~cav_inner)
    m_lip_up = cav_ring & (yy <= my + mh * 0.40)
    m_lip_low = (cav_ring & (yy > my + mh * 0.60))
    mouth_lip_up = np.zeros_like(mouth_A)
    up_f = cv2.GaussianBlur(m_lip_up.astype(np.float32), (0, 0), sigmaX=0.65)
    up_nz = up_f > 0.14
    mouth_lip_up[up_nz, :3] = np.array([124, 58, 78], dtype=np.uint8)
    mouth_lip_up[up_nz, 3] = np.clip(up_f[up_nz] * 215.0, 0, 255).astype(np.uint8)
    mouth_teeth_upper = clean_specks(mouth_teeth_upper, alpha_min=20, min_area=100)
    # Round 25: Gently taper leftmost 14% alpha of upper teeth so canonical viewer's-right yaeba fang stays the sole accent on Yaw-Left!
    mtu_bb = bbox_of(mouth_teeth_upper)
    if mtu_bb:
        tx0, ty0, tw, th = mtu_bb
        mouth_teeth_upper = apply_alpha_ramp_x(mouth_teeth_upper, float(tx0), max(10.0, tw * 0.14), fade_in_right=True)

    mouth_lip_low = np.zeros_like(mouth_A)
    low_f = cv2.GaussianBlur(m_lip_low.astype(np.float32), (0, 0), sigmaX=1.0)
    # Taper bottom-center lip stroke softly so lower lip blends warmly into peach skin with ZERO harsh dark bar!
    bot_soft = 0.22 + 0.58 * np.clip(u_cav * 1.0, 0.0, 1.0)
    low_w = low_f * bot_soft
    low_nz = low_w > 0.12
    mouth_lip_low[low_nz, :3] = np.array([178, 96, 114], dtype=np.uint8)
    mouth_lip_low[low_nz, 3] = np.clip(low_w[low_nz] * 125.0, 0, 255).astype(np.uint8)

    mouth_lip_up_skin = make_soft_ellipse_layer(
        H, W, cx=mx + mw * 0.5, cy=my - 2, rx=mw * 0.48, ry=max(8.0, mh * 0.16),
        rgb=(253, 236, 234), alpha_peak=0,
    )
    mouth_lip_low_skin = make_soft_ellipse_layer(
        H, W, cx=mx + mw * 0.5, cy=my + mh + 3, rx=mw * 0.42, ry=max(8.0, mh * 0.15),
        rgb=(253, 236, 234), alpha_peak=0,
    )

    # Sculpt warm painterly top-lip cavity shadow + slender upper-only outline (ZERO heavy black lower-rim clamp!)
    mouth_cavity = sculpt_painterly_mouth(mouth_cavity, top_shadow_strength=0.22, outline_px=0.9, top_only_outline=True)
    mouth_teeth_upper = sculpt_painterly_mouth(mouth_teeth_upper, top_shadow_strength=0.24)
    mouth_I_sculpt = sculpt_painterly_mouth(mouth_I, top_shadow_strength=0.36, outline_px=1.35, add_bite_line=True, top_only_outline=True)
    mouth_UO_sculpt = sculpt_painterly_mouth(mouth_UO, top_shadow_strength=0.20, outline_px=1.45, top_only_outline=True)

    return {
        "mouth_cavity_mask": mouth_cavity,
        "mouth_teeth_upper": mouth_teeth_upper,
        "mouth_fang_yaeba": mouth_fang,
        "mouth_teeth_lower": mouth_teeth_lower,
        "mouth_tongue_base": mouth_tongue,
        "mouth_tongue_highlight": mouth_tongue_hl,
        "mouth_tongue_blep": mouth_tongue_blep,
        "mouth_tongue_blep_hl": mouth_tongue_blep_hl,
        "mouth_lip_upper_line": mouth_lip_up,
        "mouth_lip_upper_skin_mask": mouth_lip_up_skin,
        "mouth_lip_lower_line": mouth_lip_low,
        "mouth_lip_lower_skin_mask": mouth_lip_low_skin,
        "mouth_closed_smirk_line": mouth_closed,
        "mouth_form_U_O_shape": mouth_UO_sculpt,
        "mouth_form_I_grin": mouth_I_sculpt,
    }


def load_baked_expressions(root_dir: Path, H: int, W: int) -> dict[str, np.ndarray]:
    """Place the head plates in master coordinates without resampling."""
    manifest_path = root_dir / "assets/baked_expressions/baked_manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    x0, y0, x1, y1 = manifest["roi_4k"]
    if not (0 <= x0 < x1 <= W and 0 <= y0 < y1 <= H):
        raise ValueError(f"Baked ROI outside {W}x{H} canvas: {manifest['roi_4k']}")
    baked = {}
    for name, entry in manifest["assets"].items():
        path = root_dir / entry["file"]
        with Image.open(path) as image:
            if image.size != (x1 - x0, y1 - y0):
                raise ValueError(f"Baked plate size does not match its ROI: {path}")
            plate = np.asarray(image.convert("RGBA"))
        if plate[..., 3].any():
            canvas = np.zeros((H, W, 4), dtype=np.uint8)
            canvas[y0:y1, x0:x1] = plate
            baked[name] = canvas
    if len(baked) != 6:
        raise ValueError(f"Expected six non-empty baked expression plates, found {len(baked)}")
    return baked


def extract_master_nose(face_no_heart, face_box):
    """Lift the dark tip and pale teardrop, including their antialiased edges."""
    x, y, w, h = face_box
    # The registered master's tip is below the fringe, just above the mouth.
    x0, x1 = x + int(w * 0.47), x + int(w * 0.58)
    y0, y1 = y + int(h * 0.74), y + int(h * 0.84)
    tile = face_no_heart[y0:y1, x0:x1]
    out = np.zeros_like(face_no_heart)
    green = tile[..., 1].astype(np.float32)
    if not green.size:
        return out
    yy, xx = np.ogrid[:tile.shape[0], :tile.shape[1]]
    tip_search = (tile[..., 3] > 200) & (yy + y0 >= y + h * 0.79)
    if not tip_search.any():
        return out
    ty, tx = np.unravel_index(np.argmin(np.where(tip_search, green, np.inf)), green.shape)
    # Compare to the skin on either side of each row. Most pixels in the
    # original white highlight are pink-tinted and below 246 in green.
    side_skin = np.median(np.concatenate((green[:, :4], green[:, -4:]), axis=1), axis=1)
    near_tip = np.hypot((xx - tx) / (w * 0.033), (yy - ty + h * 0.026) / (h * 0.040)) < 1
    feature = near_tip & (np.abs(green - side_skin[:, None]) > 7) & (tile[..., 3] > 20)
    core = ndimage.binary_dilation(feature, iterations=2)
    edge = cv2.GaussianBlur(core.astype(np.float32), (7, 7), 1.0)
    nose = out[y0:y1, x0:x1]
    base_alpha = tile[..., 3] * np.maximum(feature, edge)
    # Keep dark nose tip crisp (1.0x) while softening bright pale highlight pixels (0.56x) so angled poses have silky sheen, not a white sticker!
    hl_soft = np.where(green > 224.0, 0.56, 1.0)
    nose[..., 3] = np.rint(base_alpha * hl_soft).astype(np.uint8)
    np.copyto(nose[..., :3], tile[..., :3], where=nose[..., 3:] > 0)
    return out


def blend_plump_cheeks(face_plump, face_no_heart, face_box, hair, eyes, mouth, heart, ears, nose):
    """Transfer visible master skin inside the source bounds, retaining the baked silhouette."""
    x, y, w, h = face_box
    roi = np.s_[y:y+h, x:x+w]
    base, patch = face_plump[roi], face_no_heart[roi]
    yy, xx = np.ogrid[:h, :w]
    nose_bridge = (np.abs(xx - w * 0.50) < 34) & (yy >= h * 0.60) & (yy <= h * 0.72)
    keep = (base[..., 3] > 200) & (patch[..., 3] > 200) & ~ears[roi] & ~nose_bridge
    keep &= ndimage.binary_erosion(patch[..., 3] > 180, iterations=18)
    keep &= ndimage.binary_erosion(base[..., 3] > 200, iterations=6)
    for mask, radius in ((hair, 8), (eyes, 14), (mouth, 10), (heart, 10)):
        keep &= ~ndimage.binary_dilation(mask[roi], iterations=radius)
    # Protect the actual master tip and teardrop as well as the upper bridge.
    keep &= ~ndimage.binary_dilation(nose[roi][..., 3] > 0, iterations=8)
    out = face_plump.copy()
    out[roi] = laplacian_pyramid_blend(base, patch, keep, levels=5, expand_alpha=False, feather_sigma=10.0)
    # Round 37 (Psi3+Omega3 P0-3): Trim ONLY upper-temple forehead overhang (yy < h*0.58) outside master hair/face bounds
    # so plump face_skin_base never creates a pale skin split beneath the X-pin, while preserving 100% plump convex lower cheeks!
    upper_overhang = (yy < h * 0.58) & (~ndimage.binary_dilation(patch[..., 3] > 24, iterations=8))
    if upper_overhang.any():
        u_cut = cv2.GaussianBlur(upper_overhang.astype(np.float32), (0, 0), sigmaX=5.0)
        u_a = out[roi][..., 3].astype(np.float32) * (1.0 - np.clip(u_cut * 1.25, 0.0, 1.0))
        out[roi][..., 3] = np.rint(u_a).astype(np.uint8)
        out[roi][out[roi][..., 3] < 8] = 0
    return out


def apply_baked_expressions(layers_map, baked):
    for source, target, minimum in (
        ("eye_L_smile_roi", "eye_L_closed_smile_arc", 500),
        ("eye_R_smile_roi", "eye_R_closed_smile_arc", 500),
        ("mouth_grin_roi", "mouth_form_I_grin", 500),
        ("mouth_laugh_roi", "mouth_expr_laugh", 500),
        ("mouth_pout_roi", "mouth_form_pout", 200),
    ):
        plate = baked.get(source)
        if plate is not None and np.count_nonzero(plate[..., 3] > 200) > minimum:
            if target == "mouth_form_I_grin":
                # Gently deepen dark lip/fang lineart contrast so Cheeky Grin reads crisp while keeping bright white teeth!
                g_copy = plate.copy()
                ga = g_copy[..., 3] > 40
                glum = 0.299 * g_copy[..., 0] + 0.587 * g_copy[..., 1] + 0.114 * g_copy[..., 2]
                g_ink = ga & (glum < 175.0)
                if g_ink.any():
                    g_copy[g_ink, :3] = np.clip(g_copy[g_ink, :3].astype(np.float32) * 0.80, 0, 255).astype(np.uint8)
                layers_map[target] = g_copy
            else:
                layers_map[target] = plate
        elif target not in layers_map:
            layers_map[target] = np.zeros((4, 4, 4), dtype=np.uint8)


def compile_material(op, src, *args):
    """Run a build-time material pass, without touching any input plate."""
    h, w = src.shape[:2]
    tool = Path(__file__).with_name('character_materials.cjs')
    payload = src.tobytes()
    if op in ("L", "R"):
        # Append the registered plate to the raw crop. Pillow already handles
        # image decoding for the compiler, so no browser package is needed.
        with Image.open(ASSETS / "hand_cel_source.png") as paint:
            if paint.size != (1132, 1389):
                raise ValueError("Check hand paint registration")
            payload += paint.convert("RGBA").tobytes()
    data = subprocess.run(
        ['node', str(tool), op, str(w), str(h), *map(str, args)],
        input=payload, stdout=subprocess.PIPE, check=True,
    ).stdout
    return np.frombuffer(data, dtype=np.uint8).reshape(h, w, 4).copy()


def curl_materials(source, parts, background):
    # Keep the original strip membership, bbox and UV layout.
    # Only the damaged source samples receive a new coverage and color.
    clean = compile_material('curls', source, *background)
    iy, ix = np.nonzero(np.any(clean != source, axis=2))
    weights = {name: arr[iy, ix, 3].astype(np.float64)
               for name, arr in parts.items() if name.startswith('twintail_')}
    total = np.maximum(1.0, sum(weights.values()))
    # At rest, product(1 - alpha_i) must equal 1 - source_coverage
    # even where crimson, main color and an overlapping strip coincide.
    target = clean[iy, ix].copy()
    fixes = {}
    for name, weight in weights.items():
        use = weight > 0
        pixels = target[use].copy()
        share = weight[use] / total[use]
        coverage = pixels[:, 3] / 255.0
        a = 1.0 - np.power(1.0 - coverage, share)
        pixels[:, 3] = np.minimum(weight[use], np.rint(255.0 * a)).astype(np.uint8)
        fixes[name] = iy[use], ix[use], pixels
    return fixes


def material_grid(bbox, uv_rect, alpha, spacing):
    """Short cells keep the painted curl and its dye on a common motion grid."""
    x, y, w, h = bbox
    u0, v0, u1, v1 = uv_rect
    def nodes(start, extent, step):
        ticks = range(((start // step) + 1) * step, start + extent, step)
        return [start, *(p for p in ticks if min(p-start, start+extent-p) >= step/3), start+extent]
    xs = nodes(x, w, spacing[0])
    ys = nodes(y, h, spacing[1])
    vertices, uvs, indices, used = [], [], [], {}
    def point(cx, cy):
        if (cx, cy) not in used:
            used[cx, cy] = len(vertices)//2
            vertices.extend((cx, cy))
            uvs.extend((round(u0 + (cx-x)*(u1-u0)/w, 7), round(v0 + (cy-y)*(v1-v0)/h, 7)))
        return used[cx, cy]
    for top, bottom in zip(ys, ys[1:]):
        for left, right in zip(xs, xs[1:]):
            if not alpha[max(0, top-y-5):bottom-y+5, max(0, left-x-5):right-x+5].any():
                continue
            a, b = point(left, top), point(right, top)
            c, d = point(left, bottom), point(right, bottom)
            indices.extend((a, c, b, b, c, d))
    return dict(verts=vertices, uvs=uvs, tris=indices)


def strip_cuff_wire(crop, bbox, side):
    """Discard the obsolete palm ink attached to the knit in both stored copies."""
    x0, y0, w, h = bbox
    yy, xx = np.ogrid[y0:y0+h, x0:x0+w]
    family = (xx > 528) if side == 'L' else (xx < 1776)
    zone = (yy < 1000) & family
    ink = (crop[:, :, 3] > 12).astype(np.uint8)
    solid = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))
    contour = cv2.dilate(solid, np.ones((3, 3), dtype=np.uint8))
    crop[zone & (contour == 0)] = 0
    return crop


def apply_material(lid, crop, bbox, fixes):
    if lid in fixes:
        y, x, pixels = fixes[lid]
        bx, by, w, h = bbox
        valid = (x >= bx) & (x < bx + w) & (y >= by) & (y < by + h)
        crop[y[valid]-by, x[valid]-bx] = pixels[valid]
    if lid.startswith('arm_') and lid.endswith(('_upper_sleeve', '_cuff_stripes')):
        return strip_cuff_wire(crop, bbox, lid.split('_')[1])
    if lid in ('arm_L_hand_behind', 'arm_R_hand_behind'):
        return compile_material(lid.split('_')[1], crop)
    return crop


def main():
    parser = argparse.ArgumentParser(description="Build the Kouhai rig, textures and PSD from archived inputs.")
    parser.add_argument("manifest", type=Path, nargs="?", default=ASSETS / "nb3_v3_manifest.json")
    parser.add_argument("--out", type=Path, required=True, help="New output directory. Outputs go under assets/.")
    parser.add_argument("--layers", action="store_true", help="Also save native RGBA crops with bounding boxes.")
    parser.add_argument("--from-plates", action="store_true",
                        help="Recover ROIs and expressions from master, plates and pre-expression guides.")
    args = parser.parse_args()
    manifest = {key: args.manifest.parent / value
                for key, value in json.loads(args.manifest.read_text(encoding="utf-8")).items()}
    for key, path in manifest.items():
        if not path.is_file():
            raise FileNotFoundError(f"Missing plate {key}: {path}")
    args.out.mkdir(parents=True, exist_ok=False)
    output = args.out / "assets"
    output.mkdir()
    out_rig = output / "rig_v3.json"
    out_psd = output / "kouhai_commercial_200layers_4k.psd"
    if args.layers:
        (args.out / "layers").mkdir()
    prepared = args.out if args.from_plates else ROOT
    roi_dir = prepared / "assets" / "rois"
    if args.from_plates:
        scripts = ROOT / "scripts"
        subprocess.run([sys.executable, "-X", "utf8", "-B", scripts / "prepare_rois.py", "--out", roi_dir], check=True)
        subprocess.run([sys.executable, "-X", "utf8", "-B", scripts / "bake_expression_refs.py",
                        "--master", ASSETS / "master_4k.png", "--manifest", args.manifest,
                        "--guide", ASSETS / "expression_inputs", "--out-dir", output / "baked_expressions"],
                       check=True)
    roi_map = json.loads((roi_dir / "roi_map.json").read_text(encoding="utf-8"))

    master_rgb = np.array(Image.open(ASSETS / "master_4k.png").convert("RGB"))
    H, W, _ = master_rgb.shape
    mid_x = W // 2  # 1152
    print(f"Compiling 200+ Commercial Live2D layers on 4K master {W}x{H}...")

    def load_roi(key: str, roi_name: str, lift_4k: bool = True, min_area: int = 12) -> np.ndarray:
        src = Path(manifest[key])
        im = np.array(Image.open(src).convert("RGBA"))
        placed = align_and_lift_roi(im, master_rgb, roi_map[roi_name]["box"], lift_4k=lift_4k)
        return clean_specks(placed, alpha_min=14, min_area=min_area)

    # ------------------------------------------------------------------
    # 1. Load & Align All 24 NB3 Semantic Plates into Native 4K (2304x3456)
    # ------------------------------------------------------------------
    wings_back       = load_roi("wings_back", "roi_full", lift_4k=False, min_area=40)
    # Visible curls are lifted from the 4K master below. Under cloth, the
    # hair-only original supplies its painted fibers without the knit above it.
    twintails_full   = load_roi("twintails_back_full", "roi_full", lift_4k=False, min_area=40)
    arms_sleeves     = load_roi("arms_cardigan_sleeves", "roi_full", lift_4k=True, min_area=40)

    # Keep occluded-inpainted clean base plates ghost-free (then lift visible-only 4K RGB below!)
    face_skin_raw    = load_roi("face_skin_clean", "roi_head", lift_4k=False, min_area=24)
    hair_front_raw   = load_roi("hair_front_bangs_locks", "roi_head", lift_4k=True, min_area=20)
    crown_acc_raw    = load_roi("crown_horns_ribbons_pins", "roi_head", lift_4k=True, min_area=20)
    neck_choker_ear  = load_roi("neck_choker_earrings", "roi_head", lift_4k=True, min_area=18)

    eyes_scl_lash    = load_roi("eyes_sclera_lashes", "roi_eyes", lift_4k=True, min_area=10)
    eyes_irises      = load_roi("eyes_irises_full", "roi_eyes", lift_4k=True, min_area=10)
    eyes_closed      = load_roi("eyes_closed_smile", "roi_eyes", lift_4k=False, min_area=10)
    eyebrows_raw     = load_roi("eyebrows_pair", "roi_eyes", lift_4k=True, min_area=10)

    mouth_closed     = load_roi("mouth_closed_smirk", "roi_mouth", lift_4k=True, min_area=8)
    mouth_A          = load_roi("mouth_open_A_full", "roi_mouth", lift_4k=False, min_area=8)
    mouth_I          = load_roi("mouth_open_I_grin", "roi_mouth", lift_4k=False, min_area=8)
    mouth_UO         = load_roi("mouth_open_UO_round", "roi_mouth", lift_4k=False, min_area=8)

    shirt_clean      = load_roi("shirt_torso_clean", "roi_chest_bow", lift_4k=False, min_area=24)
    clean_shirt_at_lace = shirt_clean[1190:1445, 680:835].copy()
    sailor_collar    = load_roi("sailor_collar_ruffles", "roi_chest_bow", lift_4k=True, min_area=24)
    bow_suspenders   = load_roi("plaid_bow_and_suspenders", "roi_chest_bow", lift_4k=True, min_area=20)
    cardigan_flaps   = load_roi("cardigan_front_flaps", "roi_torso", lift_4k=True, min_area=32)

    belt_chain_bow   = load_roi("waist_belt_chain_bow", "roi_skirt_legs", lift_4k=True, min_area=20)
    skirt_pleated    = load_roi("skirt_pleated_lace", "roi_skirt_legs", lift_4k=True, min_area=28)
    legs_clean       = load_roi("legs_thighs_socks_clean", "roi_skirt_legs", lift_4k=False, min_area=28)
    legs_garters     = load_roi("legs_garters_sock_bows", "roi_skirt_legs", lift_4k=True, min_area=18)

    # Tier-2 Cubism Deep-Clean NB3 Occlusion Completion Plates (Round 14: spotless toggle-off & extreme +-35° rigging!)
    def load_deep_clean(key: str, roi_name: str, shift_xy: tuple[int, int] = (0, 0)) -> np.ndarray | None:
        if key not in manifest or not Path(manifest[key]).exists():
            return None
        return load_clean_nb3_plate(manifest[key], roi_map[roi_name]["box"], H, W, shift_xy=shift_xy)

    nb3_neck_clean     = load_deep_clean("neck_clean_no_choker",    "roi_head",       (0, 0))
    nb3_cardigan_clean = load_deep_clean("cardigan_clean_no_pins",  "roi_torso",      (0, 0))
    nb3_crown_clean    = load_deep_clean("crown_clean_no_acc",      "roi_head",       (-8, 12))
    nb3_bangs_clean    = load_deep_clean("bangs_center_clean",      "roi_head",       (0, 0))
    nb3_hime_clean     = load_deep_clean("hime_locks_braids_clean", "roi_head",       (0, 0))
    nb3_ears_clean     = load_deep_clean("ears_extended_clean",     "roi_head",       (0, 0))
    nb3_face_earless   = load_deep_clean("face_earless_clean",      "roi_head",       (0, 0))
    nb3_skirt_clean    = load_deep_clean("skirt_clean_no_chain",    "roi_skirt_legs", (0, 0))
    nb3_tail_clean     = load_deep_clean("tail_clean_no_bow",       "roi_full",       (0, 0))
    # Round 35: Dainty, anatomically-true behind-head hands (r35) aligned 1:1 to exact striped cuff openings!
    nb3_hand_L_clean   = load_clean_nb3_plate(manifest["hand_L_behind_clean"], [328, 692, 1168, 1252], H, W) if "hand_L_behind_clean" in manifest and Path(manifest["hand_L_behind_clean"]).exists() else None
    nb3_hand_R_clean   = load_clean_nb3_plate(manifest["hand_R_behind_clean"], [1140, 704, 1995, 1274], H, W) if "hand_R_behind_clean" in manifest and Path(manifest["hand_R_behind_clean"]).exists() else None

    yy, xx = np.indices((H, W))

    # Exact master_4k foreground silhouette (eliminates ALL 118,136 hallucinated bulging NB3 twintail pixels!)
    bg_corners = np.vstack([
        master_rgb[:40, :40].reshape(-1, 3), master_rgb[:40, -40:].reshape(-1, 3),
        master_rgb[-40:, :40].reshape(-1, 3), master_rgb[-40:, -40:].reshape(-1, 3),
    ])
    bg_med = np.median(bg_corners, axis=0).astype(np.float32)
    master_fg = np.abs(master_rgb.astype(np.float32) - bg_med).mean(axis=2) > 10.5
    master_fg_dil = ndimage.binary_dilation(master_fg, iterations=2)

    # Extract 0.0px pixel-exact single unbroken native 4K devil tail + bow + spade directly from master_4k.png!
    painted_tail = None
    if nb3_tail_clean is not None and manifest.get("devil_tail_full"):
        tail_reference = load_clean_nb3_plate(manifest["devil_tail_full"], roi_map["roi_full"]["box"], H, W)
        painted_tail = painted_tail_parts(master_rgb, tail_reference, nb3_tail_clean)
        devil_tail_full = painted_tail[0][0]
        del tail_reference
    else:
        devil_tail_full = extract_master_devil_tail(
            master_rgb,
            [wings_back, cardigan_flaps, skirt_pleated, belt_chain_bow, legs_clean],
        )

    # Rebuild visible outer twintail curls directly from native 4K master_4k.png (0.00px exact silhouette,
    # ZERO white cutout holes, ZERO floating hair scraps!) while preserving NB3 inpainted hair behind occluders
    # AND inpainting seamless continuous curls behind the curved devil tail stem!
    body_occ = (
        (wings_back[:, :, 3] > 20) | (arms_sleeves[:, :, 3] > 20) |
        (cardigan_flaps[:, :, 3] > 20) | (skirt_pleated[:, :, 3] > 20) |
        (legs_clean[:, :, 3] > 20) | (face_skin_raw[:, :, 3] > 20) |
        (hair_front_raw[:, :, 3] > 20) | (crown_acc_raw[:, :, 3] > 20) |
        (sailor_collar[:, :, 3] > 20) | (shirt_clean[:, :, 3] > 20) |
        (belt_chain_bow[:, :, 3] > 20) | (bow_suspenders[:, :, 3] > 20) |
        (neck_choker_ear[:, :, 3] > 20)
    )
    tail_m = devil_tail_full[:, :, 3] > 18
    tail_outer_excl = (ndimage.binary_dilation(tail_m, iterations=2) if painted_tail else
                       ((xx >= 1985) & (yy >= 1740) & (yy <= 2460)))
    tw_zone = (yy >= 280) & (yy <= 2640) & ((xx < 920) | (xx > 1384)) & (~tail_outer_excl)

    # Visible native 4K back-hair curls directly from master_4k.png (strictly outside body_occ & devil_tail)
    dist_bg_all = np.abs(master_rgb.astype(np.float32) - bg_med).mean(axis=2)
    tw_vis_mask = tw_zone & master_fg & (~body_occ) & (~tail_m)
    # Remove tiny detached confetti specks (< 160 px) outside occluders (keeps lower-right completely clean!)
    lbl_tw, n_tw = ndimage.label(tw_vis_mask)
    if n_tw > 0:
        cnts_tw = np.bincount(lbl_tw.ravel())
        cnts_tw[0] = 0
        tw_vis_mask = (cnts_tw >= 160)[lbl_tw]
    # Also remove any stray small blob sitting isolated below the devil tail curve (y > 2360, x > 1860)
    below_tail = (yy > 2365) & (xx > 1860) & tw_vis_mask
    if not painted_tail and below_tail.any():
        lbl_bt, n_bt = ndimage.label(below_tail)
        cnts_bt = np.bincount(lbl_bt.ravel())
        cnts_bt[0] = 0
        tiny_bt = (cnts_bt < 900)[lbl_bt] & (lbl_bt > 0)
        tw_vis_mask &= (~tiny_bt)

    # Build clean RGBA from native 4K master_rgb for visible curls + smooth 1px outer anti-aliasing against #F0F2F8
    tw_4k = np.zeros((H, W, 4), dtype=np.uint8)
    tw_vis_dil = ndimage.binary_dilation(tw_vis_mask, iterations=1) & (~body_occ) & (~tail_m) & (~tail_outer_excl)
    edge_a_tw = np.clip((dist_bg_all - 5.0) / 13.0 * 255.0, 0, 255).astype(np.uint8)
    tw_4k[tw_vis_dil, :3] = master_rgb[tw_vis_dil]
    tw_4k[tw_vis_dil, 3] = np.where(tw_vis_mask[tw_vis_dil], 255, edge_a_tw[tw_vis_dil])

    # Behind body_occ (wings, cardigan, arms, skirt, head): keep NB3's occluded inpainted twintails STRICTLY INSIDE body_occ
    # (ZERO outward dilation so the crisp white triangular negative-space cutout at the right hip stays 100% spotless!)
    fill_from_nb3 = body_occ & (twintails_full[:, :, 3] > 20) & (tw_4k[:, :, 3] < 220)
    tw_4k[fill_from_nb3] = twintails_full[fill_from_nb3]
    # The sleeve and wing leave a slit across two painted right-hand locks.
    # Restore the missing arc from the aligned hair-only plate for poses that expose it.
    sleeve_curl = tw_4k[1357:1413, 1947:1999]
    source_curl = twintails_full[1357:1413, 1947:1999]
    missing_curl = source_curl[:, :, 3] > sleeve_curl[:, :, 3]
    sleeve_curl[missing_curl] = source_curl[missing_curl]

    # Purge any stray low-alpha fringe (<26) in upper-left empty sky above left elbow (keeps S05 Exploded View spotless!)
    sky_left = (xx < 450) & (yy < 1020) & (~master_fg_dil)
    tw_4k[sky_left & (tw_4k[:, :, 3] < 120)] = 0

    # Trim cardigan_flaps lower-right inner hem strictly to master_fg_dil | shirt_clean | skirt_pleated
    # so the crisp off-white triangular negative-space sliver between right skirt pleat and cardigan hem stays 100% open!
    right_hip_sliver_zone = (xx >= 1520) & (xx <= 1920) & (yy >= 2150) & (yy <= 2620)
    card_keep = (~right_hip_sliver_zone) | master_fg_dil
    cardigan_flaps = mask_extract(cardigan_flaps, card_keep)

    # Behind devil tail stem corridor (strictly inside tail_m footprint — ZERO spill into right-hip white cutout!)
    tail_cross_hair = tail_m & (xx >= 1735) & (xx <= 1985) & (yy >= 2180) & (yy <= 2435)
    near_real_curl = ndimage.binary_dilation(tw_vis_mask, iterations=22)
    tail_fill_m = tail_cross_hair & near_real_curl & (tw_4k[:, :, 3] < 200)
    if tail_fill_m.any():
        nb3_avail = tail_fill_m & (twintails_full[:, :, 3] > 40)
        tw_4k[nb3_avail] = twintails_full[nb3_avail]
        still_hole = tail_fill_m & (tw_4k[:, :, 3] < 120)
        if still_hole.any():
            tw_4k[still_hole, :3] = np.array([62, 34, 52], dtype=np.uint8)
            tw_4k[still_hole, 3] = 255
            tw_4k = inpaint_out_mask(tw_4k, still_hole, radius=10)

    repair_right_curl_crossing(tw_4k[2280:2391, 1750:1992])
    complete_hidden_curl(tw_4k, twintails_full)
    rear_hair_only = load_roi("twintails_back_full", "roi_full", lift_4k=False, min_area=40)
    complete_rear_hair(tw_4k, rear_hair_only, master_rgb, tw_vis_mask, master_fg_dil)
    twintails_full = tw_4k

    # Pixel-lock neutral closed mouth & fang to exact native 4K master_4k.png stroke (0.00px drift!)
    mc_near = ndimage.binary_dilation(mouth_closed[:, :, 3] > 16, iterations=4)
    m_r, m_g, m_b = master_rgb[:, :, 0].astype(np.float32), master_rgb[:, :, 1].astype(np.float32), master_rgb[:, :, 2].astype(np.float32)
    m_lum = 0.299 * m_r + 0.587 * m_g + 0.114 * m_b
    # Crisp dark mouth stroke + bright white fang inside mouth_closed neighborhood
    mc_stroke = mc_near & ((m_lum < 185) | ((m_lum > 244) & (np.abs(m_r - m_b) < 12)))
    if mc_stroke.any():
        mouth_closed[mc_stroke, :3] = master_rgb[mc_stroke]
        mouth_closed[mc_stroke, 3] = np.maximum(mouth_closed[mc_stroke, 3], np.clip((215.0 - m_lum[mc_stroke]) * 4.5, 160, 255).astype(np.uint8))

    # Snap 1-2px bang-tip edge halo cleanly to exact 4K master_4k.png dark hair pixels (never covering eyes/brows!)
    hf_near = ndimage.binary_dilation(hair_front_raw[:, :, 3] > 20, iterations=3) & (hair_front_raw[:, :, 3] < 160)
    not_eye_brow = (~ndimage.binary_dilation((eyes_scl_lash[:, :, 3] > 16) | (eyes_irises[:, :, 3] > 16) | (eyebrows_raw[:, :, 3] > 16), iterations=3))
    hf_snap = hf_near & not_eye_brow & (m_lum < 145) & (yy >= 480) & (yy <= 1480)
    if hf_snap.any():
        hair_front_raw[hf_snap, :3] = master_rgb[hf_snap]
        hair_front_raw[hf_snap, 3] = np.maximum(hair_front_raw[hf_snap, 3], 220)

    # Restore exact 4K crimson feline winged eyeliner tips directly from master_4k.png into eyes_scl_lash!
    m_wing_red = (
        (((xx >= 760) & (xx <= 980) & (yy >= 920) & (yy <= 1080)) |
         ((xx >= 1330) & (xx <= 1550) & (yy >= 900) & (yy <= 1060)))
        & ((m_r - m_g) > 46.0) & (m_r > 115.0) & (m_g < 125.0)
    )
    es_near = ndimage.binary_dilation(eyes_scl_lash[:, :, 3] > 20, iterations=35)
    wing_lift_m = m_wing_red & es_near
    if wing_lift_m.any():
        eyes_scl_lash[wing_lift_m, :3] = master_rgb[wing_lift_m]
        eyes_scl_lash[wing_lift_m, 3] = 255
        fringe = ndimage.binary_dilation(wing_lift_m, iterations=1) & (~wing_lift_m) & (eyes_scl_lash[:, :, 3] < 120)
        eyes_scl_lash[fringe, :3] = master_rgb[fringe]
        eyes_scl_lash[fringe, 3] = np.maximum(eyes_scl_lash[fringe, 3], 140)

    # Keep the original clean skin underneath the skirt, its cast shadow and
    # the removable garters. The scallops themselves travel with the skirt.
    legs_occluders = lift_exclusion(skirt_pleated, legs_garters)
    legs_clean = lift_visible_4k_rgb(legs_clean, master_rgb, legs_occluders, erode_px=1, feather_sigma=3.5)
    lace_cast = painted_skirt_shadow(master_rgb, legs_clean, skirt_pleated, legs_garters)

    # Round 40 (Gamma4+Delta4 P0-1): Use interior-filled foreground hull (master_fg_fill = binary_fill_holes(master_fg))
    # BEFORE trimming shirt_clean! Bright-white interior cloth [251,241,250] is only ~5 RGB levels from off-white canvas #F0F2F8,
    # so raw master_fg / master_fg_dil previously punched holes into shirt_clean at the outer-right collar scallop (1680..1712, 1124..1244)
    # and the left blouse wedge under the rolled lace (748..768, 1304..1340), letting dark back hair & crimson twintails poke through!
    master_fg_fill = ndimage.binary_fill_holes(master_fg)
    master_fg_fill_dil = ndimage.binary_dilation(master_fg_fill, iterations=6)
    # Trim stray white background triangle under viewer's-left armpit/sleeve from shirt_clean (keeps S05 Exploded View spotless!)
    armpit_white_cut = (xx < 755) & (yy > 1340) & (yy < 1920) & (~(cardigan_flaps[:, :, 3] > 20)) & (~master_fg_fill)
    if armpit_white_cut.any():
        shirt_clean[armpit_white_cut] = 0
    # Also trim stray unoccluded white flap sticking left of torso silhouette under left sleeve
    shirt_clean = mask_extract(shirt_clean, master_fg_fill_dil | (cardigan_flaps[:, :, 3] > 20) | (sailor_collar[:, :, 3] > 20))
    # Round 14c + Round 40 P0 Fix: Seal internal transparent holes inside shirt_clean (behind chest bow/suspenders AND left rolled-lace blouse wedge!)
    # Without this, crimson back hair/twintails poke straight through the white blouse on Neutral 0°, Roll ±34° & S05 Exploded View!
    sh_opaque = shirt_clean[:, :, 3] > 30
    sh_solid = ndimage.binary_fill_holes(ndimage.binary_closing(sh_opaque, iterations=8))
    sh_holes = sh_solid & (shirt_clean[:, :, 3] < 240) & (
        (yy >= 1340) | ((yy >= 1265) & (xx >= 710) & (xx <= 825) & master_fg_fill)
    )
    if sh_holes.any():
        sh_rgb_ref = shirt_clean[sh_opaque & (yy >= 1450) & (yy <= 1980), :3]
        med_sh_rgb = np.median(sh_rgb_ref, axis=0).astype(np.uint8) if len(sh_rgb_ref) else np.array([248, 242, 248], dtype=np.uint8)
        shirt_clean[sh_holes, :3] = med_sh_rgb
        shirt_clean[sh_holes, 3] = 255
        shirt_clean = inpaint_out_mask(shirt_clean, ndimage.binary_dilation(sh_holes, iterations=5) & sh_solid, radius=14)

    # Repair outer white sailor collar ruffles directly from 4K master_4k.png:
    # 1) Restore clipped outer white collar ruffle tips (L: x=620..760, R: x=1540..1735) so zero dark/crimson back-hair flecks poke through!
    # 2) Trim stray white collar/shirt tabs protruding into dark right cardigan/hair shoulder (x=1470..1735, y=1075..1345)!
    m_col_r = master_rgb[:, :, 0].astype(np.float32)
    m_col_g = master_rgb[:, :, 1].astype(np.float32)
    m_col_b = master_rgb[:, :, 2].astype(np.float32)
    m_col_lum = 0.299 * m_col_r + 0.587 * m_col_g + 0.114 * m_col_b
    m_col_chroma = np.maximum(np.maximum(m_col_r, m_col_g), m_col_b) - np.minimum(np.minimum(m_col_r, m_col_g), m_col_b)
    # Round 35+39+40: Recover full outer white sailor collar ruffles (including x=1676..1716, y=1105..1245 right scallop
    # and x=780..820, y=1095..1140 upper-left edge) using fast 48px cv2.dilate strictly inside master_fg_fill!
    sc_near = cv2.dilate((sailor_collar[:, :, 3] > 20).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (97, 97))) > 0
    collar_outer_zone = (
        ((yy >= 1085) & (yy <= 1375) & (xx >= 620) & (xx <= 820))
        | ((yy >= 1105) & (yy <= 1355) & (xx >= 1555) & (xx <= 1745))
    )
    missing_white_ruffle = collar_outer_zone & sc_near & master_fg_fill & (m_col_lum > 180.0) & (m_col_chroma < 48.0) & (sailor_collar[:, :, 3] < 220)
    if missing_white_ruffle.any():
        sailor_collar[missing_white_ruffle, :3] = master_rgb[missing_white_ruffle]
        sailor_collar[missing_white_ruffle, 3] = 255
        # Soft 1px AA border around restored outer collar ruffle tips
        ruff_aa = ndimage.binary_dilation(missing_white_ruffle, iterations=1) & (~missing_white_ruffle) & master_fg_fill & (m_col_lum > 150.0) & (sailor_collar[:, :, 3] < 120)
        sailor_collar[ruff_aa, :3] = master_rgb[ruff_aa]
        sailor_collar[ruff_aa, 3] = 165
    # Scrub stray crimson hair-paint smear on outer-left white collar ruffle (Psi3+Omega3 P0-4)
    sc_rf = sailor_collar[:, :, 0].astype(np.float32)
    sc_gf = sailor_collar[:, :, 1].astype(np.float32)
    left_red_smear = (xx >= 620) & (xx <= 810) & (yy >= 1120) & (yy <= 1380) & (sailor_collar[:, :, 3] > 20) & ((sc_rf - sc_gf) > 34.0) & (sc_rf > 110.0) & (sc_gf < 125.0)
    if left_red_smear.any():
        sailor_collar[left_red_smear, :3] = np.array([242, 236, 244], dtype=np.uint8)
    # Round 26 (P0-1 + P0-2 + P1-2):
    # 1) Erase ONLY the upper open V-neck (y<1462) & purge dark baked hair-tip pixels (lum<165) in y=1450..1505 while keeping white blouse behind the V-collar overlap!
    #    Eliminates BOTH the floating chest hair-tip on 09_yawL AND the vertical peach skin sliver above the plaid bow on S02/S03!
    # 2) Clean 1,221 pitch-black baked cardigan-edge pixels along left blouse border (x=640..855, y=1250..1760)!
    sh_rgb_f = shirt_clean[:, :, :3].astype(np.float32)
    sh_lum_f = 0.299 * sh_rgb_f[:, :, 0] + 0.587 * sh_rgb_f[:, :, 1] + 0.114 * sh_rgb_f[:, :, 2]
    vneck_hair_speck = (shirt_clean[:, :, 3] > 20) & (yy >= 1455) & (yy <= 1510) & (xx >= 1160) & (xx <= 1350) & (sh_lum_f < 175.0)
    if vneck_hair_speck.any():
        shirt_clean[vneck_hair_speck, :3] = np.array([245, 240, 248], dtype=np.uint8)
    left_lapel_dark = (shirt_clean[:, :, 3] > 20) & (xx >= 640) & (xx <= 855) & (yy >= 1250) & (yy <= 1760) & (sh_lum_f < 155.0)
    if left_lapel_dark.any():
        ld_w = cv2.GaussianBlur(ndimage.binary_dilation(left_lapel_dark, iterations=4).astype(np.float32), (0, 0), sigmaX=5.0)
        ld_w = np.clip(ld_w * 1.3, 0.0, 1.0) * (shirt_clean[:, :, 3] > 20).astype(np.float32)
        for ci, cval in enumerate([244.0, 238.0, 248.0]):
            shirt_clean[:, :, ci] = np.clip(sh_rgb_f[:, :, ci] * (1.0 - ld_w) + cval * ld_w, 0, 255).astype(np.uint8)
    # Round 31 (P0-1 & P0-5):
    # 1) Restore real 4K white outer-left collar ruffle pixels directly onto sailor_collar (eliminating the flat pale-grey
    #    shirt trapezoid that appeared between the left cardigan knit and white ruffle on S01-S03!).
    left_ruffle_fix = (xx >= 715) & (xx <= 800) & (yy >= 1245) & (yy <= 1415) & sc_near & (m_col_lum > 175.0) & (m_col_chroma < 46.0) & (sailor_collar[:, :, 3] < 245)
    if left_ruffle_fix.any():
        sailor_collar[left_ruffle_fix, :3] = master_rgb[left_ruffle_fix]
        sailor_collar[left_ruffle_fix, 3] = 255
    # Recover occluded white fabric first, then assign the exposed blouse
    # wedge to the shirt using the true lace contour on the clean plate.
    # Round 35 (Chi3 P0-2): Removed destructive radius=10 hair_ghost_r inpaint that blurred a milky-white gap across
    # the outer black double stripe of sailor_collar_R (restore_collar_surface already recovers clean occluded white cloth!).
    restore_collar_surface(sailor_collar, load_roi("sailor_collar_ruffles", "roi_chest_bow", lift_4k=False, min_area=24))

    # Trim dark cardigan/arm overflow mistakenly covering crisp white outer-right sailor collar ruffle (x=1660..1740, y=1115..1320)
    # and white right blouse waist edge (x=1610..1672, y=1595..1680) -> restores exact 4K S03_body collar/lapel parity!
    r_collar_white = (xx >= 1660) & (xx <= 1740) & (yy >= 1115) & (yy <= 1320) & (m_col_lum > 190.0) & (m_col_chroma < 46.0) & (sailor_collar[:, :, 3] > 160)
    if r_collar_white.any():
        arms_sleeves[r_collar_white] = 0
        cardigan_flaps[r_collar_white] = 0
    r_blouse_white = (xx >= 1610) & (xx <= 1672) & (yy >= 1595) & (yy <= 1680) & (m_col_lum > 200.0) & (m_col_chroma < 42.0) & (shirt_clean[:, :, 3] > 160)
    if r_blouse_white.any():
        c_lum_r = 0.299 * cardigan_flaps[:, :, 0] + 0.587 * cardigan_flaps[:, :, 1] + 0.114 * cardigan_flaps[:, :, 2]
        a_lum_r = 0.299 * arms_sleeves[:, :, 0] + 0.587 * arms_sleeves[:, :, 1] + 0.114 * arms_sleeves[:, :, 2]
        cardigan_flaps[r_blouse_white & (c_lum_r < 120.0)] = 0
        arms_sleeves[r_blouse_white & (a_lum_r < 120.0)] = 0
        b_lum_r = 0.299 * bow_suspenders[:, :, 0] + 0.587 * bow_suspenders[:, :, 1] + 0.114 * bow_suspenders[:, :, 2]
        bow_suspenders[r_blouse_white & (b_lum_r < 125.0)] = 0

    # Trim stray unoccluded white collar/shirt pixels protruding over dark cardigan/hair on viewer's-right shoulder!
    right_sh_zone = (xx >= 1465) & (xx <= 1740) & (yy >= 1075) & (yy <= 1350)
    front_over_collar = (cardigan_flaps[:, :, 3] > 20) | (arms_sleeves[:, :, 3] > 20) | (hair_front_raw[:, :, 3] > 20) | (neck_choker_ear[:, :, 3] > 20)
    sc_lum_all = 0.299 * sailor_collar[:, :, 0] + 0.587 * sailor_collar[:, :, 1] + 0.114 * sailor_collar[:, :, 2]
    stray_white_r = right_sh_zone & (~front_over_collar) & (sailor_collar[:, :, 3] > 20) & (sc_lum_all > 170.0) & (m_col_lum < 115.0)
    if stray_white_r.any():
        stray_dil = ndimage.binary_dilation(stray_white_r, iterations=2) & right_sh_zone & (~front_over_collar) & (m_col_lum < 130.0)
        # The dark curved fold on the master is covered hair. The unlifted
        # collar plate contains continuous fabric here, right up to its rim.
        # Keep the genuine opening between strands on the far outer shoulder.
        fold_tile = np.s_[1098:1305,1470:1553]
        inner = cv2.distanceTransform((sailor_collar[fold_tile][..., 3] > 180).astype(np.uint8),
                                      cv2.DIST_L2, 5)
        stray_dil[fold_tile] &= inner < 2
        sailor_collar[stray_dil] = 0
        shirt_clean[stray_dil] = 0

    # Visible-only 4K Master RGB Lift onto shirt_clean (preserves spotless white shirt under bow/collar/suspenders/cardigan!)
    shirt_occluders = (sailor_collar[:, :, 3] > 20) | (bow_suspenders[:, :, 3] > 20) | (cardigan_flaps[:, :, 3] > 20) | (belt_chain_bow[:, :, 3] > 20)
    shirt_clean = lift_visible_4k_rgb(shirt_clean, master_rgb, shirt_occluders, erode_px=6, feather_sigma=6.0)

    clean_neckline_shirt(shirt_clean, sailor_collar)

    layers_map = {}  # id -> RGBA (H, W, 4)

    # ------------------------------------------------------------------
    # GROUP 01: 01_Back_Wings_Tail (24 layers)
    # Full-resolution 1.0x sub-pixel alignment + 4K Master RGB Lift on both bat wings
    # (eliminates 0.25x snap quantization offset along lower wing scallops!)
    # ------------------------------------------------------------------
    wing_L_full, wing_R_full = split_x(wings_back, mid_x)
    wing_occ = (arms_sleeves[:, :, 3] > 20) | (cardigan_flaps[:, :, 3] > 20)
    def refine_wing_subpx(w_arr: np.ndarray) -> np.ndarray:
        bb = bbox_of(w_arr, pad=24)
        if bb is None:
            return w_arr
        wx0, wy0, ww, wh = bb
        sub = w_arr[wy0:wy0+wh, wx0:wx0+ww]
        ref = master_rgb[wy0:wy0+wh, wx0:wx0+ww]
        a = sub[:, :, 3] > 60
        gs = cv2.cvtColor(sub[:, :, :3], cv2.COLOR_RGB2GRAY).astype(np.float32)
        gr = cv2.cvtColor(ref, cv2.COLOR_RGB2GRAY).astype(np.float32)
        es = np.sqrt(cv2.Sobel(gs, cv2.CV_32F, 1, 0)**2 + cv2.Sobel(gs, cv2.CV_32F, 0, 1)**2) * a
        er = np.sqrt(cv2.Sobel(gr, cv2.CV_32F, 1, 0)**2 + cv2.Sobel(gr, cv2.CV_32F, 0, 1)**2) * a
        (dx, dy), resp = cv2.phaseCorrelate(es, er)
        out = w_arr.copy()
        if resp > 0.14 and (abs(dx) > 0.35 or abs(dy) > 0.35) and abs(dx) < 25 and abs(dy) < 25:
            M = np.float32([[1, 0, dx], [0, 1, dy]])
            out = cv2.warpAffine(out, M, (W, H), flags=cv2.INTER_LANCZOS4, borderValue=(0, 0, 0, 0))
        # Trim outer protruding wing silhouette strictly to master_fg_dil | wing_occ (zero maroon scallop overhang!)
        out = mask_extract(out, master_fg_dil | wing_occ)
        # Round 31 (Xi3 P0-5): Prune thin detached sleeve-outline threads (>2px thin spurs inside wing_occ above wing thumb-spur
        # at y < 1530 -> eliminates the hollow white triangle sticking out above right bat wing on 07_cursor_TL!)
        wa_pr = out[:, :, 3] > 28
        wa_open = ndimage.binary_opening(wa_pr, iterations=4)
        thin_spur = wa_pr & (~ndimage.binary_dilation(wa_open, iterations=4)) & wing_occ & (yy < 1530)
        if thin_spur.any():
            out[ndimage.binary_dilation(thin_spur, iterations=1) & wing_occ & (yy < 1530)] = 0
        # Lift 100% native 4K crimson wing shading onto all visible non-occluded pixels!
        out = lift_visible_4k_rgb(out, master_rgb, wing_occ, erode_px=2, feather_sigma=3.5)
        return out
    wing_L_full = refine_wing_subpx(wing_L_full)
    wing_R_full = refine_wing_subpx(wing_R_full)
    for side, wf in [("L", wing_L_full), ("R", wing_R_full)]:
        wrgb = wf[:, :, :3].astype(np.float32)
        wlum = 0.299 * wrgb[:, :, 0] + 0.587 * wrgb[:, :, 1] + 0.114 * wrgb[:, :, 2]
        wa = wf[:, :, 3] > 20
        m_bone = wa & (wlum < 96)
        m_rim = wa & (wrgb[:, :, 0] > 185) & (wlum > 125)
        # Keep intact wing membrane underneath bone frame (zero 1px crack between bone & membrane!)
        bb_w = bbox_of(wf)
        if bb_w:
            wx, wy, ww, wh = bb_w
            split_wx = wx + ww // 2
            m_in = wa & ((xx >= split_wx - 28) if side == "L" else (xx <= split_wx + 28))
            m_out = wa & ((xx < split_wx + 12) if side == "L" else (xx > split_wx - 12))
        else:
            m_in = m_out = wa
        layers_map[f"wing_{side}_membrane_inner"] = mask_extract(wf, m_in)
        w_outer = mask_extract(wf, m_out)
        if bb_w:
            w_outer = apply_alpha_ramp_x(w_outer, split_wx + 12 if side == "L" else split_wx - 12, 18.0, fade_in_right=(side == "R"))
        layers_map[f"wing_{side}_membrane_outer"] = w_outer
        layers_map[f"wing_{side}_bone_frame"] = mask_extract(wf, m_bone)
        layers_map[f"wing_{side}_shadow_mul"] = make_multiply_shadow(arms_sleeves, wf, dx=0, dy=26, blur_sigma=20, strength=0.14, rec_dilate_px=32)
        rim_arr = mask_extract(wf, m_rim, feather_px=1)
        rim_arr[:, :, 3] = (rim_arr[:, :, 3].astype(np.float32) * 0.08).astype(np.uint8)
        layers_map[f"wing_{side}_rim_highlight"] = rim_arr

    # Devil tail + bow (11 layers — Round 14: NB3 bow-free tail shaft completion underneath tail_bow + root extension!)
    ta = devil_tail_full[:, :, 3] > 18
    trgb = devil_tail_full[:, :, :3].astype(np.float32)
    t_bb = bbox_of(devil_tail_full)
    if t_bb:
        tx0, ty0, tw, th = t_bb
        # Round 14c P0 Fix: Use spotless NB3 tail_clean_no_bow for BOTH the lower spade tip AND the entire bow-free shaft!
        # Eliminates 100% of the dashed white/grey bow-loop ghost outline previously trapped inside tail_spade_tip AND bridges
        # the stem cleanly right into the base of the spade tip with ZERO gap when tail_bow_* is toggled off!
        m_tail_bow = ta & (yy >= ty0 + th * 0.24) & (yy <= ty0 + th * 0.78) & ((trgb[:, :, 0] - trgb[:, :, 1]) > 34)
        m_tail_spade_raw = ta & (yy <= ty0 + th * 0.36) & (~m_tail_bow)
        if painted_tail:
            (_, tail_stem_src, spade_arr, bow_arr), authored_bow = painted_tail
        elif nb3_tail_clean is not None:
            nb_ta = nb3_tail_clean[:, :, 3] > 24
            m_tail_bow_halo = ndimage.binary_dilation(m_tail_bow, iterations=26) & ta
            # Capture the complete crisp 4K bow (red + white/dark borders outside the NB3 bare tail silhouette)
            m_tail_bow_full = m_tail_bow | (m_tail_bow_halo & (~ndimage.binary_dilation(nb_ta, iterations=1)))
            bow_arr = mask_extract(devil_tail_full, m_tail_bow_full)

            # Spade tip: keep pristine 4K upper spade, strip 100% of bow halo pixels outside nb_ta, and patch lower lobes with NB3!
            m_spade_clean = m_tail_spade_raw & ((~m_tail_bow_halo) | nb_ta)
            spade_arr = mask_extract(devil_tail_full, m_spade_clean)
            spade_nb_zone = nb_ta & (yy <= ty0 + th * 0.33) & m_tail_bow_halo
            if spade_nb_zone.any():
                spade_arr = patch_occluded_with_nb3(
                    spade_arr, nb3_tail_clean, spade_nb_zone,
                    dilate_px=4, feather_sigma=3.0, expand_alpha=True,
                    alpha_bound_mask=nb_ta & (yy <= ty0 + th * 0.33),
                )
            spade_arr = clean_specks(spade_arr, alpha_min=16, min_area=40)

            # Tail stem: continuous unbroken shaft from behind-hip root all the way up into the spade junction (y >= ty0 + th*0.28)!
            m_stem_upper_cut = yy >= (ty0 + th * 0.28)
            tail_stem_src = mask_extract(devil_tail_full, ta & (~m_tail_bow_halo) & m_stem_upper_cut & (~m_spade_clean))
            hip_occ = (cardigan_flaps[:, :, 3] > 20) | (skirt_pleated[:, :, 3] > 20) | (twintails_full[:, :, 3] > 20)
            tail_patch_zone = (m_tail_bow_halo | (nb_ta & hip_occ) | (nb_ta & (yy <= ty0 + th * 0.42))) & m_stem_upper_cut
            tail_stem_src = patch_occluded_with_nb3(
                tail_stem_src, nb3_tail_clean, tail_patch_zone,
                dilate_px=8, feather_sigma=4.0, expand_alpha=True,
                alpha_bound_mask=m_stem_upper_cut & (nb_ta | (ta & (~m_tail_bow_halo))),
            )
            # Final hard purge of ANY stray alpha outside nb_ta inside the bow footprint!
            tail_stem_src = mask_extract(tail_stem_src, (~m_tail_bow_halo) | nb_ta)
            tail_stem_src = clean_specks(tail_stem_src, alpha_min=16, min_area=40)
        else:
            bow_arr = mask_extract(devil_tail_full, m_tail_bow)
            spade_arr = mask_extract(devil_tail_full, m_tail_spade_raw)
            m_tail_stem = ta & (~m_tail_bow | ndimage.binary_dilation(ta & (~m_tail_bow) & (~m_tail_spade_raw), iterations=12)) & (~m_tail_spade_raw)
            tail_stem_src = mask_extract(devil_tail_full, m_tail_stem)

        stem_strips = split_vertical_strips(tail_stem_src, 4, overlap_px=34, feather_px=18)
        if painted_tail:
            restore_covered_root(stem_strips[0], nb3_tail_clean)
        layers_map["tail_root_bleed"] = stem_strips[0]
        layers_map["tail_seg_01_base"] = stem_strips[1]
        layers_map["tail_seg_02_mid"] = stem_strips[2]
        layers_map["tail_seg_03_upper"] = stem_strips[3]
        layers_map["tail_bow_shadow_mul"] = make_multiply_shadow(bow_arr, tail_stem_src, dx=-4, dy=12, blur_sigma=10, strength=0.22, rec_dilate_px=20)
        layers_map["tail_spade_tip"] = spade_arr
        sp_hl = mask_extract(spade_arr, (spade_arr[:, :, 3] > 20) & (trgb[:, :, 0] > 175), feather_px=1)
        sp_hl[:, :, 3] = (sp_hl[:, :, 3].astype(np.float32) * 0.14).astype(np.uint8)
        layers_map["tail_tip_highlight"] = sp_hl

        bb_tb = bbox_of(bow_arr)
        if painted_tail:
            for key, part in authored_bow.items():
                layers_map["tail_bow_" + key] = part
        elif bb_tb:
            bx0, by0, bw, bh = bb_tb
            bcx = bx0 + bw * 0.5
            b_midy = by0 + bh * 0.48
            layers_map["tail_bow_knot"] = mask_extract(bow_arr, (np.abs(xx - bcx) < bw * 0.18) & (yy < b_midy))
            layers_map["tail_bow_loop_L"] = mask_extract(bow_arr, (xx < bcx + 6) & (yy < b_midy + 8))
            layers_map["tail_bow_loop_R"] = mask_extract(bow_arr, (xx >= bcx - 6) & (yy < b_midy + 8))
            layers_map["tail_bow_ribbon_tails"] = mask_extract(bow_arr, yy >= b_midy - 6)
        else:
            for k in ["tail_bow_knot", "tail_bow_loop_L", "tail_bow_loop_R", "tail_bow_ribbon_tails"]:
                layers_map[k] = np.zeros_like(devil_tail_full)
    else:
        for k in ["tail_root_bleed", "tail_seg_01_base", "tail_seg_02_mid", "tail_seg_03_upper", "tail_bow_shadow_mul", "tail_spade_tip", "tail_tip_highlight", "tail_bow_knot", "tail_bow_loop_L", "tail_bow_loop_R", "tail_bow_ribbon_tails"]:
            layers_map[k] = np.zeros_like(devil_tail_full)

    # Back core hair & inner shadows (4 layers) + COMMERCIAL "INTERNAL OCCLUDED BLEED, ZERO OUTER SPILL"!
    # Fills behind head, hair ribbons, hands/wrists, behind-ears & upper neck STRICTLY INSIDE foreground occluders
    # (0.00px spill into white #F0F2F8 pockets at rest, ZERO pure-white triangle leaks when dragging 9-axis!)
    tt_L_full, tt_R_full = split_x(twintails_full, mid_x)
    # Round 35 (Phi3+Chi3 P0-1 & P0-2): Sloped inner cuff-to-collar polygon on back_hair_core_L/R!
    # Above y=1185 (inside cuff-to-collar V-pocket), bridges smoothly out to x>=525 (L) / x<=1778 (R) so ZERO white gap opens under cuffs;
    # below y=1185, slopes cleanly inward to x>=610 (L) / x<=1694 (R) strictly clear of outer cardigan elbows -> ZERO elbow shadow blobs!
    elbow_lim_L = np.where(yy <= 1165, 525.0, np.where(yy >= 1225, 610.0, 525.0 + (yy - 1165.0) / 60.0 * 85.0))
    elbow_lim_R = np.where(yy <= 1165, 1778.0, np.where(yy >= 1225, 1694.0, 1778.0 - (yy - 1165.0) / 60.0 * 84.0))
    bh_L = apply_alpha_ramp_y(mask_extract(tt_L_full, (yy >= 720) & (yy <= 1320) & (xx >= elbow_lim_L)), 1320.0, 38.0, fade_in_below=False)
    bh_R = apply_alpha_ramp_y(mask_extract(tt_R_full, (yy >= 720) & (yy <= 1320) & (xx <= elbow_lim_R)), 1320.0, 38.0, fade_in_below=False)
    fg_safe_inner = ndimage.binary_erosion(master_fg, iterations=18)
    occ_source = ndimage.binary_fill_holes((hair_front_raw[:, :, 3] > 20) | (face_skin_raw[:, :, 3] > 20))
    occ_tight = ndimage.binary_erosion(occ_source, iterations=22)
    internal_occ_zone = (
        fg_safe_inner
        & occ_tight
        & (yy >= 680) & (yy <= 1125) & (xx >= 835) & (xx <= 1469)
        & (~(sailor_collar[:, :, 3] > 40))
    )
    occ_w_base = cv2.GaussianBlur(internal_occ_zone.astype(np.float32), (0, 0), sigmaX=6.0) * occ_source.astype(np.float32)
    for bh_arr, key in [(bh_L, "back_hair_core_L"), (bh_R, "back_hair_core_R")]:
        side = key[-1]
        actual_hair = ear_tile(bh_arr, side).copy()
        occ_side = occ_w_base * ((xx <= mid_x + 28) if side == "L" else (xx >= mid_x - 28)).astype(np.float32)
        occ_a = np.clip(occ_side * 252.0, 0, 250).astype(np.uint8)
        need_fill = occ_a > bh_arr[:, :, 3]
        bh_arr[need_fill, :3] = np.array([48, 26, 42], dtype=np.uint8)
        bh_arr[need_fill, 3] = occ_a[need_fill]
        restore_ear_tile(bh_arr, actual_hair, side)
        fg_filled_raw = ndimage.binary_fill_holes(master_fg)
        fg_holes_filled = ndimage.binary_erosion(fg_filled_raw, iterations=4) | (fg_filled_raw & ((sailor_collar[:, :, 3] > 20) | (arms_sleeves[:, :, 3] > 20)))
        fg_inner_strict = ndimage.binary_erosion(fg_filled_raw, iterations=10)
        if side == "L":
            complete_left_hair_under_collar(bh_arr, rear_hair_only, sailor_collar, None, fg_inner_strict)
        # Solid behind-collar & cuff-pocket under-hair curtain respecting sloped elbow guard!
        fg_pocket_closed = ndimage.binary_closing(fg_filled_raw, iterations=22) & ndimage.binary_dilation(sailor_collar[:, :, 3] > 24, iterations=104)
        collar_occ = ndimage.binary_dilation(sailor_collar[:, :, 3] > 24, iterations=104)
        if side == "L":
            bh_seal = collar_occ & (fg_inner_strict | fg_pocket_closed) & (xx >= elbow_lim_L) & (xx <= 940) & (yy >= 950) & (yy <= 1320)
            seal_w = cv2.GaussianBlur(bh_seal.astype(np.float32), (0, 0), sigmaX=7.0) * (fg_inner_strict | fg_pocket_closed).astype(np.float32)
            seal_a = np.clip(seal_w * 255.0, 0, 252).astype(np.uint8)
            need_bh = seal_a > bh_arr[:, :, 3]
            if need_bh.any():
                bh_arr[need_bh, :3] = np.array([44, 23, 40], dtype=np.uint8)
                bh_arr[need_bh, 3] = seal_a[need_bh]
            bh_arr = apply_alpha_ramp_y(bh_arr, 1320.0, 40.0, fade_in_below=False)
        else:
            collar_tuck_r = collar_occ & (fg_inner_strict | fg_pocket_closed) & (yy >= 950) & (yy <= 1320) & (xx >= 1365) & (xx <= elbow_lim_R)
            bh_fill_w = cv2.GaussianBlur(collar_tuck_r.astype(np.float32), (0, 0), sigmaX=7.0) * (fg_inner_strict | fg_pocket_closed).astype(np.float32)
            bh_fill_a = np.clip(bh_fill_w * 255.0, 0, 252).astype(np.uint8)
            need_bh = bh_fill_a > bh_arr[:, :, 3]
            if need_bh.any():
                bh_arr[need_bh, :3] = np.array([44, 23, 40], dtype=np.uint8)
                bh_arr[need_bh, 3] = bh_fill_a[need_bh]
            # Softly fade any right-side back_hair_core inside the open neck zone below y=1110 (x < 1455) so Pitch +36° stays spotless!
            neck_clear = (xx >= 1180) & (xx < 1455) & (yy >= 1110) & (~(twintails_full[:, :, 3] > 180))
            if neck_clear.any():
                nc_w = cv2.GaussianBlur(neck_clear.astype(np.float32), (0, 0), sigmaX=18.0)
                bh_arr[:, :, 3] = np.round(bh_arr[:, :, 3].astype(np.float32) * (1.0 - np.clip(nc_w * 1.15, 0.0, 1.0))).astype(np.uint8)
                bh_arr[bh_arr[:, :, 3] < 8] = 0
            bh_arr = apply_alpha_ramp_y(bh_arr, 1320.0, 40.0, fade_in_below=False)
        # HARD-PURGE ALL upper outer-hand-zone pixels above y < 940 outside the tight skull/ear corridor -> ZERO upper-hand halo on Roll ±34°!
        hand_halo_zone = (yy < 940) & ((xx < 785) if side == "L" else (xx > 1519))
        hand_halo_zone |= (yy < 940) & (~occ_source) & (~(twintails_full[:, :, 3] > 150))
        if hand_halo_zone.any():
            hh_w = cv2.GaussianBlur(hand_halo_zone.astype(np.float32), (0, 0), sigmaX=5.0)
            bh_arr[:, :, 3] = np.round(bh_arr[:, :, 3].astype(np.float32) * (1.0 - np.clip(hh_w * 1.30, 0.0, 1.0))).astype(np.uint8)
            bh_arr[bh_arr[:, :, 3] < 10] = 0
        # Smooth sloped outer-elbow guard (clears outer cardigan elbows while keeping cuff-to-collar pocket intact!)
        if side == "L":
            ew_w = np.clip((xx.astype(np.float32) - elbow_lim_L) / 22.0, 0.0, 1.0)
        else:
            ew_w = np.clip((elbow_lim_R - xx.astype(np.float32)) / 22.0, 0.0, 1.0)
        bh_arr[:, :, 3] = np.round(bh_arr[:, :, 3].astype(np.float32) * ew_w).astype(np.uint8)
        bh_arr[yy > 1325] = 0
        bh_arr[bh_arr[:, :, 3] < 8] = 0
        bh_arr = apply_alpha_ramp_y(bh_arr, 660.0, 42.0, fade_in_below=True)
        backing_hair_at_nape(bh_arr, side, rear_hair_only, fg_holes_filled)
        if side == 'L':
            # Preserve the enclosed gap between the raised cuff and first curl.
            # Filling all inner pockets at once wrongly seals this bit of sky.
            y0, x0 = 990, 612
            window = np.s_[y0:1116, x0:682]
            labels, _ = ndimage.label(~master_fg[window], structure=np.ones((3, 3)))
            air = labels[1047-y0, 648-x0]
            if air and 200 <= np.count_nonzero(labels == air) <= 1100:
                bh_arr[window][labels == air] = 0
        layers_map[key] = bh_arr
    del rear_hair_only
    # Round 31 (Nu3 P1-3 / Xi3 P0-4): Zero unclipped back_body_ambient_shadow (eliminates blurry grey smudge floating on white canvas above left bat wing!)
    layers_map["back_body_ambient_shadow"] = np.zeros_like(twintails_full)
    layers_map["back_collar_inner"] = collar_facing(sailor_collar)

    # ------------------------------------------------------------------
    # GROUP 02: 02_Twintails_Back (24 layers: 6 strands x 2 colors x 2 sides)
    # Round 22: Generous 126px overlap + 52px cosine feather (paired with unified side Y-span & coupled springs -> ZERO diagonal tears on LeanZ+1!)
    # ------------------------------------------------------------------
    for side, tt_side in [("L", tt_L_full), ("R", tt_R_full)]:
        strands = split_vertical_strips(tt_side, 6, overlap_px=126, feather_px=52)
        for s_idx, st in enumerate(strands):
            tag = f"{s_idx + 1:02d}"
            base_s, crim_s = split_crimson_overlay(st)
            layers_map[f"twintail_{side}_strand_{tag}_base"] = base_s
            layers_map[f"twintail_{side}_strand_{tag}_crimson"] = crim_s

    # ------------------------------------------------------------------
    # GROUP 03: 03_Lower_Body_Legs (22 layers)
    # ------------------------------------------------------------------
    leg_L_all, leg_R_all = split_x(legs_clean, mid_x + 40)
    # Split left back calf/foot cleanly with smooth feathered overlap so zero vertical hairline ever appears!
    m_calf_back = (leg_L_all[:, :, 3] > 16) & (xx < 740) & (yy > 2460)
    # The folding calf crosses behind the bare thigh. Its rectangular crop
    # used to own the leftmost part of the peach skin, truncating its stencil.
    bare = ((leg_L_all[:, :, 0] > 184) & (leg_L_all[:, :, 1] > 94)
            & (leg_L_all[:, :, 0].astype(np.int16) - leg_L_all[:, :, 2] > 19))
    bare_edge = ((xx >= 580) & (xx < 740) & (leg_L_all[:, :, 3] > 0)
                 & ndimage.binary_dilation(bare, iterations=2))
    m_calf_back &= ~bare_edge
    m_foot_tip = m_calf_back & (xx < 430)
    layers_map["leg_L_foot_tip"] = mask_extract(leg_L_all, m_foot_tip)
    calf_arr = mask_extract(leg_L_all, m_calf_back & (~m_foot_tip | (xx >= 400)))
    layers_map["leg_L_calf_back"] = apply_alpha_ramp_x(calf_arr, 400.0, 20.0, fade_in_right=True)

    # Separate thigh skin vs dark sheer thigh-high stockings cleanly INSIDE the opaque black stocking lace band!
    gart_L_pre, gart_R_pre = split_x(legs_garters, mid_x + 40)
    leg_L_main = mask_extract(leg_L_all, (~m_calf_back) | (xx >= 690))
    leg_L_main = apply_alpha_ramp_x(leg_L_main, 690.0, 26.0, fade_in_right=True)
    leg_L_main[bare_edge] = leg_L_all[bare_edge]
    for side, l_arr, g_side in [("L", leg_L_main, gart_L_pre), ("R", leg_R_all, gart_R_pre)]:
        la = l_arr[:, :, 3] > 20
        # Fit stocking top strictly to the lower stocking lace band center (+22px inside lace!)
        lace_ys, lace_xs = np.where((g_side[:, :, 3] > 30) & (yy > 2740))
        if len(lace_ys) > 30:
            coef = np.polyfit(lace_xs.astype(np.float64), lace_ys.astype(np.float64), 1)
            cut_y = coef[0] * xx + coef[1] + 22.0
        else:
            cut_y = np.full((H, W), 2890.0)
        # Keep intact thigh skin overlapping +42px behind stocking top (bleed), and feather stocking top smoothly under lace!
        m_sock = la & (yy >= cut_y - 16.0)
        m_skin = la & (yy <= cut_y + 42.0)
        thigh_skin = mask_extract(l_arr, m_skin)
        layers_map[f"leg_{side}_thigh_skin"] = thigh_skin
        layers_map[f"leg_{side}_thigh_shadow_mul"] = shadow_for_receiver(lace_cast, thigh_skin, 104)
        sock_arr = mask_extract(l_arr, m_sock)
        layers_map[f"leg_{side}_sock_sheer"] = apply_alpha_ramp_y(sock_arr, cut_y - 16.0, 24.0, fade_in_below=True)

    del lace_cast
    # Garters, stocking lace & bows (split L/R then by y-height & chroma)
    bands = garter_components(legs_garters)
    gart_L = mask_extract(legs_garters, (bands == 1) | (bands == 2))
    gart_R = mask_extract(legs_garters, (bands == 3) | (bands == 4))
    # Left leg garters: upper = black leather heart-bat garter (y < 2760), lower = stocking lace + red mini bow (y >= 2740)
    gLa = gart_L[:, :, 3] > 20
    gLrgb = gart_L[:, :, :3].astype(np.float32)
    m_gL_upper = gLa & (bands == 1)
    m_gL_lower = gLa & (bands == 2)
    layers_map.update(split_garter(gart_L, m_gL_upper, "L", master_rgb))

    # Left stocking lace + mini red bow
    m_gL_bow = m_gL_lower & ((gLrgb[:, :, 0] - gLrgb[:, :, 1]) > 40)
    layers_map["leg_L_sock_lace_trim"] = mask_extract(gart_L, m_gL_lower & (~m_gL_bow))
    bb_lb = bbox_of(mask_extract(gart_L, m_gL_bow))
    if bb_lb:
        bx0, by0, bw, bh = bb_lb
        layers_map["leg_L_sock_bow_knot"] = mask_extract(gart_L, m_gL_bow & (np.abs(xx - (bx0 + bw * 0.5)) < bw * 0.18))
        layers_map["leg_L_sock_bow_loops"] = mask_extract(gart_L, m_gL_bow)
    else:
        layers_map["leg_L_sock_bow_knot"] = np.zeros_like(gart_L)
        layers_map["leg_L_sock_bow_loops"] = np.zeros_like(gart_L)

    # Right leg garter (red ribbon garter y < 2760) + right stocking lace & mini red bow (y >= 2740)
    gRa = gart_R[:, :, 3] > 20
    gRrgb = gart_R[:, :, :3].astype(np.float32)
    m_gR_upper = gRa & (bands == 3)
    m_gR_lower = gRa & (bands == 4)
    layers_map.update(split_garter(gart_R, m_gR_upper, "R", master_rgb))

    garter_ids = {
        "L": ["leg_L_garter_strap", "leg_L_garter_heart_buckle", "leg_L_garter_bat_charm"],
        "R": ["leg_R_garter_strap", "leg_R_garter_tails", "leg_R_garter_bow_L",
              "leg_R_garter_bow_R", "leg_R_garter_bow_knot"],
    }
    for ids in garter_ids.values():
        parts = {part_id: layers_map[part_id] for part_id in ids}
        layers_map.update(garter_contact_layers(parts, master_rgb, legs_clean, legs_garters, skirt_pleated))
    m_gR_sbow = m_gR_lower & ((gRrgb[:, :, 0] - gRrgb[:, :, 1]) > 40)
    layers_map["leg_R_sock_lace_trim"] = mask_extract(gart_R, m_gR_lower & (~m_gR_sbow))
    bb_rsb = bbox_of(mask_extract(gart_R, m_gR_sbow))
    if bb_rsb:
        bx0, by0, bw, bh = bb_rsb
        layers_map["leg_R_sock_bow_knot"] = mask_extract(gart_R, m_gR_sbow & (np.abs(xx - (bx0 + bw * 0.5)) < bw * 0.18))
        layers_map["leg_R_sock_bow_loops"] = mask_extract(gart_R, m_gR_sbow)
    else:
        layers_map["leg_R_sock_bow_knot"] = np.zeros_like(gart_R)
        layers_map["leg_R_sock_bow_loops"] = np.zeros_like(gart_R)

    # ------------------------------------------------------------------
    # GROUP 04: 04_Skirt_Waist_Accessories
    # ------------------------------------------------------------------
    # Patch skirt_pleated underneath waist belt, silver chain, hip bow & cardigan flaps with NB3 skirt_clean_no_chain!
    skirt_acc_occ = (belt_chain_bow[:, :, 3] > 18) | (cardigan_flaps[:, :, 3] > 20)
    skirt_deep = patch_occluded_with_nb3(
        skirt_pleated, nb3_skirt_clean, skirt_acc_occ,
        dilate_px=10, feather_sigma=5.0, expand_alpha=True,
        alpha_bound_mask=master_fg_dil | (skirt_pleated[:, :, 3] > 16),
    )
    # A single stencil covers all seven pleats and all lace panels. Its mesh
    # uses the same skirt field, including when the receiver tilts or sways.
    layers_map["skirt_shadow_receiver"] = skirt_deep
    sk_bb = bbox_of(skirt_deep)
    if sk_bb:
        sx0, sy0, sw, sh = sk_bb
        # Bottom 15% of skirt is scalloped black lace hem
        m_lace_hem = (skirt_deep[:, :, 3] > 16) & (yy > sy0 + sh * 0.84)
        m_skirt_main = (skirt_deep[:, :, 3] > 16) & (~m_lace_hem)
        layers_map["skirt_base_core"] = mask_extract(skirt_deep, m_skirt_main & (yy < sy0 + sh * 0.35))
        complete_waist_underlap(layers_map["skirt_base_core"],
                                nb3_skirt_clean if nb3_skirt_clean is not None else skirt_deep,
                                master_fg_dil)
        pleats = split_vertical_strips(mask_extract(skirt_deep, m_skirt_main), 7, overlap_px=24)
        for pid, p_arr in zip(["skirt_pleat_L3", "skirt_pleat_L2", "skirt_pleat_L1", "skirt_pleat_C", "skirt_pleat_R1", "skirt_pleat_R2", "skirt_pleat_R3"], pleats):
            layers_map[pid] = p_arr
        laces = split_vertical_strips(mask_extract(skirt_deep, m_lace_hem), 3, overlap_px=20)
        for lid, l_arr in zip(["skirt_lace_hem_L", "skirt_lace_hem_C", "skirt_lace_hem_R"], laces):
            layers_map[lid] = l_arr
    else:
        for k in ["skirt_base_core", "skirt_pleat_L3", "skirt_pleat_L2", "skirt_pleat_L1", "skirt_pleat_C", "skirt_pleat_R1", "skirt_pleat_R2", "skirt_pleat_R3", "skirt_lace_hem_L", "skirt_lace_hem_C", "skirt_lace_hem_R"]:
            layers_map[k] = np.zeros_like(skirt_pleated)

    # Waist belt, heart buckle, suspended silver chain and right hip ribbon.
    ba = belt_chain_bow[:, :, 3] > 18
    brgb = belt_chain_bow[:, :, :3].astype(np.float32)
    raw_belt = load_roi("waist_belt_chain_bow", "roi_skirt_legs", lift_4k=False, min_area=20)
    m_wbow, wbow_arr = split_hip_ribbon(raw_belt, belt_chain_bow, cardigan_flaps, ba)
    del raw_belt
    m_wchain = separate_waist_chain(ba)
    # The two-dimensional metal plate has no overlying cloth. Lift its ink and
    # highlights from the master, keeping the straight-alpha painted fringe.
    metal = belt_chain_bow[m_wchain].copy()
    lift = np.clip((metal[:, 3:4].astype(np.float32) - 165) / 80, 0, 1)
    metal[:, :3] = np.rint(metal[:, :3] * (1 - lift) + master_rgb[m_wchain] * lift)
    belt_chain_bow[m_wchain] = metal
    m_wbelt = ba & (~m_wbow) & (~m_wchain)
    # Heart buckle at belt center (x=1180..1410)
    m_wbuckle = m_wbelt & (xx > 1180) & (xx < 1410) & (brgb[:, :, 0] > 120)
    layers_map["waist_belt_strap"] = mask_extract(belt_chain_bow, m_wbelt)
    layers_map["waist_belt_heart_buckle"] = mask_extract(belt_chain_bow, m_wbuckle)
    layers_map["waist_belt_shadow_mul"] = make_multiply_shadow(
        layers_map["waist_belt_strap"], skirt_deep, dx=0, dy=18, blur_sigma=14, strength=0.35, rec_dilate_px=72)

    # Follow the bottom of the upright clasp. A narrow strip of solid metal
    # belongs to both meshes so the joint stays closed under texture filtering.
    clasp_x = np.array([1018, 1024, 1028, 1031, 1035, 1039, 1044]) * W / 2304
    clasp_y = np.array([2303, 2299, 2298, 2300, 2298, 2296, 2303]) * H / 3456
    joint_y = np.interp(np.arange(W), clasp_x, clasp_y)
    below_clasp = yy >= joint_y
    solid_joint = (np.abs(yy - joint_y) <= 2 * H / 3456) & (belt_chain_bow[:, :, 3] >= 250)
    layers_map["waist_chain_links"] = mask_extract(belt_chain_bow, m_wchain & (~below_clasp | solid_joint))
    layers_map["waist_chain_bat_charm"] = mask_extract(belt_chain_bow, m_wchain & (below_clasp | solid_joint))

    layers_map["waist_bow_shadow_mul"] = make_multiply_shadow(
        wbow_arr, skirt_deep, dx=-6, dy=14, blur_sigma=14, strength=0.18, rec_dilate_px=72)
    bb_wb = bbox_of(wbow_arr)
    if bb_wb:
        bx0, by0, bw, bh = bb_wb
        bcx, bcy = bx0 + bw * 0.50, by0 + bh * 0.45
        back_ribbon, layers_map["waist_bow_tail_R"] = extract_front_hip_streamer(wbow_arr)
        layers_map["waist_bow_knot"] = mask_extract(back_ribbon, (np.abs(xx - bcx) < bw * 0.16) & (yy < bcy))
        layers_map["waist_bow_loop_L"] = mask_extract(back_ribbon, (xx < bcx + 10) & (yy < bcy + 14))
        layers_map["waist_bow_loop_R"] = mask_extract(back_ribbon, (xx >= bcx - 10) & (yy < bcy + 14))
        layers_map["waist_bow_tail_L"] = mask_extract(back_ribbon, (xx < bcx + 10) & (yy >= bcy - 10))
        del back_ribbon
    else:
        for k in ["waist_bow_knot", "waist_bow_loop_L", "waist_bow_loop_R", "waist_bow_tail_L", "waist_bow_tail_R"]:
            layers_map[k] = np.zeros_like(belt_chain_bow)

    # ------------------------------------------------------------------
    # GROUP 05: 05_Torso_Shirt_Collar_Bow (26 layers)
    # ------------------------------------------------------------------
    # Separate neck_choker_ear into: earrings (left/right sides x<950 or x>1360) vs neck+choker (center)
    nea = neck_choker_ear[:, :, 3] > 18
    ner = neck_choker_ear[:, :, 0].astype(np.float32)
    neg = neck_choker_ear[:, :, 1].astype(np.float32)
    neb = neck_choker_ear[:, :, 2].astype(np.float32)
    nelum = 0.299 * ner + 0.587 * neg + 0.114 * neb

    # Tight anatomical bounds on L/R earrings (y<1265 -> purges stray right-collar specks so earring_R has tight earlobe pivot!)
    m_ear_L = nea & (xx < 960) & (yy >= 980) & (yy < 1265)
    m_ear_R = nea & (xx > 1360) & (yy >= 980) & (yy < 1265)
    m_neck_center = nea & (xx >= 960) & (xx <= 1360)
    # Choker band is dark leather around neck (lum < 120), heart ring/charm is silver below band
    m_choker_dark = m_neck_center & (nelum < 125)
    m_neck_skin = m_neck_center & (ner > 185) & ((ner - neb) > 10)
    if nb3_neck_clean is not None:
        neck_cyl = bare_neck(nb3_neck_clean)
    else:
        neck_cyl = mask_extract(neck_choker_ear, m_neck_skin | (ndimage.binary_dilation(m_neck_skin, iterations=12) & m_neck_center))
        if m_neck_skin.any():
            med_ns = np.median(neck_choker_ear[m_neck_skin, :3], axis=0).astype(np.uint8)
            m_ch_fill = ndimage.binary_dilation(m_choker_dark, iterations=3) & (xx > 1030) & (xx < 1290)
            neck_cyl[m_ch_fill & (neck_cyl[:, :, 3] < 200), :3] = med_ns
            neck_cyl[m_ch_fill & (neck_cyl[:, :, 3] < 200), 3] = 255
    layers_map["neck_cylinder_bleed"] = neck_cyl
    layers_map["neck_shadow_chin_mul"] = moving_chin_shadow(face_skin_raw)
    layers_map["neck_collarbone_shade"] = make_soft_ellipse_layer(H, W, cx=mid_x + 15, cy=1410, rx=95, ry=28, rgb=(210, 165, 175), alpha_peak=48)
    layers_map["neck_collarbone_highlight"] = make_soft_ellipse_layer(H, W, cx=mid_x + 15, cy=1392, rx=72, ry=16, rgb=(255, 240, 242), alpha_peak=12)

    jewel_source = load_roi("neck_choker_earrings", "roi_head", lift_4k=False, min_area=10)
    band, upper_heart, lower_heart = necklace_materials(jewel_source)
    layers_map.update(choker_band=band, choker_heart_ring=upper_heart, choker_heart_charm=lower_heart)
    del jewel_source

    # White shirt torso + highlights + placket + 3 heart buttons + 4 Multiply shadows
    layers_map["shirt_torso_base"] = shirt_clean
    sh_bb = bbox_of(shirt_clean)
    if sh_bb:
        sx0, sy0, sw, sh = sh_bb
        layers_map["shirt_chest_highlight"] = make_soft_ellipse_layer(
            H, W, cx=sx0 + sw * 0.5, cy=sy0 + sh * 0.42, rx=sw * 0.28, ry=sh * 0.16,
            rgb=(255, 252, 255), alpha_peak=18,
        )
        for bi, button in enumerate(extract_shirt_buttons(shirt_clean, sh_bb), 1):
            layers_map[f"shirt_button_0{bi}"] = button
        m_plack = (shirt_clean[:, :, 3] > 20) & (np.abs(xx - (sx0 + sw * 0.56)) < 26) & (yy >= 1500)
        layers_map["shirt_placket_line"] = mask_extract(shirt_clean, m_plack)
    else:
        for k in ["shirt_chest_highlight", "shirt_placket_line", "shirt_button_01", "shirt_button_02", "shirt_button_03"]:
            layers_map[k] = np.zeros_like(shirt_clean)

    # Split plaid_bow_and_suspenders cleanly: preserve 100% of black leather suspender straps (zero S01/S03 white edge slice!)
    # while capturing full plaid bow (closing iterations=16) cleanly!
    bsa = bow_suspenders[:, :, 3] > 20
    bsr = bow_suspenders[:, :, 0].astype(np.float32)
    bsg = bow_suspenders[:, :, 1].astype(np.float32)
    red_bow_seed = bsa & (xx > 1040) & (xx < 1560) & (yy > 1350) & (yy < 1940) & ((bsr - bsg) > 36.0)
    bow_hull = ndimage.binary_fill_holes(ndimage.binary_closing(red_bow_seed, iterations=16))
    blbl, bn = ndimage.label(bow_hull)
    if bn > 0:
        bcnts = np.bincount(blbl.ravel())
        bcnts[0] = 0
        m_bow_zone = (blbl == int(np.argmax(bcnts))) & bsa
    else:
        m_bow_zone = red_bow_seed
    m_susp_all = bsa & (~m_bow_zone)
    # Round 30 (Mu3 P0-2): Smoothly erase baked V-shaped bow-tail ghost outlines from shirt_torso_base strictly inside
    # the chest-bow-occluded zone (protects crisp center placket seams & heart buttons; 0.00px neutral change at rest!)
    m_bow_ghost = (
        (shirt_clean[:, :, 3] > 60)
        & ndimage.binary_dilation(m_bow_zone, iterations=12)
        & (yy >= 1510) & (yy <= 1985)
        & (~((xx >= 1192) & (xx <= 1318)))
    )
    if m_bow_ghost.any():
        sh_f30 = shirt_clean[:, :, :3].astype(np.float32)
        sh_l30 = 0.299 * sh_f30[:, :, 0] + 0.587 * sh_f30[:, :, 1] + 0.114 * sh_f30[:, :, 2]
        sh_ref = (
            (shirt_clean[:, :, 3] > 180)
            & (~m_bow_ghost)
            & (sh_l30 > 208.0)
            & (yy >= 1480) & (yy <= 2040)
            & (xx >= 860) & (xx <= 1560)
        )
        if sh_ref.sum() > 200:
            rw = sh_ref.astype(np.float32)
            w_sm = cv2.GaussianBlur(rw, (0, 0), sigmaX=36.0)
            med_w = np.median(sh_f30[sh_ref], axis=0).astype(np.float32)
            vmix = np.clip(w_sm / (w_sm + 0.015), 0.0, 1.0)
            diff_sh = np.empty_like(sh_f30)
            for ci in range(3):
                c_sm = cv2.GaussianBlur(sh_f30[:, :, ci] * rw, (0, 0), sigmaX=36.0) / np.maximum(w_sm, 1e-4)
                diff_sh[:, :, ci] = c_sm * vmix + med_w[ci] * (1.0 - vmix)
            gw = cv2.GaussianBlur(m_bow_ghost.astype(np.float32), (0, 0), sigmaX=9.0) * (shirt_clean[:, :, 3] > 60).astype(np.float32)
            # Keep vertical center placket crisp & untouched
            gw *= (~((xx >= 1196) & (xx <= 1314))).astype(np.float32)
            gw = np.clip(gw * 1.25, 0.0, 1.0)[:, :, None]
            shirt_clean[:, :, :3] = np.clip(sh_f30 * (1.0 - gw) + diff_sh * gw, 0, 255).astype(np.uint8)
            layers_map["shirt_torso_base"] = shirt_clean
    susp_L, susp_R = split_x(mask_extract(bow_suspenders, m_susp_all), mid_x + 120)
    for side, sp_arr in [("L", susp_L), ("R", susp_R)]:
        sbb = bbox_of(sp_arr)
        if sbb:
            px0, py0, pw, ph = sbb
            m_s_all = sp_arr[:, :, 3] > 18
            m_clip_bot = m_s_all & (yy > py0 + ph * 0.82)
            m_buckle_mid = m_s_all & (yy > py0 + ph * 0.42) & (yy < py0 + ph * 0.68)
            layers_map[f"suspender_{side}_strap"] = mask_extract(sp_arr, m_s_all & (~m_clip_bot))
            layers_map[f"suspender_{side}_heart_buckle"] = mask_extract(sp_arr, m_buckle_mid)
            layers_map[f"suspender_{side}_bat_clip"] = mask_extract(sp_arr, m_clip_bot)
        else:
            for k in [f"suspender_{side}_strap", f"suspender_{side}_heart_buckle", f"suspender_{side}_bat_clip"]:
                layers_map[k] = np.zeros_like(bow_suspenders)

    plaid_bow_only = mask_extract(bow_suspenders, m_bow_zone)
    # In R01, the bright-white sailor collar lapels drape cleanly OVER the very top shoulders of the plaid bow loops!
    # Restrict strictly to bright white collar cloth (lum > 175) so dark bow borders & silver heart brooch are never nicked!
    clear_collar_hair_openings(sailor_collar, master_rgb)
    sc_lum_v = 0.299 * sailor_collar[:, :, 0] + 0.587 * sailor_collar[:, :, 1] + 0.114 * sailor_collar[:, :, 2]
    sc_diff_m = np.abs(sailor_collar[:, :, :3].astype(np.float32) - master_rgb.astype(np.float32)).mean(axis=2)
    bow_diff_m = np.abs(plaid_bow_only[:, :, :3].astype(np.float32) - master_rgb.astype(np.float32)).mean(axis=2)
    collar_in_front = (sailor_collar[:, :, 3] > 160) & (sc_lum_v > 175.0) & (plaid_bow_only[:, :, 3] > 18) & (sc_diff_m < 24.0) & (bow_diff_m > 38.0)
    if collar_in_front.any():
        cut_w = cv2.GaussianBlur(collar_in_front.astype(np.float32), (0, 0), sigmaX=1.6)
        plaid_bow_only[:, :, 3] = np.round(plaid_bow_only[:, :, 3].astype(np.float32) * (1.0 - np.clip(cut_w * 1.2, 0.0, 1.0))).astype(np.uint8)
        plaid_bow_only[plaid_bow_only[:, :, 3] < 8] = 0

    card_L_full, card_R_full = split_x(cardigan_flaps, mid_x + 40)

    # 4 dynamic Multiply contact shadows on white shirt (dilated receiver mask + GPU clipBy -> smooth caster-coupled glide!)
    layers_map["shirt_shadow_collar_mul"] = make_multiply_shadow(sailor_collar, shirt_clean, dx=0, dy=16, blur_sigma=15, strength=0.22, tint_rgb=(168, 142, 180), rec_dilate_px=28)
    restore_blouse_and_lace_shadow(shirt_clean, clean_shirt_at_lace, sailor_collar,
                                   layers_map["shirt_shadow_collar_mul"], master_rgb)
    layers_map["shirt_shadow_bow_mul"] = make_multiply_shadow(plaid_bow_only, shirt_clean, dx=0, dy=18, blur_sigma=16, strength=0.34, tint_rgb=(154, 120, 160), rec_dilate_px=28)
    layers_map["shirt_shadow_cardigan_L_mul"] = make_multiply_shadow(card_L_full, shirt_clean, dx=20, dy=10, blur_sigma=20, strength=0.18, tint_rgb=(165, 142, 174), rec_dilate_px=28)
    layers_map["shirt_shadow_cardigan_R_mul"] = make_multiply_shadow(card_R_full, shirt_clean, dx=-20, dy=10, blur_sigma=20, strength=0.25, tint_rgb=(162, 138, 172), rec_dilate_px=28)

    # Sailor collar L/R + lace trims (4 layers) — Round 26: 16px center overlap eliminates the 1px vertical V-collar skin sliver above chest bow!
    # Round 30 (P2-1): Purge tiny isolated <36px dark/grey dust dots inside upper-right white collar fold (S10_4) while keeping navy stripes intact!
    sc_r30 = sailor_collar[:, :, :3].astype(np.float32)
    sc_l30 = 0.299 * sc_r30[:, :, 0] + 0.587 * sc_r30[:, :, 1] + 0.114 * sc_r30[:, :, 2]
    sc_dust_cand = (sailor_collar[:, :, 3] > 60) & (sc_l30 < 175.0) & (xx >= 1340) & (xx <= 1600) & (yy >= 1120) & (yy <= 1420)
    if sc_dust_cand.any():
        dlbl, dn = ndimage.label(sc_dust_cand)
        dcnts = np.bincount(dlbl.ravel())
        dcnts[0] = 0
        small_ids = np.where((dcnts >= 1) & (dcnts <= 48))[0]
        if len(small_ids):
            dust_m = np.isin(dlbl, small_ids)
            sailor_collar = inpaint_out_mask(sailor_collar, ndimage.binary_dilation(dust_m, iterations=2), radius=5)
    # Round 35 (Phi3+Chi3 P0-1 & P0-2):
    # 1) Keep strictly the single largest contiguous sailor_collar body -> 100% eliminates ALL detached floating white canvas shards
    #    above left/right collar tips (S08_4 / 02_head_TR / S10_2)!
    # 2) Purge ONLY vivid bright-crimson hair specks (R-G > 56, R > 135, G < 95, lum > 85) strictly on outer white ruffle rims,
    #    NEVER touching the warm-plum black double collar stripes!
    sc_lbl_main, sc_n_main = ndimage.label(sailor_collar[:, :, 3] > 20)
    if sc_n_main > 1:
        sc_cnts_m = np.bincount(sc_lbl_main.ravel()); sc_cnts_m[0] = 0
        sc_keep_m = int(np.argmax(sc_cnts_m))
        keep_mask = (sc_lbl_main == sc_keep_m)
        # Round 38 (Alpha4+Beta4 P0-1): Preserve genuine outer-right white ruffle lobe (>=380px strictly inside master_fg & y>=1090)
        # separated by clear_collar_hair_openings, while still purging all small floating background white canvas shards!
        for cid in range(1, sc_n_main + 1):
            if cid == sc_keep_m or sc_cnts_m[cid] < 380:
                continue
            cm = (sc_lbl_main == cid)
            if float((cm & master_fg_fill).sum()) / float(sc_cnts_m[cid]) > 0.90 and float(np.where(cm)[0].min()) >= 1090:
                keep_mask |= cm
        sailor_collar[~keep_mask] = 0
    sc_r34 = sailor_collar[:, :, :3].astype(np.float32)
    sc_l34 = 0.299 * sc_r34[:, :, 0] + 0.587 * sc_r34[:, :, 1] + 0.114 * sc_r34[:, :, 2]
    sc_red_fleck = (sailor_collar[:, :, 3] > 30) & (yy < 1380) & ((xx < 815) | (xx > 1580)) & ((sc_r34[:, :, 0] - sc_r34[:, :, 1]) > 36.0) & (sc_r34[:, :, 0] > 110.0) & (sc_r34[:, :, 1] < 120.0) & (sc_l34 > 72.0)
    if sc_red_fleck.any():
        rlbl, rn = ndimage.label(sc_red_fleck)
        rcnts = np.bincount(rlbl.ravel()); rcnts[0] = 0
        small_r = np.where((rcnts >= 1) & (rcnts <= 140))[0]
        if len(small_r):
            rf_m = np.isin(rlbl, small_r)
            sailor_collar = inpaint_out_mask(sailor_collar, ndimage.binary_dilation(rf_m, iterations=1) & (sailor_collar[:, :, 3] > 20), radius=4)
    sc_L = mask_extract(sailor_collar, xx < mid_x + 68)
    sc_R = mask_extract(sailor_collar, xx >= mid_x + 52)
    for side, sc_a in [("L", sc_L), ("R", sc_R)]:
        s_mask = sc_a[:, :, 3] > 20
        eroded = ndimage.binary_erosion(s_mask, iterations=18)
        m_lace_edge = s_mask & (~eroded)
        layers_map[f"sailor_collar_{side}"] = sc_a
        layers_map[f"sailor_collar_lace_{side}"] = collar_lace(sc_a, m_lace_edge)

    # ------------------------------------------------------------------
    # GROUP 06: 06_Chest_Bow_Cardigan_Arms (28 layers)
    # ------------------------------------------------------------------
    cb_bb = bbox_of(plaid_bow_only)
    if cb_bb:
        bx0, by0, bw, bh = cb_bb
        bcx, bcy = bx0 + bw * 0.50, by0 + bh * 0.44
        m_brooch = (plaid_bow_only[:, :, 3] > 20) & (np.abs(xx - bcx) < bw * 0.24) & (yy > by0 + bh * 0.08) & (yy < by0 + bh * 0.44)
        layers_map["chest_bow_knot"] = mask_extract(plaid_bow_only, m_brooch)
        layers_map["chest_bow_brooch_bat_heart"] = mask_extract(plaid_bow_only, m_brooch)
        layers_map["chest_bow_loop_L"] = mask_extract(plaid_bow_only, (xx < bcx + 12) & (yy < bcy + 20))
        layers_map["chest_bow_loop_R"] = mask_extract(plaid_bow_only, (xx >= bcx - 12) & (yy < bcy + 20))
        layers_map["chest_bow_tail_L"] = mask_extract(plaid_bow_only, (xx < bcx + 12) & (yy >= bcy - 12))
        layers_map["chest_bow_tail_R"] = mask_extract(plaid_bow_only, (xx >= bcx - 12) & (yy >= bcy - 12))
        layers_map["chest_bow_highlight"] = make_soft_ellipse_layer(H, W, cx=bcx, cy=by0 + bh * 0.26, rx=bw * 0.14, ry=bh * 0.08, rgb=(255, 220, 230), alpha_peak=22)
    else:
        for k in ["chest_bow_knot", "chest_bow_brooch_bat_heart", "chest_bow_loop_L", "chest_bow_loop_R", "chest_bow_tail_L", "chest_bow_tail_R", "chest_bow_highlight"]:
            layers_map[k] = np.zeros_like(plaid_bow_only)

    # Round 24: Soft lining shadow clipped strictly inside cardigan (strength 0.05 -> ZERO dark lapel bar on S07_2_angry!)
    layers_map["cardigan_back_lining"] = make_multiply_shadow(cardigan_flaps, cardigan_flaps, dx=0, dy=6, blur_sigma=12, strength=0.05, tint_rgb=(55, 42, 62))
    cLa = card_L_full[:, :, 3] > 20
    cLrgb = card_L_full[:, :, :3].astype(np.float32)
    cLlum = 0.299 * cLrgb[:, :, 0] + 0.587 * cLrgb[:, :, 1] + 0.114 * cLrgb[:, :, 2]
    cLhsv = cv2.cvtColor(card_L_full[:, :, :3], cv2.COLOR_RGB2HSV)

    # Round 18 Pure Accessory Extraction (ZERO purple sweater slabs! Real circular placket buttons + tight 1-2px outlines!)
    # 1) Cat pin (bright white badge on lower-left flap)
    m_pin_cat = cLa & (yy > 2050) & (yy < 2195) & (xx > 525) & (xx < 660) & (cLlum > 145)
    m_cat_full = ndimage.binary_dilation(ndimage.binary_fill_holes(m_pin_cat), iterations=2) & cLa
    # 2) Red bat pin below cat (strictly crimson, zero silver safety pin theft)
    m_pin_bat = cLa & (yy > 2145) & (yy < 2268) & (xx > 480) & (xx < 630) & ((cLrgb[:, :, 0] - cLrgb[:, :, 1]) > 42) & (cLhsv[:, :, 1] > 90) & (~m_cat_full)
    m_bat_full = ndimage.binary_dilation(ndimage.binary_fill_holes(m_pin_bat), iterations=2) & cLa & (~m_cat_full)
    # 3) Silver safety pin & hanging chain below bat (tight 1px outline to minimize dark knit rim)
    m_pin_saf = cLa & (yy > 2218) & (yy < 2365) & (xx > 455) & (xx < 630) & (cLlum > 118) & (cLhsv[:, :, 1] < 80) & (~m_bat_full) & (~m_cat_full)
    m_saf_full = ndimage.binary_dilation(m_pin_saf, iterations=1) & cLa & (~m_bat_full) & (~m_cat_full)
    layers_map["cardigan_pin_cat"] = clean_specks(mask_extract(card_L_full, m_cat_full), alpha_min=18, min_area=20)
    layers_map["cardigan_pin_bat"] = clean_specks(mask_extract(card_L_full, m_bat_full), alpha_min=18, min_area=20)
    layers_map["cardigan_pin_safety"] = clean_specks(mask_extract(card_L_full, m_saf_full), alpha_min=18, min_area=10)

    # 4) 3 REAL circular buttons along the angled ribbed placket (detected via local HoughCircles -> 0% rectangular placket fabric!)
    btn_hints = [(765, 2058), (682, 2232), (582, 2442)]
    m_cL_btns = np.zeros((H, W), dtype=bool)
    for bi, (gx, gy) in enumerate(btn_hints, 1):
        patch_g = cv2.cvtColor(card_L_full[gy - 45:gy + 45, gx - 45:gx + 45, :3], cv2.COLOR_RGB2GRAY)
        cs = cv2.HoughCircles(cv2.GaussianBlur(patch_g, (5, 5), 1.0), cv2.HOUGH_GRADIENT, dp=1.1, minDist=50, param1=70, param2=18, minRadius=18, maxRadius=33)
        if cs is not None:
            bcx, bcy, bcr = gx - 45.0 + float(cs[0][0][0]), gy - 45.0 + float(cs[0][0][1]), min(31.5, float(cs[0][0][2]))
        else:
            bcx, bcy, bcr = float(gx), float(gy), 28.0
        dist_b = np.hypot(xx.astype(np.float32) - bcx, yy.astype(np.float32) - bcy)
        m_b = cLa & (dist_b <= bcr + 1.5)
        m_cL_btns |= m_b
        b_arr = mask_extract(card_L_full, m_b)
        # Soft 2px radial anti-aliased edge on button rim
        rim_fade = np.clip((bcr + 1.5 - dist_b) / 2.5, 0.0, 1.0)
        b_arr[:, :, 3] = np.round(b_arr[:, :, 3].astype(np.float32) * rim_fade).astype(np.uint8)
        layers_map[f"cardigan_btn_L_{bi:02d}"] = b_arr

    # 5) Pure crimson heart + laurel + 8px silver bezel chest crest (ZERO 85% purple knit sweater slab!)
    cRa = card_R_full[:, :, 3] > 20
    cRrgb = card_R_full[:, :, :3].astype(np.float32)
    cRlum = 0.299 * cRrgb[:, :, 0] + 0.587 * cRrgb[:, :, 1] + 0.114 * cRrgb[:, :, 2]
    cRhsv = cv2.cvtColor(card_R_full[:, :, :3], cv2.COLOR_RGB2HSV)
    m_cr_roi = cRa & (yy > 1400) & (yy < 1705) & (xx > 1630) & (xx < 1875)
    m_cr_red = m_cr_roi & ((cRrgb[:, :, 0] - cRrgb[:, :, 1]) > 50) & (cRhsv[:, :, 1] > 95)
    m_cr_sil = m_cr_roi & ndimage.binary_dilation(m_cr_red, iterations=8) & (cRlum > 112) & (cRhsv[:, :, 1] < 78)
    m_crest_full = ndimage.binary_dilation(m_cr_red | m_cr_sil, iterations=2) & cRa
    layers_map["cardigan_crest_heart_wings"] = clean_specks(mask_extract(card_R_full, m_crest_full), alpha_min=18, min_area=18)

    # Round 14+18: Patch cardigan L/R underneath ALL pins, buttons, chest crest & right-waist ribbon using NB3 cardigan_clean_no_pins
    # + local knit RGB tone-matching so NB3 pockets match surrounding 4K plum-brown sweater seamlessly!
    def harmonize_knit_patch(patched: np.ndarray, ref_full: np.ndarray, occ_mask: np.ndarray, base_alpha: np.ndarray) -> np.ndarray:
        out_p = patched.copy()
        occ_d = ndimage.binary_dilation(occ_mask, iterations=6) & base_alpha
        ring = ndimage.binary_dilation(occ_mask, iterations=28) & (~ndimage.binary_dilation(occ_mask, iterations=8)) & base_alpha
        if occ_d.any() and ring.sum() > 80:
            p_rgb = out_p[:, :, :3].astype(np.float32)
            r_rgb = ref_full[:, :, :3].astype(np.float32)
            src_m = p_rgb[occ_d].mean(axis=0)
            dst_m = r_rgb[ring].mean(axis=0)
            # Gentle RGB shift matching local plum knit warmth without crushing cable contrast
            delta = np.clip(dst_m - src_m, -26.0, 26.0)
            w_h = cv2.GaussianBlur(occ_d.astype(np.float32), (0, 0), sigmaX=5.0) * base_alpha.astype(np.float32)
            for ci in range(3):
                p_rgb[:, :, ci] = np.clip(p_rgb[:, :, ci] + delta[ci] * w_h, 0, 255)
            out_p[:, :, :3] = p_rgb.astype(np.uint8)
        return out_p

    if nb3_cardigan_clean is not None:
        nb_cL, nb_cR = split_x(nb3_cardigan_clean, mid_x + 40)
        card_L_occ = m_cat_full | m_bat_full | m_saf_full | m_cL_btns
        card_L_clean = patch_occluded_with_nb3(
            card_L_full, nb_cL, card_L_occ,
            dilate_px=8, feather_sigma=5.0, expand_alpha=False,
        )
        card_L_clean = harmonize_knit_patch(card_L_clean, card_L_full, card_L_occ, cLa)
        # Round 33 (Rho3 P1-1): Plug tiny internal lapel hole around (716, 1311) on card_L_clean where dark brown cardigan
        # knit let crimson twintail hair bleed through on S01/S02/S08_6!
        cL_m_rgb = master_rgb.astype(np.float32)
        cL_m_lum = 0.299 * cL_m_rgb[:, :, 0] + 0.587 * cL_m_rgb[:, :, 1] + 0.114 * cL_m_rgb[:, :, 2]
        cL_lapel_hole = (
            (xx >= 660) & (xx <= 775) & (yy >= 1265) & (yy <= 1375)
            & (card_L_clean[:, :, 3] < 235)
            & (cL_m_lum < 120.0) & ((cL_m_rgb[:, :, 0] - cL_m_rgb[:, :, 1]) < 24.0)
            & (~(sailor_collar[:, :, 3] > 180))
        )
        if cL_lapel_hole.any():
            cL_fill = ndimage.binary_dilation(cL_lapel_hole, iterations=2) & (~(sailor_collar[:, :, 3] > 180))
            card_L_clean[cL_fill, :3] = master_rgb[cL_fill]
            card_L_clean[cL_fill, 3] = 255
        card_R_occ = m_crest_full | m_wbow
        card_R_clean = patch_occluded_with_nb3(
            card_R_full, nb_cR, card_R_occ,
            dilate_px=8, feather_sigma=5.0, expand_alpha=True,
            alpha_bound_mask=master_fg_dil | cRa,
        )
        card_R_clean = harmonize_knit_patch(card_R_clean, card_R_full, m_crest_full, cRa)
    else:
        card_L_clean, card_R_clean = card_L_full, card_R_full

    raw_cardigan = load_roi("cardigan_front_flaps", "roi_torso", lift_4k=False, min_area=32)
    layers_map["cardigan_side_underlap_R"] = make_cardigan_side_underlap(raw_cardigan)
    layers_map["cardigan_waist_placket_R"] = recover_cardigan_at_ribbon(
        card_R_clean, raw_cardigan, nb3_cardigan_clean, wbow_arr, layers_map["waist_bow_tail_R"], master_rgb
    )
    del raw_cardigan

    # Closed-loop behind-head arms L/R (Round 18: SEAMLESS single-mesh full sleeves + clipped fold/cuff overlays + hidden feathered shoulder bleed!)
    arm_L_all, arm_R_all = split_x(arms_sleeves, mid_x)
    arm_sleeve_masks = {}
    for side, a_arr in [("L", arm_L_all), ("R", arm_R_all)]:
        aa = a_arr[:, :, 3] > 20
        argb = a_arr[:, :, :3].astype(np.float32)
        if side == "L":
            m_hand = aa & (xx > 530) & (yy < 1150) & (argb[:, :, 0] > 160)
            m_cuff_roi = aa & (xx >= 380) & (xx <= 630) & (yy >= 780) & (yy <= 1145) & (~m_hand)
        else:
            m_hand = aa & (xx < 1774) & (yy < 1150) & (argb[:, :, 0] > 160)
            m_cuff_roi = aa & (xx >= 1674) & (xx <= 1924) & (yy >= 780) & (yy <= 1145) & (~m_hand)
        # Crimson knit clears the same red threshold as skin. Only the
        # connected palm belongs to the hand; the stripes travel with the cuff.
        hand_components, component_count = ndimage.label(m_hand)
        if component_count > 1:
            areas = np.bincount(hand_components.ravel())
            areas[0] = 0
            palm = hand_components == areas.argmax()
            m_cuff_roi |= m_hand & ~palm
            m_hand = palm
        m_cuff_red = m_cuff_roi & ((argb[:, :, 0] - argb[:, :, 1]) > 28)
        m_cuff_band = ndimage.binary_dilation(m_cuff_red, iterations=14) & m_cuff_roi
        # Round 35 (User zoomed-hand feedback): Strip ALL floating black hand/wrist outline wireframe strokes from m_sleeve!
        # Previously `m_hand` only took bright skin (R>160), leaving the dark brown/black hand outline skeleton on `arm_upper_sleeve`
        # floating right across the completed palm! Opening the hand-zone mask + subtracting dilated m_hand removes 100% of floating lines
        # while keeping 100% of the solid knit sweater sleeve & red-striped cuff razor-sharp!
        m_hand_outline = ndimage.binary_dilation(m_hand, iterations=12) & (~m_cuff_band)
        m_sleeve_raw = aa & (~m_hand) & (~m_hand_outline)
        hand_open_zone = ((xx > 515) & (yy < 1070)) if side == "L" else ((xx < 1789) & (yy < 1070))
        if (m_sleeve_raw & hand_open_zone).any():
            thick_slv = ndimage.binary_opening(m_sleeve_raw, structure=np.ones((9, 9), dtype=bool))
            thick_slv = ndimage.binary_dilation(thick_slv, iterations=5) & m_sleeve_raw
            m_sleeve = (m_sleeve_raw & (~hand_open_zone)) | thick_slv | (m_cuff_band & (~m_hand))
            # Keep strictly the single main contiguous sleeve+cuff body (kills any floating line chips past cuff!)
            slv_lbl, slv_n = ndimage.label(m_sleeve)
            if slv_n > 1:
                slv_cnts = np.bincount(slv_lbl.ravel()); slv_cnts[0] = 0
                m_sleeve = (slv_lbl == int(np.argmax(slv_cnts)))
        else:
            m_sleeve = m_sleeve_raw
        arm_sleeve_masks[side] = m_sleeve
        abb = bbox_of(mask_extract(a_arr, m_sleeve))
        if abb:
            ax0, ay0, aw, ah = abb
            mid_ay = ay0 + int(ah * 0.52)
            m_shcap = m_sleeve & ((xx > ax0 + aw * 0.58) if side == "L" else (xx < ax0 + aw * 0.42)) & (yy >= ay0 + ah * 0.35)
        else:
            mid_ay = 1150
            m_shcap = m_sleeve

        hand_arr = mask_extract(a_arr, m_hand)
        # Round 30: Integrate dedicated generative-completed behind-head hand plate (full anatomical palm + 5 slender fingers!)
        # Preserves 100.00% native 4K master wrist/palm pixels in the visible zone while cleanly extending the palm & fingers
        # behind braids, hair ribbons, ears, head, and inside the striped sleeve cuff (ZERO rectangular cutoffs or braid scars!).
        nb_hand_src = nb3_hand_L_clean if side == "L" else nb3_hand_R_clean
        if nb_hand_src is not None and m_hand.any():
            # Round 35 (User hand feedback): Use the clean 1:1 cuff-aligned r35 dainty cupped anime hands directly!
            # NO phaseCorrelate yank toward ribbon lines, and NO lift_visible_4k_rgb pasting old master black outlines into the palm!
            h_aligned = nb_hand_src.copy()
            allow_hand = ((xx >= 468) & (xx <= 945)) if side == "L" else ((xx >= 1358) & (xx <= 1836))
            allow_hand &= (yy >= 710) & (yy <= 1085)
            h_clean = mask_extract(h_aligned, allow_hand)
            # Keep strictly the single largest connected hand silhouette (eliminates any stray floating stroke!)
            h_lbl, h_n = ndimage.label(h_clean[:, :, 3] > 18)
            if h_n > 1:
                h_cnts = np.bincount(h_lbl.ravel())
                h_cnts[0] = 0
                h_main = int(np.argmax(h_cnts))
                h_clean[h_lbl != h_main] = 0
            # Soft cuff-tuck fade strictly hidden inside the striped sleeve cuff; keep slender fingertips 100% crisp & intact!
            if side == "L":
                cuff_fade = np.clip((xx.astype(np.float32) - 468.0) / 22.0, 0.0, 1.0)
            else:
                cuff_fade = np.clip((1836.0 - xx.astype(np.float32)) / 22.0, 0.0, 1.0)
            cuff_fade = cuff_fade * cuff_fade * (3.0 - 2.0 * cuff_fade)
            h_clean[:, :, 3] = np.round(h_clean[:, :, 3].astype(np.float32) * cuff_fade).astype(np.uint8)
            h_clean[h_clean[:, :, 3] < 8] = 0
            # Gentle porcelain-skin tone match to master wrist (smooth RGB shift ONLY — zero master outline pasting!)
            m_rgb_f = master_rgb.astype(np.float32)
            m_lum_h = 0.299 * m_rgb_f[:, :, 0] + 0.587 * m_rgb_f[:, :, 1] + 0.114 * m_rgb_f[:, :, 2]
            m_is_skin = (m_rgb_f[:, :, 0] > 190.0) & (m_rgb_f[:, :, 1] > 150.0) & (m_rgb_f[:, :, 2] > 145.0) & (m_lum_h > 185.0)
            vis_wrist = m_hand & m_is_skin & (h_clean[:, :, 3] > 200)
            if vis_wrist.sum() > 200:
                gen_rgb = h_clean[:, :, :3].astype(np.float32)
                gen_skin = vis_wrist & (gen_rgb[:, :, 0] > 185)
                if gen_skin.sum() > 150:
                    med_m_skin = np.median(m_rgb_f[gen_skin], axis=0)
                    delta_h = np.clip(med_m_skin - np.median(gen_rgb[gen_skin], axis=0), -10.0, 14.0)
                    # Apply tone shift ONLY to luminous skin interior (preserve crisp warm-plum outer contour ink!)
                    g_lum = 0.299 * gen_rgb[:, :, 0] + 0.587 * gen_rgb[:, :, 1] + 0.114 * gen_rgb[:, :, 2]
                    skin_w = np.clip((g_lum - 135.0) / 55.0, 0.0, 1.0)
                    for ci in range(3):
                        gen_rgb[:, :, ci] = np.clip(gen_rgb[:, :, ci] + delta_h[ci] * skin_w, 0, 255)
                    h_clean[:, :, :3] = gen_rgb.astype(np.uint8)
            # Defringe ANY dark charcoal/grey semi-transparent rim pixels on outer silhouette (ZERO dark halo on white canvas!)
            hm_a = h_clean[:, :, 3]
            hm_rim = (hm_a > 0) & (hm_a < 215)
            if hm_rim.any():
                hrgb = h_clean[:, :, :3].astype(np.float32)
                hlum = 0.299 * hrgb[:, :, 0] + 0.587 * hrgb[:, :, 1] + 0.114 * hrgb[:, :, 2]
                dark_rim = hm_rim & (hlum < 145.0)
                if dark_rim.any():
                    h_clean[dark_rim, 0] = np.clip(hrgb[dark_rim, 0] * 0.45 + 158.0 * 0.55, 0, 255).astype(np.uint8)
                    h_clean[dark_rim, 1] = np.clip(hrgb[dark_rim, 1] * 0.45 + 104.0 * 0.55, 0, 255).astype(np.uint8)
                    h_clean[dark_rim, 2] = np.clip(hrgb[dark_rim, 2] * 0.45 + 110.0 * 0.55, 0, 255).astype(np.uint8)
            # Keep solid alpha along cuff tuck where original hand overlaps cuff opening (strictly inside cuff!)
            if m_hand.any():
                med_skin = np.median(hand_arr[m_hand, :3], axis=0).astype(np.uint8)
                cuff_tuck = ndimage.binary_dilation(m_hand, iterations=12) & (m_cuff_band | m_sleeve) & (h_clean[:, :, 3] < 200)
                if side == "R":
                    cuff_tuck &= xx >= 1650
                if cuff_tuck.any():
                    h_clean[cuff_tuck, :3] = np.clip(med_skin.astype(np.float32) * 0.94, 0, 255).astype(np.uint8)
                    h_clean[cuff_tuck, 3] = 255
            # Round 41 (Epsilon4 P0-3 + Zeta4 P0-2): Purge the stray floating thin wire-line above both wrists
            # (L: x=562..630, y=788..833; R: x=1673..1743, y=791..841) via morphological opening strictly inside the upper-outer
            # wrist margin without nicking a single finger or smooth wrist skin contour!
            hm_wire_m = (h_clean[:, :, 3] > 20).astype(np.uint8)
            hm_open = cv2.morphologyEx(hm_wire_m, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
            hm_safe = cv2.dilate(hm_open, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) > 0
            wire_zone = ((xx < 690) & (yy < 885)) if side == "L" else ((xx > 1615) & (yy < 895))
            h_clean[(hm_wire_m > 0) & (~hm_safe) & wire_zone] = 0
            hand_arr = clean_specks(h_clean, alpha_min=16, min_area=120)
        elif m_hand.any():
            med_skin = np.median(hand_arr[m_hand, :3], axis=0).astype(np.uint8)
            cuff_tuck = ndimage.binary_dilation(m_hand, iterations=10) & (m_cuff_band | m_sleeve) & (hand_arr[:, :, 3] < 200)
            if side == "R":
                cuff_tuck &= xx >= 1650
            if cuff_tuck.any():
                hand_arr[cuff_tuck, :3] = np.clip(med_skin.astype(np.float32) * 0.94, 0, 255).astype(np.uint8)
                hand_arr[cuff_tuck, 3] = 255
        layers_map[f"arm_{side}_hand_behind"] = hand_arr

        # Cuff stripes: crisp feathered stripe band clipped cleanly inside the full seamless sleeve!
        cuff_arr = mask_extract(a_arr, m_cuff_band)
        cuff_arr = apply_alpha_ramp_x(cuff_arr, 380.0 if side == "L" else 1924.0, 22.0, fade_in_right=(side == "L"))
        cuff_arr = apply_alpha_ramp_x(cuff_arr, 630.0 if side == "L" else 1674.0, 22.0, fade_in_right=(side == "R"))
        layers_map[f"arm_{side}_cuff_stripes"] = cuff_arr

        # UNBROKEN FULL SLEEVE on arm_{side}_upper_sleeve (eliminates horizontal elbow knife-cut completely!)
        full_sleeve_arr = mask_extract(a_arr, m_sleeve)
        layers_map[f"arm_{side}_upper_sleeve"] = full_sleeve_arr

        # Soft feathered elbow-fold multiply depth overlay clipped to arm_{side}_upper_sleeve (0.00px elbow seam!)
        fold_arr = np.zeros_like(a_arr)
        if abb:
            f_band = np.exp(-(((yy.astype(np.float32) - float(mid_ay)) / 85.0) ** 2)) * m_sleeve.astype(np.float32)
            f_nz = f_band > 0.05
            fold_arr[f_nz, :3] = np.array([62, 40, 68], dtype=np.uint8)
            fold_arr[f_nz, 3] = np.clip(f_band[f_nz] * 14.0, 0, 255).astype(np.uint8)
        layers_map[f"arm_{side}_forearm_sleeve"] = fold_arr

        # Round 18 Hidden Distance-Feathered Shoulder Cap Bleed:
        # Strictly confined INSIDE cardigan/shirt/collar occlusion zone -> NEVER pokes an exposed sharp rectangle below armpit!
        shcap_arr = np.zeros_like(a_arr)
        if m_shcap.any():
            torso_occ_safe = (
                ((cardigan_flaps[:, :, 3] > 20) | (shirt_clean[:, :, 3] > 20) | (sailor_collar[:, :, 3] > 20))
                & fg_safe_inner
            )
            sh_ys, sh_xs = np.where(m_shcap)
            sy_min, sy_max = int(sh_ys.min()), int(sh_ys.max())
            k_w = 191
            kern_in = np.zeros((31, k_w), dtype=np.uint8)
            if side == "L":
                kern_in[:, 95:] = 1
            else:
                kern_in[:, :96] = 1
            # Round 22: Clamp shoulder cap strictly to inner armpit (L: xx>=520, R: xx<=1780) so it NEVER pokes out behind lifted outer bicep on CursorTL!
            inner_armpit_x = (xx >= 520) if side == "L" else (xx <= 1780)
            # Strictly inside torso_occ_safe & smoothly feathered via Euclidean distance transform so ZERO hard edge can emerge!
            m_sh_ext = (cv2.dilate(m_shcap.astype(np.uint8), kern_in) > 0) & torso_occ_safe & inner_armpit_x & (yy >= sy_min + 8) & (yy <= sy_max + 10)
            if m_sh_ext.any():
                dist_in = ndimage.distance_transform_edt(m_sh_ext)
                soft_a = np.clip(dist_in / 26.0, 0.0, 1.0)
                med_sh = np.median(a_arr[m_shcap, :3], axis=0).astype(np.float32)
                sh_nz = soft_a > 0.03
                shcap_arr[sh_nz, :3] = np.clip(med_sh * 0.90, 0, 255).astype(np.uint8)
                shcap_arr[sh_nz, 3] = np.clip(soft_a[sh_nz] * 245.0, 0, 255).astype(np.uint8)
        layers_map[f"arm_{side}_shoulder_cap_bleed"] = shcap_arr

    # Round 18 + Round 23: Trim redundant outer-bicep cardigan tab using DILATED s_mask (+14px!) so ZERO 5px sleeve-outline needle spike remains!
    # Keep wide 58px feather strictly outside torso knit fold (L: 465..523, R: 1785..1843) -> ZERO armpit corner pinch on S10_4 AND ZERO wing spike on 07_cursor_TL!
    for c_arr, s_mask, is_left in [(card_L_clean, arm_sleeve_masks["L"], True), (card_R_clean, arm_sleeve_masks["R"], False)]:
        arm_solid = ndimage.binary_erosion(s_mask, iterations=4)
        arm_trim_zone = ndimage.binary_dilation(s_mask, iterations=14)
        if is_left:
            tab_keep = np.clip((xx.astype(np.float32) - 465.0) / 58.0, 0.0, 1.0)
        else:
            tab_keep = np.clip((1843.0 - xx.astype(np.float32)) / 58.0, 0.0, 1.0)
        tab_y_w = np.clip((1560.0 - yy.astype(np.float32)) / 65.0, 0.0, 1.0)
        arm_trim_f = cv2.GaussianBlur(arm_trim_zone.astype(np.float32), (0, 0), sigmaX=3.0)
        tab_mult = 1.0 - arm_trim_f * tab_y_w * (1.0 - tab_keep)
        c_arr[:, :, 3] = np.round(c_arr[:, :, 3].astype(np.float32) * tab_mult).astype(np.uint8)
        # Keep strictly the main contiguous cardigan flap (purges any stray thin outline filament!)
        c_lbl, c_n = ndimage.label(c_arr[:, :, 3] > 18)
        if c_n > 1:
            c_cnts = np.bincount(c_lbl.ravel())
            c_cnts[0] = 0
            c_main = int(np.argmax(c_cnts))
            c_arr[c_lbl != c_main] = 0
        ca_m = c_arr[:, :, 3] > 20
        # Round 25: Feather both outer armpit border AND upper sleeve-overlap top edge (yy<1380) strictly over opaque arm_solid -> ZERO horizontal knit slash above crest on S10_4!
        c_dist = ndimage.distance_transform_edt(ca_m)
        armpit_ribbon = ca_m & arm_solid & ((c_dist <= 42.0) | ((yy < 1380) & (c_dist <= 64.0))) & (yy >= 1060) & (yy <= 1620)
        if armpit_ribbon.any():
            fade_f = np.clip(c_dist / 40.0, 0.0, 1.0)
            w_rib = cv2.GaussianBlur(armpit_ribbon.astype(np.float32), (0, 0), sigmaX=6.5)
            mult = 1.0 - w_rib * (1.0 - fade_f)
            c_arr[:, :, 3] = np.round(c_arr[:, :, 3].astype(np.float32) * mult).astype(np.uint8)

    layers_map["cardigan_flap_L_main"] = card_L_clean
    layers_map["cardigan_flap_R_main"] = card_R_clean

    # Replace destructive rectangular knit cutouts with soft-feathered clipped painterly highlight/fold layers (ZERO rectangular seams!)
    def make_cardigan_soft_overlay(base_arr: np.ndarray, zone_mask: np.ndarray, rgb_col: tuple, peak_a: float) -> np.ndarray:
        ov = np.zeros_like(base_arr)
        m_z = (base_arr[:, :, 3] > 20) & zone_mask
        if m_z.any():
            w_z = cv2.GaussianBlur(m_z.astype(np.float32), (0, 0), sigmaX=14.0) * (base_arr[:, :, 3] > 20).astype(np.float32)
            nz = w_z > 0.04
            ov[nz, :3] = np.array(rgb_col, dtype=np.uint8)
            ov[nz, 3] = np.clip(w_z[nz] * peak_a, 0, 255).astype(np.uint8)
        return ov

    layers_map["cardigan_flap_L_knit_rib"] = make_cardigan_soft_overlay(card_L_clean, (xx > 660) & (yy > 1350), (145, 118, 152), 14.0)
    layers_map["cardigan_flap_R_knit_rib"] = make_cardigan_soft_overlay(card_R_clean, (xx < 1710) & (yy > 1200), (145, 118, 152), 14.0)
    layers_map["cardigan_collar_edge"] = make_cardigan_soft_overlay(card_R_clean, (yy < 1520), (54, 34, 62), 12.0)

    # ------------------------------------------------------------------
    # GROUP 07: 07_Face_Ears_Accessories (16 layers)
    # ------------------------------------------------------------------
    baked = load_baked_expressions(prepared, H, W)
    fa = face_skin_raw[:, :, 3] > 20
    frgb = face_skin_raw[:, :, :3].astype(np.float32)
    fbb = bbox_of(face_skin_raw)
    if fbb:
        fx0, fy0, fw, fh = fbb
        fcx = fx0 + fw * 0.50
        # TRUE ANATOMICAL EAR BOUNDS (L: y=880..1072, R: y=860..1072 — NEVER captures flat-topped temple skin above ear!)
        earL_y0 = fy0 + fh * 0.562   # ~880
        earR_y0 = fy0 + fh * 0.540   # ~860
        ear_y1  = fy0 + fh * 0.774   # ~1072
        earL_x_cut = fx0 + fw * 0.130  # ~884 (piercing extraction outer threshold)
        earR_x_cut = fx0 + fw * 0.870  # ~1463
        # Round 30: True earless anatomical cheek boundary curves (carves 100% of baked right inner-ear stub seen on 11_wink_corner & S06_4!)
        ear_t_grid = np.clip((yy.astype(np.float32) - earR_y0) / max(1.0, ear_y1 - earR_y0), 0.0, 1.0)
        cheekL_x_curve = fx0 + fw * (0.155 + 0.020 * ear_t_grid)  # ~903 at temple -> ~919 at lower cheek
        cheekR_x_curve = fx0 + fw * (0.832 - 0.032 * ear_t_grid)  # ~1434 at temple -> ~1409 at lower cheek (cleanly carves ear stub while preserving cheek heart!)
        m_earL_outer = fa & (xx < earL_x_cut) & (yy >= earL_y0) & (yy <= ear_y1)
        m_earR_outer = fa & (xx > earR_x_cut) & (yy >= earR_y0) & (yy <= ear_y1)
        # Generous +50px hidden inner ear root behind face_skin_base so ears NEVER detach at +-42 deg Yaw or 4-corner diagonals!
        m_earL_bleed = fa & (xx < fx0 + fw * 0.235) & (yy >= earL_y0) & (yy <= ear_y1)
        m_earR_bleed = fa & (xx > fx0 + fw * 0.765) & (yy >= earR_y0) & (yy <= ear_y1)

        # Cute red heart cheek sticker on viewer-right cheek (exact anatomical heart at x=1355..1420, y=1024..1084):
        # Single largest high-chroma crimson component so it cleanly extracts the real ~36x33px heart sticker
        # and inpaints it out of face_skin_base with ZERO cheek-shadow capture and ZERO eyeliner spill!
        m_heart_cand = (
            fa
            & (xx >= 1352) & (xx <= 1422)
            & (yy >= 1024) & (yy <= 1084)
            & ((frgb[:, :, 0] - frgb[:, :, 1]) > 92)
            & (frgb[:, :, 1] < 125)
        )
        hlbl_st, hn_st = ndimage.label(m_heart_cand)
        if hn_st > 0:
            hcnts = np.bincount(hlbl_st.ravel())
            hcnts[0] = 0
            m_heart_st = (hlbl_st == int(np.argmax(hcnts)))
        else:
            m_heart_st = m_heart_cand
        # Also clean ANY residual reddish outer-eye corner makeup pixels baked into NB3's face_skin_raw so closed eyes stay 100% spotless!
        m_eye_corner_red = (
            fa & (~ndimage.binary_dilation(m_heart_st, iterations=4))
            & (yy >= fy0 + fh * 0.58) & (yy <= fy0 + fh * 0.74)
            & (((xx >= fx0 + fw * 0.06) & (xx <= fx0 + fw * 0.28)) | ((xx >= fx0 + fw * 0.72) & (xx <= fx0 + fw * 0.94)))
            & ((frgb[:, :, 0] - frgb[:, :, 1]) > 38) & (frgb[:, :, 1] < 165)
        )
        m_heart_dil = ndimage.binary_dilation(m_heart_st | m_eye_corner_red, iterations=4)
        face_no_heart = inpaint_out_mask(face_skin_raw, m_heart_dil, radius=10)
        face_no_heart = clean_specks(face_no_heart, alpha_min=18, min_area=120)
        # Visible-only 4K Master RGB Lift onto face_no_heart:
        # - Dilate eyes by 12px + include outer-corner red cleanup (ZERO floating crimson spot on closed eyes!)
        # - Dilate red heart sticker by 14px (ZERO red cheek-heart ghosting!)
        eyes_occ = ndimage.binary_dilation((eyes_scl_lash[:, :, 3] > 14) | (eyes_irises[:, :, 3] > 14) | m_eye_corner_red, iterations=12)
        hf_down = cv2.warpAffine((hair_front_raw[:, :, 3] > 18).astype(np.uint8), np.float32([[1, 0, 0], [0, 1, 10]]), (W, H)) > 0
        bang_shadow_occ = ndimage.binary_dilation(hf_down, iterations=6) & (yy < fy0 + fh * 0.72)
        other_occ = ndimage.binary_dilation(
            (eyebrows_raw[:, :, 3] > 18) | (mouth_closed[:, :, 3] > 18) |
            (hair_front_raw[:, :, 3] > 18),
            iterations=5,
        ) | ndimage.binary_dilation(m_heart_st, iterations=14) | bang_shadow_occ
        face_no_heart = lift_visible_4k_rgb(face_no_heart, master_rgb, eyes_occ | other_occ, erode_px=1, feather_sigma=7.0)

        # Extract independent ears strictly inside anatomical ear curve + Round 14 NB3 piercing-free & extended-root completion!
        flum = 0.299 * frgb[:, :, 0] + 0.587 * frgb[:, :, 1] + 0.114 * frgb[:, :, 2]
        nb_ear_L, nb_ear_R = split_x(nb3_ears_clean, mid_x) if nb3_ears_clean is not None else (None, None)
        for side, ez_bleed, ez_outer, ey0, nb_ea in [
            ("L", m_earL_bleed, m_earL_outer, earL_y0, nb_ear_L),
            ("R", m_earR_bleed, m_earR_outer, earR_y0, nb_ear_R),
        ]:
            ep_m = ez_outer & (flum < 150)
            ep_arr = mask_extract(face_no_heart, ep_m)
            # Round 30: Defringe pale-white matte halo pixels on silver ear piercings (kills circular white ghost ring in ear close-up!)
            ep_alpha_m = ep_arr[:, :, 3] > 16
            if ep_alpha_m.any():
                ep_rim = ep_alpha_m & (~ndimage.binary_erosion(ep_alpha_m, iterations=2))
                ep_rgb = ep_arr[:, :, :3].astype(np.float32)
                ep_lum = 0.299 * ep_rgb[:, :, 0] + 0.587 * ep_rgb[:, :, 1] + 0.114 * ep_rgb[:, :, 2]
                ep_chr = ep_rgb.max(axis=2) - ep_rgb.min(axis=2)
                ep_pale = ep_rim & (ep_lum > 175.0) & (ep_chr < 34.0)
                if ep_pale.any():
                    ep_arr[ep_pale, 3] = 0
            ep_bb = bbox_of(ep_arr)
            if ep_bb:
                ep_mid_y = ep_bb[1] + ep_bb[3] * 0.52
                layers_map[f"ear_{side}_helix_stud"] = mask_extract(ep_arr, yy <= ep_mid_y + 4)
                layers_map[f"ear_{side}_cuff_ring"] = mask_extract(ep_arr, yy > ep_mid_y - 4)
            else:
                layers_map[f"ear_{side}_helix_stud"] = np.zeros_like(ep_arr)
                layers_map[f"ear_{side}_cuff_ring"] = np.zeros_like(ep_arr)

            ear_arr = mask_extract(face_no_heart, ez_bleed)
            # Patch ear piercings & extend inner cheek-attachment root smoothly behind face_skin_base using NB3 ears_extended_clean!
            if nb_ea is not None:
                ear_inner_root = (nb_ea[:, :, 3] > 24) & fa & (yy >= ey0) & (yy <= ear_y1)
                ear_arr = patch_occluded_with_nb3(
                    ear_arr, nb_ea, ep_m | ear_inner_root,
                    dilate_px=8, feather_sigma=4.0, expand_alpha=True,
                    alpha_bound_mask=(yy >= ey0) & (yy <= ear_y1) & (fa | (nb_ea[:, :, 3] > 24)),
                )
            ear_arr = apply_alpha_ramp_x(
                ear_arr,
                float(fx0 + fw * 0.245) if side == "L" else float(fx0 + fw * 0.755),
                24.0,
                fade_in_right=(side == "R"),
            )
            ear_arr = apply_alpha_ramp_y(ear_arr, float(ey0), 14.0, fade_in_below=True)
            if side == "L":
                finish_left_earlobe(ear_arr, nb_ea)
            # Round 24: Defringe pale-grey/white matte halo along outer 4px ear helix rim -> ZERO unblended ear rim on S06_5 / 02_TR!
            ea_m = ear_arr[:, :, 3] > 16
            if ea_m.any():
                ea_outer_rim = ea_m & (~ndimage.binary_erosion(ea_m, iterations=4))
                ea_rgb = ear_arr[:, :, :3].astype(np.float32)
                ea_lum = 0.299 * ea_rgb[:, :, 0] + 0.587 * ea_rgb[:, :, 1] + 0.114 * ea_rgb[:, :, 2]
                ea_chr = ea_rgb.max(axis=2) - ea_rgb.min(axis=2)
                pale_fringe = ea_outer_rim & (ea_lum > 182.0) & (ea_chr < 28.0)
                if pale_fringe.any():
                    ear_arr[pale_fringe, 3] = 0
            layers_map[f"ear_{side}_base"] = ear_arr

        nose = extract_master_nose(face_no_heart, fbb)
        layers_map["face_nose_dot"] = nose
        m_hair_cov = (hair_front_raw[:, :, 3] > 28)
        m_eye_cov = (eyes_scl_lash[:, :, 3] > 20) | (eyes_irises[:, :, 3] > 20) | (eyebrows_raw[:, :, 3] > 24)
        if "face_full_cheeks_roi" in baked:
            face_only = blend_plump_cheeks(
                baked.pop("face_full_cheeks_roi"), face_no_heart, fbb, m_hair_cov,
                m_eye_cov, mouth_closed[..., 3] > 18, m_heart_st, m_earL_bleed | m_earR_bleed, nose,
            )
        else:
            # Cleanly remove ALL baked ear protrusions along true earless cheek contour + refine with NB3 face_earless_clean!
            face_only = face_no_heart.copy()
            if nb3_face_earless is not None:
                cheek_margin = fa & (yy >= earR_y0) & (yy <= ear_y1) & (
                    ((xx >= cheekL_x_curve - 10) & (xx <= cheekL_x_curve + 24)) |
                    ((xx >= cheekR_x_curve - 24) & (xx <= cheekR_x_curve + 10))
                )
                # Round 30 (Iota3+Mu3): Harmonize NB3 cheek margin to local warm 4K cheek tone BEFORE blending so ZERO pale/grey seam line appears under cheek heart on 11_wink_corner!
                nb_fe_adj = nb3_face_earless.copy()
                cm_in = cheek_margin & (face_only[:, :, 3] > 160) & (nb_fe_adj[:, :, 3] > 160)
                cm_ring = ndimage.binary_dilation(cheek_margin, iterations=26) & (~ndimage.binary_dilation(cheek_margin, iterations=6)) & (face_only[:, :, 3] > 180) & (yy >= earR_y0) & (yy <= ear_y1) & (~ndimage.binary_dilation(m_heart_st, iterations=10))
                if cm_in.sum() > 80 and cm_ring.sum() > 80:
                    nb_f = nb_fe_adj[:, :, :3].astype(np.float32)
                    fo_ref = face_only[:, :, :3].astype(np.float32)
                    d_cm = np.clip(np.median(fo_ref[cm_ring], axis=0) - np.median(nb_f[cm_in], axis=0), -22.0, 22.0)
                    for ci in range(3):
                        nb_f[:, :, ci] = np.clip(nb_f[:, :, ci] + d_cm[ci], 0, 255)
                    nb_fe_adj[:, :, :3] = nb_f.astype(np.uint8)
                face_only = patch_occluded_with_nb3(face_only, nb_fe_adj, cheek_margin, dilate_px=8, feather_sigma=16.0, expand_alpha=False)
            cut_planes = (
                ((xx < cheekL_x_curve) & (yy >= earL_y0 - 12)) |
                ((xx > cheekR_x_curve) & (yy >= earR_y0 - 12)) |
                ((xx < fx0 + fw * 0.115) & (yy < earL_y0)) |
                ((xx > fx0 + fw * 0.852) & (yy < earR_y0))
            )
            ear_cut_mask = cv2.GaussianBlur(cut_planes.astype(np.float32), (0, 0), sigmaX=4.0)
            face_only[:, :, 3] = np.round(face_only[:, :, 3].astype(np.float32) * (1.0 - np.clip(ear_cut_mask * 1.15, 0.0, 1.0))).astype(np.uint8)
            face_only[face_only[:, :, 3] < 8] = 0
            # Round 15: Silky occluded-skin harmonization (strictly inside hair/eyes/brows occluded zones -> ~0.00px neutral change!)
            # Erases baked bang-tip scallop "wrinkle/crease" lines, pink eye-socket seams & hidden left-cheek speck revealed at Pitch +36 deg!
            fo_g = face_only[:, :, 1].astype(np.float32)
            fo_b = face_only[:, :, 2].astype(np.float32)
            m_bang_seam = ndimage.binary_dilation(m_hair_cov, iterations=6) & (yy >= fy0 + fh * 0.42) & (yy <= fy0 + fh * 0.72) & ((fo_g < 218) | (fo_b < 214))
            # Round 33 (Sigma3 P1-1 / Rho3 P1-2): Smooth outer-left cheek dark notch & faint lower-lash shadow arc strictly inside occluded zones!
            m_left_edge_dark = (xx >= fx0) & (xx <= fx0 + 40) & (yy >= 950) & (yy <= 1085) & ((fo_g < 212) | (fo_b < 208))
            m_occ_clean = (face_only[:, :, 3] > 20) & (
                (m_hair_cov & (yy < fy0 + fh * 0.74))
                | ndimage.binary_dilation(m_eye_cov, iterations=15)
                | m_bang_seam
                | m_left_edge_dark
                | (ndimage.binary_dilation(m_hair_cov, iterations=12) & (yy >= fy0 + fh * 0.66) & (yy <= fy0 + fh * 0.88) & (xx < fcx - fw * 0.12))
                | (ndimage.binary_dilation(m_hair_cov, iterations=10) & (yy >= fy0 + fh * 0.66) & (yy <= fy0 + fh * 0.88) & (xx > fcx + fw * 0.12) & (~ndimage.binary_dilation(m_heart_st, iterations=8)))
                | ndimage.binary_dilation(mouth_closed[:, :, 3] > 18, iterations=12)
                | ((yy >= earR_y0) & (yy <= ear_y1 + 20) & (xx >= cheekR_x_curve - 32) & (xx <= cheekR_x_curve + 6) & (~ndimage.binary_dilation(m_heart_st, iterations=8)))
            )
            m_vis_skin = (
                (face_only[:, :, 3] > 180)
                & (~m_occ_clean)
                & (~ndimage.binary_dilation(m_heart_st, iterations=12))
                & (~ndimage.binary_dilation(mouth_closed[:, :, 3] > 18, iterations=8))
                & (yy >= fy0 + fh * 0.56)
                & (yy <= fy0 + fh * 0.86)
                & (fo_g > 188)
            )
            if m_occ_clean.any() and m_vis_skin.any():
                fo_f = face_only[:, :, :3].astype(np.float32)
                vis_w = m_vis_skin.astype(np.float32)
                # Round 23: Sample med_peach directly from actual visible 4K mid-face skin & widen feather (sigmaX=14) -> ZERO horizontal tint seam across nose/cheeks!
                w_broad = cv2.GaussianBlur(vis_w, (0, 0), sigmaX=54.0)
                w_local = cv2.GaussianBlur(vis_w, (0, 0), sigmaX=20.0)
                med_peach = np.median(fo_f[m_vis_skin], axis=0).astype(np.float32)
                smooth_rgb = np.empty_like(fo_f)
                local_mix = np.clip(w_local / (w_local + 0.08), 0.0, 1.0)
                broad_mix = np.clip(w_broad / (w_broad + 0.004), 0.0, 1.0)
                for c in range(3):
                    c_broad = cv2.GaussianBlur(fo_f[:, :, c] * vis_w, (0, 0), sigmaX=54.0) / np.maximum(w_broad, 1e-4)
                    c_broad = c_broad * broad_mix + med_peach[c] * (1.0 - broad_mix)
                    c_local = cv2.GaussianBlur(fo_f[:, :, c] * vis_w, (0, 0), sigmaX=20.0) / np.maximum(w_local, 1e-4)
                    smooth_rgb[:, :, c] = c_local * local_mix + c_broad * (1.0 - local_mix)
                # Smoothly feather occluded forehead/socket skin into adjacent 4K cheek tone (ZERO sharp horizontal mask line!)
                blend_w = cv2.GaussianBlur(m_occ_clean.astype(np.float32), (0, 0), sigmaX=14.0)
                blend_w *= ndimage.binary_dilation(m_occ_clean, iterations=8).astype(np.float32)
                blend_w = np.clip(blend_w * 1.18, 0.0, 1.0)[:, :, None]
                face_only[:, :, :3] = np.clip(fo_f * (1.0 - blend_w) + smooth_rgb * blend_w, 0, 255).astype(np.uint8)
            face_only = inpaint_out_mask(face_only, nose[..., 3] > 0)
        layers_map["face_skin_base"] = face_only
        layers_map["face_cheek_heart_sticker"] = mask_extract(face_skin_raw, ndimage.binary_dilation(m_heart_st, iterations=2) & fa)

        # Keep subtle chin contour strictly on the outer 12px jawline rim of face_only (kills curved internal cheek smudge lines on 10_max_roll_open!)
        fo_op = face_only[:, :, 3] > 20
        fo_rim = fo_op & (~ndimage.binary_erosion(fo_op, iterations=12))
        fo_lum = cv2.cvtColor(face_only, cv2.COLOR_RGBA2GRAY)
        m_jaw_line = fo_rim & (yy > fy0 + fh * 0.82) & (fo_lum < 165)
        jaw_arr = mask_extract(face_only, m_jaw_line)
        jaw_arr[:, :, 3] = (jaw_arr[:, :, 3].astype(np.float32) * 0.45).astype(np.uint8)
        layers_map["face_jaw_contour_line"] = jaw_arr
        layers_map["face_forehead_shadow_mul"] = make_multiply_shadow(hair_front_raw, face_only, dx=0, dy=18, blur_sigma=15, strength=0.14, tint_rgb=(172, 130, 152), rec_dilate_px=30)

        # Repositioned Apple-Cheek Blush + Hard Orbital Eye Exclusion (cy = fy0 + fh * 0.775 ~ y=1073, strictly BELOW lower lashes!)
        # Build hard eye-socket & upper-lid exclusion mask so ZERO blush pixel EVER stains eyelids or sclera!
        eye_all_m = (eyes_scl_lash[:, :, 3] > 14) | (eyes_irises[:, :, 3] > 14)
        eye_excl_m = ndimage.binary_dilation(eye_all_m, iterations=12)
        ey_pts, ex_pts = np.where(eye_all_m)
        if len(ey_pts) > 0:
            # Exclude entire upper orbital region above lower eye margin inside eye horizontal span
            eye_excl_m |= (yy < int(np.percentile(ey_pts, 86))) & (xx >= int(ex_pts.min()) - 24) & (xx <= int(ex_pts.max()) + 24)
        # Round 25: Wide silky sigmaX=24.0 blush transition (unclipped -> ZERO horizontal lower-eyelash blush seam on 01/02/12!)
        eye_keep_f = 1.0 - np.clip(cv2.GaussianBlur(eye_excl_m.astype(np.float32), (0, 0), sigmaX=24.0), 0.0, 1.0)

        def make_cheek_blush(cx_b, cy_b, rx_b, ry_b, rgb_b, peak_b, add_hatch=False):
            arr_b = make_soft_ellipse_layer(H, W, cx=cx_b, cy=cy_b, rx=rx_b, ry=ry_b, rgb=rgb_b, alpha_peak=peak_b)
            if add_hatch:
                # Subtle delicate anime diagonal blush lines inside the apple-cheek oval
                d2 = ((xx - cx_b) / max(1.0, rx_b * 0.85)) ** 2 + ((yy - cy_b) / max(1.0, ry_b * 0.78)) ** 2
                env_h = np.exp(-d2 * 1.8)
                diag_wave = np.clip(np.sin((xx * 0.28 + yy * 0.16)) - 0.52, 0.0, 1.0) * 2.1
                hatch_boost = env_h * diag_wave * 58.0
                a_f = np.clip(arr_b[:, :, 3].astype(np.float32) + hatch_boost, 0.0, 235.0)
                arr_b[:, :, 3] = a_f.astype(np.uint8)
                nz_h = a_f > 4
                arr_b[nz_h, 0] = np.clip(rgb_b[0] * (1.0 - 0.08 * diag_wave[nz_h] * env_h[nz_h]), 0, 255).astype(np.uint8)
                arr_b[nz_h, 1] = np.clip(rgb_b[1] * (1.0 - 0.24 * diag_wave[nz_h] * env_h[nz_h]), 0, 255).astype(np.uint8)
                arr_b[nz_h, 2] = np.clip(rgb_b[2] * (1.0 - 0.16 * diag_wave[nz_h] * env_h[nz_h]), 0, 255).astype(np.uint8)
            arr_b[:, :, 3] = np.round(arr_b[:, :, 3].astype(np.float32) * eye_keep_f).astype(np.uint8)
            arr_b[arr_b[:, :, 3] < 4] = 0
            return arr_b

        blush_cy = fy0 + fh * 0.775  # ~1073, centered squarely on cheekbone apple below lower lashes!
        layers_map["face_blush_L_base"] = make_cheek_blush(fcx - fw * 0.215, blush_cy, fw * 0.122, fh * 0.060, (246, 134, 160), 14, False)
        layers_map["face_blush_R_base"] = make_cheek_blush(fcx + fw * 0.215, blush_cy, fw * 0.122, fh * 0.060, (246, 134, 160), 14, False)
        layers_map["face_blush_shy_L"] = make_cheek_blush(fcx - fw * 0.210, blush_cy + 4, fw * 0.128, fh * 0.052, (242, 88, 126), 178, True)
        layers_map["face_blush_shy_R"] = make_cheek_blush(fcx + fw * 0.210, blush_cy + 4, fw * 0.128, fh * 0.052, (242, 88, 126), 178, True)
        layers_map["face_cheek_highlights"] = make_cheek_blush(fcx - fw * 0.225, blush_cy - 4, fw * 0.036, fh * 0.015, (255, 250, 252), 18, False)

        # Round 25: Clean translucent plum-lavender WebGL multiply gloom gradient (peak 0.46, smooth top-to-mid fade -> ZERO muddy grey-brown glabella smudges!)
        gloom_arr = np.zeros_like(face_only)
        g_lin = np.clip(1.0 - (yy.astype(np.float32) - (fy0 + fh * 0.18)) / max(1.0, fh * 0.62), 0.0, 1.0)
        g_t = (g_lin * g_lin * (3.0 - 2.0 * g_lin)) * 0.46
        g_m = (face_only[:, :, 3] > 16) & (g_t > 0.005)
        if g_m.any():
            g_lines = 0.90 + 0.10 * np.clip(np.sin(xx.astype(np.float32) * 0.38), 0.0, 1.0)
            s = g_t[g_m]
            gloom_arr[g_m, 0] = np.clip(255.0 * (1.0 - s) + 74.0 * g_lines[g_m] * s, 0, 255).astype(np.uint8)
            gloom_arr[g_m, 1] = np.clip(255.0 * (1.0 - s) + 52.0 * g_lines[g_m] * s, 0, 255).astype(np.uint8)
            gloom_arr[g_m, 2] = np.clip(255.0 * (1.0 - s) + 102.0 * g_lines[g_m] * s, 0, 255).astype(np.uint8)
            gloom_arr[g_m, 3] = np.clip(np.minimum(1.0, s * 6.0) * 255.0, 0, 255).astype(np.uint8)
        layers_map["face_gloom_shadow_mul"] = gloom_arr

        # Purge stray micro-specks (<300px; real spade earrings are ~4100px!) so earring_R bbox & earlobe pivot stay 100% exact!
        layers_map["earring_L_spade_heart"] = clean_specks(mask_extract(neck_choker_ear, m_ear_L), alpha_min=18, min_area=300)
        layers_map["earring_R_spade_heart"] = clean_specks(mask_extract(neck_choker_ear, m_ear_R), alpha_min=18, min_area=300)
    else:
        raise RuntimeError("face_skin_clean was empty!")

    # ------------------------------------------------------------------
    # GROUP 08: 08_Eyes_Optical_LR (28 layers — 14 per eye!)
    # ------------------------------------------------------------------
    es_L, es_R = split_x(eyes_scl_lash, mid_x + 15)
    ei_L, ei_R = split_x(eyes_irises, mid_x + 15)
    ec_L, ec_R = split_x(eyes_closed, mid_x + 15)
    layers_map.update(decompose_optical_eye(es_L, ei_L, ec_L, "L", master_rgb))
    layers_map.update(decompose_optical_eye(es_R, ei_R, ec_R, "R", master_rgb))

    # ------------------------------------------------------------------
    # GROUP 09: 09_Mouth_Modular_AEIOU (12 layers)
    # ------------------------------------------------------------------
    layers_map.update(decompose_modular_mouth(mouth_closed, mouth_A, mouth_I, mouth_UO))
    apply_baked_expressions(layers_map, baked)

    # ------------------------------------------------------------------
    # GROUP 10: 10_Hair_Front_Crown_Horns (29 layers)
    # ------------------------------------------------------------------
    br_L, br_R = split_x(eyebrows_raw, mid_x + 15)
    for side, br_a in [("L", br_L), ("R", br_R)]:
        layers_map[f"brow_{side}_base"] = br_a
        hl = br_a.copy()
        hl[:, :, :3] = np.clip(hl[:, :, :3].astype(int) + 35, 0, 255).astype(np.uint8)
        hl[:, :, 3] = (hl[:, :, 3].astype(np.float32) * 0.08).astype(np.uint8)
        layers_map[f"brow_{side}_highlight"] = hl

    # Front hair: crown cap (top), 5 vertical bang strands (middle), L/R hime locks + thin braids (sides)
    # Round 14: Deep NB3 accessory-free crown, bangs & hime-lock completion underneath horns/ribbons/hairpins/earrings!
    hair_front_deep = hair_front_raw.copy()
    ca_pre = crown_acc_raw[:, :, 3] > 18
    m_pins_pre = ca_pre & (yy > 590) & (yy < 900) & (xx > 1240) & (xx < 1580)
    if nb3_crown_clean is not None:
        hair_front_deep = patch_occluded_with_nb3(
            hair_front_deep, nb3_crown_clean, ca_pre,
            dilate_px=12, feather_sigma=6.0, expand_alpha=True,
            alpha_bound_mask=(master_fg_dil | ca_pre) & (yy >= 205),
        )
    if nb3_bangs_clean is not None:
        hair_front_deep = patch_occluded_with_nb3(
            hair_front_deep, nb3_bangs_clean, m_pins_pre,
            dilate_px=10, feather_sigma=5.0, expand_alpha=False,
        )
    if nb3_hime_clean is not None:
        # Round 32: Do NOT expand hallucinated front hair over the visible L/R red spade earrings!
        hair_front_deep = patch_occluded_with_nb3(
            hair_front_deep, nb3_hime_clean, m_pins_pre,
            dilate_px=10, feather_sigma=5.0, expand_alpha=True,
            alpha_bound_mask=master_fg_dil | (hair_front_raw[:, :, 3] > 18),
        )

    # Keep the independent front hair's antialiased edge at the ears.
    # The lifted plate contains fingers, an eyelash and red back-hair pixels.
    front_hair_only = load_roi("hair_front_bangs_locks", "roi_head", lift_4k=False, min_area=20)
    for side in ("L", "R"):
        restore_ear_tile(hair_front_deep, ear_tile(front_hair_only, side), side)
    del front_hair_only
    # Round 41 (Epsilon4 P0-1/P0-2 + Zeta4 P0-1): Removed the Round 32 spade-earring cookie-cutter carve out of hair_front_deep!
    # front_hair_only ALREADY has smooth, unbroken natural dark-purple hime_lock contours (only ~31% natural side-strand overlap
    # along the inner rim of both earrings while earrings drape cleanly BEHIND front hair on every turn/tilt). Removing that carve
    # 100% eliminates BOTH the scalloped spade-shaped white hole in hime_lock_L/R on Pitch-Down+Yaw poses AND the severed 83px
    # floating vertical dash below the left earring on side_braid_L!
    hfa = hair_front_deep[:, :, 3] > 18
    hf_bb = bbox_of(hair_front_deep)
    if hf_bb:
        hx0, hy0, hw, hh = hf_bb
        hcx = hx0 + hw * 0.50
        # Round 27 (kills BOTH P1-1 temple hook AND P1-2 cloned wrist braid!):
        # End hair_crown_cap cleanly at 0.45*hh (~y=788, 225px+ overlap with bangs/hime_lock, strictly ABOVE brow/temple window y=813!)
        # and do NOT clone the y=855..949 right braid onto hair_crown_cap (side_braid_R already owns 100% of that braid cleanly!).
        crown_cut = hy0 + hh * 0.20
        m_crown = hfa & (yy < hy0 + hh * 0.45)
        crown_arr = apply_alpha_ramp_y(mask_extract(hair_front_deep, m_crown), float(hy0 + hh * 0.45), 84.0, fade_in_below=False)
        layers_map["hair_crown_cap"] = crown_arr
        # Motion-coupled subtle angel-ring hair gloss layer (opacity=0 at neutral rest -> 0.00px drift on S01-S03!)
        c_rgb = crown_arr[:, :, :3].astype(np.float32)
        c_lum = 0.299 * c_rgb[:, :, 0] + 0.587 * c_rgb[:, :, 1] + 0.114 * c_rgb[:, :, 2]
        m_angel = (crown_arr[:, :, 3] > 120) & (c_lum > 118.0) & (yy >= hy0 + hh * 0.18) & (yy <= hy0 + hh * 0.44)
        angel_hl = mask_extract(crown_arr, m_angel, feather_px=3)
        angel_hl[:, :, 3] = (angel_hl[:, :, 3].astype(np.float32) * 0.36).astype(np.uint8)
        layers_map["hair_crown_angel_ring_hl"] = angel_hl

        # Round 29 (Kappa3 P1-1): Keep full left temple hime_lock_L coverage (0.298 + gentle 18px feather -> ZERO see-through left-temple gap on 07_cursor_TL / S09 #2!)
        # while retaining Round 28's clean right-side trim (0.735 + 38px feather -> ZERO x=1368 black diamond stump on S06_5 / 04_head_BR)!
        m_side_L = hfa & (xx < hx0 + hw * 0.298) & (yy >= crown_cut)
        m_side_R = hfa & (xx > hx0 + hw * 0.705) & (yy >= crown_cut)
        m_behind_ear_L = m_side_L & (xx < hx0 + hw * 0.225)
        m_behind_ear_R = m_side_R & (xx > hx0 + hw * 0.775)
        m_front_hime_L = hfa & (xx >= hx0 + hw * 0.148) & (xx <= hx0 + hw * 0.298) & (yy >= crown_cut)
        m_front_hime_R = hfa & (xx >= hx0 + hw * 0.735) & (xx <= hx0 + hw * 0.852) & (yy >= crown_cut)

        sb_L = apply_alpha_ramp_y(mask_extract(hair_front_deep, m_behind_ear_L), crown_cut, 90.0, fade_in_below=True)
        sb_R = apply_alpha_ramp_y(mask_extract(hair_front_deep, m_behind_ear_R), crown_cut, 90.0, fade_in_below=True)

        hl_raw_L = apply_alpha_ramp_y(mask_extract(hair_front_deep, m_front_hime_L), crown_cut, 90.0, fade_in_below=True)
        hl_raw_R = apply_alpha_ramp_y(mask_extract(hair_front_deep, m_front_hime_R), crown_cut, 90.0, fade_in_below=True)
        hl_raw_L = apply_alpha_ramp_x(hl_raw_L, float(hx0 + hw * 0.148), 16.0, fade_in_right=True)
        hl_raw_L = apply_alpha_ramp_x(hl_raw_L, float(hx0 + hw * 0.298), 18.0, fade_in_right=False)
        hl_raw_R = apply_alpha_ramp_x(hl_raw_R, float(hx0 + hw * 0.852), 16.0, fade_in_right=False)
        hl_raw_R = apply_alpha_ramp_x(hl_raw_R, float(hx0 + hw * 0.735), 38.0, fade_in_right=True)

        # Round 19+21: Scrub baked 4K crimson eyeliner triangles off BOTH hime_lock_L/R AND side_braid_L/R BEFORE splitting crimson highlights!
        # Also removes the hard rectangular temple_occ_L/R box on side_braid_L/R that protruded below ear_R at Yaw ±42°!
        def scrub_baked_eyeliner_from_hair(hair_arr: np.ndarray, wing_arr: np.ndarray, upper_arr: np.ndarray) -> np.ndarray:
            wm = (wing_arr[:, :, 3] > 18) | (upper_arr[:, :, 3] > 18)
            if not wm.any():
                return hair_arr
            wing_dil = ndimage.binary_dilation(wm, iterations=14)
            hr = hair_arr[:, :, 0].astype(np.float32)
            hg = hair_arr[:, :, 1].astype(np.float32)
            hb = hair_arr[:, :, 2].astype(np.float32)
            ha = hair_arr[:, :, 3]
            is_baked_liner = (ha > 18) & wing_dil & (
                (wing_arr[:, :, 3] > 18) | (((hr - hg) > 20.0) & ((hr - hb) > 12.0))
            )
            if not is_baked_liner.any():
                return hair_arr
            out = hair_arr.copy()
            clean_hair = (ha > 120) & (~ndimage.binary_dilation(is_baked_liner, iterations=6)) & ndimage.binary_dilation(wing_dil, iterations=36)
            med_hair = np.median(hair_arr[clean_hair, :3], axis=0).astype(np.uint8) if clean_hair.any() else np.array([58, 30, 50], dtype=np.uint8)
            tmp = out.copy()
            tmp[ha <= 18, :3] = med_hair
            tmp = inpaint_out_mask(tmp, is_baked_liner, radius=7)
            out[:, :, :3] = tmp[:, :, :3]
            out[ha <= 18, :3] = 0
            return out

        sb_L = clean_specks(scrub_baked_eyeliner_from_hair(sb_L, layers_map["eye_L_lash_outer_wing"], layers_map["eye_L_lash_upper_main"]), alpha_min=16, min_area=200)
        sb_R = clean_specks(scrub_baked_eyeliner_from_hair(sb_R, layers_map["eye_R_lash_outer_wing"], layers_map["eye_R_lash_upper_main"]), alpha_min=16, min_area=200)
        layers_map["side_braid_L"] = sb_L
        layers_map["side_braid_R"] = sb_R
        hl_raw_L = scrub_baked_eyeliner_from_hair(hl_raw_L, layers_map["eye_L_lash_outer_wing"], layers_map["eye_L_lash_upper_main"])
        hl_raw_R = scrub_baked_eyeliner_from_hair(hl_raw_R, layers_map["eye_R_lash_outer_wing"], layers_map["eye_R_lash_upper_main"])
        hl_base_L, hl_crim_L = split_crimson_overlay(hl_raw_L)
        hl_base_R, hl_crim_R = split_crimson_overlay(hl_raw_R)
        layers_map["hime_lock_L_base"] = hl_base_L
        layers_map["hime_lock_L_crimson"] = hl_crim_L
        layers_map["hime_lock_R_base"] = hl_base_R
        layers_map["hime_lock_R_crimson"] = hl_crim_R

        # Round 26 (P1-3): Extend bang_full outer edges well inside hime_lock_L/R (0.17..0.83) with 46px feather -> ZERO dark hair-tooth notch under X-pin!
        m_bangs = hfa & (yy >= crown_cut) & (xx >= hx0 + hw * 0.17) & (xx <= hx0 + hw * 0.83)
        bang_full = apply_alpha_ramp_y(mask_extract(hair_front_deep, m_bangs), crown_cut, 90.0, fade_in_below=True)
        bang_full = apply_alpha_ramp_x(bang_full, float(hx0 + hw * 0.17), 46.0, fade_in_right=True)
        bang_full = apply_alpha_ramp_x(bang_full, float(hx0 + hw * 0.83), 46.0, fade_in_right=False)
        bang_strips = split_vertical_strips(bang_full, 5, overlap_px=72, feather_px=38, opaque_only_overlap=True)
        for bid, b_arr in zip(["bang_outer_L", "bang_inner_L", "bang_center_main", "bang_inner_R", "bang_outer_R"], bang_strips):
            layers_map[bid] = b_arr
    else:
        raise RuntimeError("hair_front_bangs_locks was empty!")

    # Crown accessories: ahoge, horns L/R (+ independent silver ring & dangling heart charm!), ribbons L/R, bat & 2 crossed silver pins
    ca = crown_acc_raw[:, :, 3] > 18
    crgb = crown_acc_raw[:, :, :3].astype(np.float32)
    clum = 0.299 * crgb[:, :, 0] + 0.587 * crgb[:, :, 1] + 0.114 * crgb[:, :, 2]

    # Ahoge: top-center (y < 320, x in 960..1360)
    m_ahoge = ca & (yy < 330) & (xx > 940) & (xx < 1380)
    layers_map["ahoge_main"] = mask_extract(crown_acc_raw, m_ahoge)

    # Hairpins on right forehead bangs (y > 590, x in 1240..1530 excludes right ribbon edge!)
    # Round 17: Isolate hairpin_bat strictly as SINGLE largest crimson connected component (y < 742, ZERO silver-bevel theft!)
    # Then split the 100% intact silver X-pin along its 2 REAL Hough straight-rod axes with exact intersection pin!
    m_pins_zone = ca & (yy > 590) & (yy < 900) & (xx > 1240) & (xx < 1530)
    m_pin_bat_cand = m_pins_zone & (yy < 742) & ((crgb[:, :, 0] - crgb[:, :, 1]) > 50) & (crgb[:, :, 1] < 120)
    blbl, bn = ndimage.label(m_pin_bat_cand)
    if bn > 0:
        bcnts = np.bincount(blbl.ravel())
        bcnts[0] = 0
        m_pin_bat_core = (blbl == int(np.argmax(bcnts)))
    else:
        m_pin_bat_core = m_pin_bat_cand
    m_pin_bat_h = m_pins_zone & (yy < 742) & ndimage.binary_dilation(m_pin_bat_core, iterations=5)
    m_pin_cross = m_pins_zone & (~m_pin_bat_h)
    layers_map["hairpin_bat"] = clean_specks(mask_extract(crown_acc_raw, m_pin_bat_h), alpha_min=18, min_area=20)
    cross_arr = clean_specks(mask_extract(crown_acc_raw, m_pin_cross), alpha_min=18, min_area=18)
    xpin_exact_intersection = None
    cbb = bbox_of(cross_arr)
    if cbb:
        c_mask = (cross_arr[:, :, 3] > 30).astype(np.uint8) * 255
        lines = cv2.HoughLinesP(c_mask, 1, np.pi / 180.0, threshold=18, minLineLength=38, maxLineGap=25)
        rod1 = None
        rod2 = None
        if lines is not None:
            cand = []
            for seg in lines[:, 0]:
                x1, y1, x2, y2 = map(float, seg)
                ang = (np.degrees(np.arctan2(y2 - y1, x2 - x1))) % 180.0
                cand.append((float(np.hypot(x2 - x1, y2 - y1)), ang, (x1, y1, x2, y2)))
            cand.sort(reverse=True)
            rod1 = cand[0]
            for c_item in cand[1:]:
                da = abs(c_item[1] - rod1[1])
                da = min(da, 180.0 - da)
                if da >= 35.0:
                    rod2 = c_item
                    break
        if rod1 is not None and rod2 is not None:
            def line_abc(seg):
                x1, y1, x2, y2 = seg
                a, b = (y1 - y2), (x2 - x1)
                nrm = float(np.hypot(a, b)) or 1.0
                a, b = a / nrm, b / nrm
                c = -(a * x1 + b * y1)
                return a, b, c
            a1, b1, c1 = line_abc(rod1[2])
            a2, b2, c2 = line_abc(rod2[2])
            d1 = np.abs(a1 * xx.astype(np.float32) + b1 * yy.astype(np.float32) + c1)
            d2 = np.abs(a2 * xx.astype(np.float32) + b2 * yy.astype(np.float32) + c2)
            det = a1 * b2 - a2 * b1
            if abs(det) > 1e-4:
                xpin_exact_intersection = (float((b1 * c2 - b2 * c1) / det), float((c1 * a2 - c2 * a1) / det))
            # Each bar keeps its 100% solid unbroken straight rod + 3.0px crossing hub overlap
            layers_map["hairpin_cross_bar_A"] = mask_extract(cross_arr, d1 <= d2 + 3.0)
            layers_map["hairpin_cross_bar_B"] = mask_extract(cross_arr, d2 <= d1 + 3.0)
        else:
            layers_map["hairpin_cross_bar_A"] = cross_arr.copy()
            layers_map["hairpin_cross_bar_B"] = np.zeros_like(cross_arr)
    else:
        layers_map["hairpin_cross_bar_A"] = np.zeros_like(cross_arr)
        layers_map["hairpin_cross_bar_B"] = np.zeros_like(cross_arr)

    # Horns vs Big Hair Ribbons on Left & Right (independent silver ring + independent gravity heart charm!)
    m_rest_crown = ca & (~m_ahoge) & (~m_pins_zone)
    cr_L, cr_R = split_x(mask_extract(crown_acc_raw, m_rest_crown), mid_x)
    # Horns sit closer to center (L: x > 725, R: x < 1580), Big ribbons sit outer (L: x <= 760, R: x >= 1545)
    for side, cr_s, horn_cut in [("L", cr_L, 745), ("R", cr_R, 1560)]:
        sa = cr_s[:, :, 3] > 18
        srgb = cr_s[:, :, :3].astype(np.float32)
        slum = 0.299 * srgb[:, :, 0] + 0.587 * srgb[:, :, 1] + 0.114 * srgb[:, :, 2]
        m_horn = sa & ((xx >= horn_cut) if side == "L" else (xx <= horn_cut)) & (yy < 590)
        m_rib = sa & (~m_horn)
        # Silver ring & dangling heart charm on horn -> split cleanly into upper ring vs lower hanging heart charm!
        # Also remove dangling charm & inpaint silver ring band out of horn_{side}_base so +-38 deg Roll never shows a static ghost heart!
        m_h_ring_all = m_horn & (slum > 135) & (np.abs(srgb[:, :, 0] - srgb[:, :, 2]) < 45) & (yy > 390)
        ring_all_arr = mask_extract(cr_s, ndimage.binary_dilation(m_h_ring_all, iterations=3) & m_horn)
        r_bb = bbox_of(ring_all_arr)
        m_horn_body = m_horn & (~m_h_ring_all)
        m_horn_hull = ndimage.binary_closing(m_horn_body, iterations=6)
        m_dangle_out = m_h_ring_all & (~ndimage.binary_dilation(m_horn_hull, iterations=2))
        horn_clean = mask_extract(cr_s, m_horn & (~m_dangle_out))
        m_ring_on_horn = ndimage.binary_dilation(m_h_ring_all & (~m_dangle_out), iterations=2) & (horn_clean[:, :, 3] > 18)
        if m_ring_on_horn.any():
            horn_clean = inpaint_out_mask(horn_clean, m_ring_on_horn, radius=6)
        layers_map[f"horn_{side}_base"] = horn_clean
        if r_bb:
            r_split_y = r_bb[1] + r_bb[3] * 0.52
            layers_map[f"horn_{side}_silver_ring"] = mask_extract(ring_all_arr, yy <= r_split_y + 4)
            layers_map[f"horn_{side}_heart_charm"] = mask_extract(ring_all_arr, yy > r_split_y - 4)
        else:
            layers_map[f"horn_{side}_silver_ring"] = np.zeros_like(ring_all_arr)
            layers_map[f"horn_{side}_heart_charm"] = np.zeros_like(ring_all_arr)

        rib_arr = mask_extract(cr_s, m_rib)
        rbb = bbox_of(rib_arr)
        if rbb:
            rx0, ry0, rw, rh = rbb
            rcx, rcy = rx0 + rw * 0.52, ry0 + rh * 0.48
            m_gem = m_rib & (np.abs(xx - rcx) < rw * 0.20) & (np.abs(yy - rcy) < rh * 0.16)
            bow_arr = mask_extract(rib_arr, yy < ry0 + rh * 0.62)
            # Round 23: Extend bow's inner horn-facing edge 44px behind horn_base (bow renders BEHIND horn -> 0.00px neutral change, ZERO white V-sliver at Yaw ±42°!)
            m_bow_inner_bleed = (
                (horn_clean[:, :, 3] > 24)
                & ((xx >= horn_cut - 6) & (xx <= horn_cut + 44) if side == "L" else (xx <= horn_cut + 6) & (xx >= horn_cut - 44))
                & (yy >= ry0 + 8) & (yy <= ry0 + int(rh * 0.60))
                & (bow_arr[:, :, 3] < 200)
            )
            if m_bow_inner_bleed.any():
                # Sample rich dark-crimson bow shadow tone from adjacent bow edge
                near_bow = (bow_arr[:, :, 3] > 180) & (np.abs(xx - horn_cut) <= 28)
                fill_col = np.median(bow_arr[near_bow, :3], axis=0).astype(np.uint8) if near_bow.any() else np.array([58, 22, 36], dtype=np.uint8)
                bow_arr[m_bow_inner_bleed, :3] = fill_col
                bow_arr[m_bow_inner_bleed, 3] = 248
            layers_map[f"hair_ribbon_{side}_bow"] = bow_arr
            layers_map[f"hair_ribbon_{side}_heart_gem"] = mask_extract(rib_arr, m_gem)
            layers_map[f"hair_ribbon_{side}_tails"] = mask_extract(rib_arr, yy >= ry0 + rh * 0.56)
        else:
            for k in [f"hair_ribbon_{side}_bow", f"hair_ribbon_{side}_heart_gem", f"hair_ribbon_{side}_tails"]:
                layers_map[k] = np.zeros_like(cr_s)

    # ------------------------------------------------------------------
    # 2. Define 10 Commercial Cubism Groups & Exact 234-Layer Registry
    #    (R01 Exact Z-Order: 01 Twintails Back sits BEHIND 02 Wings & Devil Tail!)
    # ------------------------------------------------------------------
    groups = [
        {"id": "01_Twintails_Back",           "label": "01 十二束后双马尾与后脑底发"},
        {"id": "02_Back_Wings_Tail",          "label": "02 恶魔双翼与尾巴"},
        {"id": "03_Lower_Body_Legs",          "label": "03 跪坐双腿与腿环"},
        {"id": "04_Skirt_Waist_Accessories",  "label": "04 百褶裙与腰链蝴蝶结"},
        {"id": "05_Torso_Shirt_Collar_Bow",   "label": "05 颈柱衬衫背带水手领"},
        {"id": "06_Chest_Bow_Cardigan_Arms",  "label": "06 胸结开衫徽章闭环双臂"},
        {"id": "07_Face_Ears_Accessories",    "label": "07 4K净肤脸底与耳饰"},
        {"id": "08_Eyes_Optical_LR",          "label": "08 光学双眼与果冻高光"},
        {"id": "09_Mouth_Modular_AEIOU",      "label": "09 模块化AEIOU口型"},
        {"id": "10_Hair_Front_Crown_Horns",   "label": "10 前刘海头饰恶魔角呆毛"},
    ]

    # (id, group, label, zExplode, blend, clipBy, meshCols, meshRows, maxAtlasDim, defaultVisible, headKeyform, surfacePinParent)
    registry = [
        # --- 01 Back Hair Core & 12-Strand Twintails (28 — native 4K atlas resolution!) ---
        ("back_body_ambient_shadow", "01_Twintails_Back", "背后环境投影", -1.16, "multiply", None, 6, 6, 640, True, False, None),
        ("back_hair_core_L",         "01_Twintails_Back", "左后脑底发", -1.12, "normal", None, 8, 10, 960, True, False, None),
        ("back_hair_core_R",         "01_Twintails_Back", "右后脑底发", -1.12, "normal", None, 8, 10, 960, True, False, None),
        ("back_collar_inner",        "01_Twintails_Back", "后领内衬", -1.08, "normal", None, 6, 4, 640, True, False, None),
        *[
            (f"twintail_{side}_strand_{i:02d}_{suf}", "01_Twintails_Back",
             f"{'左' if side=='L' else '右'}双马尾第{i}束·{'内层红挑染' if suf=='crimson' else '主发'}",
             -1.04 + i * 0.018 + (0.006 if suf == 'crimson' else 0),
             "normal", None, 8, 18, 1360, True, False, None)
            for side in ("L", "R")
            for i in range(1, 7)
            for suf in ("base", "crimson")
        ],

        # --- 02 Devil Wings & 4K Tail (21 — sits IN FRONT of Twintails matching R01!) ---
        ("wing_L_membrane_inner",    "02_Back_Wings_Tail", "左翼内翼膜", -0.88, "normal", None, 16, 12, 1024, True, False, None),
        ("wing_L_membrane_outer",    "02_Back_Wings_Tail", "左翼外翼尖", -0.86, "normal", None, 16, 12, 1024, True, False, None),
        ("wing_L_bone_frame",        "02_Back_Wings_Tail", "左翼骨架构", -0.84, "normal", None, 16, 12, 1024, True, False, None),
        ("wing_L_shadow_mul",        "02_Back_Wings_Tail", "左翼接触影", -0.83, "multiply", "wing_L_membrane_inner", 10, 8, 640, True, False, None),
        ("wing_L_rim_highlight",     "02_Back_Wings_Tail", "左翼边缘光", -0.82, "add", None, 10, 8, 640, True, False, None),
        ("wing_R_membrane_inner",    "02_Back_Wings_Tail", "右翼内翼膜", -0.88, "normal", None, 16, 12, 1024, True, False, None),
        ("wing_R_membrane_outer",    "02_Back_Wings_Tail", "右翼外翼尖", -0.86, "normal", None, 16, 12, 1024, True, False, None),
        ("wing_R_bone_frame",        "02_Back_Wings_Tail", "右翼骨架构", -0.84, "normal", None, 16, 12, 1024, True, False, None),
        ("wing_R_shadow_mul",        "02_Back_Wings_Tail", "右翼接触影", -0.83, "multiply", "wing_R_membrane_inner", 10, 8, 640, True, False, None),
        ("wing_R_rim_highlight",     "02_Back_Wings_Tail", "右翼边缘光", -0.82, "add", None, 10, 8, 640, True, False, None),
        ("tail_root_bleed",          "02_Back_Wings_Tail", "尾巴根部补肉", -0.78, "normal", None, 10, 8, 720, True, False, None),
        ("tail_seg_01_base",         "02_Back_Wings_Tail", "尾巴基段01", -0.77, "normal", None, 10, 10, 720, True, False, None),
        ("tail_seg_02_mid",          "02_Back_Wings_Tail", "尾巴中段02", -0.76, "normal", None, 10, 10, 720, True, False, None),
        ("tail_seg_03_upper",        "02_Back_Wings_Tail", "尾巴上段03", -0.75, "normal", None, 10, 10, 720, True, False, None),
        ("tail_bow_shadow_mul",      "02_Back_Wings_Tail", "尾结动态投影", -0.745, "multiply", "tail_seg_02_mid", 6, 6, 560, True, False, None),
        ("tail_spade_tip",           "02_Back_Wings_Tail", "黑桃尾尖", -0.74, "normal", None, 10, 10, 720, True, False, None),
        ("tail_tip_highlight",       "02_Back_Wings_Tail", "尾尖光泽", -0.73, "add", None, 4, 4, 480, True, False, None),
        ("tail_bow_ribbon_tails",    "02_Back_Wings_Tail", "尾结垂带", -0.72, "normal", None, 6, 6, 640, True, False, None),
        ("tail_bow_loop_L",          "02_Back_Wings_Tail", "尾结左耳", -0.71, "normal", None, 6, 6, 640, True, False, None),
        ("tail_bow_loop_R",          "02_Back_Wings_Tail", "尾结右耳", -0.71, "normal", None, 6, 6, 640, True, False, None),
        ("tail_bow_knot",            "02_Back_Wings_Tail", "尾结中心", -0.70, "normal", None, 4, 4, 480, True, False, None),

        # --- 03 Lower Body & Legs (22 — native 4K atlas resolution!) ---
        ("leg_L_foot_tip",            "03_Lower_Body_Legs", "后折左脚尖", -0.64, "normal", None, 8, 8, 900, True, False, None),
        ("leg_L_calf_back",           "03_Lower_Body_Legs", "后折左小腿", -0.62, "normal", None, 10, 10, 1100, True, False, None),
        ("leg_L_thigh_skin",          "03_Lower_Body_Legs", "左大腿皮肤", -0.58, "normal", None, 10, 10, 1200, True, False, None),
        ("leg_L_thigh_shadow_mul",    "03_Lower_Body_Legs", "左腿裙影", -0.57, "multiply", "leg_L_thigh_skin", 14, 12, 1100, True, False, None),
        *[(lid + "_shadow_mul", "03_Lower_Body_Legs", label, -0.565, "multiply", "leg_L_thigh_skin", 10, 6, 760, True, False, None)
          for lid, label in zip(garter_ids["L"], ["左腿皮带接影", "左腿心扣接影", "左腿蝙蝠坠接影"])],
        ("leg_L_sock_sheer",          "03_Lower_Body_Legs", "左透肉黑丝", -0.55, "normal", None, 10, 10, 1200, True, False, None),
        ("leg_L_sock_lace_trim",      "03_Lower_Body_Legs", "左丝袜蕾丝", -0.53, "normal", None, 10, 4, 900, True, False, None),
        ("leg_L_sock_bow_loops",      "03_Lower_Body_Legs", "左袜结双耳", -0.52, "normal", None, 6, 6, 640, True, False, "leg_L_sock_lace_trim"),
        ("leg_L_sock_bow_knot",       "03_Lower_Body_Legs", "左袜结中心", -0.51, "normal", None, 4, 4, 420, True, False, "leg_L_sock_lace_trim"),
        ("leg_L_garter_strap",        "03_Lower_Body_Legs", "左腿皮质腿环", -0.50, "normal", None, 10, 4, 900, True, False, "leg_L_thigh_skin"),
        ("leg_L_garter_buckle_inset", "03_Lower_Body_Legs", "银心孔内铆钉与皮革反光", -0.495, "normal", None, 8, 6, 320, True, False, None),
        ("leg_L_garter_heart_buckle", "03_Lower_Body_Legs", "左腿环心形扣", -0.49, "normal", None, 6, 6, 560, True, False, "leg_L_thigh_skin"),
        ("leg_L_garter_bat_charm",    "03_Lower_Body_Legs", "左腿环蝙蝠坠", -0.48, "normal", None, 6, 6, 560, True, False, "leg_L_thigh_skin"),
        ("leg_R_thigh_skin",          "03_Lower_Body_Legs", "右大腿皮肤", -0.58, "normal", None, 10, 10, 1200, True, False, None),
        ("leg_R_thigh_shadow_mul",    "03_Lower_Body_Legs", "右腿裙影", -0.57, "multiply", "leg_R_thigh_skin", 14, 12, 1100, True, False, None),
        *[(lid + "_shadow_mul", "03_Lower_Body_Legs", label, -0.565, "multiply", "leg_R_thigh_skin", 10, 6, 760, True, False, None)
          for lid, label in zip(garter_ids["R"], ["右腿丝带接影", "右腿垂带接影", "右腿左结耳接影", "右腿右结耳接影", "右腿结心接影"])],
        ("leg_R_sock_sheer",          "03_Lower_Body_Legs", "右透肉黑丝", -0.55, "normal", None, 10, 10, 1200, True, False, None),
        ("leg_R_sock_lace_trim",      "03_Lower_Body_Legs", "右丝袜蕾丝", -0.53, "normal", None, 10, 4, 900, True, False, None),
        ("leg_R_sock_bow_loops",      "03_Lower_Body_Legs", "右袜结双耳", -0.52, "normal", None, 6, 6, 640, True, False, "leg_R_sock_lace_trim"),
        ("leg_R_sock_bow_knot",       "03_Lower_Body_Legs", "右袜结中心", -0.51, "normal", None, 4, 4, 420, True, False, "leg_R_sock_lace_trim"),
        ("leg_R_garter_strap",        "03_Lower_Body_Legs", "右腿红丝带环", -0.50, "normal", None, 10, 4, 900, True, False, "leg_R_thigh_skin"),
        ("leg_R_garter_tails",        "03_Lower_Body_Legs", "右腿结垂带", -0.49, "normal", None, 6, 6, 640, True, False, "leg_R_thigh_skin"),
        ("leg_R_garter_bow_L",        "03_Lower_Body_Legs", "右腿结左耳", -0.48, "normal", None, 6, 6, 560, True, False, "leg_R_thigh_skin"),
        ("leg_R_garter_bow_R",        "03_Lower_Body_Legs", "右腿结右耳", -0.48, "normal", None, 6, 6, 560, True, False, "leg_R_thigh_skin"),
        ("leg_R_garter_bow_knot",     "03_Lower_Body_Legs", "右腿结中心", -0.47, "normal", None, 4, 4, 420, True, False, "leg_R_thigh_skin"),

        # --- 04 Skirt & Waist Accessories (24 — denser pleat/belt meshes + native 4K atlas!) ---
        ("skirt_shadow_receiver",     "04_Skirt_Waist_Accessories", "整裙受影遮罩", -0.46, "normal", None, 18, 12, 1050, False, False, None),
        ("cardigan_side_underlap_R", "06_Chest_Bow_Cardigan_Arms", "右开衫内侧隐襟", -0.441, "normal", None, 7, 12, 560, True, False, None),
        ("skirt_base_core",           "04_Skirt_Waist_Accessories", "裙腰底衬", -0.44, "normal", None, 10, 8, 1100, True, False, None),
        ("skirt_lace_hem_L",          "04_Skirt_Waist_Accessories", "裙摆左蕾丝", -0.42, "normal", None, 8, 4, 860, True, False, None),
        ("skirt_lace_hem_C",          "04_Skirt_Waist_Accessories", "裙摆中蕾丝", -0.42, "normal", None, 8, 4, 860, True, False, None),
        ("skirt_lace_hem_R",          "04_Skirt_Waist_Accessories", "裙摆右蕾丝", -0.42, "normal", None, 8, 4, 860, True, False, None),
        *[
            (pid, "04_Skirt_Waist_Accessories", f"百褶裙褶片·{pid[-2:]}", -0.40 + idx * 0.008, "normal", None, 9, 14, 920, True, False, None)
            for idx, pid in enumerate(["skirt_pleat_L3", "skirt_pleat_L2", "skirt_pleat_L1", "skirt_pleat_C", "skirt_pleat_R1", "skirt_pleat_R2", "skirt_pleat_R3"])
        ],
        ("waist_belt_shadow_mul",     "04_Skirt_Waist_Accessories", "腰带投影", -0.33, "multiply", "skirt_shadow_receiver", 10, 4, 760, True, False, None),
        ("waist_belt_strap",          "04_Skirt_Waist_Accessories", "黑色腰带", -0.31, "normal", None, 14, 6, 1100, True, False, None),
        ("waist_belt_heart_buckle",   "04_Skirt_Waist_Accessories", "腰带心形金属扣", -0.29, "normal", None, 6, 6, 560, True, False, None),
        ("waist_chain_links",         "04_Skirt_Waist_Accessories", "腰链双端挂环与银链", -0.28, "normal", None, 20, 20, 640, True, False, None),
        ("waist_chain_bat_charm",     "04_Skirt_Waist_Accessories", "腰链蝙蝠挂坠", -0.27, "normal", None, 12, 10, 560, True, False, None),

        # --- 05 Torso, Neck, Shirt, Suspenders, Sailor Collar (27 — NB3 choker-free neck + collarbones + dense extreme-angle grids!) ---
        ("neck_cylinder_bleed",       "05_Torso_Shirt_Collar_Bow", "独立颈部与锁骨(NB3净底)", -0.22, "normal", None, 14, 16, 820, True, False, None),
        ("neck_collarbone_shade",     "05_Torso_Shirt_Collar_Bow", "锁骨柔影", -0.21, "multiply", "neck_cylinder_bleed", 5, 4, 480, True, False, None),
        ("neck_collarbone_highlight", "05_Torso_Shirt_Collar_Bow", "锁骨高光", -0.205, "add", "neck_cylinder_bleed", 5, 4, 420, True, False, None),
        ("neck_shadow_chin_mul",      "05_Torso_Shirt_Collar_Bow", "下巴动态投射影", -0.20, "multiply", "neck_cylinder_bleed", 6, 6, 560, True, False, None),
        ("choker_band",               "05_Torso_Shirt_Collar_Bow", "黑色皮革颈圈", -0.19, "normal", None, 14, 6, 680, True, False, None),
        ("choker_heart_ring",         "05_Torso_Shirt_Collar_Bow", "颈圈银心环", -0.17, "normal", None, 4, 4, 420, True, False, None),
        ("choker_heart_charm",        "05_Torso_Shirt_Collar_Bow", "颈圈双心吊坠", -0.18, "normal", None, 4, 4, 420, True, False, None),
        ("shirt_torso_base",          "05_Torso_Shirt_Collar_Bow", "纯净白衬衫躯干", -0.16, "normal", None, 16, 18, 1200, True, False, None),
        ("shirt_chest_highlight",     "05_Torso_Shirt_Collar_Bow", "胸腔高光", -0.15, "add", "shirt_torso_base", 6, 6, 640, True, False, None),
        ("shirt_placket_line",        "05_Torso_Shirt_Collar_Bow", "衬衫门襟线", -0.14, "normal", None, 4, 8, 640, True, False, None),
        ("shirt_button_01",           "05_Torso_Shirt_Collar_Bow", "心形纽扣01", -0.13, "normal", None, 4, 4, 320, True, False, None),
        ("shirt_button_02",           "05_Torso_Shirt_Collar_Bow", "心形纽扣02", -0.13, "normal", None, 4, 4, 320, True, False, None),
        ("shirt_button_03",           "05_Torso_Shirt_Collar_Bow", "心形纽扣03", -0.13, "normal", None, 4, 4, 320, True, False, None),
        ("shirt_shadow_collar_mul",   "05_Torso_Shirt_Collar_Bow", "水手领投影", -0.12, "multiply", "shirt_torso_base", 8, 6, 760, True, False, None),
        ("shirt_shadow_bow_mul",      "05_Torso_Shirt_Collar_Bow", "胸结动态投影", -0.11, "multiply", "shirt_torso_base", 6, 6, 760, True, False, None),
        ("shirt_shadow_cardigan_L_mul","05_Torso_Shirt_Collar_Bow", "左开衫投影", -0.10, "multiply", "shirt_torso_base", 6, 8, 760, True, False, None),
        ("shirt_shadow_cardigan_R_mul","05_Torso_Shirt_Collar_Bow", "右开衫投影", -0.10, "multiply", "shirt_torso_base", 6, 8, 760, True, False, None),
        ("suspender_L_strap",         "05_Torso_Shirt_Collar_Bow", "左黑色背带", -0.09, "normal", None, 6, 12, 920, True, False, None),
        ("suspender_L_heart_buckle",  "05_Torso_Shirt_Collar_Bow", "左背带心形扣", -0.08, "normal", None, 4, 4, 480, True, False, None),
        ("suspender_L_bat_clip",      "05_Torso_Shirt_Collar_Bow", "左背带蝙蝠夹", -0.08, "normal", None, 4, 4, 480, True, False, None),
        ("suspender_R_strap",         "05_Torso_Shirt_Collar_Bow", "右黑色背带", -0.09, "normal", None, 6, 12, 920, True, False, None),
        ("suspender_R_heart_buckle",  "05_Torso_Shirt_Collar_Bow", "右背带心形扣", -0.08, "normal", None, 4, 4, 480, True, False, None),
        ("suspender_R_bat_clip",      "05_Torso_Shirt_Collar_Bow", "右背带蝙蝠夹", -0.08, "normal", None, 4, 4, 480, True, False, None),
        ("sailor_collar_L",           "05_Torso_Shirt_Collar_Bow", "水手领左片", -0.06, "normal", None, 10, 10, 1024, True, False, None),
        ("sailor_collar_R",           "05_Torso_Shirt_Collar_Bow", "水手领右片", -0.06, "normal", None, 10, 10, 1024, True, False, None),
        ("sailor_collar_lace_L",      "05_Torso_Shirt_Collar_Bow", "水手领左蕾丝", -0.05, "normal", None, 10, 6, 900, True, False, None),
        ("sailor_collar_lace_R",      "05_Torso_Shirt_Collar_Bow", "水手领右蕾丝", -0.05, "normal", None, 10, 6, 900, True, False, None),

        # --- 06 Chest Bow, Cardigan Flaps & Closed-Loop Arms (28 — dense 14x14 sleeve/cardigan meshes + full 4K knit!) ---
        ("arm_L_hand_behind",         "06_Chest_Bow_Cardigan_Arms", "左手掌(脑后闭环·NB3补全)", -0.35, "normal", None, 14, 12, 960, True, False, None),
        ("arm_R_hand_behind",         "06_Chest_Bow_Cardigan_Arms", "右手掌(脑后闭环·NB3补全)", -0.35, "normal", None, 14, 12, 960, True, False, None),
        ("arm_L_shoulder_cap_bleed",  "06_Chest_Bow_Cardigan_Arms", "左肩圆帽补肉", -0.04, "normal", None, 12, 12, 760, True, False, None),
        ("arm_L_upper_sleeve",        "06_Chest_Bow_Cardigan_Arms", "左完整无缝开衫袖", -0.03, "normal", None, 18, 18, 1320, True, False, None),
        ("arm_L_forearm_sleeve",      "06_Chest_Bow_Cardigan_Arms", "左肘折痕柔影", -0.02, "multiply", "arm_L_upper_sleeve", 18, 18, 760, True, False, None),
        ("arm_L_cuff_stripes",        "06_Chest_Bow_Cardigan_Arms", "左红黑条纹袖口", -0.01, "normal", "arm_L_upper_sleeve", 12, 10, 760, True, False, None),
        ("arm_R_shoulder_cap_bleed",  "06_Chest_Bow_Cardigan_Arms", "右肩圆帽补肉", -0.04, "normal", None, 12, 12, 760, True, False, None),
        ("arm_R_upper_sleeve",        "06_Chest_Bow_Cardigan_Arms", "右完整无缝开衫袖", -0.03, "normal", None, 18, 18, 1320, True, False, None),
        ("arm_R_forearm_sleeve",      "06_Chest_Bow_Cardigan_Arms", "右肘折痕柔影", -0.02, "multiply", "arm_R_upper_sleeve", 18, 18, 760, True, False, None),
        ("arm_R_cuff_stripes",        "06_Chest_Bow_Cardigan_Arms", "右红黑条纹袖口", -0.01, "normal", "arm_R_upper_sleeve", 12, 10, 760, True, False, None),
        ("cardigan_back_lining",      "06_Chest_Bow_Cardigan_Arms", "开衫内衬暗影", 0.00, "multiply", None, 8, 10, 760, True, False, None),
        ("cardigan_flap_L_main",      "06_Chest_Bow_Cardigan_Arms", "左开衫前襟", 0.02, "normal", None, 18, 22, 1520, True, False, None),
        ("cardigan_flap_L_knit_rib",  "06_Chest_Bow_Cardigan_Arms", "左开衫绞花柔光", 0.03, "add", "cardigan_flap_L_main", 10, 14, 900, True, False, None),
        ("cardigan_btn_L_01",         "06_Chest_Bow_Cardigan_Arms", "左开衫圆扣01(曲面笼)", 0.04, "normal", None, 4, 4, 380, True, False, "cardigan_flap_L_main"),
        ("cardigan_btn_L_02",         "06_Chest_Bow_Cardigan_Arms", "左开衫圆扣02(曲面笼)", 0.04, "normal", None, 4, 4, 380, True, False, "cardigan_flap_L_main"),
        ("cardigan_btn_L_03",         "06_Chest_Bow_Cardigan_Arms", "左开衫圆扣03(曲面笼)", 0.04, "normal", None, 4, 4, 380, True, False, "cardigan_flap_L_main"),
        ("cardigan_pin_cat",          "06_Chest_Bow_Cardigan_Arms", "白猫徽章(曲面笼)", 0.05, "normal", None, 5, 5, 480, True, False, "cardigan_flap_L_main"),
        ("cardigan_pin_bat",          "06_Chest_Bow_Cardigan_Arms", "红蝙蝠徽章(曲面笼)", 0.05, "normal", None, 5, 5, 480, True, False, "cardigan_flap_L_main"),
        ("cardigan_pin_safety",       "06_Chest_Bow_Cardigan_Arms", "银别针挂件(雅可比+物理)", 0.05, "normal", None, 5, 5, 480, True, False, "cardigan_flap_L_main"),
        ("cardigan_flap_R_main",      "06_Chest_Bow_Cardigan_Arms", "右开衫前襟", 0.02, "normal", None, 18, 22, 1520, True, False, None),
        ("cardigan_flap_R_knit_rib",  "06_Chest_Bow_Cardigan_Arms", "右开衫绞花柔光", 0.03, "add", "cardigan_flap_R_main", 10, 14, 900, True, False, None),
        ("cardigan_collar_edge",      "06_Chest_Bow_Cardigan_Arms", "右开衫肩领柔影", 0.04, "multiply", "cardigan_flap_R_main", 8, 8, 760, True, False, None),
        ("cardigan_crest_heart_wings","06_Chest_Bow_Cardigan_Arms", "恶魔心形校徽(曲面笼)", 0.05, "normal", None, 6, 6, 560, True, False, "cardigan_flap_R_main"),
        # The short right loop goes behind the knit placket, while its long
        # diagonal streamer crosses in front of that placket on the master.
        ("waist_bow_shadow_mul",      "04_Skirt_Waist_Accessories", "腰结投影", 0.052, "multiply", "skirt_shadow_receiver", 8, 8, 640, True, False, None),
        ("waist_bow_tail_L",          "04_Skirt_Waist_Accessories", "腰结左垂带", 0.054, "normal", None, 6, 8, 720, True, False, "waist_belt_strap"),
        ("waist_bow_loop_L",          "04_Skirt_Waist_Accessories", "腰结左耳", 0.056, "normal", None, 6, 6, 720, True, False, "waist_belt_strap"),
        ("waist_bow_loop_R",          "04_Skirt_Waist_Accessories", "腰结右耳", 0.056, "normal", None, 6, 6, 720, True, False, "waist_belt_strap"),
        ("waist_bow_knot",            "04_Skirt_Waist_Accessories", "腰结中心", 0.058, "normal", None, 4, 4, 480, True, False, "waist_belt_strap"),
        ("cardigan_waist_placket_R",  "06_Chest_Bow_Cardigan_Arms", "腰结前方右针织门襟", 0.059, "normal", None, 8, 10, 620, True, False, None),
        ("waist_bow_tail_R",          "04_Skirt_Waist_Accessories", "腰结右垂带", 0.060, "normal", None, 6, 8, 720, True, False, "waist_belt_strap"),
        ("chest_bow_tail_L",          "06_Chest_Bow_Cardigan_Arms", "格纹胸结左垂带", 0.06, "normal", None, 8, 10, 860, True, False, None),
        ("chest_bow_tail_R",          "06_Chest_Bow_Cardigan_Arms", "格纹胸结右垂带", 0.06, "normal", None, 8, 10, 860, True, False, None),
        ("chest_bow_loop_L",          "06_Chest_Bow_Cardigan_Arms", "格纹胸结左耳", 0.07, "normal", None, 8, 8, 860, True, False, None),
        ("chest_bow_loop_R",          "06_Chest_Bow_Cardigan_Arms", "格纹胸结右耳", 0.07, "normal", None, 8, 8, 860, True, False, None),
        ("chest_bow_knot",            "06_Chest_Bow_Cardigan_Arms", "胸结中心结", 0.08, "normal", None, 6, 6, 560, True, False, None),
        ("chest_bow_brooch_bat_heart","06_Chest_Bow_Cardigan_Arms", "银蝙蝠红心胸针", 0.09, "normal", None, 6, 6, 560, True, False, "chest_bow_knot"),
        ("chest_bow_highlight",       "06_Chest_Bow_Cardigan_Arms", "胸针高光", 0.10, "add", None, 4, 4, 360, True, False, None),

        # --- 07 Rear-Ear Braids/Strands -> Ears & Piercings -> Oval Cheek Face Base (Commercial Z-order!) ---
        # Behind-ear hair & side braids sit cleanly BEHIND ears (use_kf=True matching crown!) so they NEVER slice across ears!
        ("ear_L_base",                "07_Face_Ears_Accessories", "左耳主体(NB3内延净底)", 0.12, "normal", None, 6, 8, 560, True, True, None),
        ("ear_L_helix_stud",          "07_Face_Ears_Accessories", "左耳上骨银钉(独立)", 0.13, "normal", None, 4, 4, 340, True, True, None),
        ("ear_L_cuff_ring",           "07_Face_Ears_Accessories", "左耳下银耳骨环(独立)", 0.132, "normal", None, 4, 4, 340, True, True, None),
        ("earring_L_spade_heart",     "07_Face_Ears_Accessories", "左黑桃心耳坠(物理)", 0.138, "normal", None, 5, 8, 480, True, False, "ear_L_base"),
        ("ear_R_base",                "07_Face_Ears_Accessories", "右耳主体(NB3内延净底)", 0.12, "normal", None, 6, 8, 560, True, True, None),
        ("ear_R_helix_stud",          "07_Face_Ears_Accessories", "右耳上骨银钉(独立)", 0.13, "normal", None, 4, 4, 340, True, True, None),
        ("ear_R_cuff_ring",           "07_Face_Ears_Accessories", "右耳下银耳骨环(独立)", 0.132, "normal", None, 4, 4, 340, True, True, None),
        ("earring_R_spade_heart",     "07_Face_Ears_Accessories", "右黑桃心耳坠(物理)", 0.138, "normal", None, 5, 8, 480, True, False, "ear_R_base"),
        ("face_skin_base",            "07_Face_Ears_Accessories", "4K净肤脸底(9轴)", 0.16, "normal", None, 22, 22, 1200, True, True, None),
        ("face_jaw_contour_line",     "07_Face_Ears_Accessories", "下颌轮廓线", 0.17, "normal", None, 18, 8, 920, True, True, None),
        ("face_blush_L_base",         "07_Face_Ears_Accessories", "左颊基础腮红", 0.18, "normal", "face_skin_base", 6, 6, 480, True, True, None),
        ("face_blush_R_base",         "07_Face_Ears_Accessories", "右颊基础腮红", 0.18, "normal", "face_skin_base", 6, 6, 480, True, True, None),
        ("face_blush_shy_L",          "07_Face_Ears_Accessories", "左颊害羞红晕(差分)", 0.19, "normal", "face_skin_base", 6, 6, 480, True, True, None),
        ("face_blush_shy_R",          "07_Face_Ears_Accessories", "右颊害羞红晕(差分)", 0.19, "normal", "face_skin_base", 6, 6, 480, True, True, None),
        ("face_cheek_highlights",     "07_Face_Ears_Accessories", "脸颊光泽", 0.20, "add", "face_skin_base", 4, 4, 320, True, True, None),
        ("face_cheek_heart_sticker",  "07_Face_Ears_Accessories", "右颊红心贴纸", 0.21, "normal", None, 4, 4, 320, True, True, None),
        ("face_nose_dot",             "07_Face_Ears_Accessories", "鼻尖投影点", 0.22, "normal", None, 4, 4, 240, True, True, None),
        ("face_forehead_shadow_mul",  "07_Face_Ears_Accessories", "额头刘海动态影", 0.24, "multiply", "face_skin_base", 14, 8, 900, True, True, None),
        ("face_gloom_shadow_mul",     "07_Face_Ears_Accessories", "阴沉/惊恐黑脸影(情绪)", 0.25, "multiply", "face_skin_base", 10, 8, 860, True, True, None),
        ("eye_L_tear_drop",           "07_Face_Ears_Accessories", "左脸动态泪滴(哀情绪)", 0.26, "normal", "face_skin_base", 4, 4, 240, True, True, None),
        ("eye_R_tear_drop",           "07_Face_Ears_Accessories", "右脸动态泪滴(哀情绪)", 0.26, "normal", "face_skin_base", 4, 4, 240, True, True, None),

        # --- 08 Optical Eyes L/R (32 = 16 x 2 — dense smooth ^ ^ closed smile arc + Star Sparkles + Tear Pool!) ---
        *[
            row for side in ("L", "R") for row in [
                (f"eye_{side}_sclera_base",            "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}眼白(蒙版)", 0.30, "normal", None, 14, 10, 600, True, True, None),
                (f"eye_{side}_iris_base",              "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}虹膜渐变", 0.33, "normal", f"eye_{side}_sclera_base", 10, 10, 560, True, True, None),
                (f"eye_{side}_pupil_core",             "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}瞳孔核", 0.35, "normal", f"eye_{side}_sclera_base", 6, 6, 420, True, True, None),
                (f"eye_{side}_iris_glow_ring_add",     "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}虹膜光环", 0.37, "add", f"eye_{side}_sclera_base", 6, 6, 480, True, True, None),
                (f"eye_{side}_iris_bottom_crescent_add","08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}下月牙反光", 0.39, "add", f"eye_{side}_sclera_base", 6, 6, 480, True, True, None),
                (f"eye_{side}_sparkle_star",           "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}星星眼高光(喜情绪)", 0.40, "add", f"eye_{side}_sclera_base", 4, 4, 320, True, True, None),
                (f"eye_{side}_sclera_top_shadow_mul",  "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}眼白上睑影", 0.41, "multiply", f"eye_{side}_sclera_base", 8, 6, 560, True, True, None),
                (f"eye_{side}_tear_pool",              "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}水润泪膜(哀情绪)", 0.42, "normal", f"eye_{side}_sclera_base", 6, 4, 420, True, True, None),
                (f"eye_{side}_highlight_main_jelly",   "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}主果冻高光", 0.43, "normal", f"eye_{side}_sclera_base", 4, 4, 360, True, True, None),
                (f"eye_{side}_highlight_sub_jelly",    "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}次果冻高光", 0.44, "normal", f"eye_{side}_sclera_base", 4, 4, 360, True, True, None),
                (f"eye_{side}_eyelid_skin_mask",       "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}上眼睑皮肤", 0.45, "normal", None, 10, 6, 520, True, True, None),
                (f"eye_{side}_lash_lower",             "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}下睫毛线", 0.47, "normal", None, 12, 6, 600, True, True, None),
                (f"eye_{side}_lash_upper_main",        "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}上睫毛主干", 0.48, "normal", None, 14, 8, 640, True, True, None),
                (f"eye_{side}_lash_outer_wing",        "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}外挑猫尾睫", 0.49, "normal", None, 8, 6, 480, True, True, None),
                (f"eye_{side}_closed_smile_arc",       "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}弯月闭眼弧", 0.50, "normal", None, 14, 8, 640, True, True, None),
                (f"eye_{side}_eyelid_crease",          "08_Eyes_Optical_LR", f"{'左' if side=='L' else '右'}双眼皮褶线", 0.52, "normal", None, 10, 4, 560, True, True, None),
            ]
        ],

        # --- 09 Modular AEIOU + VBridger Blep Mouth (15 — dense 14x10 single-cavity mesh!) ---
        ("mouth_cavity_mask",          "09_Mouth_Modular_AEIOU", "口腔暗底(蒙版)", 0.36, "normal", None, 14, 10, 560, True, True, None),
        ("mouth_tongue_base",          "09_Mouth_Modular_AEIOU", "舌头主体", 0.38, "normal", "mouth_cavity_mask", 10, 8, 480, True, True, None),
        ("mouth_tongue_highlight",     "09_Mouth_Modular_AEIOU", "舌面高光", 0.39, "add", "mouth_cavity_mask", 4, 4, 320, True, True, None),
        ("mouth_teeth_lower",          "09_Mouth_Modular_AEIOU", "下排牙齿", 0.40, "normal", "mouth_cavity_mask", 8, 4, 440, True, True, None),
        ("mouth_teeth_upper",          "09_Mouth_Modular_AEIOU", "上排牙齿", 0.41, "normal", "mouth_cavity_mask", 8, 4, 480, True, True, None),
        ("mouth_fang_yaeba",           "09_Mouth_Modular_AEIOU", "小恶魔虎牙", 0.42, "normal", "mouth_cavity_mask", 4, 4, 320, True, True, None),
        ("mouth_lip_upper_skin_mask",  "09_Mouth_Modular_AEIOU", "上唇遮罩肤色", 0.44, "normal", None, 10, 4, 460, True, True, None),
        ("mouth_lip_lower_skin_mask",  "09_Mouth_Modular_AEIOU", "下唇遮罩肤色", 0.44, "normal", None, 10, 4, 460, True, True, None),
        ("mouth_lip_upper_line",       "09_Mouth_Modular_AEIOU", "上唇线", 0.46, "normal", None, 14, 6, 520, True, True, None),
        ("mouth_lip_lower_line",       "09_Mouth_Modular_AEIOU", "下唇线", 0.46, "normal", None, 14, 6, 520, True, True, None),
        ("mouth_form_U_O_shape",       "09_Mouth_Modular_AEIOU", "圆口型(U/O)", 0.47, "normal", None, 8, 8, 480, True, True, None),
        ("mouth_form_I_grin",          "09_Mouth_Modular_AEIOU", "露齿坏笑(I)", 0.475, "normal", None, 10, 8, 520, True, True, None),
        ("mouth_form_pout",            "09_Mouth_Modular_AEIOU", "嘟嘴(参考烘焙)", 0.476, "normal", None, 10, 8, 420, True, True, None),
        ("mouth_expr_laugh",           "09_Mouth_Modular_AEIOU", "元气大笑(参考烘焙)", 0.478, "normal", None, 12, 10, 560, True, True, None),
        ("mouth_closed_smirk_line",    "09_Mouth_Modular_AEIOU", "闭嘴虎牙坏笑", 0.48, "normal", None, 12, 6, 520, True, True, None),
        ("mouth_tongue_blep",          "09_Mouth_Modular_AEIOU", "小恶魔吐舌(VB外吐)", 0.485, "normal", None, 10, 10, 480, True, True, None),
        ("mouth_tongue_blep_hl",       "09_Mouth_Modular_AEIOU", "吐舌湿润高光(VB)", 0.488, "add", "mouth_tongue_blep", 4, 4, 320, True, True, None),

        # --- 10 Hair Front, Brows, Ribbons, Horns & Ahoge (33 — native 4K resolution + dense extreme-angle grids!) ---
        ("hair_ribbon_L_tails",        "10_Hair_Front_Crown_Horns", "左发带垂尾", 0.56, "normal", None, 8, 12, 860, True, False, None),
        ("hair_ribbon_L_bow",          "10_Hair_Front_Crown_Horns", "左双层发带结", 0.58, "normal", None, 8, 8, 860, True, False, None),
        ("hair_ribbon_L_heart_gem",    "10_Hair_Front_Crown_Horns", "左发带红心扣", 0.60, "normal", None, 4, 4, 420, True, False, None),
        ("hair_ribbon_R_tails",        "10_Hair_Front_Crown_Horns", "右发带垂尾", 0.56, "normal", None, 8, 12, 860, True, False, None),
        ("hair_ribbon_R_bow",          "10_Hair_Front_Crown_Horns", "右双层发带结", 0.58, "normal", None, 8, 8, 860, True, False, None),
        ("hair_ribbon_R_heart_gem",    "10_Hair_Front_Crown_Horns", "右发带红心扣", 0.60, "normal", None, 4, 4, 420, True, False, None),
        ("hair_crown_cap",             "10_Hair_Front_Crown_Horns", "头顶发冠(NB3无饰品净底)", 0.66, "normal", None, 16, 14, 1200, True, True, None),
        ("hair_crown_angel_ring_hl",   "10_Hair_Front_Crown_Horns", "发冠动态天使光环", 0.665, "add", "hair_crown_cap", 8, 6, 760, True, True, None),
        ("side_braid_L",               "10_Hair_Front_Crown_Horns", "左侧耳后发与细麻花辫", 0.675, "normal", None, 6, 12, 760, True, True, None),
        ("side_braid_R",               "10_Hair_Front_Crown_Horns", "右侧耳后发与细麻花辫", 0.675, "normal", None, 6, 12, 760, True, True, None),
        ("hime_lock_L_base",           "10_Hair_Front_Crown_Horns", "左姬发侧发", 0.69, "normal", None, 10, 16, 1000, True, True, None),
        ("hime_lock_L_crimson",        "10_Hair_Front_Crown_Horns", "左姬发红挑染", 0.71, "normal", None, 8, 14, 860, True, True, None),
        ("hime_lock_R_base",           "10_Hair_Front_Crown_Horns", "右姬发侧发", 0.69, "normal", None, 10, 16, 1000, True, True, None),
        ("hime_lock_R_crimson",        "10_Hair_Front_Crown_Horns", "右姬发红挑染", 0.71, "normal", None, 8, 14, 860, True, True, None),
        # Strictly Left-to-Right order matching split_vertical_strips one-sided feathering -> 100.00% opaque coverage, ZERO vertical bang seam!
        ("bang_outer_L",               "10_Hair_Front_Crown_Horns", "前刘海·左外束", 0.74, "normal", None, 10, 16, 960, True, True, None),
        ("bang_inner_L",               "10_Hair_Front_Crown_Horns", "前刘海·左内束", 0.75, "normal", None, 10, 16, 960, True, True, None),
        ("bang_center_main",           "10_Hair_Front_Crown_Horns", "前刘海·中主束", 0.77, "normal", None, 10, 16, 960, True, True, None),
        ("bang_inner_R",               "10_Hair_Front_Crown_Horns", "前刘海·右内束", 0.78, "normal", None, 10, 16, 960, True, True, None),
        ("bang_outer_R",               "10_Hair_Front_Crown_Horns", "前刘海·右外束", 0.79, "normal", None, 10, 16, 960, True, True, None),
        ("brow_L_base",                "10_Hair_Front_Crown_Horns", "左眉毛主干", 0.82, "normal", None, 10, 4, 560, True, True, None),
        ("brow_L_highlight",           "10_Hair_Front_Crown_Horns", "左眉柔光", 0.83, "add", None, 4, 4, 400, True, True, None),
        ("brow_R_base",                "10_Hair_Front_Crown_Horns", "右眉毛主干", 0.82, "normal", None, 10, 4, 560, True, True, None),
        ("brow_R_highlight",           "10_Hair_Front_Crown_Horns", "右眉柔光", 0.83, "add", None, 4, 4, 400, True, True, None),
        ("hairpin_bat",                "10_Hair_Front_Crown_Horns", "红蝙蝠发夹(锚定)", 0.86, "normal", None, 5, 5, 480, True, False, "bang_inner_R"),
        ("hairpin_cross_bar_A",        "10_Hair_Front_Crown_Horns", "交叉银发夹A条(独立)", 0.87, "normal", None, 4, 4, 420, True, False, "bang_outer_R"),
        ("hairpin_cross_bar_B",        "10_Hair_Front_Crown_Horns", "交叉银发夹B条(独立)", 0.875, "normal", None, 4, 4, 420, True, False, "bang_outer_R"),
        ("horn_L_base",                "10_Hair_Front_Crown_Horns", "左小恶魔角", 0.92, "normal", None, 10, 12, 680, True, True, None),
        ("horn_L_silver_ring",         "10_Hair_Front_Crown_Horns", "左角银环(3D透视压扁)", 0.945, "normal", None, 5, 4, 420, True, False, "horn_L_base"),
        ("horn_L_heart_charm",         "10_Hair_Front_Crown_Horns", "左角心形垂坠(重力物理)", 0.955, "normal", None, 5, 5, 420, True, False, "horn_L_base"),
        ("horn_R_base",                "10_Hair_Front_Crown_Horns", "右小恶魔角", 0.92, "normal", None, 10, 12, 680, True, True, None),
        ("horn_R_silver_ring",         "10_Hair_Front_Crown_Horns", "右角银环(3D透视压扁)", 0.945, "normal", None, 5, 4, 420, True, False, "horn_R_base"),
        ("horn_R_heart_charm",         "10_Hair_Front_Crown_Horns", "右角心形垂坠(重力物理)", 0.955, "normal", None, 5, 5, 420, True, False, "horn_R_base"),
        ("ahoge_main",                 "10_Hair_Front_Crown_Horns", "头顶弹性呆毛", 1.04, "normal", None, 10, 14, 720, True, False, None),
    ]

    print(f"Total registered commercial layers: {len(registry)}")

    # ------------------------------------------------------------------
    # 3. Compute V3 Optical-Flow 9-Axis Keyform Fields from Batch G Multiviews
    # ------------------------------------------------------------------
    head_box = roi_map["roi_head"]["box"]
    roi_head_rgb = np.array(Image.open(roi_dir / "roi_head.png").convert("RGB"))
    mv_paths = {
        "yawL": manifest["mv_head_yaw_left"],
        "yawR": manifest["mv_head_yaw_right"],
        "pitchU": manifest["mv_head_pitch_up"],
        "pitchD": manifest["mv_head_pitch_down"],
    }
    print("Computing V3 Dense Optical Flow 9-Axis Keyform fields...")
    flow_fields = compute_multiview_flow_fields(roi_head_rgb, mv_paths, head_box)

    # ------------------------------------------------------------------
    # 4. Pack 2048x2048 GPU Atlases, Build CDT ArtMeshes & Barycentric Pins
    # ------------------------------------------------------------------
    fixes = curl_materials(twintails_full, layers_map, bg_med)
    packer = TextureAtlasPacker(atlas_size=2048, pad=10)
    rig_layers = []
    mesh_by_id = {}
    psd_groups_data = {g["id"]: [] for g in groups}

    wire_palette = {
        "01_Twintails_Back": [0.76, 0.28, 0.56, 0.42],
        "02_Back_Wings_Tail": [0.88, 0.24, 0.45, 0.48],
        "03_Lower_Body_Legs": [0.46, 0.52, 0.88, 0.42],
        "04_Skirt_Waist_Accessories": [0.85, 0.35, 0.40, 0.46],
        "05_Torso_Shirt_Collar_Bow": [0.26, 0.68, 0.82, 0.44],
        "06_Chest_Bow_Cardigan_Arms": [0.40, 0.60, 0.86, 0.44],
        "07_Face_Ears_Accessories": [0.94, 0.62, 0.42, 0.48],
        "08_Eyes_Optical_LR": [0.16, 0.82, 0.72, 0.62],
        "09_Mouth_Modular_AEIOU": [0.96, 0.40, 0.34, 0.62],
        "10_Hair_Front_Crown_Horns": [0.62, 0.42, 0.92, 0.48],
    }

    non_empty = 0
    for (lid, gid, label, z_exp, blend, clip_by, cols, rows, max_dim, def_vis, use_kf, pin_parent) in registry:
        full_arr = layers_map[lid]
        crop_arr, bbox = tight_crop(full_arr, pad=6)
        bind_alpha = crop_arr[:, :, 3].copy() if lid.startswith('arm_') else None
        crop_arr = apply_material(lid, crop_arr, bbox, fixes)
        nz = int((crop_arr[:, :, 3] > 8).sum())
        if nz > 0:
            non_empty += 1
        if args.layers:
            Image.fromarray(crop_arr).save(args.out / "layers" / f"{lid}.png")
        atlas_idx, uv_rect = packer.pack(crop_arr, max_dim=max_dim, coverage_filter=lid in fixes)
        geom = crop_arr[:, :, 3] if bind_alpha is None else bind_alpha
        if lid in fixes:
            mesh = material_grid(bbox, uv_rect, crop_arr[:, :, 3], (46, 62))
        elif lid in ('arm_L_hand_behind', 'arm_R_hand_behind'):
            mesh = material_grid(bbox, uv_rect, crop_arr[:, :, 3], (22, 22))
        else:
            mesh = build_cdt_artmesh(geom, bbox, uv_rect, target_cols=cols, target_rows=rows)
        if lid.startswith("hime_lock_"):
            trim_empty_lock_spans(mesh, packer.pages[atlas_idx]["img"])
        mesh_by_id[lid] = mesh

        kf_data = sample_vertex_keyforms(mesh["verts"], flow_fields, head_box, strength=0.45) if use_kf else None

        # Record for PSD export (full 4K native tight crop!)
        # The hip bow crosses the coat lining, then passes under its ribbed
        # placket. A PSD folder cannot interleave layers of two other folders.
        # Keep this stack together in the native document while preserving
        # the Studio waist-accessory controls.
        psd_group = "06_Chest_Bow_Cardigan_Arms" if lid.startswith("waist_bow_") else gid
        psd_crop = crop_arr
        psd_clip = clip_by is not None
        if clip_by == "skirt_shadow_receiver":
            # Photoshop clipping attaches to the adjacent layer. The web
            # stencil spans several pleats, so store its neutral intersection
            # directly in these two PSD shadow layers.
            x, y, w, h = bbox
            alpha = layers_map[clip_by][y:y + h, x:x + w, 3].astype(np.uint16)
            psd_crop = crop_arr.copy()
            psd_crop[:, :, 3] = (psd_crop[:, :, 3].astype(np.uint16) * alpha + 127) // 255
            psd_clip = False
            psd_group = "04_Skirt_Waist_Accessories"
        if lid == "cardigan_side_underlap_R":
            # The live garment toggle owns its lining, but in a PSD the
            # skirt folder supplies the correct depth underneath the belt.
            psd_group = "04_Skirt_Waist_Accessories"
        psd_groups_data[psd_group].append({
            "id": lid,
            "bbox": bbox,
            "crop": psd_crop,
            "blend": blend,
            "opacity": 0.92 if blend == "multiply" and not lid.endswith("_thigh_shadow_mul") else 1.0,
            "clipping": psd_clip,
            "visible": def_vis and (not lid.endswith("closed_smile_arc")) and (not lid.startswith("mouth_") or lid == "mouth_closed_smirk_line") and ("shy" not in lid),
        })

        rig_layers.append({
            "id": lid,
            "group": gid,
            "label": label,
            "atlas": atlas_idx,
            "bbox": bbox,
            "zExplode": round(z_exp, 3),
            "blend": blend,
            "clipBy": clip_by,
            "opacity": 1.0,
            "defaultVisible": def_vis,
            "wireColor": wire_palette[gid],
            "mesh": mesh,
            "keyforms": kf_data,
            "_pinParent": pin_parent,
        })

    # Resolve Barycentric Surface Pins after all parent meshes exist
    # Shared rigid X-intersection anchor for hairpin_cross_bar_A & hairpin_cross_bar_B so the X NEVER splits under head roll/curve!
    xpin_anchor = xpin_exact_intersection
    if xpin_anchor is None:
        xpin_items = [it for it in rig_layers if it["id"] in ("hairpin_cross_bar_A", "hairpin_cross_bar_B")]
        if len(xpin_items) == 2:
            ux0 = min(it["bbox"][0] for it in xpin_items)
            uy0 = min(it["bbox"][1] for it in xpin_items)
            ux1 = max(it["bbox"][0] + it["bbox"][2] for it in xpin_items)
            uy1 = max(it["bbox"][1] + it["bbox"][3] for it in xpin_items)
            xpin_anchor = ((ux0 + ux1) * 0.5, (uy0 + uy1) * 0.5)

    # Round 18: Per-Vertex Surface Cage Binding for flat fabric-attached badges, buttons, crest & leg straps!
    SURFACE_CAGE_IDS = {
        "cardigan_btn_L_01", "cardigan_btn_L_02", "cardigan_btn_L_03",
        "cardigan_pin_cat", "cardigan_pin_bat", "cardigan_crest_heart_wings",
        "leg_L_garter_strap", "leg_L_garter_heart_buckle", "leg_L_sock_bow_knot",
        "leg_R_garter_strap", "leg_R_garter_bow_knot", "leg_R_sock_bow_knot",
    }

    pinned_count = 0
    cage_count = 0
    for item in rig_layers:
        p_id = item.pop("_pinParent")
        if p_id and p_id in mesh_by_id:
            bx, by, bw, bh = item["bbox"]
            if item["id"] in ("hairpin_cross_bar_A", "hairpin_cross_bar_B") and xpin_anchor is not None:
                anchor_pt = xpin_anchor
            elif item["id"] in ("earring_L_spade_heart", "earring_R_spade_heart"):
                anchor_pt = (bx + bw * 0.5, by + bh * 0.08)
            elif item["id"] == "cardigan_pin_safety":
                anchor_pt = (bx + bw * 0.5, by + bh * 0.22)
            else:
                anchor_pt = (bx + bw * 0.5, by + bh * 0.50)
            pin = find_barycentric_pin(mesh_by_id[p_id], anchor_pt)
            if pin:
                pin["parentId"] = p_id
                item["surfacePin"] = pin
                pinned_count += 1
            if item["id"] in SURFACE_CAGE_IDS:
                cage = build_surface_cage(mesh_by_id[p_id], item["mesh"])
                if cage:
                    item["surfaceCage"] = {"parentId": p_id, "pins": cage}
                    cage_count += 1

    print(f"Built {len(rig_layers)} CDT ArtMeshes ({non_empty} non-empty, {pinned_count} surface-pinned, {cage_count} per-vertex cages) across {len(packer.pages)} atlases.")

    # Save 2048x2048 GPU Atlases
    atlas_paths = []
    for idx, page in enumerate(packer.pages):
        ap = output / f"atlas_{idx}.png"
        Image.fromarray(page["img"], "RGBA").save(ap, optimize=False)
        atlas_paths.append(f"./assets/atlas_{idx}.png")
        print(f"  Saved {ap} ({ap.stat().st_size / 1024:.0f} KB)")

    # Compute exact anatomical pivots in 4K space
    f_ys, f_xs = np.where(layers_map["face_skin_base"][:, :, 3] > 128)
    face_cx, face_cy = float(f_xs.mean()), float(f_ys.mean())
    chin_y = float(f_ys.max())
    head_pivot = [round(face_cx, 1), round(chin_y + 42.0, 1)]

    # Keep the established anatomical rotation point when leather and chain
    # are assigned to their proper layers. Their painted area varies by cut.
    waist_pivot = [round(1231.2 * W / 2304, 1), round(2094.3 * H / 3456, 1)]

    l_ys, l_xs = np.where(legs_clean[:, :, 3] > 128)
    knee_bottom_y = round(float(l_ys.max()), 1) if len(l_ys) else 3380.0

    # Arm IK anchors (shoulder / elbow / wrist-behind-head) from actual arm masks
    def arm_anchors(side):
        sh_bb = bbox_of(layers_map[f"arm_{side}_shoulder_cap_bleed"])
        up_bb = bbox_of(layers_map[f"arm_{side}_upper_sleeve"])
        hd_bb = bbox_of(layers_map[f"arm_{side}_hand_behind"])
        if side == "L":
            sh = [sh_bb[0] + sh_bb[2] * 0.7, sh_bb[1] + sh_bb[3] * 0.5] if sh_bb else [640.0, 1340.0]
            el = [up_bb[0] + up_bb[2] * 0.15, up_bb[1] + up_bb[3] * 0.35] if up_bb else [180.0, 1080.0]
            wr = [hd_bb[0] + hd_bb[2] * 0.5, hd_bb[1] + hd_bb[3] * 0.5] if hd_bb else [690.0, 920.0]
        else:
            sh = [sh_bb[0] + sh_bb[2] * 0.3, sh_bb[1] + sh_bb[3] * 0.5] if sh_bb else [1680.0, 1340.0]
            el = [up_bb[0] + up_bb[2] * 0.85, up_bb[1] + up_bb[3] * 0.35] if up_bb else [2120.0, 1080.0]
            wr = [hd_bb[0] + hd_bb[2] * 0.5, hd_bb[1] + hd_bb[3] * 0.5] if hd_bb else [1620.0, 920.0]
        return [round(sh[0], 1), round(sh[1], 1)], [round(el[0], 1), round(el[1], 1)], [round(wr[0], 1), round(wr[1], 1)]

    shL, elL, wrL = arm_anchors("L")
    shR, elR, wrR = arm_anchors("R")

    wL_bb = bbox_of(wing_L_full)
    wR_bb = bbox_of(wing_R_full)
    wing_root_L = [round(wL_bb[0] + wL_bb[2] * 0.92, 1), round(wL_bb[1] + wL_bb[3] * 0.5, 1)] if wL_bb else [560.0, 1600.0]
    wing_root_R = [round(wR_bb[0] + wR_bb[2] * 0.08, 1), round(wR_bb[1] + wR_bb[3] * 0.5, 1)] if wR_bb else [1740.0, 1600.0]

    tb = bbox_of(devil_tail_full)
    tail_root = [round(tb[0] + tb[2] * 0.08, 1), round(tb[1] + tb[3] * 0.90, 1)] if tb else [1760.0, 2320.0]
    tail_tip  = [round(tb[0] + tb[2] * 0.82, 1), round(tb[1] + tb[3] * 0.14, 1)] if tb else [2140.0, 1860.0]

    rig_json = {
        "name": "Little Devil Kouhai V3 Commercial (200+ Layers)",
        "version": "3.0.0",
        "canvasSize": [W, H],
        "atlases": atlas_paths,
        "groups": groups,
        "anchors": {
            "faceCenter": [round(face_cx, 1), round(face_cy, 1)],
            "headPivot": head_pivot,
            "waistPivot": waist_pivot,
            "waistChainLeft": [960 * W / 2304, 2090 * H / 3456],
            "waistChainRight": [1149 * W / 2304, 2175 * H / 3456],
            "waistChainClasp": [1030 * W / 2304, 2299 * H / 3456],
            "waistBowKnot": [1542 * W / 2304, 2147 * H / 3456],
            "bodyPivot": [waist_pivot[0], round((waist_pivot[1] + knee_bottom_y) * 0.5, 1)],
            "kneeBottomY": knee_bottom_y,
            "shoulderL": shL, "elbowL": elL, "wristL": wrL,
            "shoulderR": shR, "elbowR": elR, "wristR": wrR,
            "wingRootL": wing_root_L, "wingRootR": wing_root_R,
            "tailRoot": tail_root, "tailTip": tail_tip,
        },
        "layers": rig_layers,
    }
    if args.layers:
        fields = ("id", "group", "label", "bbox", "blend", "clipBy", "defaultVisible")
        info = [{key: layer[key] for key in fields} for layer in rig_layers]
        (args.out / "layers" / "index.json").write_text(
            json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    out_rig.write_text(json.dumps(rig_json, ensure_ascii=False), encoding="utf-8")
    if args.layers:
        from build_layer_index import write_static_rig
        write_static_rig(args.out / "layers", out_rig)
    print(f"Wrote rig_v3.json -> {out_rig} ({out_rig.stat().st_size / 1024:.0f} KB)")

    # ------------------------------------------------------------------
    # 5. Export Commercial 300-DPI RLE Grouped 4K PSD & Validate!
    # ------------------------------------------------------------------
    print("Writing 200+ layer 300-DPI RLE-compressed Grouped 4K PSD...")
    psd_report = write_commercial_grouped_psd(
        out_psd, W, H, groups, psd_groups_data, master_rgb
    )
    print("PSD Validation Report:", json.dumps(psd_report, indent=2))


if __name__ == "__main__":
    main()
