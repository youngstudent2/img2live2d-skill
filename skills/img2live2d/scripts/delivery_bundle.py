"""Audit saved production targets and local deliverables without exporting or generating anything."""
import argparse
from hashlib import sha256
import itertools
import json
from pathlib import Path
import re
import struct
import sys
import zipfile
import zlib

from PIL import Image

import plates
import project as studio
import psd
from vts.runtime_files import portable_name, runtime_files


# The saved mode, not the currently installed tier catalog, selects the files.
MODES = {
    "cubism_psd_only": ("psd",),
    "webgl_studio_only": ("studio",),
    "vts_moc3_package": ("vts",),
    "psd_and_studio": ("psd", "studio"),
    "psd_studio_and_vts": ("psd", "studio", "vts"),
}
FLAGS = {"psd": "cubismPsd300Dpi", "studio": "webglStudio", "vts": "vtsMoc3Package"}
INVALID = (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError, SyntaxError,
           zipfile.BadZipFile, zlib.error, struct.error, EOFError, OverflowError,
           Image.DecompressionBombError, RuntimeError)


def digest(stream):
    h = sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        h.update(block)
    return h.hexdigest()


def file_hash(path):
    with path.open("rb") as stream:
        return digest(stream)


def local(root, name):
    path = root / name
    if (Path(name).anchor or ".." in Path(name).parts or ":" in str(name) or path.is_symlink()
            or not path.resolve().is_relative_to(root)):
        raise ValueError(f"Expected a project-relative file: {name}")
    return path


def read(path):
    value = json.loads(path.read_bytes())
    if not isinstance(value, dict):
        raise ValueError(f"{path.name}: expected a JSON object")
    return value


def limits(bounds):
    lo, hi = bounds
    if type(lo) is not int or type(hi) is not int or not 0 <= lo <= hi:
        raise ValueError(f"Invalid planned range: {bounds!r}")
    return lo, hi


class Bundle:
    def __init__(self, root, qa):
        self.root = root
        self.qa = qa
        self.issues, self.warnings, self.checks = [], [], {}
        self.report = dict(schemaVersion=1, command="delivery-bundle", scope="offline-artifacts",
                           issues=self.issues, warnings=self.warnings, checks=self.checks)

    def expect(self, ok, why):
        if not ok:
            self.issues.append(f"{self.section}: {why}")

    def run(self, key, check):
        self.section = key
        info = self.checks[key] = {}
        count = len(self.issues)
        try:
            check(info)
        except INVALID as exc:
            self.expect(False, f"{type(exc).__name__}: {exc}")
        info["passed"] = count == len(self.issues)
        return info["passed"]

    def file(self, name):
        return local(self.root, name)

    def plan(self, info):
        path = self.file("rig_spec.json")
        self.spec = read(path)
        self.targets = self.spec["deliverables"]
        self.selected = MODES[self.targets["mode"]]
        info.update(tier=self.spec.get("tier"), tierCatalogVersion=self.spec.get("tierCatalogVersion", 1),
                    mode=self.targets["mode"], specSha256=file_hash(path))
        self.report["mode"] = self.targets["mode"]
        for product, flag in FLAGS.items():
            if flag in self.targets:
                self.expect(self.targets[flag] is (product in self.selected), f"{flag} disagrees with mode")

    def layers(self, info):
        master = self.spec["masterImage"]
        image = self.file(master["path"])
        with Image.open(image) as source:
            size = list(source.size)
            source.verify()
        info.update(masterSize=size, masterSha256=file_hash(image))
        self.expect(size == master["size"], "Master dimensions differ from plan")
        if any(v < m for v, m in zip(sorted(size), master.get("minResolution", []))):
            self.warnings.append("Master below recommended resolution. Review fine detail at close range.")
        src = read(self.file("layers.json"))
        self.expect(size == [src["width"], src["height"]], "Layer canvas differs from master")
        layers = src["layers"]
        folders = sum(bool(k) for k, _ in itertools.groupby(row.get("group") for row in layers))
        info.update(artLayers=len(layers), folders=folders, layersSha256=file_hash(self.file("layers.json")))
        budget = self.spec["layerBudget"]
        lo, hi = limits([budget["min"], budget["max"]])
        self.expect(lo <= len(layers) <= hi, f"Art layers {len(layers)} outside {lo}..{hi}")
        lo, hi = limits(budget.get("folderRange") or [budget["folders"]] * 2)
        self.expect(lo <= folders <= hi, f"Folders {folders} outside {lo}..{hi}")
        ids = [row["id"] for row in layers]
        self.expect(bool(ids) and len(ids) == len(set(ids)), "Missing or duplicate source layers")
        for row in layers:
            self.expect(self.file(row["file"]).is_file(), f"Missing layer {row['id']}")

    def plate(self, row, task, calls, access, master):
        ident, key = row["id"], row["fingerprint"]
        if (row["status"] != "accepted" or row["job"] != f"plate_jobs/{ident}/{key}"
                or not re.fullmatch("[0-9a-f]{64}", key)):
            raise ValueError("Unaccepted or mismatched plate job")
        folder = self.file(row["job"])
        self.expect(read(local(folder, "state.json")) == row, f"{ident}: job state differs")
        request = read(local(folder, "request.json"))
        image = local(folder, "input.png").read_bytes()
        box = task.get("roi", [0, 0, *master.size])
        self.expect(request["prompt"] == task["prompt"] and request["id"] == ident
                    and request["provider"] == access["provider"]
                    and row["roi"] == request["roi"] == box and request["inputHash"] == plates.digest(image),
                    f"{ident}: stale request")
        x, y, right, bottom = box
        if not (0 <= x < right <= master.width and 0 <= y < bottom <= master.height):
            raise ValueError("Plate crop outside master")
        source = plates.load_image(image)
        self.expect(source.size == (right-x, bottom-y) and source.tobytes() == master.crop(box).tobytes(),
                    f"{ident}: source changed")
        self.expect(bool(task.get("mask")) == bool(request.get("reviewMask")), f"{ident}: mask changed")
        if task.get("mask"):
            mask = plates.load_image(self.file(task["mask"]).read_bytes()).convert("L")
            if mask.size == master.size:
                mask = mask.crop(box)
            with Image.open(local(folder, "mask.png")) as recorded:
                self.expect(mask.size == recorded.size == source.size and mask.tobytes() == recorded.tobytes(),
                            f"{ident}: mask pixels changed")
        result = local(folder, "result.png")
        result_hash = file_hash(result)
        self.expect(plates.origin_matches(row, access, image, result_hash) and row["resultHash"] == result_hash,
                    f"{ident}: stale result or missing provider receipt")
        origin = row["origin"]
        if access["provider"] == plates.NATIVE:
            count = calls.get(f"native:{origin['agent']}:{key}", 0)
        else:
            count = calls.get(f"api:{ident}:{key}:{row['attempts']}", 0)
        self.expect(count >= origin["calls"] >= 1, f"{ident}: no matching submission")
        asset = self.file(row["asset"])
        self.expect(file_hash(asset) == row["assetHash"], f"{ident}: accepted image changed")
        if row["assetHash"] != result_hash:  # Accepted images are re-encoded as PNG.
            a, b = (plates.load_image(path.read_bytes()) for path in (asset, result))
            self.expect(a.size == b.size and a.tobytes() == b.tobytes(), f"{ident}: image differs from result")

    def generation(self, info):
        gen = self.spec["generation"]
        lo, hi = limits(gen["plannedImages"])
        info.update(plannedImages=[lo, hi], planningCallsMade=gen.get("callsMade"))
        status = self.file("plate_jobs/status.json")
        ledger = self.file("plate_jobs/calls.json")
        if not status.exists() and not ledger.exists() and lo == 0:
            info.update(recordedCalls=0, accepted=0, receipts="none")
            return
        jobs, calls = read(status), read(ledger)
        if any(type(n) is not int or n < 1 for n in calls.values()):
            raise ValueError("Invalid submission counts")
        total = sum(calls.values())
        accepted = jobs["accepted"]
        info.update(recordedCalls=total, accepted=len(accepted), statusSha256=file_hash(status),
                    callsSha256=file_hash(ledger))
        self.expect(jobs["format"] == plates.VERSION and jobs["dryRun"] is False, "Invalid receipt format or dry run")
        self.expect(total == jobs["recordedCalls"] and total >= len(accepted), "Calls ledger disagrees with status")
        self.expect(total <= hi, f"{total} submissions exceed budget {hi}")
        self.expect(lo <= len(accepted) <= hi, f"Accepted images {len(accepted)} outside {lo}..{hi}")
        manifest = read(self.file(jobs["manifest"]))
        self.expect(manifest["format"] == plates.VERSION and manifest["accepted"] == accepted,
                    "Accepted images disagree with asset manifest")
        cfg = read(self.file("plates.json"))
        access, _ = plates.connection(cfg)  # Local validation only. No API call or account lookup.
        info["provider"] = access["provider"]
        self.expect(jobs["access"]["provider"] == access["provider"] and access.get("model") != "mock",
                    "Wrong or mock provider")
        self.expect(cfg["master"] == self.spec["masterImage"]["path"], "Plate master differs from plan")
        master = plates.load_image(self.file(cfg["master"]).read_bytes())
        tasks = {task["id"]: task for task in cfg["tasks"]}
        rows = {row["id"]: row for row in jobs["tasks"]}
        self.expect(len(rows) == len(jobs["tasks"]) == len(tasks) == len(cfg["tasks"])
                    and tasks.keys() == accepted.keys() == rows.keys(), "Incomplete or duplicate plate tasks")
        self.expect(len(set(accepted.values())) == len(accepted), "Duplicate accepted file")
        for ident, row in rows.items():
            self.expect(accepted.get(ident) == row.get("asset"), f"{ident}: missing accepted asset")
            try:
                self.plate(row, tasks[ident], calls, access, master)
            except INVALID as exc:
                self.expect(False, f"{ident}: {exc}")

    def psd(self, info):
        path = self.file("export/model.psd")
        info.update(psd.validate(path, self.root), sha256=file_hash(path))

    def expressions(self, names):
        spec = self.spec["expressions"]
        self.expect(len(names) == spec["count"] == len(set(names)), "Expression count or uniqueness mismatch")
        if spec.get("names"):
            self.expect(sorted(names) == sorted(spec["names"]), "Expression names differ from plan")

    def studio(self, info):
        root = self.file("web")
        path = local(root, "studio-build.json")
        manifest = read(path)
        files = manifest["files"]
        self.expect(manifest["format"] == "img2live2d-web/1" and files == studio.inventory(root),
                    "Changed, missing or untracked Studio files")
        self.expect({"index.html", "binding.js", "studio.js", "rig.json"} <= files.keys(), "Incomplete Studio")
        if "sourceHashes" in manifest:
            current = studio.source_inventory(self.root, read(self.file("layers.json")))
            self.expect(current == manifest["sourceHashes"], "Studio sources changed since build")
        else:
            self.warnings.append("Legacy Studio manifest lacks source hashes. Rebuild to bind source pixels.")
        rig = read(local(root, "rig.json"))
        info.update(buildSha256=file_hash(path), rigSha256=file_hash(local(root, "rig.json")),
                    sourceHashesRecorded="sourceHashes" in manifest, expressions=list(rig["presets"]),
                    meshes=len(rig["layers"]))
        self.expressions(rig["presets"])
        self.expect(rig["canvasSize"] == self.spec["masterImage"]["size"], "Studio canvas mismatch")
        self.expect(rig["motionRange"] == self.spec["motionRange"], "Studio motion range mismatch")
        self.expect(bool(rig["atlases"]) and set(rig["atlases"]) <= files.keys(), "Missing Studio atlas")
        if "master.png" in files:
            self.expect(files["master.png"] == self.checks["layers"].get("masterSha256"), "Stale Studio master")
        if "psd" in self.selected:
            self.expect("model.psd" in files and files["model.psd"] == self.checks["psd"].get("sha256"),
                        "Missing or stale Studio PSD")
        if self.qa:
            for command in ("studio-parity", "rig-audit", "motion-audit"):
                record = read(self.qa / command / "summary.json")
                self.expect(record["command"] == command and record["passed"] is True
                            and all(record[k] == info[k] for k in ("rigSha256", "buildSha256")),
                            f"Failed or stale {command}")
                if command == "motion-audit":
                    self.expect(record["specSha256"] == self.checks["plan"]["specSha256"]
                                and record["profileSha256"] == file_hash(self.file("qa_profile.json")),
                                "Motion take has stale spec or QA profile")
        info["takeChecked"] = self.qa is not None

    def vts_inputs(self, report):
        inputs = report["inputHashes"]
        rig_name = report.get("rigPath", "web/rig.json")
        required = {"rig_spec.json", rig_name}
        if report["plan"]["solver"] == "web_studio":
            if "studio" in self.selected:
                self.expect(rig_name == "web/rig.json", "VTS source differs from delivered Studio")
            rig = read(self.file(rig_name))
            required.add((Path(rig_name).parent / "binding.js").as_posix())
            for name in rig["atlases"]:
                required.add((Path(rig_name).parent / name).as_posix())
        if report.get("iconSource") == "master":
            required.add(self.spec["masterImage"]["path"])
        self.expect(required <= inputs.keys(), f"Missing VTS input hashes: {sorted(required - inputs.keys())}")
        for name, recorded in inputs.items():
            self.expect(file_hash(self.file(name)) == recorded, f"Stale VTS input {name}")

    def archive(self, info, report, root, model, folder):
        names = runtime_files(folder, model)
        refs = read(local(folder, model + ".model3.json"))["FileReferences"]
        presets = report["plan"]["presetNames"]
        toggles = report["plan"]["toggles"]
        names_out = [row["Name"] for row in refs["Expressions"]]
        self.expressions(presets)
        self.expect(sorted(names_out) == sorted(presets + toggles) and len(names_out) == report["expressions"],
                    "Wrong VTS expression inventory")
        if "studio" in self.selected:
            self.expect(sorted(presets) == sorted(self.checks["studio"].get("expressions", [])),
                        "VTS and Studio have different expressions")
        mode = report["mode"]
        self.expect(mode in ("face", "mouse") and mode == self.targets["vtsTrackingMode"], "Tracking mode differs")
        expected = {f"{model}/{name}": local(folder, name) for name in names}
        alt = "alt_mouse_9axis_preset" if mode == "face" else "alt_face_tracking_preset"
        for tracking in ("face", "mouse"):
            preset = local(root, f"_presets/{model}.{tracking}.vtube.json")
            doc = read(preset)
            self.expect(doc["FileReferences"]["Model"] == f"{model}.model3.json"
                        and doc["FileReferences"]["Icon"] == "icon.png", f"Broken {tracking} preset")
            self.expect(sorted(h["File"] for h in doc["Hotkeys"]) == sorted(f"{n}.exp3.json" for n in names_out),
                        f"Wrong {tracking} hotkey references")
            if tracking == mode:
                self.expect(file_hash(preset) == file_hash(local(folder, f"{model}.vtube.json")),
                            "Active preset differs from selected tracking preset")
            else:
                expected[f"{alt}/{model}.vtube.json"] = preset
        path = local(root, f"{model}_VTS_share.zip")
        recorded = report["zip"] or {}
        info.update(zipSha256=file_hash(path), zipBytes=path.stat().st_size, tracking=mode,
                    expressions=presets, toggles=toggles, textures={})
        self.expect(recorded.get("valid") is True and recorded.get("bytes") == info["zipBytes"],
                    "Missing ZIP receipt or wrong length")
        if "sha256" in recorded:
            self.expect(recorded["sha256"] == info["zipSha256"], "ZIP digest differs from build")
        else:
            self.warnings.append("Legacy ZIP lacks a build-time digest. Runtime entries compared individually.")
        with zipfile.ZipFile(path) as archive:
            members = archive.namelist()
            if len(set(members)) != len(members) or set(members) != set(expected) | {"README_VTS_IMPORT.txt"}:
                raise ValueError("Unexpected, duplicate or missing ZIP entry")
            for entry, disk in expected.items():
                if archive.getinfo(entry).file_size != disk.stat().st_size:
                    raise ValueError(f"ZIP length differs from export: {entry}")
                with archive.open(entry) as stream:  # Reading to EOF also verifies each CRC.
                    self.expect(digest(stream) == file_hash(disk), f"ZIP differs from export: {entry}")
            if archive.getinfo("README_VTS_IMPORT.txt").file_size > 8 << 20:
                raise ValueError("Unexpected import guide size")
            self.expect(bool(archive.read("README_VTS_IMPORT.txt")), "Empty import guide")
            info["crcVerified"] = True
            self.expect(bool(refs["Textures"]), "No VTS textures")
            for texture in refs["Textures"]:
                with archive.open(f"{model}/{texture}") as stream, Image.open(stream) as png:
                    width, height = png.size
                    info["textures"][texture] = [width, height]
                    self.expect(png.format == "PNG" and width == height and width in (2048, 4096)
                                and texture.startswith(f"{model}.{width}/"), f"Wrong texture format or path: {texture}")
                    self.expect(width == height == info["plannedAtlasSize"],
                                f"{texture} is {width}x{height}, planned {info['plannedAtlasSize']}")
                    if info["reportedAtlasSize"] is not None:
                        self.expect(width == info["reportedAtlasSize"], f"{texture} differs from build report")
                    png.verify()

    def vts(self, info):
        root = self.file("export/vts")
        path = local(root, "_vts_build_report.json")
        report = read(path)
        model = portable_name(report["model"])
        folder = local(root, model)
        info.update(model=model, reportSha256=file_hash(path), plannedAtlasSize=self.targets["vtsAtlasSize"],
                    reportedAtlasSize=report.get("atlasSize"), atlasSizeSource=report.get("atlasSizeSource", "unknown"),
                    offlineEvaluation=report.get("offlineEvaluation"), liveVTS=report.get("liveVTS", "not_run"))
        if info["liveVTS"] == "not_run":
            self.warnings.append("No live VTube Studio test recorded. Scope is offline export only.")
        gates, native = report["gates"], report["verification"]
        required = {"motion", "expressionInventory", "neutral", "singleAxis", "expressions", "mixed",
                    "nativeJs", "straightAlpha", "nativeBinary"}
        if report.get("physics", 0) and report["plan"]["solver"] == "web_studio":
            required.add("physics")
        self.expect(required <= gates.keys() and all(v is True for v in gates.values())
                    and not report["failed"] and not report["inactive"] and report["fullParityRequired"] is True,
                    "Incomplete or failed native motion gates")
        self.expect(info["offlineEvaluation"] == "native_moc3" and native["valid"] is True
                    and native.get("nanVerts", 0) == 0 and report["parity"]["poseCount"] > 0,
                    "Missing native .moc3 offline evaluation")
        moc = local(folder, model + ".moc3")
        info["mocSHA256"] = file_hash(moc)
        self.expect(info["mocSHA256"] == report["mocSHA256"] and moc.stat().st_size == report["mocBytes"],
                    "Native binary differs from evaluated build")
        self.archive(info, report, root, model, folder)
        self.vts_inputs(report)

    def audit(self):
        if self.run("plan", self.plan):
            self.run("layers", self.layers)
            self.run("generation", self.generation)
            for key in self.selected:
                self.run(key, getattr(self, key))
        self.report["passed"] = not self.issues
        return self.report


def audit_bundle(project, qa=None):
    """Compare actual project files to the saved spec. Visual approval is a separate check."""
    return Bundle(Path(project).resolve(), Path(qa).resolve() if qa else None).audit()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", nargs="?", choices=["delivery-bundle"])
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--qa", type=Path, help="Optional Studio take to match to this build")
    parser.add_argument("--out", type=Path, help="Save a new JSON report")
    args = parser.parse_args()
    result = audit_bundle(args.project, args.qa)
    text = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
    if args.out:
        try:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            with args.out.open("x", encoding="utf-8") as stream:
                stream.write(text + "\n")
        except OSError as exc:
            parser.error(str(exc))
    print(text)
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
