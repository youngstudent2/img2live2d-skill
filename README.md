# img2live2d

用 img2live2d 这个技能，把一张立绘做成会转头、眨眼、换表情的 Live2D 模型。

img2live2d is an AI skill that turns one illustration into a Live2D character who can look around, blink and change expressions.

[项目介绍 / Overview](https://youngstudent2.github.io/img2live2d-skill/) · [互动演示 / Try the demo](https://youngstudent2.github.io/img2live2d-skill/demo/)

[English](#english) | [中文说明](#中文说明)

**[小恶魔学妹 · Little Devil Kouhai](examples/little-devil-kouhai/)** · [Web Studio](examples/little-devil-kouhai/#web-studio) · [VTube Studio ZIP](examples/little-devil-kouhai/vts/kouhai_v3_VTS_share.zip) · [265 层 PSD](examples/little-devil-kouhai/assets/kouhai_commercial_200layers_4k.psd) · [原图](examples/little-devil-kouhai/assets/master_4k.png) · [拆件](examples/little-devil-kouhai/layers/)

角色素材允许个人直播变现，禁止转售模型。Personal livestream monetization is allowed. Model resale is prohibited. [素材许可 / Artwork terms](examples/little-devil-kouhai/LICENSE-ARTWORK.md)

---

## English

The installable skill lives in [skills/img2live2d](skills/img2live2d/SKILL.md). This repository packages the 7-stage commercial production instructions, seven progressive reference manuals (including **84 categorized forensic pitfalls**), three portable tool suites under `skills/img2live2d/scripts/` (including the one-command `.moc3`/VTS & share-ZIP builder in `scripts/vts/`), and standalone synthetic test suites under `tests/mini-rig/`.

### What This Skill Teaches Your AI Agent

Most "AI image-to-Live2D" demos produce a handful of flat cutouts that tear apart on a 10° head turn, leak background slivers around sleeves, bleed iris color through closed eyelids, or leave ghost outlines when accessories are toggled off in Live2D Cubism. Even when a neutral rest composite looks pixel-identical (`MAE ≈ 0`), hidden mask theft, underlayer residue, and dual-Z-order crossings break immediately once parts move.

`img2live2d` distills **42 rounds of iterative commercial production, macro seam sweeps, and dual-camera expression video regression** into a modular, zero-hardcoded-path, character-agnostic Agent Skill:

- **Stage 0 Pre-Flight Spec Confirmation & 6-Tier Preset Matrix (`T1 Low-Cost` → `T6 Ultimate`)**: Locks artwork quality/source, layer budget (`18–500`), generative occlusion depth, motion scope (`Head-Only` → `Closed-Loop Arm IK`), motion range (`±15°` → `±45°`), deliverables (`PSD` / `WebGL2 Studio` / `VTS .moc3`), and QA bars into a portable `rig_spec.json` with 5 cross-tier mixing guardrails.
- **Pre-Split Interface Map, 7-Zone ROI Crop-Zoom & Interior-Filled Foreground Hull**: Maps every moving boundary and **dual-Z-order crossing** before splitting, zooms into 7 overlapping ROIs with `1.0x` Sobel sub-pixel alignment, separates **visible-only 4K RGB lift** from **unlifted clean backing plates (`lift_4k=False`)**, and uses `binary_fill_holes(master_fg)` so bright off-white fabrics never develop internal cutouts.
- **Two-Tier Generative Occlusion Completion (24 Core + 6+ Cubism Deep-Clean Plates)**: Repaints genuine underlying surfaces beneath every moving or toggleable layer (bare neck/collarbones, badge-free outerwear, accessory-free hair crown, independent front-hair strata, extended-root ears, chain/bow-free skirt & tail, earless plump cheeks) while strictly anchoring reference expression plates to `<master_image>` art style.
- **200–500 Layer, 10-Folder Cubism 300-DPI RLE `.psd` + Pre-Rig `l2d inspect` Gate**: Enforces 9 decomposition craft rules (one-sided `SRC_OVER` strip feathering, un-masked half-plane ear cuts, high-blue magenta-iris exclusion, eye-free cheek blush, dual-Z-order ink-crease splits, zero cookie-cutter hair carves, wrist wire-line scrubbing, cast-shadow outline exclusion, and pre-rig 3-view isolation on light/dark/chroma-green backdrops).
- **6 Branchless WebGL2 Shaders (ANGLE-Safe) + Pro 3D Rigging & Cubism-5 Primitives**: Ships drop-in modules (`deformer-3d.js`, `blendshape-order.js`, `mesh-glue.js`, `chain-physics.js`, `pixel-inspector.js`, `asset_tools.py`) alongside inverse-projected dynamic cast shadows (`projectShadow`), unified global garment coordinates, cross-domain armpit blending, 3-tier 2.5D surface cages/Jacobians, continuous multi-segment chains, split 3-part chokers, mid-socket `2×2` spherical eyelids, painterly `3×3×3` mouth + reference-baked expressions, 5-chain synergy, ARKit 52, and `sampleRate`-aware formant lip-sync.
- **5-Layer Portable QA Suite & 84 Categorized Forensic Pitfalls (`#1–#84`)**: Combines character-agnostic **`l2d inspect` / `l2d sweep` / `l2d selftest`** (absolute per-zone `must_cover`, `must_open`, `z_order`, `joints`, and `ownershipChecks` validated by a 6-scenario synthetic fault suite in `tests/mini-rig/`), a `<4s` **10-gate zero-render dynamic math gate**, `<0.5s` pixel attribution, `<3s` static Z-order audit, transparent alpha/halo CI, 12-corner hard-boundary sweep, 10-plate (`S01`–`S10`) dual zero-context blind critics, and 24fps dual-camera continuous video regression + directed expression pair transitions (`N*(N-1)`).
- **Stage 7 One-Command Native Cubism 5.0 (`.moc3` ABI v5) & VTube Studio 60-FPS Runtime + Share-ZIP Exporter (`#49–#60`)**: Run a single CLI (`node skills/img2live2d/scripts/vts/build_vts.mjs --project <dir> --model <name> --master <master.png> --pack-zip --parity-check`) to automatically pack Straight-Alpha + RGB Color-Bleed 4K atlases, auto-fit `D_Head_Roll` + `D_Body_Roll` with tiered 60-FPS pruning (`< 1.0 ms/frame` on official `Live2DCubismCore.dll`), compile Cubism 5.0 ABI v5 `.moc3` with 3-tier evaluator fallback (`Live2DCubismCore.dll` -> `purism_harness` -> pure-JS), emit dual `face`/`mouse` presets (single root `.vtube.json`) + `512×512 icon.png` + ready-to-share `.zip`, and optionally verify live in VTS (`scripts/vts_api_client.py`).

For existing rigs, the [expression repair guide](skills/img2live2d/references/04_qa_pitfalls_and_cook_gates.md#d-existing-expression-repairs) covers tilted puffs, jaw stretch, mouth transitions and native hotkey checks.

### Repository Structure (Progressive Disclosure)

```text
img2live2d-skill/
├── README.md
├── LICENSE
├── skills/img2live2d/
│   ├── SKILL.md                                    # Stage 0 presets, 7 invariants, tool index & 7-stage workflow
│   ├── references/
│   │   ├── 00_presets_and_spec_matrix.md           # 6-Tier presets (T1–T6), rig_spec.json schema, 5 guardrails
│   │   ├── 01_nb3_decomposition_and_inpaint.md     # Interface map, 7-Zone ROIs, 24+6 Deep-Clean, lifted vs. unlifted 4K lift
│   │   ├── 02_cubism_layer_architecture.md         # 200–500 layer 10-folder PSD spec, 9 craft rules & pre-rig l2d inspect
│   │   ├── 03_pro_rigging_and_synergy.md           # 6 branchless shaders, 6 Pro 3D pillars, projectShadow, Cubism-5 primitives
│   │   ├── 04_qa_pitfalls_and_cook_gates.md        # 5-Layer QA, l2d CLI runbook, 10-plate bar & 84 categorized pitfalls (#1–#84)
│   │   ├── 05_cubism_moc3_and_vts_export.md        # Native .moc3 ABI v5, Straight-Alpha bleed, D_Body_Roll, 4-layer VTS QA (#49–#60)
│   │   └── 06_live_vts_motion.md                    # Track the loaded model, test movement and compare how the hair settles
│   └── scripts/
│       ├── l2d.mjs                                 # Portable CLI entry: l2d inspect | sweep | selftest
│       ├── qa_cli.py, artmesh.py, sweep.py         # CPU ArtMesh rasterizer, per-frame zone/joint/z-order sweep engine
│       ├── inspect_layers.py, inspect_server.py    # Pre-rig pixel stack, outlier islands, ownership check & local UI server
│       ├── inspect-ui.html, report.html            # Interactive 3-view chroma-green inspector & frame-pinned sweep review UI
│       ├── qa_profile.schema.json, profile_validator.mjs  # Character-agnostic QA profile JSON Schema + validator
│       ├── webgl_driver.mjs, sweep_browser.js      # Headless Chromium WebGL2 adapter for live Studio sweeps
│       ├── deformer-3d.js                          # Cubism-5.1 3D head projection, WarpDeformer2D, corner synth & Jacobian guard
│       ├── blendshape-order.js                     # Cubism-5.0 dynamic 0..1000 drawOrder & BlendShape routing controller
│       ├── mesh-glue.js                            # Declarative cross-part Mesh Glue seam blender (0.00px neutral drift)
│       ├── chain-physics.js                        # Declarative arc-length chain physics & 2D capsule colliders
│       ├── pixel-inspector.js                      # Isomorphic <0.5s Pixel-to-Layer Attribution inspector
│       ├── asset_tools.py                          # Outline cleanup, fg guard, Laplacian/Poisson blending & static Z-order audit
│       ├── vts_api_client.py                       # Portable zero-dep RFC6455 VTS verifier, mouse/face switcher, alpha & cam auditor
│       └── vts/                                    # One-command portable .moc3 + VTube Studio & share-ZIP export suite (16 files)
│           ├── build_vts.mjs                       # Single CLI entrypoint: asset prep -> bake -> compile -> bundle -> parity -> ZIP
│           ├── vts_manifest.schema.json            # Portable JSON Schema for optional character VTS export overrides
│           ├── vts_asset_prep.py                   # 4K/2K Straight-Alpha + RGB color-bleed packer, jaw split & metallic glints
│           ├── solver_adapter.mjs, moc3_baker.mjs  # Auto rigid-frame fitting (D_Head/Body_Roll), dead-physics pruning & 60-FPS baker
│           ├── bake_opacity_curves.mjs, bake_preset_correctives.mjs  # Opacity deformers, preset correctives & pure-JS evaluator
│           ├── moc3_writer.py, compile_moc3_from_baked.py, moc3_eval_bridge.py  # Cubism 5.0 ABI v5 binary writer & Core/Purism bridge
│           └── vts_bundle_exporter.py, pack_vts_share.py, parity.mjs, options.mjs, expressions.mjs, runtime_files.py
└── tests/mini-rig/                                 # 6-scenario `l2d selftest` fault suite + `test_vts_export.mjs` VTS export self-test
```

### Quick Verification & Tool Commands

```bash
# Run the 6-scenario seam QA self-test & character-agnostic VTS export self-test
node skills/img2live2d/scripts/l2d.mjs selftest
node tests/mini-rig/test_vts_export.mjs

# One-command build of a drop-in VTube Studio folder + shareable .zip package
node skills/img2live2d/scripts/vts/build_vts.mjs --project ./my_rig --model my_char --master ./master.png --pack-zip --parity-check

# Pre-rig isolated layer inspection & drag-shift on light / dark / chroma-green backdrops
node skills/img2live2d/scripts/l2d.mjs inspect --layers-dir ./aligned_layers --master ./master.png --serve

# Per-frame absolute seam, natural-gap, z-order & joint-separation sweep
node skills/img2live2d/scripts/l2d.mjs sweep --rig ./assets/rig_v3.json --profile ./qa_profile.json --out ./qa/sweep

# Static 0° Z-order inversion audit
python skills/img2live2d/scripts/asset_tools.py zorder-audit --master ./master.png --rig ./assets/rig_v3.json --out ./qa/zorder.json

# Offline texture check for the VTube Studio export
python skills/img2live2d/scripts/vts_api_client.py check-alpha --tex-dir ./my_rig/export/vts/my_char/my_char.4096

# Optional live check. This loads and reframes the installed model in VTube Studio.
python skills/img2live2d/scripts/vts_api_client.py verify --model-dir ./my_rig/export/vts/my_char
```

Read the [live VTube Studio guide](skills/img2live2d/references/06_live_vts_motion.md) before running `verify`. It can request and save an API token and sends temporary motion inputs. Add `--deploy` only to update an installation after backing up the current model and settings. Keep `.vts_auth_token` private.

### Installation

#### Antigravity (Global — Available in All Projects)
```bash
# macOS / Linux
cp -r skills/img2live2d ~/.gemini/config/skills/img2live2d

# Windows (PowerShell)
Copy-Item -Recurse -Force .\skills\img2live2d "$HOME\.gemini\config\skills\img2live2d"
```

#### Codex / Claude Code / Cursor (Global or Workspace-Local)
- **Codex Global**: copy `skills/img2live2d` to `~/.codex/skills/img2live2d` (or `<workspace>/.codex/skills/img2live2d`).
- **Workspace-Local**: copy `skills/img2live2d` to `<your-project>/.agents/skills/img2live2d` (or `.claude/skills/img2live2d`).

#### Optional Companion Skill: `cook` (Recommended for `T4`–`T6` Autonomous Polish)
`img2live2d` works completely standalone, and automatically integrates with the optional **`cook`** skill (iterative reference-matching visual QA loop with `cook/BRIEF.md` / `cook/ROUNDS.md` ledgers & context-compaction resume) when installed alongside `img2live2d` in any standard skill directory (`~/.gemini/config/skills/cook`, `~/.codex/skills/cook`, `.agents/skills/cook`, or `.claude/skills/cook`):
- **`T1` / `T2`**: `cook` stays `off` by default (fast prototype passes).
- **`T3`**: surfaced as an optional toggle in Stage 0 (`off` by default unless requested).
- **`T4` / `T5` / `T6`**: **auto-activates Cook Mode** (`T4` bounded `3–5` rounds, `T5` full loop until `11/11` unanimous dual blind critics, `T6` marathon loop + dual-camera video regression), overridable anytime via `rig_spec.json` (`cookMode`).

### Usage Example
> *"Use the `img2live2d` skill to turn `./my_character_4k.png` into a 250-layer commercial Cubism PSD with deep occlusion completion, an interactive WebGL2 Live2D Studio, and a VTube Studio `.moc3` package."*

---

## 中文说明

可安装的 skill 位于 [skills/img2live2d](skills/img2live2d/SKILL.md)。本仓库完整收录 **7 阶段商业级立绘转 Live2D 全链路制作手册（7 篇渐进加载参考文档 + 84 条按域分类的血泪踩坑库）**、**3 大便携工具套件**（`l2d inspect/sweep/selftest` 跨角色拆件与逐帧接缝检测 CLI、Cubism-5 可复用 3D/层序/胶水/链条物理与像素取证库、**`scripts/vts/build_vts.mjs` 一键原生 `.moc3` + VTube Studio 成品目录与精装 `.zip` 打包工具链**及零依赖 VTS 实机 API 校验脚本），以及位于 `tests/mini-rig/` 的 **6 场景接缝坏样本自测与跨角色 VTS 导出自测套件**。

### 这个 Skill 解决什么问题？

普通的「AI 一键转 Live2D」通常只拆十几层平面抠图：头转 10° 就露白撕裂、闭眼渗出虹膜色块、袖口领口漏出背后发色、导入 Cubism 一关饰品就留残影；更隐蔽的是——即使正面常态合成与原画 `MAE ≈ 0`，相邻图层之间仍可能藏着**跨层偷像素（Mask Theft）、底图残影（Residue）或双层序穿插错误**，一动起来立刻露馅。

`img2live2d` 将经过 **42 轮高强度双盲审、微距接缝复查、全表情双机位连续视频回归与实机 VTS 验收**打磨的工程规范沉淀为一套**零硬编码路径、跨角色通用、开箱即用**的 AI Agent Skill：

- **Stage 0 开工前规格确认 + 6 档预设矩阵（`T1 低成本` → `T6 极致`）**：开工前 1 轮交互锁定底图质量、层数预算（`18–500` 层）、遮挡补全深度、可动范围、交付形态（PSD / WebGL2 Studio / VTS `.moc3`）与 QA 门禁，落盘为便携 `rig_spec.json`，并内置 5 条跨档混搭防踩坑护栏。
- **拆前交界与双层序穿插清单 + 7 区 ROI 裁剪放大 + 填洞前景包络**：拆件前先梳理每个相对运动交界（前/后件、锚点、移开应露底料、天然留白、双层序穿插）；7 区 ROI 配合 `1.0x` Sobel 亚像素对齐；严格区分**可见区 4K 回贴**与**遮挡净底板禁回贴（`lift_4k=False`）**；使用 `binary_fill_holes(master_fg)` 杜绝浅白水手领/衬衫被抠穿露底。
- **双层生成式遮挡补全（24 张核心板 + 6+ 张 Cubism 深度净底板）**：使用 Nano Banana 3 或参考图保真编辑模型深度补绘无 Choker 净颈、无徽章净外套、无饰品净发冠、独立前发层次、内延补肉双耳、无腰链/尾结净裙尾与饱满凸脸颊；参考图烘焙表情严格锚定原立绘画风，杜绝油腻感与画风漂移。
- **200–500 层、10 组 Cubism 300-DPI RLE 压缩 PSD + 绑前 `l2d inspect` 三视图门禁**：固化 9 条拆件工艺铁律（单侧 `SRC_OVER` 羽化、无遮罩半平面切耳、高蓝洋红虹膜隔离、眼眶硬排除苹果肌红晕、沿真实墨线拆分双层序丝带/领口、严禁在发束上挖耳饰饼干洞、脑后手腕杂线形态学清洗、投影层排除接收体轮廓高光），绑骨前先跑 `l2d inspect` 对高风险交界执行**前件独显 / 后件独显 / 拖动移开 + 浅/深/绿幕切换**。
- **6 套无分支 WebGL2 着色器 + 6 大专业 3D 支柱 + Cubism-5 可复用原语**：规避 Windows ANGLE 分支着色器陷阱；内置 `deformer-3d.js`（真 SO(3) 3D 投影 + 低头收下巴 + 抬头收额头 + 正雅可比防折叠）、`blendshape-order.js`（动态 `0..1000` 绘制顺序与烘焙表情路由）、`mesh-glue.js`（声明式边界胶水）、`chain-physics.js`（弧长守恒链条物理 + 碰撞胶囊）、`projectShadow` 逆投影动态投射阴影、连续多段腰链、三段式拆分 Choker、脑后手自然透视、前景遮挡与手腕可见性检查、低头鼻唇同步避让、5 链五官联动总线、ARKit 52 与采样率自适应共振峰口型。
- **5 层便携 QA 体系 + 84 条按域分类踩坑取证手册（#1–#84）**：整合 `l2d inspect / sweep / selftest`（基于部件局部坐标的绝对 `must_cover` / `must_open` / `z_order` / `joints` / `ownershipChecks`，配套 `tests/mini-rig/` 6 组合成坏样本自测）、`<4s` 10 项零渲染动态数学门禁、`<0.5s` 逐像素归属反查器（`pixel-inspector.js`）、`<3s` 0° 静态 Z 序反推校验（`asset_tools.py`）、透明底空洞/暗晕 CI、12 角极端边界扫描、`S01`–`S10` 双盲审，以及 24fps 双机位全表情连续视频回归 + 全有向表情对切换（`N*(N-1)`）。
- **Stage 7 一键原生 Cubism 5.0（`.moc3` ABI v5）+ VTube Studio 60 FPS 成品包与分享 `.zip` 导出（#49–#60）**：`T3`–`T6` 默认随成品直接输出可拖进 VTS 的开箱目录与精装 `.zip`——AI 只需触发一条命令 `node skills/img2live2d/scripts/vts/build_vts.mjs --project <dir> --model <name> --master <master.png> --pack-zip --parity-check`，自动完成 Straight Alpha + RGB 扩边 4K 图集重排、免手抄公式的 `D_Head_Roll + D_Body_Roll` 自动刚体拟合与分级 60 FPS 瘦身（官方 `Live2DCubismCore.dll` 全参数 `< 1.0 ms/帧`）、3 级求值回退（官方 DLL → `PurismCore` → 纯 JS 解析求值，跨平台零编译依赖）、单 `.vtube.json` 双预设 + `512×512 icon.png` + 中英双语热键说明打包，并支持 [vts_api_client.py](skills/img2live2d/scripts/vts_api_client.py) 实机 API / `VTubeStudioCam` 校验。

已有模型可直接查阅[表情修正与回归](skills/img2live2d/references/04_qa_pitfalls_and_cook_gates.md#d-existing-expression-repairs)，按同姿常态排查鼓嘴偏移、大笑拉长脸型、切换时牙齿或口腔闪现，并核对原生热键。

实机测试前请阅读 [VTube Studio 动作验证指南](skills/img2live2d/references/06_live_vts_motion.md)。`verify` 会加载模型、调整画面并发送动作输入，还可能申请和保存 API 令牌。请勿分享 `.vts_auth_token`。只有在备份当前模型和设置、准备更新安装目录时才加 `--deploy`。

### 安装方式

- **Antigravity 全局安装**：将 `skills/img2live2d` 复制到 `~/.gemini/config/skills/img2live2d`。
- **Codex 全局安装**：将 `skills/img2live2d` 复制到 `~/.codex/skills/img2live2d`（或工作区 `.codex/skills/img2live2d`）。
- **单项目仓库安装**：将 `skills/img2live2d` 复制到 `<你的项目>/.agents/skills/img2live2d`。

### 可选配套 Skill：`cook`（强烈推荐用于 `T4`–`T6` 长程自动精修）

`img2live2d` 可完全独立运行；如果你在任意标准技能目录（`~/.gemini/config/skills/cook`、`~/.codex/skills/cook`、`.agents/skills/cook` 或 `.claude/skills/cook`）里同时安装了 **`cook`** skill，Stage 0 开工前会自动探测并按选定档位联动开启 **Cook 模式**：
- **`T1` / `T2`**：默认关闭（快速出样，仅在显式调用 `/cook` 或 `$cook` 时开启）。
- **`T3`**：Stage 0 展示为可选开关（默认关闭，按需开启多轮打磨）。
- **`T4` / `T5` / `T6`**：**检测到 `cook` 自动开启 Cook 模式**（`T4` 限轮 `3–5` 轮；`T5` 全量 Cook 循环直至 10 板双盲审 `11/11` 全票通过；`T6` 长程马拉松循环 + 双机位视频回归，自动写入 `cook/BRIEF.md` 与 `cook/ROUNDS.md` 并支持跨压缩断点续跑；也可在 Stage 0 通过 `cookMode` 手动覆盖开关）。

### License

[MIT](LICENSE) covers the skill, code and documentation. Character artwork, textures and model data are subject to the [Little Devil Kouhai artwork license](examples/little-devil-kouhai/LICENSE-ARTWORK.md). See [credits](examples/little-devil-kouhai/CREDITS.md) for third-party components.
