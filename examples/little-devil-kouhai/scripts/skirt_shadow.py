"""Separate the painted lace impression from the clean thigh plate."""

import cv2
import numpy as np


def lift_exclusion(skirt, garters):
    # Original cel shadows extend well beyond the alpha edge of each accessory.
    # Grow their footprint before lifting native RGB onto the clean skin.
    def footprint(layer, width):
        alpha = (layer[:, :, 3] > 20).astype(np.uint8)
        return cv2.dilate(alpha, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (width, width)))

    return (footprint(skirt, 171) | footprint(garters, 75)).astype(bool)


def painted_skirt_shadow(master, legs, skirt, garters):
    """Native skin-to-paint transmission with projected lace behind occluded pixels."""
    result = np.zeros_like(legs)
    # Fitting the multiply tint against the clean receiver preserves its volume
    # gradient when the shadow moves to the other side of a thigh highlight.
    x, y, w, h = cv2.boundingRect(skirt[:, :, 3])
    height, width = legs.shape[:2]
    region = np.s_[max(0, y - 10):min(height, y + h + 96),
                   max(0, x - 96):min(width, x + w + 96)]
    skirt_alpha = skirt[region][:, :, 3]
    leg = legs[region]
    ref = master[region].astype(np.float32)
    clean = leg[:, :, :3].astype(np.float32)
    alpha = skirt_alpha.astype(np.float32) / 255
    projected = cv2.warpAffine(alpha, np.float32([[1, 0, 0], [0, 1, 20]]),
                               (alpha.shape[1], alpha.shape[0]))
    contact = cv2.GaussianBlur(projected, (0, 0), 3.0)
    occlusion = contact[:, :, None] * np.array([0.035, 0.19, 0.15], dtype=np.float32)

    # Only sample visible, opaque skin just below the actual hem. Dark opaque
    # linework belongs to the skirt, socks or garters and cannot cast a decal.
    distance = cv2.distanceTransform(np.uint8(skirt_alpha <= 20), cv2.DIST_L2, 5)
    pale_highlight = (ref[:, :, 0] >= 245) & (ref[:, :, 1] >= 224) & (ref[:, :, 2] >= 214)
    ref_is_skin = ((ref[:, :, 0] > 143) & (ref[:, :, 1] > 68)
                   & ((ref[:, :, 0] > ref[:, :, 2] + 4) | pale_highlight))
    clean_is_skin = (clean[:, :, 0] > 144) & (clean[:, :, 1] > 82)
    sample = (ref_is_skin & clean_is_skin & (leg[:, :, 3] > 245)
              & (skirt_alpha < 26) & (garters[region][:, :, 3] < 12))
    # At the thigh silhouette the native color includes its own contour and
    # rim light. Those stay with the leg. Only the projected lace footprint
    # supplies the cast there; blend back to native paint inside the skin.
    solid_skin = (clean_is_skin & (clean[:, :, 0] > clean[:, :, 2] + 4)
                  & (leg[:, :, 3] > 230))
    inner_dist = cv2.distanceTransform(solid_skin.astype(np.uint8), cv2.DIST_L2, 5)
    edge_weight = np.clip((inner_dist - 7) / 15, 0, 1)
    edge_weight *= edge_weight * (3 - 2 * edge_weight)
    coverage = np.clip((84 - distance) / 12, 0, 1) * sample * edge_weight
    native = np.clip(1 - ref / np.maximum(clean, 1), 0,
                     np.array([0.26, 0.48, 0.40], dtype=np.float32))
    # Skin hatching is one or two pixels wide on the master. Its edges differ
    # slightly on the lower-resolution clean plate and cannot travel with lace.
    smooth = cv2.medianBlur(np.rint(native * 255).astype(np.uint8), 7).astype(np.float32) / 255
    isolated = (smooth[:, :, 1] < 0.035) & (native[:, :, 1] > smooth[:, :, 1] + 0.018)
    native[isolated] = smooth[isolated]
    occlusion += coverage[:, :, None] * (native - occlusion)
    # Use variable alpha, so even near-white transmission fades to transparent
    # without leaving an opaque rectangle in the exported PSD.
    peak = np.max(occlusion, axis=2)
    rgba = result[region]
    rgba[:, :, :3] = np.rint(255 * np.clip(1 - occlusion / np.maximum(
        peak[:, :, None], 1e-6), 0, 1)).astype(np.uint8)
    rgba[:, :, 3] = np.rint(255 * peak).astype(np.uint8)
    return result


def shadow_for_receiver(shadow, receiver, margin):
    # Keep enough off-skin texels to cover relative caster/receiver motion.
    band = cv2.distanceTransform(np.uint8(receiver[:, :, 3] <= 16), cv2.DIST_L2, 5) <= margin
    result = np.zeros_like(shadow)
    result[band] = shadow[band]
    return result


def garter_components(garters):
    """Identify the two upper garters and the two stocking bands by their silhouettes."""
    _, labels, stats, centers = cv2.connectedComponentsWithStats(np.uint8(garters[:, :, 3] > 0))
    largest = np.argsort(stats[1:, cv2.CC_STAT_AREA])[-4:] + 1
    if len(largest) != 4:
        raise ValueError("Expected four distinct upper garter and stocking bands")
    ordered = sorted(largest, key=lambda i: centers[i, 0])
    owners = np.zeros(len(stats), np.uint8)
    for side_index, pair in enumerate((ordered[:2], ordered[2:])):
        upper, lower = sorted(pair, key=lambda i: stats[i, cv2.CC_STAT_TOP])
        owners[upper], owners[lower] = 1 + side_index * 2, 2 + side_index * 2
    for i in range(1, len(stats)):
        if not owners[i]:
            adjacent = min(largest, key=lambda j: np.linalg.norm(centers[i] - centers[j]))
            owners[i] = owners[adjacent]
    return owners[labels]


def split_garter(garter, upper, side, master):
    """Split the native upper band at the actual jewel/ribbon outlines."""
    x, y, w, h = cv2.boundingRect(np.uint8(upper))
    r = np.s_[y:y+h, x:x+w]
    img = garter[r]
    alpha = upper[r]
    yy, xx = np.mgrid[y:y+h, x:x+w]
    def polygon(points):
        zone = np.zeros((h, w), np.uint8)
        cv2.fillPoly(zone, [np.asarray(points, np.int32) - [x, y]], 1)
        return zone.astype(bool)
    if side == "R":
        # The left strap edge touches the rolled ribbon loop. Its continuation
        # re-emerges to the right of the other loop at x1782.
        left = np.interp(yy, [2640, 2680, 2690, 2704, 2715, 2730, 2950],
                         [1576, 1576, 1579, 1586, 1590, 1582, 1582])
        right = np.interp(yy, [2640, 2670, 2682, 2691, 2705, 2710, 2950],
                          [1780, 1777, 1780, 1781, 1805, 1840, 1840])
        bow = alpha & (xx >= left) & (xx <= right)
        knot = bow & polygon([(1662,2666),(1669,2660),(1677,2661),(1692,2658),(1698,2663),
                              (1700,2670),(1700,2684),(1695,2689),(1685,2690),(1671,2694),(1668,2680)])
        loop_left = bow & ~knot & (xx < 1687) & (yy <= np.interp(
            xx, [1575,1592,1598,1610,1630,1650,1668,1687], [2712,2726,2729,2726,2720,2710,2697,2685]))
        loop_right = bow & ~knot & (xx >= 1687) & (yy <= np.interp(
            xx, [1687,1699,1710,1742,1768,1784], [2685,2684,2688,2694,2697,2695]))
        masks = {"strap": alpha & ~bow, "tails": bow & ~(knot | loop_left | loop_right),
                 "bow_L": loop_left, "bow_R": loop_right, "bow_knot": knot}
        anchors = [(1570,2696,2721),(1610,2678,2700),(1660,2665,2687),
                   (1710,2660,2681),(1750,2662,2682),(1787,2674,2693)]
    else:
        bat = alpha & polygon([(961,2742),(975,2742),(979,2753),(1032,2752),
                               (1033,2820),(923,2820),(922,2770),(951,2761),(961,2751)])
        outer = polygon([(888,2701),(892,2688),(902,2678),(915,2673),(930,2673),
                         (941,2677),(953,2663),(966,2657),(981,2656),(991,2662),
                         (999,2675),(1002,2691),(997,2711),(984,2733),(974,2750),
                         (965,2752),(944,2747),(921,2741),(902,2732),(890,2719)])
        hollow = polygon([(903,2703),(907,2694),(918,2688),(930,2688),(943,2694),
                          (950,2679),(963,2670),(974,2669),(984,2676),(988,2689),
                          (984,2704),(974,2722),(967,2734),(949,2734),(925,2728),(910,2721),(904,2714)])
        # Include its actual antialiased outline. The empty part of the heart
        # is leather, and the little hanging jump rings belong to the charm.
        outer = cv2.dilate(outer.astype(np.uint8), np.ones((7, 7), np.uint8)).astype(bool)
        hollow = cv2.erode(hollow.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
        heart = alpha & outer & ~hollow & ~bat
        masks = {"strap": alpha & ~(heart | bat), "heart_buckle": heart, "bat_charm": bat}
        anchors = [(884,2708,2770),(912,2692,2753),(940,2680,2739),
                   (968,2671,2728),(992,2666,2722),(1012,2662,2716)]
    # Continue the leather/ribbon behind the hardware using cross-sections
    # sampled just outside it. Mask this underpaint by its covered material.
    xs, tops, bottoms = np.array(anchors).T
    top = np.interp(xx, xs, tops); bottom = np.interp(xx, xs, bottoms)
    t = np.clip((yy - top) / np.maximum(1, bottom - top), 0, 1)
    hidden = alpha & ~masks["strap"] & (xx >= xs[0]) & (xx <= xs[-1]) & (yy >= top) & (yy <= bottom)
    left_rgb = garter[np.rint(tops[0] + t * (bottoms[0] - tops[0])).astype(int), xs[0], :3]
    right_rgb = garter[np.rint(tops[-1] + t * (bottoms[-1] - tops[-1])).astype(int), xs[-1], :3]
    blend = np.clip((xx - xs[0]) / (xs[-1] - xs[0]), 0, 1)[:, :, None]
    fill_rgb = np.rint(left_rgb * (1 - blend) + right_rgb * blend).astype(np.uint8)
    for name, mask in masks.items():
        layer = np.zeros_like(garter)
        patch = layer[r]
        patch[mask] = img[mask]
        if name == "strap":
            patch[hidden, :3] = fill_rgb[hidden]
            patch[hidden, 3] = img[hidden, 3]
            if side == "L":
                # The heart reflects into the leather visible through its
                # opening. Reconstruct that entire short cross-section too,
                # so hiding the buckle cannot leave a heart-shaped reflection.
                replace = (xx >= xs[0]) & (xx <= xs[-1])
                mix = np.clip(np.minimum(xx - xs[0], xs[-1] - xx) / 7, 0, 1)
                band_alpha = np.clip(np.minimum(yy - top + 1, bottom - yy + 1), 0, 1) * 255
                weight = mix[replace, None]
                patch[replace, :3] = np.rint(patch[replace, :3] * (1 - weight) + fill_rgb[replace] * weight)
                patch[replace, 3] = np.rint(patch[replace, 3] * (1 - mix[replace]) + band_alpha[replace] * mix[replace])
        yield "leg_" + side + "_garter_" + name, layer
    if side == "L":
        # The rivet and leather relief are seen through the aperture. Preserve
        # their native pixels on a plate which requires both belt and buckle.
        inset = np.zeros_like(garter)
        visible_leather = hollow & alpha
        inset[r][visible_leather, :3] = master[r][visible_leather]
        inset[r][visible_leather, 3] = img[visible_leather, 3]
        yield "leg_L_garter_buckle_inset", inset


def garter_contact_layers(parts, master, legs, garters, skirt):
    """Recover the painted contact fringe and assign each texel to its nearest visible part."""
    total = np.maximum.reduce([p[:, :, 3] for p in parts.values()])
    x, y, w, h = cv2.boundingRect(total)
    region = np.s_[max(0, y-25):min(y+h+25, legs.shape[0]), max(0, x-25):min(x+w+25, legs.shape[1])]
    id_map = np.zeros(total[region].shape, np.uint8)
    # Topmost visible color owns overlapping source pixels.
    for index, part in enumerate(parts.values(), start=1):
        id_map[part[region][:, :, 3] > 35] = index
    nearest_dist = np.full(id_map.shape, 1000, np.float32)
    owner = np.zeros_like(id_map)
    for index in range(1, len(parts) + 1):
        dist = cv2.distanceTransform(np.uint8(id_map != index), cv2.DIST_L2, 5)
        nearer = dist < nearest_dist
        owner[nearer] = index
        nearest_dist[nearer] = dist[nearer]
    target = master[region].astype(np.float32)
    skin = legs[region].astype(np.float32)
    visible_skin = ((skin[:, :, 3] > 225) & (skin[:, :, 0] > 150)
                    & (target[:, :, 0] > 152) & (target[:, :, 1] > 70)
                    & (target[:, :, 0] > target[:, :, 2] + 3)
                    & (skirt[region][:, :, 3] < 20) & (garters[region][:, :, 3] < 48))
    weight = np.clip((23 - nearest_dist) / 10, 0, 1) * visible_skin
    transmitted = np.clip(1 - target / np.maximum(skin[:, :, :3], 1), 0, [0.24, 0.47, 0.37])
    transmitted *= weight[:, :, None]
    density = np.max(transmitted, axis=2)
    rgba = np.empty((*density.shape, 4), np.uint8)
    rgba[:, :, :3] = np.rint(255 * np.clip(1 - transmitted / np.maximum(density[:, :, None], 1e-6), 0, 1))
    rgba[:, :, 3] = np.rint(255 * density)
    for index, part_id in enumerate(parts, start=1):
        shadow = np.zeros_like(legs)
        use = (owner == index) & (rgba[:, :, 3] > 0)
        shadow[region][use] = rgba[use]
        yield part_id + "_shadow_mul", shadow
