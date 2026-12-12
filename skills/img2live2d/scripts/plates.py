"""Prepare and review image edits. Only --execute submits edits. --probe reads model metadata."""
import argparse
import base64
import binascii
from contextlib import contextmanager
from hashlib import sha256
from http.client import HTTPException
import io
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from urllib import request, error, parse

from PIL import Image, ImageOps

VERSION = "img2live2d-plates-v1"
MAX_BYTES = 64 * 1024 * 1024
COMMANDS = ["check-access", "generate", "validate-plate", "retry", "resume"]


def digest(data):
    return sha256(data).hexdigest()


def encode(obj):
    return (json.dumps(obj, sort_keys=True, indent=2, ensure_ascii=False) + "\n").encode()


def read(path):
    return json.loads(path.read_bytes())


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        f.write(data if isinstance(data, bytes) else encode(data))
    try:
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def local(root, name):
    if Path(name).is_absolute() or ".." in Path(name).parts:
        raise ValueError("Use relative paths inside the project.")
    path = (root / name).resolve()
    if not path.is_relative_to(root):
        raise ValueError("All plate paths must stay in the project.")
    return path


@contextmanager
def project_lock(root):
    # OS locks release on process exit, even after an interrupted request.
    path = local(root, "plate_jobs/.lock")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as handle:
        try:
            if os.name == "nt":
                import msvcrt
                if not handle.tell():
                    handle.write(b"0")
                    handle.flush()
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise ValueError("Another plate command is active. Wait before retrying.")
        yield


def png(image):
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return buf.getvalue()


def load_image(data):
    if len(data) > MAX_BYTES:
        raise ValueError("image_too_large")
    with Image.open(io.BytesIO(data)) as im:
        if im.width * im.height > 40_000_000:
            raise ValueError("image_too_large")
        im.verify()
    with Image.open(io.BytesIO(data)) as im:
        return ImageOps.exif_transpose(im).convert("RGBA")


def connection(cfg):
    route = cfg.get("route", "antigravity")
    if route == "antigravity":
        return {"route": route, "verified": False, "handoff": True}, None
    if route != "api":
        raise ValueError("route must be antigravity or api")
    api = cfg.get("api", {})
    if not isinstance(api, dict) or set(api) - {"endpoint", "model", "keyEnv"}:
        raise ValueError("Use api.endpoint, api.model and api.keyEnv only. Never save a key in JSON.")
    model, url = api.get("model", ""), api.get("endpoint", "")
    env = api.get("keyEnv", "NB3_API_KEY")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", model) or model in (".", ".."):
        raise ValueError("Provide the service's exact model ID in api.model.")
    if env not in ("NB3_API_KEY", "GEMINI_API_KEY"):
        raise ValueError("api.keyEnv must name NB3_API_KEY or GEMINI_API_KEY.")
    url = url.replace("{model}", model)
    parsed = parse.urlsplit(url)
    loopback = parsed.hostname in ("127.0.0.1", "::1", "localhost")
    if (not parsed.hostname or parsed.username is not None or parsed.query or parsed.fragment
            or any(c.isspace() for c in url) or "\\" in url
            or (parsed.scheme != "https" and not (loopback and parsed.scheme == "http"))
            or not parsed.path.endswith("/" + model + ":generateContent")):
        raise ValueError("Use an HTTPS endpoint ending /{model}:generateContent without credentials or query.")
    return {"route": route, "model": model, "host": parsed.hostname, "keyEnv": env,
            "keyPresent": bool(os.getenv(env)), "verified": False}, url


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def exchange(url, env, payload=None):
    try:
        req = request.Request(url, data=None if payload is None else encode(payload), headers={
            "Content-Type": "application/json", "x-goog-api-key": os.environ[env]})
        with request.build_opener(NoRedirect).open(req, timeout=120) as response:
            raw = response.read(MAX_BYTES + 1)
    except error.HTTPError as exc:
        kind = {401: "authentication", 403: "permission", 404: "model_or_endpoint",
                429: "rate_or_quota"}.get(exc.code, "provider" if exc.code >= 500 else "request")
        return None, kind, exc.code
    except (OSError, ValueError, HTTPException):
        return None, "transport_uncertain", None
    # Do not persist or print response text, request bodies, keys or provider errors.
    try:
        if len(raw) > MAX_BYTES:
            return None, "response_too_large", None
        data = json.loads(raw)
        if not isinstance(data, dict):
            return None, "invalid_response", None
        return data, None, None
    except ValueError:
        return None, "invalid_response", None


def check_access(access, url, probe):
    report = {"access": access, "sent": 0}
    if url and not access["keyPresent"]:
        return dict(report, error="missing_key"), 1
    if not probe:
        return report, 0
    if not url:
        raise ValueError("Only the API route supports a model metadata probe.")
    report.update(sent=1, method="GET", generationVerified=False)
    data, failure, code = exchange(url.removesuffix(":generateContent"), access["keyEnv"])
    if failure:
        return dict(report, error=failure, httpStatus=code), 1
    visible = data.get("name") == "models/" + access["model"]
    methods = data.get("supportedGenerationMethods", [])
    supported = isinstance(methods, list) and "generateContent" in methods
    report.update(modelVisible=visible, supportsGenerateContent=supported,
                  note="Model metadata does not establish image generation rights or quota.")
    return report, int(not (visible and supported))


def call_api(url, env, prompt, image):
    payload = {"contents": [{"role": "user", "parts": [
        {"text": prompt}, {"inlineData": {"mimeType": "image/png",
                                         "data": base64.b64encode(image).decode("ascii")}}]}],
        "generationConfig": {"responseModalities": ["TEXT", "IMAGE"]}}
    data, failure, code = exchange(url, env, payload)
    if failure:
        return None, failure, code
    try:
        candidates = data.get("candidates", [])
        if data.get("promptFeedback", {}).get("blockReason") or any(
                c.get("finishReason") in ("SAFETY", "IMAGE_SAFETY", "PROHIBITED_CONTENT")
                for c in candidates):
            return None, "blocked", None
        for candidate in candidates:
            for part in candidate.get("content", {}).get("parts", []):
                blob = part.get("inlineData") or part.get("inline_data")
                if blob and not part.get("thought"):
                    return base64.b64decode(blob["data"], validate=True), None, None
        return None, "no_image", None
    except (KeyError, AttributeError, TypeError, ValueError, binascii.Error):
        return None, "invalid_response", None


def measure(source, result, mask):
    """Heuristics flag changes to review, never certify art style."""
    import cv2
    import numpy as np
    if result.size != source.size:
        return {"error": "wrong_dimensions", "size": list(result.size)}
    if not result.getchannel("A").getbbox():
        return {"error": "empty_alpha"}
    scale = min(1, 768 / max(source.size))
    size = tuple(max(1, round(n * scale)) for n in source.size)
    a, b = [np.asarray(img.resize(size), dtype=np.float32) for img in (source, result)]
    editable = np.asarray(mask.resize(size)) > 127 if mask else None
    keep = ~editable if mask else np.ones(a.shape[:2], dtype=bool)
    visible = keep & (a[:, :, 3] > 160)
    metrics = {"size": list(source.size), "scope": "protected" if mask else "full_crop",
               "styleVerified": False, "flags": []}
    flags = metrics["flags"]
    if mask and not np.any(editable):
        flags.append("mask_too_small")
    elif np.abs(a - b)[editable if mask else ...].mean() < 0.5:
        flags.append("no_visible_edit")
    if not np.any(visible):
        flags.append("no_reference_pixels")
        return metrics
    lost = float((b[:, :, 3][visible] < 64).mean())
    metrics["lostAlphaFraction"] = round(lost, 5)
    if lost > .01:
        flags.append("missing_pixels")
    keep = visible & (b[:, :, 3] > 160)
    if keep.sum() < 64 or min(size) < 8:
        flags.append("insufficient_overlap")
        return metrics
    delta = np.abs(a[:, :, :3][keep].mean(0) - b[:, :, :3][keep].mean(0))
    metrics["meanChannelShift"] = delta.round(2).tolist()
    if delta.max() > 14:
        flags.append("tone_shift")
    gray = [cv2.cvtColor(x, cv2.COLOR_RGBA2GRAY) for x in (a, b)]
    details = [cv2.Laplacian(x, cv2.CV_32F)[keep].std() for x in gray]
    if details[0] > 1:
        ratio = float(details[1] / details[0])
        metrics["detailRatio"] = round(ratio, 3)
        if not .6 <= ratio <= 1.6:
            flags.append("line_detail_change")
    if min(x[keep].std() for x in gray) < 2:
        flags.append("position_unmeasurable")
    else:
        planes = [np.where(keep, x - x[keep].mean(), 0).astype(np.float32) for x in gray]
        shift, response = cv2.phaseCorrelate(*planes, cv2.createHanningWindow(size, cv2.CV_32F))
        if not np.isfinite([*shift, response]).all() or response < .15:
            flags.append("position_unmeasurable")
        else:
            metrics["shiftPx"] = [round(d / scale, 2) for d in shift]
            if max(map(abs, metrics["shiftPx"])) > 2:
                flags.append("position_shift")
    return metrics


def prepare(root, master, task, access, url):
    name, prompt = task["id"], task["prompt"]
    if not re.fullmatch(r"[\w-]{1,80}", name) or not prompt.strip():
        raise ValueError("Each task needs a simple id and a non-empty prompt.")
    box = task.get("roi", [0, 0, *master.size])
    if (len(box) != 4 or not all(type(n) is int for n in box)
            or not (0 <= box[0] < box[2] <= master.width and 0 <= box[1] < box[3] <= master.height)):
        raise ValueError("ROI outside master image.")
    source = master.crop(box)
    image, mask, stencil = png(source), None, None
    if task.get("mask"):
        mask = load_image(local(root, task["mask"]).read_bytes()).convert("L")
        if mask.size == master.size:
            mask = mask.crop(box)
        if mask.size != source.size or not mask.getbbox():
            raise ValueError("Mask must match master or crop with white editable pixels.")
        stencil = png(mask)
    fingerprint = digest(encode([VERSION, box, digest(image), prompt, digest(stencil) if stencil else None,
                                 access["route"], access.get("model"), digest((url or "").encode())]))
    folder = local(root, f"plate_jobs/{name}/{fingerprint}")
    state = folder / "state.json"
    item = read(state) if state.is_file() else {"status": "pending", "attempts": 0}
    item.update(id=name, fingerprint=fingerprint, roi=box, job=folder.relative_to(root).as_posix())
    return item, folder, source, image, mask, stencil


def process(root, data, task, args, access, url):
    item, folder, source, image, mask, stencil = data
    state = folder / "state.json"
    result = folder / "result.png"
    active = not args.id or args.id == item["id"]
    if item["status"] == "accepted":
        existing = local(root, item["asset"])
        if active and args.reject:
            item.update(status="failed", error="review_rejected")
            write(state, item)
            return item
        if existing.is_file() and digest(existing.read_bytes()) == item["assetHash"]:
            return item
        item.update(status="failed", error="asset_changed")
    if not active:
        return item
    status = item["status"]
    if status == "running":
        status = item["status"] = "uncertain"
    send = ((args.command in ("generate", "resume") and status == "pending")
            or (args.command == "retry" and (status == "failed" or
                (status == "uncertain" and args.id and not result.exists()))))
    if url and not args.execute and args.command != "validate-plate":
        return dict(item, action="would_send" if send else "skip")
    if send:
        if url and not access["keyPresent"]:
            return dict(item, status="failed", error="missing_key")
        folder.mkdir(parents=True, exist_ok=True)
        if result.exists():
            result.replace(folder / f"attempt-{item['attempts']}.png")
        write(folder / "input.png", image)
        if mask:
            write(folder / "mask.png", stencil)
        write(folder / "request.json", {"id": task["id"], "prompt": task["prompt"], "roi": item["roi"],
                                        "input": "input.png", "output": "result.png",
                                        "reviewMask": "mask.png" if mask else None})
        item = {key: item[key] for key in ("id", "job", "roi", "fingerprint", "attempts")}
        item.update(status="running" if url else "awaiting_result", attempts=item["attempts"] + 1)
        write(state, item)
        if url:
            output, reason, code = call_api(url, access["keyEnv"], task["prompt"], image)
            if reason:
                item.update(status="uncertain" if reason == "transport_uncertain" else "failed",
                            error=reason, httpStatus=code)
                write(state, item)
                return item
            write(result, output)
    if (args.command == "validate-plate" and status == "failed" and result.is_file()
            and item.get("resultHash") and digest(result.read_bytes()) != item["resultHash"]):
        # A corrected local file can be reviewed without paying for a new attempt.
        item["status"] = "awaiting_result"
        item.pop("error", None)
    if result.is_file() and item["status"] in ("awaiting_result", "review_required", "uncertain", "running"):
        raw = result.read_bytes()
        previous = item.get("resultHash")
        item["resultHash"] = digest(raw)
        try:
            outcome = load_image(raw)
            check = measure(source, outcome, mask)
        except (OSError, SyntaxError, ValueError, Image.DecompressionBombError):
            check = {"error": "invalid_image"}
        item["checks"] = check
        if check.get("error"):
            item.update(status="failed", error=check["error"])
        elif args.reject:
            item.update(status="failed", error="review_rejected")
        elif args.accept and previous == item["resultHash"] and item["status"] == "review_required":
            content = png(outcome)
            destination = "assets/plates/" + task["id"] + "-" + item["fingerprint"][:16] + ".png"
            write(local(root, destination), content)
            item.update(status="accepted", asset=destination, assetHash=digest(content))
        else:
            item["status"] = "review_required"
    elif item["status"] == "review_required":
        item.update(status="failed", error="missing_result")
    if folder.is_dir():
        write(state, item)
    return item


def run_jobs(root, cfg, access, url, args, dry):
    tasks = cfg.get("tasks")
    if not isinstance(tasks, list) or not tasks:
        raise ValueError("Provide plates.json with master and nonempty tasks.")
    ids = [t["id"] for t in tasks]
    if len(set(n.casefold() for n in ids)) != len(ids) or (args.id and args.id not in ids):
        raise ValueError("Duplicate or unknown task id.")
    master = load_image(local(root, cfg["master"]).read_bytes())
    # Validate every input before making even the first request. Keep only one crop in memory.
    for t in tasks:
        prepare(root, master, t, access, url)
    manifest = local(root, "assets/manifest.json")
    if manifest.exists() and read(manifest).get("format") != VERSION:
        manifest = local(root, "assets/plate_manifest.json")
        if manifest.exists() and read(manifest).get("format") != VERSION:
            raise ValueError("Both manifest paths already contain unrelated data.")
    records = [process(root, prepare(root, master, task, access, url), task, args, access, url)
               for task in tasks]
    accepted = {item["id"]: item["asset"] for item in records if item["status"] == "accepted"}
    report = {"format": VERSION, "access": access, "dryRun": dry, "tasks": records,
              "accepted": accepted, "manifest": manifest.relative_to(root).as_posix()}
    if not dry:
        write(manifest, {"format": VERSION, "accepted": accepted})
        write(local(root, "plate_jobs/status.json"), report)
    selected = [item for item in records if not args.id or args.id == item["id"]]
    failed = any(item["status"] in ("failed", "uncertain") for item in selected)
    if args.accept or args.reject:
        failed = any(item["status"] != ("accepted" if args.accept else "failed") for item in selected)
    return report, int(failed)


def run(args):
    root = args.project.resolve(strict=True)
    cfgfile = local(root, "plates.json")
    cfg = read(cfgfile) if cfgfile.is_file() else {}
    access, url = connection(cfg)
    if args.command == "check-access":
        return check_access(access, url, args.probe)
    if url and not args.execute and args.command != "validate-plate":
        return run_jobs(root, cfg, access, url, args, True)
    with project_lock(root):
        return run_jobs(root, cfg, access, url, args, False)


def main():
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("command", choices=COMMANDS)
    cli.add_argument("--project", type=Path, default=Path.cwd())
    cli.add_argument("--id")
    cli.add_argument("--execute", action="store_true", help="Permit API requests for eligible tasks")
    cli.add_argument("--probe", action="store_true", help="check-access only: GET the selected model metadata")
    choice = cli.add_mutually_exclusive_group()
    choice.add_argument("--accept", action="store_true")
    choice.add_argument("--reject", action="store_true")
    args = cli.parse_args()
    if args.probe and args.command != "check-access":
        cli.error("--probe is only valid for check-access")
    if args.execute and args.command in ("check-access", "validate-plate"):
        cli.error("--execute is only valid for generate, retry and resume")
    if (args.accept or args.reject) and (args.command != "validate-plate" or not args.id):
        cli.error("Use validate-plate --id NAME for an explicit review decision.")
    try:
        report, code = run(args)
    except (OSError, KeyError, ValueError, TypeError, AttributeError, SyntaxError, Image.DecompressionBombError) as exc:
        # Do not echo malformed configuration, environment contents or response bodies.
        cli.error(str(exc) if type(exc) is ValueError else "Invalid configuration, image or project files.")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return code


if __name__ == "__main__":
    sys.exit(main())
