"""Check Cubism Glue vertex indexing, weights and native post-deformation behavior."""
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts/vts"))
from moc3_eval_bridge import Model, detect
from moc3_writer import ArtMeshKeyform, Moc3ArtMesh, Moc3Builder
sys.path.pop(0)


def panels():
    """Three adjacent quads, each translating at a different velocity."""
    builder = Moc3Builder(512, 512)
    builder.add_parameter("ParamMove", -1, 1, 0)
    builder.add_part("Root")
    for i, name in enumerate(("A", "B", "C")):
        x = (i - 1) * .25
        base = [x, 0, x+.25, 0, x+.25, .5, x, .5]
        forms = []
        for t in (-1, 0, 1):
            points = [v + i*t*(.125 if j % 2 == 0 else .0625) for j, v in enumerate(base)]
            forms.append(ArtMeshKeyform(points, draw_order=500+i))
        builder.add_art_mesh(Moc3ArtMesh(
            name, 0, [0, 0, 1, 0, 1, 1, 0, 1], [0, 1, 2, 0, 2, 3],
            parent_part_id="Root", normal_axes=[("ParamMove", [-1, 0, 1])], keyforms=forms))
    return builder


def connect(builder):
    builder.add_glue("AB", "A", "B", [(1, 0, .25), (2, 3, 1)])
    builder.add_glue("BC", "B", "C", [(1, 0, 0)])


class GlueWriter(unittest.TestCase):
    def test_sections(self):
        b = panels()
        data = b.build()
        start = struct.unpack_from("<I", data, 64)[0]
        self.assertEqual(struct.unpack_from("<3I", data, start + 20*4), (0, 0, 0))
        connect(b)
        data = b.build()
        self.assertEqual(data, b.build())
        sections = struct.unpack_from("<160I", data, 64)
        self.assertEqual(struct.unpack_from("<3I", data, sections[0]+20*4), (2, 6, 2))
        self.assertEqual(struct.unpack_from("<2I", data, sections[96]), (0, 4))
        self.assertEqual(struct.unpack_from("<2I", data, sections[97]), (4, 2))
        self.assertEqual(struct.unpack_from("<6f", data, sections[98]), (.25, .75, 1, 0, 0, 1))
        self.assertEqual(struct.unpack_from("<6H", data, sections[99]), (1, 0, 2, 3, 1, 0))
        self.assertEqual(struct.unpack_from("<2f", data, sections[100]), (1, 1))

    def test_invalid_seams_are_atomic(self):
        b = panels()
        before = b.build()
        for name, target, pairs in [
            ("", "B", [(0, 0, .5)]), ("缝"*22, "B", [(0, 0, .5)]),
            ("AB", "A", [(0, 0, .5)]), ("AB", "unknown", [(0, 0, .5)]),
            ("AB", "B", []), ("AB", "B", [(0, 0, .5), (0, 1, 0)]),
            ("AB", "B", [(0, 0, .5), (1, 4, 0)]), ("AB", "B", [(-1, 0, .5)]),
            ("AB", "B", [(0, .5, 0)]), ("AB", "B", [(0, 0, float("nan"))]),
            ("AB", "B", [(0, 0, -.1)]), ("AB", "B", [(0, 0, 1.1)])
        ]:
            with self.subTest(name=name, target=target, pairs=pairs), self.assertRaises(ValueError):
                b.add_glue(name, "A", target, pairs)
        self.assertEqual(b.build(), before)
        connect(b)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            b.add_glue("AB", "B", "C", [(2, 3, 0)])
        with self.assertRaisesRegex(ValueError, "partner"):
            b.add_glue("AC", "C", "A", [(2, 1, 0)])

    def test_official_core_motion(self):
        backend = detect()
        if backend["backend"] != "official_cubism_core":
            self.skipTest("Requires installed Cubism Core")
        builder = panels()
        connect(builder)
        with TemporaryDirectory() as tmp:
            model = Path(tmp) / "seams.moc3"
            model.write_bytes(builder.build())
            core = Model(backend["path"], model)
            self.assertEqual(core.consistent, 1)
            for t in (0, .5, 1, -1, -.25, 0):
                core.frame({"ParamMove": t})
                a, b, c = [core.positions[i][:8] for i in range(3)]
                # Core exposes the drawable Y axis pointing upward.
                self.assertEqual(a[2:4], b[:2])
                self.assertEqual(a[2:4], [t*.03125, -t*.015625])
                self.assertEqual(a[4:6], b[6:])
                self.assertEqual(a[4:6], [t*.125, -.5-t*.0625])
                self.assertEqual(b[2:4], c[:2])
                self.assertEqual(c[:2], [.25+t*.125, -t*.0625])
                self.assertEqual(c[2:4], [.5+t*.25, -t*.125])


if __name__ == "__main__":
    unittest.main()
