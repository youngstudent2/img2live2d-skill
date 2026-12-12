"""Image hygiene, masked RGB blending and static draw-order diagnostics.

Images are straight-alpha uint8 RGBA. Masks are 2-D bool, 0..1 floats or
0..255 bytes (binary 0/1 bytes also work). All image operations return copies.
"""
import argparse
from dataclasses import dataclass
import fnmatch
import json
import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


def _rgba(image):
    if image.ndim != 3 or image.shape[2] != 4 or image.dtype != np.uint8:
        raise ValueError("Expected a uint8 RGBA image")
    return image


def _pair(base, other):
    if _rgba(base).shape != _rgba(other).shape:
        raise ValueError("RGBA canvas sizes differ")


def _mask(mask, shape):
    mask = np.asarray(mask)
    if mask.shape != shape[:2]:
        raise ValueError("Mask must match image height and width")
    if mask.dtype == bool:
        return mask.view(np.uint8)
    if mask.dtype == np.uint8:
        return mask
    if np.issubdtype(mask.dtype, np.floating):
        return mask
    raise ValueError("Expected a bool, uint8 or floating point mask")


def _dilate(mask, radius):
    if radius < 0:
        raise ValueError("Dilation radius must be nonnegative")
    if not radius:
        return mask
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*radius+1, 2*radius+1))
    return cv2.dilate(mask.astype(np.uint8), kernel) != 0


def _components(mask):
    _, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=8)
    return labels, stats[:, cv2.CC_STAT_AREA]


def strip_foreground_outline(host_rgba: np.ndarray, fg_rgba: np.ndarray, outline_band_px: int = 12,
                             dark_lum_max: float = 135.0, open_kernel: int = 9,
                             fg_alpha_thr: int = 24) -> np.ndarray:
    """Remove dark contact ink and thin remnants only within the foreground band."""
    _pair(host_rgba, fg_rgba)
    if open_kernel < 1:
        raise ValueError("Opening kernel must be positive")
    fg = fg_rgba[..., 3] > fg_alpha_thr
    host = host_rgba.copy()
    ink = cv2.cvtColor(host, cv2.COLOR_RGBA2GRAY) < dark_lum_max
    host[ink & _dilate(fg, outline_band_px)] = 0
    support = (host[..., 3] > 0).astype(np.uint8)
    opened = cv2.morphologyEx(support, cv2.MORPH_OPEN, np.ones((open_kernel, open_kernel), np.uint8))
    host[(support > opened) & _dilate(fg, outline_band_px + 6)] = 0
    return host


def guard_foreground_mask(layer_rgba: np.ndarray, master_fg_mask: np.ndarray, max_outside_dilate: int = 3,
                          keep_largest_only: bool = False, min_component_area: int = 24,
                          alpha_thr: int = 16) -> tuple[np.ndarray, dict]:
    """Clip the silhouette and preserve antialiasing attached to retained components."""
    out = _rgba(layer_rgba).copy()
    allowed = _dilate(_mask(master_fg_mask, out.shape) > 0, max_outside_dilate)
    escaped = int(np.count_nonzero((out[..., 3] > 0) & ~allowed))
    out[~allowed] = 0
    labels, counts = _components(out[..., 3] > alpha_thr)
    keep = counts >= min_component_area
    keep[0] = False
    if keep_largest_only and keep.any():
        largest = np.argmax(np.where(keep, counts, -1))
        keep[:] = False
        keep[largest] = True
    # Weak alpha may connect adjacent objects. Only retain fringe connected to
    # a surviving core after the discarded opaque cores have been removed.
    out[(labels != 0) & ~keep[labels]] = 0
    support, area = _components(out[..., 3] > 0)
    attached = np.zeros(len(area), bool)
    attached[support[keep[labels]]] = True
    out[~attached[support]] = 0
    return out, {"outside_px": escaped, "components_before": len(counts)-1,
                 "components_kept": int(keep.sum()),
                 "removed_px": int(np.count_nonzero(layer_rgba[..., 3]) - np.count_nonzero(out[..., 3]))}


def detect_double_outline_lift(base_rgba: np.ndarray, lifted_rgba: np.ndarray, inpainted_mask: np.ndarray,
                               grad_thr: float = 48.0, min_blob_px: int = 40) -> dict:
    """Flag connected new dark Sobel edges inside the inpainted region."""
    _pair(base_rgba, lifted_rgba)
    def gradient(image):
        lum = cv2.cvtColor(image, cv2.COLOR_RGBA2GRAY).astype(np.float32)
        return lum, cv2.magnitude(cv2.Sobel(lum, -1, 1, 0), cv2.Sobel(lum, -1, 0, 1))

    _, old = gradient(base_rgba)
    lum, new = gradient(lifted_rgba)
    mask = ((_mask(inpainted_mask, lum.shape) > 0) & (lifted_rgba[..., 3] > 0)
            & (lum < 140) & (new - old > grad_thr))
    _, counts = _components(mask)
    largest = int(counts[1:].max(initial=0))
    return {"has_double_outline": largest >= min_blob_px, "contaminated_px": int(mask.sum()),
            "max_blob_px": largest, "mask": mask}


def lint_layer_assets(layers_map: dict[str, np.ndarray], master_fg_mask: np.ndarray,
                      min_component_area: int = 20, max_bg_leak_px: int = 32) -> dict:
    """Leaks above the allowance fail lint. Sub-threshold components are warnings."""
    errors, warnings, stats = [], [], {}
    for name, layer in layers_map.items():
        support = _rgba(layer)[..., 3] > 0
        outside = int(np.count_nonzero(support & (_mask(master_fg_mask, layer.shape) == 0)))
        _, areas = _components(support)
        tiny = areas[1:][areas[1:] < min_component_area]
        stats[name] = {"outside_px": outside, "components": len(areas)-1,
                       "tiny_components": len(tiny), "tiny_px": int(tiny.sum())}
        if outside > max_bg_leak_px:
            errors.append(f"{name}: {outside} foreground pixels outside master mask")
        if len(tiny):
            warnings.append(f"{name}: {len(tiny)} small components ({tiny.sum()} pixels)")
    return {"passed": not errors, "errors": errors, "warnings": warnings, "per_layer_stats": stats}


def _bounds(mask):
    binary = mask if mask.dtype == np.uint8 else (mask > 0).astype(np.uint8)
    return cv2.boundingRect(binary)


def _roi(box, shape, pad):
    x, y, w, h = box
    return np.s_[max(0, y-pad):min(shape[0], y+h+pad), max(0, x-pad):min(shape[1], x+w+pad)]


def _weights(mask):
    weights = mask.astype(np.float32)
    if mask.dtype == np.uint8 and mask.max() > 1:
        weights /= 255
    return weights.clip(0, 1)


def _up(small, large):
    return cv2.pyrUp(small, dstsize=(large.shape[1], large.shape[0]))


def _write_blend(target, rgb, coverage, expand):
    active = coverage > 0
    np.copyto(target[..., :3], np.rint(rgb).clip(0, 255).astype(np.uint8), where=active[..., None])
    if expand:
        alpha = np.rint(coverage * 255).astype(np.uint8)
        np.maximum(target[..., 3], alpha, out=target[..., 3])


def laplacian_pyramid_blend(base_rgba: np.ndarray, patch_rgba: np.ndarray, blend_mask: np.ndarray,
                            levels: int = 5, expand_alpha: bool = False, feather_sigma: float = 6.0) -> np.ndarray:
    """Blend Laplacian RGB bands with a Gaussian mask pyramid, on a padded ROI."""
    _pair(base_rgba, patch_rgba)
    if levels < 1 or feather_sigma < 0:
        raise ValueError("Expected positive levels and nonnegative feather sigma")
    mask = _mask(blend_mask, base_rgba.shape)
    box = _bounds(mask)
    out = base_rgba.copy()
    if not box[2]:
        return out
    levels = min(levels, 1 + math.ceil(math.log2(max(box[2:]))))
    roi = _roi(box, mask.shape, 2**levels + math.ceil(3*feather_sigma))
    base, patch = base_rgba[roi], patch_rgba[roi]
    coverage = _weights(mask[roi]) * (patch[..., 3].astype(np.float32) / 255)
    if not coverage.any():
        return out
    base_rgb = cv2.cvtColor(base, cv2.COLOR_RGBA2RGB)
    patch_rgb = cv2.cvtColor(patch, cv2.COLOR_RGBA2RGB)
    # Laplacian bands are linear: L(base) + w*(L(patch)-L(base)) equals
    # L(base) + w*L(patch-base). Only the difference needs a pyramid.
    delta = cv2.subtract(patch_rgb, base_rgb, dtype=cv2.CV_32F)
    delta[patch[..., 3] == 0] = 0
    if expand_alpha:
        delta[base[..., 3] == 0] = 0
    weight = coverage
    if feather_sigma:
        weight = cv2.GaussianBlur(weight, (0, 0), feather_sigma)
    bands = []
    for _ in range(levels - 1):
        if min(delta.shape[:2]) < 2:
            break
        low = cv2.pyrDown(delta)
        delta -= _up(low, delta)
        delta *= weight[..., None]
        bands.append(delta)
        delta, weight = low, cv2.pyrDown(weight)
    correction = delta * weight[..., None]
    for band in reversed(bands):
        correction = _up(correction, band) + band
    # Taper inward so an exact write-mask cannot introduce a hard outer step.
    if feather_sigma:
        distance = cv2.distanceTransform((coverage > 0).astype(np.uint8), cv2.DIST_L2, 5)
        taper = np.minimum(distance / max(1.0, 2 * feather_sigma), 1)[..., None]
        correction *= taper
    rgb = correction + base_rgb
    if expand_alpha:
        np.copyto(rgb, patch_rgb, where=(base[..., 3] == 0)[..., None])
    _write_blend(out[roi], rgb, coverage, expand_alpha)
    return out


def poisson_seamless_blend(base_rgba: np.ndarray, patch_rgba: np.ndarray, blend_mask: np.ndarray,
                           mode: str = "normal", expand_alpha: bool = False) -> np.ndarray:
    """Clone inside mask support, falling back for edge contacts or degenerate ROIs."""
    _pair(base_rgba, patch_rgba)
    flags = {"normal": cv2.NORMAL_CLONE, "mixed": cv2.MIXED_CLONE}
    if mode not in flags:
        raise ValueError("mode must be 'normal' or 'mixed'")
    mask = _mask(blend_mask, base_rgba.shape)
    x, y, w, h = box = _bounds(mask)
    height, width = mask.shape
    if min(w, h) < 3 or min(x, y, width-x-w, height-y-h) < 2:
        return laplacian_pyramid_blend(base_rgba, patch_rgba, mask, expand_alpha=expand_alpha)
    roi = _roi(box, mask.shape, 3)
    base, patch = base_rgba[roi], patch_rgba[roi]
    coverage = _weights(mask[roi]) * (patch[..., 3].astype(np.float32) / 255)
    clone_mask = (coverage > 0).astype(np.uint8) * 255
    bx, by, bw, bh = _bounds(clone_mask)
    if min(bw, bh) < 3 or (expand_alpha and np.any((coverage > 0) & (base[..., 3] == 0))):
        return laplacian_pyramid_blend(base_rgba, patch_rgba, mask, expand_alpha=expand_alpha)
    center = (bx + bw//2, by + bh//2)
    try:
        source = np.where((patch[..., 3] > 0)[..., None], patch[..., :3], base[..., :3])
        cloned = cv2.seamlessClone(source, base[..., :3], clone_mask, center, flags[mode])
    except cv2.error:
        return laplacian_pyramid_blend(base_rgba, patch_rgba, mask, expand_alpha=expand_alpha)
    rgb = base[..., :3] + (cloned.astype(np.float32) - base[..., :3]) * coverage[..., None]
    out = base_rgba.copy()
    _write_blend(out[roi], rgb, coverage, expand_alpha)
    return out


@dataclass
class _Tile:
    name: str
    x: int
    y: int
    rgba: np.ndarray

    @property
    def bounds(self):
        h, w = self.rgba.shape[:2]
        return self.x, self.y, self.x+w, self.y+h

    def local(self, box):
        l, t, r, b = box
        return np.s_[t-self.y:b-self.y, l-self.x:r-self.x]


def _overlap(a, b):
    l, t = max(a[0], b[0]), max(a[1], b[1])
    r, bottom = min(a[2], b[2]), min(a[3], b[3])
    if l < r and t < bottom:
        return l, t, r, bottom


def _atlas_tile(layer, atlas, scale, canvas):
    x, y, w, h = layer["bbox"]
    box = _overlap((round(x*scale), round(y*scale), round((x+w)*scale), round((y+h)*scale)), canvas)
    if not box:
        return None
    l, t, r, b = box
    mesh = layer["mesh"]
    uv = np.array(mesh["uvs"], np.float64).reshape(-1, 2) * atlas.shape[1::-1]
    if mesh.get("verts"):
        # UVs address texel centers. Infer the affine atlas mapping from rest
        # vertices, including packed textures rescaled independently per axis.
        v = np.array(mesh["verts"], np.float32).reshape(-1, 2)
        grids = []
        for axis, coords in enumerate((np.arange(l, r), np.arange(t, b))):
            p = v[:, axis]
            lo, hi = p.argmin(), p.argmax()
            slope = (uv[hi, axis]-uv[lo, axis]) / max(1e-9, p[hi]-p[lo])
            grids.append((uv[lo, axis] - 0.5 + ((coords+0.5)/scale-0.5-p[lo])*slope).astype(np.float32))
        mx, my = np.meshgrid(*grids)
        pixels = cv2.remap(atlas, mx, my, cv2.INTER_LINEAR)
        if mesh.get("tris"):
            points = np.rint(((v+0.5)*scale - [l+0.5, t+0.5])*16).astype(np.int32)
            triangles = points[np.array(mesh["tris"]).reshape(-1, 3)]
            stencil = np.zeros(pixels.shape[:2], np.uint8)
            cv2.fillPoly(stencil, list(triangles), 1, shift=4)
            pixels[..., 3] *= stencil
    else:
        u0, v0 = np.floor(uv.min(axis=0)).astype(int)
        u1, v1 = np.ceil(uv.max(axis=0)).astype(int)
        crop = atlas[v0:v1, u0:u1]
        x0, y0 = round(x*scale), round(y*scale)
        full = cv2.resize(crop, (round((x+w)*scale)-x0, round((y+h)*scale)-y0))
        pixels = full[t-y0:b-y0, l-x0:r-x0].copy()
    return _Tile(layer["id"], l, t, pixels)


_MOUTH_PREFIXES = ("mouth_form_", "mouth_expr_", "mouth_cavity_", "mouth_teeth_", "mouth_tongue_", "mouth_lip_", "mouth_fang_")
_EXPRESSION_PATTERNS = ("eye_*_closed_*", "eye_*_tear_*", "eye_*_eyelid_skin_mask",
                        "eye_*_sparkle_star", "face_blush_shy_*")


def audit_static_zorder(master_path, rig_path, scale: float = 0.5, min_overlap: int = 160,
                        mae_margin: float = 6.5, skip_prefixes: tuple = _MOUTH_PREFIXES) -> dict:
    """Compare visible pairs in rig draw order. Counts are measured at audit scale.

    An opaque third layer hides evidence. Partial-alpha pairs use straight RGB
    from Porter-Duff source-over, normalized by their common combined alpha.
    """
    if not math.isfinite(scale) or scale <= 0 or min_overlap < 1:
        raise ValueError("Expected a positive scale and overlap count")
    rig_path = Path(rig_path)
    rig = json.loads(rig_path.read_text(encoding="utf-8"))
    with Image.open(master_path) as im:
        if tuple(rig.get("canvasSize", im.size)) != im.size:
            raise ValueError("Master and rig dimensions differ")
        size = tuple(max(1, round(n*scale)) for n in im.size)
        master = np.asarray(im.convert("RGB").resize(size, Image.Resampling.BOX))
    canvas = (0, 0, *size)
    layers = rig["layers"]
    visible = [s for s in layers if s.get("defaultVisible", True) is not False
               and s.get("blend", "normal") == "normal" and s.get("opacity", 1) >= 0.5
               and not s["id"].startswith(skip_prefixes)
               and not any(fnmatch.fnmatchcase(s["id"], p) for p in _EXPRESSION_PATTERNS)]
    needed = {s["id"] for s in visible}
    needed.update(s.get(key) for s in visible for key in ("clipBy", "inverseClipBy"))
    tiles = {}
    for index, entry in enumerate(rig["atlases"]):
        members = [s for s in layers if s["id"] in needed and s["atlas"] == index]
        if not members:
            continue
        path = rig_path.parent / entry
        if not path.is_file():
            path = rig_path.parent.parent / entry
        with Image.open(path) as im:
            atlas = np.asarray(im.convert("RGBA"))
        for s in members:
            tiles[s["id"]] = _atlas_tile(s, atlas, scale, canvas)

    stack = []
    for s in visible:
        tile = tiles[s["id"]]
        if tile is None:
            continue
        alpha = tile.rgba[..., 3]
        stencil_id = s.get("clipBy") or s.get("inverseClipBy")
        if stencil_id:
            stencil = np.zeros(alpha.shape, bool)
            receiver = tiles[stencil_id]
            box = _overlap(tile.bounds, receiver.bounds) if receiver else None
            if box:
                stencil[tile.local(box)] = receiver.rgba[receiver.local(box)][..., 3] >= 41
            alpha = np.where(~stencil if s.get("inverseClipBy") else stencil, alpha, 0)
        effective = np.rint(alpha * float(s.get("opacity", 1))).astype(np.uint8)
        if effective.max() > 160:
            rgba = tile.rgba.copy()
            rgba[..., 3] = effective
            stack.append(_Tile(tile.name, tile.x, tile.y, rgba))

    top = np.full(master.shape[:2], -1, np.int32)
    for j, tile in enumerate(stack):
        l, t, r, b = tile.bounds
        top[t:b, l:r][tile.rgba[..., 3] == 255] = j

    findings = []
    evaluated = 0
    for j, upper in enumerate(stack):
        l, t, r, b = upper.bounds
        exposed = (upper.rgba[..., 3] > 160) & (top[t:b, l:r] <= j)
        if np.count_nonzero(exposed) < min_overlap:
            continue
        for lower in stack[:j]:
            box = _overlap(lower.bounds, upper.bounds)
            if not box:
                continue
            i_roi, j_roi = lower.local(box), upper.local(box)
            i_pixels, j_pixels = lower.rgba[i_roi], upper.rgba[j_roi]
            mask = exposed[j_roi] & (i_pixels[..., 3] > 160)
            count = int(np.count_nonzero(mask))
            if count < min_overlap:
                continue
            evaluated += 1
            l, t, r, b = box
            ref = master[t:b, l:r][mask]
            a, bpx = i_pixels[mask].astype(np.float32), j_pixels[mask].astype(np.float32)
            ai, aj = a[:, 3:] / 255, bpx[:, 3:] / 255
            total = ai + (1 - ai) * aj
            delta = bpx[:, :3] - a[:, :3]
            current = a[:, :3] + delta * (aj / total)
            swapped = bpx[:, :3] - delta * (ai / total)
            mc, ms = float(np.abs(current-ref).mean()), float(np.abs(swapped-ref).mean())
            gain = mc - ms
            if gain >= mae_margin:
                findings.append({"lower": lower.name, "upper": upper.name, "overlap_px": count,
                                 "mae_current": mc, "mae_swapped": ms, "improvement": gain,
                                 "severity": gain * math.sqrt(count)})
    findings.sort(key=lambda pair: pair["severity"], reverse=True)
    return {"scale": scale, "min_overlap": min_overlap, "mae_margin": mae_margin,
            "eligible_layers": len(visible), "layers_with_overlap_alpha": len(stack),
            "evaluated_pairs": evaluated, "flagged_pairs": len(findings), "findings": findings}


def _file_image(path, mode):
    with Image.open(path) as im:
        return np.array(im.convert(mode))


def _image_command(args):
    mask = _file_image(args.mask, "L") if hasattr(args, "mask") else None
    if args.command == "lint":
        layers = {str(path): _file_image(path, "RGBA") for path in args.layers}
        report = lint_layer_assets(layers, mask, args.min_component_area, args.max_bg_leak_px)
        print(json.dumps(report, indent=2))
        return 0 if report["passed"] else 1
    base = _file_image(args.base, "RGBA")
    if args.command == "strip-outline":
        image = strip_foreground_outline(base, _file_image(args.foreground, "RGBA"), args.band,
                                         args.dark_lum_max, args.open_kernel, args.fg_alpha_thr)
    elif args.command == "guard":
        image, stats = guard_foreground_mask(base, mask, args.dilate, args.keep_largest_only,
                                             args.min_component_area, args.alpha_thr)
        print(json.dumps(stats))
    elif args.command == "detect-outline":
        report = detect_double_outline_lift(base, _file_image(args.lifted, "RGBA"), mask,
                                            args.grad_thr, args.min_blob_px)
        image = report.pop("mask").astype(np.uint8) * 255
        print(json.dumps(report))
    elif args.command == "laplacian":
        image = laplacian_pyramid_blend(base, _file_image(args.patch, "RGBA"), mask,
                                        args.levels, args.expand_alpha, args.feather_sigma)
    elif args.command == "poisson":
        image = poisson_seamless_blend(base, _file_image(args.patch, "RGBA"), mask, args.mode, args.expand_alpha)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(image).save(args.out)
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmd = parser.add_subparsers(dest="command", required=True)
    strip = cmd.add_parser("strip-outline", help="Remove foreground ink from a host")
    strip.add_argument("--foreground", type=Path, required=True)
    strip.add_argument("--band", type=int, default=12)
    strip.add_argument("--dark-lum-max", type=float, default=135)
    strip.add_argument("--open-kernel", type=int, default=9)
    strip.add_argument("--fg-alpha-thr", type=int, default=24)
    guard = cmd.add_parser("guard", help="Clip a layer to the foreground and remove specks")
    guard.add_argument("--dilate", type=int, default=3)
    guard.add_argument("--keep-largest-only", action="store_true")
    guard.add_argument("--min-component-area", type=int, default=24)
    guard.add_argument("--alpha-thr", type=int, default=16)
    detect = cmd.add_parser("detect-outline", help="Write a mask of new dark edges")
    detect.add_argument("--lifted", type=Path, required=True)
    detect.add_argument("--grad-thr", type=float, default=48)
    detect.add_argument("--min-blob-px", type=int, default=40)
    lint = cmd.add_parser("lint", help="Print foreground leakage and component counts as JSON")
    lint.add_argument("layers", type=Path, nargs="+")
    lint.add_argument("--min-component-area", type=int, default=20)
    lint.add_argument("--max-bg-leak-px", type=int, default=32)
    lap = cmd.add_parser("laplacian", help="Blend RGB using a multi-band pyramid")
    lap.add_argument("--levels", type=int, default=5)
    lap.add_argument("--feather-sigma", type=float, default=6)
    poisson = cmd.add_parser("poisson", help="Blend RGB using seamless cloning")
    poisson.add_argument("--mode", choices=("normal", "mixed"), default="normal")
    for p in (lap, poisson):
        p.add_argument("--patch", type=Path, required=True)
        p.add_argument("--expand-alpha", action="store_true")
    for p in (guard, detect, lint, lap, poisson):
        p.add_argument("--mask", type=Path, required=True, help="Grayscale mask image")
    for p in (strip, guard, detect, lap, poisson):
        p.add_argument("--base", type=Path, required=True)
        p.add_argument("--out", type=Path, required=True)
    audit = cmd.add_parser("zorder-audit", help="Rank static layer-order inversion candidates")
    audit.add_argument("--master", type=Path, required=True)
    audit.add_argument("--rig", type=Path, required=True)
    audit.add_argument("--out", type=Path, required=True)
    audit.add_argument("--scale", type=float, default=0.5)
    audit.add_argument("--min-overlap", type=int, default=160)
    audit.add_argument("--mae-margin", type=float, default=6.5)
    audit.add_argument("--strict", action="store_true", help="Exit 1 for candidates requiring review or 2 when no pair was evaluated")
    args = parser.parse_args()
    if args.command != "zorder-audit":
        return _image_command(args)
    report = audit_static_zorder(args.master, args.rig, args.scale, args.min_overlap, args.mae_margin)
    report["status"] = ("uncovered" if not report["evaluated_pairs"] else
                        "review_required" if report["flagged_pairs"] else "passed")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{report['flagged_pairs']} flagged / {report['evaluated_pairs']} evaluated pairs at {args.scale:g}x")
    for p in report["findings"][:5]:
        print(f"  {p['lower']} below {p['upper']}: {p['overlap_px']} px, "
              f"MAE {p['mae_current']:.2f} -> {p['mae_swapped']:.2f}, severity {p['severity']:.1f}")
    if args.strict:
        return {"passed": 0, "review_required": 1, "uncovered": 2}[report["status"]]
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
