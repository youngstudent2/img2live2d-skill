# img2live2d — Commercial Image-to-Live2D AI Agent Skill

> Convert a single high-resolution 2D anime illustration into a **200–500 layer Live2D Cubism-ready 300-DPI grouped `.psd`** (with deep generative occlusion completion) and an **interactive WebGL2 Live2D Studio rig**—complete with 6 Pro VTuber 3D perspective pillars, seamless blended garment joints, per-vertex surface cages & 2×2 Jacobian 2.5D accessories, 4-corner oblique diagonal stability, proportional `BodyLeanZ` close-up lean, VBridger micro-expressions, `2×2` spherical eyelids, painterly `3×3×3` continuous mouth, 5-chain facial synergy, ARKit 52 face tracking, formant mic lip-sync, and 10-plate dynamic peak-spring blind-critic QA.

[English](#english) | [中文说明](#中文说明)

---

## English

The installable skill lives in [skills/img2live2d](skills/img2live2d/SKILL.md). This repository currently contains the production instructions and five reference manuals. The WebGL Studio and regression scripts described below belong to the example project. Portable tools for inspecting layer ownership, sweeping motion frame by frame and replaying saved defects are planned.

### What This Skill Teaches Your AI Agent

Most "AI image-to-Live2D" demos produce a handful of flat cutouts that tear apart on a 10° head turn, leak background slivers around sleeves, bleed iris color through closed eyelids, or leave ghost outlines when accessories are toggled off in Live2D Cubism.

`img2live2d` distills a battle-tested, 20-round commercial production pipeline into a modular, zero-hardcoded-path Agent Skill:

- **Stage 0 Pre-Flight Spec Confirmation & 6-Tier Preset Matrix (`T1 Low-Cost` → `T6 Ultimate`)**: Confirms master artwork source/resolution, layer budget (`18–500`), generative inpaint depth, motion scope (`Head-Only` / `Bust` / `Half-Body` / `Full-Body` / `Closed-Loop IK`), motion range (`±15°` → `±45°`), deliverables (`PSD + Studio` / `PSD-only` / `Studio-only`), and QA bars upfront into a portable `rig_spec.json`—with 5 automatic cross-tier mixing guardrails.
- **7-Zone ROI Crop-Zoom + `1.0x` Sobel Sub-Pixel Alignment**: Preserves native 4K micro-detail on eyes, catchlights, jewelry, and lace ruffles instead of blurring them through full-canvas AI edits.
- **Two-Tier Generative Occlusion Completion (24 Core + 6 Cubism Deep-Clean Plates)**: Uses Nano Banana 3 (or any reference-preserving image editor) to genuinely repaint occluded regions—not just face/shirt/legs, but also choker-free necks, badge-free knitwear, horn/hairpin-free hair crowns, independent front-hair strata, extended-root ears, and chain/bow-free skirts & tails—then lifts exact original 4K pixels strictly onto visible areas (`lift_visible_4k_rgb`).
- **200–500 Layer, 10-Folder Cubism-Ready 300-DPI RLE `.psd`**: Enforces one-sided `SRC_OVER` strip feathering, un-masked half-plane ear separation, high-blue magenta-iris exclusion before crimson liner extraction, 360° oversized irises, hard orbital eye-free cheek blush, and automated `.psd` structural validation.
- **6 Branchless WebGL2 Shaders (ANGLE-Safe) + Pro 3D Rigging**: Bypasses Windows Chromium `uniform int` shader pitfalls, adds dynamic metallic/gem specular sheen (`FRAG_METALLIC`, `0.00px` drift at rest), Barycentric Surface Pinning, Dual-Anchor Closed-Loop Arm IK, `EyeOpen × EyeSmile` `2×2` spherical eyelids, `3×3×3` continuous single-cavity mouth (`:3` cat-mouth ↔ `努努嘴` pout), Unified 5-Chain Facial Synergy Bus, commercial `喜·怒·哀·乐` + `0.64x` Shocked pupil shrink, ARKit 52 webcam tracking, and `sampleRate`-aware formant mic lip-sync.
- **48 Forensic Pitfalls, 6-Gate Zero-Render Math Gate, 10-Plate Blind-Critic QA & Dual-Camera Video Regression**: Ships with a complete `Symptom → Root Cause → Exact Fix` field guide (including seamless blended armpit/sleeve joints, unified global fabric coordinates, per-vertex `surfaceCage` + `2×2` Jacobian 2.5D accessory perspective, true mid-socket wink/smile eyelid closure & side-hair eyeliner scrubbing, spherical 9-axis elliptical head arcs + SO(3) `Yaw × Pitch` triple diagonal shear + 3/4 cheek S-curve + Pitch-Up forehead rollback + near-side jawline dissolve, 4-corner diagonal anatomy, proportional `BodyLeanZ`, painterly mid-open smiles, Hough rod-axis hairpins, and HUD cursor isolation), a `<1s` 6-gate headless math gate, a 10-plate (`S01`–`S10`) dual-blind-critic verification gate, and a multi-preset 24fps dual-camera continuous video regression workflow.

### Structure (Progressive Disclosure)

```text
skills/img2live2d/
├── SKILL.md                                    # Stage 0 presets + core 6-stage workflow & invariants
└── references/
    ├── 00_presets_and_spec_matrix.md           # 6-Tier presets (T1–T6), rig_spec.json schema, mixing guardrails
    ├── 01_nb3_decomposition_and_inpaint.md     # 7-Zone ROI Crop-Zoom, 24+6 Deep-Clean NB3 plates, 4K Pixel-Lift
    ├── 02_cubism_layer_architecture.md         # 200-500 layer 10-folder Cubism PSD spec & decomposition craft
    ├── 03_pro_rigging_and_synergy.md           # 6 Branchless WebGL2 shaders, 6 Pro 3D pillars & 5-chain synergy
    └── 04_qa_pitfalls_and_cook_gates.md        # 48 Forensic Pitfalls, 6-gate math gate, 10-plate QA & dual-camera video regression
```

### Installation

#### Antigravity (Global — Available in All Projects)
Copy `skills/img2live2d` into your global skills directory:
```bash
# macOS / Linux
cp -r skills/img2live2d ~/.gemini/config/skills/img2live2d

# Windows (PowerShell)
Copy-Item -Recurse -Force .\skills\img2live2d "$HOME\.gemini\config\skills\img2live2d"
```

#### Workspace-Local (Antigravity / Claude Code / Codex / Cursor)
Copy `skills/img2live2d` into `<your-project>/.agents/skills/img2live2d` (or `.claude/skills/img2live2d`).

### Usage Example
> *"Use the `img2live2d` skill to turn `./my_character_4k.png` into a 250-layer commercial Cubism PSD with deep NB3 occlusion completion and an interactive WebGL2 Live2D Studio."*

---

## 中文说明

可安装的 skill 位于 [skills/img2live2d](skills/img2live2d/SKILL.md)。当前仓库收录制作流程和五篇参考手册。下文提到的 WebGL Studio 与回归脚本由样例工程提供。可跨角色使用的拆件检查、逐帧动作扫描和缺陷回放工具仍在设计中。

### 这个 Skill 解决什么问题？

普通的「AI 一键转 Live2D」通常只拆十几层平面抠图：头转 10° 就露白撕裂、闭眼渗出虹膜色块、袖口领口漏出背后发色、导入 Live2D Cubism 后一关饰品就留残影。

`img2live2d` 将经过 **20 轮高强度盲审与全表情视频回归打磨**的商业级立绘转 Live2D 全链路沉淀为一套**零硬编码路径、开箱即用、渐进加载**的 AI Agent Skill：

- **Stage 0 开工前规格确认 + 6 档预设矩阵（`T1 低成本` → `T6 极致`）**：制作前先用 1 轮交互锁定底图质量（支持自带或代生）、层数预算（`18–500` 层）、遮挡补全深度、可动范围（仅头/胸像/半身/全身/闭环 IK）、可动幅度（`±15°` → `±45°`）、交付模式与 QA 门禁，落盘为 `rig_spec.json`，并内置 5 条跨档混搭防踩坑护栏。
- **7 区 ROI 裁剪放大 + `1.0x` Sobel 亚像素对齐**：眼部、高光、首饰、蕾丝全程保留原生 4K 笔触锐度，杜绝整图 AI 编辑导致的发糊与偏移。
- **双层生成式遮挡补全（24 张核心板 + 6 张 Cubism 深度净底板）**：使用 Nano Banana 3（或任意参考图保真图像编辑模型）深度重绘被遮挡区域——不仅补全素脸/白衬衫/腿袜/双马尾/双翼/脑后手臂，更进一步补全**无 Choker 净颈部与锁骨、无徽章纯净针织开衫、无角/发卡纯净发冠、独立分层的三层前发、内延补肉独立双耳、无腰链/尾结净裙与尾干**；再通过 `lift_visible_4k_rgb` 仅对可见区 1:1 回贴 4K 原画像素。
- **200–500 层、10 组标准 Cubism 300-DPI RLE 压缩 PSD**：内置单侧 `SRC_OVER` 发丝羽化防接缝、无遮罩半平面切耳防双耳重影、高蓝洋红虹膜隔离防闭眼悬浮色斑、360° 超大椭圆虹膜、硬排除眼眶的苹果肌红晕，以及导出后强制 PSD 二进制结构校验。
- **6 套无分支 WebGL2 着色器 + 6 大专业 3D 绑骨支柱 + 五官联动总线**：彻底规避 Windows ANGLE 分支着色器静默丢失图层的深坑；包含动态金属/宝石高光扫光（静止 `0.00px` 零漂移）、重心曲面锚定、双手抱头双锚闭环 IK、`EyeOpen × EyeSmile` 2×2 球面眼皮解耦、`3×3×3` 单腔连续口型（挑眉→`:3` 猫猫嘴 / 皱眉→`努努嘴`）、5 链五官联动总线、商业喜怒哀乐 + `0.64x` 惊恐缩瞳、ARKit 52 全维度面捕与采样率自适应共振峰麦克风口型。
- **48 条血泪踩坑取证手册 + 6 项零渲染动态数学门禁 + 10 板微距双盲审 + 全表情双机位连续视频回归**：完整收录每一条「现象 → 根因 → 精确修复」（含跨运动域肩腋融合、统一全局布料/双翼/裙褶/挑染坐标场、逐顶点曲面笼 + `2×2` 雅可比真 2.5D 饰品透视、眼眶中位 Wink/笑眼闭眼对齐与侧发残余眼线清洗、丝滑球体九轴大弧线平动 + SO(3) 三重 `Yaw×Pitch` 斜切 + 3/4 远颊「妹妹弯」+ 抬头收额头 + 近侧下颌线渐隐、四角斜角解剖学、比例前倾 `BodyLeanZ`、手绘微张笑嘴、Hough 直杆发夹与 HUD 光标隔离），配套 1 秒 6 项无头数学门禁、`S01`–`S10` 双盲审过线标准，以及 24fps 原机位+全身远景连续动态视频回归与并排审片流程。

### 安装方式

- **Antigravity 全局安装**：将 `skills/img2live2d` 复制到 `~/.gemini/config/skills/img2live2d`。
- **单项目仓库安装**：将 `skills/img2live2d` 复制到 `<你的项目>/.agents/skills/img2live2d`。

### License
MIT
