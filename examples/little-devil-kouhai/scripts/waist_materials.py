"""Material boundaries at the blouse, belt and hip ribbon on the character master."""
import cv2
import numpy as np
from scipy import ndimage


def extract_shirt_buttons(shirt, bbox):
    """Give the three exposed metal hearts their own silhouettes and complete the fabric underneath."""
    sx, sy, width, height = bbox
    radius = round(width * 0.030)
    buttons = []
    for u, v in ((0.674, 0.681), (0.660, 0.821), (0.637, 0.941)):
        cx, cy = sx + round(width * u), sy + round(height * v)
        ys = slice(cy - radius, cy + radius + 1)
        xs = slice(cx - radius, cx + radius + 1)
        cloth = shirt[ys, xs]
        gray = cv2.cvtColor(cloth[:, :, :3], cv2.COLOR_RGB2GRAY)
        ink = cv2.morphologyEx((gray < 158).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        contours, _ = cv2.findContours(ink, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        outlines = [c for c in contours if cv2.pointPolygonTest(c, (radius, radius), False) >= 0]
        if not outlines:
            raise ValueError(f"Heart button outline missing near ({cx}, {cy})")
        silhouette = np.zeros_like(ink)
        cv2.drawContours(silhouette, [max(outlines, key=cv2.contourArea)], -1, 255, -1)
        # Retain the authored antialiasing outside its dark ink. This plate will
        # receive the metal shader, so the surrounding rectangle must be transparent.
        feather = cv2.GaussianBlur(cv2.dilate(silhouette, np.ones((3, 3), np.uint8)), (3, 3), 0.55)
        button = np.zeros_like(shirt)
        button[ys, xs, :3] = cloth[:, :, :3]
        button[ys, xs, 3] = np.minimum(cloth[:, :, 3], feather)
        repair = cv2.dilate(silhouette, np.ones((5, 5), np.uint8))
        filled = cv2.inpaint(cloth[:, :, :3].copy(), repair, 4, cv2.INPAINT_TELEA)
        cloth[:, :, :3][repair > 0] = filled[repair > 0]
        buttons.append(button)
    return buttons


def split_hip_ribbon(raw, lifted, cardigan, waist_alpha):
    """Follow the isolated ribbon's ink and use unoccluded paint under the cardigan."""
    h, w = waist_alpha.shape
    x0, y0 = round(w * .59), round(h * .55)
    tile = raw[y0:, x0:]
    red = tile[:, :, 0].astype(np.int16) - tile[:, :, 1].astype(np.int16)
    seed = (tile[:, :, 3] > 10) & (red > 28)
    labels, count = ndimage.label(ndimage.binary_closing(seed, iterations=3))
    if not count:
        raise ValueError("Missing right hip ribbon in the isolated belt plate")
    areas = np.bincount(labels.ravel())
    areas[0] = 0
    ribbon = ndimage.binary_fill_holes(labels == areas.argmax())
    ribbon = ndimage.binary_dilation(ribbon, iterations=4) & (tile[:, :, 3] > 0)
    # The pink thread on the belt touches the upper left loop. Keep the belt
    # side of that short ink boundary with the leather, including the thread.
    y, x = np.ogrid[y0:h, x0:w]
    seam = np.interp(y[:, 0] / h, [2083/3456, 2104/3456, 2153/3456],
                     [1438/2304, 1437/2304, 1424/2304])[:, None] * w
    ribbon &= (y > h * (2165/3456)) | (x >= seam)
    mask = np.zeros((h, w), dtype=bool)
    mask[y0:, x0:] = ribbon
    result = np.zeros_like(raw)
    target = result[y0:, x0:]
    cover = ndimage.binary_dilation(cardigan[y0:, x0:, 3] > 20, iterations=4)
    # Keep photographed master pixels on exposed silk. The same coordinates
    # on the flattened master contain knit where the cardigan covers the loop.
    target[:, :, :3] = np.where(cover[:, :, None], tile[:, :, :3], lifted[y0:, x0:, :3])
    target[:, :, 3] = np.where(ribbon, tile[:, :, 3], 0)
    target[~ribbon] = 0
    return mask, result


def extract_front_hip_streamer(ribbon):
    """Separate the falling right streamer along its inked overlap with the short loop."""
    h, w = ribbon.shape[:2]
    # The shared seam goes from the knot to the short loop's lower corner.
    # The rest of the path runs through transparent air so both pointed ends
    # and the outer ink of the original strand keep their native alpha.
    contour = np.array([
        (1556, 2154), (1560, 2153), (1568, 2154), (1575, 2156), (1581, 2157),
        (1588, 2161), (1594, 2165), (1600, 2170), (1607, 2175), (1619, 2181),
        (1745, 2235), (1745, 2400), (1578, 2410), (1565, 2260), (1548, 2180),
        (1552, 2161),
    ])
    contour = np.rint(contour * [w / 2304, h / 3456]).astype(np.int32)
    x0, y0 = contour.min(axis=0) - 1
    x1, y1 = contour.max(axis=0) + 2
    roi = np.s_[y0:y1, x0:x1]
    matte = np.zeros((y1 - y0, x1 - x0), np.uint8)
    cv2.fillPoly(matte, [contour - np.array([x0, y0], np.int32)], 255, lineType=cv2.LINE_AA)
    below = ribbon.copy()
    below[roi][matte == 255] = 0
    front = np.zeros_like(ribbon)
    tile = front[roi]
    tile[:] = ribbon[roi]
    tile[:, :, 3] = np.rint(tile[:, :, 3] * (matte / 255.0)).astype(np.uint8)
    tile[tile[:, :, 3] == 0] = 0
    return below, front


def complete_waist_underlap(lining, clean_skirt, foreground):
    """Unfold a continuous inner panel across both hips using the clean waistband and pleats."""
    h, w = lining.shape[:2]
    # Trace the hidden garment inside the original cardigan silhouette. The
    # top rises on the flanks. The right edge continues behind the hanging bow.
    contour = np.array([
        (.350, .522), (.384, .514), (.420, .532), (.465, .554), (.510, .563),
        (.558, .564), (.603, .557), (.649, .538), (.667, .521), (.671, .521),
        (.673, .568), (.674, .601), (.687, .628), (.695, .650), (.703, .664),
        (.678, .688), (.602, .707), (.473, .684), (.355, .654), (.341, .590),
    ])
    contour = np.rint(contour * [w, h]).astype(np.int32)
    x0, y0 = contour.min(axis=0) - 2
    x1, y1 = contour.max(axis=0) + 3
    xs, ys = slice(x0, x1), slice(y0, y1)
    shape = (y1 - y0, x1 - x0)
    matte = np.zeros(shape, np.uint8)
    cv2.fillPoly(matte, [contour - [x0, y0]], 255, lineType=cv2.LINE_AA)
    inside = ndimage.binary_fill_holes(ndimage.binary_closing(foreground[ys, xs], iterations=3))
    matte[~inside] = 0

    yy, xx = np.mgrid[y0:y1, x0:x1]
    # Sample all of the extension inside the accessory-free skirt. Mapping a
    # span of real cloth preserves its pleat shading across a wide reveal;
    # repeating a single boundary pixel leaves vertical stripes at peak twist.
    sx = w * .552 + (xx - w * .552) * .43
    columns = np.rint(sx[0]).astype(int)
    tops = np.argmax(clean_skirt[:, columns, 3] > 180, axis=0)
    top_edge = np.interp(xx[0], contour[:10, 0], contour[:10, 1])
    sy = tops[None, :] + 10 + np.maximum(0, yy - top_edge) * .76
    swatch = cv2.remap(clean_skirt, sx.astype(np.float32), sy.astype(np.float32), cv2.INTER_LINEAR)
    below = (matte / 255.0) * (swatch[:, :, 3] / 255.0)
    target = lining[ys, xs]
    above = target[:, :, 3] / 255.0
    under = below * (1.0 - above)
    alpha = above + under
    # Keep source coverage and line art on top, including antialiased borders.
    weighted = target[:, :, :3] * above[:, :, None] + swatch[:, :, :3] * under[:, :, None]
    target[:, :, :3] = np.rint(weighted / np.maximum(alpha[:, :, None], 1e-8)).astype(np.uint8)
    target[:, :, 3] = np.rint(alpha * 255).astype(np.uint8)


def recover_cardigan_at_ribbon(cardigan, raw_cardigan, knit_front, ribbon, front_streamer, master):
    """Clean the sleeve-side lining and isolate the ribbed placket crossing the short silk loop."""
    h, w = cardigan.shape[:2]
    rows, cols = np.where(ribbon[:, :, 3] > 12)
    strip = np.zeros_like(cardigan)
    if not len(rows) or knit_front is None:
        return strip
    y0, y1, x0, x1 = rows.min(), rows.max() + 1, cols.min(), cols.max() + 1
    pad = round((x1 - x0) * 0.19)
    ys = slice(max(0, y0 - pad), min(h, y1 + pad))
    xs = slice(max(0, x0 - pad), min(w, x1 + pad))
    dyed = ribbon[ys, xs, 3]
    restore = cv2.GaussianBlur(cv2.dilate(dyed, np.ones((15, 15), np.uint8)), (0, 0), 2.5)
    mix = restore[:, :, None].astype(np.float32) / 255.0
    cloth = cardigan[ys, xs]
    clean = raw_cardigan[ys, xs]
    cloth[:] = np.rint(cloth * (1 - mix) + clean * mix).astype(np.uint8)

    # The cardigan's actual knit edge occludes the short loop. The long
    # streamer is a separate foreground drawable; behind it use clean knit.
    coverage = np.minimum(knit_front[ys, xs, 3], cloth[:, :, 3])
    color = cloth[:, :, :3].copy()
    covered = (coverage > 200) & (dyed > 8) & (front_streamer[ys, xs, 3] < 8)
    color[covered] = master[ys, xs][covered]
    strip[ys, xs, :3] = color
    strip[ys, xs, 3] = coverage
    strip[ys, xs][coverage == 0] = 0
    return strip


def separate_waist_chain(plate_alpha):
    """Follow the underside of the leather at the two metal ring attachments."""
    h, w = plate_alpha.shape
    # Across the free span this path passes through transparent air below the
    # belt loop. Only its two short sections at the fasteners touch the ink.
    edge = np.array([(940, 2072), (950, 2080), (958, 2086), (972, 2100),
                     (982, 2111), (1016, 2140), (1040, 2185), (1080, 2190),
                     (1125, 2175), (1141, 2173), (1157, 2176), (1163, 2179)])
    x0, x1 = np.rint(edge[[0, -1], 0] * w / 2304).astype(int)
    xs = np.arange(x0, x1 + 1)
    cut = np.interp(xs, edge[:, 0] * w / 2304, edge[:, 1] * h / 3456)
    result = np.zeros_like(plate_alpha, dtype=bool)
    y0, y1 = round(h * 2065 / 3456), round(h * 2385 / 3456)
    area = np.s_[y0:y1, x0:x1 + 1]
    result[area] = (np.arange(y0, y1)[:, None] >= cut) & plate_alpha[area]
    return result


def make_cardigan_side_underlap(raw_cardigan):
    """Continue the inner face of the right cardigan into the hidden side seam of the shirt."""
    h, w = raw_cardigan.shape[:2]
    y0, y1 = round(h * 1680 / 3456), round(h * 2055 / 3456)
    x0, x1 = round(w * 1440 / 2304), round(w * 1690 / 2304)
    edge_begin = round(w * 1490 / 2304)
    rows = np.arange(y0, y1)
    # The first opaque pixel of the authored right flap follows the inner
    # opening. Sample its unadorned reverse side farther down the same flap.
    mask = raw_cardigan[:, edge_begin:x1, 3] > 160
    edge = edge_begin + np.argmax(mask, axis=1)
    source_y = np.rint((1945 * h / 3456) + (rows - 1880 * h / 3456) * .38).astype(int)
    dx = edge[rows, None] - np.arange(x0, x1)[None, :]
    sample_x = edge[source_y, None] + w * 10 / 2304 + np.maximum(0, dx) * .31
    sample_y = np.broadcast_to(source_y[:, None], sample_x.shape)
    cloth = cv2.remap(raw_cardigan, sample_x.astype(np.float32), sample_y.astype(np.float32),
                      cv2.INTER_LINEAR)
    # Extend only inward. Both ends tuck away beneath the original front
    # flap. The deep edge of the fold remains behind the white blouse.
    release = np.clip(np.minimum(rows - y0, y1 - 1 - rows) / (43 * h / 3456), 0, 1)
    depth = (65 * w / 2304) * release[:, None]
    opacity = np.clip(np.minimum(dx + 10 * w / 2304, depth - dx), 0, 1)
    opacity *= mask[rows, :].any(axis=1)[:, None]
    cloth[:, :, 3] = np.rint(opacity * cloth[:, :, 3]).astype(np.uint8)
    cloth[cloth[:, :, 3] == 0] = 0
    result = np.zeros_like(raw_cardigan)
    result[y0:y1, x0:x1] = cloth
    return result
