"""
General-purpose Cubism 5.0 (csmMocVersion_50, ABI v5) binary .moc3 writer.

Strictly matches BOTH official Live2D Cubism Core 5.0/5.1 (`csmHasMocConsistency`)
AND PurismCore (MIT, ABI v5):
  - Header(64B) + offsets[160](640B) + runtime scratchpad ending at 0x7C0 (1984B).
  - ID sections aligned to 4B, all other sections aligned to 64B, file size 64B-aligned.
  - Every keyform position slice in `keyform_pos` zero-padded to a 16-float (64B) SIMD stride.
  - All normal (base) keyforms laid out contiguously first, followed by BlendShape delta
    keyforms at the tail (ordered: warps -> art_meshes -> parts -> rotations).
  - Dedicated sequential color pool rows for every base keyform (mul=1, scr=0) and
    every BlendShape delta keyform (mul=0, scr=0), referenced by per-object bases and
    per-keyform row indices.
  - Unused parameter normal key-table offsets written as -1.
"""

from __future__ import annotations

import json
import math
import os
import struct
import subprocess
import sys
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

CSM_MOC_VERSION_50 = 5
CSM_PARAM_TYPE_NORMAL = 0
CSM_PARAM_TYPE_BLENDSHAPE = 1

CSM_DEFORMER_WARP = 0
CSM_DEFORMER_ROTATION = 1

CSM_FLAG_BLEND_ADD = 1 << 0
CSM_FLAG_BLEND_MUL = 1 << 1
CSM_FLAG_DOUBLE_SIDED = 1 << 2
CSM_FLAG_INVERTED_MASK = 1 << 3

DATA_BASE_V52 = 0x7C0  # 1984 bytes (64 header + 640 offsets + 1280 runtime table)
ID_SECTION_INDICES = {3, 11, 33, 50, 90}  # part/deformer/artmesh/param/glue ID arrays


def _align(offset: int, alignment: int = 64) -> int:
    rem = offset % alignment
    return offset if rem == 0 else offset + (alignment - rem)


def _pack_id(name: str) -> bytes:
    raw = name.encode("utf-8")[:63]
    return raw + b"\x00" * (64 - len(raw))


@dataclass
class Moc3Parameter:
    id: str
    min_val: float
    max_val: float
    default_val: float
    param_type: int = CSM_PARAM_TYPE_NORMAL
    keys: List[float] = field(default_factory=list)
    repeat: int = 0
    decimal_places: int = 3
    index: int = -1


@dataclass
class Moc3Part:
    id: str
    parent_part_id: Optional[str] = None
    visible: int = 1
    enable: int = 1
    draw_order: float = 500.0
    index: int = -1


@dataclass
class RotationKeyform:
    origin_x: float
    origin_y: float
    angle: float = 0.0
    scale: float = 1.0
    opacity: float = 1.0
    reflect_x: int = 0
    reflect_y: int = 0


@dataclass
class BlendShapeConstraint:
    param_id: str
    keys: Sequence[float]
    weights: Sequence[float]


@dataclass
class Moc3RotationDeformer:
    id: str
    parent_part_id: Optional[str] = None
    parent_deformer_id: Optional[str] = None
    base_angle: float = 0.0
    visible: int = 1
    enable: int = 1
    normal_axes: List[Tuple[str, List[float]]] = field(default_factory=list)
    keyforms: List[RotationKeyform] = field(default_factory=list)
    blendshapes: List[Tuple[str, List[float], int, List[RotationKeyform]]] = field(default_factory=list)
    deformer_index: int = -1
    rotation_index: int = -1
    blendshape_constraints: Dict[int, List[BlendShapeConstraint]] = field(default_factory=dict)


@dataclass
class ArtMeshKeyform:
    positions: List[float]
    opacity: float = 1.0
    draw_order: float = 500.0


@dataclass
class Moc3ArtMesh:
    id: str
    texture_no: int
    uvs: List[float]
    indices: List[int]
    parent_part_id: Optional[str] = None
    parent_deformer_id: Optional[str] = None
    blend_mode: str = "normal"
    double_sided: bool = True
    inverted_mask: bool = False
    mask_mesh_ids: List[str] = field(default_factory=list)
    visible: int = 1
    enable: int = 1
    normal_axes: List[Tuple[str, List[float]]] = field(default_factory=list)
    keyforms: List[ArtMeshKeyform] = field(default_factory=list)
    blendshapes: List[Tuple[str, List[float], int, List[ArtMeshKeyform]]] = field(default_factory=list)
    mesh_index: int = -1
    blendshape_constraints: Dict[int, List[BlendShapeConstraint]] = field(default_factory=dict)


@dataclass(frozen=True)
class Moc3Glue:
    id: str
    mesh_a: int
    mesh_b: int
    pairs: Tuple[Tuple[int, int, float], ...]


class Moc3Builder:
    """Assembles high-level Live2D primitives into a Cubism 5.0/5.1 compliant .moc3 binary."""

    def __init__(
        self,
        canvas_width: float,
        canvas_height: float,
        origin_x: Optional[float] = None,
        origin_y: Optional[float] = None,
        pix_per_unit: Optional[float] = None,
        y_reversed: bool = False,
    ) -> None:
        self.canvas_width = float(canvas_width)
        self.canvas_height = float(canvas_height)
        self.origin_x = float(canvas_width * 0.5 if origin_x is None else origin_x)
        self.origin_y = float(canvas_height * 0.5 if origin_y is None else origin_y)
        self.pix_per_unit = float(canvas_height * 0.5 if pix_per_unit is None else pix_per_unit)
        self.canvas_flag = 1 if y_reversed else 0

        self.parameters: List[Moc3Parameter] = []
        self._param_map: Dict[str, Moc3Parameter] = {}

        self.parts: List[Moc3Part] = []
        self._part_map: Dict[str, Moc3Part] = {}

        self.rotations: List[Moc3RotationDeformer] = []
        self._deformer_map: Dict[str, int] = {}

        self.meshes: List[Moc3ArtMesh] = []
        self._mesh_map: Dict[str, Moc3ArtMesh] = {}

        self.glues: Dict[str, Moc3Glue] = {}
        self._glued_vertices: set[Tuple[str, int]] = set()

    def px_to_disk(self, px: float, py: float) -> Tuple[float, float]:
        return (
            (px - self.origin_x) / self.pix_per_unit,
            (py - self.origin_y) / self.pix_per_unit,
        )

    def add_parameter(
        self,
        param_id: str,
        min_val: float,
        max_val: float,
        default_val: float,
        param_type: int = CSM_PARAM_TYPE_NORMAL,
        keys: Optional[Sequence[float]] = None,
        repeat: int = 0,
        decimal_places: int = 3,
    ) -> Moc3Parameter:
        if param_id in self._param_map:
            raise ValueError(f"Duplicate parameter id: {param_id}")
        if keys is None:
            if min_val < default_val < max_val:
                klist = [float(min_val), float(default_val), float(max_val)]
            elif min_val == max_val:
                klist = [float(min_val)]
            else:
                klist = [float(min_val), float(max_val)]
        else:
            klist = [float(k) for k in keys]
        p = Moc3Parameter(
            id=param_id,
            min_val=float(min_val),
            max_val=float(max_val),
            default_val=float(default_val),
            param_type=int(param_type),
            keys=klist,
            repeat=int(repeat),
            decimal_places=int(decimal_places),
        )
        p.index = len(self.parameters)
        self.parameters.append(p)
        self._param_map[param_id] = p
        return p

    def add_part(
        self,
        part_id: str,
        parent_part_id: Optional[str] = None,
        visible: int = 1,
        enable: int = 1,
        draw_order: float = 500.0,
    ) -> Moc3Part:
        if part_id in self._part_map:
            raise ValueError(f"Duplicate part id: {part_id}")
        if parent_part_id is not None and parent_part_id not in self._part_map:
            raise ValueError(f"Parent part must be added before child: {parent_part_id} -> {part_id}")
        part = Moc3Part(
            id=part_id,
            parent_part_id=parent_part_id,
            visible=visible,
            enable=enable,
            draw_order=float(draw_order),
        )
        part.index = len(self.parts)
        self.parts.append(part)
        self._part_map[part_id] = part
        return part

    def add_rotation_deformer(self, rot: Moc3RotationDeformer) -> Moc3RotationDeformer:
        if rot.id in self._deformer_map:
            raise ValueError(f"Duplicate deformer id: {rot.id}")
        if rot.parent_deformer_id is not None and rot.parent_deformer_id not in self._deformer_map:
            raise ValueError(f"Parent deformer must be added before child: {rot.parent_deformer_id} -> {rot.id}")
        if rot.parent_part_id is not None and rot.parent_part_id not in self._part_map:
            raise ValueError(f"Unknown parent part {rot.parent_part_id} on deformer {rot.id}")
        expected_kf = 1
        for pid, kvals in rot.normal_axes:
            if pid not in self._param_map:
                raise ValueError(f"Unknown parameter {pid} on rotation {rot.id}")
            if self._param_map[pid].param_type != CSM_PARAM_TYPE_NORMAL:
                raise ValueError(f"Parameter {pid} is BlendShape, cannot bind as normal axis on {rot.id}")
            if len(kvals) < 2:
                raise ValueError(f"Normal axis {pid} on {rot.id} must have >= 2 keys")
            expected_kf *= len(kvals)
        if len(rot.keyforms) != expected_kf:
            raise ValueError(f"Rotation {rot.id}: expected {expected_kf} keyforms, got {len(rot.keyforms)}")

        rot.rotation_index = len(self.rotations)
        rot.deformer_index = len(self.rotations)
        self.rotations.append(rot)
        self._deformer_map[rot.id] = rot.deformer_index
        return rot

    def add_art_mesh(self, mesh: Moc3ArtMesh) -> Moc3ArtMesh:
        if mesh.id in self._mesh_map:
            raise ValueError(f"Duplicate art mesh id: {mesh.id}")
        if mesh.parent_part_id is not None and mesh.parent_part_id not in self._part_map:
            raise ValueError(f"Unknown parent part {mesh.parent_part_id} on mesh {mesh.id}")
        if mesh.parent_deformer_id is not None and mesh.parent_deformer_id not in self._deformer_map:
            raise ValueError(f"Unknown parent deformer {mesh.parent_deformer_id} on mesh {mesh.id}")
        vcount = len(mesh.uvs) // 2
        if len(mesh.uvs) != vcount * 2 or vcount <= 0:
            raise ValueError(f"Mesh {mesh.id} has invalid UV array length {len(mesh.uvs)}")
        expected_kf = 1
        for pid, kvals in mesh.normal_axes:
            if pid not in self._param_map:
                raise ValueError(f"Unknown parameter {pid} on mesh {mesh.id}")
            if self._param_map[pid].param_type != CSM_PARAM_TYPE_NORMAL:
                raise ValueError(f"Parameter {pid} is BlendShape, cannot bind as normal axis on {mesh.id}")
            if len(kvals) < 2:
                raise ValueError(f"Normal axis {pid} on {mesh.id} must have >= 2 keys")
            expected_kf *= len(kvals)
        if len(mesh.keyforms) != expected_kf:
            raise ValueError(f"Mesh {mesh.id}: expected {expected_kf} keyforms, got {len(mesh.keyforms)}")
        for kfi, kf in enumerate(mesh.keyforms):
            if len(kf.positions) != vcount * 2:
                raise ValueError(
                    f"Mesh {mesh.id} keyform {kfi}: expected {vcount*2} pos floats, got {len(kf.positions)}"
                )
        mesh.mesh_index = len(self.meshes)
        self.meshes.append(mesh)
        self._mesh_map[mesh.id] = mesh
        return mesh

    def add_glue(
        self, id: str, mesh_a: str, mesh_b: str, pairs: Sequence[Tuple[int, int, float]]
    ) -> Moc3Glue:
        """Join two registered meshes at full intensity after deformation.

        Each (vertex_a, vertex_b, weight_b) pins both vertices to
        (1 - weight_b) * A + weight_b * B. A vertex has one partner so
        applying one seam cannot silently move an earlier seam apart.
        """
        if not isinstance(id, str) or not id or "\x00" in id or len(id.encode("utf-8")) > 63:
            raise ValueError("Glue id must fit a nonempty 63-byte string")
        if id in self.glues:
            raise ValueError(f"Duplicate glue id: {id}")
        if mesh_a == mesh_b or mesh_a not in self._mesh_map or mesh_b not in self._mesh_map:
            raise ValueError(f"Glue {id} needs two distinct registered meshes")
        a, b = self._mesh_map[mesh_a], self._mesh_map[mesh_b]
        used = set()
        checked = []
        for ia, ib, w in pairs:
            for mesh, index in ((a, ia), (b, ib)):
                if type(index) is not int or not 0 <= index < min(65536, len(mesh.uvs) // 2):
                    raise ValueError(f"Glue {id}: invalid vertex {mesh.id}[{index}]")
                vertex = (mesh.id, index)
                if vertex in used or vertex in self._glued_vertices:
                    raise ValueError(f"Glue {id}: vertex {mesh.id}[{index}] already has a partner")
                used.add(vertex)
            if type(w) not in (float, int) or not 0 <= w <= 1:
                raise ValueError(f"Glue {id}: weight_b must be in [0, 1]")
            checked.append((ia, ib, float(w)))
        if not checked:
            raise ValueError(f"Glue {id} has no vertex pairs")
        glue = Moc3Glue(id, a.mesh_index, b.mesh_index, tuple(checked))
        self.glues[id] = glue
        self._glued_vertices.update(used)
        return glue

    def build(self) -> bytes:
        # ------------------------------------------------------------------
        # 1. Deduplicate normal key_tables and blend_key_tables per parameter
        # ------------------------------------------------------------------
        param_normal_key_sets: List[Dict[Tuple[float, ...], int]] = [{} for _ in self.parameters]
        param_blend_key_sets: List[Dict[Tuple[Tuple[float, ...], int], int]] = [{} for _ in self.parameters]

        def reg_normal_axis(pid: str, kvals: Sequence[float]) -> None:
            p = self._param_map[pid]
            param_normal_key_sets[p.index].setdefault(tuple(float(k) for k in kvals), -1)

        def reg_blend_axis(pid: str, kvals: Sequence[float], base_idx: int) -> None:
            p = self._param_map[pid]
            if p.param_type != CSM_PARAM_TYPE_BLENDSHAPE:
                raise ValueError(f"Parameter {pid} must have param_type=BlendShape to be used in blendshapes")
            param_blend_key_sets[p.index].setdefault((tuple(float(k) for k in kvals), int(base_idx)), -1)

        for r in self.rotations:
            for pid, kvals in r.normal_axes:
                reg_normal_axis(pid, kvals)
            for pid, kvals, base_idx, _ in r.blendshapes:
                reg_blend_axis(pid, kvals, base_idx)

        for m in self.meshes:
            for pid, kvals in m.normal_axes:
                reg_normal_axis(pid, kvals)
            for pid, kvals, base_idx, _ in m.blendshapes:
                reg_blend_axis(pid, kvals, base_idx)

        keys_pool: List[float] = []

        # Normal key tables (keys region 1)
        key_table_keys_off: List[int] = []
        key_table_keys_len: List[int] = []
        param_kt_off: List[int] = []
        param_kt_len: List[int] = []

        for pi, p in enumerate(self.parameters):
            start_kt = len(key_table_keys_off)
            for kt_tuple in list(param_normal_key_sets[pi].keys()):
                kt_idx = len(key_table_keys_off)
                param_normal_key_sets[pi][kt_tuple] = kt_idx
                k_off = len(keys_pool)
                keys_pool.extend(kt_tuple)
                key_table_keys_off.append(k_off)
                key_table_keys_len.append(len(kt_tuple))
            cnt_kt = len(key_table_keys_off) - start_kt
            # Official Cubism writes -1 when a parameter has 0 normal key tables!
            param_kt_off.append(start_kt if cnt_kt > 0 else -1)
            param_kt_len.append(cnt_kt)

        # BlendShape key tables (keys region 2)
        bkt_keys_off: List[int] = []
        bkt_keys_len: List[int] = []
        bkt_base_idx: List[int] = []
        param_bkt_off: List[int] = []
        param_bkt_len: List[int] = []

        for pi, p in enumerate(self.parameters):
            start_bkt = len(bkt_keys_off)
            for (kt_tuple, base_idx) in list(param_blend_key_sets[pi].keys()):
                bkt_idx = len(bkt_keys_off)
                param_blend_key_sets[pi][(kt_tuple, base_idx)] = bkt_idx
                k_off = len(keys_pool)
                keys_pool.extend(kt_tuple)
                bkt_keys_off.append(k_off)
                bkt_keys_len.append(len(kt_tuple))
                bkt_base_idx.append(base_idx)
            cnt_bkt = len(bkt_keys_off) - start_bkt
            if cnt_bkt > 0:
                param_bkt_off.append(start_bkt)
            else:
                param_bkt_off.append(-1 if p.param_type == CSM_PARAM_TYPE_BLENDSHAPE else 0)
            param_bkt_len.append(cnt_bkt)

        # Canonical per-parameter union keys (keys region 3, v4.2+ param_keys_src)
        param_canon_keys_off: List[int] = []
        param_canon_keys_len: List[int] = []
        for p in self.parameters:
            k_off = len(keys_pool)
            keys_pool.extend(p.keys)
            param_canon_keys_off.append(k_off)
            param_canon_keys_len.append(len(p.keys))

        # ------------------------------------------------------------------
        # 2. Normal bindings table (binding[0] = empty static binding)
        # ------------------------------------------------------------------
        binding_kt_idx_off: List[int] = [0]
        binding_kt_idx_len: List[int] = [0]
        key_table_idx_pool: List[int] = []
        binding_cache: Dict[Tuple[int, ...], int] = {(): 0}

        def get_binding(normal_axes: Sequence[Tuple[str, Sequence[float]]]) -> int:
            kt_ids: List[int] = []
            for pid, kvals in normal_axes:
                pi = self._param_map[pid].index
                kt_ids.append(param_normal_key_sets[pi][tuple(float(k) for k in kvals)])
            key = tuple(kt_ids)
            if key in binding_cache:
                return binding_cache[key]
            b_idx = len(binding_kt_idx_off)
            off = len(key_table_idx_pool)
            key_table_idx_pool.extend(kt_ids)
            binding_kt_idx_off.append(off)
            binding_kt_idx_len.append(len(kt_ids))
            binding_cache[key] = b_idx
            return b_idx

        # ------------------------------------------------------------------
        # 3. Pass A: Emit ALL base (normal) keyforms contiguously FIRST
        #    and allocate dedicated sequential color rows!
        # ------------------------------------------------------------------
        mul_r: List[float] = []
        mul_g: List[float] = []
        mul_b: List[float] = []
        scr_r: List[float] = []
        scr_g: List[float] = []
        scr_b: List[float] = []

        def add_base_color() -> int:
            idx = len(mul_r)
            mul_r.append(1.0); mul_g.append(1.0); mul_b.append(1.0)
            scr_r.append(0.0); scr_g.append(0.0); scr_b.append(0.0)
            return idx

        def add_delta_color() -> int:
            idx = len(mul_r)
            mul_r.append(0.0); mul_g.append(0.0); mul_b.append(0.0)
            scr_r.append(0.0); scr_g.append(0.0); scr_b.append(0.0)
            return idx

        # Parts (base)
        part_binding_idx: List[int] = []
        part_kf_off: List[int] = []
        part_kf_len: List[int] = []
        part_visible: List[int] = []
        part_enable: List[int] = []
        part_parent_idx: List[int] = []
        part_kf_draw_order: List[float] = []

        for pt in self.parts:
            part_binding_idx.append(0)
            part_kf_off.append(len(part_kf_draw_order))
            part_kf_len.append(1)
            part_visible.append(pt.visible)
            part_enable.append(pt.enable)
            part_parent_idx.append(-1 if pt.parent_part_id is None else self._part_map[pt.parent_part_id].index)
            part_kf_draw_order.append(pt.draw_order)

        # Deformers & Rotations (base)
        def_ids: List[str] = []
        def_binding_idx: List[int] = []
        def_visible: List[int] = []
        def_enable: List[int] = []
        def_parent_part: List[int] = []
        def_parent_def: List[int] = []
        def_type: List[int] = []
        def_local_idx: List[int] = []

        rot_binding_idx: List[int] = []
        rot_kf_off: List[int] = []
        rot_kf_len: List[int] = []
        rot_base_angle: List[float] = []
        rot_key_color_off: List[int] = []

        rot_kf_opacity: List[float] = []
        rot_kf_angle: List[float] = []
        rot_kf_ox: List[float] = []
        rot_kf_oy: List[float] = []
        rot_kf_scale: List[float] = []
        rot_kf_rx: List[int] = []
        rot_kf_ry: List[int] = []
        rot_kf_color_row: List[int] = []

        for r in self.rotations:
            b_idx = get_binding(r.normal_axes)
            def_ids.append(r.id)
            def_binding_idx.append(b_idx)
            def_visible.append(r.visible)
            def_enable.append(r.enable)
            def_parent_part.append(-1 if r.parent_part_id is None else self._part_map[r.parent_part_id].index)
            def_parent_def.append(-1 if r.parent_deformer_id is None else self._deformer_map[r.parent_deformer_id])
            def_type.append(CSM_DEFORMER_ROTATION)
            def_local_idx.append(r.rotation_index)

            rot_binding_idx.append(b_idx)
            rot_kf_off.append(len(rot_kf_opacity))
            rot_kf_len.append(len(r.keyforms))
            rot_base_angle.append(r.base_angle)
            rot_key_color_off.append(len(mul_r))

            for kf in r.keyforms:
                rot_kf_opacity.append(kf.opacity)
                rot_kf_angle.append(kf.angle)
                rot_kf_ox.append(kf.origin_x)
                rot_kf_oy.append(kf.origin_y)
                rot_kf_scale.append(kf.scale)
                rot_kf_rx.append(kf.reflect_x)
                rot_kf_ry.append(kf.reflect_y)
                rot_kf_color_row.append(add_base_color())

        # ArtMeshes (base)
        am_binding_idx: List[int] = []
        am_kf_off: List[int] = []
        am_kf_len: List[int] = []
        am_key_color_off: List[int] = []
        am_visible: List[int] = []
        am_enable: List[int] = []
        am_parent_part: List[int] = []
        am_parent_def: List[int] = []
        am_texture_no: List[int] = []
        am_flag: List[int] = []
        am_vcount: List[int] = []
        am_uv_off: List[int] = []
        am_idx_off: List[int] = []
        am_idx_len: List[int] = []
        am_mask_off: List[int] = []
        am_mask_len: List[int] = []

        am_kf_opacity: List[float] = []
        am_kf_draw_order: List[float] = []
        am_kf_pos_off: List[int] = []
        am_kf_color_row: List[int] = []

        keyform_pos_pool = bytearray()
        position_offsets: Dict[bytes, int] = {}

        def store_positions(values: Sequence[float]) -> int:
            # Identical float32 rows can share an immutable xy slice. Color rows
            # still have their original, per-keyform sequential indices.
            packed = struct.pack(f"<{len(values)}f", *values)
            if packed not in position_offsets:
                position_offsets[packed] = len(keyform_pos_pool) // 4
                keyform_pos_pool.extend(packed)
                keyform_pos_pool.extend(bytes((-len(packed)) % 64))
            return position_offsets[packed]
        uv_pool: List[float] = []
        idx_pool: List[int] = []
        mask_pool: List[int] = []

        min_draw_order = 1000
        max_draw_order = 0

        for m in self.meshes:
            b_idx = get_binding(m.normal_axes)
            vcount = len(m.uvs) // 2

            am_binding_idx.append(b_idx)
            am_kf_off.append(len(am_kf_opacity))
            am_kf_len.append(len(m.keyforms))
            am_key_color_off.append(len(mul_r))

            am_visible.append(m.visible)
            am_enable.append(m.enable)
            am_parent_part.append(-1 if m.parent_part_id is None else self._part_map[m.parent_part_id].index)
            am_parent_def.append(-1 if m.parent_deformer_id is None else self._deformer_map[m.parent_deformer_id])
            am_texture_no.append(m.texture_no)

            flg = 0
            if m.blend_mode == "add":
                flg |= CSM_FLAG_BLEND_ADD
            elif m.blend_mode == "multiply":
                flg |= CSM_FLAG_BLEND_MUL
            if m.double_sided:
                flg |= CSM_FLAG_DOUBLE_SIDED
            if m.inverted_mask:
                flg |= CSM_FLAG_INVERTED_MASK
            am_flag.append(flg)

            am_vcount.append(vcount)
            am_uv_off.append(len(uv_pool))
            uv_pool.extend(m.uvs)

            am_idx_off.append(len(idx_pool))
            am_idx_len.append(len(m.indices))
            idx_pool.extend(m.indices)

            if m.mask_mesh_ids:
                am_mask_off.append(len(mask_pool))
                for mid in m.mask_mesh_ids:
                    if mid not in self._mesh_map:
                        raise ValueError(f"Mesh {m.id} references unknown mask mesh {mid}")
                    mask_pool.append(self._mesh_map[mid].mesh_index)
                am_mask_len.append(len(m.mask_mesh_ids))
            else:
                am_mask_off.append(0)
                am_mask_len.append(0)

            for kf in m.keyforms:
                pos_off = store_positions(kf.positions)
                am_kf_opacity.append(max(0.0, min(1.0, kf.opacity)))
                am_kf_draw_order.append(max(0.0, min(1000.0, kf.draw_order)))
                am_kf_pos_off.append(pos_off)
                am_kf_color_row.append(add_base_color())
                d_int = int(kf.draw_order + 0.001)
                if d_int < min_draw_order:
                    min_draw_order = d_int
                if d_int > max_draw_order:
                    max_draw_order = d_int

        # ------------------------------------------------------------------
        # 4. Pass B: Append ALL BlendShape delta keyforms at the tail!
        #    Global record order: (warps=0) -> art_meshes -> (parts=0) -> rotations
        # ------------------------------------------------------------------
        bb_kt_idx: List[int] = []
        bb_key_bs_off: List[int] = []
        bb_key_bs_len: List[int] = []
        bb_constr_off: List[int] = []
        bb_constr_len: List[int] = []

        constraint_indices: List[int] = []
        constraint_parameters: List[int] = []
        constraint_offsets: List[int] = []
        constraint_lengths: List[int] = []
        constraint_keys: List[float] = []
        constraint_weights: List[float] = []
        constraint_ids = {}

        def append_constraints(items: Sequence[BlendShapeConstraint]) -> None:
            bb_constr_off.append(len(constraint_indices) if items else 0)
            bb_constr_len.append(len(items))
            for item in items:
                param = self._param_map[item.param_id]
                keys = tuple(item.keys)
                weights = tuple(item.weights)
                if (not keys or len(keys) != len(weights) or
                        not all(param.min_val <= v <= param.max_val for v in keys) or
                        any(a >= b for a, b in zip(keys, keys[1:])) or
                        not all(0.0 <= v <= 1.0 for v in weights)):
                    raise ValueError(f"Invalid BlendShape constraint keys/weights on {item.param_id}")
                key = (param.index, keys, weights)
                if key not in constraint_ids:
                    constraint_ids[key] = len(constraint_parameters)
                    constraint_parameters.append(param.index)
                    constraint_offsets.append(len(constraint_keys))
                    constraint_lengths.append(len(keys))
                    constraint_keys.extend(keys)
                    constraint_weights.extend(weights)
                constraint_indices.append(constraint_ids[key])

        bs_am_target: List[int] = []
        bs_am_bb_off: List[int] = []
        bs_am_bb_len: List[int] = []

        for m in self.meshes:
            if not m.blendshapes:
                continue
            vcount = len(m.uvs) // 2
            bb_start = len(bb_kt_idx)
            for binding_index, (pid, kvals, base_idx, deltas) in enumerate(m.blendshapes):
                if len(deltas) != len(kvals):
                    raise ValueError(f"Mesh {m.id} BS {pid}: len(deltas) != len(kvals)")
                pi = self._param_map[pid].index
                bkt_idx = param_blend_key_sets[pi][(tuple(float(k) for k in kvals), int(base_idx))]
                bs_kf_start = len(am_kf_opacity)
                for dkf in deltas:
                    if len(dkf.positions) != vcount * 2:
                        raise ValueError(
                            f"Mesh {m.id} BS {pid}: expected {vcount*2} delta floats, got {len(dkf.positions)}"
                        )
                    pos_off = store_positions(dkf.positions)
                    am_kf_opacity.append(dkf.opacity)
                    am_kf_draw_order.append(dkf.draw_order)
                    am_kf_pos_off.append(pos_off)
                    am_kf_color_row.append(add_delta_color())
                bb_kt_idx.append(bkt_idx)
                bb_key_bs_off.append(bs_kf_start)
                bb_key_bs_len.append(len(deltas))
                append_constraints(m.blendshape_constraints.get(binding_index, ()))
            bs_am_target.append(m.mesh_index)
            bs_am_bb_off.append(bb_start)
            bs_am_bb_len.append(len(m.blendshapes))

        bs_rot_target: List[int] = []
        bs_rot_bb_off: List[int] = []
        bs_rot_bb_len: List[int] = []

        for r in self.rotations:
            if not r.blendshapes:
                continue
            bb_start = len(bb_kt_idx)
            for binding_index, (pid, kvals, base_idx, deltas) in enumerate(r.blendshapes):
                if len(deltas) != len(kvals):
                    raise ValueError(f"Rotation {r.id} BS {pid}: len(deltas) != len(kvals)")
                pi = self._param_map[pid].index
                bkt_idx = param_blend_key_sets[pi][(tuple(float(k) for k in kvals), int(base_idx))]
                bs_kf_start = len(rot_kf_opacity)
                for dkf in deltas:
                    rot_kf_opacity.append(dkf.opacity)
                    rot_kf_angle.append(dkf.angle)
                    rot_kf_ox.append(dkf.origin_x)
                    rot_kf_oy.append(dkf.origin_y)
                    rot_kf_scale.append(dkf.scale)
                    rot_kf_rx.append(0)
                    rot_kf_ry.append(0)
                    rot_kf_color_row.append(add_delta_color())
                bb_kt_idx.append(bkt_idx)
                bb_key_bs_off.append(bs_kf_start)
                bb_key_bs_len.append(len(deltas))
                append_constraints(r.blendshape_constraints.get(binding_index, ()))
            bs_rot_target.append(r.rotation_index)
            bs_rot_bb_off.append(bb_start)
            bs_rot_bb_len.append(len(r.blendshapes))

        if max_draw_order < min_draw_order:
            min_draw_order = 0
            max_draw_order = 1000
        else:
            min_draw_order = min(0, min_draw_order)
            max_draw_order = max(1000, max_draw_order)

        draw_group_obj_off = [0]
        draw_group_obj_len = [len(self.meshes)]
        draw_group_total = [len(self.meshes)]
        draw_group_max = [max_draw_order]
        draw_group_min = [min_draw_order]

        draw_item_type = [0] * len(self.meshes)
        draw_item_idx = list(range(len(self.meshes)))
        draw_item_self_grp = [-1] * len(self.meshes)

        # Each pair occupies two glue_info entries. Core moves A toward B
        # by the first weight and B toward A by the second.
        glues = list(self.glues.values())
        glue_off: List[int] = []
        glue_pos: List[int] = []
        glue_weight: List[float] = []
        for glue in glues:
            glue_off.append(len(glue_pos))
            for ia, ib, w in glue.pairs:
                glue_pos.extend((ia, ib))
                glue_weight.extend((w, 1 - w))

        n_colors = len(mul_r)
        assert n_colors == len(rot_kf_opacity) + len(am_kf_opacity)

        # ------------------------------------------------------------------
        # 5. CountInfo (64 x i32 for v5.0)
        # ------------------------------------------------------------------
        counts = [0] * 64
        counts[0] = len(self.parts)                 # parts
        counts[1] = len(def_ids)                    # deformers
        counts[2] = 0                               # warps
        counts[3] = len(self.rotations)             # rotations
        counts[4] = len(self.meshes)                # art_meshes
        counts[5] = len(self.parameters)            # parameters
        counts[6] = len(part_kf_draw_order)         # part_keyforms
        counts[7] = 0                               # warp_keyforms
        counts[8] = len(rot_kf_opacity)             # rotation_keyforms (base + bs)
        counts[9] = len(am_kf_opacity)              # art_mesh_keyforms (base + bs)
        counts[10] = len(keyform_pos_pool) // 4     # keyform_pos float count (16-float padded)
        counts[11] = len(key_table_idx_pool)        # key_table_idx
        counts[12] = len(binding_kt_idx_off)        # bindings
        counts[13] = len(key_table_keys_off)        # key_tables
        counts[14] = len(keys_pool)                 # keys
        counts[15] = len(uv_pool)                   # uvs
        counts[16] = len(idx_pool)                  # idx
        counts[17] = len(mask_pool)                 # masks
        counts[18] = 1                              # draw_groups
        counts[19] = len(self.meshes)               # draw_items
        counts[20] = len(glues)                     # glues
        counts[21] = len(glue_pos)                  # glue_info
        counts[22] = len(glues)                     # glue_keyforms
        counts[23] = n_colors                       # keyform_mul_colors
        counts[24] = n_colors                       # keyform_scr_colors
        counts[25] = len(bkt_keys_off)              # blend_key_tables
        counts[26] = len(bb_kt_idx)                 # blend_bindings
        counts[27] = 0                              # bs_warps
        counts[28] = len(bs_am_target)              # bs_art_meshes
        counts[29] = len(constraint_indices)
        counts[30] = len(constraint_parameters)
        counts[31] = len(constraint_keys)
        counts[32] = 0                              # bs_parts
        counts[33] = len(bs_rot_target)             # bs_rotations
        counts[34] = 0                              # bs_glues
        counts[35] = 0                              # offscreens
        counts[36] = 0                              # offscreen_keyforms
        counts[37] = 0                              # bs_offscreens

        # ------------------------------------------------------------------
        # 6. Pack all 152 v5.0 sections
        # ------------------------------------------------------------------
        def pack_i32(arr: Sequence[int]) -> bytes:
            return struct.pack(f"<{len(arr)}i", *arr) if arr else b""

        def pack_f32(arr: Sequence[float]) -> bytes:
            return struct.pack(f"<{len(arr)}f", *arr) if arr else b""

        def pack_u16(arr: Sequence[int]) -> bytes:
            return struct.pack(f"<{len(arr)}H", *arr) if arr else b""

        def pack_u8(arr: Sequence[int]) -> bytes:
            return bytes(arr)

        def pack_ptrs(count: int) -> bytes:
            return b"\x00" * (8 * count)

        def pack_ids(names: Sequence[str]) -> bytes:
            return b"".join(_pack_id(nm) for nm in names)

        canvas_bytes = struct.pack(
            "<5fB3x",
            self.pix_per_unit,
            self.origin_x,
            self.origin_y,
            self.canvas_width,
            self.canvas_height,
            self.canvas_flag,
        )

        sections: List[bytes] = [
            # --- V30 (0..100) ---
            pack_i32(counts),                                   # 0: count_info (256B)
            canvas_bytes,                                       # 1: canvas_info (24B)
            pack_ptrs(len(self.parts)),                         # 2: part_src.id_runtime
            pack_ids([p.id for p in self.parts]),               # 3: part_src.id
            pack_i32(part_binding_idx),                         # 4: part_src.binding_idx
            pack_i32(part_kf_off),                              # 5: part_src.keyform_off
            pack_i32(part_kf_len),                              # 6: part_src.key_len
            pack_i32(part_visible),                             # 7: part_src.visible
            pack_i32(part_enable),                              # 8: part_src.enable
            pack_i32(part_parent_idx),                          # 9: part_src.parent_part_idx
            pack_ptrs(len(def_ids)),                            # 10: deformer_src.id_runtime
            pack_ids(def_ids),                                  # 11: deformer_src.id
            pack_i32(def_binding_idx),                          # 12: deformer_src.binding_idx
            pack_i32(def_visible),                              # 13: deformer_src.visible
            pack_i32(def_enable),                               # 14: deformer_src.enable
            pack_i32(def_parent_part),                          # 15: deformer_src.parent_part_idx
            pack_i32(def_parent_def),                           # 16: deformer_src.parent_deformer_idx
            pack_i32(def_type),                                 # 17: deformer_src.type
            pack_i32(def_local_idx),                            # 18: deformer_src.local_idx
            b"", b"", b"", b"", b"", b"",                       # 19..24: warps
            pack_i32(rot_binding_idx),                          # 25: rotation_src.binding_idx
            pack_i32(rot_kf_off),                               # 26: rotation_src.keyform_off
            pack_i32(rot_kf_len),                               # 27: rotation_src.key_len
            pack_f32(rot_base_angle),                           # 28: rotation_src.base_angle
            pack_ptrs(len(self.meshes)),                        # 29: art_mesh_src.id_runtime
            pack_ptrs(len(self.meshes)),                        # 30: art_mesh_src.uv_runtime
            pack_ptrs(len(self.meshes)),                        # 31: art_mesh_src.pos_idx_runtime
            pack_ptrs(len(self.meshes)),                        # 32: art_mesh_src.drawable_mask_runtime
            pack_ids([m.id for m in self.meshes]),              # 33: art_mesh_src.id
            pack_i32(am_binding_idx),                           # 34: art_mesh_src.binding_idx
            pack_i32(am_kf_off),                                # 35: art_mesh_src.keyform_off
            pack_i32(am_kf_len),                                # 36: art_mesh_src.key_len
            pack_i32(am_visible),                               # 37: art_mesh_src.visible
            pack_i32(am_enable),                                # 38: art_mesh_src.enable
            pack_i32(am_parent_part),                           # 39: art_mesh_src.parent_part_idx
            pack_i32(am_parent_def),                            # 40: art_mesh_src.parent_deformer_idx
            pack_i32(am_texture_no),                            # 41: art_mesh_src.texture_no
            pack_u8(am_flag),                                   # 42: art_mesh_src.drawable_flag
            pack_i32(am_vcount),                                # 43: art_mesh_src.vertex_count
            pack_i32(am_uv_off),                                # 44: art_mesh_src.uv_off
            pack_i32(am_idx_off),                               # 45: art_mesh_src.idx_off
            pack_i32(am_idx_len),                               # 46: art_mesh_src.idx_len
            pack_i32(am_mask_off),                              # 47: art_mesh_src.mask_off
            pack_i32(am_mask_len),                              # 48: art_mesh_src.mask_len
            pack_ptrs(len(self.parameters)),                    # 49: param_src.id_runtime
            pack_ids([p.id for p in self.parameters]),          # 50: param_src.id
            pack_f32([p.max_val for p in self.parameters]),     # 51: param_src.maximum_value
            pack_f32([p.min_val for p in self.parameters]),     # 52: param_src.minimum_value
            pack_f32([p.default_val for p in self.parameters]), # 53: param_src.default_value
            pack_i32([p.repeat for p in self.parameters]),      # 54: param_src.repeat
            pack_i32([p.decimal_places for p in self.parameters]), # 55: param_src.decimal_places
            pack_i32(param_kt_off),                             # 56: param_src.key_table_off
            pack_i32(param_kt_len),                             # 57: param_src.key_table_len
            pack_f32(part_kf_draw_order),                       # 58: part_key_src.draw_order
            b"", b"",                                           # 59..60: warp_keyforms
            pack_f32(rot_kf_opacity),                           # 61: rotation_key_src.opacity
            pack_f32(rot_kf_angle),                             # 62: rotation_key_src.angle
            pack_f32(rot_kf_ox),                                # 63: rotation_key_src.origin_x
            pack_f32(rot_kf_oy),                                # 64: rotation_key_src.origin_y
            pack_f32(rot_kf_scale),                             # 65: rotation_key_src.scale
            pack_i32(rot_kf_rx),                                # 66: rotation_key_src.reflect_x
            pack_i32(rot_kf_ry),                                # 67: rotation_key_src.reflect_y
            pack_f32(am_kf_opacity),                            # 68: art_mesh_key_src.opacity
            pack_f32(am_kf_draw_order),                         # 69: art_mesh_key_src.draw_order
            pack_i32(am_kf_pos_off),                            # 70: art_mesh_key_src.key_pos_off
            bytes(keyform_pos_pool),                            # 71: key_pos_src.xy
            pack_i32(key_table_idx_pool),                       # 72: key_table_idx_src.idx
            pack_i32(binding_kt_idx_off),                       # 73: binding_src.key_table_idx_off
            pack_i32(binding_kt_idx_len),                       # 74: binding_src.key_table_idx_len
            pack_i32(key_table_keys_off),                       # 75: key_table_src.keys_off
            pack_i32(key_table_keys_len),                       # 76: key_table_src.keys_len
            pack_f32(keys_pool),                                # 77: keys_src.key
            pack_f32(uv_pool),                                  # 78: uv_src.xy
            pack_u16(idx_pool),                                 # 79: idx_src.idx
            pack_i32(mask_pool),                                # 80: mask_src.art_mesh_idx
            pack_i32(draw_group_obj_off),                       # 81: draw_group_src.obj_off
            pack_i32(draw_group_obj_len),                       # 82: draw_group_src.obj_len
            pack_i32(draw_group_total),                         # 83: draw_group_src.obj_total_count
            pack_i32(draw_group_max),                           # 84: draw_group_src.max_order
            pack_i32(draw_group_min),                           # 85: draw_group_src.min_order
            pack_i32(draw_item_type),                           # 86: draw_group_obj_src.type
            pack_i32(draw_item_idx),                            # 87: draw_group_obj_src.idx
            pack_i32(draw_item_self_grp),                       # 88: draw_group_obj_src.self_group_idx
            pack_ptrs(len(glues)),                              # 89: glue_src.id_runtime
            pack_ids([g.id for g in glues]),                    # 90: glue_src.id
            pack_i32([0] * len(glues)),                         # 91: static binding
            pack_i32(range(len(glues))),                        # 92: keyform_off
            pack_i32([1] * len(glues)),                         # 93: key_len
            pack_i32([g.mesh_a for g in glues]),                # 94: art_mesh_idx_a
            pack_i32([g.mesh_b for g in glues]),                # 95: art_mesh_idx_b
            pack_i32(glue_off),                                 # 96: info_off
            pack_i32([2 * len(g.pairs) for g in glues]),        # 97: info_len
            pack_f32(glue_weight),                              # 98: glue_info_src.weight
            pack_u16(glue_pos),                                 # 99: glue_info_src.pos_idx
            pack_f32([1.0] * len(glues)),                       # 100: glue_key_src.intensity
            # --- V33 (101) ---
            b"",                                                # 101: warp_src.quad_transform
            # --- V42 (102..136) ---
            pack_ptrs(len(self.parameters)),                    # 102: param_keys_src.key_runtime
            pack_i32(param_canon_keys_off),                     # 103: param_keys_src.keys_off
            pack_i32(param_canon_keys_len),                     # 104: param_keys_src.keys_len
            b"",                                                # 105: warp_src.key_color_off
            pack_i32(rot_key_color_off),                        # 106: rotation_src.key_color_off
            pack_i32(am_key_color_off),                         # 107: art_mesh_src.key_color_off
            pack_f32(mul_r),                                    # 108: keyform_mul_color_src.r
            pack_f32(mul_g),                                    # 109: keyform_mul_color_src.g
            pack_f32(mul_b),                                    # 110: keyform_mul_color_src.b
            pack_f32(scr_r),                                    # 111: keyform_scr_color_src.r
            pack_f32(scr_g),                                    # 112: keyform_scr_color_src.g
            pack_f32(scr_b),                                    # 113: keyform_scr_color_src.b
            pack_i32([p.param_type for p in self.parameters]),  # 114: param_src.type
            pack_i32(param_bkt_off),                            # 115: param_src.blend_key_table_off
            pack_i32(param_bkt_len),                            # 116: param_src.blend_key_table_len
            pack_i32(bkt_keys_off),                             # 117: blend_key_table_src.keys_off
            pack_i32(bkt_keys_len),                             # 118: blend_key_table_src.keys_len
            pack_i32(bkt_base_idx),                             # 119: blend_key_table_src.base_key_idx
            pack_i32(bb_kt_idx),                                # 120: blend_binding_src.key_table_idx
            pack_i32(bb_key_bs_off),                            # 121: blend_binding_src.key_bs_off
            pack_i32(bb_key_bs_len),                            # 122: blend_binding_src.key_bs_len
            pack_i32(bb_constr_off),                            # 123: blend_binding_src.bs_constraint_idx_off
            pack_i32(bb_constr_len),                            # 124: blend_binding_src.bs_constraint_idx_len
            b"", b"", b"",                                      # 125..127: bs_warp_src
            pack_i32(bs_am_target),                             # 128: bs_art_mesh_src.target_idx
            pack_i32(bs_am_bb_off),                             # 129: bs_art_mesh_src.bs_binding_off
            pack_i32(bs_am_bb_len),                             # 130: bs_art_mesh_src.bs_binding_len
            pack_i32(constraint_indices),                       # 131: blend_constraint_idx_src
            pack_i32(constraint_parameters),                    # 132: constraint parameter
            pack_i32(constraint_offsets),                       # 133: first key/weight
            pack_i32(constraint_lengths),                       # 134: key/weight count
            pack_f32(constraint_keys),                          # 135: constraint keys
            pack_f32(constraint_weights),                       # 136: constraint weights
            # --- V50 (137..151) ---
            b"", b"",                                           # 137..138: warp_key_src mul/scr
            pack_i32(rot_kf_color_row),                         # 139: rotation_key_src.key_mul_color_off
            pack_i32(rot_kf_color_row),                         # 140: rotation_key_src.key_scr_color_off
            pack_i32(am_kf_color_row),                          # 141: art_mesh_key_src.key_mul_color_off
            pack_i32(am_kf_color_row),                          # 142: art_mesh_key_src.key_scr_color_off
            b"", b"", b"",                                      # 143..145: bs_part_src
            pack_i32(bs_rot_target),                            # 146: bs_rotation_src.target_idx
            pack_i32(bs_rot_bb_off),                            # 147: bs_rotation_src.bs_binding_off
            pack_i32(bs_rot_bb_len),                            # 148: bs_rotation_src.bs_binding_len
            b"", b"", b"",                                      # 149..151: bs_glue_src
        ]
        assert len(sections) == 152, f"Expected 152 sections for v5.0, got {len(sections)}"

        # ------------------------------------------------------------------
        # 7. Frame final binary starting at 0x7C0 (1984B), matching Cubism Editor
        # ------------------------------------------------------------------
        cursor = DATA_BASE_V52
        offsets = [0] * 160
        chunks: List[Tuple[int, bytes]] = []

        for idx, payload in enumerate(sections):
            align_to = 8 if idx in ID_SECTION_INDICES else 64
            cursor = _align(cursor, align_to)
            offsets[idx] = cursor
            if payload:
                chunks.append((cursor, payload))
                cursor += len(payload)

        total_size = _align(cursor, 64)
        out = bytearray(total_size)

        out[0:4] = b"MOC3"
        out[4] = CSM_MOC_VERSION_50
        out[5] = 0
        struct.pack_into("<160I", out, 64, *offsets)

        for pos, payload in chunks:
            out[pos : pos + len(payload)] = payload

        return bytes(out)


def _run_self_test() -> None:
    b = Moc3Builder(canvas_width=2000.0, canvas_height=2000.0, origin_x=1000.0, origin_y=1000.0, pix_per_unit=1000.0)
    b.add_parameter("ParamAngleX", -30.0, 30.0, 0.0, CSM_PARAM_TYPE_NORMAL, [-30.0, 0.0, 30.0])
    b.add_parameter("ParamAngleY", -30.0, 30.0, 0.0, CSM_PARAM_TYPE_NORMAL, [-30.0, 0.0, 30.0])
    b.add_parameter("ParamAngleZ", -30.0, 30.0, 0.0, CSM_PARAM_TYPE_NORMAL, [-30.0, 0.0, 30.0])
    b.add_parameter("ParamBreath", 0.0, 1.0, 0.0, CSM_PARAM_TYPE_BLENDSHAPE, [0.0, 1.0])
    b.add_parameter("ParamBlush", 0.0, 1.0, 0.0, CSM_PARAM_TYPE_BLENDSHAPE, [0.0, 1.0])

    b.add_part("Part_Root", None, visible=1, enable=1, draw_order=500.0)
    b.add_part("Part_Head", "Part_Root", visible=1, enable=1, draw_order=500.0)

    b.add_rotation_deformer(
        Moc3RotationDeformer(
            id="D_Head_Roll",
            parent_part_id="Part_Head",
            normal_axes=[("ParamAngleZ", [-30.0, 0.0, 30.0])],
            keyforms=[
                RotationKeyform(origin_x=0.0, origin_y=0.0, angle=-30.0),
                RotationKeyform(origin_x=0.0, origin_y=0.0, angle=0.0),
                RotationKeyform(origin_x=0.0, origin_y=0.0, angle=30.0),
            ],
        )
    )

    base_quad = [-0.2, -0.2, 0.2, -0.2, 0.2, 0.2, -0.2, 0.2]
    uv_quad = [0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0]
    tri_quad = [0, 1, 2, 0, 2, 3]
    kfs_0: List[ArtMeshKeyform] = []
    for ay in [-30.0, 0.0, 30.0]:
        for ax in [-30.0, 0.0, 30.0]:
            dx = ax * 0.005
            dy = -ay * 0.005
            pts = [base_quad[i] + (dx if i % 2 == 0 else dy) for i in range(8)]
            kfs_0.append(ArtMeshKeyform(positions=pts, opacity=1.0, draw_order=500.0))

    breath_delta = [0.0, -0.05, 0.0, -0.05, 0.0, -0.05, 0.0, -0.05]
    b.add_art_mesh(
        Moc3ArtMesh(
            id="ArtMesh_Face",
            texture_no=0,
            uvs=uv_quad,
            indices=tri_quad,
            parent_part_id="Part_Head",
            parent_deformer_id="D_Head_Roll",
            normal_axes=[("ParamAngleX", [-30.0, 0.0, 30.0]), ("ParamAngleY", [-30.0, 0.0, 30.0])],
            keyforms=kfs_0,
            blendshapes=[
                (
                    "ParamBreath",
                    [0.0, 1.0],
                    0,
                    [
                        ArtMeshKeyform(positions=[0.0] * 8, opacity=0.0, draw_order=0.0),
                        ArtMeshKeyform(positions=breath_delta, opacity=0.0, draw_order=0.0),
                    ],
                )
            ],
        )
    )
    b.add_art_mesh(
        Moc3ArtMesh(
            id="ArtMesh_Blush",
            texture_no=0,
            uvs=uv_quad,
            indices=tri_quad,
            parent_part_id="Part_Head",
            parent_deformer_id="D_Head_Roll",
            blend_mode="multiply",
            mask_mesh_ids=["ArtMesh_Face"],
            keyforms=[ArtMeshKeyform(positions=list(base_quad), opacity=0.0, draw_order=510.0)],
            blendshapes=[
                (
                    "ParamBlush",
                    [0.0, 1.0],
                    0,
                    [
                        ArtMeshKeyform(positions=[0.0] * 8, opacity=0.0, draw_order=0.0),
                        ArtMeshKeyform(positions=[0.0] * 8, opacity=0.85, draw_order=0.0),
                    ],
                )
            ],
        )
    )

    moc_bytes = b.build()
    from tempfile import TemporaryDirectory
    from pathlib import Path
    from moc3_eval_bridge import detect, verify
    assert moc_bytes[:5] == b"MOC3\x05"
    with TemporaryDirectory() as tmp:
        model = Path(tmp) / "selftest.moc3"
        model.write_bytes(moc_bytes)
        backend = detect()
        if backend["path"]:
            assert verify(backend, model)["valid"]
    print("[selftest] PASSED", backend["backend"])


if __name__ == "__main__" and any(s in sys.argv for s in ("--selftest", "--self-test")):
    _run_self_test()
