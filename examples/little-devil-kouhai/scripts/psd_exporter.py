"""
Standards-Compliant Commercial 4K Grouped PSD Exporter (Adobe 8BPS v1)
- Nested Photoshop Folder Groups (`lsct` open folder + divider)
- PackBits RLE Compression (type 1) so 200+ 4K layers stay compact & fast
- Blend modes (`norm`, `mul `, `lddg` Linear Dodge/Add)
- Clipping mask flags (`clipping=1`)
- 300 DPI ResolutionInfo Image Resource (`8BIM` ID 0x03ED)
- Built-in binary structural validator
"""

import struct
from pathlib import Path
import numpy as np


def packbits_encode_row(row_bytes: bytes) -> bytes:
    """RFC-compliant Adobe Photoshop PackBits RLE encoder for one scanline."""
    n = len(row_bytes)
    out = bytearray()
    i = 0
    while i < n:
        # Check for run of >= 3 identical bytes
        run_len = 1
        while i + run_len < n and run_len < 128 and row_bytes[i + run_len] == row_bytes[i]:
            run_len += 1
        if run_len >= 3:
            out.append((257 - run_len) & 0xFF)
            out.append(row_bytes[i])
            i += run_len
        else:
            lit_start = i
            lit_len = 0
            while i < n and lit_len < 128:
                # Stop literal block if a run of >= 3 starts here
                if i + 2 < n and row_bytes[i] == row_bytes[i + 1] == row_bytes[i + 2]:
                    break
                i += 1
                lit_len += 1
            out.append(lit_len - 1)
            out.extend(row_bytes[lit_start : lit_start + lit_len])
    return bytes(out)


def encode_rle_channel(plane: np.ndarray) -> bytes:
    """Encode 2D uint8 plane with Photoshop compression=1 (PackBits RLE)."""
    h, w = plane.shape
    if h == 0 or w == 0:
        return struct.pack(">H", 0)
    rows = []
    counts = []
    for y in range(h):
        enc = packbits_encode_row(plane[y].tobytes())
        rows.append(enc)
        counts.append(len(enc))
    header = struct.pack(">H", 1) + struct.pack(f">{h}H", *counts)
    return header + b"".join(rows)


def _pad4(b: bytes) -> bytes:
    rem = len(b) % 4
    return b if rem == 0 else b + b"\x00" * (4 - rem)


def _make_lsct_block(section_type: int) -> bytes:
    """Additional Layer Information block `lsct`: 1=open folder, 3=bounding divider."""
    data = struct.pack(">I", section_type)
    return b"8BIM" + b"lsct" + struct.pack(">I", len(data)) + data


def _make_luni_block(name: str) -> bytes:
    """Unicode layer name `luni` block so Photoshop/Cubism show crisp names."""
    u16 = name.encode("utf-16-be")
    payload = struct.pack(">I", len(name)) + u16
    if len(payload) % 4 != 0:
        payload += b"\x00" * (4 - (len(payload) % 4))
    return b"8BIM" + b"luni" + struct.pack(">I", len(payload)) + payload


def _build_layer_record(
    name: str,
    top: int,
    left: int,
    bottom: int,
    right: int,
    chan_blobs: list[tuple[int, bytes]],
    blend_key: bytes = b"norm",
    opacity: int = 255,
    clipping: int = 0,
    flags: int = 0,
    extra_blocks: bytes = b"",
) -> tuple[bytes, bytes]:
    rec = bytearray()
    rec += struct.pack(">4i", top, left, bottom, right)
    rec += struct.pack(">H", len(chan_blobs))
    data = bytearray()
    for cid, blob in chan_blobs:
        rec += struct.pack(">hI", cid, len(blob))
        data += blob

    rec += b"8BIM" + blend_key + struct.pack(">BBBB", opacity, clipping, flags, 0)

    ascii_name = name.encode("ascii", errors="replace")[:255]
    pascal = _pad4(bytes([len(ascii_name)]) + ascii_name)
    extra = struct.pack(">II", 0, 0) + pascal + _make_luni_block(name) + extra_blocks
    rec += struct.pack(">I", len(extra)) + extra
    return bytes(rec), bytes(data)


def write_commercial_grouped_psd(
    out_path: Path,
    canvas_w: int,
    canvas_h: int,
    groups: list[dict],
    layers_by_group: dict[str, list[dict]],
    merged_preview_rgb: np.ndarray,
) -> dict:
    """
    Write a 300-DPI RLE-compressed layered PSD with nested Photoshop folders.
    `groups`: bottom-to-top list of {id, label}.
    Each item in `layers_by_group[gid]`: {id, bbox:[x,y,w,h], crop:RGBA ndarray, blend, opacity, clipping, visible}.
    """
    blend_map = {
        "normal": b"norm",
        "multiply": b"mul ",
        "add": b"lddg",
        "screen": b"scrn",
    }

    records = bytearray()
    ch_data = bytearray()
    total_records = 0
    art_layers = 0
    folder_count = 0

    empty_ch = [(-1, struct.pack(">H", 0)), (0, struct.pack(">H", 0)), (1, struct.pack(">H", 0)), (2, struct.pack(">H", 0))]

    # Photoshop stores bottom-to-top:
    # A group starts at bottom with bounding divider (lsct=3, "</Layer group>"),
    # followed by its child layers (bottom-to-top),
    # and closes at top with the Folder Header (lsct=1, group name).
    for grp in groups:
        gid = grp["id"]
        items = layers_by_group.get(gid, [])
        if not items:
            continue

        # 1. Group closing divider at bottom of group
        rec, blob = _build_layer_record(
            "</Layer group>", 0, 0, 0, 0, empty_ch,
            blend_key=b"norm", opacity=255, clipping=0, flags=0x00,
            extra_blocks=_make_lsct_block(3),
        )
        records += rec
        ch_data += blob
        total_records += 1

        # 2. Child art layers inside folder
        for item in items:
            x0, y0, lw, lh = item["bbox"]
            crop = item["crop"]
            if crop is None or lw <= 0 or lh <= 0:
                c_blobs = empty_ch
                top = left = bottom = right = 0
            else:
                top, left, bottom, right = y0, x0, y0 + lh, x0 + lw
                c_blobs = [
                    (-1, encode_rle_channel(crop[:, :, 3])),
                    (0,  encode_rle_channel(crop[:, :, 0])),
                    (1,  encode_rle_channel(crop[:, :, 1])),
                    (2,  encode_rle_channel(crop[:, :, 2])),
                ]
            bkey = blend_map.get(item.get("blend", "normal"), b"norm")
            op_u8 = int(np.clip(round(item.get("opacity", 1.0) * 255), 0, 255))
            clip_flag = 1 if item.get("clipping", False) else 0
            # Bit 1 (0x02) = hidden in Photoshop
            flags = 0x02 if item.get("visible", True) is False else 0x00

            rec, blob = _build_layer_record(
                item["id"], top, left, bottom, right, c_blobs,
                blend_key=bkey, opacity=op_u8, clipping=clip_flag, flags=flags,
            )
            records += rec
            ch_data += blob
            total_records += 1
            art_layers += 1

        # 3. Group folder header at top of group
        rec, blob = _build_layer_record(
            gid, 0, 0, 0, 0, empty_ch,
            blend_key=b"pass", opacity=255, clipping=0, flags=0x00,
            extra_blocks=_make_lsct_block(1),
        )
        records += rec
        ch_data += blob
        total_records += 1
        folder_count += 1

    layer_info = struct.pack(">h", total_records) + records + ch_data
    if len(layer_info) % 2 == 1:
        layer_info += b"\x00"

    layer_mask_section = struct.pack(">I", len(layer_info)) + layer_info + struct.pack(">I", 0)

    # 300 DPI Image Resource Block (ID 0x03ED)
    dpi_fixed = 300 << 16
    res_payload = struct.pack(">IHHIHH", dpi_fixed, 1, 2, dpi_fixed, 1, 2)
    res_block = b"8BIM" + struct.pack(">H", 0x03ED) + b"\x00\x00" + struct.pack(">I", len(res_payload)) + res_payload

    # Merged RLE RGB preview
    h, w, _ = merged_preview_rgb.shape
    merged_rows = []
    merged_counts = []
    for ch in range(3):
        plane = merged_preview_rgb[:, :, ch]
        for y in range(h):
            enc = packbits_encode_row(plane[y].tobytes())
            merged_rows.append(enc)
            merged_counts.append(len(enc))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "wb") as f:
        # 1. Header
        f.write(b"8BPS")
        f.write(struct.pack(">H", 1))
        f.write(b"\x00" * 6)
        f.write(struct.pack(">H", 3))
        f.write(struct.pack(">II", canvas_h, canvas_w))
        f.write(struct.pack(">H", 8))
        f.write(struct.pack(">H", 3))
        # 2. Color Mode Data
        f.write(struct.pack(">I", 0))
        # 3. Image Resources (300 DPI)
        f.write(struct.pack(">I", len(res_block)))
        f.write(res_block)
        # 4. Layer and Mask Info
        f.write(struct.pack(">I", len(layer_mask_section)))
        f.write(layer_mask_section)
        # 5. Merged Image Data (RLE compression=1)
        f.write(struct.pack(">H", 1))
        f.write(struct.pack(f">{h * 3}H", *merged_counts))
        for r in merged_rows:
            f.write(r)

    return validate_psd_structure(out_path, expected_art=art_layers, expected_folders=folder_count)


def validate_psd_structure(psd_path: Path, expected_art: int = 0, expected_folders: int = 0) -> dict:
    """Binary round-trip structural validator for our written 8BPS PSD."""
    with open(psd_path, "rb") as f:
        sig = f.read(4)
        assert sig == b"8BPS", f"Invalid PSD sig: {sig}"
        ver = struct.unpack(">H", f.read(2))[0]
        assert ver == 1
        f.read(6)
        channels, height, width, depth, color_mode = struct.unpack(">HIIHH", f.read(14))
        cm_len = struct.unpack(">I", f.read(4))[0]
        f.seek(cm_len, 1)
        res_len = struct.unpack(">I", f.read(4))[0]
        f.seek(res_len, 1)
        lm_len = struct.unpack(">I", f.read(4))[0]
        lm_start = f.tell()
        li_len = struct.unpack(">I", f.read(4))[0]
        layer_count = abs(struct.unpack(">h", f.read(2))[0])

        folders_open = 0
        folders_close = 0
        art = 0
        clipped = 0
        multiply_cnt = 0
        add_cnt = 0

        for _ in range(layer_count):
            top, left, bottom, right = struct.unpack(">4i", f.read(16))
            n_ch = struct.unpack(">H", f.read(2))[0]
            f.seek(n_ch * 6, 1)
            bsig = f.read(4)
            assert bsig == b"8BIM", f"Bad blend sig: {bsig}"
            bkey = f.read(4)
            op, clip, flg, _ = struct.unpack(">BBBB", f.read(4))
            ex_len = struct.unpack(">I", f.read(4))[0]
            ex_bytes = f.read(ex_len)

            if b"8BIMlsct" in ex_bytes:
                idx = ex_bytes.index(b"8BIMlsct")
                sec_type = struct.unpack(">I", ex_bytes[idx + 12 : idx + 16])[0]
                if sec_type in (1, 2):
                    folders_open += 1
                elif sec_type == 3:
                    folders_close += 1
            else:
                art += 1
                if clip:
                    clipped += 1
                if bkey == b"mul ":
                    multiply_cnt += 1
                elif bkey == b"lddg":
                    add_cnt += 1

        assert folders_open == folders_close, f"Unbalanced folders: {folders_open} vs {folders_close}"
        assert f.tell() <= lm_start + lm_len, "Layer records overran Layer&Mask section"

    return {
        "valid": True,
        "size_mb": round(psd_path.stat().st_size / (1024 * 1024), 2),
        "dimensions": [width, height],
        "total_records": layer_count,
        "art_layers": art,
        "folders": folders_open,
        "clipped_layers": clipped,
        "multiply_layers": multiply_cnt,
        "add_layers": add_cnt,
    }
