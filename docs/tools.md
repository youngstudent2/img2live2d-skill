# 工具速查 / Tool reference

[README](../README.md) · [SKILL.md](../skills/img2live2d/SKILL.md) · [小恶魔学妹 / Demo](../examples/little-devil-kouhai/)

## 准备环境 / Setup

在完整仓库的根目录运行。建议使用 Node.js 22 和 64 位 Python 3.10。先激活 Python 虚拟环境，再安装依赖。

Run from the root of a full checkout with Node.js 22 and 64-bit Python 3.10. Activate a virtual environment before installing dependencies.

```sh
python -m pip install -r examples/little-devil-kouhai/requirements.txt
```

如果多个 Python 版本冲突，将 `L2D_PYTHON`（检查工具）和 `PYTHON`（VTS 导出）设为同一个解释器的绝对路径。

If Python versions conflict, point `L2D_PYTHON` (inspection) and `PYTHON` (VTS export) to the same interpreter.

## 先试示例 / Try the demo

查询原画坐标 `(1208, 1150)`。输出的 `stack` 列出覆盖该点的图层，包括大笑和鼓嘴的嘴型。它们在不同表情中显示。

Inspect the mouth at `(1208, 1150)`. The `stack` lists layers covering that pixel across expressions, including the laugh and pout variants.

```sh
node skills/img2live2d/scripts/l2d.mjs inspect --rig examples/little-devil-kouhai/layers/rig.json --pixel 1208,1150
```

下面两项分别用小型测试模型检查接缝、遮挡等六种场景和 VTS 导出，无需启动 VTube Studio。

These offline tests use a miniature rig for six checks covering seams and occlusion, followed by a separate VTS export test.

```sh
node skills/img2live2d/scripts/l2d.mjs selftest
node tests/mini-rig/test_vts_export.mjs
```

## 检查自己的模型 / Inspect your rig

将 `my_rig` 换成项目目录。第一条命令在本机打开图层检查服务，可拖动图层查看接缝，按 `Ctrl+C` 停止。第二条用原画检查正面遮挡顺序。

Replace `my_rig` with your project path. The first command serves a local viewer for dragging layers apart. Stop it with `Ctrl+C`. The second checks the front-facing layer order against the original artwork.

```sh
node skills/img2live2d/scripts/l2d.mjs inspect --layers-dir ./my_rig/aligned_layers --master ./my_rig/master.png --serve
python skills/img2live2d/scripts/asset_tools.py zorder-audit --master ./my_rig/master.png --rig ./my_rig/assets/rig_v3.json --out ./my_rig/qa/zorder.json
```

动态检查需要动作轨迹和检查配置。先把示例中的图层 ID 和检查区域换成自己模型的。轨迹应包含转头、俯仰和表情切换的中间帧。

For motion checks, adapt the sample profile to your layer IDs and regions. Include intermediate frames for head turns, tilts and expression changes in the trajectory.

[示例配置 / Sample profile](../tests/mini-rig/qa_profile.json) · [配置格式 / Schema](../skills/img2live2d/scripts/qa_profile.schema.json)

```sh
node skills/img2live2d/scripts/l2d.mjs sweep --rig ./my_rig/assets/rig_v3.json --profile ./my_rig/qa_profile.json --trajectory ./my_rig/trajectory.json --out ./my_rig/qa/sweep
```

## 导出与离线检查 / Export and check textures

导出需要已绑定的模型、纹理和兼容的 Web 求解器或适配器。先备份 `my_rig/export/vts/` 中的同名文件。下例生成 `my_char/` 和 `my_char_VTS_share.zip`，再检查默认 4096 图集的透明通道。

Export requires a rig, textures and a compatible Web solver or adapter. Back up existing outputs in `my_rig/export/vts/`. The build writes `my_char/` and `my_char_VTS_share.zip`. The next command checks alpha in the default 4096 atlas folder.

```sh
node skills/img2live2d/scripts/vts/build_vts.mjs --project ./my_rig --model my_char --master ./my_rig/master.png --pack-zip --parity-check
python skills/img2live2d/scripts/vts_api_client.py check-alpha --tex-dir ./my_rig/export/vts/my_char/my_char.4096
```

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
