"""Reconstruct the two ear-level hair overlaps in the native master coordinates."""

import cv2
import numpy as np


# Each window includes both edges of the photographed defect and a soft
# transition to the established texture. The position is part of this rig.
WINDOW = {"L": (565, 780, 985, 1255), "R": (1330, 758, 1765, 1235)}


def ear_tile(layer, side):
    x0, y0, x1, y1 = WINDOW[side]
    return layer[y0:y1, x0:x1]


def _mix(base, replacement, weight):
    a = base[..., 3:4].astype(np.float32) * (1 - weight[..., None])
    b = replacement[..., 3:4].astype(np.float32) * weight[..., None]
    total = a + b
    base[..., :3] = np.rint((base[..., :3] * a + replacement[..., :3] * b) /
                            np.maximum(total, 1e-6)).clip(0, 255).astype(np.uint8)
    base[..., 3] = np.rint(total[..., 0]).clip(0, 255).astype(np.uint8)


def finish_left_earlobe(layer, clean_ear):
    if clean_ear is None:
        return
    # The original piercing sits above the bottom of the full painted lobe.
    # Recover its covered lower arc without moving the ring or outer cartilage.
    x0, y0, x1, y1 = 832, 1026, 977, 1110
    y, x = np.mgrid[y0:y1, x0:x1]
    across = np.clip((x - 838) / 18.0, 0, 1)
    down = np.clip((y - 1036) / 23.0, 0, 1)
    weight = ((across * across * (3 - 2 * across)) *
              (down * down * (3 - 2 * down))).astype(np.float32)
    _mix(layer[y0:y1, x0:x1], clean_ear[y0:y1, x0:x1], weight)


def clear_collar_hair_openings(collar, master):
    # White background between two locks was lifted onto the right collar.
    # Bridge its sloping ink edge between intact columns on either side.
    for left, right in ((1529, 1545), (1563, 1578)):
        patch = collar[1059:1120, left:right + 1]
        anchors = [np.flatnonzero(patch[:, i, 3] > 18) for i in (0, -1)]
        if any(len(hits) == 0 for hits in anchors):
            continue
        a, b = (float(hits[0]) for hits in anchors)
        t = np.linspace(0, 1, patch.shape[1], dtype=np.float32)[None, :]
        edge = a * (1 - t) + b * t
        normal = np.arange(patch.shape[0], dtype=np.float32)[:, None] - edge
        left_ink = cv2.remap(patch[:, :1], np.zeros_like(normal), normal + a,
                             cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        right_ink = cv2.remap(patch[:, -1:], np.zeros_like(normal), normal + b,
                              cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        _mix(left_ink, right_ink, np.broadcast_to(t, normal.shape))
        _mix(patch, left_ink, np.clip((6 - normal) / 3, 0, 1))

    # A separate patch of the master background was baked onto the collar
    # beside its right tip. The gap has dark ink on both sides in the master.
    gap = np.s_[1040:1102, 1642:1676]
    bright = (master[gap].min(axis=2) > 202).astype(np.uint8)
    _, labels = cv2.connectedComponents(bright)
    background = labels[1080 - 1040, 1660 - 1642]
    if background:
        opening = (labels == background).astype(np.uint8)
        edge = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        collar[gap][cv2.dilate(opening, edge) > 0] = 0


def complete_left_hair_under_collar(core, clean_hair, collar, sleeves=None, foreground=None):
    # Round 32: 1:1 un-stretched strand shift strictly BELOW left wrist/cuff (y0=1035, inside foreground!)
    # Seals 02_head_TR / S08_4 / 09_max_yawL top-left collar holes with ZERO dark halo floating above raised wrist!
    x0, y0, x1, y1 = 460, 1035, 960, 1365
    y, x = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    donor_x = np.clip(x - 76.0, 0, clean_hair.shape[1] - 1)
    donor = cv2.remap(clean_hair, donor_x, y, cv2.INTER_LINEAR)
    # Fallback dark-plum hair-strand shift from farther right when donor_x exits clean_hair on far left
    donor2_x = np.clip(x + 112.0, 0, clean_hair.shape[1] - 1)
    donor2 = cv2.remap(clean_hair, donor2_x, y, cv2.INTER_LINEAR)
    da1 = donor[..., 3:4].astype(np.float32) / 255.0
    da2 = donor2[..., 3:4].astype(np.float32) / 255.0 * (1.0 - da1)
    dtot = da1 + da2
    merged_donor = np.zeros_like(donor)
    merged_donor[..., :3] = np.rint((donor[..., :3] * da1 + donor2[..., :3] * da2)
                                    / np.maximum(dtot, 1e-6)).clip(0, 255).astype(np.uint8)
    merged_donor[..., 3] = np.rint(dtot[..., 0] * 255.0).clip(0, 255).astype(np.uint8)
    edge = np.minimum(np.minimum(x - x0, x1 - 1 - x), np.minimum(y - y0, y1 - 1 - y))
    occ_a = collar[y0:y1, x0:x1, 3].astype(np.float32) / 255.0
    if sleeves is not None:
        occ_a = np.maximum(occ_a, sleeves[y0:y1, x0:x1, 3].astype(np.float32) / 255.0)
    occ_dil = cv2.dilate(occ_a, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (33, 33)))
    support = occ_dil * np.clip(edge / 36.0, 0, 1)
    if foreground is not None:
        support *= foreground[y0:y1, x0:x1].astype(np.float32)
    dst = core[y0:y1, x0:x1]
    top_alpha = dst[..., 3:4].astype(np.float32) / 255.0
    under_alpha = merged_donor[..., 3:4].astype(np.float32) / 255.0 * support[..., None] * (1.0 - top_alpha)
    total = top_alpha + under_alpha
    dst[..., :3] = np.rint((dst[..., :3] * top_alpha + merged_donor[..., :3] * under_alpha)
                           / np.maximum(total, 1e-6)).astype(np.uint8)
    dst[..., 3] = np.rint(total[..., 0] * 255.0).clip(0, 255).astype(np.uint8)


def restore_right_braid_overlap(crown, front):
    # The crown's general bottom fade crosses this opaque braid in front of
    # the wrist. Preserve the painted lock's own alpha at the overlap.
    x0, y0, x1, y1 = 1590, 855, 1672, 949
    y, x = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    edge = np.minimum(np.minimum((x - x0) / 12, (x1 - 1 - x) / 8),
                      np.minimum((y - y0) / 20, (y1 - 1 - y) / 22))
    dst = crown[y0:y1, x0:x1]
    strand = front[y0:y1, x0:x1]
    alpha = np.rint(strand[..., 3] * np.clip(edge, 0, 1)).astype(np.uint8)
    revealed = alpha > dst[..., 3]
    dst[revealed, :3] = strand[revealed, :3]
    dst[..., 3] = np.maximum(dst[..., 3], alpha)


def restore_ear_tile(layer, replacement, side):
    tile = ear_tile(layer, side)
    h, w = tile.shape[:2]
    y, x = np.ogrid[:h, :w]
    edge = np.minimum(np.minimum(x, w - 1 - x), np.minimum(y, h - 1 - y))
    weight = np.clip(edge / 54.0, 0, 1).astype(np.float32)
    _mix(tile, replacement, weight * weight * (3 - 2 * weight))


def complete_rear_hair(layer, clean_plate, master, exposed, foreground):
    for side, (x0, y0, x1, y1) in WINDOW.items():
        y, x = np.mgrid[y0:y1, x0:x1].astype(np.float32)
        # Round 26: Pure 1:1 un-stretched hair-strand translation (ZERO 3x/6.25x horizontal stretch smear behind left/right ear on Yaw ±42°!)
        # Preserve native clean_plate wherever opaque; shift adjacent crisp 1:1 strands only into hidden interior behind ear/head.
        shift_px = 96.0 if side == "L" else -96.0
        donor_x = np.clip(x - shift_px, 0, clean_plate.shape[1] - 1)
        native_cp = clean_plate[y0:y1, x0:x1].copy()
        shifted = cv2.remap(clean_plate, donor_x, y, cv2.INTER_LINEAR)
        # Keep native clean_plate 100% crisp where it already exists; fill only empty interior with un-stretched shifted strands
        na = native_cp[..., 3:4].astype(np.float32) / 255.0
        sa = shifted[..., 3:4].astype(np.float32) / 255.0 * (1.0 - na)
        tot = na + sa
        material = np.zeros_like(native_cp)
        material[..., :3] = np.rint((native_cp[..., :3] * na + shifted[..., :3] * sa) /
                                    np.maximum(tot, 1e-6)).clip(0, 255).astype(np.uint8)
        material[..., 3] = np.rint(255.0 * tot[..., 0]).clip(0, 255).astype(np.uint8)
        # Smooth deep dark-plum underpaint strictly behind covered helix (1:1 crisp, zero blurry horizontal streak!)
        cx, cy = (826, 1004) if side == "L" else (1514, 1015)
        radius = np.square((x - cx) / 115.0) + np.square((y - cy) / 150.0)
        support = np.clip((1.0 - radius) * 2.5, 0.0, 1.0)
        support *= ear_tile(foreground, side) & ~ear_tile(exposed, side)
        under_a = support[..., None] * (1.0 - tot)
        total = tot + under_a
        plum = np.array([46.0, 24.0, 42.0], dtype=np.float32)
        material[..., :3] = np.rint((material[..., :3] * tot + plum * under_a) /
                                    np.maximum(total, 1e-6)).clip(0, 255).astype(np.uint8)
        material[..., 3] = np.rint(255.0 * total[..., 0]).clip(0, 255).astype(np.uint8)
        rgb = ear_tile(master, side)
        r, g, b = rgb.astype(np.int16).transpose(2, 0, 1)
        # Lift only revealed plum/crimson strands. White collar, silver
        # earrings, hands and dark knit must not be stamped into the hair.
        is_hair = (r - g > 9) & (b - g > 4) & (g < 77) & (r < 178)
        reliable = ear_tile(exposed, side) & is_hair
        weight = cv2.GaussianBlur(reliable.astype(np.float32), (0, 0), 1.4)
        native = np.empty_like(material)
        native[..., :3] = rgb
        native[..., 3] = 255
        _mix(material, native, weight * reliable)
        # Original white openings between individual locks remain clear.
        outside = ~ear_tile(foreground, side)
        material[outside] = 0
        restore_ear_tile(layer, material, side)
