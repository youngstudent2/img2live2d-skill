"""Evaluate Cubism 5 models with the installed Core or a compatible Purism harness."""
import argparse
import ctypes as c
import json
import math
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import time


def steam_libraries():
    roots = []
    if sys.platform == "win32":
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as key:
                roots.append(Path(winreg.QueryValueEx(key, "SteamPath")[0]))
        except OSError:
            pass
    roots.extend(Path(os.environ[k]) / "Steam" for k in ("ProgramFiles(x86)", "ProgramFiles") if k in os.environ)
    for root in roots:
        yield root
        vdf = root / "steamapps/libraryfolders.vdf"
        if vdf.is_file():
            for entry in re.findall(r'"path"\s+"([^"]+)"', vdf.read_text(encoding="utf-8-sig")):
                yield Path(entry.replace("\\\\", "\\"))


def detect(core_dll=None, harness=None):
    official = core_dll or os.getenv("CUBISM_CORE_DLL")
    candidates = [Path(official)] if official else (
        lib / "steamapps/common/VTube Studio/VTube Studio_Data/Plugins/x86_64/Live2DCubismCore.dll"
        for lib in steam_libraries())
    for dll in candidates:
        if dll.is_file():
            try:
                getattr(c.CDLL(str(dll.resolve())), "csmHasMocConsistency")
            except (OSError, AttributeError):
                continue
            return {"backend": "official_cubism_core", "path": str(dll.resolve())}
    exe = harness or os.getenv("PURISM_HARNESS")
    if exe and Path(exe).is_file():
        return {"backend": "purism_harness", "path": str(Path(exe).resolve())}
    return {"backend": "none", "path": None}


def pose_blocks(file):
    blocks = re.split(r"(?m)^---[ \t]*\r?$", Path(file).read_text(encoding="utf-8-sig"))
    if len(blocks) > 1 and not blocks[-1].strip():
        blocks.pop()
    return blocks


def harness_batch(harness, model, poses, output):
    blocks = pose_blocks(poses)
    with TemporaryDirectory() as tmp:
        expanded, result = Path(tmp) / "poses.txt", Path(tmp) / "frames.pevl"
        expanded.write_text("".join("---\n" + block.strip() + "\n---\n" for block in blocks), encoding="utf-8")
        subprocess.run([harness, "eval", model, expanded, result], check=True, stdout=subprocess.PIPE)
        with result.open("rb") as src, open(output, "wb") as dest:
            magic, count, meshes = struct.unpack("<4sII", src.read(12))
            if magic != b"PEVL" or count != 2 * len(blocks):
                raise ValueError("Unexpected Purism PEVL header")
            table = src.read(4 * meshes)
            stride = 9 * meshes + 8 * sum(struct.unpack(f"<{meshes}i", table))
            dest.write(struct.pack("<4sII", magic, len(blocks), meshes) + table)
            for block in blocks:
                src.seek(stride, 1)
                frame = src.read(stride)
                if len(frame) != stride:
                    raise ValueError("Truncated Purism PEVL frame")
                dest.write(frame)
            if src.read(1):
                raise ValueError("Trailing Purism PEVL bytes")
    return {"ok": True, "poses": len(blocks), "drawables": meshes}


class Model:
    def __init__(self, dll, binary):
        self.core = c.CDLL(dll)
        p, u, i, f = c.c_void_p, c.c_uint32, c.c_int32, c.c_float
        def fn(name, result, *args):
            proc = getattr(self.core, "csm" + name)
            proc.restype, proc.argtypes = result, args
            return proc
        raw = Path(binary).read_bytes()
        self.storage = c.create_string_buffer(len(raw) + 64)
        address = (c.addressof(self.storage) + 63) & ~63
        c.memmove(address, raw, len(raw))
        self.consistent = fn("HasMocConsistency", i, p, u)(address, len(raw))
        if self.consistent != 1:
            raise ValueError("csmHasMocConsistency failed")
        self.version = fn("GetMocVersion", i, p, u)(address, len(raw))
        moc = fn("ReviveMocInPlace", p, p, u)(address, len(raw))
        if not moc:
            raise ValueError("Core could not revive model")
        size = fn("GetSizeofModel", u, p)(moc)
        self.instance = c.create_string_buffer(size + 64)
        m = fn("InitializeModelInPlace", p, p, p, u)(moc, (c.addressof(self.instance) + 63) & ~63, size)
        if not m:
            raise ValueError("Core could not initialize model")
        self.m = m
        count = fn("GetParameterCount", i, p)(m)
        def array(name, kind):
            return fn("Get" + name, c.POINTER(kind), p)(m)
        self.ids = [s.decode() for s in array("ParameterIds", c.c_char_p)[:count]]
        self.values = array("ParameterValues", f)
        self.defaults = array("ParameterDefaultValues", f)[:count]
        self.limits = list(zip(array("ParameterMinimumValues", f)[:count], array("ParameterMaximumValues", f)[:count]))
        self.parts = fn("GetPartCount", i, p)(m)
        self.nd = fn("GetDrawableCount", i, p)(m)
        self.vertices = array("DrawableVertexCounts", i)[:self.nd]
        self.indices = array("DrawableIndexCounts", i)[:self.nd]
        self.positions = array("DrawableVertexPositions", c.POINTER(f))
        self.opacity = array("DrawableOpacities", f)
        self.order = array("DrawableRenderOrders", i)
        self.flags = array("DrawableDynamicFlags", c.c_uint8)
        self.update = fn("UpdateModel", None, p)
        self.reset_flags = fn("ResetDrawableDynamicFlags", None, p)

    def frame(self, inputs):
        for k, pid in enumerate(self.ids):
            self.values[k] = inputs.get(pid, self.defaults[k])
        self.reset_flags(self.m)
        self.update(self.m)

    def write_batch(self, poses, output):
        blocks = pose_blocks(poses)
        with open(output, "wb") as stream:
            stream.write(struct.pack("<4sII", b"PEVL", len(blocks), self.nd))
            stream.write(struct.pack(f"<{self.nd}i", *self.vertices))
            for block in blocks:
                inputs = {}
                for line in block.splitlines():
                    if line.strip() and not line.lstrip().startswith("#"):
                        key, value = line.split("=", 1)
                        inputs[key.strip()] = float(value)
                # Independent bake samples must start from an evaluated rest pose.
                # Merely resetting parameter values leaves Core's deformer caches live.
                self.frame({})
                self.frame(inputs)
                stream.write(struct.pack(f"<{self.nd}f", *self.opacity[:self.nd]))
                stream.write(struct.pack(f"<{self.nd}i", *self.order[:self.nd]))
                stream.write(bytes(self.flags[:self.nd]))
                for index, n in enumerate(self.vertices):
                    stream.write(struct.pack(f"<{2*n}f", *self.positions[index][:2*n]))
        return {"ok": True, "poses": len(blocks), "drawables": self.nd}

    def bench(self, iters):
        if iters < 1:
            raise ValueError("iters must be positive")
        result = {}
        for moving, label in [(False, "Idle"), (True, "ALL_MOVING")]:
            self.frame({})
            elapsed = 0
            for t in range(iters + 30):
                if moving:
                    for i, (lo, hi) in enumerate(self.limits):
                        self.values[i] = lo + (hi-lo)*(.5+.49*math.sin(.091*t+.67*i))
                start = time.perf_counter_ns()
                self.update(self.m)
                if t >= 30:
                    elapsed += time.perf_counter_ns() - start
            result[label] = elapsed / (iters * 1e6)
        return result


def verify(backend, binary):
    if backend["backend"] == "purism_harness":
        data = json.loads(subprocess.check_output([backend["path"], "verify", binary]))
        return {**data, "backend": backend["backend"]}
    m = Model(backend["path"], binary)
    m.frame({})
    nan = sum(not all(map(math.isfinite, m.positions[i][2*j:2*j+2]))
              for i, count in enumerate(m.vertices) for j in range(count))
    return dict(valid=nan == 0, csmHasMocConsistency=m.consistent, backend=backend["backend"],
                mocVersion=m.version, parameters=len(m.ids), parts=m.parts, drawables=m.nd,
                totalVerts=sum(m.vertices), totalIndices=sum(m.indices), nanVerts=nan)


def main():
    paths = argparse.ArgumentParser(add_help=False)
    paths.add_argument("--core-dll")
    paths.add_argument("--harness")
    options, argv = paths.parse_known_args()
    parser = argparse.ArgumentParser(description=__doc__, parents=[paths])
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("detect")
    for cmd in ("verify", "eval", "bench"):
        sub = commands.add_parser(cmd)
        sub.add_argument("model")
        if cmd == "eval":
            sub.add_argument("poses")
            sub.add_argument("output")
        if cmd == "bench":
            sub.add_argument("--iters", type=int, default=200)
    args = parser.parse_args(argv)
    backend = detect(options.core_dll, options.harness)
    if args.command == "detect":
        return backend
    if not backend["path"]:
        return {"valid": False, **backend, "reason": "unverified_no_native_core"}
    if args.command == "verify":
        return verify(backend, args.model)
    if backend["backend"] == "purism_harness":
        if args.command == "eval":
            return harness_batch(backend["path"], args.model, args.poses, args.output)
        raise ValueError("bench requires official Cubism Core")
    model = Model(backend["path"], args.model)
    return model.bench(args.iters) if args.command == "bench" else model.write_batch(args.poses, args.output)


if __name__ == "__main__":
    try:
        result = main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        result = {"valid": False, "error": str(error)}
    print(json.dumps(result))
    sys.exit(int(result.get("valid") is False))
