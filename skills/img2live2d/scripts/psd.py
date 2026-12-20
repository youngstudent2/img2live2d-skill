"""Write and independently re-read img2live2d RGB/8 PSD files.

The record layout and folder convention follow Antigravity's original
psd_exporter.py. Portable manifest, streaming I/O and pixel checks are new.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import struct
import sys
import tempfile

from PIL import Image, ImageChops

BLENDS = {"normal": b"norm", "multiply": b"mul ", "add": b"lddg", "screen": b"scrn", "metallic": b"norm"}
DPI = struct.pack(">IHHIHH", 300 << 16, 1, 1, 300 << 16, 1, 1)
CHANNELS = (-1, 0, 1, 2)
MAX_BYTES = 2**31 - 1
RUN = re.compile(rb"(.)\1{2,127}", re.S)


def require(test, message):
    if not test:
        raise ValueError(message)


def dimensions(w, h):
    require(all(type(x) is int and 0 < x <= 30000 for x in (w, h))
            and w * h <= 64_000_000, "Invalid dimensions or canvas exceeds 64 megapixels")


def label(text):
    require(isinstance(text, str) and text.strip() and "\0" not in text
            and len(text.encode("utf-16-be")) <= 510, "Invalid or oversized layer name")
    return text


def project_layers(project):
    root = Path(project).resolve(strict=True)
    src = (root / "layers.json").resolve(strict=True)
    require(src.is_relative_to(root), "layers.json escapes project")
    doc = json.loads(src.read_text(encoding="utf-8-sig"))
    w, h = doc["width"], doc["height"]
    dimensions(w, h)
    layers = doc["layers"]
    require(isinstance(layers, list) and 0 < len(layers) <= 8000, "Expected 1–8000 layers")
    seen, previous, base = set(), "", None
    items = []
    for row in layers:
        require(isinstance(row, dict), "Expected layer objects")
        ident = label(row["id"])
        require(ident not in seen, "Duplicate layer ID: " + ident)
        seen.add(ident)
        group = "" if row.get("group") in (None, "") else label(row["group"])
        if group != previous:
            base = None
        previous = group
        path = Path(row["file"])
        require(not path.anchor and ".." not in path.parts and ":" not in str(path),
                "Use project-relative layer PNGs")
        path = (root / path).resolve(strict=True)
        require(path.is_relative_to(root) and path.is_file() and path.suffix.lower() == ".png",
                "Invalid layer path: " + ident)
        x, y = row.get("x", 0), row.get("y", 0)
        require(type(x) is type(y) is int and 0 <= x < w and 0 <= y < h, "Invalid origin: " + ident)
        # Rest-state PSD visibility can differ from an enabled expression
        # layer in the live rig, e.g. authored closed eyelashes or mouth.
        opacity, visible = row.get("opacity", 1), row.get("psdVisible", row.get("visible", True))
        require(type(row.get("visible", True)) is bool, "Invalid layer visibility")
        require(type(opacity) in (int, float) and 0 <= opacity <= 1 and type(visible) is bool,
                "Invalid opacity or visibility: " + ident)
        blend = row.get("blend", "normal")
        require(blend in BLENDS, "Unsupported blend mode: " + str(blend))
        require(row.get("inverseClipBy") is None, "Bake inverse clipping into PNG alpha before export")
        clip = row.get("clipBy")
        if clip is not None:
            require(clip == base and base, "clipBy must name the preceding base in the same folder")
        else:
            base = ident
        items.append(dict(name=label(row.get("name", ident)), x=x, y=y, group=group, file=path,
                          blend=BLENDS[blend], opacity=round(opacity*255), visible=visible, clip=clip is not None))
    return w, h, items


def source_image(item, size):
    with Image.open(item["file"], formats=["PNG"]) as src:
        require(src.format == "PNG" and src.mode == "RGBA" and not src.is_animated,
                "Expected a single RGBA PNG for " + item["name"])
        require(src.width + item["x"] <= size[0] and src.height + item["y"] <= size[1],
                "Layer extends beyond canvas: " + item["name"])
        return src.copy()


def pack_row(row):
    out = bytearray()
    start = 0

    def literals(end):
        for i in range(start, end, 128):
            run = row[i:min(i+128, end)]
            out.append(len(run)-1)
            out.extend(run)

    for match in RUN.finditer(row):
        literals(match.start())
        out.extend((257 - len(match[0]), row[match.start()]))
        start = match.end()
    literals(len(row))
    return out


def write_planes(f, planes):
    # One RLE row-length table spans every plane of the merged preview.
    start = f.tell()
    f.write(b"\0\1")
    f.write(bytes(sum(p.height for p in planes)*2))
    counts = bytearray()
    for plane in planes:
        raw = plane.tobytes()
        for i in range(0, len(raw), plane.width):
            line = pack_row(raw[i:i+plane.width])
            counts.extend(struct.pack(">H", len(line)))
            f.write(line)
    end = f.tell()
    require(end <= MAX_BYTES, "PSD larger than 2 GiB. Reduce layer count or crop the sources.")
    f.seek(start+2)
    f.write(counts)
    f.seek(end)
    return end-start


def pad4(data):
    return data + bytes(-len(data) % 4)


def block(key, data):
    return b"8BIM" + key + struct.pack(">I", len(data)) + data


def record(name, lengths, box=(0, 0, 0, 0), section=0, blend=b"norm", opacity=255,
           visible=True, clip=False):
    raw = name.encode("utf-16-be")
    legacy = name.encode("ascii", "replace")[:255]
    extra = bytes(8) + pad4(bytes([len(legacy)])+legacy)
    extra += block(b"luni", pad4(struct.pack(">I", len(raw)//2) + raw))
    if section:
        extra += block(b"lsct", struct.pack(">I", section))
    desc = struct.pack(">4iH", *box, 4)
    desc += b"".join(struct.pack(">hI", c, n) for c, n in zip(CHANNELS, lengths))
    return desc + block_record(blend, opacity, clip, visible, extra)


def block_record(blend, opacity, clip, visible, extra):
    return b"8BIM"+blend+struct.pack(">4BI", opacity, clip, 0 if visible else 2, 0, len(extra))+extra


class Preview:
    """Compose adjacent clipping stacks on their base before source-over."""
    def __init__(self, size):
        self.canvas = Image.new("RGBA", size)
        self.base = None

    def flush(self):
        if self.base:
            layer, pos, blend = self.base
            bg = self.canvas.crop((*pos, pos[0]+layer.width, pos[1]+layer.height))
            if blend != b"norm":
                mixed = mix(bg.convert("RGB"), layer.convert("RGB"), blend)
                rgb = Image.composite(mixed, layer.convert("RGB"), bg.getchannel("A"))
                rgb.putalpha(layer.getchannel("A"))
                layer = rgb
            self.canvas.paste(Image.alpha_composite(bg, layer), pos)
            self.base = None

    def add(self, image, row):
        if not row["clip"]:
            self.flush()
        if not row["visible"] or not row["opacity"]:
            return
        pos = row["x"], row["y"]
        if row["opacity"] < 255:
            image.putalpha(image.getchannel("A").point([(x*row["opacity"]+127)//255 for x in range(256)]))
        if not row["clip"]:
            self.base = image, pos, row["blend"]
        elif self.base:
            layer, (x, y), _ = self.base
            left, top = pos[0]-x, pos[1]-y
            bg = layer.crop((left, top, left+image.width, top+image.height))
            rgb = mix(bg.convert("RGB"), image.convert("RGB"), row["blend"])
            rgb.putalpha(bg.getchannel("A"))
            layer.paste(rgb, (left, top), image.getchannel("A"))

    def planes(self):
        self.flush()
        # The layered RGBA stays straight. Photoshop stores merged RGB on white.
        alpha = self.canvas.getchannel("A")
        rgb = Image.new("RGB", self.canvas.size, "white")
        rgb.paste(self.canvas, mask=alpha)
        return (*rgb.split(), alpha)


def mix(bg, src, key):
    if key == b"norm":
        return src
    return {b"mul ": ImageChops.multiply, b"lddg": ImageChops.add, b"scrn": ImageChops.screen}[key](bg, src)


def write_psd(f, size, items):
    width, height = size
    preview = Preview(size)
    records = []
    with tempfile.TemporaryFile(dir=Path(f.name).parent) as pixels:
        def folder(name, section):
            records.append(record(name, [2]*4, section=section, visible=section != 3,
                                  blend=b"pass" if section == 1 else b"norm"))
            pixels.write(bytes(8))

        group = ""
        for item in items:
            if group != item["group"]:
                if group:
                    folder(group, 1)
                group = item["group"]
                if group:
                    folder("</Layer group>", 3)
            image = source_image(item, size)
            x, y = item["x"], item["y"]
            lengths = [write_planes(pixels, [image.getchannel(channel)]) for channel in "ARGB"]
            records.append(record(item["name"], lengths, (y, x, y+image.height, x+image.width),
                                  blend=item["blend"], opacity=item["opacity"],
                                  visible=item["visible"], clip=item["clip"]))
            preview.add(image, item)
        if group:
            folder(group, 1)
        # Negative count identifies the fourth merged channel as transparency.
        info = struct.pack(">h", -len(records)) + b"".join(records)
        length = len(info) + pixels.tell()
        padded = length + length % 2
        require(padded < MAX_BYTES, "Layer data exceeds PSD v1 size limit")
        f.write(struct.pack(">4sH6xHIIHHI", b"8BPS", 1, 4, height, width, 8, 3, 0))
        # Plug-in resource 4000 contains a digest of the layer records and channel data.
        # This detects changes even to hidden layers or RGB beneath zero alpha.
        digest = hashlib.sha256(info)
        pixels.seek(0)
        while chunk := pixels.read(1 << 20):
            digest.update(chunk)
        resources = block(b"\x03\xed\0\0", DPI) + block(b"\x0f\xa0\0\0", digest.digest())
        f.write(struct.pack(">I", len(resources))+resources)
        f.write(struct.pack(">II", padded+8, padded)+info)
        pixels.seek(0)
        while chunk := pixels.read(1 << 20):
            f.write(chunk)
        f.write(bytes(length % 2 + 4))
    write_planes(f, preview.planes())


def read(f, n):
    data = f.read(n)
    require(len(data) == n, "Truncated PSD")
    return data


def fields(f, fmt):
    return struct.unpack(">"+fmt, read(f, struct.calcsize(">"+fmt)))


def unpack_row(data, width):
    row = bytearray()
    i = 0
    while i < len(data):
        tag = data[i]
        i += 1
        if tag < 128:
            row.extend(data[i:i+tag+1])
            i += tag+1
        elif tag > 128:
            require(i < len(data), "Truncated PackBits run")
            row.extend(data[i:i+1] * (257-tag))
            i += 1
        require(len(row) <= width, "PackBits row overflow")
    require(len(row) == width and i == len(data), "Invalid PackBits row length")
    return row


def decode_planes(f, w, h, count):
    require(read(f, 2) == b"\0\1", "Expected RLE compression")
    lengths = iter(fields(f, str(h*count)+"H"))
    for _ in range(count):
        raw = bytearray()
        for _ in range(h):
            raw.extend(unpack_row(read(f, next(lengths)), w))
        yield Image.frombytes("L", (w, h), bytes(raw))


def read_record(f, w, h):
    y, x, bottom, right, channels = fields(f, "4iH")
    require(channels == 4, "Expected four layer channels")
    sizes = []
    for channel in CHANNELS:
        cid, size = fields(f, "hI")
        require(cid == channel and size >= 2, "Invalid channel descriptor")
        sizes.append(size)
    sig, blend, opacity, clip, flags, reserved, length = fields(f, "4s4s4BI")
    require(sig == b"8BIM" and flags in (0, 2) and reserved == 0 and clip <= 1
            and 24 <= length <= 1024, "Invalid layer metadata")
    extra = io.BytesIO(read(f, length))
    require(read(extra, 8) == bytes(8), "Unexpected mask or blending ranges")
    legacy = read(extra, read(extra, 1)[0])
    read(extra, -(len(legacy)+1) % 4)
    sig, n = fields(extra, "8sI")
    units, = fields(extra, "I")
    require(sig == b"8BIMluni" and units <= 255 and n == 4 + 4*((units+1)//2),
            "Invalid Unicode name length")
    name = label(read(extra, units*2).decode("utf-16-be"))
    read(extra, n-4-units*2)
    kind = 0
    if extra.tell() < length:
        header, kind = fields(extra, "12sI")
        require(header == b"8BIMlsct\0\0\0\4" and kind in (1, 3), "Invalid folder divider")
    require(extra.tell() == length, "Trailing layer metadata")
    if kind:
        require((x, y, right, bottom) == (0,)*4 and sizes == [2]*4 and not clip and opacity == 255
                and (blend, flags) == ((b"pass", 0) if kind == 1 else (b"norm", 2)),
                "Invalid folder attributes")
    else:
        require(0 <= x < right <= w and 0 <= y < bottom <= h and blend in BLENDS.values(),
                "Invalid layer bounds or blend mode")
    return dict(kind=kind, sizes=sizes, name=name, group="", x=x, y=y, width=right-x, height=bottom-y,
                blend=blend, visible=flags == 0, clip=bool(clip), opacity=opacity)


def check_folders(records):
    start, folders, art = None, 0, []
    for i, row in enumerate(records):
        if row["kind"] == 3:
            require(start is None, "Nested folder")
            start = len(art)
        elif row["kind"] == 1:
            require(start is not None and len(art) > start, "Empty or unmatched folder")
            for layer in art[start:]:
                layer["group"] = row["name"]
            start = None
            folders += 1
        else:
            require(not row["clip"] or (i and not records[i-1]["kind"]), "Clipping layer without base")
            art.append(row)
    require(start is None and 0 < len(art) <= 8000, "Unclosed folder or invalid layer count")
    return art, folders


def validate(path, project=None):
    with Path(path).open("rb") as f:
        require(os.fstat(f.fileno()).st_size <= MAX_BYTES, "PSD exceeds 2 GiB limit")
        sig, version, reserved, count, h, w, bits, mode, cmap = fields(f, "4sH6sHIIHHI")
        require((sig, version, reserved, count, bits, mode, cmap) ==
                (b"8BPS", 1, bytes(6), 4, 8, 3, 0), "Expected img2live2d RGB/8 PSD")
        dimensions(w, h)
        require(fields(f, "I")[0] == 72 and read(f, 28) == block(b"\x03\xed\0\0", DPI),
                "Expected img2live2d resources and 300 dpi")
        require(read(f, 12) == b"8BIM\x0f\xa0\0\0\0\0\0\x20", "Missing layer digest")
        expected_digest = read(f, 32)
        mask, length = fields(f, "II")
        start = f.tell()
        n, = fields(f, "h")
        require(mask == length+8 and length % 2 == 0 and -24000 <= n < 0, "Invalid layer section")
        records = [read_record(f, w, h) for _ in range(-n)]
        art, folders = check_folders(records)
        if project is not None:
            sw, sh, items = project_layers(project)
            require((sw, sh, len(items)) == (w, h, len(art)), "Source geometry/count differs")
            for item, layer in zip(items, art):
                require(all(layer[k] == v for k, v in item.items() if k != "file"),
                        "Source metadata differs: " + item["name"])
                layer["file"] = item["file"]

        preview = Preview((w, h))
        for row in records:
            if row["kind"]:
                require(read(f, 8) == bytes(8), "Invalid folder channels")
                continue
            planes = []
            for size in row["sizes"]:
                pos = f.tell()
                planes.extend(decode_planes(f, row["width"], row["height"], 1))
                require(f.tell()-pos == size, "Wrong channel size: " + row["name"])
            image = Image.merge("RGBA", (*planes[1:], planes[0]))
            if project is not None:
                src = source_image(row, (w, h))
                require(src.size == image.size and src.tobytes() == image.tobytes(),
                        "Source pixels differ: " + row["name"])
                del src
            preview.add(image, row)
        used = f.tell()-start
        require(used + used % 2 == length, "Layer length mismatch")
        f.seek(start)
        digest = hashlib.sha256()
        remaining = used
        while remaining:
            chunk = read(f, min(1 << 20, remaining))
            digest.update(chunk)
            remaining -= len(chunk)
        require(digest.digest() == expected_digest, "Layer checksum mismatch")
        require(read(f, used % 2 + 4) == bytes(used % 2 + 4), "Invalid layer padding or global mask")
        for expected, actual in zip(preview.planes(), decode_planes(f, w, h, 4)):
            require(expected.tobytes() == actual.tobytes(), "Merged preview pixels differ")
        require(not f.read(1), "Trailing data after merged preview")
    return dict(valid=True, width=w, height=h, art_layers=len(art), folders=folders, dpi=300,
                compression="RLE", pixel_check=True, source_verified=project is not None)


def export(project, out=None):
    w, h, items = project_layers(project)
    dst = Path(out) if out else Path(project) / "export" / "model.psd"
    require(dst.suffix.lower() == ".psd" and ":" not in dst.name and not dst.is_symlink()
            and (not dst.exists() or dst.is_file()), "Expected a regular .psd destination")
    if not out:
        require(dst.resolve().is_relative_to(Path(project).resolve()), "Default export path escapes project")
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=dst.parent, suffix=".psd", delete=False)
    try:
        with tmp:
            write_psd(tmp, (w, h), items)
        result = validate(tmp.name, project)
        os.replace(tmp.name, dst)
    finally:
        Path(tmp.name).unlink(missing_ok=True)
    return dict(result, file=str(dst.resolve()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    write = commands.add_parser("psd")
    write.add_argument("--project", required=True, type=Path)
    write.add_argument("--out", type=Path)
    check = commands.add_parser("validate-psd")
    check.add_argument("--file", required=True, type=Path)
    check.add_argument("--project", type=Path)
    args = parser.parse_args()
    try:
        result = export(args.project, args.out) if args.command == "psd" else validate(args.file, args.project)
    except (OSError, ValueError, KeyError, TypeError, SyntaxError, struct.error, Image.DecompressionBombError) as error:
        print(json.dumps(dict(valid=False, error=str(error))))
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
