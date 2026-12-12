#!/usr/bin/env python3
"""
Portable VTube Studio (VTS) Public API Verifier, Dual-Mode Configurator & Live Capture Tool.

Zero external WebSocket dependencies: implements RFC6455 directly over stdlib `socket`
WITHOUT `permessage-deflate` (avoiding Node undici / VTS websocket-sharp payload corruption)
and replies to server Ping frames with masked Pong frames.

Subcommands:
  verify       Deploy (optional), hot-reload, verify .moc3 consistency & live FPS in VTS.
  set-mode     Switch a model's .vtube.json between coupled 9-axis `mouse` and `face` modes.
  capture-cam  Capture a live frame from VTube Studio Virtual Webcam via ffmpeg DirectShow.
  check-alpha  Audit texture_*.png files for Straight Alpha + transparent RGB color-bleed.

Examples:
  python scripts/vts_api_client.py check-alpha --tex-dir ./export/vts/my_model/my_model.4096
  python scripts/vts_api_client.py set-mode --model-dir ./export/vts/my_model --mode mouse --reload
  python scripts/vts_api_client.py verify --model-dir ./export/vts/my_model --deploy --size -81.5
  python scripts/vts_api_client.py capture-cam --out ./live_frame.png
"""

from __future__ import annotations

import argparse
import base64
import copy
import hashlib
import json
import math
import os
import shutil
import socket
import struct
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional


class RawVtsClient:
    """Minimal zero-dependency RFC6455 WebSocket client without permessage-deflate."""

    def __init__(self, host: str = "127.0.0.1", port: int = 8001, timeout: float = 20.0) -> None:
        self.host = host
        self.port = port
        self.timeout = timeout
        self.sock: Optional[socket.socket] = None
        self.seq = 1
        self.pending = bytearray()

    def connect(self) -> None:
        s = socket.create_connection((self.host, self.port), timeout=self.timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET / HTTP/1.1\r\n"
            f"Host: {self.host}:{self.port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        s.sendall(req.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = s.recv(4096)
            if not chunk:
                raise ConnectionError("WebSocket handshake failed")
            buf += chunk
        header, tail = buf.split(b"\r\n\r\n", 1)
        lines = header.split(b"\r\n")
        headers = {k.lower(): v.strip() for k, v in (ln.split(b":", 1) for ln in lines[1:] if b":" in ln)}
        accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest())
        if lines[0].split()[1] != b"101" or headers.get(b"sec-websocket-accept") != accept:
            raise ConnectionError(f"WebSocket upgrade rejected: {buf[:120]!r}")
        self.pending.extend(tail)
        self.sock = s

    def _readn(self, k: int) -> bytes:
        assert self.sock is not None
        out = self.pending[:k]
        del self.pending[:k]
        while len(out) < k:
            c = self.sock.recv(k - len(out))
            if not c:
                raise EOFError("VTS WebSocket closed unexpectedly")
            out.extend(c)
        return bytes(out)

    def _send_frame(self, opcode: int, data: bytes) -> None:
        assert self.sock is not None
        mask = os.urandom(4)
        hdr = bytearray([0x80 | opcode])
        n = len(data)
        if n < 126:
            hdr.append(0x80 | n)
        elif n < 65536:
            hdr.append(0x80 | 126)
            hdr.extend(struct.pack("!H", n))
        else:
            hdr.append(0x80 | 127)
            hdr.extend(struct.pack("!Q", n))
        hdr.extend(mask)
        masked = bytes(b ^ mask[i & 3] for i, b in enumerate(data))
        self.sock.sendall(bytes(hdr) + masked)

    def _recv_text(self) -> str:
        chunks = bytearray()
        started = False
        while True:
            b0, b1 = self._readn(2)
            fin = (b0 & 0x80) != 0
            opcode = b0 & 0x0F
            if b0 & 0x70 or b1 & 0x80:
                raise ConnectionError("Invalid flags on incoming WebSocket frame")
            ln = b1 & 0x7F
            if opcode >= 8 and (not fin or ln > 125):
                raise ConnectionError("Invalid WebSocket control frame")
            if ln == 126:
                ln = struct.unpack("!H", self._readn(2))[0]
            elif ln == 127:
                ln = struct.unpack("!Q", self._readn(8))[0]
            if ln + len(chunks) > 16 * 1024 * 1024:
                raise ValueError("Oversize VTS WebSocket message")
            payload = self._readn(ln)
            if opcode == 8:
                self._send_frame(8, payload)
                raise EOFError(f"VTS sent close frame: {payload!r}")
            if opcode == 9:  # Ping -> reply with masked Pong
                self._send_frame(10, payload)
                continue
            if opcode == 10:  # Pong
                continue
            if opcode != (0 if started else 1):
                raise ConnectionError(f"Unexpected WebSocket opcode {opcode}")
            started = True
            chunks.extend(payload)
            if fin:
                break
        return chunks.decode("utf-8")

    def request(self, message_type: str, data: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        req_id = f"req_{self.seq}"
        self.seq += 1
        body: Dict[str, Any] = {
            "apiName": "VTubeStudioPublicAPI",
            "apiVersion": "1.0",
            "requestID": req_id,
            "messageType": message_type,
        }
        if data is not None:
            body["data"] = data
        self._send_frame(1, json.dumps(body).encode("utf-8"))
        while True:
            msg = json.loads(self._recv_text())
            if msg.get("requestID") != req_id:
                continue
            if msg.get("messageType") == "APIError":
                err = msg.get("data", {})
                raise RuntimeError(f"VTS APIError {err.get('errorID')}: {err.get('message')}")
            expected_type = message_type[:-7] + "Response" if message_type.endswith("Request") else message_type
            if msg.get("messageType") != expected_type:
                raise RuntimeError(f"Unexpected API response type {msg.get('messageType')}")
            return msg.get("data", {})

    def authenticate(
        self,
        token_file: Path,
        plugin_name: str = "Img2Live2D VTS Verifier",
        plugin_developer: str = "img2live2d",
    ) -> None:
        token = token_file.read_text(encoding="utf-8").strip() if token_file.is_file() else ""
        authed = False
        if token:
            res = self.request(
                "AuthenticationRequest",
                {"pluginName": plugin_name, "pluginDeveloper": plugin_developer, "authenticationToken": token},
            )
            authed = bool(res.get("authenticated"))
        if not authed:
            print('[vts] Requesting VTS API token — click "Allow" inside VTube Studio...', flush=True)
            assert self.sock is not None
            self.sock.settimeout(180.0)
            tok_res = self.request(
                "AuthenticationTokenRequest",
                {"pluginName": plugin_name, "pluginDeveloper": plugin_developer},
            )
            token = tok_res["authenticationToken"]
            token_file.parent.mkdir(parents=True, exist_ok=True)
            token_file.write_text(token, encoding="utf-8")
            self.sock.settimeout(self.timeout)
            res = self.request(
                "AuthenticationRequest",
                {"pluginName": plugin_name, "pluginDeveloper": plugin_developer, "authenticationToken": token},
            )
            if not res.get("authenticated"):
                raise RuntimeError("VTube Studio authentication rejected")

    def close(self) -> None:
        if self.sock:
            try:
                self._send_frame(8, struct.pack("!H", 1000))
            except OSError:
                pass
            try:
                self.sock.close()
            except Exception:
                pass
            self.sock = None


def detect_vts_models_dir(explicit: Optional[str] = None) -> Optional[Path]:
    if explicit:
        p = Path(explicit)
        return p if p.is_dir() else None
    env_dir = os.environ.get("VTS_MODELS_DIR")
    if env_dir and Path(env_dir).is_dir():
        return Path(env_dir)
    if sys.platform == "win32":
        try:
            out = subprocess.check_output(
                [
                    "powershell.exe",
                    "-NoProfile",
                    "-Command",
                    '(Get-Process | Where-Object { $_.ProcessName -like "*VTube*" } | Select-Object -First 1).Path',
                ],
                text=True,
                timeout=5,
            ).strip()
            if out and os.path.isfile(out):
                cand = Path(out).parent / "VTube Studio_Data" / "StreamingAssets" / "Live2DModels"
                if cand.is_dir():
                    return cand
        except Exception:
            pass
    elif sys.platform == "darwin":
        cand = Path.home() / "Library/Application Support/Steam/steamapps/common/VTube Studio/VTube Studio.app/Contents/Resources/Data/StreamingAssets/Live2DModels"
        if cand.is_dir():
            return cand
    return None


def default_player_log() -> Path:
    if sys.platform == "win32":
        return Path.home() / "AppData/LocalLow/Denchi/VTube Studio/Player.log"
    if sys.platform == "darwin":
        return Path.home() / "Library/Logs/Denchi/VTube Studio/Player.log"
    return Path.home() / ".config/unity3d/Denchi/VTube Studio/Player.log"


def deploy_model_dir(src: Path, dst: Path) -> None:
    dst.mkdir(parents=True, exist_ok=True)
    for root_d, dirs, files in os.walk(src):
        dirs[:] = [d for d in dirs if not d.startswith("_qa")]
        rel = os.path.relpath(root_d, src)
        target_d = dst if rel == "." else dst / rel
        target_d.mkdir(parents=True, exist_ok=True)
        for fn in files:
            if fn.startswith(".vts_auth_token"):
                continue
            shutil.copy2(Path(root_d) / fn, target_d / fn)


def _param(
    name: str,
    inp: str,
    in_lo: float,
    in_hi: float,
    out_lo: float,
    out_hi: float,
    out_param: str,
    smoothing: int = 10,
    blink: bool = False,
    breath: bool = False,
) -> Dict[str, Any]:
    return {
        "Folder": "",
        "Name": name,
        "Input": inp,
        "InputRangeLower": in_lo,
        "InputRangeUpper": in_hi,
        "OutputRangeLower": out_lo,
        "OutputRangeUpper": out_hi,
        "ClampInput": True,
        "ClampOutput": True,
        "UseBlinking": blink,
        "UseBreathing": breath,
        "OutputLive2D": out_param,
        "Smoothing": smoothing,
        "Minimized": False,
    }


def build_coupled_params(mode: str, available_params: Optional[set[str]] = None) -> List[Dict[str, Any]]:
    if mode == "mouse":
        rows = [
            _param("Head yaw (Mouse)", "MousePositionX", -1.0, 1.0, -40.0, 40.0, "ParamAngleX", 6),
            _param("Head pitch (Mouse)", "MousePositionY", -1.0, 1.0, -34.0, 34.0, "ParamAngleY", 6),
            _param("Head counter-roll", "MousePositionX", -1.0, 1.0, 18.0, -18.0, "ParamAngleZ", 8),
            _param("Body yaw follow", "MousePositionX", -1.0, 1.0, -24.0, 24.0, "ParamBodyAngleX", 10),
            _param("Body pitch follow", "MousePositionY", -1.0, 1.0, -16.0, 16.0, "ParamBodyAngleY", 10),
            _param("Body counter-roll", "MousePositionX", -1.0, 1.0, 16.0, -16.0, "ParamBodyAngleZ", 11),
            _param("Horizontal gaze", "MousePositionX", -1.0, 1.0, -0.95, 0.95, "ParamEyeBallX", 4),
            _param("Vertical gaze", "MousePositionY", -1.0, 1.0, -0.85, 0.85, "ParamEyeBallY", 4),
            _param("Left brow follow", "MousePositionY", -1.0, 1.0, -0.22, 0.28, "ParamBrowLY", 8),
            _param("Right brow follow", "MousePositionY", -1.0, 1.0, -0.22, 0.28, "ParamBrowRY", 8),
            _param("Left eye open", "EyeOpenLeft", 0.0, 1.0, 0.0, 1.0, "ParamEyeLOpen", 7, blink=True),
            _param("Right eye open", "EyeOpenRight", 0.0, 1.0, 0.0, 1.0, "ParamEyeROpen", 7, blink=True),
            _param("Left eye smile", "MouthSmile", 0.5, 1.0, 0.0, 0.8, "ParamEyeLSmile", 12),
            _param("Right eye smile", "MouthSmile", 0.5, 1.0, 0.0, 0.8, "ParamEyeRSmile", 12),
            _param("Mouth opening", "MouthOpen", 0.0, 1.0, 0.0, 1.0, "ParamMouthOpenY", 6),
            _param("Vowel shape", "MouthSmile", 0.0, 1.0, -0.5, 1.0, "ParamMouthForm", 10),
            _param("Mouth mood", "MouthSmile", 0.0, 1.0, -0.5, 0.5, "ParamMouthMood", 12),
            _param("Cheek puff", "CheekPuff", 0.0, 1.0, 0.0, 1.0, "ParamCheekPuff", 8),
            _param("Tongue out", "TongueOut", 0.0, 1.0, 0.0, 1.0, "ParamTongueOut", 7),
            _param("Breathing", "", 0.0, 1.0, 0.0, 1.0, "ParamBreath", 0, breath=True),
        ]
    else:
        rows = [
            _param("Head yaw", "FaceAngleX", -30.0, 30.0, -40.0, 40.0, "ParamAngleX", 12),
            _param("Head pitch", "FaceAngleY", -25.0, 25.0, -34.0, 34.0, "ParamAngleY", 12),
            _param("Head roll", "FaceAngleZ", -30.0, 30.0, -30.0, 30.0, "ParamAngleZ", 12),
            _param("Body yaw", "FaceAngleX", -30.0, 30.0, -24.0, 24.0, "ParamBodyAngleX", 20),
            _param("Body pitch", "FaceAngleY", -25.0, 25.0, -16.0, 16.0, "ParamBodyAngleY", 20),
            _param("Body roll", "FaceAngleZ", -30.0, 30.0, -18.0, 18.0, "ParamBodyAngleZ", 22),
            # Closer face decreases FacePositionZ in VTube Studio.
            _param("Lean toward camera", "FacePositionZ", 10.0, -10.0, -0.8, 1.0, "ParamBodyLeanZ", 16),
            _param("Left eye open", "EyeOpenLeft", 0.0, 1.0, 0.0, 1.0, "ParamEyeLOpen", 7, blink=True),
            _param("Right eye open", "EyeOpenRight", 0.0, 1.0, 0.0, 1.0, "ParamEyeROpen", 7, blink=True),
            _param("Left eye smile", "MouthSmile", 0.5, 1.0, 0.0, 0.8, "ParamEyeLSmile", 12),
            _param("Right eye smile", "MouthSmile", 0.5, 1.0, 0.0, 0.8, "ParamEyeRSmile", 12),
            _param("Horizontal gaze", "EyeRightX", -1.0, 1.0, -1.0, 1.0, "ParamEyeBallX", 7),
            _param("Vertical gaze", "EyeRightY", -1.0, 1.0, -1.0, 1.0, "ParamEyeBallY", 7),
            _param("Left brow height", "BrowLeftY", 0.0, 1.0, -1.0, 1.0, "ParamBrowLY", 12),
            _param("Right brow height", "BrowRightY", 0.0, 1.0, -1.0, 1.0, "ParamBrowRY", 12),
            _param("Brow angle", "Brows", 0.0, 1.0, -0.5, 0.5, "ParamBrowAngle", 14),
            _param("Mouth opening", "MouthOpen", 0.0, 1.0, 0.0, 1.0, "ParamMouthOpenY", 6),
            _param("Vowel shape", "MouthSmile", 0.0, 1.0, -0.5, 1.0, "ParamMouthForm", 10),
            _param("Mouth mood", "MouthSmile", 0.0, 1.0, -0.5, 0.5, "ParamMouthMood", 12),
            _param("Mouth X", "MouthX", -1.0, 1.0, -1.0, 1.0, "ParamMouthX", 8),
            _param("Cheek puff", "CheekPuff", 0.0, 1.0, 0.0, 1.0, "ParamCheekPuff", 8),
            _param("Tongue out", "TongueOut", 0.0, 1.0, 0.0, 1.0, "ParamTongueOut", 7),
            _param("Mouth shrug", "MouthShrug", 0.0, 1.0, 0.0, 1.0, "ParamMouthShrug", 8),
            _param("Breathing", "", 0.0, 1.0, 0.0, 1.0, "ParamBreath", 0, breath=True),
        ]
    if available_params is not None:
        rows = [r for r in rows if r["OutputLive2D"] in available_params]
    return rows


def cmd_check_alpha(args: argparse.Namespace) -> None:
    import numpy as np
    from PIL import Image

    tex_dir = Path(args.tex_dir)
    pngs = sorted(tex_dir.glob("texture_*.png"))
    if not pngs:
        raise SystemExit(f"No texture_*.png files found in {tex_dir}")
    ok = True
    for png in pngs:
        arr = np.array(Image.open(png).convert("RGBA"))
        semi = (arr[..., 3] > 5) & (arr[..., 3] < 80)
        gt = ((arr[..., 0] > arr[..., 3] + 5) | (arr[..., 1] > arr[..., 3] + 5) | (arr[..., 2] > arr[..., 3] + 5)) & semi
        straight_pct = 100.0 * int(gt.sum()) / max(1, int(semi.sum()))
        zero = arr[..., 3] == 0
        nonblack = (arr[..., 0] > 5) | (arr[..., 1] > 5) | (arr[..., 2] > 5)
        bleed_pct = 100.0 * int((zero & nonblack).sum()) / max(1, int(zero.sum()))
        status = "PASS" if (straight_pct >= 20.0 or int(semi.sum()) == 0) and bleed_pct >= 90.0 else "WARN"
        if status != "PASS":
            ok = False
        print(f"[{status}] {png.name}: {arr.shape[1]}x{arr.shape[0]} | straight_alpha={straight_pct:.1f}% | alpha0_nonblack={bleed_pct:.2f}%")
    if not ok and args.strict:
        raise SystemExit(1)


def cmd_capture_cam(args: argparse.Namespace) -> None:
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-rtbufsize",
            "256M",
            "-f",
            "dshow",
            "-i",
            f"video={args.device}",
            "-frames:v",
            "2",
            "-update",
            "1",
            str(out_path),
        ],
        check=True,
    )
    print(f"Captured live frame -> {out_path}")


def _find_vtube_json(model_dir: Path) -> Path:
    matches = sorted(model_dir.glob("*.vtube.json"))
    matches = [m for m in matches if not m.name.endswith((".mouse.vtube.json", ".face.vtube.json"))]
    if not matches:
        raise FileNotFoundError(f"No .vtube.json found in {model_dir}")
    return matches[0]


def _unload_and_wait(client: RawVtsClient) -> None:
    client.request("ModelLoadRequest", {"modelID": ""})
    time.sleep(2.3)  # Respect VTS 2-second ModelLoadRequest cooldown (APIError 153)


def _load_and_frame(client: RawVtsClient, model_id: str, size: float, pos_y: float) -> Dict[str, Any]:
    client.request("ModelLoadRequest", {"modelID": model_id})
    deadline = time.monotonic() + 20.0
    while True:
        cur = client.request("CurrentModelRequest")
        if cur.get("modelLoaded") and cur.get("modelID") == model_id:
            break
        if time.monotonic() > deadline:
            raise TimeoutError(f"Timed out loading modelID={model_id}: {cur}")
        time.sleep(0.2)
    time.sleep(0.4)
    client.request(
        "MoveModelRequest",
        {
            "timeInSeconds": 0.25,
            "valuesAreRelativeToModel": False,
            "positionX": 0.0,
            "positionY": pos_y,
            "rotation": 0.0,
            "size": size,
        },
    )
    time.sleep(0.35)
    return cur


def cmd_set_mode(args: argparse.Namespace) -> None:
    model_dir = Path(args.model_dir).resolve()
    vtube_path = _find_vtube_json(model_dir)
    cfg = json.loads(vtube_path.read_text(encoding="utf-8-sig"))
    model_id = cfg["ModelID"]

    # Optional: filter against .cdi3.json parameters if present
    cdi_files = list(model_dir.glob("*.cdi3.json"))
    avail = None
    if cdi_files:
        cdi = json.loads(cdi_files[0].read_text(encoding="utf-8-sig"))
        avail = {p["Id"] for p in cdi.get("Parameters", [])}

    updated = copy.deepcopy(cfg)
    updated["ParameterSettings"] = build_coupled_params(args.mode, avail)
    updated["ModelPositionMovement"] = {
        "Use": False if args.mode == "mouse" else True,
        "X": 0 if args.mode == "mouse" else 4,
        "Y": 0 if args.mode == "mouse" else 4,
        "Z": 0,
        "SmoothingX": 14,
        "SmoothingY": 14,
        "SmoothingZ": 14,
    }
    updated["PhysicsSettings"] = {
        "Use": True,
        "UseLegacyPhysics": False,
        "Live2DPhysicsFPS": 3,
        "PhysicsStrength": 50,
        "WindStrength": 10,
        "DraggingPhysicsStrength": 30,
    }

    vts_models = detect_vts_models_dir(args.vts_models_dir)
    deployed_vtube = (vts_models / model_dir.name / vtube_path.name) if vts_models else None

    client: Optional[RawVtsClient] = None
    if args.reload:
        token_file = Path(args.token_file) if args.token_file else model_dir / ".vts_auth_token"
        client = RawVtsClient(args.host, args.port)
        client.connect()
        client.authenticate(token_file)
        _unload_and_wait(client)

    try:
        text = json.dumps(updated, indent=2, ensure_ascii=False) + "\n"
        vtube_path.write_text(text, encoding="utf-8")
        if deployed_vtube and deployed_vtube.parent.is_dir():
            deployed_vtube.write_text(text, encoding="utf-8")
            print(f"[vts] Wrote mode='{args.mode}' -> {deployed_vtube}")
        else:
            print(f"[vts] Wrote mode='{args.mode}' -> {vtube_path}")

        if client is not None:
            _load_and_frame(client, model_id, args.size, args.y)
            print("[vts] Hot-reloaded successfully.")
    finally:
        if client is not None:
            client.close()


def cmd_verify(args: argparse.Namespace) -> None:
    model_dir = Path(args.model_dir).resolve()
    vtube_path = _find_vtube_json(model_dir)
    vtube_cfg = json.loads(vtube_path.read_text(encoding="utf-8-sig"))
    model_id = vtube_cfg["ModelID"]
    model3 = json.loads((model_dir / vtube_cfg["FileReferences"]["Model"]).read_text(encoding="utf-8-sig"))
    moc_rel = model3["FileReferences"]["Moc"]
    expected_sha = hashlib.sha256((model_dir / moc_rel).read_bytes()).hexdigest()

    vts_models = detect_vts_models_dir(args.vts_models_dir)
    plog = Path(args.player_log) if args.player_log else default_player_log()
    token_file = Path(args.token_file) if args.token_file else model_dir / ".vts_auth_token"

    client = RawVtsClient(args.host, args.port)
    client.connect()
    try:
        client.authenticate(token_file)
        if args.deploy:
            if not vts_models:
                raise RuntimeError("Cannot locate VTube Studio Live2DModels directory; pass --vts-models-dir")
            dst = vts_models / model_dir.name
            _unload_and_wait(client)
            deploy_model_dir(model_dir, dst)
            deployed_sha = hashlib.sha256((dst / moc_rel).read_bytes()).hexdigest()
            if deployed_sha != expected_sha:
                raise RuntimeError("Deployed .moc3 SHA-256 mismatch")
            print(f"[vts] Deployed {model_dir.name} ({expected_sha[:12]}...) -> {dst}")

        log_off = plog.stat().st_size if plog.is_file() else 0
        cur = _load_and_frame(client, model_id, args.size, args.y)
        meshes = client.request("ArtMeshListRequest")
        params = client.request("Live2DParameterListRequest")
        phys = client.request("GetCurrentModelPhysicsRequest")
        exps = client.request("ExpressionStateRequest", {"details": False}).get("expressions", [])

        idle_fps = []
        for _ in range(6):
            idle_fps.append(client.request("StatisticsRequest").get("framerate"))
            time.sleep(0.2)
        move_fps = []
        for k in range(24):
            mx, my = math.sin(k * 0.35), math.cos(k * 0.28)
            client.request(
                "InjectParameterDataRequest",
                {
                    "faceFound": True,
                    "mode": "set",
                    "parameterValues": [
                        {"id": "FaceAngleX", "value": 25.0 * mx, "weight": 1.0},
                        {"id": "FaceAngleY", "value": 20.0 * my, "weight": 1.0},
                        {"id": "MousePositionX", "value": mx, "weight": 1.0},
                        {"id": "MousePositionY", "value": my, "weight": 1.0},
                    ],
                },
            )
            if k % 3 == 0:
                move_fps.append(client.request("StatisticsRequest").get("framerate"))
            time.sleep(0.04)

        consistency_ok = None
        if plog.is_file():
            with plog.open("rb") as f:
                f.seek(log_off)
                new_text = f.read().decode("utf-8", errors="replace")
            consistency_ok = "[CubismMoc] .moc3 consistency check passed." in new_text

        report = {
            "modelName": cur.get("modelName"),
            "modelID": model_id,
            "mocSha256": expected_sha,
            "loadTimeMs": cur.get("modelLoadTime"),
            "artMeshes": meshes.get("numberOfArtMeshNames"),
            "parameters": len(params.get("parameters", [])),
            "textures": f"{cur.get('numberOfTextures')}x{cur.get('textureResolution')}",
            "physicsGroups": len(phys.get("physicsGroups", [])),
            "physicsActive": bool(phys.get("physicsSwitchedOn")) and not bool(phys.get("usingLegacyPhysics")),
            "expressions": len(exps),
            "consistencyPassed": consistency_ok,
            "idleFPS": idle_fps,
            "movingFPS": move_fps,
        }
        print(json.dumps(report, indent=2))
        if consistency_ok is False:
            raise SystemExit("Live VTS consistency check did NOT pass in Player.log")
    finally:
        client.close()


def main() -> None:
    ap = argparse.ArgumentParser(description="Portable img2live2d VTube Studio verifier & configurator")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_alpha = sub.add_parser("check-alpha", help="Verify Straight-Alpha & RGB color-bleed on exported textures")
    p_alpha.add_argument("--tex-dir", required=True)
    p_alpha.add_argument("--strict", action="store_true")
    p_alpha.set_defaults(func=cmd_check_alpha)

    p_cam = sub.add_parser("capture-cam", help="Capture live frame from VTube Studio Virtual Webcam via ffmpeg")
    p_cam.add_argument("--out", required=True)
    p_cam.add_argument("--device", default="VTubeStudioCam")
    p_cam.set_defaults(func=cmd_capture_cam)

    p_mode = sub.add_parser("set-mode", help="Switch .vtube.json between coupled mouse and face tracking modes")
    p_mode.add_argument("--model-dir", required=True)
    p_mode.add_argument("--mode", choices=["mouse", "face"], required=True)
    p_mode.add_argument("--vts-models-dir", default=None)
    p_mode.add_argument("--reload", action="store_true")
    p_mode.add_argument("--size", type=float, default=-81.5)
    p_mode.add_argument("--y", type=float, default=-0.02)
    p_mode.add_argument("--host", default="127.0.0.1")
    p_mode.add_argument("--port", type=int, default=8001)
    p_mode.add_argument("--token-file", default=None)
    p_mode.set_defaults(func=cmd_set_mode)

    p_ver = sub.add_parser("verify", help="Verify exported model live inside VTube Studio")
    p_ver.add_argument("--model-dir", required=True)
    p_ver.add_argument("--vts-models-dir", default=None)
    p_ver.add_argument("--deploy", action="store_true")
    p_ver.add_argument("--size", type=float, default=-81.5)
    p_ver.add_argument("--y", type=float, default=-0.02)
    p_ver.add_argument("--player-log", default=None)
    p_ver.add_argument("--host", default="127.0.0.1")
    p_ver.add_argument("--port", type=int, default=8001)
    p_ver.add_argument("--token-file", default=None)
    p_ver.set_defaults(func=cmd_verify)

    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
