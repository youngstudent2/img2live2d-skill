"""Offline, synthetic Antigravity receipts for desktop and CLI builds."""
import hashlib
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'skills/img2live2d/scripts'))
from plate_origin import native_attempts, native_receipt


def mock_trace(home: Path, input_path: Path, data: bytes, variant='antigravity-cli') -> Path:
    brain = home / '.gemini' / variant / 'brain'
    parent, child = brain / str(uuid4()), str(uuid4())
    agents = parent / '.system_generated/subagents'
    agents.mkdir(parents=True)
    (agents / f'{child}.json').write_text(json.dumps({
        'conversationId': child, 'subagentDescriptor': {'typeName': 'image-generator'}
    }), encoding='utf8')
    artifact = parent / 'clean_neck_1796837171492.png'
    artifact.write_bytes(data)
    logs = brain / child / '.system_generated/logs'
    logs.mkdir(parents=True)
    events = [
        {'type': 'PLANNER_RESPONSE', 'tool_calls': [{'name': 'generate_image', 'args': {
            'ImageName': json.dumps('clean_neck'),
            'ImagePaths': json.dumps([str(input_path.resolve())])
        }}]},
        {'type': 'GENERIC', 'content': f'Duration: 21s\nGenerated image is saved at {artifact}.'}
    ]
    (logs / 'transcript.jsonl').write_text(''.join(json.dumps(e) + '\n' for e in events), encoding='utf8')
    return artifact


class NativeReceiptTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()
        env = patch.dict(os.environ, HOME=str(self.home), USERPROFILE=str(self.home))
        env.start()
        self.addCleanup(env.stop)
        self.source = self.home / '立绘 crop.png'
        self.source.write_bytes(b'crop')
        self.file = mock_trace(self.home, self.source, b'art')
        self.descriptor = next((self.file.parent / '.system_generated/subagents').glob('*.json'))
        self.log = self.file.parent.parent / self.descriptor.stem / '.system_generated/logs/transcript.jsonl'

    def test_receipt(self):
        for variant in ('antigravity-cli', 'antigravity'):
            file = mock_trace(self.home, self.source, b'art', variant)
            result = native_receipt(file, self.source)
            self.assertEqual(result['calls'], 1)
            self.assertEqual(result['provider'], 'antigravity:image-generator')
            self.assertEqual(result['conversation'], file.parent.name)
            self.assertEqual(result['sourceHash'], hashlib.sha256(b'art').hexdigest())
            self.assertEqual(result['artifact'], file.name)
            self.assertNotIn(str(self.home), json.dumps(result))

    def test_retry_counts_only_matching_inputs(self):
        rows = self.log.read_text(encoding='utf8').splitlines()
        args = {'image_name': 'other', 'imagePaths': [str(self.file)]}
        other = {'tool_calls': [{'name': 'generate_image', 'args': args}]}
        self.log.write_text('\n'.join([json.dumps(other), rows[0], *rows]), encoding='utf8')
        result = native_receipt(self.file, self.source)
        self.assertEqual(result['calls'], 2)
        self.assertEqual(result['agent'], self.descriptor.stem)

    def test_normalized_filename_and_native_array(self):
        events = [json.loads(line) for line in self.log.read_text().splitlines()]
        events[0]['tool_calls'][0]['args'] = {
            'image_name': 'clean_NECK', 'imagePaths': [self.file.as_uri(), self.source.as_uri()]
        }
        self.log.write_text(''.join(json.dumps(e) + '\n' for e in events), encoding='utf8')
        self.assertEqual(native_receipt(self.file, self.source)['calls'], 1)

    def test_wrong_parent_tool_input_or_output(self):
        elsewhere = self.home / self.file.name
        elsewhere.write_bytes(b'art')
        for artifact, source in [(elsewhere, self.source), (self.file, elsewhere)]:
            with self.assertRaises(ValueError):
                native_receipt(artifact, source)
        original = self.log.read_text(encoding='utf8')
        for who, replacement in [('generate_image', 'run_command'), (self.file.name, 'other.jpg'),
                                 ('ImagePaths', 'OutputPaths'), ('clean_neck\\', 'wrong\\')]:
            self.log.write_text(original.replace(who, replacement), encoding='utf8')
            with self.assertRaises(ValueError):
                native_receipt(self.file, self.source)
        self.log.write_text(original, encoding='utf8')
        self.descriptor.write_text(self.descriptor.read_text().replace('image-generator', 'research'))
        with self.assertRaises(ValueError):
            native_receipt(self.file, self.source)

    def test_incomplete_log_can_retry(self):
        original = self.log.read_bytes()
        self.log.write_bytes(original[:-10])
        with self.assertRaises(ValueError):
            native_receipt(self.file, self.source)
        self.log.write_bytes(original)
        self.assertEqual(native_receipt(self.file, self.source)['calls'], 1)

    def test_attempts_include_failures_and_only_first_related_reference(self):
        jobs = {self.source: 'one', self.file: 'two'}
        parent, agent = self.file.parent.name, self.descriptor.stem
        expected = {f'native:{agent}:one': 2, f'native:{agent}:two': 1}
        elsewhere = str(self.home / 'unrelated.png')
        calls = [
            {'name': 'generate_image', 'args': {'ImagePaths': [elsewhere]}},
            {'name': 'read_file', 'args': {'ImagePaths': [str(self.source)]}},
            {'name': 'generate_image', 'args': {'image_paths': [elsewhere, self.file.as_uri(), str(self.source)]}},
            {'name': 'generate_image', 'args': json.dumps({'imagePaths': [self.source.as_uri()]})},
        ]
        with self.log.open('ab') as stream:
            stream.write(b'corrupt\n')
            stream.write(json.dumps({'tool_calls': calls}).encode() + b'\n')
            stream.write(b'{"type":"GENERIC","content":"429"}\n{"tool_calls":')
        self.assertEqual(native_attempts(parent, jobs), expected)
        self.assertEqual(native_attempts(parent, jobs), expected)
        self.assertEqual(native_attempts(parent, {self.source: 'one'}), {f'native:{agent}:one': 3})

    def test_attempts_scoped_to_valid_parent_and_agent(self):
        jobs = {self.source: 'neck'}
        parent = self.file.parent.name
        for unknown in (None, '', str(uuid4()), '../' + parent, str(self.file.parent)):
            self.assertEqual(native_attempts(unknown, jobs), {})
        another = mock_trace(self.home, self.source, b'other', 'antigravity')
        self.assertEqual(sum(native_attempts(another.parent.name, jobs).values()), 1)
        self.assertEqual(native_attempts(parent, jobs), {f'native:{self.descriptor.stem}:neck': 1})
        original = self.descriptor.read_bytes()
        self.descriptor.write_bytes(original.replace(b'image-generator', b'research'))
        self.assertEqual(native_attempts(parent, jobs), {})
        self.descriptor.write_bytes(b'incomplete')
        self.assertEqual(native_attempts(parent, jobs), {})
        self.descriptor.write_bytes(original)
        self.log.unlink()
        self.assertEqual(native_attempts(parent, jobs), {})


if __name__ == '__main__':
    unittest.main()
