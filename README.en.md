<div align="center">

<img src="site/mark.svg" width="72" alt="" />

# img2live2d

**Turn a single illustration into a moving Live2D character.**

This skill guides your AI assistant through layer separation, inpainting and rigging.

**Creating a new model requires Nano Banana 3** through **Antigravity** or an **API**.

[![Download img2live2d](https://img.shields.io/badge/Skill-ZIP-b73567)](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/img2live2d-skill.zip)
[![Download Little Devil Kouhai](https://img.shields.io/badge/VTube_Studio-ZIP-b73567)](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vts.zip)
[![Code license](https://img.shields.io/badge/Code-MIT-665666)](LICENSE)

[Start](#quick-start) · [Screenshots](#screenshots) · [Files](#example-files) · [Tools](docs/tools.md) · [中文](README.md)

<a href="https://youngstudent2.github.io/img2live2d-skill/showcase.mp4"><img src="docs/media/preview.webp" width="990" alt="Little Devil Kouhai. The original illustration stays still on the left as the rig turns, blinks and pouts on the right. Open the full video." /></a>

**[Try it](https://youngstudent2.github.io/img2live2d-skill/demo/index.en.html)** · **[▶︎ 18s video](https://youngstudent2.github.io/img2live2d-skill/showcase.mp4)** · [Project site](https://youngstudent2.github.io/img2live2d-skill/index.en.html)

[Compare the same motion before and after skinning](https://youngstudent2.github.io/img2live2d-skill/quality/index.en.html#skinning) · [Rig hair, tails and arms](skills/img2live2d/references/13_skeleton.md)

</div>

---

## [T1 demo · Chibi Gemini](https://youngstudent2.github.io/img2live2d-skill/demo/index.en.html?model=gemini)

<a href="https://youngstudent2.github.io/img2live2d-skill/demo/index.en.html?model=gemini"><img src="examples/gemini-chibi/preview.png" align="right" width="112" alt="Try Chibi Gemini in the demo" /></a>

One illustration, 103 layers and six expressions. Try a blink and a wink, then move the pointer up to make her look up.

[Try the demo](https://youngstudent2.github.io/img2live2d-skill/demo/index.en.html?model=gemini) · [Files and credits](examples/gemini-chibi/) · [Check motion](skills/img2live2d/references/16_regression.md)

<br clear="right" />

## What's new in v1.5.0

[Try the 23 expressions](https://youngstudent2.github.io/img2live2d-skill/expressions/index.en.html) or [download the release](https://github.com/youngstudent2/img2live2d-skill/releases/latest).

Installation can now skip the large demo assets. The new [motion regression checks](skills/img2live2d/references/16_regression.md) let you save a frame where a blink, head tilt or expression change goes wrong and replay it after rebuilding. The demo lets you switch between Little Devil Kouhai and Chibi Gemini.

You can also check for [duplicate paint and missing details](skills/img2live2d/references/15_layer_ownership_and_showcase.md) and [seams that come apart in motion](skills/img2live2d/references/14_motion_contacts.md). Both checks include small synthetic tests.

## Quick start

For automatic layer separation and inpainting, choose one way to access Nano Banana 3.

- **Antigravity** with Nano Banana 3 image editing enabled.
- **An API** that supports Nano Banana 3 image editing, connected to your AI assistant.

The skill includes no model access, API key or credits. You can [try the demo](https://youngstudent2.github.io/img2live2d-skill/demo/index.en.html) or use the ready-made VTube Studio model without either setup.

Install Git and Node.js 22.20.0 or later. Run this command in your project folder and select your AI assistant. Keep the `/skills/img2live2d` suffix so the CLI can skip the demo assets.

```sh
npx skills@1.11.0 add youngstudent2/img2live2d-skill/skills/img2live2d
```

If the download is still large or Git times out, use this command instead. It installs the [skill ZIP from the main branch](https://youngstudent2.github.io/img2live2d-skill/img2live2d.zip) without cloning the repository.

```sh
npx skills@1.11.0 add https://youngstudent2.github.io/img2live2d-skill/img2live2d.zip
```

[Start with your own illustration](skills/img2live2d/references/10_project_and_studio.md) or run the [offline self-test](docs/tools.md). The tools use Node.js 22+ and Python, tested with Python 3.10.

[Resume interrupted edits](skills/img2live2d/references/08_plate_generation.md) and reuse approved artwork. One layer manifest feeds the PSD exporter and Web preview. Record turns, blinks and expression changes for [frame-by-frame review](skills/img2live2d/references/07_motion_recording.md).

New characters use the [original Studio](skills/img2live2d/templates/studio-v3) layout and WebGL engine from T1 onward. Move the pointer to direct the eyes and head. Drag to pan, double-click to reset, or Alt-click to find the layers behind a pixel. Separate eye and mouth artwork is required for facial motion.

Use [`verify-studio`](docs/tools.md#studio) to inspect both close-up and full-body transitions. Missing bindings or unreviewed motion leave the build in preview.

<details>
<summary>Install from a ZIP instead</summary>

Download the [latest release](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/img2live2d-skill.zip) or use the ZIP above, which tracks the main branch. Extract the whole `img2live2d` folder into your assistant’s skills directory and check for `img2live2d/SKILL.md`.

| Assistant | Project directory |
| :--- | :--- |
| Codex · Antigravity · Cursor | `.agents/skills` |
| Claude Code | `.claude/skills` |

We checked that the CLI installed the files in these project folders. End-to-end model production has not been tested in every client.

</details>

Open a new session with an assistant that can edit images and run commands. Replace `character.png` with the name of your illustration.

```text
Use img2live2d to rig character.png.
Keep the original art style.
Show me a bust preview with head turns,
blinks and a smile. Once I approve it,
export the model for VTube Studio.
```

Choose **T1** for waist-up streaming or **T2** for a full-body rig. All six tiers include a PSD, Web Studio and a VTube Studio package by default. For new projects, `init` defaults to **T3** with 220–350 layers and 16 expressions.

The former T3–T6 are now T1–T4, in order. Existing projects keep their own `rig_spec.json`. T5 and T6 retain T4’s head angles while adding finer detail behind moving parts, more expressions and more coordinated motion. See the [tier budgets](docs/tools.md#tiers), [checks and `cook` settings](skills/img2live2d/references/00_presets_and_spec_matrix.md) and [setup guide](https://youngstudent2.github.io/img2live2d-skill/docs/index.en.html).

## Screenshots

Move the pointer or drag on the stage to make [Little Devil Kouhai](https://youngstudent2.github.io/img2live2d-skill/demo/index.en.html) turn her head. In the [expression gallery](https://youngstudent2.github.io/img2live2d-skill/expressions/index.en.html), play all 23 expressions or hold one angle and compare smiles.

| Laugh | Pout |
| :---: | :---: |
| ![Closed eyes and smiling mouth](docs/media/laugh.webp) | ![A close-up of the pout with a head tilt](docs/media/pout.webp) |
| **Full view** | **Deformation mesh** |
| ![Full character on the web stage](docs/media/full.webp) | ![Deformation mesh for the face, hair and clothes](docs/media/mesh.webp) |

<details>
<summary>Archive · the original 16 native expressions</summary>

![Expression sheet rendered offline from the native model](examples/little-devil-kouhai/qa/native-expressions.png)

</details>

## How it works

- **Separate the artwork.** Hide the bangs in the [layer explorer](https://youngstudent2.github.io/img2live2d-skill/explorer/index.en.html) and see which parts of the forehead they cover.
- **Paint behind the layers.** Fill the missing areas before rigging so the hair can swing aside. Follow the [seven steps](https://youngstudent2.github.io/img2live2d-skill/making-of/index.en.html) from the original drawing to the exported model.
- **Check the motion.** Watch the jawline as the character laughs and the mouth as she pouts. [Step through the tests](https://youngstudent2.github.io/img2live2d-skill/quality/index.en.html) to catch gaps that appear for a single frame.

## Example files

| Goal | Little Devil Kouhai |
| :--- | :--- |
| Inspect the artwork | [Illustration PNG](examples/little-devil-kouhai/assets/master_4k.png) · [265-layer PSD](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-psd.zip) · [Layers and source images](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-materials.zip) |
| Run the model locally | [Web Studio](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-web.zip) · [Setup](examples/little-devil-kouhai/#web-studio) · [Motion tests](examples/little-devil-kouhai/qa/README.md) |
| VTube Studio | [4K](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vts.zip) · [2K](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vts-2k.zip) · [Setup and hotkeys](examples/little-devil-kouhai/#vtube-studio) |
| VBridger | [4K](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vbridger.zip) · [2K](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vbridger-2k.zip) |
| Rebuild the model | [Full project](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-full-project.zip) · [Skill](skills/img2live2d/SKILL.md) · [Tools and guides](docs/tools.md) |

[All downloads](https://youngstudent2.github.io/img2live2d-skill/downloads/index.en.html) · [GitHub Releases](https://github.com/youngstudent2/img2live2d-skill/releases/latest) · [SHA-256 checksums](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/SHA256SUMS.txt)

The VTube Studio package includes a runtime `.moc3` model. An editable Cubism Editor `.cmo3` file is not included.

## Credits and license

The illustration was generated with gpt-image-2. Antigravity created the original skill and led model production. Codex contributed inspection tools, motion tests and rig refinements. [Full credits](examples/little-devil-kouhai/CREDITS.md)

The skill, code and docs use the [MIT license](LICENSE). The [artwork and model terms](examples/little-devil-kouhai/LICENSE-ARTWORK.md) allow monetized personal livestreams and **prohibit reselling the model**.

Neither license covers the character assets in the separate [Chibi Gemini Web demo](examples/gemini-chibi/).
