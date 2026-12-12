<div align="center">

<img src="site/mark.svg" width="72" alt="" />

# img2live2d

**Turn a single illustration into a moving Live2D character.**

This skill guides your AI assistant through separating layers, painting in hidden details and rigging head turns, blinks and expressions.

[![Download img2live2d](https://img.shields.io/badge/Skill-ZIP-b73567)](https://youngstudent2.github.io/img2live2d-skill/img2live2d.zip)
[![Download Little Devil Kouhai](https://img.shields.io/badge/VTube_Studio-ZIP-b73567)](https://youngstudent2.github.io/img2live2d-skill/kouhai-vts.zip)
[![Code license](https://img.shields.io/badge/Code-MIT-665666)](LICENSE)

[Quick start](#quick-start) · [Screenshots](#screenshots) · [Example files](#example-files) · [Tools](docs/tools.md) · [简体中文](README.md)

<a href="https://youngstudent2.github.io/img2live2d-skill/showcase.mp4"><img src="docs/media/preview.webp" width="990" alt="Little Devil Kouhai. The original illustration stays still on the left as the rig turns, blinks and pouts on the right. Open the full video." /></a>

**[Try the demo](https://youngstudent2.github.io/img2live2d-skill/demo/)**　·　**[▶ Watch the 18-second video](https://youngstudent2.github.io/img2live2d-skill/showcase.mp4)**　·　[Project site](https://youngstudent2.github.io/img2live2d-skill/)

</div>

---

## Quick start

1. [Download the skill](https://youngstudent2.github.io/img2live2d-skill/img2live2d.zip). Extract the `img2live2d` folder into the skills directory for your assistant. The example model is a separate download.
2. Open a new session in the folder that contains your illustration. Use an assistant that can edit images and run local commands.
3. Replace `character.png` with your filename and try this prompt.

```text
Use img2live2d to turn character.png into a Live2D model. Keep the original art style.
Start with a bust preview. Show me the character turning, blinking and smiling before exporting for VTube Studio.
```

| Assistant | Where to put the skill |
| :--- | :--- |
| Codex | `~/.codex/skills/img2live2d/SKILL.md` |
| Antigravity | `~/.gemini/config/skills/img2live2d/SKILL.md` |
| Claude Code | `~/.claude/skills/img2live2d/SKILL.md` |

Choose the [level of detail](skills/img2live2d/references/00_presets_and_spec_matrix.md) with your assistant. For a quick preview, start with T1 or T2. For live tracking in VTube Studio, we recommend T3 or higher. The optional `cook` skill adds more review passes.

## Screenshots

[Little Devil Kouhai](https://youngstudent2.github.io/img2live2d-skill/demo/) has 16 expressions. Move the pointer or drag on the stage to turn her head. Switch to the mesh view to see how the layers bend.

| Laugh | Pout |
| :---: | :---: |
| ![Closed eyes and smiling mouth](docs/media/laugh.webp) | ![A close-up of the pout with a head tilt](docs/media/pout.webp) |
| **Full view** | **Deformation mesh** |
| ![Full character on the web stage](docs/media/full.webp) | ![Deformation mesh for the face, hair and clothes](docs/media/mesh.webp) |

<details>
<summary>See all 16 expressions from the VTube Studio model</summary>

![Expression sheet rendered offline from the native model](examples/little-devil-kouhai/qa/native-expressions.png)

</details>

## How it works

- **Separate the artwork.** Eyelids, pupils, bangs and clothes need to move independently. The layered PSD keeps them aligned with the illustration.
- **Paint behind the layers.** When the bangs swing aside, they reveal part of the forehead the artist never had to draw. The assistant fills that area before rigging.
- **Check the motion.** Turn the head while switching expressions. Watch the jawline as the character laughs, the mouth as she pouts and the join between the neck and collar.

## Example files

| Goal | Little Devil Kouhai |
| :--- | :--- |
| Inspect the artwork | [Illustration PNG](examples/little-devil-kouhai/assets/master_4k.png) · [265-layer PSD](https://raw.githubusercontent.com/youngstudent2/img2live2d-skill/main/examples/little-devil-kouhai/assets/kouhai_commercial_200layers_4k.psd) · [Layers](examples/little-devil-kouhai/layers/) · [Source plates](examples/little-devil-kouhai/assets/plates/) |
| Test the rig | [Web demo](https://youngstudent2.github.io/img2live2d-skill/demo/) · [Local Web Studio](examples/little-devil-kouhai/#web-studio) · [Motion checks](examples/little-devil-kouhai/qa/README.md) |
| Use VTube Studio | [Download ZIP](https://youngstudent2.github.io/img2live2d-skill/kouhai-vts.zip) · [Setup and hotkeys](examples/little-devil-kouhai/#vtube-studio) |
| Explore the workflow | [SKILL.md](skills/img2live2d/SKILL.md) · [Commands and guides](docs/tools.md) |

## Credits and license

Antigravity created the original skill and led model production. Codex contributed inspection tools, motion tests and rig refinements. [Full credits](examples/little-devil-kouhai/CREDITS.md)

The skill, code and docs use the [MIT license](LICENSE). The [artwork and model terms](examples/little-devil-kouhai/LICENSE-ARTWORK.md) allow monetized personal livestreams and **prohibit reselling the model**.
