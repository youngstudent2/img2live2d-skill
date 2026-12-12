"""Recover the native tail's outline and retain the complete shaft under its ribbon."""
import cv2
import numpy as np
from scipy import ndimage


# Bounds and ink junctions are in the 2304 x 3456 character master.
TAIL_BOX = (1618, 1720, 2245, 2410)
BOW_TOP = [(2010,1935),(2042,1934),(2055,1932),(2076,1931),(2091,1932),
           (2108,1935),(2118,1931),(2130,1929),(2136,1930),(2139,1933),
           (2156,1925),(2176,1919),(2240,1915)]


def complete_hidden_curl(hair, original_hair):
    """Align the complete painted terminal to the broad lock disappearing under the cardigan."""
    y,x = np.mgrid[2376:2465,1658:1810]
    # At x1790 the exposed lock and this original terminal both measure 44px.
    sx = x+220
    sy = y+np.rint(np.interp(x,[1658,1768,1790,1809],[27,27,22,22])).astype(int)
    donor = original_hair[sy,sx].copy()
    upper = np.interp(sx,[1885,1897,1908,1915,1928,1937,1955,2030],
                      [2418,2414,2405,2400,2400,2423,2423,2385])
    lower = np.interp(sx,[1885,1898,1911,1956,2030],[2444,2448,2455,2473,2479])
    donor[(sy<upper)|(sy>lower)] = 0
    old = hair[2376:2465,1658:1810]
    # Only replace the interrupted broad lock. The fine flyaway below it has
    # its own root and stays in the original layer.
    top_cut = np.interp(x,[1766,1773,1790,1810],[2409,2409,2402,2389])
    bottom_cut = np.interp(x,[1766,1773,1790,1810],[2455,2455,2450,2442])
    original_lock = (x>=1767) & (y>=top_cut) & (y<=bottom_cut)
    use = np.where(original_lock | (old[:,:,3]<16), np.clip((1810-x)/18,0,1),0)
    a0 = old[:,:,3].astype(float)/255
    a1 = donor[:,:,3].astype(float)/255
    a = a0*(1-use) + a1*use
    rgb = (old[:,:,:3]*((1-use)*a0)[:,:,None] + donor[:,:,:3]*(use*a1)[:,:,None])
    old[:,:,:3] = np.rint(rgb/np.maximum(a[:,:,None],1e-6)).clip(0,255).astype(np.uint8)
    old[:,:,3] = np.rint(255*a).astype(np.uint8)


def _largest(mask):
    ids, count = ndimage.label(mask)
    if not count:
        raise ValueError("Empty aligned devil-tail plate")
    return ids == (1 + np.bincount(ids.ravel())[1:].argmax())


def restore_covered_root(root_strip, bare_reference):
    """Carry the actual rounded tail end back under the hip without moving the rig anchor."""
    # The hidden source ends near x1465. A backward torso twist can expose the
    # old export boundary at x1618; the original plate covers that opening.
    roi = np.s_[2190:2350, 1440:1658]
    source = bare_reference[roi]
    target = root_strip[roi]
    core = _largest(source[:, :, 3] >= 128)
    edge = cv2.medianBlur(source[:, :, 3], 3)
    opacity = np.where(ndimage.binary_dilation(core, iterations=3), edge, 0)
    opacity[ndimage.binary_erosion(core, iterations=2)] = 255

    # Rejoin only once both materials already have an opaque shaft (x1642).
    mix = np.clip((1658 - np.arange(1440, 1658)) / 16, 0, 1)[None, :]
    src_weight = opacity * mix
    dst_weight = target[:, :, 3] * (1 - mix)
    alpha = src_weight + dst_weight
    rgb = (source[:, :, :3] * src_weight[:, :, None] +
           target[:, :, :3] * dst_weight[:, :, None])
    target[:, :, :3] = np.rint(rgb / np.maximum(alpha[:, :, None], 1e-6)).clip(0, 255).astype(np.uint8)
    target[:, :, 3] = np.rint(alpha).astype(np.uint8)


def _native_plate(master, guide, x, y):
    # A separate, originally drawn plate establishes material ownership at hair
    # crossings. Everywhere else recover the high-frequency ink edge from the master.
    core = _largest(guide[:, :, 3] >= 128)
    near = ndimage.binary_dilation(core, iterations=4)
    inside = ndimage.binary_erosion(core, iterations=3)
    bg = np.array([240, 242, 248], np.float32)
    rgb = master.astype(np.float32)
    edge = np.clip(np.max((bg - rgb) / (bg - 15), axis=2), 0, 1)
    edge[edge < .065] = 0
    a = np.where(inside, 1, np.where(near, edge, 0))
    color = np.clip((rgb - (1-a[:, :, None])*bg) / np.maximum(a[:, :, None], .01), 0, 255)

    # Both sides of the crossing are single smooth ink contours. Column support
    # retains the pale internal highlight and rejects dark hair sticking to its sides.
    cross = core & (y >= 2190)
    cols = np.flatnonzero(cross.any(axis=0))
    if not len(cols):
        raise ValueError("Aligned plate does not contain the lower tail arc")
    top = np.argmax(cross[:,cols], axis=0).astype(float)
    bottom = (len(y)-1-np.argmax(cross[::-1,cols],axis=0)).astype(float)
    top = ndimage.gaussian_filter1d(ndimage.median_filter(top, 5, mode="nearest"), 2, mode="nearest")
    bottom = ndimage.gaussian_filter1d(ndimage.median_filter(bottom, 5, mode="nearest"), 2, mode="nearest")
    row = np.arange(len(y))[:,None]
    arc = np.zeros_like(a)
    arc[:,cols] = np.clip(row-top+.65, 0, 1)*np.clip(bottom-row+.65, 0, 1)
    interior = (x < 1987) & (y > 2220)
    a[interior] = arc[interior]
    color[interior] = rgb[interior]
    # The root lies behind the cardigan. The separated source already contains its continuation.
    root_mix = np.clip((1826-x)/18, 0, 1)*interior
    color = color*(1-root_mix[:,:,None]) + guide[:,:,:3]*root_mix[:,:,None]
    a *= np.clip((x-TAIL_BOX[0])/20, 0, 1)
    out = np.zeros_like(guide)
    out[:,:,:3] = np.rint(color).astype(np.uint8)
    out[:,:,3] = np.rint(255*a).astype(np.uint8)
    out[out[:,:,3]==0] = 0
    return out


def painted_tail_parts(master_rgb, with_bow, without_bow):
    """Return full tail, bare stem, spade, full bow and its four authored pieces."""
    left, top, right, bottom = TAIL_BOX
    roi = np.s_[top:bottom,left:right]
    y,x = np.mgrid[top:bottom,left:right]
    master = master_rgb[roi]
    full = _native_plate(master,with_bow[roi],x,y)
    bare = _native_plate(master,without_bow[roi],x,y)
    # The thin center tie obscures the shaft. Sample its concealed surface from the
    # separately painted bow-free shaft; preserve the visible master above and below.
    bare_ref = without_bow[roi]
    top_cut = np.interp(x, *zip(*BOW_TOP))
    gap_y = [1956,1961,1967,1975,1988,2010,2050,2125]
    left_gap = np.interp(y,gap_y,[2123,2114,2112,2110,2101,2088,2071,2044])
    right_gap = np.interp(y,gap_y,[2127,2139,2141,2146,2156,2170,2182,2190])
    shaft = (bare_ref[:,:,3] > 64) & (x >= 2070) & (x <= 2180)
    for row in np.flatnonzero((y[:,0] >= 1968) & (y[:,0] <= 2124)):
        span = x[row,shaft[row]]
        if len(span):
            left_gap[row] = span.min()-1
            right_gap[row] = span.max()+1
    envelope = ((x>=2014)&(x<=2234)&(y>=top_cut)&(y<=2124)&
                ((y<1956)|(x<=left_gap)|(x>=right_gap)))
    # Use the master silhouette for both loops and ribbon tails. A small projected
    # overlap below the bow is hidden by the knot, yet remains painted when it swings.
    bow = full.copy()
    bow[~envelope]=0
    conceal = ndimage.binary_dilation(envelope & (full[:,:,3]>0),iterations=3)
    bare[conceal]=bare_ref[conceal]
    bare[bare[:,:,3] < 12]=0

    stem=bare.copy(); spade=bare.copy()
    # The two components overlap on one shaft cross-section behind the knot.
    stem[y<1936]=0
    spade[y>1949]=0
    # The master ink seam between upper loops and free streamers.
    hem=np.interp(x,[2015,2037,2050,2074,2100,2115,2137,2158,2188,2217,2234],
                   [1988,1990,1988,1980,1965,1956,1955,1964,1972,1978,1979])
    loops=y<=hem+1
    knot=(x>=2109)&(x<=2139)&(y>=1928)&(y<=1960)
    parts={}
    for key,mask in [('knot',knot),('loop_L',loops&(x<=2127)),('loop_R',loops&(x>=2123)),
                     ('ribbon_tails',y>=hem-1)]:
        part=bow.copy();part[~mask]=0;parts[key]=part

    def expand(crop):
        result=np.zeros((*master_rgb.shape[:2],4),np.uint8)
        result[roi]=crop
        return result
    return tuple(expand(im) for im in (full,stem,spade,bow)),{k:expand(v) for k,v in parts.items()}
