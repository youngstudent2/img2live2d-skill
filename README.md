<div align="center">

<img src="site/mark.svg" width="72" alt="" />

# img2live2d

**把一张立绘变成会动的 Live2D。**

这个 Skill 教 AI 助手拆图、补画，让角色转头、眨眼、换表情。

**制作新模型需要 Nano Banana 3**，可通过 **Antigravity** 或 **API** 调用。

[![Download img2live2d](https://img.shields.io/badge/Skill-ZIP-b73567)](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/img2live2d-skill.zip)
[![Download Little Devil Kouhai](https://img.shields.io/badge/VTube_Studio-ZIP-b73567)](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vts.zip)
[![Code license](https://img.shields.io/badge/Code-MIT-665666)](LICENSE)

<a name="english"></a>

[快速开始](#快速开始) · [截图](#演示截图) · [示例](#示例文件) · [工具](docs/tools.md) · [English](README.en.md)

<a href="https://youngstudent2.github.io/img2live2d-skill/showcase.mp4"><img src="docs/media/preview.webp" width="990" alt="小恶魔学妹，左边是原画，右边是会转头、眨眼和鼓嘴的 Live2D 模型。点击播放完整演示。" /></a>

**[在线体验](https://youngstudent2.github.io/img2live2d-skill/demo/)** · **[▶︎ 18 秒演示](https://youngstudent2.github.io/img2live2d-skill/showcase.mp4)** · [项目介绍](https://youngstudent2.github.io/img2live2d-skill/)

[看同一段动作的前后对比](https://youngstudent2.github.io/img2live2d-skill/quality/#skinning) · [发束、尾巴和手臂怎么绑](skills/img2live2d/references/13_skeleton.md)

</div>

---

<a name="中文说明"></a>

## [T1 演示 · Q版 Gemini娘](https://youngstudent2.github.io/img2live2d-skill/demo/?model=gemini)

<a href="https://youngstudent2.github.io/img2live2d-skill/demo/?model=gemini"><img src="examples/gemini-chibi/preview.png" align="right" width="112" alt="Q版 Gemini娘，点击操作模型" /></a>

一张立绘，拆成 103 层，做了 6 个表情。试试闭眼和单眨眼，再把鼠标移到上方，看她抬头。

[打开互动演示](https://youngstudent2.github.io/img2live2d-skill/demo/?model=gemini) · [示例文件和署名](examples/gemini-chibi/) · [怎么检查动态穿帮](skills/img2live2d/references/16_regression.md)

<br clear="right" />

## v1.5.0 更新

[试试 23 种表情](https://youngstudent2.github.io/img2live2d-skill/expressions/) · [下载新版](https://github.com/youngstudent2/img2live2d-skill/releases/latest)

安装时可以跳过大型演示素材。新版 Skill 加入了[动作回归检查](skills/img2live2d/references/16_regression.md)，可以把眨眼、抬头和切换表情时出错的帧保存下来，重建后回放对比。在线演示现在可以在小恶魔学妹和 Q版 Gemini娘之间切换。

还可以单独排查[图层重复、饰品缺失](skills/img2live2d/references/15_layer_ownership_and_showcase.md)和[动作中接缝分离](skills/img2live2d/references/14_motion_contacts.md)。两项都附带合成测试。

## 快速开始

从一张立绘自动拆件、补画遮挡，需要以下两种方式之一。

- 用 **Antigravity**，确认账号能调用 Nano Banana 3 编辑图片。
- 用 **API**，把支持 Nano Banana 3 图像编辑的接口接入你的 AI 助手。

Skill 不含模型权限、API 密钥或额度。[在线体验](https://youngstudent2.github.io/img2live2d-skill/demo/)和使用现成的 VTube Studio 模型都无需接入。

安装 Git 和 Node.js（22.20.0 或更高版本）后，在项目目录运行下面的命令，按提示选择你的 AI 助手。请保留末尾的 `/skills/img2live2d`，让 CLI 优先按目录拉取，跳过演示素材。

```sh
npx skills@1.11.0 add youngstudent2/img2live2d-skill/skills/img2live2d
```

如果下载量仍然很大或 Git 拉取超时，改用下面的命令直接安装[主分支的 Skill ZIP](https://youngstudent2.github.io/img2live2d-skill/img2live2d.zip)，无需克隆仓库。

```sh
npx skills@1.11.0 add https://youngstudent2.github.io/img2live2d-skill/img2live2d.zip
```

装好后可以[从自己的立绘开工](skills/img2live2d/references/10_project_and_studio.md)，也可以用[离线自检](docs/tools.md)先试一遍。工具使用 Node.js 22+ 和 Python，测试环境为 Python 3.10。

补图中断时可以[接着上次做](skills/img2live2d/references/08_plate_generation.md)，已经验收的素材会复用。分好层后，同一份图层清单可以导出 PSD 和 Web 预览。录下转头、眨眼和表情切换，还能[逐帧回看](skills/img2live2d/references/07_motion_recording.md)。

<details>
<summary>手动安装 ZIP 包</summary>

下载[最新正式版](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/img2live2d-skill.zip)或使用上方随主分支更新的 ZIP。解压后把整个 `img2live2d` 文件夹放进对应目录，确认能找到 `img2live2d/SKILL.md`。

| 助手 | 项目内的技能目录 |
| :--- | :--- |
| Codex · Antigravity · Cursor | `.agents/skills` |
| Claude Code | `.claude/skills` |

已验证命令行安装后四款助手对应目录中的文件，尚未在每款客户端里跑完整个制模过程。

</details>

用能编辑图片、运行命令的助手新开一个会话。把下方的 `立绘.png` 换成你的文件名，发给助手。

```text
用 img2live2d 把「立绘.png」做成 Live2D。
保留原画风格，先做半身预览。
试一下转头、眨眼和微笑。
确认后再导出 VTube Studio 模型包。
```

半身直播选 **T1**，全身动作从 **T2** 起。六档默认都包含 PSD、Web Studio 和 VTube Studio 模型包。新建工程时，`init` 默认选 **T3**，规划 220–350 层、16 种表情。

旧 T3–T6 依次对应新 T1–T4，已有工程沿用自己的 `rig_spec.json`。新 T5、T6 沿用 T4 的转头范围，增加遮挡补画、表情和部件联动。详见[六档预算](docs/tools.md#tiers)、[验收与 `cook` 设置](skills/img2live2d/references/00_presets_and_spec_matrix.md)和[使用手册](https://youngstudent2.github.io/img2live2d-skill/docs/)。

## 在 Studio 里检查动作

新角色从 T1 起就使用[原版 Studio](skills/img2live2d/templates/studio-v3) 的画布、面板和渲染器。鼠标移过画面，眼睛先看过去，头再跟上。按住拖动画布，双击复位。想看接缝，选「眼嘴特写」，按住 Alt 点击可疑位置，就能找到参与合成的图层。

要让眼球能转、嘴能张开，需要拆出对应的素材。用 [`verify-studio`](docs/tools.md#studio) 录下近景和全身动作，检查每次表情切换，再用慢放查看断层。缺少绑定或回放时，结果标为预览。

## 演示截图

移动鼠标或用手指拖动，让[小恶魔学妹](https://youngstudent2.github.io/img2live2d-skill/demo/)跟着你转头。打开[表情画廊](https://youngstudent2.github.io/img2live2d-skill/expressions/)，可以轮播 23 种表情，也可以固定角度，看看微笑和大笑有什么不同。

| 大笑 | 鼓嘴 |
| :---: | :---: |
| ![大笑时的闭眼和嘴型](docs/media/laugh.webp) | ![歪头鼓嘴的特写](docs/media/pout.webp) |
| **全身** | **变形网格** |
| ![小恶魔学妹全身预览](docs/media/full.webp) | ![脸部、头发和服装的变形网格](docs/media/mesh.webp) |

<details>
<summary>历史对照 · 最初的 16 种原生表情</summary>

![从原生模型离线渲染的表情对照图](examples/little-devil-kouhai/qa/native-expressions.png)

</details>

## 立绘是怎么动起来的？

- **拆分图层。** 在[拆解实验室](https://youngstudent2.github.io/img2live2d-skill/explorer/)里隐藏刘海，看看额头原来被挡住了多少。
- **补画遮挡。** 绑定前把额头补齐，头发移开时才不会露底。[制作过程](https://youngstudent2.github.io/img2live2d-skill/making-of/)用七步展示了从原画到模型的变化。
- **连起来看动作。** 大笑时下巴有没有拉长？鼓嘴时嘴巴有没有偏？打开[动态检查](https://youngstudent2.github.io/img2live2d-skill/quality/)，还可以逐帧对照转头时的发丝、腰线和尾巴。

## 示例文件

| 想做什么 | 小恶魔学妹 |
| :--- | :--- |
| 查看原画和分层 | [原画 PNG](examples/little-devil-kouhai/assets/master_4k.png) · [265 层 PSD](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-psd.zip) · [拆件与补画素材](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-materials.zip) |
| 在本地试动作 | [Web Studio](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-web.zip) · [启动方法](examples/little-devil-kouhai/#web-studio) · [动态检查记录](examples/little-devil-kouhai/qa/README.md) |
| 导入 VTube Studio | [4K](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vts.zip) · [2K](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vts-2k.zip) · [安装和快捷键](examples/little-devil-kouhai/#vtube-studio) |
| VBridger | [4K](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vbridger.zip) · [2K](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-vbridger-2k.zip) |
| 复现制作过程 | [完整工程](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/kouhai-full-project.zip) · [SKILL.md](skills/img2live2d/SKILL.md) · [工具和手册](docs/tools.md) |

[全部下载](https://youngstudent2.github.io/img2live2d-skill/downloads/) · [GitHub Releases](https://github.com/youngstudent2/img2live2d-skill/releases/latest) · [SHA-256 校验值](https://github.com/youngstudent2/img2live2d-skill/releases/latest/download/SHA256SUMS.txt)

VTube Studio 包内是可直接使用的 `.moc3` 模型，不含 Cubism Editor 的 `.cmo3` 工程。

## 制作与许可

小恶魔学妹原画由 gpt-image-2 生成。Antigravity 制作了原版 Skill 并主导示例模型制作。Codex 参与工具移植、动态检查和后续绑定调整。[完整制作说明](examples/little-devil-kouhai/CREDITS.md)

Skill、代码和文档采用 [MIT 许可](LICENSE)。小恶魔学妹的立绘、模型和演示素材适用[角色素材许可](examples/little-devil-kouhai/LICENSE-ARTWORK.md)，**允许个人直播变现，禁止转售模型**。

[Q版 Gemini娘](examples/gemini-chibi/)为独立的 Web 演示，角色素材不适用上述两项许可。
