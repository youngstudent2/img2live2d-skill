# 工具速查 / Tool reference

[README](../README.md) · [SKILL.md](../skills/img2live2d/SKILL.md) · [小恶魔学妹 / Demo](../examples/little-devil-kouhai/)

## 准备环境 / Setup

在完整仓库的根目录运行。建议使用 Node.js 22 和 64 位 Python 3.10。先激活 Python 虚拟环境，再安装依赖。

Run from the root of a full checkout with Node.js 22 and 64-bit Python 3.10. Activate a virtual environment before installing dependencies.

```sh
python -m pip install -r skills/img2live2d/requirements.txt
node skills/img2live2d/scripts/l2d.mjs doctor
node skills/img2live2d/scripts/l2d.mjs selftest
```

如果多个 Python 版本冲突，将 `L2D_PYTHON`（检查工具）和 `PYTHON`（VTS 导出）设为同一个解释器的绝对路径。

If Python versions conflict, point `L2D_PYTHON` (inspection) and `PYTHON` (VTS export) to the same interpreter.

**只装了 Skill 也能跑。** 进入解压后的 `img2live2d`，去掉命令里的 `skills/img2live2d/`。六项自检使用包内的小模型。制作新角色的自动拆图和补画需要 **Nano Banana 3**，通过 Antigravity 或已接入的图像 API 使用。`--image-access` 只记录可用渠道，不联网、不验证密钥。

**Standalone install.** Inside the extracted `img2live2d` directory omit the `skills/img2live2d/` prefix. The six offline cases are bundled. New artwork needs **Nano Banana 3** through Antigravity or an image API. `--image-access` declares a route without testing credentials.

## 先定规格 / Plan a model

将立绘放入项目目录。去掉 `--out` 可先预览。计划列出拆图数量、角度、表情和验收范围，不上传图片。`--deliverable psd` 可单独规划分层稿。

Place the artwork inside the project. Omit `--out` to preview the plan. Planning does not upload artwork. For a layered document alone, use `--deliverable psd`.

```sh
node skills/img2live2d/scripts/l2d.mjs plan --image ./my_rig/master.png --tier T5 --expressions 16 --out ./my_rig
```

## 先试示例 / Try the demo

查询原画坐标 `(1208, 1150)`。输出的 `stack` 列出覆盖该点的图层，包括大笑和鼓嘴的嘴型。它们在不同表情中显示。

Inspect the mouth at `(1208, 1150)`. The `stack` lists layers covering that pixel across expressions, including the laugh and pout variants.

```sh
node skills/img2live2d/scripts/l2d.mjs inspect --rig examples/little-devil-kouhai/layers/rig.json --pixel 1208,1150
```

以下 VTS 导出测试需要完整仓库，无需启动 VTube Studio。

The offline VTS export test requires a full checkout. It runs without launching VTube Studio.

```sh
node tests/mini-rig/test_vts_export.mjs
```

## 检查自己的模型 / Inspect your rig

将 `my_rig` 换成项目目录。第一条命令在本机打开图层检查服务，可拖动图层查看接缝，按 `Ctrl+C` 停止。第二条用原画检查正面遮挡顺序。

Replace `my_rig` with your project path. The first command serves a local viewer for dragging layers apart. Stop it with `Ctrl+C`. The second checks the front-facing layer order against the original artwork.

```sh
node skills/img2live2d/scripts/l2d.mjs inspect --layers-dir ./my_rig/aligned_layers --master ./my_rig/master.png --serve
python skills/img2live2d/scripts/asset_tools.py zorder-audit --master ./my_rig/master.png --rig ./my_rig/assets/rig_v3.json --out ./my_rig/qa/zorder.json --strict
```

第二条需要先生成静态绑定和图集。严格检查返回 0 表示通过，1 表示有需复核的图层对，2 表示无覆盖或输入错误。

Build the static rig and atlases first. Strict order checks return 0 for clean, 1 for candidates and 2 for no coverage or invalid input.

动态检查需要动作轨迹和检查配置。先把示例中的图层 ID 和检查区域换成自己模型的。轨迹应包含转头、俯仰和表情切换的中间帧。

For motion checks, adapt the sample profile to your layer IDs and regions. Include intermediate frames for head turns, tilts and expression changes in the trajectory.

[示例配置 / Sample profile](../tests/mini-rig/qa_profile.json) · [配置格式 / Schema](../skills/img2live2d/scripts/qa_profile.schema.json)

```sh
node skills/img2live2d/scripts/l2d.mjs sweep --rig ./my_rig/assets/rig_v3.json --profile ./my_rig/qa_profile.json --trajectory ./my_rig/trajectory.json --out ./my_rig/qa/sweep
```

## 录制与回放 / Record and replay

`record` 保存原始输入、解算结果、贴图和检查记录。`replay` 可换目录逐帧复核。真实项目用 `motion-audit` 核对每个机位的角度和表情切换。分段录制时用 `coverage` 汇总，同一段内才计算切换。打开输出目录里的 `report/index.html` 可慢放并查看问题帧。

`record` freezes solved frames, inputs, textures and checks. Move the take and use `replay` for frame-level verification. Use `motion-audit` for one full take or `coverage` across takes. Open `report/index.html` for slow playback. See the [capture and coverage guide](../skills/img2live2d/references/07_motion_recording.md).

```sh
node skills/img2live2d/scripts/l2d.mjs record --rig ./my_rig/assets/rig_v3.json --profile ./my_rig/qa_profile.json --trajectory ./my_rig/trajectory.json --out ./my_rig/qa/clip
node skills/img2live2d/scripts/l2d.mjs replay --recording ./my_rig/qa/clip --out ./my_rig/qa/replay
node skills/img2live2d/scripts/l2d.mjs coverage --spec ./my_rig/rig_spec.json --summary ./my_rig/qa/clip
```

## 导出与离线检查 / Export and check textures

导出需要已绑定的模型、纹理和兼容的 Web 求解器或适配器。先备份 `my_rig/export/vts/` 中的同名文件。下例生成 `my_char/` 和 `my_char_VTS_share.zip`，再检查默认 4096 图集的透明通道。

Export requires a rig, textures and a compatible Web solver or adapter. Back up existing outputs in `my_rig/export/vts/`. The build writes `my_char/` and `my_char_VTS_share.zip`. The next command checks alpha in the default 4096 atlas folder.

```sh
node skills/img2live2d/scripts/vts/build_vts.mjs --project ./my_rig --model my_char --master ./my_rig/master.png --work ./my_rig/qa/vts --pack-zip --parity-check
python skills/img2live2d/scripts/vts_api_client.py check-alpha --tex-dir ./my_rig/export/vts/my_char/my_char.4096
```

打包会检查求解器、预设映射、单轴、独立表情、混合姿态和回中。超限会中止交付，在 `--work` 目录查看 `my_char.failed.json`。请核对报告所用后端。只有 JS 求值时仍需原生验证。

Packing checks the solver, mappings, axis motion, expressions, combined poses and return to rest. Check `my_char.failed.json` under `--work` after a parity failure. A JS-only evaluation still needs native validation.

## 可选实测 / Optional live check

先安装模型，在 VTube Studio 中开启 API，首次连接时确认授权。请在停播时运行，命令会加载模型、调整画面并发送测试动作。

Install the model, enable the VTube Studio API and approve the first connection. Run off stream. This loads the model, changes its framing and sends test inputs.

```sh
python skills/img2live2d/scripts/vts_api_client.py verify --model-dir ./my_rig/export/vts/my_char
```

**公开分享前**，检查压缩包内容。授权令牌默认保存在模型目录的 `.vts_auth_token`。请勿上传令牌或本机日志。

**Before publishing**, inspect the ZIP. Keep local logs and the API token private. The token defaults to `.vts_auth_token` in the model directory.

## 技术手册 / Guides

- [00 · 制作规格与预设 / Presets and specifications](../skills/img2live2d/references/00_presets_and_spec_matrix.md)
- [01 · 拆图与补全 / Layer separation and inpainting](../skills/img2live2d/references/01_nb3_decomposition_and_inpaint.md)
- [02 · 图层结构 / Layer structure](../skills/img2live2d/references/02_cubism_layer_architecture.md)
- [03 · 绑定与联动 / Rigging and motion](../skills/img2live2d/references/03_pro_rigging_and_synergy.md)
- [04 · 检查与修复 / Quality checks and fixes](../skills/img2live2d/references/04_qa_pitfalls_and_cook_gates.md)
- [05 · Cubism 与 VTS 导出 / Cubism and VTS export](../skills/img2live2d/references/05_cubism_moc3_and_vts_export.md)
- [06 · VTS 动作实测 / Live VTS motion](../skills/img2live2d/references/06_live_vts_motion.md)
- [07 · 动作录制与回放 / Recording and replay](../skills/img2live2d/references/07_motion_recording.md)
