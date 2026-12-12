"""Match a native image handoff to the local Antigravity tool record."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import url2pathname

UUID = re.compile(r'[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}', re.I)
SAVED = re.compile(r'^Generated image is saved at (.+?\.(?:png|jpe?g|webp))\.?\s*$', re.I | re.M)
VARIANTS = ('antigravity-cli', 'antigravity')
RECORD_ERRORS = (ValueError, OSError, KeyError, TypeError, AttributeError, RuntimeError)


def _unpack(value):
    if isinstance(value, str) and value.startswith(('"', '[', '{')):
        return json.loads(value)
    return value


def _path(value):
    if not isinstance(value, str):
        return None
    if value.startswith('file:///'):
        value = url2pathname(urlsplit(value).path)
    return Path(value)


def _logs(parent):
    """Only declared image agents, never unrelated conversations or linked logs."""
    directory = parent / '.system_generated/subagents'
    if directory.resolve() != directory or not directory.is_dir():
        return
    for entry in directory.glob('*.json'):
        try:
            if not UUID.fullmatch(entry.stem) or entry.resolve() != entry or not entry.is_file():
                continue
            meta = json.loads(entry.read_bytes())
            if (meta.get('conversationId') != entry.stem or
                    meta['subagentDescriptor'].get('typeName') != 'image-generator'):
                continue
            log = parent.parent / entry.stem / '.system_generated/logs/transcript.jsonl'
            if log.resolve() == log and log.is_file():
                yield entry.stem, log
        except RECORD_ERRORS:
            continue


def _arguments(call):
    # Tool arguments in AG's JSONL are themselves JSON strings on some versions.
    args = {k.lower().replace('_', ''): v for k, v in _unpack(call['args']).items()}
    paths = _unpack(args.get('imagepaths'))
    return args, paths if isinstance(paths, list) else []


def _attempts_in_log(log, jobs):
    with log.open('rb') as stream:
        for line in stream:
            try:
                calls = json.loads(line).get('tool_calls')
            except RECORD_ERRORS:
                # The active stream may have an incomplete final line.
                continue
            if not isinstance(calls, list):
                continue
            for call in calls:
                try:
                    if call.get('name') != 'generate_image':
                        continue
                    _, paths = _arguments(call)
                    for value in paths:
                        key = jobs.get(_path(value))
                        if key:
                            yield key
                            break
                except RECORD_ERRORS:
                    continue


def native_attempts(conversation: str, jobs: dict[Path, str]) -> dict[str, int]:
    """Count calls, including rejected requests, once per first matching project input."""
    if not jobs or not isinstance(conversation, str) or not UUID.fullmatch(conversation):
        return {}
    totals = Counter()
    for variant in VARIANTS:
        try:
            parent = (Path.home() / '.gemini' / variant / 'brain').resolve() / conversation
            for agent, log in _logs(parent):
                counts = Counter()
                try:
                    counts.update(f'native:{agent}:{key}' for key in _attempts_in_log(log, jobs))
                except OSError:
                    pass
                totals |= counts  # Don't double-charge a mirrored CLI/desktop transcript.
        except RECORD_ERRORS:
            continue
    return dict(totals)


def _count(log, artifact, source):
    count, matched = 0, False
    prefix = re.sub(r'_\d{13}$', '', artifact.stem)
    batch = set()
    with log.open(encoding='utf-8-sig') as stream:
        for line in stream:
            if not line.strip():
                continue
            event = json.loads(line)
            if event.get('tool_calls'):
                batch.clear()
            for call in event.get('tool_calls') or []:
                if call.get('name') != 'generate_image':
                    continue
                args, paths = _arguments(call)
                valid = any(_path(p) == source for p in paths)
                count += int(valid)
                # AG lowercases the saved filename even for mixed-case ImageName.
                if str(_unpack(args.get('imagename')) or '').casefold() == prefix.casefold():
                    batch.add(valid)
            if event.get('type') == 'GENERIC' and batch == {True}:
                saved = SAVED.search(event.get('content') or '')
                if saved and _path(saved[1]) == artifact:
                    matched = True
    return count if matched else 0


def native_receipt(artifact: Path, input_path: Path) -> dict:
    """Return local provenance only. A missing or incomplete record can be retried."""
    try:
        file = artifact.resolve(strict=True)
        source = input_path.resolve(strict=True)
        parent, brain = file.parent, file.parent.parent
        if (not file.is_file() or not source.is_file() or not UUID.fullmatch(parent.name)
                or not any(brain == (Path.home() / '.gemini' / variant / 'brain').resolve()
                           for variant in VARIANTS)):
            raise ValueError
        for agent, log in _logs(parent):
            try:
                calls = _count(log, file, source)
            except RECORD_ERRORS:
                # Other agents may still be writing their logs.
                continue
            if calls:
                digest = sha256()
                with file.open('rb') as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                        digest.update(chunk)
                return dict(provider='antigravity:image-generator', conversation=parent.name,
                            agent=agent, artifact=file.name, calls=calls, sourceHash=digest.hexdigest())
    except (ValueError, OSError, RuntimeError):
        pass
    raise ValueError('No matching image-generator record. Retry after the native log is complete.')
