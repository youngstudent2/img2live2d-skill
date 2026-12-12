<div align="center">

<img src="site/mark.svg" width="72" alt="" />

# img2live2d

**把一张立绘变成会动的 Live2D。**

这个 Skill 教 AI 助手拆分图层、补画被遮住的部分，再让角色转头、眨眼、换表情。

[![Download img2live2d](https://img.shields.io/badge/Skill-ZIP-b73567)](https://youngstudent2.github.io/img2live2d-skill/img2live2d.zip)
[![Download Little Devil Kouhai](https://img.shields.io/badge/VTube_Studio-ZIP-b73567)](https://youngstudent2.github.io/img2live2d-skill/kouhai-vts.zip)
[![Code license](https://img.shields.io/badge/Code-MIT-665666)](LICENSE)

<a name="english"></a>

[快速开始](#快速开始) · [演示截图](#演示截图) · [示例文件](#示例文件) · [工具速查](docs/tools.md) · [English](README.en.md)

<a href="https://youngstudent2.github.io/img2live2d-skill/showcase.mp4"><img src="docs/media/preview.webp" width="990" alt="小恶魔学妹，左边是原画，右边是会转头、眨眼和鼓嘴的 Live2D 模型。点击播放完整演示。" /></a>

**[在线体验](https://youngstudent2.github.io/img2live2d-skill/demo/)**　·　**[▶ 观看 18 秒演示](https://youngstudent2.github.io/img2live2d-skill/showcase.mp4)**　·　[项目介绍](https://youngstudent2.github.io/img2live2d-skill/)

</div>

---

<a name="中文说明"></a>

## 快速开始

1. [下载 Skill](https://youngstudent2.github.io/img2live2d-skill/img2live2d.zip)，解压后把 `img2live2d` 文件夹放进助手的技能目录。示例模型可以单独下载。
2. 用能编辑图片、运行本地命令的 AI 助手，在立绘所在的文件夹里新开一个会话。
3. 把下面的文件名换成你的立绘，发给助手。

```text
用 img2live2d 把「立绘.png」做成 Live2D，保留原画风格。
先给我看半身预览，试一下转头、眨眼和微笑。确认后再导出 VTube Studio 模型包。
```

| 助手 | 安装后应能找到这个文件 |
| :--- | :--- |
| Codex | `~/.codex/skills/img2live2d/SKILL.md` |
| Antigravity | `~/.gemini/config/skills/img2live2d/SKILL.md` |
| Claude Code | `~/.claude/skills/img2live2d/SKILL.md` |

开工前，助手会和你确认[制作档位](skills/img2live2d/references/00_presets_and_spec_matrix.md)。想先看效果可以选 T1 或 T2，准备用于 VTube Studio 直播，建议从 T3 起步。需要多轮检查和精修时，可以配合 `cook` 使用。

## 演示截图

[小恶魔学妹](https://youngstudent2.github.io/img2live2d-skill/demo/)有 16 种表情。移动鼠标或用手指拖动，就能让她转头。切换到「网格」，还能看到每块图层是怎么跟着动的。

| 大笑 | 鼓嘴 |
| :---: | :---: |
| ![大笑时的闭眼和嘴型](docs/media/laugh.webp) | ![歪头鼓嘴的特写](docs/media/pout.webp) |
| **全身** | **变形网格** |
| ![小恶魔学妹全身预览](docs/media/full.webp) | ![脸部、头发和服装的变形网格](docs/media/mesh.webp) |

<details>
<summary>展开查看 VTube Studio 模型的 16 种表情</summary>

![从原生模型离线渲染的表情对照图](examples/little-devil-kouhai/qa/native-expressions.png)

</details>

## 立绘是怎么动起来的？

- **拆分图层。** 眨眼时眼皮要合上，眼珠还要能左右看。把这些部件拆到不同图层里，叠起来仍然是原来的立绘。
- **补画遮挡。** 刘海一摆，原先被挡住的额头就露出来了。绑定前先把这块补齐，头发移开时才不会露底。
- **绑定后连起来看。** 让角色一边转头一边换表情，检查大笑时下巴有没有拉长、鼓嘴时嘴巴有没有偏、低头时领口有没有裂开。

## 示例文件

| 想做什么 | 小恶魔学妹 |
| :--- | :--- |
| 查看原画和分层 | [原画 PNG](examples/little-devil-kouhai/assets/master_4k.png) · [265 层 PSD](https://raw.githubusercontent.com/youngstudent2/img2live2d-skill/main/examples/little-devil-kouhai/assets/kouhai_commercial_200layers_4k.psd) · [拆件](examples/little-devil-kouhai/layers/) · [补画素材](examples/little-devil-kouhai/assets/plates/) |
| 在浏览器里试动作 | [互动演示](https://youngstudent2.github.io/img2live2d-skill/demo/) · [本地 Web Studio](examples/little-devil-kouhai/#web-studio) · [动态检查记录](examples/little-devil-kouhai/qa/README.md) |
| 导入 VTube Studio | [下载模型包](https://youngstudent2.github.io/img2live2d-skill/kouhai-vts.zip) · [安装和快捷键](examples/little-devil-kouhai/#vtube-studio) |
| 了解制作过程 | [SKILL.md](skills/img2live2d/SKILL.md) · [工具命令和制作手册](docs/tools.md) |

## 制作与许可

Antigravity 制作了原版 Skill 并主导示例模型制作。Codex 参与工具移植、动态检查和后续绑定调整。[完整制作说明](examples/little-devil-kouhai/CREDITS.md)

Skill、代码和文档采用 [MIT 许可](LICENSE)。小恶魔学妹的立绘、模型和演示素材适用[角色素材许可](examples/little-devil-kouhai/LICENSE-ARTWORK.md)，**允许个人直播变现，禁止转售模型**。
