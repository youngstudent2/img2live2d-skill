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

## 从一张图开始 / Start a project

新建工程用 `init`，目标目录需要为空或尚未创建。立绘只会先作为参考层。自动拆件和补画需要 [Nano Banana 3 接入与验收](../skills/img2live2d/references/08_plate_generation.md)。如果你已有对齐好的分层 PNG，在第一条命令后加 `--layers-dir ./aligned`，按文件名从底到顶导入。你也可以用 `--fixture` 替换 `--image ./portrait.png`，用十个几何图层离线走通导出流程。

Use a new or empty project directory. A single illustration starts as one reference layer. Add `--layers-dir ./aligned` to import aligned PNG layers. Replace `--image ./portrait.png` with `--fixture` for a fully offline practice project. See the [project walkthrough](../skills/img2live2d/references/10_project_and_studio.md).

```sh
node skills/img2live2d/scripts/l2d.mjs init --image ./portrait.png --project ./my_rig --tier T3
node skills/img2live2d/scripts/l2d.mjs check-access --project ./my_rig
```

默认经 Antigravity 交接。先把 `plates.json` 的示例任务换成实际部件和提示词。`generate` 准备待办，`resume` 收取结果，`validate-plate` 检查并记录验收，`retry` 只重试失败项。使用 API 时，在 `init` 命令加 `--route api`，密钥只放在环境变量里。`--probe` 可选查模型信息。API 生成需显式指定 `--execute`，会发送裁切图并可能计费。

Antigravity handoff is the default. Replace the sample task before generating. For a Gemini-compatible API, add `--route api` to `init`. Keep keys in environment variables. Use `--probe` only to request model metadata. Only `--execute` submits API edits and may incur charges.

准备好透明图层后，在 `layers.json` 里填写文件、位置和动作绑定。眼白、虹膜、上睫、嘴等用 `role` 和 `side` 标明。下面的命令使用同一份清单导出 PSD 与 Web 预览。启动后打开终端打印的地址。

Once the cutouts are ready, set the layer paths, offsets and drives in `layers.json`. Mark the role and side of each facial layer. Open the local server address printed by the last command.

```sh
node skills/img2live2d/scripts/l2d.mjs psd --project ./my_rig
node skills/img2live2d/scripts/l2d.mjs validate-psd --file ./my_rig/export/model.psd --project ./my_rig
node skills/img2live2d/scripts/l2d.mjs build-web --project ./my_rig
python -m http.server 0 --bind 127.0.0.1 --directory ./my_rig/web
```

<a name="studio"></a>

## 原版工作台与新角色 / Studio

要在独立目录里运行 Antigravity 制作的原版「小恶魔学妹」，使用下面两条命令。Skill 自带原版运行代码。角色图片、PSD 和 VTS 包从完整仓库的示例目录读取，沿用[素材许可](../examples/little-devil-kouhai/LICENSE-ARTWORK.md)。

Run the original character with its V3 solver and artwork from the full repository. Choose an empty output directory outside the source example.

```sh
node skills/img2live2d/scripts/l2d.mjs studio-original --source examples/little-devil-kouhai --out ./kouhai-studio
python -m http.server 0 --bind 127.0.0.1 --directory ./kouhai-studio
```

其他角色运行前面的 `build-web`，共用 Studio 界面和 WebGL 引擎。按角色的图层生成网格、眼睛遮罩和表情参数。若构建前已有 `export/model.psd` 和 `assets/master.png`，工作台会带上副本。分享前核对这些文件的授权。只有主动开启面捕时才会向外部获取 MediaPipe 依赖，详情见[软件说明](../examples/little-devil-kouhai/CREDITS.md)。

For a new character, annotate the [layer roles](../skills/img2live2d/references/10_project_and_studio.md), regenerate the project and mark both camera views in `qa_profile.json`. Check the rights to included PSD and master files before sharing. Camera tracking loads MediaPipe on demand.

### 动态检查 / Verify Studio

安装 Chrome 或 Chromium。需要时用 `CHROMIUM_PATH` 指定浏览器。运行 `surface-plan` 后检查建议区域，把确认过的动态前后关系 `z_order` 和静态归属检查 `ownershipChecks` 添加到 `qa_profile.json`。两个机位都要有实测覆盖区或接缝检查。

Install Chrome or Chromium. Inspect the proposed layer pairs, then add verified rules to the profile before capturing. The proposal file leaves your profile intact.

```sh
npm install --no-save --package-lock=false playwright-core
node skills/img2live2d/scripts/l2d.mjs surface-plan --project ./my_rig --out ./qa/surfaces01.json
```

```sh
node skills/img2live2d/scripts/l2d.mjs verify-studio --project ./my_rig --out ./qa/take01
```

| 输出 / Report | 重点 / Inspect |
| --- | --- |
| `studio-parity` | 鼠标跟随、控件和布局。可加 `--reference-url URL` 对照另一台 Studio。 / Pointer tracking, controls and layout. |
| `rig-audit` | 对照 `half.png`、`closing.png`、`blink.png` 和左右笑眼 `winkL.png`、`winkR.png`。慢放检查双重睫毛、虹膜残影。抬头看下巴和领口。 / Inspect mid-blink, smiling winks, stray lashes and the jaw on upward turns. |
| `motion-audit` | 近景、全身的真实鼠标轨迹、双向表情切换与补充姿态矩阵。 / Both camera views, directed switches and controlled pose comparisons. |
| `sweep-motion` | 用同次录制的轨迹和生成的绑定重算网格，检查接缝和遮挡。 / WebGL replay of the captured poses against the profile. |

### 保存问题帧 / Save and retest a frame

发现问题时，从录制画面读取机位、从零开始的帧号和像素坐标。下例假设颈部取样点不该露出 `shirt` 层。先看输出的图层归属，再用实际图层 ID 保存案例。来自 `matrix.json` 的帧要加 `--matrix`。

Replace the example coordinates and layer ID. Use `--forbid` for an unwanted owner or `--expect` for a required owner. Use `--archive` to inspect a saved snapshot after rebuilding.

```sh
node skills/img2live2d/scripts/l2d.mjs inspect-frame --project ./my_rig --qa ./qa/take01 --camera close-up --frame 414 --point 280,210
node skills/img2live2d/scripts/l2d.mjs inspect-frame --project ./my_rig --qa ./qa/take01 --camera close-up --frame 414 --point 280,210 --save-case ./my_rig/qa/regressions/neck --forbid shirt
```

修正源图层或绑定后重新构建。打开 `check02/neck/clip.html` 看同一姿势的前后对照。全量验收会先重跑工程 `qa/regressions/` 下的所有案例，遇到失败就停。每次录制换新目录。

After fixing the source, rebuild and compare the old and new frames. The next full capture automatically reruns all saved cases. Use a new take directory each time.

```sh
node skills/img2live2d/scripts/l2d.mjs build-web --project ./my_rig
node skills/img2live2d/scripts/l2d.mjs retest --project ./my_rig --cases ./my_rig/qa/regressions --out ./qa/check02
node skills/img2live2d/scripts/l2d.mjs verify-studio --project ./my_rig --out ./qa/take02
```

### 回放与盲审 / Playback and independent review

下例沿用通过检查的 `take02`。如果首轮就通过了，后续命令统一换成 `take01`。主审打开 `motion-audit/review.html` 看两个机位的 1× 和 0.25× 回放，再核对 `matrix.json` 中的画面。生成草稿成功时仍返回退出码 1 和 `review-pending`。按[验收说明](../skills/img2live2d/references/11_studio_delivery.md)填写 `review.json`，逐项确认遮挡疑点。

Use the latest passing take throughout. The main reviewer watches both cameras at both speeds, checks the matrix and records observations in the pending draft. Resolve the reported surface candidates before sign-off.

```sh
node skills/img2live2d/scripts/l2d.mjs delivery-gate --project ./my_rig --qa ./qa/take02 --prepare-review
node skills/img2live2d/scripts/l2d.mjs review-pack --project ./my_rig --qa ./qa/take02 --out ./qa/packet-a
node skills/img2live2d/scripts/l2d.mjs review-pack --project ./my_rig --qa ./qa/take02 --out ./qa/packet-b
```

每位盲审者只拿自己的回放包，在独立会话打开 `index.html`，完整播放两种速度和两个机位，记录具体帧号和观察，导出 JSON。按 `rig_spec.json` 的 `qaGate.blindCritics` 准备独立记录，至少一份。默认 T3 需要两份。将下方文件名替换为实际导出路径。

Generate one packet per independent reviewer. Keep existing findings private during blind review. Each reviewer exports their own playback receipt. Repeat `--critic` once per receipt. A passing `studio-reviewed` result covers the Web review. See [regression steps](../skills/img2live2d/references/16_regression.md).

```sh
node skills/img2live2d/scripts/l2d.mjs delivery-gate --project ./my_rig --qa ./qa/take02 --critic ./qa/critic-a.json --critic ./qa/critic-b.json
```

<a name="tiers"></a>

## 六档预算 / Tier budgets

`init` 省略 `--tier` 时默认选 **T3**。六档默认都交付 PSD、Web Studio 和 VTube Studio 模型包。旧 T3–T6 依次对应新 T1–T4。用旧脚本新建工程时，想沿用旧 T5 的预算，就把 `--tier T5` 改为 `--tier T3`。续做已有工程时，沿用工程里的 `rig_spec.json`。

`init` defaults to **T3**. All tiers include a PSD, Web Studio and a VTube Studio package by default. The former T3–T6 map to T1–T4 in order. To keep the former T5 budget when starting a new project from an older script, change `--tier T5` to `--tier T3`. When resuming a project, follow its saved `rig_spec.json`.

| 档位<br>Tier | 图层<br>Layers | 表情<br>Expressions | 核心 + 深补<br>Core + clean | 额外头部视图<br>Extra head views | 表情参考<br>Expression references | 计划图片<br>Planned images |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| T1 | 90–140 | 6 | 14–18 + 0 | 0 | 0 | 14–18 |
| T2 | 150–210 | 10 | 20–24 + 2–4 | 0 | 0 | 22–28 |
| **T3** | 220–350 | 16 | 24 + 6–9 | 0 | 4 | 34–37 |
| T4 | 350–500 | 16 | 24 + 6–9 | 4 | 5 | 39–42 |
| T5 | 500–650 | 20 | 24 + 10–13 | 6 | 6 | 46–49 |
| T6 | 650–800 | 24 | 24 + 14–17 | 8 | 8 | 54–57 |

表中按默认动态模型统计。`generation.plannedImages` 包括核心拆件、深度补画、额外头部视图和表情参考。复用素材和重试会影响实际调用次数。T4–T6 的转头、俯仰、侧倾范围均为 ±45°、±40°、±38°。T5、T6 进一步细分遮挡区域，增加表情和部件联动。

For a moving model, `generation.plannedImages` counts all four artwork categories. Reuse and retries affect the actual call count. T4–T6 share the same yaw, pitch and roll limits (±45°, ±40°, ±38°). T5 and T6 add finer layers behind moving parts, more expressions and more coordinated motion. See the [full specifications and QA checks](../skills/img2live2d/references/00_presets_and_spec_matrix.md).

## 单独预览规格 / Preview a plan

`init` 已写入规格。单独使用 `plan` 时，下例只预览拆图数量、角度、表情和验收范围，不上传图片。`--deliverable psd` 可单独规划分层稿。

`init` writes the plan for you. Preview a different scope without uploading the illustration or replacing the current plan. For a layered document alone, use `--deliverable psd`.

```sh
node skills/img2live2d/scripts/l2d.mjs plan --image ./my_rig/assets/master.png --tier T3 --expressions 16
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
node skills/img2live2d/scripts/l2d.mjs inspect --layers-dir ./my_rig/layers --master ./my_rig/assets/master.png --serve
python skills/img2live2d/scripts/asset_tools.py zorder-audit --master ./my_rig/assets/master.png --rig ./my_rig/web/rig.json --out ./my_rig/qa/zorder.json --strict
```

第二条需要先生成静态绑定和图集。严格检查返回 0 表示通过，1 表示有需复核的图层对，2 表示无覆盖或输入错误。

Build the static rig and atlases first. Strict order checks return 0 for clean, 1 for candidates and 2 for no coverage or invalid input.

单独排查时，可重放同一份 Studio 轨迹。保留 `trajectory.json` 旁边的 `frames.json`。旧轨迹适合定位问题，交付前用当前版本重新录制。

For a standalone replay, keep the original motion files together. Studio v2 separates input angles in degrees from normalized poses. Use a fresh capture to qualify the build.

[示例配置 / Sample profile](../tests/mini-rig/qa_profile.json) · [配置格式 / Schema](../skills/img2live2d/scripts/qa_profile.schema.json)

```sh
node skills/img2live2d/scripts/l2d.mjs sweep --rig ./my_rig/web/rig.json --profile ./my_rig/qa_profile.json --trajectory ./qa/take02/motion-audit/trajectory.json --mode transitions --renderer webgl --compact --out ./qa/replay02
```

## 录制与回放 / Record and replay

`record` 保存原始输入、解算结果、贴图和检查记录。`replay` 可换目录逐帧复核。真实项目用 `motion-audit` 核对每个机位的角度和表情切换。分段录制时用 `coverage` 汇总，同一段内才计算切换。打开输出目录里的 `report/index.html` 可慢放并查看问题帧。

`record` freezes solved frames, inputs, textures and checks. Move the take and use `replay` for frame-level verification. Use `motion-audit` for one full take or `coverage` across takes. Open `report/index.html` for slow playback. See the [capture and coverage guide](../skills/img2live2d/references/07_motion_recording.md).

```sh
node skills/img2live2d/scripts/l2d.mjs record --rig ./my_rig/web/rig.json --profile ./my_rig/qa_profile.json --trajectory ./my_rig/trajectory.json --out ./my_rig/qa/clip
node skills/img2live2d/scripts/l2d.mjs replay --recording ./my_rig/qa/clip --out ./my_rig/qa/replay
node skills/img2live2d/scripts/l2d.mjs coverage --spec ./my_rig/rig_spec.json --summary ./my_rig/qa/clip
```

## 导出与离线检查 / Export and check textures

先备份 `my_rig/export/vts/` 下的同名输出。下例使用刚生成的 `web/rig.json`，导出 `my_char/` 和 `my_char_VTS_share.zip`。核对 `_vts_build_report.json` 中的图集尺寸和来源。默认 T3 用 4096，T1 用 2048，检查透明通道时要相应调整目录名。

Back up existing exports first. This example uses the generated Studio rig. Atlas size comes from the CLI, manifest, then saved spec, with a 4096 fallback. Match the texture directory to the actual build and verify the size against the plan.

```sh
node skills/img2live2d/scripts/vts/build_vts.mjs --project ./my_rig --rig web/rig.json --model my_char --master ./my_rig/assets/master.png --work ./my_rig/qa/vts --pack-zip --parity-check
python skills/img2live2d/scripts/vts_api_client.py check-alpha --tex-dir ./my_rig/export/vts/my_char/my_char.4096
```

打包会检查求解器、预设映射、单轴、独立表情、混合姿态和回中。超限会中止交付，在 `--work` 目录查看 `my_char.failed.json`。VTS 交付需要离线原生 `.moc3` 验证。

Packing checks the solver, mappings, axis motion, expressions, combined poses and return to rest. Check `my_char.failed.json` under `--work` after a parity failure. JS-only evaluation cannot satisfy the native offline check.

## 核对交付物 / Check the declared outputs

`delivery-bundle` 按工程规格核对已有文件，包含图层预算、补图记录和约定的交付物。默认工程还会检查 PSD、Web、VTS 原生报告、图集和 ZIP。若修改过图层，请先更新所有受影响的导出和录制。沿用对应的主审与独立记录。

Run this after exporting. The first command writes a new audit report. The second rechecks the files and Studio reviews together. Look for `passed: true` and `delivery-reviewed`. Report warnings, live VTS checks, user approval and publication separately.

```sh
node skills/img2live2d/scripts/l2d.mjs delivery-bundle --project ./my_rig --qa ./qa/take02 --out ./qa/bundle02.json
node skills/img2live2d/scripts/l2d.mjs delivery-gate --project ./my_rig --qa ./qa/take02 --critic ./qa/critic-a.json --critic ./qa/critic-b.json --complete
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
- [07 · 动作录制与回放 / Recording and replay](../skills/img2live2d/references/07_motion_recording.md)
- [08 · 补图、缓存与续做 / Plate generation and recovery](../skills/img2live2d/references/08_plate_generation.md)
- [09 · 分层 PSD / Layered PSD](../skills/img2live2d/references/09_psd.md)
- [10 · 新工程与 Web 预览 / Character project and Studio](../skills/img2live2d/references/10_project_and_studio.md)
- [11 · 动态交付验收 / Studio delivery](../skills/img2live2d/references/11_studio_delivery.md)
- [12 · 实时说话与口型 / Live speech](../skills/img2live2d/references/12_live_speech.md)
- [13 · 自动绑骨、蒙皮与接缝 / Skinning, IK and Glue](../skills/img2live2d/references/13_skeleton.md)
- [14 · 动态接缝 / Motion contacts](../skills/img2live2d/references/14_motion_contacts.md)
- [15 · 图层归属与展示 / Layer ownership and showcase](../skills/img2live2d/references/15_layer_ownership_and_showcase.md)
- [16 · 动态回归 / Regression workflow](../skills/img2live2d/references/16_regression.md)

## 动态接缝与图层归属

在仓库根目录运行以下两个合成测试。只安装了 Skill 时，在技能目录运行并去掉路径中的 `skills/img2live2d/`。

```sh
python -B skills/img2live2d/scripts/test_motion_contacts.py
python -B skills/img2live2d/scripts/test_layer_ownership.py
```

| 画面问题 | 实际输入与输出 |
| --- | --- |
| 转头时颈带或衣领分离，饰品随角度漂移 | [接触轨迹](../skills/img2live2d/references/14_motion_contacts.md#trace-format)给出画面坐标、预期移动方向和允许误差。程序输出最差帧、当时姿势和偏差。 |
| 发辫重复、残留发尾或胸针缺失 | [图层归属](../skills/img2live2d/references/15_layer_ownership_and_showcase.md)使用同姿势的独立图层和预期遮罩，列出异常区域与对应帧。 |

合成测试只验证检查程序。验证自己的角色时，先按文档准备该角色的测量数据。自动演示还应单独检查表情入口、循环和退出。

```sh
python skills/img2live2d/scripts/verify_motion_contacts.py --trace trace.json --profile profile.json --out contacts.json
python skills/img2live2d/scripts/verify_layer_ownership.py --manifest ownership.json --out layers.json
```
