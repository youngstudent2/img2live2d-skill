# 小恶魔学妹 · 验证记录

本次验收使用 Windows x64、Node.js 24.15.0、Python 3.10.10、Chromium 158.0.8127.108 和 [requirements.txt](../requirements.txt) 固定的依赖。以下命令均在[示例根目录](../)运行。

## 看结果

[同一段动作的前后对比](https://youngstudent2.github.io/img2live2d-skill/quality/#skinning)可以逐帧看发梢、袖口和尾巴。运行 `node scripts/check_binding.mjs` 可复核[当前 Web 绑定](binding.json)。600 帧连续动作、16 个表情各 14 个采样和 3 次回正共 827 个姿态。报告中的翻面数按三角形和帧累计，包含透明边缘。左侧刘海、领口和腰带的误差分别在指定的画布落点测量。另用 0.01° 步长在两侧各采 61 帧，检查发片有没有跳动。

[表情参考与 Web 实拍对照](expression-intent.jpg)每两格为一组，左边是 OpenAI Image 参考，右边是相同表情的 Web 采样。[两张参考板](guides/)覆盖 14 个预设，另两个预设可参考[单独的呲牙和嘟嘴输入](../assets/plates/expressions/)。参考图只用于看表情方向，不参与像素误差计算。

| 关注点 | 记录 | 结论 |
| --- | --- | --- |
| 动作中的细节 | [动态片段](motion-details.mp4) · [Web 指标](web.json) | Studio 和全身两个镜头各录制 16 个表情，每种 110 帧，共 3,520 帧。两组均未触发阻断条件。 |
| 嘴型与切换 | [大笑](vowelA-poses.jpg) · [鼓嘴](puff-poses.jpg) · [鼓嘴切入大笑](puff-to-vowelA.jpg) | 240 种有方向的不同表情切换，每种采 16 帧。全部采集完毕，人工只抽查部分画面。另检查大笑与其他表情双向切换的 30 组权重，以及模拟麦克风与相机驱动交接。 |
| 原工程与示例对照 | [局部对照图](seams-before-after.jpg) · [对照视频](seams-before-after.mp4) · [测量值](measurements.json) | 常态、前倾各 110 帧，每帧同时观察左右耳后、左右腰线、腰结、尾杆与卷发。220 张合成帧中有 185 张文件完全一样，其余画面的颜色和透明度各通道最大差均为 1/255。未检测到新增腰线漏底或轮廓越界。 |
| 拆件归属 | [材质检查](materials.json) | 94 处均通过，其中领口与项圈 28 处。原工程和示例的检查报告逐字节相同。 |
| 五官边界 | [1,000 组姿态摘要](boundaries.json) | 眼、眉、嘴、鼻和面颊贴花均未超出脸部。主睫毛和外眼线没有露出警告。泪滴等装饰另列，不计入五官越界。 |
| 衣服转动 | [衣身与蝴蝶结](garment-volume.json) | 235 组姿态中未出现蝴蝶结网格翻转或胸针滑动。原工程与示例的常态网格和 130 个头部图层位置一致。 |
| 原生模型 | [16 张表情](native-expressions.png) · [原生验证](../vts/verification.json) · [躯干与联动](../vts/tracking-diagnostics.json) | 使用同一组输入，比较 Web 与原生模型顶点。各类动作的误差、阈值与实机测试范围见[原生验证说明](../vts_pipeline/README.md)。 |

局部对照图和原有验收视频保留拆件修复时的记录。上表中的帧数按完整测试计算，视频只保留部分片段。当前的骨骼绑定以本页开头的对比和报告为准。

## 常态基准为什么更新

这次调整了后发和手部。以 `back_hair_core_L` 的原画坐标 `(648, 1047)` 为例，这个位置应当透明。它的 alpha 从[上次](previous-materials.json)的 252 变为[本次](materials.json)的 0。

先用[旧基准](previous-fixed-neutral.png)检查两个镜头。整张常态图的 RGB 平均绝对误差均为 0.30421/255，左右眼区和鼻口区中的最大值为 0.00056/255。原来的上限均为 1/255，本次未调整。[三图对照](neutral-check.jpg)从左到右为旧基准、新画面和放大四倍的色差。可对照[上次记录](previous-web.json)查看旧模型的结果。

确认通过后，取原工程独立渲染的常态图作为[新基准](fixed-neutral.png)。它与示例 Studio 主镜头常态图逐字节相同。再次跑 29 帧的快速检查，常态图的平均绝对误差为 0。

Web 中的麦克风与摄像头交接使用模拟输入。五官边界用 CPU 采样，无法复现 GPU 抗锯齿效果。实机面捕、热键和实时物理需要另行验证。

## 重跑

先按[资产构建说明](../README.md)准备 Python 环境。浏览器检查使用本机 Chrome 或 Chromium，可用 `CHROMIUM_PATH` 指定。原生渲染器使用 `CHROMIUM_EXECUTABLE_PATH`。视频报告还需要 PATH 中有 FFmpeg。指定输出目录时使用新目录，保留上一轮数据用于对照。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify
npm test
npm run qa:studio -- --plates build/plates
npm run qa:drivers
npm run qa:pairs
node scripts/check_face_boundaries.mjs --out build/boundaries.json --strict-lashes
node scripts/check_garment_volume.mjs
npm run regress:expressions -- --out cook/motion --fps 16 --width 480 --height 640 --max-neutral-face-mae 1
```

`npm run verify` 只使用 Python 标准库检查素材哈希、PSD 格式、图层与原生 ZIP。`npm test` 检查绑定工具、像素检查器与 10 组动态约束。`qa:studio` 在临时本地端口打开网页，阻止外站请求，逐个点击 16 个表情，切换拆件和线框，检查两个下载入口，使用 `--plates` 时保存 45 张实拍。两个视频报告分别在 `cook/motion/report/index.html` 和 `cook/motion/overview/report/index.html`。

如需与旧图对照，给最后一条命令追加 `--neutral-reference qa/previous-fixed-neutral.png` 并另选输出目录。复测衣身时，可以在 `check_garment_volume.mjs` 后传入原工程目录，启用跨版本网格比较。

修改模型前先保存局部镜头的基线。修改后在相同帧率下复拍。下面的参数把新增腰线漏底、轮廓越界的容许增量设为零。对照另一个工程时，给第一条命令追加 `--model-root <原工程目录>`。

```sh
npm run regress:details -- --out cook/control --fps 16
npm run regress:details -- --out cook/candidate --baseline cook/control --fps 16 --extra-gap-pixels 0 --extra-outline-pixels 0
```

要复查后发坐标，可以在完整技能仓库下使用 `l2d inspect`，或单独在示例中执行材质测试。

```sh
node ../../skills/img2live2d/scripts/l2d.mjs inspect --rig layers/rig.json --pixel 648,1047
npm run qa:materials
```

## 复建范围

复建从已保存的 43 份输入、手掌补画、立绘和表情定位材料开始。重新生成的 PSD、图集、绑定、拆件及索引等 297 个文件均与示例逐字节一致。`build/`、`cook/`、`export/` 和 `vts_pipeline/work/` 都是本地输出，不随示例分发。

修改素材后，应先复测，再由维护者执行 `python scripts/verify_example.py --write-manifest` 更新清单并审阅差异。日常校验无需重写清单。
