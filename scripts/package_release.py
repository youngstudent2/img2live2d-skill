"""Build all release assets from HEAD and exercise the archives before publishing them."""

import argparse
import hashlib
from http.client import HTTPConnection
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Timer
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = Path("examples/little-devil-kouhai")
SKILL = Path("skills/img2live2d")
PSD = "assets/kouhai_commercial_200layers_4k.psd"
VTS = "vts/kouhai_v3_VTS_share.zip"
NATIVE = {"kouhai-vts.zip": VTS, **{
    name: "vts/" + name for name in ("kouhai-vts-2k.zip", "kouhai-vbridger.zip", "kouhai-vbridger-2k.zip")
}}
FULL = "kouhai-full-project.zip"
NAMES = {FULL, "img2live2d-skill.zip", "kouhai-web.zip", *NATIVE,
         "kouhai-psd.zip", "kouhai-materials.zip"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def git(*args):
    return subprocess.check_output(
        ["git", "-c", "core.autocrlf=false", "-c", "core.eol=lf", *args], cwd=ROOT,
        env={**os.environ, "TZ": "UTC"},
    )


def snapshot(archive, tmp):
    """Use committed blobs only. Never walk the checkout for files to distribute."""
    commit = git("rev-parse", "HEAD").decode().strip()
    tracked = set()
    for raw in git("ls-tree", "-rz", commit).split(b"\0")[:-1]:
        metadata, path = raw.decode().split("\t", 1)
        require(metadata.split()[0] in ("100644", "100755"), f"Unsupported file mode: {path}")
        require(not re.search(r'(^|/)(\.env($|\.)|\.vts_auth_token|node_modules/|\.venv/|__pycache__/)', path),
                f"Unexpected local file: {path}")
        tracked.add("img2live2d/" + path)
    git("archive", "--format=zip", "--prefix=img2live2d/", "-6", f"--output={archive}", commit)
    with ZipFile(archive) as z:
        require(z.comment.decode() == commit, "Full project does not identify the requested commit")
        files = [item.filename for item in z.infolist() if not item.is_dir()]
        require(set(files) == tracked and len(files) == len(tracked), "Full project inventory mismatch")
        z.extractall(tmp)  # reads and CRC-checks all files
    source = tmp / "img2live2d"
    subprocess.run([sys.executable, "scripts/verify_example.py"], cwd=source / EXAMPLE, check=True)
    print(f"{commit}: {len(tracked)} tracked files")
    return source


def collect(root, *paths):
    result = {}
    for path in paths:
        entry = root / path
        if entry.is_dir():
            result.update({p.relative_to(root).as_posix(): p for p in entry.rglob("*") if p.is_file()})
        else:
            require(entry.is_file(), f"Missing release input: {path}")
            result[path] = entry
    return result


def bundle(out, folder, files):
    # Use stable member order, modes and timestamps independent of the runner's filesystem.
    target = out / (folder + ".zip" if folder != "img2live2d" else "img2live2d-skill.zip")
    with ZipFile(target, "x") as z:
        for name, content in sorted(files.items()):
            info = ZipInfo(f"{folder}/{name}")
            info.compress_type = ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            stream = content.open("rb") if isinstance(content, Path) else io.BytesIO(content.encode())
            with stream, z.open(info, "w") as sink:
                shutil.copyfileobj(stream, sink)
    with ZipFile(target) as z:
        require(z.testzip() is None, f"CRC failure in {target.name}")
        require(set(z.namelist()) == {f"{folder}/{name}" for name in files}, target.name)


def web_files(model, release_url):
    rig = json.loads((model / "assets/rig_v3.json").read_bytes())
    files = collect(model, "index.html", "styles.css", "server.mjs", "src", "assets/master_4k.png",
                    "assets/rig_v3.json", "assets/audio", "assets/vision", *rig["atlases"], "scripts/expression_regression_browser.js",
                    "scripts/seam_detail_browser.js")
    html = files["index.html"].read_text(encoding="utf-8")
    for path, attachment in [(PSD, "kouhai-psd.zip"), (VTS, "kouhai-vts.zip")]:
        ref = f'href="./{path}"'
        require(html.count(ref) == 1, f"Studio download link changed: {path}")
        html = html.replace(ref, f'href="{release_url}/{attachment}"')
    files["index.html"] = html.replace("下载 265 层分组 PSD (.psd)", "下载 265 层分组 PSD (.zip)")
    files["README.md"] = """# 小恶魔学妹 · Web Studio

在本目录运行 `node server.mjs`，用支持 WebGL 2 的浏览器打开终端中的地址。需要 Node.js 22+。
面捕与笑声识别资源已内置。摄像头、麦克风需分别授权。另行下载 PSD、VTS 包时需要联网。

Run `node server.mjs` here with Node.js 22+ and open the printed address in a WebGL 2 browser.
Tracking and laughter detection use bundled resources. Grant camera and microphone access separately. The PSD and VTS download links require an internet connection.

[角色素材许可 / Artwork terms](LICENSE-ARTWORK.md) · [制作说明 / Credits](CREDITS.md)
"""
    return files


def smoke_web(out, tmp):
    with ZipFile(out / "kouhai-web.zip") as z:
        z.extractall(tmp)
    # Exercise the real HTTP entrypoint without installing npm packages or opening media devices.
    with subprocess.Popen(["node", "server.mjs"], cwd=tmp / "kouhai-web",
                          env={**os.environ, "PORT": "0"}, stdout=subprocess.PIPE) as server:
        timer = Timer(45, server.kill)
        timer.start()
        try:
            line = server.stdout.readline().decode()
            port = re.search(r'http://127\.0\.0\.1:(\d+)', line)
            require(port, f"Web Studio did not start: {line}")

            def get(path):
                conn = HTTPConnection("127.0.0.1", int(port[1]), timeout=8)
                try:
                    conn.request("GET", "/" + path)
                    response = conn.getresponse()
                    data = response.read()
                    require(response.status == 200 and data, f"Missing Web asset: {path}")
                    if path.endswith((".js", ".mjs")):
                        require(response.headers.get_content_type() in ("text/javascript", "application/javascript"),
                                f"Incorrect JavaScript content type: {path}")
                    return data
                finally:
                    conn.close()

            html = get("").decode()
            rig = json.loads(get("assets/rig_v3.json"))
            paths = re.findall(r'(?:href|src)="\./([^"]+)"', html)
            paths.extend(p.relative_to(tmp / "kouhai-web").as_posix()
                         for p in (tmp / "kouhai-web").rglob("*")
                         if p.suffix in (".js", ".mjs") and p.name != "server.mjs")
            paths.extend(f"src/engine/{name}.mjs" for name in ("hair", "hair_data", "tail", "tail_weights", "seams"))
            resources = set(paths) | {Path(atlas).as_posix() for atlas in rig["atlases"]}
            for category in ("audio", "vision"):
                folder = "assets/" + category + "/"
                pinned = json.loads((tmp / "kouhai-web" / folder / "sha256.json").read_bytes())
                for name, checksum in pinned.items():
                    # The read-only server exposes inference resources only.
                    # License files still ship alongside the offline runtimes.
                    data = ((tmp / "kouhai-web" / folder / name).read_bytes()
                            if name == "LICENSE" else get(folder + name))
                    require(hashlib.sha256(data).hexdigest() == checksum, name)
                    resources.discard(folder + name)
            for path in sorted(resources):
                get(path)
            print(f"Web Studio: HTTP checks passed on {len(resources)} resources.")
        finally:
            timer.cancel()
            server.terminate()


def build(out, repo, tag):
    out.mkdir(parents=True, exist_ok=True)
    require(not any(out.iterdir()), "Use a new or empty output directory")
    with TemporaryDirectory(prefix="img2live2d-") as workspace:
        tmp = Path(workspace)
        root = snapshot(out / FULL, tmp)
        model = root / EXAMPLE
        skill = collect(root / SKILL, ".")
        require("SKILL.md" in skill, "Missing skill entry point")
        bundle(out, "img2live2d", {**skill, "LICENSE": root / "LICENSE"})
        subprocess.run([sys.executable, "-B", str(root / "tests/check_skill_bundle.py"),
                        str((out / "img2live2d-skill.zip").resolve())], check=True)

        # Already validated, including the archive SHA-256 and embedded license, by verify_example.
        for name, path in NATIVE.items():
            shutil.copyfile(model / path, out / name)
        common = collect(model, "LICENSE-ARTWORK.md", "source-credits.json")
        common["LICENSE"] = root / "LICENSE"
        credits = (model / "CREDITS.md").read_text(encoding="utf-8")
        common["CREDITS.md"] = re.sub(
            r'\]\(((?:assets|qa)/[^)]+)\)', rf'](https://github.com/{repo}/tree/{tag}/{EXAMPLE.as_posix()}/\1)', credits)
        bundle(out, "kouhai-psd", {**common, **collect(model, PSD, "assets/master_4k.png")})
        materials = collect(model, "assets/master_4k.png", "assets/nb3_v3_manifest.json",
                            "assets/hand_cel_source.png", "assets/plates", "assets/rois",
                            "assets/baked_expressions", "assets/expression_inputs", "qa/guides", "layers")
        bundle(out, "kouhai-materials", {**common, **materials})
        url = f"https://github.com/{repo}/releases/download/{tag}"
        bundle(out, "kouhai-web", {**common, **web_files(model, url)})
        smoke_web(out, tmp)
    require({p.name for p in out.iterdir()} == NAMES, "Unexpected release inventory")
    with (out / "SHA256SUMS.txt").open("x", encoding="ascii", newline="\n") as manifest:
        for name in sorted(NAMES):
            archive = out / name
            sha = hashlib.sha256()
            with archive.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    sha.update(chunk)
            manifest.write(f"{sha.hexdigest()}  {name}\n")
            print(f"{name}: {archive.stat().st_size:,} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag", required=True, help="Version used in standalone Web download links")
    parser.add_argument("--repo", default=os.getenv("GITHUB_REPOSITORY", "youngstudent2/img2live2d-skill"))
    parser.add_argument("--output", type=Path, required=True, help="New or empty release directory")
    args = parser.parse_args()
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", args.tag):
        parser.error("Expected a tag like v1.0.0")
    if not re.fullmatch(r"[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+", args.repo):
        parser.error("Expected owner/repo")
    build(args.output.resolve(), args.repo, args.tag)
