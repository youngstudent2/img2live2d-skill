"""Anonymous playback packets and independent reviewer receipts for Studio."""
import argparse
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import secrets
import sys

CAMERAS = ("close-up", "full-body")
SPEEDS = {"1x": 1, "0.25x": .25}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def digest(data):
    return sha256(data).hexdigest()


def packet_info(project, qa, out=None):
    folder = qa / "motion-audit"
    summary = read(folder / "summary.json")
    matrix = read(folder / "matrix.json")
    main = read(folder / "frames.json")
    build = digest((project / "web/studio-build.json").read_bytes())
    fps = summary["coverage"]["fps"]
    require(matrix["buildSha256"] == summary["buildSha256"] == build and
            matrix["fps"] == fps and type(fps) is int and 24 <= fps <= 120, "Packet build/clock mismatch")
    parts = [build, summary["specSha256"], summary["profileSha256"]]
    reference = (project / "assets/master.png").read_bytes()
    parts.append(digest(reference))
    if out:
        (out / "reference.png").write_bytes(reference)
    clips = {}
    for j, cam in enumerate(CAMERAS):
        clips[cam] = []
        for group, rows in enumerate((main[cam], matrix["cameras"][cam])):
            require(rows, f"No frames for {cam}")
            parts.append([cam, group, len(rows)])
            for i, row in enumerate(rows):
                require(row["index"] == i and row["time"] == i / fps, f"{cam} invalid clock at {i}")
                file = folder / row["file"]
                ext = file.suffix
                require(ext in (".png", ".webp") and file.resolve().is_relative_to(folder.resolve()),
                        "Unexpected review file")
                name = f"{j}-{len(clips[cam]):06d}{ext}"
                if out:
                    data = file.read_bytes()
                    require(digest(data) == row["fileSha256"], f"{cam} changed image at {i}")
                    (out / name).write_bytes(data)
                parts.append(row["fileSha256"])
                clips[cam].append(name)
    info = dict(format="studio-playback/1", fps=fps, buildSha256=build,
                packetSha256=digest(json.dumps(parts, separators=(',', ':')).encode()),
                counts={cam: len(rows) for cam, rows in clips.items()},
                mainFrames={cam: len(main[cam]) for cam in CAMERAS})
    return info, clips


def create(project, qa, out):
    project, qa, out = map(Path, (project, qa, out))
    require(not out.resolve().is_relative_to((project / "web").resolve()), "Write outside web/")
    out.mkdir(parents=True, exist_ok=False)
    info, clips = packet_info(project, qa, out)
    info["ticket"] = secrets.token_hex(16)
    page = Path(__file__).with_name("review_player.html").read_text(encoding="utf-8")
    (out / "index.html").write_text(page.replace("__MEDIA__", json.dumps(dict(info=info, clips=clips))),
                                    encoding="utf-8")
    tickets = qa / "review-tickets"
    tickets.mkdir(exist_ok=True)
    with (tickets / (info["ticket"] + ".json")).open("x", encoding="utf-8") as f:
        json.dump(info, f)
    return info


def validate_critics(project, qa, paths, author, required):
    """Validate duration, sequence and attribution. A receipt cannot prove human attention."""
    info, _ = packet_info(project, qa)
    require(len(paths) >= required, f"Need {required} independent playback review(s), got {len(paths)}")
    tickets, people, sessions, notes = set(), {author.strip().casefold()}, set(), set()
    for path in paths:
        record = read(path)
        ticket = record["ticket"]
        require(re.fullmatch('[0-9a-f]{32}', ticket) and ticket not in tickets, "Invalid or repeated review ticket")
        tickets.add(ticket)
        issued = read(qa / "review-tickets" / (ticket + ".json"))
        require(issued == dict(info, ticket=ticket) and all(record[k] == v for k, v in info.items()),
                "Review belongs to a different take, build or clip")
        name = record['reviewer'].strip().casefold()
        session = record['session'].strip().casefold()
        require(name and session and session not in sessions and name not in people and
                record.get("mode") == "blind" and record["reviewerType"] in ("agent","human"),
                "Use distinct independent reviewers and sessions, separate targeted checks")
        people.add(name)
        sessions.add(session)
        require(record.get("decision") == "pass" and record.get("openFindings") == [],
                "Independent review pending or has open findings")
        for camera, count in info["counts"].items():
            for speed, rate in SPEEDS.items():
                shot = record['playback'][camera][speed]
                durations = shot["durationsMs"]
                period = 1000 / (info['fps'] * rate)
                require(shot['first'] == 0 and shot['last'] == count - 1 and len(durations) == count and
                        all(type(n) in (int, float) and math.isfinite(n) and .80 * period <= n <= max(1000, 5*period)
                            for n in durations) and sum(durations) >= .96 * count * period,
                        f"{camera} {speed}: incomplete or incorrect playback timing")
                note = shot["observation"].strip()
                require(type(shot["frame"]) is int and 0 <= shot["frame"] < count and
                        len(note) >= 8 and note not in notes, f"{camera} {speed}: add a distinct observation and frame")
                notes.add(note)
    return len(tickets)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["review-pack"])
    for k in ("project", "qa", "out"):
        parser.add_argument("--"+k, type=Path, required=True)
    args = parser.parse_args()
    try:
        info = create(args.project, args.qa, args.out)
        print(json.dumps(dict(status="review-pending", passed=False, index=str(args.out/"index.html"), **info)))
    except (ValueError, OSError, TypeError, KeyError, AttributeError) as exc:
        print(json.dumps(dict(passed=False, issues=[str(exc)])))
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
