# Export a layered PSD

Use the approved RGBA cutouts to prepare an editable file for handoff. Antigravity authored the original `psd_exporter.py` and folder convention. The portable exporter reads the project's `layers.json` directly. It needs Python 3.10+ and Pillow. It runs offline without the demo or a Photoshop installation.

From the installed skill directory, run

```sh
node scripts/l2d.mjs psd --project ./character
node scripts/l2d.mjs validate-psd --file ./character/export/model.psd --project ./character
```

`--out path/to/character.psd` overrides the default `<project>/export/model.psd`. Export writes a temporary file beside the destination, checks it against the original layers, then replaces the target. Keep manual edits in a separate file.

## Layer manifest

```json
{
  "width": 128,
  "height": 192,
  "layers": [
    {"id":"back", "name":"后发", "group":"头发", "file":"layers/back.png"},
    {"id":"shine", "group":"头发", "file":"layers/shine.png", "x":20, "y":8, "opacity":0.6, "clipBy":"back"},
    {"id":"face", "name":"脸", "file":"layers/face.png", "visible":true}
  ]
}
```

- List layers from bottom to top. Each needs a unique string `id` and a project-relative `file` pointing to one RGBA PNG inside the project. Crop transparent margins before export to reduce memory and file size. The integer top-left offset `x,y` defaults to `0,0`. Every rectangle must fit the canvas.
- `name` defaults to the ID. Adjacent layers with the same nonempty `group` share a folder. A sequence of A, B, A creates three folders to keep the original draw order. Names may contain Chinese characters.
- `opacity` defaults to 1 and rounds to the nearest 8-bit value. `visible` defaults to true. `blend` accepts `normal` (default), `multiply`, `screen` or `add`. A `clipBy` stack must immediately follow its unclipped base in the same folder. Bake inverse masks into PNG alpha before export.
- Output is RGB/8 PSD v1 with 300 dpi metadata, RLE-compressed channels and a merged preview. Limits are 30,000 px per axis, 64 megapixels, 8,000 art layers, 255 UTF-16 code units per name and a file size below 2 GiB.

## What validation covers

`validate-psd` reads this exporter's file format. It checks the header, resolution, folder pairs, bounds, channel lengths, PackBits rows and an embedded SHA-256 digest covering all layer records and pixels, including hidden layers. It recomposes the decoded layers and compares all four channels to the merged preview. Passing returns JSON with `valid: true` and `pixel_check: true`. A mismatch exits nonzero.

Supply `--project` to compare the metadata and every original RGBA byte against the project on disk. Without the project, `source_verified` is false. This check targets the unedited export. Other editors can change the compression, resources or layer layout when saving. Check clipping, blend appearance and margins in the destination editor before delivery. A PSD does not include a rig or establish that the model animates correctly.
